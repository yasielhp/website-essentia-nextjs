"use client";

import { useEffect, useState, type MouseEvent } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { IconPlus } from "@/components/ui/icons";
import { LoadWhenVisible } from "@/components/dashboard/load-when-visible";
import { MobileRowCard } from "@/components/dashboard/mobile-row-card";
import { TableSkeleton } from "@/components/dashboard/skeletons";
import { listCoupons } from "@/actions/coupons";
import { listPromoWindows } from "@/actions/promo-modal";
import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import { useKeepAnchorInView } from "@/hooks/use-keep-anchor-in-view";
import { getAccessToken } from "@/lib/client-session";
import { makeFormat } from "@/lib/coupons/form-summary";
import {
  cardListOf,
  loadWelcomeData,
  type WelcomeCardData,
  type WelcomeCardList,
  type WelcomeRow,
  type WelcomeRowState,
} from "@/lib/promo/card-status";
import {
  WELCOME_WINDOW_ANCHOR,
  newWelcomeWindowHref,
  welcomeWindowHref,
} from "@/lib/promo/routes";

const PILL =
  "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap";

/**
 * The colour of each state: green for the one a visitor sees now, amber for
 * one that is on and that nobody sees, grey for one that is off or over, red
 * for one that cannot be read, and a quiet tint for one that is waiting for
 * its day.
 */
const STATE_TONE: Record<WelcomeRowState, string> = {
  showing: "bg-green-100 text-green-800",
  scheduled: "bg-petroleum-50 text-petroleum-700",
  ended: "bg-sand-100 text-petroleum-500",
  blocked: "bg-yellow-100 text-yellow-800",
  off: "bg-sand-100 text-petroleum-500",
  unreadable: "bg-red-100 text-red-700",
};

const TH =
  "text-petroleum-400 px-5 py-3 text-left text-xs font-medium whitespace-nowrap";

/** The name of a row: the link a keyboard reaches and a new tab opens. */
const ROW_LINK =
  "text-petroleum-700 focus-visible:ring-petroleum-500 rounded font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none";

/**
 * A click anywhere on a row opens the window through its own link (the coupon
 * table's rule), so the navigation is the link's and nothing is done twice
 * when the link itself was clicked.
 */
function openRow(event: MouseEvent<HTMLElement>) {
  if ((event.target as HTMLElement).closest("a, button")) {
    return;
  }
  const link =
    event.currentTarget.querySelector<HTMLAnchorElement>("a[data-row-link]");
  if (!link) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey) {
    window.open(link.href, "_blank", "noopener");
    return;
  }
  link.click();
}

/** The state of a row as a pill. */
function StatePill({ state }: { state: WelcomeRowState }) {
  const t = useTranslations("dashboard.settings.welcomeWindow.card.state");
  return <span className={`${PILL} ${STATE_TONE[state]}`}>{t(state)}</span>;
}

/** The columns, in order: read by the header and by the skeleton. */
const WINDOW_COLUMNS = [
  ["state", "pill"],
  ["name", "wide"],
  ["dates", "text"],
  ["coupon", "text"],
] as const;

/**
 * What the card shows while it reads, and what it shows of the list: a table
 * of the windows (a table on a wide screen and a list of cards on a phone, as
 * the coupons' list does, both drawn from the same words), the state first. A
 * window is switched on or off on its own page, not here. The table is all
 * there is: which window a visitor sees now is its row's green «Sale ahora»,
 * and what it looks like is on the window's own page (the owner asked for the
 * preview off this card, 2026-12-07). A plain component over a list the pure
 * code decided (`app/lib/promo/card-status.ts`), so every state can be drawn,
 * and tested, without the server.
 */
export function WelcomeWindowsView({
  list,
  onRetry,
}: {
  /** `null` while the list is being read; `failed` when it could not be. */
  list: WelcomeCardList | "failed" | null;
  onRetry: () => void;
}) {
  const t = useTranslations("dashboard.settings.welcomeWindow.card");
  const format = makeFormat(useDashboardLocale());

  if (list === null) {
    // The shape of what replaces it, so nothing jumps.
    return (
      <div className="border-sand-200 overflow-hidden rounded-2xl border bg-white">
        <TableSkeleton
          rows={3}
          mobile="cards"
          label={t("loading")}
          columns={WINDOW_COLUMNS.map(([column, shape]) => ({
            label: t(`table.${column}`),
            shape,
          }))}
        />
      </div>
    );
  }

  if (list === "failed") {
    // A failed read is said as one, never drawn as an empty table: a person
    // would take it for "the website shows no window".
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3">
        <p className="text-petroleum-400 text-sm">{t("failed")}</p>
        <Button variant="outline" size="sm" onClick={onRetry}>
          {t("retry")}
        </Button>
      </div>
    );
  }

  if (list.rows.length === 0) {
    return <p className="text-petroleum-400 text-sm">{t("empty")}</p>;
  }

  const dates = (row: WelcomeRow) => {
    if (row.state === "unreadable") return t("noValue");
    const from = row.startsOn ? format.day(row.startsOn) : null;
    const to = row.endsOn ? format.day(row.endsOn) : null;
    if (from && to) return t("dates.between", { from, to });
    if (from) return t("dates.from", { from });
    if (to) return t("dates.until", { to });
    return t("dates.none");
  };
  const coupon = (row: WelcomeRow) => row.couponCode ?? t("noValue");
  const link = (row: WelcomeRow, extra = "") => (
    <Link
      href={welcomeWindowHref(row.id)}
      aria-label={t("openRow", { name: row.name })}
      data-row-link
      className={`${ROW_LINK} ${extra}`.trim()}
    >
      {row.name}
    </Link>
  );

  return (
    <div className="flex flex-col gap-3">
      {list.couponsUnchecked && (
        <p className="text-xs text-yellow-800">{t("couponsUnchecked")}</p>
      )}

      <div className="border-sand-200 overflow-hidden rounded-2xl border bg-white">
        {/* Desktop table */}
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-sand-100 border-b">
                {WINDOW_COLUMNS.map(([column]) => (
                  <th key={column} scope="col" className={TH}>
                    {t(`table.${column}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {list.rows.map((row) => (
                <tr
                  key={row.id}
                  onClick={openRow}
                  className="border-sand-100 hover:bg-sand-50 cursor-pointer border-b align-top transition-colors last:border-0"
                >
                  <td className="px-5 py-3.5">
                    <StatePill state={row.state} />
                  </td>
                  <th scope="row" className="px-5 py-3.5 text-left font-normal">
                    {link(row)}
                  </th>
                  <td className="text-petroleum-500 px-5 py-3.5 text-xs whitespace-nowrap">
                    {dates(row)}
                  </td>
                  <td className="text-petroleum-700 px-5 py-3.5 font-mono text-xs tracking-wide">
                    {coupon(row)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Mobile cards */}
        <ul className="divide-sand-100 divide-y md:hidden">
          {list.rows.map((row) => (
            <MobileRowCard
              key={row.id}
              onClick={openRow}
              title={link(row, "inline-flex min-h-11 items-center")}
              facts={[
                {
                  label: t("table.state"),
                  value: <StatePill state={row.state} />,
                },
                { label: t("table.dates"), value: dates(row) },
                { label: t("table.coupon"), value: coupon(row) },
              ]}
            />
          ))}
        </ul>
      </div>
    </div>
  );
}

/**
 * Reads the list. Called only once the card is near
 * the screen (`LoadWhenVisible` below): one admin call for the windows, and,
 * when one of them names a coupon, a second one for the coupons (every coupon
 * and its uses), which Settings should not pay for just by being opened.
 */
function WelcomeWindows() {
  const [load, setLoad] = useState<
    | { kind: "loading" }
    | { kind: "failed" }
    | { kind: "ready"; data: WelcomeCardData }
  >({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void loadWelcomeData({
      listWindows: () => listPromoWindows(getAccessToken()),
      listCoupons: () => listCoupons(getAccessToken()),
      now: () => new Date(),
    }).then((data) => {
      if (cancelled) return;
      setLoad(data === null ? { kind: "failed" } : { kind: "ready", data });
    });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  return (
    <WelcomeWindowsView
      list={
        load.kind === "loading"
          ? null
          : load.kind === "failed"
            ? "failed"
            : cardListOf(load.data)
      }
      onRetry={() => {
        setLoad({ kind: "loading" });
        setAttempt((n) => n + 1);
      }}
    />
  );
}

/**
 * "Welcome window": the windows visitors see when they enter the website, as a
 * table (each with its state, its dates and its coupon), and the way to make a
 * new one. A card of
 * Settings like the others (its own heading, then its content), with the
 * button in the header, to the right of the title and its description, as the
 * WhatsApp templates' card has it. Each window is edited on its own page, a
 * step out of this card, which its row leads to.
 *
 * The list loads when the card is near the screen, like the messages cards,
 * and not on mount: it is the fifth card of a long page, and the second call
 * (the coupons) reads every coupon and its uses.
 */
export function WelcomeWindowSettings() {
  const t = useTranslations("dashboard.settings.welcomeWindow.card");
  // Coming back from a window's page lands on this card; what loads above it
  // would push it away.
  useKeepAnchorInView(WELCOME_WINDOW_ANCHOR);
  return (
    <div>
      <div className="mb-4 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex h-10 items-center">
          <h2 className="font-display text-petroleum-700 text-xl">
            {t("heading")}
          </h2>
        </div>
        <Button
          href={newWelcomeWindowHref()}
          variant="outline"
          className="shrink-0 gap-2 self-start"
        >
          <IconPlus />
          {t("create")}
        </Button>
      </div>
      <LoadWhenVisible
        placeholder={<WelcomeWindowsView list={null} onRetry={() => {}} />}
      >
        <WelcomeWindows />
      </LoadWhenVisible>
    </div>
  );
}
