import { afterEach, describe, expect, test } from "bun:test";
import {
  TopicConflictError,
  createConversationTopic,
  fetchConversationTopics,
  markConversationTopicRead,
  topicFromJson,
  updateConversationTopic,
} from "./conversationTopicsApi";

const originalFetch = Object.getOwnPropertyDescriptor(globalThis, "fetch");
afterEach(() => {
  if (originalFetch === undefined) Reflect.deleteProperty(globalThis, "fetch");
  else Object.defineProperty(globalThis, "fetch", originalFetch);
});

type Call = { url: string; init?: RequestInit };

function mockFetch(body: unknown, status = 200, calls: Call[] = [], headers: Record<string, string> = {}) {
  Object.defineProperty(globalThis, "fetch", {
    configurable: true,
    value: async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
    },
  });
  return calls;
}

const topic = {
  id: "t1", title: "修复服务掉线", status: "active", revision: 3, summary: null, summary_stale: false,
  created_by: "leo", created_at: 1, updated_at: 2, last_message_seq: 40, message_count: 12,
  body_bytes: 900, last_visible_seq: 30, unread_count: 4, can_edit: true,
};

const listing = {
  topics_enabled: true,
  legacy_topic_id: "t0",
  legacy_cutoff_seq: 120,
  topics: [topic],
  unassigned: { message_count: 2, last_message_seq: 41, last_visible_seq: 0, unread_count: 2 },
  next_cursor: null,
  storage: { body_bytes: 1000, limit_bytes: 5000, warning: false, message_retention_ms: null },
};

describe("topics listing", () => {
  test("probes with limit<=50 and no cursor on first load", async () => {
    const calls = mockFetch(listing);
    const result = await fetchConversationTopics("tok", "dev");
    expect(calls[0]!.url).toContain("/api/channels/dev/topics?limit=50");
    expect(calls[0]!.url).not.toContain("cursor=");
    expect(result.topics_enabled).toBe(true);
    expect(result.topics[0]!.id).toBe("t1");
    expect(result.unassigned.unread_count).toBe(2);
    expect(result.storage.limit_bytes).toBe(5000);
  });

  test("a disabled channel still returns an empty listing instead of 404", async () => {
    mockFetch({ topics_enabled: false, legacy_topic_id: null, legacy_cutoff_seq: null, topics: [], unassigned: {}, next_cursor: null, storage: {} });
    const result = await fetchConversationTopics("tok", "dev");
    expect(result.topics_enabled).toBe(false);
    expect(result.topics).toEqual([]);
    expect(result.storage.body_bytes).toBe(0);
  });

  test("cursor is forwarded verbatim and capped at 50", async () => {
    const calls = mockFetch(listing);
    await fetchConversationTopics("tok", "dev", { limit: 999, cursor: "c2" });
    expect(calls[0]!.url).toContain("limit=50");
    expect(calls[0]!.url).toContain("cursor=c2");
  });

  test("a malformed topic aborts instead of rendering a broken row", async () => {
    mockFetch({ ...listing, topics: [{ title: "no id" }] });
    await expect(fetchConversationTopics("tok", "dev")).rejects.toThrow("Malformed conversation topic");
  });

  test("403 keeps the server code so the UI can explain the real reason", async () => {
    mockFetch({ error: { code: "readonly", message: "read-only token" } }, 403);
    await expect(fetchConversationTopics("tok", "dev")).rejects.toMatchObject({ code: "readonly", serverMessage: "read-only token" });
  });
});

describe("topic writes", () => {
  test("create sends request_id for idempotent retries and returns both topics", async () => {
    const calls = mockFetch({ topic, legacy_topic: { ...topic, id: "t0" }, topics_enabled: true });
    const result = await createConversationTopic("tok", "dev", { request_id: "r1", title: "新主题", legacy_title: "历史讨论" });
    const body = JSON.parse(String(calls[0]!.init?.body));
    expect(body).toEqual({ request_id: "r1", title: "新主题", legacy_title: "历史讨论" });
    expect(result.legacy_topic?.id).toBe("t0");
    expect(result.topics_enabled).toBe(true);
  });

  test("create without a title omits it so the server can pick a deterministic name", async () => {
    const calls = mockFetch({ topic, legacy_topic: null, topics_enabled: true });
    await createConversationTopic("tok", "dev", { request_id: "r1" });
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ request_id: "r1" });
  });

  test("revision conflict surfaces the latest topic so input is not discarded", async () => {
    mockFetch({ error: { code: "conflict", message: "topic revision changed" }, topic: { ...topic, revision: 9, title: "别人改过的名字" } }, 409);
    const failure = updateConversationTopic("tok", "dev", "t1", { expected_revision: 3, title: "我的名字" });
    await expect(failure).rejects.toBeInstanceOf(TopicConflictError);
    await failure.catch((error: TopicConflictError) => {
      expect(error.topic?.revision).toBe(9);
      expect(error.topic?.title).toBe("别人改过的名字");
      expect(error.message).toBe("topic revision changed");
    });
  });

  test("read progress is clamped to a non-negative integer before sending", async () => {
    const calls = mockFetch({ last_visible_seq: 40 });
    const confirmed = await markConversationTopicRead("tok", "dev", "unassigned", 40.7);
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ last_visible_seq: 40 });
    expect(calls[0]!.url).toContain("/topics/unassigned/read");
    expect(confirmed).toBe(40);
  });

  test("topicFromJson keeps unknown statuses on active rather than dropping the topic", async () => {
    expect(topicFromJson({ ...topic, status: "weird" }).status).toBe("active");
    expect(topicFromJson({ ...topic, can_edit: undefined }).can_edit).toBe(false);
  });
});
