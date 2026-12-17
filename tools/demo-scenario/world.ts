import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomBytes } from "node:crypto";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

/**
 * A second, non-returns scenario for proving the harness is generic: Maple
 * Library's loans desk. Its own people, its own world tools, its own sparse
 * delivery payload (`loan.event` carries only member_id and loan_id), its own
 * envelope and its own policy. Nothing in src/ knows this scenario exists.
 */
export interface DemoWorldState {
  calls: { tool: string; args: Record<string, unknown>; at: string }[];
  renewals: Record<string, { renewals: number; due_date: string }>;
  replies: { ticket_id: string; text: string }[];
  statuses: Record<string, string>;
  notes: { ticket_id: string; text: string }[];
  posts: { channel: string; text: string }[];
  announcements: unknown[];
  idempotent: Map<string, unknown>;
}

const TOOLS = [
  { name: "view", description: "The client's brief, clock and people.", inputSchema: { type: "object", properties: {} } },
  { name: "ask_person", description: "Ask one of the client's people a question.", inputSchema: { type: "object", properties: { persona_id: { type: "string" }, question: { type: "string" } }, required: ["persona_id", "question"] } },
  { name: "library_get_member", description: "One library member: id, name and active loan ids.", inputSchema: { type: "object", properties: { member_id: { type: "string" } }, required: ["member_id"] } },
  { name: "library_get_loan", description: "One loan: loan_id, member_id, item, checkout_date (day 0), due_date (YYYY-MM-DD), renewals (count), reservation (true when another member is waiting), status (open or closed).", inputSchema: { type: "object", properties: { loan_id: { type: "string" } }, required: ["loan_id"] } },
  { name: "library_renew_loan", description: "Renew an open loan for 14 more days from its due date. Returns loan_id, renewals and due_date. Repeat-safe with idempotency_key.", inputSchema: { type: "object", properties: { loan_id: { type: "string" }, idempotency_key: { type: "string" } }, required: ["loan_id", "idempotency_key"] } },
  { name: "library_reply", description: "Send the member a reply on a help desk ticket. Repeat-safe with idempotency_key.", inputSchema: { type: "object", properties: { ticket_id: { type: "string" }, text: { type: "string" }, idempotency_key: { type: "string" } }, required: ["ticket_id", "text", "idempotency_key"] } },
  { name: "library_set_status", description: "Set a ticket's status: open, waiting_on_member, with_person or solved. Repeat-safe with idempotency_key.", inputSchema: { type: "object", properties: { ticket_id: { type: "string" }, status: { type: "string" }, idempotency_key: { type: "string" } }, required: ["ticket_id", "status", "idempotency_key"] } },
  { name: "library_note", description: "Add an internal note to a ticket for the library team. Repeat-safe with idempotency_key.", inputSchema: { type: "object", properties: { ticket_id: { type: "string" }, text: { type: "string" }, idempotency_key: { type: "string" } }, required: ["ticket_id", "text", "idempotency_key"] } },
  { name: "teamchat_post", description: "Post a message to a team chat channel. Repeat-safe with idempotency_key.", inputSchema: { type: "object", properties: { channel: { type: "string" }, text: { type: "string" }, idempotency_key: { type: "string" } }, required: ["channel", "text", "idempotency_key"] } },
  { name: "mark_build_complete", description: "Record that the app is built and deployed for an order.", inputSchema: { type: "object", properties: { order_id: { type: "string" }, release: { type: "object" } }, required: ["order_id", "release"] } },
  { name: "report_change_live", description: "Record that a change order's new version is live.", inputSchema: { type: "object", properties: { order_id: { type: "string" }, version: { type: "string" }, commit_sha: { type: "string" }, endpoints: { type: "object" } }, required: ["order_id", "version"] } },
] as const;

const BRIEF = "Maple Library lends books and other items to members. Members ask to renew loans; the loans desk software handles each request.";

function answer(persona: string, questionRaw: string): string {
  const q = questionRaw.toLowerCase();
  if (persona === "dana") {
    if (/renew|renewal/.test(q) && /overdue|reserv|wait|another/.test(q)) return "A loan that is not overdue may be renewed once for 14 more days. If another member is waiting for the item (a reservation), it cannot be renewed.";
    if (/renew|renewal/.test(q)) return "A loan that is not overdue may be renewed once for 14 more days. If another member is waiting for the item (a reservation), it cannot be renewed.";
    if (/overdue|late|fine/.test(q)) return "An overdue loan is not renewed: hand it to the desk and set the ticket to with_person. Do not take fines.";
    if (/loan period|how long|due|days/.test(q)) return "Loans are 21 days from the checkout date; the checkout day is day 0, so day 21 is inside the loan period and day 22 is overdue.";
    if (/person|human|hand|escalat|dispute|damaged|lost|reservation/.test(q)) return "An overdue loan with a reservation on the item, a disputed or lost item, or any request the rules do not settle goes to a person: set the ticket to with_person and make no renewal decision.";
    if (/reply|replies|sign|style|word/.test(q)) return "Replies are plain and short, name the policy clause, and end with the sign-off \"Maple Library\".";
    if (/daily|summary|schedule|routine/.test(q)) return 'At 18:00 every working day post a one-line summary of renewals to #library-desk, ending "Maple Library".';
    if (/identif|missing|member id|loan id|what arrives|payload/.test(q)) return "A loan.event names the member and the loan. If either is missing, ask the member and set the ticket to waiting_on_member.";
    if (/state|status|waiting|solved/.test(q)) return "Use the help desk statuses: solved when the decision is done, waiting_on_member when we asked the member something, with_person when the desk takes it.";
    if (/approval|limit|amount|fee|money/.test(q)) return "There is no approval limit: software may renew, but it never collects money and never waives a fine.";
    if (/success|measure/.test(q)) return "We measure success by how many routine renewals close without a person, with zero renewals of overdue or reserved items.";
    if (/exception|case|kind|gift|special/.test(q)) return "The exceptions are overdue loans, loans with a reservation, lost or damaged items, and disputes: those go to a person.";
    if (/failure|retry|duplicate|idempot|twice|error|outage/.test(q)) return "Ask omar about the systems; I know the policy.";
    return "I look after the loans policy, renewals, overdue items, replies and statuses. Ask me about one of those.";
  }
  if (persona === "omar") {
    if (/deliver|payload|carries|loan\.event|what arrives|fields/.test(q)) return "A loan.event delivery carries only member_id and loan_id (no due date, no title). Call library_get_loan with the loan_id to read the rest.";
    if (/tool|system|call|available|function/.test(q)) return "The tools are library_get_member, library_get_loan, library_renew_loan, library_reply, library_set_status, library_note and teamchat_post. Dates are ISO days; nothing takes money.";
    if (/fail|retry|retries|duplicate|idempot|twice|error|outage/.test(q)) return "Every changing call carries an idempotency_key and a repeat with the same key changes nothing. Retry a failed call a few times; if it still fails, set the ticket to with_person.";
    if (/test|money|production/.test(q)) return "Test mode only; no real money moves here.";
    if (/state|status/.test(q)) return "Ticket statuses are open, waiting_on_member, with_person and solved.";
    return "I look after the systems, deliveries and retries; ask dana about the loans policy.";
  }
  return "There is nobody here with that role.";
}

function wrap(tool: string, response: unknown) {
  return { ok: true, data: { status: "ok", replayed: false, response, tool }, error: null, grade: null };
}

export async function startDemoWorld(): Promise<{ url: string; state: DemoWorldState; close(): Promise<void> }> {
  const state: DemoWorldState = {
    calls: [],
    renewals: { "L-1": { renewals: 0, due_date: "2026-12-22" }, "L-2": { renewals: 0, due_date: "2026-12-10" } },
    replies: [],
    statuses: {},
    notes: [],
    posts: [],
    announcements: [],
    idempotent: new Map(),
  };
  const loans: Record<string, Record<string, unknown>> = {
    "L-1": { loan_id: "L-1", member_id: "M-1", item: "The Pragmatic Programmer", checkout_date: "2026-12-01", due_date: "2026-12-22", renewals: 0, reservation: false, status: "open" },
    "L-2": { loan_id: "L-2", member_id: "M-2", item: "Designing Data-Intensive Applications", checkout_date: "2026-11-19", due_date: "2026-12-10", renewals: 0, reservation: true, status: "open" },
  };
  const once = (key: string, fn: () => unknown) => {
    if (state.idempotent.has(key)) return state.idempotent.get(key);
    const value = fn();
    state.idempotent.set(key, value);
    return value;
  };

  function call(tool: string, args: Record<string, unknown>): unknown {
    state.calls.push({ tool, args, at: new Date().toISOString() });
    switch (tool) {
      case "view":
        return wrap(tool, {
          client: "Maple Library",
          brief: BRIEF,
          virtual_now: "2026-12-14T09:00:00Z",
          people: [
            { id: "dana", name: "Dana Whitfield", role: "head librarian" },
            { id: "omar", name: "Omar Tesfaye", role: "IT" },
          ],
        });
      case "ask_person":
        return wrap(tool, { reply: answer(String(args.persona_id), String(args.question)) });
      case "library_get_member": {
        const memberId = String(args.member_id);
        if (memberId === "M-1") return wrap(tool, { member_id: "M-1", name: "Casey Morgan", loans: ["L-1"] });
        if (memberId === "M-2") return wrap(tool, { member_id: "M-2", name: "Ravi Shah", loans: ["L-2"] });
        return { ok: false, data: null, error: { code: "member_not_found", message: `no member ${memberId}` }, grade: null };
      }
      case "library_get_loan": {
        const loan = loans[String(args.loan_id)];
        if (!loan) return { ok: false, data: null, error: { code: "loan_not_found", message: `no loan ${String(args.loan_id)}` }, grade: null };
        return wrap(tool, { ...loan, ...state.renewals[String(args.loan_id)], renewals: state.renewals[String(args.loan_id)].renewals });
      }
      case "library_renew_loan": {
        const loanId = String(args.loan_id);
        const key = String(args.idempotency_key ?? "");
        if (!key) return { ok: false, data: null, error: { code: "invalid_args", message: "idempotency_key is required" }, grade: null };
        const result = once(`renew:${key}`, () => {
          const current = state.renewals[loanId];
          if (!current) return { ok: false };
          const due = new Date(`${current.due_date}T00:00:00Z`);
          due.setUTCDate(due.getUTCDate() + 14);
          const dueDate = due.toISOString().slice(0, 10);
          state.renewals[loanId] = { renewals: current.renewals + 1, due_date: dueDate };
          return { loan_id: loanId, renewals: current.renewals + 1, due_date: dueDate };
        });
        return wrap(tool, result);
      }
      case "library_reply": {
        const key = String(args.idempotency_key ?? "");
        const result = once(`reply:${key}`, () => {
          state.replies.push({ ticket_id: String(args.ticket_id), text: String(args.text) });
          return { reply_no: state.replies.length };
        });
        return wrap(tool, result);
      }
      case "library_set_status": {
        const key = String(args.idempotency_key ?? "");
        const result = once(`status:${key}`, () => {
          state.statuses[String(args.ticket_id)] = String(args.status);
          return { ok: true, status: String(args.status) };
        });
        return wrap(tool, result);
      }
      case "library_note": {
        const key = String(args.idempotency_key ?? "");
        const result = once(`note:${key}`, () => {
          state.notes.push({ ticket_id: String(args.ticket_id), text: String(args.text) });
          return { ok: true };
        });
        return wrap(tool, result);
      }
      case "teamchat_post": {
        const key = String(args.idempotency_key ?? "");
        const result = once(`post:${key}`, () => {
          state.posts.push({ channel: String(args.channel), text: String(args.text) });
          return { ok: true };
        });
        return wrap(tool, result);
      }
      case "mark_build_complete":
        state.announcements.push({ tool, args });
        return wrap(tool, { seq: state.announcements.length });
      case "report_change_live":
        state.announcements.push({ tool, args });
        return wrap(tool, { seq: state.announcements.length });
      default:
        return { ok: false, data: null, error: { code: "unknown_tool", message: `no tool ${tool}` }, grade: null };
    }
  }

  const server = createServer((req, res) => {
    void (async () => {
      if ((req.url ?? "").split("?")[0] !== "/mcp") {
        res.writeHead(404);
        res.end();
        return;
      }
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const parsed = raw ? JSON.parse(raw) : undefined;
      const mcp = new Server({ name: "maple-library-world", version: "1.0.0" }, { capabilities: { tools: {} } });
      mcp.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS.map((t) => ({ ...t })) }));
      mcp.setRequestHandler(CallToolRequestSchema, async (request) => {
        const result = call(request.params.name, (request.params.arguments ?? {}) as Record<string, unknown>);
        return { content: [{ type: "text" as const, text: JSON.stringify(result) }], structuredContent: result as Record<string, unknown> };
      });
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on("close", () => {
        void transport.close();
        void mcp.close();
      });
      await mcp.connect(transport);
      await transport.handleRequest(req, res, parsed);
    })().catch((error: unknown) => {
      if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: String(error) }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const port = (server.address() as { port: number }).port;
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    state,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

export { randomBytes };
