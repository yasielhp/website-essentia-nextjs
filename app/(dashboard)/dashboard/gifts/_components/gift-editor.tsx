"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { CompletedRow } from "@/(dashboard)/dashboard/bookings/new/completed-row";
import { createGiftCard, giftDeskTreatments } from "@/actions/gifts";
import { LoadFailed } from "@/components/dashboard/load-failed";
import { CardSkeleton } from "@/components/dashboard/skeletons";
import { treatmentImage } from "@/components/sections/gifts/catalog-items";
import { GROUP_ORDER } from "@/components/sections/gifts/catalog-model";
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
  ServicePicker,
  type ServicePickerOption,
} from "@/components/ui/service-picker";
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
import { formatBookingDate, formatPrice } from "@/utils/format";
import { fill, GIFT_COPY } from "../_lib/copy";
import { errorText } from "../_lib/view";

type Loaded =
  | { kind: "loading" }
  | { kind: "failed" }
  | { kind: "ready"; treatments: GiftTreatment[] };

/** The steps in their order, each with the fields it asks for. */
const STEPS = [
  { id: "treatment", fields: ["tierId"] },
  { id: "sender", fields: ["senderName", "senderEmail"] },
  { id: "recipient", fields: ["recipientName", "recipientEmail", "message"] },
  { id: "delivery", fields: ["deliverOn"] },
  { id: "payment", fields: [] },
] as const satisfies readonly { id: string; fields: readonly GiftField[] }[];
const LAST = STEPS.length - 1;

/** The three selects, which start empty, and the step each one is in. */
const CHOICES = { delivery: 3, language: 3, method: 4 } as const;
type Choice = keyof typeof CHOICES;

const idOf = (field: GiftField) => `gift-new-${field}`;
/** What the keyboard lands on when a step opens. */
const START = [
  idOf("tierId"),
  idOf("senderName"),
  idOf("recipientName"),
  "gift-new-delivery",
  "gift-new-method",
];

/** The first step with a refused field, or -1. */
const stepOfErrors = (errors: GiftFormErrors) =>
  STEPS.findIndex(({ fields }) =>
    fields.some((field) => errors[field] !== undefined),
  );

/** The step being answered: a white card, as in «Nueva reserva». */
function StepCard({
  title,
  next,
  onNext,
  disabled,
  children,
}: {
  title: string;
  /** The button that closes the step; none on the last one. */
  next?: string;
  onNext?: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <section className="border-sand-200 animate-fade-in-up flex flex-col gap-4 rounded-2xl border bg-white p-6">
      <h2 className="text-petroleum-500 text-sm font-semibold">{title}</h2>
      {children}
      {next && (
        <Button
          type="button"
          size="sm"
          onClick={onNext}
          disabled={disabled}
          className="self-start"
        >
          {next}
        </Button>
      )}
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
 * 2026-12-25), step by step as a booking is made: each step, once answered,
 * folds into a line with «Cambiar» and the next one opens. The card is only
 * made from the last step, where the payment is: «Crear tarjeta», or the Enter
 * key in a field, closes the open step before that. It judges what is typed
 * with the gifts page's own rules (`validateGiftForm`); the server judges it
 * again and takes the name, the length and the price from its own catalogue.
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
  // Empty until somebody picks: nobody's card goes out on a value left there.
  const [delivery, setDelivery] = useState<GiftFormValues["delivery"] | "">("");
  const [language, setLanguage] = useState<"es" | "en" | "">("");
  const [method, setMethod] = useState<GiftDeskMethod | "">("");
  /** The selects refused for being empty. */
  const [empty, setEmpty] = useState<Choice[]>([]);
  const [errors, setErrors] = useState<GiftFormErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /** The step being answered, and the furthest one opened so far. */
  const [open, setOpen] = useState(0);
  const [reached, setReached] = useState(0);
  /** The field to land on once the step that has it is drawn. */
  const [landing, setLanding] = useState<{ id: string } | null>(null);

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

  useEffect(() => {
    if (landing) document.getElementById(landing.id)?.focus();
  }, [landing]);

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

  /** The empty selects among these steps, marked and landed on; true if any. */
  function refuseEmpty(upTo: number, from = 0): boolean {
    const picked = { delivery, language, method };
    const left = (Object.keys(CHOICES) as Choice[]).filter(
      (choice) =>
        !picked[choice] && CHOICES[choice] >= from && CHOICES[choice] <= upTo,
    );
    setEmpty(left);
    const first = left[0];
    if (!first) return false;
    show(CHOICES[first]);
    setLanding({ id: `gift-new-${first}` });
    return true;
  }
  const picking = (choice: Choice) => ({
    id: `gift-new-${choice}`,
    placeholder: copy.selectOption,
    invalid: empty.includes(choice),
    ariaDescribedBy: empty.includes(choice)
      ? `gift-new-${choice}-error`
      : undefined,
    ariaLabel: f[choice],
    disabled: saving,
    placement: "auto" as const,
  });
  const emptyError = (choice: Choice) =>
    empty.includes(choice) ? copy.selectRequired : undefined;
  const pickedNow = (choice: Choice) =>
    setEmpty((now) => now.filter((item) => item !== choice));

  /** Opens a step on its first field, or on the one that was refused. */
  function show(step: number, wrong: GiftFormErrors = {}) {
    const field = STEPS[step]!.fields.find((name) => wrong[name]);
    setLanding({ id: field ? idOf(field) : START[step]! });
    setErrors(wrong);
    setOpen(step);
    setReached((now) => Math.max(now, step));
  }

  const judge = (treatment: GiftTreatment | null) =>
    validateGiftForm(
      values,
      treatment?.tierId ?? null,
      // Only its fields are judged with it: an empty language stops the step.
      language || locale,
      treatment?.priceCents ?? null,
    );

  /**
   * Closes the open step if what it asks for is right, and goes on to the
   * furthest one. The other steps' fields are not judged yet.
   */
  function next(treatment = chosen) {
    setFailure(null);
    const verdict = judge(treatment);
    const wrong: GiftFormErrors = {};
    if (!verdict.ok) {
      for (const field of STEPS[open]!.fields) {
        wrong[field] = verdict.errors[field];
      }
    }
    if (stepOfErrors(wrong) !== -1) show(open, wrong);
    else if (refuseEmpty(open, open)) return;
    else show(Math.max(reached, Math.min(open + 1, LAST)));
  }

  async function submit() {
    setFailure(null);
    const verdict = judge(chosen);
    if (!verdict.ok) {
      setFailure(f.check);
      show(Math.max(stepOfErrors(verdict.errors), 0), verdict.errors);
      return;
    }
    if (refuseEmpty(LAST) || !method) {
      setFailure(f.check);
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
        show(0);
      }
    } catch {
      // No answer at all: it may have been made.
      setFailure(f.timeout);
    }
    setSaving(false);
  }

  const isOpen = (step: number) =>
    // The payment stays on the screen: the total and the button go with it.
    reached >= step && (open === step || step === LAST);
  /** What an answered step is folded into. */
  const row = (step: number, value: string) => (
    <CompletedRow
      label={f.sections[STEPS[step]!.id]}
      value={value}
      onEdit={() => {
        if (!saving) show(step);
      }}
    />
  );
  const treatmentText = (item: GiftTreatment) =>
    fill(f.treatmentMeta, {
      minutes: item.minutes,
      price: money(item.priceCents),
    });
  /** What can be given, in the same selector as «Nueva reserva». */
  const options: ServicePickerOption[] = treatments.map((item) => ({
    id: item.tierId,
    title: item.name,
    description: treatmentText(item),
    category: item.group,
    image: treatmentImage(item.name) ?? undefined,
  }));
  const ready = loaded.kind === "ready" && treatments.length > 0;
  const buttons = (className: string) => (
    <>
      <Button variant="outline" href={GIFTS_PATH} className={className}>
        {f.cancel}
      </Button>
      <Button type="submit" disabled={saving || !ready} className={className}>
        {saving ? f.submitting : f.submit}
      </Button>
    </>
  );

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (saving || !ready) return;
        // Never from a step still open, one gone back to included.
        if (open < LAST) next();
        else void submit();
      }}
    >
      <header className="mb-6 flex items-center justify-between gap-6">
        <h1 className="font-display text-petroleum-700 text-3xl">{f.title}</h1>
        <div className="hidden shrink-0 items-center gap-3 sm:flex">
          {buttons("")}
        </div>
      </header>

      {failure && (
        <p
          role="alert"
          className="mb-6 rounded-xl bg-red-100 px-4 py-3 text-sm text-red-600"
        >
          {failure}
        </p>
      )}

      {loaded.kind === "loading" && (
        <div aria-busy="true">
          <p className="sr-only">{copy.loading}</p>
          <CardSkeleton lines={1} />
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

      {ready && (
        <div className="space-y-3">
          {/* ── 1: what is given. Choosing it is answering it. ── */}
          {isOpen(0) || !chosen ? (
            <StepCard title={f.sections.treatment}>
              <ServicePicker
                id={idOf("tierId")}
                describedBy={
                  errors.tierId ? `${idOf("tierId")}-error` : undefined
                }
                options={options}
                selected={options.find(({ id }) => id === tierId) ?? null}
                onSelect={({ id }) => {
                  setTierId(id);
                  next(treatments.find((item) => item.tierId === id));
                }}
                labels={{
                  placeholder: f.treatmentPlaceholder,
                  modalTitle: f.treatmentModal,
                  close: f.close,
                  sections: GROUP_ORDER.map((group) => ({
                    category: group,
                    label: f.groups[group],
                  })),
                }}
              />
              {errors.tierId && (
                <p
                  id={`${idOf("tierId")}-error`}
                  role="alert"
                  className="text-xs text-red-600"
                >
                  {errorOf("tierId")}
                </p>
              )}
            </StepCard>
          ) : (
            row(0, `${chosen.name} · ${treatmentText(chosen)}`)
          )}

          {/* ── 2: who gives it ── */}
          {isOpen(1) ? (
            <StepCard
              title={f.sections.sender}
              next={f.next}
              onNext={() => next()}
              disabled={saving}
            >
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
            </StepCard>
          ) : (
            reached > 1 &&
            row(1, `${values.senderName.trim()} · ${values.senderEmail.trim()}`)
          )}

          {/* ── 3: who receives it ── */}
          {isOpen(2) ? (
            <StepCard
              title={f.sections.recipient}
              next={f.next}
              onNext={() => next()}
              disabled={saving}
            >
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
            </StepCard>
          ) : (
            reached > 2 &&
            row(
              2,
              `${values.recipientName.trim()} · ${values.recipientEmail.trim()}`,
            )
          )}

          {/* ── 4: when it goes out, and in which language ── */}
          {isOpen(3) ? (
            <StepCard
              title={f.sections.delivery}
              next={f.next}
              onNext={() => next()}
              disabled={saving}
            >
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <Field
                  id="gift-new-delivery"
                  label={f.delivery}
                  required
                  error={emptyError("delivery")}
                >
                  <OptionSelect<GiftFormValues["delivery"] | "">
                    {...picking("delivery")}
                    value={delivery}
                    options={[
                      { value: "now", label: f.deliveryNow },
                      { value: "date", label: f.deliveryDate },
                    ]}
                    onChange={(value) => {
                      if (value === "") return;
                      setDelivery(value);
                      change("delivery", value);
                      pickedNow("delivery");
                    }}
                  />
                </Field>
                <Field
                  id="gift-new-language"
                  label={f.language}
                  required
                  error={emptyError("language")}
                >
                  <OptionSelect<"es" | "en" | "">
                    {...picking("language")}
                    value={language}
                    options={(["es", "en"] as const).map((value) => ({
                      value,
                      label: f.languages[value],
                    }))}
                    onChange={(value) => {
                      setLanguage(value);
                      pickedNow("language");
                    }}
                  />
                </Field>
                {delivery === "date" && (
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
              </div>
            </StepCard>
          ) : (
            reached > 3 &&
            language &&
            row(
              3,
              `${values.delivery === "now" ? f.deliveryNow : formatBookingDate(values.deliverOn, locale)} · ${f.languages[language]}`,
            )
          )}

          {/* ── 5: the payment, and the total ── */}
          {isOpen(4) && (
            <StepCard title={f.sections.payment}>
              <Field
                id="gift-new-method"
                label={f.method}
                help={f.methodHelp}
                required
                error={emptyError("method")}
              >
                <OptionSelect<GiftDeskMethod | "">
                  {...picking("method")}
                  value={method}
                  options={GIFT_DESK_METHODS.map((value) => ({
                    value,
                    label: copy.methods[value],
                  }))}
                  onChange={(value) => {
                    setMethod(value);
                    pickedNow("method");
                  }}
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
            </StepCard>
          )}
        </div>
      )}

      <div className="mt-6 grid grid-cols-2 gap-3 sm:hidden">
        {buttons("w-full")}
      </div>
    </form>
  );
}
