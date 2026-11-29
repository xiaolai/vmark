// WI-NB2.2 — the injected gate-signals script: title/text/url extraction and the
// attribute tier of the widget/password checks. jsdom has no layout, so the
// rendered-size checks self-disable here (attribute tier) and are exercised in
// gateScript.webkit.test.ts against real WebKit.
import { describe, it, expect, afterEach } from "vitest";
import { buildGateSignalsScript } from "./gateScript";
import type { GateSignals } from "../gates";

function exec(doc: Document): GateSignals {
  const fn = new Function("document", "location", buildGateSignalsScript());
  return JSON.parse(fn(doc, { href: "https://x.example.com/p" }) as string) as GateSignals;
}

/**
 * Build the fixture in the LIVE document. The script calls the global
 * `getComputedStyle`, and jsdom 31 returns "" for an element owned by a
 * DOMParser document (no defaultView). In the app the script runs against the
 * live page document, so the fixture must be one too for the computed-style
 * tier to be exercised.
 */
function parse(html: string, title = ""): Document {
  document.body.innerHTML = html;
  document.title = title;
  return document;
}

afterEach(() => {
  document.body.innerHTML = "";
  document.title = "";
});

describe("buildGateSignalsScript", () => {
  it("extracts title, url, and the head of the visible text", () => {
    const s = exec(parse(`<main><h1>Welcome</h1><p>Some content here.</p></main>`, "Site — Home"));
    expect(s.title).toBe("Site — Home");
    expect(s.url).toContain("x.example.com");
    expect(s.textHead).toContain("Welcome");
    expect(s.textHead).toContain("Some content here.");
  });

  it("caps textHead at 4000 chars", () => {
    const s = exec(parse(`<p>${"x".repeat(9000)}</p>`));
    expect(s.textHead.length).toBeLessThanOrEqual(4000);
  });

  it("reports a password field (attribute tier: present and not attribute-hidden)", () => {
    const s = exec(parse(`<form><input type="password"></form>`));
    expect(s.passwordField).toBe(true);
  });

  it("does not report an attribute-hidden password field", () => {
    const s = exec(parse(`<div hidden><input type="password"></div>`));
    expect(s.passwordField).toBe(false);
  });

  it("does not report a challenge widget for a bare, unstyled iframe in jsdom (no layout = no size proof either way; attribute tier accepts it only if not hidden)", () => {
    const s = exec(parse(`<div hidden><iframe src="https://www.google.com/recaptcha/api2/anchor"></iframe></div>`));
    expect(s.challengeWidget).toBe(false);
  });

  it("reports a non-hidden challenge frame at the attribute tier", () => {
    const s = exec(parse(`<iframe src="https://challenges.cloudflare.com/turnstile/v0/x" title="challenge"></iframe>`));
    expect(s.challengeWidget).toBe(true);
  });

  it("never throws on a bare document", () => {
    const s = exec(parse(``));
    expect(s).toMatchObject({ challengeWidget: false, passwordField: false });
  });
});

// S-05: the probe used `document.querySelectorAll`, which never enters a shadow
// root, so a login form or challenge widget rendered by a web component was
// invisible to gate detection. It now walks the composed tree.
describe("rendered visibility inside the gate script (#114)", () => {
  it("is self-contained: the script ships without the agent library", () => {
    expect(buildGateSignalsScript()).not.toContain("__vmarkRendered");
  });
  it("a shadow HOST with opacity:0 hides the password field inside its shadow tree (composed walk)", () => {
    const doc = parse(`<div id="host" style="opacity:0"></div>`);
    doc.getElementById("host")!.attachShadow({ mode: "open" }).innerHTML = `<input type="password">`;
    expect(exec(doc).passwordField).toBe(false);
    const shown = parse(`<div id="host"></div>`);
    shown.getElementById("host")!.attachShadow({ mode: "open" }).innerHTML = `<input type="password">`;
    expect(exec(shown).passwordField).toBe(true);
  });
  it("does not report a password field hidden by computed style", () => {
    expect(exec(parse(`<input type="password" style="visibility:hidden">`)).passwordField).toBe(false);
    expect(exec(parse(`<div style="display:none"><input type="password"></div>`)).passwordField).toBe(false);
    expect(exec(parse(`<div style="opacity:0"><input type="password"></div>`)).passwordField).toBe(false);
  });
});

describe("gate signals through open shadow roots (S-05)", () => {
  function execLive(): GateSignals {
    const fn = new Function("document", "location", buildGateSignalsScript());
    return JSON.parse(fn(document, { href: "https://x.example.com/p" }) as string) as GateSignals;
  }

  it("sees a password field inside an open shadow root", () => {
    document.body.innerHTML = `<div id="host"></div>`;
    document.getElementById("host")!.attachShadow({ mode: "open" }).innerHTML = `<form><input type="password"></form>`;
    expect(execLive().passwordField).toBe(true);
  });

  it("sees a challenge frame inside an open shadow root, unless its host is hidden", () => {
    document.body.innerHTML = `<div id="host"></div>`;
    const host = document.getElementById("host")!;
    host.attachShadow({ mode: "open" }).innerHTML =
      `<iframe src="https://challenges.cloudflare.com/turnstile/v0/x" title="challenge"></iframe>`;
    expect(execLive().challengeWidget).toBe(true);
    host.setAttribute("hidden", "");
    expect(execLive().challengeWidget).toBe(false);
  });
});
