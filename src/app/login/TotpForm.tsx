"use client";

import { useActionState } from "react";
import { keepValues } from "@/lib/forms";
import { signOut, type TotpState } from "./actions";

const initialState: TotpState = { error: null };

type Action = (prev: TotpState, formData: FormData) => Promise<TotpState>;

/** 6-digit code form shared by /login/enroll and /login/verify. */
export function TotpForm({
  action,
  factorId,
  submitLabel,
}: {
  action: Action;
  factorId?: string;
  submitLabel: string;
}) {
  const [state, formAction, pending] = useActionState(action, initialState);

  return (
    <>
      {state.error && <div className="form-error">{state.error}</div>}
      <form action={formAction} onSubmit={keepValues(formAction)} noValidate>
        {factorId && <input type="hidden" name="factorId" value={factorId} />}
        <div className="v2-field">
          <label htmlFor="code">6-digit code</label>
          <input
            className="v2-input"
            id="code"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={6}
            placeholder="123456"
            autoFocus
          />
        </div>
        <button className="btn-primary" type="submit" disabled={pending}>
          {pending ? "Checking…" : submitLabel}
        </button>
      </form>
      <form action={signOut} className="back-row">
        <a href="#" role="button" onClick={(e) => { e.preventDefault(); e.currentTarget.closest("form")?.requestSubmit(); }}>
          Sign out
        </a>
      </form>
    </>
  );
}
