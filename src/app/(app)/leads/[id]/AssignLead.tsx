"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/Button";
import { assignEnquiry } from "../actions";

/** Owner row on the lead page (056). Sales: "Assign to me" while unassigned.
 *  Admins and ops: pick anyone who works leads. */
export function AssignLead({
  enquiryId,
  ownerId,
  ownerName,
  meId,
  staff,
}: {
  enquiryId: string;
  ownerId: string | null;
  ownerName: string | null;
  meId: string;
  /** set for admins and ops only */
  staff: { id: string; name: string }[] | null;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const assign = (to: string) =>
    start(async () => {
      const r = await assignEnquiry(enquiryId, to);
      setError(r.ok ? null : r.error);
    });

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        {staff ? (
          <select data-guard-ignore
            aria-label="Owner"
            disabled={pending}
            className="rounded-tt-sm border border-tt-line bg-white px-2 py-1 text-tt-md text-tt-ink focus:border-tt-gold focus:outline-none"
            value={ownerId ?? ""}
            onChange={(e) => e.target.value && assign(e.target.value)}
          >
            {!ownerId && <option value="">Unassigned</option>}
            {ownerId && !staff.some((s) => s.id === ownerId) && (
              <option value={ownerId}>{ownerName ?? "Former staff"}</option>
            )}
            {staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        ) : (
          <span>{ownerName ?? "Unassigned"}</span>
        )}
        {!ownerId && (
          <Button variant="ghost" disabled={pending} onClick={() => assign(meId)}>
            {pending ? "Assigning…" : "Assign to me"}
          </Button>
        )}
      </div>
      {error && <div className="mt-1 text-tt-caption font-semibold text-tt-red">{error}</div>}
    </div>
  );
}
