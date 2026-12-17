import { join } from "node:path";
import type { OrderState, SubmitOrderInput, SubmitOrderOutput } from "./schemas.js";
import { readJson, writeJsonAtomic } from "../util/fs.js";

export interface OrderEvent {
  at: string;
  state?: OrderState;
  stage?: string;
  note?: string;
}

export interface Order extends SubmitOrderInput {
  product_id: string;
  received_at: string;
  state: OrderState;
  stage?: string;
  note?: string;
  release?: string;
  history: OrderEvent[];
  /** The answer the first submit_order gave; every repeat returns exactly this. */
  submit_response?: SubmitOrderOutput;
}

/** Orders held in memory and mirrored to one JSON file. */
export class OrderStore {
  private readonly orders = new Map<string, Order>();
  private readonly file: string;
  private saving: Promise<void> = Promise.resolve();

  constructor(stateDir: string) {
    this.file = join(stateDir, "orders.json");
  }

  async open(): Promise<void> {
    const saved = await readJson<Order[]>(this.file);
    for (const order of saved ?? []) this.orders.set(order.order_id, order);
  }

  get(orderId: string): Order | undefined {
    return this.orders.get(orderId);
  }

  all(): Order[] {
    return [...this.orders.values()];
  }

  forProduct(productId: string): Order[] {
    return this.all().filter((order) => order.product_id === productId);
  }

  /** The product an order names, or its own order id. */
  static productId(input: SubmitOrderInput): string {
    return input.product_id ?? input.order_id;
  }

  create(input: SubmitOrderInput, productId: string, response: SubmitOrderOutput): Order {
    const now = new Date().toISOString();
    const order: Order = {
      ...input,
      product_id: productId,
      received_at: now,
      state: "queued",
      history: [{ at: now, state: "queued", note: "accepted" }],
      submit_response: response,
    };
    this.orders.set(input.order_id, order);
    void this.persist();
    return order;
  }

  update(orderId: string, patch: { state?: OrderState; stage?: string; note?: string; release?: string; history?: boolean }): Order {
    const order = this.orders.get(orderId);
    if (!order) throw new Error(`unknown order ${orderId}`);
    if (patch.state !== undefined) order.state = patch.state;
    if (patch.stage !== undefined) order.stage = patch.stage;
    if (patch.note !== undefined) order.note = patch.note;
    if (patch.release !== undefined) order.release = patch.release;
    if (patch.history !== false) {
      order.history.push({ at: new Date().toISOString(), state: order.state, stage: order.stage, note: patch.note });
      if (order.history.length > 200) order.history.splice(0, order.history.length - 200);
    }
    void this.persist();
    return order;
  }

  private persist(): Promise<void> {
    this.saving = this.saving.then(
      () => writeJsonAtomic(this.file, this.all()),
      () => writeJsonAtomic(this.file, this.all()),
    );
    return this.saving;
  }
}
