import {
  devOrigin,
  getPort3000Listeners,
  healthUrl,
  isVizoraProcess,
  requestUrl,
  spawnCommand,
  stopProcess,
  taskpaneUrl,
  validateManifest,
  verifyOfficeCertificate,
  viteBin,
  waitForHealthyServer
} from "./dev-utils.mjs";

let devServer = null;
let stopping = false;
let reusedExistingServer = false;
let restartCount = 0;
const maxRestarts = 1;

function log(message = "") {
  console.log(message);
}

async function preparePort() {
  const listeners = await getPort3000Listeners();

  if (listeners.length === 0) {
    log("✓ Port 3000 available");
    return;
  }

  const nonVizora = listeners.filter((listener) => !isVizoraProcess(listener));

  if (nonVizora.length > 0) {
    const details = nonVizora.map((listener) => `${listener.command} pid ${listener.pid}: ${listener.args}`).join("\n");
    throw new Error(`Port 3000 is occupied by another application.\n${details}`);
  }

  const health = await requestUrl(healthUrl);
  const taskpane = await requestUrl(taskpaneUrl);

  if (health.ok && taskpane.ok) {
    reusedExistingServer = true;
    log(`✓ Reusing healthy Vizora server on port 3000: pid ${listeners.map((listener) => listener.pid).join(", ")}`);
    return;
  }

  for (const listener of listeners) {
    log(`Stopping stale Vizora server on port 3000: pid ${listener.pid}`);
    await stopProcess(listener.pid);
  }

  log("✓ Cleared stale Vizora process from port 3000");
}

async function startDevServer() {
  if (reusedExistingServer) {
    return;
  }

  log("Starting Vizora server...");
  devServer = spawnCommand(viteBin, ["--host", "0.0.0.0", "--port", "3000", "--strictPort"]);
  log(`Server PID: ${devServer.pid ?? "unknown"}`);

  devServer.on("error", (error) => {
    if (!stopping) {
      console.error(`Vizora server failed to start: ${error.message}`);
    }
  });

  devServer.on("exit", (code, signal) => {
    if (stopping) {
      return;
    }

    console.error(`Vizora server exited unexpectedly with code ${code ?? "null"}${signal ? ` signal ${signal}` : ""}.`);

    if (restartCount >= maxRestarts) {
      console.error("Vizora server already restarted once. Stop this command and inspect the server error above.");
      return;
    }

    restartCount += 1;
    log("Restarting Vizora server once...");
    setTimeout(() => {
      void startDevServer()
        .then(() => waitForHealthyServer())
        .then(() => log("✓ Vizora server recovered"))
        .catch((error) => {
          console.error(error instanceof Error ? error.message : String(error));
        });
    }, 1000);
  });
}

async function startOfficeDebugging() {
  log("Starting Excel sideload...");
  await new Promise((resolve, reject) => {
    const officeProcess = spawnCommand("npm", ["run", "start"]);

    officeProcess.on("error", reject);
    officeProcess.on("exit", (code) => {
      if (code === 0) {
        resolve();
        return;
      }

      reject(new Error(`Excel sideload could not start. office-addin-debugging exited with code ${code ?? "unknown"}. Vizora server is still managed by this command.`));
    });
  });
}

async function shutdown() {
  if (stopping) {
    return;
  }

  stopping = true;
  log("\nStopping Vizora development environment...");

  try {
    await new Promise((resolve) => {
      const stopProcessInstance = spawnCommand("npm", ["run", "stop"], { stdio: "ignore" });
      stopProcessInstance.on("exit", resolve);
      stopProcessInstance.on("error", resolve);
    });
  } catch {
    // Office debugging may not have started.
  }

  if (devServer && !devServer.killed) {
    devServer.kill("SIGTERM");
  }

  const startedAt = Date.now();
  while (Date.now() - startedAt < 5000) {
    const listeners = await getPort3000Listeners();
    const ownedByLauncher = listeners.filter((listener) => devServer?.pid && listener.pid === devServer.pid);

    if (ownedByLauncher.length === 0) {
      break;
    }

    await new Promise((resolve) => {
      setTimeout(resolve, 250);
    });
  }

  log("✓ Shutdown complete");
}

process.on("SIGINT", () => {
  void shutdown().finally(() => process.exit(0));
});

process.on("SIGTERM", () => {
  void shutdown().finally(() => process.exit(0));
});

process.on("uncaughtException", (error) => {
  console.error("Vizora launcher uncaught exception:", error);
  void shutdown().finally(() => process.exit(1));
});

process.on("unhandledRejection", (reason) => {
  console.error("Vizora launcher unhandled rejection:", reason);
  void shutdown().finally(() => process.exit(1));
});

async function main() {
  log("Vizora development environment\n");

  await verifyOfficeCertificate();
  log("✓ Certificate trusted");

  await preparePort();
  await startDevServer();

  const readiness = await waitForHealthyServer();
  log("✓ Vizora server started");
  log(`✓ Health endpoint ready: ${healthUrl} returned HTTP ${readiness.health.status}`);
  log(`✓ Task pane URL ready: ${taskpaneUrl} returned HTTP ${readiness.taskpane.status}`);

  await validateManifest();
  log("✓ Manifest valid");

  await startOfficeDebugging();
  log("✓ Excel sideload started");
  log(`\nTask pane: ${taskpaneUrl}`);
  log(`Vizora: ${devOrigin}`);
  log("Keep this process running while Excel is open. Press Ctrl+C to stop.");

  await new Promise(() => {
    // The launcher owns the dev server lifetime.
  });
}

main().catch((error) => {
  console.error(`\n${error instanceof Error ? error.message : String(error)}`);
  void shutdown().finally(() => process.exit(1));
});
