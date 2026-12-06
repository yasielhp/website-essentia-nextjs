import { describe, expect, test } from "bun:test";
import {
  RESUME_PARAM,
  resumeTokenFromSearch,
  withoutResumeParam,
} from "./resume-link";

const TOKEN = "MGY4YjZjMWUtM2QyYS00YjVj.abc_DEF-123";

describe("resumeTokenFromSearch", () => {
  test("the token of the link, from a query string or anything with `get`", () => {
    expect(RESUME_PARAM).toBe("resume");
    expect(resumeTokenFromSearch(`?resume=${TOKEN}`)).toBe(TOKEN);
    expect(resumeTokenFromSearch(`service=x&resume=${TOKEN}`)).toBe(TOKEN);
    expect(
      resumeTokenFromSearch(new URLSearchParams({ resume: ` ${TOKEN} ` })),
    ).toBe(TOKEN);
  });

  test("nothing that is not shaped like one: absent, empty, too long, or with a character no token has", () => {
    for (const search of [
      "",
      "?resume=",
      "?resume=%20",
      "?other=1",
      `?resume=${"a".repeat(201)}`,
      "?resume=abc%3Cscript%3E",
      "?resume=a%20b",
      "?resume=a/b",
      "?resume=a%2Bb",
    ]) {
      expect({ search, token: resumeTokenFromSearch(search) }).toEqual({
        search,
        token: null,
      });
    }
    expect(resumeTokenFromSearch(null)).toBeNull();
    expect(resumeTokenFromSearch(undefined)).toBeNull();
  });
});

describe("withoutResumeParam", () => {
  test("the address without the token, every other parameter and the fragment kept", () => {
    expect(
      withoutResumeParam("/es/reserva", `?cupon=X&resume=${TOKEN}&a=1`, "#top"),
    ).toBe("/es/reserva?cupon=X&a=1#top");
    expect(withoutResumeParam("/booking", `?resume=${TOKEN}`)).toBe("/booking");
    expect(withoutResumeParam("/booking", "")).toBe("/booking");
  });
});
