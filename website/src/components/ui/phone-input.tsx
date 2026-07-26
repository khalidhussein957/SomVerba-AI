"use client";

import { Check, ChevronDown, Search } from "lucide-react";
import {
  forwardRef,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { cn } from "@/lib/utils";
import { countries, getCountry, isoToFlag } from "@/lib/countries";

export type PhoneInputProps = {
  /** ISO code of the currently selected country, e.g. "SO" */
  country: string;
  /** Called when the user picks a different country */
  onCountryChange: (iso: string) => void;
  /** The local (national) portion of the number, digits only */
  number: string;
  /** Called when the user types in the number input */
  onNumberChange: (digits: string) => void;
  /** Passed through to the number input */
  disabled?: boolean;
  /** Placeholder for the number input */
  placeholder?: string;
  /** Optional accessibility label */
  ariaLabel?: string;
  /** Called when the number input blurs. Useful for triggering validation. */
  onBlur?: () => void;
  /** Extra classes on the outer wrapper */
  className?: string;
  /** Marks the number input as aria-invalid */
  invalid?: boolean;
};

export const PhoneInput = forwardRef<HTMLInputElement, PhoneInputProps>(
  function PhoneInput(
    {
      country,
      onCountryChange,
      number,
      onNumberChange,
      disabled,
      placeholder = "Phone number",
      ariaLabel = "Phone number",
      onBlur,
      className,
      invalid,
    },
    ref,
  ) {
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState("");
    const wrapperRef = useRef<HTMLDivElement | null>(null);
    const searchRef = useRef<HTMLInputElement | null>(null);

    const selected = getCountry(country) ?? countries[0];

    // Close the popover when clicking outside.
    useEffect(() => {
      if (!open) return;
      const handler = (event: MouseEvent) => {
        if (!wrapperRef.current) return;
        if (!wrapperRef.current.contains(event.target as Node)) {
          setOpen(false);
        }
      };
      document.addEventListener("mousedown", handler);
      return () => document.removeEventListener("mousedown", handler);
    }, [open]);

    // Focus the search box when the popover opens.
    useEffect(() => {
      if (open) {
        // Wait one tick so the element is mounted.
        window.setTimeout(() => searchRef.current?.focus(), 0);
      } else {
        setQuery("");
      }
    }, [open]);

    const filtered = useMemo(() => {
      const q = query.trim().toLowerCase();
      if (!q) return countries;
      return countries.filter((c) => {
        return (
          c.name.toLowerCase().includes(q) ||
          c.code.toLowerCase().includes(q) ||
          c.dial.includes(q) ||
          c.dial.slice(1).includes(q)
        );
      });
    }, [query]);

    return (
      <div
        ref={wrapperRef}
        className={cn(
          "relative flex h-10 items-stretch rounded-md border border-input bg-background focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2",
          invalid && "border-destructive",
          className,
        )}
      >
        {/* Country trigger */}
        <button
          type="button"
          disabled={disabled}
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className={cn(
            "flex items-center gap-1.5 rounded-l-md border-r border-input px-3 text-sm font-medium text-foreground transition hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60",
          )}
        >
          <span aria-hidden className="text-base leading-none">
            {isoToFlag(selected.code)}
          </span>
          <span className="tabular-nums text-muted-foreground">
            {selected.dial}
          </span>
          <ChevronDown className="size-3.5 text-muted-foreground" />
        </button>

        {/* Number input */}
        <input
          ref={ref}
          type="tel"
          inputMode="numeric"
          autoComplete="tel-national"
          value={number}
          onChange={(e) =>
            onNumberChange(e.target.value.replace(/[^\d]/g, ""))
          }
          onBlur={onBlur}
          disabled={disabled}
          aria-label={ariaLabel}
          aria-invalid={invalid || undefined}
          placeholder={placeholder}
          className="min-w-0 flex-1 rounded-r-md bg-transparent px-3 text-base outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-60 md:text-sm"
        />

        {/* Popover */}
        {open && (
          <div className="absolute left-0 top-full z-30 mt-2 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-md border border-border bg-popover text-popover-foreground shadow-lg">
            <div className="flex items-center gap-2 border-b border-border px-3">
              <Search className="size-4 text-muted-foreground" />
              <input
                ref={searchRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search country or code"
                className="h-10 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              />
            </div>
            <ul
              role="listbox"
              className="max-h-64 overflow-y-auto py-1"
              // Keep native scrolling; the sitewide hide-scrollbar rule
              // still applies via body-level CSS.
            >
              {filtered.length === 0 ? (
                <li className="px-3 py-2 text-sm text-muted-foreground">
                  No matches
                </li>
              ) : (
                filtered.map((c) => {
                  const isSelected = c.code === selected.code;
                  return (
                    <li key={c.code}>
                      <button
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onClick={() => {
                          onCountryChange(c.code);
                          setOpen(false);
                        }}
                        className={cn(
                          "flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition hover:bg-muted",
                          isSelected && "bg-muted",
                        )}
                      >
                        <span aria-hidden className="text-base leading-none">
                          {isoToFlag(c.code)}
                        </span>
                        <span className="flex-1 truncate text-foreground">
                          {c.name}
                        </span>
                        <span className="tabular-nums text-muted-foreground">
                          {c.dial}
                        </span>
                        {isSelected && (
                          <Check className="size-4 text-primary" />
                        )}
                      </button>
                    </li>
                  );
                })
              )}
            </ul>
          </div>
        )}
      </div>
    );
  },
);
