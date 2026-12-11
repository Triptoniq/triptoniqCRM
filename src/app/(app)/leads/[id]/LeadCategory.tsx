"use client";

import { useState, useTransition } from "react";
import { setLeadCategory, type LeadCategory } from "../actions";

const TONE: Record<LeadCategory, string> = {
  hot: "bg-tt-red-soft text-tt-red",
  warm: "bg-tt-amber-soft text-tt-amber",
  cold: "bg-tt-navy-soft text-tt-navy",
};

/** Hot / warm / cold on the lead page (067). Saves on change. */
export function LeadCategorySelect({ enquiryId, value }: { enquiryId: string; value: LeadCategory | null }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div>
      <select data-guard-ignore
        aria-label="Lead category"
        disabled={pending}
        className={`cursor-pointer rounded-tt-pill border-0 px-2.5 py-1 text-tt-sm font-semibold focus:outline-none ${
          value ? TONE[value] : "bg-tt-slate-soft text-tt-slate"
        }`}
        value={value ?? ""}
        onChange={(e) =>
          start(async () => {
            const r = await setLeadCategory(enquiryId, e.target.value as LeadCategory | "");
            setError(r.ok ? null : r.error);
          })
        }
      >
        <option value="">Not set</option>
        <option value="hot">Hot</option>
        <option value="warm">Warm</option>
        <option value="cold">Cold</option>
      </select>
      {error && <div className="mt-1 text-tt-caption font-semibold text-tt-red">{error}</div>}
    </div>
  );
}
