import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  facialTreatments,
  ivProtocols,
  manualTherapyTreatments,
} from "@/data/services-data";
import { giftEmailPhoto } from "./email-photo";

describe("the picture of the emailed gift card", () => {
  test("every treatment of the site has its JPEG in the repository", () => {
    for (const { title } of [
      ...manualTherapyTreatments,
      ...facialTreatments,
      ...ivProtocols,
    ]) {
      const url = giftEmailPhoto(title);
      expect(url).toEndWith(".jpg");
      const file = join(process.cwd(), "public", new URL(url!).pathname);
      expect([title, existsSync(file)]).toEqual([title, true]);
    }
  });

  test("a name that is no treatment has none, instead of a broken picture", () => {
    expect(giftEmailPhoto("Una sesión cualquiera")).toBeNull();
  });
});
