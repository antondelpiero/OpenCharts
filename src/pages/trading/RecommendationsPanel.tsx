import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Eye, EyeOff } from "lucide-react";
import { useRecommendationHistory } from "../../hooks/useRecommendationHistory";
import { useRecommendations } from "../../hooks/useRecommendations";
import { capitalize, formatPrice, humanize, percent, relativeTime } from "../../lib/pattern-overlays/format";
import { groupByTimeframe } from "../../lib/pattern-overlays/group";
import { recommendationKey } from "../../lib/pattern-overlays/recommendation";
import { cn } from "../../lib/utils.ts";
import {
  getRecommendation,
  type PriceRef,
  type Recommendation,
  type RecommendationSummary,
} from "../../services/recommendations";

interface RecommendationsPanelProps {
  symbol: string;
  /** The charted timeframe; its recommendation is listed first. */
  timeframe: string;
  /** The recommendation drawn on the chart, if any. */
  shown: Recommendation | null;
  /** Put a recommendation on the chart (replacing the patterns), or take it off with null. */
  onShow: (rec: Recommendation | null) => void;
}

const ACTION_CLASS: Record<string, string> = { buy: "text-buy", sell: "text-sell" };
const SIGNAL_CLASS: Record<string, string> = { bullishSignal: "text-buy", bearishSignal: "text-sell" };

/**
 * Right-panel view of the signed-in user's current trading recommendations
 * for the symbol: the newest valid one per timeframe, the charted timeframe
 * first. Read only; recommendations are generated elsewhere (it costs credits).
 * One at a time can be put on the chart, where it replaces the detected patterns.
 * Expired ones sit in a collapsed section at the bottom, paged from the
 * session list when opened; a row loads its full card on click.
 */
export function RecommendationsPanel({ symbol, timeframe, shown, onShow }: RecommendationsPanelProps) {
  const shownKey = shown ? recommendationKey(shown) : null;
  const { recommendations, isLoading, error } = useRecommendations(symbol, timeframe);
  const [expiredOpen, setExpiredOpen] = useState(false);
  const history = useRecommendationHistory(symbol, expiredOpen);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [expanded, setExpanded] = useState<string | null>(null);
  const toggleGroup = (tf: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(tf)) next.delete(tf);
      else next.add(tf);
      return next;
    });
  const toggleShown = (rec: Recommendation) => onShow(recommendationKey(rec) === shownKey ? null : rec);

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between px-3 py-2 border-b border-border bg-secondary">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Recommendations
        </h3>
        <span className="text-xs font-semibold">{symbol}</span>
      </div>
      <div className="flex-1 overflow-y-auto">
        {isLoading ? (
          <p className="p-3 text-xs text-muted-foreground">Loading recommendations…</p>
        ) : error ? (
          <p className="p-3 text-xs text-muted-foreground">Recommendations are not reachable right now.</p>
        ) : recommendations.length === 0 ? (
          <p className="p-3 text-xs text-muted-foreground leading-relaxed">
            No valid recommendation for {symbol} right now. Recommendations you generate for {symbol}{" "}
            show up here while they are valid.
          </p>
        ) : (
          recommendations.map((rec) => (
            <RecommendationCard
              key={recommendationKey(rec)}
              rec={rec}
              shown={recommendationKey(rec) === shownKey}
              onToggle={() => toggleShown(rec)}
            />
          ))
        )}

        {!error && (
          <section className="border-t border-border mt-2">
            <button
              className="w-full flex items-center gap-1.5 px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground"
              onClick={() => setExpiredOpen((v) => !v)}
              aria-expanded={expiredOpen}
            >
              {expiredOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
              Expired
              {history.expired.length > 0 && (
                <span className="font-normal normal-case tracking-normal">
                  ({history.expired.length}
                  {history.hasMore ? "+" : ""})
                </span>
              )}
            </button>
            {expiredOpen &&
              (history.isLoading ? (
                <p className="px-3 pb-3 text-xs text-muted-foreground">Loading history…</p>
              ) : history.error ? (
                <p className="px-3 pb-3 text-xs text-muted-foreground">History is not reachable right now.</p>
              ) : history.expired.length === 0 && !history.hasMore ? (
                <p className="px-3 pb-3 text-xs text-muted-foreground">No expired recommendations.</p>
              ) : (
                <div>
                  {groupByTimeframe(history.expired, timeframe).map((group) => (
                    <section key={group.timeframe} className="border-b border-border">
                      <button
                        className="w-full flex items-center gap-1.5 px-3 py-1.5 bg-card sticky top-0 z-10 text-left hover:bg-accent/40"
                        onClick={() => toggleGroup(group.timeframe)}
                        aria-expanded={!collapsed.has(group.timeframe)}
                      >
                        {collapsed.has(group.timeframe) ? (
                          <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground" />
                        ) : (
                          <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" />
                        )}
                        <span className="text-[11px] font-semibold uppercase tracking-wider">{group.timeframe}</span>
                        <span className="text-[10px] text-muted-foreground">({group.patterns.length})</span>
                      </button>
                      {!collapsed.has(group.timeframe) &&
                        group.patterns.map((s) => {
                          const key = recommendationKey(s);
                          return (
                            <ExpiredRow
                              key={key}
                              summary={s}
                              open={expanded === key}
                              onOpen={() => setExpanded(expanded === key ? null : key)}
                              shownKey={shownKey}
                              onToggleShown={toggleShown}
                            />
                          );
                        })}
                    </section>
                  ))}
                  {history.hasMore && (
                    <button
                      className="w-full py-2 text-[11px] text-muted-foreground hover:text-foreground disabled:opacity-50"
                      onClick={history.loadMore}
                      disabled={history.isLoadingMore}
                    >
                      {history.isLoadingMore ? "Loading…" : "Load more"}
                    </button>
                  )}
                </div>
              ))}
          </section>
        )}
      </div>
    </div>
  );
}

interface CardProps {
  rec: Recommendation;
  shown: boolean;
  onToggle: () => void;
  /** From the expired history (header says "expired …" instead of "expires …"). */
  expired?: boolean;
}

function RecommendationCard({ rec, shown, onToggle, expired = false }: CardProps) {
  const [showReasoning, setShowReasoning] = useState(false);
  const levels = rec.keyLevels ?? {};
  const strategy = rec.entryStrategy ?? {};
  const context = rec.marketContext ?? {};

  return (
    <section className={cn("border-b border-l-2 border-b-border border-l-transparent px-3 py-2.5 text-xs", shown && "border-l-primary")}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider">{rec.timeframe}</span>
        {rec.expiresAt && (
          <span
            className="flex-1 text-[10px] text-muted-foreground"
            title={new Date(rec.expiresAt).toLocaleString()}
          >
            {expired ? "expired" : "expires"} {relativeTime(rec.expiresAt)}
          </span>
        )}
        <button
          className={cn(
            "flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] border",
            shown ? "border-primary text-primary" : "border-border text-muted-foreground hover:text-foreground",
          )}
          onClick={onToggle}
          aria-pressed={shown}
          title={shown ? "Take it off the chart" : "Show it on the chart (replaces the detected patterns)"}
        >
          {shown ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
          {shown ? "On chart" : "Show on chart"}
        </button>
      </div>

      <div className="mt-1.5 flex items-baseline gap-2">
        <span className={cn("text-xl font-bold uppercase", ACTION_CLASS[rec.action] ?? "text-muted-foreground")}>
          {rec.action}
        </span>
        <span className="text-muted-foreground">
          {percent(rec.probability)} · {capitalize(rec.confidence)} confidence
        </span>
      </div>

      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
        {levels.entryRange && (
          <Row label="Entry zone" value={`${formatPrice(levels.entryRange.min)} – ${formatPrice(levels.entryRange.max)}`} />
        )}
        {levels.stopLoss && <Row label="Stop" value={formatPrice(levels.stopLoss.value)} valueClass="text-sell" />}
        {levels.targetPrice && <Row label="Target" value={formatPrice(levels.targetPrice.value)} valueClass="text-buy" />}
        {levels.currentPrice && <Row label="Price at analysis" value={formatPrice(levels.currentPrice.value)} />}
      </dl>

      <LevelList title="Resistance" levels={levels.resistanceLevels} />
      <LevelList title="Support" levels={levels.supportLevels} />

      {(strategy.triggerCondition || strategy.waitFor) && (
        <Block title="Entry">
          {strategy.triggerCondition && <p>{strategy.triggerCondition}</p>}
          {strategy.waitFor && <p className="mt-1 text-muted-foreground">Wait for: {strategy.waitFor}</p>}
          {strategy.confirmationNeeded && strategy.confirmationNeeded.length > 0 && (
            <ul className="mt-1 list-disc pl-4 text-muted-foreground">
              {strategy.confirmationNeeded.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          )}
        </Block>
      )}

      {(context.pattern || context.trendDirection || context.timeframeSupport) && (
        <Block title="Context">
          {context.pattern && <p>{context.pattern}</p>}
          <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
            {context.trendDirection && <Row label="Trend" value={humanize(context.trendDirection)} />}
            {strategy.timeframeAlignment && <Row label="Alignment" value={humanize(strategy.timeframeAlignment)} />}
            {context.timeframeSupport &&
              Object.entries(context.timeframeSupport).map(([tf, bias]) => (
                <Row key={tf} label={tf} value={capitalize(bias)} valueClass={biasClass(bias)} />
              ))}
          </dl>
        </Block>
      )}

      {rec.highlights && rec.highlights.length > 0 && (
        <Block title="Key points">
          <ul className="space-y-0.5">
            {rec.highlights.map((h) => (
              <li key={h.key} className={SIGNAL_CLASS[h.type] ?? "text-muted-foreground"}>
                {h.key}
              </li>
            ))}
          </ul>
        </Block>
      )}

      {rec.reasoning && (
        <div className="mt-2">
          <button
            className="flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
            onClick={() => setShowReasoning((v) => !v)}
            aria-expanded={showReasoning}
          >
            {showReasoning ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
            Reasoning
          </button>
          {showReasoning && <p className="mt-1 leading-relaxed text-muted-foreground whitespace-pre-line">{rec.reasoning}</p>}
        </div>
      )}
    </section>
  );
}

interface ExpiredRowProps {
  summary: RecommendationSummary;
  open: boolean;
  onOpen: () => void;
  shownKey: string | null;
  onToggleShown: (rec: Recommendation) => void;
}

/** An expired recommendation's summary line; opens to its full card (loaded on demand). */
function ExpiredRow({ summary, open, onOpen, shownKey, onToggleShown }: ExpiredRowProps) {
  const detail = useQuery({
    queryKey: ["recommendations", "session", summary.sessionId],
    queryFn: ({ signal }) => getRecommendation(summary.sessionId, signal),
    enabled: open,
    staleTime: Infinity,
    retry: 1,
  });
  const rec = detail.data?.find((r) => recommendationKey(r) === recommendationKey(summary));
  const shown = recommendationKey(summary) === shownKey;

  return (
    <div className={cn("px-3", !open && !shown && "opacity-70")}>
      <div className="flex items-center gap-1.5 py-1.5 cursor-pointer" onClick={onOpen}>
        {open ? (
          <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" />
        ) : (
          <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground" />
        )}
        <span className={cn("text-xs font-semibold uppercase", ACTION_CLASS[summary.action] ?? "text-muted-foreground")}>
          {summary.action}
        </span>
        <span className="flex-1 truncate text-[10px] text-muted-foreground">
          {summary.probability != null && <>{percent(summary.probability)} · </>}
          {summary.confidence && <>{capitalize(summary.confidence)} · </>}
          expired {summary.expiresAt ? relativeTime(summary.expiresAt) : ""}
        </span>
        {shown && <Eye className="h-3.5 w-3.5 shrink-0 text-primary" />}
      </div>
      {open && (
        <div className="-mx-3">
          {detail.isLoading ? (
            <p className="px-3 pb-2 text-xs text-muted-foreground">Loading…</p>
          ) : rec ? (
            <RecommendationCard rec={rec} shown={shown} onToggle={() => onToggleShown(rec)} expired />
          ) : (
            <p className="px-3 pb-2 text-xs text-muted-foreground">Details are not available.</p>
          )}
        </div>
      )}
    </div>
  );
}

function biasClass(bias: string): string | undefined {
  if (bias === "bullish") return "text-buy";
  if (bias === "bearish") return "text-sell";
  return undefined;
}

function Row({ label, value, valueClass }: { label: string; value: string; valueClass?: string }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn("text-right font-mono", valueClass)}>{value}</dd>
    </>
  );
}

function LevelList({ title, levels }: { title: string; levels?: PriceRef[] }) {
  if (!levels || levels.length === 0) return null;
  return (
    <Block title={title}>
      <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5">
        {levels.map((l) => (
          <Row key={`${l.value}:${l.textReference ?? ""}`} label={l.textReference ?? ""} value={formatPrice(l.value)} />
        ))}
      </dl>
    </Block>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mt-2.5">
      <div className="mb-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{title}</div>
      {children}
    </div>
  );
}
