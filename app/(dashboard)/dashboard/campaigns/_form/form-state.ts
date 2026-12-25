import {
  EMPTY_AUDIENCE,
  EMPTY_LOCALE_CONTENT,
  type CampaignAudience,
  type CampaignChannel,
  type CampaignContent,
  type CampaignLocale,
  type CampaignLocaleContent,
  type CampaignRow,
  type EmailDoc,
  type SegmentConditions,
  type WhatsAppLocaleContent,
  type CampaignKind,
  type CampaignTrigger,
  DEFAULT_TRIGGER,
} from "@/types/campaign";
import { requiredLocales, validateCampaign } from "@/lib/schemas";
import {
  toWhatsAppContent,
  whatsappBlocks,
} from "@/lib/campaigns/whatsapp-content";
import { missingLocales } from "@/lib/campaigns/languages";
import { anyWords } from "@/lib/campaigns/starting-content";
import { plainDoc } from "@/lib/messages/editor-state";
import { kindSwitchAllowed } from "@/lib/campaigns/appointment-form";
import { kindAllowedForChannel } from "@/lib/campaigns/whatsapp-form";

/**
 * The campaign form as one value, shared by the three steps and the shell.
 *
 * `reach` is the audience count the server last reported; the shell refuses to
 * move past the first step while it is zero, so it lives here rather than in
 * the step that displays it. `pickedContacts` remembers the names behind
 * `audience.manualIds`, which the server never needs and the chips do.
 */

export type Step = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/** Where an error sends the admin: the step that owns the field. */
export const STEP_OF = {
  kind: 0,
  name: 1,
  audience: 2,
  trigger: 3,
  template: 4,
  content: 5,
  review: 6,
} as const;

/**
 * The step after `step`, skipping the ones this campaign does not have: the
 * trigger for a kind with one event, and the starting-point step for a WhatsApp
 * campaign, whose template step is the content step.
 */
export function nextStep(
  step: Step,
  channel: CampaignChannel,
  hasTrigger: boolean,
): Step {
  let next = step + 1;
  if (next === STEP_OF.trigger && !hasTrigger) next = STEP_OF.template;
  if (next === STEP_OF.template && channel === "whatsapp") {
    next = STEP_OF.content;
  }
  return next as Step;
}

/** Every kind can be built; the picker shows them all. */
export const AVAILABLE_KINDS: CampaignKind[] = [
  "standard",
  "automated",
  "autoresponder",
  "split",
  "rss",
  "dateBased",
  // Only the WhatsApp channel can be one: `kindsForChannel` decides.
  "appointment",
];

/** The kinds whose event is picked from a select; the others bring their own. */
export function kindPicksEvent(kind: CampaignKind): boolean {
  return kind === "automated" || kind === "dateBased";
}

/**
 * What the admin has actually picked. A new campaign has nothing picked: its
 * selects show their placeholder and their step cannot be passed, even though
 * `channel`, `kind`, `audience` and `trigger` always hold a value the rest of
 * the form can read.
 */
export type Chosen = Record<
  "channel" | "kind" | "audience" | "trigger",
  boolean
>;

export type PickedContact = { id: string; name: string; email: string };

export type FormState = {
  id: string | null;
  step: Step;
  /** Fixed once the campaign is saved: its report only makes sense in one. */
  channel: CampaignChannel;
  kind: CampaignKind;
  /** The kind the campaign was saved with; null while it is new. */
  savedKind: CampaignKind | null;
  trigger: CampaignTrigger;
  chosen: Chosen;
  name: string;
  /** The saved segment the conditions came from; null means everyone or ad hoc. */
  segmentId: string | null;
  segmentName: string | null;
  audience: CampaignAudience;
  content: CampaignContent;
  /**
   * The language on screen in the content step and the review, of the ones the
   * campaign is written in (`requiredLocales`): the preview and "send me a
   * test" are of this one.
   */
  activeLocale: CampaignLocale;
  pickedContacts: PickedContact[];
  reach: { count: number; en: number; es: number } | null;
  fieldErrors: Record<string, string>;
  submitting: boolean;
  error: string | null;
};

export type FormAction =
  | { type: "SET_NAME"; value: string }
  | { type: "SET_CHANNEL"; channel: CampaignChannel }
  | {
      /** The template of ONE language and what fills it. */
      type: "SET_WHATSAPP";
      locale: CampaignLocale;
      templateId: string | null;
      params: WhatsAppLocaleContent["params"];
    }
  | { type: "SET_KIND"; kind: CampaignKind }
  | { type: "SET_TRIGGER"; trigger: CampaignTrigger }
  | { type: "SET_AUDIENCE"; patch: Partial<CampaignAudience> }
  | {
      type: "SET_SEGMENT";
      id: string | null;
      name: string | null;
      conditions: SegmentConditions;
    }
  | { type: "ADD_MANUAL"; contact: PickedContact }
  | { type: "REMOVE_MANUAL"; id: string }
  | { type: "SET_REACH"; reach: FormState["reach"] }
  | {
      type: "SET_CONTENT";
      locale: CampaignLocale;
      field: Exclude<keyof CampaignLocaleContent, "doc">;
      value: string;
    }
  | {
      /** A starting point: both languages at once, whatever was there. */
      type: "SET_CONTENT_BOTH";
      content: Record<CampaignLocale, CampaignLocaleContent>;
    }
  | { type: "SET_DOC"; locale: CampaignLocale; doc: EmailDoc }
  | { type: "SET_LOCALE"; locale: CampaignLocale }
  | { type: "GO"; step: Step }
  | { type: "SET_ERRORS"; errors: Record<string, string> }
  | { type: "SUBMIT_START" }
  | { type: "SUBMIT_ERROR"; message: string }
  | { type: "SUBMIT_END" }
  /** The server stored a new campaign under `id`: it is no longer new. */
  | { type: "SAVED"; id: string }
  | {
      type: "LOAD";
      campaign: CampaignRow;
      picked: PickedContact[];
      segmentName: string | null;
    };

export const initialFormState: FormState = {
  id: null,
  step: 0,
  channel: "email",
  kind: "standard",
  savedKind: null,
  trigger: {},
  chosen: { channel: false, kind: false, audience: false, trigger: false },
  name: "",
  segmentId: null,
  segmentName: null,
  audience: EMPTY_AUDIENCE,
  content: { en: EMPTY_LOCALE_CONTENT, es: EMPTY_LOCALE_CONTENT },
  activeLocale: "es",
  pickedContacts: [],
  reach: null,
  fieldErrors: {},
  submitting: false,
  error: null,
};

/** Drops every error under a dotted prefix, e.g. `content.es.`. */
function without(
  errors: Record<string, string>,
  prefix: string,
): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries(errors)) {
    if (!key.startsWith(prefix)) next[key] = value;
  }
  return next;
}

/**
 * The language on screen for an audience: the one already there when the
 * campaign is still written in it, else the first it is written in. Narrowing
 * the audience to Spanish takes the English version off the form, so it cannot
 * stay on screen.
 */
function activeLocaleFor(
  audience: CampaignAudience,
  current: CampaignLocale,
): CampaignLocale {
  const locales = requiredLocales(audience);
  return locales.includes(current) ? current : (locales[0] ?? current);
}

/** Every change of the audience goes through here, so the two never part. */
function settle(state: FormState): FormState {
  const activeLocale = activeLocaleFor(state.audience, state.activeLocale);
  return activeLocale === state.activeLocale
    ? state
    : { ...state, activeLocale };
}

/**
 * The same audience keeps its count: it is only counted again when it changes,
 * so clearing it on a re-pick would leave the step waiting for a count that
 * never comes.
 */
export function sameAudience(
  a: CampaignAudience,
  b: CampaignAudience,
): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** The furthest step still reached once the kind is `kind`. */
function stepAfterKind(step: Step, kind: CampaignKind, chosen: Chosen): Step {
  const triggerStep = kindPicksEvent(kind) || kind === "appointment";
  let reached: number = step;
  if (!chosen.trigger) reached = Math.min(reached, STEP_OF.trigger);
  if (!chosen.audience || (reached === STEP_OF.trigger && !triggerStep)) {
    reached = Math.min(reached, STEP_OF.audience);
  }
  return reached as Step;
}

/**
 * A saved campaign opens where it was left, with everything already answered
 * folded above it, and not on its first step alone as if the rest were lost.
 *
 * A draft may have been saved at any point, and an audience or an event nobody
 * picked is stored as the value it starts from. So one of those counts as
 * picked only when something says so: it differs from that value, or the
 * content after it is written. Otherwise its step opens to be answered.
 */
function reopened(status: CampaignRow["status"], loaded: FormState): FormState {
  const whatsapp = loaded.channel === "whatsapp";
  const written =
    status !== "draft" ||
    (whatsapp
      ? Object.values(
          whatsappBlocks(loaded.content.whatsapp, loaded.audience),
        ).some((block) => block?.templateId)
      : anyWords(loaded.content));
  const audience =
    written ||
    loaded.segmentId !== null ||
    !sameAudience(loaded.audience, EMPTY_AUDIENCE);
  const eventChanged =
    written ||
    JSON.stringify(sorted(loaded.trigger)) !==
      JSON.stringify(sorted(DEFAULT_TRIGGER[loaded.kind]));
  const hasTrigger =
    kindPicksEvent(loaded.kind) || loaded.kind === "appointment";
  const chosen: Chosen = {
    channel: true,
    kind: true,
    audience,
    trigger: !kindPicksEvent(loaded.kind) || eventChanged,
  };
  let step: Step;
  if (!audience) step = STEP_OF.audience;
  else if (hasTrigger && !eventChanged) step = STEP_OF.trigger;
  else if (!written) step = whatsapp ? STEP_OF.content : STEP_OF.template;
  else {
    const complete = validateCampaign({
      name: loaded.name,
      channel: loaded.channel,
      kind: loaded.kind,
      trigger: loaded.trigger,
      audience: loaded.audience,
      content: contentOf(loaded),
    }).ok;
    step = complete ? STEP_OF.review : STEP_OF.content;
  }
  return { ...loaded, chosen, step };
}

/** The database hands a trigger's keys back in an order of its own. */
const sorted = (trigger: CampaignTrigger) =>
  Object.entries(trigger).sort(([a], [b]) => a.localeCompare(b));

/**
 * The first select left empty, or null. A draft only needs to know what it is
 * (its channel and kind); anything that leaves the building needs them all.
 */
export function missingChoice(
  state: FormState,
  mode: "draft" | "full",
): keyof Chosen | null {
  const needed: (keyof Chosen)[] =
    mode === "draft"
      ? ["channel", "kind"]
      : ["channel", "kind", "audience", "trigger"];
  return needed.find((key) => !state.chosen[key]) ?? null;
}

export function formReducer(state: FormState, action: FormAction): FormState {
  return settle(reduce(state, action));
}

function reduce(state: FormState, action: FormAction): FormState {
  switch (action.type) {
    case "SET_NAME":
      return {
        ...state,
        name: action.value,
        fieldErrors: without(state.fieldErrors, "name"),
      };
    case "SET_CHANNEL": {
      // A saved campaign keeps its channel (the action refuses to change it).
      if (state.id) return state;
      if (state.chosen.channel && action.channel === state.channel) {
        return state;
      }
      const kindFits = kindAllowedForChannel(state.kind, action.channel);
      return {
        ...state,
        channel: action.channel,
        // The audience is counted per channel and the content is a different
        // thing, so the form goes back to the kind step and is walked again;
        // what was typed stays.
        step: 0,
        reach: null,
        fieldErrors: {},
        kind: kindFits ? state.kind : "standard",
        trigger: kindFits ? state.trigger : {},
        chosen: {
          channel: true,
          // A kind the new channel cannot be is picked again, not swapped.
          kind: kindFits && state.chosen.kind,
          // An appointment notice was aimed at bookings: that is no list.
          audience:
            state.chosen.audience && (kindFits || state.kind !== "appointment"),
          trigger: kindFits && state.chosen.trigger,
        },
      };
    }
    case "SET_WHATSAPP":
      return {
        ...state,
        content: {
          ...state.content,
          whatsapp: {
            ...state.content.whatsapp,
            [action.locale]: {
              templateId: action.templateId,
              params: action.params,
            },
          },
        },
        fieldErrors: without(
          state.fieldErrors,
          `content.whatsapp.${action.locale}`,
        ),
      };
    case "SET_KIND": {
      if (!AVAILABLE_KINDS.includes(action.kind)) return state;
      if (!kindAllowedForChannel(action.kind, state.channel)) return state;
      // A saved campaign cannot become an appointment notice, or stop being one.
      if (state.id && !kindSwitchAllowed(state.savedKind, action.kind)) {
        return state;
      }
      const sameKind = action.kind === state.kind;
      const chosen: Chosen = {
        channel: state.chosen.channel,
        kind: true,
        // Bookings and lists are different audiences: neither stands for the other.
        audience:
          state.chosen.audience &&
          (action.kind === "appointment") === (state.kind === "appointment"),
        trigger:
          !kindPicksEvent(action.kind) || (sameKind && state.chosen.trigger),
      };
      return {
        ...state,
        kind: action.kind,
        chosen,
        // A kind changed late goes back to the first step it leaves unpicked.
        step: stepAfterKind(state.step, action.kind, chosen),
        fieldErrors: without(state.fieldErrors, "kind"),
        // A new kind starts from its default event; the admin refines it.
        trigger: sameKind ? state.trigger : { ...DEFAULT_TRIGGER[action.kind] },
        // An appointment notice is aimed at bookings, not at a list: no
        // segment, nobody by hand, none of the filters about past bookings.
        // Nothing of the audience carries over: it starts for every client,
        // each in her own language.
        ...(action.kind === "appointment" && state.kind !== "appointment"
          ? {
              segmentId: null,
              segmentName: null,
              pickedContacts: [],
              reach: null,
              audience: { ...EMPTY_AUDIENCE, language: "any" as const },
            }
          : {}),
      };
    }
    case "SET_TRIGGER":
      return {
        ...state,
        trigger: action.trigger,
        chosen: { ...state.chosen, trigger: true },
      };
    case "SET_SEGMENT": {
      // The conditions come from the segment; the hand-picked extras stay
      // with the campaign. Its language decides which versions are written.
      const audience: CampaignAudience = {
        ...action.conditions,
        // A hand-made list brings its people and `manualOnly` along; a filter
        // leaves the campaign's own hand-picked extras alone and is not one.
        // Leaving a list must not leave its people behind as invisible
        // extras: what survives is only what was picked by hand IN this
        // campaign (the chips show those), never the list's ids.
        manualIds: action.conditions.manualOnly
          ? (action.conditions.manualIds ?? [])
          : state.audience.manualOnly
            ? state.pickedContacts.map((c) => c.id)
            : state.audience.manualIds,
        manualOnly: action.conditions.manualOnly === true ? true : undefined,
      };
      return {
        ...state,
        segmentId: action.id,
        segmentName: action.name,
        chosen: { ...state.chosen, audience: true },
        reach: sameAudience(audience, state.audience) ? state.reach : null,
        audience,
        fieldErrors: without(state.fieldErrors, "audience"),
      };
    }
    case "SET_AUDIENCE": {
      const audience = { ...state.audience, ...action.patch };
      // A campaign has no "send language" any more: it is written in every
      // language of its audience. One an old campaign carried goes here.
      delete audience.sendLocale;
      // "Never booked" cannot hold alongside a booking condition.
      if (audience.neverBooked) {
        audience.services = [];
        audience.lastBooking = null;
        audience.hasBooked = false;
      }
      return {
        ...state,
        audience,
        // The language is the one thing an appointment notice must pick.
        chosen:
          action.patch.language === undefined
            ? state.chosen
            : { ...state.chosen, audience: true },
        reach: sameAudience(audience, state.audience) ? state.reach : null,
        fieldErrors: without(state.fieldErrors, "audience"),
      };
    }
    case "ADD_MANUAL":
      if (state.audience.manualIds.includes(action.contact.id)) return state;
      return {
        ...state,
        reach: null,
        pickedContacts: [...state.pickedContacts, action.contact],
        audience: {
          ...state.audience,
          manualIds: [...state.audience.manualIds, action.contact.id],
        },
      };
    case "REMOVE_MANUAL":
      return {
        ...state,
        reach: null,
        pickedContacts: state.pickedContacts.filter((c) => c.id !== action.id),
        audience: {
          ...state.audience,
          manualIds: state.audience.manualIds.filter((id) => id !== action.id),
        },
      };
    case "SET_REACH":
      return { ...state, reach: action.reach };
    case "SET_CONTENT":
      return {
        ...state,
        content: {
          ...state.content,
          [action.locale]: {
            ...state.content[action.locale],
            [action.field]: action.value,
          },
        },
        fieldErrors: without(
          state.fieldErrors,
          `content.${action.locale}.${action.field}`,
        ),
      };
    case "SET_CONTENT_BOTH":
      return {
        ...state,
        content: {
          ...state.content,
          es: action.content.es,
          en: action.content.en,
        },
        fieldErrors: without(
          without(state.fieldErrors, "content.es"),
          "content.en",
        ),
      };
    case "SET_DOC":
      return {
        ...state,
        content: {
          ...state.content,
          [action.locale]: { ...state.content[action.locale], doc: action.doc },
        },
        fieldErrors: without(state.fieldErrors, `content.${action.locale}.doc`),
      };
    case "SET_LOCALE":
      // `settle` puts it back if the campaign is not written in it.
      return { ...state, activeLocale: action.locale };
    case "GO":
      return { ...state, step: action.step, error: null };
    case "SET_ERRORS":
      return { ...state, fieldErrors: action.errors, submitting: false };
    case "SUBMIT_START":
      return { ...state, submitting: true, error: null };
    case "SUBMIT_ERROR":
      return { ...state, submitting: false, error: action.message };
    case "SUBMIT_END":
      return { ...state, submitting: false };
    case "SAVED":
      // Every exit saves first. Without the id, the exit after a test (or
      // after a refused send) would insert the campaign a second time, and
      // the server would refuse its own name as taken. From here on the form
      // holds what the server holds: the channel and the kind it was saved as.
      return { ...state, id: action.id, savedKind: state.kind };
    case "LOAD":
      return reopened(action.campaign.status, {
        ...initialFormState,
        id: action.campaign.id,
        channel: action.campaign.channel ?? "email",
        kind: action.campaign.kind ?? "standard",
        savedKind: action.campaign.kind ?? "standard",
        trigger: action.campaign.trigger ?? {},
        chosen: { channel: true, kind: true, audience: true, trigger: true },
        name: action.campaign.name,
        segmentId: action.campaign.segment_id ?? null,
        segmentName: action.segmentName,
        audience: { ...EMPTY_AUDIENCE, ...action.campaign.audience },
        content: {
          en: { ...EMPTY_LOCALE_CONTENT, ...action.campaign.content.en },
          es: { ...EMPTY_LOCALE_CONTENT, ...action.campaign.content.es },
          // Absent from every email and from rows older than the channel.
          // A block saved with one template and no language comes back as
          // the template of the language that campaign was sent in: the form
          // only ever holds, and writes, a template per language.
          ...(action.campaign.content.whatsapp
            ? {
                whatsapp: toWhatsAppContent(
                  whatsappBlocks(
                    action.campaign.content.whatsapp,
                    action.campaign.audience,
                  ),
                ),
              }
            : {}),
        },
        // The first language it is written in; `settle` sees to it.
        activeLocale: "es",
        pickedContacts: action.picked,
      });
    default:
      return state;
  }
}

/**
 * The language to put on screen after a refused validation: the one already
 * there when it has an error of its own (no jumping away from what the admin
 * is looking at), else the first that has one. Null when no language has.
 */
export function firstErroredLocale(
  errors: Record<string, string>,
  active?: CampaignLocale,
): CampaignLocale | null {
  const errored = missingLocales(errors);
  if (active && errored.includes(active)) return active;
  return errored[0] ?? null;
}

/**
 * The versions with something missing, for the marks on the language switch:
 * what the full rules would refuse right now, language by language. Not the
 * errors on screen (those appear when the admin tries to go on); this is true
 * from the first keystroke.
 */
export function incompleteLocales(state: FormState): CampaignLocale[] {
  const check = validateCampaign({
    name: state.name,
    channel: state.channel,
    kind: state.kind,
    trigger: state.trigger,
    audience: state.audience,
    content: contentOf(state),
  });
  return check.ok ? [] : missingLocales(check.errors);
}

/**
 * The `content` the server should store. An email carries no WhatsApp block,
 * even if the admin picked a template before switching channel back.
 *
 * Its documents are plain, whatever put them in the form (`plainDoc`): this is
 * the last stop before a Server Action, which does not carry the editor's own
 * objects, and the server would refuse a campaign the form finds right.
 */
export function contentOf(state: FormState): CampaignContent {
  if (state.channel === "whatsapp") return state.content;
  const plain = (block: CampaignLocaleContent): CampaignLocaleContent => ({
    ...block,
    doc: block.doc && plainDoc(block.doc),
  });
  return { en: plain(state.content.en), es: plain(state.content.es) };
}

/**
 * The form opened from a link that names a channel and a kind: both chosen, and
 * the type step done, so it starts on the name. The pair is checked by
 * `startFromParams` before it gets here.
 */
export function formStateForStart(start: {
  channel: CampaignChannel;
  kind: CampaignKind;
}): FormState {
  const withChannel = formReducer(initialFormState, {
    type: "SET_CHANNEL",
    channel: start.channel,
  });
  const withKind = formReducer(withChannel, {
    type: "SET_KIND",
    kind: start.kind,
  });
  return { ...withKind, step: STEP_OF.name };
}
