/**
 * Typewriter mode in WYSIWYG: pressing Enter near the vertical centre moves
 * the caret down one line and the viewport animates monotonically to centre
 * it, without reversal or overshoot (real engine, real layout).
 *
 * The plugin owns its animation in requestAnimationFrame and writes `scrollTop`
 * directly instead of asking the engine for a native smooth scroll. Sampling
 * the real scroll position every frame pins the behaviour the native call
 * could not: positions approach the destination in order and settle once.
 */
import "@/styles/index.css";
import "@/components/Editor/editor.css";
import { describe, it, expect, afterEach } from "vitest";
import { userEvent } from "vitest/browser";
import { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { createTiptapExtensions } from "@/services/assembly/createTiptapExtensions";
import { parseMarkdown } from "@/utils/markdownPipeline";
import { buildTiptapEditorProps } from "@/components/Editor/tiptapEditorHelpers";
import { useUIStore } from "@/stores/uiStore";

const afterPaint = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        channel.port1.close();
        channel.port2.close();
        resolve();
      };
      channel.port2.postMessage(0);
    }),
  );

function makeDoc(): string {
  const lines: string[] = [];
  for (let i = 0; i < 80; i += 1) {
    lines.push(`Paragraph ${i} with some words to fill the line and make layout realistic.`, "");
  }
  return lines.join("\n");
}

describe("typewriter mode on Enter (WebKit)", () => {
  let cleanup: (() => void) | undefined;
  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
  });

  async function mountCenteredEditor() {
    const frame = document.createElement("div");
    frame.className = "typewriter-mode";
    frame.style.cssText = "height:600px;width:900px;display:flex;flex-direction:column";
    const scroller = document.createElement("div");
    scroller.className = "editor-content";
    const container = document.createElement("div");
    container.className = "tiptap-editor";
    scroller.appendChild(container);
    frame.appendChild(scroller);
    document.body.appendChild(frame);

    useUIStore.setState({ typewriterModeEnabled: true });
    const editor = new Editor({
      element: container,
      extensions: createTiptapExtensions(),
      editorProps: buildTiptapEditorProps(1000),
    });
    const doc = parseMarkdown(editor.schema, makeDoc());
    editor.view.dispatch(
      editor.state.tr.replaceWith(0, editor.state.doc.content.size, doc.content).setMeta("preventUpdate", true),
    );
    cleanup = () => {
      editor.destroy();
      frame.remove();
      useUIStore.setState({ typewriterModeEnabled: false });
    };
    editor.view.focus();
    await afterPaint();

    const targetY = () => {
      const rect = scroller.getBoundingClientRect();
      return rect.top + rect.height * 0.4;
    };
    const caretY = () => {
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return NaN;
      return sel.getRangeAt(0).getBoundingClientRect().top;
    };

    // Move the caret past the plugin's initial skip window and scroll near the middle.
    scroller.scrollTop = 1200;
    await afterPaint();
    const blocks = Array.from(editor.view.dom.children) as HTMLElement[];
    const vr = scroller.getBoundingClientRect();
    const chosen =
      blocks.find((block) => {
        const r = block.getBoundingClientRect();
        return r.top <= vr.top + vr.height * 0.5 && r.bottom >= vr.top + vr.height * 0.5;
      }) ?? blocks[10];
    const anchor = editor.view.posAtDOM(chosen, 1) - 1;
    for (let i = 0; i < 5; i += 1) {
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, anchor - 20 + i)));
      await afterPaint();
    }
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, anchor)));
    // Wait for the managed animation to centre the caret (no fixed sleep).
    for (let i = 0; i < 120; i += 1) {
      await afterPaint();
      if (Math.abs(caretY() - targetY()) < 2) break;
    }
    expect(Math.abs(caretY() - targetY()), "precondition: caret centred at 40%").toBeLessThan(6);

    return { editor, scroller, targetY, caretY };
  }

  function trackScrollApis(scroller: HTMLElement) {
    const calls: string[] = [];
    const origTo = scroller.scrollTo.bind(scroller);
    const origBy = scroller.scrollBy.bind(scroller);
    scroller.scrollTo = ((arg: ScrollToOptions | number, y?: number) => {
      calls.push(`scrollTo(${JSON.stringify(arg)})`);
      return typeof arg === "number" ? origTo(arg, y ?? 0) : origTo(arg);
    }) as typeof scroller.scrollTo;
    scroller.scrollBy = ((arg: ScrollToOptions | number, y?: number) => {
      calls.push(`scrollBy(${JSON.stringify(arg)})`);
      return typeof arg === "number" ? origBy(arg, y ?? 0) : origBy(arg);
    }) as typeof scroller.scrollBy;
    return {
      calls,
      restore: () => {
        scroller.scrollTo = origTo;
        scroller.scrollBy = origBy;
      },
    };
  }

  function expectMonotonic(samples: number[], finalValue: number, label: string) {
    for (let i = 0; i < samples.length; i += 1) {
      expect(samples[i], `${label}: sample ${i} overshot`).toBeGreaterThanOrEqual(0);
      expect(samples[i], `${label}: sample ${i} overshot`).toBeLessThanOrEqual(finalValue);
      if (i > 0) {
        expect(samples[i], `${label}: sample ${i} reversed`).toBeGreaterThanOrEqual(samples[i - 1]);
      }
    }
  }

  it("scrolls once, monotonically, and settles the new line near 40%", async () => {
    const { scroller, targetY, caretY } = await mountCenteredEditor();
    const api = trackScrollApis(scroller);
    const scrollBefore = scroller.scrollTop;
    const samples: number[] = [];

    await userEvent.keyboard("{Enter}");
    for (let i = 0; i < 40; i += 1) {
      await afterPaint();
      samples.push(scroller.scrollTop - scrollBefore);
    }
    api.restore();

    const finalDelta = samples.at(-1)!;
    const finalTarget = scrollBefore + finalDelta;
    expect(api.calls, "no native smooth scroll is requested").toEqual([]);
    expect(finalDelta, "Enter moves the viewport down").toBeGreaterThan(0);
    expect(samples.some((d) => d > 0 && d < finalDelta), "animation exposes intermediate positions").toBe(true);
    expectMonotonic(samples, finalDelta, "Enter");
    const stableTail = samples.slice(-5);
    expect(new Set(stableTail).size, "scroll settles").toBe(1);
    expect(Math.abs(caretY() - targetY()), "new active line settles at the 40% target").toBeLessThan(2);
    expect(Math.abs(scroller.scrollTop - finalTarget)).toBeLessThan(1);
  });

  it("stays monotonic when a second Enter arrives mid-animation", async () => {
    const { scroller, targetY, caretY } = await mountCenteredEditor();
    const api = trackScrollApis(scroller);
    const scrollBefore = scroller.scrollTop;
    const samples: number[] = [];

    await userEvent.keyboard("{Enter}");
    await afterPaint();
    samples.push(scroller.scrollTop - scrollBefore);
    await userEvent.keyboard("{Enter}");
    for (let i = 0; i < 40; i += 1) {
      await afterPaint();
      samples.push(scroller.scrollTop - scrollBefore);
    }
    api.restore();

    const finalDelta = samples.at(-1)!;
    expect(finalDelta).toBeGreaterThan(0);
    expect(samples.some((d) => d > 0 && d < finalDelta)).toBe(true);
    expectMonotonic(samples, finalDelta, "double Enter");
    expect(new Set(samples.slice(-5)).size).toBe(1);
    expect(Math.abs(caretY() - targetY()), "active line stays centred").toBeLessThan(2);
  });
});
