"use client";

import Link from "next/link";
import { useActionState } from "react";
import { keepValues } from "@/lib/forms";
import { requestPasswordReset, type ForgotState } from "../actions";

const initialState: ForgotState = { sent: false, error: null };

export function ForgotForm() {
  const [state, formAction, pending] = useActionState(requestPasswordReset, initialState);

  return (
    <div className="v2-login-card">
      <h2>Reset password</h2>
      <p className="sub">We&apos;ll email you a link to set a new one</p>

      {state.error && <div className="form-error">{state.error}</div>}

      {state.sent ? (
        <>
          <div className="form-ok" role="status">
            If an account exists for that email, a reset link is on its way.
            Open it <b>in this browser</b> — it expires in about an hour.
          </div>
          <p className="auth-note">
            No email after a few minutes? Check spam, or ask an admin to send
            you a reset link from Settings → Team.
          </p>
        </>
      ) : (
        <form action={formAction} onSubmit={keepValues(formAction)} noValidate>
          <div className="v2-field">
            <label htmlFor="email">Email address</label>
            <input
              className="v2-input"
              type="email"
              id="email"
              name="email"
              placeholder="you@triptoniq.com"
              autoComplete="email"
              autoFocus
            />
          </div>
          <button className="btn-primary" type="submit" disabled={pending}>
            {pending ? "Sending…" : "Send reset link"}
          </button>
        </form>
      )}

      <div className="back-row">
        <Link href="/login">← Back to sign in</Link>
      </div>
    </div>
  );
}
