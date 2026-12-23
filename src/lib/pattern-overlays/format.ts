/** Display formatting shared by the pattern legend, popup and panels. */

export const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
/** "AT_LEVEL" → "At level" */
export const humanize = (s: string) => capitalize(s.replace(/_/g, " "));
export const percent = (c: number) => `${Math.round(c * 100)}%`;

export function formatPrice(p: number): string {
  const digits = Math.abs(p) >= 100 ? 2 : Math.abs(p) >= 1 ? 4 : 6;
  return p.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** "in 7h" / "3h ago" relative to now. */
export function relativeTime(iso: string): string {
  const mins = Math.round((Date.parse(iso) - Date.now()) / 60_000);
  const abs = Math.abs(mins);
  const span = abs < 60 ? `${abs}m` : abs < 48 * 60 ? `${Math.round(abs / 60)}h` : `${Math.round(abs / 1440)}d`;
  return mins > 0 ? `in ${span}` : `${span} ago`;
}

/** Whether a later run confirmed the pattern again after it was first detected. */
export function wasReconfirmed(p: { firstDetectedAt?: string; lastConfirmedAt?: string }): boolean {
  return !!p.firstDetectedAt && !!p.lastConfirmedAt && Date.parse(p.lastConfirmedAt) > Date.parse(p.firstDetectedAt);
}

export function directionClass(direction: string | null): string {
  if (direction === "bullish") return "text-buy";
  if (direction === "bearish") return "text-sell";
  return "text-muted-foreground";
}
