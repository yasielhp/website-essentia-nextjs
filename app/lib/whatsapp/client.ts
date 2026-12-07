import { MAX_MEDIA_BYTES } from "@/lib/whatsapp/inbox/types";
import type {
  WhatsAppSendResult,
  WhatsAppTemplateButton,
} from "@/lib/whatsapp/types";

// `toE164` lives in `phone.ts`, which the browser may load; this file may not
// be. It is handed on from here so the callers on the server need not change.
export { toE164 } from "@/lib/whatsapp/phone";

/**
 * The only place that talks to the Meta WhatsApp Cloud API.
 *
 * SERVER ONLY — it reads `WHATSAPP_ACCESS_TOKEN`.
 *
 * The centre has no number registered yet, so the absence of credentials is a
 * normal state, not an error: `sendTemplate` reports `skipped` before touching
 * the network and the caller records the message anyway. Going live is a matter
 * of filling in the environment variables.
 *
 * Contract: `sendTemplate` and `sendTemplateMessage` never throw, every failure
 * comes back as a value. `listRemoteTemplates` and `createRemoteTemplate` throw
 * an `Error` whose message is fit to show to the staff.
 */

const DEFAULT_API_VERSION = "v21.0";
const DEFAULT_TEMPLATE = "essentia_booking_update";
const TIMEOUT_MS = 10_000;
const GRAPH_ORIGIN = "https://graph.facebook.com";
/** 100 templates a page: far above any real account, and a ceiling on a loop. */
const MAX_TEMPLATE_PAGES = 50;
/** Stands in for `{{1}}` in a dynamic button URL when no example is given. */
const DEFAULT_URL_EXAMPLE = "ejemplo";

/**
 * The staff notice's default language: the version of the template that has
 * always been approved.
 *
 * A send names the language it wants and Meta rejects it outright if the
 * template carries no such version, so another language is sent only when the
 * local copy says that version is APPROVED (`staffNoticeLanguage` in
 * `messages.ts`); everything else goes in this one.
 */
export const WHATSAPP_TEMPLATE_LANGUAGE = "es";

/** Whether Meta can actually be reached with the current configuration. */
export function isWhatsAppConfigured(): boolean {
  return Boolean(
    process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID,
  );
}

export function whatsAppTemplateName(): string {
  return process.env.WHATSAPP_TEMPLATE_NAME || DEFAULT_TEMPLATE;
}

type MetaError = {
  code?: number;
  message?: string;
  error_user_msg?: string;
  error_data?: { details?: string };
};

type MetaResponse = {
  messages?: { id?: string }[];
  error?: MetaError;
};

/**
 * Meta's explanation of a failure, most specific first. `error_user_msg` is the
 * one written for people, `details` narrows `message`, and the status is what
 * is left when the body is not JSON at all (a gateway page, say).
 */
function metaErrorMessage(
  payload: { error?: MetaError } | null,
  status: number,
): string {
  return (
    payload?.error?.error_user_msg ??
    payload?.error?.error_data?.details ??
    payload?.error?.message ??
    `Meta ${status}`
  );
}

/** Raised before any request is made, so its message is already readable. */
class UnsafeUrlError extends Error {}

/**
 * An absolute URL taken from Meta's answer is followed with the access token
 * attached. Anything that is not the Graph API over HTTPS is refused, so a
 * strange answer cannot send the token elsewhere.
 */
function assertGraphUrl(raw: string): void {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsafeUrlError("Meta returned an invalid pagination URL");
  }
  if (url.protocol !== "https:" || url.hostname !== "graph.facebook.com") {
    throw new UnsafeUrlError(
      "Meta returned a pagination URL on an unexpected host",
    );
  }
}

/**
 * Every call to the Graph API goes through here: API version, bearer token,
 * timeout and no caching. `target` is a path under the version, or an absolute
 * URL that must still be the Graph API.
 *
 * `strictRedirects` makes a redirect an error instead of replaying the token at
 * wherever it points. It is off for the message POST on purpose: that request
 * must stay exactly what the staff notification has always sent.
 */
function graphFetch(
  target: string,
  init: {
    method?: "POST";
    /** JSON as text, or a form (a file to upload: the browser's own boundary). */
    body?: string | FormData;
    strictRedirects?: boolean;
    /** Longer than the usual ten seconds: an upload of a few megabytes. */
    timeoutMs?: number;
  } = {},
): Promise<Response> {
  const version = process.env.WHATSAPP_API_VERSION || DEFAULT_API_VERSION;
  const isAbsolute = /^https?:/i.test(target);
  const url = isAbsolute ? target : `${GRAPH_ORIGIN}/${version}/${target}`;
  if (isAbsolute) assertGraphUrl(url);

  return fetch(url, {
    ...(init.method ? { method: init.method } : {}),
    headers: {
      Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}`,
      // A form sets its own content type, with its boundary.
      ...(typeof init.body === "string"
        ? { "Content-Type": "application/json" }
        : {}),
    },
    ...(init.body === undefined ? {} : { body: init.body }),
    signal: AbortSignal.timeout(init.timeoutMs ?? TIMEOUT_MS),
    cache: "no-store",
    ...(init.strictRedirects ? { redirect: "error" as const } : {}),
  });
}

/** `graphFetch` for the calls that throw: a network failure gets a readable message. */
async function graphRequest(
  target: string,
  init?: { method?: "POST"; body?: string },
): Promise<Response> {
  try {
    return await graphFetch(target, { ...init, strictRedirects: true });
  } catch (err) {
    if (err instanceof UnsafeUrlError) throw err;
    throw new Error(
      `Could not reach WhatsApp: ${err instanceof Error ? err.message : "unknown error"}`,
    );
  }
}

/** What one template message needs, whichever template it is. */
export type TemplateSend = {
  /** Already in E.164 (`+34600112233`); see `toE164`. Not normalised here. */
  to: string;
  name: string;
  /** Meta language code: `es`, `en`, `en_US`… */
  language: string;
  bodyParams: string[];
  /**
   * One entry per URL button with a dynamic suffix, by button index. `index`
   * must be an integer >= 0 or the message is not built.
   */
  buttonUrlParams?: { index: number; text: string }[];
};

type TemplateParameters = { type: "text"; text: string }[];

export type TemplateMessageComponent =
  | { type: "body"; parameters: TemplateParameters }
  | {
      type: "button";
      sub_type: "url";
      index: string;
      parameters: TemplateParameters;
    };

/** The JSON Meta receives for one template message. */
export type TemplateMessageBody = {
  messaging_product: "whatsapp";
  to: string;
  type: "template";
  template: {
    name: string;
    language: { code: string };
    components: TemplateMessageComponent[];
  };
};

/**
 * The JSON Meta receives for one template message. Pure, so a test can pin the
 * exact shape the staff notification has always sent. Throws on a button index
 * that is not a non-negative integer.
 */
export function buildTemplateBody(send: TemplateSend): TemplateMessageBody {
  const components: TemplateMessageComponent[] = [];
  // A template with no placeholders has no body component: Meta rejects an
  // empty parameter list.
  if (send.bodyParams.length > 0) {
    components.push({
      type: "body",
      parameters: send.bodyParams.map((text) => ({ type: "text", text })),
    });
  }
  for (const button of send.buttonUrlParams ?? []) {
    if (!Number.isInteger(button.index) || button.index < 0) {
      throw new Error(`Invalid button index: ${button.index}`);
    }
    components.push({
      type: "button",
      sub_type: "url",
      index: String(button.index),
      parameters: [{ type: "text", text: button.text }],
    });
  }
  return {
    messaging_product: "whatsapp",
    to: send.to,
    type: "template",
    template: {
      name: send.name,
      language: { code: send.language },
      components,
    },
  };
}

/**
 * Sends one approved template message, whichever template it is.
 *
 * Never throws: a WhatsApp outage must not take a booking down with it, so
 * every failure comes back as a value the caller stores and moves on from.
 *
 * A `failed` caused by a timeout, a dropped connection or a 5xx does not prove
 * Meta did not send the message, so a caller that retries can deliver it
 * twice; those carry `ambiguous: true`. A 4xx with Meta's error body is a
 * refusal and carries nothing.
 */
export async function sendTemplateMessage(
  send: TemplateSend,
): Promise<WhatsAppSendResult> {
  if (!isWhatsAppConfigured()) return { status: "skipped" };

  // Built outside the request's `try`: a body that cannot be built (a bad
  // button index) fails before anything is sent, so it is never ambiguous.
  let body: string;
  try {
    body = JSON.stringify(buildTemplateBody(send));
  } catch (err) {
    return {
      status: "failed",
      error: err instanceof Error ? err.message : "Unknown WhatsApp error",
    };
  }

  try {
    const response = await graphFetch(
      `${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`,
      { method: "POST", body },
    );

    // Status first: `fetch` resolves on 4xx, and Meta answers both cases with
    // a JSON body, so the two are only told apart by the status.
    if (!response.ok) {
      const failure = (await response
        .json()
        .catch(() => null)) as MetaResponse | null;
      const detail =
        failure?.error?.error_data?.details ??
        failure?.error?.message ??
        `HTTP ${response.status}`;
      const code = failure?.error?.code;
      return {
        status: "failed",
        error: detail,
        ...(typeof code === "number" ? { code } : {}),
        // A server error says nothing about whether the message was queued.
        ...(response.status >= 500 ? { ambiguous: true } : {}),
      };
    }

    const payload = (await response
      .json()
      .catch(() => null)) as MetaResponse | null;

    return { status: "sent", providerId: payload?.messages?.[0]?.id ?? null };
  } catch (err) {
    // The request left and no answer came back: Meta may have the message.
    return {
      status: "failed",
      error: err instanceof Error ? err.message : "Unknown WhatsApp error",
      ambiguous: true,
    };
  }
}

/**
 * The staff notification, on the one template registered for it, in Spanish
 * unless the caller names another version it knows to be approved.
 */
export async function sendTemplate(opts: {
  to: string;
  params: string[];
  /** Appended to the template's dynamic URL button. */
  buttonUrlParam: string;
  /** Meta's code of an APPROVED version (`staffNoticeLanguage`). */
  language?: string;
}): Promise<WhatsAppSendResult> {
  return sendTemplateMessage({
    to: opts.to,
    name: whatsAppTemplateName(),
    language: opts.language || WHATSAPP_TEMPLATE_LANGUAGE,
    bodyParams: opts.params,
    buttonUrlParams: [{ index: 0, text: opts.buttonUrlParam }],
  });
}

const NOT_CONFIGURED = "WhatsApp template API is not configured";

/** Whether the account's templates can be listed and submitted. */
export function isTemplateApiConfigured(): boolean {
  return Boolean(
    process.env.WHATSAPP_ACCESS_TOKEN &&
    process.env.WHATSAPP_BUSINESS_ACCOUNT_ID,
  );
}

type MetaTemplate = {
  id: string;
  name: string;
  language: string;
  category: string;
  status: string;
  rejected_reason?: string;
  components?: {
    type: "HEADER" | "BODY" | "FOOTER" | "BUTTONS";
    format?: string;
    text?: string;
    buttons?: { type: string; text: string; url?: string }[];
    example?: { body_text?: string[][] };
  }[];
};

export type RemoteTemplate = {
  metaId: string;
  name: string;
  language: string;
  category: string;
  status: string;
  /** `TEXT`, `IMAGE`… or null when the template has no header. */
  headerFormat: string | null;
  headerText: string | null;
  body: string;
  footerText: string | null;
  /** Only the kinds we can send: URL and quick reply, in our own shape. */
  buttons: WhatsAppTemplateButton[];
  /** The types of the buttons left out of `buttons` (PHONE_NUMBER, COPY_CODE…). */
  unsupportedButtons: string[];
  exampleParams: string[];
  rejectionReason: string | null;
};

/**
 * Meta's buttons narrowed to the two shapes we store. Anything else, and a URL
 * button that arrives without a URL, is reported by type instead of stored.
 */
function normalizeButtons(
  raw: { type: string; text: string; url?: string }[],
): Pick<RemoteTemplate, "buttons" | "unsupportedButtons"> {
  const buttons: WhatsAppTemplateButton[] = [];
  const unsupportedButtons: string[] = [];
  for (const b of raw) {
    if (b.type === "URL" && typeof b.url === "string" && b.url) {
      buttons.push({ type: "URL", text: b.text, url: b.url });
    } else if (b.type === "QUICK_REPLY") {
      buttons.push({ type: "QUICK_REPLY", text: b.text });
    } else {
      unsupportedButtons.push(b.type);
    }
  }
  return { buttons, unsupportedButtons };
}

function flattenTemplate(t: MetaTemplate): RemoteTemplate {
  const components = t.components ?? [];
  const find = (
    type: NonNullable<MetaTemplate["components"]>[number]["type"],
  ) => components.find((c) => c.type === type);
  const header = find("HEADER");
  const body = find("BODY");
  return {
    metaId: t.id,
    name: t.name,
    language: t.language,
    category: t.category,
    status: t.status,
    headerFormat: header ? (header.format ?? null) : null,
    headerText: header?.format === "TEXT" ? (header.text ?? null) : null,
    body: body?.text ?? "",
    footerText: find("FOOTER")?.text ?? null,
    ...normalizeButtons(find("BUTTONS")?.buttons ?? []),
    exampleParams: body?.example?.body_text?.[0] ?? [],
    rejectionReason: t.rejected_reason ?? null,
  };
}

/**
 * Every template on the account, flattened. Throws an `Error` with a message
 * fit for the staff when the API is not configured or Meta cannot be read.
 */
export async function listRemoteTemplates(): Promise<RemoteTemplate[]> {
  if (!isTemplateApiConfigured()) throw new Error(NOT_CONFIGURED);

  const out: RemoteTemplate[] = [];
  const seen = new Set<string>();
  let target: string | null =
    `${process.env.WHATSAPP_BUSINESS_ACCOUNT_ID}/message_templates?fields=id,name,language,category,status,rejected_reason,components&limit=100`;

  for (let pages = 0; target; pages += 1) {
    if (pages >= MAX_TEMPLATE_PAGES) {
      throw new Error(
        `Meta returned more than ${MAX_TEMPLATE_PAGES} pages of templates`,
      );
    }
    if (seen.has(target)) {
      throw new Error("Meta returned the same templates page twice");
    }
    seen.add(target);

    const response: Response = await graphRequest(target);
    if (!response.ok) {
      const failure = (await response.json().catch(() => null)) as {
        error?: MetaError;
      } | null;
      throw new Error(metaErrorMessage(failure, response.status));
    }
    const page = (await response.json().catch(() => null)) as {
      data?: MetaTemplate[];
      paging?: { next?: string };
    } | null;
    if (!page) throw new Error("Meta returned an unreadable response");

    out.push(...(page.data ?? []).map(flattenTemplate));
    target = page.paging?.next ?? null;
  }
  return out;
}

export type CreateTemplateInput = {
  name: string;
  language: string;
  category: "MARKETING" | "UTILITY";
  headerText?: string | null;
  body: string;
  footerText?: string | null;
  buttons: {
    type: "URL" | "QUICK_REPLY";
    text: string;
    url?: string;
    /**
     * For a URL with a `{{1}}` suffix: the value Meta's reviewers see in its
     * place. Defaults to a placeholder word on the same domain.
     */
    example?: string;
  }[];
  exampleParams: string[];
};

/** A button as Meta wants it: a dynamic URL carries an example of itself. */
function toMetaButton(button: CreateTemplateInput["buttons"][number]) {
  const { example, ...rest } = button;
  if (button.type !== "URL" || !button.url?.includes("{{")) return rest;
  return {
    ...rest,
    example: [
      button.url.replace(/\{\{[^}]*\}\}/, () => example ?? DEFAULT_URL_EXAMPLE),
    ],
  };
}

/**
 * Submits a template for review. Returns Meta's id and initial status. Throws
 * an `Error` with a message fit for the staff.
 */
export async function createRemoteTemplate(
  input: CreateTemplateInput,
): Promise<{ id: string; status: string }> {
  if (!isTemplateApiConfigured()) throw new Error(NOT_CONFIGURED);

  const components: unknown[] = [];
  if (input.headerText) {
    components.push({ type: "HEADER", format: "TEXT", text: input.headerText });
  }
  components.push({
    type: "BODY",
    text: input.body,
    ...(input.exampleParams.length > 0
      ? { example: { body_text: [input.exampleParams] } }
      : {}),
  });
  if (input.footerText) {
    components.push({ type: "FOOTER", text: input.footerText });
  }
  if (input.buttons.length > 0) {
    components.push({
      type: "BUTTONS",
      buttons: input.buttons.map(toMetaButton),
    });
  }

  const response = await graphRequest(
    `${process.env.WHATSAPP_BUSINESS_ACCOUNT_ID}/message_templates`,
    {
      method: "POST",
      body: JSON.stringify({
        name: input.name,
        language: input.language,
        category: input.category,
        components,
      }),
    },
  );
  const payload = (await response.json().catch(() => null)) as {
    id?: string;
    status?: string;
    error?: MetaError;
  } | null;
  if (!response.ok) throw new Error(metaErrorMessage(payload, response.status));
  if (!payload?.id) {
    throw new Error("Meta accepted the template but returned no id for it");
  }
  return { id: payload.id, status: payload.status ?? "PENDING" };
}

// ---------------------------------------------------------------------------
// The inbox: free text to a client, and the files she sends.
// (docs/plans/2026-12-06-whatsapp-inbox-plan.md)
//
// Same contract as `sendTemplateMessage`: none of these throws, every failure
// comes back as a value. Without credentials each answers "not configured"
// before touching the network.
// ---------------------------------------------------------------------------

/** WhatsApp's own limit for the body of a text message. */
const TEXT_BODY_MAX = 4096;

/**
 * Meta's error for free text outside the 24-hour window: "more than 24 hours
 * have passed since the customer last replied". Only a template goes then.
 */
export const WINDOW_CLOSED_CODE = 131047;

/** What one free-text message needs. */
export type TextSend = {
  /** E.164 (`+34600112233`); see `toE164`. */
  to: string;
  /** 1 to 4096 characters, not only spaces. Sent as it is. */
  body: string;
  /** The `wamid` this message answers: Meta shows it as a quote. */
  replyToProviderId?: string;
  /** Let WhatsApp draw a preview of the first link. Off unless asked. */
  previewUrl?: boolean;
};

/** What `sendTextMessage` answers: a `WhatsAppSendResult`, or that the window is closed. */
export type TextSendResult =
  | WhatsAppSendResult
  | {
      /** Meta refused it with 131047: write a template, not text. */
      status: "window_closed";
      error: string;
      code: typeof WINDOW_CLOSED_CODE;
    };

/** The JSON Meta receives for one text message. */
export type TextMessageBody = {
  messaging_product: "whatsapp";
  recipient_type: "individual";
  to: string;
  type: "text";
  text: { preview_url: boolean; body: string };
  context?: { message_id: string };
};

/** The JSON Meta receives for one text message. Pure, so a test can pin it. */
export function buildTextBody(send: TextSend): TextMessageBody {
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: send.to,
    type: "text",
    text: { preview_url: send.previewUrl === true, body: send.body },
    ...(send.replyToProviderId
      ? { context: { message_id: send.replyToProviderId } }
      : {}),
  };
}

/** Why a text cannot be sent at all, found before any request is made. */
function textProblem(send: TextSend): string | null {
  if (typeof send.body !== "string" || send.body.trim() === "") {
    return "The message is empty";
  }
  // `length` first: counting code points of a huge string is not free.
  if (
    send.body.length > TEXT_BODY_MAX * 2 ||
    Array.from(send.body).length > TEXT_BODY_MAX
  ) {
    return `The message is longer than ${TEXT_BODY_MAX} characters`;
  }
  if (typeof send.to !== "string" || !/^\+?[0-9]{8,15}$/.test(send.to)) {
    return "The number is not a valid WhatsApp number";
  }
  return null;
}

/**
 * Sends one free-text message, which Meta accepts only within 24 hours of the
 * client's last message.
 *
 * Never throws. A refusal that means "the window is closed" (131047) is its
 * own status, `window_closed`, so the caller can say so and offer a template;
 * every other refusal is `failed`. As with `sendTemplateMessage`, a `failed`
 * caused by a timeout, a dropped connection or a 5xx does not prove Meta did
 * not send the message: it carries `ambiguous: true` and must NOT be sent
 * again by itself. A problem found before the request (an empty text, one that
 * is too long, a bad number) is a plain `failed`: nothing left.
 */
export async function sendTextMessage(send: TextSend): Promise<TextSendResult> {
  if (!isWhatsAppConfigured()) return { status: "skipped" };

  const problem = textProblem(send);
  if (problem) return { status: "failed", error: problem };

  try {
    const response = await graphFetch(
      `${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`,
      { method: "POST", body: JSON.stringify(buildTextBody(send)) },
    );

    if (!response.ok) {
      const failure = (await response
        .json()
        .catch(() => null)) as MetaResponse | null;
      const error = metaErrorMessage(failure, response.status);
      const code = failure?.error?.code;
      if (code === WINDOW_CLOSED_CODE) {
        return { status: "window_closed", error, code: WINDOW_CLOSED_CODE };
      }
      return {
        status: "failed",
        error,
        ...(typeof code === "number" ? { code } : {}),
        // A server error says nothing about whether the message was queued.
        ...(response.status >= 500 ? { ambiguous: true } : {}),
      };
    }

    const payload = (await response
      .json()
      .catch(() => null)) as MetaResponse | null;
    return { status: "sent", providerId: payload?.messages?.[0]?.id ?? null };
  } catch (err) {
    // The request left and no answer came back: Meta may have the message.
    return {
      status: "failed",
      error: err instanceof Error ? err.message : "Unknown WhatsApp error",
      ambiguous: true,
    };
  }
}

// ---------------------------------------------------------------------------
// The inbox: a photo or an audio to a client.
//
// Two requests: the file is handed to Meta (`uploadMedia`, which answers an
// id), and a message that names that id is sent (`sendMediaMessage`). The
// first one sends nothing to anybody: a failure there is a plain "not sent".
// The second one has the contract of `sendTextMessage`, 24-hour window
// included.
// ---------------------------------------------------------------------------

/** The kinds of file the team can send from the inbox. */
export type OutgoingMediaKind = "image" | "audio" | "document";

/** WhatsApp's own limit for the words under a photo. */
export const MEDIA_CAPTION_MAX = 1024;

/** An upload of a few megabytes gets longer than a message does. */
const UPLOAD_TIMEOUT_MS = 25_000;

export type MediaUpload = {
  bytes: Uint8Array;
  /** The file's real type (decided from its bytes by the caller). */
  mime: string;
  filename: string;
};

export type MediaUploadResult =
  | { status: "uploaded"; mediaId: string }
  | { status: "skipped" }
  | { status: "failed"; error: string; code?: number };

/**
 * Hands a file to Meta, which keeps it to be sent: the answer is its id.
 * Never throws. NOTHING REACHES THE CLIENT HERE, so every failure, a timeout
 * included, means "not sent".
 */
export async function uploadMedia(
  file: MediaUpload,
): Promise<MediaUploadResult> {
  if (!isWhatsAppConfigured()) return { status: "skipped" };
  try {
    const form = new FormData();
    form.set("messaging_product", "whatsapp");
    form.set("type", file.mime);
    form.set(
      "file",
      new Blob([new Uint8Array(file.bytes)], { type: file.mime }),
      file.filename,
    );
    const response = await graphFetch(
      `${process.env.WHATSAPP_PHONE_NUMBER_ID}/media`,
      { method: "POST", body: form, timeoutMs: UPLOAD_TIMEOUT_MS },
    );
    const payload = (await response.json().catch(() => null)) as {
      id?: unknown;
      error?: MetaError;
    } | null;
    if (!response.ok) {
      const code = payload?.error?.code;
      return {
        status: "failed",
        error: metaErrorMessage(payload, response.status),
        ...(typeof code === "number" ? { code } : {}),
      };
    }
    const id = payload?.id;
    if (typeof id !== "string" || !MEDIA_ID.test(id)) {
      return {
        status: "failed",
        error: "Meta took the file but returned no id for it",
      };
    }
    return { status: "uploaded", mediaId: id };
  } catch (err) {
    return {
      status: "failed",
      error: err instanceof Error ? err.message : "Unknown WhatsApp error",
    };
  }
}

/** What one photo or audio message needs. */
export type MediaSend = {
  /** E.164 (`+34600112233`); see `toE164`. */
  to: string;
  kind: OutgoingMediaKind;
  /** The id `uploadMedia` answered. */
  mediaId: string;
  /** The words under a photo or a document (an audio takes none): at most 1024 characters. */
  caption?: string | null;
  /** A document's name as the client sees it (`Tarifas.pdf`). */
  filename?: string | null;
};

export type MediaMessageBody = {
  messaging_product: "whatsapp";
  recipient_type: "individual";
  to: string;
} & (
  | { type: "image"; image: { id: string; caption?: string } }
  | { type: "audio"; audio: { id: string } }
  | {
      type: "document";
      document: { id: string; caption?: string; filename?: string };
    }
);

/** The JSON Meta receives for one photo or audio. Pure, so a test can pin it. */
export function buildMediaBody(send: MediaSend): MediaMessageBody {
  const base = {
    messaging_product: "whatsapp" as const,
    recipient_type: "individual" as const,
    to: send.to,
  };
  if (send.kind === "audio") {
    // An audio has no caption: Meta refuses one.
    return { ...base, type: "audio", audio: { id: send.mediaId } };
  }
  const caption = send.caption?.trim();
  if (send.kind === "document") {
    const filename = send.filename?.trim();
    return {
      ...base,
      type: "document",
      document: {
        id: send.mediaId,
        ...(caption ? { caption } : {}),
        ...(filename ? { filename } : {}),
      },
    };
  }
  return {
    ...base,
    type: "image",
    image: { id: send.mediaId, ...(caption ? { caption } : {}) },
  };
}

/** Why a file message cannot be sent at all, found before any request. */
function mediaProblem(send: MediaSend): string | null {
  if (
    send.kind !== "image" &&
    send.kind !== "audio" &&
    send.kind !== "document"
  ) {
    return "That kind of file cannot be sent";
  }
  if (typeof send.mediaId !== "string" || !MEDIA_ID.test(send.mediaId)) {
    return "The file has no valid id";
  }
  if (
    typeof send.caption === "string" &&
    Array.from(send.caption).length > MEDIA_CAPTION_MAX
  ) {
    return `The caption is longer than ${MEDIA_CAPTION_MAX} characters`;
  }
  if (typeof send.to !== "string" || !/^\+?[0-9]{8,15}$/.test(send.to)) {
    return "The number is not a valid WhatsApp number";
  }
  return null;
}

/**
 * Sends one photo or audio that `uploadMedia` already handed to Meta. The
 * contract is `sendTextMessage`'s, word for word: never throws, 131047 is
 * `window_closed`, and a `failed` that does not prove Meta did not take the
 * message (a timeout, a dropped connection, a 5xx) carries `ambiguous: true`
 * and must NOT be sent again by itself.
 */
export async function sendMediaMessage(
  send: MediaSend,
): Promise<TextSendResult> {
  if (!isWhatsAppConfigured()) return { status: "skipped" };

  const problem = mediaProblem(send);
  if (problem) return { status: "failed", error: problem };

  try {
    const response = await graphFetch(
      `${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`,
      { method: "POST", body: JSON.stringify(buildMediaBody(send)) },
    );

    if (!response.ok) {
      const failure = (await response
        .json()
        .catch(() => null)) as MetaResponse | null;
      const error = metaErrorMessage(failure, response.status);
      const code = failure?.error?.code;
      if (code === WINDOW_CLOSED_CODE) {
        return { status: "window_closed", error, code: WINDOW_CLOSED_CODE };
      }
      return {
        status: "failed",
        error,
        ...(typeof code === "number" ? { code } : {}),
        ...(response.status >= 500 ? { ambiguous: true } : {}),
      };
    }

    const payload = (await response
      .json()
      .catch(() => null)) as MetaResponse | null;
    return { status: "sent", providerId: payload?.messages?.[0]?.id ?? null };
  } catch (err) {
    return {
      status: "failed",
      error: err instanceof Error ? err.message : "Unknown WhatsApp error",
      ambiguous: true,
    };
  }
}

/**
 * Where a media file may be fetched from, with our token attached.
 *
 * A CLOSED list, and the token is only ever sent to a host on it, at every
 * step of a redirect.
 *
 * WHAT IT RESTS ON, and what it does not: the host Meta's Cloud API
 * documentation shows for a media link (`GET /{media-id}` answers with a `url`
 * on `lookaside.fbsbx.com`, `/whatsapp_business/attachments/?mid=…`), plus
 * Facebook's own CDN (`*.fbcdn.net`) and sites (`*.facebook.com`) as the
 * places such a link could hand over to, all of them Meta's. NOBODY HAS SEEN a
 * real link of the account yet (this was written and tested with no network
 * and no credentials): the first real photo is the check. A host not listed
 * here fails CLOSED: that one file is not copied and the failure says why (the
 * caller should log the host, never the whole URL, whose query carries a
 * token). Widening the list is a decision to take with the new host in front
 * of you, never a pattern. An address is matched on its parsed host, at a dot
 * boundary: `fbcdn.net.evil.com`, `evilfbcdn.net` and
 * `lookaside.fbsbx.com@evil.com` are all refused.
 */
const MEDIA_HOSTS = ["lookaside.fbsbx.com"] as const;
const MEDIA_HOST_SUFFIXES = [".fbcdn.net", ".facebook.com"] as const;

/**
 * True for an `https` address with no credentials in it, the default port and
 * a host of the closed list above. Nothing else is ever fetched with the token.
 */
export function isAllowedMediaUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.username !== "" || url.password !== "") return false;
  // `URL` drops the default port, so any port left is another one.
  if (url.port !== "") return false;
  const host = url.hostname;
  return (
    (MEDIA_HOSTS as readonly string[]).includes(host) ||
    MEDIA_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))
  );
}

/** Media is fetched with the token alone: no phone number is needed. */
export function isMediaApiConfigured(): boolean {
  return Boolean(process.env.WHATSAPP_ACCESS_TOKEN);
}

/** Meta's media ids are numbers; this accepts only what is safe in a URL path. */
const MEDIA_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** A later attempt may work: a hiccup of Meta's or of the network, or a credential to be fixed. */
function isRetryableStatus(status: number): boolean {
  return (
    status >= 500 ||
    status === 408 ||
    status === 429 ||
    status === 401 ||
    status === 403
  );
}

/**
 * Graph API error codes that mean "try again later" whatever the HTTP status:
 * Meta answers its rate limits (4, 17, 32, 613, 80007, 130429) and its
 * temporary errors (1, 2, 341, 368) with 400 as often as with 429 or 5xx, and
 * a file given up on for one of those would be lost for good (the cron only
 * retries what is still pending). An error that says `is_transient` is the
 * same case. Code 100 (a bad parameter) is deliberately not here.
 */
const TRANSIENT_GRAPH_CODES = new Set([
  1, 2, 4, 17, 32, 341, 368, 613, 80007, 130429,
]);

function isTransientGraphError(
  error: (MetaError & { is_transient?: unknown }) | undefined,
): boolean {
  if (!error) return false;
  if (error.is_transient === true) return true;
  return (
    typeof error.code === "number" && TRANSIENT_GRAPH_CODES.has(error.code)
  );
}

export type MediaInfoResult =
  | {
      status: "ok";
      /** Where to download it: valid for about five minutes, on an allowed host. */
      url: string;
      mimeType: string | null;
      sha256: string | null;
      fileSize: number | null;
    }
  | { status: "not_configured" }
  /** Meta no longer has the file (it keeps them 7 days) or never did. */
  | { status: "gone" }
  | { status: "failed"; error: string; retryable: boolean };

/**
 * Meta's address for a file, from the id the webhook carried. That address is
 * short-lived: ask for it right before downloading, never store it.
 *
 * Never throws. The address Meta answers with must be on the allowed list, or
 * the answer is a failure: a strange answer cannot send our token elsewhere.
 */
export async function fetchMediaInfo(
  mediaId: string,
): Promise<MediaInfoResult> {
  if (!isMediaApiConfigured()) return { status: "not_configured" };
  if (typeof mediaId !== "string" || !MEDIA_ID.test(mediaId)) {
    return { status: "failed", error: "Invalid media id", retryable: false };
  }

  try {
    const response = await graphFetch(mediaId, { strictRedirects: true });
    const payload = (await response.json().catch(() => null)) as
      | (MetaResponse & {
          error?: MetaError & {
            error_subcode?: number;
            is_transient?: unknown;
          };
          url?: unknown;
          mime_type?: unknown;
          sha256?: unknown;
          file_size?: unknown;
        })
      | null;

    if (!response.ok) {
      // Meta answers an id it does not have (or no longer has) with 404, or
      // so it is understood (NOT verified against a live account) with 400 /
      // code 100 / subcode 33 ("Object … does not exist"). The pair is
      // required: code 100 alone also means a bad parameter, and calling that
      // `gone` would give up on a file that is still there.
      if (
        response.status === 404 ||
        (payload?.error?.code === 100 && payload.error.error_subcode === 33)
      ) {
        return { status: "gone" };
      }
      return {
        status: "failed",
        error: metaErrorMessage(payload, response.status),
        retryable:
          isRetryableStatus(response.status) ||
          isTransientGraphError(payload?.error),
      };
    }

    const url = typeof payload?.url === "string" ? payload.url : null;
    if (!url || !isAllowedMediaUrl(url)) {
      return {
        status: "failed",
        error: url
          ? "Meta returned a media URL on an unexpected host"
          : "Meta returned no media URL",
        retryable: false,
      };
    }
    const size = Number(payload?.file_size);
    return {
      status: "ok",
      url,
      mimeType:
        typeof payload?.mime_type === "string" ? payload.mime_type : null,
      sha256: typeof payload?.sha256 === "string" ? payload.sha256 : null,
      fileSize: Number.isFinite(size) && size >= 0 ? size : null,
    };
  } catch (err) {
    return {
      status: "failed",
      error: err instanceof Error ? err.message : "Unknown WhatsApp error",
      retryable: !(err instanceof UnsafeUrlError),
    };
  }
}

export type MediaDownloadResult =
  | {
      status: "ok";
      bytes: Uint8Array;
      /** What Meta's server said the file is; the webhook's own mime is the better word. */
      contentType: string | null;
    }
  | { status: "not_configured" }
  /** Bigger than the cap: nothing was kept. */
  | { status: "too_large" }
  | { status: "failed"; error: string; retryable: boolean };

/** The whole download, bytes included: a 25 MB file over a slow link. */
const DOWNLOAD_TIMEOUT_MS = 30_000;
/** Meta's file links answer directly; a couple of hops is already strange. */
const MAX_REDIRECTS = 3;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/** Stops a body we are not going to read, so the connection is let go. */
async function discard(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // Nothing to do: the answer is already decided.
  }
}

/**
 * Downloads a file from the address `fetchMediaInfo` gave, with the bearer
 * token Meta wants on it.
 *
 * Never throws, and never trusts the address: every request, the first and
 * each redirect, must be on the allowed list of hosts (`isAllowedMediaUrl`)
 * BEFORE it is made, and only then carries the token. A redirect is followed
 * by hand, at most three times, so it cannot lead anywhere else. The size is
 * counted WHILE it is read, never taken from `content-length`, which can lie
 * (a declared size above the cap only saves reading); at `maxBytes` the read
 * stops and the connection is cancelled, and the answer is `too_large`. The
 * default cap is 25 MB (`MAX_MEDIA_BYTES`).
 */
export async function downloadMedia(
  url: string,
  options: { maxBytes?: number } = {},
): Promise<MediaDownloadResult> {
  if (!isMediaApiConfigured()) return { status: "not_configured" };
  const maxBytes = options.maxBytes ?? MAX_MEDIA_BYTES;

  try {
    let current = url;
    for (let hops = 0; ; hops += 1) {
      if (!isAllowedMediaUrl(current)) {
        return {
          status: "failed",
          error: "The media URL is not on a host of Meta's",
          retryable: false,
        };
      }
      const response = await fetch(new URL(current).href, {
        headers: {
          Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}`,
        },
        redirect: "manual",
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
        cache: "no-store",
      });

      if (REDIRECT_STATUSES.has(response.status)) {
        await discard(response);
        const location = response.headers.get("location");
        if (!location || hops >= MAX_REDIRECTS) {
          return {
            status: "failed",
            error: location
              ? "The media URL redirected too many times"
              : "The media URL redirected nowhere",
            retryable: false,
          };
        }
        try {
          current = new URL(location, current).href;
        } catch {
          return {
            status: "failed",
            error: "The media URL redirected to an invalid address",
            retryable: false,
          };
        }
        continue;
      }

      if (!response.ok) {
        await discard(response);
        return {
          status: "failed",
          error: `Meta ${response.status}`,
          retryable: isRetryableStatus(response.status),
        };
      }
      return await readBounded(response, maxBytes);
    }
  } catch (err) {
    return {
      status: "failed",
      error: err instanceof Error ? err.message : "Unknown WhatsApp error",
      retryable: true,
    };
  }
}

/** The body of `response`, read up to `maxBytes`, or `too_large`. */
async function readBounded(
  response: Response,
  maxBytes: number,
): Promise<MediaDownloadResult> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await discard(response);
    return { status: "too_large" };
  }

  const reader = response.body?.getReader();
  if (!reader) {
    return {
      status: "failed",
      error: "Meta returned no file",
      retryable: true,
    };
  }

  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return { status: "too_large" };
    }
    chunks.push(value);
  }

  if (total === 0) {
    return {
      status: "failed",
      error: "Meta returned an empty file",
      retryable: true,
    };
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return {
    status: "ok",
    bytes,
    contentType: response.headers.get("content-type"),
  };
}
