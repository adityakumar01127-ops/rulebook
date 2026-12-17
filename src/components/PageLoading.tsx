export function PageLoading() {
  return (
    <div className="min-h-screen sm:py-4 sm:px-4 flex flex-col items-center">
      <div className="notebook-paper w-full max-w-lg flex-1 sm:rounded-2xl border-x sm:border border-[var(--border-ink)] shadow-xl overflow-hidden">
        <div className="notebook-margin-line" aria-hidden="true" />
        <div className="relative z-10 pl-11 pr-4 sm:pl-16 sm:pr-6 py-8 space-y-4 animate-pulse">
          <div className="h-8 w-40 rounded-lg bg-[var(--paper-inset)]" />
          <div className="h-24 w-full rounded-2xl bg-[var(--paper-elevated)] border border-[var(--border-ink)]" />
          <div className="h-32 w-full rounded-2xl bg-[var(--paper-elevated)] border border-[var(--border-ink)]" />
        </div>
      </div>
    </div>
  );
}
