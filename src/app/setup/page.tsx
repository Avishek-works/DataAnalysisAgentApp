import { redirect } from "next/navigation";
import { AuthLayout } from "@/components/auth-layout";
import { SetupForm } from "@/components/auth-forms";
import { userCount } from "@/lib/server/auth";

// Depends on the live user table + session cookie, so it must never be prerendered at build time.
export const dynamic = "force-dynamic";
export const metadata = { title: "First-time setup" };

export default async function SetupPage() {
  if ((await userCount()) > 0) redirect("/login");
  return (
    <AuthLayout title="First-time setup" subtitle="Create the first administrator account. This page is disabled once an account exists.">
      <SetupForm needsToken={Boolean(process.env.SETUP_TOKEN?.trim())} />
    </AuthLayout>
  );
}
