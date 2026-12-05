"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { markClean } from "@/components/shell/UnsavedGuard";
import { Card } from "@/components/ui/Card";
import { StatusChip } from "@/components/ui/StatusChip";
import { LinkModal } from "../LinkModal";
import { saveDraft, sendProposal, type IssueLinksResult } from "../actions";
import { formatMoney } from "../format";

export type BuilderProposal = {
  id: string;
  proposal_no: string;
  title: string;
  destination: string | null;
  valid_until: string | null;
  per_pax_price: number | null;
  pax: number | null;
  member_id: string | null;
  member_name: string | null;
  enquiry_no: string | null;
  enquiry_name: string | null;
  scenario_no: string | null;
};

export type BuilderItem = {
  description: string;
  quantity: number;
  unitPrice: number | null;
};

export type MemberOption = { id: string; member_no: string; name: string };

const FIELD_LABEL =
  "mb-[5px] block text-tt-caption font-semibold tracking-[0.04em] text-tt-muted uppercase";
const FIELD_INPUT =
  "w-full rounded-tt-sm border border-tt-line bg-white px-3 py-2 text-tt-md text-tt-ink placeholder:text-tt-muted focus:border-tt-gold focus:shadow-[0_0_0_3px_var(--color-tt-gold-soft)] focus:outline-none";

function itemAmount(it: BuilderItem): number {
  return it.unitPrice === null || !Number.isFinite(it.quantity)
    ? 0
    : Math.round(it.quantity * it.unitPrice * 100) / 100;
}

export function Builder({
  proposal,
  initialItems,
  members,
}: {
  proposal: BuilderProposal;
  initialItems: BuilderItem[];
  members: MemberOption[];
}) {
  const router = useRouter();
  const [title, setTitle] = useState(proposal.title);
  const [destination, setDestination] = useState(proposal.destination ?? "");
  const [validUntil, setValidUntil] = useState(proposal.valid_until ?? "");
  const [perPax, setPerPax] = useState(
    proposal.per_pax_price === null ? "" : String(proposal.per_pax_price),
  );
  const [pax, setPax] = useState(proposal.pax === null ? "" : String(proposal.pax));
  const [memberId, setMemberId] = useState(proposal.member_id ?? "");
  const [items, setItems] = useState<BuilderItem[]>(initialItems);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState<"" | "save" | "send">("");
  const [modal, setModal] = useState<Extract<IssueLinksResult, { ok: true }> | null>(null);

  const perPaxNum = perPax.trim() === "" ? null : Number(perPax);
  const paxNum = pax.trim() === "" ? null : parseInt(pax, 10);
  const total =
    perPaxNum !== null && paxNum !== null && Number.isFinite(perPaxNum) && paxNum > 0
      ? perPaxNum * paxNum
      : null;
  const itemsTotal = items.reduce((s, it) => s + itemAmount(it), 0);

  const patchItem = (i: number, patch: Partial<BuilderItem>) =>
    setItems((prev) => prev.map((it, j) => (j === i ? { ...it, ...patch } : it)));
  const move = (i: number, dir: -1 | 1) =>
    setItems((prev) => {
      const j = i + dir;
      if (j < 0 || j >= prev.length) return prev;
      const next = [...prev];
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });

  const doSave = async (): Promise<boolean> => {
    setError("");
    setSaved(false);
    // Cleared quantity stays invalid (NaN), never silently 0 — block here
    // with the inline message already showing next to the field.
    if (items.some((it) => !Number.isFinite(it.quantity))) {
      setError("Every line item needs a quantity (1–9,999).");
      return false;
    }
    const res = await saveDraft(
      proposal.id,
      {
        title,
        destination,
        validUntil: validUntil || null,
        perPax: perPaxNum,
        pax: paxNum,
        ...(proposal.member_id === null ? { memberId: memberId || null } : {}),
      },
      items,
    );
    if (!res.ok) setError(res.error);
    else markClean(); // values stay on screen after a save
    return res.ok;
  };

  const onSave = async () => {
    setBusy("save");
    const ok = await doSave();
    setBusy("");
    if (ok) {
      setSaved(true);
      setTimeout(() => setSaved(false), 2200);
      router.refresh();
    }
  };

  const onSend = async () => {
    setBusy("send");
    const ok = await doSave();
    if (!ok) {
      setBusy("");
      return;
    }
    const res = await sendProposal(proposal.id);
    setBusy("");
    if (res.ok) setModal(res);
    else setError(res.error);
  };

  return (
    <>
      <div className="mb-1.5 text-tt-sm text-tt-muted">
        <Link
          href="/proposals"
          className="font-semibold !text-tt-muted no-underline hover:!text-tt-navy hover:underline"
        >
          ← Proposals
        </Link>{" "}
        / {proposal.proposal_no}
      </div>
      <div className="mb-[18px] flex items-center justify-between">
        <div>
          <h1 className="text-tt-h1 font-semibold">
            {title || "Untitled proposal"}{" "}
            <span className="ml-1.5 align-[3px]">
              <StatusChip status="Draft" />
            </span>
          </h1>
          <p className="mt-[2px] text-tt-md text-tt-muted">
            {proposal.proposal_no}
            {proposal.member_name ? ` · ${proposal.member_name}` : ""}
            {proposal.enquiry_no ? ` · from lead ${proposal.enquiry_no}` : ""}
            {proposal.scenario_no
              ? ` · calculator scenario ${proposal.scenario_no}`
              : ""}
          </p>
        </div>
      </div>

      <div className="grid max-w-[1140px] grid-cols-[1fr_340px] items-start gap-4">
        {/* ---- left: editable sections ---- */}
        <div>
          <Card title="Cover" className="mb-3.5">
            <div className="grid grid-cols-2 gap-x-3.5">
              <div className="mb-3.5">
                <label className={FIELD_LABEL}>Customer / lead</label>
                {proposal.member_id ? (
                  <input
                    className={`${FIELD_INPUT} bg-tt-cream`}
                    readOnly
                    value={`${proposal.member_name ?? ""} (${proposal.enquiry_no ?? "—"})`}
                  />
                ) : (
                  <>
                    <select
                      className={FIELD_INPUT}
                      value={memberId}
                      onChange={(e) => setMemberId(e.target.value)}
                      aria-label="Link a member"
                    >
                      <option value="">
                        No member linked — pick one to enable send
                      </option>
                      {members.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name} · {m.member_no}
                        </option>
                      ))}
                    </select>
                    <div className="mt-1 text-tt-caption font-semibold text-tt-amber">
                      A member is required before this proposal can be sent.
                    </div>
                  </>
                )}
              </div>
              <div className="mb-3.5">
                <label className={FIELD_LABEL} htmlFor="b-dest">
                  Destination
                </label>
                <input
                  id="b-dest"
                  className={FIELD_INPUT}
                  value={destination}
                  onChange={(e) => setDestination(e.target.value)}
                  placeholder="e.g. Dubai, UAE"
                  maxLength={300}
                />
              </div>
            </div>
            <div className="grid grid-cols-[2fr_1fr_1fr] gap-x-3.5">
              <div>
                <label className={FIELD_LABEL} htmlFor="b-title">
                  Trip title
                </label>
                <input
                  id="b-title"
                  className={FIELD_INPUT}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={200}
                />
              </div>
              <div>
                <label className={FIELD_LABEL} htmlFor="b-valid">
                  Valid until
                </label>
                <input
                  id="b-valid"
                  type="date"
                  className={FIELD_INPUT}
                  value={validUntil}
                  onChange={(e) => setValidUntil(e.target.value)}
                />
              </div>
              <div>
                <label className={FIELD_LABEL} htmlFor="b-pax">
                  Pax
                </label>
                <input
                  id="b-pax"
                  type="number"
                  min={1}
                  max={999}
                  className={FIELD_INPUT}
                  value={pax}
                  onChange={(e) => setPax(e.target.value)}
                />
              </div>
            </div>
          </Card>

          <Card title="Line items" className="mb-3.5">
            {items.length === 0 ? (
              <p className="mb-3 text-tt-md text-tt-muted">
                No line items yet — add what the customer sees on the public
                page (hotel, flights, visas…).
              </p>
            ) : (
              <div className="mb-3 overflow-x-auto">
                <div className="grid min-w-[540px] grid-cols-[28px_1fr_76px_110px_110px_58px] items-center gap-1.5 border-b border-tt-line pb-1.5 text-tt-caption font-semibold tracking-[0.04em] text-tt-muted">
                  <span />
                  <span>DESCRIPTION</span>
                  <span className="text-right">QTY</span>
                  <span className="text-right">UNIT PRICE</span>
                  <span className="text-right">AMOUNT</span>
                  <span />
                </div>
                {items.map((it, i) => (
                  <div
                    key={i}
                    className="grid min-w-[540px] grid-cols-[28px_1fr_76px_110px_110px_58px] items-center gap-1.5 border-b border-tt-line-soft py-1.5"
                  >
                    <span className="grid h-[22px] w-[22px] place-items-center rounded-full bg-tt-gold-soft text-tt-xs font-bold text-tt-gold-ink">
                      {i + 1}
                    </span>
                    <input
                      className={FIELD_INPUT}
                      value={it.description}
                      onChange={(e) => patchItem(i, { description: e.target.value })}
                      placeholder="e.g. 5N at Rove Dubai Marina — breakfast"
                      aria-label={`Item ${i + 1} description`}
                    />
                    <span>
                      <input
                        className={`${FIELD_INPUT} text-right ${
                          Number.isFinite(it.quantity) ? "" : "border-tt-red"
                        }`}
                        type="number"
                        min={1}
                        max={9999}
                        value={Number.isFinite(it.quantity) ? it.quantity : ""}
                        onChange={(e) =>
                          // empty = invalid (NaN), never coerced to 0
                          patchItem(i, {
                            quantity:
                              e.target.value === ""
                                ? Number.NaN
                                : Number(e.target.value),
                          })
                        }
                        aria-label={`Item ${i + 1} quantity`}
                        aria-invalid={!Number.isFinite(it.quantity)}
                      />
                      {!Number.isFinite(it.quantity) && (
                        <span className="block text-right text-tt-caption font-semibold text-tt-red">
                          Qty required
                        </span>
                      )}
                    </span>
                    <input
                      className={`${FIELD_INPUT} text-right`}
                      type="number"
                      min={0}
                      value={it.unitPrice ?? ""}
                      onChange={(e) =>
                        patchItem(i, {
                          unitPrice:
                            e.target.value === "" ? null : Number(e.target.value),
                        })
                      }
                      aria-label={`Item ${i + 1} unit price`}
                    />
                    <span className="text-right font-mono text-tt-sm">
                      {formatMoney(itemAmount(it))}
                    </span>
                    <span className="flex justify-end gap-0.5">
                      <button
                        title="Move up"
                        aria-label={`Move item ${i + 1} up`}
                        disabled={i === 0}
                        onClick={() => move(i, -1)}
                        className="cursor-pointer px-0.5 text-tt-muted hover:text-tt-navy disabled:opacity-30"
                      >
                        ↑
                      </button>
                      <button
                        title="Move down"
                        aria-label={`Move item ${i + 1} down`}
                        disabled={i === items.length - 1}
                        onClick={() => move(i, 1)}
                        className="cursor-pointer px-0.5 text-tt-muted hover:text-tt-navy disabled:opacity-30"
                      >
                        ↓
                      </button>
                      <button
                        title="Remove item"
                        aria-label={`Remove item ${i + 1}`}
                        onClick={() =>
                          setItems((prev) => prev.filter((_, j) => j !== i))
                        }
                        className="cursor-pointer px-0.5 text-tt-muted hover:text-tt-red"
                      >
                        ✕
                      </button>
                    </span>
                  </div>
                ))}
                <div className="flex justify-between pt-2 text-tt-md">
                  <span className="text-tt-muted">Items total</span>
                  <span className="font-mono font-semibold">
                    {formatMoney(itemsTotal)}
                  </span>
                </div>
              </div>
            )}
            <button
              onClick={() =>
                setItems((prev) => [
                  ...prev,
                  { description: "", quantity: 1, unitPrice: null },
                ])
              }
              className="w-full cursor-pointer rounded-[10px] border border-dashed border-tt-line bg-[#FCFAF4] p-2.5 font-ui text-[12.5px] font-semibold text-tt-muted hover:border-tt-gold hover:text-tt-navy"
            >
              + Add line item
            </button>
          </Card>

          <Card title="Pricing" className="mb-3.5">
            {proposal.scenario_no && (
              <div className="mb-2.5 text-tt-sm text-tt-muted">
                ∑ Pulled from calculator scenario <b>{proposal.scenario_no}</b> —
                editable until sent, frozen after.
              </div>
            )}
            <div className="grid grid-cols-2 gap-x-3.5">
              <div>
                <label className={FIELD_LABEL} htmlFor="b-perpax">
                  Per-pax price (₹)
                </label>
                <input
                  id="b-perpax"
                  type="number"
                  min={0}
                  className={FIELD_INPUT}
                  value={perPax}
                  onChange={(e) => setPerPax(e.target.value)}
                />
              </div>
              <div>
                <label className={FIELD_LABEL}>Group total</label>
                <div className="rounded-tt-sm border border-tt-line bg-tt-cream px-3 py-2 text-right font-mono text-tt-md font-semibold text-tt-navy">
                  {total === null ? "—" : formatMoney(total)}
                </div>
              </div>
            </div>
            <div className="mt-2.5 flex justify-between border-t border-tt-line pt-2.5 text-tt-md">
              <span>
                Per person <b className="font-mono">{formatMoney(perPaxNum)}</b>
              </span>
              <span>
                Group total ({paxNum ?? "—"} pax){" "}
                <b className="font-mono text-[15px]">{formatMoney(total)}</b>
              </span>
            </div>
            <div className="mt-2.5 rounded-[10px] border border-[#E5D9AE] bg-tt-gold-soft px-3.5 py-2.5 text-[12.5px] text-[#6B5610]">
              Pricing locks the moment this proposal is sent. Per-pax, pax and
              total are required before send.
            </div>
          </Card>
        </div>

        {/* ---- right: sticky summary rail ---- */}
        <div className="sticky top-0">
          <Card>
            <h3 className="mb-2 flex items-center justify-between font-display text-tt-h3 font-semibold">
              Summary <StatusChip status="Draft" />
            </h3>
            {[
              ["CUSTOMER", proposal.member_name ?? "No member yet"],
              ["PER PAX", formatMoney(perPaxNum)],
              ["GROUP TOTAL", formatMoney(total)],
              ["VALID UNTIL", validUntil || "—"],
              ["ITEMS", `${items.length}`],
            ].map(([k, v]) => (
              <div
                key={k}
                className="flex items-center justify-between border-b border-tt-line-soft py-2 text-[12.5px] last:border-b-0"
              >
                <span className="text-tt-caption font-semibold tracking-[0.05em] text-tt-muted">
                  {k}
                </span>
                <span className="font-semibold">{v}</span>
              </div>
            ))}
            {error && (
              <div className="mt-2.5 text-tt-caption font-semibold text-tt-red">
                {error}
              </div>
            )}
            {saved && (
              <div className="mt-2.5 text-tt-caption font-semibold text-[#157347]">
                ✓ Draft saved
              </div>
            )}
            <div className="mt-3.5 flex flex-col gap-2">
              <Button variant="ghost" onClick={() => void onSave()} disabled={busy !== ""}>
                {busy === "save" ? "Saving…" : "Save draft"}
              </Button>
              <Button variant="gold" onClick={() => void onSend()} disabled={busy !== ""}>
                {busy === "send" ? "Sending…" : "Send proposal"}
              </Button>
            </div>
            <div className="mt-2 text-tt-caption text-tt-muted">
              Sending freezes content &amp; pricing and mints the public link —
              shown exactly once.
            </div>
          </Card>
        </div>
      </div>

      {modal && (
        <LinkModal
          path={modal.path}
          proposalNo={modal.proposalNo}
          expiresAt={modal.expiresAt}
          memberPhone={modal.memberPhone}
          onClose={() => {
            setModal(null);
            router.refresh();
          }}
        />
      )}
    </>
  );
}
