"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import {
  Crosshair,
  Users,
  Calculator,
  EnvelopeSimple,
  CalendarCheck,
  CalendarDots,
  ListChecks,
  Storefront,
  MapTrifold,
  CurrencyInr,
  Gear,
  Bell,
  SignOut,
  SquaresFour,
  type Icon,
} from "@phosphor-icons/react";
import { signOut } from "@/app/login/actions";
import { initials } from "@/app/(app)/customers/format";

const NAV: { group: string; items: { href: string; label: string; icon: Icon }[] }[] = [
  {
    group: "OVERVIEW",
    items: [
      { href: "/dashboard", label: "Dashboard", icon: SquaresFour },
      { href: "/calendar", label: "Calendar", icon: CalendarDots },
    ],
  },
  {
    group: "SELL",
    items: [
      { href: "/leads", label: "Leads", icon: Crosshair },
      { href: "/customers", label: "Customers", icon: Users },
      { href: "/calculator", label: "Calculator", icon: Calculator },
      { href: "/proposals", label: "Proposals", icon: EnvelopeSimple },
    ],
  },
  {
    group: "DELIVER",
    items: [
      { href: "/trips", label: "Trips", icon: MapTrifold },
      { href: "/tasks", label: "Tasks", icon: ListChecks },
      { href: "/bookings", label: "Bookings", icon: CalendarCheck },
      { href: "/vendors", label: "Vendors", icon: Storefront },
    ],
  },
  { group: "MONEY", items: [{ href: "/invoices", label: "Invoices", icon: CurrencyInr }] },
  {
    group: "ADMIN",
    items: [
      { href: "/notifications", label: "Notifications", icon: Bell },
      { href: "/settings", label: "Settings", icon: Gear },
    ],
  },
];

export function Sidebar({
  name,
  roleLabel,
}: {
  name: string;
  roleLabel: string;
}) {
  const pathname = usePathname();
  // closes the mobile drawer (the #nav-toggle checkbox in the (app) layout)
  const closeNav = () => {
    const toggle = document.getElementById("nav-toggle") as HTMLInputElement | null;
    if (toggle) toggle.checked = false;
  };

  return (
    <aside className="fixed inset-y-0 left-0 z-40 flex w-[224px] shrink-0 -translate-x-full flex-col bg-tt-navy text-[#D7DCE7] transition-transform peer-checked:translate-x-0 md:static md:translate-x-0">
      <div className="flex items-center gap-2.5 px-[18px] pt-5 pb-3.5">
        <Link href="/dashboard" onClick={closeNav} className="block">
          <Image
            src="/brand/logo-wordmark-dark.svg"
            alt="TripToniq"
            width={180}
            height={40}
            className="block w-[180px]"
            priority
          />
          <small className="mt-[5px] block text-tt-xxs tracking-[0.12em] text-tt-side-fg-dim">
            Travis · v1
          </small>
        </Link>
      </div>
      <nav className="flex-1 overflow-y-auto px-2.5 pt-1 pb-4">
        {NAV.map(({ group, items }) => (
          <div key={group}>
            <div className="px-2.5 pt-4 pb-1.5 text-tt-xxs font-semibold tracking-[0.14em] text-tt-side-grp">
              {group}
            </div>
            {items.map(({ href, label, icon: IconComponent }) => {
              const active = pathname === href || pathname.startsWith(href + "/");
              return (
                <Link
                  key={href}
                  href={href}
                  onClick={closeNav}
                  className={`mb-px flex items-center gap-[9px] rounded-tt-sm px-2.5 py-2 text-[13.5px] font-medium ${
                    active
                      ? "bg-tt-navy-deep text-tt-gold shadow-[inset_3px_0_0_var(--color-tt-gold)]"
                      : "text-tt-side-fg hover:bg-tt-navy-deep hover:text-white"
                  }`}
                >
                  <span className="flex w-[17px] justify-center opacity-85">
                    <IconComponent size={15} />
                  </span>
                  {label}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>
      <div className="flex items-center gap-2.5 border-t border-white/8 px-4 py-3">
        <div className="grid h-[30px] w-[30px] place-items-center rounded-full bg-tt-gold text-tt-sm font-bold text-tt-navy">
          {initials(name)}
        </div>
        <div className="min-w-0 flex-1">
          <b className="block truncate text-[12.5px] font-bold text-white">
            {name}
          </b>
          <small className="block text-[10.5px] text-tt-side-fg-dim">
            {roleLabel}
          </small>
        </div>
        <form action={signOut}>
          <button
            type="submit"
            aria-label="Sign out"
            title="Sign out"
            className="flex cursor-pointer items-center p-1 text-tt-side-fg-dim hover:text-white"
          >
            <SignOut size={15} />
          </button>
        </form>
      </div>
    </aside>
  );
}
