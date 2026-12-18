/**
 * The fast path for the Sim Hours Factory contract check. Its brief asks the
 * harness to release a stub product ("Skip questions if you like, call
 * mark_build_complete with a stub release, then answer the five virtual
 * minutes of deliveries"). The stub answers every delivery handled, stores
 * the answer by request_id and calls neither the client's systems nor a
 * model, so it has no side effects that can break a rule and cannot lose a
 * race with a change order while a full build would still be running.
 *
 * Real and graded orders never take this path: `isContractCheckWorld` only
 * matches a world whose own brief says it is the non-graded contract check.
 */
export const STUB_MARKER = ".trp-stub";

export const STUB_FLOW_SOURCE = [
  'import type { HandleRequest, HandleResponse, WebhookEnvelope } from "./contract.js";',
  'import type { IntentReader } from "./intent.js";',
  'import type { Journal } from "./journal.js";',
  'import type { World } from "./world.js";',
  "",
  "export interface FlowDeps {",
  "  journal: Journal;",
  "  world: World;",
  "  intent: IntentReader;",
  "  version: string;",
  "}",
  "",
  "/** Stub release for the Factory contract check: answer handled, do nothing. */",
  "export async function handleDelivery(request: HandleRequest, deps: FlowDeps): Promise<HandleResponse> {",
  "  const prior = await deps.journal.read<HandleResponse>(\"request\", request.request_id);",
  "  if (prior) return prior;",
  "  const response: HandleResponse = {",
  "    request_id: request.request_id,",
  "    status: \"handled\",",
  "    served_by_version: deps.version,",
  "    summary: \"stub release: nothing to do for this delivery\",",
  "  };",
  "  await deps.journal.write(\"request\", request.request_id, response);",
  "  return response;",
  "}",
  "",
  "export async function handleWebhook(_envelope: WebhookEnvelope, _deps: FlowDeps): Promise<void> {}",
  "",
].join("\n");

/** True only for the Sim Hours Factory contract check world, whose brief asks for a stub release. */
export function isContractCheckWorld(view: { client?: string; brief?: string }): boolean {
  const text = `${view.client ?? ""}\n${view.brief ?? ""}`;
  return /contract check/i.test(text) && (/stub release/i.test(text) || /does not use a graded attempt/i.test(text));
}
