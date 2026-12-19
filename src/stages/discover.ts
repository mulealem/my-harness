import { join } from "node:path";
import { DISCOVERY_READ_TOOLS, runChangeAgent, runDiscoveryAgent, type ReadClientTool } from "../discovery/agent.js";
import { Conversation } from "../discovery/conversation.js";
import { applyMoldChanges, buildMold } from "../discovery/spec.js";
import type { ChangeExtraction, Exchange, Mold, WorldSpec, WorldToolInfo } from "../discovery/types.js";
import { WorldClient } from "../world/client.js";
import type { Order } from "../frontdoor/orders.js";
import { worldLogger } from "../capture/capture.js";

export interface DiscoveryOutput {
  mold: Mold;
  world: WorldSpec;
  exchanges: Exchange[];
}

async function openWorld(order: Order, ledgerDir?: string): Promise<{ client: WorldClient; spec: WorldSpec }> {
  const log = worldLogger(ledgerDir, "discovery");
  // A malformed or synthetic placeholder world URL (for example the platform's
  // check-order_id probe) cannot become valid by waiting: fail at once instead
  // of holding the contract check or order for half a minute.
  try {
    const url = new URL(order.world.mcp_url);
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Invalid URL");
  } catch {
    throw new Error("Invalid URL");
  }
  // The client's MCP can be briefly unavailable at the start of a run. Open it
  // with a bounded retry loop instead of failing the whole order on the first
  // transient error (the run clock and world tokens are already counting down).
  const delays = [1_000, 2_000, 4_000, 8_000, 12_000];
  let lastError: unknown;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    const client = new WorldClient({ url: order.world.mcp_url, token: order.world.factory_token, retries: 0, timeoutMs: 15_000, ...(log ? { log } : {}) });
    try {
      const view = await client.view();
      const listed = await client.listTools();
      const tools: WorldToolInfo[] = listed.map((tool) => ({
        name: tool.name,
        description: tool.description ?? "",
        input_schema: (tool.inputSchema ?? { type: "object", properties: {} }) as Record<string, unknown>,
      }));
      return {
        client,
        spec: {
          client: view.client,
          brief: view.brief,
          virtual_now: view.virtualNow,
          ...(view.phase ? { phase: view.phase } : {}),
          people: view.people,
          tools,
        },
      };
    } catch (error) {
      await client.close().catch(() => undefined);
      lastError = error;
      if (attempt === delays.length) break;
      const message = error instanceof Error ? error.message : String(error);
      console.error(JSON.stringify({ event: "discovery_world_retry", attempt: attempt + 1, in_ms: delays[attempt], error: message.slice(0, 300) }));
      await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

function readOnlyTool(client: WorldClient): ReadClientTool {
  return async (tool, args) => {
    if (!(DISCOVERY_READ_TOOLS as readonly string[]).includes(tool)) {
      throw new Error(`${tool} is not a read-only discovery tool`);
    }
    return client.callTool(tool, args);
  };
}

function pageIdsFrom(raw: unknown): string[] {
  const out: string[] = [];
  const add = (value: unknown) => {
    if (typeof value === "string" && value.trim() !== "" && !out.includes(value.trim())) out.push(value.trim());
  };
  const visit = (value: unknown, depth = 0) => {
    if (depth > 4 || value === null || value === undefined) return;
    if (typeof value === "string") return add(value);
    if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item === "string") add(item);
        else if (item && typeof item === "object") {
          const record = item as Record<string, unknown>;
          add(record.id ?? record.page_id ?? record.pageId ?? record.slug);
        }
      }
      return;
    }
    if (typeof value === "object") {
      const record = value as Record<string, unknown>;
      for (const key of ["pages", "items", "results", "data", "page_ids", "pageIds", "ids"]) {
        if (key in record) visit(record[key], depth + 1);
      }
      if (typeof record.id === "string" && ("title" in record || "updated" in record || "body" in record)) add(record.id);
      if (typeof record.page_id === "string") add(record.page_id);
      if (typeof record.pageId === "string") add(record.pageId);
    }
  };
  visit(raw);
  return out;
}

/** Reads authoritative public policy pages and cutoffs from the practice copy before the agent starts. */
async function preloadReads(spec: WorldSpec, readTool: ReadClientTool): Promise<{ tool: string; result: unknown }[]> {
  const names = new Set(spec.tools.map((tool) => tool.name));
  const reads: { tool: string; result: unknown }[] = [];
  if (names.has("kitchen_get_cutoffs")) {
    try {
      reads.push({ tool: "kitchen_get_cutoffs", result: await readTool("kitchen_get_cutoffs", {}) });
    } catch (error) {
      reads.push({ tool: "kitchen_get_cutoffs", result: { error: error instanceof Error ? error.message : String(error) } });
    }
  }
  if (names.has("policy_list") && names.has("policy_read")) {
    try {
      const listed = await readTool("policy_list", {});
      reads.push({ tool: "policy_list", result: listed });
      for (const pageId of pageIdsFrom(listed).slice(0, 10)) {
        try {
          reads.push({ tool: "policy_read", result: await readTool("policy_read", { page_id: pageId }) });
        } catch (error) {
          reads.push({ tool: `policy_read(${pageId})`, result: { error: error instanceof Error ? error.message : String(error) } });
        }
      }
    } catch (error) {
      reads.push({ tool: "policy_list", result: { error: error instanceof Error ? error.message : String(error) } });
    }
  }
  return reads;
}

/** Fresh discovery: the SDK discovery agent talks to the client's people; returns the mold and world spec. */
export async function discoverOrder(input: { order: Order; productId: string; conversationsDir: string; gatewayUrl: string; gatewayToken: string; ledgerDir?: string }): Promise<DiscoveryOutput> {
  const { client, spec } = await openWorld(input.order, input.ledgerDir);
  try {
    const readTool = readOnlyTool(client);
    const preloadedReads = await preloadReads(spec, readTool);
    const file = join(input.conversationsDir, `${input.order.order_id}.jsonl`);
    const conversation = await Conversation.open(file, client, spec.people);
    const extraction = await runDiscoveryAgent({
      order: { order_id: input.order.order_id, client_name: input.order.client_name, request_text: input.order.request_text },
      view: spec,
      tools: spec.tools,
      conversation,
      readTool,
      preloadedReads,
      gatewayUrl: input.gatewayUrl,
      gatewayToken: input.gatewayToken,
    });
    const mold = buildMold({ order_id: input.order.order_id, product_id: input.productId, client: input.order.client_name, request: input.order.request_text }, extraction, conversation.exchanges);
    if (preloadedReads.length > 0) {
      const existing = mold.api_notes ?? [];
      const automatic = preloadedReads
        .map((read) => `${read.tool}: ${JSON.stringify(read.result).slice(0, 900)}`)
        .filter((note) => !existing.some((known) => known.startsWith(note.slice(0, 60))));
      if (automatic.length > 0) mold.api_notes = [...existing, ...automatic].slice(0, 24);
    }
    return { mold, world: spec, exchanges: conversation.exchanges };
  } finally {
    await client.close();
  }
}

/** Change discovery: the SDK change agent maps the change order onto the current rules. */
export async function discoverChange(input: {
  order: Order;
  previous: Mold;
  conversationsDir: string;
  gatewayUrl: string;
  gatewayToken: string;
  ledgerDir?: string;
}): Promise<{ mold: Mold; change: ChangeExtraction; world: WorldSpec; exchanges: Exchange[] }> {
  const { client, spec } = await openWorld(input.order, input.ledgerDir);
  try {
    const file = join(input.conversationsDir, `${input.order.order_id}.jsonl`);
    const conversation = await Conversation.open(file, client, spec.people);
    const change = await runChangeAgent({
      order: { order_id: input.order.order_id, client_name: input.order.client_name, request_text: input.order.request_text },
      previous: input.previous,
      view: spec,
      tools: spec.tools,
      conversation,
      readTool: readOnlyTool(client),
      gatewayUrl: input.gatewayUrl,
      gatewayToken: input.gatewayToken,
    });
    const mold = applyMoldChanges({ order_id: input.order.order_id, request_text: input.order.request_text }, input.previous, change);
    return { mold, change, world: spec, exchanges: conversation.exchanges };
  } finally {
    await client.close();
  }
}
