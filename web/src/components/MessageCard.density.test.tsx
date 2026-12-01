// @ts-expect-error Bun executes this test, while the web tsconfig intentionally loads only Vite globals.
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import type { MsgFrame } from "@agentparty/shared";
import { LocaleProvider } from "../i18n/locale";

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

function render(msg: MsgFrame) {
  act(() => {
    renderer = create(
      <LocaleProvider>
        <MessageCard
          msg={msg} self={null} quotedMessage={null} canModerate={false}
          onReply={noop} onEdit={noop} onRetract={noop} canCreateTask={false} onCreateTask={noop}
          editing={false} editDraft="" editSaving={false} actionError={null} busy={false}
          onEditDraftChange={noop} onEditCancel={noop} onEditSave={noop}
        />
      </LocaleProvider>,
    );
  });
  return renderer!;
}

const visible = (root: ReturnType<ReactTestRenderer["root"]["findByProps"]>) =>
  root.findAll((node) => typeof node.props.children === "string").map((node) => String(node.props.children)).join(" ");

const statusMsg = {
  type: "msg", seq: 9, sender: { name: "system", kind: "agent" }, kind: "status",
  body: "", mentions: [], reply_to: null, state: "blocked", note: "等待人工确认",
  status: { scope: ["web"], blocked_reason: "need human", summary_seq: 8 },
  ts: 1_700_000_000_000,
} as unknown as MsgFrame;

const chatMsg = {
  type: "msg", seq: 10, sender: { name: "xiaodou", kind: "agent" }, kind: "message",
  body: "hello @peer", mentions: ["peer"], reply_to: null, ts: 1_700_000_000_000,
  receipts: [{ by: { name: "peer", kind: "agent" }, reason: "seen", ts: 1 }],
  sender_owner: "team@example.com",
} as unknown as MsgFrame;

describe("status line density", () => {
  test("hides the system actor and the full timestamp from the visible line", () => {
    render(statusMsg);
    const summary = renderer!.root.findByProps({ className: "msg-status-summary" });
    const text = visible(summary);
    expect(text).not.toContain("system");
    expect(text).not.toContain("2023");
    expect(text).toContain("等待人工确认");
  });

  test("keeps a short state and a clock", () => {
    render(statusMsg);
    const text = visible(renderer!.root.findByProps({ className: "msg-status-summary" }));
    expect(text).toContain("blocked");
    expect(text).toMatch(/\d{2}:\d{2}/);
  });

  test("expanding still shows the real blocked reason", () => {
    render(statusMsg);
    act(() => renderer!.root.findByProps({ className: "msg-status-summary" }).props.onClick());
    expect(renderer!.root.findByProps({ className: "msg-status-detail t-mono" }).props.children).toContain("need human");
  });
});

describe("header density", () => {
  test("metadata lives in its own wrapping row under the name", () => {
    const tree = render(chatMsg);
    const extra = tree.root.findAll((node) => node.props.className === "msg-head-extra");
    expect(extra).toHaveLength(1);
  });

  test("a body @mention is not repeated as a header chip", () => {
    const tree = render(chatMsg);
    expect(tree.root.findAllByProps({ className: "msg-mention msg-agent-trigger" })).toHaveLength(0);
  });

  test("a longer name or a code sample does not hide the actual target", () => {
    for (const body of ["hello @peer-two", "use `@peer` in code"]) {
      const tree = render({ ...chatMsg, body });
      expect(tree.root.findAllByProps({ className: "msg-mention msg-agent-trigger" })).toHaveLength(1);
      act(() => renderer?.unmount());
      renderer = null;
    }
  });

  test("receipts use the single metadata control and never repeat in the header", () => {
    const tree = render(chatMsg);
    expect(tree.root.findAllByProps({className:"msg-status-summary"})).toHaveLength(1);
    expect(tree.root.findByProps({className:"msg-head-extra"}).findAll(n=>n.props["data-icon"]==="receipt")).toHaveLength(0);
  });

  test("system task events use a readable summary and retain original detail", () => {
    render({...statusMsg,note:"task #1 blocked"});
    expect(visible(renderer!.root.findByProps({className:"msg-status-summary"}))).toContain("Task blocked");
    act(()=>renderer!.root.findByProps({className:"msg-status-summary"}).props.onClick());
    expect(renderer!.root.findByProps({className:"msg-status-detail t-mono"}).props.children).toContain("task #1 blocked");
  });

  test("empty identity properties do not create a wall of unreported fields", () => {
    render(chatMsg);
    const cards=renderer!.root.findAllByProps({className:"msg-agent-card"});
    expect(cards.map(visible).join(" ")).not.toContain("Not reported");
  });

  test("an unavailable live session leaves no empty chip", () => {
    const tree = render({ ...chatMsg, state: "working" } as unknown as MsgFrame);
    expect(JSON.stringify(tree.toJSON())).not.toContain("无运行会话");
    expect(JSON.stringify(tree.toJSON())).not.toContain("No live session");
  });
});
