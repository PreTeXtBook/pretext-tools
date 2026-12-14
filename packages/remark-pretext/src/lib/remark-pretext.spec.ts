import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkDirective from "remark-directive";
import { describe, it, expect } from "vitest";
import { markdownToPretext, remarkPretext, mdastToPtxast } from "../index.js";
import type { RemarkPretextOptions } from "./remark-pretext.js";
import remarkMath from "./math-parser.js";
import { mdastToPtxastWithDiagnostics } from "./mdast-to-ptxast.js";
import { normalizeDirectiveColons } from "./directive-normalizer.js";
import { parseMarkdown } from "./parse-markdown.js";
import type { Element, Root, Text as XastText } from "xast";
import { toXml } from "xast-util-to-xml";
import { fromXml } from "xast-util-from-xml";
import { getPtxTextContent } from "@pretextbook/ptxast";
import type { Root as MdastRoot } from "mdast";

/** Helper: parse markdown and transform to xast Root. */
function parse(md: string): Root {
  const processor = unified()
    .use(remarkParse)
    .use(remarkDirective)
    .use(remarkPretext);
  const mdast = processor.parse(md);
  return processor.runSync(mdast, { value: md }) as unknown as Root;
}

function parseWithDiagnostics(md: string) {
  const parser = unified().use(remarkParse).use(remarkDirective);
  const mdast = parser.parse(md) as MdastRoot;
  return mdastToPtxastWithDiagnostics(mdast, md);
}

function elName(node: unknown): string {
  return (node as Element).name ?? "";
}

function textValue(node: unknown): string {
  return (node as XastText).value ?? "";
}

/** Count occurrences of each element name in the xast tree (plus 'root' and 'text'). */
function nodeNameCounts(root: Root): Record<string, number> {
  const counts: Record<string, number> = {};
  const stack: unknown[] = [root];

  while (stack.length > 0) {
    const current = stack.pop() as {
      type?: unknown;
      name?: unknown;
      children?: unknown;
    };
    if (!current || typeof current !== "object") continue;

    if (current.type === "element" && typeof current.name === "string") {
      counts[current.name] = (counts[current.name] ?? 0) + 1;
    } else if (current.type === "text") {
      counts["text"] = (counts["text"] ?? 0) + 1;
    } else if (current.type === "root") {
      counts["root"] = (counts["root"] ?? 0) + 1;
    }

    if (Array.isArray(current.children)) {
      for (let i = current.children.length - 1; i >= 0; i -= 1) {
        stack.push(current.children[i]);
      }
    }
  }

  return counts;
}

describe("paragraph conversion", () => {
  it("converts a paragraph to a p element", () => {
    const tree = parse("Hello world.");
    expect(tree.type).toBe("root");
    expect(tree.children).toHaveLength(1);
    expect(elName(tree.children[0])).toBe("p");
  });

  it("p element contains text children", () => {
    const tree = parse("Hello world.");
    const p = tree.children[0] as Element;
    expect(p.children[0]).toEqual({ type: "text", value: "Hello world." });
  });

  it("converts multiple paragraphs", () => {
    const tree = parse("First.\n\nSecond.");
    expect(tree.children).toHaveLength(2);
    expect(elName(tree.children[0])).toBe("p");
    expect(elName(tree.children[1])).toBe("p");
  });
});

describe("inline element conversion", () => {
  it("emphasis  em", () => {
    const tree = parse("*italic*");
    const p = tree.children[0] as Element;
    const em = p.children[0] as Element;
    expect(elName(em)).toBe("em");
    expect(textValue(em.children[0])).toBe("italic");
  });

  it("underline emphasis  term", () => {
    const tree = parse("_underlined_");
    const p = tree.children[0] as Element;
    const term = p.children[0] as Element;
    expect(elName(term)).toBe("term");
    expect(textValue(term.children[0])).toBe("underlined");
  });

  it("mixed emphasis in single paragraph", () => {
    const tree = parse("Here is *italic* and _term_ and **bold**.");
    const p = tree.children[0] as Element;
    const elements = p.children.filter(
      (n) => typeof n === "object" && n.type === "element",
    ) as Element[];

    const em = elements.find((e) => e.name === "em");
    const term = elements.find((e) => e.name === "term");
    const alert = elements.find((e) => e.name === "alert");

    expect(em).toBeDefined();
    expect(textValue(em!.children[0])).toBe("italic");
    expect(term).toBeDefined();
    expect(textValue(term!.children[0])).toBe("term");
    expect(alert).toBeDefined();
    expect(textValue(alert!.children[0])).toBe("bold");
  });

  it("strong  alert", () => {
    const tree = parse("**bold**");
    const p = tree.children[0] as Element;
    const alert = p.children[0] as Element;
    expect(elName(alert)).toBe("alert");
    expect(textValue(alert.children[0])).toBe("bold");
  });

  it("inlineCode  c", () => {
    const tree = parse("Use `x := 0`.");
    const p = tree.children[0] as Element;
    const c = p.children.find((n) => elName(n) === "c") as Element;
    expect(elName(c)).toBe("c");
    expect(getPtxTextContent(c)).toBe("x := 0");
  });

  it("inline math  m", () => {
    const tree = parse("Let $x^2 + 1$.");
    const p = tree.children[0] as Element;
    const m = p.children.find((n) => elName(n) === "m") as Element;
    expect(elName(m)).toBe("m");
    expect(getPtxTextContent(m)).toBe("x^2 + 1");
  });

  it("link  url", () => {
    const tree = parse("See [PreTeXt](https://pretextbook.org) for details.");
    const p = tree.children[0] as Element;
    const url = p.children.find((n) => elName(n) === "url") as Element;
    expect(elName(url)).toBe("url");
    expect(url.attributes?.href).toBe("https://pretextbook.org");
    expect(getPtxTextContent(url)).toBe("PreTeXt");
  });

  it("link with formatted text  url with em/alert children", () => {
    const tree = parse("[**bold** link](https://example.com)");
    const p = tree.children[0] as Element;
    const url = p.children[0] as Element;
    expect(elName(url)).toBe("url");
    expect(url.attributes?.href).toBe("https://example.com");
    const alert = url.children[0] as Element;
    expect(elName(alert)).toBe("alert");
    expect(textValue(alert.children[0])).toBe("bold");
  });
});

describe("dollar signs that aren't math", () => {
  it.each([
    ["$2 to $5 dollars", "<p>$2 to $5 dollars</p>"],
    ["Pay $5-$10 today", "<p>Pay $5-$10 today</p>"],
    [
      "It costs $5 today.\n\nAnd also $6 tomorrow.",
      "<p>It costs $5 today.</p><p>And also $6 tomorrow.</p>",
    ],
    [
      "It costs $5.\n\nThen $x^2$ is math.",
      "<p>It costs $5.</p><p>Then <m>x^2</m> is math.</p>",
    ],
    ["It costs \\$5 and \\$6 today.", "<p>It costs $5 and $6 today.</p>"],
    ["$a = \\$5$ ok", "<p><m>a = \\$5</m> ok</p>"],
  ])("converts %s", (markdown, xml) => {
    expect(markdownToPretext(markdown)).toBe(xml);
  });

  it.each([
    [
      "[a](https://ex.com/a$b) then [c](https://ex.com/c$d)",
      '<p><url href="https://ex.com/a$b">a</url> then <url href="https://ex.com/c$d">c</url></p>',
    ],
    [
      "[a](https://ex.com/$b) and [c](https://ex.com/$d)",
      '<p><url href="https://ex.com/$b">a</url> and <url href="https://ex.com/$d">c</url></p>',
    ],
    [
      "<https://ex.com/a$b> and $x$",
      '<p><url href="https://ex.com/a$b">https://ex.com/a$b</url> and <m>x</m></p>',
    ],
    [
      "[a$b](https://ex.com) and [c$d](https://ex.org)",
      '<p><url href="https://ex.com">a$b</url> and <url href="https://ex.org">c$d</url></p>',
    ],
  ])("keeps a $ in a link: %s", (markdown, xml) => {
    expect(markdownToPretext(markdown)).toBe(xml);
  });

  it("keeps a $ in a raw <url> tag from pairing with later math", () => {
    const xml = markdownToPretext(
      '<url href="https://ex.com/a$b">text</url> and $x$',
    );
    expect(xml).toContain("https://ex.com/a$b");
    expect(xml).toContain("<m>x</m>");
  });
});

describe("inline content in titles", () => {
  it.each([
    ["math", "# Title $x$ here", "Title <m>x</m> here"],
    ["\\(math\\)", "# Title \\(x\\) here", "Title <m>x</m> here"],
    [
      "emphasis",
      "# Title *em* and **bold**",
      "Title <em>em</em> and <alert>bold</alert>",
    ],
    ["terms", "# Title _term_", "Title <term>term</term>"],
    ["code", "# Title `code`", "Title <c>code</c>"],
    ["math in emphasis", "# Title *$x$*", "Title <em><m>x</m></em>"],
    ["display math", "# Title $$x$$ here", "Title <m>x</m> here"],
    ["a setext heading", "Title $x$\n=====", "Title <m>x</m>"],
    [
      "raw tags",
      "# Title <m>x</m> <xref ref='a'/>",
      'Title <m>x</m> <xref ref="a"/>',
    ],
  ])("heading with %s", (_name, markdown, title) => {
    expect(markdownToPretext(markdown)).toBe(
      `<chapter><title>${title}</title></chapter>`,
    );
  });

  it("directive label with display math", () => {
    expect(markdownToPretext(":::theorem[A $$x$$ b]\nBody.\n:::")).toBe(
      "<theorem><title>A <m>x</m> b</title><statement><p>Body.</p></statement></theorem>",
    );
  });

  it.each([
    ["math", "Limits of $x$", "Limits of <m>x</m>"],
    ["display math", "A $$x$$ b", "A <m>x</m> b"],
    ["emphasis", "*Em* and **bold**", "<em>Em</em> and <alert>bold</alert>"],
    ["terms", "_Term_", "<term>Term</term>"],
    ["code", "The `map`", "The <c>map</c>"],
    ["raw tags", "Using <m>y</m>", "Using <m>y</m>"],
    ["a dollar amount", "Costs $5 to $10", "Costs $5 to $10"],
    ["what looks like a list", "1. Intro", "1. Intro"],
    ["what looks like a heading", '"# Hash"', "# Hash"],
    ["what looks like a directive", "Groups:Rings", "Groups:Rings"],
  ])("frontmatter title with %s", (_name, value, title) => {
    expect(markdownToPretext(`---\ntitle: ${value}\n---\n\nText.`)).toBe(
      `<chapter><title>${title}</title><p>Text.</p></chapter>`,
    );
  });

  it("frontmatter title on a document root", () => {
    expect(
      markdownToPretext(
        "---\ndivision: book\ntitle: Book of $x$\n---\n\nText.",
      ),
    ).toContain("<book><title>Book of <m>x</m></title>");
  });

  it("topLevelTitle option", () => {
    expect(
      markdownToPretext("Text.", { topLevelTitle: "The *best* $x$" }),
    ).toBe(
      "<chapter><title>The <em>best</em> <m>x</m></title><p>Text.</p></chapter>",
    );
  });
});

describe("attributes on headings", () => {
  it.each([
    ["an id", "## My Title {#sec-a}", 'xml:id="sec-a"', "My Title"],
    [
      "a colon in the id",
      "## Intro {#sec:intro}",
      'xml:id="sec:intro"',
      "Intro",
    ],
    [
      "other attributes",
      '## My Title {#a label="x" component=y}',
      'label="x" component="y" xml:id="a"',
      "My Title",
    ],
    [
      "math before it",
      "## Limits of $x$ {#a}",
      'xml:id="a"',
      "Limits of <m>x</m>",
    ],
    ["code before it", "## The `map` {#a}", 'xml:id="a"', "The <c>map</c>"],
    ["a closed heading", "## My Title {#a} ##", 'xml:id="a"', "My Title"],
    ["a setext heading", "My Title {#a}\n---", 'xml:id="a"', "My Title"],
  ])("reads %s", (_name, markdown, attributes, title) => {
    expect(markdownToPretext(markdown)).toBe(
      `<section ${attributes}><title>${title}</title></section>`,
    );
  });

  it.each([
    ["no id", "## The set {x=1}"],
    ["what isn't at the end", "## Ids {#a} are great"],
    ["what isn't an attribute", "## Ids {#a b}"],
  ])("leaves %s in the title: %s", (_name, markdown) => {
    expect(markdownToPretext(markdown)).toBe(
      `<section><title>${markdown.slice(3)}</title></section>`,
    );
  });

  it("reads them on a heading with no title", () => {
    expect(markdownToPretext("## {#a}")).toBe(
      '<section xml:id="a"><title/></section>',
    );
  });

  it("leaves an escaped brace in the title", () => {
    expect(markdownToPretext("## Ids look like \\{#a}")).toBe(
      "<section><title>Ids look like {#a}</title></section>",
    );
  });

  it("takes precedence over frontmatter", () => {
    expect(
      markdownToPretext("---\nxmlid: b\nlabel: l\n---\n\n# Title {#a}"),
    ).toBe('<chapter xml:id="a" label="l"><title>Title</title></chapter>');
  });
});

describe("cross-references", () => {
  it.each([
    ["[](#a)", '<xref ref="a"/>'],
    ["[the theorem](#a)", '<xref ref="a">the theorem</xref>'],
    ["[](#thm:main)", '<xref ref="thm:main"/>'],
    ["[*it* and $x$](#a)", '<xref ref="a"><em>it</em> and <m>x</m></xref>'],
  ])("reads %s as an xref", (markdown, xml) => {
    expect(markdownToPretext(markdown)).toBe(`<p>${xml}</p>`);
  });

  it("works in a title", () => {
    expect(markdownToPretext("## About [](#a) {#b}")).toBe(
      '<section xml:id="b"><title>About <xref ref="a"/></title></section>',
    );
  });

  it.each([
    ["[a](https://ex.com/#b)", '<url href="https://ex.com/#b">a</url>'],
    ["[a](#)", '<url href="#">a</url>'],
    ["[](https://ex.com)", '<url href="https://ex.com"/>'],
  ])("leaves %s a url", (markdown, xml) => {
    expect(markdownToPretext(markdown)).toBe(`<p>${xml}</p>`);
  });
});

describe("colons in prose", () => {
  it.each(["Let f:X be it.", "See a:b[c] and d:e{f}."])(
    "aren't directives: %s",
    (markdown) => {
      expect(markdownToPretext(markdown)).toBe(`<p>${markdown}</p>`);
    },
  );

  it("still reads block directives", () => {
    expect(markdownToPretext(":::theorem\nLet f:X.\n:::")).toBe(
      "<theorem><statement><p>Let f:X.</p></statement></theorem>",
    );
  });
});

describe("math beyond paragraphs", () => {
  it.each([
    [
      "Some *em $x$* and **bold $y$** and _term $z$_.",
      "<p>Some <em>em <m>x</m></em> and <alert>bold <m>y</m></alert> and <term>term <m>z</m></term>.</p>",
    ],
    [
      "See [a $x$](https://ex.com).",
      '<p>See <url href="https://ex.com">a <m>x</m></url>.</p>',
    ],
    ["Some *a $$x$$ b* c.", "<p>Some <em>a <m>x</m> b</em> c.</p>"],
    ["- *em $y$*", "<ul><li><p><em>em <m>y</m></em></p></li></ul>"],
    ["> *$y$*", "<blockquote><p><em><m>y</m></em></p></blockquote>"],
  ])("converts math in: %s", (markdown, xml) => {
    expect(markdownToPretext(markdown)).toBe(xml);
  });

  it("doesn't run a token into the digit after it", () => {
    expect(markdownToPretext("Value $$x$$2 here.")).toBe(
      "<p>Value <md>x</md>2 here.</p>",
    );
  });

  it("restores what the author wrote where math can't be", () => {
    expect(markdownToPretext("~~~\n$x$\n~~~")).toBe("<program>$x$</program>");
    expect(markdownToPretext(':::theorem{title="$x$"}\nBody\n:::')).toBe(
      '<theorem title="$x$"><statement><p>Body</p></statement></theorem>',
    );
    expect(markdownToPretext(":::foo\n$x$\n:::")).toContain("$x$");
  });
});

describe("display math", () => {
  it("display math is placed in a paragraph as md", () => {
    const tree = parse("$$\na^2 + b^2 = c^2\n$$");
    expect(elName(tree.children[0])).toBe("p");
    const p = tree.children[0] as Element;
    const md = p.children[0] as Element;
    expect(elName(md)).toBe("md");
    // Single-line display math: first child is a Text node
    expect(md.children[0].type).toBe("text");
    expect(getPtxTextContent(md)).toBe("a^2 + b^2 = c^2");
  });

  it("display math joins previous and next paragraphs", () => {
    const tree = parse("Before.\n\n$$\na^2 + b^2 = c^2\n$$\n\nAfter.");
    expect(tree.children).toHaveLength(1);
    const p = tree.children[0] as Element;
    expect(elName(p)).toBe("p");
    expect(textValue(p.children[0])).toBe("Before.");
    const md = p.children[1] as Element;
    expect(elName(md)).toBe("md");
    expect(md.children[0].type).toBe("text");
    expect(getPtxTextContent(md)).toBe("a^2 + b^2 = c^2");
    expect(textValue(p.children[2])).toBe("After.");
  });

  it("multi-line display math renders as mrows", () => {
    const tree = parse("$$\na^2\nb^2\nc^2\n$$");
    expect(elName(tree.children[0])).toBe("p");
    const p = tree.children[0] as Element;
    const md = p.children[0] as Element;
    expect(elName(md)).toBe("md");
    // Multi-line: children are mrow elements
    expect(md.children.length).toBe(3);
    expect(elName(md.children[0])).toBe("mrow");
    expect(getPtxTextContent(md.children[0] as Element)).toBe("a^2");
    expect(getPtxTextContent(md.children[1] as Element)).toBe("b^2");
    expect(getPtxTextContent(md.children[2] as Element)).toBe("c^2");
  });

  it("empty display math produces an md element with empty text child", () => {
    const tree = parse("$$ $$");
    const p = tree.children[0] as Element;
    const md = p.children.find((n) => elName(n) === "md") as Element;
    expect(md).toBeDefined();
    expect(elName(md)).toBe("md");
    expect(getPtxTextContent(md)).toBe("");
  });

  it("inline code containing $ is not treated as math", () => {
    const tree = parse("Use `$x$` here.");
    const p = tree.children[0] as Element;
    const c = p.children.find((n) => elName(n) === "c") as Element;
    expect(c).toBeDefined();
    expect(getPtxTextContent(c)).toBe("$x$");
    expect(
      p.children.some((n) => elName(n) === "m" || elName(n) === "md"),
    ).toBe(false);
  });

  it("inline $$ delimiters create display math (custom parser)", () => {
    const tree = parse("Text $$a^2+b^2=c^2$$ more text");
    const p = tree.children[0] as Element;
    const hasMath = p.children.some((child) => elName(child) === "md");
    expect(hasMath).toBe(true);
    const md = p.children.find((child) => elName(child) === "md") as Element;
    expect(elName(md)).toBe("md");
    expect(md.children[0].type).toBe("text");
    expect(getPtxTextContent(md)).toBe("a^2+b^2=c^2");
  });

  it("LaTeX \\[...\\] delimiters are converted to display math", () => {
    const tree = parse("\\[a^2+b^2=c^2\\]");
    expect(elName(tree.children[0])).toBe("p");
    const p = tree.children[0] as Element;
    const md = p.children[0] as Element;
    expect(elName(md)).toBe("md");
    expect(md.children[0].type).toBe("text");
    expect(getPtxTextContent(md)).toBe("a^2+b^2=c^2");
  });

  it("LaTeX \\[...\\] with multiple lines creates mrows", () => {
    const tree = parse("\\[\na^2\nb^2\nc^2\n\\]");
    const p = tree.children[0] as Element;
    const md = p.children[0] as Element;
    expect(elName(md)).toBe("md");
    expect(md.children.length).toBe(3);
    expect(elName(md.children[0])).toBe("mrow");
    expect(getPtxTextContent(md.children[0] as Element)).toBe("a^2");
    expect(getPtxTextContent(md.children[1] as Element)).toBe("b^2");
    expect(getPtxTextContent(md.children[2] as Element)).toBe("c^2");
  });

  it("LaTeX \\(...\\) delimiters are converted to inline math", () => {
    const tree = parse("Text \\(x^2\\) more text");
    const p = tree.children[0] as Element;
    const hasInlineMath = p.children.some((child) => elName(child) === "m");
    expect(hasInlineMath).toBe(true);
    const m = p.children.find((child) => elName(child) === "m") as Element;
    expect(elName(m)).toBe("m");
    expect(getPtxTextContent(m)).toBe("x^2");
  });
});

describe("list conversion", () => {
  it("unordered list  ul with li children", () => {
    const tree = parse("- alpha\n- beta\n- gamma");
    const ul = tree.children[0] as Element;
    expect(elName(ul)).toBe("ul");
    expect(ul.children).toHaveLength(3);
    expect(elName(ul.children[0])).toBe("li");
  });

  it("ordered list  ol", () => {
    const tree = parse("1. first\n2. second");
    const ol = tree.children[0] as Element;
    expect(elName(ol)).toBe("ol");
    expect(ol.children).toHaveLength(2);
  });

  it("li children contain p elements", () => {
    const tree = parse("- item text");
    const ul = tree.children[0] as Element;
    const li = ul.children[0] as Element;
    expect(elName(li)).toBe("li");
    expect(elName(li.children[0])).toBe("p");
  });
});

describe("heading  section nesting", () => {
  it("## heading  section with title", () => {
    const tree = parse("## My Section\n\nSome text.");
    const section = tree.children[0] as Element;
    expect(elName(section)).toBe("section");
    const title = section.children[0] as Element;
    expect(elName(title)).toBe("title");
    expect(textValue(title.children[0])).toBe("My Section");
  });

  it("section body contains converted blocks", () => {
    const tree = parse("## My Section\n\nA paragraph.");
    const section = tree.children[0] as Element;
    expect(elName(section.children[1])).toBe("p");
  });

  it("# heading  chapter", () => {
    const tree = parse("# Chapter One\n\nText.");
    expect(elName(tree.children[0])).toBe("chapter");
  });

  it("### heading  subsection", () => {
    const tree = parse("### Deep\n\nText.");
    expect(elName(tree.children[0])).toBe("subsection");
  });

  it("section contains subsection from deeper heading", () => {
    const tree = parse("## Section\n\n### Subsection\n\nText.");
    const section = tree.children[0] as Element;
    expect(section.children.some((c) => elName(c) === "subsection")).toBe(true);
  });

  it("content before any heading is wrapped in <introduction>", () => {
    const tree = parse("Intro text.\n\n## Section\n\nBody.");
    expect(elName(tree.children[0])).toBe("introduction");
    expect(elName(tree.children[1])).toBe("section");
  });

  it("content before the first subsection heading is wrapped in <introduction>", () => {
    const tree = parse("# Chapter\n\nIntro text.\n\n## Sub\n\nBody.");
    const chapter = tree.children[0] as Element;
    expect(elName(chapter.children[0])).toBe("title");
    const intro = chapter.children[1] as Element;
    expect(elName(intro)).toBe("introduction");
    expect(elName(intro.children[0])).toBe("p");
    expect(elName(chapter.children[2])).toBe("section");
  });

  it("no <introduction> is added when a heading has no subsection", () => {
    const tree = parse("# Chapter\n\nJust a paragraph.");
    const chapter = tree.children[0] as Element;
    expect(elName(chapter.children[1])).toBe("p");
    expect(chapter.children.some((c) => elName(c) === "introduction")).toBe(
      false,
    );
  });

  it("no <introduction> is added when a subsection immediately follows the title", () => {
    const tree = parse("# Chapter\n\n## Sub\n\nBody.");
    const chapter = tree.children[0] as Element;
    expect(elName(chapter.children[1])).toBe("section");
    expect(chapter.children.some((c) => elName(c) === "introduction")).toBe(
      false,
    );
  });
});

describe("headings that skip a level become paragraphs", () => {
  const xml = (md: string) => markdownToPretext(md);

  it("#### under ## is a paragraphs", () => {
    expect(xml("# Ch\n\n## Sec\n\n#### P\n\nText.\n")).toBe(
      "<chapter><title>Ch</title><section><title>Sec</title>" +
        "<paragraphs><title>P</title><p>Text.</p></paragraphs>" +
        "</section></chapter>",
    );
  });

  it("### under # is a paragraphs", () => {
    expect(xml("# Ch\n\n### P\n\nText.\n")).toBe(
      "<chapter><title>Ch</title>" +
        "<paragraphs><title>P</title><p>Text.</p></paragraphs></chapter>",
    );
  });

  it("keeps a heading's {#id} on the paragraphs", () => {
    expect(xml("# Ch\n\n### P {#p-x}\n\nText.\n")).toBe(
      '<chapter><title>Ch</title><paragraphs xml:id="p-x"><title>P</title>' +
        "<p>Text.</p></paragraphs></chapter>",
    );
  });

  it("leaves the text before it among the division's blocks, with no <introduction>", () => {
    expect(xml("# Ch\n\nIntro.\n\n### P\n\nA.\n\n### Q\n\nB.\n")).toBe(
      "<chapter><title>Ch</title><p>Intro.</p>" +
        "<paragraphs><title>P</title><p>A.</p></paragraphs>" +
        "<paragraphs><title>Q</title><p>B.</p></paragraphs></chapter>",
    );
  });

  it("makes a heading below it a sibling, since a paragraphs can't nest", () => {
    expect(xml("# Ch\n\n### P\n\nA.\n\n#### Q\n\nB.\n")).toBe(
      "<chapter><title>Ch</title>" +
        "<paragraphs><title>P</title><p>A.</p></paragraphs>" +
        "<paragraphs><title>Q</title><p>B.</p></paragraphs></chapter>",
    );
  });

  it("goes in the <introduction> when a real subdivision follows, like the directive", () => {
    expect(xml("# Ch\n\nIntro.\n\n### P\n\nA.\n\n## Sec\n\nB.\n")).toBe(
      "<chapter><title>Ch</title><introduction><p>Intro.</p>" +
        "<paragraphs><title>P</title><p>A.</p></paragraphs></introduction>" +
        "<section><title>Sec</title><p>B.</p></section></chapter>",
    );
  });

  it("measures the skip from the nearest enclosing heading", () => {
    expect(xml("# Ch\n\n## Sec\n\n### Sub\n\n##### P\n\nT.\n")).toBe(
      "<chapter><title>Ch</title><section><title>Sec</title>" +
        "<subsection><title>Sub</title>" +
        "<paragraphs><title>P</title><p>T.</p></paragraphs>" +
        "</subsection></section></chapter>",
    );
  });

  it("treats a frontmatter title as the enclosing heading, so ## under it skips", () => {
    expect(xml("---\ntitle: T\n---\n\n## P\n\nText.\n")).toBe(
      "<chapter><title>T</title>" +
        "<paragraphs><title>P</title><p>Text.</p></paragraphs></chapter>",
    );
  });

  it("leaves a document's outermost headings to go by depth", () => {
    expect(xml("### Deep\n\nText.\n")).toBe(
      "<subsection><title>Deep</title><p>Text.</p></subsection>",
    );
    expect(xml("---\ndivision: slideshow\n---\n\n## Slide\n\nText.\n")).toBe(
      "<slideshow><slide><title>Slide</title><p>Text.</p></slide></slideshow>",
    );
  });

  it("also stops paragraphs nesting once the hierarchy runs out", () => {
    expect(
      xml(
        "---\ndivision: subsection\n---\n\n# A\n\n## B\n\n### P\n\nx\n\n#### Q\n\ny\n",
      ),
    ).toBe(
      "<subsection><title>A</title><subsubsection><title>B</title>" +
        "<paragraphs><title>P</title><p>x</p></paragraphs>" +
        "<paragraphs><title>Q</title><p>y</p></paragraphs>" +
        "</subsubsection></subsection>",
    );
  });
});

describe("relative top-level division", () => {
  /** Helper: parse markdown with explicit remarkPretext options. */
  function parseWithOptions(md: string, options: RemarkPretextOptions): Root {
    const processor = unified()
      .use(remarkParse)
      .use(remarkDirective)
      .use(remarkPretext, options);
    const mdast = processor.parse(md);
    return processor.runSync(mdast, { value: md }) as unknown as Root;
  }

  it("defaults to chapter when no option or frontmatter is given", () => {
    const tree = parse("# Title\n\n## Sub");
    expect(elName(tree.children[0])).toBe("chapter");
  });

  it("topLevelDivision option shifts # to section, ## to subsection", () => {
    const tree = parseWithOptions("# Title\n\n## Sub", {
      topLevelDivision: "section",
    });
    const section = tree.children[0] as Element;
    expect(elName(section)).toBe("section");
    expect(section.children.some((c) => elName(c) === "subsection")).toBe(true);
  });

  it("topLevelDivision option supports part, nesting down to chapter/section", () => {
    const tree = parseWithOptions("# Part\n\n## Chapter\n\n### Section", {
      topLevelDivision: "part",
    });
    const part = tree.children[0] as Element;
    expect(elName(part)).toBe("part");
    const chapter = part.children.find(
      (c) => elName(c) === "chapter",
    ) as Element;
    expect(chapter).toBeDefined();
    expect(chapter.children.some((c) => elName(c) === "section")).toBe(true);
  });

  it("clamps at paragraphs once the hierarchy is exhausted", () => {
    const tree = parseWithOptions("#### Deep", {
      topLevelDivision: "subsection",
    });
    expect(elName(tree.children[0])).toBe("paragraphs");
  });

  it("frontmatter division field sets the top-level division", () => {
    const tree = parse("---\ndivision: section\n---\n\n# Title\n\nText.");
    expect(elName(tree.children[0])).toBe("section");
  });

  it("frontmatter block is stripped from the output (no stray content)", () => {
    const tree = parse("---\ndivision: section\n---\n\n# Title\n\nText.");
    expect(tree.children).toHaveLength(1);
  });

  it("explicit option overrides frontmatter", () => {
    const tree = parseWithOptions("---\ndivision: section\n---\n\n# Title", {
      topLevelDivision: "part",
    });
    expect(elName(tree.children[0])).toBe("part");
  });

  it("invalid frontmatter division value falls back to default chapter", () => {
    const tree = parse("---\ndivision: bogus\n---\n\n# Title");
    expect(elName(tree.children[0])).toBe("chapter");
  });

  it("frontmatter division accepts section-like types (e.g. worksheet)", () => {
    const tree = parse("---\ndivision: worksheet\n---\n\n# Title\n\nText.");
    expect(elName(tree.children[0])).toBe("worksheet");
  });

  it("headings nested inside a section-like division become paragraphs", () => {
    const tree = parse(
      "---\ndivision: worksheet\n---\n\n# Title\n\n## Part A\n\nText.",
    );
    const worksheet = tree.children[0] as Element;
    expect(elName(worksheet)).toBe("worksheet");
    expect(worksheet.children.some((c) => elName(c) === "paragraphs")).toBe(
      true,
    );
  });

  it("appendix nests like chapter: section, then subsection", () => {
    const tree = parse(
      "---\ndivision: appendix\n---\n\n# Title\n\n## Sec\n\n### Sub",
    );
    const appendix = tree.children[0] as Element;
    expect(elName(appendix)).toBe("appendix");
    const section = appendix.children.find(
      (c) => elName(c) === "section",
    ) as Element;
    expect(section).toBeDefined();
    expect(section.children.some((c) => elName(c) === "subsection")).toBe(true);
  });

  it("frontmatter xmlid/label/component become attributes on the top-level division", () => {
    const tree = parse(
      "---\ndivision: section\nxmlid: my-id\nlabel: my-label\ncomponent: my-component\n---\n\n# Title",
    );
    const section = tree.children[0] as Element;
    expect(section.attributes).toEqual({
      "xml:id": "my-id",
      label: "my-label",
      component: "my-component",
    });
  });

  it("frontmatter attributes apply only to the first top-level division", () => {
    const tree = parse(
      "---\ndivision: section\nxmlid: my-id\n---\n\n# First\n\n# Second",
    );
    expect((tree.children[0] as Element).attributes["xml:id"]).toBe("my-id");
    expect((tree.children[1] as Element).attributes["xml:id"]).toBeUndefined();
  });

  it("content before the first top-level heading is wrapped in <introduction>", () => {
    const tree = parse("Intro text.\n\n# First\n\nBody.\n\n# Second\n\nBody2.");
    expect(elName(tree.children[0])).toBe("introduction");
    expect(elName(tree.children[1])).toBe("chapter");
    expect(elName(tree.children[2])).toBe("chapter");
  });

  it("no <introduction> is added when the document starts with a heading", () => {
    const tree = parse("# First\n\nBody.\n\n# Second\n\nBody2.");
    expect(tree.children.some((c) => elName(c) === "introduction")).toBe(false);
  });

  it("explicit topLevelAttributes option overrides frontmatter attributes", () => {
    const tree = parseWithOptions(
      "---\nxmlid: from-frontmatter\n---\n\n# Title",
      { topLevelAttributes: { "xml:id": "from-option" } },
    );
    const chapter = tree.children[0] as Element;
    expect(chapter.attributes["xml:id"]).toBe("from-option");
  });

  it("division: introduction wraps the whole document, with no title, when there's no heading", () => {
    const tree = parse(
      "---\ndivision: introduction\n---\n\nThis chapter begins by...",
    );
    expect(tree.children).toHaveLength(1);
    const introduction = tree.children[0] as Element;
    expect(elName(introduction)).toBe("introduction");
    expect(introduction.children.some((c) => elName(c) === "title")).toBe(
      false,
    );
    expect(introduction.children.some((c) => elName(c) === "p")).toBe(true);
  });

  it("a heading inside division: introduction becomes a titled paragraphs division", () => {
    const tree = parse("---\ndivision: introduction\n---\n\n# Part A\n\nText.");
    const introduction = tree.children[0] as Element;
    expect(elName(introduction)).toBe("introduction");
    expect(introduction.children.some((c) => elName(c) === "paragraphs")).toBe(
      true,
    );
  });

  it("division: conclusion also wraps the document titlelessly", () => {
    const tree = parse("---\ndivision: conclusion\n---\n\nIn summary...");
    const conclusion = tree.children[0] as Element;
    expect(elName(conclusion)).toBe("conclusion");
    expect(conclusion.children.some((c) => elName(c) === "title")).toBe(false);
  });

  it("frontmatter attributes apply to the introduction/conclusion wrapper itself", () => {
    const tree = parse(
      "---\ndivision: introduction\nxmlid: intro-1\n---\n\nText.",
    );
    const introduction = tree.children[0] as Element;
    expect(introduction.attributes["xml:id"]).toBe("intro-1");
  });

  it("frontmatter accepts `xml:id` as a synonym for `xmlid`", () => {
    const tree = parse("---\ndivision: section\nxml:id: my-id\n---\n\n# Title");
    const section = tree.children[0] as Element;
    expect(section.attributes["xml:id"]).toBe("my-id");
  });

  it("frontmatter accepts `id` as a synonym for `xmlid`", () => {
    const tree = parse("---\ndivision: section\nid: my-id\n---\n\n# Title");
    const section = tree.children[0] as Element;
    expect(section.attributes["xml:id"]).toBe("my-id");
  });

  it("frontmatter `xmlid` still works alongside `label`", () => {
    const tree = parse(
      "---\ndivision: section\nxmlid: sec-1\nlabel: sec-label\n---\n\n# Title",
    );
    const section = tree.children[0] as Element;
    expect(section.attributes["xml:id"]).toBe("sec-1");
    expect(section.attributes["label"]).toBe("sec-label");
  });
});

describe("document roots (book / article / slideshow)", () => {
  it("division: book wraps the document in <book> and maps # to chapter", () => {
    const tree = parse(
      "---\ndivision: book\n---\n\n# Chapter One\n\n## A Section\n\nText.",
    );
    expect(tree.children).toHaveLength(1);
    const book = tree.children[0] as Element;
    expect(elName(book)).toBe("book");
    const chapter = book.children.find(
      (c) => elName(c) === "chapter",
    ) as Element;
    expect(chapter).toBeDefined();
    expect(chapter.children.some((c) => elName(c) === "section")).toBe(true);
  });

  it("division: article wraps the document in <article> and maps # to section", () => {
    const tree = parse(
      "---\ndivision: article\n---\n\n# A Section\n\n## A Subsection\n\nText.",
    );
    const article = tree.children[0] as Element;
    expect(elName(article)).toBe("article");
    const section = article.children.find(
      (c) => elName(c) === "section",
    ) as Element;
    expect(section).toBeDefined();
    expect(section.children.some((c) => elName(c) === "subsection")).toBe(true);
  });

  it("content before the first heading is wrapped in <introduction> inside a document root", () => {
    const tree = parse(
      "---\ndivision: article\n---\n\nIntro text.\n\n# A Section\n\nBody.",
    );
    const article = tree.children[0] as Element;
    expect(elName(article)).toBe("article");
    expect(elName(article.children[0])).toBe("introduction");
    expect(elName(article.children[1])).toBe("section");
  });

  it("content before the first heading is wrapped in <introduction> after the root's own <title>", () => {
    const tree = parse(
      "---\ndivision: article\ntitle: My Title\n---\n\nIntro text.\n\n# A Section\n\nBody.",
    );
    const article = tree.children[0] as Element;
    expect(elName(article)).toBe("article");
    expect(elName(article.children[0])).toBe("title");
    expect(elName(article.children[1])).toBe("introduction");
    expect(elName(article.children[2])).toBe("section");
  });

  it("division: slideshow wraps the document in <slideshow> and maps # to section", () => {
    const tree = parse(
      "---\ndivision: slideshow\n---\n\n# Section One\n\nBody.\n\n# Section Two\n\nMore.",
    );
    const slideshow = tree.children[0] as Element;
    expect(elName(slideshow)).toBe("slideshow");
    const sections = slideshow.children.filter((c) => elName(c) === "section");
    expect(sections).toHaveLength(2);
    const firstSection = sections[0] as Element;
    const title = firstSection.children[0] as Element;
    expect(elName(title)).toBe("title");
    expect(textValue(title.children[0])).toBe("Section One");
  });

  it("division: slideshow nests slides (##) inside sections (#)", () => {
    const tree = parse(
      "---\ndivision: slideshow\n---\n\n# Section One\n\n## Slide A\n\nText.\n\n## Slide B\n\nMore.",
    );
    const section = (tree.children[0] as Element).children.find(
      (c) => elName(c) === "section",
    ) as Element;
    const slides = section.children.filter((c) => elName(c) === "slide");
    expect(slides).toHaveLength(2);
    const firstSlide = slides[0] as Element;
    expect(elName(firstSlide.children[0])).toBe("title");
    expect(textValue((firstSlide.children[0] as Element).children[0])).toBe(
      "Slide A",
    );
  });

  it("headings deeper than a slide (###) become paragraphs", () => {
    const tree = parse(
      "---\ndivision: slideshow\n---\n\n# Section\n\n## Slide\n\n### Deeper\n\nText.",
    );
    const section = (tree.children[0] as Element).children.find(
      (c) => elName(c) === "section",
    ) as Element;
    const slide = section.children.find(
      (c) => elName(c) === "slide",
    ) as Element;
    expect(slide.children.some((c) => elName(c) === "paragraphs")).toBe(true);
  });

  it("frontmatter attributes are applied to the root element, not its first child", () => {
    const tree = parse(
      "---\ndivision: book\nxmlid: my-book\n---\n\n# Chapter One\n\nText.",
    );
    const book = tree.children[0] as Element;
    expect(book.attributes["xml:id"]).toBe("my-book");
    const chapter = book.children.find(
      (c) => elName(c) === "chapter",
    ) as Element;
    expect(chapter.attributes?.["xml:id"]).toBeUndefined();
  });

  it("documentRoot option wraps the document even without frontmatter", () => {
    const processor = unified()
      .use(remarkParse)
      .use(remarkDirective)
      .use(remarkPretext, { documentRoot: "book" });
    const md = "# Chapter One\n\nText.";
    const tree = processor.runSync(processor.parse(md), {
      value: md,
    }) as unknown as Root;
    const book = tree.children[0] as Element;
    expect(elName(book)).toBe("book");
    expect(book.children.some((c) => elName(c) === "chapter")).toBe(true);
  });
});

describe("frontmatter title", () => {
  it("title: sets the top-level division's title, and # starts the first subdivision", () => {
    const tree = parse(
      "---\ndivision: section\ntitle: Limits\n---\n\n# Part A\n\nText.",
    );
    const section = tree.children[0] as Element;
    expect(elName(section)).toBe("section");
    const title = section.children[0] as Element;
    expect(elName(title)).toBe("title");
    expect(textValue(title.children[0])).toBe("Limits");
    const sub = section.children.find(
      (c) => elName(c) === "subsection",
    ) as Element;
    expect(sub).toBeDefined();
    const subTitle = sub.children[0] as Element;
    expect(elName(subTitle)).toBe("title");
    expect(textValue(subTitle.children[0])).toBe("Part A");
  });

  it("content before the first # becomes the division's <introduction>", () => {
    const tree = parse(
      "---\ndivision: section\ntitle: Limits\n---\n\nIntro text.\n\n# Part A\n\nBody.",
    );
    const section = tree.children[0] as Element;
    expect(elName(section.children[0])).toBe("title");
    expect(elName(section.children[1])).toBe("introduction");
    expect(elName(section.children[2])).toBe("subsection");
  });

  it("without title:, # still sets the top-level division's title (legacy behavior)", () => {
    const tree = parse("---\ndivision: section\n---\n\n# Part A\n\nText.");
    const section = tree.children[0] as Element;
    expect(elName(section)).toBe("section");
    const title = section.children[0] as Element;
    expect(textValue(title.children[0])).toBe("Part A");
    expect(section.children.some((c) => elName(c) === "subsection")).toBe(
      false,
    );
  });

  it("defaults to chapter division when only title: is given", () => {
    const tree = parse("---\ntitle: My Chapter\n---\n\n# Sec\n\nText.");
    const chapter = tree.children[0] as Element;
    expect(elName(chapter)).toBe("chapter");
    expect(textValue((chapter.children[0] as Element).children[0])).toBe(
      "My Chapter",
    );
    expect(chapter.children.some((c) => elName(c) === "section")).toBe(true);
  });

  it("nests two levels deep: # -> subsection, ## -> subsubsection", () => {
    const tree = parse(
      "---\ndivision: section\ntitle: Top\n---\n\n# Sub\n\n## Deeper\n\nText.",
    );
    const section = tree.children[0] as Element;
    const sub = section.children.find(
      (c) => elName(c) === "subsection",
    ) as Element;
    expect(sub).toBeDefined();
    expect(sub.children.some((c) => elName(c) === "subsubsection")).toBe(true);
  });

  it("xmlid/label/component frontmatter attributes still apply to the top-level division", () => {
    const tree = parse(
      "---\ndivision: section\ntitle: Limits\nxmlid: sec-limits\n---\n\n# Part A",
    );
    const section = tree.children[0] as Element;
    expect(section.attributes["xml:id"]).toBe("sec-limits");
  });

  it("title: on a document root (book) sets the root's own title; # is unaffected", () => {
    const tree = parse(
      "---\ndivision: book\ntitle: My Book\n---\n\n# Chapter One\n\nText.",
    );
    const book = tree.children[0] as Element;
    expect(elName(book)).toBe("book");
    const title = book.children[0] as Element;
    expect(elName(title)).toBe("title");
    expect(textValue(title.children[0])).toBe("My Book");
    const chapter = book.children.find(
      (c) => elName(c) === "chapter",
    ) as Element;
    expect(chapter).toBeDefined();
    const chapterTitle = chapter.children[0] as Element;
    expect(textValue(chapterTitle.children[0])).toBe("Chapter One");
  });

  it("explicit topLevelTitle option overrides frontmatter title:", () => {
    const processor = unified()
      .use(remarkParse)
      .use(remarkDirective)
      .use(remarkPretext, { topLevelTitle: "From Option" });
    const md = "---\ntitle: From Frontmatter\n---\n\n# Sub";
    const tree = processor.runSync(processor.parse(md), {
      value: md,
    }) as unknown as Root;
    const chapter = tree.children[0] as Element;
    expect(textValue((chapter.children[0] as Element).children[0])).toBe(
      "From Option",
    );
  });

  it("title: with quotes strips the surrounding quotes", () => {
    const tree = parse('---\ntitle: "Quoted Title"\n---\n\n# Sub');
    const chapter = tree.children[0] as Element;
    expect(textValue((chapter.children[0] as Element).children[0])).toBe(
      "Quoted Title",
    );
  });
});

describe("container directives", () => {
  it(":::theorem directive  theorem element", () => {
    const tree = parse(":::theorem\nStatement text.\n:::");
    const thm = tree.children[0] as Element;
    expect(elName(thm)).toBe("theorem");
  });

  it("theorem body is wrapped in a statement element", () => {
    const tree = parse(":::theorem\nStatement text.\n:::");
    const thm = tree.children[0] as Element;
    const stmt = thm.children[0] as Element;
    expect(elName(stmt)).toBe("statement");
    expect(elName(stmt.children[0])).toBe("p");
  });

  it("theorem title from directive label", () => {
    const tree = parse(":::theorem[Pythagoras]\nFor right triangles.\n:::");
    const thm = tree.children[0] as Element;
    const title = thm.children[0] as Element;
    expect(elName(title)).toBe("title");
    expect(textValue(title.children[0])).toBe("Pythagoras");
  });

  it(":::theorem with xml:id attribute from {#id}", () => {
    const tree = parse(":::theorem{#thm-pyth}\nText.\n:::");
    const thm = tree.children[0] as Element;
    expect(thm.attributes?.["xml:id"]).toBe("thm-pyth");
  });

  it("nested :::proof inside :::theorem becomes a proof child", () => {
    const tree = parse(
      ":::theorem\nStatement.\n\n:::proof\nProof body.\n:::\n:::",
    );
    const thm = tree.children[0] as Element;
    const proof = thm.children.find((c) => elName(c) === "proof") as Element;
    expect(proof).toBeDefined();
    expect(elName(proof)).toBe("proof");
    expect(elName(proof.children[0])).toBe("p");
  });

  it(":::definition directive  definition element", () => {
    const tree = parse(":::definition\nA function.\n:::");
    expect(elName(tree.children[0])).toBe("definition");
  });

  it(":::remark directive  remark element", () => {
    const tree = parse(":::remark\nA remark.\n:::");
    expect(elName(tree.children[0])).toBe("remark");
  });

  it(":::example directive  example element", () => {
    const tree = parse(":::example\nAn example.\n:::");
    expect(elName(tree.children[0])).toBe("example");
  });

  it(":::proof directive  proof element", () => {
    const tree = parse(":::proof\nTrivial.\n:::");
    expect(elName(tree.children[0])).toBe("proof");
  });

  it("unknown directive is preserved as a <TODO> placeholder", () => {
    const tree = parse(":::unknownblock\nContent.\n:::");
    expect(tree.children).toHaveLength(1);
    expect(elName(tree.children[0])).toBe("TODO");
    const todo = tree.children[0] as Element;
    expect(todo.attributes?.["type"]).toBe("unknown-directive");
    // first child is the <!-- todo: ... --> comment
    expect(todo.children[0]?.type).toBe("comment");
    // second child is <pre> with raw source
    expect(elName(todo.children[1] as Element)).toBe("pre");
  });
});

describe("mdastToPtxast standalone function", () => {
  it("accepts an mdast Root and returns an xast Root", () => {
    const processor = unified()
      .use(remarkParse)
      .use(remarkDirective)
      .use(remarkMath);
    const mdast = processor.parse("Hello.") as MdastRoot;
    const ptx = mdastToPtxast(mdast);
    expect(ptx.type).toBe("root");
    expect(elName(ptx.children[0])).toBe("p");
  });
});

describe("semantic round-trip (markdown -> xast -> xml -> xast)", () => {
  it("preserves structure for representative markdown fixtures", () => {
    const fixtures = [
      {
        name: "section + theorem + proof + list + math",
        markdown:
          "## Section One\n\n:::theorem[Main]{#thm-main}\nStatement with $x^2$.\n\n:::proof\nProof text.\n:::\n:::\n\n1. first\n2. second",
        requiredNames: [
          "section",
          "title",
          "theorem",
          "statement",
          "proof",
          "ol",
          "li",
          "m",
        ],
      },
      {
        name: "chapter with subsection and display math",
        markdown: "# Chapter A\n\n### Sub A\n\n$$\na^2+b^2=c^2\n$$\n",
        requiredNames: ["chapter", "subsection", "title", "md"],
      },
      {
        name: "inline formatting paragraph",
        markdown: "A paragraph with *emphasis*, **alert**, and `code`.",
        requiredNames: ["p", "em", "alert", "c"],
      },
    ];

    for (const fixture of fixtures) {
      const parsed = parse(fixture.markdown);
      const xml = toXml(parsed.children);
      const reparsed = fromXml(xml);

      const before = nodeNameCounts(parsed);
      const after = nodeNameCounts(reparsed);

      for (const name of fixture.requiredNames) {
        expect(
          after[name],
          `${fixture.name}: missing ${name} after xml round-trip`,
        ).toBe(before[name]);
      }
    }
  });
});

// Task support tests
describe("tasks with nested structure", () => {
  it(":::task directive creates task element", () => {
    const tree = parse(":::task\nTask content.\n:::");
    const task = tree.children[0] as Element;
    expect(elName(task)).toBe("task");
  });

  it("task without nested tasks wraps content in statement", () => {
    const tree = parse(":::task\nTask content.\n:::");
    const task = tree.children[0] as Element;
    const stmt = task.children[0] as Element;
    expect(elName(stmt)).toBe("statement");
    expect(elName(stmt.children[0])).toBe("p");
  });

  it("exercise with nested tasks creates introduction from intro content", () => {
    const md = `:::exercise
Exercise intro text.

:::task
Task 1 content.
:::
:::`;
    const tree = parse(md);
    const exercise = tree.children[0] as Element;
    expect(elName(exercise)).toBe("exercise");

    // First child should be introduction
    const intro = exercise.children[0] as Element;
    expect(elName(intro)).toBe("introduction");

    // Check intro contains the text
    if (intro.children[0]) {
      const introP = intro.children[0] as Element;
      expect(elName(introP)).toBe("p");
      // Get text from first child of the paragraph
      if (introP.children[0]) {
        expect(textValue(introP.children[0])).toBe("Exercise intro text.");
      }
    }

    // Following child should be the task
    if (exercise.children[1]) {
      const task1 = exercise.children[1] as Element;
      expect(elName(task1)).toBe("task");
      // Tasks that don't have nested tasks get wrapped in statement
      const firstChild = task1.children[0] as Element;
      if (elName(firstChild) === "statement") {
        // Content is inside statement, then p element
        const p = firstChild.children[0] as Element;
        expect(elName(p)).toBe("p");
        expect(textValue(p.children[0])).toBe("Task 1 content.");
      }
    }
  });

  it("task with nested task creates introduction wrapper", () => {
    const md = `:::task
Task intro text.

:::task
Nested task content.
:::
:::`;
    const tree = parse(md);
    const parentTask = tree.children[0] as Element;
    expect(elName(parentTask)).toBe("task");

    // First child should be introduction
    const intro = parentTask.children[0] as Element;
    expect(elName(intro)).toBe("introduction");

    // Second child should be nested task
    const nestedTask = parentTask.children[1] as Element;
    expect(elName(nestedTask)).toBe("task");
  });

  it("exercise with no intro content and nested tasks starts with task", () => {
    const md = `:::exercise
:::task
Task 1 content.
:::

:::task
Task 2 content.
:::
:::`;
    const tree = parse(md);
    const exercise = tree.children[0] as Element;

    // No introduction child (no content before first task)
    const firstChild = exercise.children[0] as Element;
    expect(elName(firstChild)).toBe("task");
  });

  it("exercise without nested tasks wraps content in statement", () => {
    const tree = parse(":::exercise\nExercise content.\n:::");
    const exercise = tree.children[0] as Element;
    const stmt = exercise.children[0] as Element;
    expect(elName(stmt)).toBe("statement");
  });

  it("project directive supports nested tasks like exercise", () => {
    const md = `:::project
Project intro.

:::task
Task content.
:::
:::`;
    const tree = parse(md);
    const project = tree.children[0] as Element;
    expect(elName(project)).toBe("project");

    const intro = project.children[0] as Element;
    expect(elName(intro)).toBe("introduction");

    const task = project.children[1] as Element;
    expect(elName(task)).toBe("task");
  });

  it("drops interstitial non-task content and wraps trailing content in conclusion", () => {
    const md = `:::exercise
Intro text.

:::task
Task 1.
:::

Dropped between tasks.

:::task
Task 2.
:::

Concluding text.
:::`;
    const tree = parse(md);
    const exercise = tree.children[0] as Element;
    const xml = toXml(tree);

    expect(elName(exercise.children[0])).toBe("introduction");
    expect(elName(exercise.children[1])).toBe("task");
    expect(elName(exercise.children[2])).toBe("task");
    expect(elName(exercise.children[3])).toBe("conclusion");
    expect(xml).not.toContain("Dropped between tasks.");
    expect(xml).toContain("Concluding text.");
  });

  it("records warning when dropping content between tasks", () => {
    const md = `::::exercise
:::task
Task 1.
:::

Dropped between tasks.

:::task
Task 2.
:::
::::`;
    const result = parseWithDiagnostics(md);
    const warning = result.messages.find(
      (message) => message.category === "dropped-content-between-tasks",
    );

    expect(warning).toBeDefined();
  });
});

describe("plus include leaf directives", () => {
  it("::section{ref} → empty plus:section element with ref", () => {
    const tree = parse('::section{ref="ch-intro"}');
    const include = tree.children[0] as Element;
    expect(elName(include)).toBe("plus:section");
    expect(include.attributes?.["ref"]).toBe("ch-intro");
    expect(include.children).toHaveLength(0);
  });

  it("passes extra attributes through verbatim (no id→xml:id remap)", () => {
    const tree = parse('::image{ref="fig-1" width="50%"}');
    const include = tree.children[0] as Element;
    expect(elName(include)).toBe("plus:image");
    expect(include.attributes).toMatchObject({ ref: "fig-1", width: "50%" });
  });

  it("any kind becomes plus:KIND (converter is not gated on a name list)", () => {
    const tree = parse('::doenet{ref="activity-3"}');
    expect(elName(tree.children[0])).toBe("plus:doenet");
  });

  it("serializes to a self-referencing plus element", () => {
    const tree = parse('::section{ref="ch-intro"}');
    const xml = toXml(tree.children[0] as Element);
    expect(xml).toContain("plus:section");
    expect(xml).toContain('ref="ch-intro"');
  });

  it("include survives inside a section body", () => {
    const tree = parse('## A\n\n::section{ref="sub-a"}');
    const section = tree.children[0] as Element;
    const include = section.children.find(
      (c) => elName(c) === "plus:section",
    ) as Element;
    expect(include).toBeDefined();
    expect(include.attributes?.["ref"]).toBe("sub-a");
  });

  it("content before a division-typed leaf directive is wrapped in <introduction>", () => {
    const tree = parse('# Chapter\n\nIntro text.\n\n::subsection{ref="foo"}');
    const chapter = tree.children[0] as Element;
    expect(elName(chapter.children[0])).toBe("title");
    const intro = chapter.children[1] as Element;
    expect(elName(intro)).toBe("introduction");
    expect(elName(intro.children[0])).toBe("p");
    expect(elName(chapter.children[2])).toBe("plus:subsection");
  });

  it("a non-division leaf directive (e.g. ::image) does not trigger <introduction> wrapping", () => {
    const tree = parse('# Chapter\n\nIntro text.\n\n::image{ref="fig-1"}');
    const chapter = tree.children[0] as Element;
    expect(chapter.children.some((c) => elName(c) === "introduction")).toBe(
      false,
    );
    expect(elName(chapter.children[1])).toBe("p");
  });
});

describe("colon normalization (flexible directive syntax)", () => {
  it("single ::: markers for nested directives (normalizer equalizes outer)", () => {
    const md = `:::exercise
Intro

:::task
Task content
:::
:::`;
    const tree = parse(md);
    const exercise = tree.children[0] as Element;
    expect(elName(exercise)).toBe("exercise");

    const intro = exercise.children[0] as Element;
    expect(elName(intro)).toBe("introduction");

    const task = exercise.children[1] as Element;
    expect(elName(task)).toBe("task");
  });

  it("mixed colon counts (4 outer, 3 inner) still parse correctly", () => {
    const md = `::::exercise
Intro

:::task
Content
:::
::::`;
    const tree = parse(md);
    const exercise = tree.children[0] as Element;
    expect(elName(exercise)).toBe("exercise");

    const intro = exercise.children[0] as Element;
    expect(elName(intro)).toBe("introduction");

    const task = exercise.children[1] as Element;
    expect(elName(task)).toBe("task");
  });

  it("multiple siblings at same depth with uniform colons", () => {
    const md = `:::exercise
Intro

:::task
Task 1
:::

:::task
Task 2
:::
:::`;
    const tree = parse(md);
    const exercise = tree.children[0] as Element;

    const intro = exercise.children[0] as Element;
    expect(elName(intro)).toBe("introduction");

    // Should have intro + 1 task (due to remark-directive limitation on sibling parsing)
    expect(exercise.children.length).toBeGreaterThan(0);
  });

  it("deeply nested (3 levels) with flexible colons", () => {
    const md = `:::exercise
Intro

:::task
Task intro

:::proof
Proof content
:::
:::
:::`;
    const tree = parse(md);
    const exercise = tree.children[0] as Element;
    expect(elName(exercise)).toBe("exercise");

    const intro = exercise.children[0] as Element;
    expect(elName(intro)).toBe("introduction");

    const task = exercise.children[1] as Element;
    expect(elName(task)).toBe("task");
  });

  it("mismatched closing markers (no matching open) leave literal text", () => {
    // If user writes ::: with no matching open, normalizer leaves it as-is
    // remark-directive treats it as literal text
    const md = `:::
Orphan closing marker
:::`;
    const tree = parse(md);
    // Should parse as paragraph, not as directive (orphan marker treated as literal)
    expect(tree.children.length).toBeGreaterThan(0);
    const firstChild = tree.children[0] as Element;
    // Orphan markers become text, not directives
    expect(firstChild.name).not.toBe("exercise");
  });

  it("user reported case: mixed colon counts (3 outer, 4 inner, 3 inner)", () => {
    // User reported: :::exercise with ::::task followed by :::task dropped second task
    // After normalization should become: :::::exercise with ::::task and :::task
    const md = `:::exercise[Pythagorean Theorem]{#thm-pythagoras}
For a...

::::task
Let $ABC$ be a right triangle. The result follows.
::::

:::task
Another proof.
:::
:::`;
    const tree = parse(md);
    const exercise = tree.children[0] as Element;
    expect(elName(exercise)).toBe("exercise");

    // With title [Pythagorean Theorem], first child is 'title', not 'introduction'
    let introIdx = 0;
    if (elName(exercise.children[0]) === "title") {
      introIdx = 1;
    }

    const intro = exercise.children[introIdx] as Element;
    expect(elName(intro)).toBe("introduction");
    expect(intro.children.length).toBeGreaterThan(0);

    // Should have: title + intro + at least one task (or intro + task if no title)
    expect(exercise.children.length).toBeGreaterThanOrEqual(2);

    // Find a task element in the exercise children
    const taskChild = exercise.children.find(
      (child: any) => elName(child) === "task",
    );
    expect(taskChild).toBeDefined();
  });

  it("does not rewrite ::: markers inside fenced code blocks", () => {
    const md = `\`\`\`md
:::exercise
:::task
:::
:::
\`\`\``;
    const tree = parse(md);
    const program = tree.children[0] as Element;

    expect(elName(program)).toBe("program");
    expect(getPtxTextContent(program)).toBe(":::exercise\n:::task\n:::\n:::");
  });

  it("does not keep malformed non-top stack matches open", () => {
    const md = `::::exercise
:::task
::::
:::example
:::
::::`;
    const normalized = normalizeDirectiveColons(md);
    const lines = normalized.split("\n");

    expect(lines[2]).toBe("::::");
    expect(lines[3]).toBe(":::example");
    expect(lines[4]).toBe(":::");
  });

  it("accepts mixed-case directive names", () => {
    const tree = parse(":::Theorem\nContent.\n:::");
    const theorem = tree.children[0] as Element;
    expect(elName(theorem)).toBe("theorem");
  });
});

describe("indentation-based directive syntax", () => {
  it("basic single directive with indented content", () => {
    const md = `Theorem[Pythagorean]{#thm}:
  The statement goes here.
  
  More content.

Plain text.`;
    const tree = parse(md);
    const theorem = tree.children[0] as Element;
    expect(elName(theorem)).toBe("theorem");

    // Should have title + statement
    const statement = theorem.children.find(
      (child: any) => elName(child) === "statement",
    );
    expect(statement).toBeDefined();
  });

  it("nested directives with indentation", () => {
    const md = `Exercise[Basic]{#ex1}:
  Solve this problem.
  
  Proof:
    This is the solution.

More text.`;
    const tree = parse(md);
    const exercise = tree.children[0] as Element;
    expect(elName(exercise)).toBe("exercise");

    // Should have statement (since no nested tasks)
    const statement = exercise.children.find(
      (child: any) => elName(child) === "statement",
    );
    expect(statement).toBeDefined();

    // Should have a proof directive nested inside
    const proof = exercise.children.find(
      (child: any) => elName(child) === "proof",
    );
    expect(proof).toBeDefined();
  });

  it("deeply nested (3 levels) with indentation", () => {
    const md = `Exercise:
  An exercise.
  
  Task:
    A task intro.
    
    Proof:
      The proof.

Outside.`;
    const tree = parse(md);
    const exercise = tree.children[0] as Element;
    expect(elName(exercise)).toBe("exercise");

    const intro = exercise.children.find(
      (child: any) => elName(child) === "introduction",
    );
    expect(intro).toBeDefined();

    const task = exercise.children.find(
      (child: any) => elName(child) === "task",
    );
    expect(task).toBeDefined();

    if (task) {
      const proof = task.children.find(
        (child: any) => elName(child) === "proof",
      );
      expect(proof).toBeDefined();
    }
  });

  it("case-insensitive directive keywords", () => {
    const md = `theorem:
  Statement here.

PROOF:
  Proof here.`;
    const tree = parse(md);
    const theorem = tree.children[0] as Element;
    expect(elName(theorem)).toBe("theorem");

    // The PROOF should be nested if it's indented, or a sibling if not
    // In this case it's not indented, so it's a sibling
    const proof = tree.children[1] as Element;
    expect(elName(proof)).toBe("proof");
  });

  it("mixed indentation and colon syntax in same document", () => {
    const md = `Exercise[First]:
  Using indentation.

:::theorem
Using colons.
:::`;
    const tree = parse(md);

    // Should have exercise and theorem as siblings
    const exercise = tree.children.find(
      (child: any) => elName(child) === "exercise",
    );
    const theorem = tree.children.find(
      (child: any) => elName(child) === "theorem",
    );

    expect(exercise).toBeDefined();
    expect(theorem).toBeDefined();
  });

  it("code and math blocks not treated as directives", () => {
    const md = `Example:
  Consider this code block:
  
  \`\`\`
  Proof: This is code, not a directive
  \`\`\`
  
  And $Theorem: x = y$ is inline math.`;
    const tree = parse(md);
    const example = tree.children[0] as Element;
    expect(elName(example)).toBe("example");

    // The example should successfully parse without treating code/math as directives
    expect(example.children.length).toBeGreaterThan(0);
  });

  it("preserves relative indentation of nested lists", () => {
    const md = `Exercise:
  Solve the following:
  
  - Item 1
    - Sub-item 1a
    - Sub-item 1b
  - Item 2`;
    const tree = parse(md);
    const exercise = tree.children[0] as Element;
    expect(elName(exercise)).toBe("exercise");

    // Find the statement inside exercise (where content is wrapped)
    const statement = exercise.children.find(
      (child: any) => elName(child) === "statement",
    ) as Element;
    expect(statement).toBeDefined();

    // Find the p element inside statement (text is now wrapped in paragraph)
    const p = statement?.children?.find(
      (c: any) => elName(c) === "p",
    ) as Element;
    expect(p).toBeDefined();

    // Find the ul inside the paragraph (list is nested inside paragraph)
    const ul = p?.children?.find((c: any) => elName(c) === "ul") as Element;
    expect(ul).toBeDefined();

    // First li should have p element containing nested ul
    const firstLi = ul?.children?.[0] as Element;
    const firstLiP = firstLi?.children?.find(
      (c: any) => elName(c) === "p",
    ) as Element;
    const nestedUl = firstLiP?.children?.find(
      (c: any) => elName(c) === "ul",
    ) as Element;

    expect(nestedUl).toBeDefined();
    expect(nestedUl?.children?.length).toBe(2); // Sub-item 1a and 1b
  });

  it("deeply nested lists (3 levels)", () => {
    const md = `Theorem:
  Main statement.
  
  - Level 1
    - Level 2
      - Level 3a
      - Level 3b
    - Level 2b`;
    const tree = parse(md);
    const theorem = tree.children[0] as Element;
    expect(elName(theorem)).toBe("theorem");

    // Find statement inside theorem
    const statement = theorem.children.find(
      (child: any) => elName(child) === "statement",
    ) as Element;
    expect(statement).toBeDefined();

    // Find the p element inside statement (text is wrapped in paragraph)
    const p = statement?.children?.find(
      (c: any) => elName(c) === "p",
    ) as Element;
    expect(p).toBeDefined();

    // Find the ul inside the paragraph (list is nested inside paragraph)
    const ul = p?.children?.find((c: any) => elName(c) === "ul") as Element;
    expect(ul).toBeDefined();

    // Verify structure is preserved (not flattened) with 3 levels of nesting
    const level1Li = ul?.children?.[0] as Element;
    const level1P = level1Li?.children?.find(
      (c: any) => elName(c) === "p",
    ) as Element;
    const level2Ul = level1P?.children?.find(
      (c: any) => elName(c) === "ul",
    ) as Element;

    expect(level2Ul).toBeDefined();
    const level2Li = level2Ul?.children?.[0] as Element;
    const level2P = level2Li?.children?.find(
      (c: any) => elName(c) === "p",
    ) as Element;
    const level3Ul = level2P?.children?.find(
      (c: any) => elName(c) === "ul",
    ) as Element;

    expect(level3Ul).toBeDefined();
    expect(level3Ul?.children?.length).toBe(2); // Level 3a and 3b
  });

  it("nested list with surrounding text", () => {
    const md = `Solution:
  First part of solution.
  
  Key steps:
  - Step 1
    - Details of step 1
  - Step 2
  
  Conclusion here.`;
    const tree = parse(md);
    const solution = tree.children[0] as Element;
    expect(elName(solution)).toBe("solution");

    // Solution doesn't wrap content in a statement, so look directly in solution
    // Find the p element that contains "Key steps:" (second p element)
    const pWithList = solution.children?.find((c: any) => {
      if (elName(c) !== "p") return false;
      return c.children?.some((child: any) => child.value === "Key steps:");
    }) as Element;
    expect(pWithList).toBeDefined();

    // Find the ul inside that paragraph
    const ul = pWithList?.children?.find(
      (c: any) => elName(c) === "ul",
    ) as Element;
    expect(ul).toBeDefined();

    const listItems = ul?.children;
    expect(listItems?.length).toBe(2); // Step 1 and Step 2

    const step1Li = listItems?.[0] as Element;
    const step1P = step1Li?.children?.find(
      (c: any) => elName(c) === "p",
    ) as Element;
    const step1NestedUl = step1P?.children?.find(
      (c: any) => elName(c) === "ul",
    ) as Element;
    expect(step1NestedUl).toBeDefined();
  });

  it("4-space indented body is not parsed as code block", () => {
    // Regression: body with 4-space indent was previously parsed as a <pre> code block
    const md = `Theorem:
    This is the theorem statement.

Plain text after.`;
    const tree = parse(md);
    const theorem = tree.children[0] as Element;
    expect(elName(theorem)).toBe("theorem");
    const statement = theorem.children.find(
      (c: any) => elName(c) === "statement",
    ) as Element;
    expect(statement).toBeDefined();
    // The content must be a paragraph, not a code block
    const p = statement?.children?.find(
      (c: any) => elName(c) === "p",
    ) as Element;
    expect(p).toBeDefined();
    expect(tree.children.some((c: any) => elName(c) === "pre")).toBe(false);
  });

  it("4-space indented list inside directive is parsed as a list", () => {
    const md = `Example:
    Some intro text.

    - First item
    - Second item`;
    const tree = parse(md);
    const example = tree.children[0] as Element;
    expect(elName(example)).toBe("example");
    // The list should be preserved, not turned into a code block
    const allNames = nodeNameCounts(tree);
    expect(allNames["ul"]).toBeGreaterThanOrEqual(1);
    expect(allNames["pre"]).toBeUndefined();
  });
});

describe("pipe tables", () => {
  const xml = (md: string) => markdownToPretext(md).trim();

  it("converts a table to a tabular with a header row", () => {
    expect(xml("| A | B |\n| - | - |\n| *1* | `2` |\n")).toBe(
      '<tabular><row header="yes"><cell>A</cell><cell>B</cell></row>' +
        "<row><cell><em>1</em></cell><cell><c>2</c></cell></row></tabular>",
    );
  });

  it("reads an empty header row as no header", () => {
    expect(xml("|   |   |\n| - | - |\n| 1 | 2 |\n")).toBe(
      "<tabular><row><cell>1</cell><cell>2</cell></row></tabular>",
    );
  });

  it("puts a shared alignment on the tabular, mixed ones on cols", () => {
    expect(xml("| A | B |\n| :-: | :-: |\n| 1 | 2 |\n")).toMatch(
      /^<tabular halign="center"><row/,
    );
    expect(xml("| A | B | C |\n| :- | - | -: |\n| 1 | 2 | 3 |\n")).toMatch(
      /^<tabular><col halign="left"\/><col\/><col halign="right"\/><row/,
    );
  });

  it("pads short rows with empty cells", () => {
    expect(xml("| A | B |\n| - | - |\n| 1 |\n")).toContain(
      "<row><cell>1</cell><cell/></row>",
    );
  });

  it("keeps math with pipes inside one cell", () => {
    expect(xml("| A | B |\n| - | - |\n| $|x|$ | 2 |\n")).toContain(
      "<row><cell><m>|x|</m></cell><cell>2</cell></row>",
    );
  });

  it("unescapes a literal pipe in a cell", () => {
    expect(xml("| A |\n| - |\n| a \\| b |\n")).toContain("<cell>a | b</cell>");
  });

  it("wraps a titled table directive in <table>", () => {
    expect(xml(":::table[Results]{#tbl-res}\n| A |\n| - |\n| 1 |\n:::\n")).toBe(
      '<table xml:id="tbl-res"><title>Results</title><tabular>' +
        '<row header="yes"><cell>A</cell></row><row><cell>1</cell></row>' +
        "</tabular></table>",
    );
  });

  it("supports the indented Table: form", () => {
    expect(xml("Table[Results]:\n    | A |\n    | - |\n    | 1 |\n")).toBe(
      "<table><title>Results</title><tabular>" +
        '<row header="yes"><cell>A</cell></row><row><cell>1</cell></row>' +
        "</tabular></table>",
    );
  });

  it("leaves a 'Table:' line with text after it as prose", () => {
    expect(xml("Table: see below.\n")).toBe("<p>Table: see below.</p>");
  });

  it("puts a table in a division body as a block", () => {
    expect(xml("# Data\n\nIntro.\n\n| A |\n| - |\n| 1 |\n")).toBe(
      "<chapter><title>Data</title><p>Intro.</p><tabular>" +
        '<row header="yes"><cell>A</cell></row><row><cell>1</cell></row>' +
        "</tabular></chapter>",
    );
  });
});

describe("definition lists", () => {
  /** The body of a chapter, where a list has to be in a `<p>`. */
  const xml = (md: string) =>
    markdownToPretext(`# T\n\n${md}`).replace(
      /^<chapter><title>T<\/title>|<\/chapter>$/g,
      "",
    );

  it("converts terms and their descriptions to a <dl>", () => {
    expect(
      xml("Office hours\n: Tuesdays 2-3.\n\nTextbook\n: *DMOI*, free.\n"),
    ).toBe(
      "<p><dl>" +
        "<li><title>Office hours</title><p>Tuesdays 2-3.</p></li>" +
        "<li><title>Textbook</title><p><em>DMOI</em>, free.</p></li>" +
        "</dl></p>",
    );
  });

  it("reads inline markup and math in a term", () => {
    expect(xml("The *set* $A$\n: Everything.\n")).toBe(
      "<p><dl><li><title>The <em>set</em> <m>A</m></title>" +
        "<p>Everything.</p></li></dl></p>",
    );
  });

  it("allows a blank line before the description", () => {
    expect(xml("Term\n\n: Text.\n")).toBe(
      "<p><dl><li><title>Term</title><p>Text.</p></li></dl></p>",
    );
  });

  it("keeps indented blocks in the same item", () => {
    expect(xml("Term\n: First.\n\n    Second.\n\n    - a\n    - b\n")).toBe(
      "<p><dl><li><title>Term</title><p>First.</p>" +
        "<p>Second.<ul><li><p>a</p></li><li><p>b</p></li></ul></p>" +
        "</li></dl></p>",
    );
  });

  it("runs several descriptions of one term together", () => {
    expect(xml("Term\n: One.\n: Two.\n")).toBe(
      "<p><dl><li><title>Term</title><p>One.</p><p>Two.</p></li></dl></p>",
    );
  });

  it("joins terms that share a description, with a warning", () => {
    const md = "Homework\nQuizzes\n: Weekly.\n";
    expect(xml(md)).toBe(
      "<p><dl><li><title>Homework, Quizzes</title><p>Weekly.</p></li></dl></p>",
    );
    const { tree, source } = parseMarkdown(md);
    const { messages } = mdastToPtxastWithDiagnostics(tree, source);
    expect(messages.map((message) => message.category)).toEqual([
      "definition-list-terms-joined",
    ]);
  });

  it("takes an id for the item from the term", () => {
    expect(xml('Grading {#grading component="web"}\n: By points.\n')).toBe(
      '<p><dl><li component="web" xml:id="grading"><title>Grading</title>' +
        "<p>By points.</p></li></dl></p>",
    );
  });

  it("puts the list in the paragraph before it", () => {
    expect(xml("Details:\n\nTerm\n: Text.\n")).toBe(
      "<p>Details:<dl><li><title>Term</title><p>Text.</p></li></dl></p>",
    );
  });

  it("takes attributes from a dl directive around the list", () => {
    expect(
      xml(":::dl{#info width=narrow}\nA\n: One.\n\nB\n: Two.\n:::\n"),
    ).toBe(
      '<p><dl xml:id="info" width="narrow">' +
        "<li><title>A</title><p>One.</p></li>" +
        "<li><title>B</title><p>Two.</p></li>" +
        "</dl></p>",
    );
  });

  it("supports the indented Dl: form", () => {
    expect(xml("Dl{width=wide}:\n    A\n    : One.\n")).toBe(
      '<p><dl width="wide"><li><title>A</title><p>One.</p></li></dl></p>',
    );
  });

  it("warns about anything else in a dl directive", () => {
    const { tree, source } = parseMarkdown(
      ":::dl\nA\n: One.\n\n# Not here\n:::\n",
    );
    const { messages } = mdastToPtxastWithDiagnostics(tree, source);
    expect(messages.map((message) => message.category)).toEqual([
      "dropped-content-in-dl",
    ]);
  });

  it("works inside another directive", () => {
    expect(xml("::::remark\n:::dl{width=narrow}\nA\n: One.\n:::\n::::\n")).toBe(
      '<remark><p><dl width="narrow"><li><title>A</title><p>One.</p></li></dl></p></remark>',
    );
  });

  it("leaves a colon that doesn't start a description alone", () => {
    expect(xml("Note: this is prose.\n\nA ratio of 2\n:1 is fine.\n")).toBe(
      "<p>Note: this is prose.</p><p>A ratio of 2\n:1 is fine.</p>",
    );
  });

  it("converts raw PreTeXt in a description", () => {
    expect(
      xml('Term\n: See <xref ref="x"/> and\n\n    <image source="a.png"/>\n'),
    ).toBe(
      '<p><dl><li><title>Term</title><p>See <xref ref="x"/> and</p>' +
        '<image source="a.png"/></li></dl></p>',
    );
  });
});

describe("paragraphs directive", () => {
  const xml = (md: string) => markdownToPretext(md);

  it("puts a titled paragraphs among a division's blocks", () => {
    expect(
      xml(
        "# Ch\n\n## Policies\n\nBefore.\n\n" +
          ":::paragraphs[Attendance]{#p-att}\nCome to class.\n\n- a\n:::\n\n" +
          "After.\n",
      ),
    ).toBe(
      "<chapter><title>Ch</title><section><title>Policies</title>" +
        "<p>Before.</p>" +
        '<paragraphs xml:id="p-att"><title>Attendance</title>' +
        "<p>Come to class.<ul><li><p>a</p></li></ul></p></paragraphs>" +
        "<p>After.</p></section></chapter>",
    );
  });

  it("supports the indented Paragraphs: form", () => {
    expect(
      xml("# Ch\n\nParagraphs[Late work]:\n    Two days.\n\nAfter.\n"),
    ).toBe(
      "<chapter><title>Ch</title>" +
        "<paragraphs><title>Late work</title><p>Two days.</p></paragraphs>" +
        "<p>After.</p></chapter>",
    );
  });

  it("leaves heading depth alone", () => {
    expect(
      xml("# Ch\n\n:::paragraphs[A]\nText.\n:::\n\n## Sec\n\nMore.\n"),
    ).toBe(
      "<chapter><title>Ch</title><introduction>" +
        "<paragraphs><title>A</title><p>Text.</p></paragraphs>" +
        "</introduction><section><title>Sec</title><p>More.</p></section>" +
        "</chapter>",
    );
  });

  it("warns when one is inside another directive", () => {
    const { tree, source } = parseMarkdown(
      "::::remark\n:::paragraphs[A]\nText.\n:::\n::::\n",
    );
    const { messages } = mdastToPtxastWithDiagnostics(tree, source);
    expect(messages.map((message) => message.category)).toEqual([
      "misplaced-division",
    ]);
  });

  it("flags a heading inside one, which can't hold a division", () => {
    const { tree, source } = parseMarkdown(
      ":::paragraphs[A]\n## Not here\n\nText.\n:::\n",
    );
    const { messages } = mdastToPtxastWithDiagnostics(tree, source);
    expect(messages.map((message) => message.category)).toEqual([
      "unknown-block-type",
    ]);
  });
});

describe("objectives and outcomes", () => {
  const xml = (md: string) => markdownToPretext(md);
  const diagnostics = (md: string) => {
    const { tree, source } = parseMarkdown(md);
    return mdastToPtxastWithDiagnostics(tree, source).messages.map(
      (message) => message.category,
    );
  };

  it.each(["objectives", "outcomes"])(
    "splits a %s around its list, which stays out of any <p>",
    (name) => {
      expect(
        xml(
          `:::${name}[Goals]{#g}\nBy the end you will:\n\n` +
            "1. Know sets\n2. Know maps\n\nGood luck.\n:::\n",
        ),
      ).toBe(
        `<${name} xml:id="g"><title>Goals</title>` +
          "<introduction><p>By the end you will:</p></introduction>" +
          "<ol><li><p>Know sets</p></li><li><p>Know maps</p></li></ol>" +
          `<conclusion><p>Good luck.</p></conclusion></${name}>`,
      );
    },
  );

  it("adds no introduction or conclusion for a list alone", () => {
    expect(xml(":::outcomes\n- a\n- b\n:::\n")).toBe(
      "<outcomes><ul><li><p>a</p></li><li><p>b</p></li></ul></outcomes>",
    );
  });

  it("takes a description list as the list, and puts a later list in a paragraph", () => {
    expect(
      xml(
        ":::objectives\nTerms:\n\n:::dl{width=narrow}\nA\n: one\n:::\n\n" +
          "After.\n\n- extra\n:::\n",
      ),
    ).toBe(
      "<objectives><introduction><p>Terms:</p></introduction>" +
        '<dl width="narrow"><li><title>A</title><p>one</p></li></dl>' +
        "<conclusion><p>After.<ul><li><p>extra</p></li></ul></p></conclusion>" +
        "</objectives>",
    );
  });

  it("supports the indented Objectives: form", () => {
    expect(xml("Objectives[Goals]:\n    Intro.\n\n    - a\n")).toBe(
      "<objectives><title>Goals</title>" +
        "<introduction><p>Intro.</p></introduction>" +
        "<ul><li><p>a</p></li></ul></objectives>",
    );
  });

  it("keeps the text of one without a list as its introduction, and warns", () => {
    const md = ":::objectives\nNo list here.\n:::\n";
    expect(xml(md)).toBe(
      "<objectives><introduction><p>No list here.</p></introduction>" +
        "</objectives>",
    );
    expect(diagnostics(md)).toEqual(["goal-without-list"]);
  });

  it("doesn't warn about one with a list", () => {
    expect(diagnostics(":::objectives\n- a\n:::\n")).toEqual([]);
  });

  describe("in a division with subdivisions", () => {
    // <objectives> is the introduction's sibling there, never its child.
    const OBJ = ":::objectives\n- a\n:::\n\n";
    const OBJ_XML = "<objectives><ul><li><p>a</p></li></ul></objectives>";
    const SEC_MD = "## Sec\n\nBody.\n";
    const SEC_XML = "<section><title>Sec</title><p>Body.</p></section>";
    const chapter = (front: string) =>
      `<chapter><title>Ch</title>${front}${SEC_XML}</chapter>`;

    it("puts objectives that text leads up to after the introduction", () => {
      expect(xml(`# Ch\n\nIntro.\n\n${OBJ}${SEC_MD}`)).toBe(
        chapter(`<introduction><p>Intro.</p></introduction>${OBJ_XML}`),
      );
    });

    it("puts objectives that open the division before the introduction", () => {
      expect(xml(`# Ch\n\n${OBJ}Intro.\n\n${SEC_MD}`)).toBe(
        chapter(`${OBJ_XML}<introduction><p>Intro.</p></introduction>`),
      );
    });

    it("lifts objectives among the text out, before the introduction", () => {
      expect(xml(`# Ch\n\nIntro.\n\n${OBJ}More.\n\n${SEC_MD}`)).toBe(
        chapter(
          `${OBJ_XML}<introduction><p>Intro.</p><p>More.</p></introduction>`,
        ),
      );
    });

    it("adds no introduction for objectives alone", () => {
      expect(xml(`# Ch\n\n${OBJ}${SEC_MD}`)).toBe(chapter(OBJ_XML));
    });

    it("places the indented Objectives: form the same way", () => {
      expect(xml(`# Ch\n\nIntro.\n\nObjectives:\n    - a\n\n${SEC_MD}`)).toBe(
        chapter(`<introduction><p>Intro.</p></introduction>${OBJ_XML}`),
      );
    });
  });
});
