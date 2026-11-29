"use client";

import { Children, cloneElement, isValidElement, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import type { ValidationKey } from "@/lib/coupons/form-state";
import { INVALID_BORDER } from "@/constants/form-styles";

/** The message under a field the form (or the server) refused, in the dashboard's words. */
export function ErrorLine({ code, id }: { code: ValidationKey; id?: string }) {
  const t = useTranslations("dashboard.coupons.validation");
  return (
    <p id={id} role="alert" className="text-xs text-red-600">
      {t(code)}
    </p>
  );
}

/**
 * A labelled field. Its help and error lines are tied to the control with
 * `aria-describedby`, so a screen reader reads them with it, and the error
 * marks the control invalid.
 */
export function Field({
  id,
  label,
  help,
  error,
  required = false,
  children,
}: {
  id: string;
  label: string;
  help?: string;
  error?: ValidationKey;
  /** Marks the field as needed: the asterisk the dashboard's forms use. */
  required?: boolean;
  children: ReactNode;
}) {
  const described =
    [error ? `${id}-error` : null, help ? `${id}-help` : null]
      .filter(Boolean)
      .join(" ") || undefined;

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-petroleum-500 text-xs font-medium">
        {label}
        {required && <span className="text-red-400"> *</span>}
      </label>
      {Children.map(children, (child) =>
        isValidElement<{
          "aria-describedby"?: string;
          "aria-invalid"?: boolean;
          "aria-required"?: boolean;
          className?: string;
        }>(child) && child.type === "input"
          ? cloneElement(child, {
              "aria-describedby": described,
              "aria-invalid": error ? true : undefined,
              "aria-required": required ? true : undefined,
              // A field that was refused has a red border, so "check the
              // fields marked in red" is true (DESIGN.md: red-400 for errors).
              className:
                `${child.props.className ?? ""} ${INVALID_BORDER}`.trim(),
            })
          : child,
      )}
      {error && <ErrorLine id={`${id}-error`} code={error} />}
      {help && (
        <p id={`${id}-help`} className="text-petroleum-400 text-xs">
          {help}
        </p>
      )}
    </div>
  );
}

/** A white card of the form with its heading. */
export function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-4 rounded-2xl bg-white p-6">
      <div>
        <h2 className="font-display text-petroleum-700 text-xl">{title}</h2>
        {description && (
          <p className="text-petroleum-400 mt-1 text-sm">{description}</p>
        )}
      </div>
      {children}
    </section>
  );
}
