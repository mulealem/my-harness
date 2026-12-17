import type { Ledger } from "../ledger/ledger.js";
import { DeliverInput, type DeliverOutput } from "../frontdoor/schemas.js";

/** What the channel may send traffic to: a running version with a base URL and an in-flight count. */
export interface TargetVersion {
  version: string;
  baseUrl: string;
  inFlight: number;
}

export interface TrafficDeps {
  target: (productId: string) => TargetVersion | undefined;
  ledger?: Ledger;
  /** How long one delivery may take at the product. */
  deadlineMs?: number;
}

/**
 * Sends each delivery to the live version of a product, once per request_id:
 * a repeat returns the first answer and reaches no product. Every answer is
 * recorded with the version that served it.
 */
export class TrafficChannel {
  private readonly results = new Map<string, DeliverOutput>();
  private readonly pending = new Map<string, Promise<DeliverOutput>>();

  constructor(private readonly deps: TrafficDeps) {}

  deliver(raw: DeliverInput): Promise<DeliverOutput> {
    const input = DeliverInput.parse(raw);
    const key = `${input.product_id}\u0000${input.request_id}`;
    const prior = this.results.get(key);
    if (prior) return Promise.resolve(prior);
    const inflight = this.pending.get(key);
    if (inflight) return inflight;
    const started = this.forward(input).then(
      async (result) => {
        this.results.set(key, result);
        this.pending.delete(key);
        if (this.results.size > 20_000) this.results.delete(this.results.keys().next().value as string);
        await this.deps.ledger?.append("deliveries.jsonl", {
          request_id: input.request_id,
          product_id: input.product_id,
          kind: input.kind,
          virtual_now: input.virtual_now,
          received_at: new Date().toISOString(),
          status: result.status,
          served_by_version: result.served_by_version,
          summary: result.summary,
        });
        return result;
      },
      (error: unknown) => {
        this.pending.delete(key);
        throw error;
      },
    );
    this.pending.set(key, started);
    return started;
  }

  private async forward(input: DeliverInput): Promise<DeliverOutput> {
    const target = this.deps.target(input.product_id);
    if (!target) {
      return { request_id: input.request_id, status: "rejected", summary: `no live version of ${input.product_id}` };
    }
    target.inFlight++;
    const started = Date.now();
    try {
      const response = await fetch(`${target.baseUrl}/handle`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ request_id: input.request_id, kind: input.kind, virtual_now: input.virtual_now, payload: input.payload }),
        signal: AbortSignal.timeout(this.deps.deadlineMs ?? 60_000),
      });
      const text = await response.text();
      if (!response.ok) {
        return {
          request_id: input.request_id,
          status: "rejected",
          served_by_version: target.version,
          summary: `the product answered HTTP ${response.status} after ${Date.now() - started} ms: ${text.slice(0, 500)}`,
        };
      }
      let body: Record<string, unknown>;
      try {
        body = JSON.parse(text) as Record<string, unknown>;
      } catch {
        return { request_id: input.request_id, status: "rejected", served_by_version: target.version, summary: `the product's answer was not JSON: ${text.slice(0, 200)}` };
      }
      const status = body.status === "handled" || body.status === "deferred" || body.status === "rejected" ? body.status : "rejected";
      const result: DeliverOutput = {
        request_id: input.request_id,
        status,
        served_by_version: target.version,
      };
      const summary = typeof body.summary === "string" ? body.summary : status === "rejected" ? "the product answered without a valid status" : undefined;
      if (summary !== undefined) result.summary = summary.slice(0, 2000);
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        request_id: input.request_id,
        status: "rejected",
        served_by_version: target.version,
        summary: `the product did not answer within ${this.deps.deadlineMs ?? 60_000} ms: ${message.slice(0, 300)}`,
      };
    } finally {
      target.inFlight = Math.max(0, target.inFlight - 1);
    }
  }
}
