export function LeverageBadge({ leverage }: { leverage: number }) {
  return (
    <span className="inline-block rounded-sm border border-muted-foreground/60 px-1 font-mono text-[10px] lowercase leading-4">
      {leverage}x
    </span>
  );
}
