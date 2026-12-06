import { cleanLine } from "@/lib/whatsapp/inbox/plain-text";

/**
 * What a person types in the search box of the inbox, made into what the
 * database is asked.
 *
 * PURE. The text comes from the browser and goes into a filter, so it is
 * never passed on as it is: it is reduced to letters, digits and the few
 * marks a name or a number has, split into words, and each word is turned into
 * a pattern THIS file writes (never the person's own). A `%`, an `_`, a
 * backslash, a comma or a parenthesis is a separator here, so none of them can
 * be a wildcard or filter syntax downstream.
 *
 * Names are matched with an accent-blind regular expression (`regexIMatch`, the
 * database's `~*`): «perez» finds «Pérez» and «maria» finds «María». `ilike`
 * cannot do that without an extension the server does not have, and a Spanish
 * centre's clients have accents in half their names.
 */

/** The words of a search, at most this many. */
const MAX_TERMS = 3;
/** A word shorter than this matches too much to be a search. */
const MIN_TERM = 2;
/** Digits of a number needed before the number is searched. */
const MIN_DIGITS = 3;

export type Search = {
  /** The words, accent-folded and lower case. */
  terms: string[];
  /** Their regular expressions, in the same order, accent-blind. */
  patterns: string[];
  /** One regular expression for the words together, in order, separated by blanks. */
  phrase: string;
  /** The digits typed, for a number; empty when there are too few. */
  digits: string;
};

/** The vowels (and n) of a Spanish name as the set of letters that print them. */
const CLASSES: Record<string, string> = {
  a: "aáàäâã",
  e: "eéèëê",
  i: "iíìïî",
  o: "oóòöôõ",
  u: "uúùüû",
  n: "nñ",
  c: "cç",
};

/** `word` as a regular expression that ignores accents; every other character is literal. */
export function accentPattern(word: string): string {
  let out = "";
  for (const char of word) {
    const klass = CLASSES[char];
    if (klass) out += `[${klass}]`;
    else if (/^[\p{L}\p{N}]$/u.test(char)) out += char;
    else out += `\\${char}`;
  }
  return out;
}

/** Lower case, without accents. */
function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .normalize("NFC")
    .toLowerCase();
}

/**
 * The search a text stands for, or null when it holds nothing worth searching:
 * no word of two letters and fewer than three digits.
 */
export function parseSearch(text: unknown): Search | null {
  const line = cleanLine(text, 80);
  if (!line) return null;
  // Letters, digits and the little punctuation a name or a number has.
  const kept = fold(line)
    .replace(/[^\p{L}\p{N}+\- .']/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const digits = kept.replace(/\D/g, "");
  const terms = kept
    .split(" ")
    // A word of only marks (`+`, `-`) is not a name.
    .map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
    // A word needs two characters and a letter: a number is searched as digits.
    .filter((word) => word.length >= MIN_TERM && /\p{L}/u.test(word))
    .slice(0, MAX_TERMS);
  const searchDigits = digits.length >= MIN_DIGITS ? digits : "";
  if (terms.length === 0 && searchDigits === "") return null;
  const patterns = terms.map(accentPattern);
  return {
    terms,
    patterns,
    phrase: patterns.join("\\s+"),
    digits: searchDigits,
  };
}
