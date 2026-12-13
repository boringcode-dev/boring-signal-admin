import { describe, expect, it } from "vitest";

import { parseAiSummaryMarkdown } from "../app/lib/ai-summary";

describe("parseAiSummaryMarkdown", () => {
  it("parses the TL;DR line and bullets into blocks", () => {
    expect(
      parseAiSummaryMarkdown("A short takeaway.\n\n- First\n- Second"),
    ).toEqual([
      { type: "paragraph", text: "A short takeaway." },
      { type: "bullets", items: ["First", "Second"] },
    ]);
  });

  it("accepts CRLF line endings and *, +, and - bullet markers", () => {
    expect(
      parseAiSummaryMarkdown("Line one\r\n* alpha\r\n+ beta\r\n- gamma"),
    ).toEqual([
      { type: "paragraph", text: "Line one" },
      { type: "bullets", items: ["alpha", "beta", "gamma"] },
    ]);
  });

  it("strips **bold**, __bold__, *em*, and _em_ but leaves snake_case", () => {
    expect(
      parseAiSummaryMarkdown(
        "**Bold** and __also bold__ and *star* and _em_ keep item_summaries_data",
      ),
    ).toEqual([
      {
        type: "paragraph",
        text: "Bold and also bold and star and em keep item_summaries_data",
      },
    ]);
  });

  it("keeps HTML and markdown links as plain text", () => {
    const input =
      "<script>alert(1)</script> see [docs](https://example.com/path_a)";
    expect(parseAiSummaryMarkdown(input)).toEqual([
      { type: "paragraph", text: input },
    ]);
  });

  it("returns no blocks for empty or whitespace-only input", () => {
    expect(parseAiSummaryMarkdown("")).toEqual([]);
    expect(parseAiSummaryMarkdown("  \n\t\n")).toEqual([]);
  });
});
