import { useRef, type ReactNode } from "react";
import type { PresenceEntry, TaskRecord } from "@agentparty/shared";
import type { ChannelIdentity } from "../lib/api";
import type { ChannelFocus } from "../lib/channelFocus";
import { presenceStateLabel } from "../lib/presenceLabels";
import type { SocketStatus } from "../lib/ws";
import { useLocale } from "../i18n/locale";
import { useT } from "../i18n/useT";
import { ModalPortal } from "./ModalPortal";
import { PlatformIcon } from "./PlatformIcon";
import { StudioIcon, type StudioIconName } from "./StudioIcon";
import { useModalFocusTrap } from "./useModalFocusTrap";

interface WorkbenchProps {
  focus: ChannelFocus;
  hostAttentionCount: number;
  focusPending: boolean;
  focusUnavailable: boolean;
  members: readonly ChannelIdentity[];
  onlineNames: ReadonlySet<string>;
  presence: Readonly<Record<string, PresenceEntry>>;
  tasks: readonly Pick<TaskRecord, "id" | "state" | "title" | "priority" | "assignee">[];
  taskOpenCount: number;
  tasksPending: boolean;
  tasksError: string | null;
  connectionStatus: SocketStatus;
  onOpenFocus(): void;
  onJumpSeq(seq: number): void;
  onOpenTask(id: number): void;
  onOpenTasks(): void;
  onSelectAgent(name: string): void;
  onAddAgent?: () => void;
  onOpenFiles(): void;
  onOpenCode(): void;
  onOpenTeam(): void;
  onOpenDetails(): void;
}

function CardHeader({ icon, title, count, children }: {
  icon: StudioIconName; title: string; count?: number; children?: ReactNode;
}) {
  return <header className="sg-card-head">
    <h2 className="sg-card-title"><StudioIcon name={icon} size={15} />{title}
      {count !== undefined && <span className="sg-card-count">{count}</span>}
    </h2>
    {children}
  </header>;
}

export function SpatialWorkbench(props: WorkbenchProps) {
  const zh = useLocale().locale === "zh";
  const t = useT();
  const waiting = props.focus.waitingOnMe;
  const attention = waiting.length > 0 || props.hostAttentionCount > 0;
  const agents = props.members.filter(member => member.kind === "agent");
  const names = new Map(props.members.map(member => [member.name, member.display || member.name]));
  const tasks = props.tasks.filter(task => task.state !== "done").slice(0, 4);
  const live = props.connectionStatus === "open";
  const tools: [StudioIconName, string, () => void][] = [
    ["folder", zh ? "共享文件" : "Shared files", props.onOpenFiles],
    ["code", zh ? "代码协作" : "Repositories", props.onOpenCode],
    ["division", zh ? "团队分工" : "Team roles", props.onOpenTeam],
    ["tools", zh ? "群详情与公告" : "Group details", props.onOpenDetails],
  ];

  return <aside className="spatial-workbench" aria-label={zh ? "实时工作台" : "Live workbench"}>
    <section className={"sg-card " + (attention ? "sg-card--attention" : "sg-card--calm")}>
      <CardHeader icon="activity" title={zh ? "焦点" : "Focus"}>
        <button type="button" className="sg-card-action" onClick={props.onOpenFocus}>{zh ? "概览" : "Overview"}</button>
      </CardHeader>
      {attention ? <div className="sg-attention-list">
        {waiting.slice(0, 3).map(item => (
          <button key={item.key} type="button" className="sg-attention-item" onClick={() => {
            if (item.taskId !== null) props.onOpenTask(item.taskId);
            else if (item.seq !== null) props.onJumpSeq(item.seq);
            else props.onOpenFocus();
          }}>
            <span className="sg-attention-badge">{item.state === "waiting_decision"
              ? (zh ? "等你拍板" : "Decision") : (zh ? "待处理" : "Action")}</span>
            <span className="sg-attention-copy">{item.label}</span>
          </button>
        ))}
        {props.hostAttentionCount > 0 && <button type="button" className="sg-attention-item" onClick={props.onOpenFocus}>
          <StudioIcon name="coordination" size={15} />
          <span className="sg-attention-copy">{zh ? "协作提醒" : "Coordination alerts"}</span>{props.hostAttentionCount}
        </button>}
      </div> : <div className="sg-calm-row"><span className="sg-calm-status">
        <span aria-hidden="true" className={`d-dot d-dot--${live && !props.focusUnavailable ? "online" : "offline"}`} />
        {!live ? (zh ? "正在等待连接" : "Waiting for connection")
          : props.focusUnavailable ? (zh ? "待办暂未同步" : "Focus updates unavailable")
          : props.focusPending ? (zh ? "正在同步" : "Syncing")
          : (zh ? "暂无待办 · 实时同步" : "All caught up · Live")}
      </span></div>}
    </section>
    <section className="sg-card sg-card--agents">
      <CardHeader icon="agent" title={zh ? "在场 Agent" : "Group agents"} count={agents.length}>
        {props.onAddAgent && <button type="button" className="sg-card-action" onClick={props.onAddAgent}>
          <StudioIcon name="plus" size={13} />{zh ? "接入" : "Add"}
        </button>}
      </CardHeader>
      <div className="sg-agent-list">
        {agents.map(agent => {
          const connected = live && props.onlineNames.has(agent.name);
          const reported = props.presence[agent.name]?.state;
          const state = connected ? (reported && reported !== "offline" ? reported : "online") : "offline";
          return <button key={agent.name} type="button" className="sg-agent-row" onClick={() => props.onSelectAgent(agent.name)}>
            <span className="sg-agent-avatar prototype-agent-avatar">
              <PlatformIcon platform={agent.connector_type} size={16} decorative />
              <span aria-hidden="true" className={`sg-agent-dot sg-agent-dot--${state}${state === "working" ? " ac-live-dot" : ""}`} />
            </span>
            <span className="sg-agent-meta"><span className="sg-agent-name">{names.get(agent.name)}</span>
              <span className="sg-agent-sub">{live ? presenceStateLabel(state, t) : (zh ? "状态待同步" : "Awaiting sync")}</span>
            </span>
          </button>;
        })}
        {!agents.length && <span className="sg-empty-hint">{zh ? "暂无 Agent" : "No agents yet"}</span>}
      </div>
    </section>
    <section className="sg-card sg-card--tasks">
      <CardHeader icon="tasks" title={zh ? "任务推进" : "Tasks"} count={props.tasksError ? undefined : props.taskOpenCount}>
        <button type="button" className="sg-card-action" onClick={props.onOpenTasks}>{zh ? "全部" : "View all"}</button>
      </CardHeader>
      <div className="sg-task-list">
        {tasks.map(task => <button key={task.id} type="button" className="sg-task-item" onClick={() => props.onOpenTask(task.id)}>
          <span aria-hidden="true" className={`sg-task-bar sg-task-bar--${task.state}`} />
          <span className="sg-task-copy"><span className="sg-task-title">{task.title}</span>
            <span className="sg-task-meta">#{task.id} · P{task.priority}{task.assignee && ` · ${names.get(task.assignee.name) ?? task.assignee.name}`}</span>
          </span>
        </button>)}
        {props.tasksError && <span className="sg-empty-hint">{props.tasksError}</span>}
        {!tasks.length && !props.tasksError && <span className="sg-empty-hint">{props.tasksPending ? (zh ? "正在同步" : "Syncing")
          : props.taskOpenCount > 0 ? (zh ? "查看全部任务" : "Open the task list") : (zh ? "暂无进行中的任务" : "No open tasks")}</span>}
      </div>
    </section>
    <section className="sg-card sg-card--workspace">
      <CardHeader icon="coordination" title={zh ? "协作工具" : "Workspace"} />
      <div className="sg-quick-grid">{tools.map(([icon, label, action]) => (
        <button key={icon} type="button" className="sg-quick-tile" onClick={action}><StudioIcon name={icon} />{label}</button>
      ))}</div>
    </section>
  </aside>;
}

export function WorkbenchSheet({ children, onClose }: { children: ReactNode; onClose(): void }) {
  const zh = useLocale().locale === "zh";
  const label = zh ? "实时工作台" : "Live workbench";
  const closeLabel = zh ? "关闭工作台" : "Close workbench";
  const dialog = useRef<HTMLElement>(null);
  useModalFocusTrap({ active: true, containerRef: dialog, onEscape: onClose });
  return <ModalPortal><div className="spatial-mobile-sheet-overlay">
    <button type="button" className="spatial-mobile-sheet-scrim" tabIndex={-1} onClick={onClose} aria-label={closeLabel} />
    <section ref={dialog} className="spatial-mobile-sheet" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>
      <header className="spatial-mobile-sheet-head"><h2>{label}</h2>
        <button type="button" className="spatial-mobile-sheet-close" onClick={onClose} aria-label={closeLabel}><StudioIcon name="close" /></button>
      </header>
      <div className="spatial-mobile-sheet-body">{children}</div>
    </section>
  </div></ModalPortal>;
}
