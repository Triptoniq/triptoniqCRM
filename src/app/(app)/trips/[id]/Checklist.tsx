"use client";

import { useActionState, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/Button";
import { keepValues } from "@/lib/forms";
import { formatDate, todayIST } from "../../bookings/format";
import { FIELD_INPUT } from "../../vendors/VendorForm";
import { taskWhatsAppLink } from "../format";
import { addTask, generateChecklist, removeTask, type ActionState } from "../actions";
import { SaveBar, useTaskDraft } from "../../tasks/TaskDraft";

export type Task = {
  id: string;
  title: string;
  due_date: string | null;
  status: "open" | "done" | "skipped";
  assignee_id: string | null;
  from_template: boolean;
  done_by: string | null;
  whatsapp_text: string | null;
};

export type Staff = { id: string; name: string };
export type Customer = { name: string; phone: string | null };

const SMALL = `${FIELD_INPUT} !py-1 !text-tt-sm`;

/** Pre-trip checklist (047): generate from templates, tick, skip, assign, add one-offs. */
export function Checklist({
  tripId,
  trip,
  customers,
  hasStartDate,
  tasks,
  staff,
  writable,
}: {
  tripId: string;
  trip: { name: string; start_date: string | null };
  customers: Customer[];
  hasStartDate: boolean;
  tasks: Task[];
  staff: Staff[];
  writable: boolean;
}) {
  const [msg, setMsg] = useState<{ text: string; err?: boolean } | null>(null);
  const [busy, startBusy] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);
  const [state, formAction, pending] = useActionState<ActionState, FormData>(async (prev, f) => {
    const next = await addTask(prev, f);
    if (next.ok) formRef.current?.reset();
    return next;
  }, {});
  const draft = useTaskDraft();
  const today = todayIST();
  const names = Object.fromEntries(staff.map((s) => [s.id, s.name]));
  const done = tasks.filter((t) => draft.view(t).status !== "open").length;

  const run = (fn: () => Promise<ActionState & { added?: number }>, ok?: (r: { added?: number }) => string) =>
    startBusy(async () => {
      const r = await fn();
      setMsg(r.ok ? (ok ? { text: ok(r) } : null) : { text: r.error ?? "Something went wrong.", err: true });
    });

  return (
    <div className="rounded-tt border border-tt-line bg-tt-card p-4">
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <h3 className="text-tt-h3 font-semibold">Pre-trip checklist</h3>
        {tasks.length > 0 && (
          <span className="text-tt-md text-tt-muted tabular-nums">
            {done} of {tasks.length} done
          </span>
        )}
      </div>
      {msg && (
        <div role={msg.err ? "alert" : "status"} className={`mb-2 text-tt-caption font-semibold ${msg.err ? "text-tt-red" : "text-tt-muted"}`}>
          {msg.text}
        </div>
      )}

      {tasks.length === 0 ? (
        <p className="mb-3 text-tt-md text-tt-muted">
          {hasStartDate
            ? "No tasks yet. Generate the standard checklist from the templates in Settings, or add a task by hand."
            : "Set the trip's start date, then generate the checklist — due dates count back from departure."}
        </p>
      ) : (
        <ul className="mb-3">
          {tasks.map((saved) => {
            const { status, assignee_id, dirty } = draft.view(saved);
            const t = { ...saved, status, assignee_id };
            const overdue = t.status === "open" && !!t.due_date && t.due_date < today;
            const lock = busy || draft.saving;
            return (
              <li key={t.id} className={`flex items-start gap-2.5 border-b border-tt-line-soft py-2 last:border-0 ${dirty ? "bg-tt-line-soft/40" : ""}`}>
                <input
                  type="checkbox"
                  className="mt-1 h-4 w-4 shrink-0 accent-tt-navy"
                  checked={t.status === "done"}
                  disabled={!writable || lock || t.status === "skipped"}
                  onChange={(e) => draft.change(saved, { status: e.target.checked ? "done" : "open" })}
                  aria-label={`Mark "${t.title}" ${t.status === "done" ? "not done" : "done"}`}
                />
                <div className="min-w-0 flex-1">
                  <div className={`text-tt-md ${t.status !== "open" ? "text-tt-muted line-through" : "font-semibold"}`}>
                    {t.title}
                    {t.status === "skipped" && <span className="ml-1.5 text-tt-caption no-underline">(skipped)</span>}
                    {dirty && <span className="ml-1.5 inline-block text-tt-caption font-semibold text-tt-muted">· unsaved</span>}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-tt-caption text-tt-muted">
                    <span className={overdue ? "font-semibold text-tt-red" : ""}>
                      {t.due_date ? `Due ${formatDate(t.due_date)}${overdue ? " · overdue" : ""}` : "No due date"}
                    </span>
                    {saved.status === "done" && t.status === "done" && t.done_by && <span>Done by {names[t.done_by] ?? "staff"}</span>}
                    {t.status === "open" && t.whatsapp_text && (
                      <WhatsAppLinks text={t.whatsapp_text} customers={customers} trip={trip} />
                    )}
                    {writable && t.status === "open" ? (
                      <select
                        className={`${SMALL} !w-auto`}
                        value={t.assignee_id ?? ""}
                        disabled={lock}
                        onChange={(e) => draft.change(saved, { assignee_id: e.target.value || null })}
                        aria-label={`Who does "${t.title}"`}
                      >
                        <option value="">Unassigned</option>
                        {staff.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      t.assignee_id && <span>{names[t.assignee_id] ?? "staff"}</span>
                    )}
                  </div>
                </div>
                {writable && (
                  <div className="flex shrink-0 gap-2 text-tt-caption font-semibold">
                    {t.status === "open" && (
                      <button type="button" disabled={lock} onClick={() => draft.change(saved, { status: "skipped" })} className="cursor-pointer text-tt-muted hover:text-tt-navy">
                        Skip
                      </button>
                    )}
                    {t.status === "skipped" && (
                      <button type="button" disabled={lock} onClick={() => draft.change(saved, { status: "open" })} className="cursor-pointer text-tt-muted hover:text-tt-navy">
                        Reopen
                      </button>
                    )}
                    {!t.from_template && (
                      <button type="button" disabled={lock} onClick={() => run(() => removeTask(tripId, t.id))} className="cursor-pointer text-tt-red" aria-label={`Remove "${t.title}"`}>
                        Remove
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {writable && <SaveBar draft={draft} />}

      {writable && (
        <>
          {hasStartDate && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="mb-3"
              disabled={busy}
              onClick={() =>
                run(
                  () => generateChecklist(tripId),
                  (r) => (r.added ? `Added ${r.added} task${r.added === 1 ? "" : "s"} from the templates.` : "Already up to date with the templates."),
                )
              }
            >
              {tasks.some((t) => t.from_template) ? "Add new template tasks" : "Generate checklist"}
            </Button>
          )}
          <form ref={formRef} action={formAction} onSubmit={keepValues(formAction)} className="flex flex-wrap gap-2 border-t border-tt-line-soft pt-3">
            <input type="hidden" name="trip_id" value={tripId} />
            <input name="title" placeholder="Add a task, e.g. Book airport transfer" aria-label="Task" maxLength={160} className={`${FIELD_INPUT} min-w-[200px] flex-1`} />
            <input name="due_date" type="date" aria-label="Due date" className={`${FIELD_INPUT} !w-auto`} />
            <Button type="submit" variant="ghost" disabled={pending}>
              {pending ? "Adding…" : "Add"}
            </Button>
          </form>
          {state.error && <div role="alert" className="mt-2 text-tt-caption font-semibold text-tt-red">{state.error}</div>}
        </>
      )}
    </div>
  );
}

/** One wa.me link per customer on the trip; a list when there are several. */
function WhatsAppLinks({ text, customers, trip }: { text: string; customers: Customer[]; trip: { name: string; start_date: string | null } }) {
  const LINK = "font-semibold !text-tt-green hover:underline";
  if (customers.length <= 1)
    return (
      <a href={taskWhatsAppLink(text, customers[0] ?? { name: null, phone: null }, trip)} target="_blank" rel="noopener noreferrer" className={LINK}>
        Send on WhatsApp{customers[0] ? ` to ${customers[0].name.split(/\s+/)[0]}` : ""}
      </a>
    );
  return (
    <details className="inline-block">
      <summary className={`cursor-pointer ${LINK}`}>Send on WhatsApp ({customers.length})</summary>
      <ul className="mt-1 flex flex-col gap-0.5">
        {customers.map((c, i) => (
          <li key={i}>
            <a href={taskWhatsAppLink(text, c, trip)} target="_blank" rel="noopener noreferrer" className={LINK}>
              {c.name}
            </a>
          </li>
        ))}
      </ul>
    </details>
  );
}
