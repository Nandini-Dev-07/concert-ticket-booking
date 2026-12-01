export default function EventsLoading() {
  return (
    <section className="space-y-6" aria-busy="true" aria-label="Loading events">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-2">
          <div className="h-8 w-56 animate-pulse rounded-xl bg-slate-200 dark:bg-white/10" />
          <div className="h-4 w-72 max-w-full animate-pulse rounded-lg bg-slate-200/80 dark:bg-white/5" />
        </div>
        <div className="h-10 w-36 animate-pulse rounded-xl bg-slate-200 dark:bg-white/10" />
      </div>

      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }).map((_, idx) => (
          <div
            key={idx}
            className="flex h-64 flex-col justify-between rounded-2xl border border-slate-200/80 bg-white/80 p-5 dark:border-white/10 dark:bg-white/[0.04]"
          >
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="h-6 w-2/3 animate-pulse rounded-lg bg-slate-200 dark:bg-white/10" />
                <div className="h-5 w-16 animate-pulse rounded-full bg-slate-200 dark:bg-white/10" />
              </div>
              <div className="h-4 w-1/2 animate-pulse rounded bg-slate-200/80 dark:bg-white/5" />
              <div className="h-4 w-3/4 animate-pulse rounded bg-slate-200/80 dark:bg-white/5" />
            </div>

            <div className="space-y-3 border-t border-slate-100 pt-4 dark:border-white/10">
              <div className="flex justify-between">
                <div className="h-4 w-32 animate-pulse rounded bg-slate-200 dark:bg-white/10" />
                <div className="h-4 w-14 animate-pulse rounded bg-slate-200/80 dark:bg-white/5" />
              </div>
              <div className="h-2 w-full animate-pulse rounded-full bg-slate-200 dark:bg-white/10" />
              <div className="h-10 w-full animate-pulse rounded-xl bg-slate-200 dark:bg-white/10" />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
