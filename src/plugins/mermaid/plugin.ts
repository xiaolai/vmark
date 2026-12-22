/**
 * Mermaid Plugin
 *
 * Adds mermaid diagram support to the editor.
 * Renders ```mermaid code blocks as diagrams.
 * Lazy-loads mermaid library (~2MB) only when first diagram is rendered.
 *
 * @module plugins/mermaid/plugin
 */

import "./mermaid.css";
import { diagramWarn } from "@/utils/debug";
import {
  readDiagramThemeTokens,
  serializeDiagramThemeTokens,
} from "@/plugins/shared/diagramThemeTokens";
import { resolveMermaidPalette, type MermaidPalette } from "./colorPalette";
import {
  buildExportMermaidConfig,
  buildMermaidRenderOptions,
  buildMermaidThemeCSS,
  buildMermaidThemeVariables,
  detectMermaidFamily,
} from "./themeConfig";
import { cleanupMermaidContainer, getMonoFontSize } from "./renderDomUtils";
import { MERMAID_V11_RENDERING } from "./constants";
import { styleMermaidSvg } from "./svgPostProcess";
import { ensureSvgSize } from "./ensureSvgSize";

const EXPORT_FONT_FAMILY = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

// Lazy-loaded mermaid instance
let mermaidModule: typeof import("mermaid") | null = null;
let mermaidLoadPromise: Promise<typeof import("mermaid")> | null = null;

// Track the applied config (token snapshot + font size + family + strict) for re-initialization
let mermaidInitialized = false;
let currentFontSize = 14;
let appliedConfigKey: string | null = null;
/** Change-detection twin of appliedConfigKey for the (lock-free) observer path. */
let observedConfigKey: string | null = null;

async function loadMermaid(): Promise<typeof import("mermaid")> {
  if (mermaidModule) return mermaidModule;
  if (mermaidLoadPromise) return mermaidLoadPromise;

  const promise: Promise<typeof import("mermaid")> = import("mermaid").then(
    (mod) => {
      mermaidModule = mod;
      return mod;
    },
    (error) => {
      if (mermaidLoadPromise === promise) mermaidLoadPromise = null;
      throw error;
    },
  );
  mermaidLoadPromise = promise;
  return mermaidLoadPromise;
}

/**
 * Serializes renders that depend on Mermaid's global config
 * (`mermaid.initialize` mutates shared library state).
 */
let renderLock: Promise<unknown> = Promise.resolve();

function withRenderLock<T>(task: () => Promise<T>): Promise<T> {
  const run = renderLock.then(task, task);
  renderLock = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function computeThemeKey(): string {
  return `${serializeDiagramThemeTokens(readDiagramThemeTokens())}|${currentFontSize}`;
}

function computeConfigKey(family: string, strict: boolean): string {
  return `${computeThemeKey()}|${family}|${strict ? "strict" : "normal"}`;
}

/**
 * Initialize Mermaid with Mochie-aligned theme variables, CSS, and spacing
 * derived from VMark's live design tokens.
 */
function applyMermaidConfig(family = "", strict = false): MermaidPalette {
  const tokens = readDiagramThemeTokens();
  const palette = resolveMermaidPalette(tokens);
  const key = computeConfigKey(family, strict);
  if (!mermaidModule) {
    appliedConfigKey = key;
    observedConfigKey = computeThemeKey();
    return palette;
  }

  const themeVariables = buildMermaidThemeVariables(tokens, currentFontSize);
  const themeCSS = buildMermaidThemeCSS(family, palette, currentFontSize);
  const renderOptions = buildMermaidRenderOptions(palette, currentFontSize, strict);

  mermaidModule.default.initialize({
    startOnLoad: false,
    theme: "base",
    // "antiscript" preserves author `style`/`classDef` directives while stripping scripts.
    securityLevel: strict ? "strict" : "antiscript",
    ...(strict ? { htmlLabels: false } : {}),
    ...MERMAID_V11_RENDERING,
    ...renderOptions,
    fontFamily: palette.fontFamily,
    fontSize: currentFontSize,
    themeVariables,
    themeCSS,
  });
  appliedConfigKey = key;
  observedConfigKey = computeThemeKey();
  return palette;
}

/** Pure change detection; does not touch Mermaid global state outside the lock. */
export async function updateMermaidTheme(): Promise<boolean> {
  const key = computeThemeKey();
  if (key === observedConfigKey) return false;
  observedConfigKey = key;
  return true;
}

/** Record font size change; next locked render applies it. */
export function updateMermaidFontSize(): boolean {
  const newFontSize = getMonoFontSize();
  if (Math.abs(newFontSize - currentFontSize) > 0.1) {
    currentFontSize = newFontSize;
    return true;
  }
  return false;
}

async function initMermaid(): Promise<void> {
  await loadMermaid();
  if (mermaidInitialized) return;
  currentFontSize = getMonoFontSize();
  mermaidInitialized = true;
}

/** Render mermaid diagram content to styled SVG HTML, or null on failure. */
export async function renderMermaid(
  content: string,
  id?: string,
  strict = false,
): Promise<string | null> {
  try {
    await initMermaid();
  } catch (error) {
    diagramWarn("Failed to initialize mermaid:", error);
    return null;
  }

  return withRenderLock(async () => {
    currentFontSize = getMonoFontSize();
    const family = detectMermaidFamily(content);
    const diagramId =
      id ?? `mermaid-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    try {
      const palette =
        strict || appliedConfigKey !== computeConfigKey(family, strict)
          ? applyMermaidConfig(family, strict)
          : resolveMermaidPalette(readDiagramThemeTokens());
      const { svg } = await mermaidModule!.default.render(diagramId, content);
      return ensureSvgSize(styleMermaidSvg(svg, family, palette));
    } catch (error) {
      diagramWarn("Failed to render diagram:", error);
      return null;
    } finally {
      if (strict) appliedConfigKey = null;
      cleanupMermaidContainer(diagramId);
    }
  });
}

/**
 * Render mermaid diagram with a fixed light/dark theme for PNG export.
 * Restores the live token-driven config afterward even if export throws.
 */
export async function renderMermaidForExport(
  content: string,
  theme: "light" | "dark",
): Promise<string | null> {
  try {
    await initMermaid();
  } catch (error) {
    diagramWarn("Failed to initialize mermaid:", error);
    return null;
  }

  return withRenderLock(async () => {
    const family = detectMermaidFamily(content);
    const exportTheme = theme === "dark" ? "dark" : "default";
    const { palette, themeVariables, themeCSS } = buildExportMermaidConfig(
      theme,
      EXPORT_FONT_FAMILY,
      currentFontSize,
      family,
    );
    const renderOptions = buildMermaidRenderOptions(palette, currentFontSize, false);
    const diagramId = `export-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    try {
      mermaidModule!.default.initialize({
        startOnLoad: false,
        theme: exportTheme,
        securityLevel: "antiscript",
        ...MERMAID_V11_RENDERING,
        ...renderOptions,
        fontFamily: EXPORT_FONT_FAMILY,
        fontSize: currentFontSize,
        themeVariables,
        themeCSS,
      });
      const { svg } = await mermaidModule!.default.render(diagramId, content);
      return ensureSvgSize(styleMermaidSvg(svg, family, palette));
    } catch (error) {
      diagramWarn("Failed to render export diagram:", error);
      return null;
    } finally {
      cleanupMermaidContainer(diagramId);
      try {
        applyMermaidConfig(family, false);
      } catch (error) {
        diagramWarn("Failed to restore mermaid config after export:", error);
      }
    }
  });
}

/** Synchronous check if content looks like valid mermaid syntax. */
export function isMermaidSyntax(content: string): boolean {
  const trimmed = content.trim();
  const diagramTypes = [
    "graph",
    "flowchart",
    "sequenceDiagram",
    "classDiagram",
    "stateDiagram",
    "erDiagram",
    "gantt",
    "pie",
    "gitGraph",
    "mindmap",
    "timeline",
    "quadrantChart",
    "xychart",
    "block-beta",
    "packet-beta",
    "kanban",
    "architecture-beta",
  ];

  return diagramTypes.some(
    (type) => trimmed.startsWith(type) || trimmed.startsWith("%%{"),
  );
}
