import type { PairAnalysis, PatternResult } from "../../services/analysis";
import { elliottPattern } from "./elliott";
import { fibonacciDrawing, fibonacciLevels } from "./fibonacci";
import { rangePattern } from "./range";
import { wedgePattern } from "./wedge";
import type { MapContext, MappedPattern, PatternOverlay } from "./types";

export type { PatternLevel, PatternOverlay } from "./types";

/** Families this app can draw so far; others are ignored. */
const MAPPERS: Record<
  string,
  (pattern: PatternResult, id: string, ctx: MapContext) => MappedPattern | null
> = {
  FIBONACCI: (pattern, id) => {
    const drawing = fibonacciDrawing(pattern, `${id}:fib`);
    return drawing ? { drawings: [drawing], levels: fibonacciLevels(drawing), name: "Fibonacci" } : null;
  },
  ELLIOT_WAVE: elliottPattern,
  RANGE: rangePattern,
  WEDGE: wedgePattern,
};

/**
 * Whether `a` is a newer run than `b`. A newer run can expire earlier than the
 * one it replaces, so expiry only breaks ties: rows stored before lineages
 * share one confirmation time, and older backends send none.
 */
function isNewer(a: PairAnalysis, b: PairAnalysis): boolean {
  const confirmed = (e: PairAnalysis) => (e.lastConfirmedAt ? Date.parse(e.lastConfirmedAt) : 0);
  return (confirmed(a) - confirmed(b) || Date.parse(a.expiresAt) - Date.parse(b.expiresAt)) > 0;
}

/** Keep the newest entry per `key`, in order of first appearance. */
function newestBy(entries: PairAnalysis[], key: (e: PairAnalysis) => string): PairAnalysis[] {
  const newest = new Map<string, PairAnalysis>();
  for (const entry of entries) {
    const current = newest.get(key(entry));
    if (!current || isNewer(entry, current)) newest.set(key(entry), entry);
  }
  return [...newest.values()];
}

/** Identifies an analysis across reconfirmations; backends without lineages only have its expiry. */
const analysisKey = (e: PairAnalysis) => `${e.patternFamily}:${e.timeframe}:${e.lineageId ?? e.expiresAt}`;

/**
 * Ids of the patterns to hide: active ones show and expired ones hide, unless
 * the user chose otherwise (`choices`: id -> visible). The choice is stored
 * rather than "flipped from default", because a lineage keeps its id when it
 * expires and when it is reconfirmed.
 */
export function hiddenPatterns(patterns: PatternOverlay[], choices: ReadonlyMap<string, boolean>): Set<string> {
  return new Set(patterns.filter((p) => !(choices.get(p.id) ?? !p.expired)).map((p) => p.id));
}

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** One analysis entry → one overlay per drawable pattern. */
function mapEntry(entry: PairAnalysis, ctx: MapContext, expired: boolean): PatternOverlay[] {
  const mapper = MAPPERS[entry.patternFamily];
  if (!mapper) return [];
  const overlays: PatternOverlay[] = [];
  // A continued lineage keeps the same pattern_ids (each as often as before)
  // but not necessarily their order: number them per pattern_id.
  const seen = new Map<string, number>();
  (entry.analysis ?? []).forEach((pattern) => {
    const patternId = String(pattern.pattern_id ?? "");
    const nth = seen.get(patternId) ?? 0;
    seen.set(patternId, nth + 1);
    const id = `${analysisKey(entry)}:${patternId}.${nth}`;
    const mapped = mapper(pattern, id, ctx);
    if (!mapped) return;
    overlays.push({
      id,
      family: entry.patternFamily,
      timeframe: entry.timeframe,
      name: mapped.name,
      patternType: str(pattern.pattern_type),
      direction: mapped.direction !== undefined ? mapped.direction : str(pattern.direction),
      confidence: num(pattern.confidence),
      // Elliott patterns carry `wave_status` (completed / forming) instead.
      patternState: str(pattern.pattern_state) ?? str(pattern.wave_status),
      expiresAt: entry.expiresAt,
      firstDetectedAt: entry.firstDetectedAt,
      lastConfirmedAt: entry.lastConfirmedAt,
      expired,
      levels: mapped.levels,
      note: mapped.note ?? null,
      drawings: mapped.drawings,
    });
  });
  return overlays;
}

/**
 * The overlays of one timeframe's analyses, from the raw analysis response.
 * `lastBarSec` (newest candle's open time) lets families project targets past
 * the last candle; without it those projections are left out. `chartTimeframe`
 * is the timeframe being charted when it differs (a larger timeframe's patterns
 * shown on a smaller chart), so projections are spaced in its bars.
 */
export function toOverlays(
  entries: PairAnalysis[],
  timeframe: string,
  lastBarSec: number | null = null,
  isDark = true,
  chartTimeframe = timeframe,
): PatternOverlay[] {
  const ctx: MapContext = { timeframe: chartTimeframe, lastBarSec, isDark };
  return newestBy(entries.filter((e) => e.timeframe === timeframe), (e) => e.patternFamily).flatMap((entry) =>
    mapEntry(entry, ctx, false),
  );
}

/**
 * Expired analyses from the history listing, every lineage kept (it is a
 * history, not "the latest") but each only once: a reconfirmed entry moves to
 * the top, so later pages can repeat it. Targets are not projected: the chart's last candle has
 * moved on since they were made. Drawn exactly like live patterns.
 */
export function toExpiredOverlays(
  entries: PairAnalysis[],
  isDark = true,
  now = Date.now(),
): PatternOverlay[] {
  return newestBy(entries, analysisKey)
    .filter((e) => Date.parse(e.expiresAt) <= now)
    .flatMap((entry) => mapEntry(entry, { timeframe: entry.timeframe, lastBarSec: null, isDark }, true));
}
