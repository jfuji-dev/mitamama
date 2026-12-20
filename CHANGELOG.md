# Changelog

## Unreleased

- Change: tables in the default preview style now have striped rows and clearer borders, like the GitHub style
- Fix: in the diff view, the table row and column menus are no longer shown above the row under the pointer when rows were removed
- Fix: in the diff view, the old version of a block is no longer shown twice when separate parts of it changed, such as two lines of front matter or a code block, or two removed table rows ([#43](https://github.com/jfuji-dev/mitamama/issues/43))
- Fix: checking a task or changing the start number of a numbered list is now shown in the diff view ([#45](https://github.com/jfuji-dev/mitamama/issues/45))
- Fix: removed table rows are now shown as rows where they were, instead of inserting the whole old table into the middle of the table ([#46](https://github.com/jfuji-dev/mitamama/issues/46))
- Fix: an added page break is now highlighted in the diff view ([#47](https://github.com/jfuji-dev/mitamama/issues/47))
- Fix: reordering table rows is now shown in the diff view as removed and added rows, instead of character edits that look like one row was rewritten into another ([#50](https://github.com/jfuji-dev/mitamama/issues/50))
- Fix: with the GitHub preview style, the diff highlight is no longer hidden on every other table row ([#49](https://github.com/jfuji-dev/mitamama/issues/49))

## 0.4.0

- New: press `Cmd/Ctrl+F` to find text in the document ([#40](https://github.com/jfuji-dev/mitamama/issues/40))
- New: insert an existing image by dragging it from the VS Code Explorer and dropping it while holding `Shift`. Images in the workspace are linked with a relative path, not copied ([#36](https://github.com/jfuji-dev/mitamama/issues/36))
- Change: list markers (`-`, `*`, `+`, `1)`) are now kept as written when you edit a file, instead of being changed to `*` and `1.`
- Change: nested numbered lists are now shown as `1.` → `a.` → `i.` by level. They are still saved as digits in the file
- Fix: images that cannot be loaded (for example, because the path is wrong) now show a message with the path instead of nothing ([#37](https://github.com/jfuji-dev/mitamama/issues/37))
- Fix: images whose file name contains `#` or `%` are now shown after you insert them, and are included in HTML / PDF exports

## 0.3.0

- New: choose the colors of mermaid diagrams (same as editor, light or dark) from the menu or the `mitamama.mermaidColorMode` setting ([#29](https://github.com/jfuji-dev/mitamama/issues/29))
- New: click an inline math formula and use the new button next to the field to turn it back into text. Clearing the field removes the formula instead of leaving `$$` ([#31](https://github.com/jfuji-dev/mitamama/issues/31))
- New: H1–H6 buttons in the selection toolbar change the heading level without losing the text ([#27](https://github.com/jfuji-dev/mitamama/issues/27))
- Change: copying a mermaid diagram as an image now uses the same colors as the diagram on screen. The `mitamama.mermaidCopyTheme` setting is removed; to always get a white background, set `mitamama.mermaidColorMode` to `light` ([#29](https://github.com/jfuji-dev/mitamama/issues/29))
- Change: text in the GitHub style is now 14px, the same as the default style, instead of 16px ([#32](https://github.com/jfuji-dev/mitamama/issues/32))
- Fix: the field for editing inline math no longer covers a large part of the editor, and the block handles no longer overlap it ([#31](https://github.com/jfuji-dev/mitamama/issues/31))
- Fix: typing `#` at the start of an existing heading now sets that level instead of adding to the current one (`# ` makes it H1) ([#27](https://github.com/jfuji-dev/mitamama/issues/27))
- Fix: selection toolbar icons are easier to see ([#27](https://github.com/jfuji-dev/mitamama/issues/27))
- Fix: horizontal rules (`---`) are now clearly visible in every color theme ([#17](https://github.com/jfuji-dev/mitamama/issues/17))
- Fix: table columns are sized to their content instead of all being the same width. Tables wider than the editor scroll sideways, and are scaled down to fit the page in PDF and printing ([#26](https://github.com/jfuji-dev/mitamama/issues/26))
- Fix: the copy, edit and remove icons in the link tooltip are no longer almost invisible ([#28](https://github.com/jfuji-dev/mitamama/issues/28))
- Fix: copy, cut, paste and select all (`Cmd/Ctrl+C` etc.) now work in the link URL field
- Fix: removing a link now always removes the whole link, even if only part of it is selected or it contains bold text. Double-clicking the toolbar link button no longer opens the URL field, and clearing the URL removes the link instead of leaving `[text]()` ([#28](https://github.com/jfuji-dev/mitamama/issues/28))

## 0.2.1

- Fix: images on their own line are no longer cut off on the left and right when the editor gets narrower or when exported to PDF / HTML. Images taller than a page now fit on one page in PDF ([#18](https://github.com/jfuji-dev/mitamama/issues/18))
- Fix: long inline code without spaces (hashes, URLs, paths) in table cells now wraps instead of being cut off ([#19](https://github.com/jfuji-dev/mitamama/issues/19))
- Fix: small images on their own line (badges, icons) are shown at their actual size instead of being enlarged. The caption button now appears to the right of the image, and the image resize handle is removed (the size was never saved) ([#20](https://github.com/jfuji-dev/mitamama/issues/20))
- Fix: block math wider than the page is scaled down to fit in PDF and printing instead of being cut off ([#21](https://github.com/jfuji-dev/mitamama/issues/21))
- Fix: Mermaid diagrams taller than a page are scaled down to fit on one page in PDF and printing ([#22](https://github.com/jfuji-dev/mitamama/issues/22))

## 0.2.0

- New: export the document as a single self-contained HTML file (Command Palette "Mitamama: Export as HTML..." or the settings menu). Mermaid diagrams, math and local images are embedded
- New: export the document as PDF ("Mitamama: Export as PDF..."). It is printed with the Microsoft Edge, Google Chrome or Chromium already on your PC, with headings as PDF bookmarks. Paper size: `mitamama.pdf.pageSize`; browser location: `mitamama.pdf.browserPath`
- New: choose the colors of exported files with `mitamama.html.colorMode` and `mitamama.pdf.colorMode`: `light` (default, white background), `dark`, or `editor` (same as your VS Code color theme). Mermaid diagrams are redrawn in the same colors
- New: page breaks for PDF export and printing. Insert them from the slash menu, or write `<div style="break-before: page;"></div>` on its own line
- Fix: the "+" block handle no longer goes off the left edge when the editor is narrow, so you can always click it ([#14](https://github.com/jfuji-dev/mitamama/issues/14))

## 0.1.1

- Fix: typing the first character in a new Mermaid or math block no longer hides the source editor, so you can keep writing ([#8](https://github.com/jfuji-dev/mitamama/issues/8))
- Fix: Mermaid "Syntax error in text" images no longer pile up at the bottom of the editor while a diagram is incomplete ([#8](https://github.com/jfuji-dev/mitamama/issues/8))

## 0.1.0

First public release.

- Edit Markdown in the rendered view: headings, lists, task lists, tables, links, images, code blocks, footnotes and math
- Mermaid diagrams: live preview, a separate tab with pan and zoom, and copy as PNG
- Source Control changes highlighted in place, with navigation between changes
- YAML / TOML front matter block
- Paste or drop images into a folder next to the Markdown file
- `default` (follows your theme) and `github` preview styles
- English and Japanese UI
