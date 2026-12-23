---
name: pages
description: Make any graphic content as static HTML and CSS, render it with headless Edge, and export it as PNG or PDF. Covers documents in standard paper formats (posters, flyers, invitations, cards, menus, family trees), images of any size (banners, social media visuals, wallpapers, illustrations), screen pages up to complex interactive ones, and UI mockups of an app. Also the base guide on how to design graphic content. TRIGGER when the user asks for a page, poster, flyer, card, invitation, family tree, image, banner, visual, document to print, or a PNG / PDF of one; for a UI mockup, a screen design, or a layout or style exploration; also before editing a `.html` page, anything under `mockups/`, or resizing a photo in the project. SKIP for building the real UI in the app's own stack, charts (`dataviz`), and joke drawings (`amateur-paint`).
---

## Folder layout

In the project folder:

- `*.html` at the root, one per piece (`affiche.html`, `banniere.html`), CSS and JS inline or beside it (`affiche.css`, `arbre.js`).
- `_shared/render.js`: the render helper, copied from this skill's folder (Read it, then Write it into the project) when the project has none. Every page loads it first in `<head>`: `<script src="_shared/render.js"></script>`.
- `images/`: resized copies of the user's photos, made by `photo/resize`. Pages link `images/<name>.jpg`.
- `renders/<page>/`, beside the page: check renders, numbered (`001.png`, `002-2.png`). Yours, not the user's.
- `exports/`: the PNG and PDF handed to the user.

Variants to compare are separate files (`affiche-a.html`, `affiche-b.html`), or one page behind a query key when they share most of the code (`theme=clair|sombre`).

## UI mockups of an app

In the app's project, everything goes under `mockups/`, ignored by git (add `/mockups/` to `.gitignore`), instead of the project root:

- `mockups/<subject>.html`: one page per subject, named after what it shows (`retry-buttons`). Never a round, phase or date in a name.
- `mockups/_shared/render.js`: the render helper.
- `mockups/renders/<subject>/`: its renders.

Working on one:

- Same subject, even in another session: edit its page in place. The numbered renders keep the earlier attempts comparable.
- Directions to compare: one page behind `variant=a|b`. Once the user picks one, remove the others.
- A hover state (hovered element, open menu, tooltip) draws the mouse cursor at the hovered point.
- A decision worth keeping goes in the project's `notes/`.
- Subject built in the app: the app is the reference. Offer to delete the page and its renders.

## The three kinds of output

### Document in a paper format

One `.sheet` element per printed page, sized in millimeters:

```css
@page { size: A4; margin: 0; }            /* "A4 landscape", "A3", "105mm 148mm", ... */
html, body { margin: 0; }
.sheet {
  width: 210mm; height: 297mm;
  box-sizing: border-box; padding: 12mm;  /* safe margin: home printers clip the edges */
  overflow: hidden; break-after: page;
  print-color-adjust: exact; -webkit-print-color-adjust: exact;
}
.sheet:last-child { break-after: auto; }
@media screen { .sheet + .sheet { border-top: 1px dashed #bbb; } }
```

| Format | mm | px at 96 dpi |
|---|---|---|
| A2 | 420 x 594 | 1587 x 2245 |
| A3 | 297 x 420 | 1123 x 1587 |
| A4 | 210 x 297 | 794 x 1123 |
| A5 | 148 x 210 | 559 x 794 |
| A6 (postcard) | 105 x 148 | 397 x 559 |
| Business card | 85 x 55 | 321 x 208 |
| US Letter | 216 x 279 | 816 x 1056 |

Swap the numbers for landscape. Sizes inside a sheet in `mm` or `pt`, never `vw` / `vh`. No screen margin or background around the sheets: a PNG at the sheet's px size must show only that sheet. The PDF takes every sheet; a PNG takes one, picked with `--query sheet=<n>`, and `--scale 3` for print quality.

Several small pieces on one sheet (cards, labels, place cards): a grid of fixed-size boxes inside the sheet, with thin cut marks if the user will cut them.

### Image of a given size

One `.canvas` element at the exact pixel size, nothing else on the page:

```css
html, body { margin: 0; }
.canvas { width: 1200px; height: 630px; position: relative; overflow: hidden; }
```

Render with the same `--width` / `--height`, `--out exports`. For a sharper or larger file, keep the design size and raise `--scale` (2 doubles each side). Common sizes: social post 1080x1080, story 1080x1920, link preview 1200x630, banner 1500x500, wallpaper 1920x1080 or 2560x1440, phone wallpaper 1170x2532.

### Screen page

Plain responsive CSS (flex, grid, `max-width` + `margin: 0 auto`). Check at 1280x800, and at 390x844 when it may be opened on a phone. Render long pages with a taller `--height` to see the whole scroll.

## Direction

- The style comes from the request: subject, audience, mood. A wedding announcement, a party flyer and a dashboard share nothing.
- When the request says nothing about style, propose 2 or 3 contrasting directions as quick renders before building the whole piece.
- Rich effects are welcome: overlapping layers, textures, SVG, CSS filters and blend modes, animations, broken or layered layouts.
- Colors and fonts live as custom properties on `:root`, used everywhere instead of raw values, so a direction can be swapped quickly.

## Legibility

Whatever the style:

- Text meant to be read has enough contrast against its background (4.5:1 for body text).
- Text over a photo sits on something that carries it (a band, a gradient, a shadow), not straight on busy pixels.
- Photos use `object-fit: cover` with `object-position` on the subject, so faces stay in frame.

## Fonts

- Web fonts from Google Fonts, linked in `<head>` with `display=block` so the render waits for them:

  ```html
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@700&family=Inter:wght@400;600&display=block">
  ```

  Always end the stack with a system fallback of the same style (`"Playfair Display", Georgia, serif`). Viewing the page and rendering it need internet; the exported PNG and PDF carry the font.
- Windows system fonts work offline: Segoe UI, Georgia, Cambria, Constantia, Candara, Corbel, Bahnschrift, Segoe Script, Segoe Print, Gabriola.

## Interactive pages

- Classic `<script src>` tags only: `type="module"` and `import` are blocked on `file://`. Split code across several files loaded in order, sharing a single global object (`window.app`).
- No `fetch` of project files (blocked on `file://`). Data lives in a script: `data.js` with `window.app.data = [...]`.
- `localStorage` works for remembering choices between visits.
- Every state worth checking is reachable from the query, through the `data-*` attributes `render.js` sets on `<html>` (`?tab=photos` -> `[data-tab="photos"]` in CSS, `document.documentElement.dataset.tab` in JS). Render each state with `--query`.
- Motion is live CSS animation. `--at <ms>` freezes it at that time for a render; pick a time past the entry animations.

## `render.js`

- Copies query pairs to `data-<key>` on `<html>`.
- `sheet=<n>`: removes every `.sheet` but the n-th, for a PNG of one sheet.
- `#t=<ms>` (the render's `--at`): waits for fonts and load, then pauses every animation at that time.

## Commands

From the project folder:

- `canif auto page/render <page> --width <w> --height <h> [--scale <n>] [--query <k=v&...>] [--at <ms>] [--out exports]`: PNG. `<page>` without `.html` (`affiche`, `mockups/retry-buttons`). Default `renders/<page>/<next>.png` beside the page; `--out exports` writes `exports/<page>.png`. Query values and `-t<ms>` join the file name.
- `canif auto page/pdf <page>`: `exports/<page>.pdf`, paper size from `@page`, no browser header or footer.
- `canif auto photo/resize <photo> [--name <name>] [--max <px>]`: `images/<name>.jpg`, longest side 2000 by default, turned upright. `--max 3000` for a photo covering a whole A3 sheet or more.

## Checking

- Render after every change and Read the render (or the PDF) before presenting. Look for cut or overflowing text, unwanted wrapping, missing images or fonts, empty areas, content spilling onto an extra sheet, text hard to read on its background.
- Fix, re-render, Read again. Never present an unchecked render.
- Attach the checked renders with vigie's `set_attachments`. Never publish an Artifact.
- Say which file to open: the page for the screen, `exports/` for printing or sending.
