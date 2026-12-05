"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/Button";
import { updateLeadDetails, type LeadDetailsInput } from "../actions";

const LABEL =
  "mb-[5px] block text-tt-caption font-semibold tracking-[0.04em] text-tt-muted uppercase";
const INPUT =
  "w-full rounded-tt-sm border border-tt-line bg-white px-3 py-2 text-tt-md text-tt-ink placeholder:text-tt-muted focus:border-tt-gold focus:shadow-[0_0_0_3px_var(--color-tt-gold-soft)] focus:outline-none";

const FIELDS: { key: keyof LeadDetailsInput; label: string; type?: string; mode?: "tel" | "numeric" | "decimal" }[] = [
  { key: "name", label: "Name" },
  { key: "phone", label: "Phone", mode: "tel" },
  { key: "email", label: "Email", type: "email" },
  { key: "destination", label: "Destination" },
  { key: "budget", label: "Budget (₹)", mode: "decimal" },
  { key: "pax", label: "Travellers", mode: "numeric" },
];

/** Edit a lead after it was created. The customer link is not touched. */
export function EditLeadButton({ id, initial }: { id: string; initial: LeadDetailsInput }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const close = () => {
    setOpen(false);
    setError(null);
  };

  return (
    <>
      <Button
        variant="ghost"
        onClick={() => {
          setV(initial);
          setOpen(true);
        }}
      >
        Edit
      </Button>
      {open && (
        <div
          className="fixed inset-0 z-100 flex items-center justify-center bg-[rgba(18,32,58,0.45)] p-5"
          onClick={(e) => {
            if (e.target === e.currentTarget) close();
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") close();
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-lead-title"
            className="max-h-full w-full overflow-y-auto max-w-[480px] rounded-tt bg-white p-5 shadow-tt-modal"
          >
            <h2 id="edit-lead-title" className="mb-1.5 text-[17px] font-semibold">
              Edit lead
            </h2>
            <p className="mb-3.5 text-tt-md text-tt-muted">
              Changing the phone doesn&apos;t move the lead to another customer.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                start(async () => {
                  const r = await updateLeadDetails(id, v);
                  if (r.ok) close();
                  else setError(r.error);
                });
              }}
            >
              <div className="grid gap-3 sm:grid-cols-2">
                {FIELDS.map((f) => (
                  <div key={f.key} className={f.key === "name" || f.key === "destination" ? "sm:col-span-2" : ""}>
                    <label className={LABEL} htmlFor={`el-${f.key}`}>
                      {f.label}
                    </label>
                    <input
                      id={`el-${f.key}`}
                      type={f.type ?? "text"}
                      inputMode={f.mode}
                      required={f.key === "name"}
                      autoFocus={f.key === "name"}
                      className={INPUT}
                      value={v[f.key]}
                      onChange={(e) => setV({ ...v, [f.key]: e.target.value })}
                    />
                  </div>
                ))}
                <div>
                  <label className={LABEL} htmlFor="el-type">
                    Travel type
                  </label>
                  <select
                    id="el-type"
                    className={INPUT}
                    value={v.travelType}
                    onChange={(e) => setV({ ...v, travelType: e.target.value })}
                  >
                    <option value="">—</option>
                    <option value="FIT">FIT (individual)</option>
                    <option value="GIT">GIT (group)</option>
                  </select>
                </div>
              </div>
              {error && <div className="mt-3 text-tt-caption font-semibold text-tt-red">{error}</div>}
              <div className="mt-[18px] flex justify-end gap-2">
                <Button variant="ghost" type="button" onClick={close}>
                  Cancel
                </Button>
                <Button type="submit" disabled={pending}>
                  {pending ? "Saving…" : "Save changes"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
