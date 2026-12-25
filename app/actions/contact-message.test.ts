import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import { contact } from "@/constants/contact";

/** The contact form: what it sends, to whom, and what it says when it cannot. */

type Mail = { to: string; replyTo?: string; html: string };
let sent: Mail[] = [];
let admin: string | null = null;
let refuses = false;
const real = { ...(await import("@/emails/send")) };
let send: typeof import("./contact-message").sendContactMessage;

beforeAll(async () => {
  mock.module("@/emails/send", () => ({
    ...real,
    getAdminEmail: async () => admin,
    sendEmail: async (mail: Mail) => {
      sent.push(mail);
      return { error: refuses ? { message: "no" } : null };
    },
  }));
  ({ sendContactMessage: send } = await import("./contact-message"));
});

afterAll(() => {
  mock.module("@/emails/send", () => real);
});

beforeEach(() => {
  sent = [];
  admin = "office@example.test";
  refuses = false;
});

const message = {
  firstName: "Ana",
  lastName: "García",
  email: "ana@example.test",
  interest: "wellness",
  message: "<script>x</script> Quiero información",
};

describe("sendContactMessage", () => {
  test("goes to the office, to be answered to the visitor, with her words as text", async () => {
    expect(await send(message)).toEqual({ ok: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      to: "office@example.test",
      replyTo: "ana@example.test",
    });
    expect(sent[0]!.html).not.toContain("<script>x");
  });

  test("with no administrator on file it goes to the published inbox", async () => {
    admin = null;
    await send(message);
    expect(sent[0]!.to).toBe(contact.email);
  });

  test("what is not a message sends nothing", async () => {
    for (const bad of [null, {}, { ...message, email: "no" }]) {
      expect(await send(bad)).toEqual({ ok: false, error: "invalid" });
    }
    expect(sent).toEqual([]);
  });

  test("a mail that does not leave is not reported as sent", async () => {
    refuses = true;
    expect(await send(message)).toEqual({ ok: false, error: "delivery" });
  });
});
