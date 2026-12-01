"use client";

import { ArrowRight, CalendarDays, MapPin, PlusCircle, RefreshCw, Sparkles, Ticket } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { EventSummary } from "@/lib/events-data";

const POLL_INTERVAL_MS = 4000;

function formatEventDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function getFillColorClass(usedRatio: number, soldOut: boolean): string {
  if (soldOut || usedRatio >= 0.85) {
    return "bg-gradient-to-r from-rose-500 to-red-500";
  }
  if (usedRatio >= 0.55) {
    return "bg-gradient-to-r from-amber-400 to-orange-500";
  }
  return "bg-gradient-to-r from-emerald-400 to-teal-500";
}

export function EventsGrid({ initialEvents }: { initialEvents: EventSummary[] }) {
  const router = useRouter();
  const [events, setEvents] = useState<EventSummary[]>(initialEvents);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const refreshEvents = useCallback(async () => {
    setIsRefreshing(true);
    try {
      const res = await fetch("/api/events", { cache: "no-store" });
      if (res.status === 401) {
        router.push("/login");
        router.refresh();
        return;
      }
      if (!res.ok) {
        throw new Error("Unable to refresh live availability");
      }
      const data = (await res.json()) as { events?: EventSummary[] };
      if (Array.isArray(data.events)) {
        setEvents(data.events);
        setRefreshError(null);
      }
    } catch {
      setRefreshError("Live updates paused briefly due to a connection hiccup.");
    } finally {
      setIsRefreshing(false);
    }
  }, [router]);

  useEffect(() => {
    let intervalId: ReturnType<typeof setInterval> | null = null;

    const startPolling = () => {
      if (intervalId !== null || document.visibilityState === "hidden") return;
      intervalId = setInterval(() => {
        if (document.visibilityState === "visible") {
          void refreshEvents();
        }
      }, POLL_INTERVAL_MS);
    };

    const stopPolling = () => {
      if (intervalId !== null) {
        clearInterval(intervalId);
        intervalId = null;
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void refreshEvents();
        startPolling();
      } else {
        stopPolling();
      }
    };

    startPolling();
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      stopPolling();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [refreshEvents]);

  if (events.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 p-10 text-center dark:border-white/15 dark:bg-white/[0.03]">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-violet-500/10 text-violet-600 dark:text-violet-400">
          <Ticket className="h-6 w-6" aria-hidden="true" />
        </div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
          No concerts scheduled yet
        </h2>
        <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
          Create the first live show to open ticket reservations.
        </p>
        <Link
          href="/events/new"
          className="mt-5 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 via-fuchsia-600 to-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-violet-500/25 transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
        >
          <PlusCircle className="h-4 w-4" aria-hidden="true" />
          <span>Create Event</span>
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
        <span className="inline-flex items-center gap-1.5">
          <span
            className={`h-2 w-2 rounded-full ${
              refreshError ? "bg-amber-500" : "bg-emerald-500"
            }`}
            aria-hidden="true"
          />
          {refreshError ?? "Live availability updates every 4s"}
        </span>

        <button
          type="button"
          onClick={() => void refreshEvents()}
          disabled={isRefreshing}
          className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 font-medium text-slate-600 transition hover:bg-slate-200/60 hover:text-slate-900 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 dark:text-slate-300 dark:hover:bg-white/10 dark:hover:text-white"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${isRefreshing ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
          <span>Refresh</span>
        </button>
      </div>

      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {events.map((event) => {
          const soldOut = event.available <= 0;
          const used = Math.max(0, event.capacity - event.available);
          const usedRatio = event.capacity > 0 ? Math.min(1, used / event.capacity) : 1;
          const fillPercent = Math.round(usedRatio * 100);
          const barColor = getFillColorClass(usedRatio, soldOut);

          return (
            <article
              key={event.id}
              className="group flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white/90 p-5 shadow-sm transition hover:-translate-y-0.5 hover:border-violet-400/50 hover:shadow-lg hover:shadow-violet-500/10 dark:border-white/10 dark:bg-white/[0.04] dark:hover:border-violet-400/40"
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <h2 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">
                    {event.name}
                  </h2>
                  {soldOut ? (
                    <span className="shrink-0 rounded-full border border-rose-500/30 bg-rose-500/10 px-2.5 py-0.5 text-[11px] font-bold tracking-wider text-rose-600 uppercase dark:text-rose-300">
                      SOLD OUT
                    </span>
                  ) : (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-violet-500/25 bg-violet-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-violet-700 dark:text-violet-300">
                      <Sparkles className="h-3 w-3" aria-hidden="true" />
                      On Sale
                    </span>
                  )}
                </div>

                <dl className="mt-3 space-y-1.5 text-sm text-slate-600 dark:text-slate-300">
                  <div className="flex items-center gap-2">
                    <MapPin className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
                    <dd className="truncate">{event.venue || "Venue TBA"}</dd>
                  </div>
                  <div className="flex items-center gap-2">
                    <CalendarDays className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
                    <dd>
                      <time dateTime={event.startsAt} suppressHydrationWarning>
                        {formatEventDate(event.startsAt)}
                      </time>
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="mt-5 border-t border-slate-100 pt-4 dark:border-white/10">
                <div className="mb-2 flex items-baseline justify-between gap-2 text-sm">
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {event.available} of {event.capacity} seats left
                  </span>
                  <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                    {fillPercent}% full
                  </span>
                </div>

                <div
                  role="progressbar"
                  aria-label={`Seats filled for ${event.name}`}
                  aria-valuemin={0}
                  aria-valuemax={event.capacity}
                  aria-valuenow={used}
                  className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-white/10"
                >
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                    style={{ width: `${fillPercent}%` }}
                  />
                </div>

                <Link
                  href={`/events/${event.id}`}
                  className={`mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 ${
                    soldOut
                      ? "border border-slate-200 bg-slate-100 text-slate-700 hover:bg-slate-200 dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
                      : "bg-gradient-to-r from-violet-600 via-fuchsia-600 to-indigo-600 text-white shadow-md shadow-violet-500/20 hover:brightness-110"
                  }`}
                >
                  <span>{soldOut ? "View event" : "Select seats"}</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
