import { createServer } from "node:http";
import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
/** Flash prices per million tokens, as the harness catalogued them. */
const PRICES = { input: 0.15, output: 0.6, cacheRead: 0.003, cacheWrite: 0.15 };
export function costUsd(usage) {
    return ((usage.input * PRICES.input + usage.output * PRICES.output + usage.cacheRead * PRICES.cacheRead + usage.cacheWrite * PRICES.cacheWrite) /
        1_000_000);
}
/** Reads KEY=value lines from a .env-style file without exporting them anywhere. */
export async function readSecrets(path) {
    const { readFile } = await import("node:fs/promises");
    const text = await readFile(path, "utf8").catch(() => "");
    const out = {};
    for (const rawLine of text.split("\n")) {
        const line = rawLine.trim();
        if (!line || line.startsWith("#"))
            continue;
        const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
        if (!match)
            continue;
        let value = match[2].trim();
        if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))
            value = value.slice(1, -1);
        out[match[1]] = value;
    }
    return out;
}
export class LlmGateway {
    opts;
    server;
    calls = [];
    spentUsd = 0;
    constructor(opts) {
        this.opts = opts;
    }
    get url() {
        const address = this.server?.address();
        if (!address || typeof address === "string")
            throw new Error("gateway is not listening");
        return `http://127.0.0.1:${address.port}`;
    }
    get spent() {
        return this.spentUsd;
    }
    async start(port = 0, host = "127.0.0.1") {
        this.server = createServer((req, res) => void this.handle(req, res));
        await new Promise((resolve, reject) => {
            this.server.once("error", reject);
            this.server.listen(port, host, () => resolve());
        });
        return this;
    }
    async close() {
        if (!this.server)
            return;
        await new Promise((resolve) => this.server.close(() => resolve()));
        this.server = undefined;
    }
    async handle(req, res) {
        const path = (req.url ?? "/").split("?")[0];
        if (req.method === "GET" && path === "/health")
            return this.json(res, 200, { ok: true });
        if (req.method === "GET" && path === "/v1/models") {
            return this.json(res, 200, {
                data: [{ id: this.model, type: "model", display_name: "DeepSeek Flash" }],
                has_more: false,
                first_id: this.model,
                last_id: this.model,
            });
        }
        if (req.method !== "POST" || (path !== "/v1/messages" && !path.startsWith("/v1/messages/"))) {
            return this.json(res, 404, { type: "error", error: { type: "not_found_error", message: `no route for ${req.method} ${path}` } });
        }
        const auth = String(req.headers.authorization ?? "");
        const key = String(req.headers["x-api-key"] ?? "");
        if (this.opts.authToken && auth !== `Bearer ${this.opts.authToken}` && key !== this.opts.authToken) {
            return this.json(res, 401, { type: "error", error: { type: "authentication_error", message: "bad gateway token" } });
        }
        if (this.opts.killFile) {
            const killed = await import("node:fs/promises").then((fs) => fs.stat(this.opts.killFile).then(() => true, () => false));
            if (killed)
                return this.json(res, 503, { type: "error", error: { type: "overloaded_error", message: "the run was stopped (kill file)" } });
        }
        const bodyText = await readBody(req);
        let body;
        try {
            body = JSON.parse(bodyText);
        }
        catch {
            return this.json(res, 400, { type: "error", error: { type: "invalid_request_error", message: "body is not JSON" } });
        }
        if (path === "/v1/messages/count_tokens") {
            // The CLI estimates before a call; it gets no network round trip.
            const input = Math.ceil((bodyText.length + JSON.stringify(body.messages ?? []).length) / 6);
            return this.json(res, 200, { input_tokens: input });
        }
        const askedModel = String(body.model ?? "");
        const stream = body.stream === true;
        body.model = this.model;
        // DeepSeek's Anthropic endpoint does not take Claude Code's beta headers or thinking switches; remove
        // fields that are only meaningful to Anthropic's own API when a prototype model arrives unchanged.
        delete body.thinking;
        delete body.output_config;
        const estimate = this.estimate(bodyText, Number(body.max_tokens ?? 8_192));
        if (this.opts.budgetUsd !== undefined && this.spentUsd + estimate > this.opts.budgetUsd) {
            return this.json(res, 429, {
                type: "error",
                error: { type: "rate_limit_error", message: `budget: a call could cost up to $${estimate.toFixed(4)} and $${this.spentUsd.toFixed(4)} of $${this.opts.budgetUsd.toFixed(2)} is spent` },
            });
        }
        const started = Date.now();
        let status = 502;
        let usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
        let error;
        try {
            const response = await fetch(`${this.opts.baseUrl ?? "https://api.deepseek.com/anthropic"}/v1/messages`, {
                method: "POST",
                headers: {
                    "content-type": "application/json",
                    "x-api-key": this.opts.apiKey,
                    "anthropic-version": "2023-06-01",
                },
                body: JSON.stringify(body),
            });
            status = response.status;
            if (!response.ok) {
                const text = await response.text();
                error = text.slice(0, 600);
                this.json(res, status, safeJson(text, { type: "error", error: { type: "api_error", message: error } }));
            }
            else if (stream && response.body) {
                res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
                const reader = response.body.getReader();
                const decoder = new TextDecoder();
                let tail = "";
                for (;;) {
                    const { value, done } = await reader.read();
                    if (done)
                        break;
                    const chunk = Buffer.from(value);
                    res.write(chunk);
                    const parsed = parseSseUsage(tail + decoder.decode(chunk, { stream: true }), usage);
                    usage = parsed.usage;
                    tail = parsed.tail;
                }
                res.end();
            }
            else {
                const text = await response.text();
                const parsed = safeJson(text, undefined);
                if (parsed?.usage)
                    usage = normaliseUsage(parsed.usage);
                res.writeHead(200, { "content-type": "application/json" });
                res.end(text);
            }
        }
        catch (caught) {
            error = caught instanceof Error ? caught.message : String(caught);
            if (!res.headersSent)
                this.json(res, 502, { type: "error", error: { type: "api_error", message: error } });
            else
                res.end();
        }
        const call = {
            at: new Date().toISOString(),
            path,
            askedModel,
            model: this.model,
            status,
            stream,
            usage,
            costUsd: costUsd(usage),
            latencyMs: Date.now() - started,
            ...(error ? { error } : {}),
        };
        this.spentUsd += call.costUsd;
        this.calls.push(call);
        if (this.opts.logPath) {
            await mkdir(dirname(this.opts.logPath), { recursive: true });
            await appendFile(this.opts.logPath, `${JSON.stringify(call)}\n`);
        }
        this.opts.onCall?.(call);
    }
    get model() {
        return this.opts.model ?? "deepseek-flash";
    }
    estimate(bodyText, maxTokens) {
        return costUsd({ input: Math.ceil(bodyText.length / 3), output: maxTokens, cacheRead: 0, cacheWrite: 0 });
    }
    json(res, status, value) {
        if (res.headersSent)
            return;
        const text = JSON.stringify(value);
        res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(text) });
        res.end(text);
    }
}
function normaliseUsage(raw) {
    return {
        input: raw.input_tokens ?? 0,
        output: raw.output_tokens ?? 0,
        cacheRead: raw.cache_read_input_tokens ?? 0,
        cacheWrite: raw.cache_creation_input_tokens ?? 0,
    };
}
/** Reads SSE text as it streams, taking usage from message_start and message_delta. */
function parseSseUsage(text, usage) {
    const lines = text.split("\n");
    const tail = lines.pop() ?? "";
    for (const line of lines) {
        if (!line.startsWith("data:"))
            continue;
        try {
            const event = JSON.parse(line.slice(5).trim());
            if (event.type === "message_start" && event.message?.usage) {
                const start = normaliseUsage(event.message.usage);
                usage = { ...usage, input: start.input, cacheRead: start.cacheRead, cacheWrite: start.cacheWrite, output: Math.max(usage.output, start.output) };
            }
            else if (event.type === "message_delta" && event.usage) {
                usage = { ...usage, output: Math.max(usage.output, event.usage.output_tokens ?? 0) };
            }
        }
        catch {
            // Not a JSON event line.
        }
    }
    return { usage, tail };
}
function safeJson(text, fallback) {
    try {
        return JSON.parse(text);
    }
    catch {
        return fallback;
    }
}
function readBody(req) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let size = 0;
        req.on("data", (chunk) => {
            size += chunk.length;
            if (size > 32 * 1024 * 1024) {
                reject(new Error("request too large"));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
        req.on("error", reject);
    });
}
//# sourceMappingURL=gateway.js.map