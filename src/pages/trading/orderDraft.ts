/** An order picked on the chart, for the ticket to complete with a size. */
export interface OrderDraft {
  symbol: string;
  side: "BUY" | "SELL";
  type: "LIMIT" | "STOP";
  price: number;
}

/** A resting order below the ask buys cheaper (limit); above it is a breakout stop. */
export function buyOrderType(price: number, ask: number): "LIMIT" | "STOP" {
  return price <= ask ? "LIMIT" : "STOP";
}

/** A resting order above the bid sells dearer (limit); below it is a breakdown stop. */
export function sellOrderType(price: number, bid: number): "LIMIT" | "STOP" {
  return price >= bid ? "LIMIT" : "STOP";
}
