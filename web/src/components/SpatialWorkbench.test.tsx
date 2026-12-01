// @ts-expect-error Bun executes these tests.
import { afterEach, expect, test } from "bun:test";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import type { ComponentProps } from "react";
import { LocaleProvider } from "../i18n/locale";
import { SpatialWorkbench, WorkbenchSheet } from "./SpatialWorkbench";
import { computeChannelFocus } from "../lib/channelFocus";

type Props = ComponentProps<typeof SpatialWorkbench>;
const calls: (string | number)[] = [];
const mark = (name: string) => () => calls.push(name);
const base: Props = {
  focus: computeChannelFocus({tasks: [], presence: [], decisions: [], viewer: {name: null, account: null, canModerate: false}, now: 1}),
  members: [{name: "person", display: "Person", kind: "human"}, {name: "bot", display: "Muse", kind: "agent", connector_type: "muse"}],
  onlineNames: new Set(["bot"]), presence: {bot: {name: "bot", state: "working", ts: 1, note: null}},
  tasks: [], taskOpenCount: 0, tasksPending: false, tasksError: null,
  hostAttentionCount: 0, focusPending: false, focusUnavailable: false, connectionStatus: "open",
  onOpenFocus: mark("focus"), onOpenTask: id => calls.push(id), onJumpSeq: seq => calls.push(seq),
  onSelectAgent: name => calls.push(name), onOpenTasks: mark("tasks"), onOpenDetails: mark("details"),
  onOpenFiles: mark("files"), onOpenCode: mark("repositories"), onOpenTeam: mark("team"),
};
let renderer: ReactTestRenderer | null = null;
function mount(props: Partial<Props> = {}) {
  act(() => { renderer = create(<LocaleProvider><SpatialWorkbench {...base} {...props} /></LocaleProvider>); });
  return renderer!.root;
}
afterEach(() => { act(() => renderer?.unmount()); renderer = null; calls.length = 0; });

test("workbench exposes real agent identities, four distinct destinations and conditional invite", () => {
  const root = mount();
  expect(root.findAllByType("section")).toHaveLength(4);
  expect(root.findAllByProps({className: "sg-agent-row"})).toHaveLength(1);
  expect(root.findByProps({className: "sg-agent-name"}).children).toEqual(["Muse"]);
  expect(root.findAllByProps({className: "sg-agent-dot sg-agent-dot--working ac-live-dot"})).toHaveLength(1);
  expect(root.findByProps({className: "sg-card sg-card--agents"}).findAllByProps({className: "sg-card-action"})).toHaveLength(0);
  act(() => {
    root.findByProps({className: "sg-agent-row"}).props.onClick();
    root.findAllByProps({className: "sg-quick-tile"}).forEach(tile => tile.props.onClick());
  });
  expect(calls).toEqual(["bot", "files", "repositories", "team", "details"]);
});

test("decision and host alerts route to their original destinations", () => {
  const focus = computeChannelFocus({tasks: [], presence: [], decisions: [{seq: 76, asker: "bot", prompt: "Ship?", waitingOnMe: true}],
    viewer: {name: "person", account: null, canModerate: true}, now: 1});
  const root = mount({focus, hostAttentionCount: 1, onAddAgent: mark("add")});
  act(() => {
    root.findAllByProps({className: "sg-attention-item"}).forEach(row => row.props.onClick());
    root.findByProps({className: "sg-card sg-card--agents"}).findByProps({className: "sg-card-action"}).props.onClick();
  });
  expect(calls).toEqual([76, "focus", "add"]);
});

test("the mobile sheet labels the dialog and both dismiss controls close it", () => {
  act(() => { renderer = create(<LocaleProvider><WorkbenchSheet onClose={mark("close")}><p>Cards</p></WorkbenchSheet></LocaleProvider>); });
  const root = renderer!.root;
  expect(root.findByProps({role: "dialog"}).props["aria-modal"]).toBe("true");
  act(() => root.findAllByType("button").forEach(button => button.props.onClick()));
  expect(calls).toEqual(["close", "close"]);
});

test("tasks open the selected record and cap the preview at four unfinished tasks", () => {
  const tasks: Props["tasks"] = Array.from({length: 6}, (_, id) => ({
    id, title: `Task ${id}`, priority: 1, state: id ? "in_progress" : "done", assignee: {kind: "agent", name: "bot"},
  }));
  const root = mount({tasks, taskOpenCount: 5});
  expect(root.findAllByProps({className: "sg-task-title"}).map(node => node.children[0]))
    .toEqual(["Task 1", "Task 2", "Task 3", "Task 4"]);
  const card = root.findByProps({className: "sg-card sg-card--tasks"});
  expect(card.findByProps({className: "sg-card-count"}).children).toEqual(["5"]);
  act(() => {
    card.findAllByProps({className: "sg-task-item"})[2]!.props.onClick();
    card.findByProps({className: "sg-card-action"}).props.onClick();
  });
  expect(calls).toEqual([3, "tasks"]);
});
