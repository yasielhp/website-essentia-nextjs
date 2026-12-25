"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";

/**
 * The loading shapes the dashboard already uses, named so a new page cannot
 * invent a fourth. Same greys, same radii, same pulse as the booking pages.
 */

const PULSE = "bg-sand-100 animate-pulse";

const TH =
  "text-petroleum-400 px-5 py-3 text-left text-xs font-medium whitespace-nowrap";

/**
 * What says "loading" around a shape: a status with a name a screen reader
 * hears. `label` when the page has its own words, else the dashboard's.
 */
export function LoadingRegion({
  label,
  className,
  children,
}: {
  label?: string;
  className?: string;
  children: ReactNode;
}) {
  const t = useTranslations("dashboard.common");
  const name = label ?? t("loading");
  return (
    <div role="status" aria-busy="true" aria-label={name} className={className}>
      <span className="sr-only">{name}</span>
      {children}
    </div>
  );
}

/** A page title with its action buttons, before the record has arrived. */
export function HeaderSkeleton({
  buttons = 2,
  className = "mb-8",
}: {
  buttons?: number;
  /** The space under it, when the page's header leaves less. */
  className?: string;
}) {
  return (
    <div className={`${className} flex items-center justify-between`}>
      <div className={`${PULSE} h-9 w-48 rounded-xl`} />
      <div className="flex gap-3">
        {Array.from({ length: buttons }).map((_, i) => (
          <div key={i} className={`${PULSE} h-10 w-24 rounded-xl`} />
        ))}
      </div>
    </div>
  );
}

/** A white card with a heading line and a few text lines. */
export function CardSkeleton({ lines = 2 }: { lines?: number }) {
  return (
    <div className="border-sand-200 rounded-2xl border bg-white p-6">
      <div className={`${PULSE} mb-4 h-4 w-24 rounded`} />
      <div className="space-y-3">
        {Array.from({ length: lines }).map((_, i) => (
          <div
            key={i}
            className={`${PULSE} h-4 rounded ${i === lines - 1 ? "w-2/3" : "w-full"}`}
          />
        ))}
      </div>
    </div>
  );
}

/** A white strip of figures side by side: two on a phone, all on a desk. */
export function StripSkeleton({ cells = 5 }: { cells?: number }) {
  return (
    <div className="border-sand-200 mb-6 grid grid-cols-2 rounded-2xl border bg-white sm:grid-cols-5">
      {Array.from({ length: cells }).map((_, i) => (
        <div key={i} className="flex flex-col gap-1.5 px-5 py-4">
          <div className={`${PULSE} h-3 w-14 rounded`} />
          <div className={`${PULSE} h-5 w-20 rounded`} />
        </div>
      ))}
    </div>
  );
}

/** A few lines of text that are on their way, inside a card already drawn. */
export function LinesSkeleton({
  lines = 2,
  label,
  className = "",
}: {
  lines?: number;
  label?: string;
  className?: string;
}) {
  return (
    <LoadingRegion
      label={label}
      className={`flex flex-col gap-2 ${className}`.trim()}
    >
      {Array.from({ length: lines }).map((_, i) => (
        <div
          key={i}
          className={`${PULSE} h-4 rounded ${i === lines - 1 ? "w-2/3" : "w-full"}`}
        />
      ))}
    </LoadingRegion>
  );
}

/** A list of two-line rows with a rule under each, such as conversations. */
export function ListRowsSkeleton({
  rows = 6,
  label,
}: {
  rows?: number;
  label?: string;
}) {
  return (
    <LoadingRegion label={label}>
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="border-sand-100 flex flex-col gap-2 border-b px-4 py-3"
        >
          <div className="flex justify-between gap-3">
            <div className={`${PULSE} h-4 w-32 rounded`} />
            <div className={`${PULSE} h-3 w-10 rounded`} />
          </div>
          <div className={`${PULSE} h-3 w-3/4 rounded`} />
        </div>
      ))}
    </LoadingRegion>
  );
}

/** What a cell draws once loaded, so its placeholder has the same height. */
export type CellShape =
  "text" | "wide" | "two" | "pill" | "number" | "thumb" | "blank";

/**
 * One column of a table, written once and read by its header and by its
 * skeleton so the two cannot drift apart.
 */
export type SkeletonColumn = {
  label?: string;
  shape?: CellShape;
  align?: "right";
};

function Cell({ shape, align }: SkeletonColumn) {
  const right = align === "right" ? "ml-auto " : "";
  if (shape === "blank") return null;
  if (shape === "two") {
    return (
      <>
        <div className={`${PULSE} ${right}h-4 w-32 rounded`} />
        <div className={`${PULSE} ${right}mt-1.5 h-3 w-24 rounded`} />
      </>
    );
  }
  const size =
    shape === "pill"
      ? "h-5 w-20 rounded-full"
      : shape === "number"
        ? "h-4 w-10 rounded"
        : shape === "thumb"
          ? "size-9 rounded-lg"
          : shape === "wide"
            ? "h-4 w-32 rounded"
            : "h-4 w-20 rounded";
  return <div className={`${PULSE} ${right}${size}`} />;
}

/**
 * A table while it loads, inside its white card: the real header over rows of
 * the real cells' shapes on a desk, and on a phone what the loaded list shows
 * there: a stacked list, cards of labelled facts (`MobileRowCard`), or the
 * same table scrolling sideways.
 */
export function TableSkeleton({
  columns,
  rows = 5,
  mobile = "list",
  label,
}: {
  columns: SkeletonColumn[];
  rows?: number;
  mobile?: "list" | "cards" | "table";
  label?: string;
}) {
  const lines = Array.from({ length: rows });
  return (
    <LoadingRegion label={label}>
      {mobile === "list" && (
        <div className="divide-sand-100 divide-y md:hidden">
          {lines.map((_, i) => (
            <div
              key={i}
              className="flex items-center justify-between px-5 py-4"
            >
              <div>
                <div className={`${PULSE} h-4 w-32 rounded`} />
                <div className={`${PULSE} mt-1.5 h-3 w-44 rounded`} />
              </div>
              <div className={`${PULSE} ml-4 h-5 w-16 rounded-full`} />
            </div>
          ))}
        </div>
      )}
      {mobile === "cards" && (
        <ul className="divide-sand-100 divide-y md:hidden">
          {lines.map((_, i) => (
            <li key={i} className="flex flex-col gap-3 px-5 py-4">
              <div className={`${PULSE} h-5 w-40 rounded`} />
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {columns.slice(1).map((_, j) => (
                  <div key={j} className={`${PULSE} h-4 w-24 rounded`} />
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
      <div
        className={`overflow-x-auto ${mobile === "table" ? "" : "hidden md:block"}`}
      >
        <table className="w-full text-sm">
          <thead>
            <tr className="border-sand-100 border-b">
              {columns.map((column, i) => (
                <th
                  key={i}
                  scope="col"
                  className={column.align === "right" ? `${TH} text-right` : TH}
                >
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lines.map((_, i) => (
              <tr key={i} className="border-sand-100 border-b last:border-0">
                {columns.map((column, j) => (
                  <td key={j} className="px-5 py-3.5">
                    <Cell shape={column.shape} align={column.align} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </LoadingRegion>
  );
}
