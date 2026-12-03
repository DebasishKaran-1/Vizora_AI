import {
  getPort3000Listeners,
  healthUrl,
  isVizoraProcess,
  readEnvPresence,
  requestUrl,
  runCommand,
  taskpaneUrl,
  validateManifest
} from "./dev-utils.mjs";

function status(label, ok, detail = "") {
  const marker = ok ? "✓" : "!";
  console.log(`${marker} ${label}${detail ? `: ${detail}` : ""}`);
}

async function commandVersion(label, command, args) {
  try {
    const { stdout, stderr } = await runCommand(command, args);
    status(label, true, (stdout || stderr).trim().split(/\r?\n/)[0]);
  } catch (error) {
    status(label, false, error instanceof Error ? error.message : String(error));
  }
}

async function main() {
  console.log("Vizora doctor\n");

  await commandVersion("Node", "node", ["--version"]);
  await commandVersion("npm", "npm", ["--version"]);

  const listeners = await getPort3000Listeners();
  if (listeners.length === 0) {
    status("Port 3000", true, "available");
  } else {
    for (const listener of listeners) {
      status(
        "Port 3000",
        isVizoraProcess(listener),
        `${listener.command} pid ${listener.pid}${isVizoraProcess(listener) ? " (Vizora)" : " (not Vizora)"}`
      );
    }
  }

  try {
    await runCommand("npx", ["office-addin-dev-certs", "verify"]);
    status("Office certificate", true, "trusted");
  } catch {
    status("Office certificate", false, "not trusted; run npm run setup:office");
  }

  try {
    await validateManifest();
    status("Manifest", true, "valid");
  } catch (error) {
    status("Manifest", false, error instanceof Error ? error.message : String(error));
  }

  const health = await requestUrl(healthUrl);
  status("Health endpoint", health.ok, health.status ? `${healthUrl} returned HTTP ${health.status}` : "server not reachable");

  const taskpane = await requestUrl(taskpaneUrl);
  status("Task pane URL", taskpane.ok, taskpane.status ? `${taskpaneUrl} returned HTTP ${taskpane.status}` : "server not reachable");

  const env = readEnvPresence();
  status("NVIDIA_API_KEY", env.NVIDIA_API_KEY, env.NVIDIA_API_KEY ? "configured" : "missing");
  status("NVIDIA_MODEL", env.NVIDIA_MODEL, env.NVIDIA_MODEL ? "configured" : "missing");
  status("GROQ_API_KEY", env.GROQ_API_KEY, env.GROQ_API_KEY ? "configured" : "missing");
  status("GROQ_MODEL", env.GROQ_MODEL, env.GROQ_MODEL ? "configured" : "missing");
  status("LLM_PRIMARY", env.LLM_PRIMARY, env.LLM_PRIMARY ? "configured" : "missing");
  status("LLM_FALLBACK", env.LLM_FALLBACK, env.LLM_FALLBACK ? "configured" : "missing");

  try {
    await runCommand("npx", ["office-addin-debugging", "--version"]);
    status("Office debugging tooling", true, "available");
  } catch (error) {
    status("Office debugging tooling", false, error instanceof Error ? error.message : String(error));
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
