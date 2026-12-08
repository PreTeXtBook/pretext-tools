import { describe, it, expect } from "vitest";
import { getMarkdownCompletions } from "./get-completions";
import type { CompletionItem } from "vscode-languageserver-types";

/** Run completions at the "|" marker in a fixture. */
function complete(fixture: string): CompletionItem[] {
  const offset = fixture.indexOf("|");
  if (offset === -1) throw new Error("fixture needs a | cursor marker");
  return getMarkdownCompletions({ text: fixture.replace("|", ""), offset });
}

const labels = (items: CompletionItem[]) => items.map((i) => i.label);
const byLabel = (items: CompletionItem[], label: string) =>
  items.find((i) => i.label === label);

describe("container directive completions", () => {
  it("offers container directives after `:::`", () => {
    expect(labels(complete(":::theo|"))).toContain("theorem");
  });

  it("expands to a full :::name … ::: skeleton", () => {
    const item = byLabel(complete(":::theo|"), "theorem");
    expect(item?.textEdit?.newText).toBe("theorem\n\t$0\n:::");
  });

  it("gives :::table a title placeholder and a pipe-table body", () => {
    const item = byLabel(complete(":::tab|"), "table");
    expect(item?.textEdit?.newText).toBe(
      "table[${1:Title}]\n| ${2:Header} | ${3:Header} |\n| --- | --- |\n| $4 | $0 |\n:::",
    );
  });

  it("gives :::dl a width and a definition list to fill in", () => {
    const item = byLabel(complete(":::d|"), "dl");
    expect(item?.textEdit?.newText).toBe(
      "dl{width=${1|narrow,medium,wide|}}\n${2:Term}\n: ${3:Description}\n\n${4:Term}\n: $0\n:::",
    );
  });

  it("seeds a nested :::task for task-bearing directives", () => {
    const item = byLabel(complete(":::exerc|"), "exercise");
    expect(item?.textEdit?.newText).toContain(":::task");
  });

  it("boosts child directives of the enclosing container", () => {
    const items = complete(":::theorem\ntext\n:::pro|\n:::\n");
    const proof = byLabel(items, "proof");
    expect(proof?.sortText?.startsWith("0")).toBe(true);
  });

  it("filters by the typed prefix", () => {
    const items = complete(":::lem|");
    expect(labels(items)).toContain("lemma");
    expect(labels(items)).not.toContain("theorem");
  });
});

describe("python-style directive completions", () => {
  it("completes a bare line-start word into a `Name:` marker", () => {
    const item = byLabel(complete("Theo|"), "theorem:");
    expect(item?.textEdit?.newText).toBe("theorem:\n\t$0");
  });

  it("is case-insensitive and offers indented directives", () => {
    expect(labels(complete("exerc|"))).toContain("exercise:");
    const item = byLabel(complete("exerc|"), "exercise:");
    expect(item?.textEdit?.newText).toContain("task:");
  });

  it("boosts child directives inside a python-style parent body", () => {
    const items = complete("Theorem:\n    Statement.\n\n    Proo|\n");
    const proof = byLabel(items, "proof:");
    expect(proof?.sortText?.startsWith("0")).toBe(true);
  });

  it("stays quiet for prose that is not a directive prefix", () => {
    // "Let" prefixes no directive name, so no popup appears mid-sentence.
    expect(complete("Let|")).toEqual([]);
  });
});

describe("leaf directive completions", () => {
  it("offers include directives after `::`", () => {
    const items = complete("::sec|");
    const section = byLabel(items, "section");
    expect(section?.textEdit?.newText).toBe('section{ref="$1"}');
  });

  it("does not offer container directives after only `::`", () => {
    // `proof` is a container directive; it must not appear in leaf context.
    expect(labels(complete("::pro|"))).not.toContain("proof");
  });

  it("offers the full plus include vocabulary shared with \\plus", () => {
    const names = labels(complete("::|"));
    expect(names).toContain("appendix");
    expect(names).toContain("worksheet");
    expect(names).toContain("latex-image");
    expect(names).toContain("sageplot");
  });

  it("sorts divisions ahead of assets", () => {
    const items = complete("::|");
    expect(byLabel(items, "chapter")?.sortText?.startsWith("0")).toBe(true);
    expect(byLabel(items, "image")?.sortText?.startsWith("1")).toBe(true);
  });
});

describe("math completions", () => {
  it("switches to KaTeX macros inside math mode", () => {
    const items = complete("$ x = \\fra| $");
    expect(labels(items)).toContain("frac");
    // Directive names must not leak into math completions.
    expect(labels(items)).not.toContain("theorem");
  });
});

describe("cross-reference completions", () => {
  it("completes `](#…` against harvested ids", () => {
    const items = complete(":::theorem{#thm:main}\nHi\n:::\n\nSee [it](#thm|");
    expect(labels(items)).toContain("thm:main");
  });

  it("completes an empty `[](#…` link, and ids on headings", () => {
    const items = complete("## Intro {#sec:intro}\n\nSee [](#sec|");
    expect(labels(items)).toContain("sec:intro");
  });
});

describe("suppression", () => {
  it("suppresses completions inside fenced code", () => {
    expect(complete("```\n:::theo|\n```\n")).toEqual([]);
  });

  it("suppresses completions inside HTML comments", () => {
    expect(complete("<!-- :::theo| -->")).toEqual([]);
  });

  it("suppresses completions inside frontmatter", () => {
    expect(complete("---\ndivi|\n---\n")).toEqual([]);
  });
});
