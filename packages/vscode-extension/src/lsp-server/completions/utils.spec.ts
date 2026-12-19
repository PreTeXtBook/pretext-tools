import { describe, it, expect } from "vitest";
import { TextDocument } from "vscode-languageserver-textdocument";
import { isPublicationPtx } from "./utils";

function doc(text: string) {
  return TextDocument.create("file:///test.ptx", "pretext", 1, text);
}

describe("isPublicationPtx", () => {
  it("detects a publication file by its opening tag", () => {
    expect(
      isPublicationPtx(doc("<publication>\n  <common/>\n</publication>")),
    ).toBe(true);
  });

  it("returns false for ordinary source documents", () => {
    expect(isPublicationPtx(doc("<pretext>\n  <book/>\n</pretext>"))).toBe(
      false,
    );
  });
});
