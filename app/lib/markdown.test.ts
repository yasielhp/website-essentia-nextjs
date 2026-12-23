import { describe, expect, test } from "bun:test";
import { renderMarkdown } from "./markdown";

/**
 * What the blog's Markdown becomes, pinned: what an article needs comes
 * through, and nothing that runs code does, whatever the source says. Written
 * when `sanitize-html` went from 2.18.1 to 2.18.2 (a security patch), so a
 * future update that changes either side shows here.
 */

describe("the blog's Markdown, rendered and cleaned", () => {
  test("an article's own parts come through", () => {
    const html = renderMarkdown(
      [
        "## Título",
        "",
        "Texto con **negrita**, *cursiva*, ~~tachado~~ y `código`.",
        "",
        "> Una cita.",
        "",
        "- uno",
        "- dos",
        "",
        "1. primero",
        "",
        '[Enlace](https://example.com/a "Título")',
        "",
        "![Foto](https://example.com/a.jpg)",
        "",
        "| A | B |",
        "|---|---|",
        "| 1 | 2 |",
        "",
        "```ts",
        "const a = 1;",
        "```",
        "",
        "---",
      ].join("\n"),
    );
    for (const part of [
      "<h2>Título</h2>",
      "<strong>negrita</strong>",
      "<em>cursiva</em>",
      "<del>tachado</del>",
      "<code>código</code>",
      "<blockquote>",
      "<ul>",
      "<ol>",
      '<a href="https://example.com/a" title="Título">Enlace</a>',
      '<img src="https://example.com/a.jpg" alt="Foto" />',
      "<table>",
      "<th>A</th>",
      "<td>1</td>",
      '<pre><code class="language-ts">const a = 1;',
      "<hr />",
    ]) {
      expect(html).toContain(part);
    }
  });

  test("nothing that runs code comes through", () => {
    const html = renderMarkdown(
      [
        "<script>alert(1)</script>",
        '<img src="x" onerror="alert(1)">',
        '<a href="javascript:alert(1)">a</a>',
        '<a href="data:text/html,<script>alert(1)</script>">b</a>',
        '<a href="//evil.example/">c</a>',
        '<iframe src="https://evil.example/"></iframe>',
        "<style>body{display:none}</style>",
        '<form action="https://evil.example/"><input name="x"></form>',
        '<svg><animate attributeName="href" values="javascript:alert(1)"/></svg>',
        '<svg><set attributeName="xlink:href" to="javascript:alert(1)"/></svg>',
        '<object data="x"></object>',
        '<p style="color:red" class="x" id="y">p</p>',
      ].join("\n\n"),
    );
    for (const banned of [
      "<script",
      "onerror",
      "javascript:",
      "data:",
      "//evil",
      "<iframe",
      "<style",
      "<form",
      "<input",
      "<svg",
      "<animate",
      "<set",
      "<object",
      "style=",
      'class="x"',
      'id="y"',
    ]) {
      expect(html).not.toContain(banned);
    }
    expect(html).toContain("<p>p</p>");
  });

  test("a link that opens a new tab always gets noopener", () => {
    const html = renderMarkdown(
      '<a href="https://example.com/" target="_blank">x</a>',
    );
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('target="_blank"');
  });

  test("nothing in, nothing out", () => {
    expect(renderMarkdown(null)).toBe("");
    expect(renderMarkdown(undefined)).toBe("");
    expect(renderMarkdown("")).toBe("");
  });
});
