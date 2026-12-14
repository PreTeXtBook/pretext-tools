/**
 * Tests for ptxast-to-mdast and ptxastToMarkdown.
 *
 * Uses builders from @pretextbook/ptxast to construct xast nodes.
 */

import { describe, it, expect } from "vitest";
import { ptxastToMdast } from "./ptxast-to-mdast.js";
import { ptxastToMarkdown } from "./ptxast-util-to-mdast.js";
import type { Root } from "xast";
import { fromXml } from "xast-util-from-xml";
import {
  text,
  em,
  alert,
  c,
  m,
  me,
  men,
  p,
  ol,
  ul,
  li,
  title,
  section,
  subsection,
  chapter,
  theorem,
  definition,
  remark,
  example,
  proof,
  statement,
} from "@pretextbook/ptxast";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkDirective from "remark-directive";
import { markdownToPretext, remarkPretext } from "@pretextbook/remark-pretext";
import type { Element } from "xast";

//  Helpers ─

function md(root: Root): string {
  return ptxastToMarkdown(root).trim();
}

function parseMarkdownToXast(markdown: string): Root {
  const processor = unified()
    .use(remarkParse)
    .use(remarkDirective)
    .use(remarkPretext);
  const mdast = processor.parse(markdown);
  return processor.runSync(mdast, { value: markdown }) as unknown as Root;
}

function nodeNameCounts(root: Root): Map<string, number> {
  const counts = new Map<string, number>();
  const stack: unknown[] = [root];

  while (stack.length > 0) {
    const current = stack.pop() as {
      type?: unknown;
      name?: unknown;
      children?: unknown;
    };
    if (!current || typeof current !== "object") continue;
    if (current.type === "element" && typeof current.name === "string") {
      counts.set(
        current.name as string,
        (counts.get(current.name as string) ?? 0) + 1,
      );
    }
    if (Array.isArray(current.children)) {
      for (let i = current.children.length - 1; i >= 0; i -= 1) {
        stack.push(current.children[i]);
      }
    }
  }

  return counts;
}

function root(...children: Root["children"]): Root {
  return { type: "root", children };
}

/** Build a raw xast element for division types without a dedicated builder. */
function elRaw(
  name: string,
  children: Root["children"],
  attributes: Record<string, string> = {},
): Element {
  return { type: "element", name, attributes, children } as unknown as Element;
}

//  Plain text & paragraphs

describe("paragraphs and inline", () => {
  it("converts a simple paragraph", () => {
    const xast = root(p([text("Hello world")]));
    const result = ptxastToMdast(xast);
    expect(result.type).toBe("root");
    expect(result.children).toHaveLength(1);
    expect(result.children[0]).toMatchObject({ type: "paragraph" });
  });

  it("converts em (emphasis)", () => {
    const xast = root(p([text("See "), em([text("this")])]));
    expect(md(xast)).toBe("See *this*");
  });

  it("converts alert (strong)", () => {
    const xast = root(p([alert([text("Warning")])]));
    expect(md(xast)).toContain("**Warning**");
  });

  it("converts inline code (c)", () => {
    const xast = root(p([c("npm install")]));
    expect(md(xast)).toContain("`npm install`");
  });

  it("converts inline math (m)", () => {
    const xast = root(p([m("x^2")]));
    expect(md(xast)).toContain("$x^2$");
  });
});

//  Display math

describe("display math", () => {
  it("converts me to display math block", () => {
    const xast = root(me("a^2 + b^2 = c^2"));
    const result = ptxastToMdast(xast);
    expect(result.children[0]).toMatchObject({
      type: "math",
      value: "a^2 + b^2 = c^2",
    });
    expect(md(xast)).toContain("$$");
    expect(md(xast)).toContain("a^2 + b^2 = c^2");
  });

  it("converts men to display math block", () => {
    const xast = root(men("e = mc^2"));
    expect(ptxastToMdast(xast).children[0]).toMatchObject({ type: "math" });
  });

  it("converts md value form to display math block", () => {
    // Single-line md: text child
    const xast = root({
      type: "element",
      name: "md",
      attributes: {},
      children: [{ type: "text", value: "a=b" }],
    } as Element);
    expect(ptxastToMdast(xast).children[0]).toMatchObject({
      type: "math",
      value: "a=b",
    });
  });

  it("converts mdn mrow-children form to display math block", () => {
    const mdn = {
      type: "element" as const,
      name: "mdn",
      attributes: {},
      children: [
        {
          type: "element" as const,
          name: "mrow",
          attributes: {},
          children: [{ type: "text" as const, value: "a=b" }],
        },
        {
          type: "element" as const,
          name: "mrow",
          attributes: {},
          children: [{ type: "text" as const, value: "c=d" }],
        },
      ],
    };
    const xast = root(mdn as Element);
    const result = ptxastToMdast(xast);
    const expected = ["a=b", "c=d"].join(" \\\\\n");
    expect(result.children[0]).toMatchObject({ type: "math", value: expected });
  });
});

//  Lists ─

describe("lists", () => {
  it("converts ul to unordered list", () => {
    const xast = root(ul([li([p([text("Alpha")])]), li([p([text("Beta")])])]));
    const result = ptxastToMdast(xast);
    expect(result.children[0]).toMatchObject({ type: "list", ordered: false });
    const output = md(xast);
    expect(output).toContain("* Alpha");
    expect(output).toContain("* Beta");
  });

  it("converts ol to ordered list", () => {
    const xast = root(
      ol([li([p([text("First")])]), li([p([text("Second")])])]),
    );
    const result = ptxastToMdast(xast);
    expect(result.children[0]).toMatchObject({ type: "list", ordered: true });
  });
});

//  Code / program

describe("program", () => {
  it("converts program to fenced code with language", () => {
    const prog = {
      type: "element" as const,
      name: "program",
      attributes: { language: "python" },
      children: [{ type: "text" as const, value: "x = 1" }],
    } as Element;
    const output = md(root(prog));
    expect(output).toContain("```python");
    expect(output).toContain("x = 1");
  });

  it("converts program without language", () => {
    const prog = {
      type: "element" as const,
      name: "program",
      attributes: {},
      children: [{ type: "text" as const, value: "hello" }],
    } as Element;
    expect(md(root(prog))).toContain("```");
  });
});

//  Divisions  headings ─

describe("divisions", () => {
  it("converts a top-level section to a depth-1 heading, relative to itself", () => {
    const xast = root(
      section([title([text("Introduction")]), p([text("Body text.")])], {
        "xml:id": "sec-intro",
      }),
    );
    const result = ptxastToMdast(xast);
    expect(result.children[0]).toMatchObject({ type: "heading", depth: 1 });
    const h = result.children[0] as {
      type: string;
      depth: number;
      children: { value: string }[];
    };
    expect(h.children[0].value).toBe("Introduction");
    expect(result.children[1]).toMatchObject({ type: "paragraph" });
    const output = md(xast);
    expect(output).toContain("division: section");
    expect(output).toContain("# Introduction");
    expect(output).toContain("Body text.");
  });

  it("converts nested section/subsection to headings at correct relative depths", () => {
    const xast = root(
      section([
        title([text("Section")]),
        subsection([title([text("Sub")]), p([text("Content.")])]),
      ]),
    );
    const output = md(xast);
    expect(output).toContain("# Section");
    expect(output).toContain("## Sub");
  });

  it("preserves xml:id as heading data", () => {
    const xast = root(
      section([title([text("Main")])], { "xml:id": "sec-main" }),
    );
    const result = ptxastToMdast(xast);
    const heading = result.children[0] as { data?: { id?: string } };
    expect(heading.data?.id).toBe("sec-main");
  });

  it("converts chapter to depth-1 heading", () => {
    const xast = root(chapter([title([text("Chapter One")])]));
    const result = ptxastToMdast(xast);
    expect(result.children[0]).toMatchObject({ type: "heading", depth: 1 });
    expect(md(xast)).toContain("# Chapter One");
  });

  it("omits frontmatter when the top-level division is chapter", () => {
    const xast = root(chapter([title([text("Chapter One")])]));
    expect(md(xast)).not.toContain("division:");
  });

  it("converts part > chapter > section to headings at depths 1/2/3 with frontmatter", () => {
    const partEl = {
      type: "element" as const,
      name: "part",
      attributes: {},
      children: [
        title([text("Part One")]),
        chapter([
          title([text("Chapter One")]),
          section([title([text("Section One")])]),
        ]),
      ],
    } as unknown as Element;
    const xast = root(partEl);
    const output = md(xast);
    expect(output).toContain("division: part");
    expect(output).toContain("# Part One");
    expect(output).toContain("## Chapter One");
    expect(output).toContain("### Section One");
  });
});

//  Section-like divisions and frontmatter attributes ─

describe("section-like divisions and frontmatter attributes", () => {
  it("emits division: worksheet and flattens nested paragraphs to a heading", () => {
    const xast = root(
      elRaw("worksheet", [
        title([text("Worksheet on Limits")]),
        elRaw("paragraphs", [title([text("Part A")]), p([text("Some text.")])]),
      ]),
    );
    const output = md(xast);
    expect(output).toContain("division: worksheet");
    expect(output).toContain("# Worksheet on Limits");
    expect(output).toContain("## Part A");
    expect(output).toContain("Some text.");
  });

  it("emits division: appendix nesting like chapter (section, then subsection)", () => {
    const xast = root(
      elRaw("appendix", [
        title([text("Appendix")]),
        section([title([text("Sec")]), subsection([title([text("Sub")])])]),
      ]),
    );
    const output = md(xast);
    expect(output).toContain("division: appendix");
    expect(output).toContain("# Appendix");
    expect(output).toContain("## Sec");
    expect(output).toContain("### Sub");
  });

  it("emits xmlid/label/component frontmatter from the top-level division attributes", () => {
    const xast = root(
      section([title([text("Title")])], {
        "xml:id": "my-id",
        label: "my-label",
        component: "my-component",
      }),
    );
    const output = md(xast);
    expect(output).toContain("division: section");
    expect(output).toContain("xmlid: my-id");
    expect(output).toContain("label: my-label");
    expect(output).toContain("component: my-component");
  });

  it("round-trips xmlid/label/component through markdown frontmatter", () => {
    const xast = root(
      section([title([text("Title")])], {
        "xml:id": "my-id",
        label: "my-label",
        component: "my-component",
      }),
    );
    const markdown = ptxastToMarkdown(xast);
    const reparsed = parseMarkdownToXast(markdown);
    const sectionEl = reparsed.children[0] as Element;
    expect(sectionEl.attributes).toEqual({
      "xml:id": "my-id",
      label: "my-label",
      component: "my-component",
    });
  });

  it("a root-level introduction has no heading, just frontmatter + flat content", () => {
    const xast = root(
      elRaw("introduction", [p([text("This chapter begins by...")])]),
    );
    const output = md(xast);
    expect(output).toMatch(/^---\ndivision: introduction\n---/);
    expect(output).not.toContain("#");
    expect(output).toContain("This chapter begins by...");
  });

  it("round-trips a root-level introduction back to an <introduction> element", () => {
    const xast = root(
      elRaw("introduction", [p([text("Body.")])], { "xml:id": "intro-1" }),
    );
    const markdown = ptxastToMarkdown(xast);
    const reparsed = parseMarkdownToXast(markdown);
    const introEl = reparsed.children[0] as Element;
    expect(introEl.name).toBe("introduction");
    expect(introEl.attributes["xml:id"]).toBe("intro-1");
  });

  it("a nested introduction (inside a chapter) keeps its content without a heading", () => {
    const xast = root(
      chapter([
        title([text("Chapter One")]),
        elRaw("introduction", [p([text("Intro text.")])]),
        p([text("Main text.")]),
      ]),
    );
    const output = md(xast);
    expect(output).toContain("# Chapter One");
    expect(output).toContain("Intro text.");
    expect(output).toContain("Main text.");
    expect(output).not.toContain("division: introduction");
  });
});

//  Theorem-like directives ─

describe("theorem-like blocks", () => {
  it("converts theorem with title and statement to container directive", () => {
    const xast = root(
      theorem(
        [
          title([text("Pythagorean Theorem")]),
          statement([p([text("For a right triangle.")])]),
        ],
        { "xml:id": "thm-pyth" },
      ),
    );
    const result = ptxastToMdast(xast);
    expect(result.children[0]).toMatchObject({
      type: "containerDirective",
      name: "theorem",
    });
    const output = md(xast);
    expect(output).toContain(":::theorem[Pythagorean Theorem]{#thm-pyth}");
    expect(output).toContain("For a right triangle.");
  });

  it("converts theorem with nested proof", () => {
    const xast = root(
      theorem([
        statement([p([text("The claim.")])]),
        proof([p([text("The proof.")])]),
      ]),
    );
    const output = md(xast);
    expect(output).toContain("::::theorem");
    expect(output).toContain(":::proof");
    expect(output).toContain("The proof.");
  });

  it("converts definition (definition-like) with statement", () => {
    const xast = root(
      definition([
        title([text("Prime")]),
        statement([p([text("A prime number.")])]),
      ]),
    );
    const output = md(xast);
    expect(output).toContain(":::definition[Prime]");
    expect(output).toContain("A prime number.");
  });
});

//  Remark-like / proof-like directives

describe("remark-like and proof-like blocks", () => {
  it("converts proof without statement wrapper", () => {
    const xast = root(proof([p([text("QED.")])]));
    const result = ptxastToMdast(xast);
    expect(result.children[0]).toMatchObject({
      type: "containerDirective",
      name: "proof",
    });
    expect(md(xast)).toContain(":::proof");
    expect(md(xast)).toContain("QED.");
  });

  it("converts remark block", () => {
    const xast = root(remark([p([text("Note this.")])]));
    expect(md(xast)).toContain(":::remark");
  });

  it("converts example block with title", () => {
    const xast = root(
      example([title([text("My Example")]), p([text("Example body.")])]),
    );
    const output = md(xast);
    expect(output).toContain(":::example[My Example]");
    expect(output).toContain("Example body.");
  });
});

//  Structural container nodes are transparent ─

describe("structural containers (pretext/book/article)", () => {
  it("recurses through book > chapter without emitting a book heading", () => {
    const book = {
      type: "element" as const,
      name: "book",
      attributes: {},
      children: [chapter([title([text("Chapter One")]), p([text("Body.")])])],
    } as Element;
    const xast = root(book);
    const result = ptxastToMdast(xast);
    expect(result.children).toHaveLength(2);
    expect(result.children[0]).toMatchObject({ type: "heading", depth: 1 });
  });

  it("recurses through pretext > article > section", () => {
    const pretext = {
      type: "element" as const,
      name: "pretext",
      attributes: {},
      children: [
        {
          type: "element" as const,
          name: "article",
          attributes: {},
          children: [section([title([text("Section")])])],
        },
      ],
    } as Element;
    const xast = root(pretext);
    const output = md(xast);
    expect(output).toContain("# Section");
  });
});

describe("unknown node handling", () => {
  it("skips unknown block element names", () => {
    const figure = {
      type: "element" as const,
      name: "figure",
      attributes: {},
      children: [],
    } as Element;
    const xast = root(figure, p([text("After unknown.")]));
    const result = ptxastToMdast(xast);
    expect(result.children).toHaveLength(1);
    expect(result.children[0]).toMatchObject({ type: "paragraph" });
  });

  it("skips unknown inline element names", () => {
    const unknown = {
      type: "element" as const,
      name: "kbd",
      attributes: { name: "enter" },
      children: [],
    } as Element;
    const xast = root(p([text("before "), unknown, text(" after")]));
    const result = ptxastToMdast(xast);
    const para = result.children[0] as { children: { value: string }[] };
    expect(para.children).toHaveLength(2);
    expect(para.children[0].value).toBe("before ");
    expect(para.children[1].value).toBe(" after");
  });
});

describe("heading attributes and cross-references", () => {
  const xref = (
    attributes: Record<string, string>,
    children: Element["children"] = [],
  ) =>
    ({
      type: "element" as const,
      name: "xref",
      attributes,
      children,
    }) as Element;

  const nested = (
    attributes: Record<string, string>,
    ...content: Element["children"]
  ) =>
    root(
      chapter([
        title([text("Top")]),
        section([title([text("Sub")]), ...content], attributes),
      ]),
    );

  it("writes an id on a heading", () => {
    expect(ptxastToMarkdown(nested({ "xml:id": "sec_a:b" }))).toContain(
      "## Sub {#sec_a:b}\n",
    );
  });

  it("writes other attributes after the id", () => {
    expect(
      ptxastToMarkdown(nested({ "xml:id": "a", label: "x", component: "y" })),
    ).toContain('## Sub {#a label="x" component="y"}\n');
  });

  it("leaves the outermost division's attributes to the frontmatter", () => {
    const xast = root(
      section([title([text("Top")])], { "xml:id": "a", label: "x" }),
    );
    expect(ptxastToMarkdown(xast)).toBe(
      "---\ndivision: section\nxmlid: a\nlabel: x\n---\n\n# Top\n",
    );
  });

  it("writes an xref as a link to its id", () => {
    const xast = root(
      p([
        xref({ ref: "a" }),
        text(" and "),
        xref({ ref: "b" }, [text("this")]),
      ]),
    );
    expect(ptxastToMarkdown(xast)).toBe("[](#a) and [this](#b)\n");
  });

  it.each([
    ["a text style", { ref: "a", text: "global" }],
    ["a list of ids", { ref: "a b" }],
    ["a comma-separated list", { ref: "a,b" }],
    ["a range", { first: "a", last: "b" }],
  ])("drops an xref with %s", (_name, attributes) => {
    const xast = root(p([text("a"), xref(attributes), text("b")]));
    expect(ptxastToMarkdown(xast)).toBe("ab\n");
  });

  it("round-trips through markdown and back", () => {
    const xast = nested(
      { "xml:id": "sec:a", label: "x" },
      p([
        xref({ ref: "sec:a" }),
        text(" and "),
        xref({ ref: "b" }, [text("c")]),
      ]),
    );

    const reparsed = parseMarkdownToXast(ptxastToMarkdown(xast));
    const sec = (reparsed.children[0] as Element).children.find(
      (child) => (child as Element).name === "section",
    ) as Element;
    expect(sec.attributes).toEqual({ "xml:id": "sec:a", label: "x" });

    const para = sec.children[1] as Element;
    expect(para.children).toMatchObject([
      { name: "xref", attributes: { ref: "sec:a" }, children: [] },
      { type: "text", value: " and " },
      {
        name: "xref",
        attributes: { ref: "b" },
        children: [{ type: "text", value: "c" }],
      },
    ]);
  });
});

describe("frontmatter round-trip (xast -> markdown -> xast)", () => {
  it("preserves a section-rooted document through markdown and back", () => {
    const xast = root(
      section([
        title([text("Top Section")]),
        p([text("Body.")]),
        subsection([title([text("Sub")]), p([text("Nested body.")])]),
      ]),
    );

    const markdown = ptxastToMarkdown(xast);
    expect(markdown).toMatch(/^---\ndivision: section\n---/);

    const reparsed = parseMarkdownToXast(markdown);
    const counts = nodeNameCounts(reparsed);
    expect(counts.get("section")).toBe(1);
    expect(counts.get("subsection")).toBe(1);
    expect(counts.get("chapter")).toBeUndefined();
  });
});

describe("semantic round-trip (xast -> markdown -> xast)", () => {
  it("preserves major theorem-like and list structure", () => {
    const xast = root(
      section(
        [
          title([text("Round Trip")]),
          theorem(
            [
              title([text("Key Result")]),
              statement([
                p([
                  text("If "),
                  em([text("x")]),
                  text(" then "),
                  m("x^2"),
                  text("."),
                ]),
              ]),
              proof([p([text("Direct.")])]),
            ],
            { "xml:id": "thm-rt" },
          ),
          ol([li([p([text("First")])]), li([p([text("Second")])])]),
        ],
        { "xml:id": "sec-rt" },
      ),
    );

    const markdown = ptxastToMarkdown(xast);
    const reparsed = parseMarkdownToXast(markdown);
    const counts = nodeNameCounts(reparsed);

    expect(counts.get("section")).toBe(1);
    expect(counts.get("theorem")).toBe(1);
    expect(counts.get("statement")).toBe(1);
    expect(counts.get("proof")).toBe(1);
    expect(counts.get("ol")).toBe(1);
    expect(counts.get("li")).toBe(2);
    expect(counts.get("m")).toBe(1);
  });
});

describe("semantic round-trip (xml -> xast -> markdown -> xast)", () => {
  it("preserves core structure and xml:id for theorem-like blocks", () => {
    const xml =
      '<section xml:id="sec-xml"><title>XML Route</title><theorem xml:id="thm-xml"><title>Main</title><statement><p>If <m>x^2</m> then done.</p></statement><proof><p>Direct proof.</p></proof></theorem><ol><li><p>One</p></li><li><p>Two</p></li></ol></section>';

    const parsed = fromXml(xml);
    const markdown = ptxastToMarkdown(parsed);
    const reparsed = parseMarkdownToXast(markdown);
    const counts = nodeNameCounts(reparsed);

    expect(counts.get("section")).toBe(1);
    expect(counts.get("theorem")).toBe(1);
    expect(counts.get("statement")).toBe(1);
    expect(counts.get("proof")).toBe(1);
    expect(counts.get("ol")).toBe(1);
    expect(counts.get("li")).toBe(2);
    expect(counts.get("m")).toBe(1);

    const sectionEl = reparsed.children.find(
      (node) => node.type === "element" && (node as Element).name === "section",
    ) as Element | undefined;
    // The outer section's xml:id round-trips via the `xmlid:` frontmatter field.
    expect(sectionEl?.attributes?.["xml:id"]).toBe("sec-xml");
    if (sectionEl) {
      const theoremEl = sectionEl.children.find(
        (node) =>
          node.type === "element" && (node as Element).name === "theorem",
      ) as Element | undefined;
      expect(theoremEl?.attributes?.["xml:id"]).toBe("thm-xml");
    }
  });
});

describe("tables", () => {
  const fromPtx = (xml: string) => md(fromXml(xml) as Root);

  it("writes a tabular as a pipe table", () => {
    expect(
      fromPtx(
        '<tabular><row header="yes"><cell>A</cell><cell>B</cell></row>' +
          "<row><cell><em>1</em></cell><cell><m>|x|</m></cell></row></tabular>",
      ),
    ).toBe("| A   | B     |\n| --- | ----- |\n| *1* | $|x|$ |");
  });

  it("gives a header-less tabular an empty header row", () => {
    expect(
      fromPtx("<tabular><row><cell>1</cell><cell>2</cell></row></tabular>"),
    ).toBe("|   |   |\n| - | - |\n| 1 | 2 |");
  });

  it("takes alignment from the tabular and its cols", () => {
    expect(
      fromPtx(
        '<tabular halign="right"><col halign="left"/><col/><col halign="center"/>' +
          "<row><cell>a</cell><cell>b</cell><cell>c</cell></row></tabular>",
      ),
    ).toBe("|    |    |     |\n| :- | -: | :-: |\n| a  |  b |  c  |");
  });

  it("puts cell content on one line and escapes pipes", () => {
    expect(
      fromPtx(
        '<tabular>\n  <row header="yes">\n    <cell>\n      long\n      text\n    </cell>\n  </row>\n' +
          "  <row><cell>a | b</cell></row>\n</tabular>",
      ),
    ).toBe("| long text |\n| --------- |\n| a \\| b    |");
  });

  it("writes a table as a :::table directive", () => {
    expect(
      fromPtx(
        '<table xml:id="tbl-res"><title>Results</title><tabular>' +
          '<row header="yes"><cell>A</cell></row><row><cell>1</cell></row>' +
          "</tabular></table>",
      ),
    ).toBe(":::table[Results]{#tbl-res}\n| A |\n| - |\n| 1 |\n:::");
  });

  it.each([
    ["a border", '<tabular top="major"><row><cell>a</cell></row></tabular>'],
    [
      "a column width",
      '<tabular><col width="30%"/><row><cell>a</cell></row></tabular>',
    ],
    ["a colspan", '<tabular><row><cell colspan="2">a</cell></row></tabular>'],
    [
      "a later header row",
      '<tabular><row><cell>a</cell></row><row header="yes"><cell>b</cell></row></tabular>',
    ],
    [
      "a vertical header",
      '<tabular><row header="vertical"><cell>a</cell></row></tabular>',
    ],
    [
      "block content in a cell",
      "<tabular><row><cell><p>a</p></cell></row></tabular>",
    ],
    [
      "inline markup with no Markdown form",
      "<tabular><row><cell><q>a</q></cell></row></tabular>",
    ],
  ])("keeps a tabular with %s as raw PreTeXt", (_, xml) => {
    const markdown = fromPtx(xml);
    expect(markdown).toMatch(/^<tabular[^>]*>\n/);
    expect(markdown).toMatch(/\n<\/tabular>$/);
    // ...and reading it back gives the same tabular, not a paragraph.
    const back = parseMarkdownToXast(markdown).children[0] as Element;
    expect(back.name).toBe("tabular");
  });
});

describe("table round-trip (markdown -> xast -> markdown)", () => {
  it.each([
    ["a plain table", "| A | B |\n| - | - |\n| 1 | 2 |"],
    ["a header-less table", "|   |   |\n| - | - |\n| 1 | 2 |"],
    [
      "mixed alignment",
      "| A  |  B  |  C |\n| :- | :-: | -: |\n| 1  |  2  |  3 |",
    ],
    [
      "inline markup",
      "| *a* | **b** | `c` | $|x|$ | [t](#id) |\n| --- | ----- | --- | ----- | -------- |\n| 1   | 2     | 3   | 4     | 5        |",
    ],
    ["a titled table", ":::table[Results]{#tbl-res}\n| A |\n| - |\n| 1 |\n:::"],
  ])("%s", (_, markdown) => {
    expect(md(parseMarkdownToXast(markdown))).toBe(markdown);
  });
});

describe("description lists", () => {
  const toMarkdown = (xml: string) =>
    ptxastToMarkdown(fromXml(xml) as unknown as Root);

  it("writes a dl as a definition list", () => {
    expect(
      toMarkdown(
        "<p><dl><li><title>Office hours</title><p>Tuesdays.</p></li>" +
          "<li><title>Textbook</title><p><em>DMOI</em>.</p></li></dl></p>",
      ),
    ).toBe("Office hours\n:   Tuesdays.\n\nTextbook\n:   *DMOI*.\n");
  });

  it("puts the dl's attributes on a directive around it", () => {
    expect(
      toMarkdown(
        '<p><dl width="narrow"><li><title>A</title><p>One.</p></li></dl></p>',
      ),
    ).toBe(':::dl{width="narrow"}\nA\n:   One.\n:::\n');
  });

  it("puts an item's id on its term", () => {
    expect(
      toMarkdown(
        '<p><dl><li xml:id="a"><title>A</title><p>One.</p></li></dl></p>',
      ),
    ).toBe("A {#a}\n:   One.\n");
  });

  it("keeps the text of a paragraph around its list", () => {
    expect(toMarkdown("<p>Before:<ul><li><p>a</p></li></ul>After.</p>")).toBe(
      "Before:\n\n* a\n\nAfter.\n",
    );
  });

  it.each([
    [
      "a plain list",
      "<p><dl><li><title>A</title><p>One.</p></li>" +
        "<li><title>B</title><p>Two.</p></li></dl></p>",
    ],
    [
      "a width",
      '<p><dl width="wide"><li><title>A</title><p>One.</p></li></dl></p>',
    ],
    [
      "an item id",
      '<p><dl><li xml:id="a"><title>A <m>x</m></title><p>One.</p></li></dl></p>',
    ],
    [
      "several blocks in an item",
      "<p><dl><li><title>A</title><p>One.</p>" +
        "<p>Two.<ol><li><p>x</p></li></ol></p></li>" +
        "<li><title>B</title><p>Three.</p></li></dl></p>",
    ],
    [
      "a list after text",
      "<p>Intro:<dl><li><title>A</title><p>One.</p></li></dl></p>",
    ],
  ])("round-trips %s", (_, xml) => {
    const chapter = `<chapter><title>T</title>${xml}</chapter>`;
    expect(markdownToPretext(toMarkdown(chapter))).toBe(chapter);
  });
});

describe("paragraphs", () => {
  const toMarkdown = (xml: string) =>
    ptxastToMarkdown(fromXml(xml) as unknown as Root);
  const PARAGRAPHS =
    '<paragraphs xml:id="a"><title>A</title><p>One.</p></paragraphs>';

  it("writes a paragraphs above the bottom of the hierarchy as a heading that skips a level", () => {
    expect(toMarkdown(`<chapter><title>T</title>${PARAGRAPHS}</chapter>`)).toBe(
      "# T\n\n### A {#a}\n\nOne.\n",
    );
    expect(
      toMarkdown(
        "<chapter><title>T</title><section><title>S</title>" +
          `${PARAGRAPHS}</section></chapter>`,
      ),
    ).toBe("# T\n\n## S\n\n#### A {#a}\n\nOne.\n");
  });

  it("keeps the heading after the division's own blocks", () => {
    expect(
      toMarkdown(
        `<chapter><title>T</title><p>Before.</p>${PARAGRAPHS}</chapter>`,
      ),
    ).toBe("# T\n\nBefore.\n\n### A {#a}\n\nOne.\n");
  });

  it("writes them all as directives when a block follows any of them", () => {
    expect(
      toMarkdown(
        `<chapter><title>T</title>${PARAGRAPHS}<p>Mid.</p>` +
          "<paragraphs><title>B</title><p>Two.</p></paragraphs></chapter>",
      ),
    ).toBe(
      "# T\n\n:::paragraphs[A]{#a}\nOne.\n:::\n\nMid.\n\n" +
        ":::paragraphs[B]\nTwo.\n:::\n",
    );
  });

  it("writes one in a conclusion as a directive, since a heading there would join the last subdivision", () => {
    expect(
      toMarkdown(
        "<chapter><title>T</title><section><title>S</title><p>B.</p>" +
          `</section><conclusion>${PARAGRAPHS}</conclusion></chapter>`,
      ),
    ).toBe("# T\n\n## S\n\nB.\n\n:::paragraphs[A]{#a}\nOne.\n:::\n");
  });

  it("writes one with other blocks beside it as a directive", () => {
    expect(
      toMarkdown(
        `<worksheet><title>T</title>${PARAGRAPHS}<p>After.</p></worksheet>`,
      ),
    ).toBe(
      "---\ndivision: worksheet\n---\n\n" +
        "# T\n\n:::paragraphs[A]{#a}\nOne.\n:::\n\nAfter.\n",
    );
  });

  it("keeps the heading where it reads back as a paragraphs", () => {
    expect(
      toMarkdown(`<worksheet><title>T</title>${PARAGRAPHS}</worksheet>`),
    ).toBe("---\ndivision: worksheet\n---\n\n# T\n\n## A {#a}\n\nOne.\n");
  });

  it.each([
    ["in a chapter", `<chapter><title>T</title>${PARAGRAPHS}</chapter>`],
    [
      "after blocks of a chapter, beside another",
      `<chapter><title>T</title><p>Before.</p>${PARAGRAPHS}` +
        "<paragraphs><title>B</title><p>Two.</p></paragraphs></chapter>",
    ],
    [
      "in an introduction before a section",
      "<chapter><title>T</title><introduction><p>I.</p>" +
        `${PARAGRAPHS}</introduction>` +
        "<section><title>S</title><p>B.</p></section></chapter>",
    ],
    [
      "with blocks after it and another paragraphs",
      `<chapter><title>T</title>${PARAGRAPHS}<p>Mid.</p>` +
        "<paragraphs><title>B</title><p>Two.</p></paragraphs></chapter>",
    ],
    [
      "between blocks of a section",
      "<chapter><title>T</title><section><title>S</title><p>Before.</p>" +
        `${PARAGRAPHS}<p>After.</p></section></chapter>`,
    ],
    [
      "followed by a block in a worksheet",
      `<worksheet><title>T</title>${PARAGRAPHS}<p>After.</p></worksheet>`,
    ],
    [
      "alone in a worksheet",
      `<worksheet><title>T</title>${PARAGRAPHS}</worksheet>`,
    ],
    [
      "below a subsubsection",
      "<chapter><title>T</title><section><title>S</title>" +
        "<subsection><title>SS</title><subsubsection><title>SSS</title>" +
        `${PARAGRAPHS}</subsubsection></subsection></section></chapter>`,
    ],
  ])("round-trips a paragraphs %s", (_, xml) => {
    expect(markdownToPretext(toMarkdown(xml))).toBe(xml);
  });
});

describe("objectives and outcomes", () => {
  const toMarkdown = (xml: string) =>
    ptxastToMarkdown(fromXml(xml) as unknown as Root);
  const OBJECTIVES =
    '<objectives xml:id="g"><title>Goals</title>' +
    "<introduction><p>By the end:</p></introduction>" +
    "<ol><li><p>Sets</p></li><li><p>Maps</p></li></ol>" +
    "<conclusion><p>Good luck.</p></conclusion></objectives>";

  it("writes the introduction and conclusion as plain blocks around the list", () => {
    expect(toMarkdown(`<chapter><title>T</title>${OBJECTIVES}</chapter>`)).toBe(
      "# T\n\n:::objectives[Goals]{#g}\nBy the end:\n\n1. Sets\n2. Maps\n\n" +
        "Good luck.\n:::\n",
    );
  });

  it.each([
    ["an objectives", `${OBJECTIVES}<p>Body.</p>`],
    [
      "an outcomes after the body",
      "<p>Body.</p><outcomes><ul><li><p>a</p></li></ul></outcomes>",
    ],
    [
      "a description list",
      "<objectives><introduction><p>Terms:</p></introduction>" +
        "<dl><li><title>A</title><p>One.</p></li></dl></objectives>",
    ],
  ])("round-trips %s", (_, xml) => {
    const chapter = `<chapter><title>T</title>${xml}</chapter>`;
    expect(markdownToPretext(toMarkdown(chapter))).toBe(chapter);
  });

  it.each([
    ["before", OBJECTIVES + "<introduction><p>Intro.</p></introduction>"],
    ["after", "<introduction><p>Intro.</p></introduction>" + OBJECTIVES],
  ])(
    "round-trips objectives %s the introduction of a chapter with sections",
    (_, front) => {
      const chapter =
        `<chapter><title>T</title>${front}` +
        "<section><title>S</title><p>Body.</p></section></chapter>";
      expect(markdownToPretext(toMarkdown(chapter))).toBe(chapter);
    },
  );
});
