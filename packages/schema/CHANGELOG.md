# @pretextbook/schema

## 0.7.9

### Patch Changes

- 9c7fc0e: Sync PreTeXt schemas and XSL to pretext-cli v2.61.0 (core commit accfd21).

## 0.7.8

### Patch Changes

- 9fe3002: Know the new `<accessibility>` element in `<docinfo>`, with its `<summary>` and `<epub>` children, in completions, validation, and the AST types. The formatter keeps a short `<summary>` on one line and reflows a long one, like `<blurb>`.
- 68cc9e7: Follow the actual `href` of an `<xi:include>`. Validation could read the wrong file when an `xpointer` mentioned `@href` or the tag had a `data-href`, missed the include when an `xpointer` contained `>`, and took elements such as `<xi:include-other>` for includes.

## 0.7.7

### Patch Changes

- 65c29b8: Sync PreTeXt schemas and XSL to pretext-cli v2.59.0 (core commit c293839).

## 0.7.6

### Patch Changes

- 173a7bf: Sync PreTeXt schemas and XSL to pretext-cli v2.58.0 (core commit c2790c4).

## 0.7.5

### Patch Changes

- 629f595: Rebuild schema etc
- 629f595: dep updates

## 0.7.4

### Patch Changes

- 4b5fc9c: Sync PreTeXt schemas and XSL to pretext-cli v2.57.0 (core commit 34afc80).

## 0.7.3

### Patch Changes

- e9bdc49: Sync PreTeXt schemas and XSL to pretext-cli v2.56.2 (core commit d6a846c).

## 0.7.2

### Patch Changes

- e0171c1: Regenerate schema artifacts from the updated `pretext.rng`, which added
  bibliography fields such as `archive_location`, `chapter-number`,
  `collection-number`, `container-title-short`, `number-of-volumes` and `version`.
  The formatter keeps the new text-only fields on one line with their tags.

## 0.7.1

### Patch Changes

- 1f8e8f7: Sync PreTeXt schemas and XSL to pretext-cli v2.55.0 (core commit ee0a7e1).

## 0.7.0

### Minor Changes

- e2b6d96: Improved import features

## 0.6.1

### Patch Changes

- d537383: Updates to latex-to-pretext

## 0.6.0

### Minor Changes

- f179033: Tweaks to make pretext.plus happy

## 0.5.0

### Minor Changes

- 6678cc6: Improvements to import and live preview features

## 0.4.0

### Minor Changes

- 876c474: Updates to pretext, improvements to latex-style linting, and preview of runestone components

## 0.3.0

### Minor Changes

- ccb0deb: Add banner message for live preview, update validations and completions"

## 0.2.0

### Minor Changes

- b3a898f: Add support for native imports in pretext plus

## 0.1.0

### Minor Changes

- 598ccbc: Misc improvements

## 0.0.3

### Patch Changes

- d8c479d: Fix bugs with schema validation

## 0.0.2

### Patch Changes

- dc17330: Schema and formatting improvements
