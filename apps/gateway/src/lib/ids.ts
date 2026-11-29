import crypto from "node:crypto";

/** Short, readable, prefixed ids: "inv_k3f9q2". Stable enough for a demo URL. */
export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(5).toString("hex")}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function sha256(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

/**
 * Duplicate-invoice fingerprint: same vendor + same number + same amount is the
 * same invoice, whatever the PDF looks like or how the number is punctuated.
 */
export function invoiceHash(input: {
  counterparty_id: string;
  number: string;
  amount: number;
}): string {
  const normalisedNumber = input.number.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return sha256(`${input.counterparty_id}|${normalisedNumber}|${input.amount}`);
}

/** YYYY-MM-DD for a Date, in UTC (all demo data is date-only). */
export function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return isoDate(d);
}

export function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

/** The demo's "today". Pinned so seeded data and screenshots stay consistent. */
export const TODAY = process.env.FINCREW_TODAY?.trim() || "2026-11-28";
