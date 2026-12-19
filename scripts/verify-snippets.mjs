#!/usr/bin/env node
// Exhaustive runnable snippet regression gate for upx.uplang.dev.
// Executes every runnable code snippet across docs, reference, presets, and HomePage hero tabs
// against the browser fallback runner (website/.ssr/lib/upRunner.js), optionally against a
// native upx binary (both JIT and --no-jit), and optionally against a live /api/run endpoint.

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

const EXPECTED_TRAPS = {
  "presets/sandbox-guard": "E_SANDBOX",
  "home/hero#sandbox": "E_SANDBOX",
  "home/hero#budget": "E_STEP_LIMIT",
};

function collectSnippets() {
  const list = [];

  for (const ch of UPX_DOC_CHAPTERS) {
    for (const sec of ch.sections) {
      if (sec.code && sec.runnable) {
        list.push({
          id: `docs/${ch.slug}#${sec.id}`,
          code: sec.code,
          sandbox: sec.defaultSandbox !== false,
          maxSteps: sec.defaultMaxSteps || 50000,
          expectedTrap: sec.expectedTrap || null,
          expectedOutput: sec.output || null,
        });
      }
      if (sec.secondaryCode && sec.secondaryCode.code && sec.secondaryCode.runnable) {
        list.push({
          id: `docs/${ch.slug}#${sec.id}:secondary`,
          code: sec.secondaryCode.code,
          sandbox: sec.secondaryCode.defaultSandbox !== false,
          maxSteps: sec.secondaryCode.defaultMaxSteps || 50000,
          expectedTrap: sec.secondaryCode.expectedTrap || null,
          expectedOutput: sec.secondaryCode.output || null,
        });
      }
    }
  }

  for (const p of UPX_PRESETS) {
    list.push({
      id: `presets/${p.id}`,
      code: p.code,
      sandbox: p.defaultSandbox !== false,
      maxSteps: p.defaultMaxSteps || 50000,
    });
  }

  for (const mod of UPX_REF_MODULES) {
    for (const sym of mod.symbols) {
      if (sym.example && sym.runnable) {
        list.push({
          id: `reference/${mod.slug}#${sym.name}`,
          code: sym.example,
          sandbox: true,
          maxSteps: 50000,
        });
      }
    }
  }

  const homePath = path.join(ROOT, "website", "src", "pages", "HomePage.upx");
  const homeSrc = fs.readFileSync(homePath, "utf8");
  const heroMatch = homeSrc.match(/const HERO_TABS = \[([\s\S]*?)\n\]/);
  if (!heroMatch) {
    throw new Error("Could not parse HERO_TABS from website/src/pages/HomePage.upx");
  }
  const heroTabs = Function(`"use strict"; return [${heroMatch[1]}];`)();
  for (const t of heroTabs) {
    list.push({
      id: `home/hero#${t.id}`,
      code: t.code,
      sandbox: !!t.sandbox,
      maxSteps: t.maxSteps || 50000,
    });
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

const snippets = collectSnippets();
console.log(`[verify-snippets] checking ${snippets.length} runnable snippet(s)...`);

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

  if (!expectedTrap && s.expectedOutput && webRes.ok && webRes.output.trim() !== s.expectedOutput.trim()) {
    errs.push(`browser vs documented output mismatch: ${JSON.stringify(webRes.output.trim())} vs ${JSON.stringify(s.expectedOutput.trim())}`);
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
    if (!expectedTrap && s.expectedOutput && jitRes.ok && jitRes.output !== s.expectedOutput.trim()) {
      errs.push(`native vs documented output mismatch: ${JSON.stringify(jitRes.output)} vs ${JSON.stringify(s.expectedOutput.trim())}`);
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

console.log(`\n[verify-snippets] ALL ${snippets.length} runnable snippet(s) passed.`);
