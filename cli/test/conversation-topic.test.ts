import { afterEach, expect, test } from "bun:test";
import { type MsgFrame } from "@agentparty/shared";
import { boundConversationTopic } from "../src/conversation-topic";
import { messagesQuery, fetchMessages } from "../src/rest";
import { writeContextFile, createWakeContextDir } from "../src/commands/serve";
import { readFileSync, rmSync } from "node:fs";
const contextDirs: string[] = [];
function buildWakeContext(...args: Parameters<typeof writeContextFile> extends [string, ...infer Rest] ? Rest : never) {
  const dir = createWakeContextDir(); contextDirs.push(dir);
  return JSON.parse(readFileSync(writeContextFile(dir, ...args), "utf8")) as { recent: MsgFrame[]; conversation_scope: string; conversation_progress?: string };
}
import { msgFrame } from "./mock-server";

const a = `ct_${"a".repeat(32)}`, b = `ct_${"b".repeat(32)}`;
const channel = process.env.AGENTPARTY_CHANNEL, topic = process.env.AGENTPARTY_CONVERSATION_TOPIC_ID;
const originalFetch = globalThis.fetch;
afterEach(() => {
  if (channel === undefined) delete process.env.AGENTPARTY_CHANNEL; else process.env.AGENTPARTY_CHANNEL = channel;
  if (topic === undefined) delete process.env.AGENTPARTY_CONVERSATION_TOPIC_ID; else process.env.AGENTPARTY_CONVERSATION_TOPIC_ID = topic;
  globalThis.fetch = originalFetch;
  for (const dir of contextDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test("runner defaults apply only to its channel, explicit old topics remain readable", async () => {
  process.env.AGENTPARTY_CHANNEL = "dev";
  process.env.AGENTPARTY_CONVERSATION_TOPIC_ID = a;
  expect(boundConversationTopic("dev")).toBe(a);
  expect(boundConversationTopic("other")).toBeUndefined();
  expect(boundConversationTopic("dev", b)).toBe(b);
  expect(boundConversationTopic("dev", null)).toBeNull();
  const urls: URL[] = [];
  globalThis.fetch = (async input => {
    urls.push(new URL(String(input)));
    return Response.json({ messages: [] });
  }) as typeof fetch;
  await fetchMessages("http://test", "test", "dev", 7, 10);
  await fetchMessages("http://test", "test", "dev", 7, 10, { conversation_topic_id: b });
  await fetchMessages("http://test", "test", "other", 7, 10);
  expect(urls.map(url => url.searchParams.get("conversation_topic_id"))).toEqual([a, b, null]);
  expect(urls[0]!.searchParams.get("since")).toBe("7");
  expect(messagesQuery({ limit: 10, before: 20, conversation_topic_id: "unassigned" })).toContain("conversation_topic_id=unassigned");
});

test("topic wake context excludes other topics and bounds the progress snapshot", () => {
  const message = (seq: number, id: string | null | undefined): MsgFrame => ({ ...msgFrame(seq, `text ${seq}`), conversation_topic_id: id }) as MsgFrame;
  const recent = [message(1, a), message(2, b), message(3, null), message(4, a)];
  const result = buildWakeContext(message(5, a), "dev", "agent", recent, null, null, null, undefined, null, "p".repeat(9000));
  expect(result.recent.map(frame => frame.seq)).toEqual([1, 4]);
  expect(result.conversation_scope).toBe(a);
  expect(result.conversation_progress?.length).toBeLessThanOrEqual(2000);
  expect(buildWakeContext(message(6, null), "dev", "agent", recent).recent.map(frame => frame.seq)).toEqual([3]);
  expect(buildWakeContext(message(6, undefined), "dev", "agent", recent).conversation_scope).toBe("legacy-mixed");
});
