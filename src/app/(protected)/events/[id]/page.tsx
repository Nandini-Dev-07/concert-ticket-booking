import { notFound } from "next/navigation";
import { EventBookingPanel } from "@/components/event-booking-panel";
import { fetchEventById } from "@/lib/events-data";

export const dynamic = "force-dynamic";

export default async function EventDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const event = await fetchEventById(id);
  if (!event) {
    notFound();
  }

  return <EventBookingPanel initialEvent={event} />;
}
