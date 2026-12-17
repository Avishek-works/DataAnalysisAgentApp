import { redirect } from "next/navigation";
import { AuthLayout } from "@/components/auth-layout";
import { LoginForm } from "@/components/auth-forms";
import { getCurrentUser, userCount } from "@/lib/server/auth";

// Depends on the live user table + session cookie, so it must never be prerendered at build time.
export const dynamic = "force-dynamic";
export const metadata = { title: "Sign in" };

export default async function LoginPage() {
  if ((await userCount()) === 0) redirect("/setup");
  if (await getCurrentUser()) redirect("/");
  return (
    <AuthLayout title="Sign in" subtitle="Use the account your administrator created for you.">
      <LoginForm />
    </AuthLayout>
  );
}
