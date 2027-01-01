import { describe, expect, it } from "vitest";
import { buyOrderType, sellOrderType } from "../pages/trading/orderDraft";

describe("order type for a price picked on the chart", () => {
  const bid = 49_000, ask = 49_010;
  it.each([
    ["above the market", 50_000, "STOP", "LIMIT"],
    ["below the market", 48_000, "LIMIT", "STOP"],
    ["at the ask", ask, "LIMIT", "LIMIT"],
    ["at the bid", bid, "LIMIT", "LIMIT"],
  ])("%s", (_where, price, buy, sell) => {
    expect([buyOrderType(price, ask), sellOrderType(price, bid)]).toEqual([buy, sell]);
  });
});
