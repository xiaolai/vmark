// Self-tests for the pre-push delta gate. This gate exists so a batch of
// check:all-only failures is found in one parallel pass instead of one per
// 15-minute run — so its OWN correctness (a complete derivation, and truly
// collecting every failure) must be pinned, or it becomes the silent gate it
// exists to prevent.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { invokedScripts } from "./lib/packageScripts.mjs";
import { spawnSync } from "node:child_process";
import {
  individualGates,
  computePlan,
  computeStaticPlan,
  parseArgs,
  discoverRuntimeFileTests,
  runAll,
  summarize,
  CI_GROUPS,
  FAST_STEPS,
  UNIT_GATES,
} from "./check-predelta.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const scripts = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).scripts;

describe("derivation — the delta is complete and cannot drift", () => {
  it("individualGates is EVERY check:static leaf", () => {
    const expected = invokedScripts(scripts, "check:static").filter(
      (g) => !CI_GROUPS.includes(g),
    );
    expect(individualGates(scripts)).toEqual(expected);
    // Sanity: the gates that bit us in this very change are in the set.
    for (const g of ["lint:bespoke-buttons", "lint:knip-baseline", "lint:file-size", "test:gates"]) {
      expect(individualGates(scripts)).toContain(g);
    }
  });

  it("runs `lint`, because it is the FIRST thing check:all does", () => {
    // The hole this closes, observed 2026-08-21: predelta reported all 38 gates
    // green, and the confirming `check:all` then died ~40 seconds in on five
    // eslint errors — one full cycle spent discovering what a cached,
    // seconds-long gate already knew. `lint` was excluded on the reasoning
    // that check:fast covers it, which is true only if you happen to have run
    // check:fast since your last edit. A pre-push gate cannot assume that.
    //
    // Cost of including it: eslint here is `--cache`d, and predelta runs its
    // gates in parallel, so it disappears behind the multi-minute ones.
    const { gates } = computePlan(scripts, []);
    expect(gates.some((g) => g.name === "lint")).toBe(true);
  });

  it("leaves NOTHING that can fail check:static before its slow phase", () => {
    // The property, stated once: if predelta is green, `check:all` cannot die
    // in a gate predelta could have run. `test:coverage` is the deliberate,
    // loudly-announced exception.
    const { gates } = computePlan(scripts, []);
    const run = new Set([...gates.map((g) => g.name), ...UNIT_GATES.flatMap((u) => invokedScripts(scripts, u))]);
    const staticLeaves = invokedScripts(scripts, "check:static").filter((g) => !CI_GROUPS.includes(g));
    expect(staticLeaves.filter((g) => !run.has(g))).toEqual([]);
  });

  it("covers every check:all gate except what check:fast runs and the bulk app suite", () => {
    const plan = computePlan(scripts, []);
    const covered = new Set([
      ...plan.gates.map((g) => g.name),
      // check:servers / check:build are run as UNITS, covering their leaves.
      ...UNIT_GATES.flatMap((u) => invokedScripts(scripts, u)),
      ...UNIT_GATES,
    ]);
    const fastCovers = new Set([...FAST_STEPS, ...FAST_STEPS.flatMap((s) => invokedScripts(scripts, s))]);
    const checkAllGates = invokedScripts(scripts, "check:all").filter((g) => !CI_GROUPS.includes(g));

    const missed = checkAllGates.filter(
      (g) => !covered.has(g) && !fastCovers.has(g) && g !== "test:coverage",
    );
    // Anything in check:all that predelta neither runs nor delegates to a unit,
    // that check:fast also doesn't run, and that isn't the deliberately-skipped
    // full suite, is a HOLE — the class this gate exists to close.
    expect(missed, `delta gates predelta would miss: ${missed.join(", ")}`).toEqual([]);
  });

  it("deliberately skips only the full app suite and the changed-tests run", () => {
    const { skipped, gates } = computePlan(scripts, []);
    expect(skipped.join(" ")).toContain("test:coverage");
    const names = gates.flatMap((g) => g.argv);
    // `test:changed` is a SUBSET of the test:coverage suite predelta already
    // announces it is skipping, so running it would buy nothing.
    expect(names).not.toContain("test:changed");
  });

  it("covers typecheck through check:build, rather than as its own gate", () => {
    // `check:build` -> `build` -> `typecheck`, so a type error surfaces as a
    // check:build failure. Stated because the reverse is easy to assume: a
    // reader who sees no `typecheck` gate concludes predelta cannot catch one.
    expect(invokedScripts(scripts, "check:build")).toContain("typecheck");
    const { gates } = computePlan(scripts, []);
    expect(gates.some((g) => g.name === "check:build")).toBe(true);
  });

  it("runs check:servers and check:build as units (their build ordering is real)", () => {
    const { gates } = computePlan(scripts, []);
    const names = gates.map((g) => g.name);
    expect(names).toContain("check:servers");
    expect(names).toContain("check:build");
  });

  it("adds the runtime-file test gate only when there are files to run", () => {
    expect(computePlan(scripts, []).gates.some((g) => g.name === "runtime-file app tests")).toBe(false);
    const withTests = computePlan(scripts, ["src/x.test.ts"]);
    const gate = withTests.gates.find((g) => g.name === "runtime-file app tests");
    expect(gate?.argv).toEqual(["pnpm", "exec", "vitest", "run", "src/x.test.ts"]);
  });
});

describe("gate commands are shell-safe", () => {
  it("every gate is an execFile argv array, never a shell string", () => {
    for (const g of computePlan(scripts, ["src/a.test.ts"]).gates) {
      expect(Array.isArray(g.argv)).toBe(true);
      expect(g.argv[0]).toBe("pnpm");
    }
  });
});

describe("runtime-file test discovery — catches the corpus class, drops other tiers", () => {
  it("selects a file that reads files; skips one that does not", () => {
    const picked = discoverRuntimeFileTests([
      { path: "src/a.test.ts", readsFiles: true },
      { path: "src/b.test.ts", readsFiles: false },
    ]);
    expect(picked).toEqual(["src/a.test.ts"]);
  });

  it("excludes the soak and webkit tiers even when they read files", () => {
    const picked = discoverRuntimeFileTests([
      { path: "src/x.soak.test.ts", readsFiles: true },
      { path: "src/y.webkit.test.ts", readsFiles: true },
      { path: "src/z.test.ts", readsFiles: true },
    ]);
    expect(picked).toEqual(["src/z.test.ts"]);
  });

  it("the corpus round-trip test reads files directly, so it IS discoverable (regression pin)", () => {
    // This is the exact test that failed check:all when release-smoke.yml was
    // added but check:fast passed — it enumerates .github/workflows at runtime.
    const body = readFileSync(
      join(ROOT, "src/lib/ghaWorkflow/save/__tests__/corpusRoundtrip.test.ts"),
      "utf8",
    );
    expect(/\breadFileSync\b|\breaddirSync\b/.test(body)).toBe(true);
  });
});

describe("collect-all — a failure never short-circuits the rest", () => {
  it("runs every gate even when some fail, and reports each failure", async () => {
    // A fake spawn: gates named 'fail-*' exit 1, others exit 0.
    const fakeSpawn = (_cmd, args) => {
      const name = args.join(" ");
      const handlers = {};
      const child = {
        stdout: { on: (ev, fn) => (handlers[`o${ev}`] = fn) },
        stderr: { on: (ev, fn) => (handlers[`e${ev}`] = fn) },
        on: (ev, fn) => (handlers[ev] = fn),
      };
      queueMicrotask(() => {
        handlers.oclose?.(); // no-op if not registered
        handlers["odata"]?.(Buffer.from(`ran ${name}`));
        handlers.close?.(name.includes("fail") ? 1 : 0);
      });
      return child;
    };
    const gates = [
      { name: "ok-1", argv: ["pnpm", "ok-1"] },
      { name: "fail-a", argv: ["pnpm", "fail-a"] },
      { name: "ok-2", argv: ["pnpm", "ok-2"] },
      { name: "fail-b", argv: ["pnpm", "fail-b"] },
    ];
    const results = await runAll(gates, { spawnFn: fakeSpawn, concurrency: 2 });
    expect(results).toHaveLength(4); // ALL ran — nothing short-circuited
    const { failed, failures } = summarize(results);
    expect(failed).toBe(2);
    expect(failures.map((f) => f.name).sort()).toEqual(["fail-a", "fail-b"]);
  });
});

describe("this gate is a pre-push helper, not a CI gate", () => {
  it("is wired as an npm script", () => {
    expect(scripts["check:predelta"]).toContain("check-predelta.mjs");
  });

  it("is NOT part of check:all — it must never become a circular CI gate", () => {
    expect(invokedScripts(scripts, "check:all")).not.toContain("check:predelta");
  });
});

describe("--static-only — CI's fe-static, the check:static leaves in parallel", () => {
  it("runs EXACTLY the check:static leaves, each as its own `pnpm <leaf>`", () => {
    // `check:static` is a serial `&&` chain that stops at the first failure;
    // this mode must run the same set, no more and no fewer, or fe-static
    // would pass on a tree `pnpm check:static` rejects.
    const leaves = invokedScripts(scripts, "check:static");
    const { gates } = computeStaticPlan(scripts);
    expect(gates.map((g) => g.name)).toEqual(leaves);
    expect(gates.map((g) => g.argv)).toEqual(leaves.map((leaf) => ["pnpm", leaf]));
  });

  it("no check:static step is itself a composition, so running steps in parallel cannot reorder one", () => {
    // A composite step (`pnpm a && pnpm b`) carries an internal order, as
    // check:build does (build before size). invokedScripts lists the
    // composite AND its leaves, so parallel mode would run the leaves twice
    // and out of order. Nothing in check:static is composite today; this
    // keeps it that way, or forces the composite to become a UNIT here.
    const composite = invokedScripts(scripts, "check:static").filter(
      (step) => invokedScripts(scripts, step).length > 0,
    );
    expect(composite).toEqual([]);
  });

  it("runs none of what the other fe-* jobs own, and says so", () => {
    const { gates, skipped } = computeStaticPlan(scripts);
    const names = gates.map((g) => g.name);
    for (const unit of UNIT_GATES) expect(names).not.toContain(unit);
    expect(names).not.toContain("runtime-file app tests");
    expect(gates.flatMap((g) => g.argv)).not.toContain("vitest");
    const announced = skipped.join(" ");
    for (const owned of [...UNIT_GATES, "test:coverage", "runtime-file app tests"]) {
      expect(announced).toContain(owned);
    }
  });

  it("is wired as check:static:parallel, outside check:all and check:static", () => {
    expect(scripts["check:static:parallel"]).toBe("node scripts/check-predelta.mjs --static-only");
    expect(invokedScripts(scripts, "check:all")).not.toContain("check:static:parallel");
    expect(invokedScripts(scripts, "check:static")).not.toContain("check:static:parallel");
  });
});

describe("parseArgs — a mistyped flag fails, it never silently changes what runs", () => {
  it("defaults to the full predelta plan with automatic concurrency", () => {
    expect(parseArgs([])).toEqual({ staticOnly: false, concurrency: undefined });
  });

  it("reads --static-only and both --concurrency spellings", () => {
    expect(parseArgs(["--static-only"])).toEqual({ staticOnly: true, concurrency: undefined });
    expect(parseArgs(["--concurrency", "3"]).concurrency).toBe(3);
    expect(parseArgs(["--static-only", "--concurrency=2"])).toEqual({ staticOnly: true, concurrency: 2 });
  });

  it.each([["0"], ["-1"], ["1.5"], ["abc"], [""], ["2x"]])("refuses --concurrency %j", (value) => {
    expect(() => parseArgs(["--concurrency", value])).toThrow(/--concurrency/);
    expect(() => parseArgs([`--concurrency=${value}`])).toThrow(/--concurrency/);
  });

  it("refuses --concurrency with no value", () => {
    expect(() => parseArgs(["--concurrency"])).toThrow(/--concurrency/);
    expect(() => parseArgs(["--concurrency", "--static-only"])).toThrow(/--concurrency/);
  });

  it("refuses an unknown argument instead of ignoring it", () => {
    // `--static` for `--static-only` would otherwise run the FULL predelta in
    // CI: the build, the servers and the runtime tests, all green-looking.
    expect(() => parseArgs(["--static"])).toThrow(/--static/);
    expect(() => parseArgs(["static-only"])).toThrow(/static-only/);
  });

  it("the CLI exits non-zero on a bad argument, before running any gate", () => {
    const script = join(ROOT, "scripts/check-predelta.mjs");
    const r = spawnSync(process.execPath, [script, "--concurrency", "0"], { encoding: "utf8" });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("--concurrency");
    expect(r.stderr).not.toContain("delta gate");
  });
});
