import { afterEach, describe, expect, it, vi } from "vitest";
import { InsertTextFormat, type CompletionItem } from "vscode-languageserver";
import { TextDocument } from "vscode-languageserver-textdocument";
import { documentInfoCache, documents, getDocumentInfo } from "../state";
import { getCompletionDetails, getCompletions } from "./get-completions";

// `main.ts` opens the LSP connection when imported; completions need only the
// schemas and references it loads. Left unset, the schemas fall back to the
// completion engine's bundled dev schema.
vi.mock("../main", () => ({
  references: [],
  pretextSchema: undefined,
  projectSchema: undefined,
  publicationSchema: undefined,
}));

type DocumentInfo = NonNullable<ReturnType<typeof getDocumentInfo>>;

const URI = "file:///book/source/ch1.ptx";

/** The list `textDocument/completion` sends for a caret at the end of `text`. */
async function listAt(text: string): Promise<CompletionItem[]> {
  const doc = TextDocument.create(URI, "pretext", 1, text);
  vi.spyOn(documents, "get").mockImplementation((uri) =>
    uri === URI ? doc : undefined,
  );
  documentInfoCache.set(URI, {} as DocumentInfo);
  const end = doc.positionAt(text.length);
  return (
    (await getCompletions({ textDocument: { uri: URI }, position: end })) ?? []
  );
}

/**
 * The order an editor shows equally good matches in: by `sortText`, or the
 * label when an item has none. The editor sorts the list as sent, before it
 * resolves any item, so the key has to be on the list item.
 */
function editorOrder(items: CompletionItem[]): string[] {
  const key = (item: CompletionItem) => item.sortText ?? item.label;
  return [...items]
    .sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0))
    .map((item) => item.label);
}

afterEach(() => {
  vi.restoreAllMocks();
  documentInfoCache.clear();
});

describe("getCompletions list items", () => {
  const IN_TEXT = "<p>Some text <";

  it("carry the engine's sortText", async () => {
    const items = await listAt(IN_TEXT);
    const elements = items.filter((item) => !item.label.startsWith("</"));
    expect(elements.length).toBeGreaterThan(0);
    expect(elements.every((item) => item.sortText)).toBe(true);
  });

  it("rank the curated elements ahead of the generic ones", async () => {
    const order = editorOrder(await listAt(IN_TEXT));
    // `<em>` and `<m>` are curated with sortText "0"; by label alone the
    // curated `<abbr>` and the generic `<ad` would come ahead of them.
    expect(order).toEqual(
      expect.arrayContaining(["<em>", "<m>", "<abbr>", "<ad"]),
    );
    for (const first of ["<em>", "<m>"]) {
      for (const later of ["<abbr>", "<ad"]) {
        expect(order.indexOf(first)).toBeLessThan(order.indexOf(later));
      }
    }
  });

  it("say their edits are snippets", async () => {
    const items = await listAt(IN_TEXT);
    const m = items.find((item) => item.label === "<m>");
    expect(m?.textEdit?.newText).toContain("$");
    expect(m?.insertTextFormat).toBe(InsertTextFormat.Snippet);
  });

  it("leave documentation to completionItem/resolve", async () => {
    const items = await listAt(IN_TEXT);
    const m = items.find((item) => item.label === "<m>")!;
    expect(m.documentation).toBeUndefined();
    expect((await getCompletionDetails(m)).documentation).toBeTruthy();
  });
});
