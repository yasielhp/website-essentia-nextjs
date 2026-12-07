import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import { adminHarness } from "./admin-harness";
import { fakeInboxDb, uuid, type Row } from "./fake-inbox-db";

/**
 * The conversation of a contact (the link on her page), run for real through
 * its door with the session check and the database replaced: only an
 * administrator reads it, and it is the one with the latest message, or none.
 */

const harness = adminHarness();
const { state } = harness;
let context: typeof import("./contact-conversation");
let quiet: ReturnType<typeof spyOn> | undefined;

const NOW = new Date("2026-12-07T10:00:00.000Z");
const clock = () => NOW;
const HOUR = 3_600_000;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const C = uuid(101);
const CONTACT = uuid(301);
const PHONE = "+34600112233";

type Tables = { whatsapp_conversations: Row[]; whatsapp_messages: Row[] };
let log: ReturnType<typeof fakeInboxDb>["log"];

const conversation = (over: Row = {}): Row => ({
  id: C,
  phone: PHONE,
  contact_id: CONTACT,
  last_message_at: ago(HOUR),
  ...over,
});

function load(
  data: Partial<Tables> = {},
  options: Parameters<typeof fakeInboxDb>[1] = {},
) {
  const tables: Tables = {
    whatsapp_conversations: [conversation()],
    whatsapp_messages: [],
    ...data,
  };
  const made = fakeInboxDb(tables, { now: clock, ...options });
  log = made.log;
  state.database = made.db;
}

beforeAll(async () => {
  await harness.install();
  context = await import("./contact-conversation");
});
afterAll(() => harness.restore());
beforeEach(() => {
  harness.reset();
  quiet?.mockRestore();
  quiet = spyOn(console, "error").mockImplementation(() => {});
  load();
});

describe("who may read", () => {
  test("only an administrator, and nothing is read for anybody else", async () => {
    for (const role of ["staff", "partner", "client", null]) {
      harness.reset();
      state.role = role;
      expect(
        await context.findConversationOfContact("token", CONTACT, { clock }),
      ).toEqual({ ok: false, error: "forbidden" });
    }
    expect(await context.findConversationOfContact(null, CONTACT)).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(log).toHaveLength(0);
    expect(state.clientMade).toBe(false);
  });
});

describe("the conversation of a contact", () => {
  test("the one she has, or none", async () => {
    expect(
      await context.findConversationOfContact("token", CONTACT, { clock }),
    ).toEqual({ ok: true, conversationId: C });
    expect(
      await context.findConversationOfContact("token", uuid(399), { clock }),
    ).toEqual({ ok: true, conversationId: null });
  });

  test("the one with the latest message when a number was re-linked", async () => {
    load({
      whatsapp_conversations: [
        conversation({ id: uuid(110), last_message_at: ago(100 * HOUR) }),
        conversation({ id: uuid(111), last_message_at: ago(2 * HOUR) }),
        conversation({ id: uuid(112), last_message_at: null }),
      ],
    });
    expect(
      await context.findConversationOfContact("token", CONTACT, { clock }),
    ).toEqual({ ok: true, conversationId: uuid(111) });
  });

  test("an id that is no id is `invalid`, and a database that fails is `failed`", async () => {
    expect(
      await context.findConversationOfContact("token", "nope", { clock }),
    ).toEqual({ ok: false, error: "invalid" });
    load({}, { fail: () => true });
    expect(
      await context.findConversationOfContact("token", CONTACT, { clock }),
    ).toEqual({ ok: false, error: "failed" });
  });
});
