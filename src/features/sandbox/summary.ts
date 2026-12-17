export type PrSummary = {
  /** Opening paragraph. */
  intro?: string;
  /** The start of a few bullets, taken evenly from each section. */
  highlights: string[];
};

const MAX_INTRO = 300;
const MAX_HIGHLIGHTS = 5;
const MAX_HIGHLIGHT = 160;

/** Sections that aren't about the feature; nothing after them is read. */
const STOP_HEADING =
  /\b(test|tests|testing|test plan|qa|verification|screenshots|checklist)\b/i;
const START_HEADING = /^(summary|overview|description|what|why)\b/i;

export const clip = (s: string, max: number) =>
  s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;

/** Markdown → plain text, for one line or paragraph. */
function plain(markdown: string): string {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/\*\*|__|`/g, "")
    .replace(/(^|\s)\*(\S[^*]*)\*/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}

/** The first sentence, plus the second when the first is only a label ("Floating bars."). */
function opening(text: string): string {
  const sentences = text.match(/.+?[.!?](?=\s|$)|.+$/g) ?? [text];
  const first = sentences[0].trim();
  return first.length < 40 && sentences[1]
    ? `${first} ${sentences[1].trim()}`
    : first;
}

/** A short, plain-text summary of a PR description, for people who won't read the PR. */
export function summarizePr(body: string | null | undefined): PrSummary {
  const lines = (body ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/```[\s\S]*?```/g, "")
    .split("\n");

  const headingOf = (line: string) => line.match(/^#{1,6}\s+(.*)$/)?.[1];
  const start = lines.findIndex((l) => START_HEADING.test(headingOf(l) ?? ""));

  const paragraphs: string[] = [];
  const sections: string[][] = [[]];
  let open: { text: string; bullet: boolean } | undefined;
  const flush = () => {
    const text = open && plain(open.text);
    if (open && text) {
      if (open.bullet) sections[sections.length - 1].push(text);
      else paragraphs.push(text);
    }
    open = undefined;
  };

  for (const line of lines.slice(start + 1)) {
    const heading = headingOf(line);
    if (heading !== undefined) {
      flush();
      if (STOP_HEADING.test(heading)) break;
      sections.push([]);
      continue;
    }
    // Blank lines, tables, rules and the generated-by footer.
    if (/^\s*$|^\s*\||^\s*-{3,}\s*$|^🤖/u.test(line)) {
      flush();
      continue;
    }
    const bullet = line.match(/^(\s*)(?:[-*+]|\d+\.)\s+(?:\[[ x]\]\s+)?(.*)$/i);
    if (bullet) {
      flush();
      // Nested bullets are detail; skip them.
      if (bullet[1].length < 2) open = { text: bullet[2], bullet: true };
    } else if (open) {
      open.text += ` ${line.trim()}`;
    } else if (!/^\s/.test(line)) {
      open = { text: line.replace(/^>\s?/, ""), bullet: false };
    }
  }
  flush();

  // One bullet from each section, then a second from each, and so on; shown in PR order.
  const picked = sections
    .flatMap((bullets, section) =>
      bullets.map((text, index) => ({ text, section, index })),
    )
    .sort((a, b) => a.index - b.index || a.section - b.section)
    .slice(0, MAX_HIGHLIGHTS)
    .sort((a, b) => a.section - b.section || a.index - b.index);

  return {
    intro: paragraphs[0] && clip(paragraphs[0], MAX_INTRO),
    highlights: picked.map((p) => clip(opening(p.text), MAX_HIGHLIGHT)),
  };
}
