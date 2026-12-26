---
"@pretextbook/completions": patch
"@pretextbook/ptxast": patch
"@pretextbook/schema": patch
"@pretextbook/format": patch
---

Know the new `<accessibility>` element in `<docinfo>`, with its `<summary>` and `<epub>` children, in completions, validation, and the AST types. The formatter keeps a short `<summary>` on one line and reflows a long one, like `<blurb>`.
