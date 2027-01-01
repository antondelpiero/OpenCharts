/**
 * Client for the signed-in user's trades on trading-auth (via the dev server's
 * `/api` proxy, like `services/recommendations.ts`). trading-auth works out who
 * the user is from the request's token; nothing here names a user.
 *
 * Only what the app uses so far: market trades and their (partial) closes.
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
  price: number;
  /** Whole number from 1 to 100. */
  leverage: number;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/positions${path}`, init);
  // Errors carry `{ error }`; a host without the backend answers with HTML.
  const body = (await res.json().catch(() => null)) as { data?: T; error?: string } | null;
  if (!res.ok || body?.data === undefined) {
    throw new Error(body?.error ?? `The positions service is not available (HTTP ${res.status})`);
  }
  return body.data;
}

const post = (path: string, body: unknown) =>
  request<Trade>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

/** All trades of the user, newest first. */
export const getTrades = () => request<Trade[]>("");

export const openTrade = (trade: NewTrade) => post("", { ...trade, orderType: "market" });

/** Without `size`, closes everything that is left. */
export const closeTrade = (tradeId: string, close: { price: number; size?: number }) =>
  post(`/${encodeURIComponent(tradeId)}/close`, { ...close, reason: "manual" });
