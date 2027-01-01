import { formatCurrency } from "../lib/utils.ts";
import type { PlaceOrderInput } from "./schemas.ts";

/**
 * The one account the positions gateway reports. The terminal needs an account
 * to trade on; trading-auth has none, so there is no balance either.
 * Panels compare against this id to leave out what these trades don't have.
 */
export const POSITIONS_ACCOUNT_ID = "positions";

/** Used until the user picks another, and by panels without a leverage choice. */
export const DEFAULT_LEVERAGE = 10;

/** An order for this account: the terminal's own, plus the leverage trading-auth stores. */
export type PositionsOrderInput = PlaceOrderInput & { leverage?: number };

/** What a market trade costs, for the ticket and the confirmation dialog. */
export function leverageDetails(
  side: "BUY" | "SELL",
  quantity: number,
  tick: { bid: number; ask: number } | undefined,
  leverage = DEFAULT_LEVERAGE,
): { label: string; value: string }[] {
  const value = tick ? quantity * (side === "BUY" ? tick.ask : tick.bid) : undefined;
  return [
    { label: "Leverage", value: `${leverage}x` },
    { label: "Position Value", value: value === undefined ? "--" : formatCurrency(value) },
    { label: "Margin Required", value: value === undefined ? "--" : formatCurrency(value / leverage) },
  ];
}
