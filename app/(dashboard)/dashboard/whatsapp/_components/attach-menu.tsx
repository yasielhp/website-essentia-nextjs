"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { IconImage } from "@/components/ui/icons";
import { OptionSelect } from "@/components/ui/option-select";

/** What the clip can add to a reply. */
export type AttachChoice = "image" | "document" | "audio" | "link" | "template";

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
  template: (
    <Svg>
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <path d="M8 9h8M8 13h8M8 17h4" />
    </Svg>
  ),
};

/**
 * The clip of the reply box: a list with what can be added to the message
 * (the owner's request, 2026-12-07), in the dashboard's own select: a photo,
 * a document (PDF), an audio, a link and a template. Each option appears only
 * when the screen can do it: the three files need a way to send a file, the
 * template a way to send one.
 *
 * Choosing is not a value kept here: the list closes and the box does what the
 * choice says, so nothing is ever marked.
 */
export function AttachMenu({
  files,
  templates,
  disabled,
  onChoose,
  defaultOpen = false,
}: {
  /** The three kinds of file can be sent. */
  files: boolean;
  /** A template can be sent from here. */
  templates: boolean;
  disabled: boolean;
  onChoose: (choice: AttachChoice) => void;
  /** For a test of the open list; nothing else needs it. */
  defaultOpen?: boolean;
}) {
  const t = useTranslations("dashboard.whatsappInbox.reply");
  const choices: AttachChoice[] = [
    ...(files ? (["image", "document", "audio"] as const) : []),
    "link",
    ...(templates ? (["template"] as const) : []),
  ];
  return (
    <OptionSelect<AttachChoice>
      // Nothing is "selected": every option does something when it is pressed.
      value={"" as AttachChoice}
      onChange={onChoose}
      ariaLabel={t("attach.label")}
      disabled={disabled}
      commitOnArrows={false}
      placement="top"
      defaultOpen={defaultOpen}
      options={choices.map((choice) => ({
        value: choice,
        label: t(`attach.${choice}.label`),
        desc: t(`attach.${choice}.desc`),
        icon: ICONS[choice],
      }))}
      iconTrigger={{
        title: t("attach.label"),
        align: "start",
        className:
          "text-petroleum-500 hover:bg-sand-100 focus-visible:ring-petroleum-500 inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors outline-none focus-visible:ring-2 disabled:opacity-50",
        icon: (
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
        ),
      }}
    />
  );
}
