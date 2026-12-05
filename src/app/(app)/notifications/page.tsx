import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import {
  markAllNotificationsRead,
  openNotification,
} from "@/components/shell/notification-actions";
import { istDate, todayIST } from "../bookings/format";

export const metadata: Metadata = { title: "Notifications — Travis" };

type Note = {
  id: string;
  title: string;
  body: string | null;
  read_at: string | null;
  created_at: string;
};

function dayLabel(day: string, today: string, yesterday: string): string {
  if (day === today) return "Today";
  if (day === yesterday) return "Yesterday";
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function time(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  });
}

// ponytail: latest 200 only — add range() paging like /customers if staff need older ones
export default async function NotificationsPage() {
  const supabase = await createClient();
  const { data } = await supabase
    .from("notifications")
    .select("id, title, body, read_at, created_at")
    .order("created_at", { ascending: false })
    .limit(200);
  const notes = (data ?? []) as Note[];
  const unread = notes.filter((n) => !n.read_at).length;

  const today = todayIST();
  const y = new Date(`${today}T00:00:00Z`);
  y.setUTCDate(y.getUTCDate() - 1);
  const yesterday = y.toISOString().slice(0, 10);

  // rows are newest first, so grouping in order keeps the days newest first
  const days = new Map<string, Note[]>();
  for (const n of notes) {
    const d = istDate(n.created_at);
    days.set(d, [...(days.get(d) ?? []), n]);
  }

  return (
    <>
      <div className="mb-[18px] flex items-center justify-between">
        <div>
          <h1 className="text-tt-h1 font-semibold">Notifications</h1>
          <p className="mt-[2px] text-tt-md text-tt-muted">
            {unread} unread
          </p>
        </div>
        {unread > 0 && (
          <form action={markAllNotificationsRead}>
            <button className="rounded-tt-sm border border-tt-line bg-white px-3 py-[7px] text-tt-sm font-semibold hover:border-tt-navy">
              Mark all read
            </button>
          </form>
        )}
      </div>
      {notes.length === 0 ? (
        <Card>
          <EmptyState title="Nothing yet.">
            Proposal views, payments due and task alerts show up here.
          </EmptyState>
        </Card>
      ) : (
        <div className="flex flex-col gap-4">
          {[...days].map(([day, list]) => (
            <Card key={day} title={dayLabel(day, today, yesterday)}>
              <ul>
                {list.map((n) => (
                  <li key={n.id} className="border-b border-tt-line-soft last:border-0">
                    <form action={openNotification}>
                      <input type="hidden" name="id" value={n.id} />
                      <button className="flex w-full gap-2 px-1 py-2.5 text-left hover:bg-tt-cream">
                        <span
                          className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${n.read_at ? "" : "bg-tt-red"}`}
                          aria-label={n.read_at ? undefined : "Unread"}
                        />
                        <span className="min-w-0 flex-1">
                          <span className={`block text-tt-md ${n.read_at ? "" : "font-semibold"}`}>
                            {n.title}
                          </span>
                          {n.body && (
                            <span className="block text-tt-sm text-tt-muted">{n.body}</span>
                          )}
                        </span>
                        <span className="shrink-0 text-tt-xs text-tt-muted">
                          {time(n.created_at)}
                        </span>
                      </button>
                    </form>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
