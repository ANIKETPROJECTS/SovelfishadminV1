import { useCallback, useEffect, useState } from "react";
import { FolderCog, HardDrive, Headphones, RefreshCw } from "lucide-react";
import { apiFetch, getCurrentAdminScope } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";

export function AudioRecordingsTab({ subHubId }: { subHubId: string }) {
  const { toast } = useToast();
  const canConfigureDirectory = getCurrentAdminScope().role === "master_admin";
  const endpoint = `/api/sub-hubs/${subHubId}/menu/audio-recordings`;
  const [directory, setDirectory] = useState("");
  const [directoryDraft, setDirectoryDraft] = useState("");
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");

  const load = useCallback(async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    try {
      const result = await apiFetch(endpoint);
      setDirectory(result.directory || "");
      setDirectoryDraft(result.directory || "");
      setTotal(Number(result.total) || 0);
      setLoadError("");
    } catch (error: any) {
      setLoadError(error.message || "Could not load the audio-recordings directory.");
    } finally {
      if (showSpinner) setLoading(false);
    }
  }, [endpoint]);

  useEffect(() => { void load(); }, [load]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const result = await apiFetch(`${endpoint}/directory`, {
        method: "PUT",
        body: JSON.stringify({ directory: directoryDraft }),
      });
      setDirectory(result.directory || "");
      setDirectoryDraft(result.directory || "");
      setTotal(Number(result.total) || 0);
      setLoadError("");
      toast({
        title: result.directory ? "Audio recordings directory saved" : "Audio recordings directory cleared",
        description: result.directory ? `${Number(result.total) || 0} recording file(s) found.` : undefined,
      });
    } catch (error: any) {
      toast({ title: "Could not save directory", description: error.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-gray-200 bg-slate-50 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-700">
              <FolderCog className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-[#162B4D]">Audio recordings directory</h3>
              <p className="mt-1 max-w-2xl text-xs leading-5 text-gray-500">
                Set the absolute VPS folder containing this sub-hub’s order voice recordings. The API service needs read and write access so it can play recordings and remove them when orders are completed.
              </p>
            </div>
          </div>
          {directory && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700">
              <HardDrive className="h-3.5 w-3.5" />
              {total} recording{total === 1 ? "" : "s"}
            </span>
          )}
        </div>

        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <div className="min-w-0 flex-1 space-y-1.5">
            <Label htmlFor={`audio-recordings-directory-${subHubId}`} className="text-xs font-medium text-gray-600">
              Directory path
            </Label>
            <Input
              id={`audio-recordings-directory-${subHubId}`}
              value={directoryDraft}
              onChange={(event) => setDirectoryDraft(event.target.value)}
              placeholder="/var/www/SovelfishfrontendV1/uploads/order-voice-notes"
              disabled={!canConfigureDirectory || saving}
              className="h-9 bg-white font-mono text-xs"
            />
          </div>
          {canConfigureDirectory && (
            <Button
              type="button"
              onClick={handleSave}
              disabled={saving || (directoryDraft.trim() === directory && !loadError)}
              className="mt-auto h-9 bg-[#1A56DB] hover:bg-[#1447B4]"
            >
              {saving ? "Checking…" : "Save directory"}
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            onClick={() => void load()}
            disabled={loading}
            className="mt-auto h-9"
          >
            <RefreshCw className={`mr-2 h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
        {!canConfigureDirectory && (
          <p className="mt-2 text-xs text-amber-700">Only a Master Admin can change this VPS path.</p>
        )}
        {directory && (
          <p className="mt-2 break-all text-[11px] text-gray-500">Configured for this sub-hub: {directory}</p>
        )}
        {loadError && (
          <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {loadError}
          </p>
        )}
      </section>

      {loading ? (
        <div className="rounded-xl border border-gray-100 px-4 py-12 text-center text-sm text-gray-400">
          Checking audio recordings directory…
        </div>
      ) : !directory ? (
        <div className="rounded-xl border border-dashed border-gray-300 px-4 py-12 text-center">
          <FolderCog className="mx-auto h-8 w-8 text-gray-300" />
          <p className="mt-3 text-sm font-medium text-gray-600">Set a VPS directory to connect order voice recordings</p>
          <p className="mt-1 text-xs text-gray-400">Each sub-hub can use its own folder. Files are matched by the voice-note ID on each order.</p>
        </div>
      ) : loadError ? null : total === 0 ? (
        <div className="rounded-xl border border-dashed border-gray-300 px-4 py-12 text-center">
          <Headphones className="mx-auto h-8 w-8 text-gray-300" />
          <p className="mt-3 text-sm font-medium text-gray-600">No audio recordings found in this folder</p>
          <p className="mt-1 break-all text-xs text-gray-400">Check that the saved path contains files named with their order voice-note UUID.</p>
        </div>
      ) : (
        <div className="rounded-xl border border-emerald-100 bg-emerald-50 px-4 py-4 text-sm text-emerald-800">
          This directory contains {total} audio recording file{total === 1 ? "" : "s"} available to matching orders.
        </div>
      )}
    </div>
  );
}
