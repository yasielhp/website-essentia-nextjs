"use client";

import { useCallback, useEffect, useReducer, useState } from "react";
import { useTranslations } from "next-intl";
import { giftChoice } from "@/actions/gifts";
import { getAccessToken } from "@/lib/client-session";
import { insforge } from "@/lib/insforge";
import { notifySuccess } from "@/lib/feedback";
import { loadColorSettings, DEFAULT_COLORS } from "@/utils/color-settings";
import { bookableServices } from "@/data/services-data";
import type { GiftChoiceReply } from "@/lib/gifts/choice-admin";
import type { ColorSettings } from "@/utils/color-settings";
import type { TierRow, ModalState } from "@/types/settings";
import { TierModal } from "@/components/dashboard/settings/tier-modal";
import { SettingsCard } from "@/components/dashboard/settings/settings-card";
import { HomeGiftsCard } from "@/components/dashboard/settings/home-gifts-card";
import { Button } from "@/components/ui/button";
import { TierThumbnail } from "@/components/ui/tier-thumbnail";
import { LoadingRegion } from "@/components/dashboard/skeletons";

// ─── Reducer ──────────────────────────────────────────────────────────────────

type DataState = {
  mounted: boolean;
  colors: ColorSettings;
  serviceTiers: Record<string, TierRow[]>;
  modal: ModalState | null;
};

type DataAction =
  | {
      type: "INIT_DONE";
      colors: ColorSettings;
      serviceTiers: Record<string, TierRow[]>;
    }
  | { type: "SET_SERVICE_TIERS"; serviceTiers: Record<string, TierRow[]> }
  | { type: "SET_MODAL"; modal: ModalState | null }
  | { type: "SET_COLORS"; colors: ColorSettings };

const initialDataState: DataState = {
  mounted: false,
  colors: DEFAULT_COLORS,
  serviceTiers: {},
  modal: null,
};

function dataReducer(state: DataState, action: DataAction): DataState {
  switch (action.type) {
    case "INIT_DONE":
      return {
        ...state,
        mounted: true,
        colors: action.colors,
        serviceTiers: action.serviceTiers,
      };
    case "SET_SERVICE_TIERS":
      return { ...state, serviceTiers: action.serviceTiers };
    case "SET_MODAL":
      return { ...state, modal: action.modal };
    case "SET_COLORS":
      return { ...state, colors: action.colors };
    default:
      return state;
  }
}

// ─── Services content ─────────────────────────────────────────────────────────

/** What a client can do with a session type, in a word each. */
function StateBadge({ on, children }: { on: boolean; children: string }) {
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-[11px] leading-none font-medium whitespace-nowrap ${
        on ? "bg-green-100 text-green-700" : "text-petroleum-400 bg-white/90"
      }`}
    >
      {children}
    </span>
  );
}

function ServicesContent({
  serviceTiers,
  given,
  onEditTier,
}: {
  serviceTiers: Record<string, TierRow[]>;
  /** The gift switch of each session type; empty while it is not known. */
  given: Record<string, boolean>;
  onEditTier: (serviceId: string, tier: TierRow) => void;
}) {
  const t = useTranslations("dashboard.settings.services");
  const tServices = useTranslations("dashboard.services");
  const tTiers = useTranslations("dashboard.settings.tiers");
  // The catalogue is fixed in code: these are the services that exist, and
  // their session types are seeded rather than added from here. All of them in
  // one list, each saying which category it belongs to.
  const rows = bookableServices.flatMap(({ id }) =>
    (serviceTiers[id] ?? []).map((tier) => ({ serviceId: id, tier })),
  );

  if (rows.length === 0) {
    return (
      <div className="border-sand-200 rounded-2xl border bg-white px-5 py-4">
        <p className="text-petroleum-300 text-sm">{t("noTiers")}</p>
      </div>
    );
  }

  return (
    <div>
      {/* As tall as the bonuses header, whose button is h-10: the two headings
          then sit the same distance under the top of their card. */}
      <div className="mb-4 flex h-10 items-center">
        <h2 className="font-display text-petroleum-700 text-xl">
          {t("heading")}
        </h2>
      </div>
      <div className="flex flex-col gap-2">
        {/* The calendar colour tints the row, so a tier is recognisable here the
          same way it is on the calendar. Kept faint: the text still has to
          read on top of it. The rest — prices, duration, who performs it — is
          in the modal this opens. */}
        {rows.map(({ serviceId, tier }) => (
          <div
            key={tier.id}
            style={{
              backgroundColor: `color-mix(in srgb, ${tier.color ?? "#6b7280"} 6%, white)`,
              borderColor: `color-mix(in srgb, ${tier.color ?? "#6b7280"} 40%, white)`,
            }}
            className="flex items-center gap-4 rounded-2xl border p-3"
          >
            <TierThumbnail
              imageUrl={tier.image_url}
              color={tier.color}
              label={tier.label}
              className="size-16 shrink-0"
              sizes="64px"
            />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-petroleum-700 truncate text-sm font-medium">
                {tier.label ?? "—"}
              </span>
              <span className="text-petroleum-400 truncate text-xs">
                {tServices(serviceId)}
              </span>
              {/* Off the website, the other two say nothing. */}
              <span className="mt-1 flex flex-wrap gap-1">
                <StateBadge on={tier.active}>
                  {tTiers(tier.active ? "state.visible" : "state.hidden")}
                </StateBadge>
                {tier.active && (
                  <StateBadge on={tier.bookable}>
                    {tTiers(
                      tier.bookable ? "state.bookable" : "state.notBookable",
                    )}
                  </StateBadge>
                )}
                {tier.active && tier.id in given && (
                  <StateBadge on={given[tier.id] === true}>
                    {tTiers(given[tier.id] ? "state.gift" : "state.notGift")}
                  </StateBadge>
                )}
              </span>
            </span>
            <Button
              variant="solid"
              size="md"
              onClick={() => onEditTier(serviceId, tier)}
            >
              {t("edit")}
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

/**
 * Two cards, one under another: every session type, and the three gifts the
 * home page features. They are drawn together because they share what they read:
 * a gift switched off in the first leaves its place in the second.
 */
export function BookingsSettings() {
  const tToasts = useTranslations("dashboard.toasts");

  const [data, dispatch] = useReducer(dataReducer, initialDataState);
  /** What can be given and what the home page features; null until read. */
  const [gifts, setGifts] = useState<GiftChoiceReply | null>(null);

  /** Never throws: a read that fails is said by the card under the list. */
  const loadGifts = useCallback(
    () =>
      giftChoice(getAccessToken())
        .catch((): GiftChoiceReply => ({ ok: false, error: "failed" }))
        // One that fails after another went through leaves what is on the
        // screen.
        .then((reply) =>
          setGifts((now) => (reply.ok || !now?.ok ? reply : now)),
        ),
    [],
  );

  const given = Object.fromEntries(
    gifts?.ok ? gifts.options.map((o) => [o.tierId, o.given]) : [],
  );

  /**
   * Reads the session types of one service again, and says nothing.
   *
   * A read that fails leaves the list as it is: emptying it showed a service
   * with no session types, which is not what happened.
   */
  async function loadServiceTiers(serviceId: string) {
    const { data: rows, error } = await insforge.database
      .from("service_tiers")
      .select(
        "id, label, duration_minutes, announced_minutes, price_eur, price_center_eur, price_suite_eur, color, image_url, active, bookable, sort_order",
      )
      .eq("service_id", serviceId)
      .order("sort_order");
    if (error || !rows) return;
    dispatch({
      type: "SET_SERVICE_TIERS",
      serviceTiers: {
        ...data.serviceTiers,
        [serviceId]: rows as TierRow[],
      },
    });
  }

  /** The list and the gifts, which follow each session type's switches. */
  async function refresh(serviceId: string) {
    await Promise.all([loadServiceTiers(serviceId), loadGifts()]);
  }

  /** After a save that went through: the list, and the word that it did. */
  async function reloadServiceTiers(serviceId: string) {
    await refresh(serviceId);
    notifySuccess(tToasts("tierSaved"));
  }

  useEffect(() => {
    async function init() {
      const colors = loadColorSettings();

      const tiersRes = await insforge.database
        .from("service_tiers")
        .select(
          "id, service_id, label, duration_minutes, announced_minutes, price_eur, price_center_eur, price_suite_eur, color, image_url, active, bookable, sort_order",
        )
        .order("sort_order");

      const serviceTiers: Record<string, TierRow[]> = {};
      if (tiersRes.data) {
        for (const r of tiersRes.data as (TierRow & { service_id: string })[]) {
          if (!serviceTiers[r.service_id]) serviceTiers[r.service_id] = [];
          serviceTiers[r.service_id].push(r);
        }
      }

      dispatch({ type: "INIT_DONE", colors, serviceTiers });
    }
    void init();
  }, []);

  useEffect(() => {
    void loadGifts();
  }, [loadGifts]);

  return (
    <>
      <SettingsCard id="bookings">
        {!data.mounted ? (
          // ── Skeleton ──
          <LoadingRegion className="flex flex-col gap-4">
            {/* Same shape as the loaded list: one list of rows. */}
            <div className="flex h-10 items-center">
              <div className="bg-sand-100 h-7 w-48 animate-pulse rounded" />
            </div>
            <div className="flex flex-col gap-2">
              {[0, 1, 2, 3, 4].map((i) => (
                <div
                  key={i}
                  className="border-sand-200 flex items-center gap-4 rounded-2xl border bg-white p-3"
                >
                  <div className="bg-sand-100 size-16 shrink-0 animate-pulse rounded-xl" />
                  <div className="flex flex-1 flex-col gap-1.5">
                    <div className="bg-sand-100 h-4 w-40 animate-pulse rounded" />
                    <div className="bg-sand-100 h-3 w-28 animate-pulse rounded" />
                  </div>
                  <div className="bg-sand-100 h-10 w-24 animate-pulse rounded-full" />
                </div>
              ))}
            </div>
          </LoadingRegion>
        ) : (
          <div>
            <ServicesContent
              serviceTiers={data.serviceTiers}
              given={given}
              onEditTier={(serviceId, tier) =>
                dispatch({ type: "SET_MODAL", modal: { serviceId, tier } })
              }
            />

            {data.modal && (
              <TierModal
                modal={data.modal}
                given={data.modal.tier ? given[data.modal.tier.id] : undefined}
                onClose={() => dispatch({ type: "SET_MODAL", modal: null })}
                onSaved={reloadServiceTiers}
                onRefresh={refresh}
              />
            )}
          </div>
        )}
      </SettingsCard>
      <SettingsCard id="home-gifts">
        <HomeGiftsCard gifts={gifts} onChanged={loadGifts} />
      </SettingsCard>
    </>
  );
}
