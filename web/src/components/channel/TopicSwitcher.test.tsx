// @ts-expect-error Bun executes this test, while the web tsconfig intentionally loads only Vite globals.
import { afterEach, describe, expect, test } from "bun:test";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { LocaleProvider } from "../../i18n/locale";
import { TopicSwitcher, currentScopeSummary } from "./TopicSwitcher";
import type { ConversationTopic, ConversationTopicsListing, TopicScope } from "../../lib/conversationTopics";
import { ALL_MESSAGES_SCOPE, UNASSIGNED_SCOPE } from "../../lib/conversationTopics";

Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { configurable: true, value: true });

// react-test-renderer 没有 DOM；组件只用到 document 的键盘/外部点击监听，这里给最小替身。
const listeners = new Map<string, Set<(event: { type: string; key?: string }) => void>>();
if (typeof (globalThis as { document?: unknown }).document === "undefined") {
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      addEventListener: (type: string, fn: (event: { type: string; key?: string }) => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: (event: { type: string; key?: string }) => void) => {
        listeners.get(type)?.delete(fn);
      },
      dispatchEvent: (event: { type: string; key?: string }) => {
        for (const fn of listeners.get(event.type) ?? []) fn(event);
        return true;
      },
    },
  });
}

let renderer: ReactTestRenderer | null = null;
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
});

function topic(overrides: Partial<ConversationTopic> = {}): ConversationTopic {
  return {
    id: "t1", title: "修复服务掉线", status: "active", revision: 1, summary: null, summary_stale: false,
    created_by: "leo", created_at: 1, updated_at: 2, last_message_seq: 40, message_count: 12,
    body_bytes: 900, last_visible_seq: 30, unread_count: 0, can_edit: true, ...overrides,
  };
}

function listing(overrides: Partial<ConversationTopicsListing> = {}): ConversationTopicsListing {
  return {
    topics_enabled: true,
    legacy_topic_id: "t0",
    legacy_cutoff_seq: 120,
    topics: [topic()],
    unassigned: { message_count: 2, last_message_seq: 41, last_visible_seq: 0, unread_count: 2 },
    next_cursor: null,
    storage: { body_bytes: 1000, limit_bytes: 5000, warning: false, message_retention_ms: null },
    ...overrides,
  };
}

interface Handles {
  selected: TopicScope[];
  created: (string | undefined)[];
  renamed: { topic: ConversationTopic; title: string }[];
}

function render(props: Partial<Parameters<typeof TopicSwitcher>[0]> = {}) {
  const handles: Handles = { selected: [], created: [], renamed: [] };
  const base = {
    listing: listing(),
    scope: ALL_MESSAGES_SCOPE as TopicScope,
    onCreate: async (title?: string) => { handles.created.push(title); },
    onSelect: (scope: TopicScope) => { handles.selected.push(scope); },
    onRename: async (target: ConversationTopic, title: string) => { handles.renamed.push({ topic: target, title }); },
    ...props,
  };
  act(() => {
    renderer = create(
      <LocaleProvider>
        <TopicSwitcher {...base} />
      </LocaleProvider>,
    );
  });
  return { handles, tree: renderer! };
}

function open(tree: ReactTestRenderer) {
  act(() => {
    tree.root.findByProps({ className: "topic-switcher-trigger" }).props.onClick();
  });
}

describe("TopicSwitcher", () => {
  test("shows the current scope name without any channel-global state", () => {
    const { tree } = render();
    const label = tree.root.findByProps({ className: "topic-switcher-title" });
    expect(label.props.children).toBe("All messages");
  });

  test("the list offers all messages, unassigned and every topic", () => {
    const { tree } = render();
    open(tree);
    const titles = tree.root.findAll((node) => node.props.className === "topic-row-title").map((node) => node.props.children);
    expect(titles).toContain("All messages");
    expect(titles).toContain("Unassigned");
    expect(titles).toContain("修复服务掉线");
  });

  test("unassigned rows surface their count so a legacy reply is never invisible", () => {
    const { tree } = render();
    open(tree);
    const badges = tree.root.findAll((node) => node.props.className === "topic-unread").map((node) => node.props.children);
    expect(badges).toContain("2");
  });

  test("selecting another scope reports exactly that scope and closes the panel", () => {
    const { tree, handles } = render();
    open(tree);
    act(() => {
      tree.root.findByProps({ "data-scope": "unassigned" }).props.onClick();
    });
    expect(handles.selected).toEqual([UNASSIGNED_SCOPE]);
    expect(tree.root.findAll((node) => node.props.className === "topic-panel")).toHaveLength(0);
  });

  test("re-selecting the scope already shown only closes, it does not re-trigger a load", () => {
    const { tree, handles } = render();
    open(tree);
    act(() => {
      tree.root.findByProps({ "data-scope": "all" }).props.onClick();
    });
    expect(handles.selected).toEqual([]);
    expect(tree.root.findAll((node) => node.props.className === "topic-panel")).toHaveLength(0);
  });

  test("creating with an empty name asks the server to name it", async () => {
    const { tree, handles } = render();
    open(tree);
    const form = tree.root.findByProps({ className: "topic-create" });
    await act(async () => {
      await form.props.onSubmit({ preventDefault() {} });
    });
    expect(handles.created).toEqual([undefined]);
  });

  test("creating with a name trims it and never invents a topic id on the client", async () => {
    const { tree, handles } = render();
    open(tree);
    act(() => {
      tree.root.findByProps({ className: "topic-create-input" }).props.onChange({ target: { value: "  新主题  " } });
    });
    await act(async () => {
      await tree.root.findByProps({ className: "topic-create" }).props.onSubmit({ preventDefault() {} });
    });
    expect(handles.created).toEqual(["新主题"]);
  });

  test("escape closes the panel", () => {
    const { tree } = render();
    open(tree);
    act(() => {
      document.dispatchEvent({ type: "keydown", key: "Escape", stopPropagation() {} } as unknown as Event);
    });
    expect(tree.root.findAll((node) => node.props.className === "topic-panel")).toHaveLength(0);
  });

  test("a rename conflict keeps the typed value and surfaces the message", async () => {
    const { tree } = render({
      scope: { kind: "topic", id: "t1" },
      onRename: async () => {
        throw new Error("别人刚改过这个主题。");
      },
    });
    open(tree);
    act(() => {
      tree.root.findByProps({ className: "d-btn d-btn-ghost topic-inline-btn" }).props.onClick();
    });
    act(() => {
      tree.root.findByProps({ className: "topic-edit-input" }).props.onChange({ target: { value: "我的名字" } });
    });
    await act(async () => {
      await tree.root.findByProps({ className: "topic-edit-input" }).props.onKeyDown({ key: "Enter", preventDefault() {}, stopPropagation() {} });
    });
    const notices = tree.root.findAll((node) => node.props.className === "topic-panel-notice");
    expect(notices).toHaveLength(1);
    expect(tree.root.findByProps({ className: "topic-edit-input" }).props.value).toBe("我的名字");
  });

  test("a topic view shows an unassigned reminder so legacy replies stay visible", () => {
    const { tree, handles } = render({ scope: { kind: "topic", id: "t1" } });
    const chip = tree.root.findByProps({ className: "topic-unassigned-chip" });
    expect(chip.props.children).toBeDefined();
    act(() => chip.props.onClick());
    expect(handles.selected).toEqual([UNASSIGNED_SCOPE]);
  });

  test("no unassigned reminder outside a topic view", () => {
    const { tree } = render();
    expect(tree.root.findAll((node) => node.props.className === "topic-unassigned-chip")).toHaveLength(0);
  });

  test("more topics can be loaded when the server returns a cursor", () => {
    let loaded = 0;
    const { tree } = render({ hasMore: true, onLoadMore: () => { loaded += 1; } });
    open(tree);
    const button = tree.root.findByProps({ className: "d-btn d-btn-ghost topic-load-more" });
    act(() => button.props.onClick());
    expect(loaded).toBe(1);
  });

  test("searching only loaded topics says so instead of implying a full search", () => {
    const { tree } = render({ hasMore: true, onLoadMore: () => undefined });
    open(tree);
    act(() => {
      tree.root.findByProps({ className: "topic-search" }).props.children[1].props.onChange({ target: { value: "服务" } });
    });
    expect(tree.root.findAll((node) => node.props.className === "topic-create-hint")).toHaveLength(1);
  });

  test("the current topic summary is editable and keeps provenance visible", async () => {
    const saved: { topic: string; summary: string }[] = [];
    const { tree } = render({
      scope: { kind: "topic", id: "t1" },
      listing: listing({ topics: [topic({ summary: "已定位到 SSE 断连", summary_stale: true })] }),
      onSaveSummary: async (target, summary) => { saved.push({ topic: target.id, summary }); },
    });
    open(tree);
    expect(tree.root.findAll((node) => node.props.className === "topic-stale")).toHaveLength(1);
    const editSummary = tree.root.findAll((node) => node.props.className === "d-btn d-btn-ghost topic-inline-btn")
      .find((node) => node.props.children === "Edit summary")!;
    act(() => {
      editSummary.props.onClick();
    });
    act(() => {
      tree.root.findByProps({ className: "topic-summary-input" }).props.onChange({ target: { value: "新的进度" } });
    });
    const saveSummary = tree.root.findAll((node) => node.props.className === "d-btn d-btn-primary topic-inline-btn")
      .find((node) => node.props.children === "Save summary")!;
    await act(async () => {
      await saveSummary.props.onClick();
    });
    expect(saved).toEqual([{ topic: "t1", summary: "新的进度" }]);
  });

  test("delegating naming calls the grant before anything is sent", async () => {
    const calls: (string | null)[] = [];
    const { tree } = render({
      scope: { kind: "topic", id: "t1" },
      delegatableAgents: ["claude-1", "codex-1"],
      onDelegate: async (_topic, agent) => { calls.push(agent); },
    });
    open(tree);
    act(() => {
      tree.root.findByProps({ className: "topic-delegate-select" }).props.onChange({ target: { value: "codex-1" } });
    });
    const delegate = tree.root.findAll((node) => node.props.className === "d-btn d-btn-ghost topic-inline-btn")
      .find((node) => node.props.children === "Delegate")!;
    await act(async () => {
      await delegate.props.onClick();
    });
    expect(calls).toEqual(["codex-1"]);
  });

  test("an active delegation can be revoked without touching the chat", async () => {
    const calls: (string | null)[] = [];
    const { tree } = render({
      scope: { kind: "topic", id: "t1" },
      listing: listing({ topics: [topic({ editing_agent: "claude-1" })] }),
      onDelegate: async (_topic, agent) => { calls.push(agent); },
    });
    open(tree);
    const revoke = tree.root.findAll((node) => node.props.className === "d-btn d-btn-ghost topic-inline-btn")
      .find((node) => node.props.children === "Revoke")!;
    await act(async () => {
      await revoke.props.onClick();
    });
    expect(calls).toEqual([null]);
  });

  test("storage pressure is announced before the user creates more", () => {
    const { tree } = render({ listing: listing({ storage: { body_bytes: 4900, limit_bytes: 5000, warning: true, message_retention_ms: null } }) });
    open(tree);
    expect(tree.root.findAll((node) => node.props.className === "topic-panel-warning")).toHaveLength(1);
  });

  test("a first-create hint appears only while the channel has no topics yet", () => {
    const { tree } = render({ listing: listing({ topics_enabled: false, topics: [] }) });
    open(tree);
    expect(tree.root.findAll((node) => node.props.className === "topic-create-hint")).toHaveLength(1);
  });
});

describe("currentScopeSummary", () => {
  test("all-messages unread is the sum across topics plus unassigned", () => {
    const summary = currentScopeSummary(listing({ topics: [topic({ unread_count: 3 }), topic({ id: "t2", unread_count: 4 })] }), ALL_MESSAGES_SCOPE, "Untitled");
    expect(summary.unread).toBe(9);
  });

  test("a topic scope reads only that topic's counters", () => {
    const summary = currentScopeSummary(listing(), { kind: "topic", id: "t1" }, "Untitled");
    expect(summary.unread).toBe(0);
    expect(summary.title).toBe("修复服务掉线");
  });

  test("an empty title falls back instead of rendering a blank chip", () => {
    const summary = currentScopeSummary(listing({ topics: [topic({ title: "   " })] }), { kind: "topic", id: "t1" }, "未命名主题");
    expect(summary.title).toBe("未命名主题");
  });

  test("unassigned scope reads the unassigned counters", () => {
    expect(currentScopeSummary(listing(), UNASSIGNED_SCOPE, "Untitled").unread).toBe(2);
  });
});
