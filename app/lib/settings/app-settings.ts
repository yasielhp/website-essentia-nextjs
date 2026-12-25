import { getAdminClient } from "@/lib/insforge-admin";
import { paymentSettingsSchema } from "@/lib/schemas";
import {
  DEFAULT_PAYMENT_SETTINGS,
  type PaymentSettings,
} from "@/lib/payments/amounts";
import {
  welcomeSettingSchema,
  WELCOME_OFF,
  type WelcomeSetting,
} from "@/lib/whatsapp/inbox/welcome-rules";
import {
  BLOG_AUTOMATION_DEFAULTS,
  blogAutomationSchema,
  type BlogAutomation,
} from "@/lib/blog/automation-rules";
import {
  GIFT_CHOICE_DEFAULT,
  giftChoiceSchema,
  type GiftChoice,
} from "@/lib/gifts/choice";

/**
 * SERVER ONLY. One row per key in `app_settings`; a missing or malformed row,
 * a read the database refused or one that threw falls back to the defaults, so
 * a bad edit cannot take the booking form down. The default is NO discount:
 * the checkout charges from this, and a failed read must never charge less
 * than the centre set.
 */
export async function readPaymentSettings(): Promise<PaymentSettings> {
  try {
    const { data, error } = await getAdminClient()
      .database.from("app_settings")
      .select("value")
      .eq("key", "payments")
      .maybeSingle();
    if (error) {
      console.error("[app-settings] payments unreadable:", error);
      return DEFAULT_PAYMENT_SETTINGS;
    }
    const parsed = paymentSettingsSchema.safeParse(
      (data as { value: unknown } | null)?.value,
    );
    return parsed.success ? parsed.data : DEFAULT_PAYMENT_SETTINGS;
  } catch (err) {
    console.error("[app-settings] payments unreadable:", err);
    return DEFAULT_PAYMENT_SETTINGS;
  }
}

export async function writePaymentSettings(
  value: PaymentSettings,
  userId: string,
): Promise<void> {
  const { error } = await getAdminClient().database.from("app_settings").upsert(
    {
      key: "payments",
      value,
      updated_at: new Date().toISOString(),
      updated_by: userId,
    },
    { onConflict: "key" },
  );
  if (error) throw new Error(error.message);
}

/** The key of the inbox's automatic welcome in `app_settings`. */
const WELCOME_KEY = "whatsapp_welcome";

type Db = ReturnType<typeof getAdminClient>["database"];

/**
 * What a read of the welcome says: the setting; a row that IS stored and that
 * the schema refuses (`unreadable`: reading it again says the same, only
 * replacing it helps); or a read that could not be made (`failed`: the
 * database refused or the call threw, and trying again may work).
 */
export type WelcomeRead =
  | { kind: "ok"; setting: WelcomeSetting }
  | { kind: "unreadable" }
  | { kind: "failed" };

/**
 * The inbox's automatic welcome (see `welcome-rules.ts`). A row that was never
 * saved is the dark default (switched off, no text). A row the schema refuses
 * is `unreadable` and a read that fails is `failed`: the webhook treats both
 * as off (it never guesses a text to send), and the card says which instead of
 * showing a default that a save would then quietly write over somebody's
 * text. The database is handed in by the webhook (one client per request);
 * the card's action lets it make its own.
 */
export async function readWelcomeSetting(
  db: Db = getAdminClient().database,
): Promise<WelcomeRead> {
  try {
    const { data, error } = await db
      .from("app_settings")
      .select("value")
      .eq("key", WELCOME_KEY)
      .maybeSingle();
    if (error) {
      console.error("[app-settings] welcome not read:", error.message);
      return { kind: "failed" };
    }
    if (data === null) return { kind: "ok", setting: WELCOME_OFF };
    const parsed = welcomeSettingSchema.safeParse(
      (data as { value: unknown }).value,
    );
    return parsed.success
      ? { kind: "ok", setting: parsed.data }
      : { kind: "unreadable" };
  } catch (err) {
    console.error(
      "[app-settings] welcome not read:",
      err instanceof Error ? err.message : "unknown error",
    );
    return { kind: "failed" };
  }
}

/** Saves the welcome. The caller has checked who is asking and the schema. Throws on a database error. */
export async function writeWelcomeSetting(
  value: WelcomeSetting,
  userId: string,
): Promise<void> {
  const { error } = await getAdminClient().database.from("app_settings").upsert(
    {
      key: WELCOME_KEY,
      value,
      updated_at: new Date().toISOString(),
      updated_by: userId,
    },
    { onConflict: "key" },
  );
  if (error) throw new Error(error.message);
}

/** The key of the blog's automation switch and caps in `app_settings`. */
const BLOG_AUTOMATION_KEY = "blog_automation";

/**
 * What a read of the blog's automation setting says, as `WelcomeRead` does:
 * the setting (the defaults, `stored: false`, when it was never saved), a
 * stored row the schema refuses (`unreadable`), or a read that could not be
 * made (`failed`).
 */
export type BlogAutomationRead =
  | { kind: "ok"; setting: BlogAutomation; stored: boolean }
  | { kind: "unreadable" }
  | { kind: "failed" };

/**
 * The blog's automation switch and caps (`app/lib/blog/automation-rules.ts`).
 * Never throws. The blog's server module hands in its own client (made by its
 * door after the role check).
 */
export async function readBlogAutomationSetting(
  db: Db = getAdminClient().database,
): Promise<BlogAutomationRead> {
  try {
    const { data, error } = await db
      .from("app_settings")
      .select("value")
      .eq("key", BLOG_AUTOMATION_KEY)
      .maybeSingle();
    if (error) {
      console.error(
        "[app-settings] blog automation not read:",
        (error as { message?: string }).message ?? "unknown error",
      );
      return { kind: "failed" };
    }
    if (data === null) {
      return { kind: "ok", setting: BLOG_AUTOMATION_DEFAULTS, stored: false };
    }
    const parsed = blogAutomationSchema.safeParse(
      (data as { value: unknown }).value,
    );
    return parsed.success
      ? { kind: "ok", setting: parsed.data, stored: true }
      : { kind: "unreadable" };
  } catch (err) {
    console.error(
      "[app-settings] blog automation not read:",
      err instanceof Error ? err.message : "unknown error",
    );
    return { kind: "failed" };
  }
}

/** Saves the blog's automation setting. The caller has checked who is asking and the schema. Throws on a database error. */
export async function writeBlogAutomationSetting(
  value: BlogAutomation,
  userId: string,
  db: Db = getAdminClient().database,
): Promise<void> {
  const { error } = await db.from("app_settings").upsert(
    {
      key: BLOG_AUTOMATION_KEY,
      value,
      updated_at: new Date().toISOString(),
      updated_by: userId,
    },
    { onConflict: "key" },
  );
  if (error) throw new Error(error.message);
}

/** The key of what can be given and what the home page features. */
const GIFTS_KEY = "gifts";

/**
 * What an administrator decided about the gifts (see `gifts/choice.ts`). Never
 * saved, or a row the schema refuses, is the default (each service's rule and
 * an automatic band). A read that could not be made is null: the checkout then
 * sells nothing rather than something that was switched off, and the screen
 * says it failed. Never throws.
 */
export async function readGiftChoiceSetting(
  db: Db = getAdminClient().database,
): Promise<GiftChoice | null> {
  try {
    const { data, error } = await db
      .from("app_settings")
      .select("value")
      .eq("key", GIFTS_KEY)
      .maybeSingle();
    if (error) {
      console.error("[app-settings] gifts not read:", error.message);
      return null;
    }
    if (data === null) return GIFT_CHOICE_DEFAULT;
    const parsed = giftChoiceSchema.safeParse(
      (data as { value: unknown }).value,
    );
    if (parsed.success) return parsed.data;
    console.error("[app-settings] gifts unreadable: the default is used");
    return GIFT_CHOICE_DEFAULT;
  } catch (err) {
    console.error(
      "[app-settings] gifts not read:",
      err instanceof Error ? err.message : "unknown error",
    );
    return null;
  }
}

/** Saves the gifts' choice. The caller has checked who is asking and the schema. Throws on a database error. */
export async function writeGiftChoiceSetting(
  value: GiftChoice,
  userId: string,
  db: Db = getAdminClient().database,
): Promise<void> {
  const { error } = await db.from("app_settings").upsert(
    {
      key: GIFTS_KEY,
      value,
      updated_at: new Date().toISOString(),
      updated_by: userId,
    },
    { onConflict: "key" },
  );
  if (error) throw new Error(error.message);
}
