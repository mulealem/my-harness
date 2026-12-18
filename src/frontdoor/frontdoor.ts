import { AsyncLocalStorage } from "node:async_hooks";
import { HARNESS_NAME, HARNESS_VERSION } from "../config.js";
import { OrderStore, type Order } from "./orders.js";
import {
  DeliverInput,
  DescribeInput,
  OrderStatusInput,
  SubmitOrderInput,
  type DeliverOutput,
  type DescribeOutput,
  type OrderStatusOutput,
  type SubmitOrderOutput,
} from "./schemas.js";

/** Set around one frontdoor HTTP request so tool results can be guarded by webhook-id. */
export const frontdoorContext = new AsyncLocalStorage<{ webhookId?: string }>();

/** The result of a signed request's webhook-id, kept 24 hours; a repeat returns it without running anything. */
export class ReplayGuard {
  private readonly done = new Map<string, { value: unknown; at: number }>();
  private readonly running = new Map<string, Promise<unknown>>();
  private readonly ttlMs = 24 * 60 * 60_000;

  run<T>(key: string, work: () => Promise<T>): Promise<T> {
    const prior = this.done.get(key);
    if (prior && Date.now() - prior.at < this.ttlMs) return Promise.resolve(prior.value as T);
    const inflight = this.running.get(key);
    if (inflight) return inflight as Promise<T>;
    const started = work()
      .then((value) => {
        this.done.set(key, { value, at: Date.now() });
        this.running.delete(key);
        return value;
      })
      .catch((error) => {
        this.running.delete(key);
        throw error;
      });
    this.running.set(key, started);
    return started;
  }
}

export interface FrontdoorDeps {
  orders: OrderStore;
  /** Called synchronously when a new order is accepted, before any delivery can wait on its change. */
  onOrderSubmitted?: (order: Order) => void;
  /** Called once per new order, after the answer has been produced. */
  onOrder: (order: Order) => Promise<void> | void;
  deliver: (input: DeliverInput) => Promise<DeliverOutput>;
  describe?: () => DescribeOutput;
  replay?: ReplayGuard;
}

export class Frontdoor {
  readonly replay = new ReplayGuard();

  constructor(private readonly deps: FrontdoorDeps) {}

  describe(): DescribeOutput {
    if (this.deps.describe) return this.deps.describe();
    const out: DescribeOutput = {
      contract_version: "1",
      name: HARNESS_NAME,
      version: HARNESS_VERSION,
      harnesses: ["claude-agent-sdk"],
      models: ["deepseek-flash"],
    };
    if (process.env.REPO_URL) out.repo_url = process.env.REPO_URL;
    return out;
  }

  /** submit_order is answered synchronously (idempotent by order_id); the pipeline runs behind it. */
  submitOrder(input: SubmitOrderInput): SubmitOrderOutput {
    const existing = this.deps.orders.get(input.order_id);
    if (existing?.submit_response) return existing.submit_response;
    const productId = OrderStore.productId(input);
    const response: SubmitOrderOutput = { accepted: true, product_id: productId };
    this.deps.orders.create(input, productId, response);
    const order = this.deps.orders.get(input.order_id)!;
    this.deps.onOrderSubmitted?.(order);
    setImmediate(() => {
      void Promise.resolve(this.deps.onOrder(order)).catch((error: unknown) => {
        const note = error instanceof Error ? error.message : String(error);
        this.deps.orders.update(order.order_id, { state: "failed", note });
      });
    });
    return response;
  }

  orderStatus(input: OrderStatusInput): OrderStatusOutput {
    const order = this.deps.orders.get(input.order_id);
    if (!order) return { state: "failed", note: "unknown order_id" };
    const out: OrderStatusOutput = { state: order.state };
    if (order.stage !== undefined) out.stage = order.stage;
    if (order.note !== undefined) out.note = order.note;
    if (order.release !== undefined) out.release = order.release;
    return out;
  }

  async callTool(name: string, rawArgs: unknown): Promise<unknown> {
    const args = rawArgs === undefined || rawArgs === null ? {} : rawArgs;
    const ctx = frontdoorContext.getStore();
    const guarded = async (): Promise<unknown> => {
      switch (name) {
        case "describe":
          DescribeInput.parse(args);
          return this.describe();
        case "submit_order":
          return this.submitOrder(SubmitOrderInput.parse(args));
        case "order_status":
          return this.orderStatus(OrderStatusInput.parse(args));
        case "deliver": {
          const input = DeliverInput.parse(args);
          const result = await this.deps.deliver(input);
          return result;
        }
        default:
          throw new Error(`unknown tool ${name}: the contract's tools are describe, submit_order, order_status, deliver`);
      }
    };
    if (ctx?.webhookId && name !== "describe") return (this.deps.replay ?? this.replay).run(`${ctx.webhookId}:${name}`, guarded);
    return guarded();
  }
}
