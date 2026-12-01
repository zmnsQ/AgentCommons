-- Topic grouping retains channel-wide task IDs, authorization and execution leases.
ALTER TABLE channel_tasks ADD COLUMN conversation_topic_id TEXT;
CREATE INDEX IF NOT EXISTS channel_tasks_conversation_topic ON channel_tasks(channel_slug,conversation_topic_id,updated_at DESC,id DESC);
