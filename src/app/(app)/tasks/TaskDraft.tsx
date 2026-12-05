"use client";

import { useEffect, useState, useTransition } from "react";
import { Button } from "@/components/ui/Button";
import { markClean, markDirty } from "@/components/shell/UnsavedGuard";
import { saveTasks, type TaskChange } from "../trips/actions";

type Status = NonNullable<TaskChange["status"]>;
type Saved = { id: string; status: Status; assignee_id: string | null };

/** Unsaved task edits, shared by the Tasks board and the trip checklist.
 *  Edits that return a task to its saved value drop out of the draft. */
export function useTaskDraft() {
  const [draft, setDraft] = useState<Record<string, TaskChange>>({});
  const [saving, start] = useTransition();
  const [error, setError] = useState("");
  const count = Object.keys(draft).length;
  // "Leave this page?" is the app-wide UnsavedGuard; it can't see button edits
  // or a button save, so the draft drives it.
  useEffect(() => (count ? markDirty() : markClean()), [count]);

  const change = (t: Saved, patch: Omit<TaskChange, "id">) =>
    setDraft((d) => {
      const next: TaskChange = { ...d[t.id], ...patch, id: t.id };
      if (next.status === t.status) delete next.status;
      if (next.assignee_id !== undefined && (next.assignee_id || null) === t.assignee_id) delete next.assignee_id;
      const rest = { ...d };
      if (next.status === undefined && next.assignee_id === undefined) delete rest[t.id];
      else rest[t.id] = next;
      return rest;
    });

  /** The value to show: the draft's if edited, else the saved one. */
  const view = (t: Saved) => ({
    status: draft[t.id]?.status ?? t.status,
    assignee_id: draft[t.id]?.assignee_id !== undefined ? draft[t.id].assignee_id || null : t.assignee_id,
    dirty: t.id in draft,
  });

  const save = () =>
    start(async () => {
      const r = await saveTasks(Object.values(draft));
      if (r.ok) setDraft({});
      setError(r.ok ? "" : (r.error ?? "Couldn't save — refresh and try again."));
    });
  const discard = () => {
    setDraft({});
    setError("");
  };

  return { change, view, count, saving, error, save, discard };
}

export function SaveBar({ draft }: { draft: ReturnType<typeof useTaskDraft> }) {
  if (!draft.count && !draft.error) return null;
  return (
    <div className="sticky bottom-3 z-10 mt-3 flex flex-wrap items-center gap-3 rounded-tt border border-tt-line bg-white px-3 py-2 shadow-md">
      {draft.count > 0 && (
        <span className="text-tt-md font-semibold">
          {draft.count} unsaved change{draft.count === 1 ? "" : "s"}
        </span>
      )}
      {draft.error && <span role="alert" className="text-tt-caption font-semibold text-tt-red">{draft.error}</span>}
      {draft.count > 0 && (
        <span className="ml-auto flex gap-2">
          <Button type="button" variant="ghost" size="sm" disabled={draft.saving} onClick={draft.discard}>
            Discard
          </Button>
          <Button type="button" size="sm" disabled={draft.saving} onClick={draft.save}>
            {draft.saving ? "Saving…" : `Save ${draft.count} change${draft.count === 1 ? "" : "s"}`}
          </Button>
        </span>
      )}
    </div>
  );
}
