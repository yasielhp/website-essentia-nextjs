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
import { Button } from "@/components/ui/button";
import { IconPlus } from "@/components/ui/icons";
import {
  ListFilters,
  type ListFilter,
} from "@/components/dashboard/list-filters";
import { TableSkeleton } from "@/components/dashboard/skeletons";
import { getAccessToken } from "@/lib/client-session";
import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import type { GiftCardView } from "@/lib/gifts/admin";
import { newGiftHref } from "@/lib/gifts/routes";
import { GIFT_WITHDRAWAL_DAYS, withdrawalOpen } from "@/lib/gifts/rules";
import { formatPrice } from "@/utils/format";
import { GIFT_COPY, fill } from "../_lib/copy";
import { errorText, filterGifts, type GiftFilters } from "../_lib/view";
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
 * The gift cards of the centre, for the team, the orders never paid among them
 * (the column «Pago» tells them apart). A read that fails is said as
 * such with a way to try again: never an empty list, which would read as "no
 * cards yet". Redeeming asks first (and for the booking made for the card,
 * which is optional), and so do cancelling a card (the withdrawal) and putting
 * a redeemed one back; sending again does not. Correcting the delivery
 * address asks for the new one. Whatever the server answers is said in words,
 * and what is done reloads the list. «Crear tarjeta» opens the page where a
 * card paid at the centre is made (`new/page.tsx`).
 */
export function GiftList() {
  const locale = useDashboardLocale();
  const copy = GIFT_COPY[locale === "es" ? "es" : "en"];
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [applied, setApplied] = useState<GiftFilters>({});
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

  useEffect(() => {
    let cancelled = false;
    void listGiftCards(getAccessToken(), { includeUnpaid: true })
      .then((reply) => {
        if (cancelled) return;
        if (!reply.ok) {
          setLoaded({ kind: "failed" });
          return;
        }
        setLoaded({
          kind: "ready",
          cards: reply.cards,
          truncated: reply.truncated,
        });
      })
      .catch(() => {
        if (!cancelled) setLoaded({ kind: "failed" });
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);

  /** Closes every open question (one at a time). */
  function closeQuestions() {
    setRedeeming(null);
    setBookingId("");
    setConfirming(null);
    setEditing(null);
    setEmailDraft("");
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
              text: fill(
                card.paidMethod ? copy.cancel.doneDesk : copy.cancel.done,
                {
                  amount: formatPrice(
                    (card.amountPaidCents ?? card.priceCents) / 100,
                    locale === "es" ? "es" : "en",
                  ),
                  order: card.redsysOrder,
                },
              ),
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

  const filters: ListFilter<keyof GiftFilters>[] = [
    {
      key: "payment",
      label: copy.columns.payment,
      options: [
        { value: "paid", label: copy.payment.paid },
        { value: "pending", label: copy.payment.pending },
      ],
    },
    {
      key: "status",
      label: copy.columns.status,
      options: (["paid", "delivered", "redeemed", "cancelled"] as const).map(
        (value) => ({ value, label: copy.status[value] }),
      ),
    },
  ];

  return (
    <section className="flex flex-col gap-4">
      {/* The bar over the page already names it: the title is for a screen
          reader. */}
      <h1 className="sr-only">{copy.title}</h1>
      <header className="mb-2 flex items-center justify-between gap-3">
        <Button href={newGiftHref()} className="gap-2">
          <IconPlus />
          {copy.create}
        </Button>
        <ListFilters
          filters={filters}
          applied={applied}
          onApply={(next) => {
            // A question open about a card the filters may hide is closed.
            setNotice(null);
            closeQuestions();
            setApplied(next);
          }}
        />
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

      {confirming ? (
        confirming.kind === "cancel" ? (
          <ConfirmPanel
            title={fill(copy.cancel.prompt, {
              code: confirming.card.code ?? "",
            })}
            body={
              confirming.card.paidMethod
                ? copy.cancel.bodyDesk
                : copy.cancel.body
            }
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
        <div
          aria-busy="true"
          className="border-sand-200 overflow-hidden rounded-2xl border bg-white"
        >
          <p className="sr-only">{copy.loading}</p>
          <TableSkeleton cols={9} />
        </div>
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
          <GiftTable
            cards={filterGifts(loaded.cards, applied)}
            empty={loaded.cards.length > 0 ? copy.noMatch : copy.empty}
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
          {loaded.truncated ? (
            <p className="text-petroleum-400 text-xs">{copy.truncated}</p>
          ) : null}
        </>
      )}
    </section>
  );
}
