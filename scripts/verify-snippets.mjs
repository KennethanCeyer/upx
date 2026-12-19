#!/usr/bin/env node
// Exhaustive 100% zero-skip snippet regression gate for upx & upx.uplang.dev.
// Verifies EVERY .up snippet across:
//   - website/src/data/docs.upx (every .up block MUST have runnable=true + verified output)
//   - website/src/data/reference.upx (every .up example MUST have runnable=true + verified output)
//   - website/src/data/presets.upx
//   - website/src/pages/HomePage.upx (HERO_TABS — every tab MUST have verified output)
//   - website/src/pages/BenchmarksPage.upx (BENCH_SAMPLE_SNIPPET — MUST have verified output)
//   - README.md and all docs/**/*.md fenced ```up blocks
// Executes 100% of collected snippets with zero skips against:
//   1. Browser runner (website/.ssr/lib/upRunner.js)
//   2. Native upx binary — BOTH x86-64 JIT and --no-jit Bytecode VM (when --upx-bin / UPX_BIN is provided)
//   3. Live /api/run endpoint (when --live-api / UPX_LIVE_API is provided)

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");

const args = process.argv.slice(2);
let upxBin = process.env.UPX_BIN || "";
let liveApi = process.env.UPX_LIVE_API || "";

for (let i = 0; i < args.length; i++) {
  if (args[i] === "--upx-bin" && i + 1 < args.length) {
    upxBin = args[++i];
  } else if (args[i] === "--live-api" && i + 1 < args.length) {
    liveApi = args[++i];
  }
}

const ssrDir = path.join(ROOT, "website", ".ssr");
if (!fs.existsSync(path.join(ssrDir, "lib", "upRunner.js"))) {
  console.error("ERROR: website/.ssr/lib/upRunner.js not found. Run `cd website && npm run build` first.");
  process.exit(1);
}

const { runUpInBrowser } = await import(path.join(ssrDir, "lib", "upRunner.js"));
const { UPX_DOC_CHAPTERS } = await import(path.join(ssrDir, "data", "docs.js"));
const { UPX_PRESETS } = await import(path.join(ssrDir, "data", "presets.js"));
const { UPX_REF_MODULES } = await import(path.join(ssrDir, "data", "reference.js"));
const { BENCH_SAMPLE_SNIPPET } = await import(path.join(ssrDir, "pages", "BenchmarksPage.js"));

const EXPECTED_TRAPS = {
  "presets/sandbox-guard": "E_SANDBOX",
  "home/hero#sandbox": "E_SANDBOX",
  "home/hero#budget": "E_STEP_LIMIT",
};

function walkMd(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walkMd(p, out);
    else if (ent.name.endsWith(".md")) out.push(p);
  }
  return out.sort();
}

function lintUpSnippetFormatting(id, code) {
  const errs = [];
  let i = 0;
  const n = code.length;
  let line = 1;
  while (i < n) {
    const ch = code[i];
    if (ch === "#") {
      while (i < n && code[i] !== "\n") i++;
      continue;
    }
    if (ch === "\n") {
      line++;
      i++;
      continue;
    }
    if (ch === '"' || ch === "`") {
      if (code.slice(i, i + 3) === ch + ch + ch) {
        i += 3;
        while (i < n && code.slice(i, i + 3) !== ch + ch + ch) {
          if (code[i] === "\n") line++;
          i++;
        }
        i += 3;
        continue;
      }
      const startLine = line;
      i++;
      while (i < n && code[i] !== ch) {
        if (code[i] === "\\" && i + 1 < n) {
          if (code[i + 1] === "\n") line++;
          i += 2;
          continue;
        }
        if (code[i] === "\n") line++;
        i++;
      }
      if (i >= n) {
        errs.push(`unterminated ${ch} string at line ${startLine}`);
      } else {
        if (line > startLine) {
          errs.push(`literal newline inside single-line ${ch}...${ch} string at line ${startLine}-${line}`);
        }
        i++;
      }
      continue;
    }
    i++;
  }
  const lines = code.split("\n");
  for (let idx = 0; idx < lines.length; idx++) {
    const stripped = lines[idx]
      .replace(/"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\])*'/g, '""')
      .replace(/#.*$/, "");
    if (/\/\//.test(stripped) && !/[\w)\]]\s*\/\/\s*[\w(\[]/.test(stripped)) {
      errs.push(`C/JS '//' comment in up snippet at line ${idx + 1} (use '#'): ${lines[idx].trim()}`);
    }
  }
  return errs;
}

function validateDocsStructure() {
  const slugSet = new Set();
  let errs = 0;
  for (const ch of UPX_DOC_CHAPTERS) {
    if (slugSet.has(ch.slug)) {
      errs++;
      console.error(`STRUCT FAIL duplicate chapter slug: ${ch.slug}`);
    }
    slugSet.add(ch.slug);
  }
  for (const ch of UPX_DOC_CHAPTERS) {
    const rel = ch.related || [];
    if (rel.length < 2) {
      errs++;
      console.error(`STRUCT FAIL docs/${ch.slug}: expected >= 2 related chapters, got ${rel.length}`);
    }
    for (const target of rel) {
      if (!slugSet.has(target)) {
        errs++;
        console.error(`STRUCT FAIL docs/${ch.slug}: broken related slug '${target}'`);
      }
    }
    const secIds = new Set();
    for (const sec of ch.sections || []) {
      if (secIds.has(sec.id)) {
        errs++;
        console.error(`STRUCT FAIL docs/${ch.slug}: duplicate section id '${sec.id}'`);
      }
      secIds.add(sec.id);
    }
  }
  if (errs > 0) {
    console.error(`\n[verify-snippets] ${errs} docs structure issue(s) found.`);
    process.exit(1);
  }
  console.log(`[verify-snippets] ALL ${UPX_DOC_CHAPTERS.length} doc chapter(s) passed structure & Related Guides checks.`);
}

function collectAllSnippets() {
  const list = [];
  let coverageErrors = 0;

  // 1. DocsPage (100% of .up blocks MUST be runnable with verified output — zero skips)
  for (const ch of UPX_DOC_CHAPTERS) {
    for (const sec of ch.sections) {
      if (sec.code && (sec.codeLang || "up").toLowerCase() === "up") {
        const id = `docs/${ch.slug}#${sec.id}`;
        if (!sec.runnable) {
          coverageErrors++;
          console.error(`COVERAGE FAIL ${id}: .up snippet is missing runnable: true`);
        }
        if (!sec.output || !String(sec.output).trim()) {
          coverageErrors++;
          console.error(`COVERAGE FAIL ${id}: .up snippet is missing verified output`);
        }
        list.push({
          id,
          code: sec.code,
          sandbox: sec.defaultSandbox !== false,
          maxSteps: sec.defaultMaxSteps || 50000,
          expectedTrap: sec.expectedTrap || null,
          expectedOutput: sec.output ? String(sec.output).trim() : null,
        });
      }
      if (sec.secondaryCode && sec.secondaryCode.code && (sec.secondaryCode.lang || "up").toLowerCase() === "up") {
        const id = `docs/${ch.slug}#${sec.id}:secondary`;
        if (!sec.secondaryCode.runnable) {
          coverageErrors++;
          console.error(`COVERAGE FAIL ${id}: secondary .up snippet is missing runnable: true`);
        }
        if (!sec.secondaryCode.output || !String(sec.secondaryCode.output).trim()) {
          coverageErrors++;
          console.error(`COVERAGE FAIL ${id}: secondary .up snippet is missing verified output`);
        }
        list.push({
          id,
          code: sec.secondaryCode.code,
          sandbox: sec.secondaryCode.defaultSandbox !== false,
          maxSteps: sec.secondaryCode.defaultMaxSteps || 50000,
          expectedTrap: sec.secondaryCode.expectedTrap || null,
          expectedOutput: sec.secondaryCode.output ? String(sec.secondaryCode.output).trim() : null,
        });
      }
    }
  }

  // 2. Playground presets
  for (const p of UPX_PRESETS) {
    list.push({
      id: `presets/${p.id}`,
      code: p.code,
      sandbox: p.defaultSandbox !== false,
      maxSteps: p.defaultMaxSteps || 50000,
      expectedTrap: null,
      expectedOutput: null,
    });
  }

  // 3. ReferencePage (100% of .up examples MUST be runnable with verified output — zero skips)
  for (const mod of UPX_REF_MODULES) {
    for (const sym of mod.symbols) {
      if (sym.example && (sym.exampleLang || "up").toLowerCase() === "up") {
        const id = `reference/${mod.slug}#${sym.name}`;
        if (!sym.runnable) {
          coverageErrors++;
          console.error(`COVERAGE FAIL ${id}: .up reference example is missing runnable: true`);
        }
        if (!sym.output || !String(sym.output).trim()) {
          coverageErrors++;
          console.error(`COVERAGE FAIL ${id}: .up reference example is missing verified output`);
        }
        list.push({
          id,
          code: sym.example,
          sandbox: sym.defaultSandbox !== false,
          maxSteps: sym.defaultMaxSteps || 50000,
          expectedTrap: sym.expectedTrap || null,
          expectedOutput: sym.output ? String(sym.output).trim() : null,
        });
      }
    }
  }

  // 4. HomePage hero tabs (100% MUST have code + verified output)
  const homePath = path.join(ROOT, "website", "src", "pages", "HomePage.upx");
  const homeSrc = fs.readFileSync(homePath, "utf8");
  const heroMatch = homeSrc.match(/const HERO_TABS = \[([\s\S]*?)\n\]/);
  if (!heroMatch) {
    throw new Error("Could not parse HERO_TABS from website/src/pages/HomePage.upx");
  }
  const heroTabs = Function(`"use strict"; return [${heroMatch[1]}];`)();
  for (const t of heroTabs) {
    const id = `home/hero#${t.id}`;
    if (!t.output || !String(t.output).trim()) {
      coverageErrors++;
      console.error(`COVERAGE FAIL ${id}: HomePage hero tab is missing verified output`);
    }
    list.push({
      id,
      code: t.code,
      sandbox: !!t.sandbox,
      maxSteps: t.maxSteps || 50000,
      expectedTrap: null,
      expectedOutput: t.output ? String(t.output).trim() : null,
    });
  }

  // 5. BenchmarksPage runnable .up snippet (MUST exist with verified output)
  if (!BENCH_SAMPLE_SNIPPET || !BENCH_SAMPLE_SNIPPET.code || !BENCH_SAMPLE_SNIPPET.output) {
    coverageErrors++;
    console.error("COVERAGE FAIL benchmarks/sieve-sample: missing BENCH_SAMPLE_SNIPPET code or verified output");
  } else {
    list.push({
      id: `benchmarks/${BENCH_SAMPLE_SNIPPET.id}`,
      code: BENCH_SAMPLE_SNIPPET.code,
      sandbox: true,
      maxSteps: 50000,
      expectedTrap: null,
      expectedOutput: String(BENCH_SAMPLE_SNIPPET.output).trim(),
    });
  }

  // 6. All fenced ```up blocks across docs/**/*.md and README.md (zero skips)
  const mdFiles = [...walkMd(path.join(ROOT, "docs")), path.join(ROOT, "README.md")].filter((p) => fs.existsSync(p));
  for (const fpath of mdFiles) {
    const rel = path.relative(ROOT, fpath).replace(/\\/g, "/");
    const txt = fs.readFileSync(fpath, "utf8").replace(/\r\n/g, "\n");
    let idx = 0;
    for (const m of txt.matchAll(/```up\n([\s\S]*?)```/g)) {
      idx++;
      list.push({
        id: `md/${rel}#${idx}`,
        code: m[1].trim(),
        sandbox: true,
        maxSteps: 50000,
        expectedTrap: null,
        expectedOutput: null,
      });
    }
  }

  if (coverageErrors > 0) {
    console.error(`\n[verify-snippets] ${coverageErrors} coverage requirement(s) failed (zero skips allowed).`);
    process.exit(1);
  }

  return list;
}

function runNative(binPath, code, { sandbox, maxSteps, noJit }) {
  const tmpFile = path.join(os.tmpdir(), `upx-verify-${process.pid}-${Math.random().toString(36).slice(2)}.up`);
  fs.writeFileSync(tmpFile, code, "utf8");
  const cliArgs = ["run"];
  if (sandbox) cliArgs.push("--sandbox");
  if (maxSteps) cliArgs.push("--max-steps", String(maxSteps));
  if (noJit) cliArgs.push("--no-jit");
  cliArgs.push(tmpFile);
  try {
    const out = execFileSync(binPath, cliArgs, {
      encoding: "utf8",
      timeout: 10000,
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { ok: true, output: out.trim(), error: "" };
  } catch (e) {
    const stderr = String(e.stderr || e.message || "").trim();
    const stdout = String(e.stdout || "").trim();
    return { ok: false, output: stdout, error: stderr };
  } finally {
    try { fs.rmSync(tmpFile, { force: true }); } catch {}
  }
}

async function runLive(apiUrl, code, { maxSteps }) {
  const resp = await fetch(apiUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, maxSteps }),
  });
  const data = await resp.json();
  return {
    ok: !!data.ok,
    output: String(data.output || "").trim(),
    error: String(data.error || "").trim(),
    engine: data.engine || "upx VM",
  };
}

function checkResult(label, snippetId, res, expectedTrap) {
  if (expectedTrap) {
    if (res.ok) {
      return `${label}: expected trap ${expectedTrap}, but succeeded with output=${JSON.stringify(res.output)}`;
    }
    const errText = `${res.error}`;
    const trapOk =
      errText.includes(expectedTrap) ||
      (expectedTrap === "E_STEP_LIMIT" && errText.includes("step budget exceeded"));
    if (!trapOk) {
      return `${label}: expected trap ${expectedTrap}, got error=${JSON.stringify(errText)}`;
    }
    return null;
  }
  if (!res.ok) {
    return `${label}: FAILED with error=${JSON.stringify(res.error)}`;
  }
  if (!res.output || res.output === "(completed with no output)") {
    return `${label}: produced no output`;
  }
  return null;
}

validateDocsStructure();
const snippets = collectAllSnippets();

console.log(`[verify-snippets] static formatting & escaping gate across ${snippets.length} .up snippet(s)...`);
let lintFailures = 0;
for (const s of snippets) {
  const lerrs = lintUpSnippetFormatting(s.id, s.code);
  if (lerrs.length > 0) {
    lintFailures++;
    console.error(`LINT FAIL ${s.id}`);
    for (const e of lerrs) console.error(`  - ${e}`);
  }
}
if (lintFailures > 0) {
  console.error(`\n[verify-snippets] ${lintFailures} snippet(s) failed formatting/escaping lint.`);
  process.exit(1);
}
console.log(`[verify-snippets] ALL ${snippets.length} .up snippet(s) passed formatting & escaping lint.\n`);

console.log(`[verify-snippets] executing 100% of ${snippets.length} .up snippet(s) (0 skipped)...`);

let failures = 0;

for (const s of snippets) {
  const expectedTrap = s.expectedTrap || EXPECTED_TRAPS[s.id] || null;
  const errs = [];

  const webRes = runUpInBrowser(s.code, {
    sandbox: s.sandbox,
    maxSteps: s.maxSteps,
    measureTime: true,
  });
  const webErr = checkResult("browser", s.id, webRes, expectedTrap);
  if (webErr) errs.push(webErr);

  if (!expectedTrap && s.expectedOutput && webRes.ok && webRes.output.trim() !== s.expectedOutput) {
    errs.push(`browser vs documented output mismatch: ${JSON.stringify(webRes.output.trim())} vs ${JSON.stringify(s.expectedOutput)}`);
  }

  let natOut = null;
  if (upxBin) {
    const jitRes = runNative(upxBin, s.code, { sandbox: s.sandbox, maxSteps: s.maxSteps, noJit: false });
    const jitErr = checkResult("native-jit", s.id, jitRes, expectedTrap);
    if (jitErr) errs.push(jitErr);

    const vmRes = runNative(upxBin, s.code, { sandbox: s.sandbox, maxSteps: s.maxSteps, noJit: true });
    const vmErr = checkResult("native-vm", s.id, vmRes, expectedTrap);
    if (vmErr) errs.push(vmErr);

    if (!expectedTrap && jitRes.ok && vmRes.ok && jitRes.output !== vmRes.output) {
      errs.push(`native JIT vs VM output mismatch: ${JSON.stringify(jitRes.output)} vs ${JSON.stringify(vmRes.output)}`);
    }
    if (!expectedTrap && jitRes.ok && webRes.ok && jitRes.output !== webRes.output.trim()) {
      errs.push(`browser vs native output mismatch: ${JSON.stringify(webRes.output.trim())} vs ${JSON.stringify(jitRes.output)}`);
    }
    if (!expectedTrap && s.expectedOutput && jitRes.ok && jitRes.output !== s.expectedOutput) {
      errs.push(`native vs documented output mismatch: ${JSON.stringify(jitRes.output)} vs ${JSON.stringify(s.expectedOutput)}`);
    }
    natOut = jitRes.output;
  }

  if (liveApi) {
    const liveRes = await runLive(liveApi, s.code, { maxSteps: s.maxSteps });
    const liveErr = checkResult("live-api", s.id, liveRes, expectedTrap);
    if (liveErr) errs.push(liveErr);
    if (!expectedTrap && liveRes.ok && webRes.ok && liveRes.output !== webRes.output.trim()) {
      errs.push(`live-api vs browser output mismatch: ${JSON.stringify(liveRes.output)} vs ${JSON.stringify(webRes.output.trim())}`);
    }
  }

  if (errs.length > 0) {
    failures++;
    console.error(`FAIL ${s.id}`);
    for (const e of errs) console.error(`  - ${e}`);
  } else {
    const summary = expectedTrap ? `EXPECTED TRAP (${expectedTrap})` : `OK (${JSON.stringify((natOut ?? webRes.output).trim())})`;
    console.log(`PASS ${s.id}: ${summary}`);
  }
}

if (failures > 0) {
  console.error(`\n[verify-snippets] ${failures} snippet(s) failed.`);
  process.exit(1);
}

console.log(`\n[verify-snippets] ALL ${snippets.length}/${snippets.length} (100%, 0 skipped) .up snippet(s) passed.`);
