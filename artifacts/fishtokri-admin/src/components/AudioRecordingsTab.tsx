import { useCallback, useEffect, useState } from "react";
import { Download, FileAudio, FolderCog, HardDrive, Headphones, Play, RefreshCw } from "lucide-react";
import { apiFetch, getCurrentAdminScope } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";

type AudioRecording = {
  voiceNoteId: string;
  filename: string;
  size: number;
  modifiedAt: string;
  order: null | {
    orderId: string;
    customerName: string;
    phone: string;
    status: string;
    createdAt: string | null;
    deliveryDate: string | null;
  };
};

function getBase() {
  return import.meta.env.BASE_URL?.replace(/\/$/, "") || "";
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString();
}

function AudioRecordingPlayer({ recording }: { recording: AudioRecording }) {
  const [loading, setLoading] = useState(false);
  const [audioUrl, setAudioUrl] = useState("");
  const [audioExtension, setAudioExtension] = useState("");
  const [error, setError] = useState("");

  useEffect(() => () => {
    if (audioUrl) URL.revokeObjectURL(audioUrl);
  }, [audioUrl]);

  const handlePlay = async () => {
    if (!recording.order || loading) return;
    if (audioUrl) {
      const audio = document.getElementById(`audio-${recording.voiceNoteId}`) as HTMLAudioElement | null;
      await audio?.play().catch(() => undefined);
      return;
    }

    setLoading(true);
    setError("");
    try {
      const response = await fetch(`${getBase()}/api/order-voice-notes/${encodeURIComponent(recording.voiceNoteId)}`, {
        headers: { Authorization: `Bearer ${localStorage.getItem("fishtokri_token") || ""}` },
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.message || "Could not load this recording.");
      }
      const blob = await response.blob();
      if (!blob.size) throw new Error("This recording is empty.");
      const objectUrl = URL.createObjectURL(blob);
      setAudioExtension(response.headers.get("X-Voice-Note-Extension") || "");
      setAudioUrl(objectUrl);
      window.setTimeout(() => {
        const audio = document.getElementById(`audio-${recording.voiceNoteId}`) as HTMLAudioElement | null;
        if (audio) {
          audio.src = objectUrl;
          void audio.play().catch(() => undefined);
        }
      }, 0);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load this recording.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-w-[150px] flex-col items-start gap-1.5">
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => void handlePlay()}
        disabled={!recording.order || loading}
        className="h-8 gap-1.5 px-2 text-xs"
        title={recording.order ? "Play recording" : "This recording is not linked to an order"}
      >
        {loading ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
        {loading ? "Loading…" : audioUrl ? "Play again" : "Play recording"}
      </Button>
      <audio
        id={`audio-${recording.voiceNoteId}`}
        className={audioUrl ? "h-8 max-w-[260px]" : "hidden"}
        controls={Boolean(audioUrl)}
        preload="none"
        src={audioUrl || undefined}
      >
        Your browser does not support audio playback.
      </audio>
      {audioUrl && (
        <a
          href={audioUrl}
          download={`${recording.order?.orderId.replace(/[^a-z0-9_-]/gi, "") || "order"}-voice-note${audioExtension}`}
          className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline"
        >
          <Download className="h-3.5 w-3.5" />
          Download
        </a>
      )}
      {error && <span role="alert" className="max-w-56 text-xs text-red-600">{error}</span>}
    </div>
  );
}

export function AudioRecordingsTab({ subHubId }: { subHubId: string }) {
  const { toast } = useToast();
  const canConfigureDirectory = getCurrentAdminScope().role === "master_admin";
  const endpoint = `/api/sub-hubs/${subHubId}/menu/audio-recordings`;
  const [directory, setDirectory] = useState("");
  const [directoryDraft, setDirectoryDraft] = useState("");
  const [total, setTotal] = useState(0);
  const [recordings, setRecordings] = useState<AudioRecording[]>([]);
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
      setRecordings(Array.isArray(result.recordings) ? result.recordings : []);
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
      setRecordings(Array.isArray(result.recordings) ? result.recordings : []);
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
        <section className="overflow-hidden rounded-xl border border-gray-200">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 bg-slate-50 px-4 py-3">
            <div>
              <h3 className="text-sm font-semibold text-[#162B4D]">Available recordings</h3>
              <p className="mt-0.5 text-xs text-gray-500">{total} audio file{total === 1 ? "" : "s"} in this folder</p>
            </div>
          </div>
          <div className="hidden grid-cols-[minmax(170px,1fr)_minmax(200px,1.3fr)_120px_minmax(210px,260px)] gap-3 bg-white px-4 py-2 text-[10px] font-semibold uppercase tracking-wide text-gray-500 md:grid">
            <span>Recording</span><span>Order</span><span>Status</span><span>Playback</span>
          </div>
          <div className="divide-y divide-gray-100">
            {recordings.map((recording) => (
              <div
                key={recording.filename}
                className="flex flex-col gap-3 px-4 py-3 md:grid md:grid-cols-[minmax(170px,1fr)_minmax(200px,1.3fr)_120px_minmax(210px,260px)] md:items-center md:gap-3"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-700">
                    <FileAudio className="h-5 w-5" />
                  </span>
                  <div className="min-w-0">
                    <p className="break-all text-sm font-medium text-gray-800">{recording.filename}</p>
                    <p className="mt-0.5 text-xs text-gray-500">{formatBytes(recording.size)} · {formatDate(recording.modifiedAt)}</p>
                  </div>
                </div>
                <div className="min-w-0">
                  {recording.order ? (
                    <>
                      <p className="break-all text-sm font-semibold text-[#162B4D]">{recording.order.orderId}</p>
                      <p className="truncate text-xs text-gray-600">{recording.order.customerName || "Customer not recorded"}</p>
                      {recording.order.phone && <p className="text-xs text-gray-500">{recording.order.phone}</p>}
                      <p className="text-xs text-gray-500">Placed: {formatDate(recording.order.createdAt)}</p>
                      {recording.order.deliveryDate && <p className="text-xs text-gray-500">Delivery: {recording.order.deliveryDate}</p>}
                    </>
                  ) : (
                    <>
                      <p className="text-sm font-medium text-amber-700">No linked order</p>
                      <p className="break-all text-xs text-gray-500">Voice-note ID: {recording.voiceNoteId}</p>
                    </>
                  )}
                </div>
                <span className={`w-fit rounded-full px-2.5 py-1 text-xs font-medium capitalize ${recording.order ? "bg-blue-50 text-blue-700" : "bg-amber-50 text-amber-700"}`}>
                  {recording.order?.status.replaceAll("_", " ") || "Unlinked"}
                </span>
                <AudioRecordingPlayer recording={recording} />
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
