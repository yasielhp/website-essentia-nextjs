"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { IconChevronDown, IconCheckmark } from "@/components/ui/icons";
import {
  LIST_CLASS,
  placeList,
  type Placement,
  type Side,
} from "@/components/ui/list-placement";
import type { SelectOption } from "@/components/ui/option-select";

/** The small tag after an option's name, the same as `OptionSelect`'s. */
const BADGE =
  "bg-sand-100 text-petroleum-400 rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap";

type Props<T extends string> = {
  value: T[];
  options: SelectOption<T>[];
  onChange: (value: T[]) => void;
  id?: string;
  disabled?: boolean;
  ariaLabel?: string;
  /** Shown on the trigger when nothing is selected yet. */
  placeholder?: string;
  searchableFrom?: number;
  /**
   * The words of the filter box and of an empty result. They default to the
   * English the component has always had; a screen in another language passes
   * its own.
   */
  searchLabel?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  /** The id of a line (an error, a help) that describes the field, read after its name. */
  ariaDescribedBy?: string;
  /** The field was refused: announced as invalid, and what a form looks for to focus the first error. */
  invalid?: boolean;
  /** Starts with the list open. For a test of the list; nothing else needs it. */
  defaultOpen?: boolean;
  /**
   * Where the list opens: `"bottom"` (the default, below the button, as it
   * always was), `"top"` (above it) or `"auto"` (below unless it does not fit
   * there and fits better above, decided when it opens). The same as
   * `OptionSelect`'s.
   */
  placement?: Placement;
};

/**
 * `OptionSelect` for choices that are not exclusive.
 *
 * Same dropdown, except picking an option toggles it and leaves the list open
 * — closing after every pick would make selecting four people four trips.
 * The trigger lists the chosen labels so the selection is readable without
 * opening it.
 *
 * An option may carry a `badge` (a small tag after its name) and may be
 * `disabled`: it is then drawn greyed, cannot be toggled, and is announced as
 * disabled, as in `OptionSelect`.
 */
export function MultiOptionSelect<T extends string>({
  value,
  options,
  onChange,
  id,
  disabled = false,
  ariaLabel,
  placeholder,
  searchableFrom = 8,
  searchLabel = "Search",
  searchPlaceholder = "Search…",
  emptyText = "No matches.",
  ariaDescribedBy,
  invalid = false,
  defaultOpen = false,
  placement = "bottom",
}: Props<T>) {
  const [open, setOpen] = useState(defaultOpen);
  const [auto, setAuto] = useState<{ side: Side; maxHeight?: number }>({
    side: "bottom",
  });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const generatedId = useId();
  const listboxId = `${id ?? generatedId}-listbox`;

  const searchable = options.length >= searchableFrom;
  const side: Side =
    placement === "top" ? "top" : placement === "auto" ? auto.side : "bottom";

  /** Opens the list; an "auto" one first measures the room around the button. */
  function openList() {
    if (placement === "auto") {
      setAuto(placeList(options, searchable, triggerRef.current));
    }
    setOpen(true);
  }

  // One pass to build, constant-time to ask. The list below asks once per
  // option on every render, and the array scan made that quadratic.
  const selectedSet = useMemo(() => new Set(value), [value]);

  const selectedLabels = options.flatMap((o) =>
    selectedSet.has(o.value) ? [o.label] : [],
  );

  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return options;
    return options.filter((o) =>
      `${o.label} ${o.desc ?? ""}`.toLowerCase().includes(term),
    );
  }, [options, query]);

  function close() {
    setOpen(false);
    setQuery("");
  }

  useEffect(() => {
    if (!open) return;

    function handlePointerDown(e: MouseEvent) {
      if (!containerRef.current?.contains(e.target as Node)) close();
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      close();
      // Focus goes back to the button, as it does in `OptionSelect`: it was in
      // the filter box or on an option that is about to leave the page.
      triggerRef.current?.focus();
    }

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  function toggle(option: T) {
    // A disabled option is not pickable (the button is disabled too; this is
    // the same rule held where the value is made).
    if (options.find((o) => o.value === option)?.disabled) return;
    onChange(
      selectedSet.has(option)
        ? value.filter((v) => v !== option)
        : [...value, option],
    );
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        id={id}
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-haspopup="listbox"
        aria-label={ariaLabel}
        aria-describedby={ariaDescribedBy}
        aria-invalid={invalid || undefined}
        disabled={disabled}
        onClick={() => (open ? close() : openList())}
        className="border-sand-200 focus:border-petroleum-400 focus:ring-petroleum-100 flex w-full items-center justify-between gap-3 rounded-xl border bg-white px-4 py-3 text-left outline-none focus:ring-2 disabled:opacity-60 aria-[invalid=true]:border-red-400"
      >
        <span
          className={`min-w-0 text-sm font-medium ${
            selectedLabels.length > 0
              ? "text-petroleum-700"
              : "text-petroleum-300"
          }`}
        >
          {selectedLabels.length > 0
            ? selectedLabels.join(", ")
            : (placeholder ?? "")}
        </span>
        <span
          className={`text-petroleum-400 shrink-0 transition-transform duration-150 ${
            open ? "rotate-180" : ""
          }`}
        >
          <IconChevronDown />
        </span>
      </button>

      {open && (
        <ul
          id={listboxId}
          role="listbox"
          aria-multiselectable
          className={LIST_CLASS[side]}
          style={
            placement === "auto" && auto.maxHeight
              ? { maxHeight: auto.maxHeight }
              : undefined
          }
        >
          {searchable && (
            <li className="border-sand-100 sticky top-0 border-b bg-white p-2">
              <input
                type="search"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={searchPlaceholder}
                aria-label={searchLabel}
                className="border-sand-200 text-petroleum-700 placeholder:text-petroleum-400 focus:border-petroleum-400 w-full rounded-xl border px-3 py-2 text-sm outline-none"
              />
            </li>
          )}
          {visible.length === 0 && (
            <li className="text-petroleum-300 px-4 py-3 text-sm">
              {emptyText}
            </li>
          )}
          {visible.map((option) => {
            const isSelected = selectedSet.has(option.value);
            return (
              <li key={option.value}>
                <button
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  disabled={option.disabled}
                  aria-disabled={option.disabled ? true : undefined}
                  onClick={() => toggle(option.value)}
                  className={`flex w-full items-start justify-between gap-3 px-4 py-3 text-left transition-colors ${
                    isSelected ? "bg-petroleum-50" : "hover:bg-sand-50"
                  }${option.disabled ? "cursor-not-allowed opacity-55 hover:bg-transparent" : ""}`}
                >
                  <span className="min-w-0">
                    <span
                      className={`block text-sm font-medium ${
                        isSelected ? "text-petroleum-700" : "text-petroleum-500"
                      }`}
                    >
                      {option.badge ? (
                        <span className="flex flex-wrap items-center gap-2">
                          {option.label}
                          <span className={BADGE}>{option.badge}</span>
                        </span>
                      ) : (
                        option.label
                      )}
                    </span>
                    {option.desc && (
                      <span className="text-petroleum-400 mt-0.5 block text-xs">
                        {option.desc}
                      </span>
                    )}
                  </span>
                  {isSelected && (
                    <IconCheckmark className="text-petroleum-500 mt-0.5 shrink-0" />
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
