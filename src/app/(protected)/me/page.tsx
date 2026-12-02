import { redirect } from "next/navigation";
import { MyBookingsView } from "@/components/my-bookings-view";
import { getSessionFromCookies } from "@/lib/auth";
import { fetchUserReservations } from "@/lib/events-data";

export const dynamic = "force-dynamic";

export default async function MyBookingsPage() {
  const session = await getSessionFromCookies();
  if (!session) {
    redirect("/login");
  }

  const reservations = await fetchUserReservations(session.userId);

  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl dark:text-white">
          My Bookings
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Confirm active holds before they expire or manage your upcoming concert tickets.
        </p>
      </div>

      <MyBookingsView initialReservations={reservations} />
    </section>
  );
}
