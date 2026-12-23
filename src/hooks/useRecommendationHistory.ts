import { useInfiniteQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { toBinancePair } from "../../examples/binance-adapter/binance-adapter";
import { expiredRecommendations } from "../lib/recommendations";
import { getRecommendationPage } from "../services/recommendations";

/**
 * The user's expired recommendations for `symbol`, newest first, paged from
 * trading-auth's session list (which spans all pairs, valid and expired).
 * Fetched only while `enabled` (the panel's "Expired" section is open).
 */
export function useRecommendationHistory(symbol: string, enabled: boolean) {
  const pair = toBinancePair(symbol);
  const query = useInfiniteQuery({
    queryKey: ["recommendations", "history"],
    queryFn: ({ pageParam, signal }) => getRecommendationPage(pageParam, signal),
    initialPageParam: 0,
    getNextPageParam: (last) => last.nextOffset ?? undefined,
    enabled,
    staleTime: 5 * 60_000,
    retry: 1,
  });

  const expired = useMemo(
    () => (pair ? expiredRecommendations(query.data?.pages.flatMap((p) => p.entries) ?? [], pair) : []),
    [query.data, pair],
  );

  return {
    expired,
    isLoading: query.isLoading,
    error: query.error,
    hasMore: query.hasNextPage,
    isLoadingMore: query.isFetchingNextPage,
    loadMore: () => void query.fetchNextPage(),
  };
}
