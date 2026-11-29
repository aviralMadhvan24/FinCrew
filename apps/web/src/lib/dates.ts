/**
 * Dates are compared against the demo's pinned "today" so seeded data, the
 * compliance overlay and any screenshot agree about what is overdue.
 */
export const DEMO_TODAY = process.env.NEXT_PUBLIC_FINCREW_TODAY || "2026-11-28";

export function daysUntil(date: string, from: string = DEMO_TODAY): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${date}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

export function formatDate(date: string): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  return parsed.toLocaleDateString(undefined, {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}
