"use client";

import { useState, useTransition } from "react";
import { setTaskStatus } from "../trips/actions";

/** Done / Skip from the task board (same action as the trip checklist). */
export function TaskActions({ tripId, id, title }: { tripId: string; id: string; title: string }) {
  const [busy, start] = useTransition();
  const [error, setError] = useState("");
  const act = (status: "done" | "skipped") =>
    start(async () => {
      const r = await setTaskStatus(tripId, id, status);
      setError(r.ok ? "" : (r.error ?? "Couldn't save — refresh and try again."));
    });
  return (
    <span className="inline-flex flex-wrap items-center gap-3 text-tt-caption font-semibold">
      <button type="button" disabled={busy} onClick={() => act("done")} className="cursor-pointer text-tt-navy hover:underline" aria-label={`Mark "${title}" done`}>
        Done
      </button>
      <button type="button" disabled={busy} onClick={() => act("skipped")} className="cursor-pointer text-tt-muted hover:text-tt-navy" aria-label={`Skip "${title}"`}>
        Skip
      </button>
      {error && <span role="alert" className="text-tt-red">{error}</span>}
    </span>
  );
}
