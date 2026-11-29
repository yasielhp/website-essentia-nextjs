"use client";

import { useEffect, useState, type MouseEvent } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { IconPlus } from "@/components/ui/icons";
import { LoadWhenVisible } from "@/components/dashboard/load-when-visible";
import { LocaleTabs } from "@/components/dashboard/locale-tabs";
import { MobileRowCard } from "@/components/dashboard/mobile-row-card";
import { listCoupons } from "@/actions/coupons";
import { listPromoWindows, setPromoWindowEnabled } from "@/actions/promo-modal";
import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import { useKeepAnchorInView } from "@/hooks/use-keep-anchor-in-view";
import { getAccessToken } from "@/lib/client-session";
import { notifySuccess } from "@/lib/feedback";
import { makeFormat } from "@/lib/coupons/form-summary";
import {
  cardListOf,
  loadWelcomeData,
  switchOutcome,
  withEnabled,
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
import { PROMO_LOCALES, type PromoLocale } from "@/lib/promo/schema";
import { MessageSwitch } from "./messages/email/message-switch";
import { PromoPreview } from "./welcome-window/_components/promo-preview";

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
 * when the link itself was clicked. The switch is its own: pressing it must
 * not open the page.
 */
function openRow(event: MouseEvent<HTMLElement>) {
  if ((event.target as HTMLElement).closest('a, button, [role="switch"]')) {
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

/** Which of the two drawings of the table a switch is in: both are in the page (CSS decides). */
type Layout = "table" | "card";

const switchId = (id: string, layout: Layout) =>
  `welcome-switch-${id}-${layout}`;

/** What the table needs to press a switch: which one is waiting, why the last one did not move, and the press. */
export type WelcomeSwitches = {
  /** The window whose switch is waiting; while one waits, every switch does. */
  busyId: string | null;
  /** Why the last press did not move its switch, in words; said next to the table. */
  problem: string | null;
  onToggle: (row: WelcomeRow) => void;
};

/** The state of a row as a pill. */
function StatePill({ state }: { state: WelcomeRowState }) {
  const t = useTranslations("dashboard.settings.welcomeWindow.card.state");
  return <span className={`${PILL} ${STATE_TONE[state]}`}>{t(state)}</span>;
}

/**
 * The window showing on the website now, drawn as a visitor sees it: the
 * page's own preview (`PromoPreview`), in the language chosen on the switch
 * above it (the first language that can be shown, else Spanish; a language
 * that cannot be shown is marked on the switch), its coupon's chip and where
 * its button leads. The picture is hidden from screen readers, so its words
 * are said once more, out of sight.
 */
function ShowingNow({ row }: { row: WelcomeRow | null }) {
  // Its own name: the page's words, beside the card's `t` of the table below.
  const tWindow = useTranslations("dashboard.settings.welcomeWindow");
  const tTabs = useTranslations("dashboard.campaigns.content");
  // The language she picked on the switch; until then, the one shown first.
  const [chosen, setChosen] = useState<PromoLocale | null>(null);

  if (row === null || row.window === null) {
    return (
      <section aria-labelledby="welcome-now-heading" className="mt-6">
        <h3
          id="welcome-now-heading"
          className="text-petroleum-700 text-sm font-medium"
        >
          {tWindow("card.nowHeading")}
        </h3>
        <p className="text-petroleum-400 mt-1 text-sm">
          {tWindow("card.nothingShowing")}
        </p>
      </section>
    );
  }

  // A language as a tab names it ("Español", "Spanish").
  const tabName = (locale: PromoLocale) =>
    locale === "es" ? tTabs("localeEs") : tTabs("localeEn");
  const language: PromoLocale = chosen ?? row.complete[0] ?? "es";
  const text = row.window.content[language];

  return (
    <section
      aria-labelledby="welcome-now-heading"
      className="mt-6 flex flex-col gap-6 text-sm lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:items-start"
    >
      <div className="flex flex-col gap-3">
        <h3
          id="welcome-now-heading"
          className="text-petroleum-700 text-sm font-medium"
        >
          {tWindow("card.nowHeading")}
        </h3>
        <p className="text-petroleum-500">
          <Link href={welcomeWindowHref(row.id)} className={ROW_LINK}>
            {row.name}
          </Link>
        </p>
        {!row.couponChecked && row.couponCode !== null && (
          <p className="text-xs text-yellow-800">
            {tWindow("card.couponUnchecked", { code: row.couponCode })}
          </p>
        )}
        <LocaleTabs
          id="welcome-card-language"
          label={tWindow("card.previewLanguage")}
          locales={PROMO_LOCALES}
          active={language}
          onChange={setChosen}
          nameOf={tabName}
          incomplete={PROMO_LOCALES.filter(
            (locale) => !row.complete.includes(locale),
          )}
          incompleteText={tWindow("text.incomplete")}
        />
        <p className="text-petroleum-400 text-xs">
          {tWindow("preview.delay", { seconds: row.window.delaySeconds })}
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <p className="text-petroleum-500 text-xs font-medium">
          {tWindow("preview.heading")} · {tabName(language)}
        </p>
        {/* The picture is hidden from screen readers: its words, once. */}
        <div className="sr-only">
          {[text.eyebrow, text.title, text.body, text.button]
            .map((words) => words.trim())
            .filter((words) => words !== "")
            .map((words, index) => (
              <p key={index}>{words}</p>
            ))}
          {row.couponCode !== null && <p>{row.couponCode}</p>}
        </div>
        <PromoPreview
          text={text}
          code={row.couponCode}
          discount={row.discount}
          language={language}
        />
      </div>
    </section>
  );
}

/**
 * What the card shows while it reads, and what it shows of the list: a table
 * of the windows (a table on a wide screen and a list of cards on a phone, as
 * the coupons' list does, both drawn from the same words) and, under it, the
 * window showing on the website now. A plain component over a list the pure
 * code decided (`app/lib/promo/card-status.ts`), so every state can be drawn,
 * and tested, without the server.
 */
export function WelcomeWindowsView({
  list,
  onRetry,
  switches,
}: {
  /** `null` while the list is being read; `failed` when it could not be. */
  list: WelcomeCardList | "failed" | null;
  onRetry: () => void;
  switches: WelcomeSwitches;
}) {
  const t = useTranslations("dashboard.settings.welcomeWindow.card");
  const format = makeFormat(useDashboardLocale());

  if (list === null) {
    // The shape of what replaces it, so nothing jumps.
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label={t("loading")}
        className="flex flex-col gap-2"
      >
        <div className="bg-sand-100 h-6 w-24 animate-pulse rounded-full" />
        <div className="bg-sand-100 h-4 w-64 max-w-full animate-pulse rounded" />
        <div className="bg-sand-100 h-4 w-40 animate-pulse rounded" />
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
  const control = (row: WelcomeRow, layout: Layout) =>
    row.enabled === null ? null : (
      <MessageSwitch
        id={switchId(row.id, layout)}
        label={t("switchLabel", { name: row.name })}
        checked={row.enabled}
        busy={switches.busyId !== null}
        onToggle={() => switches.onToggle(row)}
      />
    );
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
      {switches.problem && (
        <p
          role="alert"
          className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          {switches.problem}
        </p>
      )}
      {list.couponsUnchecked && (
        <p className="text-xs text-yellow-800">{t("couponsUnchecked")}</p>
      )}

      <div className="border-sand-200 overflow-hidden rounded-2xl border bg-white">
        {/* Desktop table */}
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-sand-100 border-b">
                {(["name", "state", "dates", "coupon", "switch"] as const).map(
                  (column) => (
                    <th key={column} scope="col" className={TH}>
                      {t(`table.${column}`)}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {list.rows.map((row) => (
                <tr
                  key={row.id}
                  onClick={openRow}
                  className="border-sand-100 hover:bg-sand-50 cursor-pointer border-b align-top transition-colors last:border-0"
                >
                  <th scope="row" className="px-5 py-3.5 text-left font-normal">
                    {link(row)}
                  </th>
                  <td className="px-5 py-3.5">
                    <StatePill state={row.state} />
                  </td>
                  <td className="text-petroleum-500 px-5 py-3.5 text-xs whitespace-nowrap">
                    {dates(row)}
                  </td>
                  <td className="text-petroleum-700 px-5 py-3.5 font-mono text-xs tracking-wide">
                    {coupon(row)}
                  </td>
                  <td className="px-5 py-1.5 md:py-2.5">
                    {control(row, "table")}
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
              title={
                <span className="flex items-start gap-3">
                  {control(row, "card")}
                  {link(row, "inline-flex min-h-11 items-center")}
                </span>
              }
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

      <ShowingNow
        // A new picture for each window, so its language switch starts over.
        key={list.showing?.id ?? "none"}
        row={list.showing}
      />
    </div>
  );
}

/**
 * Reads the list and presses the switches. Called only once the card is near
 * the screen (`LoadWhenVisible` below): one admin call for the windows, and,
 * when one of them names a coupon, a second one for the coupons (every coupon
 * and its uses), which Settings should not pay for just by being opened.
 *
 * A switch saves at once (`setPromoWindowEnabled`, which writes nothing but
 * the switch). While it waits every switch is off, so two presses never answer
 * into each other. A refusal leaves the switch where it was and says why next
 * to the table (an overlap names the other window); one that landed shows at
 * once, and the list is read again behind it, since switching one window can
 * change what the others' states mean.
 */
function WelcomeWindows() {
  const t = useTranslations("dashboard.settings.welcomeWindow.card");
  const [load, setLoad] = useState<
    | { kind: "loading" }
    | { kind: "failed" }
    | { kind: "ready"; data: WelcomeCardData }
  >({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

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

  // Read again without blanking the table: the new list replaces it when it comes.
  const reread = () => setAttempt((n) => n + 1);

  async function toggle(row: WelcomeRow) {
    if (busyId !== null || row.enabled === null) return;
    const enabled = !row.enabled;
    setBusyId(row.id);
    setProblem(null);
    let reply: unknown;
    try {
      reply = await setPromoWindowEnabled(getAccessToken(), {
        id: row.id,
        enabled,
      });
    } catch {
      reply = undefined;
    }
    const outcome = switchOutcome(reply);
    if (outcome.kind === "done") {
      setLoad((now) =>
        now.kind === "ready"
          ? { kind: "ready", data: withEnabled(now.data, row.id, enabled) }
          : now,
      );
      notifySuccess(
        t(enabled ? "switch.turnedOn" : "switch.turnedOff", {
          name: row.name,
        }),
      );
      reread();
    } else {
      setProblem(
        t(`switchErrors.${outcome.problem}`, {
          name: row.name,
          other: outcome.clash?.name ?? "",
        }),
      );
      if (outcome.reread) reread();
    }
    setBusyId(null);
  }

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
        reread();
      }}
      switches={{
        busyId,
        problem,
        onToggle: (row) => void toggle(row),
      }}
    />
  );
}

/**
 * "Welcome window": the windows visitors see when they enter the website, as a
 * table (each with its state, its dates, its coupon and its switch), the one
 * showing now drawn under it, and the way to make a new one. A card of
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
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="mb-4 flex h-10 items-center">
            <h2 className="font-display text-petroleum-700 text-xl">
              {t("heading")}
            </h2>
          </div>
          <p className="text-petroleum-400 max-w-full text-sm">
            {t("intro")} {t("overlapRule")}
          </p>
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
        placeholder={
          <WelcomeWindowsView
            list={null}
            onRetry={() => {}}
            switches={{ busyId: null, problem: null, onToggle: () => {} }}
          />
        }
      >
        <WelcomeWindows />
      </LoadWhenVisible>
    </div>
  );
}
