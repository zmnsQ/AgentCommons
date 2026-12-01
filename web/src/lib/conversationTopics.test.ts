import { describe, expect, test } from "bun:test";
import type { Attachment } from "@agentparty/shared";
import {
  ALL_MESSAGES_SCOPE,
  UNASSIGNED_SCOPE,
  createScopeGuard,
  emptyTopicWorkState,
  formatTopicUnread,
  mergeVisibleSeq,
  parseTopicScopeKey,
  parseTopicWork,
  pendingUploadsInScope,
  readTopicWork,
  resolveReplyTopic,
  setDraftBody,
  settleUpload,
  startUpload,
  topicDraft,
  topicScopeKey,
  topicScopeQuery,
  topicScopeSendTarget,
  topicWorkStorageKey,
  writeTopicWork,
  applyIncomingActivity,
  resolveScopeAfterListing,
} from "./conversationTopics";

const file: Attachment = { key: "dev/abc/report.pdf", filename: "report.pdf", content_type: "application/pdf", size: 12, url: "/api/x" };

function memoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    dump: () => Object.fromEntries(map),
  };
}

describe("topic scope", () => {
  test("all scope omits the query parameter entirely", () => {
    expect(topicScopeQuery(ALL_MESSAGES_SCOPE)).toEqual({});
  });

  test("unassigned uses the literal sentinel", () => {
    expect(topicScopeQuery(UNASSIGNED_SCOPE)).toEqual({ conversation_topic_id: "unassigned" });
  });

  test("explicit topic sends the id", () => {
    expect(topicScopeQuery({ kind: "topic", id: "t_9" })).toEqual({ conversation_topic_id: "t_9" });
  });

  test("scope keys round-trip, including ids that contain the separator", () => {
    for (const scope of [ALL_MESSAGES_SCOPE, UNASSIGNED_SCOPE, { kind: "topic" as const, id: "t:1:2" }]) {
      expect(parseTopicScopeKey(topicScopeKey(scope))).toEqual(scope);
    }
  });

  test("an unknown key degrades to all messages instead of throwing", () => {
    expect(parseTopicScopeKey("garbage")).toEqual(ALL_MESSAGES_SCOPE);
  });

  test("sending never infers a topic from the view", () => {
    expect(topicScopeSendTarget(ALL_MESSAGES_SCOPE)).toBeNull();
    expect(topicScopeSendTarget(UNASSIGNED_SCOPE)).toBeNull();
    expect(topicScopeSendTarget({ kind: "topic", id: "t_1" })).toBe("t_1");
  });
});

describe("scope reconciliation after loading a page", () => {
  const page = (ids: string[], next: string | null) => ({
    topics_enabled: true,
    topics: ids.map((id) => ({ id })),
    next_cursor: next,
  });

  test("a topic missing from the first page survives while more pages exist", () => {
    // 老主题落在第 2 页：首屏缺失不是删除的证据。
    expect(resolveScopeAfterListing({ kind: "topic", id: "old" }, page(["new1"], "cursor2"))).toEqual({ kind: "topic", id: "old" });
  });

  test("only an exhausted list proves the topic is gone", () => {
    expect(resolveScopeAfterListing({ kind: "topic", id: "old" }, page(["new1"], null))).toEqual(ALL_MESSAGES_SCOPE);
  });

  test("a present topic is kept and all-scope is untouched", () => {
    expect(resolveScopeAfterListing({ kind: "topic", id: "new1" }, page(["new1"], "cursor2"))).toEqual({ kind: "topic", id: "new1" });
    expect(resolveScopeAfterListing(ALL_MESSAGES_SCOPE, page([], null))).toEqual(ALL_MESSAGES_SCOPE);
  });

  test("turning topics off returns everyone to the flat view", () => {
    expect(resolveScopeAfterListing({ kind: "topic", id: "a" }, { topics_enabled: false, topics: [{ id: "a" }], next_cursor: null })).toEqual(ALL_MESSAGES_SCOPE);
  });
});

describe("incoming activity accounting", () => {
  const base = {
    topics_enabled: true,
    legacy_topic_id: "t0",
    legacy_cutoff_seq: 0,
    topics: [{
      id: "t1", title: "A", status: "active" as const, revision: 1, summary: null, summary_stale: false,
      created_by: "x", created_at: 1, updated_at: 1, last_message_seq: 10, message_count: 3,
      body_bytes: 10, last_visible_seq: 5, unread_count: 0, can_edit: true,
    }],
    unassigned: { message_count: 0, last_message_seq: 2, last_visible_seq: 0, unread_count: 0 },
    next_cursor: null,
    storage: { body_bytes: 1, limit_bytes: 10, warning: false, message_retention_ms: null },
  };

  test("a status activity is not new content and never raises unread", () => {
    const next = applyIncomingActivity(base, { seq: 11, conversation_topic_id: "t1", kind: "status" }, { viewing: false, scope: { kind: "topic", id: "t1" } });
    expect(next).toBe(base);
  });

  test("an edit (same seq) is deduped against the last message watermark", () => {
    const next = applyIncomingActivity(base, { seq: 10, conversation_topic_id: "t1", kind: "message", rev_seq: 99 }, { viewing: false, scope: { kind: "topic", id: "t1" } });
    expect(next).toBe(base);
  });

  test("a message in another topic raises unread even while scoped elsewhere", () => {
    const next = applyIncomingActivity(base, { seq: 11, conversation_topic_id: "t1", kind: "message" }, { viewing: false, scope: { kind: "unassigned" } });
    expect(next.topics[0]!.unread_count).toBe(1);
    expect(next.topics[0]!.message_count).toBe(4);
    expect(next.topics[0]!.last_message_seq).toBe(11);
  });

  test("watching the current topic at the bottom does not raise unread", () => {
    const next = applyIncomingActivity(base, { seq: 11, conversation_topic_id: "t1", kind: "message" }, { viewing: true, scope: { kind: "topic", id: "t1" } });
    expect(next.topics[0]!.unread_count).toBe(0);
    expect(next.topics[0]!.message_count).toBe(4);
  });

  test("the current topic still accrues unread while the tab is hidden", () => {
    const next = applyIncomingActivity(base, { seq: 11, conversation_topic_id: "t1", kind: "message" }, { viewing: false, scope: { kind: "topic", id: "t1" } });
    expect(next.topics[0]!.unread_count).toBe(1);
  });

  test("unassigned messages are counted separately and deduped", () => {
    const first = applyIncomingActivity(base, { seq: 3, conversation_topic_id: null, kind: "message" }, { viewing: false, scope: { kind: "topic", id: "t1" } });
    expect(first.unassigned.unread_count).toBe(1);
    const again = applyIncomingActivity(first, { seq: 3, conversation_topic_id: null, kind: "message" }, { viewing: false, scope: { kind: "topic", id: "t1" } });
    expect(again).toBe(first);
  });
});

describe("unread and reading position", () => {
  test("caps the badge at 99+ because the server truncates at 100", () => {
    expect(formatTopicUnread(0)).toBe("");
    expect(formatTopicUnread(-3)).toBe("");
    expect(formatTopicUnread(7)).toBe("7");
    expect(formatTopicUnread(99)).toBe("99");
    expect(formatTopicUnread(100)).toBe("99+");
  });

  test("merging progress never moves backwards", () => {
    expect(mergeVisibleSeq(50, 40)).toBe(50);
    expect(mergeVisibleSeq(50, 80)).toBe(80);
    expect(mergeVisibleSeq(null, 12)).toBe(12);
    expect(mergeVisibleSeq(undefined, Number.NaN)).toBe(0);
  });
});

describe("reply ownership", () => {
  test("a reply inherits its parent topic even when the view is elsewhere", () => {
    expect(resolveReplyTopic({ replyTopic: "t_a", explicitTopic: "t_a" })).toEqual({ ok: true, topicId: "t_a" });
    expect(resolveReplyTopic({ replyTopic: "t_a", explicitTopic: null })).toEqual({ ok: true, topicId: "t_a" });
    expect(resolveReplyTopic({ replyTopic: "t_a", explicitTopic: undefined })).toEqual({ ok: true, topicId: "t_a" });
  });

  test("a mismatch is reported before sending instead of being silently rewritten", () => {
    expect(resolveReplyTopic({ replyTopic: "t_a", explicitTopic: "t_b" })).toEqual({
      ok: false,
      reason: "topic_mismatch",
      expected: "t_a",
      given: "t_b",
    });
  });

  test("a rootless message keeps the explicit target (null means unassigned)", () => {
    expect(resolveReplyTopic({ replyTopic: null, explicitTopic: null })).toEqual({ ok: true, topicId: null });
    expect(resolveReplyTopic({ replyTopic: null, explicitTopic: "t_b" })).toEqual({ ok: true, topicId: "t_b" });
  });
});

describe("per-topic work isolation", () => {
  test("drafts are keyed by scope and do not leak across a switch", () => {
    let state = emptyTopicWorkState();
    state = setDraftBody(state, "topic:a", "half-written A");
    state = setDraftBody(state, "topic:b", "half-written B");
    expect(topicDraft(state, "topic:a").body).toBe("half-written A");
    expect(topicDraft(state, "topic:b").body).toBe("half-written B");
    expect(topicDraft(state, "topic:c").body).toBe("");
  });

  test("an upload that resolves after a switch lands in the scope that started it", () => {
    let state = emptyTopicWorkState();
    state = startUpload(state, { id: "u1", scopeKey: "topic:a", filename: "a.txt" });
    // 用户已切到 B，才开始处理 A 的上传结果
    state = setDraftBody(state, "topic:b", "typing in B");
    state = settleUpload(state, "u1", file);
    expect(topicDraft(state, "topic:a").attachments.map((item) => item.key)).toEqual([file.key]);
    expect(topicDraft(state, "topic:b").attachments).toEqual([]);
    expect(state.uploads.u1).toBeUndefined();
  });

  test("upload state is reported per scope so the composer only blocks its own topic", () => {
    let state = startUpload(emptyTopicWorkState(), { id: "u1", scopeKey: "topic:a", filename: "a.txt" });
    expect(pendingUploadsInScope(state, "topic:a")).toHaveLength(1);
    expect(pendingUploadsInScope(state, "topic:b")).toHaveLength(0);
  });

  test("a settled attachment is not duplicated by a retry", () => {
    let state = startUpload(emptyTopicWorkState(), { id: "u1", scopeKey: "topic:a", filename: "a.txt" });
    state = settleUpload(state, "u1", file);
    state = settleUpload(state, "u1", file);
    expect(topicDraft(state, "topic:a").attachments).toHaveLength(1);
  });

  test("the guard invalidates results from the previous scope", () => {
    const guard = createScopeGuard();
    const first = guard.begin();
    expect(guard.isCurrent(first)).toBe(true);
    const second = guard.begin();
    expect(guard.isCurrent(first)).toBe(false);
    expect(guard.isCurrent(second)).toBe(true);
  });
});

describe("persistence", () => {
  const owner = { server: "https://a.example", account: "me@example.com", channel: "dev" };

  test("storage key separates server, account and channel", () => {
    const key = topicWorkStorageKey(owner);
    expect(key).toContain(encodeURIComponent("https://a.example"));
    expect(key).toContain(encodeURIComponent("me@example.com"));
    expect(topicWorkStorageKey({ ...owner, channel: "other" })).not.toBe(key);
  });

  test("round-trips drafts and drops empty ones", () => {
    const storage = memoryStorage();
    let state = setDraftBody(emptyTopicWorkState(), "topic:a", "keep me");
    state = setDraftBody(state, "topic:b", "");
    writeTopicWork(storage, owner, state);
    const restored = readTopicWork(storage, owner);
    expect(restored.drafts["topic:a"]?.body).toBe("keep me");
    expect(restored.drafts["topic:b"]).toBeUndefined();
  });

  test("corrupt cache never blocks the channel page", () => {
    expect(parseTopicWork("{")).toEqual(emptyTopicWorkState());
    expect(parseTopicWork("null")).toEqual(emptyTopicWorkState());
    expect(parseTopicWork(JSON.stringify({ drafts: { x: 5 } }))).toEqual(emptyTopicWorkState());
    expect(parseTopicWork(JSON.stringify({ scroll: { "topic:a": 10, "topic:b": "x" } })).scroll).toEqual({ "topic:a": 10 });
  });

  test("a throwing storage backend still yields a usable state", () => {
    const storage = {
      getItem() {
        throw new Error("denied");
      },
    };
    expect(readTopicWork(storage, owner)).toEqual(emptyTopicWorkState());
  });
});
