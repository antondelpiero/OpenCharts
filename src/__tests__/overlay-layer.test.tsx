import { renderHook } from "@testing-library/react";
import type { IChartApi, ISeriesApi } from "lightweight-charts";
import { describe, expect, it, vi } from "vitest";
import type { DrawingLine } from "../pages/trading/constants";
import { useOverlayLayer } from "../pages/trading/useOverlayLayer";

/** A chart that records every redraw and detach asked of it. */
function fakeChart() {
  const requestUpdate = vi.fn();
  const detachPrimitive = vi.fn();
  const timeScale = { options: () => ({ rightOffset: 0 }), applyOptions: vi.fn(), scrollPosition: () => 0 };
  const chart = { subscribeClick: vi.fn(), unsubscribeClick: vi.fn(), timeScale: () => timeScale } as unknown as IChartApi;
  const series = {
    attachPrimitive: (p: { attached: (x: unknown) => void }) => p.attached({ chart, series: seriesStub, requestUpdate }),
    detachPrimitive,
  } as unknown as ISeriesApi<"Candlestick">;
  const seriesStub = { subscribeDataChanged: vi.fn(), unsubscribeDataChanged: vi.fn() };
  return { chart, series, requestUpdate, detachPrimitive };
}

describe("useOverlayLayer", () => {
  it("leaves a removed chart alone when its replacement and new drawings arrive together", () => {
    const old = fakeChart();
    const next = fakeChart();
    const chartRef = { current: old.chart as IChartApi | null };
    const candleSeriesRef = { current: old.series as ISeriesApi<"Candlestick"> | null };
    const { rerender, unmount } = renderHook(
      (p: { chartEpoch: number; drawings: DrawingLine[] }) =>
        useOverlayLayer({ chartRef, candleSeriesRef, timeframe: "15m", lastBarSec: null, clickable: true, ...p }),
      { initialProps: { chartEpoch: 1, drawings: [] as DrawingLine[] } },
    );
    expect(old.requestUpdate).toHaveBeenCalled();
    old.requestUpdate.mockClear();

    chartRef.current = next.chart;
    candleSeriesRef.current = next.series;
    const drawings: DrawingLine[] = [];
    rerender({ chartEpoch: 1, drawings }); // ChartPanel announces the new chart one render later
    rerender({ chartEpoch: 2, drawings });
    expect(old.requestUpdate).not.toHaveBeenCalled();
    expect(old.detachPrimitive).not.toHaveBeenCalled();
    expect(next.requestUpdate).toHaveBeenCalled();

    unmount();
    expect(next.detachPrimitive).toHaveBeenCalledOnce();
  });
});
