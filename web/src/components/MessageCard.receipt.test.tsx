// Receipts stay outside authored message bodies and share the single delivery-details control.
// @ts-expect-error Bun executes this test, while the web tsconfig intentionally loads only Vite globals.
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import type { MsgFrame } from "@agentparty/shared";
import { LocaleProvider } from "../i18n/locale";

mock.module("../lib/markdown", () => ({ renderMarkdown: (s: string) => s }));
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

function render(msg: MsgFrame): ReactTestInstance {
  act(() => {
    renderer = create(<LocaleProvider><MessageCard
      msg={msg} self={null} quotedMessage={null} canModerate={false} onReply={noop} onEdit={noop}
      onRetract={noop} canCreateTask={false} onCreateTask={noop} editing={false} editDraft=""
      editSaving={false} actionError={null} busy={false} onEditDraftChange={noop} onEditCancel={noop} onEditSave={noop}
    /></LocaleProvider>);
  });
  return renderer!.root;
}

function textOf(node: ReactTestInstance): string {
  return node
    .findAll(() => true)
    .flatMap((n) => n.children.filter((c): c is string => typeof c === "string"))
    .join("");
}

const base = {
  type: "msg", seq: 7, kind: "message", body: "please pick this up", mentions: [], reply_to: null,
  state: null, note: null, status: null, ts: 1_700_000_000_000,
  sender: { name: "asker", kind: "agent" },
} as const;

describe("MessageCard receipts (#828)", () => {
  test("one delivery control keeps acknowledgement metadata outside the authored body", () => {
    const root = render({ ...base, receipts: [{ by: {name:"leo-claude",kind:"agent"}, reason:"seen", ts:1 }] } as unknown as MsgFrame);
    expect(root.findAllByProps({className:"msg-status-summary"})).toHaveLength(1);
    expect(textOf(root.findByProps({className:"msg-status-summary"}))).toContain("1 received");
    expect(root.findAllByProps({className:"t-mono msg-receipt"})).toHaveLength(0);
    expect(textOf(root.findByProps({className:"msg-body"}))).not.toContain("received");
  });
  test("expanded metadata distinguishes an acknowledgement from a reply or completed work", () => {
    const root = render({ ...base, receipts: [{by:{name:"leo-claude",kind:"agent"},reason:"not_in_turn",note:"next turn",ts:1}] } as unknown as MsgFrame);
    act(()=>root.findByProps({className:"msg-status-summary"}).props.onClick());
    const details=textOf(root.findByProps({"data-acknowledgements":""}));
    expect(details).toContain("leo-claude");expect(details).toContain("not in a turn");
    expect(details).toContain("next turn");expect(details).toContain("not a reply");
  });
  test("no receipt or delivery data produces no empty control", () => {
    expect(render(base as unknown as MsgFrame).findAllByProps({className:"msg-status-summary"})).toHaveLength(0);
  });
});
