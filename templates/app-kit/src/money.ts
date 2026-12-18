/**
 * Money parsing helpers, in integer minor units (cents/pence).
 *
 * Worlds differ in how they write money. A tool may return integer minor units
 * (`total: 5900` for €59.00, payment/approval `amount` fields), decimal strings
 * in major units (`price: "12.50"`), or numbers in major units. The caller
 * must read each tool field's unit from its description, keep one unit inside
 * the code (minor units), and only convert at the boundary.
 */
export interface MoneyMention {
  raw: string;
  minor: number;
  index: number;
}

function digitsToMinor(wholeRaw: string, fractionRaw = ""): number | undefined {
  const whole = wholeRaw.replace(/,/g, "");
  if (!/^\d+$/.test(whole)) return undefined;
  const fraction = fractionRaw.replace(/[^\d]/g, "");
  if (fraction.length > 2) return undefined;
  const minor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  if (minor <= 0n || minor > BigInt(Number.MAX_SAFE_INTEGER)) return undefined;
  return Number(minor);
}

/** Parses a decimal amount in major units ("12.50", "€20.00", "$5") into minor units. */
export function parseMajorMoney(value: unknown): number | undefined {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) return undefined;
    const text = value.toFixed(2);
    return digitsToMinor(text.slice(0, -3), text.slice(-2));
  }
  if (typeof value !== "string") return undefined;
  const cleaned = value
    .trim()
    .replace(/^(?:[€$£¥]|EUR|USD|GBP|JPY)\s*/i, "")
    .replace(/\s*(?:[€$£¥]|EUR|USD|GBP|JPY)$/i, "")
    .replace(/,/g, "");
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (!match) return undefined;
  return digitsToMinor(match[1], match[2] ?? "");
}

/**
 * Converts a numeric or string money value to integer minor units.
 *
 * - `unit: "major"` always treats the value as major units ("12.50" -> 1250).
 * - `unit: "minor"` requires an integer amount already in minor units (5900 -> 5900).
 * - `unit: "auto"` (the default) reads the common shape: integer numbers and
 *   integer strings as minor units, a string containing a decimal point as
 *   major units ("12.50" -> 1250), and a fractional number as major units.
 */
export function moneyToMinor(value: unknown, unit: "minor" | "major" | "auto" = "auto"): number | undefined {
  if (unit === "major") return parseMajorMoney(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) return undefined;
    if (unit === "minor") return Number.isInteger(value) ? value : undefined;
    return Number.isInteger(value) ? value : parseMajorMoney(value);
  }
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  if (text === "") return undefined;
  if (unit === "minor") {
    if (!/^\d+$/.test(text)) return undefined;
    const n = Number(text);
    return Number.isSafeInteger(n) && n > 0 ? n : undefined;
  }
  if (unit === "auto" && !/[.,]/.test(text)) {
    if (!/^\d+$/.test(text)) return undefined;
    const n = Number(text);
    return Number.isSafeInteger(n) && n > 0 ? n : undefined;
  }
  return parseMajorMoney(text);
}

/**
 * Positive money mentions in customer text, in minor units (cents). It reads
 * amounts written with a currency symbol or code AND bare decimal numbers
 * such as "Refund 5.00 on order A-2" or "I want 10.00 back"; ids like
 * "CKO-2" and dates are not amounts because a digit next to a letter, hyphen
 * or date separator is skipped. The caller still decides which mention is the
 * requested amount and caps it by the payment facts.
 */
export function findMoneyMentions(text: string): MoneyMention[] {
  const out: MoneyMention[] = [];
  const pattern = /(?<![A-Za-z0-9_/-])(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?![A-Za-z0-9]|[-/]\d|\s*[x×]\s*\d)/g;
  for (const match of text.matchAll(pattern)) {
    const whole = match[1].replace(/,/g, "");
    const fraction = match[2] ?? "";
    const minor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
    if (minor <= 0n || minor > BigInt(Number.MAX_SAFE_INTEGER)) continue;
    out.push({ raw: match[0], minor: Number(minor), index: match.index ?? 0 });
  }
  return out;
}
