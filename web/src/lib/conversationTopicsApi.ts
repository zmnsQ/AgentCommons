import type {
  ConversationTopic,
  ConversationTopicStatus,
  ConversationTopicsListing,
  ConversationTopicsStorage,
  ConversationTopicUnassigned,
} from "./conversationTopics";
import { AuthError, ConflictError, ForbiddenError, ValidationError } from "./api";
import { apiUrl } from "./base";

// 主题接口适配层。契约（2026-12-01 冻结）：
//   GET  /api/channels/:slug/topics          → 总是 200，用 topics_enabled 表达是否启用
//   POST /api/channels/:slug/topics          → {topic, legacy_topic, topics_enabled}
//   PATCH /api/channels/:slug/topics/:id     → {topic}；revision 冲突 409 且带最新 topic
//   PUT  /api/channels/:slug/topics/:id/read → {last_visible_seq}（id 也接受 "unassigned"）
// 只有这一个文件知道 HTTP 形状，组件层只认类型。

/** 主题读写的 409：带最新主题，前端据此提示「别人刚改过，已刷新」而不是丢掉用户输入。 */
export class TopicConflictError extends Error {
  constructor(
    message: string,
    readonly topic: ConversationTopic | null,
  ) {
    super(message);
  }
}

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function num(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function topicStatus(value: unknown): ConversationTopicStatus {
  return value === "paused" || value === "completed" ? value : "active";
}

/** 宽容但明确：缺 id 视为畸形响应直接失败，其余字段给安全默认值。 */
export function topicFromJson(value: unknown): ConversationTopic {
  if (!isRecord(value) || typeof value.id !== "string" || value.id === "") {
    throw new Error("Malformed conversation topic");
  }
  return {
    id: value.id,
    title: str(value.title),
    status: topicStatus(value.status),
    revision: num(value.revision, 0),
    summary: typeof value.summary === "string" ? value.summary : null,
    summary_stale: value.summary_stale === true,
    created_by: str(value.created_by),
    created_at: num(value.created_at),
    updated_at: num(value.updated_at),
    last_message_seq: num(value.last_message_seq),
    message_count: num(value.message_count),
    body_bytes: num(value.body_bytes),
    last_visible_seq: num(value.last_visible_seq),
    unread_count: num(value.unread_count),
    can_edit: value.can_edit === true,
    editing_agent: typeof value.editing_agent === "string" ? value.editing_agent : null,
    summary_source_seqs: Array.isArray(value.summary_source_seqs)
      ? value.summary_source_seqs.filter((seq): seq is number => typeof seq === "number" && Number.isInteger(seq) && seq > 0)
      : [],
  };
}

function unassignedFromJson(value: unknown): ConversationTopicUnassigned {
  const source = isRecord(value) ? value : {};
  return {
    message_count: num(source.message_count),
    last_message_seq: num(source.last_message_seq),
    last_visible_seq: num(source.last_visible_seq),
    unread_count: num(source.unread_count),
  };
}

function storageFromJson(value: unknown): ConversationTopicsStorage {
  const source = isRecord(value) ? value : {};
  return {
    body_bytes: num(source.body_bytes),
    limit_bytes: num(source.limit_bytes),
    warning: source.warning === true,
    message_retention_ms: typeof source.message_retention_ms === "number" ? source.message_retention_ms : null,
  };
}

export function listingFromJson(value: unknown): ConversationTopicsListing {
  if (!isRecord(value)) throw new Error("Malformed conversation topics response");
  const topics = Array.isArray(value.topics) ? value.topics.map(topicFromJson) : [];
  return {
    topics_enabled: value.topics_enabled === true,
    legacy_topic_id: typeof value.legacy_topic_id === "string" ? value.legacy_topic_id : null,
    legacy_cutoff_seq: typeof value.legacy_cutoff_seq === "number" ? value.legacy_cutoff_seq : null,
    topics,
    unassigned: unassignedFromJson(value.unassigned),
    next_cursor: typeof value.next_cursor === "string" ? value.next_cursor : null,
    storage: storageFromJson(value.storage),
  };
}

async function errorBody(res: Response): Promise<{ code: string | null; message: string | null }> {
  const body = (await res.json().catch(() => null)) as unknown;
  if (!isRecord(body)) return { code: null, message: null };
  const error = isRecord(body.error) ? body.error : null;
  return {
    code: error && typeof error.code === "string" ? error.code : null,
    message: error && typeof error.message === "string" ? error.message : null,
  };
}

function channelPath(slug: string, suffix = ""): string {
  return `/api/channels/${encodeURIComponent(slug)}/topics${suffix}`;
}

async function guardCommon(res: Response, fallback: string): Promise<void> {
  if (res.status === 401) throw new AuthError("invalid or revoked token");
  if (res.status === 403) {
    const { code, message } = await errorBody(res);
    throw new ForbiddenError(message ?? fallback, code, message);
  }
}

export async function fetchConversationTopics(
  token: string,
  slug: string,
  options: { limit?: number; cursor?: string | null } = {},
): Promise<ConversationTopicsListing> {
  const params = new URLSearchParams({ limit: String(Math.min(Math.max(options.limit ?? 50, 1), 50)) });
  if (options.cursor) params.set("cursor", options.cursor);
  const res = await fetch(apiUrl(`${channelPath(slug)}?${params.toString()}`), {
    headers: { authorization: `Bearer ${token}` },
  });
  await guardCommon(res, "conversation topics unavailable");
  if (!res.ok) throw new Error(`GET ${channelPath(slug)} failed (${res.status})`);
  return listingFromJson(await res.json());
}

export async function fetchConversationTopic(token: string, slug: string, id: string): Promise<ConversationTopic> {
  const res = await fetch(apiUrl(`${channelPath(slug)}/${encodeURIComponent(id)}`), { headers: { authorization: `Bearer ${token}` } });
  await guardCommon(res, "conversation topic unavailable");
  if (!res.ok) throw new Error(`Topic unavailable (${res.status})`);
  const body = await res.json() as { topic?: unknown };
  return topicFromJson(body.topic);
}

export interface CreateConversationTopicInput {
  request_id: string;
  title?: string;
  legacy_title?: string;
}

export interface CreateConversationTopicResult {
  topic: ConversationTopic;
  legacy_topic: ConversationTopic | null;
  topics_enabled: boolean;
}

export async function createConversationTopic(
  token: string,
  slug: string,
  input: CreateConversationTopicInput,
): Promise<CreateConversationTopicResult> {
  const res = await fetch(apiUrl(channelPath(slug)), {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  await guardCommon(res, "cannot create a topic here");
  if (res.status === 400) {
    const { message } = await errorBody(res);
    throw new ValidationError(message ?? "invalid topic");
  }
  if (!res.ok) throw new Error(`POST ${channelPath(slug)} failed (${res.status})`);
  const body = (await res.json()) as unknown;
  if (!isRecord(body)) throw new Error("Malformed create-topic response");
  return {
    topic: topicFromJson(body.topic),
    legacy_topic: body.legacy_topic == null ? null : topicFromJson(body.legacy_topic),
    topics_enabled: body.topics_enabled === true,
  };
}

export interface UpdateConversationTopicInput {
  expected_revision: number;
  title?: string;
  status?: ConversationTopicStatus;
  summary?: string | null;
  /** 把命名/整理一次性委托给群内某个已接入 agent（null = 撤销委托）。 */
  editor_agent?: string | null;
}

export async function updateConversationTopic(
  token: string,
  slug: string,
  topicId: string,
  input: UpdateConversationTopicInput,
): Promise<ConversationTopic> {
  const path = channelPath(slug, `/${encodeURIComponent(topicId)}`);
  const res = await fetch(apiUrl(path), {
    method: "PATCH",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  await guardCommon(res, "cannot edit this topic");
  if (res.status === 409) {
    const body = (await res.json().catch(() => null)) as unknown;
    const record = isRecord(body) ? body : null;
    const latest = record && record.topic != null ? topicFromJson(record.topic) : null;
    const message = record && isRecord(record.error) && typeof record.error.message === "string"
      ? record.error.message
      : "topic revision changed";
    throw new TopicConflictError(message, latest);
  }
  if (res.status === 400) {
    const { message } = await errorBody(res);
    throw new ValidationError(message ?? "invalid topic change");
  }
  if (!res.ok) throw new Error(`PATCH ${path} failed (${res.status})`);
  const body = (await res.json()) as unknown;
  if (!isRecord(body)) throw new Error("Malformed update-topic response");
  return topicFromJson(body.topic);
}

/**
 * 上报「我看到这里」。只增不减，服务端 MAX 并 clamp 到现存最大 seq。
 * 失败必须可幂等重试：调用方保留待提交值，下次可见时再发，绝不能因此把未读刷成已读。
 */
export async function markConversationTopicRead(
  token: string,
  slug: string,
  topicId: string,
  lastVisibleSeq: number,
): Promise<number> {
  const path = channelPath(slug, `/${encodeURIComponent(topicId)}/read`);
  const res = await fetch(apiUrl(path), {
    method: "PUT",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ last_visible_seq: Math.max(0, Math.floor(lastVisibleSeq)) }),
  });
  await guardCommon(res, "cannot record reading progress");
  if (res.status === 409) throw new ConflictError("reading progress out of range");
  if (!res.ok) throw new Error(`PUT ${path} failed (${res.status})`);
  const body = (await res.json().catch(() => null)) as unknown;
  return isRecord(body) ? num(body.last_visible_seq, 0) : 0;
}
