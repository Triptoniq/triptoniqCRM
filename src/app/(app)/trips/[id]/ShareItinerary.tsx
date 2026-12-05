"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { formatDate } from "../../bookings/format";
import { shareItinerary, stopSharingItinerary } from "../actions";

/** Public itinerary link (043). The raw link exists only in this component's state. */
export function ShareItinerary({
  tripId,
  tripName,
  live,
  writable,
}: {
  tripId: string;
  tripName: string;
  live: { views: number; expires_at: string } | null;
  writable: boolean;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  const make = async () => {
    setBusy(true);
    setError("");
    const r = await shareItinerary(tripId);
    setBusy(false);
    if (r.ok && r.url) setUrl(r.url);
    else setError(r.error ?? "");
  };
  const stop = async () => {
    setBusy(true);
    const r = await stopSharingItinerary(tripId);
    setBusy(false);
    if (r.ok) setUrl(null);
    else setError(r.error ?? "");
  };
  const copy = async () => {
    if (!url) return;
    await navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="rounded-tt border border-tt-line bg-tt-card p-4">
      <h3 className="mb-2 text-tt-h3 font-semibold">Share with the customer</h3>
      {url ? (
        <>
          <p className="mb-2 text-[12.5px] text-tt-muted">
            Copy it now — for safety only a fingerprint is stored, so this link can&apos;t be shown again. It
            works for 60 days.
          </p>
          <input readOnly value={url} aria-label="Itinerary link" onFocus={(e) => e.currentTarget.select()} className="mb-2 w-full rounded-tt-sm border border-tt-line bg-tt-cream px-2.5 py-1.5 text-tt-sm" />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => void copy()}>{copied ? "Copied ✓" : "Copy link"}</Button>
            <a
              href={`https://wa.me/?text=${encodeURIComponent(`Your itinerary for ${tripName}: ${url}`)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-tt-sm border border-tt-line bg-white px-3 py-1.5 text-tt-sm font-semibold !text-tt-navy no-underline"
            >
              Send on WhatsApp
            </a>
          </div>
        </>
      ) : live ? (
        <p className="mb-2 text-tt-md text-tt-muted">
          A link is live: viewed {live.views} time{live.views === 1 ? "" : "s"}, expires {formatDate(live.expires_at)}.
        </p>
      ) : (
        <p className="mb-2 text-tt-md text-tt-muted">
          A read-only, phone-friendly day-by-day plan. No prices, travellers or passports are shown.
        </p>
      )}
      {error && <div role="alert" className="mb-2 text-tt-caption font-semibold text-tt-red">{error}</div>}
      {writable && !url && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="ghost" onClick={() => void make()} disabled={busy}>
            {live ? "New link (old one stops working)" : "Create link"}
          </Button>
          {live && (
            <Button size="sm" variant="ghost-danger" onClick={() => void stop()} disabled={busy}>
              Turn off
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
