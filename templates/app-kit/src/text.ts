/**
 * Small, domain-free readers for customer wording that products commonly need
 * and commonly get wrong. They only read facts from the message; the caller
 * still applies the client's rules.
 */

const NUMBER_WORDS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  couple: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Whether the customer says they attached/provided a photo, picture or image.
 * Recognises wording in the message as well as an attachments field. Negative
 * wording ("no photo", "without a photo", "threw it out") always wins.
 */
export function photoProvided(text: string): boolean {
  const lower = (text ?? "").toLowerCase();
  if (lower.trim() === "") return false;
  const negative =
    /\b(?:no|without|not|never|didn'?t|did not|don'?t have|do not have|can'?t|cannot|unable to)\s+(?:a\s+|any\s+|the\s+)?(?:photo|picture|image|attachment)s?\b|\bthrew\s+(?:it|them|the\s+[a-z]+)\s+out\b|\b(?:photo|picture|image|attachment)s?\s+(?:is\s+|are\s+|was\s+|were\s+)?(?:not|n't)\s+(?:attached|included|provided|available|enclosed|sent|uploaded)\b/i;
  if (negative.test(lower)) return false;
  const positive =
    /\b(?:photo|picture|image|attachment)s?\s+(?:is\s+|are\s+|was\s+|were\s+|been\s+)?(?:attached|enclosed|included|provided|sent|shown|uploaded)\b|\b(?:with|see|including|attached|enclosing|have|has|got|took|sending|send|include)\s+(?:a\s+|the\s+|this\s+)?(?:photo|picture|image|attachment)s?\b|\b(?:attached|enclosed|included)\s+(?:photo|picture|image|attachment)s?\b/i;
  return positive.test(lower);
}

function countFromToken(raw: string): number | undefined {
  const token = raw.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (token === "") return undefined;
  if (/^\d+$/.test(token)) {
    const value = Number(token);
    return Number.isSafeInteger(value) && value >= 1 && value <= 99 ? value : undefined;
  }
  return NUMBER_WORDS[token];
}

function itemMentionIndex(text: string, itemName: string): { index: number; length: number } | undefined {
  const lower = text.toLowerCase();
  const name = itemName.trim().toLowerCase();
  if (!name) return undefined;
  const words = name.split(/\s+/).filter(Boolean);
  const candidates = [name];
  if (words.length > 1) {
    candidates.push(words[words.length - 1]);
    candidates.push(words[0]);
  }
  for (const candidate of candidates) {
    if (candidate.length < 2) continue;
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(candidate)}(?:es|s)?(?![\\p{L}\\p{N}])`, "iu");
    const match = pattern.exec(lower);
    if (match) return { index: match.index, length: match[0].length };
  }
  return undefined;
}

/** Whether the customer's message mentions `itemName` (a shorter word such as "fish" matches "fish pie"). */
export function lineMentioned(text: string, itemName: string): boolean {
  return itemMentionIndex(text ?? "", itemName) !== undefined;
}

/**
 * The number of units of `itemName` the customer says are affected (for
 * example "two meals missing", "3 x 12.50", "a meal was missing", "one
 * chicken tagine was missing"). Returns undefined when the message states no
 * count; callers should treat an unspecified claim as ONE unit, never as the
 * whole ordered line quantity.
 */
export function statedItemQuantity(text: string, itemName: string): number | undefined {
  const message = text ?? "";
  const mention = itemMentionIndex(message, itemName);
  if (!mention) return undefined;
  const before = message.slice(Math.max(0, mention.index - 60), mention.index);
  const tokens = before.split(/\s+/).filter(Boolean);
  for (let i = tokens.length - 1; i >= Math.max(0, tokens.length - 5); i--) {
    const value = countFromToken(tokens[i]);
    if (value !== undefined) return value;
  }
  const after = message.slice(mention.index + mention.length, mention.index + mention.length + 30);
  const xMatch = /\b[x×]\s*(\d{1,3})\b/i.exec(after);
  if (xMatch) return countFromToken(xMatch[1]);
  const multiMatch = /\b(\d{1,3})\s*[x×]\s*[\d.,]+/i.exec(after);
  if (multiMatch) return countFromToken(multiMatch[1]);
  return undefined;
}
