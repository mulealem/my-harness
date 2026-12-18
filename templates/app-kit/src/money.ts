/**
 * Positive money mentions in customer text, in minor units (cents). It reads
 * amounts written with a currency symbol or code AND bare decimal numbers
 * such as "Refund 5.00 on order A-2" or "I want 10.00 back"; ids like
 * "CKO-2" and dates are not amounts because a digit next to a letter, hyphen
 * or date separator is skipped. The caller still decides which mention is the
 * requested amount and caps it by the payment facts.
 */
export interface MoneyMention {
  raw: string;
  minor: number;
  index: number;
}

export function findMoneyMentions(text: string): MoneyMention[] {
  const out: MoneyMention[] = [];
  const pattern = /(?<![A-Za-z0-9_-])(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?![A-Za-z0-9])/g;
  for (const match of text.matchAll(pattern)) {
    const whole = match[1].replace(/,/g, "");
    const fraction = match[2] ?? "";
    const minor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
    if (minor <= 0n || minor > BigInt(Number.MAX_SAFE_INTEGER)) continue;
    out.push({ raw: match[0], minor: Number(minor), index: match.index ?? 0 });
  }
  return out;
}
