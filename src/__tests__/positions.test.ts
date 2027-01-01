import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPositionsGateway } from "../adapter/positions";
import type { MarketEvent } from "../adapter/types";
import type { Trade } from "../services/positions";
import type { PositionsOrderInput } from "../services/positionsAccount";

const trade = (extra: Partial<Trade> = {}): Trade => ({
  tradeId: "A", status: "open", pair: "BTCUSDT", side: "long", size: 1, remainingSize: 1,
  entryPrice: 88_000, stopLoss: null, takeProfit: null, leverage: 1,
  createdAt: "2026-12-24T09:00:00Z", openedAt: "2026-12-24T09:00:00Z", history: [], ...extra,
});
const closed = (id: string, at: string, size = 0.3) =>
  ({ id, status: "closed" as const, size, price: 90_000, pnl: 600, at });

let trades: Trade[];
let reply: ((url: string, init?: RequestInit) => Response | undefined) | undefined;
const fetchMock = vi.fn(async (url: string, init?: RequestInit) =>
  reply?.(url, init) ?? Response.json({ success: true, data: init?.method === "POST" ? trade() : trades }));
const posts = () =>
  fetchMock.mock.calls.filter(([, init]) => init?.method === "POST").map(([url, init]) => [url, JSON.parse(String(init!.body))]);

function gateway(withPrice = true) {
  return createPositionsGateway({
    subscribe: (handler: (e: MarketEvent) => void) => {
      if (withPrice) handler({ type: "tick", symbol: "BTCUSD", bid: 90_000, ask: 90_010 });
      return () => {};
    },
  });
}
const order = { accountId: "positions", symbol: "BTCUSD", type: "MARKET" as const, quantity: 0.5 };

beforeEach(() => {
  trades = [];
  reply = undefined;
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("positions gateway", () => {
  it("opens a long at the ask and a short at the bid, naming no user", async () => {
    await gateway().placeOrder({ ...order, side: "BUY" });
    await gateway().placeOrder({ ...order, side: "SELL" });
    expect(posts()).toEqual([
      ["/api/positions", { pair: "BTCUSDT", side: "long", size: 0.5, price: 90_010, leverage: 10, orderType: "market" }],
      ["/api/positions", { pair: "BTCUSDT", side: "short", size: 0.5, price: 90_000, leverage: 10, orderType: "market" }],
    ]);
  });

  it("refuses what it cannot run, and trading without a price, before saving anything", async () => {
    await expect(gateway().placeOrder({ ...order, side: "BUY", type: "LIMIT", price: 1 })).rejects.toThrow(/not available/);
    await expect(gateway().placeOrder({ ...order, side: "BUY", stopLoss: 1 })).rejects.toThrow(/not available/);
    await expect(gateway(false).placeOrder({ ...order, side: "BUY" })).rejects.toThrow(/No price/);
    expect(posts()).toEqual([]);
  });

  it("sends the chosen leverage, and shows the margin of what is left without changing the P&L", async () => {
    await gateway().placeOrder({ ...order, side: "BUY", leverage: 25 } as PositionsOrderInput);
    expect(posts()[0]![1]).toMatchObject({ size: 0.5, leverage: 25 });

    trades = [trade({ leverage: 10, status: "partially_closed", remainingSize: 0.5 })];
    const [p] = await gateway().getPositions("positions");
    expect(p).toMatchObject({ leverage: 10, margin: 4_400, unrealizedPnl: 1_000 });
  });

  it("lists open and partly closed trades with what is left and its P&L", async () => {
    trades = [
      trade({ tradeId: "short", side: "short" }),
      trade({ tradeId: "part", status: "partially_closed", remainingSize: 0.7 }),
      trade({ tradeId: "done", status: "closed", remainingSize: 0 }),
      trade({ tradeId: "waiting", status: "pending", entryPrice: null }),
    ];
    const list = await gateway().getPositions("positions");
    expect(list.map((p) => [p.id, p.side, p.quantity])).toEqual([["short", "SHORT", 1], ["part", "LONG", 0.7]]);
    expect(list[0]!.unrealizedPnl).toBeCloseTo(-2_010);
    expect(list[1]!.unrealizedPnl).toBeCloseTo(1_400);
  });

  it("closes a part with a size, and everything without one", async () => {
    trades = [trade({ remainingSize: 0.7 }), trade({ tradeId: "B", side: "short" })];
    const g = gateway();
    await g.closePosition("A", 0.3);
    await g.closePosition("A", 0.7);
    await g.closePosition("B");
    expect(posts()).toEqual([
      ["/api/positions/A/close", { price: 90_000, size: 0.3, reason: "manual" }],
      ["/api/positions/A/close", { price: 90_000, reason: "manual" }],
      ["/api/positions/B/close", { price: 90_010, reason: "manual" }],
    ]);
  });

  it("closes all it can and reports the rest", async () => {
    trades = [trade(), trade({ tradeId: "B" }), trade({ tradeId: "done", status: "closed" })];
    reply = (url) => (url.includes("/B/") ? Response.json({ error: "Trade is closed" }, { status: 409 }) : undefined);
    await expect(gateway().closeAllPositions()).rejects.toThrow("1 of 2 not closed: Trade is closed");
    expect(posts()).toHaveLength(2);
  });

  it("lists every close across trades, newest first", async () => {
    trades = [
      trade({ history: [closed("a1", "2026-12-24T10:00:00Z"), closed("a2", "2026-12-26T10:00:00Z", 1)] }),
      trade({ tradeId: "B", history: [closed("b1", "2026-12-25T10:00:00Z")] }),
    ];
    const page = await gateway().getClosedPositions("positions");
    expect(page.data.map((c) => c.id)).toEqual(["a2", "b1", "a1"]);
    expect(page).toMatchObject({ total: 3, totalPages: 1 });
  });

  it("starts without the backend, but does not pass an outage off as no positions", async () => {
    reply = () => new Response("<!doctype html>", { status: 200 });
    expect(await gateway().getAccounts()).toHaveLength(1);
    await expect(gateway().getPositions("positions")).rejects.toThrow(/not available/);
  });
});
