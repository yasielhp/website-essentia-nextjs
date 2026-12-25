"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { getSubscription, updateSubscription } from "@/actions/subscriptions";
import { LoadFailed } from "@/components/dashboard/load-failed";
import {
  CardSkeleton,
  HeaderSkeleton,
  LoadingRegion,
} from "@/components/dashboard/skeletons";
import { Button } from "@/components/ui/button";
import {
  INPUT_CLASS,
  SELECT_CLASS,
  TEXTAREA_CLASS,
} from "@/constants/form-styles";
import { useDynamicBreadcrumb } from "@/context/breadcrumb-context";
import { getAccessToken } from "@/lib/client-session";
import { notifyError, notifySuccess } from "@/lib/feedback";
import type {
  PlanOption,
  SubscriptionDetail,
  SubscriptionPayload,
} from "../types";

const CARD = "border-sand-200 rounded-2xl border bg-white p-6";
const LABEL = "text-petroleum-500 text-xs font-medium";
const STATUSES = ["active", "expired", "cancelled"];

type Loaded =
  | { kind: "loading" }
  | { kind: "failed" }
  | { kind: "missing" }
  | { kind: "ready"; subscription: SubscriptionDetail; plans: PlanOption[] };

const fullName = (s: SubscriptionDetail) =>
  [s.first_name, s.last_name].filter(Boolean).join(" ") || "—";

export function SubscriptionDetailView({ id }: { id: string }) {
  const t = useTranslations("dashboard.subscriptions.detail");
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  useDynamicBreadcrumb(
    loaded.kind === "ready" ? fullName(loaded.subscription) : null,
  );

  useEffect(() => {
    let cancelled = false;
    void getSubscription(getAccessToken(), id)
      .then((result) => {
        if (cancelled) return;
        setLoaded(
          result.ok
            ? {
                kind: "ready",
                subscription: result.subscription,
                plans: result.plans,
              }
            : { kind: result.error === "notFound" ? "missing" : "failed" },
        );
      })
      .catch(() => {
        if (!cancelled) setLoaded({ kind: "failed" });
      });
    return () => {
      cancelled = true;
    };
  }, [id, attempt]);

  if (loaded.kind === "loading") {
    return (
      <LoadingRegion label={t("loading")}>
        <HeaderSkeleton buttons={2} />
        <div className="space-y-6">
          <CardSkeleton lines={2} />
          <CardSkeleton lines={5} />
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
      <p className="text-petroleum-400 py-20 text-center text-sm">
        {t("notFound")}
      </p>
    );
  }
  return (
    <SubscriptionForm subscription={loaded.subscription} plans={loaded.plans} />
  );
}

function SubscriptionForm({
  subscription,
  plans,
}: {
  subscription: SubscriptionDetail;
  plans: PlanOption[];
}) {
  const t = useTranslations("dashboard.subscriptions");
  const tCommon = useTranslations("dashboard.common");
  const tToasts = useTranslations("dashboard.toasts");
  const { push } = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState<SubscriptionPayload>({
    plan: subscription.plan,
    status: subscription.status,
    startDate: subscription.start_date?.slice(0, 10) ?? "",
    endDate: subscription.end_date?.slice(0, 10) ?? "",
    notes: subscription.notes ?? "",
  });
  const set = (field: keyof SubscriptionPayload, value: string) =>
    setForm((prev) => ({ ...prev, [field]: value }));

  // What the row holds is always offered, even a plan no longer on sale.
  const planOptions = plans.some((p) => p.id === subscription.plan)
    ? plans
    : [{ id: subscription.plan, label: subscription.plan }, ...plans];
  const statusOptions = STATUSES.includes(subscription.status)
    ? STATUSES
    : [subscription.status, ...STATUSES];

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.startDate) {
      notifyError(
        `${t("form.fields.startDate")}: ${tCommon("selectRequired")}`,
      );
      return;
    }
    setSubmitting(true);
    const result = await updateSubscription(
      getAccessToken(),
      subscription.id,
      form,
    ).catch(() => ({ ok: false as const }));
    setSubmitting(false);
    if (!result.ok) {
      notifyError(t("detail.saveFailed"));
      return;
    }
    notifySuccess(tToasts("subscriptionSaved"));
    push("/dashboard/subscriptions");
  }

  const person = (
    <>
      <span className="text-petroleum-700 block font-medium break-words">
        {fullName(subscription)}
      </span>
      {[subscription.email, subscription.phone].filter(Boolean).map((line) => (
        <span
          key={line}
          className="text-petroleum-400 block text-sm break-words"
        >
          {line}
        </span>
      ))}
    </>
  );

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate>
      <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="font-display text-petroleum-700 text-3xl">
          {t("detail.title")}
        </h1>
        <div className="flex items-center gap-3">
          <Button variant="outline" size="md" href="/dashboard/subscriptions">
            {tCommon("cancel")}
          </Button>
          <Button type="submit" variant="solid" size="md" disabled={submitting}>
            {submitting ? t("detail.saving") : t("detail.save")}
          </Button>
        </div>
      </div>

      <div className="space-y-6">
        {subscription.contact_id ? (
          <Link
            href={`/dashboard/contacts/${subscription.contact_id}`}
            className={`${CARD} hover:bg-sand-50 block transition-colors`}
          >
            {person}
          </Link>
        ) : (
          <div className={CARD}>{person}</div>
        )}

        <div className={`${CARD} space-y-4`}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5">
              <span className={LABEL}>{t("form.fields.plan")}</span>
              <select
                value={form.plan}
                onChange={(e) => set("plan", e.target.value)}
                disabled={submitting}
                className={SELECT_CLASS}
              >
                {planOptions.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1.5">
              <span className={LABEL}>{t("form.fields.status")}</span>
              <select
                value={form.status}
                onChange={(e) => set("status", e.target.value)}
                disabled={submitting}
                className={SELECT_CLASS}
              >
                {statusOptions.map((status) => (
                  <option key={status} value={status}>
                    {t.has(`status.${status}`) ? t(`status.${status}`) : status}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1.5">
              <span className={LABEL}>{t("form.fields.startDate")}</span>
              <input
                type="date"
                value={form.startDate}
                onChange={(e) => set("startDate", e.target.value)}
                disabled={submitting}
                className={INPUT_CLASS}
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className={LABEL}>{t("form.fields.endDate")}</span>
              <input
                type="date"
                value={form.endDate}
                onChange={(e) => set("endDate", e.target.value)}
                disabled={submitting}
                className={INPUT_CLASS}
              />
            </label>
          </div>
          <label className="flex flex-col gap-1.5">
            <span className={LABEL}>{t("form.fields.notes")}</span>
            <textarea
              value={form.notes}
              onChange={(e) => set("notes", e.target.value)}
              rows={3}
              disabled={submitting}
              className={TEXTAREA_CLASS}
            />
          </label>
        </div>
      </div>
    </form>
  );
}
