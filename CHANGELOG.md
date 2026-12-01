# Changelog

## Unreleased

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
