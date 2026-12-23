import { useQueries, useQuery } from "@tanstack/react-query";
import { toBinancePair } from "../../examples/binance-adapter/binance-adapter";
import { currentSessions } from "../lib/recommendations";
import { getRecommendation, getRecommendationPage, type Recommendation } from "../services/recommendations";

/**
 * The signed-in user's current recommendations for `symbol`: the newest valid
 * one per timeframe, `timeframe` (the charted one) first.
 *
 * The session list is re-read every few minutes so new and expiring sessions
 * show up; a session's result never changes, so each is fetched once.
 */
export function useRecommendations(symbol: string, timeframe: string) {
  const pair = toBinancePair(symbol);
  const list = useQuery({
    queryKey: ["recommendations", "list"],
    queryFn: async ({ signal }) => (await getRecommendationPage(0, signal)).entries,
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
    retry: 1,
  });

  const sessions = pair && list.data ? currentSessions(list.data, pair, timeframe) : [];
  const details = useQueries({
    queries: sessions.map((s) => ({
      queryKey: ["recommendations", "session", s.sessionId],
      queryFn: ({ signal }: { signal: AbortSignal }) => getRecommendation(s.sessionId, signal),
      staleTime: Infinity,
      retry: 1,
    })),
  });

  const recommendations: Recommendation[] = details.flatMap((d) => d.data ?? []);
  return {
    recommendations,
    isLoading: list.isLoading || details.some((d) => d.isLoading),
    error: list.error ?? details.find((d) => d.error)?.error ?? null,
  };
}
