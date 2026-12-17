export function CoreRulesCard() {
  return (
    <section
      aria-labelledby="core-rules-heading"
      className="rounded-2xl border border-[var(--border-ink)] bg-[var(--paper-elevated)]/90 px-4 py-3.5 shadow-xs"
    >
      <div className="flex items-center justify-between gap-2 mb-2">
        <h2
          id="core-rules-heading"
          className="font-hand text-2xl font-bold text-[var(--ink)] leading-none"
        >
          Core Rules
        </h2>
        <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-faint)]">
          Always
        </span>
      </div>
      <ol className="space-y-1.5 text-sm text-[var(--ink)] leading-snug list-decimal list-inside marker:font-hand marker:text-lg marker:font-bold marker:text-[var(--missed)]">
        <li>Write a rule you can complete.</li>
        <li>
          If you can&apos;t do it, add one more rule of similar difficulty. The old
          rule stays.
        </li>
        <li>Be honest with yourself.</li>
      </ol>
    </section>
  );
}
