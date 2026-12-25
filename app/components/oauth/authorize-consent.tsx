"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/input";
import { decideAuthorization } from "@/actions/oauth";

type Params = {
  clientId: string;
  redirectUri: string;
  state: string | undefined;
  codeChallenge: string;
  scope: string;
  resource: string | null;
};

/**
 * Allow or Cancel. Either answer ends with the browser going back to the
 * assistant, at the address the server builds and checks; nothing here builds
 * that address.
 */
export function AuthorizeConsent({
  allowed,
  canDraft,
  mayAddDraft,
  mayAddManage,
  params,
}: {
  /** Whether this person's role may connect an assistant at all. */
  allowed: boolean;
  /** Whether Allow grants the blog's write scope (what was asked, capped by the role). */
  canDraft: boolean;
  /** Not asked for, but her role may hold it: offered as a box she ticks. */
  mayAddDraft: boolean;
  /** Her role may hold the write of everything else: its own box, unticked. */
  mayAddManage: boolean;
  params: Params;
}) {
  const t = useTranslations("oauth.consent");
  const [busy, setBusy] = useState<"allow" | "deny" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [addDraft, setAddDraft] = useState(false);
  const [addManage, setAddManage] = useState(false);

  async function decide(decision: "allow" | "deny") {
    setBusy(decision);
    setError(null);
    const result = await decideAuthorization({
      decision,
      ...params,
      addBlogWrite: mayAddDraft && addDraft,
      addManageWrite: mayAddManage && addManage,
    });
    if (result.url) {
      window.location.assign(result.url);
      return;
    }
    setBusy(null);
    setError(result.error === "forbidden" ? t("forbidden") : t("failed"));
  }

  return (
    <div className="mt-6 flex flex-col gap-4">
      {allowed ? (
        <>
          <ul className="text-petroleum-500 list-disc space-y-1 pl-5 text-sm">
            <li>{t("canRead")}</li>
            {canDraft && <li>{t("canDraft")}</li>}
          </ul>
          {mayAddDraft && (
            <Checkbox
              label={t("addDraft")}
              checked={addDraft}
              onChange={(event) => setAddDraft(event.target.checked)}
              disabled={busy !== null}
            />
          )}
          {mayAddManage && (
            <Checkbox
              label={t("addManage")}
              checked={addManage}
              onChange={(event) => setAddManage(event.target.checked)}
              disabled={busy !== null}
            />
          )}
        </>
      ) : (
        <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">
          {t("forbidden")}
        </p>
      )}

      {error && (
        <p className="rounded-xl bg-red-100 px-4 py-3 text-sm text-red-600">
          {error}
        </p>
      )}

      <div className="flex flex-col gap-2">
        {allowed && (
          <Button
            variant="solid"
            size="lg"
            onClick={() => void decide("allow")}
            disabled={busy !== null}
            className="w-full"
          >
            {busy === "allow" ? t("allowing") : t("allow")}
          </Button>
        )}
        <Button
          variant="outline"
          size="lg"
          onClick={() => void decide("deny")}
          disabled={busy !== null}
          className="w-full"
        >
          {t("cancel")}
        </Button>
      </div>
    </div>
  );
}
