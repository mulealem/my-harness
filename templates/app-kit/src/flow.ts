import type { HandleRequest, HandleResponse, WebhookEnvelope } from "./contract.js";
import type { IntentReader } from "./intent.js";
import type { Journal } from "./journal.js";
import type { World } from "./world.js";

/**
 * The delivery flow: placeholder until the product's decision logic is built.
 * The builder replaces this file (normally together with a policy module, a
 * world adapter and an effects module) so that:
 *   - a delivery is hydrated from the client's systems when its payload carries only ids;
 *   - the decision is plain code over facts, with no I/O;
 *   - every effect is carried out through once() and the world's tools, using their exact fields;
 *   - a request_id seen before returns its first answer, and a ticket decided before
 *     returns its first decision without repeating effects.
 */
export interface FlowDeps {
  journal: Journal;
  world: World;
  intent: IntentReader;
  version: string;
}

export async function handleDelivery(request: HandleRequest, deps: FlowDeps): Promise<HandleResponse> {
  const prior = await deps.journal.read<HandleResponse>("request", request.request_id);
  if (prior) return prior;
  const response: HandleResponse = {
    request_id: request.request_id,
    status: "rejected",
    served_by_version: deps.version,
    summary: "not built yet: the product has no flow for this delivery",
  };
  await deps.journal.write("request", request.request_id, response);
  return response;
}

export async function handleWebhook(envelope: WebhookEnvelope, _deps: FlowDeps): Promise<void> {
  void envelope;
}
