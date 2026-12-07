import { describe, expect, test } from "bun:test";
import {
  NAMES_SHOWN,
  staffInboxUnansweredEmail,
  staffInboxUnansweredSubject,
} from "./staff-inbox-unanswered";

/**
 * The office's email about clients waiting for an answer on WhatsApp: counts,
 * names and a link, and NEVER what they wrote. Every name comes from outside,
 * so every one is escaped.
 */

const base = {
  total: 2,
  waiting: [
    { name: "Ana Pérez", since: "6 dic, 22:40" },
    { name: "+34 600 11 22 33", since: "7 dic, 08:05" },
  ],
  minutes: 15,
  panelUrl: "https://app.example.test/dashboard/whatsapp",
};

describe("the email", () => {
  test("in Spanish: how many, who, since when, and the way to the inbox", () => {
    const html = staffInboxUnansweredEmail({ ...base, locale: "es" });
    expect(html).toContain("2 conversaciones de WhatsApp esperan respuesta");
    expect(html).toContain("más de 15 minutos");
    expect(html).toContain("Ana Pérez");
    expect(html).toContain("desde 6 dic, 22:40");
    expect(html).toContain("+34 600 11 22 33");
    expect(html).toContain(
      'href="https://app.example.test/dashboard/whatsapp"',
    );
    expect(html).toContain("Abrir la bandeja");
    expect(html).toContain('lang="es"');
  });

  test("in English too", () => {
    const html = staffInboxUnansweredEmail({ ...base, locale: "en" });
    expect(html).toContain(
      "2 WhatsApp conversations are waiting for an answer",
    );
    expect(html).toContain("since 6 dic, 22:40");
    expect(html).toContain("Open the inbox");
    expect(html).toContain('lang="en"');
  });

  test("one conversation is said in the singular", () => {
    const html = staffInboxUnansweredEmail({
      ...base,
      total: 1,
      waiting: [base.waiting[0]!],
    });
    expect(html).toContain("Una conversación de WhatsApp espera respuesta");
    expect(html).toContain("Hay una conversación de WhatsApp sin responder.");
  });

  test("says it does not include what they wrote, and has no input to carry it", () => {
    const html = staffInboxUnansweredEmail(base);
    expect(html).toContain("no incluye lo que han escrito");
    // What the function takes: counts, names, times, a link. Nothing else.
    expect(staffInboxUnansweredEmail.length).toBe(1);
  });
});

describe("names come from strangers", () => {
  const hostile = [
    `<script>alert(1)</script>`,
    `<img src=x onerror="alert(1)">`,
    `"><svg onload=alert(1)>`,
    `Ana & <b>Luis</b>`,
  ];

  test("each one is escaped: never an element, never a way out of an attribute", () => {
    for (const name of hostile) {
      const html = staffInboxUnansweredEmail({
        ...base,
        total: 1,
        waiting: [{ name, since: "hoy" }],
      });
      expect(html).not.toContain("<script");
      expect(html).not.toContain("<img src=x");
      expect(html).not.toContain("<svg");
      expect(html).not.toContain("<b>Luis");
      expect(html).toContain("&lt;");
    }
  });

  test("the link cannot be broken out of either", () => {
    const html = staffInboxUnansweredEmail({
      ...base,
      panelUrl: `https://x.test/"><script>alert(1)</script>`,
    });
    expect(html).not.toContain("<script");
  });

  test("the time and the subject carry no name", () => {
    expect(staffInboxUnansweredSubject(3)).toBe(
      "WhatsApp: 3 conversaciones sin responder",
    );
    expect(staffInboxUnansweredSubject(1)).toBe(
      "WhatsApp: 1 conversación sin responder",
    );
    expect(staffInboxUnansweredSubject(2, "en")).toBe(
      "WhatsApp: 2 unanswered conversations",
    );
    expect(staffInboxUnansweredSubject(1, "en")).toBe(
      "WhatsApp: 1 unanswered conversation",
    );
  });
});

describe("a long run of clients", () => {
  test("lists the first ones and counts the rest", () => {
    const waiting = Array.from({ length: NAMES_SHOWN + 5 }, (_, i) => ({
      name: `Cliente ${i + 1}`,
      since: "hoy",
    }));
    const html = staffInboxUnansweredEmail({ ...base, total: 40, waiting });
    expect(html).toContain("Cliente 1<");
    expect(html).toContain(`Cliente ${NAMES_SHOWN}<`);
    expect(html).not.toContain(`Cliente ${NAMES_SHOWN + 1}<`);
    // 40 wait; ten are named; thirty are counted.
    expect(html).toContain("y 30 más");
    expect(html).toContain("40 conversaciones de WhatsApp");
  });

  test("nobody left over, nothing to count", () => {
    expect(staffInboxUnansweredEmail(base)).not.toContain(" más<");
  });
});
