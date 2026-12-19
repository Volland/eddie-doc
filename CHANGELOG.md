# Changelog

All notable changes to **Eddie Doc — AsciiDoc PDF Review** are documented here.
This project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.5.0] - 2026-12-19

### Added

- **Comments from Word documents.** `eddie open`, `append`, `extract` and `map`, the
  VS Code commands and the Obsidian plugin now accept a commented `.docx` wherever they
  accept an annotated PDF. Both kinds of document map: the rendered chapter (via
  DocBook/pandoc or an export) and the raw AsciiDoc source pasted into Word, whose
  markup is recognised and stripped before matching. Replies are folded into their
  comment. The `.docx` reader is pure TypeScript (ZIP + DEFLATE), so it works on
  Obsidian mobile.
- **Word tracked changes become edits.** Deletions, insertions and replacements in a
  `.docx` map as strikeout, insert and replace marks, cut on whole words so they are
  found in the source (a change inside a word, or to punctuation, replaces the word).
  *Apply all confident edits* and `eddie apply` make them in the AsciiDoc source; a
  whole inserted paragraph is left as a note to place by hand.
- **`suggestedText`** in the sidecar (optional, additive): the exact new text a
  reviewer's tool recorded. Every Host prefers it to a suggestion guessed from the
  note. Inserts are now also found when their sentence wraps over several source
  lines, and replace marks get a *Replace marked text…* quick fix.
- The agent skills explain Word reviews: `eddie-review` covers Word comments, tracked
  changes and inserted-paragraph notes; `eddie-pipeline` maps a `.docx` like a PDF.
  Run `eddie skills` (or the editor command) again to update installed copies.

## [1.4.6] - 2026-11-13

### Fixed

- Community-directory review: removed the one `eslint-disable` directive comment (an
  error), rewrote the two control-character regexes in the terminal UI as plain loops,
  and removed an unused import, an unnecessary type assertion and two `any` leaks in the
  CLI and the VS Code CLI installer. `docs/obsidian-publish.md` now says how to run the
  review's linter locally.
- The VS Code host no longer uses `any` to read a tree node, passes an unbound method to
  `filter`, or interpolates a `Uri` into a template. The benchmark (`npm run bench`)
  writes its report to stdout instead of `console.log`, so `--json` can be piped.

### Added

- **Agent Skills for AI coding tools.** Three skills: `eddie-review` (work through an
  editor's remarks with `eddie`), `eddie-anchors` (keep `// eddie:` lines intact when
  editing `.adoc`) and `eddie-pipeline` (map PDFs, rounds, reports, stamping, CI).
- **`eddie skills`** asks which tools you use (Claude Code, Codex, Cursor, Gemini CLI,
  Copilot, others; detected ones preselected) and whether for the project or your
  account, then installs into the fewest folders those tools read (`.claude/skills`,
  `.agents/skills`). `--tool`/`--scope` for scripts; `list`, `remove`, `show`.
  Installed skills are versioned, and a same-named skill you wrote is never touched.
- Website: a new [AI agents](https://volland.github.io/eddie-doc/agents.html) page on
  using Eddie with Claude Code, Codex, Cursor, Gemini CLI and Copilot; the home page
  announces the skills; the pages now fit phone screens.
- The same installer as **Install Agent Skills for AI Tools…** in VS Code, **Install
  agent skills for AI tools…** in Obsidian (into the vault), and the `S` key in `eddie tui`.

## [1.4.5] - 2026-10-13

### Added

- **`eddie` CLI with every VS Code command.** `open`, `append`, `merge`, `rounds`,
  `describe`, `delete`, `remap`, `list`, `show`, `resolve`, `reopen`, `confirm`,
  `relink`, `remap-item`, `triage` (with `-i`), `reply`, `preview`, `apply`, `fix`,
  `anchor`, `strip`, `report`, `stamp`, `extract`, `map`, `status`, `folder`,
  `migrate`, `config`. It runs the shared review store, reads `eddieDoc.*` from
  `.vscode/settings.json` (plus `.eddie.json`, `EDDIE_DOC_*`, `--set`), offers
  `--json` throughout, and asks before changing the manuscript (`--yes` in scripts).
  `map`, `stamp --review` and `anchor --review` behave as before.
- **`eddie tui`**: a full-screen terminal browser over documents → mappings →
  annotations, showing comment, source lines and replies for the selected remark;
  single keys resolve, confirm, reply, link, triage, re-match, fix and apply.
  `eddie rounds` with no argument lists every mapping in the workspace.
- **npm package `@eddie-doc/cli`**, with no runtime dependencies, installing `eddie` and
  `eddie-doc`, and a full reference README (`packages/cli/README.md`).
- **The CLI ships in the extension.** `eddie` is on the PATH of integrated terminals
  (`eddieDoc.cli.addToTerminalPath`) and runs on VS Code's runtime. New commands:
  *Install 'eddie' Command in PATH*, *Open Terminal with Eddie CLI*.

### Changed

- VS Code re-reads a `.review.json` changed on disk, by the CLI, a sync client or
  another editor, so the tree reflects it without a reload.
- pdf.js's polyfill warnings no longer print on every CLI run; set `EDDIE_DEBUG=1` to
  see them.

## [1.4.4] - 2026-10-05

Obsidian plugin, fixes from the community directory's lint review of 1.4.3:

- The bundle no longer contains `new Function`: the build points pdfjs's two uses (an
  eval probe and PostScript function compiling) at a stub that throws, so pdfjs reports
  "no eval" and takes its interpreter path. Output is unchanged.
- Timers go through `window.setTimeout` (popout-window safe); `globalThis` uses became
  `window`/`self`; elements are created with `createEl`/`createSpan`/`createDiv`.
- The core no longer calls the global `fetch`: the host supplies the transport, and the
  semantic fallback reports an unreachable backend when it has none.
- `onunload` is synchronous, the embed cache sits under `vault.configDir`, the claim
  decision uses `null` instead of an `"unknown"` string, and a list of smaller lint fixes
  (unnecessary escapes and assertions, deprecated `substr`/`setDynamicTooltip`, unused imports).
- Layout uses `gap` instead of `column-gap`, which Obsidian 1.6 flags as partial support.

## [1.4.3] - 2026-10-05

Obsidian plugin, fixes from the community directory's code review:

- The PDF engine no longer creates a `<script>` element. Its main-thread fallback, used
  if a device refuses background workers, now runs the worker code bundled into
  `main.js`, so no code is loaded or evaluated at run time. `main.js` grows from 2.2 to
  3.4 MB because the worker code is in it twice (as text for the worker, and as a module
  for the fallback).
- Removed a lint suppression comment in the PDF stamping code; the check it guarded is
  now a plain loop with identical behaviour.
- Guarded against a bug this change would otherwise have introduced: pdfjs's worker module
  sets a `pdfjsWorker` global on import, which Obsidian's own PDF viewer reads. The plugin
  restores it, and the end-to-end suite checks it (73 checks, up from 65).

## [1.4.2] - 2026-10-05

Release files now carry GitHub artifact attestations, which the community directory
recommends: anyone can run `gh attestation verify main.js --repo Volland/eddie-doc` to
check that a downloaded file was built from this repository by the release workflow.
CI is now the only thing that publishes release files; `release.sh` pushes the tag and
waits for the workflow. No change to the plugin itself.

## [1.4.1] - 2026-10-05

Obsidian plugin: changes made after reading Obsidian's current plugin guidelines,
before submitting to the community directory. No change to the review format or to
VS Code behaviour.

- Files in the vault are written through Obsidian's Vault API (`create`, `process`,
  the file manager's trash) so other plugins and Sync see ordinary edits. The
  Adapter API is kept only for what the index cannot see: dot-folders, files that
  were just synced in, and directory listings.
- Starting Obsidian no longer scans every file in the vault for legacy sidecars;
  those are found when their manuscript is opened.
- Removed an unnecessary console message.
- Tested again in a real Obsidian: 65 of 65 checks on 1.8.4 and 1.13.7.

## [1.4.0] - 2026-10-05

The first Obsidian release, published on GitHub (not the VS Code Marketplace).
Tested on desktop Obsidian (1.8.4 and 1.13.7) and tried by hand on a phone; large
PDFs on a phone have not been measured. A pre-release, 1.4.0-beta.1, preceded it.

### Added
- **Obsidian plugin.** Eddie Doc now also runs in Obsidian, desktop and mobile,
  from the same package and the same review format. A review panel replaces
  VS Code's tree view, Problems panel, comment threads and code actions: grouped,
  filterable annotations, the selected thread with replies and a resolve toggle,
  and buttons for every action (confirm, re-link, re-map, apply the suggested
  edit, preview the PDF). The editor gets line highlights, numbered gutter
  badges, hover text and optional end-of-line markers, all display-only. 32
  commands (offered only when they apply) cover the rest: rounds and mappings, anchors, report, stamp, extract.
  Reviews live in a visible `Eddie Reviews` folder with the annotated PDFs
  copied in, because Obsidian does not index or sync dot-folders and a PDF
  outside the vault is unreadable on mobile. `.adoc` files open in the source
  editor only if no other plugin has claimed them. See `docs/OBSIDIAN.md`.
  **New. Tested in a running desktop Obsidian (1.8.4 and 1.13.7) by `npm run e2e:obsidian`
  (65 checks, including pairing with AsciiDoc Live); not yet on a phone** — see the status notes
  there and `docs/obsidian-qa.md`. Also: sidecars changed by another device or
  sync client are re-read and merged rather than overwritten (the other copy is
  kept beside it); renaming a manuscript, PDF, review folder or sidecar keeps the
  review attached; mapping, stamping and extraction show per-page progress, free
  each page as they go and can be cancelled; an optional built-in PDF viewer
  draws the page and the marked rectangle itself; panel filters (including kind
  and page) are remembered; right-click entries on annotated lines, PDFs and
  mapped `.adoc` files.

### Changed (internal)
- **Host-neutral core.** All review logic moved to `src/core/` and runs
  unchanged in VS Code, Obsidian and the CLI behind a small set of ports
  (storage, host services, PDF engine). `ReviewStore` is now host-neutral:
  file reads are async, and saves are queued, coalesced and serialized instead
  of written synchronously on every change — `await store.flush()` when the file
  must be on disk. A synchronous pure-TypeScript SHA-256 replaces `node:crypto`.
  `npm run check:core` fails the build if the core imports `vscode`, `obsidian`
  or a Node builtin. No change to the sidecar format or to VS Code behavior is
  intended; see `docs/adr/0001-*.md`.

- **Add PDFs to an existing mapping.** *Add PDFs to This Mapping…* (view menu,
  a mapping's context menu, or *Open PDF Review* on a document with history)
  appends one or more PDFs' marks to a mapping's list. A mark the mapping
  already holds is skipped, so the editor's re-sent copy contributes only its
  new marks; the byte-identical file is refused outright. Each mark remembers
  which PDF it came from, and *Preview in PDF* opens that one.
- **Merge mappings.** *Merge Mappings into This One…* folds other mappings of the
  same document — typically other editors' marks on the same round — into one
  list. Resolved state, notes, replies, hand-made links and anchors move with
  every mark; a remark both mappings hold is kept once with both copies' state
  combined; the merged sidecars are removed.
- **Numbered remarks.** Every mark gets a number and the initials of whoever made
  it — `#3 VP` — leading every label, the report, and the text of stamped PDFs.
  Numbers are stored and never change: re-maps, added PDFs and merges only ever
  append. Initials fall back from the PDF author to the reviewer or origin you
  recorded, and a placeholder author such as `Editor` does not count as a name.
- Format: additive `pdfs`, `items[].number`, `items[].initials` and
  `items[].annotation.pdf` (still version 3; see `docs/FORMAT.md`). Sidecars
  written before this are numbered in reading order when loaded.

Marks stop drifting. Re-matching an established link could only ever degrade it
— it compares the editor's original PDF wording against prose that has since
been rewritten — and it ran on every save. Links are now *maintained* rather
than recomputed, and bound to the text itself the moment a PDF is mapped.

### Fixed
- **Rewriting the document silently moved the marks.** The save-time re-map
  discarded the position it already had (kept correct by live tracking, which
  follows your real edits) and re-derived it by matching the editor's original
  wording against the current text. Once the marked sentence is rewritten the
  strongest remaining candidate is some *other* paragraph that still shares its
  vocabulary — a confident wrong answer, which then overwrote the right one.
  An established link is now defended, not recomputed: a hand-picked line, a
  marker, or a link you vouched for is never re-searched, and an automatic link
  only *moves* for a match at least as good as the one it would replace.
- **Confirming a match did nothing that lasted.** `confirmed` was the one field a
  re-map did not carry forward, so every save quietly un-vouched the item and
  then re-matched it — discarding the only signal a human had given it.
- **A lost anchor fell through to guessing.** When a marker, block id and
  fingerprint all failed to resolve, the item was handed to the fuzzy matcher —
  precisely the case where it is least trustworthy. It now holds its place and
  is flagged instead.
- **Editing shook the page.** Typing in a mapped `.adoc` rebuilt the UI far more
  often than it needed to, and the rebuilds were visible as the text jumping
  under the cursor.
  - The save-time re-map ran on every save. With autosave on, "on save" means
    *every second while you type* — and each pass re-ran the matcher over every
    round, rewrote every sidecar and refreshed the whole UI. It is now debounced
    to a pause in typing, and skipped entirely when the text is byte-for-byte
    what those positions were already matched against.
  - `remapAll` fired a change event **per round**, so a document with three
    mappings rebuilt the tree, the decorations and the comment threads three
    times per save. Worse, it made each round active in turn as it went, so the
    UI rendered every round on the way past before settling back. One event per
    document now, and the round on screen stays on screen.
  - Markers and problems were re-applied on every keystroke. An end-of-line
    marker takes up room in the line, so re-applying it mid-word re-wraps the
    paragraph being typed into. Redraws now settle 200 ms after the last
    keystroke; anchor tracking itself still happens per keystroke, as it must.
- **Replies could not be typed.** Clicking into a thread's reply box reflowed
  everything and threw the box away. Three things were tearing the widget down:
  every refresh disposed and recreated all threads (a disposed thread takes its
  popup, focus, typed text and expanded state with it), focusing the box fires an
  active-editor change that triggered exactly that refresh, and keystrokes in the
  box could be read as edits to the manuscript — shifting every annotation anchor
  under the cursor. Threads are now reconciled in place: only fields that
  actually differ are written, and the disclosure state belongs to the user after
  creation. Refreshes are skipped when focus merely leaves the text editors, and
  only real files on disk count as the manuscript, so a reply box, a diff side or
  a git buffer can no longer masquerade as the `.adoc`.

### Added
- **The editor's query number leads every label.** Copyeditors number their
  queries — `[12]`, `[C7]`, `[AU 3]` — and then discuss them by number, so that
  number is how a remark is addressed. It can sit anywhere in the comment, and
  every label here is length-capped, which made a trailing `[12]` the first
  casualty of truncation. It is now lifted to the front of the tree row, the
  inline marker, the hover, the comment thread header and body, the Problems
  entry and the report, and removed from the prose beside it so it is never
  printed twice. The pattern is deliberately narrow — it must contain a digit and
  stay short — so a comment quoting `[source,ruby]` or `[#anchor]` never gets
  markup promoted to a heading. The sidecar still stores the comment exactly as
  the editor wrote it.
- **Anchoring on import** (`eddieDoc.autoAnchor`, on by default). Invisible
  `// eddie:<id>` markers are written into the source as soon as a PDF is
  mapped, because import is the one moment the source still resembles what the
  editor read — the only moment matching can be trusted. From then on a mark
  resolves an identity that travels with its paragraph through any rewrite,
  `sed`, merge or agent pass. Applied as one undoable edit and saved at once (a
  sidecar naming markers that aren't on disk would be worse than no anchors); if
  you had unsaved work the markers are left dirty for you to save. Asciidoctor
  strips `//` comments, so they can never reach a rendered PDF.
- **Stale marks.** When nothing holds a link any more, the item keeps its last
  known place and is marked `stale`: routed to *Needs review*, labelled on the
  row, explained in the tooltip and hover, and counted in a warning when it
  happens. *Confirm Match* or *Re-link* clears it. Nothing relocates quietly.
- `eddieDoc.inlineMarkers` (default on) — turn off the `✎ <kind>` label at the
  end of each annotated line. It occupies room in the line, so in wrapped prose
  the paragraph re-wraps when a marker appears or changes width. Off keeps the
  line highlight, the overview-ruler mark and the hover.

### Changed
- **Comment threads start collapsed.** Every unanswered mark used to open its
  thread as the document opened, on the theory that the work still to do should
  be what you see. At one mark per chapter that reads well; at thirty it buries
  the prose in boxes, and — with word wrap on, as prose usually is — clicking any
  one of them re-lays out the page under the cursor, so the click misses the
  reply box. The gutter icon, the end-of-line marker and the tree already say
  where the work is. `eddieDoc.expandThreads` restores the old behaviour.
- Editing a reply happens in the thread itself, with *Save* and *Cancel*, instead
  of in a modal input box. A reply is read in context, so it is rewritten in
  context; emptying the box restores the previous text rather than saving a blank
  reply, since deleting is its own explicit action.

## [1.1.0] — 2026-08-09

Fits the real editing process. A manuscript goes through several rounds of
edits, and one round often comes back as several annotated PDFs from several
places at once — the model of "one `.adoc`, one sidecar, one PDF" could not hold
any of that, and it put its files in the folder authors ship. Reviews are now
rounds of mappings, stored outside the manuscript.

Closes the review loop. Annotations used to be lost the moment the PDF was
rebuilt — Asciidoctor has no concept of them — and there was nowhere to answer
the editor. Now the review survives a rebuild, and replies are first-class.

### Added
- **Revisions and mappings.** A document's review is now a set of *revisions*
  (`rev-1`, `rev-2`, …), each holding one or more *mappings* — one per annotated
  PDF. Two editors' marks on the same round are separate files with separate
  review state, so neither overwrites the other. *Start New Review Round* and
  *Add Annotated PDF to Current Round* are the two entry points; *Open PDF
  Review* asks which round a PDF belongs to once a document has history.
- **A review folder** — `eddieDoc.reviewFolder`, default `.eddie` at the
  workspace root, with subfolders mirroring the manuscript tree. Mappings,
  metadata, reports and intermediate PDFs live there instead of beside the
  `.adoc`, so the folder an author delivers stays clean. Set it to an empty
  string to keep the old layout.
- **Round and mapping metadata**, editable with *Edit Round Details*: round
  label, received date and note; the origin (publisher, agency, site), reviewer
  and kind of review (`copyedit`, `proofread`, `developmental`, `technical`,
  `legal`); and the kind of PDF mapped (`annotated`, `proof`, `clean`,
  `stamped`) — a round involves several PDFs of one chapter and only an
  annotated one carries marks. Sidecars also record the artifacts they produced
  (reports, stamped PDFs).
- **Round switching in the UI**: a *Rounds* group at the foot of the tree lists
  every mapping with its progress and switches on click, *Switch Round /
  Mapping* does the same from the palette, and the status bar and tree header
  now name the round on screen (`chapter-01 ⇄ r2 · Acme Editorial`).
- `eddieDoc.importPdfs` copies each annotated PDF into its round's `pdf/` folder
  so a round stays readable after the download folder it arrived in is cleared;
  `eddieDoc.stampOutput` and `eddieDoc.reportOutput` decide whether stamped PDFs
  and exported reports go to the review folder or beside the source.
- *Move Reviews into Review Folder* relocates sidecars still sitting beside a
  manuscript, showing every `from → to` first and rewriting each file at its new
  location so the relative paths inside stay correct.
- **Review format version 3**: every sidecar now records its own `revision`,
  `mapping`, `pdf.role` and `artifacts`, so a review's history reconstructs from
  the files alone with no index to keep in sync. Items are byte-for-byte
  unchanged from v2. Spec: [docs/FORMAT.md](docs/FORMAT.md); schema:
  [schema/review-v3.schema.json](schema/review-v3.schema.json).
- **Stamp the review onto a fresh render** — `eddie-doc stamp` (and
  *Eddie Doc: Stamp Reviewed PDF*) writes the editor's marks and your replies
  into a newly generated PDF as real PDF annotations, producing
  `<name>.reviewed.pdf` beside the untouched clean render. Positions are
  re-derived from the *current* source text, so repagination, font changes and
  rewrites don't matter. Every annotation carries an explicit appearance stream
  — without one, Preview.app draws nothing at all.
- **Reply threads** — annotations are now threaded comments in the editor
  gutter, via VS Code's native Comments API. Replies persist in the sidecar
  (`state.replies`) and are written into the stamped PDF as `/IRT` threads,
  which Acrobat renders as a conversation. `eddieDoc.authorName` sets the name
  on your replies (defaults to your git `user.name`).
- **Durable source anchors** — *Eddie Doc: Anchor Annotations in Source* writes
  invisible `// eddie:<id>` markers above annotated blocks and records them in
  `state`/`anchor`. A marker travels with the text, so an annotation stays on
  its paragraph even when the prose is rewritten outside the editor, where live
  position tracking cannot follow. Asciidoctor strips `//` comments before
  rendering: verified against a real 31-page chapter, the marked and unmarked
  sources produce byte-identical rendered text and the same named destinations.
  Anchoring is opt-in per chapter and never happens automatically; `strip`
  removes the markers again.
- `match.method` gained the deterministic tiers `marker`, `blockId` and
  `fingerprint`. These resolve an identity recorded in the source rather than
  measuring similarity, so they always win over `fuzzy`/`semantic`/`lexical`.
- CLI verbs: `map` (the previous behaviour, still the default), `stamp`,
  `anchor`, `strip`. `scripts/vendor-cli.sh` copies the built CLI — and the
  pdfjs worker it needs beside it — into a manuscript repo.

### Fixed
- **Input fingerprints were silently blank.** pdfjs *transfers* the array it is
  handed to its worker, detaching the caller's buffer, so hashing the same array
  afterwards hashed zero bytes and recorded `e3b0c442…` — the SHA-256 of nothing
  — as the PDF's digest. Staleness detection was dead for every sidecar written
  that way. The extractor now hands pdfjs a copy, the store fingerprints before
  extracting, and the zero-byte digest is ignored on read so existing sidecars
  recover instead of reporting as permanently stale.
- **Annotations at the same spot were dropped.** Item ids derive from page plus
  rounded geometry, which is not unique: two marks on one paragraph collided and
  the later one was discarded. Colliding ids are now suffixed instead. A real
  chapter lost 9 of 40 annotations to this on re-import.
- `--json` output could be corrupted by pdfjs's import-time polyfill warnings,
  which went to stdout. CLI results now go to stdout and all diagnostics to
  stderr, so the output is safe to pipe.

## [0.1.11] — 2026-08-03
- Release tooling: the producer-sync hook logs to stderr so the version bump's
  output can no longer corrupt packaging.

## [0.1.10] — 2026-08-03

Keeps the source ⇄ PDF ⇄ sidecar triangle explicit and safe: every chapter
keeps its own `<file>.review.json` bound to its own PDF, and nothing rebinds
silently.

### Added
- **Status-bar pair indicator** — always shows the active `source ⇄ PDF` pair
  (with a warning marker when the recorded PDF is missing on disk); click it to
  switch between loaded reviews.
- The sidebar header now shows the full pair (`chapter.adoc ⇄ chapter.pdf`),
  not just the source name.
- **Re-bind guard** — opening a different PDF for a source that already has a
  review asks before replacing it (state still carries over by content).

### Changed
- The sidecar producer version is now rewritten from package.json by an
  `npm version` lifecycle hook, so it can no longer drift between releases.

## [0.1.9] — 2026-08-03

Fixes driven by the first real-world publisher review round (a Manning
chapter PDF): 26 extracted "annotations" became 17 real ones, and 13–16 of 17
now map (vs 8 of 26 before).

### Fixed
- **Hyperlinks are no longer review items** — `Link` (and `Widget`) PDF
  annotations, e.g. asciidoctor-pdf cross-references, were extracted as junk
  "Note" items with no comment. A typical chapter carried 9 of them.
- **Running headers/footers no longer pollute anchors** — repeated page
  furniture ("22 Memory Systems for AI Agents", bare page numbers) is detected
  across pages and stripped before anchoring, so sticky notes near the page
  edge anchor to real prose instead of the title line.

### Added
- **Wrong-pair guard** — picking a PDF whose name matches a *different*
  workspace `.adoc` (e.g. CH03 PDF while CH02.adoc is open) now offers to bind
  the review to the matching source; after mapping, a mostly-unmatched result
  (< 40 %) warns that the PDF may belong to another file.
- Opening a review now brings the reviewed `.adoc` into the editor, so the
  sidebar, decorations and preview always show the session just mapped.

## [0.1.8] — 2026-08-02

### Added
- **Matching-quality benchmark** — `npm run bench` runs the real extraction +
  mapping pipeline over hand-verified golden corpora (`sample/*.golden.json`)
  and gates on the result, so matcher changes are measured, not eyeballed.
- **Export Review Report** — a command (and `dist/cli.js … --report`) that
  renders the session as a Markdown report (`<file>.review.md`) grouped into
  Open / Needs review / Unmatched / Resolved — the artifact you send back to
  your editor, with a staleness warning when inputs changed since mapping.
- **Second-round carry-over** — opening a re-exported PDF (which re-keys every
  annotation id) now carries resolved state, notes and manual links over by
  content fingerprint, so a new review round doesn't reset your progress.
- **Lexical fallback tier** (`eddieDoc.lexicalFallback`, on by default) —
  unmatched annotations get a second chance via character-trigram similarity
  against source paragraphs: catches inflected/typo'd wording with zero setup,
  no Ollama required. Tunable via `eddieDoc.lexicalThreshold`.

### Changed
- The semantic (Ollama) fallback now batches embeddings through `/api/embed`
  (with a legacy per-input fallback) and memoizes vectors in a persistent
  content-addressed cache, making re-maps near-instant instead of one HTTP
  round-trip per paragraph.

### Fixed
- Sticky notes parked in the page margin could anchor to a line in the wrong
  paragraph: nearest-line search now measures distance to each text run's
  rectangle (vertically weighted) instead of its centre. Caught by the new
  benchmark.

## [0.1.6] — 2026-07-12

### Added
- **Eddie Doc Review Format v2** — the `<file>.review.json` sidecar is now a
  portable, versioned, schema-validated standard: paths relative to the sidecar,
  SHA-256 content fingerprints for staleness detection, and each item split into
  `annotation` / `match` / `state`. See [docs/FORMAT.md](docs/FORMAT.md) and the
  [JSON Schema](schema/review-v2.schema.json).
- Project website with a plugin intro and the format spec, published via GitHub
  Pages at <https://volland.github.io/eddie-doc/>.

### Changed
- New logo — a cat whose muzzle is a fountain-pen nib — across the activity-bar
  icon, Marketplace icon, and website.
- Version-1 sidecars are migrated to v2 transparently on first write; no user
  action required.

## [0.1.5] — 2026-07-11
- Matching improvements and reliability fixes.

## [0.1.4] — 2026-07-11
- Added the PDF page preview webview.

## [0.1.3] — 2026-07-03
- Matching improvements.

## [0.1.0] — 2026-07-03
- Initial release: extract PDF annotations, fuzzy-map them to AsciiDoc source,
  and review them as tree items, inline decorations, and diagnostics.
