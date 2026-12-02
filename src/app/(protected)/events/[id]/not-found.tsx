import { ArrowLeft, Ticket } from "lucide-react";
import Link from "next/link";

export default function EventNotFound() {
  return (
    <div className="mx-auto max-w-md rounded-2xl border border-slate-200/90 bg-white/90 p-8 text-center shadow-sm dark:border-white/10 dark:bg-white/[0.04]">
      <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-500/10 text-rose-600 dark:text-rose-400">
        <Ticket className="h-6 w-6" aria-hidden="true" />
      </div>
      <h1 className="text-xl font-bold text-slate-900 dark:text-white">Event not found</h1>
      <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
        This concert doesn&apos;t exist or the link may be invalid.
      </p>
      <Link
        href="/events"
        className="mt-5 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 via-fuchsia-600 to-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-violet-500/20 transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        <span>Back to Events</span>
      </Link>
    </div>
  );
}
