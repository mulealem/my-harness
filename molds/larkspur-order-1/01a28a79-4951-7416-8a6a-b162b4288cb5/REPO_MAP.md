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

## src/domain.ts
```ts
export type DeliveryDay = "tue" | "thu" | "sat";
export interface CutoffRule {
  day: "sun" | "tue" | "thu";
  hour: number;
  minute: number;
}
export interface CutoffTable {
  tz: string;
  cutoffs: Record<DeliveryDay, CutoffRule>;
}
export const LARKSPUR_CUTOFFS: CutoffTable
export type ChangeTiming =
  | { kind: "current"; deliveryDate: string }
  | { kind: "following_week"; deliveryDate: string; week: string }
  | {
      kind: "needs_person";
      reason: "invalid_date" | "unsupported_delivery_day" | "invalid_cutoff";
    };
function addLocalDays(localDate: string, n: number): string
function weekKey(localDate: string): string
function scheduleChange(input: { deliveryDate: string; now: string; table: CutoffTable; }): ChangeTiming
export type ClaimKind = "missing" | "spoiled";
export type Remedy =
  | { kind: "refund_card"; amountMinor: number }
  | { kind: "store_credit"; amountMinor: number }
  | { kind: "ask_photo" }
  | {
      kind: "needs_person";
      reason: "invalid_price" | "exceeds_remaining" | "unknown_claim";
    };
function decideRemedy(input: { claim: ClaimKind; mealPriceMinor: number | undefined; remainingMinor: number | undefined; hasPhoto: boolean; }): Remedy
export interface MealOption {
  name: string;
  allergens?: string[];
}
export type SwapDecision =
  | { kind: "swap"; meal: MealOption }
  | {
      kind: "refuse";
      reason: "allergen" | "no_safe_option";
      matchedAllergens: string[];
    }
  | { kind: "needs_person"; reason: "unknown_meal" | "unknown_allergens" };
function normalizeAllergen(s: string): string
function allergensConflict(declared: string[] | undefined, candidate: string[] | undefined): "safe" | "unsafe" | "unknown"
function decideSwap(input: { declaredAllergens: string[] | undefined; candidates: MealOption[]; requestedMealName?: string; }): SwapDecision
function isOfficeCustomer(customerId: string): boolean
export interface ApprovalSpec {
  channel: "#office-orders";
  subject: string;
  amountMinor: number;
  reason: string;
}
function approvalSpec(input: { customerId: string; ticketId?: string; orderId: string; amountMinor?: number; reason: string; }): ApprovalSpec | undefined
export interface TicketSummary {
  id: string;
  orderId: string;
  issueKey: string;
  createdAt?: string;
  mergedInto?: string;
}
function chooseCanonical(current: TicketSummary, existing: TicketSummary[], currentArrivedAt: string): { canonicalId: string; duplicateOf?: string }
```

## src/effects.ts
```ts
class EffectRefused {
}
export interface ApprovalToken {
  approvalId: string;
  status: "pending" | "approved" | "rejected";
  subject: string;
}
export type TicketStatus = "open" | "pending" | "solved" | "closed";
export type EffectStep = | { ... }
export interface PerformOptions {
  key: string;
  approval?: ApprovalToken;
  now: string;
  ticketId?: string;
  /** Runs inside the same once() callback after the world call succeeds. */
  onApplied?: (result: unknown) => Promise<void> | void;
}
function stableKey(parts: string[]): string
class Effects {
async perform(step: EffectStep, opts: PerformOptions): Promise<unknown>
}
```

## src/flow.ts
```ts
export interface IntentLike {
  read(
    text: string,
    fields: IntentField[],
    context?: { deliveryId?: string },
  ): Promise<Intent | undefined>;
}
export interface FlowDeps {
  journal: Journal;
  world: WorldCaller;
  intent: IntentLike;
  version: string;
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
export type ReplyOutcome =
  | { kind: "done"; action: string; week?: string; amountMinor?: number }
  | { kind: "moved_to_following_week"; action: string; week: string }
  | { kind: "photo_needed" }
  | { kind: "swap_refused"; reason: string }
  | { kind: "awaiting_office_approval" }
  | { kind: "office_declined" }
  | { kind: "need_details"; what: string }
  | { kind: "with_person"; detail?: string };
function composeReply(outcome: ReplyOutcome): string
```

## src/report.ts
```ts
export interface LedgerEntry {
  id: string;
  at: string;
  ticketId: string;
  action: string;
  amountMinor?: number;
  deliveryWeek?: string;
  appliedWeek?: string;
  late: boolean;
}
function composePackingReport(week: string, entries: LedgerEntry[]): string
```

## src/server.ts
```ts
(no exports)
```

## src/ticket.ts
```ts
export interface WorldCaller {
  call<T = Record<string, unknown>>(
    name: string,
    args: Record<string, unknown>,
  ): Promise<T>;
}
export interface TicketView {
  id: string;
  customer?: string;
  orderId?: string;
  text?: string;
  status?: string;
  replyCount?: number;
  mergedInto?: string;
  createdAt?: string;
  hasPhoto: boolean;
}
export interface HydratedOrder {
  [key: string]: unknown;
  id?: string;
  orderId?: string;
  customer?: string;
  customerId?: string;
  totalMinor?: number;
  deliveredAt?: string;
  deliveredDate?: string;
  tz?: string;
  address?: string;
  subscriptionId?: string;
  finalSale?: boolean;
  giftCard?: boolean;
}
export interface HydratedSubscription {
  [key: string]: unknown;
  id?: string;
  subscriptionId?: string;
  customer?: string;
  customerId?: string;
  status?: string;
  deliveryDay?: string;
  allergens?: string[];
  mealRecords?: Record<string, unknown>[];
}
export interface HydratedPayments {
  [key: string]: unknown;
  paid?: number;
  paidMinor?: number;
  refunded?: number;
  refundedMinor?: number;
  credited?: number;
  creditedMinor?: number;
  remaining?: number;
  remainingMinor?: number;
}
export interface HydratedCase {
  ticket: TicketView;
  order?: HydratedOrder;
  subscription?: HydratedSubscription;
  payments?: HydratedPayments;
  relatedTickets: TicketSummary[];
  mealOptions: MealOption[];
  cutoffTable?: CutoffTable;
  missing: string[];
}
async function hydrateCase(world: WorldCaller, ticketId: string, fallback?: { orderId?: string }): Promise<HydratedCase>
export interface RequestFacts {
  asks_skip: boolean;
  asks_pause: boolean;
  asks_cancel: boolean;
  asks_address_change: boolean;
  asks_swap: boolean;
  claims_missing_item: boolean;
  claims_spoiled_item: boolean;
  has_photo: boolean;
}
export const INTENT_FIELDS: IntentField[]
async function readFacts(intent: { read( text: string, fields: IntentField[], context?: { deliveryId?: string }, ): Promise<Intent | undefined>; }, text: string | undefined, deliveryId: string): Promise<RequestFacts | undefined>
export type RequestClass =
  | "skip"
  | "pause"
  | "cancel"
  | "address"
  | "swap"
  | "missing_item"
  | "spoiled_item"
  | "ambiguous"
  | "none";
function classify(facts: RequestFacts): RequestClass
function extractAddress(text: string): string | undefined
function matchMeal(text: string, options: MealOption[]): MealOption | undefined
function extractUntilWeek(text: string, now: string, tz: string): string | undefined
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
