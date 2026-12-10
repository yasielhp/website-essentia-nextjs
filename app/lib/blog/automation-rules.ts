import { z } from "zod";

/**
 * The blog's automation switch and caps (plan 2026-12-09, sections 3 and 8):
 * the emergency switch, the one-click human approval, and how much may be
 * published and illustrated. PURE and safe to bundle for the browser: the
 * Settings card draws from it and the server saves with it.
 *
 * Stored as the row `blog_automation` of `app_settings` (written only by
 * `app/lib/settings/app-settings.ts`). In phase 1 nothing ENFORCES it yet:
 * there is no tool that publishes, schedules or makes images. Phase 2 and 3
 * read it through `readBlogAutomationEffective` (`automation.ts`), which
 * treats a setting it cannot read as switched OFF.
 */

/**
 * What a database that never saw the setting holds (owner's decisions of
 * 2026-12-09, plan section 9): the automation SWITCHED OFF until the owner
 * turns it on, human approval ON, 1 article a day and 16 a month (a margin
 * over the 12 a month asked for), 40 images and 10 € of images a month.
 */
export const BLOG_AUTOMATION_DEFAULTS: BlogAutomation = {
  enabled: false,
  requireApproval: true,
  maxPerDay: 1,
  maxPerMonth: 16,
  maxImagesPerMonth: 40,
  imageBudgetCentsPerMonth: 1_000,
};

/** The highest a cap may be set to: a typing slip must not open the gates. */
export const BLOG_AUTOMATION_LIMITS = {
  maxPerDay: 10,
  maxPerMonth: 62,
  maxImagesPerMonth: 500,
  /** 1 000 € a month, in cents. */
  imageBudgetCentsPerMonth: 100_000,
} as const;

const count = (max: number) => z.number().int().min(0).max(max);

export const blogAutomationSchema = z
  .strictObject({
    enabled: z.boolean(),
    requireApproval: z.boolean(),
    maxPerDay: count(BLOG_AUTOMATION_LIMITS.maxPerDay),
    maxPerMonth: count(BLOG_AUTOMATION_LIMITS.maxPerMonth),
    maxImagesPerMonth: count(BLOG_AUTOMATION_LIMITS.maxImagesPerMonth),
    imageBudgetCentsPerMonth: count(
      BLOG_AUTOMATION_LIMITS.imageBudgetCentsPerMonth,
    ),
  })
  // A day cannot allow more than the month does.
  .refine((value) => value.maxPerDay <= value.maxPerMonth, {
    path: ["maxPerDay"],
  });

export type BlogAutomation = {
  enabled: boolean;
  requireApproval: boolean;
  maxPerDay: number;
  maxPerMonth: number;
  maxImagesPerMonth: number;
  imageBudgetCentsPerMonth: number;
};

/** The switched-off value every enforcement falls back to when the setting cannot be read. */
export const BLOG_AUTOMATION_OFF: BlogAutomation = {
  ...BLOG_AUTOMATION_DEFAULTS,
  enabled: false,
};

/** The Settings card's form: the counts and the budget as the inputs hold them. */
export type BlogAutomationDraft = {
  enabled: boolean;
  requireApproval: boolean;
  maxPerDay: string;
  maxPerMonth: string;
  maxImagesPerMonth: string;
  /** Euros, as typed ("10", "12,50"). */
  imageBudget: string;
};

export function draftOf(setting: BlogAutomation): BlogAutomationDraft {
  return {
    enabled: setting.enabled,
    requireApproval: setting.requireApproval,
    maxPerDay: String(setting.maxPerDay),
    maxPerMonth: String(setting.maxPerMonth),
    maxImagesPerMonth: String(setting.maxImagesPerMonth),
    imageBudget: centsToEuros(setting.imageBudgetCentsPerMonth),
  };
}

/**
 * The setting the form says, or null when a field is not a whole number (or
 * the budget not an amount in whole cents). The limits themselves are the
 * schema's, judged on the server.
 */
export function settingOf(draft: BlogAutomationDraft): BlogAutomation | null {
  const whole = (text: string) =>
    /^\s*\d{1,6}\s*$/.test(text) ? Number(text) : null;
  const maxPerDay = whole(draft.maxPerDay);
  const maxPerMonth = whole(draft.maxPerMonth);
  const maxImagesPerMonth = whole(draft.maxImagesPerMonth);
  const imageBudgetCentsPerMonth = eurosToCentsInput(draft.imageBudget);
  if (
    maxPerDay === null ||
    maxPerMonth === null ||
    maxImagesPerMonth === null ||
    imageBudgetCentsPerMonth === null
  ) {
    return null;
  }
  return {
    enabled: draft.enabled,
    requireApproval: draft.requireApproval,
    maxPerDay,
    maxPerMonth,
    maxImagesPerMonth,
    imageBudgetCentsPerMonth,
  };
}

/** Euros as the card shows them, from the stored cents ("10" or "12.50"). */
export function centsToEuros(cents: number): string {
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2);
}

/**
 * Cents from what the card's field holds ("10", "10,5", "10.50"), or null when
 * it is not an amount in whole cents. Never `euros * 100` on a float that
 * could round wrong.
 */
export function eurosToCentsInput(text: string): number | null {
  const match = /^\s*(\d{1,6})(?:[.,](\d{1,2}))?\s*$/.exec(text);
  if (!match) return null;
  const euros = Number(match[1]);
  const cents = match[2] ? Number(match[2].padEnd(2, "0")) : 0;
  return euros * 100 + cents;
}
