import { afterAll, describe, expect, test } from "bun:test";
import { getAppUrl, getCampaignUrl } from "./env";

const saved = {
  app: process.env.NEXT_PUBLIC_APP_URL,
  vercel: process.env.VERCEL_URL,
};
const put = (name: "NEXT_PUBLIC_APP_URL" | "VERCEL_URL", value?: string) => {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
};
afterAll(() => {
  put("NEXT_PUBLIC_APP_URL", saved.app);
  put("VERCEL_URL", saved.vercel);
});

const LIVE = "https://www.essentiawellnessclub.com";
const from = (app?: string, vercel?: string) => {
  put("NEXT_PUBLIC_APP_URL", app);
  put("VERCEL_URL", vercel);
  return getCampaignUrl();
};

describe("the origin of a campaign's links", () => {
  test("is the live site's wherever nobody else could open the deployment's own", () => {
    for (const local of [
      "http://localhost:3000",
      "http://127.0.0.1:3000",
      "http://192.168.1.20:3000",
      "http://[::1]:3000",
      "https://essentia-git-branch.vercel.app",
      "not an address",
    ]) {
      expect(from(local)).toBe(LIVE);
    }
    expect(from(undefined, "essentia-abc.vercel.app")).toBe(LIVE);
    expect(from()).toBe(LIVE);
  });

  test("is the app's own when it is a public one", () => {
    expect(from(LIVE)).toBe(LIVE);
    expect(from("https://app.example.test")).toBe("https://app.example.test");
  });

  test("changes nothing for what is not a campaign", () => {
    put("NEXT_PUBLIC_APP_URL", "http://localhost:3000");
    expect(getAppUrl()).toBe("http://localhost:3000");
  });
});
