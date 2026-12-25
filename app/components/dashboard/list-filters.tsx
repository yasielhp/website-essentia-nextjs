"use client";

import { useEffect, useId, useRef, useState, type ChangeEvent } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { IconFilter, IconX } from "@/components/ui/icons";
import { applyOnEnter } from "@/utils/filter-modal-keys";

/**
 * One question of the filters: its values, "" being every one of them, or,
 * with no values to choose from, a text to type.
 */
export type ListFilter<K extends string = string> = {
  key: K;
  label: string;
  options?: readonly { value: string; label: string }[];
};

const FIELD =
  "border-sand-200 text-petroleum-500 focus:border-petroleum-300 w-full rounded-xl border bg-white px-3 py-2.5 text-sm focus:outline-none";

/**
 * «Filtros» over a list that is already loaded: the button, which counts the
 * filters in use, and the window it opens, with one field per question. What
 * is chosen there is not applied until «Aplicar filtros» (or Enter). The list
 * itself does the filtering.
 */
export function ListFilters<K extends string>({
  filters,
  applied,
  onApply,
}: {
  filters: readonly ListFilter<K>[];
  applied: Partial<Record<K, string>>;
  onApply: (next: Partial<Record<K, string>>) => void;
}) {
  const t = useTranslations("dashboard.common");
  const [open, setOpen] = useState(false);
  const count = Object.values(applied).filter(Boolean).length;

  return (
    <>
      <Button
        type="button"
        variant={count > 0 ? "soft" : "outline"}
        size="md"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className="gap-2"
      >
        <IconFilter />
        {count > 0 ? t("filtersWithCount", { count }) : t("filters")}
      </Button>
      {open && (
        <FilterDialog
          filters={filters}
          applied={applied}
          onClose={() => setOpen(false)}
          onApply={(next) => {
            onApply(next);
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

export function FilterDialog<K extends string>({
  filters,
  applied,
  onApply,
  onClose,
}: {
  filters: readonly ListFilter<K>[];
  applied: Partial<Record<K, string>>;
  onApply: (next: Partial<Record<K, string>>) => void;
  onClose: () => void;
}) {
  const t = useTranslations("dashboard.common");
  const titleId = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const [pending, setPending] = useState(applied);

  // The focus goes to the first question, and back to the button at the end.
  useEffect(() => {
    const before =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    dialog.current?.querySelector<HTMLElement>("select, input")?.focus();
    return () => before?.focus();
  }, []);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      role="presentation"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-5"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="flex w-full max-w-sm flex-col gap-5 rounded-2xl bg-white p-6 shadow-xl"
        onKeyDown={applyOnEnter(() => onApply(pending))}
      >
        <div className="flex items-center justify-between">
          <h2 id={titleId} className="font-display text-petroleum-700 text-xl">
            {t("filters")}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("close")}
            className="text-petroleum-300 hover:text-petroleum-500 focus-visible:ring-petroleum-500 rounded-full p-1 transition-colors focus-visible:ring-2 focus-visible:outline-none"
          >
            <IconX />
          </button>
        </div>
        <div className="flex flex-col gap-4">
          {filters.map(({ key, label, options }) => {
            const field = {
              value: pending[key] ?? "",
              onChange: (
                event: ChangeEvent<HTMLInputElement | HTMLSelectElement>,
              ) => {
                const { value } = event.target;
                setPending((now) => ({ ...now, [key]: value }));
              },
              className: FIELD,
            };
            return (
              <label key={key} className="flex flex-col gap-1.5">
                <span className="text-petroleum-400 text-xs font-medium">
                  {label}
                </span>
                {options ? (
                  <select {...field}>
                    <option value="">{t("noFilter")}</option>
                    {options.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input type="search" autoComplete="off" {...field} />
                )}
              </label>
            );
          })}
        </div>
        <div className="flex items-center justify-between pt-1">
          <button
            type="button"
            onClick={() => onApply({})}
            className="text-petroleum-400 hover:text-petroleum-700 min-h-11 text-sm transition-colors"
          >
            {t("clearAll")}
          </button>
          <Button type="button" size="md" onClick={() => onApply(pending)}>
            {t("applyFilters")}
          </Button>
        </div>
      </div>
    </div>
  );
}
