import { Suspense } from "react";
import { Bell, List } from "@phosphor-icons/react/dist/ssr";
import { createClient } from "@/lib/supabase/server";
import { BackButton } from "./BackButton";
import { ClickAwayDetails } from "./ClickAwayDetails";
import {
  markAllNotificationsRead,
  openNotification,
} from "./notification-actions";

type Note = {
  id: string;
  title: string;
  body: string | null;
  read_at: string | null;
  created_at: string;
};

function when(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  });
}

/** Top bar renders at once; the bell streams in (its syncs + reads no longer
 *  hold up the page). */
export function Topbar() {
  return (
    <div className="flex h-[54px] shrink-0 items-center gap-3 border-b border-tt-line bg-white px-3 md:gap-3.5 md:px-5">
      <label
        htmlFor="nav-toggle"
        title="Menu"
        className="flex cursor-pointer p-1 text-tt-ink md:hidden"
      >
        <List size={20} aria-hidden />
      </label>
      <BackButton />
      {/* ponytail: search is a placeholder (no handler yet), so it's simply hidden on phones */}
      <div className="hidden flex-[0_1_420px] cursor-pointer justify-between rounded-tt-sm md:flex border border-tt-line bg-tt-cream px-3 py-[7px] text-tt-md text-tt-muted">
        <span>Search customers, leads, bookings…</span>
        <kbd className="rounded-[4px] border border-tt-line bg-white px-[5px] text-tt-xs">
          Ctrl K
        </kbd>
      </div>
      <div className="flex-1" />
      <Suspense
        fallback={
          <Bell
            size={15}
            aria-label="Notifications"
            className="m-1 text-tt-muted"
          />
        }
      >
        <NotificationBell />
      </Suspense>
    </div>
  );
}

async function NotificationBell() {
  const supabase = await createClient();
  // ponytail: payment-due and overdue-task rows are created when a page loads (no cron), and the
  // layout isn't re-rendered on client navigation, so the bell refreshes on a
  // full load or after a notification action. Add pg_cron + realtime if staff miss alerts.
  await Promise.all([
    supabase.rpc("sync_payment_due_notifications"),
    supabase.rpc("sync_task_notifications"),
    supabase.rpc("sync_follow_up_notifications"),
  ]);
  const [{ data: list }, { count }] = await Promise.all([
    supabase
      .from("notifications")
      .select("id, title, body, read_at, created_at")
      .order("created_at", { ascending: false })
      .limit(10),
    supabase
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .is("read_at", null),
  ]);
  const notes = (list ?? []) as Note[];
  const unread = count ?? 0;

  return (
    <ClickAwayDetails className="relative">
      <summary
        className="relative flex cursor-pointer list-none p-1 [&::-webkit-details-marker]:hidden"
        aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`}
      >
        <Bell size={15} aria-hidden />
        {unread > 0 && (
          <span className="absolute -top-[1px] -right-[3px] rounded-[8px] bg-tt-red px-1 py-px text-[9px] font-bold text-white">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </summary>
      <div className="absolute right-0 z-30 mt-2 w-[min(340px,calc(100vw-24px))] rounded-tt-sm border border-tt-line bg-white shadow-lg">
        <div className="flex items-center justify-between border-b border-tt-line px-3 py-2">
          <span className="text-tt-sm font-semibold">Notifications</span>
          {unread > 0 && (
            <form action={markAllNotificationsRead}>
              <button className="text-tt-xs text-tt-muted hover:underline">
                Mark all read
              </button>
            </form>
          )}
        </div>
        {notes.length === 0 ? (
          <p className="px-3 py-6 text-center text-tt-sm text-tt-muted">
            Nothing yet.
          </p>
        ) : (
          <ul className="max-h-[400px] overflow-y-auto">
            {notes.map((n) => (
              <li key={n.id} className="border-b border-tt-line last:border-0">
                <form action={openNotification}>
                  <input type="hidden" name="id" value={n.id} />
                  <button className="flex w-full gap-2 px-3 py-2 text-left hover:bg-tt-cream">
                    <span
                      className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${n.read_at ? "" : "bg-tt-red"}`}
                      aria-label={n.read_at ? undefined : "Unread"}
                    />
                    <span className="min-w-0">
                      <span
                        className={`block text-tt-sm ${n.read_at ? "" : "font-semibold"}`}
                      >
                        {n.title}
                      </span>
                      {n.body && (
                        <span className="block truncate text-tt-xs text-tt-muted">
                          {n.body}
                        </span>
                      )}
                      <span className="block text-tt-xxs text-tt-muted">
                        {when(n.created_at)}
                      </span>
                    </span>
                  </button>
                </form>
              </li>
            ))}
          </ul>
        )}
        <a
          href="/notifications"
          className="block border-t border-tt-line px-3 py-2 text-center text-tt-xs font-semibold text-tt-navy hover:bg-tt-cream"
        >
          View all
        </a>
      </div>
    </ClickAwayDetails>
  );
}
