"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ArrowLeft } from "@phosphor-icons/react";
import { confirmLeave } from "./UnsavedGuard";

/**
 * Top-bar "← Back": previous page inside the app (a booking opened from a
 * customer goes back to that customer). Lives in the persistent (app) layout,
 * so it can remember the in-app trail; the browser's history.length can't tell
 * a pasted link apart from in-app navigation. With no in-app trail it goes to
 * the Dashboard, so it never leaves the app.
 * ponytail: trail resets on a full page reload — fine for a Back button.
 */
export function BackButton() {
  const pathname = usePathname();
  const router = useRouter();
  const trail = useRef<string[]>([]);

  useEffect(() => {
    const t = trail.current;
    if (t[t.length - 2] === pathname) t.pop(); // came back (button or browser)
    else if (t[t.length - 1] !== pathname) t.push(pathname);
  }, [pathname]);

  if (pathname === "/dashboard") return null;

  return (
    <button
      type="button"
      onClick={() =>
        confirmLeave(() => (trail.current.length > 1 ? router.back() : router.push("/dashboard")))
      }
      className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-tt-sm border border-tt-line bg-white px-3 py-[6px] text-tt-md font-semibold text-tt-ink hover:border-tt-navy hover:text-tt-navy"
    >
      <ArrowLeft size={14} aria-hidden="true" />
      Back
    </button>
  );
}
