// @ts-expect-error Bun executes this test, while the web tsconfig intentionally loads only Vite globals.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { useTopicWork } from "./useTopicWork";
import { readTopicWork, setDraftBody, emptyTopicWorkState, writeTopicWork, type TopicWorkOwner } from "./conversationTopics";

Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { configurable: true, value: true });

const store = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  },
});
Object.defineProperty(globalThis, "window", {
  configurable: true,
  value: globalThis,
});
Object.defineProperty(globalThis, "setTimeout", { configurable: true, value: (fn: () => void) => { fn(); return 0; } });
Object.defineProperty(globalThis, "clearTimeout", { configurable: true, value: () => undefined });

const ownerA: TopicWorkOwner = { server: "https://a", account: "leo", channel: "dev" };
const ownerB: TopicWorkOwner = { server: "https://a", account: "sam", channel: "dev" };

let renderer: ReactTestRenderer | null = null;
let api: ReturnType<typeof useTopicWork> | null = null;

function Probe({ owner, scopeKey }: { owner: TopicWorkOwner; scopeKey: string }) {
  api = useTopicWork(owner, scopeKey);
  return null;
}

function mount(owner: TopicWorkOwner, scopeKey: string) {
  act(() => {
    renderer = create(<Probe owner={owner} scopeKey={scopeKey} />);
  });
  return renderer!;
}

beforeEach(() => {
  store.clear();
  api = null;
  renderer = null;
});

afterEach(() => {
  act(() => renderer?.unmount());
});

describe("scope-scoped send acknowledgement", () => {
  test("an ack clears the topic that sent it, even when another topic holds identical text", () => {
    mount(ownerA, "topic:a");
    act(() => api!.setDraft("同一条正文"));
    act(() => renderer!.update(<Probe owner={ownerA} scopeKey="topic:b" />));
    act(() => api!.setDraft("同一条正文"));
    expect(api!.draft).toBe("同一条正文");

    // A 的 ack 迟到：用户此刻在 B，两处正文完全相同。
    act(() => api!.applySentAck("topic:a", "同一条正文", null));
    expect(api!.draft).toBe("同一条正文");

    act(() => renderer!.update(<Probe owner={ownerA} scopeKey="topic:a" />));
    expect(api!.draft).toBe("");
  });

  test("an ack never wipes text the user typed after sending", () => {
    mount(ownerA, "topic:a");
    act(() => api!.setDraft("发出去的内容"));
    act(() => api!.setDraft("发出去的内容 + 新一行"));
    act(() => api!.applySentAck("topic:a", "发出去的内容", null));
    expect(api!.draft).toBe("发出去的内容 + 新一行");
  });

  test("the reply target is only cleared when it matches the acked send", () => {
    mount(ownerA, "topic:a");
    act(() => api!.setReplyTo(7));
    act(() => api!.applySentAck("topic:a", "", 7));
    expect(api!.replyTo).toBeNull();
    act(() => api!.setReplyTo(9));
    act(() => api!.applySentAck("topic:a", "", 7));
    expect(api!.replyTo).toBe(9);
  });
});

describe("owner isolation", () => {
  test("switching account reloads that account's own drafts instead of leaking them", () => {
    const seeded = setDraftBody(emptyTopicWorkState(), "topic:a", "sam 的草稿");
    writeTopicWork(localStorage, ownerB, seeded);

    mount(ownerA, "topic:a");
    act(() => api!.setDraft("leo 的草稿"));
    expect(api!.draft).toBe("leo 的草稿");

    act(() => renderer!.update(<Probe owner={ownerB} scopeKey="topic:a" />));
    expect(api!.draft).toBe("sam 的草稿");
    expect(readTopicWork(localStorage, ownerA).drafts["topic:a"]?.body).toBe("leo 的草稿");
  });

  test("a re-created owner object literal does not reset the in-memory draft", () => {
    mount({ ...ownerA }, "topic:a");
    act(() => api!.setDraft("保留我"));
    act(() => renderer!.update(<Probe owner={{ ...ownerA }} scopeKey="topic:a" />));
    expect(api!.draft).toBe("保留我");
  });
});
