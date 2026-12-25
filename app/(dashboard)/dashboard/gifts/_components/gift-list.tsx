"use client";

import { useEffect, useState } from "react";
import { listGiftCards } from "@/actions/gifts";
import { Button } from "@/components/ui/button";
import { IconPlus } from "@/components/ui/icons";
import {
  ListFilters,
  type ListFilter,
} from "@/components/dashboard/list-filters";
import { TableSkeleton } from "@/components/dashboard/skeletons";
import { getAccessToken } from "@/lib/client-session";
import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import type { GiftCardView } from "@/lib/gifts/admin";
import { newGiftHref } from "@/lib/gifts/routes";
import { GIFT_COPY } from "../_lib/copy";
import { filterGifts, type GiftFilters } from "../_lib/view";
import { GiftTable } from "./gift-table";

type Loaded =
  | { kind: "loading" }
  | { kind: "failed" }
  | {
      kind: "ready";
      cards: GiftCardView[];
      truncated: boolean;
    };

/**
 * The gift cards of the centre, for the team, the orders never paid among them
 * (their state is «Pendiente»). A read that fails is said as
 * such with a way to try again: never an empty list, which would read as "no
 * cards yet". A row opens the card's page, where it is edited, redeemed, sent
 * again, cancelled or put back. «Crear tarjeta» opens the page where a card
 * paid at the centre is made (`new/page.tsx`).
 */
export function GiftList() {
  const locale = useDashboardLocale();
  const copy = GIFT_COPY[locale === "es" ? "es" : "en"];
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [applied, setApplied] = useState<GiftFilters>({});

  useEffect(() => {
    let cancelled = false;
    void listGiftCards(getAccessToken(), { includeUnpaid: true })
      .then((reply) => {
        if (cancelled) return;
        if (!reply.ok) {
          setLoaded({ kind: "failed" });
          return;
        }
        setLoaded({
          kind: "ready",
          cards: reply.cards,
          truncated: reply.truncated,
        });
      })
      .catch(() => {
        if (!cancelled) setLoaded({ kind: "failed" });
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const filters: ListFilter<keyof GiftFilters>[] = [
    {
      key: "status",
      label: copy.columns.status,
      options: (
        ["pending", "paid", "delivered", "redeemed", "cancelled"] as const
      ).map((value) => ({ value, label: copy.status[value] })),
    },
  ];

  return (
    <section className="flex flex-col gap-4">
      {/* The bar over the page already names it: the title is for a screen
          reader. */}
      <h1 className="sr-only">{copy.title}</h1>
      <header className="mb-2 flex items-center justify-between gap-3">
        <Button href={newGiftHref()} className="gap-2">
          <IconPlus />
          {copy.create}
        </Button>
        <ListFilters filters={filters} applied={applied} onApply={setApplied} />
      </header>

      {loaded.kind === "loading" ? (
        <div
          aria-busy="true"
          className="border-sand-200 overflow-hidden rounded-2xl border bg-white"
        >
          <p className="sr-only">{copy.loading}</p>
          <TableSkeleton cols={6} />
        </div>
      ) : loaded.kind === "failed" ? (
        <div className="flex flex-col items-start gap-3">
          <p role="alert" className="text-petroleum-400 text-sm">
            {copy.loadFailed}
          </p>
          <button
            type="button"
            className="rounded-full border px-4 py-2 text-sm"
            onClick={() => {
              setLoaded({ kind: "loading" });
              setAttempt((n) => n + 1);
            }}
          >
            {copy.retry}
          </button>
        </div>
      ) : (
        <>
          <GiftTable
            cards={filterGifts(loaded.cards, applied)}
            empty={loaded.cards.length > 0 ? copy.noMatch : copy.empty}
            copy={copy}
            locale={locale === "es" ? "es" : "en"}
          />
          {loaded.truncated ? (
            <p className="text-petroleum-400 text-xs">{copy.truncated}</p>
          ) : null}
        </>
      )}
    </section>
  );
}
