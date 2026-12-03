import { execFile, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import https from "node:https";
import { basename, join, resolve } from "node:path";
import { promisify } from "node:util";

export const projectRoot = resolve(new URL("..", import.meta.url).pathname);
export const devOrigin = "https://localhost:3000";
export const healthUrl = `${devOrigin}/api/health`;
export const taskpaneUrl = `${devOrigin}/src/taskpane/taskpane.html`;
export const viteBin = join(projectRoot, "node_modules", ".bin", process.platform === "win32" ? "vite.cmd" : "vite");

const execFileAsync = promisify(execFile);

export async function runCommand(command, args, options = {}) {
  return execFileAsync(command, args, {
    cwd: projectRoot,
    env: process.env,
    maxBuffer: 1024 * 1024,
    ...options
  });
}

export function spawnCommand(command, args, options = {}) {
  return spawn(command, args, {
    cwd: projectRoot,
    env: process.env,
    stdio: "inherit",
    ...options
  });
}

export async function getPort3000Listeners() {
  try {
    const { stdout } = await runCommand("lsof", ["-nP", "-iTCP:3000", "-sTCP:LISTEN"]);
    const lines = stdout.trim().split(/\r?\n/).slice(1).filter(Boolean);

    return Promise.all(
      lines.map(async (line) => {
        const parts = line.trim().split(/\s+/);
        const pid = Number(parts[1]);
        const command = parts[0] ?? "unknown";
        let args = "";

        if (Number.isFinite(pid)) {
          try {
            const { stdout: psOutput } = await runCommand("ps", ["-p", String(pid), "-o", "args="]);
            args = psOutput.trim();
          } catch {
            args = "";
          }
        }

        return { pid, command, args };
      })
    );
  } catch {
    return [];
  }
}

export function isVizoraProcess(processInfo) {
  const normalizedRoot = projectRoot.replaceAll(" ", "\\ ");
  return (
    processInfo.args.includes(projectRoot) ||
    processInfo.args.includes(normalizedRoot) ||
    (processInfo.args.includes("vite") && processInfo.args.includes("3000") && processInfo.args.includes(basename(projectRoot)))
  );
}

export async function stopProcess(pid) {
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    return;
  }

  const startedAt = Date.now();
  while (Date.now() - startedAt < 5000) {
    const listeners = await getPort3000Listeners();
    if (!listeners.some((listener) => listener.pid === pid)) {
      return;
    }
    await delay(250);
  }

  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // The process may have already exited.
  }
}

export async function verifyOfficeCertificate() {
  try {
    await runCommand("npx", ["office-addin-dev-certs", "verify"]);
    return { ok: true, installed: false };
  } catch {
    await runCommand("npx", ["office-addin-dev-certs", "install"]);
    await runCommand("npx", ["office-addin-dev-certs", "verify"]);
    return { ok: true, installed: true };
  }
}

export async function validateManifest() {
  await runCommand("npm", ["run", "validate:manifest"]);
}

export function requestUrl(url) {
  return new Promise((resolveRequest) => {
    const request = https.request(
      url,
      {
        method: "GET",
        rejectUnauthorized: false,
        timeout: 5000
      },
      (response) => {
        response.resume();
        response.on("end", () => {
          resolveRequest({ ok: Boolean(response.statusCode && response.statusCode >= 200 && response.statusCode < 400), status: response.statusCode ?? 0 });
        });
      }
    );

    request.on("timeout", () => {
      request.destroy();
      resolveRequest({ ok: false, status: 0 });
    });

    request.on("error", () => {
      resolveRequest({ ok: false, status: 0 });
    });

    request.end();
  });
}

export async function waitForHealthyServer(timeoutMs = 60000) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    const health = await requestUrl(healthUrl);
    const taskpane = await requestUrl(taskpaneUrl);

    if (health.ok && taskpane.ok) {
      return { health, taskpane };
    }

    await delay(500);
  }

  throw new Error(`Vizora health check failed. Expected ${healthUrl} and ${taskpaneUrl} to return HTTP 200.`);
}

export function readEnvPresence() {
  const envPath = resolve(projectRoot, ".env");
  const values = new Map();

  if (existsSync(envPath)) {
    const content = readFileSync(envPath, "utf8");
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();

      if (!trimmed || trimmed.startsWith("#")) {
        continue;
      }

      const separatorIndex = trimmed.indexOf("=");
      if (separatorIndex === -1) {
        continue;
      }

      const key = trimmed.slice(0, separatorIndex).trim();
      const value = trimmed.slice(separatorIndex + 1).trim().replace(/^["']|["']$/g, "");
      values.set(key, value.length > 0);
    }
  }

  return {
    NVIDIA_API_KEY: values.get("NVIDIA_API_KEY") === true || Boolean(process.env.NVIDIA_API_KEY),
    NVIDIA_MODEL: values.get("NVIDIA_MODEL") === true || Boolean(process.env.NVIDIA_MODEL),
    GROQ_API_KEY: values.get("GROQ_API_KEY") === true || Boolean(process.env.GROQ_API_KEY),
    GROQ_MODEL: values.get("GROQ_MODEL") === true || Boolean(process.env.GROQ_MODEL),
    LLM_PRIMARY: values.get("LLM_PRIMARY") === true || Boolean(process.env.LLM_PRIMARY),
    LLM_FALLBACK: values.get("LLM_FALLBACK") === true || Boolean(process.env.LLM_FALLBACK)
  };
}

export function delay(ms) {
  return new Promise((resolveDelay) => {
    setTimeout(resolveDelay, ms);
  });
}
