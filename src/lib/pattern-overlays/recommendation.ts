import { TF_INTERVAL_MS, type DrawingLine, type Timeframe } from "../../pages/trading/constants";
import type { PriceRef, Recommendation } from "../../services/recommendations";
import { toUnixSeconds } from "./fibonacci";
import { formatPrice } from "./format";
import { INVALIDATION_COLOR, PROJECT_GAP_BARS, PROJECT_WIDTH_BARS, label, withHalo } from "./style";
import type { MapContext, PatternLevel, PatternOverlay } from "./types";

/**
 * A trading recommendation → one chart overlay: the entry zone as a box (very
 * transparent green, solid border) from the moment it was made up to the
 * projection area right of the last candle, stop (red) and target (green) from
 * that moment carried to the right edge, and support/resistance as thin dashed
 * lines across the whole chart (structural levels, not tied to this trade).
 * Labels sit right of the candles in two columns, trade levels first, so
 * nearby levels don't print over each other.
 *
 * It is a PatternOverlay so the chart legend, info popup and eye work for it
 * unchanged.
 */

const ENTRY_COLOR = "#22c55e";
const ENTRY_FILL_OPACITY = 0.1;
const TARGET_COLOR = "#22c55e";
const SUPPORT_COLOR = "#4ade80";
const RESISTANCE_COLOR = "#f87171";
/** Bars between the trade-level label column and the support/resistance one. */
const SECOND_COLUMN_BARS = 9;

/** Stable key of one recommendation: its session and position in it (a session can hold several). */
export function recommendationKey(rec: Pick<Recommendation, "sessionId" | "index">): string {
  return `rec:${rec.sessionId}:${rec.index}`;
}

export function recommendationOverlay(rec: Recommendation, ctx: MapContext): PatternOverlay | null {
  const id = recommendationKey(rec);
  const start = toUnixSeconds(rec.createdAt);
  if (start === null) return null;
  const levels = rec.keyLevels ?? {};

  // Right end of the box and where labels go: the projection area right of
  // the last candle; without candles, the end of the recommendation's validity.
  const intervalSec = (TF_INTERVAL_MS[ctx.timeframe as Timeframe] ?? 60_000) / 1000;
  const labelTime =
    ctx.lastBarSec !== null ? ctx.lastBarSec + PROJECT_GAP_BARS * intervalSec : (toUnixSeconds(rec.expiresAt) ?? start);
  const boxEnd = ctx.lastBarSec !== null ? labelTime + PROJECT_WIDTH_BARS * intervalSec : labelTime;

  const line = (key: string, price: number, color: string, width: number, dashed: boolean): DrawingLine => ({
    id: `${id}:${key}`,
    type: "trendline",
    time: start,
    price,
    time2: Math.max(boxEnd, start + intervalSec),
    price2: price,
    extendRight: true,
    color,
    width,
    lineStyle: dashed ? "dashed" : "solid",
    locked: true,
  });
  const text = (key: string, price: number, content: string, color: string, column = 0): DrawingLine =>
    label(
      `${id}:${key}:label`,
      content,
      { timeSec: labelTime + column * SECOND_COLUMN_BARS * intervalSec, price },
      color,
      ctx.isDark,
      false,
    );

  const drawings: DrawingLine[] = [];
  const side = rec.action.toUpperCase();

  // Support / resistance first, so the trade levels draw on top of them.
  const sr = (kind: "sup" | "res", list: PriceRef[] | undefined, color: string, prefix: string) =>
    (list ?? []).forEach((l, i) => {
      if (!Number.isFinite(l.value)) return;
      drawings.push(
        { id: `${id}:${kind}${i}`, type: "horizontal", price: l.value, color, width: 1, lineStyle: "dashed", locked: true },
        text(`${kind}${i}`, l.value, `${prefix} ${formatPrice(l.value)}`, color, 1),
      );
    });
  sr("res", levels.resistanceLevels, RESISTANCE_COLOR, "R");
  sr("sup", levels.supportLevels, SUPPORT_COLOR, "S");

  const entry = levels.entryRange;
  if (entry && Number.isFinite(entry.min) && Number.isFinite(entry.max)) {
    drawings.push(
      {
        id: `${id}:entry`,
        type: "rectangle",
        time: start,
        price: Math.max(entry.min, entry.max),
        time2: boxEnd,
        price2: Math.min(entry.min, entry.max),
        color: ENTRY_COLOR,
        fillColor: ENTRY_COLOR,
        fillOpacity: ENTRY_FILL_OPACITY,
        width: 1.5,
        locked: true,
      },
      text("entry", Math.max(entry.min, entry.max), `${side} entry ${formatPrice(entry.min)} – ${formatPrice(entry.max)}`, ENTRY_COLOR),
    );
  }
  if (levels.stopLoss && Number.isFinite(levels.stopLoss.value)) {
    const p = levels.stopLoss.value;
    drawings.push(...withHalo(line("stop", p, INVALIDATION_COLOR, 2, false), ctx.isDark), text("stop", p, `Stop ${formatPrice(p)}`, INVALIDATION_COLOR));
  }
  if (levels.targetPrice && Number.isFinite(levels.targetPrice.value)) {
    const p = levels.targetPrice.value;
    drawings.push(...withHalo(line("target", p, TARGET_COLOR, 2, false), ctx.isDark), text("target", p, `Target ${formatPrice(p)}`, TARGET_COLOR));
  }

  return {
    id,
    family: "RECOMMENDATION",
    timeframe: rec.timeframe,
    name: `Recommendation · ${side}`,
    patternType: null,
    direction: rec.action === "buy" ? "bullish" : rec.action === "sell" ? "bearish" : null,
    confidence: Number.isFinite(rec.probability) ? rec.probability : null,
    patternState: rec.confidence ? `${rec.confidence}_confidence` : null,
    expiresAt: rec.expiresAt ?? rec.createdAt,
    expired: false,
    levels: popupLevels(rec),
    note: rec.entryStrategy?.triggerCondition || null,
    drawings,
  };
}

/** Target, entry, current price, stop, then support/resistance; top to bottom by price. */
function popupLevels(rec: Recommendation): PatternLevel[] {
  const l = rec.keyLevels ?? {};
  const out: PatternLevel[] = [];
  if (l.targetPrice) out.push({ label: "Target", price: l.targetPrice.value });
  if (l.entryRange) out.push({ label: "Entry zone", price: l.entryRange.max }, { label: "Entry zone", price: l.entryRange.min });
  if (l.stopLoss) out.push({ label: "Stop", price: l.stopLoss.value });
  for (const r of l.resistanceLevels ?? []) out.push({ label: "Resistance", price: r.value });
  for (const s of l.supportLevels ?? []) out.push({ label: "Support", price: s.value });
  return out.filter((x) => Number.isFinite(x.price)).sort((a, b) => b.price - a.price);
}
