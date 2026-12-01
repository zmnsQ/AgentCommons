/** Topic grouping is not an authorization boundary: channel ACLs always apply. */
export interface ConversationTopic {
  id: string;
  title: string;
  status: "active" | "paused" | "completed";
  revision: number;
  summary: string | null;
  summary_stale: boolean;
  summary_source_seqs?: number[];
  created_by: string;
  created_at: number;
  updated_at: number;
  last_message_seq: number;
  message_count: number;
  body_bytes: number;
  last_visible_seq: number;
  /** Capped at 100; clients display 99+ at the cap. */
  unread_count: number;
  can_edit: boolean;
  editing_agent?: string | null;
}
export interface ConversationTopicList {
  topics_enabled: boolean;
  legacy_topic_id: string | null;
  legacy_cutoff_seq: number | null;
  topics: ConversationTopic[];
  unassigned: Pick<ConversationTopic, "message_count" | "last_message_seq" | "last_visible_seq" | "unread_count">;
  next_cursor: string | null;
  storage: { body_bytes: number; limit_bytes: number; warning: boolean; message_retention_ms: number | null };
}
