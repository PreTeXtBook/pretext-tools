---
"@pretextbook/import": patch
---

Splitting an imported document no longer lifts an `<introduction>` or
`<conclusion>` into a division of its own. Each stays in its parent's content,
around the placeholders (or `xi:include`s) for the divisions that were split,
which is where an author would have written it. Generated ids count only the
split divisions, so a chapter's first section is `sec-01` whether or not an
introduction precedes it. `PRETEXT_INLINE_DIVISION_TAGS` and
`isSplittableDivisionTag` are exported for hosts that need the same rule.
