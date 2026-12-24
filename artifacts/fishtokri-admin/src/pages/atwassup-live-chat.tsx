import { useQuery } from "@tanstack/react-query";
import { ExternalLink, MessageSquare, RefreshCw } from "lucide-react";

const BASE = import.meta.env.BASE_URL?.replace(/\/$/, "") || "";

async function fetchProviderUrl(): Promise<{ liveChatUrl: string }> {
  const buildTimeUrl = import.meta.env.VITE_ATWASSUP_LIVE_CHAT_URL?.trim();
  if (buildTimeUrl?.startsWith("https://")) {
    return { liveChatUrl: buildTimeUrl };
  }

  const token = localStorage.getItem("fishtokri_token") || "";
  const response = await fetch(`${BASE}/api/live-chat/provider-url`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw new Error(result.error || `Could not load AtWassup (${response.status})`);
  }

  const result = await response.json();
  const liveChatUrl = String(result?.liveChatUrl ?? "");
  if (!liveChatUrl.startsWith("https://")) {
    throw new Error("AtWassup returned an invalid Live Chat URL.");
  }
  return { liveChatUrl };
}

export default function AtWassupLiveChatPage() {
  const { data, error, isLoading, refetch, isFetching } = useQuery({
    queryKey: ["atwassup-live-chat-url"],
    queryFn: fetchProviderUrl,
    retry: false,
    staleTime: 5 * 60 * 1000,
  });

  return (
    <main className="flex h-full min-h-0 flex-col bg-white">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 px-4 py-3">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
            <MessageSquare className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-base font-semibold text-gray-900">AtWassup Live Chat</h1>
            <p className="text-xs text-gray-500">
              Sign in to AtWassup here if it asks; its login is separate from Admin.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void refetch()}
            disabled={isFetching}
            className="inline-flex items-center gap-2 rounded-md border border-gray-300 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${isFetching ? "animate-spin" : ""}`} aria-hidden="true" />
            Reload
          </button>
          {data && (
            <a
              href={data.liveChatUrl}
              target="_blank"
              rel="noopener noreferrer"
              referrerPolicy="no-referrer"
              className="inline-flex items-center gap-2 rounded-md bg-emerald-700 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-800"
            >
              Open in new tab
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
            </a>
          )}
        </div>
      </header>

      {isLoading && (
        <div className="flex flex-1 items-center justify-center text-sm text-gray-500">
          Connecting to AtWassup Live Chat…
        </div>
      )}

      {error && (
        <div role="alert" className="m-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-medium">AtWassup Live Chat could not be opened.</p>
          <p className="mt-1">{error instanceof Error ? error.message : "Check the server configuration and try again."}</p>
        </div>
      )}

      {data && (
        <iframe
          title="AtWassup Live Chat"
          src={data.liveChatUrl}
          referrerPolicy="no-referrer"
          allow="clipboard-read; clipboard-write"
          className="min-h-0 w-full flex-1 border-0 bg-white"
        />
      )}
    </main>
  );
}
