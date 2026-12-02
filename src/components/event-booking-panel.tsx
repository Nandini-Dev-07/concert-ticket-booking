"use client";

import {
  AlertCircle,
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  Clock,
  Loader2,
  MapPin,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Ticket,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import type { EventDetail } from "@/lib/events-data";
import { useToast } from "./toast-provider";

const POLL_INTERVAL_MS = 4000;
const MAX_SEATS_PER_HOLD = 10;

interface ActiveHold {
  holdId: string;
  eventId: string;
  seats: number;
  ttlSeconds: number;
  endsAtMs: number;
  idempotencyKey: string;
}

interface ConfirmedBooking {
  bookingId: string;
  eventId: string;
  seats: number;
  confirmedAt: string | null;
  idempotencyKey: string;
}

interface MyReservationEntry {
  id: string;
  eventId: string;
  seats: number;
  status: "held" | "confirmed" | "cancelled" | "expired";
  secondsRemaining: number | null;
  confirmedAt: string | null;
}

function storageKey(eventId: string): string {
  return `stagepass:hold:${eventId}`;
}

function readStoredHold(eventId: string): ActiveHold | null {
  try {
    const raw = sessionStorage.getItem(storageKey(eventId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveHold>;
    if (
      typeof parsed.holdId === "string" &&
      typeof parsed.eventId === "string" &&
      typeof parsed.seats === "number" &&
      typeof parsed.ttlSeconds === "number" &&
      typeof parsed.endsAtMs === "number" &&
      typeof parsed.idempotencyKey === "string"
    ) {
      return parsed as ActiveHold;
    }
  } catch {
    // Ignore storage read errors
  }
  return null;
}

function writeStoredHold(hold: ActiveHold): void {
  try {
    sessionStorage.setItem(storageKey(hold.eventId), JSON.stringify(hold));
  } catch {
    // Ignore storage write errors
  }
}

function clearStoredHold(eventId: string): void {
  try {
    sessionStorage.removeItem(storageKey(eventId));
  } catch {
    // Ignore storage delete errors
  }
}

function formatEventDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(undefined, {
    weekday: "long",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function formatMmSs(totalSeconds: number): string {
  const clamped = Math.max(0, totalSeconds);
  const mins = String(Math.floor(clamped / 60)).padStart(2, "0");
  const secs = String(clamped % 60).padStart(2, "0");
  return `${mins}:${secs}`;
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

export function EventBookingPanel({ initialEvent }: { initialEvent: EventDetail }) {
  const router = useRouter();
  const { toast } = useToast();

  const [event, setEvent] = useState<EventDetail>(initialEvent);
  const [serverOffsetMs, setServerOffsetMs] = useState<number>(() => {
    const serverMs = new Date(initialEvent.serverTime).getTime();
    return Number.isNaN(serverMs) ? 0 : serverMs - Date.now();
  });

  const [seats, setSeats] = useState<number>(1);
  const [holding, setHolding] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  const [activeHold, setActiveHold] = useState<ActiveHold | null>(null);
  const [confirmedBooking, setConfirmedBooking] = useState<ConfirmedBooking | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);
  const [liveAnnouncement, setLiveAnnouncement] = useState<string>("");

  const [holdError, setHoldError] = useState<string | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [networkRetryReady, setNetworkRetryReady] = useState(false);
  const [expiredNotice, setExpiredNotice] = useState<string | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);
  const [restoringHold, setRestoringHold] = useState(true);

  const lastAnnouncedSecRef = useRef<number | null>(null);

  const maxSelectableSeats = Math.min(MAX_SEATS_PER_HOLD, Math.max(0, event.available));
  const clampedSeats = maxSelectableSeats > 0 ? Math.min(Math.max(1, seats), maxSelectableSeats) : 1;

  const refreshEvent = useCallback(async () => {
    try {
      const res = await fetch(`/api/events/${initialEvent.id}`, { cache: "no-store" });
      if (res.status === 401) {
        router.push("/login");
        router.refresh();
        return;
      }
      if (!res.ok) {
        throw new Error("Failed to refresh event");
      }
      const data = (await res.json()) as EventDetail;
      const serverMs = new Date(data.serverTime).getTime();
      if (!Number.isNaN(serverMs)) {
        setServerOffsetMs(serverMs - Date.now());
      }
      setEvent(data);
      setPollError(null);
    } catch {
      setPollError("Live availability paused briefly due to a connection hiccup.");
    }
  }, [initialEvent.id, router]);

  // Keep selected seat count within [1, min(10, available)] as live inventory updates.
  useEffect(() => {
    if (maxSelectableSeats > 0 && seats > maxSelectableSeats) {
      setSeats(maxSelectableSeats);
    }
  }, [maxSelectableSeats, seats]);

  // Poll live availability every 4s while tab is visible.
  useEffect(() => {
    let intervalId: ReturnType<typeof setInterval> | null = null;

    const startPolling = () => {
      if (intervalId !== null || document.visibilityState === "hidden") return;
      intervalId = setInterval(() => {
        if (document.visibilityState === "visible") {
          void refreshEvent();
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
        void refreshEvent();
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
  }, [refreshEvent]);

  // Re-validate any sessionStorage hold (or active hold for this event) against GET /api/me/reservations.
  useEffect(() => {
    let cancelled = false;

    async function revalidateHold() {
      const stored = readStoredHold(initialEvent.id);
      try {
        const res = await fetch("/api/me/reservations", { cache: "no-store" });
        if (res.status === 401) {
          router.push("/login");
          router.refresh();
          return;
        }
        if (!res.ok) {
          throw new Error("Could not validate existing holds");
        }
        const data = (await res.json()) as { reservations?: MyReservationEntry[] };
        if (cancelled) return;

        const list = data.reservations ?? [];
        if (stored) {
          const match = list.find((r) => r.id === stored.holdId);
          if (match && match.status === "held" && (match.secondsRemaining ?? 0) > 0) {
            const refreshedHold: ActiveHold = {
              ...stored,
              seats: match.seats,
              endsAtMs: Date.now() + (match.secondsRemaining ?? 0) * 1000,
            };
            writeStoredHold(refreshedHold);
            setActiveHold(refreshedHold);
            setRemainingSeconds(match.secondsRemaining ?? 0);
            lastAnnouncedSecRef.current = null;
          } else if (match && match.status === "confirmed") {
            clearStoredHold(initialEvent.id);
            setConfirmedBooking({
              bookingId: match.id,
              eventId: match.eventId,
              seats: match.seats,
              confirmedAt: match.confirmedAt,
              idempotencyKey: stored.idempotencyKey,
            });
          } else {
            clearStoredHold(initialEvent.id);
            if (match?.status === "expired") {
              setExpiredNotice("Your hold expired");
            }
          }
        } else {
          const liveForEvent = list.find(
            (r) =>
              r.eventId === initialEvent.id &&
              r.status === "held" &&
              (r.secondsRemaining ?? 0) > 0
          );
          if (liveForEvent) {
            const restored: ActiveHold = {
              holdId: liveForEvent.id,
              eventId: liveForEvent.eventId,
              seats: liveForEvent.seats,
              ttlSeconds: Math.max(120, liveForEvent.secondsRemaining ?? 120),
              endsAtMs: Date.now() + (liveForEvent.secondsRemaining ?? 0) * 1000,
              idempotencyKey: crypto.randomUUID(),
            };
            writeStoredHold(restored);
            setActiveHold(restored);
            setRemainingSeconds(liveForEvent.secondsRemaining ?? 0);
            lastAnnouncedSecRef.current = null;
          }
        }
      } catch {
        // If revalidation fails offline, keep stored hold if its anchored end hasn't elapsed yet.
        if (!cancelled && stored && stored.endsAtMs > Date.now()) {
          setActiveHold(stored);
          setRemainingSeconds(Math.ceil((stored.endsAtMs - Date.now()) / 1000));
        }
      } finally {
        if (!cancelled) {
          setRestoringHold(false);
        }
      }
    }

    void revalidateHold();
    return () => {
      cancelled = true;
    };
  }, [initialEvent.id, router]);

  // Drive mm:ss countdown from anchored server-time end timestamp.
  useEffect(() => {
    if (!activeHold) return;

    const tick = () => {
      const nextSeconds = Math.max(0, Math.ceil((activeHold.endsAtMs - Date.now()) / 1000));
      setRemainingSeconds(nextSeconds);

      if (
        nextSeconds > 0 &&
        ((nextSeconds > 10 && nextSeconds % 30 === 0) || nextSeconds <= 10) &&
        lastAnnouncedSecRef.current !== nextSeconds
      ) {
        lastAnnouncedSecRef.current = nextSeconds;
        setLiveAnnouncement(`${nextSeconds} seconds remaining to confirm your hold.`);
      }

      if (nextSeconds <= 0) {
        clearStoredHold(activeHold.eventId);
        setActiveHold(null);
        setConfirmError(null);
        setNetworkRetryReady(false);
        setExpiredNotice("Your hold expired");
        setLiveAnnouncement("Your hold expired.");
        toast({
          title: "Your hold expired",
          description: "The seats were released back to general availability.",
          variant: "info",
        });
        void refreshEvent();
      }
    };

    tick();
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [activeHold, refreshEvent, toast]);

  function handleStepperKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (maxSelectableSeats <= 0) return;
    if (e.key === "ArrowUp" || e.key === "ArrowRight") {
      e.preventDefault();
      setSeats((prev) => Math.min(maxSelectableSeats, prev + 1));
    } else if (e.key === "ArrowDown" || e.key === "ArrowLeft") {
      e.preventDefault();
      setSeats((prev) => Math.max(1, prev - 1));
    } else if (e.key === "Home") {
      e.preventDefault();
      setSeats(1);
    } else if (e.key === "End") {
      e.preventDefault();
      setSeats(maxSelectableSeats);
    }
  }

  async function handleHoldSeats() {
    if (holding || maxSelectableSeats <= 0) return;
    setHolding(true);
    setHoldError(null);
    setExpiredNotice(null);
    setConfirmedBooking(null);

    try {
      const res = await fetch(`/api/events/${event.id}/holds`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ seats: clampedSeats }),
      });

      if (res.status === 401) {
        router.push("/login");
        router.refresh();
        return;
      }

      const body = (await res.json().catch(() => ({}))) as {
        holdId?: string;
        seats?: number;
        expiresAt?: string;
        ttlSeconds?: number;
        serverTime?: string;
        error?: { code?: string; message?: string };
      };

      if (!res.ok) {
        const msg = body.error?.message ?? "Could not place hold on seats.";
        setHoldError(msg);
        if (res.status === 409) {
          void refreshEvent();
        }
        return;
      }

      if (!body.holdId || !body.expiresAt || !body.serverTime || !body.ttlSeconds) {
        setHoldError("Unexpected response from server.");
        return;
      }

      // Anchor end time once using DB serverTime -> never trust client clock vs expiresAt.
      const remainingMs = Math.max(
        0,
        new Date(body.expiresAt).getTime() - new Date(body.serverTime).getTime()
      );
      const nextHold: ActiveHold = {
        holdId: body.holdId,
        eventId: event.id,
        seats: body.seats ?? clampedSeats,
        ttlSeconds: body.ttlSeconds,
        endsAtMs: Date.now() + remainingMs,
        idempotencyKey: crypto.randomUUID(),
      };

      writeStoredHold(nextHold);
      lastAnnouncedSecRef.current = null;
      setRemainingSeconds(Math.ceil(remainingMs / 1000));
      setConfirmError(null);
      setNetworkRetryReady(false);
      setActiveHold(nextHold);
      toast({
        title: `Held ${nextHold.seats} ${nextHold.seats === 1 ? "seat" : "seats"}`,
        description: "Confirm before the timer runs out.",
        variant: "success",
      });
      void refreshEvent();
    } catch {
      setHoldError("Network error while holding seats. Please try again.");
    } finally {
      setHolding(false);
    }
  }

  async function handleConfirmHold() {
    if (!activeHold || confirming || cancelling) return;
    setConfirming(true);
    setConfirmError(null);
    setNetworkRetryReady(false);

    try {
      const res = await fetch(`/api/holds/${activeHold.holdId}/confirm`, {
        method: "POST",
        headers: {
          "Idempotency-Key": activeHold.idempotencyKey,
        },
      });

      if (res.status === 401) {
        router.push("/login");
        router.refresh();
        return;
      }

      const body = (await res.json().catch(() => ({}))) as {
        bookingId?: string;
        eventId?: string;
        seats?: number;
        confirmedAt?: string;
        idempotencyKey?: string;
        error?: { code?: string; message?: string };
      };

      if (res.status === 201 || res.status === 200) {
        clearStoredHold(activeHold.eventId);
        setActiveHold(null);
        setConfirmedBooking({
          bookingId: body.bookingId ?? activeHold.holdId,
          eventId: body.eventId ?? activeHold.eventId,
          seats: body.seats ?? activeHold.seats,
          confirmedAt: body.confirmedAt ?? null,
          idempotencyKey: body.idempotencyKey ?? activeHold.idempotencyKey,
        });
        toast({
          title: "Booking confirmed",
          description: `${body.seats ?? activeHold.seats} seat(s) locked in.`,
          variant: "success",
        });
        void refreshEvent();
        return;
      }

      if (res.status === 410) {
        clearStoredHold(activeHold.eventId);
        setActiveHold(null);
        setExpiredNotice("Your hold expired");
        toast({
          title: "Your hold expired",
          description: "Select seats again to place a new hold.",
          variant: "error",
        });
        void refreshEvent();
        return;
      }

      if (res.status === 409) {
        const code = body.error?.code;
        const message = body.error?.message ?? "This hold could not be confirmed.";
        setConfirmError(message);
        if (code === "ALREADY_CONFIRMED" || code === "RESERVATION_CANCELLED") {
          clearStoredHold(activeHold.eventId);
          setActiveHold(null);
          void refreshEvent();
        }
        return;
      }

      if (res.status === 404) {
        clearStoredHold(activeHold.eventId);
        setActiveHold(null);
        setHoldError("Hold was not found. Please select seats again.");
        void refreshEvent();
        return;
      }

      setConfirmError(body.error?.message ?? "Failed to confirm booking.");
    } catch {
      // Keep activeHold and the exact same Idempotency-Key intact for safe Retry.
      setNetworkRetryReady(true);
      setConfirmError("Network error while confirming. Click Retry to resend with the same key.");
    } finally {
      setConfirming(false);
    }
  }

  async function handleCancelHold() {
    if (!activeHold || confirming || cancelling) return;
    setCancelling(true);
    setConfirmError(null);
    setNetworkRetryReady(false);

    try {
      const res = await fetch(`/api/reservations/${activeHold.holdId}/cancel`, {
        method: "POST",
      });

      if (res.status === 401) {
        router.push("/login");
        router.refresh();
        return;
      }

      const body = (await res.json().catch(() => ({}))) as {
        error?: { code?: string; message?: string };
      };

      if (res.ok) {
        clearStoredHold(activeHold.eventId);
        setActiveHold(null);
        toast({
          title: "Hold cancelled",
          description: "Seats were released immediately.",
          variant: "info",
        });
        void refreshEvent();
        return;
      }

      if (res.status === 409 && body.error?.code === "HOLD_EXPIRED") {
        clearStoredHold(activeHold.eventId);
        setActiveHold(null);
        setExpiredNotice("Your hold expired");
        void refreshEvent();
        return;
      }

      setConfirmError(body.error?.message ?? "Could not cancel hold.");
    } catch {
      setConfirmError("Network error while cancelling hold. Please try again.");
    } finally {
      setCancelling(false);
    }
  }

  const soldOut = event.available <= 0;
  const used = Math.max(0, event.capacity - event.available);
  const usedRatio = event.capacity > 0 ? Math.min(1, used / event.capacity) : 1;
  const fillPercent = Math.round(usedRatio * 100);
  const eventStartsMs = new Date(event.startsAt).getTime();
  const hasStarted = !Number.isNaN(eventStartsMs) && Date.now() + serverOffsetMs >= eventStartsMs;

  const countdownProgress = activeHold
    ? Math.min(100, Math.max(0, (remainingSeconds / Math.max(1, activeHold.ttlSeconds)) * 100))
    : 0;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <Link
          href="/events"
          className="inline-flex items-center gap-1.5 rounded-xl px-2 py-1.5 text-sm font-medium text-slate-600 transition hover:bg-slate-200/70 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 dark:text-slate-300 dark:hover:bg-white/10 dark:hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Back to Events</span>
        </Link>

        <button
          type="button"
          onClick={() => void refreshEvent()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white/80 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Refresh availability</span>
        </button>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Concert details & live availability */}
        <section className="rounded-2xl border border-slate-200/90 bg-white/90 p-6 shadow-sm backdrop-blur-xl lg:col-span-7 dark:border-white/10 dark:bg-white/[0.04]">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold tracking-wider text-violet-600 uppercase dark:text-violet-400">
                Concert Event
              </p>
              <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl dark:text-white">
                {event.name}
              </h1>
            </div>

            {soldOut ? (
              <span className="rounded-full border border-rose-500/30 bg-rose-500/10 px-3 py-1 text-xs font-bold tracking-wider text-rose-600 uppercase dark:text-rose-300">
                SOLD OUT
              </span>
            ) : hasStarted ? (
              <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs font-bold tracking-wider text-amber-700 uppercase dark:text-amber-300">
                EVENT STARTED
              </span>
            ) : (
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                Available Now
              </span>
            )}
          </div>

          <dl className="mt-5 grid grid-cols-1 gap-3 text-sm text-slate-600 sm:grid-cols-2 dark:text-slate-300">
            <div className="flex items-center gap-2.5 rounded-xl border border-slate-200/70 bg-slate-50/70 p-3 dark:border-white/10 dark:bg-white/[0.03]">
              <MapPin className="h-4 w-4 shrink-0 text-violet-500" aria-hidden="true" />
              <div className="min-w-0">
                <dt className="text-xs text-slate-500 dark:text-slate-400">Venue</dt>
                <dd className="truncate font-medium text-slate-900 dark:text-white">
                  {event.venue || "Venue TBA"}
                </dd>
              </div>
            </div>

            <div className="flex items-center gap-2.5 rounded-xl border border-slate-200/70 bg-slate-50/70 p-3 dark:border-white/10 dark:bg-white/[0.03]">
              <CalendarDays className="h-4 w-4 shrink-0 text-violet-500" aria-hidden="true" />
              <div className="min-w-0">
                <dt className="text-xs text-slate-500 dark:text-slate-400">Doors &amp; Showtime</dt>
                <dd className="font-medium text-slate-900 dark:text-white">
                  <time dateTime={event.startsAt} suppressHydrationWarning>
                    {formatEventDate(event.startsAt)}
                  </time>
                </dd>
              </div>
            </div>
          </dl>

          <div className="mt-6 rounded-2xl border border-slate-200/80 bg-slate-50/80 p-4 dark:border-white/10 dark:bg-white/[0.03]">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-base font-bold text-slate-900 dark:text-white">
                {event.available} of {event.capacity} seats left
              </p>
              <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                {event.confirmed} confirmed · {event.held} held
              </span>
            </div>

            <div
              role="progressbar"
              aria-label="Event seat capacity used"
              aria-valuemin={0}
              aria-valuemax={event.capacity}
              aria-valuenow={used}
              className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-white/10"
            >
              <div
                className={`h-full rounded-full transition-all duration-300 ${getFillColorClass(
                  usedRatio,
                  soldOut
                )}`}
                style={{ width: `${fillPercent}%` }}
              />
            </div>

            <p className="mt-2.5 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <span
                className={`h-2 w-2 rounded-full ${pollError ? "bg-amber-500" : "bg-emerald-500"}`}
                aria-hidden="true"
              />
              {pollError ?? "Live inventory updates every 4s while this tab is active"}
            </p>
          </div>
        </section>

        {/* Right: Stepper -> Active Hold Countdown -> Confirmed */}
        <section className="rounded-2xl border border-slate-200/90 bg-white/90 p-6 shadow-sm backdrop-blur-xl lg:col-span-5 dark:border-white/10 dark:bg-white/[0.04]">
          <div className="sr-only" aria-live="polite">
            {liveAnnouncement}
          </div>

          {restoringHold ? (
            <div className="space-y-4" aria-busy="true" aria-label="Checking reservation state">
              <div className="h-6 w-40 animate-pulse rounded-lg bg-slate-200 dark:bg-white/10" />
              <div className="h-20 w-full animate-pulse rounded-xl bg-slate-200/80 dark:bg-white/5" />
              <div className="h-11 w-full animate-pulse rounded-xl bg-slate-200 dark:bg-white/10" />
            </div>
          ) : confirmedBooking ? (
            <div className="space-y-5">
              <div className="flex items-start gap-3 rounded-2xl border border-emerald-500/30 bg-emerald-50/90 p-4 text-emerald-950 dark:bg-emerald-950/40 dark:text-emerald-100">
                <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                <div className="min-w-0">
                  <h2 className="text-lg font-bold">Tickets Confirmed!</h2>
                  <p className="mt-0.5 text-sm opacity-90">
                    {confirmedBooking.seats} {confirmedBooking.seats === 1 ? "seat" : "seats"} reserved for {event.name}.
                  </p>
                </div>
              </div>

              <div className="space-y-2 rounded-xl border border-slate-200/80 bg-slate-50/80 p-4 text-xs dark:border-white/10 dark:bg-white/[0.03]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Booking ID</span>
                  <span className="truncate font-mono font-semibold text-slate-900 dark:text-white">
                    {confirmedBooking.bookingId}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Seats</span>
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {confirmedBooking.seats}
                  </span>
                </div>
              </div>

              <div className="flex flex-col gap-2.5 sm:flex-row">
                <Link
                  href="/me"
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 via-fuchsia-600 to-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-violet-500/20 transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
                >
                  <Ticket className="h-4 w-4" aria-hidden="true" />
                  <span>View My Bookings</span>
                </Link>
                <button
                  type="button"
                  onClick={() => setConfirmedBooking(null)}
                  className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
                >
                  Book more
                </button>
              </div>
            </div>
          ) : activeHold ? (
            <div className="space-y-5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  Hold Active
                </h2>
                <span className="inline-flex items-center gap-1 rounded-full bg-violet-500/15 px-2.5 py-0.5 text-xs font-semibold text-violet-700 dark:text-violet-300">
                  {activeHold.seats} {activeHold.seats === 1 ? "seat" : "seats"}
                </span>
              </div>

              <div className="rounded-2xl border border-violet-500/25 bg-gradient-to-br from-violet-500/10 via-fuchsia-500/5 to-transparent p-4 text-center">
                <div className="flex items-center justify-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                  <Clock className="h-3.5 w-3.5 text-violet-500" aria-hidden="true" />
                  <span>Time left to confirm</span>
                </div>
                <p
                  className={`mt-1 font-mono text-4xl font-bold tracking-tight ${
                    remainingSeconds <= 15
                      ? "text-rose-600 dark:text-rose-400"
                      : "text-slate-900 dark:text-white"
                  }`}
                >
                  {formatMmSs(remainingSeconds)}
                </p>
                <div
                  role="progressbar"
                  aria-label="Hold time remaining"
                  aria-valuemin={0}
                  aria-valuemax={activeHold.ttlSeconds}
                  aria-valuenow={remainingSeconds}
                  className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-white/10"
                >
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      remainingSeconds <= 15
                        ? "bg-rose-500"
                        : "bg-gradient-to-r from-violet-500 to-fuchsia-500"
                    }`}
                    style={{ width: `${countdownProgress}%` }}
                  />
                </div>
              </div>

              {confirmError ? (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-50 px-3.5 py-3 text-sm text-rose-800 dark:bg-rose-950/50 dark:text-rose-200"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{confirmError}</span>
                </div>
              ) : null}

              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={() => void handleConfirmHold()}
                  disabled={confirming || cancelling}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 px-4 py-3 text-sm font-semibold text-white shadow-md shadow-emerald-500/20 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                >
                  {confirming ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Confirming...</span>
                    </>
                  ) : networkRetryReady ? (
                    <>
                      <RotateCcw className="h-4 w-4" aria-hidden="true" />
                      <span>Retry confirm</span>
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                      <span>Confirm booking</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => void handleCancelHold()}
                  disabled={confirming || cancelling}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
                >
                  {cancelling ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Cancelling...</span>
                    </>
                  ) : (
                    <>
                      <XCircle className="h-4 w-4" aria-hidden="true" />
                      <span>Cancel hold</span>
                    </>
                  )}
                </button>
              </div>

              <p className="text-center font-mono text-[11px] text-slate-400 dark:text-slate-500">
                Idempotency key locked for safe retries
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  Reserve Seats
                </h2>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                  Hold up to {MAX_SEATS_PER_HOLD} seats while you confirm your booking.
                </p>
              </div>

              {expiredNotice ? (
                <div
                  role="status"
                  className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-50 px-3.5 py-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
                >
                  <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{expiredNotice}. Select seats again to create a new hold.</span>
                </div>
              ) : null}

              {holdError ? (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-50 px-3.5 py-3 text-sm text-rose-800 dark:bg-rose-950/50 dark:text-rose-200"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{holdError}</span>
                </div>
              ) : null}

              <div>
                <label
                  id="seat-stepper-label"
                  className="mb-2 block text-sm font-medium text-slate-700 dark:text-slate-200"
                >
                  Number of seats
                </label>

                <div
                  role="spinbutton"
                  tabIndex={maxSelectableSeats > 0 ? 0 : -1}
                  aria-labelledby="seat-stepper-label"
                  aria-valuemin={maxSelectableSeats > 0 ? 1 : 0}
                  aria-valuemax={maxSelectableSeats}
                  aria-valuenow={maxSelectableSeats > 0 ? clampedSeats : 0}
                  onKeyDown={handleStepperKeyDown}
                  className="flex items-center justify-between rounded-2xl border border-slate-200 bg-slate-50/80 p-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 dark:border-white/10 dark:bg-white/[0.03]"
                >
                  <button
                    type="button"
                    aria-label="Decrease seats"
                    disabled={holding || maxSelectableSeats <= 0 || clampedSeats <= 1}
                    onClick={() => setSeats((prev) => Math.max(1, prev - 1))}
                    className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
                  >
                    <Minus className="h-4 w-4" aria-hidden="true" />
                  </button>

                  <div className="text-center">
                    <span className="font-mono text-2xl font-bold text-slate-900 dark:text-white">
                      {maxSelectableSeats > 0 ? clampedSeats : 0}
                    </span>
                    <span className="ml-2 text-xs text-slate-500 dark:text-slate-400">
                      / {maxSelectableSeats} max
                    </span>
                  </div>

                  <button
                    type="button"
                    aria-label="Increase seats"
                    disabled={
                      holding || maxSelectableSeats <= 0 || clampedSeats >= maxSelectableSeats
                    }
                    onClick={() => setSeats((prev) => Math.min(maxSelectableSeats, prev + 1))}
                    className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => void handleHoldSeats()}
                disabled={holding || soldOut || hasStarted}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 via-fuchsia-600 to-indigo-600 px-4 py-3 text-sm font-semibold text-white shadow-md shadow-violet-500/25 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#090910]"
              >
                {holding ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Holding seats...</span>
                  </>
                ) : soldOut ? (
                  <span>Sold out</span>
                ) : hasStarted ? (
                  <span>Event already started</span>
                ) : (
                  <span>
                    Hold {clampedSeats} {clampedSeats === 1 ? "seat" : "seats"}
                  </span>
                )}
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
