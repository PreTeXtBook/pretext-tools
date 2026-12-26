---
"@pretextbook/import": patch
---

Follow the actual `href` of an `<xi:include>` when importing a PreTeXt project. The wrong file could be inlined when an `xpointer` after the `href` mentioned `@href` or the tag had a `data-href`, the include was missed when an `xpointer` contained `>`, and elements such as `<xi:include-other>` were taken for includes.
