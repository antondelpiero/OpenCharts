import { createBinanceMarketData, fromBinancePair, toBinancePair } from "../../examples/binance-adapter/binance-adapter.ts";
import {
  cancelOrder,
  changeOrder,
  closeTrade,
  fillOrder,
  getTrades,
  openTrade,
  placePendingOrder,
  PositionsError,
  type Trade,
} from "../services/positions.ts";
import { DEFAULT_LEVERAGE, POSITIONS_ACCOUNT_ID, type PositionsOrderInput } from "../services/positionsAccount.ts";
import type { Account, ClosedPosition, Order, Position } from "../services/schemas.ts";
import { toast } from "../services/toast.ts";
import { createDemoAdapter } from "./demo.ts";
import type { MarketDataSource, OpenChartsAdapter, TradingEvent, TradingGateway } from "./types.ts";

/**
 * Live Binance prices, with the user's trades stored by trading-auth.
 *
 * Takes the place of upstream's in-memory paper engine, which stays untouched.
 * trading-auth is the only store: every read asks it, every action is saved
 * there first. Limit and trigger (stop) orders wait there too, but it is this
 * gateway that watches the price and fills them, so only while the app is open.
 * Stop loss and take profit are refused for now.
 */

const PAGE_SIZE = 50;
/** Pause before trying a failed fill again; ticks arrive many times a second. */
const FILL_RETRY_MS = 5_000;

// No balance: 0 also keeps the chart from sizing trades by a made-up equity.
const ACCOUNT: Account = {
  id: POSITIONS_ACCOUNT_ID,
  userId: "",
  templateId: "",
  label: "Positions",
  status: "ACTIVE",
  balance: 0,
  equity: 0,
  margin: 0,
  freeMargin: 0,
  phase: "",
  startDate: "",
  createdAt: "",
  updatedAt: "",
  isHftMode: false,
};

type PositionSide = Position["side"];
type OrderSide = Order["side"];

const isOpen = (t: Trade) => t.status === "open" || t.status === "partially_closed";
const symbolOf = (t: Trade) => fromBinancePair(t.pair) ?? t.pair;
const sideOf = (t: Trade): PositionSide => (t.side === "long" ? "LONG" : "SHORT");

const openingAction = (t: Trade): OrderSide => (t.side === "long" ? "BUY" : "SELL");

/** A limit waits for its price or better; a trigger for the price to get that far. */
function isReached(type: Trade["orderType"], side: OrderSide, orderPrice: number, price: number): boolean {
  const waitsForLower = (type === "limit") === (side === "BUY");
  return waitsForLower ? price <= orderPrice : price >= orderPrice;
}

const toOrder = (t: Trade): Order & { leverage: number } => ({
  id: t.tradeId,
  accountId: ACCOUNT.id,
  symbolName: symbolOf(t),
  side: openingAction(t),
  type: t.orderType === "limit" ? "LIMIT" : t.orderType === "stop" ? "STOP" : "MARKET",
  quantity: t.size,
  price: t.orderType === "limit" ? t.orderPrice : null,
  stopPrice: t.orderType === "stop" ? t.orderPrice : null,
  takeProfit: t.takeProfit,
  stopLoss: t.stopLoss,
  status: t.status === "pending" ? "PENDING" : t.status === "cancelled" ? "CANCELLED" : "FILLED",
  filledQuantity: t.entryPrice === null ? 0 : t.size,
  avgFillPrice: t.entryPrice,
  comment: null,
  createdAt: t.createdAt,
  updatedAt: t.openedAt ?? t.createdAt,
  leverage: t.leverage,
});

/** Runs the action on every trade, then reports how many failed. */
async function forAll(trades: Trade[], action: (t: Trade) => Promise<unknown>, done: string): Promise<void> {
  const results = await Promise.allSettled(trades.map(async (t) => action(t)));
  const failed = results.filter((r) => r.status === "rejected");
  if (failed.length > 0) {
    throw new Error(`${failed.length} of ${trades.length} not ${done}: ${(failed[0]!.reason as Error).message}`);
  }
}

export function createPositionsGateway(marketData: Pick<MarketDataSource, "subscribe">): TradingGateway {
  const quotes = new Map<string, { bid: number; ask: number }>();
  const listeners = new Set<(event: TradingEvent) => void>();
  const emit = (event: TradingEvent) => listeners.forEach((listener) => listener(event));
  const emitOrder = (type: "order.placed" | "order.filled" | "order.canceled", t: Trade) =>
    emit({ type, accountId: ACCOUNT.id, orderId: t.tradeId, entity: toOrder(t) });

  // The waiting orders, so each tick can be checked without asking the backend.
  // Every read replaces them, which also brings in orders from another tab.
  let pending = new Map<string, Trade>();
  let writes = 0;
  const readTrades = async (): Promise<Trade[]> => {
    const writesBefore = writes;
    const trades = await getTrades();
    // An order saved while this was loading may be missing from the answer.
    if (writes === writesBefore) {
      pending = new Map(trades.filter((t) => t.status === "pending").map((t) => [t.tradeId, t]));
    }
    return trades;
  };
  const saved = (t: Trade): Trade => {
    writes += 1;
    if (t.status === "pending") pending.set(t.tradeId, t);
    else pending.delete(t.tradeId);
    return t;
  };

  /** Buying takes the ask, selling the bid: the prices the ticket and the live P&L show. */
  const priceFor = (symbol: string, action: "BUY" | "SELL"): number | undefined => {
    const quote = quotes.get(symbol);
    return action === "BUY" ? quote?.ask : quote?.bid;
  };
  const requirePrice = (symbol: string, action: "BUY" | "SELL"): number => {
    const price = priceFor(symbol, action);
    if (!price) throw new Error(`No price for ${symbol} yet`);
    return price;
  };
  const closeAction = (t: Trade) => (t.side === "long" ? "SELL" : "BUY");

  const filling = new Set<string>();
  function fillReachedOrders(symbol: string): void {
    for (const t of pending.values()) {
      if (symbolOf(t) !== symbol || t.orderPrice === null || filling.has(t.tradeId)) continue;
      const price = priceFor(symbol, openingAction(t));
      if (price && isReached(t.orderType, openingAction(t), t.orderPrice, price)) void fill(t.tradeId, price);
    }
  }
  /** Fills at the price that reached the order: never worse than a limit, possibly past a trigger. */
  async function fill(tradeId: string, price: number): Promise<void> {
    filling.add(tradeId);
    try {
      // Another tab may have changed, filled or cancelled it since the last read.
      const current = (await readTrades()).find((t) => t.tradeId === tradeId);
      if (current?.status !== "pending") {
        pending.delete(tradeId);
        // Without the record these only make the two lists reload.
        emit({ type: "order.canceled", accountId: ACCOUNT.id, orderId: tradeId });
        emit({ type: "position.opened", accountId: ACCOUNT.id, positionId: tradeId });
      } else if (isReached(current.orderType, openingAction(current), current.orderPrice!, price)) {
        const filled = saved(await fillOrder(tradeId, price));
        emitOrder("order.filled", filled);
        emit({ type: "position.opened", accountId: ACCOUNT.id, positionId: tradeId, entity: toPosition(filled) });
        toast.success("Order Filled", `${openingAction(filled)} ${filled.size} ${symbolOf(filled)} at ${price}`);
      }
      filling.delete(tradeId);
    } catch (err) {
      if (!(err instanceof PositionsError && err.status === 409)) {
        console.error("[positions] could not fill an order, trying again shortly", err);
      }
      setTimeout(() => filling.delete(tradeId), FILL_RETRY_MS);
    }
  }

  /** A trigger on the wrong side of the price would go off at once: that is a limit or market order. */
  const checkTrigger = (symbol: string, side: OrderSide, orderPrice: number): void => {
    const price = requirePrice(symbol, side);
    if (isReached("stop", side, orderPrice, price)) {
      throw new Error(
        `A ${side} trigger must be ${side === "BUY" ? "above" : "below"} the current price (${price})`,
      );
    }
  };
  const findPending = async (orderId: string): Promise<Trade> => {
    const t = (await readTrades()).find((x) => x.tradeId === orderId && x.status === "pending");
    if (!t) throw new Error("This order is no longer waiting");
    return t;
  };
  const cancel = async (orderId: string): Promise<void> => {
    emitOrder("order.canceled", saved(await cancelOrder(orderId)));
  };

  const toPosition = (t: Trade): Position & { leverage: number } => {
    const entryPrice = t.entryPrice ?? 0;
    const currentPrice = priceFor(symbolOf(t), closeAction(t)) ?? entryPrice;
    return {
      id: t.tradeId,
      accountId: ACCOUNT.id,
      symbolName: symbolOf(t),
      side: sideOf(t),
      quantity: t.remainingSize,
      entryPrice,
      currentPrice,
      unrealizedPnl: (currentPrice - entryPrice) * t.remainingSize * (t.side === "long" ? 1 : -1),
      margin: (entryPrice * t.remainingSize) / t.leverage,
      leverage: t.leverage,
      contractSize: 1,
      openedAt: t.openedAt ?? t.createdAt,
      stopLoss: t.stopLoss,
      takeProfit: t.takeProfit,
    };
  };

  const toClosedPositions = (t: Trade): ClosedPosition[] =>
    t.history
      .filter((e) => e.status === "closed")
      .map((e) => ({
        id: e.id,
        accountId: ACCOUNT.id,
        symbolName: symbolOf(t),
        side: sideOf(t),
        quantity: e.size,
        entryPrice: t.entryPrice ?? 0,
        exitPrice: e.price,
        realizedPnl: e.pnl ?? 0,
        commission: 0,
        swap: 0,
        openedAt: t.openedAt ?? t.createdAt,
        closedAt: e.at,
        isPartialClose: e.size < t.size,
      }));

  const close = (t: Trade, quantity?: number) =>
    closeTrade(t.tradeId, {
      price: requirePrice(symbolOf(t), closeAction(t)),
      // Leaving the size out closes the exact rest, whatever the browser's rounding.
      ...(quantity !== undefined && quantity < t.remainingSize ? { size: quantity } : {}),
    });

  const unsupported = async (): Promise<never> => {
    throw new Error("Stop loss and take profit are not available yet");
  };

  // Last: a source may send a price straight away.
  marketData.subscribe((event) => {
    if (event.type !== "tick") return;
    quotes.set(event.symbol, { bid: event.bid, ask: event.ask });
    fillReachedOrders(event.symbol);
  });

  return {
    // Never touches the network: the terminal would not start without an account.
    getAccounts: async () => [ACCOUNT],
    getPositions: async () => (await readTrades()).filter(isOpen).map(toPosition),
    getOrders: async () => (await readTrades()).filter((t) => t.status === "pending").map(toOrder),
    getClosedPositions: async (_accountId, page = 1) => {
      const rows = (await readTrades())
        .flatMap(toClosedPositions)
        .sort((a, b) => Date.parse(b.closedAt!) - Date.parse(a.closedAt!));
      return {
        data: rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
        total: rows.length,
        page,
        pageSize: PAGE_SIZE,
        totalPages: Math.max(1, Math.ceil(rows.length / PAGE_SIZE)),
      };
    },

    placeOrder: async (input: PositionsOrderInput): Promise<Order> => {
      if (input.stopLoss != null || input.takeProfit != null) return unsupported();
      const pair = toBinancePair(input.symbol);
      if (!pair) throw new Error(`Unknown symbol: ${input.symbol}`);

      const trade = {
        pair,
        side: input.side === "BUY" ? ("long" as const) : ("short" as const),
        size: input.quantity,
        leverage: input.leverage ?? DEFAULT_LEVERAGE,
      };
      if (input.type === "MARKET") {
        return toOrder(await openTrade({ ...trade, price: requirePrice(input.symbol, input.side) }));
      }
      if (input.type !== "LIMIT" && input.type !== "STOP") throw new Error(`${input.type} orders are not available`);

      // The mobile ticket puts a trigger price in `price`.
      const orderPrice = input.type === "LIMIT" ? input.price : (input.stopPrice ?? input.price);
      if (!orderPrice) throw new Error("Enter a price for this order");
      if (input.type === "STOP") checkTrigger(input.symbol, input.side, orderPrice);
      const orderType = input.type === "LIMIT" ? "limit" : "stop";
      return toOrder(saved(await placePendingOrder({ ...trade, orderType, orderPrice })));
    },

    modifyOrder: async (orderId, changes) => {
      if (changes.stopLoss != null || changes.takeProfit != null) return unsupported();
      const order = await findPending(orderId);
      // The modify dialog puts a trigger price in `price` too.
      const orderPrice = changes.stopPrice ?? changes.price;
      if (order.orderType === "stop" && orderPrice !== undefined && orderPrice !== order.orderPrice) {
        checkTrigger(symbolOf(order), openingAction(order), orderPrice);
      }
      const changed = saved(await changeOrder(orderId, { orderPrice, size: changes.quantity }));
      emitOrder("order.placed", changed); // updates the row in the Orders tab
      return toOrder(changed);
    },
    cancelOrder: cancel,
    cancelAllOrders: async () =>
      forAll((await readTrades()).filter((t) => t.status === "pending"), (t) => cancel(t.tradeId), "cancelled"),

    closePosition: async (positionId, quantity) => {
      const trade = (await readTrades()).find((t) => t.tradeId === positionId && isOpen(t));
      if (!trade) throw new Error("This position is already closed");
      await close(trade, quantity);
    },
    closeAllPositions: async () => {
      await forAll((await readTrades()).filter(isOpen), (t) => close(t), "closed");
    },

    modifyPosition: unsupported,

    // Only orders change by themselves; after any other action the terminal re-reads.
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export function createPositionsAdapter(): OpenChartsAdapter {
  const marketData = createBinanceMarketData();
  return {
    name: "binance-positions",
    marketData,
    trading: createPositionsGateway(marketData),
    // Drawings, templates and journal stay in this browser, as before.
    storage: createDemoAdapter().storage,
  };
}
