import { isHyperliquidMode } from "../../hyperliquid/ui/mode.ts";
import { safeStorage } from "../../lib/safe-storage.ts";

const RIGHT_PANELS = [
  "recommendations",
  "patterns",
  "order",
  "dom",
  "watchlist",
  "news",
  "tv-analysis",
] as const;

/** The panels the toolbar can open on the right, in toolbar order. */
export type RightPanel = (typeof RIGHT_PANELS)[number];

const STORAGE_KEY = "rightPanel";

/**
 * The panel to open on load: the last one picked in this browser, else the
 * toolbar's first. A live broker starts on the order ticket instead, and never
 * on the news panel, which is sample data and has no button there.
 */
export function savedRightPanel(): RightPanel {
  const live = isHyperliquidMode();
  const saved = RIGHT_PANELS.find((p) => p === safeStorage.getItem(STORAGE_KEY));
  if (saved && !(live && saved === "news")) return saved;
  return live ? "order" : RIGHT_PANELS[0];
}

export function saveRightPanel(panel: RightPanel): void {
  safeStorage.setItem(STORAGE_KEY, panel);
}
