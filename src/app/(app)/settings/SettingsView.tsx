"use client";

import { useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { StatusChip, type ChipVariant } from "@/components/ui/StatusChip";
import type { Role } from "@/lib/auth";
import {
  deleteRoutingRule,
  saveRoutingRule,
  saveTaxRule,
  seedDocSequence,
  seedSequence,
  setProfileActive,
  updateProfileRole,
  issueAccessLink,
  type ActionResult,
} from "./actions";
import { AccessLinkModal, DeleteEmployeeButton, InviteEmployeeButton, type AccessLink } from "./EmployeeAccess";
import { canDeleteEmployee } from "@/lib/employee-delete";
import { initials } from "../customers/format";
import { TaskTemplatesCard, type TaskTemplateRow } from "./TaskTemplatesCard";
import { AuditCard, ConsentCard, DsrCard, PoliciesCard, type AuditRow, type ConsentRow, type DsrRow } from "./ComplianceCards";

export type Compliance = { consents: ConsentRow[]; granted: number; withdrawn: number; dsr: DsrRow[]; audit: AuditRow[]; today: string };

// ============================================================
// Shared row types (fetched server-side in page.tsx)
// ============================================================

export type ProfileRow = {
  id: string;
  name: string;
  email: string;
  role_key: Role;
  active: boolean;
  created_at: string;
  /** Invited but hasn't opened the link / set a password yet (SA/admin view only). */
  pending_invite?: boolean;
};

export type RoutingRuleRow = {
  id: string;
  destination_pattern: string;
  assignee_profile_id: string;
  priority: number;
  active: boolean;
  last_assigned_at: string | null;
};

export type SequenceRow = {
  kind: string;
  prefix: string;
  current_value: number | null;
  seeded_at: string | null;
};

export type DocSequenceRow = {
  doc_type: "invoice" | "credit_note";
  fy: string;
  last_value: number;
  seeded_at: string;
};

export type TaxRuleRow = {
  id: string;
  rule_key: string;
  rate_percent: number;
  threshold_min: number | null;
  threshold_max: number | null;
  tcs_base: string | null;
  fy: string;
  notes: string | null;
};

// ============================================================
// Style constants (same table/field patterns as customers)
// ============================================================

const TH =
  "border-b border-tt-line px-2.5 py-2 text-left text-tt-caption font-semibold tracking-[0.04em] whitespace-nowrap text-tt-muted";
const TD = "border-b border-tt-line-soft p-2.5";
const FIELD_LABEL =
  "mb-[5px] block text-tt-caption font-semibold tracking-[0.04em] text-tt-muted uppercase";
const FIELD_INPUT =
  "w-full rounded-tt-sm border border-tt-line bg-white px-3 py-2 text-tt-md text-tt-ink placeholder:text-tt-muted focus:border-tt-gold focus:shadow-[0_0_0_3px_var(--color-tt-gold-soft)] focus:outline-none";

const ROLE_OPTIONS: { key: Role; label: string }[] = [
  { key: "super_admin", label: "Super Admin" },
  { key: "admin", label: "Admin" },
  { key: "sales", label: "Sales" },
  { key: "ops", label: "Operations" },
  { key: "hr", label: "HR" },
];
const ROLE_CHIP: Record<Role, { label: string; variant: ChipVariant }> = {
  super_admin: { label: "Super Admin", variant: "gold" },
  admin: { label: "Admin", variant: "navy" },
  sales: { label: "Sales", variant: "navy" },
  ops: { label: "Operations", variant: "slate" },
  hr: { label: "HR", variant: "navy" },
};


const SEQUENCE_LABEL: Record<string, string> = {
  member: "members",
  enquiry: "enquiries",
  proposal: "proposals",
  calc_scenario: "calculator",
  booking: "bookings",
};

function TeachNote({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-4 rounded-[10px] border border-[#E5D9AE] bg-tt-gold-soft px-3.5 py-2.5 text-[12.5px] text-[#6B5610]">
      {children}
    </div>
  );
}

/** Flush card variant from the settings mockup: p-0 + .card-head + .tfoot */
function SettingsCard({
  head,
  foot,
  children,
}: {
  head: React.ReactNode;
  foot?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-tt border border-tt-line bg-tt-card">
      <div className="flex items-center justify-between border-b border-tt-line-soft px-4 py-3.5">
        {head}
      </div>
      <div className="overflow-x-auto">{children}</div>
      {foot && (
        <div className="flex items-center justify-between gap-4 px-4 py-2.5 text-tt-sm text-tt-muted">
          {foot}
        </div>
      )}
    </div>
  );
}

function CardTitle({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="font-display text-tt-h3 font-semibold">{children}</h3>
  );
}


function joinedDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-IN", {
    month: "short",
    year: "numeric",
  });
}

function formatSeq(prefix: string, value: number) {
  return `${prefix}-25${String(value).padStart(6, "0")}`;
}

// ============================================================
// Toasts (mockup pattern: bottom-right, auto-dismiss)
// ============================================================

type Toast = { id: number; msg: string; tone: "ok" | "err" };

function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);
  const push = (msg: string, tone: "ok" | "err") => {
    const id = nextId.current++;
    setToasts((t) => [...t, { id, msg, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
  };
  return { toasts, push };
}

// ============================================================
// Employees (Team) — read-only list; role select SA-only;
// active toggle SA + admin. DB triggers are the authority.
// ============================================================

function EmployeesTab({
  role,
  meId,
  profiles,
  notify,
}: {
  role: Role;
  meId: string;
  profiles: ProfileRow[];
  notify: (msg: string, tone: "ok" | "err") => void;
}) {
  const [q, setQ] = useState("");
  const [pending, startTransition] = useTransition();
  const [link, setLink] = useState<AccessLink | null>(null);
  const canToggle = role === "super_admin" || role === "admin";
  // Mirrors issueAccessLink's server-side rule (the server is the authority).
  const canIssueLink = (p: ProfileRow) =>
    p.active &&
    p.id !== meId &&
    p.role_key !== "super_admin" &&
    (role === "super_admin" || (role === "admin" && p.role_key !== "admin"));

  const issueLink = (p: ProfileRow) =>
    startTransition(async () => {
      const res = await issueAccessLink(p.id);
      if (res.ok) setLink(res);
      else notify(res.error, "err");
    });
  const canEditRole = role === "super_admin";
  const canDelete = (p: ProfileRow) => canDeleteEmployee({ id: meId, role_key: role }, p);
  const activeCount = profiles.filter((p) => p.active).length;
  const rows = profiles.filter(
    (p) =>
      !q ||
      `${p.name} ${p.email}`.toLowerCase().includes(q.trim().toLowerCase()),
  );

  const run = (fn: () => Promise<ActionResult>, okMsg: string) =>
    startTransition(async () => {
      const res = await fn();
      if (res.ok) notify(okMsg, "ok");
      else notify(res.error, "err");
    });

  return (
    <>
      <TeachNote>
        New accounts start <b>inactive</b>{" "}and can&apos;t sign in until a Super
        Admin or Admin activates them — only activate people you invited. Only
        the{" "}<b>Super Admin</b> can change roles; Super Admin and Admin can
        activate or deactivate staff. Invite people with <b>+ Invite
        employee</b> — you get a one-time link to send them. <b>Delete</b>{" "}
        only works for someone with no records yet (e.g. a wrong-email invite);
        deactivate everyone else. The database
        enforces the same rules; the UI never widens access.
      </TeachNote>
      <SettingsCard
        head={
          <>
            <CardTitle>
              Team · {activeCount} active
              {profiles.length - activeCount > 0
                ? `, ${profiles.length - activeCount} inactive`
                : ""}
            </CardTitle>
            <div className="flex items-center gap-2">
            <input data-guard-ignore
              className="w-[220px] rounded-tt-sm border border-tt-line bg-white px-3 py-2 text-tt-md text-tt-ink placeholder:text-tt-muted focus:border-tt-gold focus:shadow-[0_0_0_3px_var(--color-tt-gold-soft)] focus:outline-none"
              placeholder="Filter by name or email…"
              aria-label="Filter by name or email"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            {canToggle && (
              <InviteEmployeeButton
                callerRole={role}
                onInvited={(l) => {
                  setLink(l);
                  notify(`${l.name} invited`, "ok");
                }}
              />
            )}
            </div>
          </>
        }
        foot={
          <>
            <span>
              Showing {rows.length} of {profiles.length} · 50/page
            </span>
            <span>Role changes are written to the audit log</span>
          </>
        }
      >
        <table className="w-full border-collapse text-tt-md">
          <thead>
            <tr>
              <th className={`${TH} pl-4`}>NAME</th>
              <th className={TH}>EMAIL</th>
              <th className={TH}>ROLE</th>
              <th className={TH}>STATUS</th>
              <th className={`${TH} pr-4 text-right`}></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => {
              const chip = ROLE_CHIP[p.role_key];
              const isMe = p.id === meId;
              return (
                <tr key={p.id}>
                  <td className={`${TD} pl-4`}>
                    <div className="flex items-center gap-2.5">
                      <div
                        className={`grid size-7 shrink-0 place-items-center rounded-full text-[11px] font-bold ${
                          p.role_key === "super_admin"
                            ? "bg-tt-gold text-tt-navy"
                            : "bg-tt-navy text-white"
                        }`}
                        aria-hidden="true"
                      >
                        {initials(p.name)}
                      </div>
                      <div>
                        <b className="block">
                          {p.name}
                          {isMe ? " (you)" : ""}
                        </b>
                        <small className="text-[11.5px] text-tt-muted">
                          {chip.label} · joined {joinedDate(p.created_at)}
                        </small>
                      </div>
                    </div>
                  </td>
                  <td className={`${TD} text-tt-muted`}>{p.email}</td>
                  <td className={TD}>
                    {canEditRole ? (
                      <select data-guard-ignore
                        className="rounded-tt-sm border border-tt-line bg-white px-2 py-1 text-tt-sm text-tt-ink focus:border-tt-gold focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                        value={p.role_key}
                        aria-label={`Role for ${p.name}`}
                        disabled={pending || isMe}
                        title={
                          isMe ? "You cannot change your own role" : undefined
                        }
                        onChange={(e) =>
                          run(
                            () =>
                              updateProfileRole(p.id, e.target.value as Role),
                            `Role updated — ${p.name} is now ${
                              ROLE_CHIP[e.target.value as Role].label
                            }`,
                          )
                        }
                      >
                        {ROLE_OPTIONS.map((r) => (
                          <option key={r.key} value={r.key}>
                            {r.label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <StatusChip variant={chip.variant}>
                        {chip.label}
                      </StatusChip>
                    )}
                  </td>
                  <td className={TD}>
                    {p.active && p.pending_invite ? (
                      <StatusChip variant="gold">Invite pending</StatusChip>
                    ) : p.active ? (
                      <StatusChip variant="green">Active</StatusChip>
                    ) : (
                      <StatusChip variant="slate">Inactive</StatusChip>
                    )}
                  </td>
                  <td className={`${TD} pr-4 text-right`}>
                    {isMe || !(canToggle || canDelete(p)) ? (
                      <span
                        className="text-tt-muted"
                        title={isMe ? "You cannot deactivate or delete yourself" : undefined}
                      >
                        —
                      </span>
                    ) : (
                        <span className="inline-flex gap-1.5">
                        {canIssueLink(p) && (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={pending}
                            title={
                              p.pending_invite
                                ? "Make a fresh one-time invite link"
                                : "Make a one-time password reset link"
                            }
                            onClick={() => issueLink(p)}
                          >
                            {p.pending_invite ? "New invite link" : "Reset link"}
                          </Button>
                        )}
                        {canToggle && (
                        <Button
                          variant={p.active ? "ghost-danger" : "ghost"}
                          size="sm"
                          disabled={pending}
                          onClick={() =>
                            run(
                              () => setProfileActive(p.id, !p.active),
                              p.active
                                ? `${p.name} deactivated`
                                : `${p.name} reactivated`,
                            )
                          }
                        >
                          {p.active ? "Deactivate" : "Reactivate"}
                        </Button>
                        )}
                        {canDelete(p) && (
                          <DeleteEmployeeButton
                            employee={p}
                            onDeleted={() => notify(`${p.name} deleted`, "ok")}
                          />
                        )}
                        </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </SettingsCard>
      {link && <AccessLinkModal link={link} onClose={() => setLink(null)} />}
    </>
  );
}

// ============================================================
// Lead routing — CRUD on routing_rules (RLS enforces SA/admin)
// ============================================================

type RuleDraft = {
  id: string | null;
  destination_pattern: string;
  assignee_profile_id: string;
  priority: string;
  active: boolean;
};

function RoutingTab({
  rules,
  salesOptions,
  profileNames,
  notify,
}: {
  rules: RoutingRuleRow[];
  salesOptions: { id: string; name: string }[];
  profileNames: Record<string, string>;
  notify: (msg: string, tone: "ok" | "err") => void;
}) {
  const [draft, setDraft] = useState<RuleDraft | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const openAdd = () => {
    setError(null);
    setDraft({
      id: null,
      destination_pattern: "",
      assignee_profile_id: salesOptions[0]?.id ?? "",
      priority: "100",
      active: true,
    });
  };
  const openEdit = (r: RoutingRuleRow) => {
    setError(null);
    setDraft({
      id: r.id,
      destination_pattern: r.destination_pattern,
      assignee_profile_id: r.assignee_profile_id,
      priority: String(r.priority),
      active: r.active,
    });
  };

  const save = () => {
    if (!draft) return;
    startTransition(async () => {
      const res = await saveRoutingRule({
        id: draft.id,
        destination_pattern: draft.destination_pattern,
        assignee_profile_id: draft.assignee_profile_id,
        priority: Number(draft.priority),
        active: draft.active,
      });
      if (res.ok) {
        setDraft(null);
        notify(draft.id ? "Rule updated" : "Rule added", "ok");
      } else setError(res.error);
    });
  };

  const remove = (id: string) =>
    startTransition(async () => {
      const res = await deleteRoutingRule(id);
      setConfirmDelete(null);
      if (res.ok) notify("Rule deleted", "ok");
      else notify(res.error, "err");
    });

  return (
    <>
      <TeachNote>
        New enquiries are <b>auto-assigned</b> by these rules — the destination
        is matched against each pattern, the <b>lowest priority number wins</b>,
        and equal-priority matches rotate round-robin. When no rule matches,
        assignment <b>falls back to round-robin across all active sales
        staff</b>, so nothing goes unrouted. Deactivated staff drop out of
        rotations automatically.
      </TeachNote>
      <SettingsCard
        head={
          <>
            <CardTitle>Destination → salesperson routing</CardTitle>
            <Button variant="ghost" size="sm" onClick={openAdd}>
              + Add rule
            </Button>
          </>
        }
        foot={
          <>
            <span>
              {rules.length} rule{rules.length === 1 ? "" : "s"} · assignees
              drawn from active sales employees
            </span>
            <span>Lower priority number wins · unmatched → round-robin</span>
          </>
        }
      >
        {rules.length === 0 ? (
          <div className="px-4 pb-3">
            <EmptyState title="No routing rules yet">
              1) Add a rule with a destination pattern (e.g. “Dubai”) and an
              assignee. 2) Until rules exist, every new enquiry round-robins
              across all active sales staff.
            </EmptyState>
          </div>
        ) : (
          <table className="w-full border-collapse text-tt-md">
            <thead>
              <tr>
                <th className={`${TH} pl-4`}>DESTINATION</th>
                <th className={TH}>ASSIGNEE</th>
                <th className={`${TH} text-right`}>PRIORITY</th>
                <th className={TH}>STATUS</th>
                <th className={`${TH} pr-4 text-right`}></th>
              </tr>
            </thead>
            <tbody>
              {rules.map((r) => (
                <tr key={r.id}>
                  <td className={`${TD} pl-4`}>
                    <b>{r.destination_pattern}</b>
                  </td>
                  <td className={TD}>
                    <StatusChip variant="navy">
                      {profileNames[r.assignee_profile_id] ?? "Unknown"}
                    </StatusChip>
                  </td>
                  <td className={`${TD} text-right tabular-nums`}>
                    {r.priority}
                  </td>
                  <td className={TD}>
                    {r.active ? (
                      <StatusChip variant="green">Active</StatusChip>
                    ) : (
                      <StatusChip variant="slate">Off</StatusChip>
                    )}
                  </td>
                  <td className={`${TD} pr-4 text-right whitespace-nowrap`}>
                    {confirmDelete === r.id ? (
                      <span className="inline-flex items-center gap-1.5">
                        <span className="text-tt-caption font-semibold text-tt-red">
                          Delete rule?
                        </span>
                        <Button
                          variant="danger"
                          size="sm"
                          disabled={pending}
                          onClick={() => remove(r.id)}
                        >
                          Delete
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setConfirmDelete(null)}
                        >
                          Cancel
                        </Button>
                      </span>
                    ) : (
                      <span className="inline-flex gap-1.5">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => openEdit(r)}
                        >
                          Edit
                        </Button>
                        <Button
                          variant="ghost-danger"
                          size="sm"
                          onClick={() => setConfirmDelete(r.id)}
                        >
                          Delete
                        </Button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </SettingsCard>

      {draft && (
        <div
          className="fixed inset-0 z-100 flex items-center justify-center bg-[rgba(18,32,58,0.45)] p-5"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDraft(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") setDraft(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="rule-modal-title"
            className="max-h-full w-full overflow-y-auto max-w-[440px] rounded-tt bg-white p-5 shadow-tt-modal"
          >
            <h2 id="rule-modal-title" className="mb-1.5 text-[17px] font-semibold">
              {draft.id ? "Edit routing rule" : "Add routing rule"}
            </h2>
            <p className="mb-3.5 text-tt-md text-tt-muted">
              Enquiry destinations containing this pattern route to the
              assignee. Lower priority number wins.
            </p>
            <div className="mb-3.5">
              <label className={FIELD_LABEL} htmlFor="rr-pattern">
                Destination pattern
              </label>
              <input
                id="rr-pattern"
                className={FIELD_INPUT}
                placeholder="e.g. Dubai"
                autoFocus
                value={draft.destination_pattern}
                onChange={(e) =>
                  setDraft({ ...draft, destination_pattern: e.target.value })
                }
              />
            </div>
            <div className="mb-3.5">
              <label className={FIELD_LABEL} htmlFor="rr-assignee">
                Assignee
              </label>
              <select
                id="rr-assignee"
                className={FIELD_INPUT}
                value={draft.assignee_profile_id}
                onChange={(e) =>
                  setDraft({ ...draft, assignee_profile_id: e.target.value })
                }
              >
                {salesOptions.length === 0 && (
                  <option value="">No active sales staff</option>
                )}
                {salesOptions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <div className="mt-1 text-tt-caption text-tt-muted">
                Active sales employees only.
              </div>
            </div>
            <div className="mb-3.5 flex items-end gap-3.5">
              <div className="w-[120px]">
                <label className={FIELD_LABEL} htmlFor="rr-priority">
                  Priority
                </label>
                <input
                  id="rr-priority"
                  type="number"
                  min={0}
                  className={FIELD_INPUT}
                  value={draft.priority}
                  onChange={(e) =>
                    setDraft({ ...draft, priority: e.target.value })
                  }
                />
              </div>
              <label className="flex cursor-pointer items-center gap-2 pb-2.5 text-tt-md">
                <input
                  type="checkbox"
                  checked={draft.active}
                  onChange={(e) =>
                    setDraft({ ...draft, active: e.target.checked })
                  }
                />
                Active
              </label>
            </div>
            {error && (
              <div className="mb-2 text-tt-caption font-semibold text-tt-red">
                {error}
              </div>
            )}
            <div className="mt-[18px] flex justify-end gap-2">
              <Button variant="ghost" type="button" onClick={() => setDraft(null)}>
                Cancel
              </Button>
              <Button type="button" disabled={pending} onClick={save}>
                {pending ? "Saving…" : draft.id ? "Save changes" : "Add rule"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// ============================================================
// ID sequences + Tax rules (edits: super_admin only)
// ============================================================

const SEQUENCE_ORDER = [
  "member",
  "enquiry",
  "proposal",
  "calc_scenario",
  "booking",
];

function IdSequencesCard({
  sequences,
  notify,
}: {
  sequences: SequenceRow[];
  notify: (msg: string, tone: "ok" | "err") => void;
}) {
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, startTransition] = useTransition();
  const ordered = [...sequences].sort(
    (a, b) => SEQUENCE_ORDER.indexOf(a.kind) - SEQUENCE_ORDER.indexOf(b.kind),
  );
  const unseeded = ordered.filter((s) => s.current_value === null).length;

  const seed = (kind: string) => {
    const raw = (inputs[kind] ?? "").trim();
    const value = Number(raw);
    if (raw === "" || !Number.isFinite(value) || value < 0) {
      setErrors((e) => ({
        ...e,
        [kind]: "Enter the current max as a number ≥ 0.",
      }));
      return;
    }
    startTransition(async () => {
      const res = await seedSequence(kind, value);
      if (res.ok) {
        setErrors((e) => ({ ...e, [kind]: "" }));
        notify(`Seeded ${kind} at ${value} — ids are now live`, "ok");
      } else {
        setErrors((e) => ({ ...e, [kind]: res.error }));
        notify(res.error, "err");
      }
    });
  };

  return (
    <SettingsCard
      head={
        <>
          <CardTitle>ID sequences</CardTitle>
          <StatusChip variant="gold">Super Admin only</StatusChip>
        </>
      }
      foot={
        <>
          <span>
            {unseeded === 0
              ? "All 5 sequences seeded"
              : `${unseeded} of 5 not seeded — id generation is blocked for those kinds`}
          </span>
          <span>
            “25” is fixed branding, not a year — endless sequences, never
            reset. Seeding is one-time: supply the current max before first
            generation.
          </span>
        </>
      }
    >
      <table className="w-full border-collapse text-tt-md">
        <thead>
          <tr>
            <th className={`${TH} pl-4`}>PREFIX</th>
            <th className={TH}>STATE</th>
            <th className={`${TH} pr-4`}>CURRENT VALUE</th>
          </tr>
        </thead>
        <tbody>
          {ordered.map((s) => {
            const seeded = s.current_value !== null;
            return (
              <tr key={s.kind}>
                <td className={`${TD} pl-4 whitespace-nowrap`}>
                  <b>{s.prefix}-25…</b>{" "}
                  <span className="text-tt-muted">
                    · {SEQUENCE_LABEL[s.kind] ?? s.kind}
                  </span>
                </td>
                <td className={TD}>
                  {seeded ? (
                    <StatusChip variant="green">Seeded</StatusChip>
                  ) : (
                    <StatusChip variant="amber">Not seeded</StatusChip>
                  )}
                </td>
                <td className={`${TD} pr-4`}>
                  {seeded ? (
                    <span>
                      <b className="tabular-nums">
                        {formatSeq(s.prefix, s.current_value!)}
                      </b>{" "}
                      <span className="text-tt-muted">
                        · seeded{" "}
                        {s.seeded_at
                          ? new Date(s.seeded_at).toLocaleDateString("en-IN", {
                              day: "2-digit",
                              month: "short",
                              year: "numeric",
                            })
                          : "—"}
                      </span>
                    </span>
                  ) : (
                    <div>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min={0}
                          className="w-[130px] rounded-tt-sm border border-tt-line bg-white px-2.5 py-1.5 text-tt-sm text-tt-ink placeholder:text-tt-muted focus:border-tt-gold focus:outline-none"
                          placeholder="Current max"
                          aria-label={`Current max for ${s.kind}`}
                          value={inputs[s.kind] ?? ""}
                          onChange={(e) =>
                            setInputs((v) => ({
                              ...v,
                              [s.kind]: e.target.value,
                            }))
                          }
                        />
                        <Button
                          variant="gold"
                          size="sm"
                          disabled={pending}
                          onClick={() => seed(s.kind)}
                        >
                          Seed
                        </Button>
                      </div>
                      {errors[s.kind] ? (
                        <div className="mt-1 text-tt-caption font-semibold text-tt-red">
                          {errors[s.kind]}
                        </div>
                      ) : null}
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </SettingsCard>
  );
}

const DOC_TYPES = [
  { key: "invoice", label: "Invoice", prefix: "T" },
  { key: "credit_note", label: "Credit note", prefix: "T-CN" },
] as const;

function DocNumberingCard({
  fy,
  docSequences,
  notify,
}: {
  fy: string;
  docSequences: DocSequenceRow[];
  notify: (msg: string, tone: "ok" | "err") => void;
}) {
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, startTransition] = useTransition();
  const docNo = (prefix: string, n: number) =>
    `${prefix}/${fy}/${String(n).padStart(4, "0")}`;

  const save = (key: DocSequenceRow["doc_type"], label: string) => {
    const raw = (inputs[key] ?? "").trim();
    const value = Number(raw);
    if (raw === "" || !Number.isInteger(value) || value < 0 || value > 9999) {
      setErrors((e) => ({
        ...e,
        [key]: "Enter the last filed number as a whole number from 0 to 9999.",
      }));
      return;
    }
    startTransition(async () => {
      const res = await seedDocSequence(key, fy, value);
      if (res.ok) {
        setErrors((e) => ({ ...e, [key]: "" }));
        setInputs((v) => ({ ...v, [key]: "" }));
        notify(`${label} numbering set — last filed ${value}`, "ok");
      } else {
        setErrors((e) => ({ ...e, [key]: res.error }));
        notify(res.error, "err");
      }
    });
  };

  return (
    <SettingsCard
      head={
        <>
          <CardTitle>Invoice numbering · FY {fy}</CardTitle>
          <StatusChip variant="gold">Super Admin only</StatusChip>
        </>
      }
      foot={
        <>
          <span>Enter the last number already filed this FY (0 if none).</span>
          <span>
            Can be corrected until the first invoice or credit note of the FY
            is issued — after that it&apos;s locked. Numbers restart each FY.
          </span>
        </>
      }
    >
      <table className="w-full border-collapse text-tt-md">
        <thead>
          <tr>
            <th className={`${TH} pl-4`}>DOCUMENT</th>
            <th className={TH}>LAST FILED</th>
            <th className={`${TH} pr-4`}>NEXT NUMBER</th>
          </tr>
        </thead>
        <tbody>
          {DOC_TYPES.map((d) => {
            const row = docSequences.find((s) => s.doc_type === d.key && s.fy === fy);
            // an earlier FY exists → next_doc_number() opens this FY at 0 (021)
            const autoOpens =
              !row && docSequences.some((s) => s.doc_type === d.key && s.fy < fy);
            const typed = (inputs[d.key] ?? "").trim();
            const typedNum = Number(typed);
            const preview =
              typed !== "" && Number.isInteger(typedNum) && typedNum >= 0 && typedNum <= 9999
                ? typedNum
                : (row?.last_value ?? (autoOpens ? 0 : undefined));
            return (
              <tr key={d.key}>
                <td className={`${TD} pl-4`}>
                  <b>{d.label}</b>
                  <div className="mt-1">
                    {row ? (
                      <StatusChip variant="green">Set</StatusChip>
                    ) : autoOpens ? (
                      <StatusChip variant="slate">Starts at 0001 on first issue</StatusChip>
                    ) : (
                      <StatusChip variant="amber">Not set — issuing blocked</StatusChip>
                    )}
                  </div>
                </td>
                <td className={TD}>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={0}
                      max={9999}
                      className="w-[110px] rounded-tt-sm border border-tt-line bg-white px-2.5 py-1.5 text-tt-sm text-tt-ink placeholder:text-tt-muted focus:border-tt-gold focus:outline-none"
                      placeholder={row ? String(row.last_value) : "e.g. 141"}
                      aria-label={`Last filed ${d.label.toLowerCase()} number for FY ${fy}`}
                      value={inputs[d.key] ?? ""}
                      onChange={(e) => {
                        setInputs((v) => ({ ...v, [d.key]: e.target.value }));
                        setErrors((er) => ({ ...er, [d.key]: "" }));
                      }}
                    />
                    <Button
                      variant="gold"
                      size="sm"
                      disabled={pending}
                      onClick={() => save(d.key, d.label)}
                    >
                      Save
                    </Button>
                  </div>
                  {errors[d.key] ? (
                    <div className="mt-1 text-tt-caption font-semibold text-tt-red">
                      {errors[d.key]}
                    </div>
                  ) : null}
                </td>
                <td className={`${TD} pr-4 whitespace-nowrap`}>
                  {preview === undefined ? (
                    <span className="text-tt-muted">—</span>
                  ) : (
                    <b className="tabular-nums">{docNo(d.prefix, preview + 1)}</b>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </SettingsCard>
  );
}

const TAX_RULE_LABEL: Record<string, string> = {
  gst_tour: "GST on tours",
  tcs_intl_package: "TCS on international packages",
};

const INPUT =
  "rounded-tt-sm border border-tt-line bg-white px-2.5 py-1.5 text-tt-sm text-tt-ink placeholder:text-tt-muted focus:border-tt-gold focus:outline-none";

function TaxRulesCard({
  taxRules,
  fy,
  canEdit,
  notify,
}: {
  taxRules: TaxRuleRow[];
  fy: string;
  canEdit: boolean;
  notify: (msg: string, tone: "ok" | "err") => void;
}) {
  // id of the row being edited, "new" for the add form, null for none
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState({ rule_key: "gst_tour", fy, rate: "", notes: "" });
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  const open = (t?: TaxRuleRow) => {
    setError("");
    setEditing(t ? t.id : "new");
    setForm(
      t
        ? { rule_key: t.rule_key, fy: t.fy, rate: String(Number(t.rate_percent)), notes: t.notes ?? "" }
        : { rule_key: "gst_tour", fy, rate: "", notes: "" },
    );
  };

  const save = () => {
    const raw = form.rate.trim();
    const rate = Number(raw);
    if (raw === "" || !Number.isFinite(rate) || rate < 0 || rate > 100) {
      setError("Enter a rate from 0 to 100.");
      return;
    }
    startTransition(async () => {
      const res = await saveTaxRule({
        id: editing === "new" ? null : editing,
        rule_key: form.rule_key,
        fy: form.fy,
        rate_percent: rate,
        notes: form.notes,
      });
      if (res.ok) {
        setEditing(null);
        notify(`${TAX_RULE_LABEL[form.rule_key] ?? form.rule_key} · FY ${form.fy.trim()} set to ${rate}%`, "ok");
      } else {
        setError(res.error);
      }
    });
  };

  const rateInput = (
    <input
      type="number"
      min={0}
      max={100}
      step="0.001"
      className={`${INPUT} w-[90px] text-right`}
      aria-label="Rate percent"
      value={form.rate}
      onChange={(e) => setForm((f) => ({ ...f, rate: e.target.value }))}
    />
  );
  const notesInput = (
    <input
      className={`${INPUT} mt-1.5 w-full`}
      placeholder="Notes (e.g. CA confirmed on …)"
      aria-label="Notes"
      value={form.notes}
      onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
    />
  );
  const actions = (
    <div className="mt-1.5 flex flex-wrap items-center gap-2">
      <Button variant="gold" size="sm" disabled={pending} onClick={save}>
        Save
      </Button>
      <Button variant="ghost" size="sm" disabled={pending} onClick={() => setEditing(null)}>
        Cancel
      </Button>
      {error ? <span className="text-tt-caption font-semibold text-tt-red">{error}</span> : null}
    </div>
  );

  return (
    <SettingsCard
      head={
        <>
          <CardTitle>Tax rules (GST / TCS)</CardTitle>
          {canEdit ? (
            <StatusChip variant="gold">Super Admin only</StatusChip>
          ) : (
            <StatusChip variant="slate">Read-only</StatusChip>
          )}
        </>
      }
      foot={
        <>
          <span>FY-versioned rates · used by the calculator and new invoice drafts</span>
          <span>
            Changes apply to new quotes and drafts only — issued invoices keep
            their rates. Every change is in the audit log.
          </span>
        </>
      }
    >
      {taxRules.length === 0 ? (
        <div className="px-4 pb-3">
          <EmptyState title="No tax rules yet — default rates in use (GST 5%, TCS 2%)">
            {canEdit
              ? "Add the CA-confirmed rates for this FY below."
              : "A Super Admin adds the CA-confirmed rates here."}
          </EmptyState>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-tt-md">
            <thead>
              <tr>
                <th className={`${TH} pl-4`}>RULE</th>
                <th className={`${TH} text-right`}>RATE %</th>
                <th className={TH}>BASE</th>
                <th className={`${TH} ${canEdit ? "" : "pr-4"}`}>FY</th>
                {canEdit && <th className={`${TH} pr-4`} aria-label="Actions" />}
              </tr>
            </thead>
            <tbody>
              {taxRules.map((t) =>
                editing === t.id ? (
                  <tr key={t.id}>
                    <td className={`${TD} pl-4 pr-4`} colSpan={5}>
                      <div className="flex flex-wrap items-center gap-2">
                        <b>{TAX_RULE_LABEL[t.rule_key] ?? t.rule_key}</b>
                        <span className="text-tt-muted">· FY {t.fy}</span>
                        {rateInput}
                        <span className="text-tt-muted">%</span>
                      </div>
                      {notesInput}
                      {actions}
                    </td>
                  </tr>
                ) : (
                  <tr key={t.id}>
                    <td className={`${TD} pl-4`}>
                      <b>{TAX_RULE_LABEL[t.rule_key] ?? t.rule_key}</b>
                      {t.notes ? (
                        <small className="block text-[11.5px] text-tt-muted">{t.notes}</small>
                      ) : null}
                    </td>
                    <td className={`${TD} text-right font-semibold tabular-nums`}>
                      {Number(t.rate_percent)}
                    </td>
                    <td className={TD}>
                      {t.tcs_base === "incl_gst" ? "incl. GST" : (t.tcs_base ?? "—")}
                    </td>
                    <td className={`${TD} ${canEdit ? "" : "pr-4"}`}>{t.fy}</td>
                    {canEdit && (
                      <td className={`${TD} pr-4 text-right`}>
                        <Button variant="ghost" size="sm" disabled={pending} onClick={() => open(t)}>
                          Edit
                        </Button>
                      </td>
                    )}
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      )}
      {canEdit && (
        <div className="px-4 pb-3">
          {editing === "new" ? (
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  className={INPUT}
                  aria-label="Rule"
                  value={form.rule_key}
                  onChange={(e) => setForm((f) => ({ ...f, rule_key: e.target.value }))}
                >
                  {Object.entries(TAX_RULE_LABEL).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
                <span className="text-tt-muted">FY</span>
                <input
                  className={`${INPUT} w-[80px]`}
                  placeholder="27-28"
                  aria-label="Financial year"
                  value={form.fy}
                  onChange={(e) => setForm((f) => ({ ...f, fy: e.target.value }))}
                />
                {rateInput}
                <span className="text-tt-muted">%</span>
              </div>
              {notesInput}
              {actions}
            </div>
          ) : (
            <Button variant="ghost" size="sm" disabled={pending} onClick={() => open()}>
              + Add rule
            </Button>
          )}
        </div>
      )}
    </SettingsCard>
  );
}

function ComingCard({ title, children }: { title: string; children: string }) {
  return (
    <Card title={title}>
      <EmptyState title="Coming later this sprint">{children}</EmptyState>
    </Card>
  );
}

// ============================================================
// Page shell: header + tabs (mockup tab set, roving tabindex)
// ============================================================

export function SettingsView({
  role,
  meId,
  profiles,
  rules,
  sequences,
  taxRules,
  fy,
  docSequences,
  taskTemplates,
  compliance,
  initialTab,
}: {
  role: Role;
  meId: string;
  profiles: ProfileRow[];
  rules: RoutingRuleRow[];
  sequences: SequenceRow[];
  taxRules: TaxRuleRow[];
  fy: string;
  docSequences: DocSequenceRow[];
  taskTemplates: TaskTemplateRow[];
  /** admins only (050 RLS) */
  compliance: Compliance | null;
  initialTab?: string;
}) {
  const canRoute = role === "super_admin" || role === "admin";
  const isSA = role === "super_admin";
  const tabs = [
    "Employees",
    "Roles",
    ...(canRoute ? (["Lead routing"] as const) : []),
    "Templates",
    "Compliance",
  ];
  const [active, setActive] = useState(
    tabs.includes(initialTab ?? "") ? (initialTab as string) : "Employees",
  );
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const { toasts, push } = useToasts();

  const salesOptions = profiles
    .filter((p) => p.active && p.role_key === "sales")
    .map((p) => ({ id: p.id, name: p.name }));
  const profileNames = Object.fromEntries(profiles.map((p) => [p.id, p.name]));

  return (
    <>
      <div className="mb-[18px] flex items-center justify-between">
        <div>
          <h1 className="text-tt-h1 font-semibold">Settings</h1>
          <p className="mt-[2px] text-tt-md text-tt-muted">
            Admin only · workspace, people &amp; permissions
          </p>
        </div>
        {active === "Employees" && (
          <Button
            variant="gold"
            disabled
            title="Invite flow — coming later this sprint. New staff sign up with an @triptoniq.com address."
          >
            + Invite employee
          </Button>
        )}
      </div>

      <div
        className="mb-3.5 flex gap-1 border-b border-tt-line"
        role="tablist"
        aria-label="Settings sections"
      >
        {tabs.map((tab, i) => {
          const on = tab === active;
          return (
            <button
              key={tab}
              ref={(el) => {
                tabRefs.current[i] = el;
              }}
              role="tab"
              id={`tab-${tab}`}
              aria-selected={on}
              aria-controls={`panel-${tab}`}
              tabIndex={on ? 0 : -1}
              onClick={() => setActive(tab)}
              onKeyDown={(e) => {
                let j: number | null = null;
                if (e.key === "ArrowRight") j = (i + 1) % tabs.length;
                else if (e.key === "ArrowLeft")
                  j = (i - 1 + tabs.length) % tabs.length;
                else if (e.key === "Home") j = 0;
                else if (e.key === "End") j = tabs.length - 1;
                if (j !== null) {
                  e.preventDefault();
                  tabRefs.current[j]?.focus();
                  setActive(tabs[j]!);
                }
              }}
              className={`cursor-pointer border-b-2 px-3.5 py-2 text-tt-md font-semibold focus-visible:rounded-t-md focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-tt-navy ${
                on
                  ? "border-tt-gold text-tt-navy"
                  : "border-transparent text-tt-muted hover:text-tt-navy"
              }`}
            >
              {tab}
            </button>
          );
        })}
      </div>

      <div
        role="tabpanel"
        id="panel-Employees"
        aria-labelledby="tab-Employees"
        hidden={active !== "Employees"}
      >
        <EmployeesTab role={role} meId={meId} profiles={profiles} notify={push} />
      </div>

      <div
        role="tabpanel"
        id="panel-Roles"
        aria-labelledby="tab-Roles"
        hidden={active !== "Roles"}
      >
        <TeachNote>
          Role capabilities are fixed in v1 with five seeded roles:{" "}
          <b>Super Admin</b>, <b>admin</b>, <b>sales</b>, <b>ops</b>, <b>HR</b>.
          RLS enforces the same map at the database layer — the UI never widens
          access.
        </TeachNote>
        <ComingCard title="Role × permission matrix">
          1) The five roles above are already enforced by the database. 2) The
          read-only permission matrix view arrives later this sprint.
        </ComingCard>
      </div>

      {canRoute && (
        <div
          role="tabpanel"
          id="panel-Lead routing"
          aria-labelledby="tab-Lead routing"
          hidden={active !== "Lead routing"}
        >
          <RoutingTab
            rules={rules}
            salesOptions={salesOptions}
            profileNames={profileNames}
            notify={push}
          />
        </div>
      )}

      <div
        role="tabpanel"
        id="panel-Templates"
        aria-labelledby="tab-Templates"
        hidden={active !== "Templates"}
      >
        <div className="grid grid-cols-2 items-start gap-3.5 max-[900px]:grid-cols-1">
          <TaskTemplatesCard templates={taskTemplates} canEdit={canRoute} />
          <ComingCard title="WhatsApp message templates">
            1) Payment reminders and follow-ups use seeded templates. 2) They
            appear here once messaging ships this sprint.
          </ComingCard>
          <ComingCard title="Proposal terms blocks">
            1) Standard T&amp;C, cancellation policy and payment schedule
            blocks are seeded. 2) They appear here once proposals ship this
            sprint.
          </ComingCard>
        </div>
      </div>

      <div
        role="tabpanel"
        id="panel-Compliance"
        aria-labelledby="tab-Compliance"
        hidden={active !== "Compliance"}
      >
        <div className="grid grid-cols-2 items-start gap-3.5 max-[900px]:grid-cols-1">
          {isSA && <IdSequencesCard sequences={sequences} notify={push} />}
          {isSA && (
            <DocNumberingCard fy={fy} docSequences={docSequences} notify={push} />
          )}
          <TaxRulesCard taxRules={taxRules} fy={fy} canEdit={isSA} notify={push} />
          <PoliciesCard />
          {compliance && (
            <>
              <ConsentCard rows={compliance.consents} granted={compliance.granted} withdrawn={compliance.withdrawn} />
              <DsrCard rows={compliance.dsr} today={compliance.today} />
              <AuditCard rows={compliance.audit} />
            </>
          )}
        </div>
      </div>

      {toasts.length > 0 && (
        <div className="fixed right-5 bottom-5 z-110 flex flex-col gap-2">
          {toasts.map((t) => (
            <div
              key={t.id}
              role="status"
              className={`max-w-[380px] rounded-tt-sm px-3.5 py-2.5 text-tt-md font-semibold text-white shadow-tt-modal ${
                t.tone === "ok" ? "bg-tt-green" : "bg-tt-red"
              }`}
            >
              {t.msg}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
