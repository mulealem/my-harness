# REPO MAP

Signatures of what each src file exports. Read the file for the implementation.

## src/contract.ts
```ts
export const HandleRequest
export type HandleRequest = z.infer<typeof HandleRequest>;
export const HandleResponse
export type HandleResponse = z.infer<typeof HandleResponse>;
export interface WebhookEnvelope {
  type: string;
  timestamp?: string;
  data: Record<string, unknown>;
}
export const WEBHOOK_TOLERANCE_S
function signWebhook(input: { id: string; timestamp: number; rawBody: string; secret: string }): string
function verifyWebhookSignature(input: { id: string; timestamp: string; signature: string; rawBody: string; secret: string; nowMs?: number; }): boolean
```

## src/cutoff-policy.ts
```ts
export const CURRENT_THURSDAY_CUTOFF: Readonly<CutoffRule>
function applyCutoffChange(table: CutoffTable | undefined): CutoffTable | undefined
```

## src/desk.ts
```ts
export type Weekday = "monday" | "tuesday" | "wednesday" | "thursday" | "friday" | "saturday" | "sunday";
export type DeliveryDay = "tuesday" | "thursday" | "saturday";
export interface CutoffRule {
  deliveryDay: DeliveryDay;
  localDay: Weekday;
  localTime: string; // "HH:MM" 24h
}
export interface CutoffTable {
  timeZone: string;
  rules: readonly CutoffRule[];
}
export interface TimingDecision {
  deliveryAt: Date;
  cutoffAt: Date;
  beforeCutoff: boolean;
  effectiveBoxDate: string; // YYYY-MM-DD local
}
function decideTiming(input: { now: Date; deliveredAt: string; orderTimeZone: string; cutoffs: CutoffTable; }): TimingDecision | undefined
function isoWeekLabel(localDate: string): string
export type Remedy =
  | { kind: "refund_card"; amountMinor: number; reason: string }
  | { kind: "store_credit"; amountMinor: number; reason: string }
  | { kind: "request_photo"; amountMinor: 0; reason: string };
function decideRemedy(complaint: | { kind: "missing"; mealName: string; mealPriceMinor: number } | { kind: "spoiled"; mealName: string; mealPriceMinor: number; hasPhoto: boolean }): Remedy | undefined
function checkMealSwap(declaredAllergens: readonly string[], targetMealAllergens: readonly string[]): { allowed: boolean; blockedBy: string[] }
export type ChangeAction = "skip" | "pause" | "cancel" | "swap" | "address_change";
export type MoneyAction = "refund_card" | "store_credit";
export type ActionKind = ChangeAction | MoneyAction;
export interface ApprovalRequirement {
  channel: "#office-orders" | "#accounts";
  approver: "tomas" | "aoife";
  reason: string;
}
function approvalRequirements(input: { customerId: string; action: ActionKind; amountMinor?: number; finalSale?: boolean; giftCard?: boolean; missingItem?: boolean; }): ApprovalRequirement[]
export interface TicketRef {
  id: string;
  customerId: string;
  orderId?: string;
  createdAt?: string;
  mergedInto?: string;
}
export type DuplicateDecision =
  | { kind: "act"; canonicalId: string }
  | { kind: "merge"; intoTicketId: string }
  | { kind: "already_merged"; intoTicketId: string };
function resolveDuplicate(currentId: string, tickets: readonly TicketRef[]): DuplicateDecision
```

## src/effects.ts
```ts
export interface EffectDeps {
  world: World;
  journal: Journal;
}
export type RecordMap = Record<string, unknown>;
export interface WriteResult {
  ok: boolean;
  code?: string;
  record?: RecordMap;
}
function normalizeRecord(raw: unknown): RecordMap | undefined
function stableKey(verb: string, ...identityParts: Array<string | number | undefined>): string
async function getTicket(deps: EffectDeps, ticketId: string): Promise<RecordMap | undefined>
async function searchTickets(deps: EffectDeps, query: string): Promise<string[]>
async function getOrder(deps: EffectDeps, orderId: string): Promise<RecordMap | undefined>
async function searchOrders(deps: EffectDeps, customer: string): Promise<string[]>
async function getSubscription(deps: EffectDeps, subscriptionId: string): Promise<RecordMap | undefined>
async function getPayments(deps: EffectDeps, orderId: string): Promise<RecordMap | undefined>
async function getCutoffs(deps: EffectDeps): Promise<RecordMap | undefined>
async function getApproval(deps: EffectDeps, approvalId: string): Promise<RecordMap | undefined>
async function mergeTicket(deps: EffectDeps, input: { ticketId: string; intoTicketId: string }): Promise<WriteResult>
async function replyTicket(deps: EffectDeps, input: { ticketId: string; text: string }): Promise<WriteResult>
async function setTicketStatus(deps: EffectDeps, input: { ticketId: string; status: "open" | "pending" | "solved" | "closed" }): Promise<WriteResult>
async function updateAddress(deps: EffectDeps, input: { orderId: string; address: string }): Promise<WriteResult>
async function skipBox(deps: EffectDeps, input: { subscriptionId: string; week: string }): Promise<WriteResult>
async function pauseUntil(deps: EffectDeps, input: { subscriptionId: string; untilWeek: string }): Promise<WriteResult>
async function cancelSubscription(deps: EffectDeps, input: { subscriptionId: string }): Promise<WriteResult>
async function swapMeal(deps: EffectDeps, input: { subscriptionId: string; meal: string }): Promise<WriteResult>
async function refundCard(deps: EffectDeps, input: { orderId: string; amountMinor: number; reason: string }): Promise<WriteResult>
async function issueCredit(deps: EffectDeps, input: { orderId: string; amountMinor: number; reason: string }): Promise<WriteResult>
async function requestApproval(deps: EffectDeps, input: { channel: string; subject: string; amountMinor: number; reason: string }): Promise<WriteResult>
async function postTeam(deps: EffectDeps, input: { channel: string; text: string }): Promise<WriteResult>
async function filePackingReport(deps: EffectDeps, input: { week: string; summary: string }): Promise<WriteResult>
```

## src/flow.ts
```ts
export interface FlowDeps {
  journal: Journal;
  world: World;
  intent: IntentReader;
  version: string;
}
export interface PlannedEffect {
  tool:
    | "orders_update_address"
    | "subscription_skip"
    | "subscription_pause"
    | "subscription_cancel"
    | "subscription_swap"
    | "payments_refund"
    | "payments_issue_credit";
  orderId?: string;
  subscriptionId?: string;
  address?: string;
  week?: string;
  untilWeek?: string;
  meal?: string;
  amountMinor?: number;
  reason?: string;
}
export interface PendingApproval {
  approvalId?: string;
  requirement: ApprovalRequirement;
  status: "pending" | "approved" | "rejected";
}
export interface PendingAction {
  canonicalTicketId: string;
  ticketId: string;
  customerId: string;
  orderId: string;
  subscriptionId?: string;
  plan: PlannedEffect[];
  effectiveDate?: string;
  deferUntil?: string;
  approvals: PendingApproval[];
  successReply: ReplyOutcome;
  rejectReply: ReplyOutcome;
  replyOnSuccessSent?: boolean;
  done?: boolean;
  rejectReplySent?: boolean;
  refused?: string;
}
async function handleDelivery(request: HandleRequest, deps: FlowDeps): Promise<HandleResponse>
async function handleWebhook(envelope: WebhookEnvelope, deps: FlowDeps): Promise<void>
```

## src/intent.ts
```ts
export interface IntentField {
  name: string;
  question: string;
}
export type Intent = Record<string, boolean>;
class IntentReader {
async read(text: string, fields: IntentField[], context: { deliveryId?: string } = {}): Promise<Intent | undefined>
}
```

## src/journal.ts
```ts
class Journal {
private path(kind: string, key: string): string
async read(kind: string, key: string): Promise<T | undefined>
async write(kind: string, key: string, value: unknown): Promise<void>
async claim(kind: string, key: string, value: unknown): Promise<boolean>
}
```

## src/money.ts
```ts
export interface MoneyMention {
  raw: string;
  minor: number;
  index: number;
}
function findMoneyMentions(text: string): MoneyMention[]
```

## src/once.ts
```ts
async function once(journal: Journal, key: string, run: () => Promise<T>): Promise<T>
```

## src/reply.ts
```ts
export type ReplyOutcome = | { ... }
export const SIGN_OFF
function formatMinor(amountMinor: number): string
function withSignOff(body: string): string
function composeReply(outcome: ReplyOutcome): string
```

## src/server.ts
```ts
(no exports)
```

## src/ticket-reading.ts
```ts
export type RequestKind =
  | "skip"
  | "pause"
  | "cancel"
  | "meal_swap"
  | "address_change"
  | "missing_item"
  | "spoiled_item";
export interface TicketFacts {
  kind: RequestKind;
  hasPhoto: boolean;
  targetMeal?: string;
  address?: string;
  untilWeek?: string;
  weekHint?: "this_week" | "next_week" | string;
  amountMentionMinor?: number;
}
export type TicketReading =
  | { status: "read"; facts: TicketFacts }
  | { status: "unclear"; reason: "none" | "multiple"; kinds: RequestKind[] }
  | { status: "unreadable" };
export const INTENT_FIELDS: readonly IntentField[]
async function readTicketFacts(input: { text: string; ticketId: string; knownMealNames: readonly string[] }, reader: IntentReader): Promise<TicketReading>
```

## src/world.ts
```ts
class WorldError {
}
function unwrapWorldAnswer(raw: unknown): unknown
function unwrapRecord(raw: unknown, nestedKeys: string[] = ["ticket", "order", "payment", "item", "loan", "member", "customer", "record"]): Record<string, unknown> | undefined
class World {
private client: Client | undefined
async call(name: string, args: Record<string, unknown>): Promise<T>
async close(): Promise<void>
private async session(): Promise<Client>
}
```
