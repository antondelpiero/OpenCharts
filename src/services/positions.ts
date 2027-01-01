/**
 * Client for the signed-in user's trades on trading-auth (via the dev server's
 * `/api` proxy, like `services/recommendations.ts`). trading-auth works out who
 * the user is from the request's token; nothing here names a user.
 *
 * Only what the app uses so far: trades, limit/stop orders and (partial) closes.
 */

export interface TradeEvent {
  id: string;
  status: "open" | "closed";
  size: number;
  price: number;
  /** Only on a close. */
  pnl?: number;
  at: string;
}

export interface Trade {
  tradeId: string;
  status: "pending" | "cancelled" | "open" | "partially_closed" | "closed";
  /** Binance pair, e.g. "BTCUSDT". */
  pair: string;
  side: "long" | "short";
  orderType: "market" | "limit" | "stop";
  /** Limit or trigger price; null on a market trade. */
  orderPrice: number | null;
  size: number;
  remainingSize: number;
  entryPrice: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  /** Only matters for the margin: size and P&L never include it. */
  leverage: number;
  createdAt: string;
  openedAt: string | null;
  /** The open and every close, oldest first. */
  history: TradeEvent[];
}

export interface NewTrade {
  pair: string;
  side: Trade["side"];
  size: number;
  /** Whole number from 1 to 100. */
  leverage: number;
}

export class PositionsError extends Error {
  /** HTTP status; 409 when the trade is no longer in a state that allows the action. */
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/positions${path}`, init);
  // Errors carry `{ error }`; a host without the backend answers with HTML.
  const body = (await res.json().catch(() => null)) as { data?: T; error?: string } | null;
  if (!res.ok || body?.data === undefined) {
    throw new PositionsError(
      body?.error ?? `The positions service is not available (HTTP ${res.status})`,
      res.status,
    );
  }
  return body.data;
}

const send = (method: "POST" | "PATCH", path: string, body: unknown) =>
  request<Trade>(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

/** All trades of the user, newest first. */
export const getTrades = () => request<Trade[]>("");

export const openTrade = (trade: NewTrade & { price: number }) =>
  send("POST", "", { ...trade, orderType: "market" });

/** Saves an order that waits for its price. Nothing fills it until `fillOrder`. */
export const placePendingOrder = (order: NewTrade & { orderType: "limit" | "stop"; orderPrice: number }) =>
  send("POST", "", order);

const tradePath = (tradeId: string) => `/${encodeURIComponent(tradeId)}`;

export const changeOrder = (tradeId: string, changes: { orderPrice?: number; size?: number }) =>
  send("PATCH", tradePath(tradeId), changes);

export const fillOrder = (tradeId: string, price: number) =>
  send("POST", `${tradePath(tradeId)}/fill`, { price });

export const cancelOrder = (tradeId: string) => send("POST", `${tradePath(tradeId)}/cancel`, {});

/** Without `size`, closes everything that is left. */
export const closeTrade = (tradeId: string, close: { price: number; size?: number }) =>
  send("POST", `${tradePath(tradeId)}/close`, { ...close, reason: "manual" });
