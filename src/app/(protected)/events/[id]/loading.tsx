export default function EventDetailLoading() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading event details">
      <div className="h-8 w-36 animate-pulse rounded-xl bg-slate-200 dark:bg-white/10" />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="h-72 animate-pulse rounded-2xl border border-slate-200/80 bg-white/80 p-6 lg:col-span-7 dark:border-white/10 dark:bg-white/[0.04]" />
        <div className="h-72 animate-pulse rounded-2xl border border-slate-200/80 bg-white/80 p-6 lg:col-span-5 dark:border-white/10 dark:bg-white/[0.04]" />
      </div>
    </div>
  );
}
