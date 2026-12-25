/** The segment tables' columns: each read by its header and by its skeleton. */

export const SEGMENT_COLUMNS = [
  { key: "created", shape: "text" },
  { key: "name", shape: "wide" },
  { key: "conditions", shape: "wide" },
  { key: "people", shape: "number", align: "right" },
] as const;

export const MEMBER_COLUMNS = [
  { key: "name", shape: "wide" },
  { key: "email", shape: "wide" },
  { key: "phone", shape: "text" },
  { key: "language", shape: "number" },
  { key: "newsletter", shape: "text" },
] as const;
