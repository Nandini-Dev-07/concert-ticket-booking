"use client";

import {
  AlertCircle,
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  Clock,
  Loader2,
  MapPin,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Ticket,
  X,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MyReservationItem } from "@/lib/events-data";
import { useToast } from "./toast-provider";

type TabId = "held" | "confirmed" | "past";

interface TrackedReservation extends MyReservationItem {
  endsAtMs: number | null;
}

const TABS: Array<{ id: TabId; label: string }> = [
  { id: "held", label: "Active holds" },
  { id: "confirmed", label: "Confirmed" },
  { id: "past", label: "Cancelled / Expired" },
];

function anchorReservations(items: MyReservationItem[]): TrackedReservation[] {
  const now = Date.now();
  return items.map((item) => ({
    ...item,
    endsAtMs:
      item.status === "held" && item.secondsRemaining !== null && item.secondsRemaining > 0
        ? now + item.secondsRemaining * 1000
        : null,
  }));
}

function getOrCreateHoldIdempotencyKey(holdId: string, eventId: string): string {
  const perHoldKey = `stagepass:idem:${holdId}`;
  try {
    const existing = sessionStorage.getItem(perHoldKey);
    if (existing) return existing;

    const eventHoldRaw = sessionStorage.getItem(`stagepass:hold:${eventId}`);
    if (eventHoldRaw) {
      const parsed = JSON.parse(eventHoldRaw) as {
        holdId?: string;
        idempotencyKey?: string;
      };
      if (parsed.holdId === holdId && typeof parsed.idempotencyKey === "string") {
        sessionStorage.setItem(perHoldKey, parsed.idempotencyKey);
        return parsed.idempotencyKey;
      }
    }

    const fresh = crypto.randomUUID();
    sessionStorage.setItem(perHoldKey, fresh);
    return fresh;
  } catch {
    return crypto.randomUUID();
  }
}

function clearHoldStorage(holdId: string, eventId: string): void {
  try {
    sessionStorage.removeItem(`stagepass:idem:${holdId}`);
    const eventHoldRaw = sessionStorage.getItem(`stagepass:hold:${eventId}`);
    if (eventHoldRaw) {
      const parsed = JSON.parse(eventHoldRaw) as { holdId?: string };
      if (parsed.holdId === holdId) {
        sessionStorage.removeItem(`stagepass:hold:${eventId}`);
      }
    }
  } catch {
    // Ignore storage cleanup errors
  }
}

function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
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

function formatMmSs(totalSeconds: number): string {
  const clamped = Math.max(0, totalSeconds);
  const mins = String(Math.floor(clamped / 60)).padStart(2, "0");
  const secs = String(clamped % 60).padStart(2, "0");
  return `${mins}:${secs}`;
}

export function MyBookingsView({
  initialReservations,
}: {
  initialReservations: MyReservationItem[];
}) {
  const router = useRouter();
  const { toast } = useToast();

  const [reservations, setReservations] = useState<TrackedReservation[]>(() =>
    anchorReservations(initialReservations)
  );
  const [activeTab, setActiveTab] = useState<TabId>(() => {
    const hasHeld = initialReservations.some(
      (r) => r.status === "held" && (r.secondsRemaining ?? 0) > 0
    );
    if (hasHeld) return "held";
    const hasConfirmed = initialReservations.some((r) => r.status === "confirmed");
    return hasConfirmed ? "confirmed" : "held";
  });

  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [refreshing, setRefreshing] = useState(false);
  const [busyAction, setBusyAction] = useState<Record<string, "confirm" | "cancel">>({});
  const [retryMap, setRetryMap] = useState<Record<string, boolean>>({});
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [cancelDialogTarget, setCancelDialogTarget] = useState<TrackedReservation | null>(null);

  const idempotencyKeysRef = useRef<Record<string, string>>({});
  const tabRefs = useRef<Record<TabId, HTMLButtonElement | null>>({
    held: null,
    confirmed: null,
    past: null,
  });

  const getHoldKey = useCallback((holdId: string, eventId: string): string => {
    const cached = idempotencyKeysRef.current[holdId];
    if (cached) return cached;
    const key = getOrCreateHoldIdempotencyKey(holdId, eventId);
    idempotencyKeysRef.current[holdId] = key;
    return key;
  }, []);

  const refreshReservations = useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await fetch("/api/me/reservations", { cache: "no-store" });
      if (res.status === 401) {
        router.push("/login");
        router.refresh();
        return;
      }
      if (!res.ok) {
        throw new Error("Failed to load bookings");
      }
      const data = (await res.json()) as { reservations?: MyReservationItem[] };
      if (Array.isArray(data.reservations)) {
        setReservations(anchorReservations(data.reservations));
        setNowMs(Date.now());
      }
    } catch {
      toast({
        title: "Refresh failed",
        description: "Could not sync latest bookings.",
        variant: "error",
      });
    } finally {
      setRefreshing(false);
    }
  }, [router, toast]);

  const activeHolds = useMemo(
    () => reservations.filter((r) => r.status === "held"),
    [reservations]
  );
  const confirmedList = useMemo(
    () => reservations.filter((r) => r.status === "confirmed"),
    [reservations]
  );
  const pastList = useMemo(
    () => reservations.filter((r) => r.status === "cancelled" || r.status === "expired"),
    [reservations]
  );

  // Tick live countdowns for active holds and auto-move expired holds to Cancelled / Expired.
  useEffect(() => {
    if (activeHolds.length === 0) return;

    const timer = setInterval(() => {
      const now = Date.now();
      setNowMs(now);

      setReservations((prev) => {
        let expiredCount = 0;
        const next = prev.map((item) => {
          if (item.status === "held" && item.endsAtMs !== null && item.endsAtMs <= now) {
            expiredCount += 1;
            clearHoldStorage(item.id, item.eventId);
            delete idempotencyKeysRef.current[item.id];
            return {
              ...item,
              status: "expired" as const,
              secondsRemaining: 0,
              endsAtMs: null,
            };
          }
          return item;
        });

        if (expiredCount > 0) {
          toast({
            title: expiredCount === 1 ? "Hold expired" : `${expiredCount} holds expired`,
            description: "Moved to Cancelled / Expired.",
            variant: "info",
          });
          return next;
        }
        return prev;
      });
    }, 250);

    return () => clearInterval(timer);
  }, [activeHolds.length, toast]);

  // Close cancel confirmation dialog on Escape key.
  useEffect(() => {
    if (!cancelDialogTarget) return;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape" && !busyAction[cancelDialogTarget.id]) {
        setCancelDialogTarget(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busyAction, cancelDialogTarget]);

  function handleTabKeyDown(e: KeyboardEvent<HTMLButtonElement>, currentIndex: number) {
    let nextIndex: number | null = null;
    if (e.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % TABS.length;
    } else if (e.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + TABS.length) % TABS.length;
    } else if (e.key === "Home") {
      nextIndex = 0;
    } else if (e.key === "End") {
      nextIndex = TABS.length - 1;
    }

    if (nextIndex !== null) {
      e.preventDefault();
      const targetTab = TABS[nextIndex].id;
      setActiveTab(targetTab);
      tabRefs.current[targetTab]?.focus();
    }
  }

  async function handleConfirmHold(item: TrackedReservation) {
    if (busyAction[item.id]) return;

    const idempotencyKey = getHoldKey(item.id, item.eventId);
    setBusyAction((prev) => ({ ...prev, [item.id]: "confirm" }));
    setRetryMap((prev) => ({ ...prev, [item.id]: false }));
    setRowErrors((prev) => {
      const copy = { ...prev };
      delete copy[item.id];
      return copy;
    });

    try {
      const res = await fetch(`/api/holds/${item.id}/confirm`, {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey },
      });

      if (res.status === 401) {
        router.push("/login");
        router.refresh();
        return;
      }

      const body = (await res.json().catch(() => ({}))) as {
        confirmedAt?: string;
        error?: { code?: string; message?: string };
      };

      if (res.status === 201 || res.status === 200) {
        clearHoldStorage(item.id, item.eventId);
        delete idempotencyKeysRef.current[item.id];
        setReservations((prev) =>
          prev.map((r) =>
            r.id === item.id
              ? {
                  ...r,
                  status: "confirmed",
                  secondsRemaining: null,
                  endsAtMs: null,
                  expiresAt: null,
                  confirmedAt: body.confirmedAt ?? new Date().toISOString(),
                }
              : r
          )
        );
        toast({
          title: "Booking confirmed",
          description: `${item.seats} ${item.seats === 1 ? "seat" : "seats"} for ${item.eventName}.`,
          variant: "success",
        });
        return;
      }

      if (res.status === 410) {
        clearHoldStorage(item.id, item.eventId);
        delete idempotencyKeysRef.current[item.id];
        setReservations((prev) =>
          prev.map((r) =>
            r.id === item.id
              ? { ...r, status: "expired", secondsRemaining: 0, endsAtMs: null }
              : r
          )
        );
        toast({
          title: "Your hold expired",
          description: "Moved to Cancelled / Expired.",
          variant: "error",
        });
        return;
      }

      if (res.status === 409) {
        const msg = body.error?.message ?? "Could not confirm this hold.";
        setRowErrors((prev) => ({ ...prev, [item.id]: msg }));
        if (
          body.error?.code === "ALREADY_CONFIRMED" ||
          body.error?.code === "RESERVATION_CANCELLED"
        ) {
          clearHoldStorage(item.id, item.eventId);
          delete idempotencyKeysRef.current[item.id];
          void refreshReservations();
        }
        return;
      }

      setRowErrors((prev) => ({
        ...prev,
        [item.id]: body.error?.message ?? "Failed to confirm booking.",
      }));
    } catch {
      // Keep the exact same idempotency key for Retry.
      setRetryMap((prev) => ({ ...prev, [item.id]: true }));
      setRowErrors((prev) => ({
        ...prev,
        [item.id]: "Network error while confirming. Click Retry to resend safely.",
      }));
    } finally {
      setBusyAction((prev) => {
        const copy = { ...prev };
        delete copy[item.id];
        return copy;
      });
    }
  }

  async function handleCancelReservation(item: TrackedReservation) {
    if (busyAction[item.id]) return;

    setBusyAction((prev) => ({ ...prev, [item.id]: "cancel" }));
    setRowErrors((prev) => {
      const copy = { ...prev };
      delete copy[item.id];
      return copy;
    });

    try {
      const res = await fetch(`/api/reservations/${item.id}/cancel`, {
        method: "POST",
      });

      if (res.status === 401) {
        router.push("/login");
        router.refresh();
        return;
      }

      const body = (await res.json().catch(() => ({}))) as {
        cancelledAt?: string;
        error?: { code?: string; message?: string };
      };

      if (res.ok) {
        clearHoldStorage(item.id, item.eventId);
        delete idempotencyKeysRef.current[item.id];
        setCancelDialogTarget(null);
        setReservations((prev) =>
          prev.map((r) =>
            r.id === item.id
              ? {
                  ...r,
                  status: "cancelled",
                  secondsRemaining: null,
                  endsAtMs: null,
                  cancelledAt: body.cancelledAt ?? new Date().toISOString(),
                }
              : r
          )
        );
        toast({
          title: item.status === "held" ? "Hold cancelled" : "Booking cancelled",
          description: "Seats were returned to event availability.",
          variant: "info",
        });
        return;
      }

      if (res.status === 409 && body.error?.code === "HOLD_EXPIRED") {
        clearHoldStorage(item.id, item.eventId);
        delete idempotencyKeysRef.current[item.id];
        setCancelDialogTarget(null);
        setReservations((prev) =>
          prev.map((r) =>
            r.id === item.id
              ? { ...r, status: "expired", secondsRemaining: 0, endsAtMs: null }
              : r
          )
        );
        toast({
          title: "Hold already expired",
          description: "Moved to Cancelled / Expired.",
          variant: "info",
        });
        return;
      }

      setRowErrors((prev) => ({
        ...prev,
        [item.id]: body.error?.message ?? "Could not cancel reservation.",
      }));
    } catch {
      setRowErrors((prev) => ({
        ...prev,
        [item.id]: "Network error while cancelling. Please try again.",
      }));
    } finally {
      setBusyAction((prev) => {
        const copy = { ...prev };
        delete copy[item.id];
        return copy;
      });
    }
  }

  const counts: Record<TabId, number> = {
    held: activeHolds.length,
    confirmed: confirmedList.length,
    past: pastList.length,
  };

  const visibleItems =
    activeTab === "held"
      ? activeHolds
      : activeTab === "confirmed"
        ? confirmedList
        : pastList;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div
          role="tablist"
          aria-label="Reservation status categories"
          className="inline-flex w-full flex-wrap gap-1.5 rounded-2xl border border-slate-200/90 bg-white/80 p-1.5 backdrop-blur-md sm:w-auto dark:border-white/10 dark:bg-white/[0.04]"
        >
          {TABS.map((tab, idx) => {
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[tab.id] = el;
                }}
                id={`tab-${tab.id}`}
                role="tab"
                type="button"
                aria-selected={selected}
                aria-controls={`panel-${tab.id}`}
                tabIndex={selected ? 0 : -1}
                onClick={() => setActiveTab(tab.id)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
                className={`inline-flex flex-1 items-center justify-center gap-2 rounded-xl px-3.5 py-2 text-sm font-semibold transition sm:flex-initial focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 ${
                  selected
                    ? "bg-gradient-to-r from-violet-600 via-fuchsia-600 to-indigo-600 text-white shadow-sm"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-white/5 dark:hover:text-white"
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`rounded-full px-2 py-0.5 font-mono text-xs ${
                    selected
                      ? "bg-white/20 text-white"
                      : "bg-slate-200/80 text-slate-700 dark:bg-white/10 dark:text-slate-200"
                  }`}
                >
                  {counts[tab.id]}
                </span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => void refreshReservations()}
          disabled={refreshing}
          className="inline-flex items-center justify-center gap-1.5 self-start rounded-xl border border-slate-200 bg-white/80 px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 disabled:opacity-60 sm:self-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
          <span>Refresh</span>
        </button>
      </div>

      <div
        id={`panel-${activeTab}`}
        role="tabpanel"
        aria-labelledby={`tab-${activeTab}`}
        className="space-y-4"
      >
        {visibleItems.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 p-10 text-center dark:border-white/15 dark:bg-white/[0.03]">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-violet-500/10 text-violet-600 dark:text-violet-400">
              <Ticket className="h-6 w-6" aria-hidden="true" />
            </div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              {activeTab === "held"
                ? "No active holds"
                : activeTab === "confirmed"
                  ? "No confirmed bookings yet"
                  : "No cancelled or expired reservations"}
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              {activeTab === "held"
                ? "Select seats on an upcoming concert to place a timed hold."
                : activeTab === "confirmed"
                  ? "Confirm an active hold to lock in your concert tickets."
                  : "Cancelled bookings and expired holds appear here for your records."}
            </p>
            <Link
              href="/events"
              className="mt-5 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 via-fuchsia-600 to-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-violet-500/20 transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
            >
              <span>Browse Concerts</span>
            </Link>
          </div>
        ) : (
          <ul className="space-y-4">
            {visibleItems.map((item) => {
              const busy = busyAction[item.id];
              const isRetrying = Boolean(retryMap[item.id]);
              const rowError = rowErrors[item.id];
              const remainingSeconds =
                item.status === "held" && item.endsAtMs !== null
                  ? Math.max(0, Math.ceil((item.endsAtMs - nowMs) / 1000))
                  : 0;

              return (
                <li
                  key={item.id}
                  className="rounded-2xl border border-slate-200/90 bg-white/90 p-5 shadow-sm backdrop-blur-xl dark:border-white/10 dark:bg-white/[0.04]"
                >
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 space-y-2">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <Link
                          href={`/events/${item.eventId}`}
                          className="text-lg font-bold tracking-tight text-slate-900 hover:text-violet-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 rounded dark:text-white dark:hover:text-violet-400"
                        >
                          {item.eventName}
                        </Link>

                        {item.status === "held" ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-violet-500/30 bg-violet-500/10 px-2.5 py-0.5 text-xs font-semibold text-violet-700 dark:text-violet-300">
                            <Clock className="h-3 w-3" aria-hidden="true" />
                            Held
                          </span>
                        ) : item.status === "confirmed" ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                            Confirmed
                          </span>
                        ) : item.status === "cancelled" ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700 dark:border-white/15 dark:bg-white/10 dark:text-slate-300">
                            Cancelled
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
                            Expired
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-slate-600 dark:text-slate-300">
                        <span className="inline-flex items-center gap-1.5">
                          <MapPin className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
                          <span>{item.eventVenue || "Venue TBA"}</span>
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <CalendarDays className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
                          <time dateTime={item.eventStartsAt} suppressHydrationWarning>
                            {formatDateTime(item.eventStartsAt)}
                          </time>
                        </span>
                        <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                          <Ticket className="h-4 w-4 shrink-0 text-violet-500" aria-hidden="true" />
                          <span>
                            {item.seats} {item.seats === 1 ? "seat" : "seats"}
                          </span>
                        </span>
                      </div>

                      <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
                        ID: {item.id}
                        {item.status === "confirmed" && item.confirmedAt ? (
                          <>
                            {" · "}Confirmed{" "}
                            <time dateTime={item.confirmedAt} suppressHydrationWarning>
                              {formatDateTime(item.confirmedAt)}
                            </time>
                          </>
                        ) : null}
                        {item.status === "cancelled" && item.cancelledAt ? (
                          <>
                            {" · "}Cancelled{" "}
                            <time dateTime={item.cancelledAt} suppressHydrationWarning>
                              {formatDateTime(item.cancelledAt)}
                            </time>
                          </>
                        ) : null}
                      </p>
                    </div>

                    {item.status === "held" ? (
                      <div className="flex shrink-0 flex-col items-stretch gap-2.5 sm:items-end">
                        <div className="inline-flex items-center justify-between gap-2 rounded-xl border border-violet-500/25 bg-violet-500/10 px-3 py-1.5 sm:justify-end">
                          <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                            Expires in
                          </span>
                          <span
                            suppressHydrationWarning
                            className={`font-mono text-lg font-bold ${
                              remainingSeconds <= 15
                                ? "text-rose-600 dark:text-rose-400"
                                : "text-slate-900 dark:text-white"
                            }`}
                          >
                            {formatMmSs(remainingSeconds)}
                          </span>
                        </div>

                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => void handleConfirmHold(item)}
                            disabled={Boolean(busy)}
                            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 px-3.5 py-2 text-sm font-semibold text-white shadow-sm transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60 sm:flex-initial focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                          >
                            {busy === "confirm" ? (
                              <>
                                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                                <span>Confirming...</span>
                              </>
                            ) : isRetrying ? (
                              <>
                                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                                <span>Retry</span>
                              </>
                            ) : (
                              <>
                                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                                <span>Confirm</span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleCancelReservation(item)}
                            disabled={Boolean(busy)}
                            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60 sm:flex-initial focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
                          >
                            {busy === "cancel" ? (
                              <>
                                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                                <span>Cancelling...</span>
                              </>
                            ) : (
                              <>
                                <XCircle className="h-4 w-4" aria-hidden="true" />
                                <span>Cancel</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    ) : item.status === "confirmed" ? (
                      <div className="shrink-0">
                        <button
                          type="button"
                          onClick={() => setCancelDialogTarget(item)}
                          disabled={Boolean(busy)}
                          className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-50 px-3.5 py-2 text-sm font-semibold text-rose-700 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 dark:bg-rose-950/40 dark:text-rose-300 dark:hover:bg-rose-950/70"
                        >
                          <XCircle className="h-4 w-4" aria-hidden="true" />
                          <span>Cancel booking</span>
                        </button>
                      </div>
                    ) : null}
                  </div>

                  {rowError ? (
                    <div
                      role="alert"
                      className="mt-3 flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:bg-rose-950/50 dark:text-rose-200"
                    >
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>{rowError}</span>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {cancelDialogTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          onClick={() => {
            if (!busyAction[cancelDialogTarget.id]) {
              setCancelDialogTarget(null);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="cancel-dialog-title"
            aria-describedby="cancel-dialog-desc"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-white/10 dark:bg-[#121220]"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400">
                  <AlertTriangle className="h-5 w-5" aria-hidden="true" />
                </span>
                <h2
                  id="cancel-dialog-title"
                  className="text-lg font-bold text-slate-900 dark:text-white"
                >
                  Cancel confirmed booking?
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close dialog"
                disabled={Boolean(busyAction[cancelDialogTarget.id])}
                onClick={() => setCancelDialogTarget(null)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <p
              id="cancel-dialog-desc"
              className="mt-3 text-sm text-slate-600 dark:text-slate-300"
            >
              This will release{" "}
              <span className="font-semibold text-slate-900 dark:text-white">
                {cancelDialogTarget.seats}{" "}
                {cancelDialogTarget.seats === 1 ? "seat" : "seats"}
              </span>{" "}
              for{" "}
              <span className="font-semibold text-slate-900 dark:text-white">
                {cancelDialogTarget.eventName}
              </span>{" "}
              immediately so other fans can book them. This action cannot be undone.
            </p>

            {rowErrors[cancelDialogTarget.id] ? (
              <div
                role="alert"
                className="mt-3 flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:bg-rose-950/50 dark:text-rose-200"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{rowErrors[cancelDialogTarget.id]}</span>
              </div>
            ) : null}

            <div className="mt-6 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={Boolean(busyAction[cancelDialogTarget.id])}
                onClick={() => setCancelDialogTarget(null)}
                className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-100 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
              >
                Keep booking
              </button>

              <button
                type="button"
                disabled={Boolean(busyAction[cancelDialogTarget.id])}
                onClick={() => void handleCancelReservation(cancelDialogTarget)}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
              >
                {busyAction[cancelDialogTarget.id] === "cancel" ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Cancelling...</span>
                  </>
                ) : (
                  <span>Yes, cancel booking</span>
                )}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
