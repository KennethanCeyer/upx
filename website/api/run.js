import { execFile, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";

const MAX_CODE_BYTES = 16384;
const MAX_BODY_BYTES = 32768;
const MIN_STEPS = 100;
const MAX_STEPS = 200000;
const DEFAULT_STEPS = 50000;
const EXEC_TIMEOUT_MS = 2500;
const EXEC_MAX_BUFFER = 64 * 1024;
const TMP_VM_BIN = "/tmp/upx-0.2.15";
const VM_RELEASE_URL =
  "https://github.com/KennethanCeyer/upx/releases/download/v0.2.15/upx-v0.2.15-linux-x86_64.tar.gz";

let downloadInFlight = null;

function setCommonHeaders(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "no-store");
}

function sendJson(res, statusCode, payload) {
  setCommonHeaders(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.statusCode = statusCode;
  res.end(JSON.stringify(payload));
}

function isExecutable(filePath) {
  if (!filePath) return false;
  try {
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function resolveUpxVmBinary() {
  const candidates = [
    process.env.UPX_VM_BIN,
    path.join(os.homedir(), ".local/bin/upx"),
    TMP_VM_BIN,
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (isExecutable(candidate)) return candidate;
  }

  if (!downloadInFlight) {
    downloadInFlight = (async () => {
      const tmpArchive = `${TMP_VM_BIN}.${process.pid}.tar.gz`;
      const tmpDir = `${TMP_VM_BIN}.${process.pid}.dir`;
      try {
        const resp = await fetch(VM_RELEASE_URL, { redirect: "follow" });
        if (!resp.ok) {
          throw new Error(
            `Failed to download upx VM archive (${resp.status} ${resp.statusText})`
          );
        }
        const buf = Buffer.from(await resp.arrayBuffer());
        fs.writeFileSync(tmpArchive, buf);
        fs.mkdirSync(tmpDir, { recursive: true });
        execFileSync("tar", ["-xzf", tmpArchive, "-C", tmpDir]);
        const extracted = path.join(tmpDir, "upx-v0.2.15-linux-x86_64", "bin", "upx");
        const directBin = path.join(tmpDir, "bin", "upx");
        const srcBin = fs.existsSync(extracted) ? extracted : directBin;
        fs.chmodSync(srcBin, 0o755);
        fs.renameSync(srcBin, TMP_VM_BIN);
        return TMP_VM_BIN;
      } catch (err) {
        throw err;
      } finally {
        try {
          fs.rmSync(tmpArchive, { force: true });
          fs.rmSync(tmpDir, { recursive: true, force: true });
        } catch {}
        downloadInFlight = null;
      }
    })();
  }

  return downloadInFlight;
}

async function readJsonBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === "string") {
      return JSON.parse(req.body);
    }
    if (Buffer.isBuffer(req.body)) {
      return JSON.parse(req.body.toString("utf8"));
    }
    if (typeof req.body === "object") {
      return req.body;
    }
  }

  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(buf);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8").trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function execUpx(binPath, args) {
  return new Promise((resolve) => {
    execFile(
      binPath,
      args,
      {
        timeout: EXEC_TIMEOUT_MS,
        maxBuffer: EXEC_MAX_BUFFER,
        encoding: "utf8",
        env: { PATH: "/usr/bin:/bin", HOME: "/tmp" },
      },
      (err, stdout, stderr) => {
        resolve({
          err,
          stdout: typeof stdout === "string" ? stdout : "",
          stderr: typeof stderr === "string" ? stderr : "",
        });
      }
    );
  });
}

function classifyError(rawStderr, err, tmpFile) {
  let text = (rawStderr || "").replaceAll(tmpFile, "script.up").trim();
  if (text.startsWith("runtime error:")) {
    text = text.slice("runtime error:".length).trim();
  }

  if (err && (err.killed || err.signal === "SIGTERM" || err.code === "ETIMEDOUT")) {
    return {
      error: `E_STEP_LIMIT: execution timed out (${EXEC_TIMEOUT_MS} ms limit)`,
      blockedCapability: "",
    };
  }

  const capMatch = /E_SANDBOX:\s*capability\s+['"]([^'"]+)['"]/i.exec(text);
  if (capMatch) {
    return {
      error: text,
      blockedCapability: capMatch[1],
    };
  }

  if (/step budget exceeded|exceeded maxSteps|E_STEP_LIMIT|E_SANDBOX_FUEL/i.test(text)) {
    const normalized = text
      .replace(/^E_SANDBOX_FUEL:\s*/i, "E_STEP_LIMIT: ")
      .replace(/^E_SANDBOX:\s*/i, "E_STEP_LIMIT: ");
    return {
      error: normalized.startsWith("E_STEP_LIMIT")
        ? normalized
        : `E_STEP_LIMIT: ${normalized}`,
      blockedCapability: "",
    };
  }

  if (!text && err) {
    text = err.message || "upx execution failed";
  }

  return {
    error: text,
    blockedCapability: "",
  };
}

export default async function handler(req, res) {
  if (req.method === "OPTIONS") {
    setCommonHeaders(res);
    res.setHeader("Allow", "POST, OPTIONS");
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST, OPTIONS");
    sendJson(res, 405, {
      ok: false,
      output: "",
      error: "Method Not Allowed",
      elapsedMs: 0,
      engine: "upx VM",
      sandboxed: true,
      maxSteps: DEFAULT_STEPS,
      blockedCapability: "",
    });
    return;
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch {
    sendJson(res, 400, {
      ok: false,
      output: "",
      error: "Invalid JSON request body",
      elapsedMs: 0,
      engine: "upx VM",
      sandboxed: true,
      maxSteps: DEFAULT_STEPS,
      blockedCapability: "",
    });
    return;
  }

  const code = body && typeof body.code === "string" ? body.code : "";
  if (code.trim().length === 0) {
    sendJson(res, 400, {
      ok: false,
      output: "",
      error: "Field 'code' must be a non-empty string",
      elapsedMs: 0,
      engine: "upx VM",
      sandboxed: true,
      maxSteps: DEFAULT_STEPS,
      blockedCapability: "",
    });
    return;
  }

  if (Buffer.byteLength(code, "utf8") > MAX_CODE_BYTES) {
    sendJson(res, 400, {
      ok: false,
      output: "",
      error: `Source code exceeds ${MAX_CODE_BYTES} byte limit`,
      elapsedMs: 0,
      engine: "upx VM",
      sandboxed: true,
      maxSteps: DEFAULT_STEPS,
      blockedCapability: "",
    });
    return;
  }

  const rawSteps = Number(body.maxSteps);
  const maxSteps = Number.isFinite(rawSteps)
    ? Math.min(MAX_STEPS, Math.max(MIN_STEPS, Math.trunc(rawSteps)))
    : DEFAULT_STEPS;

  let binPath;
  try {
    binPath = await resolveUpxVmBinary();
  } catch (err) {
    sendJson(res, 500, {
      ok: false,
      output: "",
      error: err && err.message ? err.message : "Failed to initialize upx VM binary",
      elapsedMs: 0,
      engine: "upx VM",
      sandboxed: true,
      maxSteps,
      blockedCapability: "",
    });
    return;
  }

  const tmpFile = path.join("/tmp", `upx-run-${randomUUID()}.up`);
  const start = performance.now();

  try {
    fs.writeFileSync(tmpFile, code, { encoding: "utf8", mode: 0o600 });
    const { err, stdout, stderr } = await execUpx(binPath, [
      "run",
      "--sandbox",
      "--max-steps",
      String(maxSteps),
      tmpFile,
    ]);
    const elapsedMs = Math.max(
      0.01,
      Math.round((performance.now() - start) * 100) / 100
    );
    const cleanOutput = stdout.replace(/\r?\n$/, "");

    if (!err) {
      sendJson(res, 200, {
        ok: true,
        output: cleanOutput,
        error: "",
        elapsedMs,
        engine: "upx VM",
        sandboxed: true,
        maxSteps,
        blockedCapability: "",
      });
      return;
    }

    const { error, blockedCapability } = classifyError(stderr, err, tmpFile);
    sendJson(res, 200, {
      ok: false,
      output: cleanOutput,
      error,
      elapsedMs,
      engine: "upx VM",
      sandboxed: true,
      maxSteps,
      blockedCapability,
    });
  } finally {
    try {
      fs.unlinkSync(tmpFile);
    } catch {}
  }
}
