"use client";

import { useActionState, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { keepValues } from "@/lib/forms";
import { addVendor, type ActionState } from "./actions";
import { CATEGORY_LABEL, VENDOR_CATEGORIES } from "./format";

export const FIELD_LABEL =
  "mb-[5px] block text-tt-caption font-semibold tracking-[0.04em] text-tt-muted uppercase";
export const FIELD_INPUT =
  "w-full rounded-tt-sm border border-tt-line bg-white px-3 py-2 text-tt-md text-tt-ink placeholder:text-tt-muted focus:border-tt-gold focus:shadow-[0_0_0_3px_var(--color-tt-gold-soft)] focus:outline-none";

export type VendorValues = {
  name: string;
  category: string;
  city: string | null;
  phone: string | null;
  email: string | null;
  gstin: string | null;
  notes: string | null;
};

/** Field set shared by Add vendor and the detail page's edit form. */
export function VendorFields({ v }: { v?: VendorValues }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <div className="col-span-2">
        <label className={FIELD_LABEL} htmlFor="vf-name">Name</label>
        <input id="vf-name" name="name" required maxLength={160} defaultValue={v?.name} className={FIELD_INPUT} placeholder="e.g. Taj Holiday Village" />
      </div>
      <div>
        <label className={FIELD_LABEL} htmlFor="vf-category">Category</label>
        <select id="vf-category" name="category" required defaultValue={v?.category ?? ""} className={FIELD_INPUT}>
          <option value="" disabled>Pick…</option>
          {VENDOR_CATEGORIES.map((c) => (
            <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>
          ))}
        </select>
      </div>
      <div>
        <label className={FIELD_LABEL} htmlFor="vf-city">City</label>
        <input id="vf-city" name="city" defaultValue={v?.city ?? ""} className={FIELD_INPUT} placeholder="e.g. Goa" />
      </div>
      <div>
        <label className={FIELD_LABEL} htmlFor="vf-phone">Phone</label>
        <input id="vf-phone" name="phone" inputMode="tel" defaultValue={v?.phone ?? ""} className={FIELD_INPUT} />
      </div>
      <div>
        <label className={FIELD_LABEL} htmlFor="vf-email">Email</label>
        <input id="vf-email" name="email" type="email" defaultValue={v?.email ?? ""} className={FIELD_INPUT} />
      </div>
      <div className="col-span-2">
        <label className={FIELD_LABEL} htmlFor="vf-gstin">GSTIN (optional)</label>
        <input id="vf-gstin" name="gstin" maxLength={15} defaultValue={v?.gstin ?? ""} className={FIELD_INPUT} placeholder="22AAAAA0000A1Z5" />
      </div>
      <div className="col-span-2">
        <label className={FIELD_LABEL} htmlFor="vf-notes">Notes</label>
        <textarea id="vf-notes" name="notes" rows={2} defaultValue={v?.notes ?? ""} className={FIELD_INPUT} placeholder="Payment terms, rooms, who to call after hours…" />
      </div>
    </div>
  );
}

export function AddVendorModal() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState<ActionState & { id?: string }, FormData>(
    async (prev, formData) => {
      const next = await addVendor(prev, formData);
      if (next.ok && next.id) router.push(`/vendors/${next.id}`);
      return next;
    },
    {},
  );

  return (
    <>
      <Button variant="gold" onClick={() => setOpen(true)}>+ Add vendor</Button>
      {open && (
        <div
          className="fixed inset-0 z-100 flex items-center justify-center bg-[rgba(18,32,58,0.45)] p-5"
          onClick={(e) => {
            if (e.target === e.currentTarget && !pending) setOpen(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && !pending) setOpen(false);
          }}
        >
          <div role="dialog" aria-modal="true" aria-labelledby="add-vendor-title" className="max-h-full w-full overflow-y-auto max-w-[520px] rounded-tt bg-white p-5 shadow-tt-modal">
            <h2 id="add-vendor-title" className="mb-3.5 text-[17px] font-semibold">Add vendor</h2>
            <form action={formAction} onSubmit={keepValues(formAction)}>
              <VendorFields />
              {state.error && (
                <div role="alert" className="mt-3 text-tt-caption font-semibold text-tt-red">{state.error}</div>
              )}
              <div className="mt-[18px] flex justify-end gap-2">
                <Button variant="ghost" type="button" onClick={() => setOpen(false)} disabled={pending}>Cancel</Button>
                <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save vendor"}</Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
