---
"@pretextbook/schema": patch
---

Follow the actual `href` of an `<xi:include>`. Validation could read the wrong file when an `xpointer` mentioned `@href` or the tag had a `data-href`, missed the include when an `xpointer` contained `>`, and took elements such as `<xi:include-other>` for includes.
