"use client";

import { useState, useTransition } from "react";
import { updateLeadDetails, type LeadDetailsInput } from "../actions";

const INPUT =
  "w-full rounded-tt-sm border border-tt-line bg-white px-2 py-1 text-tt-md text-tt-ink focus:border-tt-gold focus:outline-none";

/** One lead detail with a ✎ icon: click to edit in place, Enter or blur saves,
 *  Escape cancels. Sends the whole details record so the action stays unchanged. */
export function InlineField({
  id,
  field,
  initial,
  display,
  options,
  className = "",
}: {
  id: string;
  field: keyof LeadDetailsInput;
  initial: LeadDetailsInput;
  display: React.ReactNode;
  /** set for a select (travel type) */
  options?: [string, string][];
  className?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState(initial[field]);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const save = (value: string) => {
    if (value === initial[field]) return setEditing(false); // nothing changed
    start(async () => {
      const r = await updateLeadDetails(id, { ...initial, [field]: value });
      if (r.ok) {
        setEditing(false);
        setError(null);
      } else setError(r.error);
    });
  };

  if (!editing)
    return (
      <span className={`group inline-flex items-center gap-1.5 ${className}`}>
        {display}
        <button
          type="button"
          aria-label={`Edit ${field}`}
          onClick={() => {
            setV(initial[field]);
            setEditing(true);
          }}
          className="cursor-pointer text-[0.8em] text-tt-muted opacity-60 hover:text-tt-navy hover:opacity-100"
        >
          ✎
        </button>
      </span>
    );

  const shared = {
    autoFocus: true,
    disabled: pending,
    className: INPUT,
    value: v,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === "Escape") setEditing(false);
      if (e.key === "Enter") save(v);
    },
  };
  return (
    <span className="block">
      {options ? (
        <select data-guard-ignore {...shared} onChange={(e) => save(e.target.value)} onBlur={() => setEditing(false)}>
          <option value="">—</option>
          {options.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      ) : (
        <input data-guard-ignore {...shared} onChange={(e) => setV(e.target.value)} onBlur={() => save(v)} />
      )}
      {error && <span className="mt-1 block text-tt-caption font-semibold text-tt-red">{error}</span>}
    </span>
  );
}
