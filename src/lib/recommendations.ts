import { TIMEFRAMES } from "../pages/trading/constants";
import type { RecommendationSummary } from "../services/recommendations";

/**
 * Expired recommendations of `pair` (completed and past their validity),
 * newest first: the panel's "Expired" history.
 */
export function expiredRecommendations(
  list: RecommendationSummary[],
  pair: string,
  now = Date.now(),
): RecommendationSummary[] {
  return list
    .filter((s) => s.symbol === pair && s.status === "completed" && !!s.expiresAt && Date.parse(s.expiresAt) <= now)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

/**
 * The sessions to show for `pair`: the newest completed, still valid session
 * of each timeframe, the `charted` timeframe first, then largest to smallest.
 */
export function currentSessions(
  list: RecommendationSummary[],
  pair: string,
  charted: string,
  now = Date.now(),
): RecommendationSummary[] {
  const newest = new Map<string, RecommendationSummary>();
  for (const s of list) {
    if (s.symbol !== pair || s.status !== "completed") continue;
    if (!s.expiresAt || Date.parse(s.expiresAt) <= now) continue;
    const seen = newest.get(s.timeframe);
    if (!seen || Date.parse(s.createdAt) > Date.parse(seen.createdAt)) newest.set(s.timeframe, s);
  }
  const rank = (tf: string) => {
    const i = TIMEFRAMES.indexOf(tf as (typeof TIMEFRAMES)[number]);
    return i < 0 ? -1 : i;
  };
  return [...newest.values()].sort((a, b) => {
    if (a.timeframe === charted) return -1;
    if (b.timeframe === charted) return 1;
    return rank(b.timeframe) - rank(a.timeframe);
  });
}
