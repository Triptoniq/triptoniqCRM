"use client";

import { useActionState, useState } from "react";
import { keepValues } from "@/lib/forms";
import { setNewPassword, type SetPasswordState } from "../actions";

const initialState: SetPasswordState = { error: null };

export function SetPasswordForm({ name, email }: { name: string; email: string }) {
  const [state, formAction, pending] = useActionState(setNewPassword, initialState);
  const [show, setShow] = useState(false);

  return (
    <div className="v2-login-card">
      <h2>Set your password</h2>
      <p className="sub">
        {name.split(/\s+/)[0]}, choose a password for {email}
      </p>

      {state.error && <div className="form-error">{state.error}</div>}

      <form action={formAction} onSubmit={keepValues(formAction)} noValidate>
        {/* Lets password managers save the pair under the right account. */}
        <input type="email" name="username" value={email} autoComplete="username" readOnly hidden />
        <div className="v2-field">
          <label htmlFor="password">New password</label>
          <input
            className="v2-input"
            type={show ? "text" : "password"}
            id="password"
            name="password"
            placeholder="At least 12 characters"
            autoComplete="new-password"
            minLength={12}
            autoFocus
          />
        </div>
        <div className="v2-field">
          <label htmlFor="confirm">Confirm password</label>
          <input
            className="v2-input"
            type={show ? "text" : "password"}
            id="confirm"
            name="confirm"
            placeholder="Type it again"
            autoComplete="new-password"
          />
        </div>
        <div className="forgot-row">
          <a
            href="#"
            role="button"
            onClick={(e) => {
              e.preventDefault();
              setShow((v) => !v);
            }}
          >
            {show ? "Hide passwords" : "Show passwords"}
          </a>
        </div>
        <button className="btn-primary" type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save and continue"}
        </button>
      </form>
    </div>
  );
}
