import { spawn } from "node:child_process";
import { appendFileSync, createWriteStream, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ENV_FILE = path.join(SCRIPT_DIR, ".env");
const POLL_MS = 1_000;
const WORKER_STOP_GRACE_MS = 20_000;

function loadEnvFile(filePath) {
  if (!existsSync(filePath)) return;
  for (const line of readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!match || match[1].startsWith("#")) continue;
    let value = match[2];
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) value = value.slice(1, -1);
    if (process.env[match[1]] === undefined) process.env[match[1]] = value;
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function validWindowsFolder(value) {
  const folder = String(value ?? "").trim();
  return /^[A-Za-z]:\\[^\r\n<>:"|?*]+$/.test(folder) && path.win32.isAbsolute(folder);
}

function timestamp() {
  return new Date().toISOString();
}

function logLauncher(message) {
  const line = `[${timestamp()}] [Porter Launcher] ${message}`;
  try {
    appendFileSync(path.join(SCRIPT_DIR, "porter-launcher.log"), `${line}\n`);
  } catch {}
  console.log(line);
}

async function main() {
  loadEnvFile(ENV_FILE);
  const crmBaseUrl = String(process.env.CRM_BASE_URL ?? "").trim().replace(/\/+$/, "");
  const workerToken = String(process.env.WORKER_TOKEN ?? "").trim();
  if (!crmBaseUrl || !workerToken) {
    throw new Error("Set CRM_BASE_URL and WORKER_TOKEN in the launcher's .env file.");
  }
  const crmUrl = new URL(crmBaseUrl);
  if (crmUrl.protocol !== "https:") throw new Error("CRM_BASE_URL must use HTTPS.");
  if (workerToken.length < 32) throw new Error("WORKER_TOKEN must contain at least 32 characters.");

  async function api(pathname, options = {}) {
    const response = await fetch(`${crmBaseUrl}${pathname}`, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        "X-Worker-Token": workerToken,
        ...(options.headers ?? {}),
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`CRM request failed with HTTP ${response.status}.`);
    return response.json();
  }

  let workerProcess = null;
  let workerStartedAt = 0;
  let workerLogStream = null;
  let stopRequestedAt = 0;
  let launcherMessage = "";

  function startWorker(toolsFolder) {
    if (!validWindowsFolder(toolsFolder)) throw new Error("The saved Tools folder is not a valid Windows path.");
    const workerFile = path.win32.join(toolsFolder, "worker.mjs");
    if (!existsSync(workerFile)) throw new Error("worker.mjs was not found in the saved Tools folder.");

    const logPath = path.win32.join(toolsFolder, "porter-worker.log");
    workerLogStream = createWriteStream(logPath, { flags: "a" });
    const child = spawn(process.execPath, [workerFile], {
      cwd: toolsFolder,
      env: process.env,
      windowsHide: true,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });
    workerProcess = child;
    workerStartedAt = Date.now();
    stopRequestedAt = 0;

    const pipeLog = (label, chunk) => {
      const text = String(chunk);
      workerLogStream?.write(`[${timestamp()}] ${label}${text}`);
      if (label === "stderr ") process.stderr.write(text);
      else process.stdout.write(text);
    };
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => pipeLog("", chunk));
    child.stderr.on("data", (chunk) => pipeLog("stderr ", chunk));
    child.once("error", (error) => {
      logLauncher(`Could not start worker.mjs: ${error.message}`);
      workerLogStream?.end();
      workerLogStream = null;
      if (workerProcess === child) workerProcess = null;
    });
    child.once("exit", (code, signal) => {
      logLauncher(`worker.mjs exited (code ${code ?? "unknown"}, signal ${signal ?? "none"}).`);
      workerLogStream?.end();
      workerLogStream = null;
      if (workerProcess === child) workerProcess = null;
      stopRequestedAt = 0;
    });
    logLauncher("Started worker.mjs in the background.");
  }

  async function stopWorkerIfNeeded(shouldRunWorker, forceTerminate = false) {
    if (shouldRunWorker) {
      stopRequestedAt = 0;
      return;
    }
    if (!workerProcess) return;
    if (workerProcess.exitCode !== null) {
      workerProcess = null;
      return;
    }
    if (!stopRequestedAt) stopRequestedAt = Date.now();
    if (!forceTerminate && Date.now() - stopRequestedAt < WORKER_STOP_GRACE_MS) return;

    const child = workerProcess;
    if (!child?.pid) throw new Error("Cannot stop the worker because its process ID is unavailable.");
    const killer = spawn("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], {
      windowsHide: true,
      shell: false,
      stdio: "ignore",
    });
    const exitCode = await new Promise((resolve) => {
      killer.once("error", () => resolve(null));
      killer.once("close", resolve);
    });
    if (exitCode !== 0 && child.exitCode === null) {
      throw new Error("Windows could not terminate the worker process tree.");
    }
    logLauncher(forceTerminate
      ? "Force-stopped the worker process tree immediately at Admin request."
      : "Force-stopped the worker process tree after the stop wait expired.");
  }

  logLauncher("Running. Waiting for Admin connection requests.");
  while (true) {
    try {
      const state = await api("/api/worker/porter-launcher/heartbeat", {
        method: "POST",
        body: JSON.stringify({
          toolsFolder: SCRIPT_DIR,
          launcherMessage,
          workerRunning: Boolean(workerProcess && workerProcess.exitCode === null),
        }),
      });
      launcherMessage = "";
      if (state.shouldRunWorker) {
        stopRequestedAt = 0;
        if (!workerProcess) {
          try {
            startWorker(state.toolsFolder);
          } catch (error) {
            launcherMessage = `Could not start worker.mjs: ${error.message}`;
            logLauncher(launcherMessage);
          }
        }
      } else {
        await stopWorkerIfNeeded(false, state.forceTerminateWorker === true);
      }
    } catch (error) {
      launcherMessage = `Could not check the worker request: ${error.message}`;
      logLauncher(launcherMessage);
      if (workerProcess && !stopRequestedAt && Date.now() - workerStartedAt > WORKER_STOP_GRACE_MS) {
        logLauncher("CRM is unavailable; keeping the current worker running.");
      }
    }
    await delay(POLL_MS);
  }
}

main().catch((error) => {
  logLauncher(`Cannot start: ${error.message}`);
  process.exitCode = 1;
});
