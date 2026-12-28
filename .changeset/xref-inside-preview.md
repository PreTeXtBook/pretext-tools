---
"@pretextbook/pretext-html": patch
---

Fix a division preview losing its text when it contains a cross-reference to a division inside itself. The target was treated as if it were elsewhere in the document, so its surroundings were kept only for numbering, stripped of prose.
