import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiBase } from "./base";
import { TopicReadQueue } from "./topicReadQueue";
import {
  ALL_MESSAGES_SCOPE,
  applyIncomingActivity,
  clampVisibleSeq,
  resolveScopeAfterListing,
  topicScopeKey,
  type TopicActivityFrame,
  type ConversationTopic,
  type ConversationTopicStatus,
  type ConversationTopicsListing,
  type TopicScope,
} from "./conversationTopics";
import {
  TopicConflictError,
  createConversationTopic,
  fetchConversationTopics,
  fetchConversationTopic,
  markConversationTopicRead,
  updateConversationTopic,
} from "./conversationTopicsApi";

// 主题视图状态：每个人各选各的。这里不存任何“频道当前主题”，只有这个浏览器视图的选择，
// 以及从 /topics 拉来的启用真值。切换只影响本组件树，不碰 socket、不断草稿。

const READ_THROTTLE_MS = 5_000;

export interface ConversationTopicsOptions {
  token: string;
  slug: string;
  accountKey: string | null;
  /** 归档频道等场景完全没有主题 UI。 */
  enabled: boolean;
}

export interface ConversationTopicsApi {
  listing: ConversationTopicsListing | null;
  scope: TopicScope;
  scopeKey: string;
  currentTopic: ConversationTopic | null;
  loading: boolean;
  error: string | null;
  hasMore: boolean;
  selectScope(scope: TopicScope): void;
  reload(): Promise<void>;
  loadMore(): Promise<void>;
  /** 收到 topics_changed：节流合并成一次重拉，避免多人同时建主题时打爆接口。 */
  notifyChanged(topicId: string): void;
  saveSummary(topic: ConversationTopic, summary: string): Promise<void>;
  delegate(topic: ConversationTopic, agentName: string | null): Promise<ConversationTopic>;
  create(title: string | undefined): Promise<ConversationTopic>;
  rename(topic: ConversationTopic, title: string): Promise<void>;
  setStatus(topic: ConversationTopic, status: ConversationTopicStatus): Promise<void>;
  /**
   * WS 帧进账：只更新计数，不把正文塞进当前视图。
   * viewing = 此刻这条对用户真的可见（页面可见且贴底）；只有这时才不涨未读。
   */
  ingestFrame(frame: TopicActivityFrame, options?: { viewing?: boolean }): void;
  /** 页面确实显示到 seq 时调用；节流 + 可重试，失败绝不当作已读。 */
  reportVisible(seq: number): void;
}

function scopeStorageKey(slug: string, accountKey: string | null): string {
  return ["ap_topic_scope", apiBase(), accountKey ?? "anon", slug].map((part) => encodeURIComponent(part)).join(":");
}

function readStoredScope(slug: string, accountKey: string | null): TopicScope | null {
  try {
    const raw = localStorage.getItem(scopeStorageKey(slug, accountKey));
    if (!raw) return null;
    if (raw === "all") return ALL_MESSAGES_SCOPE;
    if (raw === "unassigned") return { kind: "unassigned" };
    if (raw.startsWith("topic:") && raw.length > 6) return { kind: "topic", id: raw.slice(6) };
    return null;
  } catch {
    return null;
  }
}

function writeStoredScope(slug: string, accountKey: string | null, scope: TopicScope): void {
  try {
    localStorage.setItem(scopeStorageKey(slug, accountKey), topicScopeKey(scope));
  } catch {
    // 隐私模式：选择只存活于本次会话，不影响正确性。
  }
}

function newRequestId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `topic_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  }
}

export function useConversationTopics({ token, slug, accountKey, enabled }: ConversationTopicsOptions): ConversationTopicsApi {
  const [listing, setListing] = useState<ConversationTopicsListing | null>(null);
  const [scope, setScope] = useState<TopicScope>(() => readStoredScope(slug, accountKey) ?? ALL_MESSAGES_SCOPE);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const listingRef = useRef(listing);
  listingRef.current = listing;
  const requestRef = useRef(0);

  const changeTimer = useRef<number | null>(null);
  const pendingCreate = useRef<{ owner: string; title: string | undefined; id: string } | null>(null);

  const load = useCallback(async () => {
    if (!enabled) return;
    const request = ++requestRef.current;
    setLoading(true);
    try {
      const next = await fetchConversationTopics(token, slug);
      if (request !== requestRef.current) return;
      // A selected older topic can be outside the first page. Fetch its metadata
      // directly so its title, summary and editing controls remain available.
      const selected = scopeRef.current;
      if (next.topics_enabled && selected.kind === "topic" && !next.topics.some(topic => topic.id === selected.id)) {
        const topic = await fetchConversationTopic(token, slug, selected.id);
        if (request !== requestRef.current) return;
        next.topics.push(topic);
      }
      setListing(next);
      setError(null);
      // 只有“主题功能被关掉”或“列表已到底且确实没有这个主题”才回退；
      // 老主题可能落在后面的分页里，首屏缺失绝不等于删除。
      const resolved = resolveScopeAfterListing(scopeRef.current, next);
      if (topicScopeKey(resolved) !== topicScopeKey(scopeRef.current)) setScope(resolved);
    } catch (failure) {
      if (request !== requestRef.current) return;
      // 主题是增强能力：拉不到就退回平铺，绝不让频道页失败。
      setError(failure instanceof Error && failure.message !== "" ? failure.message : "topics unavailable");
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  }, [enabled, token, slug, accountKey]);

  const listingOwnerKey = JSON.stringify([apiBase(), slug, accountKey ?? token]);
  const listingOwnerRef = useRef(listingOwnerKey);
  useEffect(() => {
    requestRef.current += 1;
    if (listingOwnerRef.current !== listingOwnerKey) {
      listingOwnerRef.current = listingOwnerKey;
      setListing(null);
      setScope(readStoredScope(slug, accountKey) ?? ALL_MESSAGES_SCOPE);
    }
    return () => { requestRef.current += 1; };
  }, [token, slug, accountKey, listingOwnerKey]);

  useEffect(() => {
    if (!enabled) return;
    void load();
  }, [enabled, load]);

  useEffect(() => {
    scopeRef.current = scope;
  }, [scope]);

  const loadMore = useCallback(async () => {
    const current = listingRef.current;
    if (!enabled || current === null || current.next_cursor === null) return;
    const cursor = current.next_cursor;
    const request = requestRef.current;
    setLoading(true);
    try {
      const next = await fetchConversationTopics(token, slug, { cursor });
      if (request !== requestRef.current) return;
      setListing((previous) => {
        if (previous === null) return next;
        const known = new Set(previous.topics.map((topic) => topic.id));
        return {
          ...next,
          topics: [...previous.topics, ...next.topics.filter((topic) => !known.has(topic.id))],
        };
      });
      setError(null);
    } catch (failure) {
      if (request !== requestRef.current) return;
      setError(failure instanceof Error && failure.message !== "" ? failure.message : "topics unavailable");
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  }, [enabled, token, slug]);

  const notifyChanged = useCallback((_topicId: string) => {
    if (changeTimer.current !== null) window.clearTimeout(changeTimer.current);
    changeTimer.current = window.setTimeout(() => {
      changeTimer.current = null;
      void load();
    }, 500);
  }, [load]);

  useEffect(() => () => {
    if (changeTimer.current !== null) window.clearTimeout(changeTimer.current);
  }, []);

  const selectScope = useCallback((next: TopicScope) => {
    setScope(current => topicScopeKey(current) === topicScopeKey(next) ? current : next);
    writeStoredScope(slug, accountKey, next);
  }, [slug, accountKey]);

  const replaceTopic = useCallback((updated: ConversationTopic) => {
    setListing((current) => current === null ? current : {
      ...current,
      topics: current.topics.map((topic) => (topic.id === updated.id ? updated : topic)),
    });
  }, []);

  const create = useCallback(async (title: string | undefined) => {
    const owner = `${apiBase()}:${slug}:${accountKey ?? token}`;
    if (!pendingCreate.current || pendingCreate.current.owner !== owner || pendingCreate.current.title !== title) {
      pendingCreate.current = { owner, title, id: newRequestId() };
    }
    const pending = pendingCreate.current;
    const result = await createConversationTopic(token, slug, {
      request_id: pending.id,
      ...(title === undefined ? {} : { title }),
    });
    if (pendingCreate.current === pending) pendingCreate.current = null;
    setListing((current) => {
      const base = current ?? {
        topics_enabled: true,
        legacy_topic_id: null,
        legacy_cutoff_seq: null,
        topics: [],
        unassigned: { message_count: 0, last_message_seq: 0, last_visible_seq: 0, unread_count: 0 },
        next_cursor: null,
        storage: { body_bytes: 0, limit_bytes: 0, warning: false, message_retention_ms: null },
      };
      const topics = result.legacy_topic === null
        ? [result.topic, ...base.topics.filter((topic) => topic.id !== result.topic.id)]
        : [result.legacy_topic, result.topic, ...base.topics.filter((topic) => topic.id !== result.topic.id && topic.id !== result.legacy_topic!.id)];
      return {
        ...base,
        topics_enabled: true,
        legacy_topic_id: result.legacy_topic?.id ?? base.legacy_topic_id,
        topics,
      };
    });
    selectScope({ kind: "topic", id: result.topic.id });
    return result.topic;
  }, [token, slug, accountKey, selectScope]);

  const commitUpdate = useCallback(async (topic: ConversationTopic, input: { title?: string; status?: ConversationTopicStatus; summary?: string }) => {
    try {
      const updated = await updateConversationTopic(token, slug, topic.id, { expected_revision: topic.revision, ...input });
      replaceTopic(updated);
    } catch (failure) {
      if (failure instanceof TopicConflictError) {
        // 别人先改了：先把最新版本拉回来，再把冲突抛给 UI；本地输入由组件保留。
        if (failure.topic) replaceTopic(failure.topic);
        else void load();
      }
      throw failure;
    }
  }, [token, slug, replaceTopic, load]);

  const rename = useCallback(async (topic: ConversationTopic, title: string) => {
    await commitUpdate(topic, { title });
  }, [commitUpdate]);

  const setStatus = useCallback(async (topic: ConversationTopic, status: ConversationTopicStatus) => {
    await commitUpdate(topic, { status });
  }, [commitUpdate]);

  const saveSummary = useCallback(async (topic: ConversationTopic, summary: string) => {
    await commitUpdate(topic, { summary });
  }, [commitUpdate]);

  // 委托命名/整理：先授予（revision 校验），成功后才由调用方发 @ 委托消息；
  // 失败保留可重试状态，不阻断聊天。null = 撤销委托，迟到的 agent 结果再也覆盖不了人工修改。
  const delegate = useCallback(async (topic: ConversationTopic, agentName: string | null) => {
    // editor_agent 走同一条 PATCH：合同里它是 topic 编辑权限的一部分。
    const updated = await updateConversationTopic(token, slug, topic.id, { expected_revision: topic.revision, editor_agent: agentName });
    replaceTopic(updated);
    return updated;
  }, [token, slug, replaceTopic]);

  const ingestFrame = useCallback((frame: TopicActivityFrame, options?: { viewing?: boolean }) => {
    setListing((current) => current === null
      ? current
      : applyIncomingActivity(current, frame, { viewing: options?.viewing === true, scope: scopeRef.current }));
  }, []);

  // 每条 scope 一条上报目标；队列本身是纯逻辑（lib/topicReadQueue），这里只接副作用。
  const readQueue = useRef(new TopicReadQueue());

  const reportVisible = useCallback((seq: number) => {
    const viewerScope = scopeRef.current;
    if (viewerScope.kind === "all") return; // 「全部」没有主题归属，服务端也不该收到笼统已读
    if (!Number.isFinite(seq) || seq <= 0) return;
    readQueue.current.observe(
      topicScopeKey(viewerScope),
      viewerScope.kind === "topic" ? viewerScope.id : "unassigned",
      seq,
    );
  }, []);

  // 节流提交：每个 scope 每 5 秒最多一次；失焦时尽力补交；失败可重试、目标不回退。
  // 切走的作用域仍留在队列里继续提交，不会因为当前视图变了而丢进度。
  useEffect(() => {
    let active = true;
    const flush = () => {
      const due = readQueue.current.takeDue(Date.now(), READ_THROTTLE_MS);
      for (const entry of due) {
        const submitted = entry.observed;
        void markConversationTopicRead(token, slug, entry.topicId, submitted)
          .then((confirmed) => {
            if (!active) return;
            // 服务端可能把值 clamp 到现存最大 seq；用返回值推进 acked。
            readQueue.current.settle(entry.key, confirmed, submitted);
            setListing((current) => {
              if (current === null) return current;
              // 只有“已经看到该主题最新一条”时才把红点清零；否则留给下一次列表刷新重算。
              if (entry.topicId === "unassigned") {
                if (confirmed < current.unassigned.last_message_seq) return current;
                return { ...current, unassigned: { ...current.unassigned, last_visible_seq: confirmed, unread_count: 0 } };
              }
              const index = current.topics.findIndex((topic) => topic.id === entry.topicId);
              if (index < 0) return current;
              const topic = current.topics[index]!;
              if (confirmed < topic.last_message_seq) return current;
              const topics = current.topics.slice();
              topics[index] = { ...topic, last_visible_seq: confirmed, unread_count: 0 };
              return { ...current, topics };
            });
          })
          .catch(() => {
            if (!active) return;
            readQueue.current.fail(entry.key);
          });
      }
    };
    const timer = window.setInterval(flush, 1_000);
    const onHide = () => { if (document.visibilityState === "hidden") flush(); };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [token, slug, accountKey]);

  // 换账号/换频道：旧身份的已读进度与在途请求一律作废，绝不写进新身份。
  useEffect(() => {
    readQueue.current.clear();
  }, [token, slug, accountKey]);

  const currentTopic = useMemo(() => {
    if (scope.kind !== "topic") return null;
    return listing?.topics.find((topic) => topic.id === scope.id) ?? null;
  }, [listing, scope]);

  return {
    listing,
    scope,
    scopeKey: topicScopeKey(scope),
    currentTopic,
    loading,
    error,
    hasMore: listing?.next_cursor !== null && listing?.next_cursor !== undefined,
    selectScope,
    reload: load,
    loadMore,
    notifyChanged,
    saveSummary,
    delegate,
    create,
    rename,
    setStatus,
    ingestFrame,
    reportVisible,
  };
}
