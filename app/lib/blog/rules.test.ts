import { describe, expect, test } from "bun:test";
import { auditRow, cleanDetail } from "./audit";
import {
  BLOG_AUTOMATION_DEFAULTS,
  blogAutomationSchema,
  centsToEuros,
  draftOf,
  eurosToCentsInput,
  settingOf,
} from "./automation-rules";
import {
  assistantPostPatchSchema,
  cleanSlug,
  draftCreateSchema,
  panelPostCreateSchema,
  slugify,
} from "./schema";

/**
 * The blog's pure rules: the strict schemas, the slugs, the automation's
 * defaults and the card's arithmetic, and what a log line may hold.
 */

describe("the schemas are strict", () => {
  test("an unknown key refuses the whole call, it is never dropped", () => {
    expect(
      panelPostCreateSchema.safeParse({
        title: "x",
        slug: "x",
        status: "draft",
        author_id: "someone",
      }).success,
    ).toBe(false);
    expect(
      assistantPostPatchSchema.safeParse({ status: "published" }).success,
    ).toBe(false);
    expect(
      assistantPostPatchSchema.safeParse({ published_at: "2026-12-10" })
        .success,
    ).toBe(false);
  });

  test("an empty optional text is stored as NULL; the title cannot be blank", () => {
    const parsed = panelPostCreateSchema.parse({
      title: " x ",
      slug: "x",
      excerpt: "   ",
      status: "draft",
    });
    expect(parsed).toMatchObject({ title: "x", excerpt: null });
    expect(
      panelPostCreateSchema.safeParse({
        title: "  ",
        slug: "x",
        status: "draft",
      }).success,
    ).toBe(false);
  });

  test("an assistant's draft needs both languages complete, and a request id of the right shape", () => {
    const base = {
      title: "a",
      title_es: "b",
      slug: "a",
      slug_es: "b",
      excerpt: "a",
      excerpt_es: "b",
      content: "a",
      content_es: "b",
      category_id: "c0000000-0000-4000-8000-000000000001",
      seo_title: "",
      seo_description: "",
      seo_title_es: "",
      seo_description_es: "",
    };
    expect(draftCreateSchema.safeParse(base).success).toBe(true);
    expect(
      draftCreateSchema.safeParse({ ...base, content_es: "" }).success,
    ).toBe(false);
    expect(
      draftCreateSchema.safeParse({ ...base, request_id: "gpt-2026-12-10" })
        .success,
    ).toBe(true);
    for (const bad of ["short", "has spaces here", "x".repeat(121)]) {
      expect(
        draftCreateSchema.safeParse({ ...base, request_id: bad }).success,
      ).toBe(false);
    }
  });

  test("slugs: what the panel makes of a title, and of what was typed", () => {
    expect(slugify("Drenaje Linfático: ¿qué es?")).toBe(
      "drenaje-linfatico-que-es",
    );
    expect(cleanSlug("--a--b-")).toBe("a-b");
  });
});

describe("the automation setting", () => {
  test("the proposed values are the owner's: off, approval on, 1 a day, 16 a month, 40 images, 10 €", () => {
    expect(BLOG_AUTOMATION_DEFAULTS).toEqual({
      enabled: false,
      requireApproval: true,
      maxPerDay: 1,
      maxPerMonth: 16,
      maxImagesPerMonth: 40,
      imageBudgetCentsPerMonth: 1000,
    });
    expect(
      blogAutomationSchema.safeParse(BLOG_AUTOMATION_DEFAULTS).success,
    ).toBe(true);
  });

  test("the card's form, in and out, euros in whole cents", () => {
    expect(draftOf(BLOG_AUTOMATION_DEFAULTS).imageBudget).toBe("10");
    expect(centsToEuros(1250)).toBe("12.50");
    expect(eurosToCentsInput("12,5")).toBe(1250);
    expect(eurosToCentsInput("12.05")).toBe(1205);
    expect(eurosToCentsInput("12.005")).toBeNull();
    expect(eurosToCentsInput("-1")).toBeNull();
    expect(
      settingOf({ ...draftOf(BLOG_AUTOMATION_DEFAULTS), maxPerDay: "1.5" }),
    ).toBeNull();
    expect(settingOf(draftOf(BLOG_AUTOMATION_DEFAULTS))).toEqual(
      BLOG_AUTOMATION_DEFAULTS,
    );
  });
});

describe("a log line", () => {
  test("keeps only the closed shape of its detail: names, slugs, statuses, never free text", () => {
    expect(
      cleanDetail({
        fields: ["title", "Ana López", "seo_title"],
        slugs: ["a-post", "Not A Slug"],
        from_status: "draft",
        to_status: "published; DROP",
        replayed: true,
        // @ts-expect-error a key that is not part of the shape
        note: "free text",
      }),
    ).toEqual({
      fields: ["title", "seo_title"],
      slugs: ["a-post"],
      from_status: "draft",
      replayed: true,
    });
  });

  test("every column is checked against what the table accepts", () => {
    expect(
      auditRow({
        actorId: "not-a-uuid",
        actorRole: "staff",
        oauthClientId: "x".repeat(201),
        channel: "mcp",
        action: "Create Post",
        targetType: "post",
        targetId: "nope",
        result: "refused",
        reason: "the database said X",
        detail: {},
        requestId: "bad id",
      }),
    ).toEqual({
      actor_id: null,
      actor_role: "staff",
      oauth_client_id: null,
      channel: "mcp",
      action: "unknown_action",
      target_type: "post",
      target_id: null,
      result: "refused",
      reason: null,
      detail: {},
      request_id: null,
    });
  });
});
