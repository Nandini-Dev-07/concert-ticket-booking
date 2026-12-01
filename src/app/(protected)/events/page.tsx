import { getSessionFromCookies } from "@/lib/auth";

export default async function EventsPlaceholderPage() {
  const session = await getSessionFromCookies();

  return (
    <section className="rounded-2xl border border-slate-200/80 bg-white/80 p-6 shadow-sm backdrop-blur-md dark:border-white/10 dark:bg-white/[0.04]">
      <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
        Events
      </h1>
      <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
        Signed in as <span className="font-semibold">{session?.name}</span> ({session?.email}).
        Phase 1 foundation is active — Phase 2 will add the live concert grid here.
      </p>
    </section>
  );
}
