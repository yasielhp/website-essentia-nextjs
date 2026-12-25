import {
  readBlogAutomationSetting,
  writeBlogAutomationSetting,
} from "@/lib/settings/app-settings";
import { asBlogCall, BLOG_ADMIN_ROLES, type BlogCaller } from "./door";
import {
  BLOG_AUTOMATION_OFF,
  blogAutomationSchema,
  type BlogAutomation,
} from "./automation-rules";
import { firstField, type BlogReply } from "./schema";

/**
 * The blog's automation switch and caps, read and saved by administrators
 * only, and as the publishing paths of phase 2 will read them. NO SCREEN has
 * them since 2026-12-25 (the owner's: the posts come through the MCP
 * connection and the card changed nothing); phase 2 brings one back if it
 * enforces them. SERVER ONLY. The row itself is written by `app-settings.ts` (the one
 * writer of `app_settings`), here called after the role check and the schema,
 * with the client the door made, and every save leaves a log line.
 *
 * In phase 1 NOTHING enforces the setting: no tool publishes, schedules or
 * makes images yet. What phase 2 must call is `readBlogAutomationEffective`,
 * which fails CLOSED (switched off) when the setting cannot be read.
 */

type Opts = { deadlineMs?: number };

export type BlogAutomationReply = BlogReply<{
  setting: BlogAutomation;
  /** False while nothing was ever saved: the card shows the defaults. */
  stored: boolean;
}>;

export async function getBlogAutomationCore(
  caller: BlogCaller,
  { deadlineMs }: Opts = {},
): Promise<BlogAutomationReply> {
  const run = await asBlogCall<{ setting: BlogAutomation; stored: boolean }>(
    caller,
    {
      roles: BLOG_ADMIN_ROLES,
      action: "read_automation",
      target: "settings",
      audit: false,
      deadlineMs,
    },
    async (call) => {
      const read = await call.run(
        "read the automation",
        readBlogAutomationSetting(call.db),
      );
      if (read.kind === "unreadable") return { ok: false, error: "unreadable" };
      if (read.kind === "failed") call.fail("read the automation", "failed");
      if (read.kind !== "ok") return { ok: false, error: "unreadable" };
      return {
        ok: true,
        value: { setting: read.setting, stored: read.stored },
      };
    },
  );
  return run.reply.ok ? { ok: true, ...run.reply.value } : run.reply;
}

export async function saveBlogAutomationCore(
  caller: BlogCaller,
  input: unknown,
  { deadlineMs }: Opts = {},
): Promise<BlogAutomationReply> {
  const run = await asBlogCall<{ setting: BlogAutomation; stored: boolean }>(
    caller,
    {
      roles: BLOG_ADMIN_ROLES,
      action: "save_automation",
      target: "settings",
      deadlineMs,
    },
    async (call) => {
      const parsed = blogAutomationSchema.safeParse(input);
      if (!parsed.success) {
        return { ok: false, error: "invalid", field: firstField(parsed.error) };
      }
      call.wrote = true;
      await call.run(
        "save the automation",
        writeBlogAutomationSetting(
          parsed.data,
          call.actor.userId ?? "",
          call.db,
        ),
      );
      return {
        ok: true,
        value: { setting: parsed.data, stored: true },
        detail: {
          fields: Object.keys(parsed.data),
          to_status: parsed.data.enabled ? "enabled" : "disabled",
        },
      };
    },
  );
  return run.reply.ok ? { ok: true, ...run.reply.value } : run.reply;
}

/**
 * The setting as the publishing paths must obey it (phase 2: the publish and
 * schedule tools, the cron; phase 3: the images). A setting that cannot be
 * read, or that the schema refuses, is SWITCHED OFF: nothing is published or
 * generated on a guess. Never throws. SERVER ONLY, with no role check of its
 * own: its callers check who is asking first.
 */
export async function readBlogAutomationEffective(): Promise<{
  setting: BlogAutomation;
  source: "stored" | "default" | "unreadable" | "failed";
}> {
  try {
    // `app-settings.ts` makes its own client: this module never makes one.
    const read = await readBlogAutomationSetting();
    if (read.kind === "ok") {
      return {
        setting: read.setting,
        source: read.stored ? "stored" : "default",
      };
    }
    return { setting: BLOG_AUTOMATION_OFF, source: read.kind };
  } catch {
    return { setting: BLOG_AUTOMATION_OFF, source: "failed" };
  }
}
