import { useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, FolderOpen, Loader2, Power, Smartphone, Trash2, Wifi } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

type PorterSetupStatus = {
  folderPath: string;
  workerOnline: boolean;
  scrcpyActive: boolean;
  phoneConnected: boolean;
  workerLastSeen: string | null;
  latestCommand: {
    id: string;
    type: "connect_mobile" | "disconnect_mobile" | string;
    status: "queued" | "running" | "succeeded" | "failed" | string;
    message: string;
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
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [savingFolder, setSavingFolder] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const folderEdited = useRef(false);

  useEffect(() => {
    let active = true;
    const refresh = async (showError = false) => {
      try {
        const result = await apiFetch("/api/porter-jobs/setup") as PorterSetupStatus;
        if (!active) return;
        setSetup(result);
        if (!folderEdited.current) setFolderPath(result.folderPath || "");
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

  const stopConnection = async () => {
    setError("");
    setNotice("");
    setDisconnecting(true);
    try {
      await apiFetch("/api/porter-jobs/setup/disconnect", { method: "POST" });
      setNotice("Stop request sent. The hidden scrcpy process will close shortly.");
      const latest = await apiFetch("/api/porter-jobs/setup") as PorterSetupStatus;
      setSetup(latest);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not stop the scrcpy connection.");
    } finally {
      setDisconnecting(false);
    }
  };

  const command = setup?.latestCommand;
  const commandPending = command?.status === "queued" || command?.status === "running";
  const pendingLabel = disconnecting || command?.type === "disconnect_mobile" ? "Stopping…" : "Connecting…";
  const commandMessage = !command
    ? ""
    : commandPending
      ? command.type === "disconnect_mobile"
        ? "Stopping connection…"
        : command.status === "queued"
          ? "Connection in process; waiting for the Windows worker."
          : "Connection in process; checking phone reachability."
      : command.status === "failed"
        ? `Connection failed. ${command.message}`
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
                ) : setup?.workerOnline ? (
                  <span className="font-medium text-emerald-700">
                    Worker online · {setup.scrcpyActive
                      ? setup.phoneConnected ? "connection active" : "phone not reachable"
                      : "not connected"}
                    {setup.workerLastSeen ? ` · checked ${formatTime(setup.workerLastSeen)}` : ""}
                  </span>
                ) : (
                  <span className="font-medium text-amber-700">Worker offline · start worker.mjs on the Windows PC</span>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={savingFolder || !folderEdited.current || !folderPath.trim() || loading}
                  onClick={() => void saveFolder()}
                >
                  {savingFolder && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  {savingFolder ? "Saving…" : "Save location"}
                </Button>
                {setup?.folderPath && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={savingFolder || commandPending}
                    onClick={() => void clearFolder()}
                  >
                    <Trash2 className="mr-2 h-4 w-4" />
                    Clear saved location
                  </Button>
                )}
                <Button
                  type="submit"
                  disabled={connecting || disconnecting || loading || commandPending || setup?.scrcpyActive || !folderPath.trim()}
                  className="bg-[#1A56DB] text-white hover:bg-[#1447B4]"
                >
                  {connecting || disconnecting || commandPending ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Smartphone className="mr-2 h-4 w-4" />
                  )}
                  {commandPending || disconnecting ? pendingLabel : connecting ? "Sending request…" : setup?.scrcpyActive ? "Mobile Connected" : "Connect Mobile"}
                </Button>
                {setup?.scrcpyActive && (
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
              </div>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card className="border-slate-200 shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="text-base text-[#162B4D]">Connection request</CardTitle>
          <CardDescription>
            The Windows worker runs scrcpy in the background with no Command Prompt or phone-mirroring window. Phone reachability is checked every few seconds.
          </CardDescription>
        </CardHeader>
        <CardContent>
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
