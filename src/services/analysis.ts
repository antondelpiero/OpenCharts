/**
 * Read client for the trading backend's stored LLM analysis.
 *
 * `GET /api/analyze/{pair}` on trading-auth (via the dev server's `/api`
 * proxy): the signed-in user's valid analyses for the pair, across all pattern
 * families and timeframes. trading-api serves the same shape. This is the only
 * module that knows the URL.
 *
 * Deliberately a plain fetch, not `services/api/request.ts`: that wrapper adds
 * this app's own auth token and refresh logic, which the trading backend does
 * not use. Until the app signs users in, the dev proxy adds the bearer token
 * (API_PROXY_TOKEN).
 */

/** One raw pattern object as the LLM stored it. Fields vary by family. */
export type PatternResult = Record<string, unknown>;

export interface PairAnalysis {
  /**
   * Shared by consecutive runs that keep finding the same patterns; trading-auth
   * keeps one entry per lineage and updates it in place. Absent on older backends.
   */
  lineageId?: string;
  /** When the lineage was first stored for the user (trading-auth only). */
  firstDetectedAt?: string;
  /** When the engine last confirmed it (trading-auth only). */
  lastConfirmedAt?: string;
  symbol: string;
  patternFamily: string;
  timeframe: string;
  /** ISO timestamp; the analysis is valid until then. Changes when the lineage is reconfirmed. */
  expiresAt: string;
  /** Null when the stored result is empty. */
  analysis: PatternResult[] | null;
}

interface AnalyzeResponse {
  success: boolean;
  /** Absent (not `[]`) when the pair has no valid analysis. */
  data?: PairAnalysis[];
}

/**
 * The stored analysis as a list of patterns. Older trading-auth rows wrap the
 * whole entry once more (`{symbol, …, analysis: [...]}`): unwrap that. Anything
 * else that is not a list counts as no patterns rather than breaking the chart.
 */
export function normaliseAnalysis(raw: unknown): PatternResult[] | null {
  if (Array.isArray(raw)) return raw.filter((p): p is PatternResult => !!p && typeof p === "object");
  if (raw && typeof raw === "object" && "analysis" in raw) return normaliseAnalysis((raw as { analysis: unknown }).analysis);
  return null;
}

function normaliseEntries(data: unknown): PairAnalysis[] {
  if (!Array.isArray(data)) return [];
  return data.map((e: PairAnalysis) => ({ ...e, analysis: normaliseAnalysis(e.analysis) }));
}

export async function getPairAnalyses(pair: string, signal?: AbortSignal): Promise<PairAnalysis[]> {
  const res = await fetch(`/api/analyze/${encodeURIComponent(pair)}`, { signal });
  if (!res.ok) throw new Error(`GET /api/analyze/${pair} failed: HTTP ${res.status}`);
  const body = (await res.json()) as AnalyzeResponse;
  return normaliseEntries(body.data);
}

export interface AnalysisPagination {
  limit: number;
  offset: number;
  total: number;
  hasMore: boolean;
}

export interface AnalysisHistoryPage {
  entries: PairAnalysis[];
  pagination: AnalysisPagination;
  /** False when the backend ignores `includeExpired` (no `pagination` in the reply). */
  supported: boolean;
}

/** Page size for the analysis history (trading-api's default). */
export const HISTORY_PAGE_SIZE = 50;

/**
 * Every completed analysis for the pair, valid and expired, latest update first, one
 * page at a time (`GET /api/analyze/{pair}?includeExpired=true&limit&offset`).
 */
export async function getPairAnalysisHistory(
  pair: string,
  offset: number,
  signal?: AbortSignal,
): Promise<AnalysisHistoryPage> {
  const qs = new URLSearchParams({
    includeExpired: "true",
    limit: String(HISTORY_PAGE_SIZE),
    offset: String(offset),
  });
  const res = await fetch(`/api/analyze/${encodeURIComponent(pair)}?${qs}`, { signal });
  if (!res.ok) throw new Error(`GET /api/analyze/${pair} (history) failed: HTTP ${res.status}`);
  const body = (await res.json()) as AnalyzeResponse & { pagination?: AnalysisPagination };
  return {
    entries: normaliseEntries(body.data),
    pagination: body.pagination ?? { limit: HISTORY_PAGE_SIZE, offset, total: 0, hasMore: false },
    supported: body.pagination !== undefined,
  };
}
