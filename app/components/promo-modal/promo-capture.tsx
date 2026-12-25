"use client";

import Link from "next/link";
import { useId, useRef, useState, type FormEvent } from "react";
import {
  captureFormErrors,
  problemOfOutcome,
  type CaptureFormErrors,
  type CaptureOutcome,
  type CaptureProblem,
} from "./capture";

/**
 * The words of the form, all of them the site's (the administrator's are the
 * title, the body, the button and the small print, which come as `text`).
 */
export type CaptureLabels = {
  emailLabel: string;
  emailPlaceholder: string;
  consentPrefix: string;
  privacyLink: string;
  /** Where the policy is, in HER language (`/privacy`, `/es/privacy`): built by the container. */
  privacyHref: string;
  consentSuffix: string;
  sending: string;
  successTitle: string;
  successBody: string;
  done: string;
  errors: Record<CaptureProblem, string>;
  data: {
    toggle: string;
    controller: string;
    controllerValue: string;
    purpose: string;
    purposeValue: string;
    legalBasis: string;
    legalBasisValue: string;
    rights: string;
    rightsValue: string;
    fullDetails: string;
    contactEmail: string;
  };
};

/**
 * What a `capture` window shows in place of its code and its button: a field
 * for the address, the box that asks for her consent, the button that sends it
 * (the administrator's label), the small print and, in a fold, what the law
 * wants told where an address is collected (the footer's own wording).
 *
 * The consent is a box she ticks herself, never ticked for her and required:
 * the newsletter needs a yes (LSSI art. 21, GDPR art. 7), and the window says
 * what the yes is for. Nothing of what she types is kept or logged here: it
 * goes once to `subscribe`, which is the server's door.
 *
 * ONE ANSWER FOR EVERY GOOD ADDRESS. When the door says `ok` the form gives
 * way to the same thanks whoever the address is (new, already on the list,
 * unsubscribed): the thanks says what will happen IF the address is right, so
 * it tells a stranger nothing about an address. The words are drawn as text,
 * like every word of this window.
 */
export function PromoCaptureForm({
  buttonText,
  fineprint,
  labels,
  subscribe,
  onSubscribed,
  onDone,
  buttonClass,
  describedBy,
}: {
  /** The administrator's label for the button (`ACTIVA TU 10 %`). */
  buttonText: string;
  /** The administrator's small print; empty draws nothing. */
  fineprint: string;
  labels: CaptureLabels;
  /** Sends the address: the door's answer, never an exception. */
  subscribe: (email: string, consent: boolean) => Promise<CaptureOutcome>;
  /** Called once, when the door took the address. */
  onSubscribed: () => void;
  /** «Entendido»: closes the window after the thanks. */
  onDone: () => void;
  buttonClass: string;
  describedBy?: string;
}) {
  const id = useId();
  const [email, setEmail] = useState("");
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<CaptureFormErrors>({});
  const [problem, setProblem] = useState<CaptureProblem | null>(null);
  const [state, setState] = useState<"idle" | "sending" | "done">("idle");
  // A second press while one is on its way would send the address twice.
  const working = useRef(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (working.current) return;
    const found = captureFormErrors(email, consent);
    setErrors(found);
    setProblem(null);
    if (found.email || found.consent) return;
    working.current = true;
    setState("sending");
    let outcome: CaptureOutcome;
    try {
      outcome = await subscribe(email.trim(), consent);
    } catch {
      outcome = "failed";
    }
    working.current = false;
    const refused = problemOfOutcome(outcome);
    if (refused === null) {
      setEmail("");
      setConsent(false);
      setState("done");
      onSubscribed();
      return;
    }
    setProblem(refused);
    setState("idle");
  }

  if (state === "done") {
    return (
      <div role="status" className="flex w-full flex-col items-center gap-3">
        <p className="font-display text-petroleum-700 text-2xl leading-tight">
          {labels.successTitle}
        </p>
        <p className="text-petroleum-500 text-sm leading-relaxed font-light break-words">
          {labels.successBody}
        </p>
        <button type="button" onClick={onDone} className={buttonClass}>
          {labels.done}
        </button>
      </div>
    );
  }

  const sending = state === "sending";
  const emailId = `${id}-email`;
  const emailErrorId = `${id}-email-error`;
  const consentId = `${id}-consent`;
  const consentErrorId = `${id}-consent-error`;
  const data = labels.data;

  return (
    <form
      onSubmit={onSubmit}
      noValidate
      aria-describedby={describedBy}
      className="flex w-full flex-col gap-3 text-left"
    >
      <div className="flex flex-col gap-1">
        <label htmlFor={emailId} className="sr-only">
          {labels.emailLabel}
        </label>
        <input
          id={emailId}
          name="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          required
          maxLength={160}
          value={email}
          disabled={sending}
          placeholder={labels.emailPlaceholder}
          aria-invalid={errors.email ? true : undefined}
          aria-describedby={errors.email ? emailErrorId : undefined}
          onChange={(event) => {
            setEmail(event.target.value);
            if (errors.email) setErrors((e) => ({ ...e, email: undefined }));
          }}
          className="border-petroleum-200 text-petroleum-700 placeholder:text-petroleum-400 focus:border-petroleum-500 focus:ring-petroleum-500/20 h-12 w-full rounded-full border bg-white px-5 text-base transition-colors duration-200 outline-none focus:ring-2 disabled:opacity-50 aria-[invalid=true]:border-red-400"
        />
        {errors.email && (
          <p id={emailErrorId} className="px-2 text-xs text-red-600">
            {labels.errors[errors.email]}
          </p>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <div className="flex items-start gap-3">
          <input
            id={consentId}
            name="consent"
            type="checkbox"
            required
            checked={consent}
            disabled={sending}
            aria-invalid={errors.consent ? true : undefined}
            aria-describedby={errors.consent ? consentErrorId : undefined}
            onChange={(event) => {
              setConsent(event.target.checked);
              if (errors.consent)
                setErrors((e) => ({ ...e, consent: undefined }));
            }}
            className="accent-petroleum-700 mt-0.5 size-5 shrink-0 cursor-pointer"
          />
          <label
            htmlFor={consentId}
            className="text-petroleum-500 text-xs leading-relaxed"
          >
            {labels.consentPrefix}{" "}
            <Link
              href={labels.privacyHref}
              target="_blank"
              rel="noopener noreferrer"
              className="text-petroleum-700 underline underline-offset-2"
            >
              {labels.privacyLink}
            </Link>{" "}
            {labels.consentSuffix}
          </label>
        </div>
        {errors.consent && (
          <p id={consentErrorId} className="px-8 text-xs text-red-600">
            {labels.errors[errors.consent]}
          </p>
        )}
      </div>

      <button
        type="submit"
        disabled={sending}
        aria-busy={sending || undefined}
        className={`${buttonClass} disabled:opacity-60`}
      >
        {sending ? labels.sending : buttonText}
      </button>

      {problem !== null && (
        <p role="alert" className="text-center text-xs text-red-600">
          {labels.errors[problem]}
        </p>
      )}

      {fineprint.trim() !== "" && (
        <p className="text-petroleum-500 text-center text-xs leading-relaxed font-light break-words">
          {fineprint.trim()}
        </p>
      )}

      <details className="text-petroleum-500 text-xs">
        <summary className="cursor-pointer text-center tracking-wide uppercase max-md:py-3.5">
          {data.toggle}
        </summary>
        <p className="pt-2 leading-relaxed">
          <strong className="font-medium">{data.controller}:</strong>{" "}
          {data.controllerValue} <br />
          <strong className="font-medium">{data.purpose}:</strong>{" "}
          {data.purposeValue} <br />
          <strong className="font-medium">{data.legalBasis}:</strong>{" "}
          {data.legalBasisValue} <br />
          <strong className="font-medium">{data.rights}:</strong>{" "}
          {data.rightsValue}{" "}
          <a
            href={`mailto:${data.contactEmail}`}
            className="underline underline-offset-2"
          >
            {data.contactEmail}
          </a>
          . {data.fullDetails}{" "}
          <Link
            href={labels.privacyHref}
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-2"
          >
            {labels.privacyLink}
          </Link>
          .
        </p>
      </details>
    </form>
  );
}
