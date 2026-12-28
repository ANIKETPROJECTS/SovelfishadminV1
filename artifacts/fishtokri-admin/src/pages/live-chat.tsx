import { useState, useEffect, useRef, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Search, RefreshCw, Send, MessageSquare, Check, CheckCheck,
  Clock, X, ChevronLeft, Phone, AlertCircle, Power,
  Image, Video, FileText, Music2, Smile,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";

const BASE = import.meta.env.BASE_URL?.replace(/\/$/, "") || "";

function getToken() { return localStorage.getItem("fishtokri_token") || ""; }

async function apiFetch(path: string, opts?: RequestInit) {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: {
      Authorization: `Bearer ${getToken()}`,
      ...(opts?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `Request failed (${res.status})`);
  }
  return res.json();
}

async function apiBlobFetch(path: string) {
  const res = await fetch(`${BASE}${path}`, {
    headers: { Authorization: `Bearer ${getToken()}` },
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `Request failed (${res.status})`);
  }
  return res.blob();
}

// ── Types ─────────────────────────────────────────────────────────────────────

type TemplateVariables = Record<string, unknown> | unknown[] | string;

interface MessageMedia {
  id?: string;
  mime_type?: string;
  caption?: string;
  filename?: string;
  url?: string;
  cloudUrl?: string;
}

interface MessageReaction {
  emoji?: string;
  message_id?: string;
  messageId?: string;
}

interface Contact {
  id: string;
  number: string;
  name: string;
  chatstate: string;
  windowOpen?: boolean;
  unread?: number;
  lastmessage?: {
    timestamp: string;
    template?: string;
    type?: string;
    text?: { body: string };
    variables?: TemplateVariables;
    image?: MessageMedia;
    video?: MessageMedia;
    audio?: MessageMedia;
    document?: MessageMedia;
    sticker?: MessageMedia;
    reaction?: MessageReaction | string;
    emoji?: string;
    status?: string;
    from?: string;
  };
}

interface Message {
  id: string;
  timestamp: string;
  direction?: "INBOUND" | "OUTBOUND";
  template?: string;
  status?: string;
  type?: string;
  from?: string;
  from_user_id?: string;
  text?: { body: string };
  variables?: TemplateVariables;
  image?: MessageMedia;
  video?: MessageMedia;
  document?: MessageMedia;
  audio?: MessageMedia;
  sticker?: MessageMedia;
  reaction?: MessageReaction | string;
  emoji?: string;
  cloudUrl?: string;
  cloudId?: string;
  newMessage?: boolean;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function formatTime(ts: string) {
  if (!ts) return "";
  const d = new Date(ts);
  const now = new Date();
  const diffDays = Math.floor((now.getTime() - d.getTime()) / 86400000);
  if (diffDays === 0) return d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true });
  if (diffDays === 1) return "Yesterday";
  if (diffDays < 7) return d.toLocaleDateString("en-IN", { weekday: "short" });
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
}

function formatFullTime(ts: string) {
  if (!ts) return "";
  return new Date(ts).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true });
}

function getInitials(name: string) {
  return (name || "?").split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase();
}

function parseTemplateVariables(variables?: TemplateVariables): Record<string, unknown> | unknown[] {
  if (Array.isArray(variables)) return variables;
  if (typeof variables === "string") {
    try {
      const parsed = JSON.parse(variables);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }
  return variables && typeof variables === "object" ? variables : {};
}

function renderTemplateBody(body: string | undefined, variables?: TemplateVariables): string | null {
  if (!body) return null;

  const parsedVariables = parseTemplateVariables(variables);
  const rendered = body.replace(/\{\{\s*(?:body)?(\d+)\s*\}\}/gi, (placeholder, index: string) => {
    const value = Array.isArray(parsedVariables)
      ? parsedVariables[Number(index) - 1]
      : parsedVariables[`body${index}`] ?? parsedVariables[index];
    return value === undefined || value === null ? placeholder : String(value);
  });

  // If the provider has no saved values for a placeholder, don't show template syntax
  // to agents; the caller can fall back to the template name instead.
  return /\{\{\s*(?:body)?\d+\s*\}\}/i.test(rendered) ? null : rendered;
}

function getTemplateVariableNumbers(body?: string | null): number[] {
  if (!body) return [];
  return [...new Set(
    [...body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((match) => Number(match[1])),
  )].sort((a, b) => a - b);
}

function getReactionEmoji(reaction?: MessageReaction | string, fallbackEmoji?: string): string {
  if (typeof reaction === "string") return reaction;
  return reaction?.emoji || fallbackEmoji || "";
}

const AVATAR_COLORS = [
  "bg-teal-500", "bg-purple-500", "bg-blue-500", "bg-green-500",
  "bg-amber-500", "bg-pink-500", "bg-indigo-500", "bg-rose-500",
];
function avatarColor(str: string) {
  let h = 0; for (let i = 0; i < str.length; i++) h = str.charCodeAt(i) + ((h << 5) - h);
  return AVATAR_COLORS[Math.abs(h) % AVATAR_COLORS.length];
}

function lastMessagePreview(c: Contact, templateMap: Record<string, string> = {}): string {
  const lm = c.lastmessage;
  if (!lm) return "";
  if (lm.text?.body) {
    const renderedBody = renderTemplateBody(lm.text.body, lm.variables);
    if (renderedBody) return renderedBody.slice(0, 55);
    if (lm.template) return `📋 ${lm.template}`;
  }
  const type = (lm.type || "").toLowerCase();
  if (type === "reaction" || lm.reaction) {
    return `Reacted ${getReactionEmoji(lm.reaction, lm.emoji) || "to a message"}`;
  }
  if (type === "image") return "📷 Image";
  if (type === "video") return "🎥 Video";
  if (type === "audio") return "🎵 Audio";
  if (type === "document") return `📄 ${lm.document?.filename || "Document"}`;
  if (type === "sticker") return "🖼️ Sticker";
  if (lm.template) {
    const body = renderTemplateBody(templateMap[lm.template], lm.variables);
    if (body) return body.split("\n")[0].slice(0, 55); // first line of rendered template body
    return `📋 ${lm.template}`;
  }
  return "";
}

const STATE_META: Record<string, { label: string; color: string; bg: string }> = {
  SENT:   { label: "Sent",     color: "text-blue-700",  bg: "bg-blue-100"  },
  OPEN:   { label: "Open",     color: "text-green-700", bg: "bg-green-100" },
  CLOSED: { label: "Closed",  color: "text-gray-600",  bg: "bg-gray-100"  },
};
function sm(s: string) { return STATE_META[s] ?? { label: s, color: "text-gray-600", bg: "bg-gray-100" }; }

// ── Tick badge ────────────────────────────────────────────────────────────────

function Ticks({ status }: { status?: string }) {
  if (status === "delivered" || status === "read" || status === "accepted")
    return <CheckCheck className="w-3.5 h-3.5 text-blue-400 flex-shrink-0" />;
  if (status === "sent")
    return <Check className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" />;
  return <Clock className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" />;
}

type MediaKind = "image" | "video" | "document" | "audio" | "sticker";

function getMediaKind(msg: Message): MediaKind | null {
  const type = (msg.type || "").toLowerCase();
  if (msg.sticker || type === "sticker") return "sticker";
  if (msg.image || type === "image") return "image";
  if (msg.video || type === "video") return "video";
  if (msg.audio || type === "audio") return "audio";
  if (msg.document || type === "document") return "document";
  return null;
}

function getMediaDescriptor(msg: Message, kind: MediaKind): MessageMedia | undefined {
  if (kind === "image") return msg.image;
  if (kind === "video") return msg.video;
  if (kind === "audio") return msg.audio;
  if (kind === "document") return msg.document;
  return msg.sticker;
}

// ── Message bubble ─────────────────────────────────────────────────────────────

function MediaPreview({ msg }: { msg: Message }) {
  const kind = getMediaKind(msg);
  const media = kind ? getMediaDescriptor(msg, kind) : undefined;
  const mediaId = media?.id || msg.cloudId;
  const cloudUrl = media?.cloudUrl || msg.cloudUrl || "";
  const directUrl = media?.url || cloudUrl;
  const caption = media?.caption || "";
  const filename = media?.filename || "Document";
  const [isNearViewport, setIsNearViewport] = useState(false);
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    if (!("IntersectionObserver" in window)) {
      setIsNearViewport(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setIsNearViewport(true);
          observer.disconnect();
        }
      },
      { rootMargin: "300px" },
    );
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!isNearViewport || !mediaId) return;
    let active = true;
    let objectUrl: string | null = null;
    setLoading(true);
    setLoadError(false);
    setMediaUrl(null);
    const cloudUrlQuery = cloudUrl ? `?cloudUrl=${encodeURIComponent(cloudUrl)}` : "";
    apiBlobFetch(`/api/live-chat/media/${encodeURIComponent(mediaId)}${cloudUrlQuery}`)
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setMediaUrl(objectUrl);
      })
      .catch(() => {
        if (active) setLoadError(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [isNearViewport, mediaId, cloudUrl]);

  if (!kind) return null;
  const isImage = kind === "image" || kind === "sticker";
  const displayedUrl = mediaUrl || (loadError ? directUrl : (!mediaId ? directUrl : ""));
  const label = kind === "image" ? "Image" : kind === "video" ? "Video" : kind === "audio" ? "Audio" : kind === "sticker" ? "Sticker" : filename;
  const Icon = kind === "image" || kind === "sticker" ? Image
    : kind === "video" ? Video
      : kind === "audio" ? Music2
        : FileText;

  return (
    <div ref={containerRef} className="max-w-[260px]">
      {displayedUrl && isImage && (
        <img
          src={displayedUrl}
          alt={kind === "sticker" ? "WhatsApp sticker" : "Image"}
          loading="lazy"
          className={kind === "sticker" ? "max-w-[180px] max-h-[180px] object-contain" : "max-w-[240px] max-h-[320px] rounded-lg object-contain"}
        />
      )}
      {displayedUrl && kind === "video" && (
        <video src={displayedUrl} controls preload="metadata" className="max-w-[240px] max-h-[320px] rounded-lg" />
      )}
      {displayedUrl && kind === "audio" && (
        <audio src={displayedUrl} controls preload="none" className="max-w-[240px]" />
      )}
      {displayedUrl && kind === "document" && (
        <a href={displayedUrl} download={filename} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 bg-black/5 rounded-lg px-3 py-2">
          <FileText className="w-4 h-4 text-gray-500 flex-shrink-0" />
          <span className="text-[12px] text-blue-700 underline break-all">{filename}</span>
        </a>
      )}
      {!displayedUrl && (
        <div className="flex items-center gap-2 bg-black/5 rounded-lg px-3 py-2">
          <Icon className="w-4 h-4 text-gray-500 flex-shrink-0" />
          <span className="text-[12px] text-gray-700">
            {loading ? `Loading ${label.toLowerCase()}…` : loadError ? `${label} unavailable` : label}
          </span>
        </div>
      )}
      {caption && <p className="text-[12px] text-gray-700 mt-1 break-words">{caption}</p>}
    </div>
  );
}

function MessageBubble({ msg, contactName, templateMap = {} }: { msg: Message; contactName: string; templateMap?: Record<string, string> }) {
  const isInbound = msg.direction
    ? msg.direction === "INBOUND"
    : !!msg.from || !!msg.from_user_id;
  const isTemplate = !!msg.template && !msg.from;
  const hasMedia = !!getMediaKind(msg);
  const time = formatFullTime(msg.timestamp);
  const isReaction = (msg.type || "").toLowerCase() === "reaction" || !!msg.reaction;
  const reactionEmoji = getReactionEmoji(msg.reaction, msg.emoji);

  if (isReaction) {
    return (
      <div className={isInbound ? "flex items-end gap-2 mb-2" : "flex justify-end mb-2"}>
        {isInbound && (
          <div className={`w-6 h-6 rounded-full flex items-center justify-center text-white text-[9px] font-bold flex-shrink-0 ${avatarColor(contactName)}`}>
            {getInitials(contactName)}
          </div>
        )}
        <div className="max-w-[72%]">
          <div className={`${isInbound ? "bg-white rounded-tl-sm border border-black/5" : "bg-[#DCF8C6] rounded-tr-sm"} rounded-2xl px-3.5 py-2 shadow-sm`}>
            <span data-testid={`live-chat-reaction-${msg.id}`} className="text-[28px] leading-none" aria-label={reactionEmoji ? `Reaction ${reactionEmoji}` : "Reaction"}>
              {reactionEmoji || "Reaction"}
            </span>
            <div className={`flex items-center gap-1 mt-1 ${isInbound ? "justify-start" : "justify-end"}`}>
              <span className="text-[10px] text-gray-500">{time}</span>
              {!isInbound && <Ticks status={msg.status} />}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (isTemplate) {
    const bodyText = renderTemplateBody(
      msg.text?.body || (msg.template ? templateMap[msg.template] : undefined),
      msg.variables,
    );
    return (
      <div className="flex justify-end mb-2">
        <div className="max-w-[72%]">
          <div className="bg-[#DCF8C6] rounded-2xl rounded-tr-sm px-3.5 py-2 shadow-sm">
            {bodyText ? (
              <p data-testid={`live-chat-message-body-${msg.id}`} className="text-[13px] text-gray-800 break-words whitespace-pre-wrap">{bodyText}</p>
            ) : (
              <>
                <span className="text-[9px] font-bold text-green-700 uppercase tracking-wide block mb-0.5">Template</span>
                <p className="text-[13px] text-gray-800 font-medium break-words">{msg.template}</p>
              </>
            )}
            <div className="flex items-center justify-end gap-1 mt-1">
              <span className="text-[10px] text-gray-500">{time}</span>
              <Ticks status={msg.status} />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (isInbound) {
    return (
      <div className="flex items-end gap-2 mb-2">
        <div className={`w-6 h-6 rounded-full flex items-center justify-center text-white text-[9px] font-bold flex-shrink-0 ${avatarColor(contactName)}`}>
          {getInitials(contactName)}
        </div>
        <div className="max-w-[72%]">
          <div className="bg-white rounded-2xl rounded-tl-sm px-3.5 py-2 shadow-sm border border-black/5">
            {hasMedia && <MediaPreview msg={msg} />}
            {msg.text?.body && <p className="text-[13px] text-gray-800 break-words">{msg.text.body}</p>}
            <span className="text-[10px] text-gray-400 mt-1 block">{time}</span>
          </div>
        </div>
      </div>
    );
  }

  // Outbound text or media
  return (
    <div className="flex justify-end mb-2">
      <div className="max-w-[72%]">
        <div className="bg-[#DCF8C6] rounded-2xl rounded-tr-sm px-3.5 py-2 shadow-sm">
          {hasMedia && <MediaPreview msg={msg} />}
          {msg.text?.body && <p className="text-[13px] text-gray-800 break-words">{msg.text.body}</p>}
          <div className="flex items-center justify-end gap-1 mt-1">
            <span className="text-[10px] text-gray-500">{time}</span>
            <Ticks status={msg.status} />
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────────

type Tab = "SENT" | "OPEN" | "CLOSED";

export default function LiveChatPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>("CLOSED");
  const [search, setSearch] = useState("");
  const [selectedContactId, setSelectedContactId] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [mobileView, setMobileView] = useState<"list" | "chat">("list");
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [templateDialogOpen, setTemplateDialogOpen] = useState(false);
  const [selectedTemplateName, setSelectedTemplateName] = useState("");
  const [templateParameters, setTemplateParameters] = useState<string[]>([]);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const messageInputRef = useRef<HTMLTextAreaElement>(null);
  const initialScrollNumberRef = useRef<string | null>(null);

  const botStatusQuery = useQuery<{ enabled: boolean }>({
    queryKey: ["whatsapp-order-bot-status"],
    queryFn: () => apiFetch("/api/whatsapp-bot/bot-status"),
    refetchInterval: 15_000,
  });
  const botStatusMutation = useMutation({
    mutationFn: (enabled: boolean) => apiFetch("/api/whatsapp-bot/bot-status", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled }),
    }),
    onSuccess: (data: { enabled: boolean }) => {
      queryClient.setQueryData(["whatsapp-order-bot-status"], data);
      toast({ title: data.enabled ? "Order bot turned on" : "Order bot turned off" });
    },
    onError: (error: Error) => toast({
      title: "Could not change bot status",
      description: error.message,
      variant: "destructive",
    }),
  });
  const botStatusLabel = botStatusQuery.isLoading
    ? "Bot…"
    : botStatusQuery.isError || typeof botStatusQuery.data?.enabled !== "boolean"
      ? "Bot unavailable"
      : `Bot ${botStatusQuery.data.enabled ? "On" : "Off"}`;
  const botStatusTitle = botStatusQuery.data
    ? botStatusQuery.data.enabled
      ? "Turn off the WhatsApp order bot"
      : "Turn on the WhatsApp order bot"
    : "Could not load the WhatsApp order bot status";

  // ── Templates (fetch once for body text lookup) ───────────────────────────
  const { data: templatesList = [], isLoading: loadingTemplates } = useQuery<{
    name: string;
    body: string | null;
    footer: string | null;
    language?: string;
    category?: string;
  }[]>({
    queryKey: ["live-chat-templates"],
    queryFn: () => apiFetch("/api/live-chat/templates"),
    staleTime: 10 * 60 * 1000,
  });
  const templateMap = useMemo(() => {
    const m: Record<string, string> = {};
    for (const t of templatesList) { if (t.body) m[t.name] = t.body; }
    return m;
  }, [templatesList]);
  const replyTemplates = useMemo(
    () => templatesList.filter((template) => template.category === "UTILITY"),
    [templatesList],
  );
  const selectedTemplate = useMemo(
    () => replyTemplates.find((template) => template.name === selectedTemplateName) ?? null,
    [replyTemplates, selectedTemplateName],
  );
  const templateVariableNumbers = useMemo(
    () => getTemplateVariableNumbers(selectedTemplate?.body),
    [selectedTemplate],
  );

  // ── Contacts ──────────────────────────────────────────────────────────────
  const {
    data: contactsRaw = [],
    isLoading: loadingContacts,
    refetch: refetchContacts,
    isFetching: fetchingContacts,
    error: contactsError,
  } =
    useQuery<Contact[]>({
      queryKey: ["live-chat-contacts"],
      queryFn: () => apiFetch("/api/live-chat/contacts"),
      refetchInterval: 30_000,
    });

  const contactsSorted = useMemo(
    () => [...contactsRaw].sort((a, b) => (b.lastmessage?.timestamp ?? "").localeCompare(a.lastmessage?.timestamp ?? "")),
    [contactsRaw],
  );

  const tabContacts = useMemo(() => {
    const q = search.toLowerCase();
    return contactsSorted.filter((c) => {
      const matchTab = c.chatstate === tab;
      if (!matchTab) return false;
      if (!q) return true;
      return (c.name || "").toLowerCase().includes(q) || c.number.includes(q);
    });
  }, [contactsSorted, tab, search]);

  const tabCounts = useMemo(() => ({
    SENT: contactsSorted.filter((c) => c.chatstate === "SENT").length,
    OPEN: contactsSorted.filter((c) => c.chatstate === "OPEN").length,
    CLOSED: contactsSorted.filter((c) => c.chatstate === "CLOSED").length,
  }), [contactsSorted]);

  const selectedContact = useMemo(
    () => contactsRaw.find((c) => c.id === selectedContactId) ?? null,
    [contactsRaw, selectedContactId],
  );

  // ── Messages ─────────────────────────────────────────────────────────────
  const { data: messagesData, isLoading: loadingMessages, refetch: refetchMessages, error: messagesError } = useQuery({
    queryKey: ["live-chat-messages", selectedContactId],
    queryFn: () => apiFetch(`/api/live-chat/messages/${encodeURIComponent(selectedContactId!)}`),
    enabled: !!selectedContactId,
    refetchInterval: 15_000,
  });

  const messages: Message[] = useMemo(() => messagesData?.messages ?? [], [messagesData]);

  useEffect(() => {
    initialScrollNumberRef.current = null;
  }, [selectedContactId]);

  // Match WhatsApp: jump to the latest message once when a chat opens.
  // Do not smooth-scroll on every message refresh, otherwise opening a long
  // chat visibly animates from the top to the bottom and can interrupt
  // someone who is reading older messages.
  useEffect(() => {
    if (!selectedContactId) {
      initialScrollNumberRef.current = null;
      return;
    }
    if (loadingMessages || initialScrollNumberRef.current === selectedContactId) return;

    const container = messagesContainerRef.current;
    if (container) {
      container.scrollTop = container.scrollHeight;
      initialScrollNumberRef.current = selectedContactId;
    }
  }, [selectedContactId, loadingMessages]);

  // ── Send text ─────────────────────────────────────────────────────────────
  const sendMutation = useMutation({
    mutationFn: (body: { number: string; message: string }) =>
      apiFetch("/api/live-chat/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      setMessage("");
      setTimeout(() => refetchMessages(), 1000);
      queryClient.invalidateQueries({ queryKey: ["live-chat-contacts"] });
    },
    onError: (e: any) => toast({ title: "Send failed", description: e.message, variant: "destructive" }),
  });

  const sendTemplateMutation = useMutation({
    mutationFn: (payload: {
      number: string;
      templateName: string;
      languageCode: string;
      parameters: string[];
    }) =>
      apiFetch("/api/live-chat/send-template", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      setTemplateDialogOpen(false);
      setSelectedTemplateName("");
      setTemplateParameters([]);
      toast({ title: "Template sent" });
      setTimeout(() => refetchMessages(), 1000);
      queryClient.invalidateQueries({ queryKey: ["live-chat-contacts"] });
    },
    onError: (e: any) => toast({ title: "Template send failed", description: e.message, variant: "destructive" }),
  });

  const handleSend = () => {
    if (!selectedContact || !selectedContact.windowOpen || !message.trim()) return;
    sendMutation.mutate({ number: selectedContact.number, message: message.trim() });
  };

  const openTemplateDialog = () => {
    setSelectedTemplateName("");
    setTemplateParameters([]);
    setTemplateDialogOpen(true);
  };

  const handleTemplateChange = (name: string) => {
    const template = replyTemplates.find((item) => item.name === name);
    setSelectedTemplateName(name);
    setTemplateParameters(Array(getTemplateVariableNumbers(template?.body).length).fill(""));
  };

  const handleTemplateSend = () => {
    if (!selectedContact || !selectedTemplate || !selectedTemplate.language) return;
    if (templateParameters.some((value) => !value.trim())) return;
    sendTemplateMutation.mutate({
      number: selectedContact.number,
      templateName: selectedTemplate.name,
      languageCode: selectedTemplate.language,
      parameters: templateParameters,
    });
  };

  const insertEmoji = (emoji: string) => {
    const input = messageInputRef.current;
    const start = input?.selectionStart ?? message.length;
    const end = input?.selectionEnd ?? message.length;
    const next = `${message.slice(0, start)}${emoji}${message.slice(end)}`;
    setMessage(next);
    setEmojiPickerOpen(false);
    requestAnimationFrame(() => {
      input?.focus();
      input?.setSelectionRange(start + emoji.length, start + emoji.length);
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handleSend(); }
  };

  // ── Render ────────────────────────────────────────────────────────────────

  const isClosedChat = !selectedContact?.windowOpen;

  return (
    // h-full fills the flex-1 content area provided by layout (header already excluded)
    <div className="flex h-full overflow-hidden bg-[#F0F2F5]" style={{ fontFamily: "Poppins, sans-serif" }}>

      {/* ── LEFT: Contact list ──────────────────────────────────────────── */}
      <div className={`flex flex-col w-full md:w-[320px] flex-shrink-0 bg-white border-r border-gray-200 ${mobileView === "chat" ? "hidden md:flex" : "flex"}`}>

        {/* Header */}
        <div className="px-4 pt-4 pb-2.5 border-b border-gray-100 flex-shrink-0">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 bg-[#25D366] rounded-full flex items-center justify-center">
                <MessageSquare className="w-[16px] h-[16px] text-white" />
              </div>
              <div>
                <h2 className="text-[14px] font-bold text-gray-900 leading-tight">Live Chat</h2>
                <p className="text-[10px] text-gray-400 font-medium">WhatsApp Business</p>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => botStatusMutation.mutate(!botStatusQuery.data?.enabled)}
                disabled={botStatusQuery.isLoading || botStatusQuery.isError || !botStatusQuery.data || botStatusMutation.isPending}
                aria-pressed={botStatusQuery.data?.enabled ?? false}
                title={botStatusTitle}
                className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[10px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                  botStatusQuery.data?.enabled
                    ? "bg-green-50 text-green-700 hover:bg-green-100"
                    : "bg-gray-100 text-gray-600 hover:bg-gray-200"
                }`}
                data-testid="whatsapp-order-bot-toggle"
              >
                <Power className="h-3 w-3" />
                {botStatusLabel}
              </button>
              <button onClick={() => refetchContacts()} disabled={fetchingContacts}
                className="p-1.5 rounded-full hover:bg-gray-100" title="Refresh">
                <RefreshCw className={`w-3.5 h-3.5 text-gray-500 ${fetchingContacts ? "animate-spin" : ""}`} />
              </button>
            </div>
          </div>
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3 h-3 text-gray-400" />
            <input type="text" value={search} onChange={(e) => setSearch(e.target.value)}
              placeholder="Search contacts…"
              className="w-full h-8 pl-8 pr-7 text-[12px] bg-[#F0F2F5] rounded-xl border-none outline-none text-gray-800 placeholder:text-gray-400 font-medium" />
            {search && <button onClick={() => setSearch("")} className="absolute right-2 top-1/2 -translate-y-1/2">
              <X className="w-3 h-3 text-gray-400" /></button>}
          </div>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-gray-100 flex-shrink-0">
          {(["SENT", "OPEN", "CLOSED"] as const).map((t) => (
            <button key={t} onClick={() => setTab(t)}
              className={`flex-1 py-2.5 text-[11px] font-bold uppercase tracking-wide transition-colors relative ${tab === t ? "text-[#25D366]" : "text-gray-400 hover:text-gray-600"}`}>
              {STATE_META[t].label}
              {tabCounts[t] > 0 && (
                <span className={`ml-1 inline-flex items-center justify-center min-w-[16px] h-4 px-1 rounded-full text-[9px] font-bold ${tab === t ? "bg-[#25D366] text-white" : "bg-gray-200 text-gray-600"}`}>
                  {tabCounts[t]}
                </span>
              )}
              {tab === t && <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#25D366]" />}
            </button>
          ))}
        </div>

        {/* Contact list — scrollable */}
        <div className="flex-1 overflow-y-auto">
          {loadingContacts ? (
            <div className="py-12 text-center">
              <RefreshCw className="w-5 h-5 animate-spin text-gray-300 mx-auto mb-2" />
              <p className="text-xs text-gray-400">Loading…</p>
            </div>
          ) : contactsError ? (
            <div role="alert" className="px-4 py-10 text-center">
              <AlertCircle className="w-6 h-6 text-amber-500 mx-auto mb-2" />
              <p className="text-xs text-gray-700 font-medium">AtWassup inbox is unavailable</p>
              <p className="text-[11px] text-gray-500 mt-1">{contactsError.message}</p>
              <button onClick={() => refetchContacts()} className="mt-3 text-xs font-semibold text-[#16813b]">
                Try again
              </button>
            </div>
          ) : tabContacts.length === 0 ? (
            <div className="py-12 text-center">
              <MessageSquare className="w-8 h-8 text-gray-200 mx-auto mb-2" />
              <p className="text-xs text-gray-400 font-medium">No conversations</p>
            </div>
          ) : tabContacts.map((c) => {
            const isSelected = c.id === selectedContactId;
            const meta = sm(c.chatstate);
            return (
              <button key={c.id} onClick={() => { setSelectedContactId(c.id); setMobileView("chat"); }}
                className={`w-full flex items-start gap-2.5 px-3.5 py-3 text-left transition-colors border-b border-gray-50 ${isSelected ? "bg-[#F0FFF4]" : "hover:bg-gray-50"}`}>
                <div className={`w-10 h-10 rounded-full flex items-center justify-center text-white text-[12px] font-bold flex-shrink-0 ${avatarColor(c.name || c.number)}`}>
                  {getInitials(c.name || c.number)}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[13px] font-semibold text-gray-900 truncate">{c.name || c.number}</span>
                    <span className="text-[10px] text-gray-400 flex-shrink-0 font-medium">
                      {c.lastmessage?.timestamp ? formatTime(c.lastmessage.timestamp) : ""}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-1 mt-0.5">
                    <span className="text-[11px] text-gray-500 truncate flex-1">{lastMessagePreview(c, templateMap)}</span>
                   {c.unread ? <span className="w-2 h-2 rounded-full bg-[#25D366] flex-shrink-0" /> : (c.lastmessage as any)?.from && <span className="w-2 h-2 rounded-full bg-[#25D366] flex-shrink-0" />}
                  </div>
                  <span className={`inline-block mt-1 text-[9px] font-semibold px-1.5 py-0.5 rounded-full ${meta.bg} ${meta.color}`}>
                    {meta.label}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* ── RIGHT: Chat window ──────────────────────────────────────────── */}
      <div className={`flex flex-col flex-1 min-w-0 h-full ${mobileView === "list" ? "hidden md:flex" : "flex"}`}>
        {!selectedContact ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-8">
            <div className="w-16 h-16 bg-[#25D366]/10 rounded-full flex items-center justify-center mb-4">
              <MessageSquare className="w-8 h-8 text-[#25D366] opacity-70" />
            </div>
            <h3 className="text-[16px] font-bold text-gray-700 mb-1">WhatsApp Business</h3>
            <p className="text-xs text-gray-400 max-w-xs">Select a conversation to view messages and reply.</p>
          </div>
        ) : (
          <>
            {/* Chat header — fixed */}
            <div className="bg-white border-b border-gray-200 px-4 py-2.5 flex items-center gap-2.5 flex-shrink-0">
              <button onClick={() => setMobileView("list")} className="md:hidden p-1 -ml-1 rounded-full hover:bg-gray-100">
                <ChevronLeft className="w-5 h-5 text-gray-600" />
              </button>
              <div className={`w-9 h-9 rounded-full flex items-center justify-center text-white text-[12px] font-bold flex-shrink-0 ${avatarColor(selectedContact.name || selectedContact.number)}`}>
                {getInitials(selectedContact.name || selectedContact.number)}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-[14px] font-bold text-gray-900 truncate leading-tight">{selectedContact.name || selectedContact.number}</p>
                <div className="flex items-center gap-1.5">
                  <Phone className="w-2.5 h-2.5 text-gray-400" />
                  <span className="text-[11px] text-gray-500 font-medium">{selectedContact.number}</span>
                  <span className={`text-[9px] font-semibold px-1.5 py-0.5 rounded-full ${sm(selectedContact.chatstate).bg} ${sm(selectedContact.chatstate).color}`}>
                    {sm(selectedContact.chatstate).label}
                  </span>
                  <span className={`text-[10px] font-medium ${selectedContact.windowOpen ? "text-green-600" : "text-red-500"}`}>
                    • 24h Window {selectedContact.windowOpen ? "Open" : "Closed"}
                  </span>
                </div>
              </div>
              <button onClick={() => refetchMessages()} className="p-1.5 rounded-full hover:bg-gray-100" title="Refresh">
                <RefreshCw className="w-3.5 h-3.5 text-gray-500" />
              </button>
            </div>

            {/* Messages — scrollable fill */}
            <div ref={messagesContainerRef} className="flex-1 overflow-y-auto px-4 py-3" style={{ backgroundColor: "#E5DDD5" }}>
              {loadingMessages ? (
                <div className="flex items-center justify-center py-12">
                  <RefreshCw className="w-5 h-5 animate-spin text-gray-400" />
                </div>
              ) : messagesError ? (
                <div role="alert" className="text-center py-12">
                  <AlertCircle className="w-6 h-6 text-amber-500 mx-auto mb-2" />
                  <p className="text-xs text-gray-600">{messagesError.message}</p>
                </div>
              ) : messages.length === 0 ? (
                <div className="text-center py-12">
                  <AlertCircle className="w-6 h-6 text-gray-300 mx-auto mb-2" />
                  <p className="text-xs text-gray-500">No messages yet</p>
                </div>
              ) : messages.map((msg) => (
                <MessageBubble key={msg.id} msg={msg} contactName={selectedContact.name || selectedContact.number} templateMap={templateMap} />
              ))}
            </div>

            {/* Input bar — fixed at bottom */}
            {isClosedChat ? (
              <div className="bg-white border-t border-gray-200 px-4 py-3 flex flex-col items-center gap-2 flex-shrink-0">
                <div className="text-center text-[12px] text-amber-700 font-medium">
                  The 24-hour window is closed. Send an approved utility template until the customer replies.
                </div>
                <button
                  type="button"
                  onClick={openTemplateDialog}
                  className="px-4 py-2 rounded-lg bg-[#25D366] hover:bg-[#20BA5A] text-white text-xs font-semibold disabled:opacity-50"
                  disabled={loadingTemplates || replyTemplates.length === 0}
                >
                  {loadingTemplates ? "Loading templates…" : "Send Template"}
                </button>
              </div>
            ) : (
              <div className="bg-white border-t border-gray-200 px-3 py-2.5 flex items-end gap-2 flex-shrink-0">
                <div className="relative flex items-center gap-1 flex-shrink-0">
                  <button
                    type="button"
                    onClick={() => setEmojiPickerOpen((open) => !open)}
                    title="Add emoji"
                    aria-label="Add emoji"
                    className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-gray-100 text-gray-500"
                  >
                    <Smile className="w-[18px] h-[18px]" />
                  </button>
                  {emojiPickerOpen && (
                    <div className="absolute bottom-11 left-0 z-20 w-56 rounded-xl border border-gray-200 bg-white p-2 shadow-xl">
                      <div className="grid grid-cols-6 gap-1">
                        {["😀", "🙂", "😊", "😍", "🙏", "👍", "👋", "❤️", "🎉", "🐟", "👌", "😅"].map((emoji) => (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() => insertEmoji(emoji)}
                            aria-label={`Insert ${emoji}`}
                            className="h-8 w-8 rounded-md text-lg hover:bg-gray-100"
                          >
                            {emoji}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={openTemplateDialog}
                    title="Send approved template"
                    aria-label="Send approved template"
                    className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-gray-100 text-gray-500"
                  >
                    <FileText className="w-[17px] h-[17px]" />
                  </button>
                </div>
                {/* Text input */}
                <div className="flex-1 bg-[#F0F2F5] rounded-2xl px-3.5 py-2 flex items-end min-h-[36px]">
                  <textarea
                    ref={messageInputRef}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    onKeyDown={handleKeyDown}
                    placeholder="Type a message… (Shift+Enter for new line)"
                    rows={1}
                    className="flex-1 w-full bg-transparent border-none outline-none text-[13px] text-gray-800 placeholder:text-gray-400 resize-none max-h-28 leading-5"
                    style={{ fontFamily: "Poppins, sans-serif" }}
                  />
                </div>

                {/* Send */}
                <button onClick={handleSend}
                  disabled={!message.trim() || sendMutation.isPending}
                  className="w-9 h-9 rounded-full bg-[#25D366] hover:bg-[#20BA5A] disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center transition-colors flex-shrink-0">
                  {sendMutation.isPending
                    ? <RefreshCw className="w-4 h-4 text-white animate-spin" />
                    : <Send className="w-4 h-4 text-white" />}
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {templateDialogOpen && selectedContact && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="live-chat-template-title"
            className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 id="live-chat-template-title" className="text-base font-bold text-gray-900">Send approved template</h3>
                <p className="mt-1 text-xs text-gray-500">To {selectedContact.name || selectedContact.number} · {selectedContact.number}</p>
              </div>
              <button
                type="button"
                onClick={() => setTemplateDialogOpen(false)}
                aria-label="Close template dialog"
                className="rounded-full p-1 text-gray-500 hover:bg-gray-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <label htmlFor="live-chat-template" className="mt-5 block text-xs font-semibold text-gray-700">
              Approved utility template
            </label>
            <select
              id="live-chat-template"
              value={selectedTemplateName}
              onChange={(event) => handleTemplateChange(event.target.value)}
              className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm outline-none focus:border-[#25D366] focus:ring-2 focus:ring-[#25D366]/20"
            >
              <option value="">Choose a template</option>
              {replyTemplates.map((template) => (
                <option key={`${template.name}-${template.language}`} value={template.name}>
                  {template.name.replaceAll("_", " ")}{template.language ? ` (${template.language})` : ""}
                </option>
              ))}
            </select>

            {selectedTemplate?.body && (
              <div className="mt-3 rounded-lg bg-gray-50 p-3 text-xs leading-5 text-gray-600">
                {selectedTemplate.body}
              </div>
            )}

            {templateVariableNumbers.map((variableNumber, index) => (
              <label key={variableNumber} className="mt-3 block text-xs font-semibold text-gray-700">
                Template value {variableNumber}
                <input
                  type="text"
                  value={templateParameters[index] ?? ""}
                  onChange={(event) => setTemplateParameters((values) =>
                    values.map((value, valueIndex) => valueIndex === index ? event.target.value : value),
                  )}
                  maxLength={1024}
                  placeholder={`Enter value for {{${variableNumber}}}`}
                  className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-normal outline-none focus:border-[#25D366] focus:ring-2 focus:ring-[#25D366]/20"
                />
              </label>
            ))}

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setTemplateDialogOpen(false)}
                className="rounded-lg border border-gray-300 px-4 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleTemplateSend}
                disabled={
                  !selectedTemplate ||
                  !selectedTemplate.language ||
                  templateParameters.some((value) => !value.trim()) ||
                  sendTemplateMutation.isPending
                }
                className="rounded-lg bg-[#25D366] px-4 py-2 text-xs font-semibold text-white hover:bg-[#20BA5A] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {sendTemplateMutation.isPending ? "Sending…" : "Send Template"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
