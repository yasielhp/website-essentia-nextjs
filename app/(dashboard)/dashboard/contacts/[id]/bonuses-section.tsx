"use client";

import { useState } from "react";
import Link from "next/link";
import { useRole } from "@/context/role-context";
import { transactionHref } from "@/lib/payments/transaction-link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { shortDate } from "./consent-date";
import { localDateStr } from "@/utils/format";
import type { ContactBonus } from "@/types/bonus";
import { GrantBonusDialog } from "./grant-bonus-dialog";
import { deleteContactBonus } from "@/actions/bonuses";
import { EditBonusDialog, VoidBonusDialog } from "./bonus-dialogs";
import { getAccessToken } from "@/lib/client-session";
import { notifyError, notifySuccess } from "@/lib/feedback";

const STATE_CLASS: Record<"active" | "used" | "expired" | "voided", string> = {
  active: "bg-green-100 text-green-700",
  used: "bg-sand-100 text-petroleum-500",
  expired: "bg-red-100 text-red-600",
  voided: "bg-red-100 text-red-600",
};

const LINK_CLASS =
  "inline-flex min-h-11 items-center text-sm underline underline-offset-4";

/**
 * The bonuses this contact bought, one line each: what it is, how many of its
 * sessions are used, when it expires, and — while there is a session left to
 * take and the bonus has not expired — a button to redeem one, which starts a
 * booking for this contact with the bonus ready to be used.
 *
 * Changing, voiding and deleting are for administrators and staff: a partner
 * sees and sells (the actions refuse her too).
 */
export function BonusesSection({
  loading,
  bonuses,
  contactId,
  onChanged,
}: {
  loading: boolean;
  bonuses: ContactBonus[];
  contactId: string;
  onChanged: () => void;
}) {
  const t = useTranslations("dashboard.contacts.detail.bonuses");
  const tBonuses = useTranslations("dashboard.bonuses");
  const tPay = useTranslations("dashboard.bookings.detail.payment");
  const { role } = useRole();
  const [granting, setGranting] = useState(false);
  const [editing, setEditing] = useState<ContactBonus | null>(null);
  const [voiding, setVoiding] = useState<ContactBonus | null>(null);
  const manages = role === "admin" || role === "staff";
  const [removing, setRemoving] = useState<ContactBonus | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);

  async function remove() {
    if (!removing) return;
    setRemoveBusy(true);
    setRemoveError(null);
    const { error } = await deleteContactBonus(getAccessToken(), removing.id);
    setRemoveBusy(false);
    if (error) {
      setRemoveError(t(`deleteError.${error}`));
      notifyError(t(`deleteError.${error}`));
      return;
    }
    setRemoving(null);
    notifySuccess(t("deleted"));
    onChanged();
  }

  const today = localDateStr(new Date());

  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-3">
        <span className="text-petroleum-500 text-sm">
          {!loading && t("total", { count: bonuses.length })}
        </span>
        <Button
          variant="solid"
          size="lg"
          onClick={() => setGranting(true)}
          disabled={loading}
        >
          {t("add")}
        </Button>
      </div>

      {loading ? (
        <div className="bg-sand-100 h-24 animate-pulse rounded-xl" />
      ) : bonuses.length === 0 ? (
        <p className="text-petroleum-300 text-sm">{t("empty")}</p>
      ) : (
        <div className="flex flex-col gap-4">
          {bonuses.map((b) => {
            const expired = b.expiresAt < today;
            const voided = b.voidedAt !== null;
            const canRedeem = b.remaining > 0 && !expired;
            // What the bonus is right now. Used up wins over expired: a bonus
            // with nothing left to take is finished whatever the date says.
            const state = voided
              ? "voided"
              : b.remaining === 0
                ? "used"
                : expired
                  ? "expired"
                  : "active";
            return (
              <div
                key={b.id}
                className="border-sand-200 flex flex-wrap items-center justify-between gap-4 rounded-2xl border bg-white p-5"
              >
                <div className="min-w-0">
                  <span
                    className={`mb-2 inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${STATE_CLASS[state]}`}
                  >
                    {t(`state.${state}`)}
                  </span>
                  <p className="text-petroleum-700 font-medium">
                    {tBonuses("label", { sessions: b.sessionsTotal })}
                  </p>
                  <p
                    className={`mt-1 text-sm ${expired ? "text-red-600" : "text-petroleum-500"}`}
                  >
                    {b.used}/{b.sessionsTotal} ·{" "}
                    {/* Of the used, the sessions lost to a late
                    cancellation: they are why the count is not the visits. */}
                    {b.lost > 0 && <>{t("lost", { count: b.lost })} · </>}
                    {b.voidedAt
                      ? t("voidedOn", { date: shortDate(b.voidedAt) })
                      : t(expired ? "expiredOn" : "expiresOn", {
                          date: shortDate(b.expiresAt),
                        })}
                  </p>
                  {/* What the team wrote about it. */}
                  {[b.voidReason, b.notes].map(
                    (line, i) =>
                      line && (
                        <p
                          key={i}
                          className="text-petroleum-400 mt-1 text-sm break-words"
                        >
                          {line}
                        </p>
                      ),
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  {role === "admin" && (
                    <Link
                      href={transactionHref(b.id, "bonus")}
                      className="text-petroleum-500 inline-flex min-h-11 items-center text-sm underline underline-offset-4"
                    >
                      {tPay("openTransaction")}
                    </Link>
                  )}
                  {/* Only a bonus nobody has drawn from, and not one the client
                      paid for online: those are money, and a mistake in them
                      is undone on the booking or by the bank. */}
                  {manages && !voided && (
                    <>
                      <button
                        id={`bonus-edit-${b.id}`}
                        type="button"
                        onClick={() => setEditing(b)}
                        className={`text-petroleum-500 ${LINK_CLASS}`}
                      >
                        {t("edit")}
                      </button>
                      <button
                        id={`bonus-void-${b.id}`}
                        type="button"
                        onClick={() => setVoiding(b)}
                        className={`text-red-500 hover:text-red-600 ${LINK_CLASS}`}
                      >
                        {t("void")}
                      </button>
                    </>
                  )}
                  {manages &&
                    !voided &&
                    b.used === 0 &&
                    b.paidMethod !== "online" && (
                      <button
                        type="button"
                        onClick={() => {
                          setRemoveError(null);
                          setRemoving(b);
                        }}
                        className={`text-red-500 hover:text-red-600 ${LINK_CLASS}`}
                      >
                        {t("delete")}
                      </button>
                    )}
                  {canRedeem && (
                    <Button
                      variant="solid"
                      size="lg"
                      href={`/dashboard/bookings/new?contact=${contactId}&bonus=${b.id}`}
                    >
                      {t("redeem")}
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {removing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-5">
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t("deleteDialog.title")}
            className="flex w-full max-w-sm flex-col gap-4 rounded-2xl bg-white p-6 shadow-xl"
          >
            <div className="flex flex-col gap-1">
              <h3 className="font-display text-petroleum-700 text-xl">
                {t("deleteDialog.title")}
              </h3>
              <p className="text-petroleum-400 text-sm">
                {t("deleteDialog.body", {
                  bonus: tBonuses("label", {
                    sessions: removing.sessionsTotal,
                  }),
                })}
              </p>
            </div>
            {removeError && (
              <p className="text-sm text-red-600" role="alert">
                {removeError}
              </p>
            )}
            <div className="flex flex-col gap-2">
              <Button
                variant="danger"
                size="md"
                onClick={() => void remove()}
                disabled={removeBusy}
                className="w-full"
              >
                {removeBusy
                  ? t("deleteDialog.deleting")
                  : t("deleteDialog.confirm")}
              </Button>
              <Button
                variant="outline"
                size="md"
                onClick={() => setRemoving(null)}
                disabled={removeBusy}
                className="w-full"
              >
                {t("dialog.cancel")}
              </Button>
            </div>
          </div>
        </div>
      )}

      {editing && (
        <EditBonusDialog
          bonus={editing}
          onClose={() => setEditing(null)}
          onDone={() => {
            setEditing(null);
            onChanged();
          }}
        />
      )}

      {voiding && (
        <VoidBonusDialog
          bonus={voiding}
          today={today}
          onClose={() => setVoiding(null)}
          onDone={() => {
            setVoiding(null);
            onChanged();
          }}
        />
      )}

      {granting && (
        <GrantBonusDialog
          contactId={contactId}
          onClose={() => setGranting(false)}
          onGranted={() => {
            setGranting(false);
            onChanged();
          }}
        />
      )}
    </div>
  );
}
