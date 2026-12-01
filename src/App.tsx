/**
 * App — the root component: routes each window to the main editor layout, the
 * settings page or the PDF export page, under a top-level error boundary.
 * @module App
 */

import { Component, lazy, Suspense, type CSSProperties, type ReactNode } from "react";
import { FeatureErrorBoundary } from "@/components/FeatureErrorBoundary";
import { useTranslation, withTranslation, type WithTranslation } from "react-i18next";
import { Routes, Route } from "react-router-dom";
import { ThemedToaster } from "@/components/ThemedToaster";
import { DocumentSplitContainer } from "@/components/Editor";
import { Sidebar } from "@/components/Sidebar";
import { SidebarResizeHandle } from "@/components/Sidebar/SidebarResizeHandle";
import { WorkspaceRail } from "@/components/WorkspaceRail";
import { shellSideWidth, shellChromeVars } from "@/shell/shellChrome";
import { usesOverlayTitleBar } from "@/utils/platform";
import { BottomBar } from "@/components/BottomBar/BottomBar";
import { AppShell, EditorArea } from "@/shell";
import { appShellClassName } from "@/shell/appShellClassName";
import { GeniePickerOverlay } from "@/components/GeniePicker/GeniePickerOverlay";
import { EditorContextMenu } from "@/components/Editor/EditorContextMenu/EditorContextMenu";
import { bindPluginHostServices } from "@/services/assembly/bindHostServices";
import { ApprovalDialog } from "@/components/WorkflowApproval/ApprovalDialog";
import { BrowserApprovalDialog } from "@/components/Browser/BrowserApprovalDialog";
import { WorkspaceApprovalDialog } from "@/components/Workspace/WorkspaceApprovalDialog";
import { AppTitleBar } from "@/components/Browser/AppTitleBar";
import { QuickOpen } from "@/components/QuickOpen/QuickOpen";
import { ContentSearch } from "@/components/ContentSearch/ContentSearch";
import { QuickLookOverlay } from "@/components/QuickLook/QuickLookOverlay";
import { KnowledgeBaseOverlay } from "@/components/KnowledgeBasePanel/KnowledgeBaseOverlay";
import { WindowStatusOverlay } from "@/components/WindowStatusPanel/WindowStatusOverlay";
import { CoherenceOverlays } from "@/components/CoherenceOverlays";
import { useWindowStatus } from "@/hooks/useWindowStatus";
import { CommandPalette } from "@/components/CommandPalette";
import { WindowProvider, useIsDocumentWindow, useWindowLabel } from "@/contexts/WindowContext";
import { useUIStore } from "@/stores/uiStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useTheme } from "@/hooks/useTheme";
import { useTerminalPosition } from "@/components/Terminal/useTerminalPosition";
import { useTabModeSync } from "@/hooks/useTabModeSync";
import { useBrowserWorkspaceActive } from "@/components/Browser/useBrowserWorkspaceState";
import {
  useWorkspaceLifecycle,
  useEditorLifecycle,
  DocumentWindowMount,
  MainWindowRunners,
} from "@/hooks/lifecycle";
import { cssVars } from "@/theme";
import { appError } from "@/utils/debug";
import { useBrowserOccluder } from "@/hooks/useBrowserOccluder";

const TerminalPanel = lazy(() =>
  import("@/components/Terminal").then((m) => ({ default: m.TerminalPanel }))
);
// Lazy-load page routes so non-document windows don't evaluate stores they don't need.
// SettingsPage → aiProviderStore (credentials); must not evaluate in pdf-export window.
const SettingsPage = lazy(() => import("@/pages/Settings").then(m => ({ default: m.SettingsPage })));
const PdfExportPage = lazy(() => import("@/pages/PdfExportPage").then(m => ({ default: m.PdfExportPage })));

// Error Boundary to catch and display React errors
interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

class ErrorBoundaryInner extends Component<
  { children: ReactNode } & WithTranslation<"dialog">,
  ErrorBoundaryState
> {
  override state: ErrorBoundaryState = { hasError: false, error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  override componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    appError("Caught error:", error);
    appError("Error info:", errorInfo);
  }

  override render() {
    if (this.state.hasError) {
      const { t } = this.props;
      return (
        <div style={{ padding: 40, fontFamily: "system-ui, sans-serif" }}>
          <h1 style={{ color: cssVars.color.semantic.error, marginBottom: 16 }}>{t("errorBoundary.title")}</h1>
          <pre
            style={{
              padding: 16,
              background: cssVars.color.semantic.errorBg,
              borderRadius: 8,
              overflow: "auto",
              fontSize: 14,
            }}
          >
            {this.state.error?.message}
            {"\n\n"}
            {this.state.error?.stack}
          </pre>
        </div>
      );
    }
    return this.props.children;
  }
}

const ErrorBoundary = withTranslation("dialog")(ErrorBoundaryInner);

// ADR-014 sample migration — visual values come from the typed accessor
// in `@/theme`. Non-token literals (z-index, border width, viewport
// margins) stay literal per the ADR's "what stays literal" exemption.
const DROP_OVERLAY_BORDER_WIDTH = 3;
const DROP_OVERLAY_Z = 9998;
const DROP_OVERLAY_MARGIN = 8;
const DROP_LABEL_FONT_SIZE = 14;

function DropOverlay() {
  const { t } = useTranslation();
  const isDragging = useUIStore((state) => state.isDraggingFiles);
  // The native browser view paints over all React DOM in its rect, so freeze every
  // mounted browser tab while this overlay is up.
  useBrowserOccluder(isDragging, "file-drop");
  if (!isDragging) return null;

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        backgroundColor: cssVars.color.accent.bg,
        border: `${DROP_OVERLAY_BORDER_WIDTH}px dashed ${cssVars.color.accent.primary}`,
        borderRadius: cssVars.radius.lg,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: DROP_OVERLAY_Z,
        pointerEvents: "none",
        margin: DROP_OVERLAY_MARGIN,
      }}
    >
      <div
        style={{
          padding: `${cssVars.space[4]} ${cssVars.space[6]}`,
          backgroundColor: cssVars.color.bg.primary,
          borderRadius: cssVars.radius.md,
          boxShadow: cssVars.shadow.popup,
          color: cssVars.color.text.primary,
          fontSize: DROP_LABEL_FONT_SIZE,
          fontWeight: 500,
        }}
      >
        {t("dropToOpen")}
      </div>
    </div>
  );
}

/** Exported for the composition-root test — see App.chrome.test.tsx. */
export function MainLayout() {
  const { t } = useTranslation("dialog");
  // Window context + store selectors. State reads only, not lifecycle hooks.
  const isDocumentWindow = useIsDocumentWindow();
  const windowLabel = useWindowLabel();
  const focusModeEnabled = useUIStore((state) => state.focusModeEnabled);
  const typewriterModeEnabled = useUIStore((state) => state.typewriterModeEnabled);
  const sidebarVisible = useUIStore((state) => state.sidebarVisible);
  const sidebarWidth = useUIStore((state) => state.sidebarWidth);
  const findBarOpen = useUIStore((state) => state.search.isOpen);
  const terminalPosition = useUIStore((state) => state.effectiveTerminalPosition);
  // Primitive boolean selector — the shell re-renders only when this flips, not
  // on every tab-metadata change (a full-projection read would do the latter).
  const browserWorkspaceActive = useBrowserWorkspaceActive();
  const workspaceRailMode = useSettingsStore((state) => state.general.workspaceRailMode);
  const showWorkspaceRail = isDocumentWindow && workspaceRailMode;
  const sidebarStyle = useSettingsStore((state) => state.appearance.sidebarStyle);
  // One definition, shared with the terminal's layout maths (see shellChrome).
  const sideWidth = shellSideWidth({ workspaceRailVisible: showWorkspaceRail, sidebarVisible, sidebarWidth, sidebarStyle });
  const overlayTitleBar = usesOverlayTitleBar();

  // T03 lifecycle composites — every per-document/per-window hook now
  // lives in src/hooks/lifecycle/. Adding a shortcut or sync hook
  // edits a composite, not App.tsx.
  useWorkspaceLifecycle();
  useEditorLifecycle();
  useTheme();
  useTerminalPosition();
  useTabModeSync();
  useWindowStatus();

  const className = appShellClassName({ focusMode: focusModeEnabled, typewriterMode: typewriterModeEnabled, findBarOpen, browserWorkspaceActive, workspaceRailVisible: showWorkspaceRail });

  return (
    <AppShell
      className={className}
      // Single source for the shell's chrome geometry: descendants inherit
      // these instead of restating the numbers in CSS (see shellChrome).
      style={shellChromeVars(overlayTitleBar, sidebarStyle) as CSSProperties}
      // Only macOS overlays the native title bar, so only macOS needs the app
      // to draw one. Elsewhere the OS already did, and a second strip below the
      // menu bar is the empty band reported in #1296.
      chrome={overlayTitleBar ? <AppTitleBar /> : null}
      sidebar={
        showWorkspaceRail || sidebarVisible ? (
          <div className="app-sidebar-stack">
            {showWorkspaceRail && (
              <div className="app-sidebar-stack__rail">
                <WorkspaceRail windowLabel={windowLabel} />
              </div>
            )}
            {sidebarVisible && (
              <div className="app-sidebar-stack__sidebar" style={{ width: sidebarWidth }}>
                <Sidebar />
                <SidebarResizeHandle width={sidebarWidth} />
              </div>
            )}
          </div>
        ) : null
      }
      sidebarWidth={sideWidth}
      primary={
        <EditorArea
          editor={
            <FeatureErrorBoundary feature={t("errorBoundary.feature.editor")}>
              <DocumentSplitContainer />
            </FeatureErrorBoundary>
          }
          bottomBar={<BottomBar />}
          panel={
            <FeatureErrorBoundary feature={t("errorBoundary.feature.terminal")}>
              <Suspense fallback={null}>
                <TerminalPanel />
              </Suspense>
            </FeatureErrorBoundary>
          }
          panelPosition={terminalPosition}
          sidePanel={<KnowledgeBaseOverlay />}
        />
      }
      overlays={
        <>
          {isDocumentWindow && <DocumentWindowMount />}
          {windowLabel === "main" && <MainWindowRunners />}

          <DropOverlay />
          <QuickOpen windowLabel={windowLabel} />
          <ContentSearch windowLabel={windowLabel} />
          <QuickLookOverlay />
          <WindowStatusOverlay />
          <CoherenceOverlays />
          <GeniePickerOverlay />
          <EditorContextMenu />
          <ApprovalDialog />
          <BrowserApprovalDialog />
          <WorkspaceApprovalDialog />
          <CommandPalette />
        </>
      }
    />
  );
}

function AppRoutes() {
  const { t } = useTranslation("dialog");
  return (
    <Routes>
      <Route path="/" element={<MainLayout />} />
      <Route path="/settings" element={
        <FeatureErrorBoundary feature={t("errorBoundary.feature.settings")}>
          <Suspense fallback={null}><SettingsPage /></Suspense>
        </FeatureErrorBoundary>
      } />
      <Route path="/pdf-export" element={
        <FeatureErrorBoundary feature={t("errorBoundary.feature.pdfExport")}>
          <Suspense fallback={null}><PdfExportPage /></Suspense>
        </FeatureErrorBoundary>
      } />
    </Routes>
  );
}

// Bind plugin action seams once App evaluates (keeps heavy service modules out of entry).
bindPluginHostServices();

function App() {
  return (
    <ErrorBoundary>
      <WindowProvider>
        <AppRoutes />
        <ThemedToaster />
      </WindowProvider>
    </ErrorBoundary>
  );
}

export default App;
