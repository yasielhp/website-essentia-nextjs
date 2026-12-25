import {
  afterAll,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";

/**
 * What `app/actions/consent.ts` asks of the PRIVATE `consents` bucket, run for
 * real with the admin client replaced (a fake database and a fake storage
 * that record every call). It pins the mapping to Supabase Storage: the file
 * goes in with its type and without `upsert`, a cleanup removes an ARRAY of
 * paths, the signature is read back with a download (never a public address),
 * and nothing here builds a URL.
 *
 * It does not prove the bucket is private, nor what the service-role key may
 * do to it: there is no Storage server here.
 */

type Row = Record<string, unknown>;
type Download = { data: Blob | null; error: { message: string } | null };

type UploadFn = (
  path: string,
  body: Blob,
  options?: { contentType?: string; upsert?: boolean },
) => Promise<{ error: { message: string } | null }>;
type RemoveFn = (paths: unknown) => Promise<{ data: unknown[]; error: null }>;
type DownloadFn = (path: string) => Promise<Download>;

const upload = mock<UploadFn>(async () => ({ error: null }));
const remove = mock<RemoveFn>(async () => ({ data: [], error: null }));
const download = mock<DownloadFn>(async () => ({ data: null, error: null }));
const buckets: string[] = [];
const writes: { table: string; patch: unknown }[] = [];

let consentRow: Row | null = null;
let writeAnswer: { data: unknown; error: unknown } = {
  data: [{ id: "consent-1" }],
  error: null,
};

/** A query builder that answers by what was asked, and records writes. */
function builder(table: string): unknown {
  let patch: unknown;
  let wrote = false;
  let by: string | null = null;
  const self: Record<string, unknown> = {};
  const chain = (name: string) => {
    self[name] = (...args: unknown[]) => {
      if (name === "update") {
        wrote = true;
        patch = args[0];
        writes.push({ table, patch });
      }
      if (name === "eq" && by === null) by = String(args[0]);
      return self;
    };
  };
  for (const name of ["select", "update", "eq", "is", "not"]) chain(name);
  self.maybeSingle = async () => ({
    data:
      by === "token"
        ? { id: "consent-1", contact_id: "contact-1" }
        : consentRow,
    error: null,
  });
  self.then = (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) =>
    Promise.resolve(wrote ? writeAnswer : { data: [], error: null }).then(
      ok,
      bad,
    );
  return self;
}

const fakeAdmin = {
  database: { from: (table: string) => builder(table) },
  storage: {
    from: (bucket: string) => {
      buckets.push(bucket);
      return { upload, remove, download };
    },
  },
};

// A COPY of each real module's exports, taken before they are replaced: the
// namespace object itself follows the replacement, and putting it back would
// put the fake back. `mock.module` is process-wide.
const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
  guard: { ...(await import("@/lib/auth-guard")) },
};
mock.module("@/lib/insforge-admin", () => ({
  ...real.admin,
  getAdminClient: () => fakeAdmin,
}));
mock.module("@/lib/auth-guard", () => ({
  ...real.guard,
  requireRole: async () => ({ role: "admin" }),
}));
afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("@/lib/auth-guard", () => real.guard);
});

const CONTACT = "00000000-0000-4000-8000-0000000000c1";
const { submitConsent, fetchContactConsent } =
  await import("@/actions/consent");
const { REQUIRED_IDS } = await import("@/lib/consent/fields");

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from("signature-bytes"),
]);
const TOKEN = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";

function input(over: Record<string, unknown> = {}) {
  return {
    data: Object.fromEntries(REQUIRED_IDS.map((id) => [id, false])),
    treatmentAccepted: true,
    healthDataConsent: true,
    imageConsent: false,
    signedName: "Ana Pérez",
    signaturePng: `data:image/png;base64,${PNG.toString("base64")}`,
    ...over,
  };
}

const unsigned: Row = {
  id: "consent-1",
  signed_at: null,
  signed_name: null,
  data: null,
  image_consent: false,
  health_data_consent: false,
  signature_path: null,
  filled_by_role: null,
  version: 1,
  history: [],
};

beforeEach(() => {
  upload.mockClear();
  remove.mockClear();
  download.mockClear();
  upload.mockImplementation(async () => ({ error: null }));
  download.mockImplementation(async () => ({ data: null, error: null }));
  buckets.length = 0;
  writes.length = 0;
  consentRow = { ...unsigned };
  writeAnswer = { data: [{ id: "consent-1" }], error: null };
});

describe("signing: the signature goes into the private bucket", () => {
  test("is uploaded to `consents` under the contact's folder, typed, and never overwriting", async () => {
    const result = await submitConsent(TOKEN, input());
    expect(result).toEqual({ error: null });

    expect(buckets).toEqual(["consents"]);
    expect(upload).toHaveBeenCalledTimes(1);
    const [path, body, options] = upload.mock.calls[0];
    expect(path).toMatch(/^contact-1\/\d+\.png$/);
    expect(body.type).toBe("image/png");
    expect(Buffer.from(await body.arrayBuffer()).equals(PNG)).toBe(true);
    expect(options).toEqual({ contentType: "image/png", upsert: false });

    // The row is sealed with that very path, and nothing is cleaned up.
    expect(writes).toHaveLength(1);
    expect((writes[0].patch as Row).signature_path).toBe(path);
    expect(remove).not.toHaveBeenCalled();
  });

  test("a refused upload ends the signing before anything is written", async () => {
    const error = spyOn(console, "error").mockImplementation(() => {});
    upload.mockImplementation(async () => ({
      error: { message: "Bucket not found" },
    }));
    expect(await submitConsent(TOKEN, input())).toEqual({ error: "generic" });
    expect(writes).toHaveLength(0);
    expect(remove).not.toHaveBeenCalled();
    error.mockRestore();
  });

  test("losing the race to sign removes the orphan file, as a LIST of paths", async () => {
    writeAnswer = { data: [], error: null };
    expect(await submitConsent(TOKEN, input())).toEqual({
      error: "alreadySigned",
    });
    const uploadedPath = upload.mock.calls[0][0];
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove.mock.calls[0][0]).toEqual([uploadedPath]);
    expect(buckets).toEqual(["consents", "consents"]);
  });

  test("a failed write removes the orphan file too", async () => {
    writeAnswer = { data: null, error: { message: "boom" } };
    expect(await submitConsent(TOKEN, input())).toEqual({ error: "generic" });
    expect(remove.mock.calls[0][0]).toEqual([upload.mock.calls[0][0]]);
  });

  test("already signed: nothing is uploaded", async () => {
    consentRow = { ...unsigned, signed_at: "2026-11-01T10:00:00.000Z" };
    expect(await submitConsent(TOKEN, input())).toEqual({
      error: "alreadySigned",
    });
    expect(upload).not.toHaveBeenCalled();
    expect(buckets).toEqual([]);
  });

  test("a signature that is not a PNG never reaches the bucket", async () => {
    const result = await submitConsent(
      TOKEN,
      input({
        signaturePng: `data:image/png;base64,${Buffer.from("not a png at all").toString("base64")}`,
      }),
    );
    expect(result).toEqual({ error: "invalid" });
    expect(upload).not.toHaveBeenCalled();
  });
});

describe("reading the signature back: a download with the service key, never an address", () => {
  const signed: Row = {
    ...unsigned,
    signed_at: "2026-11-01T10:00:00.000Z",
    signed_name: "Ana Pérez",
    data: { surgery: false },
    signature_path: "contact-1/1730455200000.png",
    filled_by_role: "client",
  };

  test("downloads the stored path from `consents` and hands it over inline", async () => {
    consentRow = signed;
    download.mockImplementation(async () => ({
      data: new Blob([PNG], { type: "image/png" }),
      error: null,
    }));
    const consent = await fetchContactConsent("token", CONTACT);
    expect(buckets).toEqual(["consents"]);
    expect(download).toHaveBeenCalledTimes(1);
    expect(download.mock.calls[0][0]).toBe("contact-1/1730455200000.png");
    expect(consent?.signatureDataUrl).toBe(
      `data:image/png;base64,${PNG.toString("base64")}`,
    );
    // No link to the file exists anywhere in what comes back.
    expect(JSON.stringify(consent)).not.toContain("/storage/v1/");
  });

  test("a download that fails shows no signature, and says why in the log", async () => {
    const error = spyOn(console, "error").mockImplementation(() => {});
    consentRow = signed;
    download.mockImplementation(async () => ({
      data: null,
      error: { message: "Object not found" },
    }));
    const consent = await fetchContactConsent("token", CONTACT);
    expect(consent?.signedName).toBe("Ana Pérez");
    expect(consent?.signatureDataUrl).toBeNull();
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });

  test("the contact's file does not read the bucket at all", async () => {
    consentRow = signed;
    const consent = await fetchContactConsent("token", CONTACT, {
      withSignature: false,
    });
    expect(consent?.signatureDataUrl).toBeNull();
    expect(download).not.toHaveBeenCalled();
    expect(buckets).toEqual([]);
  });

  test("a consent that is not signed has no file to read", async () => {
    consentRow = {
      ...unsigned,
      signed_at: null,
      data: { surgery: true },
      signature_path: null,
    };
    const consent = await fetchContactConsent("token", CONTACT);
    expect(consent?.signatureDataUrl).toBeNull();
    expect(download).not.toHaveBeenCalled();
  });
});
