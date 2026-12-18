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
  /** How long a post-change delivery waits for a runtime directive before it is deferred and queued. */
  changeHoldMs?: number;
}

interface PendingChange {
  effectiveVirtualNow: string;
  ready: Promise<void>;
  release: () => void;
  /** Post-change deliveries that timed out of the short hold and must run once the change is active. */
  queued: Map<string, DeliverInput>;
}

function waitFor(promise: Promise<void>, ms: number): Promise<boolean> {
  if (ms <= 0) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(false);
    }, ms);
    void promise.then(() => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(true);
    });
  });
}

/**
 * Sends each delivery to the live version of a product, once per request_id:
 * a repeat returns the first answer and reaches no product. Every answer is
 * recorded with the version that served it.
 *
 * Around a change order, deliveries at or after the change's virtual time are
 * kept off the superseded version. They wait briefly for a runtime directive
 * (or a fast switch); if the change is still building, they are answered
 * `deferred` immediately and queued, then replayed once the change is active
 * (on the old version with directives, or on the new version after switch).
 */
export class TrafficChannel {
  private readonly results = new Map<string, DeliverOutput>();
  private readonly pending = new Map<string, Promise<DeliverOutput>>();
  private readonly changes = new Map<string, PendingChange>();

  constructor(private readonly deps: TrafficDeps) {}

  /** A change order has been accepted for a product. */
  beginChange(productId: string, effectiveVirtualNow: string): void {
    if (this.changes.has(productId)) return;
    let release!: () => void;
    const ready = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.changes.set(productId, { effectiveVirtualNow, ready, release, queued: new Map() });
  }

  /**
   * The changed behavior is active (or the change failed): release held
   * deliveries and replay any deferred ones against the current live target.
   */
  changeActive(productId: string): Promise<void> {
    const change = this.changes.get(productId);
    if (!change) return Promise.resolve();
    this.changes.delete(productId);
    change.release();
    const queued = [...change.queued.values()];
    if (queued.length === 0) return Promise.resolve();
    return this.replayQueued(queued);
  }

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
        await this.record(input, result);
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
    const deadline = this.deps.deadlineMs ?? 60_000;
    const started = Date.now();
    const change = this.changes.get(input.product_id);
    if (change && input.virtual_now >= change.effectiveVirtualNow) {
      const holdMs = Math.min(this.deps.changeHoldMs ?? 12_000, Math.max(0, deadline - 200));
      const released = await waitFor(change.ready, holdMs);
      if (!released && this.changes.get(input.product_id) === change) {
        const key = `${input.product_id}\u0000${input.request_id}`;
        change.queued.set(key, input);
        const target = this.deps.target(input.product_id);
        return {
          request_id: input.request_id,
          status: "deferred",
          ...(target ? { served_by_version: target.version } : {}),
          summary: "Change in progress; this delivery is queued for the version that will serve the change.",
        };
      }
    }
    return this.forwardNow(input, deadline, started);
  }

  private async forwardNow(input: DeliverInput, deadline = this.deps.deadlineMs ?? 60_000, started = Date.now()): Promise<DeliverOutput> {
    const target = this.deps.target(input.product_id);
    if (!target) {
      return { request_id: input.request_id, status: "rejected", summary: `no live version of ${input.product_id}` };
    }
    target.inFlight++;
    try {
      const response = await fetch(`${target.baseUrl}/handle`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ request_id: input.request_id, kind: input.kind, virtual_now: input.virtual_now, payload: input.payload }),
        signal: AbortSignal.timeout(Math.max(1, deadline - (Date.now() - started))),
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
        summary: `the product did not answer within ${deadline} ms: ${message.slice(0, 300)}`,
      };
    } finally {
      target.inFlight = Math.max(0, target.inFlight - 1);
    }
  }

  private async replayQueued(queued: DeliverInput[]): Promise<void> {
    for (const input of queued) {
      const result = await this.forwardNow(input);
      // Keep the first (deferred) answer in the idempotency cache: a repeat of
      // the same request_id must return the same answer. The final outcome is
      // recorded in the ledger and in the product's own journal.
      await this.record(input, result, true);
    }
  }

  private async record(input: DeliverInput, result: DeliverOutput, replayed = false): Promise<void> {
    await this.deps.ledger?.append("deliveries.jsonl", {
      request_id: input.request_id,
      product_id: input.product_id,
      kind: input.kind,
      virtual_now: input.virtual_now,
      received_at: new Date().toISOString(),
      ...(replayed ? { replayed: true } : {}),
      status: result.status,
      served_by_version: result.served_by_version,
      summary: result.summary,
    });
    await this.deps.ledger?.append("delivery_payloads.jsonl", {
      request_id: input.request_id,
      product_id: input.product_id,
      kind: input.kind,
      virtual_now: input.virtual_now,
      payload: input.payload,
      ...(replayed ? { replayed: true } : {}),
      result,
    });
  }
}
