"use client";

import {
  useEffect,
  useRef,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";
import { useTranslations } from "next-intl";
import { IconImage } from "@/components/ui/icons";

/** What the clip can add to a reply. */
export type AttachChoice =
  "image" | "document" | "audio" | "link" | "payLink" | "template";

const ICON = "size-5";

function Svg({ children }: { children: ReactNode }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={ICON}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

const ICONS: Record<AttachChoice, ReactNode> = {
  image: <IconImage className={ICON} />,
  document: (
    <Svg>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5M9 13h6M9 17h4" />
    </Svg>
  ),
  audio: (
    <Svg>
      <path d="M9 18V6l10-2v12" />
      <circle cx="6.5" cy="18" r="2.5" />
      <circle cx="16.5" cy="16" r="2.5" />
    </Svg>
  ),
  link: (
    <Svg>
      <path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1" />
      <path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1" />
    </Svg>
  ),
  payLink: (
    <Svg>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M3 10h18M7 15h3" />
    </Svg>
  ),
  template: (
    <Svg>
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <path d="M8 9h8M8 13h8M8 17h4" />
    </Svg>
  ),
};

/**
 * What can be added, in order: each only when the screen can do it. The
 * payment link (point 2.5 of the corrections) is offered only when the
 * conversation's contact has a booking waiting for payment; it follows the
 * plain link.
 */
export function attachChoices(input: {
  files: boolean;
  templates: boolean;
  payLink?: boolean;
}): AttachChoice[] {
  return [
    ...(input.files ? (["image", "document", "audio"] as const) : []),
    "link",
    ...(input.payLink ? (["payLink"] as const) : []),
    ...(input.templates ? (["template"] as const) : []),
  ];
}

/**
 * The clip of the reply box: it opens and closes the row of what can be added
 * (`AttachTray`), which the box draws above itself.
 */
export function AttachButton({
  open,
  disabled,
  trayId,
  onToggle,
  buttonRef,
}: {
  open: boolean;
  disabled: boolean;
  /** The id of the row it opens. */
  trayId: string;
  onToggle: () => void;
  buttonRef?: Ref<HTMLButtonElement>;
}) {
  const t = useTranslations("dashboard.whatsappInbox.reply");
  return (
    <button
      ref={buttonRef}
      type="button"
      onClick={onToggle}
      disabled={disabled}
      aria-label={t("attach.label")}
      title={t("attach.label")}
      aria-expanded={open}
      aria-controls={open ? trayId : undefined}
      className={`focus-visible:ring-petroleum-500 inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors outline-none focus-visible:ring-2 disabled:opacity-50 ${
        open
          ? "bg-petroleum-700 text-white"
          : "text-petroleum-500 hover:bg-sand-100"
      }`}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className="size-5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M21.44 11.05 12.25 20.24a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
      </svg>
    </button>
  );
}

/** Under Tailwind's `sm` the choices stand one under another (a phone). */
const NARROW = "(max-width: 639.98px)";

function subscribeNarrow(onChange: () => void): () => void {
  if (typeof window === "undefined" || !window.matchMedia) return () => {};
  const query = window.matchMedia(NARROW);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function isNarrow(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.(NARROW).matches;
}

/**
 * What the clip can add, as ONE ROW of choices under the line of how long is
 * left and above the box (the owner's request, 2026-12-07, in place of a small
 * list over the clip): a photo, a document (PDF), an audio, a link, a payment
 * link and a template, each with a word of what it is for. Each appears only
 * when the screen can do it (`attachChoices`).
 *
 * On a phone (under `sm`) the same choices stand one under another, as a list
 * the width of the box (the owner's request, 2026-12-07): a row would hide the
 * last ones off the screen.
 *
 * A toolbar: the arrows (left and right, up and down, Home, End) move along
 * it whichever way it stands, Escape closes it and
 * gives the focus back to the clip, and it takes the focus when it opens.
 * Choosing is not a value kept here: the row closes and the box does what the
 * choice says.
 */
export function AttachTray({
  id,
  files,
  templates,
  payLink = false,
  onChoose,
  onClose,
  autoFocus = true,
}: {
  id: string;
  /** The three kinds of file can be sent. */
  files: boolean;
  /** A template can be sent from here. */
  templates: boolean;
  /** The contact has a booking waiting for payment: a payment link can be made. */
  payLink?: boolean;
  onChoose: (choice: AttachChoice) => void;
  /** Escape: the box closes the row and gives the focus back to the clip. */
  onClose: () => void;
  autoFocus?: boolean;
}) {
  const t = useTranslations("dashboard.whatsappInbox.reply");
  const row = useRef<HTMLDivElement>(null);
  const choices = attachChoices({ files, templates, payLink });
  const narrow = useSyncExternalStore(subscribeNarrow, isNarrow, () => false);

  useEffect(() => {
    if (autoFocus) row.current?.querySelector("button")?.focus();
  }, [autoFocus]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const buttons = [
      ...(row.current?.querySelectorAll("button") ?? []),
    ] as HTMLButtonElement[];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const go = (index: number) => {
      event.preventDefault();
      buttons[(index + buttons.length) % buttons.length]?.focus();
    };
    if (event.key === "ArrowRight" || event.key === "ArrowDown") go(at + 1);
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp") go(at - 1);
    else if (event.key === "Home") go(0);
    else if (event.key === "End") go(buttons.length - 1);
    else if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  };

  return (
    <div
      id={id}
      ref={row}
      role="toolbar"
      aria-label={t("attach.label")}
      aria-orientation={narrow ? "vertical" : "horizontal"}
      onKeyDown={onKeyDown}
      className="flex flex-col gap-2 sm:flex-row sm:overflow-x-auto sm:pb-1"
    >
      {choices.map((choice, index) => (
        <button
          key={choice}
          type="button"
          // One stop for Tab: the arrows move inside the row.
          tabIndex={index === 0 ? 0 : -1}
          data-attach={choice}
          onClick={() => onChoose(choice)}
          className="border-sand-200 hover:bg-sand-100 focus-visible:ring-petroleum-500 flex w-full cursor-pointer items-center gap-3 rounded-2xl border bg-white px-3 py-2 text-left transition-colors outline-none focus-visible:ring-2 sm:w-auto sm:min-w-40 sm:shrink-0"
        >
          <span className="bg-sand-100 text-petroleum-600 inline-flex size-9 shrink-0 items-center justify-center rounded-xl">
            {ICONS[choice]}
          </span>
          <span className="min-w-0">
            <span className="text-petroleum-700 block text-sm font-medium">
              {t(`attach.${choice}.label`)}
            </span>
            <span className="text-petroleum-400 block text-xs whitespace-nowrap">
              {t(`attach.${choice}.desc`)}
            </span>
          </span>
        </button>
      ))}
    </div>
  );
}
