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

## src/effects.ts
```ts
export interface EffectsDeps {
  journal: Journal;
  world: WorldCaller;
}
export interface ApprovalRequestInput {
  channel: "#accounts" | "#office-orders" | string;
  reason: string;
  amountMinor: number;
}
function effectKey(ticketId: string, action: string): string
async function mergeDuplicate(deps: EffectsDeps, duplicateTicketId: string, intoTicketId: string): Promise<unknown>
async function replyTicket(deps: EffectsDeps, ticketId: string, text: string, purpose: string = "reply"): Promise<unknown>
async function setTicketStatus(deps: EffectsDeps, ticketId: string, status: "open" | "pending" | "solved" | "closed"): Promise<unknown>
async function updateAddress(deps: EffectsDeps, ticketId: string, orderId: string, address: string): Promise<unknown>
async function skipSubscription(deps: EffectsDeps, ticketId: string, subscriptionId: string, week: string): Promise<unknown>
async function pauseSubscription(deps: EffectsDeps, ticketId: string, subscriptionId: string, untilWeek: string): Promise<unknown>
async function cancelSubscription(deps: EffectsDeps, ticketId: string, subscriptionId: string): Promise<unknown>
async function swapSubscription(deps: EffectsDeps, ticketId: string, subscriptionId: string, meal: string): Promise<unknown>
async function refundPayment(deps: EffectsDeps, ticketId: string, orderId: string, amountMinor: number, reason: string): Promise<unknown>
async function issueCredit(deps: EffectsDeps, ticketId: string, orderId: string, amountMinor: number, reason: string): Promise<unknown>
async function requestApproval(deps: EffectsDeps, ticketId: string, requirement: ApprovalRequestInput): Promise<string | undefined>
async function getApproval(deps: EffectsDeps, approvalId: string): Promise<Record<string, unknown> | undefined>
async function postTeamchat(deps: EffectsDeps, ticketId: string, channel: string, text: string): Promise<unknown>
```

## src/facts.ts
```ts
export interface WorldCaller {
  call<T = Record<string, unknown>>(name: string, args: Record<string, unknown>): Promise<T>;
}
export interface IntentSource {
  read(text: string, fields: IntentField[], context?: { deliveryId?: string }): Promise<Intent | undefined>;
}
export type IntentInput = IntentSource | Intent | undefined;
export interface FactsDeps {
  world?: WorldCaller;
  /** Alias allowing a World instance to be passed directly. */
  call?: WorldCaller["call"];
  intent?: IntentInput;
  deliveryId?: string;
  [key: string]: unknown;
}
export interface ComplaintReadResult extends MessageFacts {
  message: MessageFacts;
  unresolved?: UnresolvedReason;
}
async function readComplaintFacts(ticket: TicketRecord | undefined, order: OrderFacts | undefined, subscription: SubscriptionFacts | undefined, text: string | undefined, intent: IntentInput): Promise<ComplaintReadResult>
async function readTicketFacts(deps: FactsDeps, ticketId: string | undefined, orderId: string | undefined): Promise<RequestFacts>
```

## src/flow.ts
```ts
export interface FlowDeps {
  journal: Journal;
  world: World;
  intent: IntentReader;
  version: string;
}
async function handleDelivery(request: HandleRequest, deps: FlowDeps): Promise<HandleResponse>
async function handleWebhook(envelope: WebhookEnvelope, deps: FlowDeps): Promise<void>
```

## src/followup.ts
```ts
export interface FollowupDeps {
  journal: Journal;
  world: World;
  version?: string;
  intent?: unknown;
}
async function handleApprovalDecided(envelope: WebhookEnvelope, deps: FollowupDeps): Promise<void>
async function handleRefundSettled(envelope: WebhookEnvelope, deps: FollowupDeps): Promise<void>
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
async list(kind: string): Promise<T[]>
}
```

## src/money.ts
```ts
export interface MoneyMention {
  raw: string;
  minor: number;
  index: number;
}
function parseMajorMoney(value: unknown): number | undefined
function moneyToMinor(value: unknown, unit: "minor" | "major" | "auto" = "auto"): number | undefined
function findMoneyMentions(text: string): MoneyMention[]
```

## src/once.ts
```ts
async function once(journal: Journal, key: string, run: () => Promise<T>): Promise<T>
```

## src/replies.ts
```ts
export const SIGN_OFF
function composeReply(outcome: unknown): string
```

## src/routine.ts
```ts
export interface RoutineDeps {
  journal: Journal;
  world: WorldCaller;
  version?: string;
}
async function buildPackingSummary(journal: Journal, week: string): Promise<string>
async function drainQueuedCancellations(deps: RoutineDeps, nowUtc: string): Promise<string[]>
function stopQueuedDrainScheduler(journal: Journal): void
function startQueuedDrainScheduler(deps: RoutineDeps, options: { intervalMs?: number } = {}): void
async function handlePackingReportRequest(request: HandleRequest, deps: RoutineDeps): Promise<HandleResponse>
async function reportChangeLive(first: unknown, second?: unknown): Promise<{ reported: boolean; reason?: string; result?: unknown }>
async function handleChangeRelease(first: unknown, second?: unknown): Promise<{ reported: boolean; reason?: string; result?: unknown }>
async function runReleaseRoutine(first: unknown, second?: unknown): Promise<{ reported: boolean; reason?: string; result?: unknown }>
async function handleChangeReleaseRequest(request: HandleRequest, deps: RoutineDeps): Promise<HandleResponse>
function isRoutineKind(kind: string | undefined): boolean
async function handleRoutineDelivery(request: HandleRequest, deps: RoutineDeps): Promise<HandleResponse>
export const runPackingReport
export const handlePackingReport
export const handlePackingReportJob
export const runPackingReportJob
export const runRoutine
export const reportChangeRelease
export const runChangeReleaseRoutine
export const handleRelease
export const processQueuedCancellations
```

## src/rules.ts
```ts
export const THURSDAY_CUTOFF
function packingCutoff(deliveryDay: DeliveryDay | string, deliveryDate: string | Date, cutoffs: CutoffMap, tz: string): Date
function targetFor(requestAtUtc: string | Date | number, deliveryDate: string | Date, cutoffs: CutoffMap, tz: string): DeliveryTarget
function isoWeekLabel(instant: string | Date | number, tz: string = "Europe/Dublin"): string
export interface ApprovalOrder {
  customer?: string;
  finalSale?: boolean;
  giftCard?: boolean;
}
function requiredApprovals(kind: RequestKind | string, order: ApprovalOrder, amountMinor: number = 0): ApprovalRequirement[]
function filterSafeSwaps(requestedMeals: T[], subscription: SubscriptionFacts): T[]
function decide(facts: RequestFacts, nowUtc: string | Date | number, cutoffs: CutoffMap | { cutoffs: CutoffMap; tz?: string }): Decision
```

## src/server.ts
```ts
(no exports)
```

## src/text.ts
```ts
function photoExplicitlyDenied(text: string): boolean
function photoProvided(text: string): boolean
function lineMentioned(text: string, itemName: string): boolean
function statedItemQuantity(text: string, itemName: string): number | undefined
```

## src/types.ts
```ts
export type RequestKind =
  | "skip"
  | "pause"
  | "cancel"
  | "address"
  | "swap"
  | "missing"
  | "spoiled"
  | "unknown";
export type DeliveryDay = "tue" | "thu" | "sat";
export type DeliveryTarget = "current" | "next-week";
export interface CutoffMap {
  tue: string;
  thu: string;
  sat: string;
}
export type TicketStatus = "open" | "pending" | "solved" | "closed" | string;
export interface TicketRecord { ... }
export interface OrderItemFact {
  name: string;
  priceMinor?: number;
  quantity?: number;
  /** Tolerated aliases from tool records. */
  price?: number | string;
  qty?: number;
}
export interface OrderFacts {
  id: string;
  customer: string;
  /** Local delivery date-time as recorded on the order, e.g. "2026-03-10 12:00". */
  deliveredAt: string;
  tz: string;
  finalSale?: boolean;
  giftCard?: boolean;
  address?: string;
  items?: OrderItemFact[];
  /** Total in integer minor units, when the order record carries one. */
  totalMinor?: number;
  subscriptionId?: string;
}
export interface MealFact {
  name: string;
  allergens?: string[];
  /** Optional per-meal price when the subscription record carries one. */
  priceMinor?: number;
  price?: number | string;
  /** Optional current-box hints when the subscription record marks them. */
  inBox?: boolean;
  current?: boolean;
  isCurrent?: boolean;
  inCurrentBox?: boolean;
  selected?: boolean;
}
export interface SubscriptionFacts {
  id: string;
  customer?: string;
  status?: string;
  deliveryDay?: DeliveryDay;
  allergens?: string[];
  meals?: MealFact[];
  currentMeals?: string[];
}
export interface PaymentFacts {
  paid?: number;
  refunded?: number;
  credited?: number;
  remaining?: number;
}
export interface MessageFacts { ... }
export type UnresolvedReason = "identifier" | "record" | "intent" | string;
export interface RequestFacts extends Partial<MessageFacts> {
  ticket?: TicketRecord;
  order?: OrderFacts;
  subscription?: SubscriptionFacts;
  payments?: PaymentFacts;
  message?: MessageFacts;
  cutoffs?: CutoffMap;
  cutoffsTz?: string;
  duplicate?: boolean;
  firstTicketId?: string;
  unresolved?: UnresolvedReason;
}
export type ApprovalChannel = "#accounts" | "#office-orders";
export interface ApprovalRequirement {
  channel: ApprovalChannel;
  reason: string;
  amountMinor: number;
}
export type EffectPlan = | { ... }
export type Decision = | { ... }
```

## src/world.ts
```ts
class WorldError {
}
function unwrapWorldAnswer(raw: unknown): unknown
function unwrapRecord(raw: unknown, nestedKeys: string[] = ["ticket", "order", "payment", "item", "loan", "member", "customer", "record"]): Record<string, unknown> | undefined
function readString(record: Record<string, unknown>, keys: string[]): string | undefined
function readBoolean(record: Record<string, unknown>, keys: string[], fallback = false): boolean
function readInteger(record: Record<string, unknown>, keys: string[]): number | undefined
function isTransientWorldError(error: unknown): boolean
class World {
private client: Client | undefined
private connecting: Promise<Client> | undefined
async call(name: string, args: Record<string, unknown>): Promise<T>
async close(): Promise<void>
private async session(): Promise<Client>
}
```
