"use client";

import { useActionState, useRef } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { keepValues } from "@/lib/forms";
import { formatDate } from "../bookings/format";
import { addTask, type ActionState } from "../trips/actions";
import { FIELD_INPUT } from "../vendors/VendorForm";
import { SaveBar, useTaskDraft } from "./TaskDraft";

export type BoardTask = {
  id: string;
  title: string;
  due_date: string | null;
  assignee_id: string | null;
  trip_id: string | null;
  trip: { name: string; start_date: string | null } | null;
  enquiry_id: string | null;
  lead: { name: string } | null;
};

const TH =
  "border-b border-tt-line px-2.5 py-2 text-left text-tt-caption font-semibold tracking-[0.04em] whitespace-nowrap text-tt-muted";
const TD = "border-b border-tt-line-soft p-2.5 text-tt-md";

type Staff = { id: string; name: string };

/** A one-off task: on a live trip, on a lead (enquiryId, from the lead page), or a plain to-do. */
export function AddTaskForm({
  trips = [],
  staff,
  meId,
  enquiryId,
}: {
  trips?: { id: string; name: string; start_date: string | null }[];
  staff: Staff[];
  meId: string;
  enquiryId?: string;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const [state, formAction, pending] = useActionState<ActionState, FormData>(async (prev, f) => {
    const next = await addTask(prev, f);
    if (next.ok) formRef.current?.reset();
    return next;
  }, {});
  return (
    <form
      ref={formRef}
      action={formAction}
      onSubmit={keepValues(formAction)}
      className="mb-3.5 flex flex-wrap items-center gap-2 rounded-tt border border-tt-line bg-tt-card p-3"
    >
      {enquiryId && <input type="hidden" name="enquiry_id" value={enquiryId} />}
      <input
        name="title"
        required
        placeholder={enquiryId ? "Add a task, e.g. Call back with Bali quote" : "Add a task, e.g. Call Mr Sharma"}
        aria-label="Task"
        maxLength={160}
        className={`${FIELD_INPUT} min-w-[200px] flex-1`}
      />
      {!enquiryId && trips.length > 0 && (
        <select name="trip_id" defaultValue="" aria-label="Trip" className={`${FIELD_INPUT} !w-auto max-w-full`}>
          <option value="">No trip</option>
          {trips.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
              {t.start_date ? ` · ${formatDate(t.start_date)}` : ""}
            </option>
          ))}
        </select>
      )}
      <select name="assignee_id" defaultValue={meId} aria-label="Assign to" className={`${FIELD_INPUT} !w-auto max-w-full`}>
        <option value="">Unassigned</option>
        {staff.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      <input name="due_date" type="date" aria-label="Due date" className={`${FIELD_INPUT} !w-auto`} />
      <Button type="submit" disabled={pending}>
        {pending ? "Adding…" : "+ Add task"}
      </Button>
      {state.error && <span role="alert" className="text-tt-caption font-semibold text-tt-red">{state.error}</span>}
      {state.ok && !pending && <span role="status" className="text-tt-caption font-semibold text-tt-muted">Task added.</span>}
    </form>
  );
}

/** Open tasks table: assign, Done / Skip mark rows, one Save writes them all. */
export function TaskBoard({
  tasks,
  names,
  staff,
  today,
}: {
  tasks: BoardTask[];
  names: Record<string, string>;
  staff: Staff[];
  today: string;
}) {
  const draft = useTaskDraft();
  return (
    <>
      <div className="overflow-x-auto rounded-tt border border-tt-line bg-tt-card px-4 pt-1.5 pb-3.5">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className={TH}>DUE</th>
              <th className={TH}>TASK</th>
              <th className={TH}>FOR</th>
              <th className={TH}>WHO</th>
              <th className={TH} />
            </tr>
          </thead>
          <tbody>
            {tasks.map((t) => {
              const saved = { id: t.id, status: "open" as const, assignee_id: t.assignee_id };
              const { status, assignee_id } = draft.view(saved);
              const overdue = !!t.due_date && t.due_date < today;
              return (
                <tr key={t.id} className={status !== "open" ? "bg-tt-line-soft/40" : ""}>
                  <td className={`${TD} whitespace-nowrap ${overdue ? "font-semibold text-tt-red" : ""}`}>
                    {t.due_date ? formatDate(t.due_date) : "—"}
                    {overdue && <span className="block text-tt-caption">overdue</span>}
                  </td>
                  <td className={`${TD} font-semibold ${status !== "open" ? "text-tt-muted line-through" : ""}`}>{t.title}</td>
                  <td className={TD}>
                    {t.trip_id ? (
                      <>
                        <Link href={`/trips/${t.trip_id}`} className="text-tt-navy hover:underline">
                          {t.trip?.name ?? "Trip"}
                        </Link>
                        {t.trip?.start_date && (
                          <span className="block text-tt-caption text-tt-muted">leaves {formatDate(t.trip.start_date)}</span>
                        )}
                      </>
                    ) : t.enquiry_id ? (
                      <Link href={`/leads/${t.enquiry_id}`} className="text-tt-navy hover:underline">
                        {t.lead?.name ?? "Lead"}
                        <span className="block text-tt-caption text-tt-muted">lead</span>
                      </Link>
                    ) : (
                      <span className="text-tt-muted">—</span>
                    )}
                  </td>
                  <td className={TD}>
                    <select
                      className={`${FIELD_INPUT} !w-auto !py-1 !text-tt-sm`}
                      value={assignee_id ?? ""}
                      disabled={draft.saving || status !== "open"}
                      onChange={(e) => draft.change(saved, { assignee_id: e.target.value || null })}
                      aria-label={`Who does "${t.title}"`}
                    >
                      <option value="">Unassigned</option>
                      {/* someone who has since been deactivated still shows */}
                      {t.assignee_id && !staff.some((s) => s.id === t.assignee_id) && (
                        <option value={t.assignee_id}>{names[t.assignee_id] ?? "staff"}</option>
                      )}
                      {staff.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className={`${TD} text-right`}>
                    <span className="inline-flex flex-wrap items-center justify-end gap-3 text-tt-caption font-semibold">
                      {status === "open" ? (
                        <>
                          <button type="button" disabled={draft.saving} onClick={() => draft.change(saved, { status: "done" })} className="cursor-pointer text-tt-navy hover:underline" aria-label={`Mark "${t.title}" done`}>
                            Done
                          </button>
                          <button type="button" disabled={draft.saving} onClick={() => draft.change(saved, { status: "skipped" })} className="cursor-pointer text-tt-muted hover:text-tt-navy" aria-label={`Skip "${t.title}"`}>
                            Skip
                          </button>
                        </>
                      ) : (
                        <>
                          <span className="text-tt-muted">{status === "done" ? "Done" : "Skipped"} · unsaved</span>
                          <button type="button" disabled={draft.saving} onClick={() => draft.change(saved, { status: "open" })} className="cursor-pointer text-tt-navy hover:underline" aria-label={`Undo "${t.title}"`}>
                            Undo
                          </button>
                        </>
                      )}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <SaveBar draft={draft} />
    </>
  );
}
