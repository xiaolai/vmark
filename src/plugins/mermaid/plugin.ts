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
import type { MermaidPalette } from "./colorPalette";
import type { MermaidThemeVariables } from "./themeConfig";
import { cleanupMermaidContainer, getMonoFontSize } from "./renderDomUtils";
import { MERMAID_V11_RENDERING } from "./constants";
import { ensureSvgSize } from "./ensureSvgSize";

interface MermaidStyling {
  resolveMermaidPalette: typeof import("./colorPalette").resolveMermaidPalette;
  buildExportMermaidConfig: typeof import("./themeConfig").buildExportMermaidConfig;
  buildMermaidRenderOptions: typeof import("./themeConfig").buildMermaidRenderOptions;
  buildMermaidThemeCSS: typeof import("./themeConfig").buildMermaidThemeCSS;
  buildMermaidThemeVariables: typeof import("./themeConfig").buildMermaidThemeVariables;
  detectMermaidFamily: typeof import("./themeConfig").detectMermaidFamily;
  styleMermaidSvg: typeof import("./svgPostProcess").styleMermaidSvg;
}

const EXPORT_FONT_FAMILY = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

// Lazy-loaded mermaid instance and Mochie styling helpers (keeps cold-start small).
let mermaidModule: typeof import("mermaid") | null = null;
let mermaidStyling: MermaidStyling | null = null;
let mermaidLoadPromise: Promise<typeof import("mermaid")> | null = null;

// Track the applied config (token snapshot + font size + family + strict) for re-initialization
let mermaidInitialized = false;
let currentFontSize = 14;
let appliedConfigKey: string | null = null;
/** Change-detection twin of appliedConfigKey for the (lock-free) observer path. */
let observedConfigKey: string | null = null;

async function loadMermaid(): Promise<typeof import("mermaid")> {
  if (mermaidModule && mermaidStyling) return mermaidModule;
  if (mermaidLoadPromise) return mermaidLoadPromise;

  const promise: Promise<typeof import("mermaid")> = Promise.all([
    import("mermaid"),
    import("./colorPalette"),
    import("./themeConfig"),
    import("./svgPostProcess"),
  ]).then(
    ([mod, colorPalette, themeConfig, svgPostProcess]) => {
      mermaidModule = mod;
      mermaidStyling = {
        resolveMermaidPalette: colorPalette.resolveMermaidPalette,
        buildExportMermaidConfig: themeConfig.buildExportMermaidConfig,
        buildMermaidRenderOptions: themeConfig.buildMermaidRenderOptions,
        buildMermaidThemeCSS: themeConfig.buildMermaidThemeCSS,
        buildMermaidThemeVariables: themeConfig.buildMermaidThemeVariables,
        detectMermaidFamily: themeConfig.detectMermaidFamily,
        styleMermaidSvg: svgPostProcess.styleMermaidSvg,
      };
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

function buildInitializeConfig(options: {
  palette: MermaidPalette;
  fontFamily: string;
  fontSize: number;
  strict: boolean;
  themeVariables: MermaidThemeVariables;
  themeCSS: string;
}) {
  const { palette, fontFamily, fontSize, strict, themeVariables, themeCSS } = options;
  return {
    startOnLoad: false,
    theme: "base" as const,
    // "antiscript" preserves author `style`/`classDef` directives while stripping scripts.
    securityLevel: (strict ? "strict" : "antiscript") as "strict" | "antiscript",
    ...(strict ? { htmlLabels: false } : {}),
    ...MERMAID_V11_RENDERING,
    ...mermaidStyling!.buildMermaidRenderOptions(palette, fontSize, strict),
    fontFamily,
    fontSize,
    themeVariables,
    themeCSS,
  };
}

/**
 * Initialize Mermaid with Mochie-aligned theme variables, CSS, and spacing
 * derived from VMark's live design tokens.
 */
function applyMermaidConfig(family = "", strict = false): MermaidPalette {
  const tokens = readDiagramThemeTokens();
  const styling = mermaidStyling!;
  const palette = styling.resolveMermaidPalette(tokens);
  const key = computeConfigKey(family, strict);
  if (!mermaidModule) {
    appliedConfigKey = key;
    observedConfigKey = computeThemeKey();
    return palette;
  }

  mermaidModule.default.initialize(
    buildInitializeConfig({
      palette,
      fontFamily: palette.fontFamily,
      fontSize: currentFontSize,
      strict,
      themeVariables: styling.buildMermaidThemeVariables(tokens, currentFontSize),
      themeCSS: styling.buildMermaidThemeCSS(family, palette, currentFontSize),
    }),
  );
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
    const styling = mermaidStyling!;
    const family = styling.detectMermaidFamily(content);
    const diagramId =
      id ?? `mermaid-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    try {
      const palette =
        strict || appliedConfigKey !== computeConfigKey(family, strict)
          ? applyMermaidConfig(family, strict)
          : styling.resolveMermaidPalette(readDiagramThemeTokens());
      const { svg } = await mermaidModule!.default.render(diagramId, content);
      return ensureSvgSize(styling.styleMermaidSvg(svg, family, palette));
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
    const styling = mermaidStyling!;
    const family = styling.detectMermaidFamily(content);
    const { palette, themeVariables, themeCSS } = styling.buildExportMermaidConfig(
      theme,
      EXPORT_FONT_FAMILY,
      currentFontSize,
      family,
    );
    const diagramId = `export-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    try {
      mermaidModule!.default.initialize(
        buildInitializeConfig({
          palette,
          fontFamily: EXPORT_FONT_FAMILY,
          fontSize: currentFontSize,
          strict: false,
          themeVariables,
          themeCSS,
        }),
      );
      const { svg } = await mermaidModule!.default.render(diagramId, content);
      return ensureSvgSize(styling.styleMermaidSvg(svg, family, palette));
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
