"use client";

import { useEffect, useState } from "react";
import { useRole } from "@/context/role-context";
import { FREE_METHOD } from "@/lib/payments/methods";
import {
  bookGiftCard,
  cancelGiftCard,
  changeGiftTreatment,
  getGiftCard,
  redeemGiftCard,
  resendGiftCard,
  restoreGiftCard,
  updateGiftCard,
} from "@/actions/gifts";
import { LoadFailed } from "@/components/dashboard/load-failed";
import {
  CardSkeleton,
  HeaderSkeleton,
  LoadingRegion,
  StripSkeleton,
} from "@/components/dashboard/skeletons";
import { Button } from "@/components/ui/button";
import { useDynamicBreadcrumb } from "@/context/breadcrumb-context";
import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import { getAccessToken } from "@/lib/client-session";
import type { GiftCardDetail } from "@/lib/gifts/admin";
import { GIFTS_PATH } from "@/lib/gifts/routes";
import { GIFT_WITHDRAWAL_DAYS, withdrawalOpen } from "@/lib/gifts/rules";
import { formatPrice } from "@/utils/format";
import { fill, GIFT_COPY } from "../_lib/copy";
import { errorText } from "../_lib/view";
import { ConfirmDialog } from "../../settings/messages/email/confirm-dialog";
import { GiftEditForm, type GiftEdit } from "./gift-edit-form";
import {
  CANCEL_BUTTON,
  GiftHeader,
  GiftRows,
  GiftStrip,
  type GiftRow,
} from "./gift-sheet";
import {
  GiftStatusPanel,
  STATUS_SELECT,
  type GiftWhen,
} from "./gift-status-panel";
import { GiftTreatmentPanel } from "./gift-treatment-panel";
import { notifySuccess } from "@/lib/feedback";

type Loaded =
  | { kind: "loading" }
  | { kind: "failed" }
  | { kind: "missing" }
  | { kind: "ready"; card: GiftCardDetail };

/** What asks before it is done. */
type Question = "cancel" | "restore" | null;

/**
 * Answers after which the card on the screen is out of date: it is read again
 * and the question closes.
 */
const STALE: string[] = [
  "timeout",
  "not_found",
  "not_editable",
  "day_locked",
  "expired",
  "already_cancelled",
  "already_redeemed",
  "not_cancellable",
  "not_redeemed",
  "not_sendable",
  "scheduled",
  "in_progress",
  "not_redeemable",
  "treatment_changed",
];

/**
 * One gift card, for the team: what is written about it, each line changed in
 * its place, and what can be done with it. Redeeming is changing its state,
 * which asks for the day and the hour and makes the booking; cancelling (the
 * withdrawal) and putting a redeemed card back ask first; sending again does
 * not. Whatever the server answers is said in words, and the card is read
 * again without blanking the page.
 *
 * A read that fails is not "not found": only an answer that says so is.
 */
export function GiftDetail({ id }: { id: string }) {
  const { role } = useRole();
  const locale = useDashboardLocale() === "es" ? "es" : "en";
  const copy = GIFT_COPY[locale];
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [question, setQuestion] = useState<Question>(null);
  /** The line being changed; one at a time. */
  const [open, setOpen] = useState<GiftRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{
    tone: "ok" | "error";
    text: string;
  } | null>(null);

  // An unpaid order has no code yet: its bank order names it.
  useDynamicBreadcrumb(
    loaded.kind === "ready"
      ? (loaded.card.code ?? loaded.card.redsysOrder)
      : null,
  );

  useEffect(() => {
    let cancelled = false;
    void getGiftCard(getAccessToken(), { id })
      .then((reply) => {
        if (cancelled) return;
        setLoaded(
          reply.ok
            ? { kind: "ready", card: reply.card }
            : reply.error === "not_found"
              ? { kind: "missing" }
              : { kind: "failed" },
        );
      })
      .catch(() => {
        if (!cancelled) setLoaded({ kind: "failed" });
      });
    return () => {
      cancelled = true;
    };
  }, [id, attempt]);

  function ask(next: Question) {
    setNotice(null);
    setQuestion(next);
  }

  function change(row: GiftRow | null) {
    setNotice(null);
    setOpen(row);
  }

  /** Runs one action, says what came of it and reads the card again. */
  async function act(
    call: () => Promise<{ ok: true } | { ok: false; error: string }>,
    done: string,
    // For an answer that says what is still to be done by hand: a toast goes.
    keep = false,
  ) {
    setBusy(true);
    setNotice(null);
    try {
      const reply = await call();
      if (reply.ok) {
        notifySuccess(done);
        if (keep) setNotice({ tone: "ok", text: done });
      } else {
        setNotice({ tone: "error", text: errorText(copy, reply.error) });
      }
      if (reply.ok || STALE.includes(reply.error)) {
        setQuestion(null);
        setOpen(null);
        setAttempt((n) => n + 1);
      }
    } catch {
      setNotice({ tone: "error", text: errorText(copy, "failed") });
    } finally {
      setBusy(false);
    }
  }

  if (loaded.kind === "loading") {
    return (
      <LoadingRegion label={copy.loading}>
        <HeaderSkeleton className="mb-6" />
        <StripSkeleton />
        <div className="space-y-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <CardSkeleton key={i} lines={1} />
          ))}
        </div>
      </LoadingRegion>
    );
  }
  if (loaded.kind === "failed") {
    return (
      <LoadFailed
        onRetry={() => {
          setLoaded({ kind: "loading" });
          setAttempt((n) => n + 1);
        }}
      />
    );
  }
  if (loaded.kind === "missing") {
    return (
      <div className="flex flex-col items-center gap-4 py-20">
        <p className="text-petroleum-400 text-sm">{copy.detail.notFound}</p>
        <Button variant="outline" href={GIFTS_PATH}>
          {copy.detail.back}
        </Button>
      </div>
    );
  }

  const { card } = loaded;
  const code = card.code ?? "";
  const failure = notice?.tone === "error" ? notice.text : null;

  const redeem = (when: GiftWhen) =>
    void act(
      () =>
        when
          ? bookGiftCard(getAccessToken(), { id: card.id, ...when })
          : redeemGiftCard(getAccessToken(), { id: card.id }),
      copy.redeemed,
    );
  // What was collected at the centre when the treatment changed goes back too.
  const collected = card.extras
    .filter(({ method }) => method !== FREE_METHOD)
    .reduce((sum, { cents }) => sum + cents, 0);
  const alsoReturn = (text: string) =>
    collected > 0
      ? `${text} ${fill(copy.cancel.extra, {
          amount: formatPrice(collected / 100, locale),
        })}`
      : text;
  const cancel = () =>
    void act(
      () => cancelGiftCard(getAccessToken(), { id: card.id }),
      alsoReturn(
        fill(
          card.paidMethod === FREE_METHOD
            ? copy.cancel.doneFree
            : card.paidMethod
              ? copy.cancel.doneDesk
              : copy.cancel.done,
          {
            amount: formatPrice(
              (card.amountPaidCents ?? card.priceCents) / 100,
              locale,
            ),
            order: card.redsysOrder,
          },
        ),
      ),
      true,
    );

  return (
    <div>
      <GiftHeader
        transaction={role === "admin"}
        card={card}
        copy={copy}
        busy={busy}
        onResend={() =>
          void act(
            () => resendGiftCard(getAccessToken(), { id: card.id }),
            copy.resend.done,
          )
        }
        onCancel={() => ask("cancel")}
      />

      {notice ? (
        <p
          role={notice.tone === "error" ? "alert" : "status"}
          className={`mb-6 rounded-xl px-4 py-3 text-sm ${
            notice.tone === "error"
              ? "bg-red-50 text-red-700"
              : "bg-green-50 text-green-800"
          }`}
        >
          {notice.text}
        </p>
      ) : null}

      <GiftStrip card={card} copy={copy} locale={locale} />

      <GiftRows
        card={card}
        copy={copy}
        locale={locale}
        open={open}
        onOpen={change}
        panel={
          open === "status" ? (
            <GiftStatusPanel
              card={card}
              copy={copy}
              locale={locale}
              busy={busy}
              onRedeem={redeem}
              onRestore={() => ask("restore")}
              onBack={() => change(null)}
            />
          ) : open === "treatment" ? (
            <GiftTreatmentPanel
              card={card}
              copy={copy}
              locale={locale}
              busy={busy}
              onSave={(change) =>
                void act(
                  () =>
                    changeGiftTreatment(getAccessToken(), {
                      id: card.id,
                      fromTierId: card.tierId,
                      ...change,
                    }),
                  copy.change.done,
                )
              }
              onBack={() => change(null)}
            />
          ) : open ? (
            <GiftEditForm
              key={open}
              card={card}
              row={open}
              title={
                open === "message" ? copy.detail.dedication : copy.columns[open]
              }
              copy={copy}
              busy={busy}
              onSave={(edit: GiftEdit) =>
                void act(
                  () =>
                    updateGiftCard(getAccessToken(), { id: card.id, ...edit }),
                  copy.edit.done,
                )
              }
              onBack={() => change(null)}
            />
          ) : null
        }
      />

      {question === "cancel" ? (
        <ConfirmDialog
          title={fill(copy.cancel.prompt, { code })}
          body={alsoReturn(
            card.paidMethod === FREE_METHOD
              ? copy.cancel.bodyFree
              : card.paidMethod
                ? copy.cancel.bodyDesk
                : copy.cancel.body,
          )}
          note={
            withdrawalOpen(card.paidAt)
              ? undefined
              : fill(copy.cancel.late, { days: GIFT_WITHDRAWAL_DAYS })
          }
          error={failure}
          yesLabel={copy.cancel.confirm}
          workingLabel={copy.working}
          noLabel={copy.cancel.back}
          returnTo={CANCEL_BUTTON}
          busy={busy}
          onCancel={() => ask(null)}
          onConfirm={cancel}
        />
      ) : question === "restore" ? (
        <ConfirmDialog
          title={fill(copy.restore.prompt, { code })}
          body={copy.restore.body}
          error={failure}
          yesLabel={copy.restore.confirm}
          yesVariant="solid"
          workingLabel={copy.working}
          noLabel={copy.restore.back}
          returnTo={STATUS_SELECT}
          busy={busy}
          onCancel={() => ask(null)}
          onConfirm={() =>
            void act(
              () => restoreGiftCard(getAccessToken(), { id: card.id }),
              copy.restore.done,
            )
          }
        />
      ) : null}
    </div>
  );
}
