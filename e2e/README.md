# VMark E2E Harnesses

Two zero-dependency Node harnesses drive a **live VMark debug build** through
its Tauri MCP automation bridge (`ws://127.0.0.1:9323`):

| Harness | Command | Scope |
|---------|---------|-------|
| Smoke | `pnpm e2e:smoke` | Minimal happy path: connect → scratch tab → type → round-trip → screenshot → discard |
| Journeys | `pnpm e2e:journeys` | 52 user journeys covering jsdom-unreachable flows: tabs, mode switches, formatting, undo/redo, find bar, outline, open/save-to-disk, D1-D4 round-trip, non-markdown format dispatch, workflow split-pane, terminal workspace cwd/cd-sync, the Tier-0 data-integrity set (multi-doc save isolation, dirty-file close guard, autosave-to-disk, line-ending preservation, failed-save document preservation, external-change auto-reload), HTML export to disk (`index.html` + `standalone.html` written by the real writer), the Knowledge Base panel's live runtime probe (missing/ready state asserted, never skipped), unsaved-work recovery (the crash-recovery snapshot and the hot-exit session, read back from disk), an AI client's `document.write` through the real MCP sidecar, find/replace through the real bar, interface-language switching, native PDF export to disk, the update check, settings persistence, a genie run to an accepted suggestion, a workflow run to a file on disk, the agent edit journal across page lifetimes (a reload with a prepare held open, same-document navigation, an iframe load, rapid reloads), the comments panel's WebKit focus facts held in the app's own WKWebView, and the macOS-only embedded-browser set (open/read/act, approvals and their invalidation, SSRF policy per hop, no-bridge, occlusion, session round-trip, disabled gate, human takeover) |

Shared bridge client: `e2e/lib/bridge.mjs`. App-level driving/observation
helpers: `e2e/lib/vmark.mjs`. Disk fixtures: `e2e/lib/fixtures.mjs`.

---

# Journey suite (`pnpm e2e:journeys`)

Runner: `e2e/run-journeys.mjs`. Journeys live in `e2e/journeys/`, each
exporting `{ name, run(client, ctx) }`; they run sequentially over one bridge
connection, print `PASS`/`FAIL`/`SKIP` per journey with timing, and exit
non-zero if any fail. On failure a native screenshot lands in
`e2e/artifacts/<journey>-fail.png`.

The two-digit file prefix is a sort key, not a count, and numbers are never
reused: there is no `26-*` because the browser series was seeded at 27
(`a35d868bd`, 2026-07-26) while 21 was the highest journey, leaving 22–26 open;
22–24 were filled the same day, 25 by the IME journey (`a9e8384c2`,
2026-08-05), and 26 never was. No journey file has ever been deleted.

```bash
pnpm e2e:journeys                        # all journeys
node e2e/run-journeys.mjs --only save    # name-substring filter
# flags: --port 9323  --host 127.0.0.1  --timeout 15000
```

## Journeys

| Journey | Verifies |
|---------|----------|
| `boot-editor-ready` | Window listed, editor surface mounted, Tauri event/invoke channels live, exactly one active tab (read-only) |
| `scratch-tab-roundtrip` | New untitled tab → typed marker round-trips → dirty dot on that tab only → dirty close is refused without `force` → forced discard restores state |
| `mode-switch-preserves-content` | `menu:source-mode` WYSIWYG → CodeMirror → WYSIWYG, content preserved both directions |
| `tab-lifecycle` | Two scratch tabs with distinct content; switching moves `aria-selected` and the editor shows each tab's own document (per-tab isolation) |
| `formatting-bold` | Select word → `menu:bold` → rendered `<strong>` → Source view shows `**word**` (serialization) |
| `undo-redo` | `menu:undo` removes the bold mark (text intact); `menu:redo` restores it — unified history via real menu path |
| `find-bar` | `menu:find-replace` opens `.find-bar` with full controls; Escape closes it |
| `outline-toggle` | Real `<h1>` via `menu:heading-1`; `menu:outline` shows the panel listing the heading; visibility restored to initial |
| `open-from-disk` | Fixture file → `app:open-file` (Finder-open pipeline) → new tab, correct content, loads clean |
| `save-to-disk` | Open fixture → edit in live editor → `menu:save` → dirty clears → **Node reads the file from disk** and asserts the edit landed |
| `d1-d4-roundtrip-preserved` | Media alt / link title / nested highlight / escaped `^` set in WYSIWYG → `menu:source-mode` serializes → all four D1-D4 fixes preserved in the live serializer (not just the jsdom unit/property tests) |
| `nonmd-format-dispatch` | A `.json` fixture opened via the Finder-open pipeline mounts the CodeMirror **source** surface (no `.ProseMirror`) with its bytes — the format registry (WI-4A) routes non-markdown to the source host, not the markdown WYSIWYG editor |
| `workflow-split-pane` | A workflow-shaped YAML fixture opens the split-pane surface; the source pane edits and the preview/validation behave |
| `multi-doc-save-integrity` **(Tier-0)** | Two file-backed docs edited with distinct markers and saved; Node reads BOTH from disk and asserts each holds ONLY its own marker — no cross-tab write bleed |
| `dirty-file-close-guard` **(Tier-0)** | A dirty file tab REFUSES a non-force close (`{closed:false, reason:"DIRTY"}`, no dialog); after `menu:save` the clean tab closes on a non-force close |
| `autosave-persists-to-disk` **(Tier-0)** | Edit a file-backed doc, then WITHOUT an explicit save, wait for the real autosave interval and read the bytes back from disk. Slowest journey; SKIPs if autosave is off or its interval is too large |
| `line-ending-preservation` **(Tier-0)** | A CRLF document edited and saved comes back off disk still CRLF. Reads the live `lineEndingsOnSave` preference and derives the expectation from it (`preserve`/`lf`/`crlf`), so it asserts the real contract under the user's actual configuration |
| `failed-save-preserves-document` **(Tier-0)** | A save that FAILS (parent directory made read-only) must leave the original bytes untouched AND the tab dirty — no false success. Then proves recovery: restoring writability makes the same save succeed with exact bytes |
| `external-change-reloads-clean-doc` **(Tier-0 · I11)** | A clean document rewritten on disk by another process auto-reloads: new content present, old content gone (replace, not merge), tab still clean. The dirty branch stays manual — it raises a native dialog |
| `export-html-to-disk` | A scratch doc placed through `vmark.document.write`, then the app's own `renderMarkdownToHtml` + `exportHtml` run against a `$HOME` fixture folder (the native folder panel is the only step of `export.html` the harness cannot drive); **Node reads BOTH `index.html` and `standalone.html` back from disk** — title, real `<h1>` and body marker in each; `index.html` links `assets/vmark-reader.css`/`.js` and those files exist; `standalone.html` references no `assets/` and embeds the byte-identical reader CSS/JS |
| `knowledge-base-runtime-state` | `menu:knowledge-base` opens the panel; while the server is stopped the LIVE `content_server_runtime` probe must resolve and the journey asserts the state it shows — `missing`: the alert names the content-server CLI in the dev wording (`VMARK_CONTENT_SERVER_CLI`, locale-independent), no Start, "Check again" offered; `ready`: exactly one Start button. A rejected probe FAILS; a non-stopped server SKIPs naming the status. The panel is closed again if the journey opened it |
| `hot-exit-crash-recovery` **(Tier-0)** | An unsaved edit to a file-backed doc: **Node reads the crash-recovery snapshot from `<appDataDir>/recovery/`** after the writer's real 10 s interval (unsaved text, path, tab); `hot_exit_capture` then `hot_exit_inspect_session` show the tab dirty with its text and its saved baseline; after `menu:save` the snapshot is gone. Autosave is off for the journey and restored exactly. The capture half runs only when no session file existed, and clears its own. The restore half needs a process restart and replaces a window's tabs, so it lives in `src/test/tier0/hotExitRecovery.test.tsx` |
| `mcp-document-write` **(Tier-0)** | A CRLF file with a BOM, written through the **real MCP sidecar** (`document` `read` → `write` with the revision): `saved: true`, **Node reads the whole buffer from disk** — the client's text in the file's own line endings, BOM kept — the tab is clean, the editor shows the text, a second `read` returns the revision the write returned, and a write carrying the superseded revision is refused as STALE with `current_revision` and changes nothing |
| `find-replace` | Past `find-bar` (which only opens the bar): a query typed into the real find input is counted in the bar (the expected counter string is read from the live language's locale bundle) and highlighted in the editor; one click on the real Replace All button rewrites every occurrence — heading, paragraph, list item — in the rendered document and in the markdown Source mode serializes. The needle matches identically under every Match Case / Whole Word / Regex combination, so the user's toggles are never flipped. Per-PR counterpart: `src/test/tier0/findReplace.test.tsx` |
| `i18n-switching` | The interface language is switched through the app's own settings-sync path; the find bar's translated chrome and `<html lang>` are polled until they show the target locale's strings (read from `src/locales/<locale>/` in Node, with the app's fallback chain), then the original language is restored presence-faithfully and polled back. Per-PR counterpart: `src/test/tier0/i18nSwitch.test.tsx` |
| `pdf-export` | The PDF counterpart of `export-html-to-disk`: a scratch doc is rendered by the app's own `renderPrintableHtml` and PDF template and handed to the real `export_pdf` command, writing into a `$HOME` fixture folder (only the native save panel's one step — choosing the path, recorded through the debug-build-only `debug_grant_export_target` because `export_pdf` writes no path the calling webview did not choose — is performed by the journey). **Node reads the PDF back from disk**: `%PDF-` header and `%%EOF` trailer, plausible size, at least two page objects, one page-number stamp per page reading 1..N, `/Outlines` carrying the document's headings, no renderer warnings. Body text is not asserted (compressed subset-font glyphs need a PDF text extractor). The export window itself, its options and its error states run per PR in `src/test/tier0/pdfExport.test.tsx` |
| `update-checker` | The real check is requested through the app's `update:request-check` event and the app's update state is polled until it leaves "checking" and settles in one of its terminal states (up to date / available / error); the journey asserts the state is terminal, that the toast or status-bar surface for it reflects that state, and that "checking" does not stick. It depends on no particular answer from the update server, never downloads or installs, SKIPs when `update.autoDownload` is on or a transfer is running, and restores `update.lastCheckTimestamp`. Download, install, restart, scheduling and backoff run per PR in `src/test/tier0/updateCheck.test.ts` |
| `settings-persistence` | View → Zoom In (the real menu command) changes `appearance.fontSize`; the journey asserts the `--editor-font-size` paint and a fresh read of `localStorage["vmark-settings"]`, then writes a third value through the app's own storage-event path and asserts the paint follows with no reload; the `appearance` section is restored verbatim. A true process restart is outside the harness: the hydrate, migrate and sanitize half runs per PR in `src/test/tier0/settingsPersistence.test.ts` |
| `ai-genies` | `menu:search-genies` opens the Genie picker (a body-level modal) listing genies; a filter narrows the list; Escape closes it. Then a run end to end with no real provider and no network beyond loopback: the journey serves Ollama's `/api/generate` from a socket in the Node process and points the provider store at it, so the prompt goes through the real Rust provider stack, the answer becomes a SUGGESTION in the scratch tab, and Accept writes it into the document. The provider store is restored. Reject, cancel, error frames, auto-approve and the refusals run per PR in `src/test/tier0/genieFlow.test.tsx` |
| `workflow-execution` | Past `workflow-split-pane` (which opens a workflow but does not run it): a fixture workflow of `action/read-file` → `action/notify` → `action/save-file` — no AI provider, no network — is run through the real Run control with the engine setting and a fixture workspace arranged through the app's own paths; the panel is polled until the run completes, each step's status is asserted, and **Node reads `out/result.md` from disk** and compares it byte for byte with the input. Settings, workspace and sidebar are restored. Event routing, cancel, failure and the already-running refusal run per PR in `src/test/tier0/workflowRun.test.tsx` |
| `journal-reload-held-prepare` | A secondary document window holds `agent_journal_commit`, so an AI `document.write` is prepared but not committed; reloading the page leaves exactly one uncommitted journal row, and the reloaded page registers once and journals its next write durably. The row is discarded afterwards |
| `journal-same-document-navigation` | A hash change and a `history.pushState` in the document window are not a new page: the next AI write is journaled durably with no second page registration and exactly one prepare and one commit |
| `journal-iframe-load` | An iframe loading inside the document window is not a new page either: same assertions as `journal-same-document-navigation` |
| `journal-rapid-reloads` | Five reloads in a row, each followed by an AI write: every reload registers its page exactly once, every write is journaled durably, and nothing is left uncommitted |
| `focus-facts-wkwebview` | macOS only. The focus facts the comments panel's two-frame confirm rests on (`src/test/focusFacts.ts`, measured in Playwright's WebKit) are imported from the dev server and run in the app's own WKWebView, two animation frames per settle: every fact not marked `pointer` must hold. The five pointer facts need a real mouse and stay with the Playwright runner; the journey fails if that count changes, and when the window lacks focus (a background window delivers no blur) |

Before the first journey the runner warms the editor surface (`e2e/lib/warmup.mjs`): `tauri dev` serves modules on demand, so on a cold Vite cache the first tab any journey opens would otherwise spend the journey's 8 s budget compiling the editor graph. A surface that cannot load refuses the run.

The runner appends a suite-level `state-restoration` check: the tab bar must
be byte-identical to the pre-suite snapshot.

**Assertion strength.** The **explicit-save integrity** journeys
(`save-to-disk`, `multi-doc-save-integrity`, `line-ending-preservation`,
`failed-save-preserves-document`, `mcp-document-write`) compare the **whole expected buffer**, not
`includes(marker)`. A substring oracle passes on a file that was truncated,
half-overwritten, BOM-prefixed, line-ending-converted, or contaminated with
another document's text — i.e. on most of the corruption modes they exist to
catch. `autosave-persists-to-disk` still uses a substring probe (upgrading it
needs the settings-profile work below), and the open/format-dispatch journeys
assert surface routing rather than saved bytes.

Expected buffers derive their EOL from the live `lineEndingsOnSave` preference
via `expectedEol()` — hardcoding `\n` would fail on **correct** output whenever
a user has chosen `crlf`.

**`coverageRequired`.** A journey declares it only when *every* skip it can take
is genuinely lost coverage — then a skip turns the run RED instead of printing
`JOURNEYS PASSED` with the invariant unasserted. The disk journeys skip when a
workspace is open, so **running the suite with a workspace open now fails the
run by design**: close the workspace (or use a disposable profile) before a
coverage-bearing run. Skips encoding valid *user state* are excluded —
`autosave-persists-to-disk` (autosave may be off) and `terminal-workspace-cd-sync`
(pre-existing workspace / session cap) are deliberately NOT required; see the
matrix note.

**Fixed sleeps.** Waits should be `poll()` against an observable signal. Beyond
the 400 ms teardown settle, the suite has no fixed sleeps: `failed-save-…` polls
for the error toast that marks an observed failure (a bare sleep could not tell
"failed" from "not started yet"), and `external-change-…` re-writes with a fresh
sequence marker until a reload is observed rather than guessing a
watcher-registration delay.

**Tier-0 (data integrity)** journeys guard the unrecoverable failure class —
silently losing or corrupting a user's document. They are the ones where unit
coverage is structurally a lie (they need real tabs, real files, the real
save/autosave pipeline). The full invariant × journey matrix, including the
data-integrity invariants that stay manual-only and why, is the maintainer-local
`dev-docs/e2e-tier0-matrix.md` (not in a clone).

## Driving mechanisms (discovered + verified live)

- **Menu commands**: `window.__TAURI__.event.emit("menu:<id>", "<windowLabel>")`
  — broadcast emit reaches the window-scoped listeners
  (`useUnifiedMenuCommands`, `services/commands/menuListener`), which filter on
  payload === window label.
- **App automation surface**: `emit("mcp-bridge:request", {id, type, args_json})`
  drives the app's own v2 MCP handlers (`src/services/mcpBridge/v2/`):
  `vmark.workspace.new` / `close {tabId, force}` / `switch_tab`. Responses go
  to Rust (`__TAURI_INTERNALS__.invoke` is non-writable, so they can't be
  intercepted from injected JS); every effect is asserted via the DOM instead.
- **Content**: `setEditorContent` fires the app's own `vmark.document.write`
  handler via `mcp-bridge:request` (the synchronous-flush path the shipping MCP
  surface uses). DOM `execCommand` typing was abandoned here: the small-doc
  editor→store flush uses `requestAnimationFrame` (`useTiptapFlush.ts`), which
  the OS throttles when the automated window is backgrounded, so typed content
  lands in the editor DOM but never syncs to the store (the tab never dirties).
  `document.write` flushes synchronously and is focus-independent.
- **Observation**: tab bar `[role="tab"][data-tab-id]` (title / `aria-selected`
  / `.tab-dirty-dot`), `.ProseMirror` / `.cm-editor` surfaces, `.find-bar`,
  `.outline-view`.
- **Waits**: every wait is a poll-with-timeout (`poll()` in `lib/vmark.mjs`);
  the only fixed sleep is a 400 ms pre-close settle for the editor's debounced
  content sync (see safety model).

## Safety model

The suite assumes the live app may hold **real user documents** and enforces:

1. **Never touch pre-existing tabs.** All edits happen in tabs the journey
   created itself; `typeInActiveEditor` refuses to type into a non-empty or
   stale (pre-switch) editor instance.
2. **Close by explicit tab id only.** Teardown force-discards only
   journey-created tab ids; `vmark.workspace.close` cannot hit the wrong tab.
   Dirty pre-existing tabs are never closed, saved, or modified.
3. **No native dialogs.** Paths that would open one (Save dialog on untitled,
   dirty-close prompt) are avoided by construction; the bridge close handler
   refuses dirty closes instead of prompting.
4. **Restore what you toggle.** Mode switches, outline visibility, and the
   active tab are restored in `finally` blocks; each mutating journey verifies
   its own before/after tab-bar snapshot, and the runner verifies the suite's.
5. **Disk writes only in throwaway dirs.** Fixtures live in a uniquely
   suffixed `~/.vmark-e2e-<stamp>/` dir, removed in teardown. (`$HOME` rather
   than `os.tmpdir()` because the Tauri fs capability scope is `$HOME/**` —
   macOS's `/var/folders` tmpdir is unreachable for the app.)
6. **Editor rebind + sync guards.** The tab bar updates before the editor
   remounts, and the WYSIWYG surface syncs editor → document store on a
   debounce that targets the tab active *at flush time*. Helpers tag the old
   editor DOM node and wait for a fresh instance, wait for the dirty dot after
   typing, and settle 400 ms before closing an edited tab — otherwise typed
   content can land in the WRONG tab (a real app bug found while building this
   suite; see "Known app issues").
7. **Skip over spawn.** `open-from-disk` / `save-to-disk` SKIP when a
   workspace is open — the Finder-open branch for an outside-workspace file
   would spawn a new window, which the suite must never do. A guard scratch
   tab also prevents the "replaceable tab" branch from consuming a
   pre-existing clean untitled tab.

**Known residue (documented, unavoidable from outside the app):** the disk
journeys add one recent-files entry for the fixture. The persisted copy
(`localStorage["vmark-recent-files"]`) is snapshotted and restored, so nothing
survives an app restart, but the in-memory recents menu of the current session
still lists the (deleted) fixture path until reload.

## Known app issues found by this suite

- **Cross-tab content bleed (data-loss risk):** type into a tab, then create or
  switch tabs before the (>=100 ms adaptive) debounce flushes — the pending
  content is written into the NEWLY ACTIVE tab's document, and the original
  tab stays empty. Reproduced deterministically via
  `execCommand("insertText")` immediately followed by `vmark.workspace.new`.
- **HMR crash (dev-only):** a Vite hot reload can re-run
  `useCommandBootstrap` registrations and crash the window with
  `Command already registered: view.toggleSourceMode` (error boundary).
  Recover with a webview reload.

## Prerequisites

Identical to the smoke harness (see below): a live debug build
(`pnpm tauri:dev`) with the document window open, on a display (real or
Xvfb). It is not part of the blocking `pnpm check:all` gate or of per-PR CI
(only the smoke runs per PR — see [CI](#ci)). CI runs the whole suite
**weekly** (Monday 07:00 UTC) and on manual dispatch, on Linux
(under Xvfb) and macOS, in `.github/workflows/tier0-e2e.yml`; the macOS leg is
the only one that runs the embedded-browser journeys, and failures are reported
into one rolling GitHub issue. Journeys tolerate the dev app's
Vite-reload churn only between journeys; a reload mid-journey fails that
journey (rerun once the app is stable).

---

# VMark E2E Smoke Harness

> **RW-13 (L12) · hardening v2-005** — closes the audit gap "No executable E2E
> smoke harness." (the maintainer-local `dev-docs/audit/20260607-wi-audit-report.md`, L12 / v2-005).

A minimal, runnable happy-path smoke test that drives a **live VMark debug
build** through its Tauri MCP automation bridge.

> The smoke test follows the same safety model as the journey suite: all
> typing happens inside a scratch tab it creates itself (verifiably empty
> before insertion), which is force-discarded in teardown. Pre-existing tabs
> are never typed into, cleared, or left dirty.

## What it exercises

| Step | Action | Assertion |
|------|--------|-----------|
| 1 | Connect to the automation bridge WebSocket | Connection opens on `127.0.0.1:9323` |
| 2 | `list_windows` | At least one window/webview is reported |
| 3 | `execute_js` — poll the webview | `.ProseMirror` editor has mounted (polled up to `--timeout`) and the IPC result channel is live |
| 4 | Create a scratch tab (`vmark.workspace.new`) | New empty untitled tab appears, becomes active, editor rebinds |
| 5 | `execute_js` — focus editor, `execCommand("insertText", …)` | A unique marker string is typed into the (empty) scratch document; dirty dot confirms the editor→store sync |
| 6 | `execute_js` — read `.ProseMirror` textContent back | Content contains the typed marker (round-trip verified) |
| 7 | `capture_native_screenshot` | A base64 PNG is returned, written to `e2e/artifacts/smoke.png`, and its PNG signature checked |
| 8 | Teardown (`withTabRestore`) | Scratch tab force-discarded; tab bar identical to the pre-test snapshot |

Exit code is `0` only if every step passes; any failure (connection,
assertion, or timeout) exits non-zero and prints a `FAIL` line.

## Why the Tauri MCP bridge, not Chrome DevTools

VMark is a **Tauri desktop app**, not a browser page. Per `AGENTS.md`:

- The automation bridge (`tauri-plugin-mcp-bridge`, **debug-only**) is pinned to
  `127.0.0.1:9323` — `AUTOMATION_BRIDGE_PORT` in `src-tauri/src/automation_port.rs`,
  registered in `src-tauri/src/app_plugins.rs`. If 9323 is already taken at
  startup, the bridge is not started at all (a line on stderr) rather than
  sliding to another port.
- VMark's *own*, auth-protected MCP bridge (sidecar ↔ webview) binds an
  OS-assigned port on every launch (`src-tauri/src/mcp_bridge/bind.rs`) and
  publishes it in the `mcp-port` file. Commands sent there without its token are
  dropped. Port **9223** is only `tauri_driver_session`'s default — VMark
  listens on neither it nor any other fixed port for its own bridge. **This
  harness uses 9323 only.**
- **Never use Chrome DevTools MCP** for VMark.

## Wire protocol

The bridge is a plain WebSocket server. The harness speaks its JSON
request/response protocol directly (verified against
`tauri-plugin-mcp-bridge 0.8` `src/websocket.rs`):

```jsonc
// request
{ "id": "smoke-1", "command": "execute_js", "args": { "script": "…" } }
// response
{ "id": "smoke-1", "success": true, "data": <json> }
// or
{ "id": "smoke-1", "success": false, "error": "…" }
```

Commands used: `list_windows`, `execute_js`, `capture_native_screenshot`.

## Dependencies

**None.** The harness uses Node's built-in global `WebSocket` (stable in
Node ≥ 22; this repo runs Node 22). No `ws` package, no MCP client library is
required or added.

## Prerequisites

1. **A live VMark debug build** so the 9323 bridge is active (it is compiled in
   only under `#[cfg(debug_assertions)]`):

   ```bash
   pnpm tauri:dev
   ```

   Wait until the document window is open and the editor is visible.

2. **A display.** Step 7 captures a screenshot of the window — WKWebView's
   on macOS, WebKitGTK's own snapshot on Linux — so the app needs a display to
   render into. A desktop session works as is; a headless Linux machine needs
   a virtual one: `xvfb-run -a pnpm tauri:dev`, as the per-PR workflow does.
   The harness asserts the screenshot, so without a display the smoke fails.

## Running

With the debug app already running:

```bash
pnpm e2e:smoke
# equivalently:
node e2e/smoke.mjs
```

Options:

| Flag | Default | Purpose |
|------|---------|---------|
| `--port <n>` | `9323` | Bridge port |
| `--host <addr>` | `127.0.0.1` | Bridge host |
| `--timeout <ms>` | `15000` | Per-step timeout (also the connect timeout) |

The screenshot is written to `e2e/artifacts/smoke.png` (gitignored).

### Running via a Tauri MCP session (agent-driven)

An AI agent can perform the same flow interactively with the `tauri_*` MCP
tools (see `.claude/skills/tauri-mcp-testing`): `tauri_driver_session`
(`action: start`, `port: 9323`) → `tauri_manage_window` (`list`) →
`tauri_webview_execute_js` to type/verify → `tauri_webview_screenshot`. This
script is the **non-interactive, CI-shaped** equivalent of that flow.

## CI

The smoke runs **per pull request** in `.github/workflows/pr-e2e-smoke.yml`,
on Linux under Xvfb: compile the debug app, launch `pnpm tauri:dev`, wait on
`e2e/wait-ready.mjs`, run `pnpm e2e:smoke`, and upload `e2e/artifacts/`
(`app.log`, `smoke.png`). It is path-filtered to what the running app is built
from (frontend and Rust sources, the sidecar, build config and the smoke
harness; test files excluded) and **non-blocking**: it is not a required
check, so a red run is visible on the PR without stopping the merge. Read
`app.log` and the screenshot in the artifact before deciding. It stays out of
the blocking `pnpm check:all` gate, which never launches the app.

The journeys suite does run in CI — weekly and on manual dispatch, on Linux and
macOS — in `.github/workflows/tier0-e2e.yml` (see [Prerequisites](#prerequisites)).

## Troubleshooting

| Symptom | Likely cause |
|---------|--------------|
| `Timed out connecting … on port 9323` | Debug app not running, built in release mode (bridge is debug-only), or 9323 was busy when the app started, so the bridge was not started (see its stderr). Start `pnpm tauri:dev` with 9323 free. |
| Nothing answers on port **9223** | That is the driver's default, not VMark's. Connect to 9323. |
| `Connection closed` immediately | You reached VMark's own auth-protected MCP bridge (its OS-assigned port), not the automation bridge. Use 9323. |
| `No .ProseMirror editor surface found` | App still booting, or a non-document window is focused. Wait for the editor, retry. |
| `window.__TAURI__.event.emit is unavailable` | Not the document webview, or not a Tauri build. |
| `Screenshot did not return a base64 data URL` | No display. Run in a desktop session, or launch the app under `xvfb-run -a` on Linux. |
| `Screenshot at … is not a PNG` | The capture returned a data URL around something else. Open the file; check `app.log` for WebKitGTK snapshot errors. |

---

# Working with a live dev app

What the two harnesses above take for granted, and what an agent driving the app by hand needs to know.

## Which bridge for which surface

| Surface | Bridge | Port | Use for |
|---|---|---|---|
| AI-driven features: the `document` / `selection` / `workspace` / `browser` tools, approval flows | **VMark MCP** (`mcp__vmark__*`) | OS-assigned on every launch; the sidecar reads it from the `mcp-port` file | The surface that ships. Never fake an AI flow through the Tauri harness |
| Everything else: menus, shortcuts, window and tab lifecycle, Tauri IPC, screenshots, logs | **Tauri MCP** (`mcp__tauri__*`) | `127.0.0.1:9323`, debug builds only | Driving and observing the real webview |

## The dev app has its own identity

`tauri dev` runs as **`app.vmark.dev`**, not `app.vmark`: its own settings, hot-exit session, logs
(`~/Library/Logs/app.vmark.dev/` on macOS) and `mcp-port` file, so a debug build never touches the
installed app's session. The keychain services are deliberately not split, so the dev app keeps the API
keys that make it useful. A first launch under the dev identity is an empty profile — which is what CI
sees, so "works only after I arranged my windows" is a fixture smell.

To point an AI client at the dev app:

1. `pnpm --dir server/mcp build:sidecar` — rebuild the sidecar.
2. Set `VMARK_APP_IDENTIFIER=app.vmark.dev`. The sidecar (`server/mcp/src/utils/portFile.ts`) and
   `e2e/lib/vmarkMcp.mjs` both honour it; without it the sidecar reads the installed app's port file.
3. Reconfigure the client to the dev binary (Settings → Integrations), then restart the client. MCP
   servers bind at client startup.

`e2e/portFileAgreement.test.mjs` pins that the harness hands the same identifier to the sidecar it
spawns. Before that agreement held, the journeys drove whichever VMark the release profile named while
the dev app under test sat idle.

## Arranging state: import the app's own stores

The dev webview is served by Vite, so the page can import the app's own store module and gets the live
singleton, not a copy:

```js
// inside webview_execute_js against the dev app
const { useSettingsStore } = await import("/src/stores/settingsStore.ts");
useSettingsStore.getState().updateSetting("theme", themeId); // an id from src/theme/themes/
```

The same import reaches any store (`tabStore`, `documentStore`) for arranging fixture state.

**It breaks after a `location.reload()` in a session where Vite has hot-swapped modules.** The app's
graph then holds `?t=<timestamp>` instances, while a bare `import("/src/stores/…")` fetches an
unversioned one: a second store singleton. Writes land in it, `getState()` echoes them back, the app
renders none of it, and nothing errors. Check that the write rendered (for a theme,
`getComputedStyle(document.documentElement).getPropertyValue("--bg-color")`) before trusting what you
see. After a reload, go through the persisted store instead: edit
`localStorage["vmark-settings"].state.appearance.theme`, reload, and wait.

## Things that cost a debugging session

- **Do not edit `src/`, `src-tauri/` or `e2e/` while a run is in flight.** Adding or deleting any file
  under `src/` re-evaluates `import.meta.glob` and Vite reloads the page; a Rust edit, even `cargo fmt`,
  rebuilds and restarts the app. Either throws the tab store away under the running journey, which then
  fails on a downstream symptom. The runner stamps the document with a run nonce and reports a reload
  as a reload, but the fix is to finish editing first.
- **A rebuilt binary under a running app breaks its keychain reads.** `pnpm tauri:dev` rebuilds on
  Rust changes, and a `cargo build` from another shell rewrites `target/debug/vmark` too; neither is
  guaranteed to restart the process. macOS checks the app's code identity against the file, so the old
  process is denied the keychain item it just wrote. `e2e/run-journeys.mjs` refuses to run when the
  binary the app process is running is not the one at its path (`e2e/lib/staleBinary.mjs`). Restart
  `pnpm tauri:dev` after any rebuild you did not watch land.
- **An occluded or unfocused window freezes CSS animation clocks in WebKit.** Transitions never
  settle, and anything that animates in from `opacity: 0` (every overlay panel, popup and menu) mounts
  and stays invisible: the DOM says it is open and the screenshot shows nothing. Keep the window
  visible and focused (`getCurrentWebviewWindow().setFocus()`), or finish the animations before
  capturing:

  ```js
  for (const el of [panel, ...panel.querySelectorAll("*")])
    for (const a of el.getAnimations?.() ?? []) a.finish();
  ```

- **Teardown goes through the app.** `withBrowserEnabled` (`e2e/lib/browser.mjs`) closes the tabs a
  journey created through the app's own close path, and falls back to destroying the native view only
  for one the frontend never recorded. Tearing the native view out directly left ghost tabs and
  approval prompts that leaked into the next journeys.
- **"Not connected to VMark" and "open failed: …" are different layers.** The first is the sidecar's
  transport: wrong profile or a dead port. The second is a typed refusal from the app, carrying
  `TOKEN: message` and `data.detail`. `startVmarkMcp()` waits up to 30s for the sidecar's bridge to
  connect before returning (`e2e/lib/sidecarBridge.mjs`), so a journey never sees the first one;
  a sidecar that never connects fails the journey at start-up with that reason.

## Environment variables

| Variable | Read by | Effect |
|---|---|---|
| `VMARK_APP_IDENTIFIER` | the MCP sidecar, `e2e/lib/vmarkMcp.mjs` | Which app's `mcp-port` file to read. Set to `app.vmark.dev` to reach a `tauri dev` build |
| `VMARK_REAL_IME=1` | `e2e/run-ime.mjs` (`pnpm e2e:ime`) | Opt-in for the real-IME run, which injects keystrokes system-wide. Without it the run refuses. Use only on a dedicated, unattended macOS machine |
| `VMARK_IME_PROFILE` | `e2e/run-ime.mjs` | Path to the machine profile the IME run requires. Default: `.vmark/ime-machine-profile.json` in the repository |
