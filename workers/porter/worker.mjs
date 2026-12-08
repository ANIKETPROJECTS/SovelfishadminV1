import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ENV_FILE = path.join(SCRIPT_DIR, ".env");
const POLL_MS = 500;
const SCRIPT_TIMEOUT_MS = 180_000;
const CANCEL_POLL_MS = 250;
const SAFE_TEXT = /^[A-Za-z0-9 ,./-]+$/;
const PORTER_WORKER_PROTOCOL_VERSION = "porter-multistop-v1";
const PORTER_WORKER_INSTANCE_ID = randomUUID();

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

function redact(text, payload) {
  let output = String(text ?? "");
  const stops = Array.isArray(payload?.Stops) ? payload.Stops : [payload];
  for (const stop of stops) {
    for (const value of [stop?.Lat, stop?.Lng, stop?.House, stop?.RName, stop?.RPhone]) {
      const secret = String(value ?? "");
      if (secret.length > 0) output = output.split(secret).join("[redacted]");
    }
  }
  return output;
}

function validateStopPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return "The job did not include a Porter booking payload.";
  }
  const lat = Number(payload.Lat);
  const lng = Number(payload.Lng);
  if (
    !Number.isFinite(lat) || lat < -90 || lat > 90 ||
    !Number.isFinite(lng) || lng < -180 || lng > 180
  ) return "Missing or invalid delivery coordinates.";

  for (const [label, value, maxLength] of [
    ["House/address", payload.House, 180],
    ["Customer name", payload.RName, 80],
  ]) {
    const text = String(value ?? "").trim();
    if (!text || text.length > maxLength || !SAFE_TEXT.test(text)) {
      return `${label} is missing or contains unsupported characters.`;
    }
  }
  if (!/^\d{10}$/.test(String(payload.RPhone ?? ""))) {
    return "Customer phone must be exactly 10 digits.";
  }
  if (payload.UseMyNumber !== false || payload.SaveAs !== "Home") {
    return "The job contains an unsupported Porter booking option.";
  }
  return "";
}

function validatePayload(payload) {
  if (Array.isArray(payload?.Stops)) {
    if (payload.Stops.length < 2) return "A merged Porter booking needs at least two delivery stops.";
    for (const [index, stop] of payload.Stops.entries()) {
      const invalid = validateStopPayload(stop);
      if (invalid) return `Stop ${index + 1}: ${invalid}`;
    }
    return "";
  }
  return validateStopPayload(payload);
}

function payloadDiagnostics(payload) {
  const merged = Array.isArray(payload?.Stops);
  const stops = merged ? payload.Stops : [payload];
  return {
    payloadShape: merged ? "Stops[]" : "single",
    payloadStopCount: stops.length,
    stopCoordinates: stops.map((stop, index) => {
      const latitude = Number(stop?.Lat);
      const longitude = Number(stop?.Lng);
      const hasLatitude = stop?.Lat !== undefined && stop?.Lat !== null && String(stop.Lat).trim() !== "";
      const hasLongitude = stop?.Lng !== undefined && stop?.Lng !== null && String(stop.Lng).trim() !== "";
      return {
        stop: index + 1,
        hasLatitude,
        hasLongitude,
        coordinatesValid: hasLatitude && hasLongitude &&
          Number.isFinite(latitude) && latitude >= -90 && latitude <= 90 &&
          Number.isFinite(longitude) && longitude >= -180 && longitude <= 180,
      };
    }),
  };
}

function runCommand(executable, args, options = {}) {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let pendingStdout = "";
    let pendingStderr = "";
    let timedOut = false;
    let settled = false;
    let cancellationRequested = false;
    let cancellationPollInFlight = false;
    let cancellationTimer = null;
    const emitLines = (pending, chunk, callback) => {
      const lines = `${pending}${chunk}`.split(/\r?\n/);
      const remaining = lines.pop() ?? "";
      for (const line of lines) callback?.(line);
      return remaining.slice(-8_000);
    };
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (cancellationTimer) clearInterval(cancellationTimer);
      if (pendingStdout) options.onStdoutLine?.(pendingStdout);
      if (pendingStderr) options.onStderrLine?.(pendingStderr);
      resolve({ ...result, cancelled: cancellationRequested });
    };
    const child = spawn(executable, args, {
      cwd: options.cwd,
      env: options.env,
      windowsHide: true,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, options.timeoutMs ?? 15_000);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout = (stdout + chunk).slice(-120_000);
      pendingStdout = emitLines(pendingStdout, chunk, options.onStdoutLine);
    });
    child.stderr.on("data", (chunk) => {
      stderr = (stderr + chunk).slice(-120_000);
      pendingStderr = emitLines(pendingStderr, chunk, options.onStderrLine);
    });
    if (typeof options.cancelCheck === "function") {
      cancellationTimer = setInterval(async () => {
        if (settled || cancellationRequested || cancellationPollInFlight) return;
        cancellationPollInFlight = true;
        try {
          const shouldCancel = await options.cancelCheck();
          if (!settled && shouldCancel) {
            cancellationRequested = true;
            child.kill();
          }
        } catch {
          // Keep the automation alive through a temporary status-poll failure.
        } finally {
          cancellationPollInFlight = false;
        }
      }, options.cancelPollIntervalMs ?? CANCEL_POLL_MS);
    }
    child.on("error", (error) => {
      options.onStderrLine?.(error.message);
      finish({ code: 1, stdout, stderr: `${stderr}\n${error.message}`, timedOut });
    });
    child.on("close", (code) => {
      finish({ code: code ?? 1, stdout, stderr, timedOut });
    });
  });
}

function phoneIsConnected(adbPath, timeoutMs = 10_000) {
  const result = spawnSync(adbPath, ["devices"], {
    encoding: "utf8",
    timeout: timeoutMs,
    windowsHide: true,
    shell: false,
  });
  if (result.error || result.status !== 0) return false;
  return String(result.stdout ?? "")
    .split(/\r?\n/)
    .some((line) => /\sdevice\s*$/.test(line) && !/List of devices attached/.test(line));
}

function scriptArguments(payload, stopsFile = "") {
  const firstStop = Array.isArray(payload?.Stops) ? payload.Stops[0] : payload;
  const args = [
    "-NoProfile",
    "-STA",
    "-ExecutionPolicy", "Bypass",
    "-File", path.join(SCRIPT_DIR, "porter.ps1"),
    "-Lat", String(firstStop.Lat),
    "-Lng", String(firstStop.Lng),
    "-House", String(firstStop.House),
    "-RName", String(firstStop.RName),
    "-RPhone", String(firstStop.RPhone),
    "-SaveAs", "Home",
    "-WorkerMode",
  ];
  if (stopsFile) args.push("-StopsFile", stopsFile);
  return args;
}

function outputLines(result, payload) {
  const combined = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  return redact(combined, payload)
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter(Boolean)
    .slice(-50)
    .map((line) => line.slice(0, 1200));
}

async function main() {
  loadEnvFile(ENV_FILE);
  const crmBaseUrl = String(process.env.CRM_BASE_URL ?? "").trim().replace(/\/+$/, "");
  const workerToken = String(process.env.WORKER_TOKEN ?? "").trim();
  if (!crmBaseUrl || !workerToken) {
    throw new Error("Set CRM_BASE_URL and WORKER_TOKEN in workers/porter/.env.");
  }
  let crmUrl;
  try {
    crmUrl = new URL(crmBaseUrl);
  } catch {
    throw new Error("CRM_BASE_URL must be a valid HTTPS URL.");
  }
  if (crmUrl.protocol !== "https:") {
    throw new Error("CRM_BASE_URL must use HTTPS.");
  }
  if (workerToken.length < 32) {
    throw new Error("WORKER_TOKEN must contain at least 32 characters.");
  }
  const porterScript = path.join(SCRIPT_DIR, "porter.ps1");
  if (!existsSync(porterScript)) {
    throw new Error("porter.ps1 must be beside worker.mjs.");
  }

  let scrcpyFolder = "";
  let adbPath = "";
  let childEnv = { ...process.env };
  let scrcpyCommandProcess = null;
  let scrcpyIsActive = false;
  let scrcpyPhoneConnected = false;
  let lastScrcpyHealthCheckAt = 0;
  function applyScrcpyFolder(value) {
    const candidate = String(value ?? "").trim();
    if (!/^[A-Za-z]:\\[^\r\n<>:"|?*]+$/.test(candidate) || !path.win32.isAbsolute(candidate)) {
      throw new Error("Enter a full Windows folder path.");
    }
    const folder = path.win32.normalize(candidate);
    const candidateAdbPath = path.win32.join(folder, "adb.exe");
    const scrcpyPath = path.win32.join(folder, "scrcpy.exe");
    if (!existsSync(candidateAdbPath) || !existsSync(scrcpyPath)) {
      throw new Error("The selected folder must contain both adb.exe and scrcpy.exe.");
    }
    scrcpyFolder = folder;
    adbPath = candidateAdbPath;
    childEnv = {
      ...process.env,
      PATH: `${scrcpyFolder}${path.delimiter}${process.env.PATH ?? ""}`,
    };
    process.env.SCRCPY_FOLDER = scrcpyFolder;
    return scrcpyFolder;
  }

  function clearScrcpyFolder() {
    scrcpyFolder = "";
    adbPath = "";
    childEnv = { ...process.env };
    delete childEnv.SCRCPY_FOLDER;
    delete process.env.SCRCPY_FOLDER;
  }

  const localScrcpyFolder = String(process.env.SCRCPY_FOLDER ?? "").trim();
  if (localScrcpyFolder) {
    try {
      applyScrcpyFolder(localScrcpyFolder);
    } catch {
      console.warn("SCRCPY_FOLDER from local configuration is unavailable; Porter Setup can provide a folder.");
    }
  }

  async function api(pathname, options = {}) {
    const requestPath = pathname === "/api/worker/porter-jobs/next"
      ? `${pathname}?workerVersion=${encodeURIComponent(PORTER_WORKER_PROTOCOL_VERSION)}&workerInstanceId=${encodeURIComponent(PORTER_WORKER_INSTANCE_ID)}`
      : pathname;
    const response = await fetch(`${crmBaseUrl}${requestPath}`, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        "X-Worker-Token": workerToken,
        "X-Porter-Worker-Version": PORTER_WORKER_PROTOCOL_VERSION,
        "X-Porter-Worker-Instance": PORTER_WORKER_INSTANCE_ID,
        ...(options.headers ?? {}),
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`CRM request failed with HTTP ${response.status}.`);
    return response.json();
  }

  function refreshScrcpyHealth(force = false) {
    const processIsRunning =
      scrcpyIsActive &&
      scrcpyCommandProcess !== null &&
      scrcpyCommandProcess.exitCode === null;
    if (!processIsRunning) {
      scrcpyIsActive = false;
      scrcpyPhoneConnected = false;
      return;
    }
    if (!adbPath) {
      scrcpyPhoneConnected = false;
      return;
    }
    if (force || Date.now() - lastScrcpyHealthCheckAt >= 5_000) {
      lastScrcpyHealthCheckAt = Date.now();
      scrcpyPhoneConnected = phoneIsConnected(adbPath, 4_000);
    }
  }

  async function isConnectionCancellationRequested(commandId) {
    const result = await api(
      `/api/worker/porter-setup/commands/${encodeURIComponent(commandId)}/cancel-status`,
    );
    return result.cancelRequested === true || result.status === "cancelled";
  }

  function makeConnectionCancelledError() {
    const error = new Error("Connection attempt stopped.");
    error.code = "PORTER_SETUP_CANCELLED";
    return error;
  }

  async function syncPorterSetup() {
    refreshScrcpyHealth();
    const setup = await api("/api/worker/porter-setup/heartbeat", {
      method: "POST",
      body: JSON.stringify({
        folderPath: scrcpyFolder,
        scrcpyActive: scrcpyIsActive,
        phoneConnected: scrcpyPhoneConnected,
        supportsScriptCancel: true,
      }),
    });
    if (setup.folderPathCleared === true) {
      if (scrcpyFolder) {
        clearScrcpyFolder();
        console.info(`[${new Date().toISOString()}] [Porter Worker] The saved scrcpy folder was cleared in Admin.`);
      }
      return;
    }
    const configuredFolder = String(setup.folderPath ?? "").trim();
    if (configuredFolder && configuredFolder !== scrcpyFolder) {
      try {
        applyScrcpyFolder(configuredFolder);
        console.info(`[${new Date().toISOString()}] [Porter Worker] Loaded the scrcpy folder configured in Admin.`);
      } catch {
        console.error(`[${new Date().toISOString()}] [Porter Worker] The Admin scrcpy folder is unavailable on this PC; check Porter Setup.`);
      }
    }
  }

  async function startScrcpyInBackground(commandId) {
    if (scrcpyIsActive && scrcpyCommandProcess?.exitCode === null) {
      throw new Error("scrcpy is already running.");
    }
    const child = spawn(
      "cmd.exe",
      ["/d", "/s", "/c", "scrcpy --max-fps=60 --max-size=1000 --video-bit-rate=2M --video-codec=h264 --video-buffer=0"],
      {
        cwd: scrcpyFolder,
        env: childEnv,
        windowsHide: true,
        shell: false,
        stdio: "ignore",
      },
    );
    scrcpyCommandProcess = child;
    child.once("spawn", () => {
      scrcpyIsActive = true;
    });
    child.once("error", () => {
      if (scrcpyCommandProcess === child) {
        scrcpyCommandProcess = null;
        scrcpyIsActive = false;
        scrcpyPhoneConnected = false;
      }
    });
    child.once("exit", (code) => {
      if (scrcpyCommandProcess === child) {
        scrcpyCommandProcess = null;
        scrcpyIsActive = false;
        scrcpyPhoneConnected = false;
        console.info(`[${new Date().toISOString()}] [Porter Worker] Background scrcpy process exited with code ${code ?? "unknown"}.`);
      }
    });
    await new Promise((resolve, reject) => {
      child.once("spawn", resolve);
      child.once("error", () => reject(new Error("Could not start scrcpy in the background.")));
    });
    for (let attempt = 0; attempt < 20; attempt++) {
      if (await isConnectionCancellationRequested(commandId)) {
        await stopScrcpyInBackground();
        throw makeConnectionCancelledError();
      }
      await delay(250);
      if (!scrcpyIsActive || child.exitCode !== null) {
        throw new Error("scrcpy exited during startup. Check Wireless debugging on the phone.");
      }
      refreshScrcpyHealth(true);
      if (scrcpyPhoneConnected) return;
    }
    await stopScrcpyInBackground();
    throw new Error("scrcpy started, but no connected phone was detected. Check Wireless debugging on the phone.");
  }

  async function stopScrcpyInBackground() {
    const child = scrcpyCommandProcess;
    if (!child || !scrcpyIsActive || child.exitCode !== null) {
      scrcpyIsActive = false;
      scrcpyCommandProcess = null;
      return;
    }
    const result = await runCommand(
      "taskkill.exe",
      ["/PID", String(child.pid), "/T", "/F"],
      { timeoutMs: 10_000 },
    );
    if (result.code !== 0 && child.exitCode === null) {
      throw new Error("Could not stop the background scrcpy process.");
    }
    if (child.exitCode === null) {
      await Promise.race([
        new Promise((resolve) => child.once("exit", resolve)),
        delay(3_000),
      ]);
    }
    if (child.exitCode === null) {
      throw new Error("scrcpy did not close after the stop request.");
    }
    scrcpyCommandProcess = null;
    scrcpyIsActive = false;
    scrcpyPhoneConnected = false;
  }

  let shutdownStarted = false;
  const shutdownWorker = async (signal) => {
    if (shutdownStarted) return;
    shutdownStarted = true;
    console.info(`[${new Date().toISOString()}] [Porter Worker] ${signal} received; closing the background scrcpy process.`);
    try {
      await stopScrcpyInBackground();
    } catch (error) {
      console.error(`[${new Date().toISOString()}] [Porter Worker] Could not close scrcpy during shutdown: ${error.message}`);
    }
    process.exit(signal === "SIGINT" ? 0 : 1);
  };
  process.once("SIGINT", () => void shutdownWorker("SIGINT"));
  process.once("SIGTERM", () => void shutdownWorker("SIGTERM"));

  async function processSetupCommand(command) {
    let status = "succeeded";
    let message = "";
    try {
      if (command.type === "connect_mobile") {
        if (await isConnectionCancellationRequested(command.id)) {
          throw makeConnectionCancelledError();
        }
        applyScrcpyFolder(command.folderPath);
        await startScrcpyInBackground(command.id);
        if (await isConnectionCancellationRequested(command.id)) {
          await stopScrcpyInBackground();
          throw makeConnectionCancelledError();
        }
        message = "scrcpy is connected. The Command Prompt is hidden and the phone window is visible.";
        console.info(`[${new Date().toISOString()}] [Porter Worker] Started scrcpy with a visible phone window and hidden Command Prompt.`);
      } else if (command.type === "disconnect_mobile") {
        await stopScrcpyInBackground();
        message = "scrcpy was stopped and its hidden command process was closed.";
        console.info(`[${new Date().toISOString()}] [Porter Worker] Stopped the background scrcpy process.`);
      } else {
        throw new Error("Unsupported Porter setup command.");
      }
    } catch (error) {
      if (error?.code === "PORTER_SETUP_CANCELLED") {
        status = "cancelled";
        message = "Connection attempt cancelled. You can try again.";
        console.info(`[${new Date().toISOString()}] [Porter Worker] Connection attempt cancelled.`);
      } else {
        status = "failed";
        message = error instanceof Error ? error.message : "Porter setup command failed.";
        console.error(`[${new Date().toISOString()}] [Porter Worker] Mobile connection request failed: ${message}`);
      }
    }
    try {
      await api(`/api/worker/porter-setup/commands/${encodeURIComponent(command.id)}/result`, {
        method: "POST",
        body: JSON.stringify({ status, message }),
      });
    } catch {
      console.error(`[${new Date().toISOString()}] [Porter Worker] Could not report the mobile connection result to the CRM.`);
    }
  }

  async function report(jobId, result) {
    await api(`/api/worker/porter-jobs/${encodeURIComponent(jobId)}/result`, {
      method: "POST",
      body: JSON.stringify({
        ...result,
        workerVersion: PORTER_WORKER_PROTOCOL_VERSION,
        workerInstanceId: PORTER_WORKER_INSTANCE_ID,
      }),
    });
  }

  async function getWorkerState() {
    return api("/api/worker/porter-setup/worker-state");
  }

  async function exitIfWorkerNotRequested() {
    const state = await getWorkerState();
    if (state.shouldRunWorker === true) return state;
    await stopScrcpyInBackground();
    console.info(`[${new Date().toISOString()}] [Porter Worker] No active connection requested; stopping this worker process.`);
    process.exit(0);
  }

  async function processJob(job) {
    const payload = job.payload;
    const payloadSummary = payloadDiagnostics(payload);
    console.info(`[${new Date().toISOString()}] [Porter Worker] Job claimed`, {
      jobId: String(job.id ?? ""),
      workerVersion: PORTER_WORKER_PROTOCOL_VERSION,
      workerInstanceId: PORTER_WORKER_INSTANCE_ID,
      orderRefs: String(job.orderId ?? "").split(",").map((value) => value.trim()).filter(Boolean),
      selectedOrderCount: Number(job.orderCount) || payloadSummary.payloadStopCount,
      ...payloadSummary,
    });
    const invalid = validatePayload(payload);
    if (invalid) {
      console.error(`[${new Date().toISOString()}] [Porter Worker] Payload rejected before ADB`, {
        jobId: String(job.id ?? ""),
        selectedOrderCount: Number(job.orderCount) || null,
        ...payloadSummary,
        reason: invalid,
      });
      await report(job.id, {
        status: "failed",
        errorMessage: invalid,
        attempts: 1,
        log: [],
        failureStage: "worker_payload_validation",
        payloadDiagnostics: payloadSummary,
      });
      return;
    }

    const logs = [];
    let finalResult = null;
    let stopsFile = "";
    if (Array.isArray(payload?.Stops)) {
      try {
        stopsFile = path.join(tmpdir(), `porter-stops-${randomUUID()}.json`);
        writeFileSync(stopsFile, JSON.stringify(payload.Stops), { encoding: "utf8", flag: "wx" });
      } catch {
        if (stopsFile) {
          try { rmSync(stopsFile, { force: true }); } catch { /* best-effort temp cleanup */ }
        }
        await report(job.id, {
          status: "failed",
          errorMessage: "Could not prepare the temporary multi-stop details for the Porter worker.",
          attempts: 0,
          log: [],
          failureStage: "multi_stop_file_prepare",
          payloadDiagnostics: payloadSummary,
        });
        console.error(`Job ${job.orderId}: could not prepare the temporary stop list.`);
        return;
      }
    }
    for (let attempt = 1; attempt <= 2; attempt++) {
      console.info(`[${new Date().toISOString()}] [Porter Worker] Attempt ${attempt}/2: checking ADB connection.`);
      if (!phoneIsConnected(adbPath)) {
        console.error(`[${new Date().toISOString()}] [Porter Worker] No authorized ADB device found; script was not started.`);
        finalResult = {
          status: "failed",
          errorMessage: "Phone not connected, run adb connect IP:PORT",
          attempts: attempt - 1,
          log: logs.slice(-50),
        };
        break;
      }
      console.info(`[${new Date().toISOString()}] [Porter Worker] ADB device is reachable; starting PowerShell automation.`);

      const result = await runCommand(
        "powershell.exe",
        scriptArguments(payload, stopsFile),
        {
          cwd: scrcpyFolder,
          env: childEnv,
          timeoutMs: SCRIPT_TIMEOUT_MS,
          cancelCheck: async () => {
            const state = await api(`/api/worker/porter-jobs/${encodeURIComponent(String(job.id))}/cancel-status`);
            return state.cancelRequested === true;
          },
          onStdoutLine: (line) => console.log(`[${new Date().toISOString()}] [PowerShell] ${redact(line, payload).slice(0, 1200)}`),
          onStderrLine: (line) => console.error(`[${new Date().toISOString()}] [PowerShell stderr] ${redact(line, payload).slice(0, 1200)}`),
        },
      );
      const cancelStatusAfterCommand = result.cancelled
        ? { cancelRequested: true }
        : await api(`/api/worker/porter-jobs/${encodeURIComponent(String(job.id))}/cancel-status`);
      if (result.cancelled || cancelStatusAfterCommand.cancelRequested === true) {
        try {
          await api(`/api/worker/porter-jobs/${encodeURIComponent(String(job.id))}/cancel-ack`, {
            method: "POST",
            body: JSON.stringify({ workerInstanceId: PORTER_WORKER_INSTANCE_ID }),
          });
        } catch (error) {
          console.error(`[${new Date().toISOString()}] [Porter Worker] Cancellation completed, but the server did not receive the acknowledgement.`, {
            jobId: String(job.id ?? ""),
            error: error instanceof Error ? error.message : String(error),
          });
        }
        console.info(`[${new Date().toISOString()}] [Porter Worker] Admin stopped the active PowerShell automation; worker and scrcpy remain connected.`, {
          jobId: String(job.id ?? ""),
          workerInstanceId: PORTER_WORKER_INSTANCE_ID,
        });
        if (stopsFile) {
          try { rmSync(stopsFile, { force: true }); } catch { /* best-effort temp cleanup */ }
        }
        return;
      }
      const attemptLog = outputLines(result, payload);
      logs.push(...attemptLog);
      const completedOnReviewScreen =
        result.code === 0 &&
        !result.timedOut &&
        /Done\. On the final Review Booking screen\./.test(result.stdout ?? "") &&
        !/STOPPED:/.test(result.stdout ?? "");
      console.info(`[${new Date().toISOString()}] [Porter Worker] Attempt ${attempt} finished`, {
        exitCode: result.code,
        timedOut: result.timedOut,
        reviewSuccessMarker: completedOnReviewScreen,
        stoppedMarker: /STOPPED:/.test(result.stdout ?? ""),
        retryBlocked: /RETRY BLOCKED:/.test(result.stdout ?? ""),
      });
      if (completedOnReviewScreen) {
        finalResult = {
          status: "ready_for_review",
          errorMessage: "",
          attempts: attempt,
          log: logs.slice(-50),
        };
        break;
      }

      if (result.timedOut) {
        finalResult = {
          status: "failed",
          errorMessage: "Porter automation timed out after 3 minutes. Check the phone before retrying.",
          attempts: attempt,
          log: logs.slice(-50),
        };
        break;
      }

      const stoppedLine = String(result.stdout ?? "").split(/\r?\n/).find((line) => line.includes("STOPPED:"));
      const retryBlocked = /RETRY BLOCKED:/.test(result.stdout ?? "");
      const failureMessage = stoppedLine
        ? redact(stoppedLine.replace(/^.*STOPPED:\s*/, "").trim(), payload)
        : result.code === 0
          ? "PowerShell finished without confirming the review screen. Check the phone before retrying."
          : `Porter automation failed (exit code ${result.code}). Check the phone before retrying.`;
      finalResult = {
        status: "failed",
        errorMessage: failureMessage.slice(0, 500),
        attempts: attempt,
        log: logs.slice(-50),
      };
      if (!retryBlocked && stoppedLine && attempt < 2 && phoneIsConnected(adbPath)) {
        console.log(`Job ${job.orderId}: automation did not reach review; trying once more.`);
        continue;
      }
      break;
    }

    if (!finalResult) {
      finalResult = {
        status: "failed",
        errorMessage: "Porter automation stopped before the review screen.",
        attempts: 1,
        log: logs.slice(-50),
      };
    }
    try {
      await report(job.id, {
        ...finalResult,
        failureStage: finalResult.status === "failed" ? "phone_automation" : "review_screen",
        payloadDiagnostics: payloadSummary,
      });
      console.info(`[${new Date().toISOString()}] [Porter Worker] Job result reported`, {
        jobId: String(job.id ?? ""),
        workerVersion: PORTER_WORKER_PROTOCOL_VERSION,
        workerInstanceId: PORTER_WORKER_INSTANCE_ID,
        orderRefs: String(job.orderId ?? "").split(",").map((value) => value.trim()).filter(Boolean),
        status: finalResult.status,
        workerVersion: PORTER_WORKER_PROTOCOL_VERSION,
        failureStage: finalResult.status === "failed" ? "phone_automation" : "review_screen",
        attempts: finalResult.attempts,
        errorMessage: finalResult.errorMessage || undefined,
        diagnosticLineCount: finalResult.log.length,
      });
    } catch {
      console.error(`[${new Date().toISOString()}] [Porter Worker] Could not report job result`, {
        jobId: String(job.id ?? ""),
        orderRefs: String(job.orderId ?? "").split(",").map((value) => value.trim()).filter(Boolean),
      });
    }
    if (stopsFile) {
      try { rmSync(stopsFile, { force: true }); } catch { /* best-effort temp cleanup */ }
    }
  }

  console.log("Porter worker started.", {
    workerProtocolVersion: PORTER_WORKER_PROTOCOL_VERSION,
    workerInstanceId: PORTER_WORKER_INSTANCE_ID,
  });
  let waitingForScrcpyFolderLogged = false;
  let queuePausedLogged = false;
  let processingBooking = false;
  let heartbeatInFlight = false;
  setInterval(async () => {
    if (!processingBooking || heartbeatInFlight) return;
    heartbeatInFlight = true;
    try {
      refreshScrcpyHealth();
      await api("/api/worker/porter-setup/heartbeat", {
        method: "POST",
        body: JSON.stringify({
          folderPath: scrcpyFolder,
          scrcpyActive: scrcpyIsActive,
          phoneConnected: scrcpyPhoneConnected,
          supportsScriptCancel: true,
        }),
      });
    } catch {
      // The normal polling loop reports API connectivity failures.
    } finally {
      heartbeatInFlight = false;
    }
  }, 5_000);
  while (true) {
    try {
      await syncPorterSetup();
      await exitIfWorkerNotRequested();
      const setupResult = await api("/api/worker/porter-setup/commands/next");
      if (setupResult.command) await processSetupCommand(setupResult.command);
      const workerState = await exitIfWorkerNotRequested();

      if (!adbPath) {
        queuePausedLogged = false;
        if (!waitingForScrcpyFolderLogged) {
          console.warn("Porter worker is waiting for a valid scrcpy folder. Set it in Admin → Porter Setup.");
          waitingForScrcpyFolderLogged = true;
        }
      } else if (workerState.automationQueuePaused === true) {
        waitingForScrcpyFolderLogged = false;
        if (!queuePausedLogged) {
          console.info("Porter queue is paused after Stop. Return the phone to Porter Home, then resume the queue in Orders or Porter Setup.");
        }
        queuePausedLogged = true;
      } else {
        waitingForScrcpyFolderLogged = false;
        queuePausedLogged = false;
        const result = await api("/api/worker/porter-jobs/next");
        if (result.job) {
          processingBooking = true;
          try {
            await processJob(result.job);
          } finally {
            processingBooking = false;
          }
        }
      }
    } catch (error) {
      console.error(`Porter worker could not poll the CRM: ${error.message}`);
    }
    await delay(POLL_MS);
  }
}

main().catch((error) => {
  console.error(`Porter worker cannot start: ${error.message}`);
  process.exitCode = 1;
});
