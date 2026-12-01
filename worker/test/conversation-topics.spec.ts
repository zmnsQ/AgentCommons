import { describe, expect, it } from "vitest";
import { env, runInDurableObject } from "cloudflare:test";
import { enableMcpFixture } from "./mcp-test-helpers";
import { api, createChannel, seedToken, WsClient } from "./helpers";
import { TOPIC_BODY_QUOTA } from "../src/conversation-topics";

async function setup() {
  const human = await seedToken("human");
  const slug = await createChannel(human.token);
  const base = `/api/channels/${slug}`;
  const create = async (title: string, request_id = crypto.randomUUID()) => {
    const res = await api(`${base}/topics`, human.token, { method: "POST", body: JSON.stringify({ title, request_id }) });
    expect(res.status).toBe(200);
    return await res.json() as any;
  };
  const send = async (body: string, extra: Record<string, unknown> = {}, token = human.token) => api(`${base}/messages`, token, { method: "POST", body: JSON.stringify({ kind: "message", body, mentions: [], ...extra }) });
  const messages = async (scope?: string, query = "") => {
    const res = await api(`${base}/messages?${scope ? `conversation_topic_id=${scope}&` : ""}${query}`, human.token);
    expect(res.status).toBe(200); return await res.json() as any;
  };
  return { human, slug, base, create, send, messages };
}

describe("independent conversation topics", () => {
  it("requires a one-time human delegation, fences late summaries and cleans derived content on retraction", async () => {
    const f = await setup(), topic = (await f.create("A")).topic;
    const source = await f.send("source detail", { conversation_topic_id: topic.id }).then(r => r.json()) as any;
    const agent = await seedToken("agent", `namer-${crypto.randomUUID().slice(0, 8)}`, { channelScope: f.slug, owner: "topic-agent-owner" });
    const patch = (token: string, body: unknown) => api(`${f.base}/topics/${topic.id}`, token, { method: "PATCH", body: JSON.stringify(body) });
    const suggestion = { expected_revision: 1, title: "Agent title", summary: "source detail", summary_source_seqs: [source.seq] };
    expect((await patch(agent.token, suggestion)).status).toBe(403);
    const grant = await patch(f.human.token, { expected_revision: 1, editor_agent: agent.name }).then(r => r.json()) as any;
    expect(grant.topic.editing_agent).toBe(agent.name);
    expect((await patch(agent.token, { ...suggestion, expected_revision: grant.topic.revision })).status).toBe(200);
    expect((await patch(agent.token, { ...suggestion, expected_revision: 3 })).status).toBe(403);
    expect((await api(`${f.base}/messages/${source.seq}/retract`, f.human.token, { method: "POST", body: "{}" })).status).toBe(200);
    const after = await api(`${f.base}/topics/${topic.id}`, f.human.token).then(r => r.json()) as any;
    expect(after.topic.summary).toBeNull(); expect(after.topic.title).not.toBe("Agent title");
    const grant2 = await patch(f.human.token, { expected_revision: after.topic.revision, editor_agent: agent.name }).then(r => r.json()) as any;
    await patch(f.human.token, { expected_revision: grant2.topic.revision, title: "Human wins" });
    expect((await patch(agent.token, { ...suggestion, expected_revision: grant2.topic.revision })).status).toBe(403);
  });

  it("links stable channel tasks and their status messages to their original topic", async () => {
    const f = await setup(), a = (await f.create("A")).topic, b = (await f.create("B")).topic;
    const created = await api(`${f.base}/tasks`, f.human.token, { method: "POST", body: JSON.stringify({ title: "Continue old work", external_ref: "same-request", conversation_topic_id: a.id }) });
    expect(created.status).toBe(201); const task = await created.json() as any;
    expect(task.conversation_topic_id).toBe(a.id);
    expect((await api(`${f.base}/tasks`, f.human.token, { method: "POST", body: JSON.stringify({ title: "Continue old work", external_ref: "same-request", conversation_topic_id: b.id }) })).status).toBe(409);
    const listed = await api(`${f.base}/tasks?conversation_topic_id=${a.id}`, f.human.token).then(r => r.json()) as any;
    expect(listed.tasks.map((t: any) => t.id)).toEqual([task.id]);
    expect((await api(`${f.base}/tasks?conversation_topic_id=${b.id}`, f.human.token).then(r => r.json()) as any).tasks).toEqual([]);
    const update = await api(`${f.base}/tasks/${task.id}`, f.human.token, { method: "PATCH", body: JSON.stringify({ state: "in_progress" }) });
    expect(update.status).toBe(200);
    expect((await f.messages(a.id)).messages.every((m: any) => m.conversation_topic_id === a.id)).toBe(true);
    expect((await f.messages(b.id)).messages).toEqual([]);
  });
  it("keeps independent live subscriptions on one socket per viewer and reports other-topic activity", async () => {
    const f = await setup(); const a = (await f.create("A")).topic, b = (await f.create("B")).topic;
    const wa = await WsClient.open(f.slug, f.human.token), wb = await WsClient.open(f.slug, f.human.token);
    try {
      await wa.nextOfType("welcome"); await wb.nextOfType("welcome");
      wa.send({ type: "hello", since: 0, conversation_topics: "v1", conversation_topic_id: a.id });
      wb.send({ type: "hello", since: 0, conversation_topics: "v1", conversation_topic_id: b.id });
      expect((await wa.nextOfType("topic_history_page")).resync_required).toBe(true);
      await wb.nextOfType("topic_history_page");
      await f.send("only A body", { conversation_topic_id: a.id });
      expect((await wa.nextOfType("msg")).body).toBe("only A body");
      const activity = await wb.nextOfType("topic_activity"); expect(activity.conversation_topic_id).toBe(a.id);
      expect(activity).not.toHaveProperty("body");
      wb.send({ type: "topic_select", conversation_topic_id: a.id });
      wb.send({ type: "ping" }); await wb.nextOfType("pong");
      await f.send("continued A", { conversation_topic_id: a.id });
      expect((await wb.nextOfType("msg")).body).toBe("continued A");
    } finally { wa.close(); wb.close(); }
  });

  it("preserves topic history across the old count cutoff and enforces an honest storage quota", async () => {
    const f = await setup(); await f.send("keep old body"); const topic = (await f.create("A")).topic;
    const stub = env.CHANNELS.get(env.CHANNELS.idFromName(f.slug));
    await runInDurableObject(stub, (_instance, state) => { state.storage.sql.exec("UPDATE meta SET value='10099' WHERE key='seq'"); });
    expect((await f.send("cross old cutoff", { conversation_topic_id: topic.id })).status).toBe(200);
    expect((await f.messages()).messages.some((m: any) => m.body === "keep old body")).toBe(true);
    await runInDurableObject(stub, (_instance, state) => { state.storage.sql.exec("UPDATE conversation_topic_state SET body_bytes=?", TOPIC_BODY_QUOTA); });
    const blocked = await f.send("must not evict old messages", { conversation_topic_id: topic.id }); expect(blocked.status).toBe(403);
    expect((await blocked.json() as any).error.code).toBe("quota_exceeded");
    expect((await f.messages()).messages).toHaveLength(2);
  });

  it("continues a bounded search after an empty page without leaking another topic", async () => {
    const f = await setup(); const a = (await f.create("A")).topic, b = (await f.create("B")).topic;
    const stub = env.CHANNELS.get(env.CHANNELS.idFromName(f.slug));
    await runInDurableObject(stub, (_instance, state) => {
      for (let seq = 1; seq <= 502; seq++) state.storage.sql.exec("INSERT INTO messages(seq,sender_name,sender_kind,kind,body,ts,conversation_topic_id) VALUES (?,'test','human','message',?,?,?)", seq, seq === 1 ? "needle" : "noise", Date.now(), a.id);
      state.storage.sql.exec("UPDATE meta SET value='502' WHERE key='seq'");
    });
    await f.send("needle in B", { conversation_topic_id: b.id });
    const first = await api(`${f.base}/search?q=needle&conversation_topic_id=${a.id}`, f.human.token).then(r => r.json()) as any;
    expect(first.hits).toHaveLength(0); expect(first.has_more).toBe(true);
    const next = await api(`${f.base}/search?q=needle&conversation_topic_id=${a.id}&before=${first.next_before}`, f.human.token).then(r => r.json()) as any;
    expect(next.hits.map((h: any) => h.seq)).toEqual([1]); expect(next.has_more).toBe(false);
  });
  it("collects retained history once, leaves subsequent legacy messages unassigned, and paginates isolated scopes", async () => {
    const f = await setup();
    expect((await api(`${f.base}/topics`, f.human.token).then(r => r.json()) as any).topics_enabled).toBe(false);
    await f.send("old 1"); await f.send("old 2");
    const first = await f.create("new A");
    expect(first.legacy_topic.message_count).toBe(2);
    expect((await f.messages(first.legacy_topic.id)).messages.map((m: any) => m.body)).toEqual(["old 1", "old 2"]);
    expect((await f.messages(first.topic.id)).messages).toHaveLength(0);
    await f.send("A1", { conversation_topic_id: first.topic.id });
    const second = await f.create("new B");
    expect(second.legacy_topic).toBeNull();
    await f.send("B1", { conversation_topic_id: second.topic.id });
    await f.send("A2", { conversation_topic_id: first.topic.id });
    await f.send("old client");
    expect((await f.messages(first.topic.id, "before=99&limit=1")).messages.map((m: any) => m.body)).toEqual(["A2"]);
    expect((await f.messages(first.topic.id, "around=4")).messages).toHaveLength(0);
    expect((await f.messages("unassigned")).messages.map((m: any) => m.body)).toEqual(["old client"]);
    expect((await f.messages()).messages).toHaveLength(6);
  });

  it("writes replies into the parent topic, rejecting explicit conflicts and foreign topic IDs", async () => {
    const f = await setup(); const a = (await f.create("A")).topic, b = (await f.create("B")).topic;
    const sent = await f.send("question", { conversation_topic_id: a.id }).then(r => r.json()) as any;
    expect((await f.send("late reply", { reply_to: sent.seq })).status).toBe(200);
    expect((await f.messages(a.id)).messages.map((m: any) => m.conversation_topic_id)).toEqual([a.id, a.id]);
    expect((await f.send("wrong", { reply_to: sent.seq, conversation_topic_id: b.id })).status).toBe(400);
    expect((await f.send("foreign", { conversation_topic_id: `ct_${"0".repeat(32)}` })).status).toBe(400);
    expect((await f.messages(b.id)).messages).toHaveLength(0);
  });

  it("creates idempotently and protects drafts from concurrent metadata edits", async () => {
    const f = await setup(); const first = await f.create("A", "request:1");
    expect((await f.create("A", "request:1")).topic.id).toBe(first.topic.id);
    const conflict = await api(`${f.base}/topics`, f.human.token, { method: "POST", body: JSON.stringify({ title: "B", request_id: "request:1" }) });
    expect(conflict.status).toBe(409);
    const patch = (revision: number, title: string) => api(`${f.base}/topics/${first.topic.id}`, f.human.token, { method: "PATCH", body: JSON.stringify({ expected_revision: revision, title }) });
    expect((await patch(1, "renamed")).status).toBe(200);
    const stale = await patch(1, "overwrite"); expect(stale.status).toBe(409);
    expect((await stale.json() as any).topic).toMatchObject({ title: "renamed", revision: 2 });
  });

  it("tracks human visible reading separately per topic with monotonic clamping", async () => {
    const f = await setup(); const a = (await f.create("A")).topic, b = (await f.create("B")).topic;
    await f.send("A1", { conversation_topic_id: a.id }); await f.send("B1", { conversation_topic_id: b.id }); await f.send("legacy");
    const mark = (id: string, seq: number) => api(`${f.base}/topics/${id}/read`, f.human.token, { method: "PUT", body: JSON.stringify({ last_visible_seq: seq }) });
    expect((await mark(b.id, 999).then(r => r.json()) as any).last_visible_seq).toBe(2);
    expect((await mark(b.id, 0).then(r => r.json()) as any).last_visible_seq).toBe(2);
    const listed = await api(`${f.base}/topics`, f.human.token).then(r => r.json()) as any;
    expect(listed.topics.find((t: any) => t.id === a.id).unread_count).toBe(1);
    expect(listed.topics.find((t: any) => t.id === b.id).unread_count).toBe(0);
    expect(listed.unassigned.unread_count).toBe(1);
  });

  it("does not grant agents topic management or human read state, preserving message access", async () => {
    const f = await setup(); const topic = (await f.create("A")).topic;
    const agent = await seedToken("agent", "topic-agent", { channelScope: f.slug });
    expect((await api(`${f.base}/topics`, agent.token)).status).toBe(200);
    expect((await api(`${f.base}/topics`, agent.token, { method: "POST", body: JSON.stringify({ title: "bad", request_id: "bad" }) })).status).toBe(403);
    expect((await api(`${f.base}/topics/${topic.id}/read`, agent.token, { method: "PUT", body: JSON.stringify({ last_visible_seq: 0 }) })).status).toBe(403);
    expect((await f.send("agent message", { conversation_topic_id: topic.id }, agent.token)).status).toBe(200);
  });

  it("supports actual MCP cursor advancement and topic scope through the storage endpoint", async () => {
    const f = await setup(); const topic = (await f.create("A")).topic;
    await f.send("one", { conversation_topic_id: topic.id }); await f.send("two", { conversation_topic_id: topic.id });
    const agent = await seedToken("agent", "cursor-agent", { channelScope: f.slug });
    await env.DB.prepare("UPDATE channels SET owner_account=? WHERE slug=?").bind("topic-test-owner", f.slug).run();
    await enableMcpFixture(f.slug, "topic-test-owner");
    const read = async (after: number) => {
      const response = await api(`${f.base}/mcp`, agent.token, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "commons_read_messages", arguments: { after, limit: 1, conversation_topic_id: topic.id } } }) });
      expect(response.status).toBe(200); const data = await response.json() as any;
      expect(data.result.isError).toBe(false); return data.result.structuredContent;
    };
    const first = await read(0); expect(first.messages[0].body).toBe("one");
    const second = await read(first.next_after); expect(second.messages[0].body).toBe("two");
    expect((await read(second.next_after)).messages).toEqual([]);
  });
});
