"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import { MessageSwitch } from "@/(dashboard)/dashboard/settings/messages/email/message-switch";
import { giftChoice, saveGiftChoice } from "@/actions/gifts";
import { LoadFailed } from "@/components/dashboard/load-failed";
import { CardSkeleton } from "@/components/dashboard/skeletons";
import { treatmentImage } from "@/components/sections/gifts/catalog-items";
import { GROUP_ORDER } from "@/components/sections/gifts/catalog-model";
import { Button } from "@/components/ui/button";
import { OptionSelect } from "@/components/ui/option-select";
import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import { getAccessToken } from "@/lib/client-session";
import { notifySuccess } from "@/lib/feedback";
import type { GiftOption } from "@/lib/gifts/catalog";
import { formatPrice } from "@/utils/format";
import { fill, GIFT_COPY } from "../_lib/copy";
import { errorText } from "../_lib/view";

type Switches = Record<string, boolean>;
type Places = (string | null)[];

type Loaded =
  | { kind: "loading" }
  | { kind: "failed" }
  | { kind: "ready"; options: GiftOption[] };

/** The value of a place nobody chose for: an id is never this. */
const AUTOMATIC = "automatic";

/** A treatment's picture, as small as the rows and the select draw it. */
function Thumb({ name }: { name: string }) {
  const src = treatmentImage(name);
  return src ? (
    <Image
      src={src}
      alt=""
      width={72}
      height={72}
      className="size-9 shrink-0 rounded-lg object-cover"
    />
  ) : (
    <span
      aria-hidden="true"
      className="bg-sand-100 text-petroleum-500 flex size-9 shrink-0 items-center justify-center rounded-lg"
    >
      {name[0]}
    </span>
  );
}

/**
 * «Qué se puede regalar» (the owner's, 2026-12-25): a switch for each session
 * type, and under them the three treatments of the home page's gifts band, a
 * select for each place. One button saves both.
 *
 * A session type that is off in Settings is listed with its switch locked and
 * the reason in words: the switch here cannot sell what the centre does not.
 * A place of the band offers only what can be given as the switches stand, so
 * switching a featured treatment off makes its place automatic (which is what
 * the page would do with it anyway) and the screen says so. Choosing for a
 * place the treatment of another one swaps the two.
 */
export function GiftCatalogEditor() {
  const locale = useDashboardLocale() === "es" ? "es" : "en";
  const copy = GIFT_COPY[locale];
  const c = copy.catalog;

  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [saved, setSaved] = useState<{ given: Switches; featured: Places }>({
    given: {},
    featured: [],
  });
  const [given, setGiven] = useState<Switches>({});
  const [chosen, setChosen] = useState<Places>([]);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void giftChoice(getAccessToken())
      .then((reply) => {
        if (cancelled) return;
        if (!reply.ok) {
          setLoaded({ kind: "failed" });
          return;
        }
        const switches = Object.fromEntries(
          reply.options.map((option) => [option.tierId, option.given]),
        );
        setSaved({ given: switches, featured: reply.featured });
        setGiven(switches);
        setChosen(reply.featured);
        setLoaded({ kind: "ready", options: reply.options });
      })
      .catch(() => {
        if (!cancelled) setLoaded({ kind: "failed" });
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const options = loaded.kind === "ready" ? loaded.options : [];
  const available = options.filter(
    (option) => option.blocked === null && given[option.tierId],
  );
  const canBe = (id: string | null) =>
    available.some((option) => option.tierId === id);
  // The band as it would be: a treatment that cannot be given leaves its place.
  const places = chosen.map((id) => (canBe(id) ? id : null));
  const gone = saved.featured.some((id) => id !== null && !canBe(id));
  const dirty =
    options.some(({ tierId }) => given[tierId] !== saved.given[tierId]) ||
    places.some((id, place) => id !== saved.featured[place]);

  const meta = (option: GiftOption) =>
    option.minutes === null || option.priceCents === null
      ? null
      : fill(copy.form.treatmentMeta, {
          minutes: option.minutes,
          price: formatPrice(option.priceCents / 100, locale),
        });

  /** One already in another place changes places with it: never drawn twice. */
  function choose(place: number, value: string) {
    const next = value === AUTOMATIC ? null : value;
    setChosen(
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
      const reply = await saveGiftChoice(getAccessToken(), {
        giftable: given,
        featured: places,
      });
      if (reply.ok) {
        setSaved({ given, featured: places });
        setChosen(places);
        notifySuccess(c.saved);
      } else {
        setFailure(
          reply.error === "timeout" ? c.timeout : errorText(copy, reply.error),
        );
      }
    } catch {
      setFailure(c.timeout);
    }
    setSaving(false);
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <header>
        <h1 className="font-display text-petroleum-700 text-3xl">{c.title}</h1>
        <p className="text-petroleum-400 mt-1 text-sm">{c.intro}</p>
      </header>

      {loaded.kind === "loading" && (
        <div aria-busy="true">
          <p className="sr-only">{copy.loading}</p>
          <CardSkeleton lines={6} />
        </div>
      )}
      {loaded.kind === "failed" && (
        <LoadFailed
          className="px-6 py-16"
          onRetry={() => {
            setLoaded({ kind: "loading" });
            setAttempt((n) => n + 1);
          }}
        />
      )}

      {loaded.kind === "ready" && (
        <form
          className="flex flex-col gap-6"
          onSubmit={(event) => {
            event.preventDefault();
            if (!saving && dirty) void save();
          }}
        >
          {GROUP_ORDER.map((group) => {
            const rows = options.filter((option) => option.group === group);
            if (rows.length === 0) return null;
            return (
              <section
                key={group}
                className="border-sand-200 rounded-2xl border bg-white p-6"
              >
                <h2 className="font-display text-petroleum-700 text-xl">
                  {c.groups[group]}
                </h2>
                {group === "iv" && (
                  <p className="text-petroleum-400 mt-1 text-sm">{c.ivHelp}</p>
                )}
                <ul className="divide-sand-100 mt-3 divide-y">
                  {rows.map((option) => {
                    const why =
                      option.blocked === null
                        ? null
                        : c.blocked[option.blocked];
                    return (
                      <li
                        key={option.tierId}
                        className="flex items-center gap-3 py-3"
                      >
                        <Thumb name={option.name} />
                        <div className="min-w-0 flex-1">
                          <p className="text-petroleum-700 text-sm font-medium">
                            {option.name}
                          </p>
                          {meta(option) && (
                            <p className="text-petroleum-400 text-xs">
                              {meta(option)}
                            </p>
                          )}
                          {why && (
                            <p className="mt-0.5 text-xs text-yellow-800">
                              {why}{" "}
                              <Link
                                href="/dashboard/settings"
                                className="underline underline-offset-2"
                              >
                                {c.toSettings}
                              </Link>
                            </p>
                          )}
                        </div>
                        <MessageSwitch
                          id={`gift-switch-${option.tierId}`}
                          label={fill(c.switchLabel, { name: option.name })}
                          checked={
                            option.blocked === null &&
                            given[option.tierId] === true
                          }
                          busy={saving}
                          locked={why ?? undefined}
                          onToggle={() =>
                            setGiven((now) => ({
                              ...now,
                              [option.tierId]: !now[option.tierId],
                            }))
                          }
                        />
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}

          <section className="border-sand-200 flex flex-col gap-5 rounded-2xl border bg-white p-6">
            <div>
              <h2 className="font-display text-petroleum-700 text-xl">
                {c.home.title}
              </h2>
              <p className="text-petroleum-400 mt-1 text-sm">{c.home.intro}</p>
            </div>
            {gone && (
              <p
                role="status"
                className="rounded-xl bg-yellow-50 px-4 py-3 text-sm text-yellow-800"
              >
                {c.home.gone}
              </p>
            )}
            {places.map((id, place) => {
              const field = `gift-home-${place}`;
              const label = fill(c.home.place, { number: place + 1 });
              return (
                <div key={field} className="flex flex-col gap-1.5">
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
                        label: c.home.automatic,
                        desc: c.home.automaticHelp,
                      },
                      ...available.map((option) => ({
                        value: option.tierId,
                        label: option.name,
                        desc: meta(option) ?? undefined,
                        icon: <Thumb name={option.name} />,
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
          </section>

          {failure && (
            <p role="alert" className="text-sm text-red-600">
              {failure}
            </p>
          )}
          <Button
            type="submit"
            disabled={saving || !dirty}
            className="self-end"
          >
            {saving ? c.saving : c.save}
          </Button>
        </form>
      )}
    </div>
  );
}
