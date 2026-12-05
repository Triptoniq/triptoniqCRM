import type { Metadata } from "next";
import { AuthShell } from "@/app/login/AuthShell";

export const metadata: Metadata = { title: "Continue — Travis" };

/**
 * Landing page for one-time invite / reset links. Link previewers (WhatsApp,
 * Gmail, Teams…) fetch every URL they see with GET; if that GET spent the
 * token, the person got "link expired" on their first click. So the link only
 * shows this button, and the token is spent by the POST to /auth/confirm.
 */
export default async function ContinuePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { token_hash = "", type = "", next = "" } = await searchParams;
  const invite = type === "invite";

  return (
    <AuthShell>
      <div className="v2-login-card">
        <h2>{invite ? "Welcome to Travis" : "Reset your password"}</h2>
        <p className="sub">
          {invite ? "Continue to set your password and sign in" : "Continue to choose a new password"}
        </p>
        <form method="post" action="/auth/confirm">
          <input type="hidden" name="token_hash" value={token_hash} />
          <input type="hidden" name="type" value={type} />
          <input type="hidden" name="next" value={next} />
          <button className="btn-primary" type="submit" autoFocus>
            Continue
          </button>
        </form>
      </div>
    </AuthShell>
  );
}
