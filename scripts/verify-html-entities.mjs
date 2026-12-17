#!/usr/bin/env node
// Build-time HTML entity audit & guard for upx.uplang.dev.
// Verifies:
//   1. Zero raw HTML entities (&amp;, &lt;, &gt;, &quot;, &apos;, &nbsp;, numeric refs)
//      inside JSX text in website/src/**/*.upx.
//   2. Zero double-escaped entities (&amp;amp;, &amp;lt;, &amp;gt;, &amp;quot;, &amp;nbsp;, &amp;#...)
//      in any built HTML file under website/dist/**/*.html.
//   3. Zero literal leaked HTML entities in built JS UI text strings under website/dist/assets/*.js.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = path.join(rootDir, "website", "src");
const distDir = path.join(rootDir, "website", "dist");

const ENTITY_RE = /&(amp|lt|gt|quot|apos|nbsp|mdash|ndash|hellip|copy|reg|trade|#[0-9]+|#x[0-9a-fA-F]+);/g;
const DOUBLE_ESCAPED_RE = /&amp;(amp|lt|gt|quot|apos|nbsp|mdash|ndash|#[0-9]+|#x[0-9a-fA-F]+);/g;

function walk(dir, ext, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(full, ext, out);
    else if (ent.name.endsWith(ext)) out.push(full);
  }
  return out;
}

const violations = [];

// 1. Audit website/src/**/*.upx for raw HTML entities in source/JSX
const upxFiles = walk(srcDir, ".upx");
for (const file of upxFiles) {
  const rel = path.relative(rootDir, file);
  const lines = fs.readFileSync(file, "utf8").split("\n");
  lines.forEach((line, idx) => {
    // Allow explicit HTML escaper functions if any exist in lib helpers
    if (line.includes(".replaceAll(") || line.includes(".replace(")) return;
    let m;
    ENTITY_RE.lastIndex = 0;
    while ((m = ENTITY_RE.exec(line)) !== null) {
      violations.push(`${rel}:${idx + 1}: raw HTML entity "${m[0]}" in source`);
    }
  });
}

// 2. Audit built HTML files in website/dist/**/*.html
if (!fs.existsSync(distDir)) {
  console.error("[verify-html-entities] FAIL: website/dist/ does not exist; run website build first.");
  process.exit(1);
}

const htmlFiles = walk(distDir, ".html");
if (htmlFiles.length === 0) {
  console.error("[verify-html-entities] FAIL: no .html files found in website/dist/");
  process.exit(1);
}

for (const file of htmlFiles) {
  const rel = path.relative(rootDir, file);
  const html = fs.readFileSync(file, "utf8");
  let m;
  DOUBLE_ESCAPED_RE.lastIndex = 0;
  while ((m = DOUBLE_ESCAPED_RE.exec(html)) !== null) {
    const start = Math.max(0, m.index - 30);
    const end = Math.min(html.length, m.index + m[0].length + 30);
    const snippet = html.slice(start, end).replace(/\s+/g, " ");
    violations.push(`${rel}: double-escaped HTML entity "${m[0]}" near "...${snippet}..."`);
  }
}

// 3. Audit built JS bundles in website/dist/assets/*.js for leaked literal entities in rendered strings
const jsFiles = walk(path.join(distDir, "assets"), ".js");
// Match JSX children string literals like children:"Run, Check &amp; Sandbox" or ,"Run, Check &amp; Sandbox"
const JS_STR_RE = /"([^"\\]*(?:\\.[^"\\]*)*)"/g;
const ALLOWED_ESCAPER_CONTEXT = /replaceAll|replace\(|escapeHtml|escapeXml|&amp;":"&|"&":"&amp;"|"<":"&lt;"|">":"&gt;"|'"':"&quot;"|"'":"&#/;
for (const file of jsFiles) {
  const rel = path.relative(rootDir, file);
  const js = fs.readFileSync(file, "utf8");
  let m;
  JS_STR_RE.lastIndex = 0;
  while ((m = JS_STR_RE.exec(js)) !== null) {
    const val = m[1];
    if (!val.includes("&")) continue;
    ENTITY_RE.lastIndex = 0;
    const ent = ENTITY_RE.exec(val);
    if (!ent) continue;
    // Skip tiny standalone entity constants used by HTML/XML escapers (e.g. "&amp;", "&lt;", "&gt;", "&quot;", "&#39;")
    if (/^&(amp|lt|gt|quot|apos|nbsp|#[0-9]+|#x[0-9a-fA-F]+);$/.test(val)) continue;
    // Skip known escaper/regex/DOM-parser snippets in vendor code (React/wrapup/termrec)
    const ctxStart = Math.max(0, m.index - 80);
    const ctxEnd = Math.min(js.length, m.index + m[0].length + 80);
    const ctx = js.slice(ctxStart, ctxEnd);
    if (ALLOWED_ESCAPER_CONTEXT.test(ctx)) continue;
    // Skip SVG/XML data URIs or HTML markup templates that intentionally serialize XML attributes
    if (val.includes("<svg") || val.includes("xmlns=") || val.includes("data:image/svg")) continue;
    // Skip URLs with query strings? Wait: URLs should NOT have &amp; in JS strings!
    violations.push(`${rel}: literal HTML entity "${ent[0]}" in JS string "${val.slice(0, 80)}"`);
  }
}

if (violations.length > 0) {
  console.error(`[verify-html-entities] FAIL: ${violations.length} violation(s) found:`);
  for (const v of violations) {
    console.error(`  - ${v}`);
  }
  process.exit(1);
}

console.log(
  `[verify-html-entities] PASS: ${upxFiles.length} .upx source file(s), ${htmlFiles.length} built .html file(s), and ${jsFiles.length} JS bundle(s) verified with 0 entity violations.`
);
