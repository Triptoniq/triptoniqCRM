"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/Button";
import { StatusChip } from "@/components/ui/StatusChip";
import { ENQUIRY_STATUS_LABEL } from "../../customers/format";
import {
  addLeadUpdate,
  deleteLeadUpdate,
  editLeadUpdate,
  type ActionResult,
  type EnquiryStatus,
} from "../actions";

const LABEL =
  "mb-[5px] block text-tt-caption font-semibold tracking-[0.04em] text-tt-muted uppercase";
const INPUT =
  "w-full rounded-tt-sm border border-tt-line bg-white px-3 py-2 text-tt-md text-tt-ink placeholder:text-tt-muted focus:border-tt-gold focus:shadow-[0_0_0_3px_var(--color-tt-gold-soft)] focus:outline-none";

export type LeadUpdateRow = {
  id: string;
  update_on: string;
  note: string;
  status_after: EnquiryStatus | null;
  follow_up_on: string | null;
  created_by: string;
  created_at: string;
  author: { name: string } | null;
};

const day = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

/** What the customer said, day by day. Adding one can also move the lead and
 *  set the next follow-up; the newest update's follow-up is the live one. */
export function LeadUpdates({
  enquiryId,
  status,
  updates,
  today,
  canWrite,
  meId,
  isAdmin,
}: {
  enquiryId: string;
  status: EnquiryStatus;
  updates: LeadUpdateRow[];
  today: string;
  canWrite: boolean;
  meId: string;
  isAdmin: boolean;
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ updateOn: today, note: "", status: "" as EnquiryStatus | "", followUpOn: "" });
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState({ updateOn: "", note: "", followUpOn: "" });

  const run = (fn: () => Promise<ActionResult>, after?: () => void) =>
    start(async () => {
      setError(null);
      const r = await fn();
      if (r.ok) after?.();
      else setError(r.error);
    });

  return (
    <div>
      {canWrite && (
        <form
          className="mb-4 rounded-tt-sm border border-tt-line-soft bg-tt-cream/40 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => addLeadUpdate(enquiryId, form), () =>
              setForm({ updateOn: today, note: "", status: "", followUpOn: "" }),
            );
          }}
        >
          <div className="mb-3">
            <label className={LABEL} htmlFor="lu-note">What did the customer say?</label>
            <textarea
              id="lu-note"
              rows={3}
              maxLength={2000}
              className={INPUT}
              placeholder="e.g. Called — interested in Bali for 4 in December, wants a quote under ₹2L. Call back Friday."
              value={form.note}
              onChange={(e) => setForm({ ...form, note: e.target.value })}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className={LABEL} htmlFor="lu-date">Date</label>
              <input
                id="lu-date"
                type="date"
                max={today}
                className={INPUT}
                value={form.updateOn}
                onChange={(e) => setForm({ ...form, updateOn: e.target.value })}
              />
            </div>
            <div>
              <label className={LABEL} htmlFor="lu-status">Move lead to</label>
              <select
                id="lu-status"
                className={INPUT}
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as EnquiryStatus | "" })}
              >
                <option value="">Keep as {ENQUIRY_STATUS_LABEL[status]}</option>
                {(Object.keys(ENQUIRY_STATUS_LABEL) as EnquiryStatus[])
                  .filter((s) => s !== status)
                  .map((s) => (
                    <option key={s} value={s}>
                      {ENQUIRY_STATUS_LABEL[s]}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className={LABEL} htmlFor="lu-follow">
                Next follow-up <span className="font-medium normal-case">(optional)</span>
              </label>
              <input
                id="lu-follow"
                type="date"
                min={form.updateOn}
                className={INPUT}
                value={form.followUpOn}
                onChange={(e) => setForm({ ...form, followUpOn: e.target.value })}
              />
            </div>
          </div>
          {form.status === "lost" && (
            <p className="mt-2 text-tt-caption text-tt-muted">The note is saved as the lost reason.</p>
          )}
          {error && !editing && (
            <div className="mt-2 text-tt-caption font-semibold text-tt-red">{error}</div>
          )}
          <div className="mt-3 flex justify-end">
            <Button type="submit" disabled={pending || !form.note.trim()}>
              {pending && !editing ? "Saving…" : "Save update"}
            </Button>
          </div>
        </form>
      )}

      {!updates.length ? (
        <p className="text-tt-md text-tt-muted">No updates yet.</p>
      ) : (
        <ol className="space-y-3">
          {updates.map((u, i) => {
            const mine = isAdmin || u.created_by === meId;
            const live = i === 0 && u.follow_up_on;
            if (editing === u.id)
              return (
                <li key={u.id} className="rounded-tt-sm border border-tt-gold p-3">
                  <textarea
                    rows={3}
                    maxLength={2000}
                    aria-label="Update text"
                    className={INPUT}
                    value={draft.note}
                    onChange={(e) => setDraft({ ...draft, note: e.target.value })}
                  />
                  <div className="mt-2 grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className={LABEL} htmlFor={`ed-date-${u.id}`}>Date</label>
                      <input
                        id={`ed-date-${u.id}`}
                        type="date"
                        max={today}
                        className={INPUT}
                        value={draft.updateOn}
                        onChange={(e) => setDraft({ ...draft, updateOn: e.target.value })}
                      />
                    </div>
                    <div>
                      <label className={LABEL} htmlFor={`ed-follow-${u.id}`}>Next follow-up</label>
                      <input
                        id={`ed-follow-${u.id}`}
                        type="date"
                        min={draft.updateOn}
                        className={INPUT}
                        value={draft.followUpOn}
                        onChange={(e) => setDraft({ ...draft, followUpOn: e.target.value })}
                      />
                    </div>
                  </div>
                  {error && <div className="mt-2 text-tt-caption font-semibold text-tt-red">{error}</div>}
                  <div className="mt-3 flex justify-end gap-2">
                    <Button variant="ghost" size="sm" type="button" onClick={() => { setEditing(null); setError(null); }}>
                      Cancel
                    </Button>
                    <Button
                      size="sm"
                      disabled={pending || !draft.note.trim()}
                      onClick={() => run(() => editLeadUpdate(u.id, draft), () => setEditing(null))}
                    >
                      {pending ? "Saving…" : "Save"}
                    </Button>
                  </div>
                </li>
              );
            return (
              <li key={u.id} className="border-b border-tt-line-soft pb-3 last:border-0">
                <div className="flex flex-wrap items-center gap-2 text-tt-sm">
                  <span className="font-semibold">{day(u.update_on)}</span>
                  <span className="text-tt-muted">· {u.author?.name ?? "—"}</span>
                  {u.status_after && <StatusChip status={ENQUIRY_STATUS_LABEL[u.status_after]} />}
                  {mine && (
                    <span className="ml-auto flex gap-1.5">
                      <Button
                        variant="ghost"
                        size="sm"
                        type="button"
                        onClick={() => {
                          setError(null);
                          setEditing(u.id);
                          setDraft({ updateOn: u.update_on, note: u.note, followUpOn: u.follow_up_on ?? "" });
                        }}
                      >
                        Edit
                      </Button>
                      <Button
                        variant="ghost-danger"
                        size="sm"
                        type="button"
                        disabled={pending}
                        onClick={() => {
                          if (window.confirm("Delete this update?")) run(() => deleteLeadUpdate(u.id));
                        }}
                      >
                        Delete
                      </Button>
                    </span>
                  )}
                </div>
                <p className="mt-1 whitespace-pre-wrap text-tt-md">{u.note}</p>
                {u.follow_up_on && (
                  <p
                    className={`mt-1 text-tt-sm ${
                      live && u.follow_up_on <= today ? "font-semibold text-tt-red" : "text-tt-muted"
                    }`}
                  >
                    Follow up {live ? "" : "was "}on {day(u.follow_up_on)}
                  </p>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
