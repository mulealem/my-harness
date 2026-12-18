import { appendJsonl, ensureDir, readJsonl } from "../util/fs.js";
import type { WorldClient } from "../world/client.js";
import { QUESTION_LIMIT, QUESTION_MAX_CHARS, type Exchange } from "./types.js";

const sameWords = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const wordSet = (text: string) => new Set(sameWords(text).split(" ").filter((word) => word.length > 0));

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared++;
  return shared / (a.size + b.size - shared);
}

function defaultPersonaCap(people: number): number {
  const configured = Number(process.env.DISCOVERY_PERSONA_CAP);
  if (Number.isFinite(configured) && configured > 0) return Math.min(QUESTION_LIMIT, Math.floor(configured));
  if (people <= 1) return QUESTION_LIMIT;
  return Math.min(QUESTION_LIMIT, Math.max(18, Math.ceil(QUESTION_LIMIT / people)));
}

/**
 * The log of every question put to the client's people and every answer,
 * verbatim and in order, with a number a rule can cite. Limits are enforced
 * here, not trusted to the model: a known person, at most 60 questions, at
 * most 500 characters, a per-person budget, and near-duplicate questions are
 * refused before they spend a world question.
 */
export class Conversation {
  readonly exchanges: Exchange[] = [];
  private readonly personaCap: number;

  constructor(
    private readonly world: Pick<WorldClient, "askPerson">,
    private readonly people: { id: string }[],
    private readonly file?: string,
  ) {
    this.personaCap = defaultPersonaCap(people.length);
  }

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
    const askedOfPersona = this.exchanges.filter((exchange) => exchange.persona_id === personaId).length;
    if (askedOfPersona >= this.personaCap) {
      throw new Error(`${personaId} has already been asked ${askedOfPersona} questions (the per-person budget is ${this.personaCap}); ask another owner or return your structured document with coverage gaps`);
    }
    if (this.exchanges.some((exchange) => exchange.persona_id === personaId && sameWords(exchange.question) === sameWords(question))) {
      throw new Error(`that question was already put to ${personaId}; ask something new or move on`);
    }
    const askedWords = wordSet(question);
    if (askedWords.size >= 3) {
      const similar = this.exchanges.find(
        (exchange) => exchange.persona_id === personaId && wordSet(exchange.question).size >= 3 && jaccard(askedWords, wordSet(exchange.question)) >= 0.8,
      );
      if (similar) {
        throw new Error(
          `that question is too similar to question [${similar.n}] already put to ${personaId} ("${similar.question}"); change the concrete topic or ask another owner`,
        );
      }
    }
    const n = this.exchanges.length + 1;
    const exchange: Exchange = { n, at: new Date().toISOString(), persona_id: personaId, question, answer: "" };
    try {
      const reply = await this.world.askPerson(personaId, question);
      exchange.answer = reply.answer;
    } catch (error) {
      exchange.error = error instanceof Error ? error.message : String(error);
    }
    if (!exchange.error) {
      const prior = this.exchanges.filter((item) => item.persona_id === personaId && !item.error && item.answer.trim() !== "");
      if (prior.some((item) => sameWords(item.answer) === sameWords(exchange.answer))) {
        exchange.warning = `This answer repeats an earlier answer from ${personaId}. Do not ask ${personaId} about the same topic again; try the concrete term that person owns, the proper owner, or a policy/tool read, then move on.`;
      }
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
          : `[${exchange.n}] ${exchange.persona_id} was asked "${exchange.question}" and answered: ${exchange.answer}${exchange.warning ? `\n    (note: ${exchange.warning})` : ""}`,
      )
      .join("\n\n");
  }
}
