import { act, render, screen, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Editor } from "./Editor";
import { useImageViewerStore } from "@/stores/imageViewerStore";
import { WindowProvider } from "@/contexts/WindowContext";
import {
  bootstrapFormats,
  __resetBootstrap,
} from "@/lib/formats";
import { __resetRegistry } from "@/lib/formats/registry";
import { useDocumentStore } from "@/stores/documentStore";
import { useTabStore } from "@/stores/tabStore";
import { useUIStore } from "@/stores/uiStore";
import { useSettingsStore } from "@/stores/settingsStore";
import type { Tab } from "@/stores/tabStoreTypes";
import { SURFACE_IMPORT_WAIT } from "@/test/waitBudget";

/** Make `tab` the only, active tab of window "main" in the real tab store. */
function seedActiveTab(tab: Tab): void {
  useTabStore.setState({ tabs: { main: [tab] }, activeTabId: { main: tab.id } });
}

/** An untitled-or-saved document tab "tab-1". */
function documentTab(patch: { title: string; filePath: string | null; formatId?: string }): Tab {
  const { formatId = "markdown", ...rest } = patch;
  return { kind: "document", id: "tab-1", isPinned: false, formatId, ...rest };
}

beforeEach(() => {
  __resetRegistry();
  __resetBootstrap();
  bootstrapFormats();
  // Real stores, reset per test: one untitled markdown tab with an empty document.
  useSettingsStore.getState().resetSettings();
  useUIStore.setState(useUIStore.getInitialState(), true);
  useTabStore.setState(useTabStore.getInitialState(), true);
  useDocumentStore.setState(useDocumentStore.getInitialState(), true);
  seedActiveTab(documentTab({ title: "Untitled", filePath: null }));
  useDocumentStore.getState().initDocument("tab-1", "", null);
});
afterEach(() => {
  __resetRegistry();
  __resetBootstrap();
});

// Mock Tauri APIs. `convertFileSrc` is the asset-protocol boundary the real
// media surface turns a path into an <img> src through.
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(() => Promise.resolve()),
  convertFileSrc: (path: string) => `asset://localhost${path}`,
}));
vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({
    label: "main",
    listen: vi.fn(() => Promise.resolve(() => {})),
    emit: vi.fn(),
  }),
}));

// Stub the generic split-pane + browser surfaces: these tests assert which
// surface the dispatcher picks and what it hands it, not how those surfaces
// render (CodeMirror / native webview). The media surface is real — it renders
// an <img> from the tab's document path, which jsdom can host.
vi.mock("./SplitPaneEditor/SplitPaneEditor", () => ({
  SplitPaneEditor: ({
    tabId,
    formatConfig,
  }: {
    tabId: string;
    formatConfig: { id: string; kind: string };
  }) => (
    <div
      data-testid="split-pane-editor"
      data-tab-id={tabId}
      data-format-id={formatConfig.id}
      data-format-kind={formatConfig.kind}
    />
  ),
}));

vi.mock("@/components/Browser/BrowserWorkspaceSurface", () => ({
  BrowserWorkspaceSurface: () => <div data-testid="browser-workspace-surface" />,
}));

/** WI-13: the WYSIWYG surface arrives through `import("./markdownSurface")`,
 *  a real module graph vitest transforms on first use — so the wait here is a
 *  wait on that transform, and its budget belongs to a class rather than to
 *  this file.
 *
 *  History worth keeping, because the first attempt was wrong. It was 10_000
 *  and failed ~1 run in 5 at the DEFAULT pool width. It was then "fixed" to
 *  15_000 by matching the nearest similar-looking constant, and failed again in
 *  a full-suite run. Both numbers were guesses next to the measured cost of the
 *  thing being awaited: `lazySurfaces.test.ts` clocks that same import at
 *  ~10.7s ALONE on an idle machine. A 15s budget for a 10.7s import is not
 *  headroom, it is a coin flip once anything else is running.
 *
 *  The budget now lives in `src/test/waitBudget.ts` as one definition for the
 *  class; the tests run under the tier's liveness bound, which it sits below. */
const SURFACE_LOAD_TIMEOUT_MS = SURFACE_IMPORT_WAIT.timeout;

function renderWithProvider(ui: React.ReactElement) {
  return render(<WindowProvider>{ui}</WindowProvider>);
}

describe("Editor", () => {
  // WI-13 — the WYSIWYG surface arrives through an import thunk, so it mounts
  // one microtask after render. The assertions are unchanged; only the wait is
  // new. A `waitFor` also proves the surface actually ARRIVES: a thunk that
  // never resolves, or resolves to nothing, fails here rather than rendering
  // an empty editor area.
  it("renders the editor container", async () => {
    renderWithProvider(<Editor />);

    await waitFor(
      () => {
        expect(document.querySelector(".editor-container")).toBeInTheDocument();
      },
      // The surface is a real dynamic import of the whole Tiptap module graph;
      // under a loaded worker the default 1s is not enough to transform it.
      { timeout: SURFACE_LOAD_TIMEOUT_MS },
    );
  });

  it("renders the editor content area", async () => {
    renderWithProvider(<Editor />);

    await waitFor(
      () => {
        expect(document.querySelector(".editor-content")).toBeInTheDocument();
      },
      { timeout: SURFACE_LOAD_TIMEOUT_MS },
    );
  });

  it("wraps the WYSIWYG editor in the resizable width frame", async () => {
    renderWithProvider(<Editor />);

    await waitFor(
      () => {
        const frame = document.querySelector(".editor-content .editor-width-frame");
        expect(frame).not.toBeNull();
        expect(frame).toContainElement(document.querySelector(".tiptap-editor"));
      },
      { timeout: SURFACE_LOAD_TIMEOUT_MS },
    );
  });

  it("mounts the image viewer in Source mode so the source preview can open it", async () => {
    useUIStore.setState({ sourceMode: true });
    renderWithProvider(<Editor />);

    await waitFor(
      () => {
        expect(document.querySelector(".editor-container")).toBeInTheDocument();
      },
      { timeout: SURFACE_LOAD_TIMEOUT_MS },
    );

    act(() => {
      useImageViewerStore
        .getState()
        .open({ src: "asset://localhost/img.png", alt: "img" });
    });

    expect(await screen.findByRole("dialog")).toBeInTheDocument();

    act(() => useImageViewerStore.getState().close());
  });

  it("renders the Welcome screen when activeTabId points at a tab that no longer exists", () => {
    // A stale activeTabId (tab transfer, hot-exit restore, workspace switch) used
    // to fall through to resolveFormat(null) -> untitled markdown, mounting a FULL
    // EDITOR over a document that does not exist: a phantom buffer the user can
    // type into. Fail closed to the Welcome screen instead.
    useTabStore.setState({ activeTabId: { main: "tab-gone" } });

    renderWithProvider(<Editor />);

    expect(screen.getByRole("button", { name: "New File" })).toBeInTheDocument();
    expect(document.querySelector(".editor-content")).not.toBeInTheDocument();
    expect(screen.queryByTestId("split-pane-editor")).not.toBeInTheDocument();
  });

  it("renders the Welcome screen (no editor) when no tab is active", () => {
    // Empty-workspace window: the last tab was closed, the window stays open.
    useTabStore.setState({ activeTabId: { main: null } });

    renderWithProvider(<Editor />);

    // Welcome quick-actions are present...
    expect(screen.getByRole("button", { name: "New File" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open Workspace…" })).toBeInTheDocument();
    // ...and no editor surface is mounted.
    expect(document.querySelector(".editor-content")).not.toBeInTheDocument();
  });

  describe("WI-1A.5 — dispatch by FormatConfig.kind", () => {
    it("dispatchEditor maps a .txt path to a non-wysiwyg format", async () => {
      // The Editor.tsx dispatcher mounts SplitPaneEditor when
      // dispatchEditor returns kind !== "wysiwyg". This focused test
      // verifies the registry contract end-to-end (the integration
      // path that drives Editor.tsx). UI-level dispatch is exercised
      // by SplitPaneEditor's own test suite plus the overall
      // bootstrap test in src/lib/formats/index.test.ts.
      const { dispatchEditor } = await import("@/lib/formats/registry");
      const cfg = dispatchEditor("/x/notes.txt");
      expect(cfg.id).toBe("txt");
      expect(cfg.kind).not.toBe("wysiwyg");
    });

    it("mounts MediaViewer (not SplitPaneEditor) for a kind:'media' tab", async () => {
      // The active tab points at an image file → dispatchEditor resolves the
      // media format, and Editor.tsx must route it to MediaViewer so no
      // CodeMirror source pane mounts.
      // The tab carries no formatId hint here: the path alone must resolve media.
      seedActiveTab(documentTab({ title: "hero.png", filePath: "/pics/hero.png", formatId: "" }));
      // The media surface reads the path from the tab's DOCUMENT, not the tab.
      useDocumentStore.getState().removeDocument("tab-1");
      useDocumentStore.getState().initDocument("tab-1", "", "/pics/hero.png");

      renderWithProvider(<Editor />);

      const viewer = document.querySelector(".media-viewer");
      expect(viewer).not.toBeNull();
      // The <img> mounts once the asset grant settles.
      await waitFor(() =>
        expect(viewer!.querySelector("img")).toHaveAttribute("src", expect.stringContaining("/pics/hero.png")),
      );
      expect(screen.queryByTestId("split-pane-editor")).not.toBeInTheDocument();
      expect(document.querySelector(".editor-content")).not.toBeInTheDocument();
    });

    it("mounts SplitPaneEditor with the resolved format for a .txt tab", () => {
      // The generic split-pane route, asserted at the dispatcher boundary:
      // the tabId and the FormatConfig must both reach SplitPaneEditor.
      seedActiveTab(documentTab({ title: "notes.txt", filePath: "/x/notes.txt", formatId: "txt" }));

      renderWithProvider(<Editor />);

      const surface = screen.getByTestId("split-pane-editor");
      expect(surface).toHaveAttribute("data-tab-id", "tab-1");
      expect(surface).toHaveAttribute("data-format-id", "txt");
      expect(surface.getAttribute("data-format-kind")).not.toBe("wysiwyg");
      expect(document.querySelector(".editor-content")).not.toBeInTheDocument();
    });

    it("mounts the browser workspace surface (and no document surface) for a kind:'browser' tab", () => {
      // R1: a browser tab has no filePath. Without the kind branch it would
      // resolve as an untitled markdown document and mount the editor.
      seedActiveTab({
        kind: "browser",
        id: "tab-1",
        url: "https://example.com",
        title: "Example",
        isPinned: false,
        automationMode: "human",
        persistPolicy: "restore-human",
      });

      renderWithProvider(<Editor />);

      expect(screen.getByTestId("browser-workspace-surface")).toBeInTheDocument();
      expect(screen.queryByTestId("split-pane-editor")).not.toBeInTheDocument();
      expect(document.querySelector(".media-viewer")).not.toBeInTheDocument();
      expect(document.querySelector(".editor-content")).not.toBeInTheDocument();
    });

    it("honors an UNTITLED tab's formatId instead of falling back to markdown", () => {
      // Regression: hot-exit restore records a non-markdown formatId on a tab
      // with filePath === null.
      // dispatchEditor(null) can only answer "markdown", so resolving from the
      // path alone mounted the markdown WYSIWYG for an untitled JSON document.
      seedActiveTab(documentTab({ title: "Untitled-1", filePath: null, formatId: "json" }));

      renderWithProvider(<Editor />);

      expect(screen.getByTestId("split-pane-editor")).toHaveAttribute("data-format-id", "json");
      expect(document.querySelector(".editor-content")).not.toBeInTheDocument();
    });

    it("falls back to markdown when an untitled tab's formatId is not registered", async () => {
      seedActiveTab(documentTab({ title: "Untitled-1", filePath: null, formatId: "no-such-format" }));

      renderWithProvider(<Editor />);

      await waitFor(
        () => {
          expect(document.querySelector(".editor-content")).toBeInTheDocument();
        },
        { timeout: SURFACE_LOAD_TIMEOUT_MS },
      );
      expect(screen.queryByTestId("split-pane-editor")).not.toBeInTheDocument();
    });
  });
});
