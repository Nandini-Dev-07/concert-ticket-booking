"use client";

import { AlertCircle, CalendarPlus, Loader2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useState } from "react";
import { useToast } from "./toast-provider";

interface FieldErrors {
  name?: string;
  venue?: string;
  startsAt?: string;
  capacity?: string;
}

function toLocalDateTimeInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

export function CreateEventForm() {
  const router = useRouter();
  const { toast } = useToast();

  const [name, setName] = useState("");
  const [venue, setVenue] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [capacity, setCapacity] = useState("50");
  const [minDateTime, setMinDateTime] = useState<string>("");

  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    // Set min attribute on client mount to avoid SSR/client hydration mismatch.
    setMinDateTime(toLocalDateTimeInputValue(new Date(Date.now() + 60_000)));
  }, []);

  function validate(): {
    errors: FieldErrors;
    parsedStartsAtIso?: string;
    parsedCapacity?: number;
  } {
    const errors: FieldErrors = {};
    const trimmedName = name.trim();
    const trimmedVenue = venue.trim();

    if (trimmedName.length === 0) {
      errors.name = "Event name is required";
    } else if (trimmedName.length > 200) {
      errors.name = "Event name must be 200 characters or fewer";
    }

    if (trimmedVenue.length > 200) {
      errors.venue = "Venue must be 200 characters or fewer";
    }

    let parsedStartsAtIso: string | undefined;
    if (!startsAt) {
      errors.startsAt = "Date and time are required";
    } else {
      const parsedDate = new Date(startsAt);
      if (Number.isNaN(parsedDate.getTime())) {
        errors.startsAt = "Enter a valid date and time";
      } else if (parsedDate.getTime() <= Date.now()) {
        errors.startsAt = "Event date and time must be in the future";
      } else {
        parsedStartsAtIso = parsedDate.toISOString();
      }
    }

    const capNum = Number(capacity);
    let parsedCapacity: number | undefined;
    if (!capacity.trim()) {
      errors.capacity = "Capacity is required";
    } else if (!Number.isInteger(capNum) || capNum < 1 || capNum > 100_000) {
      errors.capacity = "Capacity must be a whole number between 1 and 100,000";
    } else {
      parsedCapacity = capNum;
    }

    return { errors, parsedStartsAtIso, parsedCapacity };
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setServerError(null);

    const { errors, parsedStartsAtIso, parsedCapacity } = validate();
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0 || !parsedStartsAtIso || !parsedCapacity) {
      return;
    }

    setSubmitting(true);
    try {
      const trimmedVenue = venue.trim();
      const res = await fetch("/api/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          venue: trimmedVenue ? trimmedVenue : null,
          startsAt: parsedStartsAtIso,
          capacity: parsedCapacity,
        }),
      });

      if (res.status === 401) {
        router.push("/login");
        router.refresh();
        return;
      }

      const body = (await res.json().catch(() => ({}))) as {
        id?: string;
        name?: string;
        error?: { code?: string; message?: string };
      };

      if (!res.ok) {
        setServerError(body.error?.message ?? "Could not create event.");
        return;
      }

      if (!body.id) {
        setServerError("Unexpected server response: missing event ID.");
        return;
      }

      toast({
        title: "Event created",
        description: body.name ?? name.trim(),
        variant: "success",
      });

      router.push(`/events/${body.id}`);
      router.refresh();
    } catch {
      setServerError("Network error while creating event. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="rounded-2xl border border-slate-200/90 bg-white/90 p-6 shadow-sm backdrop-blur-xl sm:p-8 dark:border-white/10 dark:bg-white/[0.04]">
      {serverError ? (
        <div
          role="alert"
          className="mb-5 flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-50 px-3.5 py-3 text-sm text-rose-800 dark:bg-rose-950/50 dark:text-rose-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{serverError}</span>
        </div>
      ) : null}

      <form method="post" onSubmit={handleSubmit} noValidate className="space-y-5">
        <div>
          <label
            htmlFor="event-name"
            className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-200"
          >
            Concert name
          </label>
          <input
            id="event-name"
            name="name"
            type="text"
            maxLength={200}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (fieldErrors.name) {
                setFieldErrors((prev) => ({ ...prev, name: undefined }));
              }
            }}
            aria-invalid={Boolean(fieldErrors.name)}
            aria-describedby={fieldErrors.name ? "event-name-error" : undefined}
            placeholder="Midnight Synthwave Tour"
            className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder-slate-400 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 dark:border-white/15 dark:bg-white/5 dark:text-white dark:placeholder-slate-500"
          />
          {fieldErrors.name ? (
            <p id="event-name-error" className="mt-1.5 text-xs text-rose-600 dark:text-rose-400">
              {fieldErrors.name}
            </p>
          ) : null}
        </div>

        <div>
          <label
            htmlFor="event-venue"
            className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-200"
          >
            Venue <span className="font-normal text-slate-500 dark:text-slate-400">(optional)</span>
          </label>
          <input
            id="event-venue"
            name="venue"
            type="text"
            maxLength={200}
            value={venue}
            onChange={(e) => {
              setVenue(e.target.value);
              if (fieldErrors.venue) {
                setFieldErrors((prev) => ({ ...prev, venue: undefined }));
              }
            }}
            aria-invalid={Boolean(fieldErrors.venue)}
            aria-describedby={fieldErrors.venue ? "event-venue-error" : undefined}
            placeholder="Grand Civic Hall"
            className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder-slate-400 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 dark:border-white/15 dark:bg-white/5 dark:text-white dark:placeholder-slate-500"
          />
          {fieldErrors.venue ? (
            <p id="event-venue-error" className="mt-1.5 text-xs text-rose-600 dark:text-rose-400">
              {fieldErrors.venue}
            </p>
          ) : null}
        </div>

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <div>
            <label
              htmlFor="event-starts-at"
              className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-200"
            >
              Date &amp; time
            </label>
            <input
              id="event-starts-at"
              name="startsAt"
              type="datetime-local"
              min={minDateTime || undefined}
              value={startsAt}
              onChange={(e) => {
                setStartsAt(e.target.value);
                if (fieldErrors.startsAt) {
                  setFieldErrors((prev) => ({ ...prev, startsAt: undefined }));
                }
              }}
              aria-invalid={Boolean(fieldErrors.startsAt)}
              aria-describedby={fieldErrors.startsAt ? "event-starts-at-error" : undefined}
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 dark:border-white/15 dark:bg-white/5 dark:text-white"
            />
            {fieldErrors.startsAt ? (
              <p
                id="event-starts-at-error"
                className="mt-1.5 text-xs text-rose-600 dark:text-rose-400"
              >
                {fieldErrors.startsAt}
              </p>
            ) : null}
          </div>

          <div>
            <label
              htmlFor="event-capacity"
              className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-200"
            >
              Seat capacity
            </label>
            <input
              id="event-capacity"
              name="capacity"
              type="number"
              inputMode="numeric"
              min={1}
              max={100000}
              step={1}
              value={capacity}
              onChange={(e) => {
                setCapacity(e.target.value);
                if (fieldErrors.capacity) {
                  setFieldErrors((prev) => ({ ...prev, capacity: undefined }));
                }
              }}
              aria-invalid={Boolean(fieldErrors.capacity)}
              aria-describedby={fieldErrors.capacity ? "event-capacity-error" : "event-capacity-hint"}
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 dark:border-white/15 dark:bg-white/5 dark:text-white"
            />
            {fieldErrors.capacity ? (
              <p
                id="event-capacity-error"
                className="mt-1.5 text-xs text-rose-600 dark:text-rose-400"
              >
                {fieldErrors.capacity}
              </p>
            ) : (
              <p
                id="event-capacity-hint"
                className="mt-1.5 text-xs text-slate-500 dark:text-slate-400"
              >
                Between 1 and 100,000 seats
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-col-reverse gap-3 pt-2 sm:flex-row sm:justify-end">
          <Link
            href="/events"
            className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
          >
            Cancel
          </Link>

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 via-fuchsia-600 to-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-md shadow-violet-500/25 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#090910]"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Creating event...</span>
              </>
            ) : (
              <>
                <CalendarPlus className="h-4 w-4" aria-hidden="true" />
                <span>Create Event</span>
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  );
}
