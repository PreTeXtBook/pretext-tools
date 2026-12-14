---
"@pretextbook/latex-pretext": patch
---

Update the LaTeX converter, `@pretextbook/unified-latex-to-pretext`, to 0.0.15. `\begin{objectives}` and `\begin{outcomes}` now convert to PreTeXt's structure for them: prose before the first list becomes the `<introduction>`, the list is a direct child instead of being wrapped in a `<p>`, and prose after it becomes the `<conclusion>`. One with no list keeps its content as the `<introduction>` and gets a warning, since PreTeXt requires the list.
