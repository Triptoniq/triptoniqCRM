import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSessionProfile } from "@/lib/auth";
import { AuthShell } from "../AuthShell";
import { SetPasswordForm } from "./SetPasswordForm";

export const metadata: Metadata = { title: "Set password — Travis" };

export default async function SetPasswordPage() {
  // Reached only via /auth/confirm (invite or reset link). Middleware already
  // bounces anonymous and inactive users; this is the belt-and-braces check.
  const session = await getSessionProfile();
  if (!session) redirect("/login?error=link");

  return (
    <AuthShell>
      <SetPasswordForm name={session.profile.name} email={session.profile.email} />
    </AuthShell>
  );
}
