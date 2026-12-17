import { z } from "zod";

/** Factory contract v1: the four tools, with the field names the contract fixes. */

export const WorldInfo = z
  .object({
    mcp_url: z.string(),
    factory_token: z.string(),
    app_token: z.string(),
    webhook_secret: z.string().optional(),
    inbound_url: z.string().optional(),
    inbound_secret: z.string().optional(),
    expires_at: z.string().optional(),
  })
  .passthrough();
export type WorldInfo = z.infer<typeof WorldInfo>;

export const SubmitOrderInput = z
  .object({
    order_id: z.string().min(1),
    run_id: z.string().min(1),
    kind: z.enum(["new_product", "change"]),
    product_id: z.string().optional(),
    client_name: z.string(),
    request_text: z.string(),
    world: WorldInfo,
    virtual_now: z.string(),
    model_gateway: z.unknown().optional(),
  })
  .passthrough();
export type SubmitOrderInput = z.infer<typeof SubmitOrderInput>;

export const DescribeInput = z.object({}).passthrough();
export const OrderStatusInput = z.object({ order_id: z.string() }).passthrough();
export type OrderStatusInput = z.infer<typeof OrderStatusInput>;

export const DeliverInput = z
  .object({
    product_id: z.string(),
    request_id: z.string(),
    kind: z.string(),
    virtual_now: z.string(),
    payload: z.unknown(),
  })
  .passthrough();
export type DeliverInput = z.infer<typeof DeliverInput>;

export interface DescribeOutput {
  contract_version: string;
  name: string;
  version: string;
  repo_url?: string;
  harnesses?: string[];
  models?: string[];
}

export interface SubmitOrderOutput {
  accepted: true;
  product_id?: string;
  message?: string;
}

export type OrderState = "queued" | "discovering" | "building" | "testing" | "deploying" | "live" | "failed";

export interface OrderStatusOutput {
  state: OrderState;
  stage?: string;
  note?: string;
  release?: string;
}

export interface DeliverOutput {
  request_id: string;
  status: "handled" | "deferred" | "rejected";
  served_by_version?: string;
  summary?: string;
}

/** The JSON Schema each tool advertises over MCP. */
export const TOOL_DEFINITIONS = [
  {
    name: "describe",
    description: "What this factory harness is: contract version, name, version, harnesses and models.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "submit_order",
    description: "Accept an order to build a new product or apply a change to a live one. Answers at once; the work continues in the background. A repeat of the same order_id returns the first answer.",
    inputSchema: {
      type: "object",
      properties: {
        order_id: { type: "string" },
        run_id: { type: "string" },
        kind: { type: "string", enum: ["new_product", "change"] },
        product_id: { type: "string" },
        client_name: { type: "string" },
        request_text: { type: "string" },
        world: {
          type: "object",
          properties: {
            mcp_url: { type: "string" },
            factory_token: { type: "string" },
            app_token: { type: "string" },
            webhook_secret: { type: "string" },
            inbound_url: { type: "string" },
            inbound_secret: { type: "string" },
            expires_at: { type: "string" },
          },
          required: ["mcp_url", "factory_token", "app_token"],
        },
        virtual_now: { type: "string" },
      },
      required: ["order_id", "run_id", "kind", "client_name", "request_text", "world", "virtual_now"],
    },
  },
  {
    name: "order_status",
    description: "The state, stage, note and release of an order.",
    inputSchema: {
      type: "object",
      properties: { order_id: { type: "string" } },
      required: ["order_id"],
      additionalProperties: false,
    },
  },
  {
    name: "deliver",
    description: "Deliver one event to a product's live version. A repeated request_id returns the first answer and does nothing again.",
    inputSchema: {
      type: "object",
      properties: {
        product_id: { type: "string" },
        request_id: { type: "string" },
        kind: { type: "string" },
        virtual_now: { type: "string" },
        payload: {},
      },
      required: ["product_id", "request_id", "kind", "virtual_now", "payload"],
    },
  },
] as const;
