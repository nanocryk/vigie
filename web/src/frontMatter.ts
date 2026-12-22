export interface FrontMatterEntry {
  name: string;
  /** As written; the lines nested under the name keep their indentation. */
  value: string;
}

export interface FrontMatter {
  entries: readonly FrontMatterEntry[];
  /** The text after the closing `---`. */
  body: string;
}

const OPENING = /^\uFEFF?---[ \t]*\r?\n/;
const CLOSING = /^---[ \t]*$/m;
/** A top-level `name: value` line; the value may be empty. */
const ENTRY = /^([^\s#:-][^:]*):(?:[ \t]+(.*))?$/;
/** Continues the entry above: blank, indented, or an item of an unindented list. */
const CONTINUATION = /^(?:\s|-(?:\s|$)|$)/;

/**
 * The metadata block opening a markdown file, between two `---` lines; null
 * when there is none or when some line of it belongs to no `name: value`.
 */
export function splitFrontMatter(text: string): FrontMatter | null {
  const opening = OPENING.exec(text);
  if (opening === null) return null;
  const rest = text.slice(opening[0].length);
  const closing = CLOSING.exec(rest);
  if (closing === null) return null;

  const entries: { name: string; lines: string[] }[] = [];
  for (const line of rest.slice(0, closing.index).split(/\r?\n/)) {
    const entry = ENTRY.exec(line);
    const last = entries.at(-1);
    if (entry !== null) {
      entries.push({ name: (entry[1] ?? "").trim(), lines: [entry[2] ?? ""] });
    } else if (CONTINUATION.test(line) && (last !== undefined || line.trim() === "")) {
      last?.lines.push(line);
    } else {
      return null;
    }
  }
  if (entries.length === 0) return null;
  return {
    entries: entries.map(({ name, lines }) => ({
      name,
      value: lines.join("\n").replace(/^\n+/, "").trimEnd(),
    })),
    body: rest.slice(closing.index + closing[0].length).replace(/^\r?\n/, ""),
  };
}
