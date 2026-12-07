"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { ConfirmDialog } from "@/(dashboard)/dashboard/settings/messages/email/confirm-dialog";
import { MessageSwitch } from "@/(dashboard)/dashboard/settings/messages/email/message-switch";
import { setServiceState } from "@/actions/service-state";
import { Button } from "@/components/ui/button";
import { getAccessToken } from "@/lib/client-session";
import { notifySuccess } from "@/lib/feedback";
import { insforge } from "@/lib/insforge";
import { readServiceStates } from "@/lib/services/read-state";
import {
  SERVICE_IDS,
  SERVICE_STATE_FIELDS,
  isOffered,
  isShown,
  switchOutcome,
  withServiceSwitch,
  type ServiceId,
  type ServiceStateField,
  type ServiceStates,
} from "@/lib/services/state";

/**
 * «Servicios»: the two switches each bookable service has, over the list of
 * session types in Settings.
 *
 *  - «Se puede reservar»: whether clients can book it from the website.
 *  - «Se ve en la web»: whether its pages are on the website at all. Off, it
 *    cannot be booked from the website either, whatever the first one says,
 *    and the row says so.
 *
 * Both are about the public only (`app/lib/services/state.ts`): the team books
 * from the dashboard whatever they say, and no existing booking is touched.
 *
 * A switch saves at once, through the server (`setServiceState`:
 * administrators only, one column of one service). Turning one OFF asks first,
 * in a dialog that says in plain words what will stop; turning one ON does
 * not. While one waits every switch waits, so two presses never answer into
 * each other. A refusal leaves the switch where it was and says why; when
 * nobody knows how the write ended (no answer in time) the states are read
 * again, so the switch shows what the database holds.
 *
 * The states are read here with the signed-in person's own session (the
 * table's policy lets the team read every row), by the same read the public
 * site uses, so a database without the `visible` column yet shows every
 * service as on the website. Nothing here writes the table.
 */

/** Which switch: the service and the column. */
export type ServiceSwitch = { serviceId: ServiceId; field: ServiceStateField };

const switchId = ({ serviceId, field }: ServiceSwitch) =>
  `service-switch-${serviceId}-${field}`;

/** What the rows need to press a switch. */
export type ServiceSwitchControls = {
  /** A switch is waiting for the server: while one does, every switch waits. */
  busy: boolean;
  /** Why the last press did not move its switch, in words; said over the rows. */
  problem: string | null;
  onToggle: (which: ServiceSwitch) => void;
};

/**
 * The block as it is drawn: its heading like the other cards', then a row per
 * service. A plain component over the states it is handed, so every state can
 * be drawn, and tested, without the server.
 */
export function ServiceSwitchesView({
  states,
  onRetry,
  controls,
}: {
  /** `null` while the states are being read; `failed` when they could not be. */
  states: ServiceStates | "failed" | null;
  onRetry: () => void;
  controls: ServiceSwitchControls;
}) {
  const t = useTranslations("dashboard.settings.serviceSwitches");
  const tServices = useTranslations("dashboard.services");

  return (
    <div>
      {/* As tall as the other cards' headers, so the headings line up. */}
      <div className="mb-2 flex h-10 items-center">
        <h2 className="font-display text-petroleum-700 text-xl">
          {t("heading")}
        </h2>
      </div>
      <p className="text-petroleum-400 mb-4 max-w-full text-sm">{t("intro")}</p>

      {states === null ? (
        // The shape of what replaces it, so nothing jumps.
        <div
          role="status"
          aria-busy="true"
          aria-label={t("loading")}
          className="flex flex-col gap-2"
        >
          {SERVICE_IDS.map((id) => (
            <div
              key={id}
              className="border-sand-200 flex items-center justify-between gap-4 rounded-2xl border bg-white p-4"
            >
              <div className="flex flex-1 flex-col gap-1.5">
                <div className="bg-sand-100 h-4 w-40 animate-pulse rounded" />
                <div className="bg-sand-100 h-3 w-64 max-w-full animate-pulse rounded" />
              </div>
              <div className="bg-sand-100 h-6 w-28 animate-pulse rounded-full" />
            </div>
          ))}
        </div>
      ) : states === "failed" ? (
        // A failed read is said as one, never drawn as switches that are off:
        // a person would take it for "nothing is on the website".
        <div role="alert" className="flex flex-wrap items-center gap-3">
          <p className="text-petroleum-400 text-sm">{t("failed")}</p>
          <Button variant="outline" size="sm" onClick={onRetry}>
            {t("retry")}
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {controls.problem && (
            <p
              role="alert"
              className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700"
            >
              {controls.problem}
            </p>
          )}
          <ul className="flex flex-col gap-2">
            {SERVICE_IDS.map((serviceId) => {
              const state = states[serviceId];
              const name = tServices(serviceId);
              // What the two switches come to for a client, said in a line:
              // off the website wins over «Se puede reservar».
              const status = !isShown(state)
                ? "hidden"
                : isOffered(state)
                  ? "offered"
                  : "notBookable";
              return (
                <li
                  key={serviceId}
                  className="border-sand-200 flex flex-col gap-3 rounded-2xl border bg-white p-4 md:flex-row md:items-center md:justify-between"
                >
                  <div className="min-w-0">
                    <p className="text-petroleum-700 text-sm font-medium">
                      {name}
                    </p>
                    <p
                      className={`mt-0.5 text-xs ${
                        status === "offered"
                          ? "text-petroleum-400"
                          : "text-yellow-800"
                      }`}
                    >
                      {t(`status.${status}`)}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-x-6 gap-y-1">
                    {SERVICE_STATE_FIELDS.map((field) => (
                      <div key={field} className="flex items-center gap-2">
                        {/* For the eye; the switch names itself (and its
                            service) to a screen reader. */}
                        <span
                          aria-hidden="true"
                          className="text-petroleum-500 text-xs"
                        >
                          {t(`fields.${field}`)}
                        </span>
                        <MessageSwitch
                          id={switchId({ serviceId, field })}
                          label={t(`switchLabel.${field}`, { name })}
                          checked={state[field]}
                          busy={controls.busy}
                          onToggle={() =>
                            controls.onToggle({ serviceId, field })
                          }
                        />
                      </div>
                    ))}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

/**
 * What a switch asks before it is turned OFF: what stops for the clients, and
 * what does not (the team still books it; the bookings that exist stay). The
 * dialog is where the saving is seen and a failure shown.
 */
export function ServiceSwitchOffDialog({
  which,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  which: ServiceSwitch;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const t = useTranslations("dashboard.settings.serviceSwitches.offDialog");
  const tServices = useTranslations("dashboard.services");
  const name = tServices(which.serviceId);
  return (
    <ConfirmDialog
      title={t(`${which.field}.title`, { name })}
      body={t(`${which.field}.body`)}
      note={t("note")}
      error={error}
      yesLabel={t("yes")}
      workingLabel={t("working")}
      noLabel={t("no")}
      returnTo={switchId(which)}
      busy={busy}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  );
}

/** Reads the states and presses the switches. */
export function ServiceSwitches() {
  const t = useTranslations("dashboard.settings.serviceSwitches");
  const tServices = useTranslations("dashboard.services");
  const [states, setStates] = useState<ServiceStates | "failed" | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** The switch being turned off, while its dialog is asked. */
  const [asking, setAsking] = useState<ServiceSwitch | null>(null);
  /** Why the dialog's last try failed; shown inside it. */
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void readServiceStates(insforge.database).then(
      (read) => {
        if (!cancelled) setStates(read);
      },
      () => {
        // Keep what is on screen when a later read fails; say so only when
        // there is nothing to show.
        if (!cancelled) setStates((now) => now ?? "failed");
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  // Read again without blanking the rows: the new states replace them.
  const reread = () => setAttempt((n) => n + 1);

  /** Saves one switch. Answers null when it was saved, else why not, in words. */
  async function write(
    which: ServiceSwitch,
    value: boolean,
  ): Promise<string | null> {
    const name = tServices(which.serviceId);
    setBusy(true);
    let reply: unknown;
    try {
      reply = await setServiceState(getAccessToken(), { ...which, value });
    } catch {
      reply = undefined;
    }
    setBusy(false);
    const outcome = switchOutcome(reply);
    if (outcome.kind === "done") {
      setStates((now) =>
        now && now !== "failed"
          ? withServiceSwitch(now, which.serviceId, which.field, value)
          : now,
      );
      notifySuccess(
        t(`saved.${which.field}.${value ? "on" : "off"}`, { name }),
      );
      return null;
    }
    if (outcome.reread) reread();
    return t(`errors.${outcome.problem}`, { name });
  }

  function toggle(which: ServiceSwitch) {
    if (busy || !states || states === "failed") return;
    setProblem(null);
    const turningOn = !states[which.serviceId][which.field];
    if (!turningOn) {
      // Turning off asks first; the dialog does the saving.
      setFailure(null);
      setAsking(which);
      return;
    }
    void write(which, true).then(setProblem);
  }

  return (
    <>
      <ServiceSwitchesView
        states={states}
        onRetry={() => {
          setStates(null);
          reread();
        }}
        controls={{ busy, problem, onToggle: toggle }}
      />
      {asking && (
        <ServiceSwitchOffDialog
          which={asking}
          busy={busy}
          error={failure}
          onCancel={() => setAsking(null)}
          onConfirm={() => {
            const which = asking;
            void write(which, false).then((why) => {
              if (why === null) setAsking(null);
              else setFailure(why);
            });
          }}
        />
      )}
    </>
  );
}
