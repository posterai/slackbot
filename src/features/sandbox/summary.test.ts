import { describe, expect, it } from "vitest";
import { summarizePr } from "./summary";

const body = `<!-- template -->
Intro above the heading is ignored.

## Summary

Site editor **redesign** plus [chat](https://x.test) improvements.

### Editor
- **One sidebar.** It has \`Agent\` and Edit tabs. More detail here.
  - nested detail
- **Every toast in the app** now stays inside the main area
  beside the sidebar. Second sentence.
- Third editor point.

### Chat
- Thoughts stream as they come and the model is warmed up. Extra.

| a | b |
|---|---|

## Test plan
- [x] vitest

🤖 Generated with [Claude Code](https://claude.com/claude-code)`;

describe("summarizePr", () => {
  it("takes the opening paragraph and bullets from every section, as plain text", () => {
    expect(summarizePr(body)).toEqual({
      intro: "Site editor redesign plus chat improvements.",
      highlights: [
        "One sidebar. It has Agent and Edit tabs.",
        "Every toast in the app now stays inside the main area beside the sidebar.",
        "Third editor point.",
        "Thoughts stream as they come and the model is warmed up.",
      ],
    });
  });

  it("covers every section before taking more from one", () => {
    const section = (n: string) =>
      `### ${n}\n${[1, 2, 3, 4].map((i) => `- Point ${i} of section ${n}, which is long enough.`).join("\n")}`;
    const { highlights } = summarizePr(`${section("A")}\n${section("B")}`);
    expect(highlights.map((h) => h.slice(0, 20))).toEqual([
      "Point 1 of section A",
      "Point 2 of section A",
      "Point 3 of section A",
      "Point 1 of section B",
      "Point 2 of section B",
    ]);
  });

  it("clips long text and copes with no description", () => {
    const { intro } = summarizePr("x".repeat(900));
    expect(intro).toHaveLength(300);
    expect(summarizePr(null)).toEqual({ highlights: [] });
    expect(summarizePr("")).toEqual({ highlights: [] });
  });
});
