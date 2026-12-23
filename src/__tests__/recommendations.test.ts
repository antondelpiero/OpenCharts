import { afterEach, describe, expect, it, vi } from "vitest";
import { currentSessions, expiredRecommendations } from "../lib/recommendations";
import { toUnixSeconds } from "../lib/pattern-overlays/fibonacci";
import { recommendationKey, recommendationOverlay } from "../lib/pattern-overlays/recommendation";
import { getRecommendation, getRecommendationPage, type Recommendation, type RecommendationSummary } from "../services/recommendations";

const now = Date.parse("2026-11-23T12:00:00Z");
const s = (sessionId: string, timeframe: string, createdAt: string, expiresAt: string | null, extra: Partial<RecommendationSummary> = {}): RecommendationSummary => ({
  sessionId, index: 0, symbol: "BTCUSDT", timeframe, status: "completed", action: "sell", createdAt, expiresAt, ...extra,
});

describe("currentSessions", () => {
  it("keeps the newest valid session per timeframe, charted timeframe first, then largest", () => {
    const list = [
      s("a", "4h", "2026-11-23T09:30:00Z", "2026-11-23T13:22:00Z"),
      s("b", "1d", "2026-11-23T09:24:00Z", "2026-11-23T13:06:00Z"),
      s("c", "1h", "2026-11-23T10:00:00Z", "2026-11-23T13:00:00Z"),
      s("old-4h", "4h", "2026-11-23T05:00:00Z", "2026-11-23T13:10:00Z"),
    ];
    expect(currentSessions(list, "BTCUSDT", "4h", now).map((x) => x.sessionId)).toEqual(["a", "b", "c"]);
    expect(currentSessions(list, "BTCUSDT", "15m", now).map((x) => x.sessionId)).toEqual(["b", "a", "c"]);
  });

  it("drops expired, unfinished and other pairs' sessions", () => {
    const list = [
      s("expired", "1d", "2026-11-22T09:00:00Z", "2026-11-22T13:00:00Z"),
      s("processing", "4h", "2026-11-23T11:00:00Z", null, { status: "processing" }),
      s("eth", "1d", "2026-11-23T09:00:00Z", "2026-11-23T13:00:00Z", { symbol: "ETHUSDT" }),
    ];
    expect(currentSessions(list, "BTCUSDT", "1d", now)).toEqual([]);
  });
});


describe("recommendationOverlay", () => {
  // Abridged from trading-auth, BTCUSDT 4h, 2026-11-23.
  const rec: Recommendation = {
    sessionId: "36b1", index: 0, symbol: "BTCUSDT", timeframe: "4h", status: "completed", action: "sell",
    probability: 0.55, confidence: "medium", reasoning: "r",
    keyLevels: {
      entryRange: { min: 61945.5, max: 62362.5 },
      stopLoss: { value: 63392.1 },
      targetPrice: { value: 59340.72 },
      supportLevels: [{ value: 60351.2, textReference: "4h low" }],
      resistanceLevels: [{ value: 62884.7, textReference: "EMA50" }],
    },
    entryStrategy: { triggerCondition: "4h rejection inside the entry range" },
    createdAt: "2026-11-23T09:30:48.320Z",
    expiresAt: "2026-11-23T13:22:39.580Z",
  };
  const ctx = { timeframe: "4h", lastBarSec: Date.parse("2026-11-23T08:00:00Z") / 1000, isDark: true };
  const o = recommendationOverlay(rec, ctx)!;
  const d = (suffix: string) => o.drawings.find((x) => x.id === `${recommendationKey(rec)}:${suffix}`)!;
  const created = toUnixSeconds(rec.createdAt);

  it("boxes the entry zone from creation time, in very transparent green", () => {
    expect(d("entry")).toMatchObject({ type: "rectangle", time: created, price: 62362.5, price2: 61945.5, fillOpacity: 0.1 });
  });

  it("draws stop and target from creation time to the right edge", () => {
    expect(d("stop")).toMatchObject({ type: "trendline", price: 63392.1, time: created, extendRight: true, color: "#ef4444" });
    expect(d("target")).toMatchObject({ price: 59340.72, time: created, extendRight: true });
  });

  it("draws support and resistance as full-width dashed lines", () => {
    expect(d("sup0")).toMatchObject({ type: "horizontal", price: 60351.2, lineStyle: "dashed" });
    expect(d("res0")).toMatchObject({ type: "horizontal", price: 62884.7, lineStyle: "dashed" });
  });

  it("summarises it for the legend and popup", () => {
    expect(o).toMatchObject({ family: "RECOMMENDATION", name: "Recommendation · SELL", direction: "bearish", confidence: 0.55 });
    expect(o.levels.map((l) => l.label)).toEqual(["Stop", "Resistance", "Entry zone", "Entry zone", "Support", "Target"]);
    expect(o.note).toBe("4h rejection inside the entry range");
    expect(recommendationOverlay({ ...rec, action: "buy" }, ctx)!.direction).toBe("bullish");
  });
});

describe("expiredRecommendations", () => {
  it("keeps the pair's completed, expired ones, newest first", () => {
    const list = [
      s("old", "4h", "2026-11-20T09:00:00Z", "2026-11-20T13:00:00Z"),
      s("valid", "4h", "2026-11-23T11:00:00Z", "2026-11-23T15:00:00Z"),
      s("newer", "1d", "2026-11-22T09:00:00Z", "2026-11-22T13:00:00Z"),
      s("eth", "1d", "2026-11-22T10:00:00Z", "2026-11-22T13:00:00Z", { symbol: "ETHUSDT" }),
      s("processing", "1d", "2026-11-21T10:00:00Z", null, { status: "processing" }),
    ];
    expect(expiredRecommendations(list, "BTCUSDT", now).map((x) => x.sessionId)).toEqual(["newer", "old"]);
  });
});

describe("recommendation identity", () => {
  afterEach(() => vi.unstubAllGlobals());
  const reply = (body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status: 200 }));

  it("numbers a session's recommendations, so two with the same action get distinct keys", async () => {
    const base = { symbol: "BTCUSDT", timeframe: "1h", status: "completed", action: "buy", createdAt: "2026-06-29T23:44:13Z" };
    vi.stubGlobal("fetch", reply({ success: true, data: [{ ...base, sessionId: "a" }, { ...base, sessionId: "a" }, { ...base, sessionId: "b" }],
      pagination: { limit: 50, offset: 0, total: 3, hasMore: false } }));
    const page = await getRecommendationPage(0);
    expect(page.entries.map((e) => recommendationKey(e))).toEqual(["rec:a:0", "rec:a:1", "rec:b:0"]);
    expect(page.nextOffset).toBeNull();
  });

  it("gives a session's full results the same positions as its list entries", async () => {
    vi.stubGlobal("fetch", reply({ success: true, data: [{ sessionId: "a", action: "buy" }, { sessionId: "a", action: "buy" }] }));
    expect((await getRecommendation("a")).map((r) => recommendationKey(r))).toEqual(["rec:a:0", "rec:a:1"]);
  });
});
