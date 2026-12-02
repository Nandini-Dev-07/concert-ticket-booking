import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { CreateEventForm } from "@/components/create-event-form";

export default function CreateEventPage() {
  return (
    <section className="mx-auto max-w-2xl space-y-6">
      <div>
        <Link
          href="/events"
          className="inline-flex items-center gap-1.5 rounded-xl px-2 py-1.5 text-sm font-medium text-slate-600 transition hover:bg-slate-200/70 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 dark:text-slate-300 dark:hover:bg-white/10 dark:hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Back to Events</span>
        </Link>

        <h1 className="mt-3 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl dark:text-white">
          Create New Concert
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Publish a new concert with fixed seat capacity protected by database locks.
        </p>
      </div>

      <CreateEventForm />
    </section>
  );
}
