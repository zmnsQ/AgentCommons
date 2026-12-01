// @ts-expect-error Bun executes this test, while the web tsconfig intentionally loads only Vite globals.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { useConversationTopics } from "./useConversationTopics";

// 这三个场景只在 hook 生命周期里成立：effect 清理、旧身份异步回包、首屏外的当前主题 metadata。
// 纯队列/纯状态库测试抓不到它们，所以这里真的挂组件、真的交错 Promise。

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

let flushTimers: Array<() => void> = [];
Object.defineProperty(globalThis, "window", {
  configurable: true,
  value: {
    setInterval: (fn: () => void) => { flushTimers.push(fn); return flushTimers.length; },
    clearInterval: () => undefined,
    setTimeout: (fn: () => void) => { fn(); return 0; },
    clearTimeout: () => undefined,
  },
});
Object.defineProperty(globalThis, "document", {
  configurable: true,
  value: {
    visibilityState: "visible",
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  },
});

interface Deferred<T> { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void }
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

type Handler = (url: string, init?: RequestInit) => Promise<Response> | Response;
const routes: Array<{ match: RegExp; handler: Handler }> = [];
const calls: Array<{ url: string; method: string; body: unknown }> = [];

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
}

Object.defineProperty(globalThis, "fetch", {
  configurable: true,
  value: async (input: string, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    let body: unknown = null;
    if (typeof init?.body === "string") {
      try { body = JSON.parse(init.body); } catch { body = init.body; }
    }
    calls.push({ url, method, body });
    for (const route of routes) {
      if (route.match.test(url)) return route.handler(url, init);
    }
    return json({ error: { code: "not_found", message: `no route for ${method} ${url}` } }, 404);
  },
});

function topic(overrides: Record<string, unknown> = {}) {
  return {
    id: "old", title: "旧主题", status: "active", revision: 1, summary: null, summary_stale: false,
    created_by: "leo", created_at: 1, updated_at: 1, last_message_seq: 10, message_count: 4,
    body_bytes: 100, last_visible_seq: 0, unread_count: 3, can_edit: true, ...overrides,
  };
}

function listing(overrides: Record<string, unknown> = {}) {
  return {
    topics_enabled: true, legacy_topic_id: null, legacy_cutoff_seq: null,
    topics: [topic({ id: "new1", title: "新主题" })],
    unassigned: { message_count: 0, last_message_seq: 0, last_visible_seq: 0, unread_count: 0 },
    next_cursor: "cursor-2",
    storage: { body_bytes: 100, limit_bytes: 1000, warning: false, message_retention_ms: null },
    ...overrides,
  };
}

let renderer: ReactTestRenderer | null = null;
let api: ReturnType<typeof useConversationTopics> | null = null;

function Probe(props: { token: string; slug: string; accountKey: string | null }) {
  api = useConversationTopics({ ...props, enabled: true });
  return null;
}

async function settle(rounds = 6) {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => { await Promise.resolve(); });
  }
}

async function mount(token: string, accountKey: string | null) {
  await act(async () => {
    renderer = create(<Probe token={token} slug="dev" accountKey={accountKey} />);
  });
  await settle();
  return renderer!;
}

beforeEach(() => {
  store.clear();
  routes.length = 0;
  calls.length = 0;
  flushTimers = [];
  api = null;
  renderer = null;
});

afterEach(() => {
  act(() => renderer?.unmount());
});

describe("topic scope lifecycle", () => {
  test("a stored old topic missing from page 1 keeps its scope and fills metadata from the single GET", async () => {
    routes.push({ match: /\/topics\?/, handler: () => json(listing()) });
    routes.push({ match: /\/topics\/old(\?|$)/, handler: () => json({ topic: topic() }) });

    await mount("token-a", "leo");
    act(() => api!.selectScope({ kind: "topic", id: "old" }));
    await act(async () => { await api!.reload(); });
    await settle();

    // 1) 不能被踢回「全部」：老主题只是落在第 2 页。
    expect(api!.scope).toEqual({ kind: "topic", id: "old" });
    // 2) 首屏没有它，就必须用单个 GET 把标题/摘要等 metadata 补齐，否则面板只剩一个 id。
    const current = api!.listing?.topics.find((item) => item.id === "old");
    expect(current?.title).toBe("旧主题");
    expect(calls.some((call) => /\/topics\/old(\?|$)/.test(call.url))).toBe(true);
  });

  test("an account switch while a read PUT is in flight cannot clear the new account's unread", async () => {
    const pendingRead = deferred<Response>();
    routes.push({ match: /\/topics\?/, handler: () => json(listing({ next_cursor: null, topics: [topic()] })) });
    routes.push({ match: /\/topics\/old\/read$/, handler: () => pendingRead.promise });

    await mount("token-a", "leo");
    act(() => api!.selectScope({ kind: "topic", id: "old" }));
    await settle();

    act(() => api!.reportVisible(10));
    // 触发一次节流提交：A 的 PUT 处于在途。
    act(() => { for (const tick of flushTimers) tick(); });
    await settle(2);
    expect(calls.filter((call) => /\/read$/.test(call.url))).toHaveLength(1);

    // 同一 topic 换成 B 账号：B 的未读是 B 自己的。
    await act(async () => {
      renderer!.update(<Probe token="token-b" slug="dev" accountKey="sam" />);
    });
    await settle();

    // A 的旧回包此刻才到：不得 settle 到 B 的状态上。
    await act(async () => { pendingRead.resolve(json({ last_visible_seq: 10 })); });
    await settle();

    expect(api!.listing?.topics.find((item) => item.id === "old")?.unread_count).toBe(3);
  });

  test("a failed create retries with the same request_id, and a later create uses a fresh one", async () => {
    routes.push({ match: /\/topics\?/, handler: () => json(listing({ next_cursor: null })) });
    let attempt = 0;
    routes.push({
      match: /\/topics$/,
      handler: () => {
        attempt += 1;
        if (attempt === 1) throw new Error("network down");
        return json({ topic: topic({ id: `t${attempt}`, title: "专题" }), legacy_topic: null, topics_enabled: true });
      },
    });

    await mount("token-a", "leo");
    await expect(api!.create("专题")).rejects.toThrow();

    // 同一次“创建意图”的重试：必须复用 request_id，否则服务端会建出两个主题。
    const retried = await api!.create("专题");
    expect(retried.id).toBe("t2");

    // 新的创建意图（已经成功过）必须换一个新的 request_id。
    await api!.create("专题");

    const posts = calls.filter((call) => call.method === "POST" && /\/topics$/.test(call.url));
    const ids = posts.map((call) => (call.body as { request_id?: string }).request_id);
    expect(ids).toHaveLength(3);
    expect(ids[0]).toBeDefined();
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).not.toBe(ids[0]);
  });

  test("a token renewal mid-retry still reuses request_id for the same account", async () => {
    routes.push({ match: /\/topics\?/, handler: () => json(listing({ next_cursor: null })) });
    let attempt = 0;
    routes.push({
      match: /\/topics$/,
      handler: () => {
        attempt += 1;
        if (attempt === 1) throw new Error("network down");
        return json({ topic: topic({ id: "t2", title: "专题" }), legacy_topic: null, topics_enabled: true });
      },
    });

    await mount("token-a", "leo");
    await expect(api!.create("专题")).rejects.toThrow();

    // 同账号 token 续期（App 的静默续期就是这样换 token、不换账号）。
    await act(async () => {
      renderer!.update(<Probe token="token-b" slug="dev" accountKey="leo" />);
    });
    await settle();

    const created = await api!.create("专题");
    expect(created.id).toBe("t2");

    const posts = calls.filter((call) => call.method === "POST" && /\/topics$/.test(call.url));
    const ids = posts.map((call) => (call.body as { request_id?: string }).request_id);
    expect(ids).toHaveLength(2);
    // 续期不该被当成“新的创建意图”，否则服务端会建出两个主题。
    expect(ids[1]).toBe(ids[0]);
  });
});
