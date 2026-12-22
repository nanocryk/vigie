import { describe, expect, it } from "vitest";

import { splitFrontMatter } from "@/frontMatter";

const pairs = (text: string) =>
  splitFrontMatter(text)?.entries.map(({ name, value }) => [name, value]);

describe("splitFrontMatter", () => {
  it("splits the entries from the text after them", () => {
    expect(splitFrontMatter("---\nname: a\ndescription: see: b\n---\n\n# Title\n")).toEqual({
      entries: [
        { name: "name", value: "a" },
        { name: "description", value: "see: b" },
      ],
      body: "\n# Title\n",
    });
  });

  it("keeps nested lines and lists as written", () => {
    const text = [
      "---",
      "metadata:",
      "  type: user",
      "  other: b",
      "tags:",
      "- one",
      "- two",
      "summary: >",
      "  first",
      "",
      "  second",
      "empty:",
      "---",
    ].join("\n");
    expect(pairs(text)).toEqual([
      ["metadata", "  type: user\n  other: b"],
      ["tags", "- one\n- two"],
      ["summary", ">\n  first\n\n  second"],
      ["empty", ""],
    ]);
  });

  it("reads Windows line ends and a byte order mark", () => {
    expect(splitFrontMatter("\uFEFF---\r\nname: a\r\n---\r\ntext\r\n")).toEqual({
      entries: [{ name: "name", value: "a" }],
      body: "text\r\n",
    });
  });

  it("is null without a block opening the file", () => {
    expect(splitFrontMatter("# Title\n\n---\nname: a\n---\n")).toBeNull();
    expect(splitFrontMatter("\n---\nname: a\n---\n")).toBeNull();
    expect(splitFrontMatter("---\nname: a\n")).toBeNull();
    expect(splitFrontMatter("----\nname: a\n---\n")).toBeNull();
  });

  it("is null when a line belongs to no entry", () => {
    expect(splitFrontMatter("---\nSome text.\n---\n")).toBeNull();
    expect(splitFrontMatter("---\nname: a\nhttps://example.com\n---\n")).toBeNull();
    expect(splitFrontMatter("---\n- one\n---\n")).toBeNull();
    expect(splitFrontMatter("---\n---\n")).toBeNull();
  });
});
