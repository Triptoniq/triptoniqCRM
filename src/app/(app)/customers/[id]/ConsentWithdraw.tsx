"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/Button";
import { keepValues } from "@/lib/forms";
import { recordConsentWithdrawal, type ActionState } from "../actions";

/** Admin-only: log that the customer withdrew consent. */
export function ConsentWithdraw({ memberId }: { memberId: string }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState<ActionState, FormData>(async (prev, f) => {
    const next = await recordConsentWithdrawal(prev, f);
    if (next.ok) setOpen(false);
    return next;
  }, {});
  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className="cursor-pointer text-tt-caption font-semibold text-tt-muted underline hover:text-tt-navy">
        Record consent withdrawal
      </button>
    );
  return (
    <form action={action} onSubmit={keepValues(action)} className="mt-2 flex flex-wrap items-center gap-2">
      <input type="hidden" name="member_id" value={memberId} />
      <input
        name="note"
        required
        maxLength={500}
        placeholder="How and when they asked, e.g. phone call 7 Oct"
        aria-label="How and when the customer asked"
        className="min-w-[260px] rounded-tt-sm border border-tt-line bg-white px-2.5 py-1.5 text-tt-md focus:border-tt-gold focus:outline-none"
      />
      <Button type="submit" size="sm" variant="ghost-danger" disabled={pending}>
        {pending ? "Saving…" : "Record withdrawal"}
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
        Cancel
      </Button>
      {state.error && <div role="alert" className="w-full text-tt-caption font-semibold text-tt-red">{state.error}</div>}
    </form>
  );
}
