import { appendJsonl, ensureDir, readJsonl } from "../util/fs.js";
import type { WorldClient } from "../world/client.js";
import { QUESTION_LIMIT, QUESTION_MAX_CHARS, type Exchange } from "./types.js";

const sameWords = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * The log of every question put to the client's people and every answer,
 * verbatim and in order, with a number a rule can cite. Limits are enforced
 * here, not trusted to the model: a known person, at most 60 questions, at
 * most 500 characters, and the same question not put twice to the same person.
 */
export class Conversation {
  readonly exchanges: Exchange[] = [];

  constructor(
    private readonly world: Pick<WorldClient, "askPerson">,
    private readonly people: { id: string }[],
    private readonly file?: string,
  ) {}

  static async open(file: string, world: Pick<WorldClient, "askPerson">, people: { id: string }[]): Promise<Conversation> {
    const conversation = new Conversation(world, people, file);
    await ensureDir(file.replace(/\/[^/]+$/, ""));
    for (const row of await readJsonl<Exchange>(file)) conversation.exchanges.push(row);
    return conversation;
  }

  get asked(): number {
    return this.exchanges.length;
  }

  async ask(personaId: string, questionRaw: string): Promise<Exchange> {
    if (!this.people.some((person) => person.id === personaId)) {
      throw new Error(`there is nobody called "${personaId}"; the people are ${this.people.map((person) => person.id).join(", ")}`);
    }
    const question = String(questionRaw ?? "").trim();
    if (question === "") throw new Error("the question is empty");
    if (question.length > QUESTION_MAX_CHARS) throw new Error(`the question is ${question.length} characters; the limit is ${QUESTION_MAX_CHARS}`);
    if (this.exchanges.length >= QUESTION_LIMIT) throw new Error(`the question limit is reached (${QUESTION_LIMIT} questions per order)`);
    if (this.exchanges.some((exchange) => exchange.persona_id === personaId && sameWords(exchange.question) === sameWords(question))) {
      throw new Error(`that question was already put to ${personaId}; ask something new or move on`);
    }
    const n = this.exchanges.length + 1;
    const exchange: Exchange = { n, at: new Date().toISOString(), persona_id: personaId, question, answer: "" };
    try {
      const reply = await this.world.askPerson(personaId, question);
      exchange.answer = reply.answer;
    } catch (error) {
      exchange.error = error instanceof Error ? error.message : String(error);
    }
    this.exchanges.push(exchange);
    if (this.file) await appendJsonl(this.file, exchange);
    if (exchange.error) throw new Error(`the world refused question ${n}: ${exchange.error}`);
    return exchange;
  }

  transcript(): string {
    return this.exchanges
      .map((exchange) =>
        exchange.error
          ? `[${exchange.n}] (to ${exchange.persona_id}: not answered, ${exchange.error})`
          : `[${exchange.n}] ${exchange.persona_id} was asked "${exchange.question}" and answered: ${exchange.answer}`,
      )
      .join("\n\n");
  }
}
