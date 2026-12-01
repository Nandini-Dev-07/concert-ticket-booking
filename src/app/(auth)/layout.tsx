import { redirect } from "next/navigation";
import { getSessionFromCookies } from "@/lib/auth";

export default async function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getSessionFromCookies();
  if (session) {
    redirect("/events");
  }

  return <>{children}</>;
}
