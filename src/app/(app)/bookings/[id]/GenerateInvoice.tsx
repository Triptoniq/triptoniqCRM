"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { generateInvoice, type InvoiceShape } from "../../invoices/actions";

/** Tours pick domestic / international (pre-filled from the calculator's trip
 *  type); flights are always the air service-fee shape. */
export function GenerateInvoice({
  bookingId,
  type,
  defaultShape,
}: {
  bookingId: string;
  type: "tour" | "flight";
  defaultShape: InvoiceShape;
}) {
  const router = useRouter();
  const [shape, setShape] = useState<InvoiceShape>(defaultShape);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  const run = () =>
    startTransition(async () => {
      setError("");
      const res = await generateInvoice(bookingId, shape);
      if (res.ok) router.push("/invoices");
      else setError(res.error);
    });

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex items-center gap-2">
        {type === "tour" && (
          <select
            value={shape}
            onChange={(e) => setShape(e.target.value as InvoiceShape)}
            aria-label="Invoice type"
            className="rounded-tt-sm border border-tt-line bg-white px-3 py-2 text-tt-md text-tt-ink focus:border-tt-gold focus:outline-none"
          >
            <option value="domestic_tour">Domestic tour</option>
            <option value="international_tour">International tour (TCS)</option>
          </select>
        )}
        <Button variant="ghost" onClick={run} disabled={pending}>
          {pending ? "Generating…" : "Generate invoice"}
        </Button>
      </div>
      {error && (
        <div role="alert" className="text-tt-caption font-semibold text-tt-red">
          {error}
        </div>
      )}
    </div>
  );
}
