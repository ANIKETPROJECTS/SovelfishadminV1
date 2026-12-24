export interface AtWassupConversation {
  id: string;
  contactId: string;
  contactPhone: string;
  contactName: string;
  status: string;
  lastMessage?: string;
  lastMessageDirection?: string;
  lastMessageAt?: string;
  windowOpen?: boolean;
  unread?: number;
}

export interface LiveChatContact {
  id: string;
  number: string;
  name: string;
  chatstate: "SENT" | "OPEN" | "CLOSED";
  windowOpen: boolean;
  unread: number;
  lastmessage?: {
    timestamp: string;
    type: string;
    text?: { body: string };
    from?: string;
  };
}

export interface AtWassupMessage {
  id: string;
  direction?: string;
  body?: string;
  type?: string;
  mediaType?: string;
  mediaId?: string;
  mediaUrl?: string | { url?: string } | null;
  mediaFilename?: string;
  status?: string;
  createdAt?: string;
  sentAt?: string;
  deliveredAt?: string;
}

export function buildAtWassupUrl(
  baseUrl: string,
  phoneNumberId: string,
  resource: string,
  query?: Record<string, string | number | undefined | null>,
): URL;
export function mapAtWassupConversation(value: unknown): LiveChatContact;
export function mapAtWassupMessage(value: unknown): Record<string, unknown>;
