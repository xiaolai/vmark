# Changelog

All notable changes to VMark are documented in this file. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and VMark uses
[Semantic Versioning](https://semver.org/).

Each release's section is its release notes: the release workflow publishes it
as the GitHub release body and as the "what's new" text of the in-app update
card, and refuses to release a version that has no section here. Write the
section as part of the version bump (`.claude/rules/40-version-bump.md`).

## [Unreleased]

## [1.1.8] - 2027-01-02

### Changed

- Google AI now defaults to `gemini-3.6-flash` and offers `gemini-3.6-flash`, `gemini-3.5-flash-lite`, and `gemini-3.8-flash` in the model suggestions instead of retired Gemini 2.0/2.5 models; the AI provider guides reflect the new default, and the translation script uses `claude-sonnet-5-5`.
- Refreshed dependencies: `@yao-pkg/pkg` 6.27.0 with tar 8.2.1 for the MCP sidecar build, ws 8.23.4, js-yaml 3.15.3 / 4.3.3, and minimatch 11.0.26.

### Security

- Updated `zbus` to 5.19.3 and `zvariant` to 5.15.3 for RUSTSEC-2026-0752, RUSTSEC-2026-0740, and RUSTSEC-2026-0741 on Linux, and cleared the tar, minimatch, ws, and js-yaml advisories from the npm dependency set.

## [1.1.7] - 2026-12-30

### Fixed

- Clicking a web link in the integrated terminal while a full-screen TUI (such as Codex CLI) has mouse reporting enabled no longer opens two browser tabs.

## [1.1.6] - 2026-12-29

### Security

- Updated `field-offset` to 0.3.8 to clear the yanked 0.3.6 release pulled transitively by GTK on Linux.

## [1.1.5] - 2026-12-28

### Fixed

- The file explorer's drag-and-drop screen-reader instructions and announcements now follow the active language instead of reading hardcoded English defaults.

## [1.1.4] - 2026-12-27

### Changed

- The file explorer's tree drag-and-drop now runs on `@dnd-kit` through react-arborist 5.3.0; the remount guard for native file drops is preserved without the react-dnd backend.
- Refreshed the npm dependency set: `@tiptap` 3.35.3 (with the linear-cost decoration-set patch kept on prosemirror-view 1.42.8), `@xyflow/react` 13.1.0, jsdom 31.3.0, CodeMirror 6.44, i18next 27.2, highlight.js 11.13, lucide-react 1.94, and the rest of the npm minor/patch group.
- Refreshed the GitHub Actions pins and six Rust crates in the cargo minor/patch group.

## [1.1.3] - 2026-12-25

### Fixed

- Coherence now clamps a leap-second (`:60`) timestamp to `:59` within the same minute instead of rolling it forward by one second, so a clock read during a leap second no longer expires a grant whose expiry is midnight.

## [1.1.2] - 2026-12-24

### Changed

- The settings and coherence guides (all locales) now match the app's localized HTML rendering labels, and the coherence guide documents that a delegation expiry must be an RFC 3339 instant no later than `9999-12-30T22:00:00.999999999Z` UTC; later dates are rejected rather than treated as long-lived authorization.

### Fixed

- Printing on Windows now uses the system print dialog instead of the WebView2 browser print preview, so long documents paginate across all pages instead of stopping after two.
- Auto-save now rechecks the window-wide Move To save guard before each tab save, so a Move To that starts while a tab save is awaiting no longer races the remaining tabs.
- Coherence now rejects a Unicode minus (U+2212) as an RFC 3339 offset sign, matching strict RFC 3339 parsing.

### Security

- Updated `tao` to 0.37.3 for RUSTSEC-2026-0717 (null pointer dereference when no X11 display can be opened).
- Reviewed and documented six `domutils` npm audit advisories (Denial of Service on pathologically nested HTML) pending an upstream `cheerio` move to `domutils` 4.

## [1.1.1] - 2026-12-23

### Changed

- Rust timestamps, RFC 3339 parsing and formatting, and local backup names now use the maintained `jiff` crate instead of unmaintained `chrono`; persisted ledger timestamps keep their previous parsing and ordering behaviour.
- The settings guide (all locales) now documents that a pre-v3 Hidden HTML rendering choice is reset to Sanitized once on upgrade.

### Fixed

- Saving one document no longer drops a concurrent save of another tab in the same window while the first save finishes its history and journal bookkeeping.

## [1.1.0] - 2026-12-22

### Changed

- Mermaid diagrams now render with Mochie-inspired styling dynamically aligned across all six VMark themes (White, Paper, Mint, Sepia, Night, and Solarized), with WCAG AA contrast checking and matching export output.

### Fixed

- Hardened browser window teardown and file-grant synchronization so closing a window drops its standing grants cleanly and rejects stale or mismatched window grant requests.
- Fixed a hot-exit session race during rapid cancel and re-quit sequences, and verified window close resolution through an authenticated `quit_window_resolved` command.
- Prevented `forget_profile` from removing a WebKit profile store while live tabs still use it.
- On Windows, the AI provider PATH probe now runs PowerShell without flashing a console window (`CREATE_NO_WINDOW`) and uses an explicit System32 WindowsPowerShell fallback.
- Image Viewer now guards split-pane unmount transitions and refits the image on window resize in Fit mode, and link classification trims surrounding whitespace before resolving targets.

## [1.0.21] - 2026-12-22

### Fixed

- Clicking a folder's name or icon in the File Explorer sidebar now expands or collapses it, matching the documented single-click behaviour.
- Hidden raw HTML in rich text now leaves a small visible placeholder where the content sits (double-click to view it in Source mode) instead of disappearing with no trace.
- Existing installs that still carry the pre-#618 `"hidden"` HTML rendering default now migrate to Sanitized once on upgrade. Settings records an explicit HTML rendering choice so the migration does not rewrite it on a later upgrade.

### Changed

- Updated the content server to Hono 5.0.3; MCP packages remain on Hono 4.
- Refreshed dependency patch/minor versions: `rusqlite` 0.44, the Rust `trash`/`tokio`/`chrono`/`serde-saphyr` group, and the pinned GitHub Actions.

## [1.0.20] - 2026-12-19

### Fixed

- Typewriter mode no longer bounces the active line when pressing Enter in WYSIWYG mode: the viewport now animates monotonically to keep the new line centered.

### Security

- Raised the bounded Vite and semver dependency lines to address npm audit advisories; the unreachable website-only Vite 5 dev-server advisory is recorded in the audit baseline.

## [1.0.19] - 2026-12-16

### Added

- WYSIWYG editor width can now be resized directly: drag the left or right edge of the editor column, or focus a handle and use the arrow keys (Shift for larger steps). A readout shows the width while dragging, double-clicking a handle resets to 50em or toggles Unlimited, and Settings → Editor → Display shows any custom width.

## [1.0.18] - 2026-12-15

### Fixed

- The GPT-6 model check now requests 16 completion tokens instead of 1, which GPT-6 models rejected with HTTP 400.
- Dotted GPT-6 model IDs (`gpt-6.1-terra`, `gpt-6.2-sol`) now use `max_completion_tokens` like the rest of the GPT-6 family.

## [1.0.17] - 2026-12-15

### Changed

- Anthropic (REST) now defaults to `claude-sonnet-5-5` and OpenAI (REST) defaults to `gpt-6-luna`. Retired and retiring model IDs are removed from the curated suggestions, and the Anthropic API key test and fallback defaults use the current models. Existing saved provider settings keep the model they already have.
- Requests to GPT-6 models now send `max_completion_tokens`, which those models require; older OpenAI models and OpenAI-compatible endpoints keep `max_tokens`.

## [1.0.16] - 2026-12-14

### Added

- Settings → Markdown → Behavior → "Open Markdown files read-only by default": newly opened Markdown files start in Read-Only Mode. F10 and the status-bar lock still toggle it per tab, and untitled documents stay editable.

## [1.0.15] - 2026-12-13

### Changed

- PDF text extraction uses lopdf 0.48: fonts that use the other Unicode predefined CMaps now decode correctly, a font's `/ToUnicode` map is preferred over `/Encoding`, and inline images using several filters are supported.
- YAML parsing uses serde-saphyr 3.0, which follows standard YAML tag handles (`!!int`, `!!str`) for type annotations and keeps quoted scalars as strings unless explicitly typed.

### Security

- Updated the build-time `tar` dependency to 7.5.24, closing GHSA-ph3c-p786-j4rp in the toolchain that compiles the MCP sidecar. The desktop app bundle is unaffected.
- Refreshed the GitHub Actions pinned in the CI and release workflows.

## [1.0.14] - 2026-12-10

### Fixed

- Open Recent now opens files outside the app's static file scope — WSL `\\wsl.localhost\...` paths and files on drives VMark does not cover by default — instead of failing with "forbidden path" after every restart. The clicked entry's read access is re-granted for that launch, the same way File → Open already worked.

### Security

- Updated `serde` to 1.0.230, replacing the yanked 1.0.229 that `cargo-audit` reports on every build.

## [1.0.13] - 2026-12-08

### Added

- Go to Line jumps to a line by number from the command palette or its shortcut: Control+G on macOS, Alt+G on Windows and Linux. Source mode centers that line and places the caret there. The formatted editor selects the block for that line, and can switch to Source mode when the document has no line map.

## [1.0.12] - 2026-12-08

### Added

- The read-only image viewer now also opens from a Source-mode image preview: click the preview, or focus it and press Enter or Space, in Source or split view.

### Fixed

- On Windows, Pandoc is detected when its directory was added to PATH after VMark started. The Document tools “Detect” button also re-reads PATH, so a tool installed while VMark is running is found without a restart.

### Security

- Updated `serde_json` to 1.0.157, closing two JSON-parsing advisories (RUSTSEC-2026-0650, RUSTSEC-2026-0649).

## [1.0.11] - 2026-12-07

### Added

- A read-only image viewer, opened from an image with `Alt`/`Option`+click or its “View Image…” context-menu item: zoom to 100 %, 200 %, 400 % or Fit, zoom continuously with the pointer-anchored wheel, and drag to pan. Esc, a backdrop click or the close button dismisses it.

## [1.0.10] - 2026-12-06

### Changed

- Updated the GitHub Actions pinned in the CI, release and maintenance workflows to their latest patch releases; there is no change to the app.

### Fixed

- Hardened the rebuilt main window's browser tab ownership: a browser open that races the rebuild can no longer be registered under the replacement's reused window label, and a failed rebuild leaves no stale entry behind.

### Security

- Re-reviewed two newly published npm advisories — `glob` in the developer-only content server and `tar` in the build-time MCP packager — and recorded that both are outside the shipped desktop app and have no resolvable upgrade.

## [1.0.9] - 2026-12-05

### Fixed

- Mermaid flowcharts with HTML labels no longer show inflated spacing or collapsed edges on Windows (WebView2), where the browser kept reporting the label's pre-resize size.
- In fit-to-width table mode, the leftmost label column keeps ordinary words intact instead of squeezing them down to a few characters, while long tokens in other columns still cannot push the table past its width.
- Closing and reopening the main window no longer leaves the built-in browser reporting the window as gone, and a rebuilt main window no longer inherits the previous window's tabs or file-access grants.

### Security

- Updated DOMPurify to 3.5.0.

## [1.0.8] - 2026-12-04

### Security

- Replaced the yanked `pin-project-lite` crate with its fixed patch release, and recorded why each newly published `node-tar` advisory is unreachable in the shipped app (they affect only the build-time packaging tool).

## [1.0.7] - 2026-12-02

### Added

- Workflow runs now show their step graph in the workflow side panel, with Cancel and Restore Files, for active and recent genie runs.

### Fixed

- Quitting VMark normally now captures the live multi-window session before closing, so a hot exit restores every window that was open.

### Security

- Tightened file, asset and media path handling: windows only open regular files inside the workspace, absolute media paths reject sensitive OS locations, and browser console reads no longer forward caller-supplied script overrides.

## [1.0.6] - 2026-12-01

### Changed

- Updated the file explorer's tree component (react-arborist 4) and the drag-and-drop libraries it shares with the editor (react-dnd 16). The tree and the editor now share one drag-and-drop instance, so dragging files after switching workspaces no longer risks the "two HTML5 backends" failure.

## [1.0.5] - 2026-11-30

### Changed

- Updated the test DOM environment to jsdom 31. Tests now follow jsdom's standards-compliant computed style, CSSOM serialization, focus fixup and style loading; there is no user-facing change.

## [1.0.4] - 2026-11-29

### Changed

- Updated react-i18next to 18.0.3. A screen now follows a language change even when the component around it does not re-render, and text inserted into a translation is decoded once instead of twice.
- Updated the Rust file watcher (notify 9.0.0): more reliable recursive watching on macOS and Linux, clearer errors when a watch cannot start, and fewer duplicate rename events. Building from source now needs Rust 1.91.
- Updated the routine npm dependencies, including i18next, Lucide, React Router, the Tauri CLI, Testing Library's user-event, fast-check, markdownlint, the sidecar's pkg runtime and the website's Vue.
- Updated the GitHub Actions pins used by CI and the release pipeline.

## [1.0.3] - 2026-11-25

### Changed

- Updated the editor and UI dependencies, including CodeMirror's lint extension, the Tauri plugins, DOMPurify, Lucide, Mermaid, markmap, Turndown, Zustand, Tailwind CSS, ESLint, Playwright and the sidecar's pkg runtime.
- Updated i18next to 27.1.3. A missing plural form now falls back to the same language's `_other` before another language's text, so a language with partial plural data shows its own wording instead of English; the translation caches are bounded.
- Updated the GitHub Actions pins used by CI and the release pipeline.

### Security

- i18next 27 no longer throws when a language code or namespace is named after a built-in object property, and it bounds the memory used by failed loads and the language and plural caches.

## [1.0.2] - 2026-11-24

### Changed

- Updated the bundled database library (rusqlite 0.43, SQLite 3.54.1), the Tauri plugins (opener, notification, log, store), and the uuid, regex, trash and serde-saphyr libraries.
- Updated react-i18next to 17.1.13: values inserted into a translation are escaped instead of being parsed as markup, and type-checking large translation files is fast again.
- Updated the GitHub Actions pins used by CI and the release pipeline.

### Security

- rusqlite 0.43 fixes use-after-free bugs in changeset iteration, column metadata and `IN`-list filtering, and a panic when parsing `time::OffsetDateTime` text shorter than eight characters.

## [1.0.1] - 2026-11-24

### Changed

- Versioning reverted from `YYYY.M.<count>` back to SemVer; the patch number bumps automatically, minor and major are manual-only. The `2026` major exceeded the Windows MSI (WiX) 0–255 limit and blocked Windows releases.

### Fixed

- The line-height selector no longer snaps back to "Compact (1.4)" after choosing "Spacious (2.0)". Thanks to xingrong-lai for the report.

## [0.9.125] - 2026-11-23

### Fixed

- Custom keyboard shortcuts now survive a restart when the interface language is English (or unset). They were only applied to the menu for non-English languages.
- On Windows and Linux, shortcut conflict detection now treats Mod and Ctrl as the same key, so two commands can no longer silently share one chord.
- The full-screen shortcut F11 (Windows/Linux) is now reserved, so it can no longer be rebound to another command.

## [0.9.124] - 2026-11-22

### Fixed

- Dropping a Markdown file onto an open document no longer crashes the window with "This view has stopped working". Thanks to wintys for the report.
- Windows and Linux now have View → Toggle Full Screen, on F11. Thanks to xingrong-lai for the report.
- Help → Keyboard Shortcuts now opens Settings at the Shortcuts section, so it works without a web browser (for example on Linux under WSL). Thanks to xingrong-lai for the report.

### Security

- Updated the `url` library to fix a crash on deeply nested `blob:` addresses (RUSTSEC-2026-0592).

## [0.9.123] - 2026-11-20

### Fixed

- The universal toolbar no longer covers the document tabs. It sits above the status bar, and choosing View → Toggle Universal Toolbar again (or pressing the same shortcut) hides it. Thanks to Amateurape for the report.

## [0.9.122] - 2026-11-18

### Added

- The standalone HTML preview now has its own zoom controls — Zoom out, Zoom in, and Reset to 100% — with a percentage readout. They scale the rendered page (text, tables, and diagrams) from 50% to 400%, independent of the editor font size.

## [0.9.121] - 2026-11-18

### Added

- The success notification after File → Export → Pandoc now includes a "Reveal in Finder" button (Explorer on Windows, the file manager elsewhere), so you can jump straight to the exported file.

### Fixed

- Images written as raw HTML — for example the `<figure><img>` blocks GitBook, Hugo and Pandoc emit — now resolve their relative paths and display, the way Markdown images already do. They used to show a broken image.
- Opening a Markdown file right after launch no longer occasionally leaves a blank editor until you interact with the window. The editor now mounts reliably on that first open.

### Security

- Updated the Hono web framework and the QUIC networking library (quinn-udp) to releases that fix recently reported advisories. These are routine dependency updates.

## [0.9.120] - 2026-11-12

### Changed

- Maintenance release with no change to how VMark behaves. The Rust code now builds cleanly under the lint checker and test suite of the oldest supported Rust version, which contributors building VMark from source can now run.

## [0.9.119] - 2026-11-12

### Fixed

- With several windows open, the PDF export progress and the built-in browser's page events (navigation, load failures, crashes, dialogs and popups) now reach only the window they belong to. Other windows used to receive them as well and ignore them, so nothing you could see changes, but each window no longer does that work for the others.

## [0.9.118] - 2026-11-11

### Fixed

- With several windows open, clicking a heading in the outline of one window no longer scrolls the other windows as well. Each window now only follows the clicks made in its own outline, in both WYSIWYG and Source mode. Thanks to xiaohaifeng1999 for the report.

## [0.9.117] - 2026-11-11

### Fixed

- Choosing "Don't Save" when you quit VMark now sticks. The discarded text used to come back as an "Untitled" tab the next time VMark started, because the recovery copy was still being deleted when the app exited. VMark now removes the recovery copy before the window closes. Thanks to xingrong-lai for the report.
- With "Confirm quit" turned off, the first Quit right after launch is no longer swallowed: VMark reads your setting before the menu is live. The "press again to quit" hint, shown when Confirm quit is on, is now a filled pill that is much harder to miss instead of small grey text. Thanks to xingrong-lai for the report.
- Images in folders or files whose names start with a dot, such as `.gitbook/assets/` or `.dotfile.png`, now show up. They used to appear as broken images even inside a workspace you had opened. Thanks to Yxuan18 for the report.
- On Windows, detecting an AI CLI installed with npm, such as Codex, no longer picks npm's extensionless shell script, which Windows cannot run and which failed with "os error 193". VMark now picks the matching `.cmd` or `.exe`. The same lookup is used for Claude, Gemini, pandoc, the content server's Node.js and the GitHub Actions linter. Thanks to 418223397 for the report.

## [0.9.116] - 2026-11-06

### Fixed

- Upgrading VMark on Windows no longer fails with an English "Can't write … vmark-mcp-server.exe" prompt followed by a misleading "Installation Aborted" message. The installer now stops the MCP server before replacing or removing it, so the upgrade runs through without asking you to choose between Abort, Retry and Ignore. If the MCP server cannot be stopped (for example when it runs with administrator rights), Setup stops with a clear message that tells you to close the app that started it, such as Claude Desktop or Cursor, or to end `vmark-mcp-server.exe` in Task Manager, and then run Setup again.

## [0.9.115] - 2026-11-05

### Fixed

- Settings > Advanced shows the workflow options under their real names again, in every language, instead of raw keys such as "settings.groupTitle". The same fix restores translated text in the workflow approval dialog, the GitHub Actions workbench, the keychain-failure message, the git-journal export and some editor widgets. Thanks to ezsky for the fix.
- Emphasis written directly next to other `*` or `_` runs now parses the way CommonMark specifies, from an upstream Markdown parser fix.

### Changed

- Updated the editor engine, the Tauri plugins, the database and PDF libraries, and the Node.js runtime inside the MCP server to newer releases.

## [0.9.114] - 2026-11-03

### Fixed

- Switching tabs no longer flashes an empty white editor before the document appears. Documents under about 300 KB are on screen in the first frame; larger ones still show the loading indicator first.

## [0.9.113] - 2026-11-02

### Fixed

- Right-clicking a label in the sidebar, outline, toolbar menus, status bar, Quick Open, Find in Files, the command palette, the Genie picker, Settings or the workspace rail no longer highlights it as selected text.
- Edit > Select All with nothing focused no longer selects the whole window: it selects the document, and does nothing where there is no document.
- Dragging from a sidebar label into the document, or resizing a table column, a split view or a panel, no longer selects text along the way.
- Exported reading-view HTML no longer selects its controls in Safari.

Text you may want to copy stays selectable: messages, approval dialogs, Genie answers, word count numbers and terminal output.

## [0.9.112] - 2026-11-02

### Fixed

- Context menus and the status bar's word and character counts no longer pick up a text selection highlight. Their labels also stay out of a window-wide Select All. Numbers in the word count popover can still be selected and copied.

## [0.9.111] - 2026-11-02

### Fixed

- Clicking Detect in Settings > Integrations now reads your login shell's PATH again, so CLI providers no longer stay "Not found" until a restart after that read failed or your shell profile changed. When VMark cannot read the PATH and a CLI is missing, Settings now says so, with the shell, the reason, and the directories it searched.
- The same Detect click also retries the terminal's lookup of your zsh `ZDOTDIR`, so a terminal opened afterwards loads your real zsh configuration if that lookup failed earlier.
- A shell profile that leaves a background process holding the shell's output can no longer hang PATH lookup: it now times out like any other slow shell.

## [0.9.110] - 2026-11-01

### Added

- **Dock previews name the file on macOS.** The Dock's window previews, the
  Window menu and Mission Control now show the file name instead of only
  "VMark", whichever way the title bar settings are set. To tell apart files
  that share a name, turn on **Show folder in window name** (Settings →
  Appearance) to get `docs | readme.md`. It is off by default (#1618).

### Fixed

- **Backslashes stay in file names on macOS and Linux.** A backslash is an
  ordinary character in a file name on these systems, but VMark treated it as
  a folder separator, so `/notes/a\b.md` was taken for `b.md`. Opening, saving,
  exporting, finding media and scanning a workspace could act on the wrong
  file. Windows behaves as before. Two limits remain: a workspace folder whose
  name ends in a backslash starts with fresh workspace settings, and a workflow
  saving to a relative name that contains a backslash saves the file without
  its provenance record and logs a warning.

## [0.9.109] - 2026-10-31

### Changed

- **CJK quote spacing now follows the switch that names it.** "Fix double
  quote spacing" and "Fix single quote spacing" (Settings → Language → CJK
  Formatting) now put a space beside CJK text as well as beside Latin text.
  The switches used to leave CJK text untouched, so a selection containing
  `那些“自己也不会解魔方”的家长` came back unchanged with both switches on.
  Turn either switch off to keep curly quotes tight against CJK text, the
  GB/T 15834 and JLREQ treatment. Bracket quotes (`「」`, `『』`) and terminal
  punctuation still take no space (#1615).
- **Reassigning a shortcut says what it does.** When a key combination is
  already taken, Settings → Shortcuts now offers **Reassign** and tells you
  the other action will be left without a shortcut. A new **Remove Shortcut**
  button clears a shortcut, and if the menu bar cannot apply a change you now
  see an error instead of a silent mismatch (#1616).
- **PDF export starts from your CJK letter spacing.** The PDF dialog's CJK
  letter spacing now starts at your Settings → Appearance value, which is off
  by default, instead of always starting at 0.05em (#1616).

### Fixed

- **Menus and Find in Files in your language.** The app menu (Services,
  Hide VMark, Hide Others, Show All), Cut, Copy, Paste, Select All, Minimize
  and Zoom now follow VMark's language instead of the system's, and the Find
  in Files panel is translated (#1616).
- **Clearer setting descriptions.** Heading alignment, media borders and
  media alignment now say they apply in the editor only, not to export or
  print; curly quotes, developer mode and auto-approve describe what they
  actually do (#1616).

### Security

- **Exports go only where you chose.** PDF, Pandoc and Slidev exports now
  write only to the location you picked in the save dialog, once. Any other
  path is refused and you are asked to export again (#1616).
- **Approval prompts show hidden characters.** The browser, workflow-step and
  workspace-folder approval prompts show invisible characters (zero-width
  spaces, text-direction overrides, variation selectors and the like) as
  visible `\u{…}` escapes, so a name or script cannot disguise what you are
  approving (#1616).
- **Files from a second launch open from the right folder.** On Windows and
  Linux, a relative path passed to a second VMark launch is resolved against
  that launch's own folder, and dropped when that folder is unknown, instead
  of being resolved against the running VMark's folder (#1616).
- **Tighter internal permissions.** The secure settings store is opened by the
  app itself and the window can no longer open arbitrary store files, the
  workspace-open approval is tied to the connection that asked, and release
  builds no longer carry the debug automation bridge's permission (#1616).

### Removed

- Unused code paths: the coherence accept and operators flow, the merge
  audit, and the unused `@xterm/addon-serialize` dependency (#1616).

## [0.9.108] - 2026-10-30

### Fixed

- **AI clients now see every VMark window.** When you have more than one
  window open, such as a file opened from Finder beside the main window,
  `session.get_state` used to report only the main window, so its tabs were
  invisible to your AI client. It now lists every document window with its
  tabs (#1612).
- **AI requests go to the window you were using.** While you type in your AI
  client, no VMark window has focus; a request that names no tab used to land
  in the main window. It now goes to the document window you used last
  (#1612).

## [0.9.107] - 2026-10-29

### Added

- **Every theme on Windows 11.** Settings → Appearance now offers the full
  theme catalog on Windows 11, and the window's title bar, title text and
  border take the theme's colours. Windows 10 and Linux still offer White and
  Night (#1606).

### Fixed

- **Press-and-hold accents work in the terminal on macOS.** Holding a letter
  and picking an accent from the popup now types just the accented letter
  (`ü`) instead of the letter followed by the accent (`uü`) (#1608).

## [0.9.106] - 2026-10-28

### Added

- **Choose how the sidebar looks.** Settings → Appearance → Sidebar has a new
  **Sidebar style**: **Full height** (the default) runs the sidebar from the
  top of the window to the bottom with a thin divider, as macOS 27 apps do;
  **Card** keeps the earlier rounded, inset card.

### Fixed

- **The sidebar's header buttons no longer get cut off.** Dragging the sidebar
  to its narrowest pushed New File and New Folder past its edge. The narrowest
  sidebar is now 220px, wide enough for every button, and the view title
  shortens with an ellipsis before any button is hidden.
- **Search finds text that wraps onto the next source line** (#1590). A query
  such as "a chat assis" missed text whose words were split by a soft line
  break; the break now counts as a space when searching outside code blocks.
- Updated the Tauri plugins and other dependencies to their latest patch
  releases.

## [0.9.105] - 2026-10-28

### Fixed

- **Right-click menus open at the pointer again.** Since 0.9.55 the editor's
  right-click menu and the image menu opened in the window's top-left corner,
  pushed the rest of the window sideways while open, and could leave the
  selection highlight behind after they closed. Both now open where you click,
  over the page, and close cleanly.
- **Find in Files accepts two-character searches** (#1598). The minimum was
  three characters, which blocked common two-character Chinese, Japanese and
  Korean words such as 选址 or 招聘. Two characters is now enough, counted the
  same way for every script, and the "type at least" hint is translated.

## [0.9.104] - 2026-10-28

### Added

- **A durable, reviewable history of AI edits** (#1591). Every edit an AI
  client makes through VMark's MCP tools is now recorded before it changes
  anything, in an edit history that survives restarts. The status-bar
  **history** button opens a panel that lists each revision with when it
  happened, the tool, and who made it: the client's provider, connection and
  session. Set `VMARK_SESSION_LABEL` in a client's MCP configuration to tell
  its sessions apart. A client with no token, an unknown token or a shared
  token is shown as such, never as the name it gives itself. Any revision can
  be restored, or the document put back to just before it.
- **Review AI changes one by one.** *Review AI Changes* groups the changes you
  have not reviewed yet by client and session. **Keep** or **Revert** each one,
  and undo either. A revert that would overwrite text you edited since is not
  applied: the change is marked as conflicting, so your own edits are never
  lost to it.
- **Comments you can hand back to the AI.** Select text and choose
  **Comment on selection** to start a thread. Threads can be replied to, and are open,
  addressed, resolved or reopened. A new MCP tool, `comments`, lets an AI
  client read your comments, reply, and mark them addressed. Resolving stays
  with you. An edit can say which comments it answers, and the history shows
  the link.
- **Export Edit History to Git.** *File → Document History → Export Edit
  History to Git…* copies a document's history into a Git repository as one
  commit per revision, on a branch of its own. Exporting again adds only what
  is new.

### Changed

- AI edit replies now say whether the edit was recorded (`applied`,
  `durable`). New refusals (`JOURNAL_BUSY`, `STALE_PARENT`,
  `JOURNAL_DEGRADED`, `JOURNAL_UNAVAILABLE`, `INVALID_TEXT`,
  `REVIEW_BACKLOG_FULL`, `ABORTED`) change nothing, so a client can safely
  re-read and retry. See the MCP tools guide.
- Checkpoints from earlier versions are imported once and listed under
  **Earlier checkpoints** in the history panel.

### Fixed

- Saves to one file now land in the order they were asked for, across
  documents and windows. A save that a later one has already overtaken is
  reported as stale instead of silently overwriting it.
- A **Save As** from an AI client never replaces a file that is not the
  document's own, even one created while the save was in flight.

### Security

- Dependencies with published security advisories are updated to their
  patched releases, among them DOMPurify, markdown-it, the MCP SDK, undici,
  rustls-webpki and tokio.

## [0.9.103] - 2026-10-20

### Fixed

- Opening a workspace no longer deletes the `.vmark` folder inside it. VMark
  migrates the old `.vmark/vmark.code-workspace` settings into its own app data
  and then used to remove that file and the folder — in a repository that
  tracks them in git, the first open destroyed tracked files with no prompt
  and no undo (#1579). The legacy file is now left exactly as it was, and a
  `.vmark` entry in the workspace's excluded folders still applies.

### Changed

- The terminal guide now separates VMark's integrated terminal, VMark's MCP
  tools, and the browser tools an AI client such as Codex CLI may have of its
  own. It also explains how to verify that a browser connection really read the
  page, and why remote debugging or copied trust overrides are not the way to
  make one work (#1571).

### Security

- The edit-checkpoint history VMark keeps for AI changes is now private to your
  user account (`0600` on macOS and Linux) and can be inspected and cleared
  from the status-bar history popover. Its footer shows how much space the
  checkpoint file occupies on disk, and **Clear all checkpoint history**
  removes it for every file and every open window (#1580). Checkpoints still
  hold the full previous text of each recorded edit — that text is what restore
  uses.

## [0.9.102] - 2026-10-20

### Fixed

- Opening a Markdown file made of many short blocks no longer freezes the
  window. WYSIWYG builds a node for every block, so a 524 KB document with
  3,773 blocks could keep the window unresponsive for 31–35 seconds on Linux.
  VMark now estimates the block count before opening and sends block-dense
  documents (1,200 or more estimated blocks) to Source mode, which opens in
  about a second (#1570). The status bar's **Switch to WYSIWYG** link still
  opens it in WYSIWYG on request, and the **Open large files in Source mode**
  setting turns the automatic routing off.

## [0.9.101] - 2026-10-17

### Fixed

- Large, image-heavy documents open much faster, and the window no longer
  gives up waiting for its menus while one loads (#1565). Images now load
  only as they scroll near the screen, the window sets up its menus before
  it builds the document, and long CJK documents no longer spend seconds
  laying out decorations. On a slow machine, a 484 KB document with 338
  images opens about a quarter faster and uses less memory.
- CJK letter spacing is no longer worked out in WYSIWYG mode while the
  setting is off. Before, every CJK run was processed anyway, which slowed
  down opening long documents for no visible change.
- Saving in the instant before a just-opened document has loaded no longer
  empties it. On a slow machine that instant could last seconds.
- Fixed several cases where a highlight or other editor marking drew in the
  wrong place, or vanished, after an edit that wrapped, lifted or moved
  blocks.

### Security

- The updater no longer includes the `zip` library, which three newly
  published advisories cover (RUSTSEC-2026-0367 to 0369). It was only there
  to unpack an old update format that VMark does not publish.

## [0.9.100] - 2026-10-16

### Fixed

- Exporting to PDF or HTML embeds local images again. Since the symlink
  check for exported images was added, every local image was replaced with
  "Image not found", on every platform (#1555). Re-exporting an HTML folder
  over an earlier export no longer fails for the same reason, and a failed
  image check is now logged with its cause.
- Switching between tabs returns each document to where you were reading.
  Before, a document with a cursor in it always jumped back to that cursor,
  even after you had scrolled away (#1556). Switching between WYSIWYG and
  Source mode still follows the cursor.
- Pressing F6 in a two-document split no longer makes the window flicker
  endlessly between the two documents (#1554). Both panes now share one view
  mode, and clicking a pane no longer switches the window to that
  document's saved mode. Clicking a heading in the outline now moves only
  the focused pane.

### Security

- Updated `rustls`, which VMark uses for its network connections, past four
  newly published advisories (RUSTSEC-2026-0346 to 0349).

## [0.9.99] - 2026-10-13

### Changed

- Updated Tauri to 2.12.2, the editor engine (Tiptap 3.31.4 and its
  ProseMirror packages), Mermaid 12.1, KaTeX 0.19 and the diagram renderer
  (Graphviz 16.1), along with other routine dependency updates. The trusted
  HTML preview's isolation was re-checked against the new Tauri release: a
  previewed document still cannot reach VMark.

### Security

- Updated `quinn-proto` past five newly published advisories
  (RUSTSEC-2026-0338 to 0342). It was listed among VMark's dependencies but
  not built into the app, so no released version was exposed.

## [0.9.98] - 2026-10-12

### Added

- Terminal: scroll up to read earlier output and keep typing. While the
  prompt is out of view, a floating copy of the rows you are typing into —
  the shell prompt, or the input box of a tool such as Claude Code — appears
  at the bottom of the terminal, and typing no longer snaps the view back
  down. Keys still go to the shell, so tab completion, history and input
  methods work as before. Pressing Enter or Ctrl+C, or clicking the arrow on
  the floating row, jumps back to the prompt. Thanks to @ijerrywong for the
  idea and the implementation (#1545).

### Security

- Genie, workflow and GitHub Action YAML files are now read by a parser
  written in safe Rust. The previous one was built on an unmaintained
  machine translation of C code (RUSTSEC-2024-0449). Files that parsed before
  parse the same way: only `true` and `false` count as booleans, and a
  duplicate key is still an error.

## [0.9.97] - 2026-10-10

### Fixed

- In rich-text mode, a few unlisted shortcuts inherited from the editor
  library (Cmd+Option+0 to 6, Cmd+Shift+7 and Cmd+Shift+8; Ctrl on Windows and
  Linux) no longer reformat text behind VMark's back. Pressed inside a code
  block they could turn the whole block into a heading or a list and lose its
  fence. VMark's own heading and list shortcuts are unchanged.

## [0.9.96] - 2026-10-09

### Fixed

- On Windows, launching VMark while an earlier VMark is stuck in the
  background no longer starts a broken second copy that shows an empty
  window. VMark now explains that the earlier process is not responding and
  asks you to end it in Task Manager before starting again
  ([#1527](https://github.com/xiaolai/vmark/issues/1527)).
- On Windows and Linux, VMark no longer retries a browser setting every few
  seconds in the background, which filled the log with
  "embedded browser surface is macOS-only" warnings.

## [0.9.95] - 2026-10-09

### Fixed

- The first press of Cmd+Q is now clearly acknowledged. VMark asks for a
  second press to quit, but the "press again" hint could go unseen when no
  window had focus (for example after choosing Quit from the menu) or when
  the status bar was hidden, so quitting looked broken
  ([#1528](https://github.com/xiaolai/vmark/issues/1528)).
- The welcome screen no longer cuts off its title and buttons when a long
  list of recent files and workspaces is taller than the window; you can
  scroll back to the top.
- On Windows and Linux, if opening a second VMark window fails during a
  relaunch and no window is left, VMark now exits instead of staying alive as
  an invisible process that blocks every later launch. This is a partial fix
  for [#1527](https://github.com/xiaolai/vmark/issues/1527); the underlying
  cause of the reported crash is still being investigated.

### Security

- Updated the MCP SDK used by the AI tool server to 1.31.0, which fixes a
  high-severity flaw (GHSA-6qxp-vccf-f47h) where its OAuth client could send
  saved credentials to a server it should not trust.

## [0.9.94] - 2026-10-07

### Changed

- Updated the app framework, Tauri, to 2.12. The protection that keeps a
  trusted HTML preview from calling into VMark was checked again on the new
  version.

### Fixed

- Mermaid diagrams in documents no longer go blank when you stop editing
  them on older macOS versions. A style meant for standalone `.mmd` files was
  leaking into documents and shrinking diagrams to nothing
  ([#1215](https://github.com/xiaolai/vmark/issues/1215)).

### Security

- The framework update drops the unmaintained `unic-*` Rust crates, clearing
  five advisories (RUSTSEC-2025-0075, -0080, -0081, -0098 and -0100).

## [0.9.93] - 2026-10-06

### Changed

- Linux: the terminal follows the usual Linux terminal convention. Plain
  Ctrl+letter goes to the shell, so readline and editors such as nano and vim
  get Ctrl+A, Ctrl+K, Ctrl+F and the rest. Ctrl+C copies a selection and
  otherwise interrupts, and Ctrl+V pastes. Terminal actions use Ctrl+Shift
  (C, V, A, K, F), plus Ctrl+Insert and Shift+Insert
  ([#1508](https://github.com/xiaolai/vmark/issues/1508)).
- Command-line tools in the terminal now print clickable links where they
  support them.

### Fixed

- The ↓ button in a footnote preview jumps to the footnote text again
  ([#1506](https://github.com/xiaolai/vmark/issues/1506)).
- Fast typing in the terminal no longer reaches the shell out of order
  ([#1507](https://github.com/xiaolai/vmark/issues/1507)).
- Linux: typed characters in the terminal appear right away instead of one
  keystroke late. The terminal now always uses its DOM renderer there, and the
  WebGL option is hidden ([#1511](https://github.com/xiaolai/vmark/issues/1511)).
- Ctrl+K (Cmd+K on macOS) in the terminal clears it without also reaching the
  editor's Insert Link shortcut.

### Security

- Updated `source-map-js`, a build-time dependency, for GHSA-68fv-2mgg-jv7q.

## [0.9.92] - 2026-10-04

### Added

- Settings → About has a **Third-party notices** link that opens the license
  notices of the open-source software bundled with VMark.
- The update card shows the new version's release notes instead of a link to
  them.
- **Close All** now also closes pinned tabs, after asking you to confirm.

### Changed

- With no AI provider set up, AI features say so instead of quietly trying
  Ollama.
- **Save All and Quit** saves the documents in every window, then quits.
- Closing a workspace also closes its pinned tabs.
- The version-history retention setting can no longer go below one day.
- Faster: typing, Enter, paste and cut with hundreds of cursors; startup; the
  split preview of a large document, which now waits for typing to pause;
  auto-save of an unchanged document; and the word count.

### Fixed

- Footnote previews open at the right height when you move straight from one
  footnote to another, in both modes
  ([#1494](https://github.com/xiaolai/vmark/issues/1494)).
- Windows and Linux: a large document no longer jumps in height a moment after
  you stop typing or after it loads.
- **Close All** closes every unpinned tab; it used to close nothing.
- A file that starts with a byte-order mark keeps it when saved.
- Markdown is written back the way it was read in more cases: hard line
  breaks, loose lists, code-fence info, image alt text, `<details>` summaries,
  inline HTML, and a horizontal rule at the start of a document.
- Renumbering footnotes no longer damages text next to their definitions.
- Find and Replace continues after the inserted text, and the Source-mode
  match counter follows the current match.
- CJK formatting no longer pairs a bracket or quote across paragraphs, and
  currency and unit spacing no longer joins lines.
- Input methods: a composition in progress is no longer disturbed by an
  external file change or an AI write, and the Enter that confirms a
  composition no longer triggers a Source-mode popup.
- Copying in Source mode copies the Markdown exactly as written.
- The AI status bar's **Retry** runs the failed request again, and **Cancel**
  stops the provider.
- Windows: AI command-line tools installed as `.cmd` launchers start correctly.
- Embedded YouTube, Vimeo and Bilibili videos play in the released app.
- The math editor keeps your edit when you click outside it, and math
  rendering recovers after a failed load.
- PDF export: margin fields can be cleared while editing, exports to a drive
  root work, and a failed export no longer leaves a window behind.
- Version history restores a version through the normal save, so the file on
  disk matches.
- Moving a file with **Move To** removes the original.
- A skipped update is no longer announced again.
- Terminal: a shell that exits is noticed, and a stuck shell can be stopped.
- Workflows: a step's condition decides whether it runs, cancelling stops the
  run cleanly, and Alt+Arrow follows the current job.
- Context menus stay on screen, and a tab drag ends when the window loses
  focus.
- More of the interface is translated, including save dialogs, file errors and
  the file-manager name; Korean sentences end with a period.

### Security

- Links and forms inside rendered previews and diagrams can no longer navigate
  the app, an SVG's styles stay inside that SVG, and app windows refuse to
  navigate away from VMark's own pages.
- Pasted HTML is read without loading any images or running anything in it.
- The terminal and AI features run only shells and editors VMark found on your
  system, with checked arguments.
- MCP: each request acts for the window that sent it, file access follows the
  tabs that are actually open, and the local preview server no longer puts its
  session token in page addresses.
- Text from web pages and the system is escaped before it is written to logs.
- Dependencies with published security fixes were updated.

## [0.9.91] - 2026-10-01

### Fixed

- Source mode: editing a footnote definition no longer loses the editor's
  focus, and footnote previews stay out of the way while text is selected
  ([#1491](https://github.com/xiaolai/vmark/issues/1491)).

## [0.9.90] - 2026-10-01

### Added

- Terminal: Claude Code and Codex replies that contain a Markdown table or a
  Mermaid diagram can be rendered beside the terminal. Turn it on with
  Settings → Terminal → Automatic transcript rendering (off by default).

### Fixed

- Moving the terminal panel between top and bottom, or left and right, no
  longer restarts every running shell.

## [0.9.89] - 2026-09-30

### Fixed

- macOS: programs run in the integrated terminal can ask for the microphone,
  the camera and Apple Events. Recording tools such as FFmpeg previously got
  silence with no permission prompt
  ([#1483](https://github.com/xiaolai/vmark/issues/1483)).

## [0.9.88] - 2026-09-30

### Changed

- Documents with many formulas open and scroll faster: inline math renders as
  it nears the viewport, KaTeX fonts load while the editor is still empty, and
  images decode off the main thread.
- Find and replace, and list handling in long documents, take time linear in
  the document's size.

### Fixed

- The editor keeps block sizes steady while idle, so the view no longer jumps
  ([#1472](https://github.com/xiaolai/vmark/issues/1472)).
- Switching back to a tab restores the reading position by block, and the view
  holds still when formulas finish rendering above it.
- An edited formula re-renders at once, without flashing its source.
- Printing exports the document's Markdown even when the live editor went away
  during the export.
- Terminal: every new shell starts on a reset terminal, clipboard writes from
  programs (OSC 52) are bounded, and "press any key" after a program exits
  waits until its last lines are shown.

### Security

- Raised the `markdown-it` version floor past GHSA-253c-mchw-3w2r.

[Unreleased]: https://github.com/xiaolai/vmark/compare/v1.1.8...HEAD
[1.1.8]: https://github.com/xiaolai/vmark/releases/tag/v1.1.8
[1.1.7]: https://github.com/xiaolai/vmark/releases/tag/v1.1.7
[1.1.6]: https://github.com/xiaolai/vmark/releases/tag/v1.1.6
[1.1.5]: https://github.com/xiaolai/vmark/releases/tag/v1.1.5
[1.1.4]: https://github.com/xiaolai/vmark/releases/tag/v1.1.4
[1.1.3]: https://github.com/xiaolai/vmark/releases/tag/v1.1.3
[1.1.2]: https://github.com/xiaolai/vmark/releases/tag/v1.1.2
[1.1.1]: https://github.com/xiaolai/vmark/releases/tag/v1.1.1
[1.1.0]: https://github.com/xiaolai/vmark/releases/tag/v1.1.0
[1.0.21]: https://github.com/xiaolai/vmark/releases/tag/v1.0.21
[1.0.20]: https://github.com/xiaolai/vmark/releases/tag/v1.0.20
[1.0.19]: https://github.com/xiaolai/vmark/releases/tag/v1.0.19
[1.0.18]: https://github.com/xiaolai/vmark/releases/tag/v1.0.18
[1.0.17]: https://github.com/xiaolai/vmark/releases/tag/v1.0.17
[1.0.16]: https://github.com/xiaolai/vmark/releases/tag/v1.0.16
[1.0.15]: https://github.com/xiaolai/vmark/releases/tag/v1.0.15
[1.0.14]: https://github.com/xiaolai/vmark/releases/tag/v1.0.14
[1.0.13]: https://github.com/xiaolai/vmark/releases/tag/v1.0.13
[1.0.12]: https://github.com/xiaolai/vmark/releases/tag/v1.0.12
[1.0.11]: https://github.com/xiaolai/vmark/releases/tag/v1.0.11
[1.0.10]: https://github.com/xiaolai/vmark/releases/tag/v1.0.10
[1.0.9]: https://github.com/xiaolai/vmark/releases/tag/v1.0.9
[1.0.8]: https://github.com/xiaolai/vmark/releases/tag/v1.0.8
[1.0.7]: https://github.com/xiaolai/vmark/releases/tag/v1.0.7
[1.0.6]: https://github.com/xiaolai/vmark/releases/tag/v1.0.6
[1.0.5]: https://github.com/xiaolai/vmark/releases/tag/v1.0.5
[1.0.4]: https://github.com/xiaolai/vmark/releases/tag/v1.0.4
[1.0.3]: https://github.com/xiaolai/vmark/releases/tag/v1.0.3
[1.0.2]: https://github.com/xiaolai/vmark/releases/tag/v1.0.2
[1.0.1]: https://github.com/xiaolai/vmark/releases/tag/v1.0.1
[0.9.125]: https://github.com/xiaolai/vmark/releases/tag/v0.9.125
[0.9.124]: https://github.com/xiaolai/vmark/releases/tag/v0.9.124
[0.9.123]: https://github.com/xiaolai/vmark/releases/tag/v0.9.123
[0.9.122]: https://github.com/xiaolai/vmark/releases/tag/v0.9.122
[0.9.121]: https://github.com/xiaolai/vmark/releases/tag/v0.9.121
[0.9.120]: https://github.com/xiaolai/vmark/releases/tag/v0.9.120
[0.9.119]: https://github.com/xiaolai/vmark/releases/tag/v0.9.119
[0.9.118]: https://github.com/xiaolai/vmark/releases/tag/v0.9.118
[0.9.117]: https://github.com/xiaolai/vmark/releases/tag/v0.9.117
[0.9.116]: https://github.com/xiaolai/vmark/releases/tag/v0.9.116
[0.9.115]: https://github.com/xiaolai/vmark/releases/tag/v0.9.115
[0.9.114]: https://github.com/xiaolai/vmark/releases/tag/v0.9.114
[0.9.113]: https://github.com/xiaolai/vmark/releases/tag/v0.9.113
[0.9.112]: https://github.com/xiaolai/vmark/releases/tag/v0.9.112
[0.9.111]: https://github.com/xiaolai/vmark/releases/tag/v0.9.111
[0.9.110]: https://github.com/xiaolai/vmark/releases/tag/v0.9.110
[0.9.109]: https://github.com/xiaolai/vmark/releases/tag/v0.9.109
[0.9.108]: https://github.com/xiaolai/vmark/releases/tag/v0.9.108
[0.9.107]: https://github.com/xiaolai/vmark/releases/tag/v0.9.107
[0.9.106]: https://github.com/xiaolai/vmark/releases/tag/v0.9.106
[0.9.105]: https://github.com/xiaolai/vmark/releases/tag/v0.9.105
[0.9.104]: https://github.com/xiaolai/vmark/releases/tag/v0.9.104
[0.9.103]: https://github.com/xiaolai/vmark/releases/tag/v0.9.103
[0.9.102]: https://github.com/xiaolai/vmark/releases/tag/v0.9.102
[0.9.101]: https://github.com/xiaolai/vmark/releases/tag/v0.9.101
[0.9.100]: https://github.com/xiaolai/vmark/releases/tag/v0.9.100
[0.9.99]: https://github.com/xiaolai/vmark/releases/tag/v0.9.99
[0.9.98]: https://github.com/xiaolai/vmark/releases/tag/v0.9.98
[0.9.97]: https://github.com/xiaolai/vmark/releases/tag/v0.9.97
[0.9.96]: https://github.com/xiaolai/vmark/releases/tag/v0.9.96
[0.9.95]: https://github.com/xiaolai/vmark/releases/tag/v0.9.95
[0.9.94]: https://github.com/xiaolai/vmark/releases/tag/v0.9.94
[0.9.93]: https://github.com/xiaolai/vmark/releases/tag/v0.9.93
[0.9.92]: https://github.com/xiaolai/vmark/releases/tag/v0.9.92
[0.9.91]: https://github.com/xiaolai/vmark/releases/tag/v0.9.91
[0.9.90]: https://github.com/xiaolai/vmark/releases/tag/v0.9.90
[0.9.89]: https://github.com/xiaolai/vmark/releases/tag/v0.9.89
[0.9.88]: https://github.com/xiaolai/vmark/releases/tag/v0.9.88
