import type { Attachment, ConversationTopic, ConversationTopicList } from "@agentparty/shared";

// 对话主题（conversation topics）前端状态库。
// 契约来源：GET /api/channels/:slug/topics（topics_enabled 是唯一启用真值，不读 D1 频道字段）。
// 方案 A：每人独立切换，服务端没有「当前主题」，因此这里不存在“频道当前主题”这种变量，
// 只有“我这个视图的作用域”。所有写入归属必须由调用方显式给出。

// 单一定义在 shared（后端保证所有消息帧带 conversation_topic_id）；这里只做转发，
// 避免两套 DTO 漂移。前端自己的状态类型（作用域、草稿、上传）仍在本文件。
export type { ConversationTopic };
export type ConversationTopicStatus = ConversationTopic["status"];
export type ConversationTopicsListing = ConversationTopicList;
export type ConversationTopicUnassigned = ConversationTopicList["unassigned"];
export type ConversationTopicsStorage = ConversationTopicList["storage"];

/** 消息查询里「未归类」的字面量哨兵值；省略 conversation_topic_id 表示全部。 */
export const UNASSIGNED_TOPIC_ID = "unassigned";

export type TopicScope =
  | { kind: "all" }
  | { kind: "unassigned" }
  | { kind: "topic"; id: string };

export const ALL_MESSAGES_SCOPE: TopicScope = { kind: "all" };
export const UNASSIGNED_SCOPE: TopicScope = { kind: "unassigned" };

export function topicScopeKey(scope: TopicScope): string {
  if (scope.kind === "all") return "all";
  if (scope.kind === "unassigned") return UNASSIGNED_TOPIC_ID;
  return `topic:${scope.id}`;
}

export function parseTopicScopeKey(key: string): TopicScope {
  if (key === "all") return ALL_MESSAGES_SCOPE;
  if (key === UNASSIGNED_TOPIC_ID) return UNASSIGNED_SCOPE;
  if (key.startsWith("topic:") && key.length > "topic:".length) return { kind: "topic", id: key.slice("topic:".length) };
  return ALL_MESSAGES_SCOPE;
}

/**
 * 消息读取的范围参数。「全部」必须真正省略参数，而不是传空串——
 * 旧接口靠“省略”保留全频道契约，传空串会让服务端无法区分二者。
 */
export function topicScopeQuery(scope: TopicScope): Record<string, string> {
  if (scope.kind === "all") return {};
  if (scope.kind === "unassigned") return { conversation_topic_id: UNASSIGNED_TOPIC_ID };
  return { conversation_topic_id: scope.id };
}

/**
 * 发送时携带的主题。全部/未归类视图发出去的消息不带主题（null → 未归类），
 * 绝不因为“当前正在看这个主题”就把归属推断成它。
 */
export function topicScopeSendTarget(scope: TopicScope): string | null {
  return scope.kind === "topic" ? scope.id : null;
}

/** GET /messages 的 topic 参数值：全部→undefined（真正省略），未归类→"unassigned"。 */
export function topicScopeMessageParam(scope: TopicScope): string | undefined {
  if (scope.kind === "all") return undefined;
  return scope.kind === "unassigned" ? UNASSIGNED_TOPIC_ID : scope.id;
}

export function isSameScope(a: TopicScope, b: TopicScope): boolean {
  return topicScopeKey(a) === topicScopeKey(b);
}

/** 未读展示：服务端在 100 处截断，超出显示 99+。 */
export function formatTopicUnread(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return "";
  return count > 99 ? "99+" : String(Math.floor(count));
}

/** 多设备阅读进度 MAX 合并：回看旧消息不能把未读刷回来。 */
export function mergeVisibleSeq(previous: number | null | undefined, next: number): number {
  const prev = typeof previous === "number" && Number.isFinite(previous) && previous > 0 ? previous : 0;
  const safe = Number.isFinite(next) && next > 0 ? Math.floor(next) : 0;
  return Math.max(prev, safe);
}

/** 服务端会 clamp 到该主题最大现存 seq；本地先按已知上界收一次，避免提交明显越界的值。 */
export function clampVisibleSeq(seq: number, maxExistedSeq: number | null | undefined): number {
  const safe = Number.isFinite(seq) && seq > 0 ? Math.floor(seq) : 0;
  const ceiling = typeof maxExistedSeq === "number" && Number.isFinite(maxExistedSeq) ? maxExistedSeq : Number.MAX_SAFE_INTEGER;
  return Math.max(0, Math.min(safe, ceiling));
}

/**
 * 载入列表后如何处置当前作用域：
 * - 主题被关掉 → 回「全部」。
 * - 当前主题不在这一页里**且列表已到底**（没有 next_cursor）→ 才能判定它已不存在。
 * - 否则保持不动：老主题可能只是落在后面的分页里，不能因为首屏缺失就把人踢走。
 */
export function resolveScopeAfterListing(
  current: TopicScope,
  listing: { topics_enabled: boolean; topics: { id: string }[]; next_cursor: string | null },
): TopicScope {
  if (!listing.topics_enabled && current.kind !== "all") return ALL_MESSAGES_SCOPE;
  if (current.kind !== "topic") return current;
  if (listing.next_cursor !== null) return current;
  return listing.topics.some((topic) => topic.id === current.id) ? current : ALL_MESSAGES_SCOPE;
}

export interface TopicActivityFrame {
  seq: number;
  conversation_topic_id?: string | null;
  kind?: string;
  rev_seq?: number;
}

export interface TopicActivityOptions {
  /** 只看自己这一屏是否真的能看到（可见 + 贴底）；后台/上翻时不吞未读。 */
  viewing: boolean;
  scope: TopicScope;
}

/**
 * 把一条主题活动并入计数。
 * - 只认 kind === "message"：状态/编辑/回执不是新内容，不能涨未读。
 * - 以 last_message_seq 为水位做去重：topic_activity 与 msg 可能对同一 seq 各来一次。
 * - 正在看且贴底的消息算已读；其余（后台标签、上翻中、别的主题）都算未读。
 */
export function applyIncomingActivity<T extends ConversationTopicsListing>(
  listing: T,
  frame: TopicActivityFrame,
  options: TopicActivityOptions,
): T {
  if (frame.kind !== "message") return listing;
  const seq = Number.isFinite(frame.seq) ? Math.floor(frame.seq) : 0;
  if (seq <= 0) return listing;
  const topicId = frame.conversation_topic_id ?? null;
  const inCurrent = options.scope.kind === "all"
    ? true
    : options.scope.kind === "unassigned"
      ? topicId === null
      : topicId === options.scope.id;
  // 只有“我看得到且正贴底”的那一刻才算已读；其余一律计未读。
  const countUnread = !(inCurrent && options.viewing);

  if (topicId === null) {
    if (seq <= listing.unassigned.last_message_seq) return listing;
    return {
      ...listing,
      unassigned: {
        ...listing.unassigned,
        message_count: listing.unassigned.message_count + 1,
        last_message_seq: seq,
        unread_count: listing.unassigned.unread_count + (countUnread ? 1 : 0),
      },
    };
  }

  const index = listing.topics.findIndex((topic) => topic.id === topicId);
  if (index < 0) return listing;
  const topic = listing.topics[index]!;
  if (seq <= topic.last_message_seq) return listing;
  const topics = listing.topics.slice();
  topics[index] = {
    ...topic,
    message_count: topic.message_count + 1,
    last_message_seq: seq,
    unread_count: topic.unread_count + (countUnread ? 1 : 0),
  };
  return { ...listing, topics };
}

export type ReplyTopicResolution =
  | { ok: true; topicId: string | null }
  | { ok: false; reason: "topic_mismatch"; expected: string | null; given: string | null };

/**
 * 回复归属：reply_to 的父消息主题优先（服务端同规则，冲突 400 bad_request）。
 * 前端先算一遍是为了能在发送前提示“回原主题”，而不是发出去才被拒。
 */
export function resolveReplyTopic(input: { replyTopic?: string | null; explicitTopic?: string | null }): ReplyTopicResolution {
  const parent = input.replyTopic ?? null;
  const explicit = input.explicitTopic ?? null;
  if (parent === null) return { ok: true, topicId: explicit };
  if (explicit === null || explicit === parent) return { ok: true, topicId: parent };
  return { ok: false, reason: "topic_mismatch", expected: parent, given: explicit };
}

// ---- 按主题隔离的草稿 / 上传 / 滚动 ----

export interface TopicDraft {
  body: string;
  replyTo: number | null;
  attachments: Attachment[];
}

export interface TopicUpload {
  id: string;
  /** 上传开始时所在的作用域；结果必须回到这里，即使中途切换了主题。 */
  scopeKey: string;
  filename: string;
  size: number;
  status: "uploading" | "error";
  error?: string;
}

export interface TopicWorkState {
  drafts: Record<string, TopicDraft>;
  uploads: Record<string, TopicUpload>;
  scroll: Record<string, number>;
}

export function emptyTopicWorkState(): TopicWorkState {
  return { drafts: {}, uploads: {}, scroll: {} };
}

export function topicDraft(state: TopicWorkState, scopeKey: string): TopicDraft {
  return state.drafts[scopeKey] ?? { body: "", replyTo: null, attachments: [] };
}

export function setDraftBody(state: TopicWorkState, scopeKey: string, body: string): TopicWorkState {
  return { ...state, drafts: { ...state.drafts, [scopeKey]: { ...topicDraft(state, scopeKey), body } } };
}

export function setDraftReplyTo(state: TopicWorkState, scopeKey: string, replyTo: number | null): TopicWorkState {
  return { ...state, drafts: { ...state.drafts, [scopeKey]: { ...topicDraft(state, scopeKey), replyTo } } };
}

export function setDraftAttachments(state: TopicWorkState, scopeKey: string, attachments: Attachment[]): TopicWorkState {
  return { ...state, drafts: { ...state.drafts, [scopeKey]: { ...topicDraft(state, scopeKey), attachments } } };
}

export function startUpload(state: TopicWorkState, upload: Omit<TopicUpload, "status"> & { status?: "uploading" }): TopicWorkState {
  return { ...state, uploads: { ...state.uploads, [upload.id]: { ...upload, status: "uploading" } } };
}

export function failUpload(state: TopicWorkState, uploadId: string, error: string): TopicWorkState {
  const current = state.uploads[uploadId];
  if (!current) return state;
  return { ...state, uploads: { ...state.uploads, [uploadId]: { ...current, status: "error", error } } };
}

/**
 * 上传落地。即便用户已经切到别的主题，附件也必须回到 upload.scopeKey 的草稿里，
 * 否则会出现“在 B 的主题里凭空出现 A 的附件”。
 */
export function settleUpload(state: TopicWorkState, uploadId: string, attachment: Attachment): TopicWorkState {
  const upload = state.uploads[uploadId];
  if (!upload) return state;
  const uploads = { ...state.uploads };
  delete uploads[uploadId];
  const draft = topicDraft(state, upload.scopeKey);
  const attachments = draft.attachments.some((item) => item.key === attachment.key)
    ? draft.attachments
    : [...draft.attachments, attachment];
  return {
    ...state,
    uploads,
    drafts: { ...state.drafts, [upload.scopeKey]: { ...draft, attachments } },
  };
}

export function setScopeScroll(state: TopicWorkState, scopeKey: string, scrollTop: number): TopicWorkState {
  return { ...state, scroll: { ...state.scroll, [scopeKey]: scrollTop } };
}

export function pendingUploadsInScope(state: TopicWorkState, scopeKey: string): TopicUpload[] {
  return Object.values(state.uploads).filter((upload) => upload.scopeKey === scopeKey);
}

// ---- 迟到的异步结果守卫 ----

/**
 * 每个作用域一条代次。切换主题/频道时 call begin()，旧的快照回来时 isCurrent() 为 false，
 * 于是 A 的慢分页不会覆盖 B 的消息窗口。
 */
export function createScopeGuard() {
  let generation = 0;
  return {
    begin(): number {
      generation += 1;
      return generation;
    },
    isCurrent(token: number): boolean {
      return token === generation;
    },
  };
}

// ---- 持久化（草稿跨刷新保留；按 服务器/账号/频道 分桶，主题是桶内的键） ----

export interface TopicWorkOwner {
  server: string;
  account: string;
  channel: string;
}

export function topicWorkStorageKey(owner: TopicWorkOwner): string {
  return ["ap_topic_work", owner.server, owner.account, owner.channel].map((part) => encodeURIComponent(part)).join(":");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isAttachment(value: unknown): value is Attachment {
  return isRecord(value) && typeof value.key === "string" && typeof value.filename === "string" && typeof value.size === "number";
}

/** 宽容解析：损坏的缓存整桶丢弃，绝不因为一条脏数据让频道页打不开。 */
export function parseTopicWork(raw: string | null): TopicWorkState {
  if (!raw) return emptyTopicWorkState();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return emptyTopicWorkState();
  }
  if (!isRecord(parsed)) return emptyTopicWorkState();
  const drafts: Record<string, TopicDraft> = {};
  const uploads: Record<string, TopicUpload> = {};
  const scroll: Record<string, number> = {};
  if (isRecord(parsed.drafts)) {
    for (const [key, value] of Object.entries(parsed.drafts)) {
      if (!isRecord(value)) continue;
      const attachments = Array.isArray(value.attachments) ? value.attachments.filter(isAttachment) : [];
      drafts[key] = {
        body: typeof value.body === "string" ? value.body : "",
        replyTo: typeof value.replyTo === "number" && Number.isInteger(value.replyTo) ? value.replyTo : null,
        attachments,
      };
    }
  }
  if (isRecord(parsed.uploads)) {
    for (const [key, value] of Object.entries(parsed.uploads)) {
      if (!isRecord(value) || typeof value.scopeKey !== "string" || typeof value.filename !== "string") continue;
      uploads[key] = {
        id: key,
        scopeKey: value.scopeKey,
        filename: value.filename,
        size: typeof value.size === "number" && Number.isFinite(value.size) ? value.size : 0,
        status: value.status === "error" ? "error" : "uploading",
        ...(typeof value.error === "string" ? { error: value.error } : {}),
      };
    }
  }
  if (isRecord(parsed.scroll)) {
    for (const [key, value] of Object.entries(parsed.scroll)) {
      if (typeof value === "number" && Number.isFinite(value)) scroll[key] = value;
    }
  }
  return { drafts, uploads, scroll };
}

export function readTopicWork(storage: Pick<Storage, "getItem">, owner: TopicWorkOwner): TopicWorkState {
  try {
    return parseTopicWork(storage.getItem(topicWorkStorageKey(owner)));
  } catch {
    return emptyTopicWorkState();
  }
}

/** 只持久化仍有内容的草稿，避免空桶随主题数量无限增长。 */
export function writeTopicWork(storage: Pick<Storage, "setItem">, owner: TopicWorkOwner, state: TopicWorkState): void {
  const drafts: Record<string, TopicDraft> = {};
  for (const [key, draft] of Object.entries(state.drafts)) {
    if (draft.body === "" && draft.attachments.length === 0 && draft.replyTo === null) continue;
    drafts[key] = draft;
  }
  try {
    storage.setItem(topicWorkStorageKey(owner), JSON.stringify({ drafts, uploads: state.uploads, scroll: state.scroll }));
  } catch {
    // 隐私模式/配额满：内存态仍然可用，草稿不因缓存失败而丢。
  }
}
