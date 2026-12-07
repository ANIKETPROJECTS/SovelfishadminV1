import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ENV_FILE = path.join(SCRIPT_DIR, ".env");
const POLL_MS = 3_000;
const SCRIPT_TIMEOUT_MS = 180_000;
const SAFE_TEXT = /^[A-Za-z0-9 ,./-]+$/;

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
  for (const value of [payload?.Lat, payload?.Lng, payload?.House, payload?.RName, payload?.RPhone]) {
    const secret = String(value ?? "");
    if (secret.length > 0) output = output.split(secret).join("[redacted]");
  }
  return output;
}

function validatePayload(payload) {
  if (!payload || typeof payload !== "object") {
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

function runCommand(executable, args, options = {}) {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let pendingStdout = "";
    let pendingStderr = "";
    let timedOut = false;
    let settled = false;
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
      if (pendingStdout) options.onStdoutLine?.(pendingStdout);
      if (pendingStderr) options.onStderrLine?.(pendingStderr);
      resolve(result);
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
    child.on("error", (error) => {
      options.onStderrLine?.(error.message);
      finish({ code: 1, stdout, stderr: `${stderr}\n${error.message}`, timedOut });
    });
    child.on("close", (code) => {
      finish({ code: code ?? 1, stdout, stderr, timedOut });
    });
  });
}

function phoneIsConnected(adbPath) {
  const result = spawnSync(adbPath, ["devices"], {
    encoding: "utf8",
    timeout: 10_000,
    windowsHide: true,
    shell: false,
  });
  if (result.error || result.status !== 0) return false;
  return String(result.stdout ?? "")
    .split(/\r?\n/)
    .some((line) => /\sdevice\s*$/.test(line) && !/List of devices attached/.test(line));
}

function scriptArguments(payload) {
  return [
    "-NoProfile",
    "-ExecutionPolicy", "Bypass",
    "-File", path.join(SCRIPT_DIR, "porter.ps1"),
    "-Lat", String(payload.Lat),
    "-Lng", String(payload.Lng),
    "-House", String(payload.House),
    "-RName", String(payload.RName),
    "-RPhone", String(payload.RPhone),
    "-UseMyNumber", "False",
    "-SaveAs", "Home",
  ];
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
  const scrcpyFolder = path.resolve(String(process.env.SCRCPY_FOLDER ?? "").trim());
  if (!crmBaseUrl || !workerToken || !process.env.SCRCPY_FOLDER) {
    throw new Error("Set CRM_BASE_URL, WORKER_TOKEN, and SCRCPY_FOLDER in workers/porter/.env.");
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
  const adbPath = path.join(scrcpyFolder, "adb.exe");
  if (!existsSync(adbPath)) {
    throw new Error("SCRCPY_FOLDER must point to the folder containing adb.exe.");
  }
  const porterScript = path.join(SCRIPT_DIR, "porter.ps1");
  if (!existsSync(porterScript)) {
    throw new Error("porter.ps1 must be beside worker.mjs.");
  }
  const childEnv = {
    ...process.env,
    PATH: `${scrcpyFolder}${path.delimiter}${process.env.PATH ?? ""}`,
  };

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

  async function report(jobId, result) {
    await api(`/api/worker/porter-jobs/${encodeURIComponent(jobId)}/result`, {
      method: "POST",
      body: JSON.stringify(result),
    });
  }

  async function processJob(job) {
    const payload = job.payload;
    console.info(`[${new Date().toISOString()}] [Porter Worker] Claimed job ${job.id} for order ${job.orderId}.`);
    const invalid = validatePayload(payload);
    if (invalid) {
      await report(job.id, {
        status: "failed",
        errorMessage: invalid,
        attempts: 1,
        log: [],
      });
      console.log(`Job ${job.orderId}: failed validation; see the order in the admin app.`);
      return;
    }

    const logs = [];
    let finalResult = null;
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
        scriptArguments(payload),
        {
          cwd: scrcpyFolder,
          env: childEnv,
          timeoutMs: SCRIPT_TIMEOUT_MS,
          onStdoutLine: (line) => console.log(`[${new Date().toISOString()}] [PowerShell] ${redact(line, payload).slice(0, 1200)}`),
          onStderrLine: (line) => console.error(`[${new Date().toISOString()}] [PowerShell stderr] ${redact(line, payload).slice(0, 1200)}`),
        },
      );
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
      await report(job.id, finalResult);
      console.log(
        `Job ${job.orderId}: ${finalResult.status === "ready_for_review" ? "ready for your review on the phone" : "failed; check the admin order"}.`,
      );
    } catch {
      console.error(`Job ${job.orderId}: could not report its result to the CRM; check connectivity.`);
    }
  }

  console.log("Porter worker started. It makes outbound HTTPS requests only.");
  while (true) {
    try {
      const result = await api("/api/worker/porter-jobs/next");
      if (result.job) await processJob(result.job);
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
