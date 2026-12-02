export default function MyBookingsLoading() {
  return (
    <section className="space-y-6" aria-busy="true" aria-label="Loading bookings">
      <div className="space-y-2">
        <div className="h-8 w-44 animate-pulse rounded-xl bg-slate-200 dark:bg-white/10" />
        <div className="h-4 w-80 max-w-full animate-pulse rounded-lg bg-slate-200/80 dark:bg-white/5" />
      </div>

      <div className="h-12 w-full max-w-md animate-pulse rounded-2xl bg-slate-200 dark:bg-white/10" />

      <div className="space-y-4">
        {Array.from({ length: 3 }).map((_, idx) => (
          <div
            key={idx}
            className="h-36 animate-pulse rounded-2xl border border-slate-200/80 bg-white/80 p-5 dark:border-white/10 dark:bg-white/[0.04]"
          />
        ))}
      </div>
    </section>
  );
}
