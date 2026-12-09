"use client";

import { useCallback, useEffect, useState } from "react";
import {
  cancelGiftCard,
  listGiftCards,
  redeemGiftCard,
  resendGiftCard,
  restoreGiftCard,
  updateGiftRecipientEmail,
} from "@/actions/gifts";
import { getAccessToken } from "@/lib/client-session";
import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import type { GiftCardView } from "@/lib/gifts/admin";
import {
  GIFT_WITHDRAWAL_DAYS,
  giftSearchOf,
  withdrawalOpen,
} from "@/lib/gifts/rules";
import { formatPrice } from "@/utils/format";
import { GIFT_COPY, fill } from "../_lib/copy";
import { errorText } from "../_lib/view";
import { ConfirmPanel } from "./confirm-panel";
import { GiftTable } from "./gift-table";
import { RecipientPanel } from "./recipient-panel";
import { RedeemPanel } from "./redeem-panel";

type Loaded =
  | { kind: "loading" }
  | { kind: "failed" }
  | {
      kind: "ready";
      cards: GiftCardView[];
      truncated: boolean;
      hiddenUnpaid: number;
    };

/**
 * Answers to «Reenviar» after which the row in front of the person is out of
 * date (sent meanwhile, past its day, or changed): the list is read again.
 */
const RESEND_STALE: string[] = [
  "timeout",
  "not_found",
  "not_sendable",
  "expired",
  "scheduled",
  "in_progress",
];

/**
 * Answers to «Corregir correo» after which the row in front of the person is
 * out of date (redeemed, cancelled or expired meanwhile): the list is read
 * again and the question closes.
 */
const RECIPIENT_STALE: string[] = [
  "timeout",
  "not_found",
  "not_editable",
  "expired",
];

/** A guid, as the booking page's address shows it. */
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The gift cards of the centre, for the team. A read that fails is said as
 * such with a way to try again: never an empty list, which would read as "no
 * cards yet". Redeeming asks first (and for the booking made for the card,
 * which is optional), and so do cancelling a card (the withdrawal) and putting
 * a redeemed one back; sending again does not. Correcting the delivery
 * address asks for the new one. A card older than the newest 500 is found by
 * its code or its bank order (the search box: exact, on the server). Whatever
 * the server answers is said in words, and what is done reloads the list.
 */
export function GiftList() {
  const locale = useDashboardLocale();
  const copy = GIFT_COPY[locale === "es" ? "es" : "en"];
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [includeUnpaid, setIncludeUnpaid] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    tone: "ok" | "error";
    text: string;
  } | null>(null);
  const [redeeming, setRedeeming] = useState<GiftCardView | null>(null);
  const [bookingId, setBookingId] = useState("");
  /** The card a cancellation or a putting-back is being asked about. */
  const [confirming, setConfirming] = useState<{
    kind: "cancel" | "restore";
    card: GiftCardView;
  } | null>(null);
  /** The card whose delivery address is being corrected, and the new one. */
  const [editing, setEditing] = useState<GiftCardView | null>(null);
  const [emailDraft, setEmailDraft] = useState("");
  /** What the search box holds, and the search in force (normalised), if any. */
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void listGiftCards(
      getAccessToken(),
      search !== null ? { query: search } : { includeUnpaid },
    )
      .then((reply) => {
        if (cancelled) return;
        setLoaded(
          reply.ok
            ? {
                kind: "ready",
                cards: reply.cards,
                truncated: reply.truncated,
                hiddenUnpaid: reply.hiddenUnpaid,
              }
            : { kind: "failed" },
        );
      })
      .catch(() => {
        if (!cancelled) setLoaded({ kind: "failed" });
      });
    return () => {
      cancelled = true;
    };
  }, [attempt, includeUnpaid, search]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);

  /** Closes every open question (one at a time). */
  function closeQuestions() {
    setRedeeming(null);
    setBookingId("");
    setConfirming(null);
    setEditing(null);
    setEmailDraft("");
  }

  function runSearch() {
    const found = giftSearchOf(searchText);
    if (!found) {
      setNotice({ tone: "error", text: copy.search.invalid });
      return;
    }
    setNotice(null);
    closeQuestions();
    setLoaded({ kind: "loading" });
    setSearch("code" in found ? found.code : found.order);
  }

  function clearSearch() {
    setSearchText("");
    setNotice(null);
    if (search === null) return;
    setLoaded({ kind: "loading" });
    setSearch(null);
  }

  async function confirmRecipient() {
    if (!editing) return;
    const card = editing;
    setBusyId(card.id);
    setNotice(null);
    try {
      const reply = await updateGiftRecipientEmail(getAccessToken(), {
        id: card.id,
        email: emailDraft.trim(),
      });
      setNotice(
        reply.ok
          ? { tone: "ok", text: copy.recipient.done }
          : { tone: "error", text: errorText(copy, reply.error) },
      );
      if (reply.ok || RECIPIENT_STALE.includes(reply.error)) {
        setEditing(null);
        setEmailDraft("");
        reload();
      }
    } catch {
      setNotice({ tone: "error", text: errorText(copy, "failed") });
    } finally {
      setBusyId(null);
    }
  }

  async function confirmRedeem() {
    if (!redeeming) return;
    const trimmed = bookingId.trim();
    if (trimmed && !GUID.test(trimmed)) {
      setNotice({ tone: "error", text: errorText(copy, "invalid") });
      return;
    }
    setBusyId(redeeming.id);
    setNotice(null);
    try {
      const reply = await redeemGiftCard(getAccessToken(), {
        id: redeeming.id,
        bookingId: trimmed || null,
      });
      setNotice(
        reply.ok
          ? { tone: "ok", text: copy.redeemed }
          : { tone: "error", text: errorText(copy, reply.error) },
      );
      if (reply.ok || reply.error === "timeout") {
        setRedeeming(null);
        setBookingId("");
        reload();
      }
    } catch {
      setNotice({ tone: "error", text: errorText(copy, "failed") });
    } finally {
      setBusyId(null);
    }
  }

  /** Answers after which the list in front of the person is out of date. */
  const STALE = [
    "timeout",
    "not_found",
    "already_cancelled",
    "already_redeemed",
    "not_cancellable",
    "not_redeemed",
  ];

  async function confirmCancel() {
    if (confirming?.kind !== "cancel") return;
    const card = confirming.card;
    setBusyId(card.id);
    setNotice(null);
    try {
      const reply = await cancelGiftCard(getAccessToken(), { id: card.id });
      setNotice(
        reply.ok
          ? {
              tone: "ok",
              text: fill(copy.cancel.done, {
                amount: formatPrice(
                  (card.amountPaidCents ?? card.priceCents) / 100,
                  locale === "es" ? "es" : "en",
                ),
                order: card.redsysOrder,
              }),
            }
          : { tone: "error", text: errorText(copy, reply.error) },
      );
      if (reply.ok || STALE.includes(reply.error)) {
        setConfirming(null);
        reload();
      }
    } catch {
      setNotice({ tone: "error", text: errorText(copy, "failed") });
    } finally {
      setBusyId(null);
    }
  }

  async function confirmRestore() {
    if (confirming?.kind !== "restore") return;
    const card = confirming.card;
    setBusyId(card.id);
    setNotice(null);
    try {
      const reply = await restoreGiftCard(getAccessToken(), { id: card.id });
      setNotice(
        reply.ok
          ? { tone: "ok", text: copy.restore.done }
          : { tone: "error", text: errorText(copy, reply.error) },
      );
      if (reply.ok || STALE.includes(reply.error)) {
        setConfirming(null);
        reload();
      }
    } catch {
      setNotice({ tone: "error", text: errorText(copy, "failed") });
    } finally {
      setBusyId(null);
    }
  }

  async function resend(card: GiftCardView) {
    setBusyId(card.id);
    setNotice(null);
    try {
      const reply = await resendGiftCard(getAccessToken(), { id: card.id });
      setNotice(
        reply.ok
          ? { tone: "ok", text: copy.resend.done }
          : { tone: "error", text: errorText(copy, reply.error) },
      );
      if (reply.ok || RESEND_STALE.includes(reply.error)) reload();
    } catch {
      setNotice({ tone: "error", text: errorText(copy, "failed") });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="flex flex-col gap-4">
      <header>
        <h1 className="text-petroleum-700 text-2xl font-medium">
          {copy.title}
        </h1>
        <p className="text-petroleum-400 mt-1 text-sm">{copy.intro}</p>
      </header>

      {notice ? (
        <p
          role={notice.tone === "error" ? "alert" : "status"}
          className={
            notice.tone === "error"
              ? "text-sm text-red-700"
              : "text-petroleum-700 text-sm"
          }
        >
          {notice.text}
        </p>
      ) : null}

      {redeeming ? (
        <RedeemPanel
          card={redeeming}
          copy={copy}
          bookingId={bookingId}
          busy={busyId !== null}
          onBookingId={setBookingId}
          onConfirm={() => void confirmRedeem()}
          onCancel={() => {
            setRedeeming(null);
            setBookingId("");
          }}
        />
      ) : null}

      {editing ? (
        <RecipientPanel
          card={editing}
          copy={copy}
          email={emailDraft}
          busy={busyId !== null}
          onEmail={setEmailDraft}
          onConfirm={() => void confirmRecipient()}
          onBack={() => {
            setEditing(null);
            setEmailDraft("");
          }}
        />
      ) : null}

      <form
        role="search"
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          runSearch();
        }}
      >
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-petroleum-700">{copy.search.label}</span>
          <input
            type="search"
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
            placeholder={copy.search.placeholder}
            className="border-sand-200 rounded-lg border px-3 py-2 font-mono"
            autoComplete="off"
            spellCheck={false}
            maxLength={64}
          />
        </label>
        <button
          type="submit"
          className="text-petroleum-700 rounded-full border px-4 py-2 text-sm"
        >
          {copy.search.action}
        </button>
        {search !== null ? (
          <button
            type="button"
            className="text-petroleum-500 text-sm underline"
            onClick={clearSearch}
          >
            {copy.search.clear}
          </button>
        ) : null}
      </form>

      {confirming ? (
        confirming.kind === "cancel" ? (
          <ConfirmPanel
            title={fill(copy.cancel.prompt, {
              code: confirming.card.code ?? "",
            })}
            body={copy.cancel.body}
            warning={
              withdrawalOpen(confirming.card.paidAt)
                ? null
                : fill(copy.cancel.late, { days: GIFT_WITHDRAWAL_DAYS })
            }
            confirmLabel={copy.cancel.confirm}
            backLabel={copy.cancel.back}
            busy={busyId !== null}
            onConfirm={() => void confirmCancel()}
            onBack={() => setConfirming(null)}
          />
        ) : (
          <ConfirmPanel
            title={fill(copy.restore.prompt, {
              code: confirming.card.code ?? "",
            })}
            body={copy.restore.body}
            confirmLabel={copy.restore.confirm}
            backLabel={copy.restore.back}
            busy={busyId !== null}
            onConfirm={() => void confirmRestore()}
            onBack={() => setConfirming(null)}
          />
        )
      ) : null}

      {loaded.kind === "loading" ? (
        <p className="text-petroleum-400 text-sm">{copy.loading}</p>
      ) : loaded.kind === "failed" ? (
        <div className="flex flex-col items-start gap-3">
          <p role="alert" className="text-petroleum-400 text-sm">
            {copy.loadFailed}
          </p>
          <button
            type="button"
            className="rounded-full border px-4 py-2 text-sm"
            onClick={() => {
              setLoaded({ kind: "loading" });
              reload();
            }}
          >
            {copy.retry}
          </button>
        </div>
      ) : (
        <>
          {search !== null ? (
            <p className="text-petroleum-400 text-xs">
              {fill(copy.search.showing, { query: search })}
            </p>
          ) : null}
          {loaded.cards.length === 0 ? (
            <p className="text-petroleum-400 text-sm">
              {search !== null ? copy.search.none : copy.empty}
            </p>
          ) : (
            <GiftTable
              cards={loaded.cards}
              copy={copy}
              locale={locale === "es" ? "es" : "en"}
              busyId={busyId}
              onRedeem={(card) => {
                setNotice(null);
                closeQuestions();
                setRedeeming(card);
              }}
              onResend={(card) => void resend(card)}
              onCancel={(card) => {
                setNotice(null);
                closeQuestions();
                setConfirming({ kind: "cancel", card });
              }}
              onRestore={(card) => {
                setNotice(null);
                closeQuestions();
                setConfirming({ kind: "restore", card });
              }}
              onEditRecipient={(card) => {
                setNotice(null);
                closeQuestions();
                setEditing(card);
                setEmailDraft(card.recipientEmail);
              }}
            />
          )}
          {loaded.truncated && search === null ? (
            <p className="text-petroleum-400 text-xs">{copy.truncated}</p>
          ) : null}
          <div
            className="flex flex-wrap items-center gap-3 text-xs"
            hidden={search !== null}
          >
            <button
              type="button"
              className="text-petroleum-500 underline"
              onClick={() => setIncludeUnpaid((on) => !on)}
            >
              {includeUnpaid ? copy.hideUnpaid : copy.showUnpaid}
            </button>
            {loaded.hiddenUnpaid > 0 && !includeUnpaid ? (
              <span className="text-petroleum-400">
                {fill(copy.unpaidHidden, { count: loaded.hiddenUnpaid })}
              </span>
            ) : null}
          </div>
        </>
      )}
    </section>
  );
}
