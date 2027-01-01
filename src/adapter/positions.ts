import { createBinanceMarketData, fromBinancePair, toBinancePair } from "../../examples/binance-adapter/binance-adapter.ts";
import { closeTrade, getTrades, openTrade, type Trade } from "../services/positions.ts";
import { DEFAULT_LEVERAGE, POSITIONS_ACCOUNT_ID, type PositionsOrderInput } from "../services/positionsAccount.ts";
import type { Account, ClosedPosition, Order, Position } from "../services/schemas.ts";
import { createDemoAdapter } from "./demo.ts";
import type { MarketDataSource, OpenChartsAdapter, TradingGateway } from "./types.ts";

/**
 * Live Binance prices, with the user's trades stored by trading-auth.
 *
 * Takes the place of upstream's in-memory paper engine, which stays untouched.
 * trading-auth is the only store: every read asks it, every action is saved
 * there first. Market trades only for now; nothing triggers by itself, so
 * limit/stop orders, stop loss and take profit are refused.
 */

const PAGE_SIZE = 50;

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

const isOpen = (t: Trade) => t.status === "open" || t.status === "partially_closed";
const symbolOf = (t: Trade) => fromBinancePair(t.pair) ?? t.pair;
const sideOf = (t: Trade): PositionSide => (t.side === "long" ? "LONG" : "SHORT");

export function createPositionsGateway(marketData: Pick<MarketDataSource, "subscribe">): TradingGateway {
  const quotes = new Map<string, { bid: number; ask: number }>();
  marketData.subscribe((event) => {
    if (event.type === "tick") quotes.set(event.symbol, { bid: event.bid, ask: event.ask });
  });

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
    throw new Error("Orders, stop loss and take profit are not available yet");
  };

  return {
    // Never touches the network: the terminal would not start without an account.
    getAccounts: async () => [ACCOUNT],
    getPositions: async () => (await getTrades()).filter(isOpen).map(toPosition),
    getOrders: async () => [],
    getClosedPositions: async (_accountId, page = 1) => {
      const rows = (await getTrades())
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
      if (input.type !== "MARKET" || input.stopLoss != null || input.takeProfit != null) return unsupported();
      const pair = toBinancePair(input.symbol);
      if (!pair) throw new Error(`Unknown symbol: ${input.symbol}`);

      const trade = await openTrade({
        pair,
        side: input.side === "BUY" ? "long" : "short",
        size: input.quantity,
        price: requirePrice(input.symbol, input.side),
        leverage: input.leverage ?? DEFAULT_LEVERAGE,
      });
      return {
        id: trade.tradeId,
        accountId: ACCOUNT.id,
        symbolName: input.symbol,
        side: input.side,
        type: "MARKET",
        quantity: trade.size,
        price: null,
        stopPrice: null,
        takeProfit: null,
        stopLoss: null,
        status: "FILLED",
        filledQuantity: trade.size,
        avgFillPrice: trade.entryPrice,
        comment: null,
        createdAt: trade.createdAt,
        updatedAt: trade.createdAt,
      };
    },

    closePosition: async (positionId, quantity) => {
      const trade = (await getTrades()).find((t) => t.tradeId === positionId && isOpen(t));
      if (!trade) throw new Error("This position is already closed");
      await close(trade, quantity);
    },
    closeAllPositions: async () => {
      const open = (await getTrades()).filter(isOpen);
      const results = await Promise.allSettled(open.map(async (t) => close(t)));
      const failed = results.filter((r) => r.status === "rejected");
      if (failed.length > 0) {
        throw new Error(`${failed.length} of ${open.length} not closed: ${(failed[0]!.reason as Error).message}`);
      }
    },

    modifyOrder: unsupported,
    cancelOrder: unsupported,
    cancelAllOrders: unsupported,
    modifyPosition: unsupported,

    // Nothing changes by itself: the terminal re-reads after each action.
    subscribe: () => () => {},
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
