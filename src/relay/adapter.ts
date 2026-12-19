import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Frontdoor } from "../frontdoor/frontdoor.js";
import { newWebhookId, signedHeaders } from "../frontdoor/webhooks.js";
import { logEvent } from "../util/log.js";
import { capture } from "../capture/capture.js";

/**
 * The Sim Hours Relay transport: the harness connects out and long-polls the
 * relay (no public address needed). Items are `call` (a Factory tool call),
 * `health` (describe), `webhook` (an event for the live product) or `probe`.
 * The relay carries no Standard Webhooks signature; a webhook item is signed
 * here with the world's secret as it would be over HTTPS.
 */
export interface RelayItem {
  message_id?: string;
  messageId?: string;
  id?: string;
  kind?: string;
  item_kind?: string;
  tool?: string;
  name?: string;
  method?: string;
  args?: unknown;
  arguments?: unknown;
  input?: unknown;
  params?: unknown;
  call?: Record<string, unknown>;
  request?: Record<string, unknown> | string;
  type?: string;
  webhook_type?: string;
  event_type?: string;
  webhook_id?: string;
  body?: unknown;
  data?: unknown;
  payload?: unknown;
  product_id?: string;
  url?: string;
  endpoint_url?: string;
  endpoint?: string;
}

export interface WebhookTarget {
  productId: string;
  version: string;
  baseUrl: string;
  secret: string;
}

export interface RelayOptions {
  url: string;
  key: string;
  frontdoor: Frontdoor;
  webhookTarget: (productHint?: string) => WebhookTarget | undefined;
  waitSeconds?: number;
  onEvent?: (event: Record<string, unknown>) => void;
  /** Where raw inbound items and outbound replies are captured (ledger dir). */
  ledgerDir?: string;
}

class RelayConnection {
  private client: Client;
  private toolNames = new Set<string>();

  private constructor(
    private readonly opts: RelayOptions,
    private readonly mcp: Client,
  ) {
    this.client = mcp;
  }

  static async connect(opts: RelayOptions): Promise<RelayConnection> {
    const mcp = new Client({ name: "trp-sdk-harness", version: "0.1.0" });
    await mcp.connect(new StreamableHTTPClientTransport(new URL(opts.url), { requestInit: { headers: { Authorization: `Bearer ${opts.key}` } } }));
    const conn = new RelayConnection(opts, mcp);
    const listed = await mcp.listTools();
    conn.toolNames = new Set(listed.tools.map((tool) => tool.name));
    return conn;
  }

  tools(): string[] {
    return [...this.toolNames];
  }

  async call(name: string, args: Record<string, unknown>): Promise<unknown> {
    const result = (await this.client.callTool({ name, arguments: args }, undefined, { timeout: 40_000 })) as {
      isError?: boolean;
      content?: { type: string; text?: string }[];
      structuredContent?: unknown;
    };
    const text = result.content?.find((block) => block.type === "text")?.text ?? "";
    if (result.isError) throw new Error(text || `relay ${name} failed`);
    if (result.structuredContent !== undefined) return result.structuredContent;
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }

  async close(): Promise<void> {
    await this.client.close().catch(() => undefined);
  }
}

export class RelayAdapter {
  private stopped = false;
  private connection: RelayConnection | undefined;

  constructor(private readonly opts: RelayOptions) {}

  setFrontdoor(frontdoor: Frontdoor): void {
    this.opts.frontdoor = frontdoor;
  }

  async run(signal?: AbortSignal): Promise<void> {
    this.connection = await RelayConnection.connect(this.opts);
    logEvent("relay_listening", { relay_url: this.opts.url, tools: this.connection.tools() });
    const wait = Math.max(0, Math.min(25, this.opts.waitSeconds ?? 20));
    const deliveries = new Set<Promise<void>>();
    let inflight: Promise<unknown> | undefined;
    const startPoll = () => {
      inflight = this.connection!.call("endpoint_inbox_next", { wait_s: wait });
      void inflight.catch(() => undefined);
    };
    startPoll();
    while (!this.stopped && signal?.aborted !== true) {
      const current = inflight;
      if (!current) {
        startPoll();
        continue;
      }
      let polled: unknown;
      try {
        polled = await current;
      } catch (error) {
        this.record({ event: "relay_poll_error", error: error instanceof Error ? error.message : String(error) });
        await new Promise((resolve) => setTimeout(resolve, 1_500));
        if (!this.stopped) startPoll();
        continue;
      }
      startPoll(); // keep the next poll waiting while this item is worked on
      for (const item of extractItems(polled)) await this.handlePaced(item, deliveries);
    }
    await Promise.allSettled([...deliveries]);
  }

  /** Deliveries run concurrently (Sim Hours has up to several drivers in flight) up to a small cap; control items stay sequential. */
  private async handlePaced(item: RelayItem, deliveries: Set<Promise<void>>): Promise<void> {
    if (!isDeliverItem(item)) {
      await this.handleItem(item);
      return;
    }
    const limit = Math.max(1, Number(process.env.RELAY_DELIVER_CONCURRENCY ?? 8));
    while (deliveries.size >= limit) await Promise.race(deliveries);
    const task = this.handleItem(item).catch((error: unknown) => {
      this.record({ event: "relay_deliver_error", error: error instanceof Error ? error.message : String(error) });
    });
    const tracked = task.finally(() => deliveries.delete(tracked));
    deliveries.add(tracked);
  }

  stop(): void {
    this.stopped = true;
  }

  async close(): Promise<void> {
    this.stopped = true;
    await this.connection?.close();
  }

  private record(fields: Record<string, unknown>): void {
    if (this.opts.onEvent) this.opts.onEvent(fields);
    logEvent(String(fields.event ?? "relay"), fields);
  }

  async handleItem(item: RelayItem): Promise<void> {
    await capture(this.opts.ledgerDir, "simhours_items.jsonl", { direction: "in", item });
    const messageId = String(item.message_id ?? item.messageId ?? item.id ?? "");
    const kind = String(item.kind ?? item.item_kind ?? "").toLowerCase();
    if (!messageId) return;
    this.record({ event: "relay_item", message_id: messageId, kind, ...(typeof item.tool === "string" ? { tool: item.tool } : {}) });
    if (this.connection?.tools().includes("endpoint_inbox_ack")) {
      this.connection.call("endpoint_inbox_ack", { message_id: messageId }).catch((error: unknown) =>
        this.record({ event: "relay_ack_error", message_id: messageId, error: error instanceof Error ? error.message : String(error) }),
      );
    }
    try {
      const output = await this.dispatch(kind, item);
      await this.reply(messageId, { output });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.reply(messageId, { error: message.slice(0, 2_000) });
    }
  }

  private async reply(messageId: string, body: { output?: unknown; error?: string }): Promise<void> {
    const args: Record<string, unknown> = { message_id: messageId };
    if (body.error !== undefined) {
      const code = /^([a-z][a-z0-9_.]{0,63})/.exec(body.error)?.[1] ?? "relay_item_error";
      args.error = { code, message: body.error.slice(0, 480) };
    } else {
      args.output = body.output ?? {};
    }
    await capture(this.opts.ledgerDir, "simhours_items.jsonl", { direction: "out", reply: args });
    // A reply lost to a brief relay/nginx hiccup becomes an endpoint_timeout on
    // Sim Hours. Retry transient failures a few times with backoff.
    const delays = [250, 600, 1_200, 2_000];
    let lastError: unknown;
    for (let attempt = 0; attempt <= delays.length; attempt++) {
      try {
        await this.connection!.call("endpoint_reply", args);
        return;
      } catch (error) {
        lastError = error;
        const message = error instanceof Error ? error.message : String(error);
        const transient = /fetch failed|500|502|503|504|service_unavailable|internal|server is busy|timed?\s*out|econn|socket hang up/i.test(message);
        if (!transient || attempt === delays.length) break;
        await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
      }
    }
    this.record({ event: "relay_reply_error", message_id: messageId, error: lastError instanceof Error ? lastError.message : String(lastError) });
  }

  private async dispatch(kind: string, item: RelayItem): Promise<unknown> {
    if (kind === "health") {
      if (typeof item.tool === "string" && item.tool !== "describe") return this.callTool(item.tool, asArgs(item.args ?? item.arguments));
      return this.opts.frontdoor.describe();
    }
    if (kind === "call") {
      const { tool, args } = extractCall(item);
      return this.callTool(tool, args);
    }
    if (kind === "webhook") return this.forwardWebhook(item);
    if (kind === "probe") return this.probe(item);
    throw new Error(`unknown relay item kind: ${kind || "(none)"}`);
  }

  private async callTool(tool: string, args: Record<string, unknown>): Promise<unknown> {
    const known = ["describe", "submit_order", "order_status", "deliver"];
    if (!known.includes(tool)) throw new Error(`unknown_tool: no tool named ${tool}; the contract's tools are ${known.join(", ")}`);
    const output = await this.opts.frontdoor.callTool(tool, args);
    if (tool === "submit_order") this.record({ event: "relay_call", tool, output });
    return output;
  }

  private async forwardWebhook(item: RelayItem): Promise<unknown> {
    const type = String(item.type ?? item.webhook_type ?? item.event_type ?? "");
    if (!type) return { delivered: false, error: "the webhook item names no type" };
    let body: unknown = item.body ?? item.data ?? item.payload ?? {};
    if (typeof body === "string") {
      try {
        body = JSON.parse(body);
      } catch {
        body = { text: body };
      }
    }
    const bodyRecord = (body !== null && typeof body === "object" ? body : {}) as Record<string, unknown>;
    const data = (bodyRecord.data !== null && typeof bodyRecord.data === "object" ? bodyRecord.data : bodyRecord) as Record<string, unknown>;
    const target = this.opts.webhookTarget(typeof item.product_id === "string" ? item.product_id : undefined);
    if (!target) return { delivered: false, error: "no live version of the product to deliver the webhook to" };
    const raw = JSON.stringify({ type, timestamp: new Date().toISOString(), data });
    const id = [item.webhook_id, item.id].find((value): value is string => typeof value === "string" && value !== "") ?? newWebhookId();
    const headers = signedHeaders({ id, rawBody: raw, secret: target.secret });
    try {
      const response = await fetch(`${target.baseUrl}/webhook`, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: raw,
        signal: AbortSignal.timeout(10_000),
      });
      const text = await response.text();
      this.record({ event: "relay_webhook", type, product_id: target.productId, version: target.version, status: response.status });
      return { delivered: response.ok, status: response.status, version: target.version, body: text.slice(0, 500) };
    } catch (error) {
      return { delivered: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  private async probe(item: RelayItem): Promise<unknown> {
    const request = item.request;
    const fromRequest = typeof request === "string" ? request : request && typeof request === "object" ? [request.url, request.endpoint_url, request.endpoint].find((v): v is string => typeof v === "string") : undefined;
    const url = [fromRequest, item.url, item.endpoint_url, item.endpoint].find((value): value is string => typeof value === "string" && /^https?:\/\//.test(value));
    if (url) {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
        const text = await response.text();
        let body: unknown = text.slice(0, 4_000);
        try {
          body = JSON.parse(text) as unknown;
        } catch {
          // not JSON
        }
        return { ok: response.ok, status: response.status, body };
      } catch (error) {
        return { ok: false, status: 0, body: error instanceof Error ? error.message : String(error) };
      }
    }
    const target = this.opts.webhookTarget(typeof item.product_id === "string" ? item.product_id : undefined);
    if (target) {
      try {
        const response = await fetch(`${target.baseUrl}/health`, { signal: AbortSignal.timeout(5_000) });
        return { ok: response.ok, status: response.status, version: target.version };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    }
    return this.opts.frontdoor.describe();
  }
}

function isDeliverItem(item: RelayItem): boolean {
  const kind = String(item.kind ?? item.item_kind ?? "").toLowerCase();
  if (kind !== "call") return false;
  try {
    return extractCall(item).tool === "deliver";
  } catch {
    return false;
  }
}

export function extractItems(result: unknown): RelayItem[] {
  if (result === undefined || result === null) return [];
  if (Array.isArray(result)) return result.filter((item): item is RelayItem => typeof item === "object" && item !== null);
  if (typeof result !== "object") return [];
  const record = result as Record<string, unknown>;
  for (const key of ["items", "messages", "inbox"]) {
    if (Array.isArray(record[key])) return (record[key] as unknown[]).filter((item): item is RelayItem => typeof item === "object" && item !== null);
  }
  if (typeof record.message_id === "string" || typeof record.messageId === "string") return [record as RelayItem];
  if (record.item !== null && typeof record.item === "object") return [record.item as RelayItem];
  if (record.message !== null && typeof record.message === "object") return [record.message as RelayItem];
  return [];
}

export function extractCall(item: RelayItem): { tool: string; args: Record<string, unknown> } {
  const nested = (item.call ?? item.request ?? {}) as Record<string, unknown>;
  const tool = [item.tool, item.name, item.method, nested.tool, nested.name, nested.method].find((value): value is string => typeof value === "string" && value !== "");
  if (!tool) throw new Error(`a call item names no tool (keys: ${Object.keys(item).join(", ")})`);
  const candidates = [item.args, item.arguments, item.input, item.params, nested.args, nested.arguments, nested.input, nested.params];
  const args = candidates.find((value): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)) ?? {};
  return { tool, args };
}

function asArgs(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}
