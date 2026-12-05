"use client";

import { useActionState, useRef, useState } from "react";
import { keepValues } from "@/lib/forms";
import { Button } from "@/components/ui/Button";
import { addMember, type ActionState } from "./actions";

const FIELD_LABEL =
  "mb-[5px] block text-tt-caption font-semibold tracking-[0.04em] text-tt-muted uppercase";
const FIELD_INPUT =
  "w-full rounded-tt-sm border border-tt-line bg-white px-3 py-2 text-tt-md text-tt-ink placeholder:text-tt-muted focus:border-tt-gold focus:shadow-[0_0_0_3px_var(--color-tt-gold-soft)] focus:outline-none";

export function AddMemberModal() {
  const [open, setOpen] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  // Close + reset inside the action, not in an effect: setState in an
  // effect body cascades a render (react-hooks/set-state-in-effect).
  const [state, formAction, pending] = useActionState<ActionState, FormData>(
    async (prev: ActionState, formData: FormData) => {
      const next = await addMember(prev, formData);
      if (next.ok) {
        setOpen(false);
        formRef.current?.reset();
      }
      return next;
    },
    {},
  );

  return (
    <>
      <Button variant="gold" onClick={() => setOpen(true)}>
        + Add customer
      </Button>
      {open && (
        <div
          className="fixed inset-0 z-100 flex items-center justify-center bg-[rgba(18,32,58,0.45)] p-5"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") setOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="add-customer-title"
            className="max-h-full w-full overflow-y-auto max-w-[440px] rounded-tt bg-white p-5 shadow-tt-modal"
          >
            <h2 id="add-customer-title" className="mb-1.5 text-[17px] font-semibold">
              Add customer
            </h2>
            <p className="mb-3.5 text-tt-md text-tt-muted">
              Phone is the primary identity — it is normalized to E.164 (+91
              default) and must be unique.
            </p>
            <form ref={formRef} action={formAction} onSubmit={keepValues(formAction)}>
              <div className="mb-3.5">
                <label className={FIELD_LABEL} htmlFor="am-name">
                  Name
                </label>
                <input
                  id="am-name"
                  name="name"
                  required
                  className={FIELD_INPUT}
                  placeholder="Full name"
                  autoFocus
                />
              </div>
              <div className="mb-3.5">
                <label className={FIELD_LABEL} htmlFor="am-phone">
                  Phone
                </label>
                <div className="flex">
                  <span className="rounded-l-tt-sm border border-r-0 border-tt-line bg-tt-cream py-2 pr-1.5 pl-2.5 text-tt-md font-semibold text-tt-navy">
                    +91
                  </span>
                  <input
                    id="am-phone"
                    name="phone"
                    required
                    inputMode="tel"
                    className={`${FIELD_INPUT} rounded-l-none`}
                    placeholder="98XXXXXXXX"
                  />
                </div>
                <div className="mt-1 text-tt-caption text-tt-muted">
                  10-digit Indian mobile, or full +country number.
                </div>
              </div>
              <div className="mb-3.5">
                <label className={FIELD_LABEL} htmlFor="am-email">
                  Email{" "}
                  <span className="font-medium normal-case">(optional)</span>
                </label>
                <input
                  id="am-email"
                  name="email"
                  type="email"
                  className={FIELD_INPUT}
                  placeholder="name@example.com"
                />
              </div>
              {state.error && (
                <div className="mb-2 text-tt-caption font-semibold text-tt-red">
                  {state.error}
                </div>
              )}
              <div className="mt-[18px] flex justify-end gap-2">
                <Button variant="ghost" type="button" onClick={() => setOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={pending}>
                  {pending ? "Saving…" : "Save customer"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
