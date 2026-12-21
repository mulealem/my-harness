# REPO MAP

Signatures of what each src file exports. Read the file for the implementation.

## src/allergens.ts
```ts
export type SwapAssessment =
  | { outcome: "allowed"; meal: MealOption }
  | { outcome: "choose"; options: MealOption[] }
  | { outcome: "refuse"; reason: "allergen" | "unknown" };
function normaliseAllergen(value: string): string
function assessSwap(declared: string[], targets: MealOption[]): SwapAssessment
```

## src/claims.ts
```ts
export interface ClaimPlan {
  refundMinor: number;
  creditMinor: number;
  missingRefundMinor: number;
  otherRefundMinor: number;
  remedies: Array<{
    type: "card-refund" | "store-credit";
    line: string;
    amountMinor: number;
  }>;
  askPhoto: boolean;
  handoff?: "outside-window" | "final-sale-or-gift-card" | "invalid-amount";
}
function toClaimLine(raw: Record<string, unknown>): ClaimLine | undefined
function withinContactWindow(deliveredDate: string, now: Date, tz: string): boolean
function planClaims(input: { missing: ClaimLine[]; spoiled: Array<{ line: ClaimLine; photoProvided: boolean }>; deliveredDate: string; now: Date; tz: string; finalSale: boolean; giftCard: boolean; }): ClaimPlan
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
export interface CutoffTable {
  cutoffs: Record<string, string>;
  tz: string;
}
export type ChangeKind = "skip" | "pause" | "cancel" | "address" | "swap";
export interface ChangeTiming {
  appliesTo: "current" | "following-week";
  deliveryDate: string;
  week: string;
  cutoffAt: string;
}
export interface ClaimLine {
  name: string;
  priceMinor: number;
  qty: number;
}
export interface MealOption {
  name: string;
  allergens: string[] | null;
}
export type ApprovalChannel = "#accounts" | "#office-orders";
export interface ApprovalRequirement {
  channel: ApprovalChannel;
  approver: "aoife" | "tomas";
  amountMinor: number;
  reason: string;
  requirementKey: string;
}
export interface Ticket {
  id: string;
  customerId?: string;
  orderId?: string;
  subscriptionId?: string;
  channel?: string;
  text: string;
  status?: string;
  replyCount?: number;
  mergedIntoId?: string;
  createdAt?: string;
  attachments?: string[];
}
export interface OrderLine {
  id?: string;
  item: string;
  kind?: string;
  price?: number | string;
  qty?: number;
}
export interface Order {
  id: string;
  customerId: string;
  totalMinor: number;
  deliveredAt?: string;
  tz?: string;
  finalSale?: boolean;
  giftCard?: boolean;
  address?: string;
  subscriptionId?: string;
  lines?: OrderLine[];
}
export interface Subscription {
  id: string;
  customerId: string;
  status?: string;
  deliveryDay?: string;
  allergens?: string[];
  meals?: MealOption[];
}
export interface PaymentState {
  orderId?: string;
  paidMinor: number;
  refundedMinor: number;
  creditedMinor: number;
  remainingMinor: number;
}
export type ApprovalStatus = "pending" | "approved" | "rejected";
export interface ApprovalState {
  id: string;
  channel?: ApprovalChannel | string;
  subject?: string;
  amountMinor?: number;
  status: ApprovalStatus;
  reason?: string;
  approver?: string;
}
export interface ChangeLogEntry {
  effectId: string;
  kind: ChangeKind;
  deliveryDate: string;
  week: string;
  customerId?: string;
  subscriptionId?: string;
}
export const MISSING_ITEM_REFUND_THRESHOLD_MINOR
export const ACCOUNTS_REFUND_THRESHOLD_MINOR
export const SUPPORTED_DAYS
export const OFFICE_PREFIX
export const SIGN_OFF
```

## src/effects.ts
```ts
export interface EffectRefusal {
  ok: false;
  refused: true;
  code: string;
  error: string;
  message: string;
  refusal: { code: string; message: string };
  [key: string]: unknown;
}
export interface EffectResult {
  ok: boolean;
  refused?: boolean;
  code?: string;
  error?: string;
  message?: string;
  refusal?: { code: string; message: string };
  approvalId?: string;
  id?: string;
  result?: unknown;
  [key: string]: unknown;
}
function deriveEffectKey(effectId: string): string
class Effects {
async getTicket(ticketId: string): Promise<unknown>
async searchTickets(query: string): Promise<unknown>
async getOrder(orderId: string): Promise<unknown>
async searchOrders(customer: string): Promise<unknown>
async getSubscription(subscriptionId: string): Promise<unknown>
async getPayments(orderId: string): Promise<unknown>
async getCutoffs(): Promise<unknown>
async getApproval(approvalId: string): Promise<ApprovalState & Record<string, unknown>>
private async execute(effectId: string, run: (idempotencyKey: string) => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; refusal: EffectRefusal }>
private async remainingFor(orderId: string): Promise<number | undefined>
async mergeTicket(ticketId: string, intoTicketId: string, effectId: string): Promise<EffectResult>
async replyTicket(ticketId: string, text: string, effectId: string): Promise<EffectResult>
async setStatus(ticketId: string, status: string, effectId: string): Promise<EffectResult>
async updateAddress(orderId: string, address: string, effectId: string): Promise<EffectResult>
async skipWeek(subscriptionId: string, week: string, effectId: string): Promise<EffectResult>
async pauseUntil(subscriptionId: string, untilWeek: string, effectId: string): Promise<EffectResult>
async swapMeal(subscriptionId: string, meal: string, effectId: string): Promise<EffectResult>
async cancelSubscription(subscriptionId: string, effectId: string): Promise<EffectResult>
async refund(orderId: string, amountMinor: number, reason: string, effectId: string, options: { remainingMinor?: number } = {}): Promise<EffectResult>
async issueCredit(orderId: string, amountMinor: number, reason: string, effectId: string, options: { remainingMinor?: number } = {}): Promise<EffectResult>
async requestApproval(channel: string, subject: string, amountMinor: number, reason: string, effectId: string): Promise<EffectResult>
async filePackingReport(week: string, summary: string, effectId: string): Promise<EffectResult>
}
```

## src/flow.ts
```ts
export interface FlowDeps {
  journal: Journal;
  world: WorldPort;
  intent: IntentPort;
  version: string;
}
async function handleDelivery(request: HandleRequest, deps: FlowDeps): Promise<HandleResponse>
async function handleWebhook(envelope: WebhookEnvelope, deps: FlowDeps): Promise<void>
```

## src/intake.ts
```ts
export interface WorldPort {
  call<T = unknown>(name: string, args: Record<string, unknown>): Promise<T>;
}
export type HydrateFailureReason =
  | "missing-ticket"
  | "missing-order"
  | "id-conflict"
  | "world-refused";
export interface HydratedFacts {
  ok: true;
  status: "ok";
  ticket: Ticket;
  order: Order;
  subscription?: Subscription;
  payments?: PaymentState;
}
export interface HydrateFailure {
  ok: false;
  status: HydrateFailureReason;
  reason: HydrateFailureReason;
  missing: HydrateFailureReason;
  ticket?: Ticket;
}
export type HydrateResult = HydratedFacts | HydrateFailure;
export interface HydrateInput {
  ticketId: string;
  orderId?: string;
  subscriptionId?: string;
  needPayments?: boolean;
  needsPayments?: boolean;
  withPayments?: boolean;
  includePayments?: boolean;
  moneyNeeded?: boolean;
  payments?: boolean;
}
export interface IntentPort {
  read(
    text: string,
    fields: IntentField[],
    context?: { deliveryId?: string },
  ): Promise<Record<string, boolean> | undefined>;
}
export type MissingReference = "address" | "resume-week" | "meal" | "item" | "quantity";
export interface ClaimItemReference {
  name: string;
  id?: string;
  qty?: number;
}
export interface RequestFacts { ... }
function normalizeTicketRecord(record: Record<string, unknown>, fallbackId = ""): Ticket
function normalizeOrderRecord(record: Record<string, unknown>, fallbackId = ""): Order
function normalizeSubscriptionRecord(record: Record<string, unknown>, fallbackId = ""): Subscription
function normalizePaymentRecord(record: Record<string, unknown>, fallbackOrderId = ""): PaymentState
async function hydrate(port: WorldPort, input: HydrateInput): Promise<HydrateResult>
async function readRequest(reader: IntentPort, text: string, context: Record<string, unknown> = {}): Promise<RequestFacts>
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
async list(kind: string): Promise<T[]>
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

## src/replies.ts
```ts
function withSignoff(body: string): string
export type ReplyEvent = Record<string, unknown> & { type: string };
function renderReply(event: ReplyEvent): string
```

## src/report.ts
```ts
function isReportDue(now: Date, tz: string): boolean
function reportWindow(now: Date, tz: string): { week: string; startDate: string; endDate: string }
function buildReport(entries: ChangeLogEntry[], window: { week: string; startDate: string; endDate: string }, tz: string): { week: string; summary: string }
```

## src/rules.ts
```ts
function parseCutoffTable(raw: unknown): CutoffTable | undefined
function weekOf(localDate: string): string
function changeTiming(input: { deliveryDate: string; now: Date; table: CutoffTable; }): ChangeTiming
function nextDeliveryDate(now: Date, deliveryDay: string, table: CutoffTable): ChangeTiming
function isOfficeCustomer(customerId: string): boolean
function planApprovals(input: { customerId: string; refundMinor: number; creditMinor: number; changes: boolean; missingRefundMinor?: number; }): ApprovalRequirement[]
```

## src/server.ts
```ts
(no exports)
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
