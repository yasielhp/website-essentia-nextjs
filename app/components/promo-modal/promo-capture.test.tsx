import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { PromoCaptureForm, type CaptureLabels } from "./promo-capture";

/**
 * The form of a capture window, as markup and as source. What matters: the
 * consent is a box that is NOT ticked and is required, the address field is a
 * labelled email input, the administrator's words are text, and what the law
 * wants told where an address is collected is in the fold. What a press DOES is
 * pinned by reading the source, since no browser is here (the door itself is
 * `app/lib/promo/subscribe.test.ts`).
 */

const LABELS: CaptureLabels = {
  emailLabel: "Correo electrónico",
  emailPlaceholder: "Tu correo",
  consentPrefix: "Acepto la",
  privacyLink: "Política de Privacidad",
  privacyHref: "/es/privacy",
  consentSuffix: "y consiento recibir mi código.",
  sending: "Enviando…",
  successTitle: "Revisa tu correo",
  successBody: "Si la dirección es correcta, te enviaremos tu código.",
  done: "Entendido",
  errors: {
    emailRequired: "Introduce tu dirección de correo.",
    emailInvalid: "Introduce una dirección válida.",
    consentRequired: "Debes aceptar la política.",
    rateLimited: "Demasiados intentos.",
    unavailable: "Ya no está disponible.",
    failed: "Algo salió mal.",
  },
  data: {
    toggle: "Información sobre protección de datos",
    controller: "Responsable",
    controllerValue: "Essentia Social Wellness Club",
    purpose: "Finalidad",
    purposeValue: "enviarte tu código",
    legalBasis: "Base jurídica",
    legalBasisValue: "tu consentimiento",
    rights: "Tus derechos",
    rightsValue: "escribe a",
    fullDetails: "Más información en nuestra",
    contactEmail: "hola@example.test",
  },
};

const render = (over: Partial<Parameters<typeof PromoCaptureForm>[0]> = {}) =>
  renderToStaticMarkup(
    <PromoCaptureForm
      buttonText="ACTIVA TU 10 %"
      fineprint="Válido en sesiones individuales. No aplicable a bonos."
      labels={LABELS}
      subscribe={async () => "ok"}
      onSubscribed={() => {}}
      onDone={() => {}}
      buttonClass="btn"
      {...over}
    />,
  );

const source = readFileSync(join(import.meta.dir, "promo-capture.tsx"), "utf8");

describe("the form as it opens", () => {
  const html = render();

  test("the address is a labelled, required email field", () => {
    expect(html).toMatch(
      /<label[^>]*for="[^"]*-email"[^>]*>Correo electrónico<\/label>/,
    );
    const input = /<input[^>]*type="email"[^>]*>/.exec(html)?.[0] ?? "";
    expect(input).toContain('name="email"');
    expect(input).toContain('autoComplete="email"');
    expect(input).toMatch(/\srequired=""/);
    expect(input).toContain('placeholder="Tu correo"');
  });

  test("the consent is a checkbox that is NOT ticked and is required: nothing ticks it for her", () => {
    const box = /<input[^>]*type="checkbox"[^>]*>/.exec(html)?.[0] ?? "";
    expect(box).toContain('name="consent"');
    expect(box).toMatch(/\srequired=""/);
    expect(box).not.toMatch(/\schecked/);
    expect(source).toContain("useState(false)");
    expect(source).not.toMatch(/defaultChecked|checked=\{true\}/);
  });

  test("the box says what the yes is for and links the privacy policy, opening it elsewhere so the form is not lost", () => {
    expect(html).toContain("Acepto la");
    expect(html).toContain("y consiento recibir mi código.");
    const links = html.match(/<a [^>]*href="\/es\/privacy"[^>]*>/g) ?? [];
    // The consent's and the fold's: both open elsewhere and cannot reach back.
    expect(links).toHaveLength(2);
    for (const link of links) {
      expect(link).toContain('target="_blank"');
      expect(link).toContain('rel="noopener noreferrer"');
    }
    expect(html).toContain(">Política de Privacidad</a>");
    // The policy in the visitor's own language, not a fixed English path.
    expect(html).not.toContain('href="/privacy"');
  });

  test("the button is the administrator's label and sends the form; the small print is theirs too, as text", () => {
    expect(html).toMatch(
      /<button[^>]*type="submit"[^>]*>ACTIVA TU 10 %<\/button>/,
    );
    expect(html).toContain(
      "Válido en sesiones individuales. No aplicable a bonos.",
    );
    expect(render({ fineprint: "   " })).not.toContain("Válido en");
    const hostile = render({
      buttonText: "<b>go</b>",
      fineprint: '<img src=x onerror="alert(1)">',
    });
    expect(hostile).not.toContain("<b>go</b>");
    expect(hostile).not.toContain("<img");
    expect(hostile).toContain("&lt;b&gt;go&lt;/b&gt;");
  });

  test("what the law wants told where an address is collected is in the fold: who, what for, on what basis, which rights, and the policy", () => {
    expect(html).toContain("<details");
    for (const word of [
      "Información sobre protección de datos",
      "Responsable",
      "Essentia Social Wellness Club",
      "enviarte tu código",
      "tu consentimiento",
      "mailto:hola@example.test",
    ]) {
      expect(html).toContain(word);
    }
  });

  test("no error is shown before anything is pressed", () => {
    expect(html).not.toContain('role="alert"');
    expect(html).not.toContain("Introduce tu dirección");
    expect(html).not.toContain("Debes aceptar");
  });
});

describe("what a press does", () => {
  test("is judged before it is sent: the form's errors stop it, and a second press while one is on its way is ignored", () => {
    expect(source).toContain("captureFormErrors(email, consent)");
    expect(source).toMatch(/if \(found\.email \|\| found\.consent\) return;/);
    expect(source).toContain("if (working.current) return;");
  });

  test("sends the trimmed address and the box, once, through the door it was handed", () => {
    expect(source).toContain("subscribe(email.trim(), consent)");
    expect(source.match(/subscribe\(/g)).toHaveLength(1);
  });

  test("the door's answer is read through problemOfOutcome: ok gives way to the thanks (and forgets the address), anything else is told and the form stays", () => {
    expect(source).toContain("problemOfOutcome(outcome)");
    expect(source).toMatch(
      /setEmail\(""\);\s*setConsent\(false\);\s*setState\("done"\);\s*onSubscribed\(\);/,
    );
    expect(source).toMatch(/setProblem\(refused\);\s*setState\("idle"\);/);
  });

  test("a door that throws is the generic sentence, never an exception in the page", () => {
    expect(source).toMatch(/catch \{\s*outcome = "failed";\s*\}/);
  });

  test("the thanks is the same for every outcome that was taken, and says what happens IF the address is right", () => {
    expect(source).toContain('state === "done"');
    expect(source).toContain("labels.successTitle");
    expect(source).toContain("labels.successBody");
    expect(source).toContain("onClick={onDone}");
  });

  test("the address is never kept or logged here: no storage, no log", () => {
    const code = source.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(code).not.toMatch(
      /localStorage|sessionStorage|document\.cookie|console\./,
    );
  });
});
