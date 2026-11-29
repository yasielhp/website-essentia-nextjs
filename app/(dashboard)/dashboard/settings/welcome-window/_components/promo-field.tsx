"use client";

import { Children, cloneElement, isValidElement, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { INVALID_BORDER } from "@/constants/form-styles";
import type { PromoValidationKey } from "@/lib/promo/form-state";

/**
 * A labelled field of the promotional window's page: the coupon form's own
 * (`../../_components/field.tsx`), but with the window's validation words and
 * a counter for the texts that have a cap. Its help and error lines are tied to
 * the control with `aria-describedby`, so a screen reader reads them with it,
 * and the error marks the control invalid.
 *
 * It is a copy, not an import, because the coupon field types its error as one
 * of the coupon's keys and reads its text from the coupon's own section of the
 * messages; the cards (`Section`) are shared.
 */

export function PromoErrorLine({
  code,
  id,
  max,
}: {
  code: PromoValidationKey;
  id?: string;
  /** The cap a text went over, for the messages that name it. */
  max?: number;
}) {
  const t = useTranslations("dashboard.settings.welcomeWindow.validation");
  return (
    <p id={id} role="alert" className="text-xs text-red-600">
      {t(code, { max: max ?? 0 })}
    </p>
  );
}

export function PromoField({
  id,
  label,
  help,
  error,
  required = false,
  counter,
  children,
}: {
  id: string;
  label: string;
  help?: string;
  error?: PromoValidationKey;
  /**
   * Marks the field as needed for the window to be SHOWN (title and button):
   * the asterisk the dashboard's forms use, and nothing more. It is NOT
   * `aria-required`: the page saves a window with them empty (it is how a draft
   * is kept), so the control is not required to submit, and its hint says what
   * the asterisk means.
   */
  required?: boolean;
  /** How much of its cap a text has used. Drawn beside the label; red past the cap. */
  counter?: { used: number; max: number };
  children: ReactNode;
}) {
  const described =
    [error ? `${id}-error` : null, help ? `${id}-help` : null]
      .filter(Boolean)
      .join(" ") || undefined;
  const over = counter !== undefined && counter.used > counter.max;

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-petroleum-500 text-xs font-medium">
          {label}
          {required && (
            <span aria-hidden="true" className="text-red-400">
              {" "}
              *
            </span>
          )}
        </label>
        {counter && (
          <span
            className={`text-xs tabular-nums ${
              over ? "font-medium text-red-600" : "text-petroleum-300"
            }`}
          >
            {counter.used}/{counter.max}
          </span>
        )}
      </div>
      {Children.map(children, (child) =>
        isValidElement<{
          "aria-describedby"?: string;
          "aria-invalid"?: boolean;
          className?: string;
        }>(child) &&
        (child.type === "input" ||
          child.type === "textarea" ||
          child.type === "select")
          ? cloneElement(child, {
              "aria-describedby": described,
              "aria-invalid": error || over ? true : undefined,
              // Red border for a field that was refused (or went over its cap).
              className:
                `${child.props.className ?? ""} ${INVALID_BORDER}`.trim(),
            })
          : child,
      )}
      {error && (
        <PromoErrorLine id={`${id}-error`} code={error} max={counter?.max} />
      )}
      {help && (
        <p id={`${id}-help`} className="text-petroleum-400 text-xs">
          {help}
        </p>
      )}
    </div>
  );
}
