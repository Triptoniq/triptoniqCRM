"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { QTY_HINT, UNIT_LABEL, rateCardLine, validOn, type RateCard } from "@/lib/rate-cards";

/** Pick a vendor rate valid on `day`, enter a quantity, get a cost line. */
export function RateCardPicker({
  cards,
  day,
  onAdd,
  onClose,
}: {
  cards: RateCard[];
  day: string; // YYYY-MM-DD: trip start, else today
  onAdd: (line: ReturnType<typeof rateCardLine>) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<RateCard | null>(null);
  const [qty, setQty] = useState("1");
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    searchRef.current?.focus();
  }, []);

  const needle = q.trim().toLowerCase();
  const shown = cards.filter(
    (c) => validOn(c, day) && (!needle || `${c.vendor_name} ${c.item}`.toLowerCase().includes(needle)),
  );

  return (
    <div
      className="fixed inset-0 z-100 flex items-center justify-center bg-[rgba(18,32,58,0.45)] p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
    >
      <div role="dialog" aria-modal="true" aria-labelledby="rc-title" className="max-h-full w-full overflow-y-auto max-w-[560px] rounded-tt bg-white p-5 shadow-tt-modal">
        <h2 id="rc-title" className="mb-1 text-[17px] font-semibold">Add from rate card</h2>
        <p className="mb-3 text-tt-md text-tt-muted">Rates valid on {day}. Add more on a vendor&apos;s page.</p>
        <input data-guard-ignore
          ref={searchRef}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search vendor or item…"
          aria-label="Search rate cards"
          className="mb-2 w-full rounded-tt-sm border border-tt-line px-3 py-2 text-tt-md focus:border-tt-gold focus:outline-none"
        />
        <ul className="mb-3 max-h-[280px] overflow-y-auto rounded-tt-sm border border-tt-line-soft">
          {shown.length === 0 ? (
            <li className="p-3 text-tt-md text-tt-muted">No rates match for this date.</li>
          ) : (
            shown.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => setPicked(c)}
                  aria-pressed={picked?.id === c.id}
                  className={`flex w-full cursor-pointer items-baseline justify-between gap-3 border-b border-tt-line-soft px-3 py-2 text-left text-tt-md last:border-b-0 ${
                    picked?.id === c.id ? "bg-tt-gold-soft" : "hover:bg-tt-cream"
                  }`}
                >
                  <span>
                    <b>{c.vendor_name}</b> — {c.item}
                  </span>
                  <span className="whitespace-nowrap tabular-nums">
                    ₹{c.rate.toLocaleString("en-IN")} <span className="text-tt-muted">{UNIT_LABEL[c.unit]}</span>
                  </span>
                </button>
              </li>
            ))
          )}
        </ul>
        {picked && (
          <div className="mb-1 flex items-center gap-2 text-tt-md">
            <label htmlFor="rc-qty" className="font-semibold">Quantity</label>
            <input
              id="rc-qty"
              inputMode="decimal"
              value={qty}
              onChange={(e) => setQty(e.target.value.replace(/[^\d.]/g, "").slice(0, 6))}
              className="w-[80px] rounded-tt-sm border border-tt-line px-2.5 py-1.5 text-right tabular-nums focus:border-tt-gold focus:outline-none"
            />
            <span className="text-tt-muted">{QTY_HINT[picked.unit]}</span>
          </div>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            disabled={!picked || !(Number(qty) > 0)}
            onClick={() => picked && onAdd(rateCardLine(picked, Number(qty)))}
          >
            Add line
          </Button>
        </div>
      </div>
    </div>
  );
}
