import { useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, FolderOpen, Loader2, Power, RotateCcw, Smartphone, Trash2, Wifi } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

type PorterSetupStatus = {
  folderPath: string;
  workerFolderPath: string;
  autoBookingEnabled: boolean;
  workerOnline: boolean;
  scrcpyActive: boolean;
  phoneConnected: boolean;
  desiredWorkerRunning: boolean;
  automationQueuePaused: boolean;
  automationActive: boolean;
  workerSupportsScriptCancel: boolean;
  launcherOnline: boolean;
  launcherLastSeen: string | null;
  launcherMessage: string;
  workerLastSeen: string | null;
  latestCommand: {
    id: string;
    type: "connect_mobile" | "disconnect_mobile" | string;
    status: "queued" | "running" | "succeeded" | "failed" | "cancelled" | string;
    message: string;
    cancelRequested?: boolean;
    createdAt: string | null;
    updatedAt: string | null;
  } | null;
};

function formatTime(value: string | null | undefined) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export default function PorterSetup() {
  const [setup, setSetup] = useState<PorterSetupStatus | null>(null);
  const [folderPath, setFolderPath] = useState("");
  const [toolsFolderPath, setToolsFolderPath] = useState("");
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [savingFolder, setSavingFolder] = useState(false);
  const [savingToolsFolder, setSavingToolsFolder] = useState(false);
  const [savingAutoBooking, setSavingAutoBooking] = useState(false);
  const [botEnabled, setBotEnabled] = useState<boolean | null>(null);
  const [savingBotStatus, setSavingBotStatus] = useState(false);
  const [botStatusError, setBotStatusError] = useState("");
  const [disconnecting, setDisconnecting] = useState(false);
  const [resumingQueue, setResumingQueue] = useState(false);
  const [cancellingConnection, setCancellingConnection] = useState(false);
  const [resettingConnection, setResettingConnection] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const folderEdited = useRef(false);
  const toolsFolderEdited = useRef(false);

  useEffect(() => {
    let active = true;
    const refresh = async (showError = false) => {
      try {
        const result = await apiFetch("/api/porter-jobs/setup") as PorterSetupStatus;
        if (!active) return;
        setSetup(result);
        if (!folderEdited.current) setFolderPath(result.folderPath || "");
        if (!toolsFolderEdited.current) setToolsFolderPath(result.workerFolderPath || "");
        setError((current) => showError ? "" : current);
      } catch (err) {
        if (active && showError) {
          setError(err instanceof Error ? err.message : "Could not load Porter setup.");
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    void refresh(true);
    const interval = window.setInterval(() => void refresh(false), 2_000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const refreshBotStatus = async () => {
      try {
        const result = await apiFetch("/api/whatsapp-bot/bot-status") as { enabled?: unknown };
        if (active) setBotEnabled(typeof result.enabled === "boolean" ? result.enabled : null);
      } catch {
        if (active) setBotEnabled(null);
      }
    };

    void refreshBotStatus();
    const interval = window.setInterval(() => void refreshBotStatus(), 15_000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, []);

  const setWhatsAppBotEnabled = async (enabled: boolean) => {
    setBotStatusError("");
    setSavingBotStatus(true);
    try {
      const result = await apiFetch("/api/whatsapp-bot/bot-status", {
        method: "PUT",
        body: JSON.stringify({ enabled }),
      }) as { enabled: boolean };
      setBotEnabled(result.enabled);
    } catch (err) {
      setBotStatusError(err instanceof Error ? err.message : "Could not update the WhatsApp bot.");
    } finally {
      setSavingBotStatus(false);
    }
  };

  const connectMobile = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    setNotice("");
    setConnecting(true);
    try {
      const result = await apiFetch("/api/porter-jobs/setup/connect", {
        method: "POST",
        body: JSON.stringify({ folderPath: folderPath.trim() }),
      }) as { folderPath: string };
      folderEdited.current = false;
      setFolderPath(result.folderPath);
      setNotice("Connection request sent. The worker is checking the phone connection.");
      const latest = await apiFetch("/api/porter-jobs/setup") as PorterSetupStatus;
      setSetup(latest);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the mobile connection.");
    } finally {
      setConnecting(false);
    }
  };

  const saveFolder = async () => {
    setError("");
    setNotice("");
    setSavingFolder(true);
    try {
      const result = await apiFetch("/api/porter-jobs/setup/folder", {
        method: "POST",
        body: JSON.stringify({ folderPath: folderPath.trim() }),
      }) as { folderPath: string };
      folderEdited.current = false;
      setFolderPath(result.folderPath);
      setSetup((current) => current ? { ...current, folderPath: result.folderPath } : current);
      setNotice("Folder location saved. It will remain saved until you change it and save again.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the folder location.");
    } finally {
      setSavingFolder(false);
    }
  };

  const clearFolder = async () => {
    if (!window.confirm("Clear the saved scrcpy folder location? You can enter it again later.")) return;
    setError("");
    setNotice("");
    setSavingFolder(true);
    try {
      await apiFetch("/api/porter-jobs/setup/folder", { method: "DELETE" });
      folderEdited.current = false;
      setFolderPath("");
      setSetup((current) => current ? { ...current, folderPath: "" } : current);
      setNotice("Saved folder location cleared. The worker will not restore its local fallback.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not clear the saved folder location.");
    } finally {
      setSavingFolder(false);
    }
  };

  const saveToolsFolder = async () => {
    setError("");
    setNotice("");
    setSavingToolsFolder(true);
    try {
      const result = await apiFetch("/api/porter-jobs/setup/worker-folder", {
        method: "POST",
        body: JSON.stringify({ workerFolderPath: toolsFolderPath.trim() }),
      }) as { workerFolderPath: string };
      toolsFolderEdited.current = false;
      setToolsFolderPath(result.workerFolderPath);
      setSetup((current) => current ? { ...current, workerFolderPath: result.workerFolderPath } : current);
      setNotice("Tools folder saved. The launcher will use it for worker.mjs.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the Tools folder location.");
    } finally {
      setSavingToolsFolder(false);
    }
  };

  const clearToolsFolder = async () => {
    if (!window.confirm("Clear the saved Tools folder location? Automatic worker startup will be disabled.")) return;
    setError("");
    setNotice("");
    setSavingToolsFolder(true);
    try {
      await apiFetch("/api/porter-jobs/setup/worker-folder", { method: "DELETE" });
      toolsFolderEdited.current = false;
      setToolsFolderPath("");
      setSetup((current) => current ? { ...current, workerFolderPath: "" } : current);
      setNotice("Saved Tools folder location cleared.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not clear the Tools folder location.");
    } finally {
      setSavingToolsFolder(false);
    }
  };

  const setAutoBooking = async (enabled: boolean) => {
    setError("");
    setNotice("");
    setSavingAutoBooking(true);
    try {
      const result = await apiFetch("/api/porter-jobs/setup/auto-booking", {
        method: "POST",
        body: JSON.stringify({ enabled }),
      }) as { autoBookingEnabled: boolean };
      setSetup((current) => current ? { ...current, autoBookingEnabled: result.autoBookingEnabled } : current);
      setNotice(result.autoBookingEnabled
        ? "Automatic Porter booking is enabled. Eligible orders will start the phone workflow when accepted."
        : "Automatic Porter booking is disabled. Orders can be accepted normally without starting the phone workflow.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update automatic Porter booking.");
    } finally {
      setSavingAutoBooking(false);
    }
  };

  const stopConnecting = async () => {
    setError("");
    setNotice("");
    setCancellingConnection(true);
    try {
      const result = await apiFetch("/api/porter-jobs/setup/cancel", { method: "POST" }) as {
        status: string;
        message: string;
      };
      setNotice(result.message);
      const latest = await apiFetch("/api/porter-jobs/setup") as PorterSetupStatus;
      setSetup(latest);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not stop the connection attempt.");
    } finally {
      setCancellingConnection(false);
    }
  };

  const stopConnection = async () => {
    setError("");
    setNotice("");
    setDisconnecting(true);
    try {
      await apiFetch("/api/porter-jobs/setup/disconnect", { method: "POST" });
      setNotice("Stop request sent. The visible scrcpy window and worker will close shortly.");
      const latest = await apiFetch("/api/porter-jobs/setup") as PorterSetupStatus;
      setSetup(latest);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not stop the scrcpy connection.");
    } finally {
      setDisconnecting(false);
    }
  };

  const resumeQueue = async () => {
    if (!window.confirm(
      "Resume Porter jobs only after returning the phone to Porter Home and confirming the stopped booking was not submitted.",
    )) return;
    setError("");
    setNotice("");
    setResumingQueue(true);
    try {
      const result = await apiFetch("/api/porter-jobs/setup/resume", {
        method: "POST",
      }) as { resumed: boolean };
      const latest = await apiFetch("/api/porter-jobs/setup") as PorterSetupStatus;
      setSetup(latest);
      setNotice(result.resumed
        ? "Porter queue resumed. The phone connection stayed open."
        : "The Porter queue is already active.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not resume the Porter queue.");
    } finally {
      setResumingQueue(false);
    }
  };

  const resetConnection = async () => {
    if (!window.confirm(
      "Reset the Porter connection state? This cancels pending connection requests and asks the Windows worker to stop. You may need to reconnect the phone afterward.",
    )) return;
    setError("");
    setNotice("");
    setResettingConnection(true);
    try {
      const result = await apiFetch("/api/porter-jobs/setup/reset", {
        method: "POST",
      }) as { message: string };
      const latest = await apiFetch("/api/porter-jobs/setup") as PorterSetupStatus;
      setSetup(latest);
      setNotice(result.message || "Connection state reset. You can connect again when the launcher is online.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reset the Porter connection.");
    } finally {
      setResettingConnection(false);
    }
  };

  const command = setup?.latestCommand;
  const commandPending = command?.status === "queued" || command?.status === "running";
  const showResetConnection = commandPending ||
    setup?.desiredWorkerRunning === true ||
    setup?.scrcpyActive === true ||
    setup?.phoneConnected === true;
  const pendingLabel = disconnecting || command?.type === "disconnect_mobile" ? "Stopping…" : "Connecting…";
  const commandMessage = !command
    ? ""
    : commandPending
      ? command.type === "disconnect_mobile"
        ? "Stopping connection…"
        : command.cancelRequested
          ? "Stopping connection attempt…"
        : setup?.launcherMessage
          ? `Launcher issue: ${setup.launcherMessage}`
        : command.status === "queued"
          ? "Connection in process; waiting for the Windows worker to start."
          : "Connection in process; checking phone reachability."
      : command.status === "failed"
        ? `Connection failed. ${command.message}`
        : command.status === "cancelled"
          ? "Connection attempt stopped. You can connect again when ready."
        : command.type === "disconnect_mobile"
          ? "Connection stopped. Please try again when ready."
          : setup?.scrcpyActive && setup.phoneConnected
            ? "Connection successful. The phone is reachable."
            : setup?.scrcpyActive
              ? "The phone connection was lost. Stop the session, then try again."
              : setup?.workerOnline
                ? "Connection stopped. Please try again."
                : "Worker offline; connection status is unavailable.";

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header>
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#000035] text-white">
            <Smartphone className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-[#162B4D]">Porter Setup</h1>
            <p className="mt-1 text-sm text-slate-600">Connect the Android phone through the Windows Porter worker.</p>
          </div>
        </div>
      </header>

      <Card className="border-slate-200 shadow-sm">
        <CardHeader>
          <CardTitle className="text-lg text-[#162B4D]">Automatic Porter booking</CardTitle>
          <CardDescription>
            Choose whether accepting an eligible order should start the Porter phone workflow automatically.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex items-center justify-between gap-4">
          <div className="space-y-1">
            <Label htmlFor="porter-auto-booking">Start Porter workflow after order acceptance</Label>
            <p className="text-xs text-slate-500">
              When off, orders are still accepted normally. Existing or manually started Porter jobs are not cancelled.
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span className="text-sm text-slate-600">
              {savingAutoBooking ? "Saving…" : setup?.autoBookingEnabled === false ? "Off" : "On"}
            </span>
            <Switch
              id="porter-auto-booking"
              checked={setup?.autoBookingEnabled !== false}
              disabled={loading || savingAutoBooking}
              onCheckedChange={(enabled) => void setAutoBooking(enabled)}
              aria-label="Start Porter workflow automatically after accepting an order"
            />
          </div>
        </CardContent>
      </Card>

      <Card className="border-slate-200 shadow-sm">
        <CardHeader>
          <CardTitle className="text-lg text-[#162B4D]">WhatsApp chat bot</CardTitle>
          <CardDescription>
            Turn off automated customer replies while staff handle chats. Staff can still reply from Live Chat.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          <div className="flex items-center justify-between gap-4">
            <div className="space-y-1">
              <Label htmlFor="whatsapp-chat-bot">Allow the bot to reply to customers</Label>
              <p className="text-xs text-slate-500">
                When off, new customer messages are ignored and the bot will not send automated replies.
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span className="text-sm text-slate-600">
                {botEnabled === null ? "Unavailable" : savingBotStatus ? "Saving…" : botEnabled ? "On" : "Off"}
              </span>
              <Switch
                id="whatsapp-chat-bot"
                checked={botEnabled === true}
                disabled={botEnabled === null || savingBotStatus}
                onCheckedChange={(enabled) => void setWhatsAppBotEnabled(enabled)}
                aria-label="Allow the WhatsApp bot to reply to customers"
              />
            </div>
          </div>
          {botStatusError && <p role="alert" className="text-sm text-red-600">{botStatusError}</p>}
        </CardContent>
      </Card>

      <Card className="border-slate-200 shadow-sm">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg text-[#162B4D]">
            <FolderOpen className="h-5 w-5" />
            Tools folder
          </CardTitle>
          <CardDescription>
            Enter the Windows folder containing worker.mjs. The Porter launcher starts and stops the worker for each phone connection.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-2">
            <Label htmlFor="porter-worker-folder">Folder location</Label>
            <Input
              id="porter-worker-folder"
              value={toolsFolderPath}
              onChange={(event) => {
                toolsFolderEdited.current = true;
                setToolsFolderPath(event.target.value);
              }}
              placeholder="Example: C:\\Tools"
              autoComplete="off"
              spellCheck={false}
              aria-describedby="porter-worker-folder-help"
            />
            <p id="porter-worker-folder-help" className="text-xs text-slate-500">
              Save this once. The local launcher must stay running on Windows; set it to start at sign-in in Task Scheduler.
            </p>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={savingToolsFolder || setup?.desiredWorkerRunning || !toolsFolderEdited.current || !toolsFolderPath.trim() || loading}
              onClick={() => void saveToolsFolder()}
            >
              {savingToolsFolder && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {savingToolsFolder ? "Saving…" : "Save Tools folder"}
            </Button>
            {setup?.workerFolderPath && (
              <Button
                type="button"
                variant="outline"
                disabled={savingToolsFolder || commandPending || setup.desiredWorkerRunning}
                onClick={() => void clearToolsFolder()}
              >
                <Trash2 className="mr-2 h-4 w-4" />
                Clear saved location
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      <Card className="border-slate-200 shadow-sm">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg text-[#162B4D]">
            <FolderOpen className="h-5 w-5" />
            scrcpy folder
          </CardTitle>
          <CardDescription>
            Enter the full Windows path to the folder containing scrcpy.exe and adb.exe.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={connectMobile} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="porter-scrcpy-folder">Folder location</Label>
              <Input
                id="porter-scrcpy-folder"
                value={folderPath}
                onChange={(event) => {
                  folderEdited.current = true;
                  setFolderPath(event.target.value);
                }}
                placeholder="Example: C:\\Tools\\scrcpy-win64-v5.0.1"
                autoComplete="off"
                spellCheck={false}
                aria-describedby="porter-folder-help"
              />
              <p id="porter-folder-help" className="text-xs text-slate-500">
                Save it once to keep it across reloads and worker restarts. Connect Mobile also saves the current path.
              </p>
            </div>

            <div className="rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-blue-950">
              <div className="flex items-start gap-3">
                <Wifi className="mt-0.5 h-4 w-4 shrink-0" />
                <p>
                  Turn on <strong>Wireless debugging</strong> on your phone first. If this PC was paired before and the phone is reachable on the same network, scrcpy should reuse the saved ADB connection without asking for the IP or pairing code again.
                </p>
              </div>
            </div>

            {error && (
              <div role="alert" className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}
            {notice && (
              <div role="status" className="flex items-start gap-2 rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{notice}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-sm">
                {loading ? (
                  <span className="text-slate-500">Checking worker status…</span>
                ) : !setup?.launcherOnline ? (
                  <span className="font-medium text-amber-700">Launcher offline · start launcher.mjs on the Windows PC</span>
                ) : setup?.launcherMessage ? (
                  <span className="font-medium text-red-700">Launcher issue · {setup.launcherMessage}</span>
                ) : setup?.workerOnline ? (
                  <span className="font-medium text-emerald-700">
                    Launcher online · Worker online · {setup.scrcpyActive
                      ? setup.phoneConnected ? "connection active" : "phone not reachable"
                      : "not connected"}
                    {setup.workerLastSeen ? ` · checked ${formatTime(setup.workerLastSeen)}` : ""}
                    {setup.automationQueuePaused ? " · booking queue paused" : ""}
                  </span>
                ) : setup?.desiredWorkerRunning ? (
                  <span className="font-medium text-blue-700">Launcher online · starting worker.mjs…</span>
                ) : (
                  <span className="font-medium text-slate-600">Launcher online · worker starts when you connect</span>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                disabled={savingFolder || setup?.desiredWorkerRunning || !folderEdited.current || !folderPath.trim() || loading}
                  onClick={() => void saveFolder()}
                >
                  {savingFolder && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  {savingFolder ? "Saving…" : "Save location"}
                </Button>
                {setup?.folderPath && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={savingFolder || commandPending || setup?.desiredWorkerRunning}
                    onClick={() => void clearFolder()}
                  >
                    <Trash2 className="mr-2 h-4 w-4" />
                    Clear saved location
                  </Button>
                )}
                <Button
                  type="submit"
                  disabled={
                    connecting ||
                    disconnecting ||
                    loading ||
                    commandPending ||
                    setup?.scrcpyActive ||
                    setup?.desiredWorkerRunning ||
                    !setup?.launcherOnline ||
                    !toolsFolderPath.trim() ||
                    !folderPath.trim()
                  }
                  className="bg-[#1A56DB] text-white hover:bg-[#1447B4]"
                >
                  {connecting || disconnecting || commandPending ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Smartphone className="mr-2 h-4 w-4" />
                  )}
                  {commandPending || disconnecting ? pendingLabel : connecting ? "Sending request…" : setup?.scrcpyActive ? "Mobile Connected" : "Connect Mobile"}
                </Button>
                {setup?.automationQueuePaused && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={resumingQueue || setup.automationActive || !setup.workerOnline || !setup.phoneConnected || !setup.workerSupportsScriptCancel}
                    onClick={() => void resumeQueue()}
                    className="border-blue-300 text-blue-800 hover:bg-blue-50"
                  >
                    {resumingQueue ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <RotateCcw className="mr-2 h-4 w-4" />
                    )}
                    {resumingQueue
                      ? "Resuming…"
                      : setup.automationActive
                        ? "Stopping current automation…"
                        : "Resume queue"}
                  </Button>
                )}
                {command?.type === "connect_mobile" && commandPending && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={cancellingConnection}
                    onClick={() => void stopConnecting()}
                  >
                    {cancellingConnection ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <Power className="mr-2 h-4 w-4" />
                    )}
                    {cancellingConnection ? "Stopping…" : "Stop connecting"}
                  </Button>
                )}
                {(setup?.scrcpyActive || setup?.desiredWorkerRunning) && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={commandPending || connecting || disconnecting}
                    onClick={() => void stopConnection()}
                  >
                    {disconnecting || (command?.type === "disconnect_mobile" && commandPending) ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <Power className="mr-2 h-4 w-4" />
                    )}
                    Stop connection
                  </Button>
                )}
                {showResetConnection && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={resettingConnection}
                    onClick={() => void resetConnection()}
                    className="border-amber-300 text-amber-800 hover:bg-amber-50 hover:text-amber-900"
                  >
                    {resettingConnection ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <RotateCcw className="mr-2 h-4 w-4" />
                    )}
                    {resettingConnection ? "Resetting…" : "Reset connection"}
                  </Button>
                )}
              </div>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card className="border-slate-200 shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="text-base text-[#162B4D]">Connection request</CardTitle>
          <CardDescription>
            The launcher starts worker.mjs when you connect. Its Command Prompt stays hidden while the scrcpy phone window remains visible. Stopping the connection closes both; stopping one running booking keeps the connection open.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {setup?.automationQueuePaused && (
            <div role="status" className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
              <p className="font-semibold">
                {setup.automationActive
                  ? "Porter queue paused; stopping the current automation."
                  : "Porter queue paused; phone connection is still active."}
              </p>
              <p className="mt-1">
                {setup.automationActive
                  ? "Keep the phone connected while the worker stops the current automation."
                  : "Return Porter to Home and verify no booking was submitted, then choose Resume queue."}
              </p>
            </div>
          )}
          {setup?.scrcpyActive && setup.phoneConnected && (
            <div role="status" className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
              <p className="font-semibold">Before starting a booking</p>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                <li>Open the Porter app on the phone and leave it on the Home page.</li>
                <li>Leave the phone undisturbed while the worker is running.</li>
                <li>Keep it connected to reliable power; a power bank is recommended.</li>
              </ul>
            </div>
          )}
          {command ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-50 p-4">
              <div>
                <p className="font-medium text-slate-800">{commandMessage}</p>
                {command.updatedAt && (
                  <p className="mt-1 text-xs text-slate-500">Updated {formatTime(command.updatedAt)}</p>
                )}
              </div>
            </div>
          ) : (
            <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">
              No mobile connection request has been sent yet.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
