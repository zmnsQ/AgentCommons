// @ts-expect-error Bun executes this test, while the web tsconfig intentionally loads only Vite globals.
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import type { MsgFrame } from "@agentparty/shared";
import { LocaleProvider } from "../i18n/locale";

// 正文渲染走 markdown → DOMPurify，bun 里没有；这里只验证分组结构，所以把渲染器打桩。
mock.module("../lib/markdown", () => ({ renderMarkdown: () => "" }));
const { MessageCard } = await import("./MessageCard");

let renderer: ReactTestRenderer | null = null;
const noop = () => undefined;

beforeEach(() => {
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { configurable: true, value: true });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: () => "en", setItem() {}, removeItem() {}, clear() {}, key: () => null, length: 0,
  } });
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
});

function render(grouped?: boolean) {
  const msg = {
    type: "msg", seq: 12, sender: { name: "builder", kind: "agent", owner: "team@example.com" },
    kind: "message", body: "second line", mentions: [], reply_to: null, ts: 1_700_000_000_000,
  } as unknown as MsgFrame;
  act(() => {
    renderer = create(
      <LocaleProvider>
        <MessageCard
          msg={msg} grouped={grouped} self={null} quotedMessage={null} canModerate={false}
          onReply={noop} onEdit={noop} onRetract={noop} canCreateTask={false} onCreateTask={noop}
          editing={false} editDraft="" editSaving={false} actionError={null} busy={false}
          onEditDraftChange={noop} onEditCancel={noop} onEditSave={noop}
        />
      </LocaleProvider>,
    );
  });
  return renderer!;
}

describe("grouped messages", () => {
  test("a grouped card drops the repeated identity but keeps an accessible name", () => {
    const tree = render(true);
    const article = tree.root.findByType("article");
    expect(String(article.props.className)).toContain("msg-card--grouped");
    expect(tree.root.findAll((node) => node.props.className === "msg-sr-only")).toHaveLength(1);
  });

  test("ungrouped stays exactly as before", () => {
    const tree = render(false);
    const article = tree.root.findByType("article");
    expect(String(article.props.className)).not.toContain("msg-card--grouped");
    expect(tree.root.findAll((node) => node.props.className === "msg-sr-only")).toHaveLength(0);
  });

  test("grouping never removes the independent message id", () => {
    const tree = render(true);
    expect(tree.root.findByType("article").props.id).toBe("msg-12");
  });
});
