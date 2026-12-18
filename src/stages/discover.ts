import { join } from "node:path";
import { runChangeAgent, runDiscoveryAgent } from "../discovery/agent.js";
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
  const client = new WorldClient({ url: order.world.mcp_url, token: order.world.factory_token, ...(log ? { log } : {}) });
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
}

/** Fresh discovery: the SDK discovery agent talks to the client's people; returns the mold and world spec. */
export async function discoverOrder(input: { order: Order; productId: string; conversationsDir: string; gatewayUrl: string; gatewayToken: string; ledgerDir?: string }): Promise<DiscoveryOutput> {
  const { client, spec } = await openWorld(input.order, input.ledgerDir);
  try {
    const file = join(input.conversationsDir, `${input.order.order_id}.jsonl`);
    const conversation = await Conversation.open(file, client, spec.people);
    const extraction = await runDiscoveryAgent({
      order: { order_id: input.order.order_id, client_name: input.order.client_name, request_text: input.order.request_text },
      view: spec,
      tools: spec.tools,
      conversation,
      gatewayUrl: input.gatewayUrl,
      gatewayToken: input.gatewayToken,
    });
    const mold = buildMold({ order_id: input.order.order_id, product_id: input.productId, client: input.order.client_name, request: input.order.request_text }, extraction, conversation.exchanges);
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
      gatewayUrl: input.gatewayUrl,
      gatewayToken: input.gatewayToken,
    });
    const mold = applyMoldChanges({ order_id: input.order.order_id, request_text: input.order.request_text }, input.previous, change);
    return { mold, change, world: spec, exchanges: conversation.exchanges };
  } finally {
    await client.close();
  }
}
