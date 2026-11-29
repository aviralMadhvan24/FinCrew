/**
 * Shared visual language for the UI, the charts and the 3D scene.
 *
 * Runway drives colour; risk drives emphasis; one function per meaning so a
 * stat tile, a table row and a building can never disagree about what "amber"
 * means.
 */

export const COLORS = {
  green: "#17b26a",
  amber: "#f79009",
  red: "#f04438",
  cyan: "#2563eb",
  violet: "#7a5af8",
  slate: "#98a2b3",
  ink: "#101828",
} as const;

/* Chart colours live in lib/theme.ts, where they vary by theme. */

/** > 12 months green, 6–12 amber, < 6 red; profitable counts as green. */
export function runwayColor(runwayMonths: number | null): string {
  if (runwayMonths === null) return COLORS.green;
  if (runwayMonths >= 12) return COLORS.green;
  if (runwayMonths >= 6) return COLORS.amber;
  return COLORS.red;
}

export function runwayLabel(runwayMonths: number | null): string {
  if (runwayMonths === null) return "profitable";
  return `${runwayMonths} months runway`;
}

export function riskColor(score: number): string {
  if (score >= 85) return COLORS.red;
  if (score >= 70) return "#fb923c";
  if (score >= 45) return COLORS.amber;
  return COLORS.slate;
}

/** Nearest deadline: < 10 days red, < 45 amber, otherwise cool. */
export function deadlineColor(days: number | null): string {
  if (days === null) return COLORS.slate;
  if (days <= 10) return COLORS.red;
  if (days <= 45) return COLORS.amber;
  return COLORS.cyan;
}

export function statusColor(status: string): string {
  switch (status) {
    case "open":
      return COLORS.cyan;
    case "blocked":
    case "failed":
    case "late":
      return COLORS.red;
    case "approved":
    case "posted":
    case "paid":
    case "filed":
    case "verified":
      return COLORS.green;
    case "rejected":
    case "dismissed":
      return COLORS.slate;
    case "investigating":
    case "pending":
    case "proposed":
    case "due":
    case "scheduled":
      return COLORS.amber;
    default:
      return COLORS.slate;
  }
}

/** Building height in scene units from revenue, with a floor so nothing vanishes. */
export function buildingHeight(revenuePaise: number, maxRevenuePaise: number): number {
  const ratio = maxRevenuePaise > 0 ? revenuePaise / maxRevenuePaise : 0.5;
  return 3 + ratio * 7;
}

export const MVP_LABEL: Record<string, string> = {
  real: "live",
  partial: "partial",
  "chat-only": "chat only",
  mock: "read-only",
  off: "off",
};
