import { ArrowDownToLine, ArrowUpFromLine, Plus } from "lucide-react";
import type { IChartApi, ISeriesApi } from "lightweight-charts";
import { useEffect, useState, type RefObject } from "react";
import { orderTypeLabel } from "../../services/positionsAccount.ts";
import { cn } from "../../lib/utils.ts";
import { buyOrderType, sellOrderType, type OrderDraft } from "./orderDraft.ts";

/** Below this distance from the pane's edges the button would stick out. */
const EDGE = 10;

interface Spot {
  y: number;
  price: number;
  /** Width of the price axis, which the button sits next to. */
  axisWidth: number;
  paneHeight: number;
}

/**
 * The round "+" beside the price axis, at the height of the cursor. Clicking it
 * offers the two orders that can wait at that price: above the market a sell
 * limit or a buy trigger, below it a buy limit or a sell trigger.
 */
export function ChartOrderButton({
  containerRef,
  chartRef,
  seriesRef,
  symbol,
  accountId,
  tick,
  pipDigits,
  onPick,
}: {
  /** The chart's element; its parent must be the one this button is placed in. */
  containerRef: RefObject<HTMLDivElement | null>;
  chartRef: RefObject<IChartApi | null>;
  seriesRef: RefObject<ISeriesApi<"Candlestick"> | null>;
  symbol: string;
  accountId: string | null | undefined;
  tick: { bid: number; ask: number };
  pipDigits: number;
  onPick: (draft: OrderDraft) => void;
}) {
  const [spot, setSpot] = useState<Spot | null>(null);
  const [hovered, setHovered] = useState(false);
  const [open, setOpen] = useState(false);

  // On the shared parent, so it keeps following while the cursor is on the button.
  useEffect(() => {
    const area = containerRef.current?.parentElement;
    if (!area || open) return;
    const onMove = (e: PointerEvent) => {
      const chart = chartRef.current;
      const target = e.target instanceof Element ? e.target : null;
      const onButton = target?.closest("[data-chart-order]") != null;
      if (onButton && e.buttons !== 0) return; // being clicked: keep it, at the price it shows
      const inChart = onButton || containerRef.current?.contains(target);
      // Elsewhere a pressed mouse is a pan, a scale drag or a drawing being moved.
      if (!chart || !inChart || e.pointerType !== "mouse" || e.buttons !== 0) return setSpot(null);

      const y = e.clientY - area.getBoundingClientRect().top;
      const paneHeight = chart.paneSize().height;
      const raw = y >= EDGE && y <= paneHeight - EDGE ? seriesRef.current?.coordinateToPrice(y) : null;
      const price = raw == null ? NaN : Number(raw.toFixed(pipDigits));
      setSpot(price > 0 ? { y, price, axisWidth: chart.priceScale("right").width(), paneHeight } : null);
    };
    const hide = () => setSpot(null);
    area.addEventListener("pointermove", onMove);
    area.addEventListener("pointerdown", onMove);
    area.addEventListener("pointerleave", hide);
    // Zooming moves the prices away from under a still cursor.
    area.addEventListener("wheel", hide, { passive: true });
    return () => {
      area.removeEventListener("pointermove", onMove);
      area.removeEventListener("pointerdown", onMove);
      area.removeEventListener("pointerleave", hide);
      area.removeEventListener("wheel", hide);
    };
  }, [containerRef, chartRef, seriesRef, pipDigits, open]);

  const close = () => {
    setOpen(false);
    setHovered(false);
    setSpot(null);
  };
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!spot) return null;

  const { y, price, axisWidth, paneHeight } = spot;
  const priceText = price.toFixed(pipDigits);
  const options = [
    { side: "BUY" as const, type: buyOrderType(price, tick.ask) },
    { side: "SELL" as const, type: sellOrderType(price, tick.bid) },
  ];

  return (
    <div data-chart-order>
      {/* The chart hides its own crosshair while the cursor is on the button. */}
      {(hovered || open) && (
        <>
          <div
            className="pointer-events-none absolute left-0 z-20 border-t border-dashed border-muted-foreground"
            style={{ top: y, right: axisWidth }}
          />
          <div
            className="pointer-events-none absolute right-0 z-20 -translate-y-1/2 bg-secondary py-0.5 text-center font-mono text-[11px] text-foreground"
            style={{ top: y, width: axisWidth }}
          >
            {priceText}
          </div>
        </>
      )}
      <button
        type="button"
        aria-label={`Place an order at ${priceText}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        className={cn(
          "absolute z-20 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full border bg-card transition-colors",
          hovered || open
            ? "border-primary bg-primary text-primary-foreground"
            : "border-muted-foreground text-foreground",
        )}
        style={{ top: y, right: axisWidth + 4 }}
      >
        <Plus className="h-3 w-3" />
      </button>

      {open && (
        <>
          <div
            className="fixed inset-0 z-40"
            onClick={close}
            onContextMenu={(e) => {
              e.preventDefault();
              close();
            }}
          />
          <div
            role="menu"
            className="absolute z-50 min-w-[210px] rounded-lg border border-border bg-card/95 py-1 shadow-2xl backdrop-blur-xl"
            style={{
              right: axisWidth + 30,
              // Opens towards the middle, so it never leaves the chart.
              ...(y < paneHeight / 2 ? { top: y - EDGE } : { bottom: `calc(100% - ${y + EDGE}px)` }),
            }}
          >
            {options.map(({ side, type }) => (
              <button
                key={side}
                type="button"
                role="menuitem"
                onClick={() => {
                  onPick({ symbol, side, type, price });
                  close();
                }}
                className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-xs hover:bg-secondary"
              >
                {side === "BUY" ? (
                  <ArrowUpFromLine className="h-3.5 w-3.5 text-buy" />
                ) : (
                  <ArrowDownToLine className="h-3.5 w-3.5 text-sell" />
                )}
                <span className={cn("font-semibold", side === "BUY" ? "text-buy" : "text-sell")}>
                  {side === "BUY" ? "Buy" : "Sell"}
                </span>
                <span className="flex-1 capitalize">{orderTypeLabel(type, accountId).toLowerCase()}</span>
                <span className="font-mono text-muted-foreground">{priceText}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
