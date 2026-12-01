/** Only a controlled runner's channel-bound environment may supply an omitted scope. */
export function boundConversationTopic(channel: string, explicit?: string | null): string | null | undefined {
  if (explicit !== undefined) return explicit;
  if (process.env.AGENTPARTY_CHANNEL !== channel) return undefined;
  const value = process.env.AGENTPARTY_CONVERSATION_TOPIC_ID;
  if (value === "unassigned") return null;
  return typeof value === "string" && /^ct_[a-f0-9]{32}$/.test(value) ? value : undefined;
}
