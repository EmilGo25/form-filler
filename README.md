# Form Filler

Import a PDF, get input boxes placed on its blanks automatically, fill them in, and
export a filled copy.

The PDF never leaves the browser — parsing, rendering, editing, and export all run
client-side. The only thing that goes to a server is a page image, and only when you
ask for model-based detection.

## Setup

```bash
npm install                 # also copies the pdf.js worker and fetches a Unicode font
cp .env.example .env.local  # add your ANTHROPIC_API_KEY
npm run dev
```

Open http://localhost:3000.

`ANTHROPIC_API_KEY` is only needed for the detection pass; everything else works
without it.

### Password

A hosted copy asks for one shared password, `APP_PASSWORD` (at least 12 characters; use a
random one, since guesses aren't limited). Signing in lasts 30 days, and changing the
password signs everyone out.

`npm run dev` has no login unless you set it. A production server without a valid password
lets nobody in; only `/api/health` stays open, for uptime checks.

### Using a Claude subscription instead of an API key

```bash
claude auth login           # once, with your Claude plan
npm run dev:subscription
```

This sets `DETECT_AUTH=subscription`, which runs the detection pass through the Claude
Agent SDK on your Claude Code login (`lib/server/subscription.ts`). Usage counts against
your plan limits, and any `ANTHROPIC_API_KEY` is ignored.

It is for your own use on your own computer: the server listens on localhost only and the
route refuses other callers. To host the app or share it, use an API key.

## How detection works

Three passes, cheapest first. Results are merged by overlap, so a field found twice
appears once and the more reliable source wins.

| Pass | When it runs | What it finds |
|---|---|---|
| **AcroForm** (`lib/detect/acroform.ts`) | On import, automatically | Widgets from a PDF that already declares a form. Exact geometry, zero cost. |
| **Text layer** (`lib/detect/text.ts`) | On import, when there is no AcroForm | Underscore and dot-leader blanks, checkbox glyphs, and empty space after a `Label:`. Instant, but needs a real text layer. |
| **Vision** (`app/api/detect/route.ts`) | When you press *Detect* | Renders the page to an image and asks Claude for the boxes a person is expected to fill. Handles scanned pages, which the other two cannot. |

The vision pass sends one page per request (four in flight at a time) and asks for
pixel coordinates in the rendered image, which are normalised to page fractions
server-side. It uses structured outputs, so the response is schema-validated rather
than parsed out of prose. Model and effort default to `claude-opus-5` / `medium` and
can be overridden with `ANTHROPIC_MODEL` and `ANTHROPIC_EFFORT`.

Detection is a starting point, not the final answer — every box can be moved,
resized, retyped, or deleted, and you can draw new ones with the toolbar.

## Editing

- **Select** — click a field to focus it; type into text fields, click checkboxes.
- **+ Text field / + Checkbox** — drag on the page to place a new one.
- Drag the blue dot to move, the corner square to resize, `×` or <kbd>Delete</kbd> to remove.
- `Esc` returns to Select.

## Auto-save

Filling a long form is many minutes of work, so nothing is held only in memory.
Every edit is mirrored into IndexedDB (`lib/session.ts`), debounced so a burst of
typing writes once, and the header shows a *Saved* indicator.

Sessions are keyed by a **SHA-256 hash of the file's bytes**, one per uploaded
document:

- Re-opening the same PDF restores its fields and values automatically — and skips
  detection, so you never pay to re-detect a document you have already processed.
- Working on a second document never overwrites the first. The import screen lists
  saved sessions under *Continue where you left off*, each resumable or deletable.
- Renaming a file keeps its session; editing its contents starts a new one.
- *Open a different PDF* keeps the current session rather than discarding it.

The PDF bytes and the field state live in separate object stores: bytes are written
once on import, state on every edit, so megabytes never move through the hot path.
Storage is capped at the 5 most recently touched documents.

## Export

*Export filled PDF* writes the values into a copy of the original (`lib/export.ts`):

- Fields that came from an existing AcroForm are set through the form and flattened,
  so they keep the document's own layout.
- Everything else is drawn onto the page — text auto-shrinks to fit its box, and
  checkmarks are drawn as strokes so they never depend on font coverage.
- Text is reordered for right-to-left scripts (`lib/bidi.ts`), because PDF renderers
  draw glyphs in the order given. Hebrew and mixed Hebrew/Latin values come out
  reading correctly.
- Page rotation (`/Rotate` 90/180/270) is mapped through to user space.

Glyphs come from Noto Sans Hebrew, fetched into `public/fonts/` at install time. If
that fetch failed, export still works but falls back to Helvetica, which is Latin-only.

## Layout

```
app/
  page.tsx              editor: state, toolbar, page navigation, export
  api/detect/route.ts   vision detection endpoint
  login/, api/login/    password page and sign-in
components/
  Dropzone.tsx          import screen
  PageView.tsx          page canvas, drawing, drag and resize
  FieldBox.tsx          one overlay input
  Sidebar.tsx           detection controls and field list
proxy.ts                blocks everything but the health check until signed in
lib/
  server/auth.ts        password check and session cookie
  types.ts              Field model — geometry is normalised to the page
  pdf/document.ts       pdf.js loading and rendering
  detect/               acroform | text | merge | orchestration
  export.ts             pdf-lib output
  bidi.ts               logical to visual reordering for RTL
```

## Known limits

- One page is rendered at a time; there is no continuous scroll view.
- Detection rasterises each page on the main thread, and Chrome throttles canvas
  work in background tabs — a long run slows by roughly 10x if you tab away. Keep
  the tab focused, or move rasterisation to an `OffscreenCanvas` worker.
- Text fields are single-line unless the value contains newlines.
- The bidi reordering is a single-line subset of the Unicode algorithm — enough for
  form values, not for paragraphs.
- Detection quality on dense multi-column scans depends on the model; expect to
  adjust a few boxes by hand.
