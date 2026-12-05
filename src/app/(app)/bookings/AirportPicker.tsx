"use client";

import { useId, useRef, useState } from "react";
import { airportByCode, airportLabel, searchAirports, type Airport } from "@/lib/airports";

const INPUT =
  "w-full rounded-tt-sm border border-tt-line bg-white px-3 py-2 text-tt-md text-tt-ink placeholder:text-tt-muted focus:border-tt-gold focus:shadow-[0_0_0_3px_var(--color-tt-gold-soft)] focus:outline-none";

/**
 * Flight-site style airport combobox: type a city, code or airport name,
 * pick from the list (↑/↓ + Enter, or click). Value is the IATA code.
 */
export function AirportPicker({
  label,
  value,
  onChange,
  exclude,
  disabled,
  allowAnyCode,
}: {
  label: string;
  value: string | null;
  onChange: (code: string | null) => void;
  exclude?: string | null; // hide the airport picked on the other side
  disabled?: boolean;
  /** also offer a typed 3-letter code that isn't in our airport list */
  allowAnyCode?: boolean;
}) {
  const id = useId();
  const selected = airportByCode(value);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const options = open
    ? searchAirports(query, 9).filter((a) => a.code !== exclude).slice(0, 8)
    : [];
  const typed = query.trim().toUpperCase();
  if (allowAnyCode && /^[A-Z]{3}$/.test(typed) && typed !== exclude && !options.some((a) => a.code === typed))
    options.push({ code: typed, city: typed, name: "Use this airport code", country: "" });

  const pick = (a: Airport) => {
    onChange(a.code);
    setQuery("");
    setOpen(false);
  };

  return (
    <div className="relative">
      <label htmlFor={id} className="mb-[5px] block text-tt-caption font-semibold tracking-[0.04em] text-tt-muted uppercase">
        {label}
      </label>
      <input
        id={id}
        ref={inputRef}
        role="combobox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        className={INPUT}
        disabled={disabled}
        autoComplete="off"
        // show the picked airport until the user starts typing
        value={open ? query : selected ? airportLabel(selected) : (value ?? "")}
        placeholder="City or airport"
        onFocus={() => {
          setQuery("");
          setActive(0);
          setOpen(true);
        }}
        onBlur={() => setOpen(false)}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (!open) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((i) => Math.min(i + 1, options.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => Math.max(i - 1, 0));
          } else if (e.key === "Enter" && options[active]) {
            e.preventDefault();
            pick(options[active]);
            inputRef.current?.blur();
          } else if (e.key === "Escape") {
            // close the list only, not the whole modal
            e.stopPropagation();
            e.nativeEvent.stopImmediatePropagation();
            setOpen(false);
          }
        }}
      />
      {open && (
        <ul
          id={`${id}-list`}
          role="listbox"
          className="absolute right-0 left-0 z-20 mt-1 max-h-[280px] overflow-y-auto rounded-tt-sm border border-tt-line bg-white shadow-tt-modal"
        >
          {options.length === 0 ? (
            <li className="px-3 py-2 text-tt-md text-tt-muted">No airport found</li>
          ) : (
            options.map((a, i) => (
              <li
                key={a.code}
                role="option"
                aria-selected={i === active}
                // mousedown, not click: fires before the input's blur closes the list
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(a);
                  inputRef.current?.blur();
                }}
                onMouseEnter={() => setActive(i)}
                className={`flex cursor-pointer items-center justify-between gap-3 px-3 py-2 ${
                  i === active ? "bg-tt-gold-soft" : ""
                }`}
              >
                <span className="min-w-0">
                  <span className="block text-tt-md font-semibold">{a.city}</span>
                  <span className="block truncate text-tt-caption text-tt-muted">
                    {[a.name, a.country].filter(Boolean).join(", ")}
                  </span>
                </span>
                <span className="shrink-0 rounded-tt-sm border border-tt-line px-1.5 py-0.5 text-tt-caption font-semibold tracking-[0.04em]">
                  {a.code}
                </span>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
