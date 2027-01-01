import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPositionsGateway } from "../adapter/positions";
import type { MarketEvent } from "../adapter/types";
import type { Trade } from "../services/positions";
import type { PositionsOrderInput } from "../services/positionsAccount";

const trade = (extra: Partial<Trade> = {}): Trade => ({
  tradeId: "A", status: "open", pair: "BTCUSDT", side: "long", orderType: "market", orderPrice: null, size: 1, remainingSize: 1,
  entryPrice: 88_000, stopLoss: null, takeProfit: null, leverage: 1,
  createdAt: "2026-12-24T09:00:00Z", openedAt: "2026-12-24T09:00:00Z", history: [], ...extra,
});
const closed = (id: string, at: string, size = 0.3) =>
  ({ id, status: "closed" as const, size, price: 90_000, pnl: 600, at });

let trades: Trade[];
let reply: ((url: string, init?: RequestInit) => Response | undefined) | undefined;
const fetchMock = vi.fn(async (url: string, init?: RequestInit) =>
  reply?.(url, init) ?? Response.json({ success: true, data: init?.method === "POST" ? trade() : trades }));
const writes = () =>
  fetchMock.mock.calls.filter(([, init]) => init?.method).map(([url, init]) => [url, JSON.parse(String(init!.body))]);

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
    expect(writes()).toEqual([
      ["/api/positions", { pair: "BTCUSDT", side: "long", size: 0.5, price: 90_010, leverage: 10, orderType: "market" }],
      ["/api/positions", { pair: "BTCUSDT", side: "short", size: 0.5, price: 90_000, leverage: 10, orderType: "market" }],
    ]);
  });

  it("refuses what it cannot run, and trading without a price, before saving anything", async () => {
    await expect(gateway().placeOrder({ ...order, side: "BUY", type: "LIMIT" })).rejects.toThrow(/Enter a price/);
    await expect(gateway().placeOrder({ ...order, side: "BUY", type: "STOP", stopPrice: 90_000 })).rejects.toThrow(/above/);
    await expect(gateway().placeOrder({ ...order, side: "SELL", type: "STOP", stopPrice: 90_005 })).rejects.toThrow(/below/);
    await expect(gateway().placeOrder({ ...order, side: "BUY", stopLoss: 1 })).rejects.toThrow(/not available/);
    await expect(gateway(false).placeOrder({ ...order, side: "BUY" })).rejects.toThrow(/No price/);
    expect(writes()).toEqual([]);
  });

  it("sends the chosen leverage, and shows the margin of what is left without changing the P&L", async () => {
    await gateway().placeOrder({ ...order, side: "BUY", leverage: 25 } as PositionsOrderInput);
    expect(writes()[0]![1]).toMatchObject({ size: 0.5, leverage: 25 });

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
    expect(writes()).toEqual([
      ["/api/positions/A/close", { price: 90_000, size: 0.3, reason: "manual" }],
      ["/api/positions/A/close", { price: 90_000, reason: "manual" }],
      ["/api/positions/B/close", { price: 90_010, reason: "manual" }],
    ]);
  });

  it("closes all it can and reports the rest", async () => {
    trades = [trade(), trade({ tradeId: "B" }), trade({ tradeId: "done", status: "closed" })];
    reply = (url) => (url.includes("/B/") ? Response.json({ error: "Trade is closed" }, { status: 409 }) : undefined);
    await expect(gateway().closeAllPositions()).rejects.toThrow("1 of 2 not closed: Trade is closed");
    expect(writes()).toHaveLength(2);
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

describe("limit and trigger orders", () => {
  /** A backend that keeps its trades, and a price the test moves. */
  function live(...start: Trade[]) {
    trades = start;
    reply = (url, init) => {
      if (!init?.method) return undefined;
      const body = JSON.parse(String(init.body));
      const [, id, action] = url.replace("/api/positions", "").split("/");
      let t = trades.find((x) => x.tradeId === id);
      if (!t) trades.push((t = waiting({ ...body, tradeId: "new", remainingSize: body.size })));
      else if (t.status !== "pending") return Response.json({ error: "Order is not pending" }, { status: 409 });
      else if (action === "fill") Object.assign(t, { status: "open", entryPrice: body.price });
      else if (action === "cancel") t.status = "cancelled";
      else Object.assign(t, body);
      return Response.json({ data: { ...t } });
    };
    let handler!: (e: MarketEvent) => void;
    const g = createPositionsGateway({ subscribe: (h) => ((handler = h), () => {}) });
    const events: string[] = [];
    g.subscribe((e) => events.push(e.type));
    return { g, events, tick: async (bid: number, ask = bid + 10) => {
      handler({ type: "tick", symbol: "BTCUSD", bid, ask });
      await vi.advanceTimersByTimeAsync(0);
    } };
  }
  const waiting = (extra: Partial<Trade> = {}) =>
    trade({ status: "pending", orderType: "limit", orderPrice: 88_000, entryPrice: null, openedAt: null, ...extra });
  const fills = () => writes().filter(([url]) => String(url).endsWith("/fill"));

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("saves them waiting, also when a trigger price arrives in `price`", async () => {
    const { g, tick } = live();
    await tick(90_000);
    await g.placeOrder({ ...order, side: "BUY", type: "LIMIT", price: 88_000 });
    await g.placeOrder({ ...order, side: "SELL", type: "STOP", price: 87_000 });
    const base = { pair: "BTCUSDT", size: 0.5, leverage: 10 };
    expect(writes()).toEqual([
      ["/api/positions", { ...base, side: "long", orderType: "limit", orderPrice: 88_000 }],
      ["/api/positions", { ...base, side: "short", orderType: "stop", orderPrice: 87_000 }],
    ]);
    expect(await g.getOrders("positions")).toMatchObject([
      { type: "LIMIT", side: "BUY", price: 88_000, status: "PENDING" },
      { type: "STOP", side: "SELL", stopPrice: 87_000, status: "PENDING" },
    ]);
  });

  // [type, side, level, bid that must not fill, bid that fills, fill price]; the ask is 10 higher.
  it.each([
    ["limit", "long", 88_000, 87_991, 87_900, 87_910],
    ["limit", "short", 92_000, 91_999, 92_100, 92_100],
    ["stop", "long", 92_000, 91_989, 92_100, 92_110],
    ["stop", "short", 88_000, 88_001, 87_900, 87_900],
  ] as const)("fills a %s %s once its price is reached, at the price of that moment", async (orderType, side, orderPrice, before, at, price) => {
    const { g, tick, events } = live(waiting({ orderType, side, orderPrice }));
    await g.getOrders("positions");
    await tick(before);
    expect(fills()).toEqual([]);
    await Promise.all([tick(at), tick(at), tick(at)]);
    expect(fills()).toEqual([["/api/positions/A/fill", { price }]]);
    expect(events).toEqual(["order.filled", "position.opened"]);
    expect(await g.getOrders("positions")).toEqual([]);
    expect(await g.getPositions("positions")).toHaveLength(1);
  });

  it("does not fill an order that was moved or cancelled in another tab", async () => {
    const { g, tick } = live(waiting(), waiting({ tradeId: "B" }));
    await g.getOrders("positions");
    trades = [waiting({ orderPrice: 80_000 }), waiting({ tradeId: "B", status: "cancelled" })];
    await tick(87_000);
    await tick(87_000);
    expect(fills()).toEqual([]);
  });

  it("tries again a few seconds after a failed fill, not on every tick", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { g, tick } = live(waiting());
    await g.getOrders("positions");
    const working = reply;
    reply = (url) => (url.endsWith("/fill") ? new Response("", { status: 502 }) : undefined);
    await tick(87_000);
    await tick(87_000);
    expect(fills()).toHaveLength(1);
    reply = working;
    await vi.advanceTimersByTimeAsync(5_000);
    await tick(87_000);
    expect(fills()).toHaveLength(2);
    expect(await g.getPositions("positions")).toHaveLength(1);
  });

  it("changes and cancels a waiting order, and then leaves it alone", async () => {
    const { g, tick } = live(waiting({ orderType: "stop", orderPrice: 92_000 }));
    await tick(90_000);
    await expect(g.modifyOrder("A", { price: 89_000 })).rejects.toThrow(/above/);
    await expect(g.modifyOrder("A", { price: 95_000, stopLoss: 1 })).rejects.toThrow(/not available/);
    await g.modifyOrder("A", { price: 95_000, quantity: 2 });
    await tick(93_000);
    await g.cancelOrder("A");
    await tick(96_000);
    expect(writes()).toEqual([
      ["/api/positions/A", { orderPrice: 95_000, size: 2 }],
      ["/api/positions/A/cancel", {}],
    ]);
  });
});
