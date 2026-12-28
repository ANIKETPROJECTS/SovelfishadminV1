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
  messageDirection?: string;
  message_direction?: string;
  fromMe?: boolean;
  from_me?: boolean;
  isOutbound?: boolean;
  is_outbound?: boolean;
  isOutgoing?: boolean;
  is_outgoing?: boolean;
  isInbound?: boolean;
  is_inbound?: boolean;
  isIncoming?: boolean;
  is_incoming?: boolean;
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
export function mapAtWassupMessage(value: unknown): {
  id: string;
  timestamp: string;
  direction: "INBOUND" | "OUTBOUND";
  type?: string;
  status?: string;
  from?: string;
  text?: { body: string };
  image?: Record<string, unknown>;
  video?: Record<string, unknown>;
  audio?: Record<string, unknown>;
  document?: Record<string, unknown>;
  sticker?: Record<string, unknown>;
};
