"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/Button";
import type { Role } from "@/lib/auth";
import { deleteEmployee, inviteEmployee, type AccessLinkResult } from "./actions";

const FIELD_LABEL =
  "mb-[5px] block text-tt-caption font-semibold tracking-[0.04em] text-tt-muted uppercase";
const FIELD_INPUT =
  "w-full rounded-tt-sm border border-tt-line bg-white px-3 py-2 text-tt-md text-tt-ink placeholder:text-tt-muted focus:border-tt-gold focus:shadow-[0_0_0_3px_var(--color-tt-gold-soft)] focus:outline-none";

const ROLE_LABEL: Record<Role, string> = {
  super_admin: "Super Admin",
  admin: "Admin",
  sales: "Sales",
  ops: "Operations",
  hr: "HR",
};

export type AccessLink = Extract<AccessLinkResult, { ok: true }>;

function ModalFrame({
  labelledBy,
  onClose,
  children,
}: {
  labelledBy: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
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
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        className="max-h-full w-full overflow-y-auto max-w-[520px] rounded-tt bg-white p-5 text-left shadow-tt-modal"
      >
        {children}
      </div>
    </div>
  );
}

/** Invite button + form modal. Roles offered = what the caller may grant. */
export function InviteEmployeeButton({
  callerRole,
  onInvited,
}: {
  callerRole: Role;
  onInvited: (link: AccessLink) => void;
}) {
  const roles: Role[] =
    callerRole === "super_admin" ? ["sales", "ops", "hr", "admin"] : ["sales"];
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const submit = (fd: FormData) =>
    startTransition(async () => {
      setError(null);
      const res = await inviteEmployee({
        name: String(fd.get("name") ?? ""),
        email: String(fd.get("email") ?? ""),
        role: String(fd.get("role") ?? "sales") as Role,
      });
      if (!res.ok) return setError(res.error);
      setOpen(false);
      onInvited(res);
    });

  return (
    <>
      <Button variant="gold" size="sm" onClick={() => setOpen(true)}>
        + Invite employee
      </Button>
      {open && (
        <ModalFrame labelledBy="invite-title" onClose={() => setOpen(false)}>
          <h2 id="invite-title" className="mb-1.5 text-[17px] font-semibold">
            Invite employee
          </h2>
          <p className="mb-3.5 text-tt-md text-tt-muted">
            Creates an active account and gives you a one-time link to share.
            They open it and set their own password.
          </p>
          {error && (
            <div
              role="alert"
              className="mb-3.5 rounded-tt-sm border border-[#F1C9C4] bg-[#FDF1EF] px-3 py-2 text-tt-md text-tt-red"
            >
              {error}
            </div>
          )}
          <form action={submit}>
            <div className="mb-3.5">
              <label className={FIELD_LABEL} htmlFor="inv-name">
                Name
              </label>
              <input id="inv-name" name="name" required maxLength={100} className={FIELD_INPUT} placeholder="Full name" autoFocus />
            </div>
            <div className="mb-3.5">
              <label className={FIELD_LABEL} htmlFor="inv-email">
                Work email
              </label>
              <input id="inv-email" name="email" type="email" required className={FIELD_INPUT} placeholder="name@triptoniq.com" />
            </div>
            <div className="mb-4">
              <label className={FIELD_LABEL} htmlFor="inv-role">
                Role
              </label>
              <select id="inv-role" name="role" defaultValue="sales" className={FIELD_INPUT}>
                {roles.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABEL[r]}
                  </option>
                ))}
              </select>
              {callerRole === "admin" && (
                <p className="mt-1 text-tt-caption text-tt-muted">
                  Admins invite Sales only — the Super Admin can change roles afterwards.
                </p>
              )}
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="gold" disabled={pending}>
                {pending ? "Creating…" : "Create invite link"}
              </Button>
            </div>
          </form>
        </ModalFrame>
      )}
    </>
  );
}

/** Delete button + typed-email confirm. The server re-checks role and records. */
export function DeleteEmployeeButton({
  employee,
  onDeleted,
}: {
  employee: { id: string; name: string; email: string };
  onDeleted: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const matches = typed.trim().toLowerCase() === employee.email.toLowerCase();

  const close = () => {
    setOpen(false);
    setTyped("");
    setError(null);
  };
  const confirm = () =>
    startTransition(async () => {
      setError(null);
      const res = await deleteEmployee(employee.id);
      if (!res.ok) return setError(res.error);
      close();
      onDeleted();
    });

  return (
    <>
      <Button variant="ghost-danger" size="sm" onClick={() => setOpen(true)}>
        Delete
      </Button>
      {open && (
        <ModalFrame labelledBy="delete-emp-title" onClose={close}>
          <h2 id="delete-emp-title" className="mb-1.5 text-[17px] font-semibold">
            Delete {employee.name}?
          </h2>
          <p className="mb-3.5 text-tt-md text-tt-muted">
            Removes their login and profile for good. Only works for someone with
            no records in the CRM (e.g. a wrong-email invite) — anyone who has
            worked on enquiries, bookings or payments must be{" "}
            <b className="text-tt-ink">deactivated</b> instead.
          </p>
          {error && (
            <div
              role="alert"
              className="mb-3.5 rounded-tt-sm border border-[#F1C9C4] bg-[#FDF1EF] px-3 py-2 text-tt-md text-tt-red"
            >
              {error}
            </div>
          )}
          <label className={FIELD_LABEL} htmlFor="del-emp-email">
            Type {employee.email} to confirm
          </label>
          <input
            id="del-emp-email"
            className={`${FIELD_INPUT} mb-4`}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
            autoFocus
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button variant="danger" disabled={!matches || pending} onClick={confirm}>
              {pending ? "Deleting…" : "Delete employee"}
            </Button>
          </div>
        </ModalFrame>
      )}
    </>
  );
}

/** Shows a freshly minted one-time link. Never stored — this is the only view. */
export function AccessLinkModal({ link, onClose }: { link: AccessLink; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const isInvite = link.kind === "invite";
  const message = isInvite
    ? `Hi ${link.name.split(/\s+/)[0]}, you've been invited to Travis, TripToniq's CRM. Open this link to set your password (one-time link, expires soon): ${link.link}`
    : `Hi ${link.name.split(/\s+/)[0]}, here is your Travis password reset link (one-time, expires soon): ${link.link}`;
  const subject = isInvite ? "Your Travis invite" : "Reset your Travis password";

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link.link);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard unavailable — user can select the input text */
    }
  };

  return (
    <ModalFrame labelledBy="access-link-title" onClose={onClose}>
      <h2 id="access-link-title" className="mb-1.5 text-[17px] font-semibold">
        {isInvite ? "Invite link" : "Password reset link"} for {link.name}
      </h2>
      <p className="mb-3.5 text-tt-md text-tt-muted">
        <b className="text-tt-red">Shown once, works once.</b> Send it only to{" "}
        <b className="text-tt-ink">{link.email}</b> — whoever opens it signs in
        as them. It expires in about an hour; make a new one from the Team
        list if it lapses.
      </p>
      <div className="mb-3.5 flex gap-1.5">
        <input
          readOnly
          value={link.link}
          aria-label="One-time access link"
          onFocus={(e) => e.currentTarget.select()}
          className="flex-1 rounded-tt-sm border border-tt-line bg-white px-3 py-2 font-mono text-[11.5px] text-tt-ink focus:border-tt-gold focus:outline-none"
        />
        <Button variant="ghost" size="sm" onClick={copy}>
          {copied ? "✓ Copied" : "Copy"}
        </Button>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <a
          href={`mailto:${link.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(message)}`}
          className="rounded-tt-sm border border-tt-line bg-white px-4 py-[9px] font-ui text-tt-md font-semibold text-tt-navy hover:brightness-108"
        >
          Email it
        </a>
        <a
          href={`https://wa.me/?text=${encodeURIComponent(message)}`}
          target="_blank"
          rel="noopener noreferrer"
          className="rounded-tt-sm border border-tt-line bg-white px-4 py-[9px] font-ui text-tt-md font-semibold text-tt-navy hover:brightness-108"
        >
          WhatsApp it
        </a>
        <Button variant="gold" onClick={onClose}>
          Done
        </Button>
      </div>
    </ModalFrame>
  );

}
