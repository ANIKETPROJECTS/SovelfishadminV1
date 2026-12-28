export function readWhatsAppBotEnabled(settings: {
  findOne(query: { _id: string }): Promise<{ enabled?: unknown } | null>;
}): Promise<boolean>;

export function writeWhatsAppBotEnabled(
  settings: {
    updateOne(
      query: { _id: string },
      update: { $set: { enabled: boolean; updatedAt: Date } },
      options: { upsert: true },
    ): Promise<unknown>;
  },
  enabled: boolean,
): Promise<boolean>;
