"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { saveHomeGifts } from "@/actions/gifts";
import { LoadFailed } from "@/components/dashboard/load-failed";
import { CardSkeleton } from "@/components/dashboard/skeletons";
import { TreatmentThumb } from "@/components/dashboard/treatment-thumb";
import { Button } from "@/components/ui/button";
import { OptionSelect } from "@/components/ui/option-select";
import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import { getAccessToken } from "@/lib/client-session";
import { notifySuccess } from "@/lib/feedback";
import type { GiftOption } from "@/lib/gifts/catalog";
import type { GiftChoiceReply } from "@/lib/gifts/choice-admin";
import { formatPrice } from "@/utils/format";

type Places = (string | null)[];

/** The value of a place nobody chose for: an id is never this. */
const AUTOMATIC = "automatic";

/**
 * The three treatments of the home page's gifts band, a select for each place.
 * Whether a treatment can be given at all is its session type's own switch
 * («Tarjeta regalo»), in the list above.
 *
 * A place offers only what can be given now, so switching a featured treatment
 * off makes its place automatic (which is what the page would do with it
 * anyway) and the card says so. Choosing for a place the treatment of another
 * one swaps the two.
 */
export function HomeGiftsCard({
  gifts,
  onChanged,
}: {
  /** What can be given and what is featured, read by the page; null until then. */
  gifts: GiftChoiceReply | null;
  /** Reads it again. */
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations("dashboard.settings.homeGifts");
  const locale = useDashboardLocale() === "es" ? "es" : "en";

  /** What was chosen and not saved yet; null shows what is stored. */
  const [draft, setDraft] = useState<Places | null>(null);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<"failed" | "timeout" | null>(null);

  if (gifts === null) return <CardSkeleton lines={4} />;
  if (!gifts.ok) {
    return (
      <LoadFailed className="px-6 py-10" onRetry={() => void onChanged()} />
    );
  }

  const stored = gifts.featured;
  const available = gifts.options.filter(
    (option) => option.given && option.blocked === null,
  );
  const canBe = (id: string | null) =>
    available.some((option) => option.tierId === id);
  // The band as it would be: a treatment that cannot be given leaves its place.
  const places = (draft ?? stored).map((id) => (canBe(id) ? id : null));
  const gone = stored.some((id) => id !== null && !canBe(id));
  const dirty = places.some((id, place) => id !== stored[place]);

  const meta = (option: GiftOption) =>
    option.minutes === null || option.priceCents === null
      ? undefined
      : t("meta", {
          minutes: option.minutes,
          price: formatPrice(option.priceCents / 100, locale),
        });

  /** One already in another place changes places with it: never drawn twice. */
  function choose(place: number, value: string) {
    const next = value === AUTOMATIC ? null : value;
    setDraft(
      places.map((id, at) => {
        if (at === place) return next;
        return next !== null && id === next ? (places[place] ?? null) : id;
      }),
    );
  }

  async function save() {
    setFailure(null);
    setSaving(true);
    try {
      const reply = await saveHomeGifts(getAccessToken(), { featured: places });
      if (reply.ok) {
        await onChanged();
        setDraft(null);
        notifySuccess(t("saved"));
      } else {
        setFailure(reply.error === "timeout" ? "timeout" : "failed");
      }
    } catch {
      setFailure("timeout");
    }
    setSaving(false);
  }

  return (
    <form
      className="border-sand-200 flex flex-col gap-5 border-t pt-8"
      onSubmit={(event) => {
        event.preventDefault();
        if (!saving && dirty) void save();
      }}
    >
      <div>
        <h2 className="font-display text-petroleum-700 text-xl">
          {t("title")}
        </h2>
        <p className="text-petroleum-400 mt-1 text-sm">{t("intro")}</p>
      </div>
      {gone && (
        <p
          role="status"
          className="rounded-xl bg-yellow-50 px-4 py-3 text-sm text-yellow-800"
        >
          {t("gone")}
        </p>
      )}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {places.map((id, place) => {
          const field = `gift-home-${place}`;
          const label = t("place", { number: place + 1 });
          return (
            <div key={field} className="flex min-w-0 flex-col gap-1.5">
              <label
                htmlFor={field}
                className="text-petroleum-500 text-xs font-medium"
              >
                {label}
              </label>
              <OptionSelect
                id={field}
                value={id ?? AUTOMATIC}
                options={[
                  {
                    value: AUTOMATIC,
                    label: t("automatic"),
                    desc: t("automaticHelp"),
                  },
                  ...available.map((option) => ({
                    value: option.tierId,
                    label: option.name,
                    desc: meta(option),
                    icon: <TreatmentThumb name={option.name} />,
                  })),
                ]}
                // Two dozen treatments at most: a list, not a search.
                searchableFrom={100}
                onChange={(value) => choose(place, value)}
                disabled={saving}
                ariaLabel={label}
                placement="auto"
              />
            </div>
          );
        })}
      </div>
      {failure && (
        <p role="alert" className="text-sm text-red-600">
          {t(failure)}
        </p>
      )}
      <Button type="submit" disabled={saving || !dirty} className="self-end">
        {saving ? t("saving") : t("save")}
      </Button>
    </form>
  );
}
