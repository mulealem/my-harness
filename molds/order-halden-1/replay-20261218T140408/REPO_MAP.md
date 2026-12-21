# REPO MAP

Signatures of what each src file exports. Read the file for the implementation.

## src/amounts.ts
```ts
export type QuoteRemedy = "refund" | "credit" | "exchange" | "replacement";
export interface QuoteFacts {
  defect?: boolean;
  damagedOnArrival?: boolean;
  wrongItem?: boolean;
  targets?: unknown;
  [key: string]: unknown;
}
export interface QuoteInput {
  order: OrderRecord;
  targets: TargetRef[];
  facts?: QuoteFacts | null;
  remedy: QuoteRemedy;
  /** R23: add the 10% late-return store-credit bonus after the label fee. */
  lateCreditBonus?: boolean;
}
export interface QuoteResult { ... }
function remainingMinor(line: Pick<OrderLine, "pricePaid" | "alreadyRefunded">): Minor
function prorataMinor(kitPriceMinor: Minor, partListPriceMinor: Minor, allPartsListTotalMinor: Minor): Minor
function isCustomerError(order: Pick<OrderRecord, "haldenError"> | undefined | null, facts?: unknown): boolean
function requiresApproval(amountMinor: Minor): boolean
function lateCreditBonusMinor(creditBaseMinor: Minor): Minor
function quoteReturn(input: QuoteInput): QuoteResult
```

## src/continuations.ts
```ts
export interface ApprovalJournalRecord {
  ticketId: string;
  orderId: string;
  pending: PendingApproval;
  plan: TicketPlan;
  order?: OrderRecord;
  clauses?: string[];
  status: "pending" | "approved" | "rejected";
  decision?: string;
  decidedBy?: string;
}
async function storePendingApprovalRecord(journal: FlowDeps["journal"], pending: PendingApproval, extra: { plan?: TicketPlan; order?: OrderRecord; clauses?: string[] } = {}): Promise<void>
async function continuePendingOffer(input: { request: HandleRequest; deps: FlowDeps; effects: Effects; ticket: TicketRecord; prior: TicketStateRecord; messageText: string; fingerprint: string; openedAt: string; replyCount: number; }): Promise<HandleResponse>
async function handleApprovalDecided(envelope: WebhookEnvelope, deps: FlowDeps): Promise<void>
async function handleRefundSettled(envelope: WebhookEnvelope, deps: FlowDeps): Promise<void>
```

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

## src/domain.ts
```ts
export type Minor = number;
export const RETURN_WINDOW_DAYS
export const HOLIDAY_RETURN_WINDOW_DAYS
export const HOLIDAY_START_MONTH
export const HOLIDAY_START_DAY
export const HOLIDAY_END_MONTH
export const HOLIDAY_END_DAY
export const LATE_LAST_DAY
export const RETURNS_WINDOW_DAYS
export const MAX_RETURNS
export const LABEL_FEE_MINOR
export const APPROVAL_THRESHOLD_MINOR
export type TicketStatus = "open" | "waiting_on_customer" | "with_person" | "solved";
export interface TargetRef {
  lineId: string;
  partId?: string;
}
export interface TicketMessage {
  at?: string;
  text?: string;
}
export interface TicketRecord {
  ticketId?: string;
  subject?: string;
  body?: string;
  /** Alias for body, for callers that use the world's `text` field. */
  readonly text?: string;
  /** Alias for body, for callers that use the world's `message` field. */
  readonly message?: string;
  customerEmail?: string;
  customerId?: string;
  orderId?: string;
  openedAt?: string;
  status?: string;
  replies: TicketMessage[];
  notes: TicketMessage[];
}
export interface KitPart {
  partId?: string;
  name?: string;
  listPrice?: Minor;
}
export interface OrderLine {
  lineId?: string;
  item?: string;
  name?: string;
  pricePaid?: Minor;
  finalSale: boolean;
  alreadyRefunded: Minor;
  stock?: number;
  kitParts: KitPart[];
  /** Read-only view matching the world record's `kit: {parts}` shape. */
  readonly kit?: { parts: KitPart[] };
  /** Read-only alias for kitParts. */
  readonly parts?: KitPart[];
}
export interface OrderRecord {
  orderId?: string;
  customerId?: string;
  customerEmail?: string;
  gift: boolean;
  deliveryDate?: string;
  shippingFee?: Minor;
  shippingRefunded: boolean;
  openDispute: boolean;
  haldenError: boolean;
  /** Undefined when the order record has no lines list at all. */
  lines?: OrderLine[];
}
export type MovementKind =
  | "refund"
  | "shipping_refund"
  | "credit"
  | "exchange"
  | "replacement"
  | "label";
export interface PlannedMovement { ... }
export interface TicketPlan {
  ticketId: string;
  orderId: string;
  movements: PlannedMovement[];
  replyText: string;
  successStatus: TicketStatus;
  approvalAmountMinor: Minor;
  idempotencyKeys?: Record<string, string>;
  /** Alias for idempotencyKeys. */
  keys?: Record<string, string>;
  planId?: string;
  clauses?: string[];
  approvalChannel?: string;
  approvalSubject?: string;
  approvalSummary?: string;
  noteText?: string;
}
export interface PendingOffer {
  ticketId: string;
  orderId: string;
  targets?: TargetRef[];
  creditAmountMinor?: Minor;
  exchangeAllowed?: boolean;
  gift?: boolean;
  customerError?: boolean;
  shippingRefundMinor?: Minor;
  labelFree?: boolean;
  labelFeeMinor?: Minor;
  replyText?: string;
  creditPlan?: TicketPlan;
  exchangePlan?: TicketPlan;
  plan?: TicketPlan;
  idempotencyKeys?: Record<string, string>;
  keys?: Record<string, string>;
  createdAt?: string;
}
export interface PendingApproval {
  ticketId: string;
  orderId: string;
  approvalId?: string;
  approvalAmountMinor?: Minor;
  plan?: TicketPlan;
  planId?: string;
  channel?: string;
  subject?: string;
  summary?: string;
  idempotencyKeys?: Record<string, string>;
  keys?: Record<string, string>;
  createdAt?: string;
  decision?: "approved" | "rejected";
  decidedBy?: string;
}
function toMinor(value: unknown): Minor | undefined
function toMajor(minor: Minor): number
function parseTicket(raw: unknown): TicketRecord
function parseOrder(raw: unknown): OrderRecord
function daysSinceDelivery(delivery: unknown, at: unknown): number | undefined
function isHolidayDelivery(delivery: unknown): boolean
function returnWindowDaysFor(delivery: unknown): number
function withinReturnWindow(delivery: unknown, at: unknown, lastDay?: number): boolean
function withinFullRefundWindow(delivery: unknown, at: unknown): boolean
function withinDefectWarranty(delivery: unknown, at: unknown): boolean
```

## src/effects.ts
```ts
export interface ToolCaller {
  call<T = any>(name: string, args: Record<string, unknown>): Promise<T>;
}
export type EffectResult<T = any> = { ok: true; value: T } | { ok: false; code: string; message: string };
function keyFor(ticketId: string, action: string, lineId?: string, stage?: string): string
export interface ExecutePlanOptions {
  quote?: unknown;
  [key: string]: unknown;
}
class Effects {
private readonly caller: ToolCaller
private readonly journal: Journal
private async runEffect(key: string, tool: string, args: Record<string, unknown>): Promise<EffectResult<T>>
async getTicket(input: string | Record<string, any>): Promise<any>
async readTicket(input: string | Record<string, any>): Promise<any>
async getOrder(input: string | Record<string, any>): Promise<any>
async readOrder(input: string | Record<string, any>): Promise<any>
async findOrders(input: string | Record<string, any>): Promise<any>
async findOrdersByEmail(input: string | Record<string, any>): Promise<any>
async customerReturns(identifier?: string | Record<string, any>, maybeDaysOrEmail?: number | string): Promise<any>
async getCustomerReturns(identifier?: string | Record<string, any>, days?: number): Promise<any>
async customerReturnCount(identifier?: string | Record<string, any>, days?: number): Promise<any>
async returnsForCustomer(identifier?: string | Record<string, any>, days?: number): Promise<any>
async reply(...rawArgs: unknown[]): Promise<EffectResult<any>>
async sendReply(...args: unknown[]): Promise<EffectResult<any>>
async note(...rawArgs: unknown[]): Promise<EffectResult<any>>
async addNote(...args: unknown[]): Promise<EffectResult<any>>
async internalNote(...args: unknown[]): Promise<EffectResult<any>>
async setStatus(...rawArgs: unknown[]): Promise<EffectResult<any>>
async updateStatus(...args: unknown[]): Promise<EffectResult<any>>
async label(...rawArgs: unknown[]): Promise<EffectResult<any>>
async issueLabel(...args: unknown[]): Promise<EffectResult<any>>
private parseMoneyEffect(rawArgs: unknown[], needsLine: boolean): { orderId?: string; ticketId?: string; lineId?: string; amountMinor?: number; itemId?: string; recipientCustomerId?: string; orderCustomerId?: string; key?: string; stage?: string; free?: boolean; planId?: string; channel?: string; subject?: string; summary?: string; text?: string; }
async refund(...rawArgs: unknown[]): Promise<EffectResult<any>>
async issueRefund(...args: unknown[]): Promise<EffectResult<any>>
async shippingRefund(...rawArgs: unknown[]): Promise<EffectResult<any>>
async credit(...rawArgs: unknown[]): Promise<EffectResult<any>>
async issueCredit(...rawArgs: unknown[]): Promise<EffectResult<any>>
async exchange(...rawArgs: unknown[]): Promise<EffectResult<any>>
async issueExchange(...args: unknown[]): Promise<EffectResult<any>>
async replacement(...rawArgs: unknown[]): Promise<EffectResult<any>>
async sendReplacement(...args: unknown[]): Promise<EffectResult<any>>
async requestApproval(...rawArgs: unknown[]): Promise<EffectResult<any>>
async teamchatRequestApproval(...args: unknown[]): Promise<EffectResult<any>>
async teamchatPost(...rawArgs: unknown[]): Promise<EffectResult<any>>
async post(...args: unknown[]): Promise<EffectResult<any>>
async postMessage(...args: unknown[]): Promise<EffectResult<any>>
async helpdeskReply(...args: unknown[]): Promise<EffectResult<any>>
async helpdeskNote(...args: unknown[]): Promise<EffectResult<any>>
async helpdeskSetStatus(...args: unknown[]): Promise<EffectResult<any>>
async paymentsLabel(...args: unknown[]): Promise<EffectResult<any>>
async paymentsRefund(...args: unknown[]): Promise<EffectResult<any>>
async paymentsCredit(...args: unknown[]): Promise<EffectResult<any>>
async paymentsExchange(...args: unknown[]): Promise<EffectResult<any>>
async paymentsReplacement(...args: unknown[]): Promise<EffectResult<any>>
async executePlan(planOrInput: TicketPlan | Record<string, any>, maybeOrder?: OrderRecord | Record<string, any>, maybeQuote?: unknown): Promise<EffectResult<any>>
}
```

## src/facts.ts
```ts
export interface SafetyFacts {
  injuryOrSafety: boolean;
  legalThreat: boolean;
  unreadable: boolean;
}
export interface RequestFacts {
  wantsReturnRemedy: boolean;
  defect: boolean;
  damagedOnArrival: boolean;
  wrongItem: boolean;
  usedOrWorn: boolean;
  declinedReplacement: boolean;
  choice: "credit" | "exchange" | null;
  exchangeItemId?: string;
  targets: TargetRef[];
  unreadable: boolean;
}
export interface OrderReference {
  orderId?: string;
  customerEmail?: string;
}
export interface IntentContext {
  deliveryId?: string;
}
export type IntentReaderLike = Pick<IntentReader, "read">;
async function readSafety(text: string, intent: IntentReaderLike, context: IntentContext = {}): Promise<SafetyFacts>
function messageSuggestsRequestOrProblem(text: unknown): boolean
function messageNegatesOnlyRemedy(text: unknown): boolean
async function readRequest(text: string, order: OrderRecord, intent: IntentReaderLike, context: IntentContext = {}, options: { pendingOffer?: boolean } = {}): Promise<RequestFacts>
function parseOrderReference(text: unknown): OrderReference
function resolveReference(input: unknown, maybeText?: unknown): OrderReference
```

## src/flow.ts
```ts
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
function parseMajorMoney(value: unknown): number | undefined
function moneyToMinor(value: unknown, unit: "minor" | "major" | "auto" = "auto"): number | undefined
function findMoneyMentions(text: string): MoneyMention[]
```

## src/once.ts
```ts
async function once(journal: Journal, key: string, run: () => Promise<T>): Promise<T>
```

## src/policy.ts
```ts
export const CLIENT_CLAUSES
export type Timing = "day_0_30" | "day_31_60" | "after_60";
export type TargetOutcomeKind = "refund" | "replacement" | "exchange" | "late_offer" | "refuse" | "handoff";
export type MoneyChannel = "refund" | "credit";
export type LateChoice = "credit" | "exchange";
export interface TargetInput {
  timing: Timing;
  defect?: boolean;
  defectCovered?: boolean;
  damagedOnArrival?: boolean;
  wrongItem?: boolean;
  finalSale?: boolean;
  usedOrWorn?: boolean;
  stock?: number;
  gift?: boolean;
  replacementDeclined?: boolean;
  lateChoice?: LateChoice;
}
export interface TargetOutcome { ... }
function timingFor(deliveryDate: unknown, at: unknown): Timing | undefined
function assessTarget(input: TargetInput): TargetOutcome
export interface HandoffInput {
  safety?: boolean;
  legal?: boolean;
  legalThreat?: boolean;
  openDispute?: boolean;
  returnsIn90?: number;
}
function handoffReasons(input: HandoffInput): string[]
function clausesFor(outcome: Pick<TargetOutcome, "clause" | "secondaryClauses">): string[]
```

## src/replies.ts
```ts
export const SIGN_OFF
function formatMoney(minor: Minor): string
export const formatUsd
export const formatDollars
function clauseList(clauses: Array<string | undefined | null>): string
function askForIdentifierReply(): string
function unrelatedRequestReply(): string
function handoffReply(reason?: string): string
function refusalReply(outcomeOrClauses: { clause?: string; clauses?: string[]; secondaryClauses?: string[] } | string[]): string
export interface MoneyReplyInput {
  amountMinor: Minor;
  clauses?: string[];
  shippingRefundMinor?: Minor;
  labelFree?: boolean;
  labelFeeMinor?: Minor;
  gift?: boolean;
  /** R23 late-return credit bonus already included in amountMinor. */
  bonusMinor?: Minor;
}
function refundReply(input: MoneyReplyInput): string
function creditReply(input: MoneyReplyInput): string
function replacementReply(input: { clauses?: string[]; shippingRefundMinor?: Minor; labelFree?: boolean; }): string
function exchangeReply(input: { clauses?: string[]; labelFree?: boolean; labelFeeMinor?: Minor; shippingRefundMinor?: Minor; }): string
function lateOfferReply(input: { creditAmountMinor: Minor; exchangeAllowed: boolean; clauses?: string[]; }): string
function approvalPendingReply(input: { clauses?: string[]; amountMinor?: Minor } = {}): string
export const approvalReply
function replacementRequiredReply(): string
function exchangeItemNeededReply(clauses: string[] = ["R2", "R5"]): string
function askWhichItemsReply(itemNames: string[] = []): string
```

## src/server.ts
```ts
(no exports)
```

## src/summary.ts
```ts
export interface TicketLedgerEntry {
  ticketId: string;
  openedDate?: string;
  solvedWithoutTeam?: boolean;
  withTeam?: boolean;
}
export interface SummaryDeps {
  journal: Journal;
  world: ToolCaller;
}
export interface SummaryResult {
  status: "handled";
  summary: string;
  posted?: boolean;
  date?: string;
  received?: number;
  closedWithoutTeam?: number;
  withTeam?: number;
}
function utcDateKey(value: unknown): string | undefined
async function recordTicket(journal: Journal, entry: TicketLedgerEntry): Promise<TicketLedgerEntry>
async function runDailySummary(virtualNow: string, deps: SummaryDeps): Promise<SummaryResult>
```

## src/ticket-flow.ts
```ts
export interface FlowDeps {
  journal: Journal;
  world: ToolCaller;
  intent: Pick<IntentReader, "read">;
  version: string;
}
export interface TicketStateRecord {
  ticketId?: string;
  fingerprint?: string;
  messageText?: string;
  openedAt?: string;
  replyCount?: number;
  state?: string;
  response?: HandleResponse;
  ticket?: TicketRecord;
  order?: OrderRecord;
  orderId?: string;
  plan?: TicketPlan;
  pendingPlan?: TicketPlan;
  pendingOffer?: PendingOffer;
  pendingApproval?: PendingApproval;
  everWithPerson?: boolean;
  updatedAt?: string;
}
async function handleTicketDelivery(request: HandleRequest, deps: FlowDeps): Promise<HandleResponse>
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
class World {
private client: Client | undefined
async call(name: string, args: Record<string, unknown>): Promise<T>
async close(): Promise<void>
private async session(): Promise<Client>
}
```
