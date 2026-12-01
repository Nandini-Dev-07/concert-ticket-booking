import { PlusCircle } from "lucide-react";
import Link from "next/link";
import { EventsGrid } from "@/components/events-grid";
import { fetchEventsWithAvailability } from "@/lib/events-data";

export const dynamic = "force-dynamic";

export default async function EventsPage() {
  const events = await fetchEventsWithAvailability();

  return (
    <section className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl dark:text-white">
            Upcoming Concerts
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Live seat inventory across all venues. Select a show to hold and confirm tickets.
          </p>
        </div>

        <Link
          href="/events/new"
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 via-fuchsia-600 to-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-violet-500/25 transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#090910]"
        >
          <PlusCircle className="h-4 w-4" aria-hidden="true" />
          <span>Create Event</span>
        </Link>
      </div>

      <EventsGrid initialEvents={events} />
    </section>
  );
}
