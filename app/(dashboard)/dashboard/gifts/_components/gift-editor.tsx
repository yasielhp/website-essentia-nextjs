"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { createGiftCard, giftDeskTreatments } from "@/actions/gifts";
import { LoadFailed } from "@/components/dashboard/load-failed";
import { CardSkeleton } from "@/components/dashboard/skeletons";
import {
  EMPTY_GIFT_FORM,
  validateGiftForm,
  type GiftField,
  type GiftFormErrors,
  type GiftFormValues,
} from "@/components/sections/gifts/form-model";
import { Button } from "@/components/ui/button";
import { EmailInput } from "@/components/ui/email-input";
import { OptionSelect } from "@/components/ui/option-select";
import {
  INPUT_CLASS,
  INVALID_BORDER,
  TEXTAREA_CLASS,
} from "@/constants/form-styles";
import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import { getAccessToken } from "@/lib/client-session";
import { notifySuccess } from "@/lib/feedback";
import type { GiftTreatment } from "@/lib/gifts/catalog";
import {
  GIFT_DESK_METHODS,
  type GiftDeskMethod,
} from "@/lib/gifts/desk-schema";
import { GIFTS_PATH } from "@/lib/gifts/routes";
import { DELIVERY_HOUR_CANARY } from "@/lib/gifts/rules";
import {
  deliverOnBounds,
  GIFT_DELIVERY_MAX_MONTHS,
  GIFT_EMAIL_MAX,
  GIFT_MESSAGE_MAX,
  GIFT_NAME_MAX,
} from "@/lib/gifts/schema";
import { formatPrice } from "@/utils/format";
import { fill, GIFT_COPY } from "../_lib/copy";
import { errorText } from "../_lib/view";

type Loaded =
  | { kind: "loading" }
  | { kind: "failed" }
  | { kind: "ready"; treatments: GiftTreatment[] };

/** The fields as this form draws them: where the first refused one is looked for. */
const ORDER: GiftField[] = [
  "tierId",
  "senderName",
  "senderEmail",
  "recipientName",
  "recipientEmail",
  "message",
  "deliverOn",
];
const idOf = (field: GiftField) => `gift-new-${field}`;

/** A white card of the form with its heading. */
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-sand-200 flex flex-col gap-4 rounded-2xl border bg-white p-6">
      <h2 className="font-display text-petroleum-700 text-xl">{title}</h2>
      {children}
    </section>
  );
}

/** A label over its control, with its help and its error under it. */
function Field({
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
  error?: string;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-petroleum-500 text-xs font-medium">
        {label}
        {required && (
          <span aria-hidden="true" className="text-red-400">
            {" "}
            *
          </span>
        )}
      </label>
      {children}
      {error && (
        <p id={`${id}-error`} role="alert" className="text-xs text-red-600">
          {error}
        </p>
      )}
      {help && (
        <p id={`${id}-help`} className="text-petroleum-400 text-xs">
          {help}
        </p>
      )}
    </div>
  );
}

/**
 * The page where the team makes a gift card paid at the centre (the owner's,
 * 2026-12-25). It judges what is typed with the gifts page's own rules
 * (`validateGiftForm`); the server judges it again and takes the name, the
 * length and the price from its own catalogue.
 *
 * ONE CARD PER SALE: `requestId` is the card's id on the server, so a second
 * press, or the same form sent again after an answer that never came, gets the
 * card already made and not another one. A form CHANGED after it was sent is
 * another sale and draws a new id: with the old one the server would answer
 * with the first card, and the correction would be lost without a word.
 *
 * Nothing typed is stored or logged: it lives in this state until the card is
 * made or the page is left.
 */
export function GiftEditor() {
  const router = useRouter();
  const locale = useDashboardLocale() === "es" ? "es" : "en";
  const copy = GIFT_COPY[locale];
  const f = copy.form;

  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  /** The form as it was last sent, to tell a retry from another sale. */
  const [sent, setSent] = useState<string | null>(null);
  const [bounds] = useState(() => deliverOnBounds());
  const [tierId, setTierId] = useState("");
  const [values, setValues] = useState<GiftFormValues>(EMPTY_GIFT_FORM);
  const [language, setLanguage] = useState<"es" | "en">("es");
  const [method, setMethod] = useState<GiftDeskMethod>("card");
  const [errors, setErrors] = useState<GiftFormErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void giftDeskTreatments(getAccessToken())
      .then((reply) => {
        if (cancelled) return;
        setLoaded(
          reply.ok
            ? { kind: "ready", treatments: reply.treatments }
            : { kind: "failed" },
        );
      })
      .catch(() => {
        if (!cancelled) setLoaded({ kind: "failed" });
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const treatments = loaded.kind === "ready" ? loaded.treatments : [];
  const chosen = treatments.find((item) => item.tierId === tierId) ?? null;
  const money = (cents: number) => formatPrice(cents / 100, locale);

  function change<K extends keyof GiftFormValues>(
    field: K,
    value: GiftFormValues[K],
  ) {
    setValues((now) => ({ ...now, [field]: value }));
    setErrors((now) => ({ ...now, [field]: undefined }));
  }

  const errorOf = (field: GiftField) => {
    const key = errors[field];
    return key
      ? fill(f.fields[key], { months: GIFT_DELIVERY_MAX_MONTHS })
      : undefined;
  };
  /** What every typed field has in common: its id, its state, its look. */
  const control = (field: GiftField, base = INPUT_CLASS) => ({
    id: idOf(field),
    disabled: saving,
    "aria-invalid": errors[field] ? true : undefined,
    "aria-describedby": errors[field] ? `${idOf(field)}-error` : undefined,
    className: `${base} ${INVALID_BORDER}`,
  });

  async function submit() {
    setFailure(null);
    const verdict = validateGiftForm(
      values,
      chosen?.tierId ?? null,
      language,
      chosen?.priceCents ?? null,
    );
    if (!verdict.ok) {
      setErrors(verdict.errors);
      setFailure(f.check);
      const first = ORDER.find((field) => verdict.errors[field]);
      if (first) document.getElementById(idOf(first))?.focus();
      return;
    }
    setErrors({});
    setSaving(true);
    const sale = { ...verdict.payload, paidMethod: method };
    const fingerprint = JSON.stringify(sale);
    const id =
      sent === null || sent === fingerprint ? requestId : crypto.randomUUID();
    setRequestId(id);
    setSent(fingerprint);
    try {
      const reply = await createGiftCard(getAccessToken(), {
        ...sale,
        requestId: id,
      });
      if (reply.ok) {
        notifySuccess(fill(f.done[reply.delivery], { code: reply.code }));
        router.push(GIFTS_PATH);
        return;
      }
      setFailure(
        reply.error === "timeout" ? f.timeout : errorText(copy, reply.error),
      );
      // What can be given, or its price, is no longer what is on the screen.
      if (reply.error === "price_changed" || reply.error === "not_giftable") {
        setAttempt((n) => n + 1);
      }
    } catch {
      // No answer at all: it may have been made.
      setFailure(f.timeout);
    }
    setSaving(false);
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <header>
        <h1 className="font-display text-petroleum-700 text-3xl">{f.title}</h1>
        <p className="text-petroleum-400 mt-1 text-sm">{f.intro}</p>
      </header>

      {loaded.kind === "loading" && (
        <div aria-busy="true" className="flex flex-col gap-6">
          <p className="sr-only">{copy.loading}</p>
          <CardSkeleton lines={1} />
          <CardSkeleton lines={3} />
        </div>
      )}
      {loaded.kind === "failed" && (
        <LoadFailed
          className="px-6 py-16"
          onRetry={() => {
            setLoaded({ kind: "loading" });
            setAttempt((n) => n + 1);
          }}
        />
      )}
      {loaded.kind === "ready" && treatments.length === 0 && (
        <p role="status" className="text-petroleum-400 text-sm">
          {f.noTreatments}
        </p>
      )}

      {loaded.kind === "ready" && treatments.length > 0 && (
        <form
          noValidate
          className="flex flex-col gap-6"
          onSubmit={(event) => {
            event.preventDefault();
            if (!saving) void submit();
          }}
        >
          <Section title={f.sections.treatment}>
            <Field
              id={idOf("tierId")}
              label={f.treatment}
              required
              error={errorOf("tierId")}
            >
              <OptionSelect
                id={idOf("tierId")}
                value={tierId}
                placeholder={f.treatmentPlaceholder}
                options={treatments.map((item) => ({
                  value: item.tierId,
                  label: item.name,
                  desc: fill(f.treatmentMeta, {
                    minutes: item.minutes,
                    price: money(item.priceCents),
                  }),
                }))}
                // A dozen treatments at most: a list, not a search.
                searchableFrom={100}
                onChange={(id) => {
                  setTierId(id);
                  setErrors((now) => ({ ...now, tierId: undefined }));
                }}
                disabled={saving}
                invalid={Boolean(errors.tierId)}
                ariaDescribedBy={
                  errors.tierId ? `${idOf("tierId")}-error` : undefined
                }
                ariaLabel={f.treatment}
              />
            </Field>
          </Section>

          <Section title={f.sections.sender}>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Field
                id={idOf("senderName")}
                label={f.senderName}
                required
                error={errorOf("senderName")}
              >
                <input
                  {...control("senderName")}
                  type="text"
                  autoComplete="off"
                  maxLength={GIFT_NAME_MAX}
                  value={values.senderName}
                  onChange={(e) => change("senderName", e.target.value)}
                />
              </Field>
              <Field
                id={idOf("senderEmail")}
                label={f.senderEmail}
                required
                help={f.senderEmailHelp}
                error={errorOf("senderEmail")}
              >
                <EmailInput
                  {...control("senderEmail")}
                  autoComplete="off"
                  maxLength={GIFT_EMAIL_MAX}
                  value={values.senderEmail}
                  onChange={(value) => change("senderEmail", value)}
                  hasError={Boolean(errors.senderEmail)}
                />
              </Field>
            </div>
          </Section>

          <Section title={f.sections.recipient}>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Field
                id={idOf("recipientName")}
                label={f.recipientName}
                required
                error={errorOf("recipientName")}
              >
                <input
                  {...control("recipientName")}
                  type="text"
                  autoComplete="off"
                  maxLength={GIFT_NAME_MAX}
                  value={values.recipientName}
                  onChange={(e) => change("recipientName", e.target.value)}
                />
              </Field>
              <Field
                id={idOf("recipientEmail")}
                label={f.recipientEmail}
                required
                error={errorOf("recipientEmail")}
              >
                <EmailInput
                  {...control("recipientEmail")}
                  autoComplete="off"
                  maxLength={GIFT_EMAIL_MAX}
                  value={values.recipientEmail}
                  onChange={(value) => change("recipientEmail", value)}
                  hasError={Boolean(errors.recipientEmail)}
                />
              </Field>
            </div>
            <Field
              id={idOf("message")}
              label={f.message}
              help={fill(f.messageCount, {
                count: values.message.length,
                max: GIFT_MESSAGE_MAX,
              })}
              error={errorOf("message")}
            >
              <textarea
                {...control("message", TEXTAREA_CLASS)}
                rows={3}
                maxLength={GIFT_MESSAGE_MAX}
                value={values.message}
                onChange={(e) => change("message", e.target.value)}
              />
            </Field>
          </Section>

          <Section title={f.sections.delivery}>
            <fieldset className="flex flex-col gap-3" disabled={saving}>
              <legend className="sr-only">{f.sections.delivery}</legend>
              {(["now", "date"] as const).map((option) => (
                <label
                  key={option}
                  className="text-petroleum-700 flex items-center gap-3 text-sm"
                >
                  <input
                    type="radio"
                    name="gift-new-delivery"
                    value={option}
                    checked={values.delivery === option}
                    onChange={() => change("delivery", option)}
                    className="accent-petroleum-700 size-4"
                  />
                  {option === "now" ? f.deliveryNow : f.deliveryDate}
                </label>
              ))}
            </fieldset>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {values.delivery === "date" && (
                <Field
                  id={idOf("deliverOn")}
                  label={f.deliverOn}
                  required
                  help={fill(f.deliverOnHelp, {
                    time: `${String(DELIVERY_HOUR_CANARY).padStart(2, "0")}:00`,
                  })}
                  error={errorOf("deliverOn")}
                >
                  <input
                    {...control("deliverOn")}
                    type="date"
                    min={bounds.min}
                    max={bounds.max}
                    value={values.deliverOn}
                    onChange={(e) => change("deliverOn", e.target.value)}
                  />
                </Field>
              )}
              <Field id="gift-new-language" label={f.language}>
                <OptionSelect
                  id="gift-new-language"
                  value={language}
                  options={(["es", "en"] as const).map((value) => ({
                    value,
                    label: f.languages[value],
                  }))}
                  onChange={setLanguage}
                  disabled={saving}
                  ariaLabel={f.language}
                />
              </Field>
            </div>
          </Section>

          <Section title={f.sections.payment}>
            <Field id="gift-new-method" label={f.method} help={f.methodHelp}>
              <OptionSelect
                id="gift-new-method"
                value={method}
                options={GIFT_DESK_METHODS.map((value) => ({
                  value,
                  label: copy.methods[value],
                }))}
                onChange={setMethod}
                disabled={saving}
                ariaLabel={f.method}
              />
            </Field>
            <div className="border-sand-100 flex items-baseline justify-between border-t pt-4">
              <span className="text-petroleum-700 text-sm font-medium">
                {f.total}
              </span>
              <span className="font-display text-petroleum-700 text-xl tabular-nums">
                {chosen ? money(chosen.priceCents) : "—"}
              </span>
            </div>
          </Section>

          {failure && (
            <p role="alert" className="text-sm text-red-600">
              {failure}
            </p>
          )}

          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <Button variant="outline" href={GIFTS_PATH}>
              {f.cancel}
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? f.submitting : f.submit}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
