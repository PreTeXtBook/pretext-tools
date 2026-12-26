# @pretextbook/import

## 0.18.1

### Patch Changes

- 68cc9e7: Follow the actual `href` of an `<xi:include>` when importing a PreTeXt project. The wrong file could be inlined when an `xpointer` after the `href` mentioned `@href` or the tag had a `data-href`, the include was missed when an `xpointer` contained `>`, and elements such as `<xi:include-other>` were taken for includes.
- Updated dependencies [9fe3002]
  - @pretextbook/completions@0.7.1
  - @pretextbook/format@0.6.4

## 0.18.0

### Minor Changes

- a67bc2e: Import from a GitHub link. `ImportWizard` takes `sources`, extra tabs on its upload step beside the drop zone, each with its own `state` that outlives a failed or cancelled attempt; this package ships one: `createGithubArchiveSource({ proxyUrl })` downloads a public repository, or one folder of it, through a host proxy (`POST {url}` returns a ZIP or `{error}` JSON). `ImportWizard` and `ImportUploadPanel` also take `initialFile`, so a host can hand over a `File` without touching the DOM. The download helpers (`parseGithubUrl`, `fetchGithubArchive`, `rerootGithubArchive`) are exported from the main entry.

### Patch Changes

- Updated dependencies [3b7f8d2]
- Updated dependencies [3b7f8d2]
- Updated dependencies [4b516dc]
  - @pretextbook/completions@0.7.0
  - @pretextbook/format@0.6.3
  - @pretextbook/typing-shortcuts@0.5.1

## 0.17.9

### Patch Changes

- Updated dependencies [f486d29]
- Updated dependencies [f486d29]
  - @pretextbook/latex-pretext@0.4.2
  - @pretextbook/remark-pretext@0.7.0

## 0.17.8

### Patch Changes

- Updated dependencies [78df7ed]
  - @pretextbook/remark-pretext@0.6.0

## 0.17.7

### Patch Changes

- b2aae27: Splitting an imported document no longer lifts an `<introduction>` or
  `<conclusion>` into a division of its own. Each stays in its parent's content,
  around the placeholders (or `xi:include`s) for the divisions that were split,
  which is where an author would have written it. Generated ids count only the
  split divisions, so a chapter's first section is `sec-01` whether or not an
  introduction precedes it. `PRETEXT_INLINE_DIVISION_TAGS` and
  `isSplittableDivisionTag` are exported for hosts that need the same rule.

## 0.17.6

### Patch Changes

- Updated dependencies [0fe60be]
- Updated dependencies [985c71a]
  - @pretextbook/remark-pretext@0.5.0

## 0.17.5

### Patch Changes

- 629f595: Rebuild schema etc
- 629f595: Snippet detection now recognizes inline math without TeX commands, such as `Let $P=(1,-1,2)$, $Q=(2,0,-1)$`, so pasting it converts to PreTeXt. Every `$…$` pair is checked, not just the first, and Pandoc's delimiter rules keep prices like `$5 and $7` or `$5-$10` from counting as math.
- 629f595: dep updates
- Updated dependencies [629f595]
- Updated dependencies [629f595]
- Updated dependencies [629f595]
  - @pretextbook/typing-shortcuts@0.5.0

## 0.17.4

### Patch Changes

- Updated dependencies [ee6b86d]
  - @pretextbook/remark-pretext@0.4.0

## 0.17.3

### Patch Changes

- Updated dependencies [38cfd1c]
- Updated dependencies [4344fc4]
- Updated dependencies [a3a4000]
- Updated dependencies [be5549b]
- Updated dependencies [0426a2b]
  - @pretextbook/latex-style-pretext@0.6.0
  - @pretextbook/remark-pretext@0.3.0
  - @pretextbook/format@0.6.2

## 0.17.2

### Patch Changes

- Updated dependencies [6469c32]
  - @pretextbook/completions@0.6.0
  - @pretextbook/typing-shortcuts@0.4.1

## 0.17.1

### Patch Changes

- b492420: Generate the bundled completion schema from the development grammar, as its name and the README already said.

  - `defaultDevSchema` was generated from the stable `pretext.rng`, so completions without an explicit `schema` never offered `<choices>`, `<blocks>`, `<cardsort>`, `<matching>`, `<areas>` or the other interactive exercise elements. It now comes from `pretext-dev.rng`, the grammar the package's `prebuild` already fetches. The new map is a strict superset of the old one (408 elements, up from 356); nothing was removed.
  - `@pretextbook/ptxast`'s generated element/attribute tables come from the same script, so they now match the development grammar too, as its generated interfaces already did.
  - `@pretextbook/import` treats `<area>` and `<eval>` as paragraph content when placing pasted markup, since the development grammar allows both inside `<p>`.
  - `@pretextbook/latex-style-pretext` now curates two things the converter already supported, which the converter-support probe found once it ran over the development grammar's element names: `\address` (folded into the preceding `\author`'s record, like `\email`) and beamer's `block`/`alertblock` environments (converted to `<assemblage>`, with the braced argument as the title).

- Updated dependencies [b492420]
  - @pretextbook/completions@0.5.3
  - @pretextbook/latex-style-pretext@0.5.3

## 0.17.0

### Minor Changes

- e0171c1: The import wizard can now flag experimental converters and let authors share
  what they produced.

  Give an engine an `experimentalNotice` and the wizard shows it on the upload
  step, before a file is chosen, and again beside any result or failure that
  engine produces. Pass the new `shareConversion` prop (`{ label?, description?,
onShare }`) to add a button there that hands the host a `ConversionShare`: the
  uploaded file, the engine's `id` and `label`, and the converted PreTeXt or the
  error. The button appears only after a conversion, so the author decides having
  seen the result. `experimentalEngines` and `experimentalEngineFor` expose the
  same routing outside the wizard.

### Patch Changes

- Updated dependencies [e0171c1]
  - @pretextbook/completions@0.5.1
  - @pretextbook/format@0.6.1

## 0.16.0

### Minor Changes

- d73083f: Paste conversion no longer converts where it shouldn't.

  `pasteTargetAt(prefix)` takes the document text up to the cursor and reports
  whether converted markup belongs there — not inside math, verbatim content
  (`<latex-image>`, `<program>`, `<code>`, `<macros>`, `<prefigure>`, …), a
  comment, a tag or attribute value, or an element the schema gives no markup —
  and whether the cursor is in running text. Its `inline` follows the schema, so
  a paste into a `<title>` or `<caption>` is placed inline rather than wrapped in
  a `<p>`; pass it as `PlacementContext.inline`. Hosts should check
  `literal` before `detectSnippetFormat` and paste plainly when it is set.

  `detectSnippetFormat` now declines a snippet with XML markup anywhere in it
  (an end tag, a self-closing tag, a start tag with an attribute, a comment), not
  only one that starts with `<`, so `This is math: <m>\frac{1}{2}</m>.` stays as
  it is. The check is exported as `containsXmlMarkup`.

### Patch Changes

- Updated dependencies [d73083f]
  - @pretextbook/typing-shortcuts@0.4.0

## 0.15.1

### Patch Changes

- Updated dependencies [8ce5bb2]
  - @pretextbook/format@0.6.0

## 0.15.0

### Minor Changes

- 818bd67: Improve beamer slide imports: the title frame becomes the slideshow's `<frontmatter>` title slide (title, subtitle, every author with their institute, date), `\pause` and incremental lists become PreTeXt pauses, beamer overlay specifications are no longer mangled into `\lt`/`\gt`, and outline frames are dropped instead of left as empty slides. `latexToPretext` gains a `fragment: false` option that returns a whole document. The LaTeX macro table now knows beamer's `\institute`, `\inst`, `\titlegraphic`, `\titlepage` and `\note`, and reads an overlay spec such as `\alert<2>{...}` as an optional argument.

### Patch Changes

- Updated dependencies [818bd67]
  - @pretextbook/latex-pretext@0.4.0
  - @pretextbook/latex-style-pretext@0.5.2

## 0.14.1

### Patch Changes

- 2185a9a: Report a source that is not a single-rooted PreTeXt document instead of
  guessing its root.

  `findRootElement` locates the root at depth 0 inside `<pretext>`, while
  `detectDocumentKind` scans at any depth and answers `slideshow` first. The two
  disagreed on a document carrying more than one root: an `<article>` with a
  `<slideshow>` nested inside it imported as a project marked `slideshow` whose
  source said `<article>`, and two roots side by side silently resolved to
  whichever came first in `PRETEXT_ROOT_TAGS` rather than in the document.

  `pretext.rng` admits exactly one root — the `<pretext>` content model is a bare
  `<choice>` — and references a root element from no content model at all, so
  neither shape can be read as a document. `findRootElement` now throws for both,
  which `importProjectFromFiles` already surfaces as a `pretextError` with an
  `error` status message. Roots quoted inside comments or CDATA are unaffected: a
  document _about_ PreTeXt still imports.

- 2185a9a: Keep a slideshow's root element through the import.

  `detectDocumentKind` recognised a deck, but every stage that had to locate a
  root element looked for `<book>` or `<article>` only. A `<slideshow>` matched
  neither, so the pool builder wrapped it in an `<article xml:id="document">`
  that survived into `outputFiles` and into the division pool, and the LaTeX
  projection opened with `\article{}` — losing the deck's title and `xml:id`
  along with its root.

  The root tags now come from `PRETEXT_ROOT_TAGS` via a shared `findRootElement`,
  which the pool builder, the division outline/prune and the insert preparation
  all share rather than each spelling out the tags.

## 0.14.0

### Minor Changes

- 82fd786: Add support for importing slides

### Patch Changes

- Updated dependencies [82fd786]
  - @pretextbook/remark-pretext@0.2.0

## 0.13.0

### Minor Changes

- 1ca655a: Wrap pasted text in `<p>` when it lands outside a paragraph.

  `unified-latex` wraps paragraphs only when the LaTeX it is given has more than one of them, so the commonest paste there is — a single paragraph of prose — arrived as bare text with no `<p>` around it, and `Intro \begin{theorem}…\end{theorem} outro` arrived as text on either side of a block with no paragraph around either. Both are invalid wherever the cursor is not already inside a `<p>`.

  `placeConvertedMarkup` now supplies the missing paragraphs on the block-context path, and the new `wrapLooseParagraphs` export does it for hosts that want the pass on its own. It follows the schema's rule rather than a hand-written list of tags: a top-level element the `<p>` content model admits joins the paragraph being accumulated — `<m>` and `<em>`, and equally `<md>` and `<ol>`, which belong inside a paragraph — while one it does not, such as `<theorem>`, `<pre>`, or a division, ends the run and passes through untouched. Markup that already has its paragraphs is unchanged.

  Two fixes on the inline path, where the insertion point is inside a `<p>`. Unwrapping the converter's own `<p>` used a regex that would "unwrap" `<p>A</p><p>B</p>` into `A</p><p>B`; several paragraphs are now left intact with a warning instead. And the warning about content that cannot sit inside a paragraph covers every block element rather than only divisions, so a pasted `<theorem>` or `<pre>` is reported too — while a nested `<p>`, inside an `<li>` of a legal `<ol>`, no longer trips it.

## 0.12.0

### Minor Changes

- 4c33215: Route imports to a converter by file extension instead of asking the author to pick one.

  The wizard's converter radio group is gone. The file picker now accepts every format any registered engine reads, and the upload is routed by its extension: a `.docx` goes to pandoc and a `.zip` project goes to the built-in converter without the author having to know which is which. A file nothing reads gets a message naming the supported types instead of silently doing nothing.

  The manual override moved to the review step, where the author can see the result it applies to. It appears only when the file that was actually loaded has a second converter that could read it — for a Word file or a zipped project there is nothing to switch to, so nothing is offered — and toggling it re-runs the import through the other converter. The error step offers the same switch as a button.

  `ImportEngine.label` and `description` now surface in that override and in error messages rather than in a menu; engine order is precedence, so list the engine that should own a shared format first. New `lib/engine-routing` helpers (`routeEngine`, `alternateFor`, `allAcceptExtensions`, `alternateEngine`, `unsupportedFileMessage`) are exported for hosts that need the same routing outside the wizard.

## 0.11.0

### Minor Changes

- bccaf34: Export the paste placement helpers (`placeConvertedMarkup`, `isInlineContext`, `reindentForContext`, `firstDivisionTag`), moved here from the VS Code extension so every host fits converted markup to the cursor the same way.

### Patch Changes

- bccaf34: Move some code around to make integrating in pretext-plus easier
- bccaf34: Pin the internal `@pretextbook/*` dependencies to real ranges instead of `*`. Changesets deliberately leaves a `*` range alone, so published versions of this package never asked npm for a newer `format`, `latex-pretext`, `latex-style-pretext` or `remark-pretext` — any copy already in a consumer's tree satisfied the range and stayed there.
- Updated dependencies [bccaf34]
  - @pretextbook/latex-style-pretext@0.5.1
  - @pretextbook/latex-pretext@0.3.1

## 0.10.0

### Minor Changes

- e2b6d96: Improved import features

### Patch Changes

- Updated dependencies [e2b6d96]
  - @pretextbook/format@0.5.0

## 0.9.0

### Minor Changes

- f365fe0: Expose import type

## 0.8.0

### Minor Changes

- 9543e76: Many minor improvements to conversion and import

### Patch Changes

- Updated dependencies [9543e76]
  - @pretextbook/latex-style-pretext@0.5.0
  - @pretextbook/remark-pretext@0.1.0
  - @pretextbook/latex-pretext@0.3.0

## 0.7.0

### Minor Changes

- 4dbef28: Improve visual feedback when importing

## 0.6.0

### Minor Changes

- 6940e14: Improve import and add clean function
- 6940e14: Share the LaTeX cleaning rules between the importer and the editor, and split large LaTeX documents properly.

  **`@pretextbook/latex-style-pretext`** gains a `clean/` module: the legacy-LaTeX cleaning rules (ported from the importer, which ported them from PreprocessLaTeX) now live here as a single rule table, and report _positioned_ fixes rather than a rewritten string plus occurrence counts. That makes the same rules available three ways — `findLatexFixes` for diagnostics, `latexFixesToCodeActions` for per-occurrence quick fixes and a whole-file "Clean up LaTeX" action, and `cleanLatexText` for the importer's bulk pass. Matching now runs through the existing document scanner, so rules no longer fire inside `verbatim` bodies, code listings, or comments.

  **`@pretextbook/import`** consumes that engine instead of carrying its own copy. Beyond that:

  - The LaTeX splitter understands the whole sectioning hierarchy (`\part` through `\subsubsection`) at any depth, rather than the previous chapter-then-section special case, and honours `splitLevel` the way the PreTeXt splitter always has. Header scanning is now linear rather than quadratic in document size.
  - `suggestSplitLevel` picks a default depth from the document's size and shape, so a large article with many sections no longer imports as one enormous file.
  - Cleaning is partitioned at division boundaries (`cleanLatexInChunks`), so every generated file carries its own before/after text and fix list — surfaced as `cleanChunks` on the result and joined to files by `fileChangesForImport`.
  - New `relayoutImport(result, splitLevel)` re-derives the file layout from an already-converted result without re-running the conversion.
  - The import wizard moves the split control to the review step as a depth chooser, shows the resulting file tree live as the depth changes, and offers a before/after diff per file.

### Patch Changes

- Updated dependencies [6940e14]
- Updated dependencies [6940e14]
  - @pretextbook/latex-style-pretext@0.2.0
  - @pretextbook/latex-pretext@0.1.0

## 0.5.0

### Minor Changes

- f179033: Tweaks to make pretext.plus happy

## 0.4.0

### Minor Changes

- 6678cc6: Improvements to import and live preview features

### Patch Changes

- Updated dependencies [6678cc6]
  - @pretextbook/format@0.4.0
  - @pretextbook/remark-pretext@0.0.13

## 0.3.0

### Minor Changes

- b3a898f: Add support for native imports in pretext plus

## 0.1.0

### Minor Changes

- 598ccbc: Misc improvements

### Patch Changes

- Updated dependencies [598ccbc]
  - @pretextbook/format@0.3.0
