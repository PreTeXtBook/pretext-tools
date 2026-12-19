import { describe, expect, it } from "vitest";
import {
  CompletionItemKind,
  InsertTextFormat,
  TextEdit,
  type CompletionItem,
  type Range,
} from "vscode-languageserver-types";
import { getPretextCompletions } from "./get-completions";
import type { CompletionSchema } from "./types";

const text = "<book>\n <";
const position = { line: 1, character: 2 };

/** The range an item edits, which it gives as a plain `TextEdit`. */
function editRange(item: CompletionItem | undefined): Range {
  const edit = item?.textEdit;
  if (!edit || !TextEdit.is(edit)) {
    throw new Error(`${item?.label ?? "no item"}: expected a TextEdit`);
  }
  return edit.range;
}

describe("getPretextCompletions schema fallback", () => {
  it("uses bundled default dev schema when schema is omitted", async () => {
    const items = await getPretextCompletions({
      text,
      position,
    });

    expect(items).not.toBeNull();
    expect(items?.some((item) => item.label === "<chapter>")).toBe(true);
  });

  it("uses provided schema when explicitly supplied", async () => {
    const customSchema: CompletionSchema = {
      elementChildren: {
        book: {
          elements: ["custom-element"],
          attributes: [],
        },
        "custom-element": {
          elements: [],
          attributes: [],
        },
      },
    };

    const items = await getPretextCompletions({
      text,
      position,
      schema: customSchema,
    });

    expect(items).not.toBeNull();
    expect(items?.some((item) => item.label === "<custom-element")).toBe(true);
    expect(items?.some((item) => item.label === "<chapter>")).toBe(false);
  });
});

describe("getPretextCompletions sort order", () => {
  // Editors rank equally good matches by sortText, filling in the label when
  // an item has none, so that is the key a curated element has to win on.
  const sortKey = (item: { label: string; sortText?: string }) =>
    item.sortText ?? item.label;

  it.each([
    ["<q>", "<quantity"],
    ["<md>", "<mdash"],
  ])("ranks %s ahead of %s", async (curated, generic) => {
    const items = await getPretextCompletions({
      text: "<p>Some text <",
      position: { line: 0, character: 14 },
    });

    const find = (label: string) => items?.find((item) => item.label === label);
    expect(find(curated)).toBeDefined();
    expect(find(generic)).toBeDefined();
    expect(sortKey(find(curated)!) < sortKey(find(generic)!)).toBe(true);
  });

  it("gives every element completion a sortText", async () => {
    const items = await getPretextCompletions({
      text: "<p>Some text <",
      position: { line: 0, character: 14 },
    });

    const elements = items?.filter((item) => !item.label.startsWith("</"));
    expect(elements?.length).toBeGreaterThan(0);
    expect(elements?.every((item) => item.sortText)).toBe(true);
  });
});

describe("getPretextCompletions at the start of a line", () => {
  it("offers element snippets for a `<` typed in column 0", async () => {
    const items = await getPretextCompletions({
      text: '<article xml:id="a">\n<title>T</title>\n<',
      position: { line: 2, character: 1 },
    });
    expect(items?.some((item) => item.label === "<section>")).toBe(true);
  });

  it("offers none in the middle of a word in column 0", async () => {
    const items = await getPretextCompletions({
      text: "<article>\nab",
      position: { line: 1, character: 2 },
    });
    expect(items).toBeNull();
  });
});

describe("getPretextCompletions in a start tag's name", () => {
  // A selection wrapped by typing `<`: carets in `<|>` and the mirroring `</|>`.
  const wrapped = (line: string) => {
    const character = line.indexOf("|");
    return getPretextCompletions({
      text: line.replace("|", ""),
      position: { line: 0, character },
    });
  };

  it("offers bare names of the elements allowed there", async () => {
    const items = await wrapped("<p>Let <|>x</> be.</p>");
    const labels = items?.map((item) => item.label);
    expect(labels).toContain("em");
    expect(labels).toContain("m");
    expect(labels).not.toContain("section");
    expect(labels?.some((label) => label.startsWith("<"))).toBe(false);
    expect(items?.find((item) => item.label === "em")?.textEdit).toEqual({
      newText: "em",
      range: {
        start: { line: 0, character: 8 },
        end: { line: 0, character: 8 },
      },
    });
  });

  it("replaces just the name, wherever the caret is in it", async () => {
    const items = await wrapped("<p>Let <e|m>x</em> be.</p>");
    expect(items?.find((item) => item.label === "em")?.textEdit).toEqual({
      newText: "em",
      range: {
        start: { line: 0, character: 8 },
        end: { line: 0, character: 10 },
      },
    });
  });

  it("ranks curated elements first", async () => {
    const items = await wrapped("<p>Let <|>x</> be.</p>");
    const sortKey = (label: string) =>
      items?.find((item) => item.label === label)?.sortText ?? label;
    expect(sortKey("em") < sortKey("abbr")).toBe(true);
  });

  it("still offers element snippets for a `<` just typed", async () => {
    const items = await wrapped("<p>Let <| be.</p>");
    expect(items?.some((item) => item.label === "<em>")).toBe(true);
  });
});

describe("getPretextCompletions at the document root", () => {
  const at = (text: string) => {
    const lines = text.split("\n");
    return getPretextCompletions({
      text,
      position: {
        line: lines.length - 1,
        character: lines[lines.length - 1].length,
      },
    });
  };
  const labels = async (text: string) =>
    (await at(text))?.map((item) => item.label) ?? [];
  const templates = async (text: string) =>
    (await labels(text)).filter((label) => label.startsWith("<!ptx-"));

  it("offers the whole-file templates in an empty document", async () => {
    const found = await templates("");
    expect(found).toContain("<!ptx-article");
    expect(found).toContain("<!ptx-book");
    expect(found).toContain("<!ptx-slideshow");
    expect(found).toContain("<!ptx-chapter");
    expect(found).toContain("<!ptx-section");
    expect(found).toContain("<!ptx-worksheet");
    expect(found).toContain("<!ptx-handout");
  });

  it("offers them after the XML declaration, for a `<` just typed", async () => {
    const text = '<?xml version="1.0" encoding="UTF-8"?>\n\n<';
    expect(await templates(text)).toContain("<!ptx-article");
    const article = (await at(text))?.find(
      (item) => item.label === "<!ptx-article",
    );
    // The edit replaces the `<` so the template is not left with two.
    expect(editRange(article)).toEqual({
      start: { line: 2, character: 0 },
      end: { line: 2, character: 1 },
    });
    expect(article?.textEdit?.newText).toMatch(/^<\?xml .*\n\n<pretext>/);
  });

  it("offers the elements a file may start with, alongside", async () => {
    const found = await labels("<");
    expect(found).toContain("<chapter>");
    expect(found).toContain("<section>");
    expect(found).toContain("<pretext");
    // Only roots: `<p>` belongs inside a division.
    expect(found).not.toContain("<p>");
    expect(found.some((label) => label.startsWith("</"))).toBe(false);
  });

  it("ranks the templates ahead of the root elements", async () => {
    const items = await at("<");
    const sortKey = (label: string) =>
      items?.find((item) => item.label === label)?.sortText ?? label;
    expect(sortKey("<!ptx-chapter") < sortKey("<chapter>")).toBe(true);
  });

  it("keeps matching while `<!ptx-` is being typed, replacing it all", async () => {
    const items = await at("<!ptx-art");
    const found = items?.map((item) => item.label);
    expect(found).toContain("<!ptx-article");
    expect(found?.every((label) => label.startsWith("<!ptx-"))).toBe(true);
    expect(
      editRange(items?.find((item) => item.label === "<!ptx-article")),
    ).toEqual({
      start: { line: 0, character: 0 },
      end: { line: 0, character: 9 },
    });
  });

  it("does not give the templates the Snippet kind", async () => {
    // VS Code hides that kind under `editor.snippetSuggestions: "none"`.
    const items = await at("");
    const found = items?.filter((item) => item.label.startsWith("<!ptx-"));
    expect(found?.length).toBeGreaterThan(0);
    expect(
      found?.some((item) => item.kind === CompletionItemKind.Snippet),
    ).toBe(false);
  });

  it("does not take a comment's `<!-` for a template", async () => {
    expect(await templates("<!-")).toEqual([]);
  });

  it("offers no templates inside an element", async () => {
    expect(await templates("<book>\n <")).toEqual([]);
    expect(await templates("<book>\n <!ptx")).toEqual([]);
    expect(await at("<book>\n <!ptx")).toEqual([]);
  });

  it("offers a template only where the schema has its root element", async () => {
    const schema: CompletionSchema = {
      elementChildren: {
        project: { elements: ["targets"], attributes: [] },
        targets: { elements: [], attributes: [] },
      },
      rootElements: ["project"],
    };
    const items = await getPretextCompletions({
      text: "",
      position: { line: 0, character: 0 },
      schema,
    });
    const found = items?.map((item) => item.label);
    // The curated `<project>` (a project-like block) is the one root; no
    // template has `project` as its root.
    expect(found).toEqual(["<project>"]);
  });

  it("takes every element for a root when the schema names none", async () => {
    const schema: CompletionSchema = {
      elementChildren: {
        chapter: { elements: ["p"], attributes: [] },
        p: { elements: [], attributes: [] },
      },
    };
    const items = await getPretextCompletions({
      text: "",
      position: { line: 0, character: 0 },
      schema,
    });
    const found = items?.map((item) => item.label);
    expect(found).toContain("<!ptx-chapter");
    expect(found).not.toContain("<!ptx-article");
    expect(found).toContain("<chapter>");
    expect(found).toContain("<p>");
  });
});

describe("getPretextCompletions for xi:include", () => {
  /** Completions at the end of `text`, as if the caret were there. */
  const at = (text: string, schema?: CompletionSchema) => {
    const lines = text.split("\n");
    return getPretextCompletions({
      text,
      position: {
        line: lines.length - 1,
        character: lines[lines.length - 1].length,
      },
      schema,
    });
  };
  const xinclude = async (text: string, schema?: CompletionSchema) =>
    (await at(text, schema))?.find((item) => item.label === "<xi:include>");

  it.each([
    ["a division", "<chapter>\n  <"],
    ["a book, which holds no paragraphs", "<book>\n  <"],
    ["the root <pretext>, for a docinfo", "<pretext>\n  <"],
    ["the back matter", "<backmatter>\n  <"],
    ["an exercises division, for an exercise", "<exercises>\n  <"],
    ["a block's statement", "<theorem>\n<statement>\n  <"],
    ["a list item", "<ul>\n<li>\n  <"],
  ])("offers it in %s", async (_, text) => {
    expect(await xinclude(text)).toBeDefined();
  });

  it.each([
    ["a paragraph", "<section>\n<p>Some text <"],
    ["an inline element", "<p>Let <em>this <"],
    ["a title", "<section>\n<title>A <"],
    ["display math", "<p>\n<md>\n  <"],
  ])("does not offer it in %s", async (_, text) => {
    expect(await xinclude(text)).toBeUndefined();
  });

  it("does not offer it at the document root", async () => {
    expect(await xinclude("<")).toBeUndefined();
    expect(await xinclude("")).toBeUndefined();
  });

  it("inserts an empty href, then opens completions for it", async () => {
    const item = await xinclude("<chapter>\n  <");
    expect(item?.textEdit?.newText).toBe('<xi:include href="$1" />$0');
    expect(item?.insertTextFormat).toBe(InsertTextFormat.Snippet);
    expect(item?.command?.command).toBe("editor.action.triggerSuggest");
    // The edit replaces the `<` just typed.
    expect(editRange(item)).toEqual({
      start: { line: 1, character: 2 },
      end: { line: 1, character: 3 },
    });
  });

  it("does not give it the Snippet kind", async () => {
    // VS Code hides that kind under `editor.snippetSuggestions: "none"`.
    const item = await xinclude("<chapter>\n  <");
    expect(item?.kind).not.toBe(CompletionItemKind.Snippet);
    expect(item?.sortText).toBe("xi:include");
  });

  it("completes the inserted href with the project's files", async () => {
    // What `triggerSuggest` asks for, with the caret on the snippet's `$1`.
    const line = '  <xi:include href="" />';
    const items = await getPretextCompletions({
      text: "<chapter>\n" + line + "\n</chapter>",
      position: { line: 1, character: line.indexOf('""') + 1 },
      currentFileDir: "/book/source",
      sourceFiles: ["/book/source/ch-intro.ptx"],
    });
    expect(items?.map((item) => item.label)).toContain("ch-intro.ptx");
    expect(items?.every((item) => item.kind === CompletionItemKind.File)).toBe(
      true,
    );
  });

  it("follows the schema's content model, not the element's name", async () => {
    const schema: CompletionSchema = {
      elementChildren: {
        holder: { elements: ["section"], attributes: [] },
        phrase: { elements: ["em"], attributes: [] },
        section: { elements: [], attributes: [] },
        em: { elements: [], attributes: [] },
      },
    };
    expect(await xinclude("<holder>\n  <", schema)).toBeDefined();
    expect(await xinclude("<phrase>\n  <", schema)).toBeUndefined();
  });
});

describe("getPretextCompletions for a child that holds something else in some parents", () => {
  /** What the items for `child`, offered at the end of `text`, insert. */
  const inserts = async (text: string, child: string) => {
    const lines = text.split("\n");
    const items = await getPretextCompletions({
      text,
      position: {
        line: lines.length - 1,
        character: lines[lines.length - 1].length,
      },
    });
    const start = new RegExp(`^<${child}[\\s/>]`);
    return (items ?? [])
      .map((item) => (TextEdit.is(item.textEdit) ? item.textEdit.newText : ""))
      .filter((newText) => start.test(newText));
  };

  it("offers an image only the description that holds a paragraph", async () => {
    const found = await inserts(
      '<figure>\n<image source="a.png">\n  <',
      "description",
    );
    expect(found).toHaveLength(1);
    expect(found[0]).toContain("<p>");
  });

  it.each([
    ["a notation", "<notation>\n<usage><m>x</m></usage>\n  <"],
    ["a webwork", "<webwork>\n  <"],
  ])("still offers %s its text description", async (_, text) => {
    expect(await inserts(text, "description")).toEqual([
      "<description>$1</description>$0",
    ]);
  });

  it("offers a description list only the item that begins with a title", async () => {
    const found = await inserts("<dl>\n  <", "li");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/^<li>\s*<title>/);
  });

  it("still offers other lists both their items, neither with a title", async () => {
    const found = await inserts("<ol>\n  <", "li");
    expect(found).toHaveLength(2);
    expect(found.some((newText) => newText.includes("<title>"))).toBe(false);
  });

  it("offers a paragraph only the WeBWorK logo", async () => {
    expect(await inserts("<p>Made with <", "webwork")).toEqual([
      "<webwork/>$0",
    ]);
  });

  it("still offers an exercise its WeBWorK problems, not the logo", async () => {
    const found = await inserts("<exercise>\n  <", "webwork");
    expect(found).toHaveLength(2);
    expect(found).not.toContain("<webwork/>$0");
    expect(found.some((newText) => newText.includes("<pg-code>"))).toBe(true);
  });
});
