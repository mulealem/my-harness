/** One yes-or-no question about a customer's words. */
export interface IntentField {
  name: string;
  question: string;
}
export type Intent = Record<string, boolean>;

/**
 * Reads what a customer's words say as yes-or-no answers to the product's own
 * questions, through the harness reading proxy (INTENT_URL). Returns undefined
 * when nothing could be read (no proxy, error, or an answer that is not a
 * boolean for every question). Never throws for a failed read.
 */
export class IntentReader {
  constructor(private readonly opts: { url?: string; token?: string; timeoutMs?: number }) {}

  async read(text: string, fields: IntentField[], context: { deliveryId?: string } = {}): Promise<Intent | undefined> {
    if (!this.opts.url) return undefined;
    if (fields.length < 1 || fields.length > 16) throw new Error("readIntent takes 1 to 16 questions");
    const names = new Set<string>();
    for (const field of fields) {
      if (!/^[a-z][a-z0-9_]{0,31}$/.test(field.name) || field.question.trim() === "" || field.question.length > 300) throw new Error(`bad intent question ${field.name}`);
      if (names.has(field.name)) throw new Error(`intent question ${field.name} is asked twice`);
      names.add(field.name);
    }
    try {
      const response = await fetch(this.opts.url, {
        method: "POST",
        headers: { "content-type": "application/json", ...(this.opts.token ? { authorization: `Bearer ${this.opts.token}` } : {}) },
        body: JSON.stringify({
          text,
          questions: fields.map((field) => ({ name: field.name, question: field.question })),
          ...(context.deliveryId ? { delivery_id: context.deliveryId } : {}),
        }),
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? 25_000),
      });
      if (!response.ok) return undefined;
      const body = (await response.json()) as { flags?: unknown };
      if (body.flags === null || typeof body.flags !== "object" || Array.isArray(body.flags)) return undefined;
      const flags = body.flags as Record<string, unknown>;
      if (Object.keys(flags).length !== names.size) return undefined;
      const out: Intent = {};
      for (const name of names) {
        if (typeof flags[name] !== "boolean") return undefined;
        out[name] = flags[name] as boolean;
      }
      return out;
    } catch {
      return undefined;
    }
  }
}
