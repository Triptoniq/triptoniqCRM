"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { createProposal } from "../actions";
import { formatMoney } from "../format";

export type EnquiryOption = {
  id: string;
  label: string;
  memberName: string | null;
  destination: string | null;
};

export type ScenarioOption = {
  id: string;
  enquiryId: string | null;
  label: string;
  perPax: number | null;
  pax: number | null;
  total: number | null;
};

const FIELD_LABEL =
  "mb-[5px] block text-tt-caption font-semibold tracking-[0.04em] text-tt-muted uppercase";
const FIELD_INPUT =
  "w-full rounded-tt-sm border border-tt-line bg-white px-3 py-2 text-tt-md text-tt-ink placeholder:text-tt-muted focus:border-tt-gold focus:shadow-[0_0_0_3px_var(--color-tt-gold-soft)] focus:outline-none";

export function NewProposalForm({
  enquiries,
  scenarios,
  initialScenarioId,
  initialEnquiryId,
}: {
  enquiries: EnquiryOption[];
  scenarios: ScenarioOption[];
  initialScenarioId?: string;
  initialEnquiryId?: string;
}) {
  const router = useRouter();
  const initial = scenarios.find((s) => s.id === initialScenarioId);
  const startEnquiry = initial?.enquiryId ?? initialEnquiryId;
  const [enquiryId, setEnquiryId] = useState(
    startEnquiry && enquiries.some((e) => e.id === startEnquiry)
      ? startEnquiry
      : "",
  );
  const [scenarioId, setScenarioId] = useState(initial?.id ?? "");
  const [title, setTitle] = useState("");
  const [destination, setDestination] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  const enquiry = enquiries.find((e) => e.id === enquiryId) ?? null;
  // scenarios linked to the picked enquiry first, then unlinked ones
  const scenarioChoices = enquiryId
    ? [
        ...scenarios.filter((s) => s.enquiryId === enquiryId),
        ...scenarios.filter((s) => s.enquiryId !== enquiryId),
      ]
    : scenarios;
  const scenario = scenarios.find((s) => s.id === scenarioId) ?? null;

  const submit = async () => {
    if (!enquiryId) {
      setError("Pick the enquiry this proposal answers.");
      return;
    }
    setPending(true);
    setError("");
    const res = await createProposal({
      enquiryId,
      scenarioId: scenarioId || null,
      title,
      destination: destination || (enquiry?.destination ?? ""),
    });
    if (res.ok) {
      router.push(`/proposals/${res.id}`);
    } else {
      setPending(false);
      setError(res.error);
    }
  };

  return (
    <div className="max-w-[560px] rounded-tt border border-tt-line bg-tt-card p-4">
      <div className="mb-3.5">
        <label className={FIELD_LABEL} htmlFor="np-enquiry">
          Enquiry
        </label>
        <select
          id="np-enquiry"
          className={FIELD_INPUT}
          value={enquiryId}
          onChange={(e) => setEnquiryId(e.target.value)}
        >
          <option value="">Pick an enquiry…</option>
          {enquiries.map((e) => (
            <option key={e.id} value={e.id}>
              {e.label}
              {e.memberName ? ` — ${e.memberName}` : " — no member yet"}
            </option>
          ))}
        </select>
        {enquiry && (
          <div className="mt-1 text-tt-caption text-tt-muted">
            {enquiry.memberName ? (
              <>
                Member: <b>{enquiry.memberName}</b>
              </>
            ) : (
              <span className="font-semibold text-tt-amber">
                No member linked yet — a member is required before this proposal
                can be sent.
              </span>
            )}
          </div>
        )}
      </div>

      <div className="mb-3.5">
        <label className={FIELD_LABEL} htmlFor="np-scenario">
          Calculator scenario{" "}
          <span className="font-medium normal-case">
            (optional — seeds pricing)
          </span>
        </label>
        <select
          id="np-scenario"
          className={FIELD_INPUT}
          value={scenarioId}
          onChange={(e) => setScenarioId(e.target.value)}
        >
          <option value="">Start without pricing</option>
          {scenarioChoices.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label} — {formatMoney(s.total)}
              {s.enquiryId === enquiryId && enquiryId ? " (this enquiry)" : ""}
            </option>
          ))}
        </select>
        {scenario && (
          <div className="mt-1 text-tt-caption text-tt-muted">
            Seeds {formatMoney(scenario.perPax)} per pax × {scenario.pax ?? "—"}{" "}
            pax = <b>{formatMoney(scenario.total)}</b> + frozen pricing
            snapshot.
          </div>
        )}
      </div>

      <div className="mb-3.5">
        <label className={FIELD_LABEL} htmlFor="np-title">
          Trip title
        </label>
        <input
          id="np-title"
          className={FIELD_INPUT}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="e.g. Dubai 5N/6D Family FIT"
          maxLength={200}
        />
      </div>

      <div className="mb-3.5">
        <label className={FIELD_LABEL} htmlFor="np-destination">
          Destination
        </label>
        <input
          id="np-destination"
          className={FIELD_INPUT}
          value={destination}
          onChange={(e) => setDestination(e.target.value)}
          placeholder={enquiry?.destination ?? "e.g. Dubai, UAE"}
          maxLength={300}
        />
      </div>

      {error && (
        <div className="mb-2 text-tt-caption font-semibold text-tt-red">
          {error}
        </div>
      )}
      <div className="mt-[18px] flex justify-end gap-2">
        <Button
          variant="ghost"
          type="button"
          onClick={() => router.push("/proposals")}
        >
          Cancel
        </Button>
        <Button variant="gold" onClick={() => void submit()} disabled={pending}>
          {pending ? "Creating…" : "Create draft"}
        </Button>
      </div>
    </div>
  );
}
