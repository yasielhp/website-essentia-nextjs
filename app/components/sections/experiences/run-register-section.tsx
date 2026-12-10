"use client";

import { useRef, useEffect, useReducer, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import gsap from "gsap";
import Image from "next/image";
import Link from "next/link";
import { MapPin, Route, Lock, Calendar, type LucideIcon } from "lucide-react";
import { Button } from "@components/ui/button";
import { Checkbox } from "@components/ui/input";
import { Accordion } from "@components/ui/accordion";
import { contact } from "@/constants/contact";
import { insforge } from "@/lib/insforge";
import { getAccessToken } from "@/lib/client-session";
import {
  registerAccountForEvent,
  registerGuestForEvent,
} from "@/actions/event-registration";
import { useAuth } from "@/components/auth-provider";
import { useLocale, useTranslations } from "next-intl";
import { legalHref } from "@/lib/legal-href";
import { EmailInput } from "@/components/ui/email-input";

type Race = {
  id: string;
  title: string;
  description: string | null;
  date: string | null;
  location: string | null;
  distance_km: number | null;
  max_participants: number | null;
};

type Stage = "form" | "member-blocker" | "success";
type FormFields = {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
};

type RegisterState = {
  race: Race | null;
  stage: Stage;
  loading: boolean;
  checking: boolean;
  consent: boolean;
  consentError: string | undefined;
  /** The server did not register her (refused, or did not answer). */
  submitError: string | undefined;
  form: FormFields;
};

type RegisterAction =
  | { type: "SET_RACE"; race: Race }
  | { type: "SET_STAGE"; stage: Stage }
  | { type: "SUBMIT_START" }
  | { type: "SUBMIT_SUCCESS" }
  | { type: "SUBMIT_MEMBER_BLOCKER" }
  | { type: "CONFIRM_START" }
  | { type: "CONFIRM_SUCCESS" }
  | { type: "REGISTER_FAILED"; error: string }
  | { type: "SET_CONSENT"; value: boolean }
  | { type: "SET_CONSENT_ERROR"; error: string }
  | { type: "SET_FIELD"; field: keyof FormFields; value: string };

function registerReducer(
  state: RegisterState,
  action: RegisterAction,
): RegisterState {
  switch (action.type) {
    case "SET_RACE":
      return { ...state, race: action.race };
    case "SET_STAGE":
      return { ...state, stage: action.stage };
    case "SUBMIT_START":
      return { ...state, checking: true, submitError: undefined };
    case "SUBMIT_SUCCESS":
      return { ...state, checking: false, stage: "success" };
    case "SUBMIT_MEMBER_BLOCKER":
      return { ...state, checking: false, stage: "member-blocker" };
    case "CONFIRM_START":
      return { ...state, loading: true, submitError: undefined };
    case "CONFIRM_SUCCESS":
      return { ...state, loading: false, stage: "success" };
    case "REGISTER_FAILED":
      return {
        ...state,
        checking: false,
        loading: false,
        submitError: action.error,
      };
    case "SET_CONSENT":
      return { ...state, consent: action.value, consentError: undefined };
    case "SET_CONSENT_ERROR":
      return { ...state, consentError: action.error };
    case "SET_FIELD":
      return {
        ...state,
        form: { ...state.form, [action.field]: action.value },
      };
  }
}

const initialState: RegisterState = {
  race: null,
  stage: "form",
  loading: false,
  checking: false,
  consent: false,
  consentError: undefined,
  submitError: undefined,
  form: { firstName: "", lastName: "", email: "", phone: "" },
};

function formatRaceDate(iso: string | null, locale: string): string {
  if (!iso) return "—";
  const datePart = iso.split("T")[0];
  const [y, m, d] = datePart.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(
    locale === "es" ? "es-ES" : "en-GB",
    {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    },
  );
}

function formatRaceTime(iso: string | null): string {
  if (!iso) return "";
  const match = iso.match(/[T ](\d{2}:\d{2})/);
  if (!match) return "";
  return match[1] === "00:00" ? "" : match[1];
}

const inputClass =
  "bg-sand-100 text-petroleum-700 placeholder:text-petroleum-400 border border-sand-300 rounded-xl px-4 py-3 text-sm outline-none transition-colors duration-200 focus:border-petroleum-400 focus:ring-2 focus:ring-petroleum-200";

function Field({
  label,
  id,
  children,
}: {
  label: string;
  id: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-petroleum-500 text-sm font-medium">
        {label}
      </label>
      {children}
    </div>
  );
}

type RaceDetail = { id: string; icon: LucideIcon; value: string };

function RaceInfoPanel({
  race,
  raceDetails,
  displayDate,
  raceTime,
}: {
  race: Race | null;
  raceDetails: RaceDetail[];
  displayDate: string;
  raceTime: string;
}) {
  const t = useTranslations("experiences.runningClub.register");
  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="font-display text-petroleum-700 text-4xl md:text-5xl">
          {displayDate || t("title")}.
        </h1>
        {raceTime && (
          <p className="text-petroleum-400 mt-2 text-sm">{raceTime}</p>
        )}
      </div>

      <div className="relative h-52 overflow-hidden rounded-2xl md:h-64">
        <Image
          src="/images/community/running-club-next-900x600.webp"
          alt={t("imageAlt")}
          fill
          sizes="(max-width: 767px) 100vw, 50vw"
          className="object-cover"
        />
      </div>

      {raceDetails.length > 0 && (
        <div className="flex flex-col gap-3">
          {raceDetails.map(({ id, icon: Icon, value }) => (
            <div key={id} className="flex items-center gap-3">
              <Icon className="text-petroleum-400 shrink-0" size={15} />
              <p className="text-petroleum-500 text-sm">{value}</p>
            </div>
          ))}
        </div>
      )}

      {race?.description && (
        <p className="text-petroleum-500 text-sm leading-relaxed">
          {race.description}
        </p>
      )}
    </div>
  );
}

function MemberBlockerModal({ onBack }: { onBack: () => void }) {
  const t = useTranslations("experiences.runningClub.register.memberBlocker");
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-5">
      <div className="flex w-full max-w-sm flex-col gap-4 rounded-2xl bg-white p-6 shadow-xl">
        <div className="flex flex-col gap-1">
          <h3 className="font-display text-petroleum-700 text-xl">
            {t("heading")}
          </h3>
          <p className="text-petroleum-400 text-sm">{t("body")}</p>
        </div>
        <div className="flex flex-col gap-2">
          <Button variant="solid" size="md" href="/sign-in" className="w-full">
            {t("signIn")}
          </Button>
          <Button variant="ghost" size="md" onClick={onBack} className="w-full">
            {t("continue")}
          </Button>
        </div>
      </div>
    </div>
  );
}

type GuestFormProps = {
  form: FormFields;
  consent: boolean;
  consentError: string | undefined;
  submitError: string | undefined;
  checking: boolean;
  onField: (field: keyof FormFields, value: string) => void;
  onConsent: (value: boolean) => void;
  onSubmit: (e: React.FormEvent<HTMLFormElement>) => void;
};

function GuestRegistrationForm({
  form,
  consent,
  consentError,
  submitError,
  checking,
  onField,
  onConsent,
  onSubmit,
}: GuestFormProps) {
  const td = useTranslations("experiences.runningClub.register.details");
  const locale = useLocale();
  const tdp = useTranslations(
    "experiences.runningClub.register.dataProtection",
  );
  return (
    <div className="bg-sand-100 rounded-2xl p-8">
      <h2 className="font-display text-petroleum-700 mb-6 text-2xl">
        {td("title")}
      </h2>
      <form onSubmit={onSubmit} className="flex flex-col gap-5">
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <Field label={td("firstName")} id="first-name">
            <input
              id="first-name"
              name="firstName"
              type="text"
              required
              autoComplete="given-name"
              placeholder={td("firstNamePlaceholder")}
              value={form.firstName}
              onChange={(e) => onField("firstName", e.target.value)}
              disabled={checking}
              className={inputClass}
            />
          </Field>
          <Field label={td("lastName")} id="last-name">
            <input
              id="last-name"
              name="lastName"
              type="text"
              required
              autoComplete="family-name"
              placeholder={td("lastNamePlaceholder")}
              value={form.lastName}
              onChange={(e) => onField("lastName", e.target.value)}
              disabled={checking}
              className={inputClass}
            />
          </Field>
        </div>

        <Field label={td("email")} id="email">
          <EmailInput
            id="email"
            name="email"
            required
            placeholder={td("emailPlaceholder")}
            value={form.email}
            onChange={(value) => onField("email", value)}
            disabled={checking}
            className={inputClass}
          />
        </Field>

        <Field label={td("phone")} id="phone">
          <input
            id="phone"
            name="phone"
            type="tel"
            required
            autoComplete="tel"
            placeholder={td("phonePlaceholder")}
            value={form.phone}
            onChange={(e) => onField("phone", e.target.value)}
            disabled={checking}
            className={inputClass}
          />
        </Field>

        {/* Consentimiento — RGPD art. 7 / LOPDGDD art. 6 */}
        <Checkbox
          name="consent"
          checked={consent}
          onChange={(e) => onConsent(e.target.checked)}
          disabled={checking}
          error={consentError}
          label={
            <span className="text-petroleum-400 text-sm">
              {td("consent")}{" "}
              <Link
                href={legalHref(locale, "/terms")}
                className="text-petroleum-500 hover:text-petroleum-800 underline underline-offset-2 transition-colors"
                target="_blank"
              >
                {td("terms")}
              </Link>{" "}
              {td("consentAnd")}{" "}
              <Link
                href={legalHref(locale, "/privacy")}
                className="text-petroleum-500 hover:text-petroleum-800 underline underline-offset-2 transition-colors"
                target="_blank"
              >
                {td("privacy")}
              </Link>
              .
            </span>
          }
        />

        <Button
          variant="solid"
          size="md"
          type="submit"
          disabled={checking}
          className="w-full"
        >
          {checking ? td("submitting") : td("submit")}
        </Button>

        {submitError && (
          <p role="alert" className="text-sm text-red-600">
            {submitError}
          </p>
        )}

        {/* Información RGPD art. 13 */}
        <Accordion className="border-sand-500 rounded-2xl border px-6">
          <Accordion.Header iconClassName="text-petroleum-400">
            <span className="text-petroleum-400 w-full text-center text-xs tracking-wide uppercase">
              {tdp("heading")}
            </span>
          </Accordion.Header>
          <Accordion.Content>
            <p className="text-petroleum-400 pb-3 text-xs leading-relaxed">
              <strong className="font-medium">{tdp("controller")}</strong>{" "}
              {tdp("controllerValue")}
              <br />
              <strong className="font-medium">{tdp("purpose")}</strong>{" "}
              {tdp("purposeValue")}
              <br />
              <strong className="font-medium">{tdp("legalBasis")}</strong>{" "}
              {tdp("legalBasisValue")}
              <br />
              <strong className="font-medium">{tdp("rights")}</strong>{" "}
              {tdp("rightsValue")}{" "}
              <a
                href={`mailto:${contact.email}`}
                className="underline underline-offset-2"
              >
                {contact.email}
              </a>
              . {tdp("rightsFull")}{" "}
              <Link
                href={legalHref(locale, "/privacy")}
                className="underline underline-offset-2"
                target="_blank"
              >
                {tdp("privacy")}
              </Link>
              .
            </p>
          </Accordion.Content>
        </Accordion>
      </form>
    </div>
  );
}

function RunRegisterContent() {
  const { get } = useSearchParams();
  const { user, loading: authLoading } = useAuth();
  const locale = useLocale();
  const t = useTranslations("experiences.runningClub.register");
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [state, dispatch] = useReducer(registerReducer, initialState);
  const {
    race,
    stage,
    loading,
    checking,
    consent,
    consentError,
    submitError,
    form,
  } = state;

  useEffect(() => {
    const id = get("id");
    if (!id) return;
    void insforge.database
      .from("races")
      .select(
        "id, title, description, date, location, distance_km, max_participants",
      )
      .eq("id", id)
      .single()
      .then(({ data }) => {
        if (data) dispatch({ type: "SET_RACE", race: data as Race });
      });
  }, [get]);

  useEffect(() => {
    const ctx = gsap.context(() => {
      if (wrapperRef.current) {
        gsap.from(Array.from(wrapperRef.current.children), {
          opacity: 0,
          y: 30,
          stagger: 0.1,
          duration: 0.7,
          ease: "power3.out",
          delay: 0.1,
        });
      }
    });
    return () => ctx.revert();
  }, []);

  const raceTime = formatRaceTime(race?.date ?? null);
  const displayDate = race ? formatRaceDate(race.date, locale) : "";

  const raceDetails: RaceDetail[] = race
    ? [
        {
          id: "date",
          icon: Calendar,
          value: formatRaceDate(race.date, locale),
        },
        {
          id: "distance",
          icon: Route,
          value: race.distance_km ? `${race.distance_km} km` : "—",
        },
        { id: "access", icon: Lock, value: t("membersOnly") },
        { id: "location", icon: MapPin, value: race.location ?? "—" },
      ]
    : [];

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!consent) {
      dispatch({
        type: "SET_CONSENT_ERROR",
        error: t("details.consentError"),
      });
      return;
    }
    dispatch({ type: "SUBMIT_START" });

    // One call, on the server: whether the address is a member's, her
    // contact and her registration (`registerGuestForEvent`).
    const result = await registerGuestForEvent({
      kind: "race",
      eventId: race?.id ?? "",
      email: form.email,
      firstName: form.firstName,
      lastName: form.lastName,
      phone: form.phone,
      language: locale === "es" ? "es" : "en",
    }).catch(() => ({ ok: false as const, error: "failed" as const }));

    if (result.ok) {
      dispatch({ type: "SUBMIT_SUCCESS" });
    } else if (result.error === "member") {
      dispatch({ type: "SUBMIT_MEMBER_BLOCKER" });
    } else {
      dispatch({ type: "REGISTER_FAILED", error: t("error") });
    }
  };

  const handleConfirm = async () => {
    if (!user || !race) return;
    dispatch({ type: "CONFIRM_START" });
    // Her own account, the one her token proves on the server.
    const result = await registerAccountForEvent(getAccessToken(), {
      kind: "race",
      eventId: race.id,
    }).catch(() => ({ ok: false as const, error: "failed" as const }));
    if (result.ok) {
      dispatch({ type: "CONFIRM_SUCCESS" });
    } else {
      dispatch({ type: "REGISTER_FAILED", error: t("error") });
    }
  };

  return (
    <section className="bg-sand-50 min-h-dvh">
      <div className="mx-auto max-w-4xl px-5 pt-36 pb-24 md:pt-52">
        <div ref={wrapperRef} className="flex flex-col gap-12">
          <div className="grid grid-cols-1 gap-12 md:grid-cols-2 md:gap-16">
            <RaceInfoPanel
              race={race}
              raceDetails={raceDetails}
              displayDate={displayDate}
              raceTime={raceTime}
            />

            <div>
              {stage === "success" ? (
                <div className="bg-sand-100 flex flex-col gap-4 rounded-2xl p-8">
                  <p className="font-display text-petroleum-700 text-2xl">
                    {t("success.title")}
                  </p>
                  <p className="text-petroleum-400 text-sm leading-relaxed">
                    {t("success.bodyPrefix")}{" "}
                    <strong className="text-petroleum-500 font-medium">
                      {displayDate || race?.title || t("success.fallbackTitle")}
                    </strong>{" "}
                    {t("success.bodySuffix")}
                    {raceTime
                      ? ` ${t("success.seeYouAt")} ${raceTime} ${race?.location ?? t("success.atMeetingPoint")}.`
                      : ""}
                  </p>
                  <Link
                    href="/experiences/running-club"
                    className="text-petroleum-500 hover:text-petroleum-700 mt-2 text-sm underline underline-offset-4 transition-colors"
                  >
                    {t("success.back")}
                  </Link>
                </div>
              ) : !authLoading && user ? (
                <div className="bg-sand-100 flex flex-col gap-6 rounded-2xl p-8">
                  <div>
                    <h2 className="font-display text-petroleum-700 text-2xl">
                      {t("confirm.heading")}
                    </h2>
                    <p className="text-petroleum-400 mt-2 text-sm">
                      {t("confirm.registeringAs")}{" "}
                      <span className="text-petroleum-500 font-medium">
                        {user.email}
                      </span>
                    </p>
                  </div>
                  <Button
                    variant="solid"
                    size="md"
                    onClick={() => void handleConfirm()}
                    disabled={loading || !race}
                    className="w-full"
                  >
                    {loading ? t("confirm.submitting") : t("confirm.submit")}
                  </Button>
                  {submitError && (
                    <p role="alert" className="text-sm text-red-600">
                      {submitError}
                    </p>
                  )}
                </div>
              ) : (
                <GuestRegistrationForm
                  form={form}
                  consent={consent}
                  consentError={consentError}
                  submitError={submitError}
                  checking={checking}
                  onField={(field, value) =>
                    dispatch({ type: "SET_FIELD", field, value })
                  }
                  onConsent={(value) =>
                    dispatch({ type: "SET_CONSENT", value })
                  }
                  onSubmit={(e) => void handleSubmit(e)}
                />
              )}
            </div>
          </div>
        </div>
      </div>

      {stage === "member-blocker" && (
        <MemberBlockerModal
          onBack={() => dispatch({ type: "SET_STAGE", stage: "form" })}
        />
      )}
    </section>
  );
}

export default function RunRegisterSection() {
  return (
    <Suspense>
      <RunRegisterContent />
    </Suspense>
  );
}
