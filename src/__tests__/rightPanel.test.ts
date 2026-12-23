import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { OpenChartsAdapter } from "../adapter/index.ts";
import { __clearAdapter, setAdapter } from "../adapter/registry.ts";
import { savedRightPanel, saveRightPanel } from "../pages/trading/rightPanel";

const use = (name: string) => setAdapter({ name, marketData: {} } as unknown as OpenChartsAdapter);

describe("savedRightPanel", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => __clearAdapter());

  it("opens the first panel until one is picked, then the last picked one", () => {
    use("binance");
    expect(savedRightPanel()).toBe("recommendations");
    saveRightPanel("watchlist");
    expect(savedRightPanel()).toBe("watchlist");
  });

  it("ignores a stored value that is no longer a panel", () => {
    use("binance");
    localStorage.setItem("rightPanel", "gone");
    expect(savedRightPanel()).toBe("recommendations");
  });

  it("starts a live broker on the order ticket and never on the sample news", () => {
    use("hyperliquid");
    expect(savedRightPanel()).toBe("order");
    saveRightPanel("news");
    expect(savedRightPanel()).toBe("order");
    saveRightPanel("patterns");
    expect(savedRightPanel()).toBe("patterns");
  });
});
