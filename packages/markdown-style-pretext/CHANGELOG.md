# @pretextbook/markdown-style-pretext

## 0.4.0

### Minor Changes

- f486d29: `objectives` and `outcomes` directives for Markdown-style PreTeXt. `:::objectives[Title]{#id}` and `:::outcomes` (or the indented `Objectives:`/`Outcomes:`) convert to PreTeXt's structure for them: an optional `<title>`, then text before the first list as the `<introduction>`, the list itself as a direct child, and text after it as the `<conclusion>`. Any Markdown list works as the list, including a definition list or `:::dl`. One with no list keeps its text as the `<introduction>` and gets a warning, since PreTeXt requires the list. In a division with subdivisions, the objectives become a sibling of the division's `<introduction>` instead of going inside it: after it when the introduction text leads up to them just before the first subdivision, and before it otherwise. Before, either directive converted to an "unknown directive" placeholder. Converting PreTeXt back to Markdown now writes `<objectives>` and `<outcomes>` as these directives, where before they were silently dropped. The editor completes both directives.

## 0.3.0

### Minor Changes

- 0fe60be: Description lists in Markdown-style PreTeXt. A Pandoc-style definition list (a term on its own line, then lines starting with `: `) converts to a `<dl>`, with each term as the `<title>` of its `<li>`; a trailing `{#id}` on the term gives the item its `xml:id`. Wrap the list in `:::dl{width=narrow}` to set attributes on the `<dl>`, such as the width of the column of terms. Converting PreTeXt back to Markdown writes a `<dl>` the same way, and now keeps a list that sits inside a `<p>` instead of dropping it. The editor completes `:::dl` with a `width` choice and a starter list.
- 985c71a: A `paragraphs` directive for Markdown-style PreTeXt. `:::paragraphs[Title]{#id}` (or the indented `Paragraphs[Title]:`) puts a `<paragraphs>` anywhere among a division's blocks, where before one could only come from a heading deeper than the hierarchy. Converting PreTeXt back to Markdown now writes a `<paragraphs>` as this directive unless a heading would read back the same, fixing a `<paragraphs>` in a chapter or section coming back as a subdivision. The editor completes `:::paragraphs` with a title placeholder.

## 0.2.0

### Minor Changes

- ee6b86d: Markdown-style PreTeXt now has tables. A GFM pipe table converts to a `<tabular>` (header row → `<row header="yes">`, column alignment → `halign` on the `<tabular>` or its `<col>`s), and `:::table[Title]{#id}` around one gives a titled `<table>`. Going back to Markdown, a `<tabular>` becomes a pipe table when nothing would be lost, and is kept as raw PreTeXt otherwise (borders, widths, `colspan`, block content in cells); a `<table>` becomes `:::table`. Editor support completes `:::table` with a title and table skeleton and accepts it in lint. Only the table extension of GFM is enabled.

## 0.1.5

### Patch Changes

- Updated dependencies [38cfd1c]
  - @pretextbook/latex-style-pretext@0.6.0

## 0.1.4

### Patch Changes

- Updated dependencies [9543e76]
  - @pretextbook/latex-style-pretext@0.5.0

## 0.1.3

### Patch Changes

- Updated dependencies [7749353]
  - @pretextbook/latex-style-pretext@0.4.0

## 0.1.2

### Patch Changes

- Updated dependencies [40dd00b]
- Updated dependencies [40dd00b]
  - @pretextbook/latex-style-pretext@0.3.0

## 0.1.1

### Patch Changes

- Updated dependencies [6940e14]
- Updated dependencies [6940e14]
  - @pretextbook/latex-style-pretext@0.2.0

## 0.1.0

### Minor Changes

- 876c474: Updates to pretext, improvements to latex-style linting, and preview of runestone components

### Patch Changes

- Updated dependencies [876c474]
  - @pretextbook/latex-style-pretext@0.1.0

## 0.0.2

### Patch Changes

- Updated dependencies [ccb0deb]
  - @pretextbook/latex-style-pretext@0.0.2
