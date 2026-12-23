/**
 * Read client for the signed-in user's trading recommendations on trading-auth
 * (via the dev server's `/api` proxy, like `services/analysis.ts`):
 *
 * - `GET /api/recommendations` lists the user's sessions, newest first, as
 *   summaries (one entry per recommendation of a session).
 * - `GET /api/recommendations/{sessionId}` returns a session's full results.
 *
 * The list already includes expired sessions (paginated), which the panel's
 * "Expired" section pages through.
 *
 * Read only: generating one (`POST`) costs a credit and is not offered here.
 */

export interface PriceRef {
  value: number;
  textReference?: string;
}

export interface Recommendation {
  sessionId: string;
  /** Position within its session (a session can hold several, even with the same action). */
  index: number;
  symbol: string;
  timeframe: string;
  status: string;
  /** "buy" | "sell" | "hold" */
  action: string;
  /** 0..1 */
  probability: number;
  /** "low" | "medium" | "high" */
  confidence: string;
  reasoning: string;
  /** Key phrases of `reasoning`, e.g. `{key, type: "bearishSignal", textReference}`. */
  highlights?: { key: string; type: string; textReference?: string }[];
  keyLevels?: {
    entryRange?: { min: number; max: number; textReference?: string } | null;
    stopLoss?: PriceRef | null;
    targetPrice?: PriceRef | null;
    currentPrice?: PriceRef | null;
    supportLevels?: PriceRef[];
    resistanceLevels?: PriceRef[];
  };
  entryStrategy?: {
    triggerCondition?: string;
    waitFor?: string;
    confirmationNeeded?: string[];
    timeframeAlignment?: string;
  };
  marketContext?: {
    pattern?: string;
    trendDirection?: string;
    timeframeSupport?: Record<string, string>;
  };
  createdAt: string;
  expiresAt: string | null;
}

/** One summary entry of the session list. */
export interface RecommendationSummary {
  sessionId: string;
  /** Position within its session; matches the full result's `index`. */
  index: number;
  symbol: string;
  timeframe: string;
  status: string;
  action: string;
  probability?: number;
  confidence?: string;
  createdAt: string;
  expiresAt?: string | null;
}

interface ListResponse<T> {
  success: boolean;
  data?: T[];
  pagination?: { limit: number; offset: number; total: number; hasMore: boolean };
}

/** Page size of the session list; the valid sessions are always among the newest. */
export const RECOMMENDATION_PAGE_SIZE = 50;

export interface RecommendationPage {
  entries: RecommendationSummary[];
  /** Offset of the next page, or null after the last one. */
  nextOffset: number | null;
}

/** One page of the user's sessions (all pairs, valid and expired), newest first. */
export async function getRecommendationPage(offset: number, signal?: AbortSignal): Promise<RecommendationPage> {
  const res = await fetch(`/api/recommendations?limit=${RECOMMENDATION_PAGE_SIZE}&offset=${offset}`, { signal });
  if (!res.ok) throw new Error(`GET /api/recommendations failed: HTTP ${res.status}`);
  const body = (await res.json()) as ListResponse<Omit<RecommendationSummary, "index">>;
  const p = body.pagination;
  // A session's recommendations are listed together, in the same order as the
  // session's full result: number them per session. Pages split on sessions.
  const seen = new Map<string, number>();
  const entries = (Array.isArray(body.data) ? body.data : []).map((e) => {
    const index = seen.get(e.sessionId) ?? 0;
    seen.set(e.sessionId, index + 1);
    return { ...e, index };
  });
  return {
    entries,
    nextOffset: p?.hasMore ? p.offset + p.limit : null,
  };
}

export async function getRecommendation(sessionId: string, signal?: AbortSignal): Promise<Recommendation[]> {
  const res = await fetch(`/api/recommendations/${encodeURIComponent(sessionId)}`, { signal });
  if (!res.ok) throw new Error(`GET /api/recommendations/${sessionId} failed: HTTP ${res.status}`);
  const body = (await res.json()) as ListResponse<Omit<Recommendation, "index">>;
  return (Array.isArray(body.data) ? body.data : []).map((r, index) => ({ ...r, index }));
}
