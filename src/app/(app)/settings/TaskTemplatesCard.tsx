"use client";

import { useActionState, useState, useTransition } from "react";
import { Button } from "@/components/ui/Button";
import { StatusChip } from "@/components/ui/StatusChip";
import { keepValues } from "@/lib/forms";
import { saveTaskTemplate, setTaskTemplateActive, type ActionResult } from "./actions";

export type TaskTemplateRow = {
  id: string;
  title: string;
  applies_to: "all" | "domestic" | "international";
  days_before: number;
  active: boolean;
};

const APPLIES_LABEL = { all: "All trips", domestic: "Domestic", international: "International" } as const;
const INPUT =
  "rounded-tt-sm border border-tt-line bg-white px-2.5 py-1.5 text-tt-md text-tt-ink focus:border-tt-gold focus:outline-none";
const TH = "border-b border-tt-line px-2.5 py-2 text-left text-tt-caption font-semibold tracking-[0.04em] text-tt-muted";
const TD = "border-b border-tt-line-soft px-2.5 py-2 text-tt-md";

/** One form for add (no row) and edit (row). */
function TemplateForm({ row, onDone }: { row?: TaskTemplateRow; onDone: () => void }) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(async (prev, f) => {
    const next = await saveTaskTemplate(prev, f);
    if (next.ok) onDone();
    return next;
  }, null);
  return (
    <form action={action} onSubmit={keepValues(action)} className="flex flex-wrap items-center gap-2">
      {row && <input type="hidden" name="id" value={row.id} />}
      <input name="title" defaultValue={row?.title} placeholder="Task, e.g. Visa application submitted" aria-label="Task" maxLength={160} className={`${INPUT} min-w-[220px] flex-1`} />
      <select name="applies_to" defaultValue={row?.applies_to ?? "all"} aria-label="Applies to" className={INPUT}>
        {Object.entries(APPLIES_LABEL).map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
      <label className="flex items-center gap-1.5 text-tt-sm text-tt-muted">
        <input name="days_before" type="number" min={0} max={365} defaultValue={row?.days_before ?? 7} aria-label="Days before departure" className={`${INPUT} w-[72px]`} />
        days before
      </label>
      <Button type="submit" size="sm" disabled={pending}>
        {pending ? "Saving…" : row ? "Save" : "Add"}
      </Button>
      {row && (
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      )}
      {state && !state.ok && <div role="alert" className="w-full text-tt-caption font-semibold text-tt-red">{state.error}</div>}
    </form>
  );
}

/** Settings → Templates: the tasks "Generate checklist" copies onto a trip. */
export function TaskTemplatesCard({ templates, canEdit }: { templates: TaskTemplateRow[]; canEdit: boolean }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  const sorted = [...templates].sort((a, b) => Number(b.active) - Number(a.active) || b.days_before - a.days_before);

  return (
    <div className="col-span-2 rounded-tt border border-tt-line bg-tt-card">
      <div className="flex items-center justify-between px-4 pt-3.5 pb-2">
        <h3 className="text-tt-h3 font-semibold">Pre-trip task templates</h3>
        {!canEdit && <StatusChip variant="slate">Read-only</StatusChip>}
      </div>
      <p className="px-4 pb-2 text-tt-sm text-tt-muted">
        &ldquo;Generate checklist&rdquo; on a trip copies the active tasks that fit it, due that many days before
        departure. Changes here apply to checklists generated afterwards; existing ones keep their copy.
      </p>
      {error && <div role="alert" className="px-4 pb-2 text-tt-caption font-semibold text-tt-red">{error}</div>}
      <div className="overflow-x-auto">
      <table className="w-full border-collapse">
        <thead>
          <tr>
            <th className={`${TH} pl-4`}>TASK</th>
            <th className={TH}>APPLIES TO</th>
            <th className={`${TH} text-right`}>DAYS BEFORE</th>
            <th className={`${TH} pr-4`}>STATUS</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((t) =>
            editing === t.id ? (
              <tr key={t.id}>
                <td colSpan={4} className={`${TD} px-4`}>
                  <TemplateForm row={t} onDone={() => setEditing(null)} />
                </td>
              </tr>
            ) : (
              <tr key={t.id} className={t.active ? "" : "opacity-60"}>
                <td className={`${TD} pl-4 font-semibold`}>{t.title}</td>
                <td className={TD}>{APPLIES_LABEL[t.applies_to]}</td>
                <td className={`${TD} text-right tabular-nums`}>{t.days_before}</td>
                <td className={`${TD} pr-4 whitespace-nowrap`}>
                  <StatusChip variant={t.active ? "green" : "slate"}>{t.active ? "Active" : "Off"}</StatusChip>
                  {canEdit && (
                    <span className="ml-3 inline-flex gap-3 text-tt-caption font-semibold">
                      <button type="button" className="cursor-pointer text-tt-navy" onClick={() => setEditing(t.id)}>
                        Edit
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        className="cursor-pointer text-tt-muted hover:text-tt-navy"
                        onClick={() =>
                          start(async () => {
                            const r = await setTaskTemplateActive(t.id, !t.active);
                            setError(r.ok ? "" : r.error);
                          })
                        }
                      >
                        {t.active ? "Turn off" : "Turn on"}
                      </button>
                    </span>
                  )}
                </td>
              </tr>
            ),
          )}
        </tbody>
      </table>
      </div>
      {canEdit && (
        <div className="px-4 py-3">
          <TemplateForm key={templates.length} onDone={() => {}} />
        </div>
      )}
    </div>
  );
}
