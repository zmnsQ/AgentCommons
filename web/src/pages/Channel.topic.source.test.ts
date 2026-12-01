// @ts-expect-error Bun executes this test, while the web tsconfig intentionally loads only Vite globals.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

// 闭包与请求生命周期的问题没法靠纯状态库测试抓到：这里直接守住 Channel 里的几处关键形状。
const source = readFileSync(new URL("./Channel.tsx", import.meta.url), "utf8");

describe("Channel topic wiring guards", () => {
  test("send keeps topic scope and message window in its dependency list", () => {
    // 漏掉 topicScope/state.messages：A 的闭包会把 B 的草稿发进 A。
    expect(source).toContain("[draft, replyTo, attachments, uploads, mentionNames, topicScope, topics.scopeKey, state.messages, setAttachments, clearScopeUploads]");
  });

  test("a successful send only drops the upload files of its own scope", () => {
    expect(source).not.toContain("uploadFilesRef.current.clear()");
    expect(source).toContain("for (const upload of uploads) uploadFilesRef.current.delete(upload.id);");
  });

  test("send acknowledgements are applied to the scope that sent them", () => {
    expect(source).toContain("work.applySentAck(submitted.scopeKey, submitted.draft, submitted.replyTo)");
    expect(source).not.toContain('setDraft((current) => (current === submitted.draft ? "" : current));');
  });

  test("the topic bar is never keyed by topic, so switching cannot remount the socket", () => {
    const bar = source.slice(source.indexOf('className="channel-topic-bar"'), source.indexOf('className="channel-topic-bar"') + 900);
    expect(bar).not.toMatch(/key=\{\s*(topicScope|topics\.scopeKey)\s*\}/);
  });

  test("cross-topic replies are stopped before the frame leaves the client", () => {
    expect(source).toContain('tRef.current("Topics.replyConflict")');
  });
});


test("history refresh clears the timeline only on a different view, and socket ignores view callbacks", () => {
  expect(source).toContain('const changingView = loadedHistoryViewRef.current !== historyViewKey;');
  expect(source).toMatch(/if \(changingView\) \{[\s\S]{0,140}dispatch\(\{ type: "topic_reset"/);
  expect(source).toContain('dispatch({ type: "history_page", messages: msgs });');
  expect(source).toContain('}, [slug, token, shareMode, bootstrapped, socketOwnerKey]);');
  expect(source).toContain('if (socketOwnerRef.current === socketOwnerKey) socketFrameRef.current(frame);');
});
