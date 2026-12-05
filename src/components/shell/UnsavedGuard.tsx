"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";

/**
 * "Leave this page?" for the whole app. A field the user typed into or changed
 * marks the page unsaved while it is still on screen; submitting a form, a
 * page's own markClean() or moving to another page clears it.
 * Not counted: fields outside [data-guard-root], GET forms (search/filter) and
 * anything inside [data-guard-ignore] (filters, controls that act at once).
 * Caught: links, the top-bar Back (confirmLeave), browser/phone back (one
 * extra history entry while unsaved), and reload/close (the browser's own
 * dialog — its text can't be changed).
 * A button-only change (chips, steppers) isn't a field, so it isn't counted;
 * such a page calls markDirty() / markClean() itself (task Save bar does).
 */

const edited = new Set<Element>();
let sentinel: string | null = null; // URL of the extra history entry, while it's on top
let skipPop = false;
let ask: ((leave: () => void) => void) | null = null;

function isDirty() {
  for (const el of edited) if (!el.isConnected) edited.delete(el);
  return edited.size > 0;
}

/** Mark the page unsaved for a change that isn't a field (stays until markClean). */
export function markDirty() {
  edited.add(document.body);
  pushSentinel();
}

/** Call after a save that keeps the values on screen (no <form> submit). */
export function markClean() {
  edited.clear();
}

/** Run `leave` now, or after the user confirms leaving unsaved changes. */
export function confirmLeave(leave: () => void) {
  const go = () => {
    edited.clear();
    dropSentinel(leave);
  };
  if (isDirty() && ask) ask(go);
  else go();
}

// Step back over our extra history entry first, so it never lingers in history.
function dropSentinel(then: () => void) {
  if (sentinel !== location.href) {
    sentinel = null;
    then();
    return;
  }
  sentinel = null;
  skipPop = true;
  addEventListener("popstate", () => setTimeout(then, 0), { once: true });
  history.back();
}

function pushSentinel() {
  if (sentinel) return;
  history.pushState(history.state, "", location.href);
  sentinel = location.href;
}

export function UnsavedGuard() {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, setPending] = useState<(() => void) | null>(null);

  useEffect(() => {
    ask = (leave) => setPending(() => leave);
    return () => {
      ask = null;
    };
  }, []);

  // new page, nothing edited yet (our history entry, if any, is behind us now)
  useEffect(() => {
    edited.clear();
    sentinel = null;
  }, [pathname]);

  useEffect(() => {
    const onEdit = (e: Event) => {
      const el = e.target as Element;
      if (!el.closest?.("[data-guard-root]") || el.closest("[data-guard-ignore]")) return;
      // search/filter forms: method="get" or a plain URL action (form.method
      // can't tell: it reads "get" for every form without the attribute)
      const form = (el as HTMLInputElement).form;
      if (form && (form.getAttribute("method")?.toLowerCase() === "get" || form.getAttribute("action")?.startsWith("/"))) return;
      edited.add(el);
      pushSentinel();
    };
    const onSubmit = () => edited.clear();

    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element).closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin) return;
      if (url.pathname === location.pathname && url.search === location.search) return;
      if (!isDirty() && sentinel !== location.href) return; // nothing to guard or tidy
      e.preventDefault();
      e.stopPropagation();
      confirmLeave(() => router.push(url.pathname + url.search + url.hash));
    };

    const onPop = () => {
      if (skipPop) {
        skipPop = false;
        return;
      }
      if (sentinel !== location.href) return; // not our entry being popped
      sentinel = null;
      if (!isDirty()) {
        history.back(); // saved since; finish the back the user asked for
        return;
      }
      ask?.(() => {
        edited.clear();
        history.back();
      });
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isDirty()) e.preventDefault();
    };

    document.addEventListener("input", onEdit, true);
    document.addEventListener("change", onEdit, true);
    document.addEventListener("submit", onSubmit, true);
    window.addEventListener("click", onClick, true);
    window.addEventListener("popstate", onPop);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      document.removeEventListener("input", onEdit, true);
      document.removeEventListener("change", onEdit, true);
      document.removeEventListener("submit", onSubmit, true);
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [router]);

  if (!pending) return null;
  // after a browser back, staying puts the extra history entry back
  const stay = () => {
    setPending(null);
    if (isDirty()) pushSentinel();
  };
  return (
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center bg-[rgba(18,32,58,0.45)] p-5"
      onClick={(e) => e.target === e.currentTarget && stay()}
      onKeyDown={(e) => e.key === "Escape" && stay()}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="unsaved-title"
        aria-describedby="unsaved-body"
        className="w-full max-w-[400px] rounded-tt border border-tt-line bg-white p-5 shadow-tt-pop"
      >
        <h2 id="unsaved-title" className="mb-1.5 text-[17px]">
          Leave this page?
        </h2>
        <p id="unsaved-body" className="mb-4 text-tt-md text-tt-muted">
          You&apos;ve entered details that aren&apos;t saved yet. They&apos;ll be lost if you
          leave.
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost-danger" onClick={() => {
            const leave = pending;
            setPending(null);
            leave();
          }}>
            Leave anyway
          </Button>
          <Button autoFocus onClick={stay}>
            Stay and save
          </Button>
        </div>
      </div>
    </div>
  );
}
