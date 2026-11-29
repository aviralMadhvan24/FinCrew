/**
 * Money in FinCrew is always exact integer paise (1 rupee = 100 paise).
 *
 * The spec calls for `NUMERIC(18,2)`; we store `BIGINT` paise instead. Same
 * intent — no binary floats anywhere near money — and it behaves identically on
 * Postgres and on the zero-infra SQLite path. Formatting to rupees happens only
 * at the edges (UI strings, LLM prompts).
 */

export type Paise = number;

export const RUPEE = 100;

export function rupeesToPaise(rupees: number): Paise {
  return Math.round(rupees * RUPEE);
}

export function paiseToRupees(paise: Paise): number {
  return paise / RUPEE;
}

/** "1,23,456.78" — Indian digit grouping, always two decimals. */
export function formatPaise(paise: Paise, opts: { sign?: boolean } = {}): string {
  const negative = paise < 0;
  const abs = Math.abs(paise);
  const whole = Math.floor(abs / RUPEE);
  const frac = String(abs % RUPEE).padStart(2, "0");
  const digits = String(whole);
  let grouped: string;
  if (digits.length <= 3) {
    grouped = digits;
  } else {
    const last3 = digits.slice(-3);
    const rest = digits.slice(0, -3);
    grouped = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",") + "," + last3;
  }
  const body = `${grouped}.${frac}`;
  if (negative) return `-${body}`;
  return opts.sign ? `+${body}` : body;
}

/** "₹1,23,456.78" */
export function formatINR(paise: Paise, opts: { sign?: boolean } = {}): string {
  const negative = paise < 0;
  const body = formatPaise(Math.abs(paise), {});
  const prefix = negative ? "-₹" : opts.sign ? "+₹" : "₹";
  return `${prefix}${body}`;
}

/** Short form for 3D labels and KPI tiles: ₹1.2Cr / ₹3.4L / ₹12.5k */
export function formatINRShort(paise: Paise): string {
  const rupees = paiseToRupees(paise);
  const abs = Math.abs(rupees);
  const sign = rupees < 0 ? "-" : "";
  if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(abs / 1e7 >= 10 ? 0 : 1)}Cr`;
  if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(abs / 1e5 >= 10 ? 0 : 1)}L`;
  if (abs >= 1e3) return `${sign}₹${(abs / 1e3).toFixed(abs / 1e3 >= 10 ? 0 : 1)}k`;
  return `${sign}₹${abs.toFixed(0)}`;
}

export function sumPaise(values: readonly Paise[]): Paise {
  return values.reduce((acc, v) => acc + v, 0);
}
