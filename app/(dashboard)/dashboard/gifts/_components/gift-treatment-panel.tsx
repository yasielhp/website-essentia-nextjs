"use client";

import { useEffect, useState } from "react";
import { giftDeskTreatments } from "@/actions/gifts";
import { LoadFailed } from "@/components/dashboard/load-failed";
import { CardSkeleton, LoadingRegion } from "@/components/dashboard/skeletons";
import { StepCard } from "@/components/dashboard/step-card";
import { Button } from "@/components/ui/button";
import { OptionSelect } from "@/components/ui/option-select";
import { ServicePicker } from "@/components/ui/service-picker";
import { getAccessToken } from "@/lib/client-session";
import type { GiftCardDetail } from "@/lib/gifts/admin";
import type { GiftTreatment } from "@/lib/gifts/catalog";
import { giftDifferenceCents } from "@/lib/gifts/change-rules";
import {
  GIFT_DESK_METHODS,
  type GiftDeskMethod,
} from "@/lib/gifts/desk-schema";
import { formatPrice } from "@/utils/format";
import { fill, type GiftCopy } from "../_lib/copy";
import {
  treatmentOptions,
  treatmentPickerLabels,
} from "../_lib/treatment-options";

export type GiftTreatmentChange = {
  tierId: string;
  expectedExtraCents: number;
  paidMethod: GiftDeskMethod | null;
};

type Loaded = "loading" | "failed" | GiftTreatment[];

/**
 * Changing what a card gives. The new treatment is chosen in the selector of
 * «Nueva tarjeta»; a dearer one says what is left to collect and asks how it
 * was paid, and nothing is given back for a cheaper one.
 */
export function GiftTreatmentPanel({
  card,
  copy,
  locale,
  busy,
  onSave,
  onBack,
}: {
  card: GiftCardDetail;
  copy: GiftCopy;
  locale: "es" | "en";
  busy: boolean;
  onSave: (change: GiftTreatmentChange) => void;
  onBack: () => void;
}) {
  const [loaded, setLoaded] = useState<Loaded>("loading");
  const [attempt, setAttempt] = useState(0);
  const [tierId, setTierId] = useState("");
  const [method, setMethod] = useState<GiftDeskMethod | "">("");

  useEffect(() => {
    let cancelled = false;
    void giftDeskTreatments(getAccessToken()).then(
      (reply) => {
        if (!cancelled) setLoaded(reply.ok ? reply.treatments : "failed");
      },
      () => {
        if (!cancelled) setLoaded("failed");
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  if (loaded === "loading") {
    return (
      <LoadingRegion label={copy.loading}>
        <CardSkeleton lines={1} />
      </LoadingRegion>
    );
  }
  if (loaded === "failed") {
    return (
      <LoadFailed
        onRetry={() => {
          setLoaded("loading");
          setAttempt((n) => n + 1);
        }}
      />
    );
  }

  const others = loaded.filter((item) => item.tierId !== card.tierId);
  const options = treatmentOptions(others, copy, locale);
  const chosen = others.find((item) => item.tierId === tierId) ?? null;
  const extra = chosen
    ? giftDifferenceCents(card.valueCents, chosen.priceCents)
    : 0;

  return (
    <div className="space-y-3">
      <StepCard title={copy.columns.treatment}>
        {others.length === 0 ? (
          <p role="status" className="text-petroleum-400 text-sm">
            {copy.form.noTreatments}
          </p>
        ) : (
          <ServicePicker
            id="gift-treatment"
            options={options}
            selected={options.find(({ id }) => id === tierId) ?? null}
            onSelect={({ id }) => {
              setTierId(id);
              setMethod("");
            }}
            labels={treatmentPickerLabels(copy)}
          />
        )}
        {chosen && (
          <p role="status" className="text-petroleum-700 text-sm">
            {extra > 0
              ? fill(copy.change.extra, {
                  amount: formatPrice(extra / 100, locale),
                })
              : copy.change.noExtra}
          </p>
        )}
        {extra > 0 && (
          <OptionSelect<GiftDeskMethod | "">
            id="gift-extra-method"
            ariaLabel={copy.form.method}
            placeholder={copy.form.method}
            value={method}
            options={GIFT_DESK_METHODS.map((value) => ({
              value,
              label: copy.methods[value],
            }))}
            disabled={busy}
            onChange={setMethod}
          />
        )}
        {(card.deliveredAt || card.stuck) && (
          <p className="text-petroleum-400 text-xs">{copy.edit.sent}</p>
        )}
      </StepCard>

      <div className="flex gap-3 sm:justify-between">
        <Button
          variant="outline"
          size="md"
          disabled={busy}
          onClick={onBack}
          className="max-sm:flex-1"
        >
          {copy.edit.back}
        </Button>
        <Button
          size="md"
          disabled={busy || !chosen || (extra > 0 && !method)}
          onClick={() =>
            chosen &&
            onSave({
              tierId: chosen.tierId,
              expectedExtraCents: extra,
              paidMethod: extra > 0 ? method || null : null,
            })
          }
          className="max-sm:flex-1"
        >
          {busy ? copy.working : copy.edit.save}
        </Button>
      </div>
    </div>
  );
}
