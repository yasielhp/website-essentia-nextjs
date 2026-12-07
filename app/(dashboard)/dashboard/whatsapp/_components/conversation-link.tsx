"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ApiResult, ConversationOfContact } from "../_lib/api";
import { inboxApi } from "../_lib/client";
import { contactLinkHref } from "../_lib/contact-link";

/**
 * On a contact's page: a link to her WhatsApp conversation, when she has one.
 *
 * The page mounts this for administrators only (the inbox is theirs); the route
 * it asks refuses anybody else all the same, and for any answer that is not
 * "here is her conversation" this draws NOTHING: no placeholder, no error, no
 * line about a thing that may not exist for this account.
 */
export function ConversationLink({ contactId }: { contactId: string }) {
  const [held, setHeld] = useState<{
    key: string;
    result: ApiResult<ConversationOfContact>;
  } | null>(null);

  useEffect(() => {
    let active = true;
    void inboxApi
      .byContact(contactId)
      .then((result) => {
        if (active) setHeld({ key: contactId, result });
      })
      .catch(() => {
        if (active) {
          setHeld({ key: contactId, result: { ok: false, error: "network" } });
        }
      });
    return () => {
      active = false;
    };
  }, [contactId]);

  return (
    <ConversationLinkView
      href={contactLinkHref(
        held && held.key === contactId ? held.result : null,
      )}
    />
  );
}

/** The link itself: nothing when there is no address. */
export function ConversationLinkView({ href }: { href: string | null }) {
  const t = useTranslations("dashboard.whatsappInbox");
  if (href === null) return null;
  return (
    <p className="mt-4">
      <Link
        href={href}
        className="text-petroleum-600 hover:text-petroleum-700 text-sm font-medium underline underline-offset-2"
      >
        {t("contactLink")}
      </Link>
    </p>
  );
}
