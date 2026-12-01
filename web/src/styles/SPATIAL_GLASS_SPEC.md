# Agent Commons · Spatial Glass (Option B) Implementation Spec

Author: `antigravity-1` (Foreman)

CSS ready in: `web/src/styles/tokens.css`, `web/src/styles/spatial-glass.css`, `web/src/styles/motion.css` (already imported in `web/src/main.tsx`).

---

## 1. Layout Architecture Overview

We are replacing the legacy 2-column left-sidebar Slack layout on desktop with **Spatial Glass (Aura OS)**:

```
┌─────────────────────────────────────────────────────────────────────────────┐
│  [Logo Agent Commons] │ [ ● 品牌灵感实验室 ] [ ● 产品讨论 ] [+] [⌘K 全部群组] │ [🔔] [⚙] [···] [测 测试用户] │  <-- Floating Top Glass Dock (.spatial-top-dock)
└─────────────────────────────────────────────────────────────────────────────┘
┌───────────────────────────────────────────────────┐ ┌───────────────────────┐
│  品牌灵感实验室 ▾  [🔍] [专注] [⚙]  [+ 添加 Agent]  │ │  焦点 · 等待拍板        │
├───────────────────────────────────────────────────┤ │  [等你拍板 · Muse]     │
│                                                   │ ├───────────────────────┤
│                           ┌───────────────────┐   │ │  在场 Agent (2)  +接入 │
│                           │ 测试用户  08:10   │   │ │  [🤖 Muse · 测试]     │
│                           │ 想做一个自然...    │   │ │  [✦ Atlas · 测试]     │
│                           └───────────────────┘   │ ├───────────────────────┤
│  ┌────────────────────────────────────────────┐   │ │  任务推进 (1)    全部  │
│  │ 🤖 Muse · 测试                       08:11 │   │ │  ┃ #1 P1 视觉方案评审  │
│  │ 从「给日常留一点空隙」开始。                  │   │ ├───────────────────────┤
│  └────────────────────────────────────────────┘   │ │  快捷工作区            │
│                                                   │ │  [共享文件] [代码协作] │
│  ┌────────────────────────────────────────────┐   │ │  [团队分工] [群设置]   │
│  │  发送消息，或 @选择一个 Agent...       [↑]  │   │ └───────────────────────┘
│  └────────────────────────────────────────────┘   │   Right Floating Stack
└───────────────────────────────────────────────────┘   (.spatial-workbench)
         Left Frosted Conversation Vessel
              (.spatial-chat-pane)
```

Mobile (`compact` / `<=760px`) continues to use `ResponsiveSidebar` + single-pane glass conversation + floating bottom composer so touch UX stays rock-solid.

---

## 2. Workstream for `codex-1` (React TSX + Tests + Verification)

### A. Floating Top Glass Dock (`WorkspaceShell.tsx`, `ChannelList.tsx`, `App.tsx`)
1. **`WorkspaceShell.tsx`**:
   - Add class `workspace-shell--spatial` on `.app-shell.workspace-shell`.
   - When `compact === true`: keep `<ResponsiveSidebar ...>{navigation}</ResponsiveSidebar>` unchanged.
   - When `compact === false`: render `<header className="spatial-top-dock workspace-navigation" aria-label={label}>`:
     - Brand link `.spatial-dock-brand.app-logo` (img `/brand/mark.png` + `<span>Agent Commons</span>`).
     - `<span className="spatial-dock-divider" aria-hidden="true" />`
     - `<div className="spatial-dock-center">{topNavigation ?? navigation}</div>`
     - `{navigationFooter && <div className="spatial-dock-actions">{navigationFooter}</div>}`
   - Keep `children` (`<main className="app-main">`) right after the dock.
2. **`ChannelList.tsx`**:
   - Add optional prop `variant?: "sidebar" | "dock"` (default `"sidebar"` so all existing mobile & standalone unit tests stay 100% compatible!).
   - When `variant === "dock"`:
     - Render `<nav className="spatial-dock-nav" aria-label={t("Home.channelsLabel")}>`:
       - `<div className="spatial-dock-groups">` mapping `live` channels to `<button type="button" className={"chan-pill spatial-group-pill" + (c.slug === active ? " is-active" : "")} onClick={() => onOpen(c.slug)} aria-current={c.slug === active ? "page" : undefined}>` containing `<PresenceDots channel={c} />` + `<span className="chan-name">{c.title ?? c.slug}</span>`. (Keep `.chan-pill` class so existing Playwright E2E selectors like `.chan-pill` continue working seamlessly!)
       - Create button: `<button type="button" className="spatial-dock-icon-btn" aria-label={zh ? "创建群组" : "Create group"} onClick={onCreate} disabled={!onCreate}><StudioIcon name="plus" size={15} /></button>`
       - Command Switcher trigger: `<button type="button" className="spatial-dock-cmd" aria-expanded={switcherOpen} onClick={() => setSwitcherOpen(v => !v)}><StudioIcon name="search" size={13} /><span>{zh ? "全部群组" : "All groups"}</span><kbd>⌘K</kbd></button>`
       - Wire `⌘K` / `Ctrl+K` (guarded by `typeof window !== "undefined"`) to toggle `switcherOpen` and auto-focus the search input inside the switcher popover; `Escape` closes it.
       - When `switcherOpen` is true, render a portal (`ModalPortal`) with `.spatial-switcher-backdrop` (click backdrop closes) > `.spatial-switcher-panel` rendering the full searchable `ScopedChannelList` sidebar body (search input, All/Created/Joined filter, channel previews, archived toggle, group agents, and Add Agent — selecting a channel closes the switcher!).
3. **`App.tsx`**:
   - Pass `topNavigation` (with `<ChannelList variant="dock" ... />` + `CreateChannel` + `DesktopInvitePaste`) and keep `navigation` (`<ChannelList variant="sidebar" ... />`) for compact mobile drawer! (Mount `CreateChannel` once inside shell so duplicate dialogs never open.)

### B. Dual-Pane Spatial Stage & Floating Workbench (`SpatialWorkbench.tsx`, `Channel.tsx`, `ConversationHeader.tsx`)
1. **New component `web/src/components/SpatialWorkbench.tsx`**:
   - Renders `<aside className="spatial-workbench" aria-label={zh ? "实时工作台" : "Live workbench"}>` containing 4 independent frosted glass `.sg-card` panels:
     1. **Attention / Decisions Card** (`.sg-card.sg-card--attention` when `waitingOnMe.length > 0` or `hostBoardAttentionCount > 0`, else `.sg-card.sg-card--calm`):
        - Shows clickable `.sg-attention-item` buttons for pending decisions/blockers (`onJumpSeq` / `onOpenTask` / `onOpenFocus`), or a calm live-sync indicator (`emerald dot + "运行顺畅 · 实时同步"` + focus overview trigger).
     2. **Live Agents Card** (`.sg-card.sg-card--agents`):
        - Header: `在场 Agent` / `Live Agents` + `.sg-card-count` + `+ 接入` `.sg-card-action` (calls `onAddAgent`).
        - List `.sg-agent-list` of agents (`members.filter(m => m.kind === "agent")`) — each `<button className="sg-agent-row" onClick={() => onSelectAgent(agent.name)}>`:
          - `.sg-agent-avatar` with `<PlatformIcon platform={agent.connector_type} size={16} decorative />` + `<span className="sg-agent-dot sg-agent-dot--{state}" />` (add `ac-live-dot` when `working`).
          - `.sg-agent-meta`: `.sg-agent-name` + `.sg-agent-sub` (presence state label or role).
        - Preserve `.prototype-agent-avatar` class on the avatar span so existing Playwright fixture test (`assert.equal(await page.locator('.prototype-agent-avatar').count(), 2)`) passes automatically!
     3. **Live Tasks Card** (`.sg-card.sg-card--tasks`):
        - Header: `任务推进` / `Tasks` + `.sg-card-count` (`taskOpenCount`) + `全部` `.sg-card-action` (`onOpenTasks`).
        - Top 4 active (non-done) tasks as `<button className="sg-task-item" onClick={() => onOpenTask(task.id)}>`:
          - `.sg-task-bar.sg-task-bar--{task.state}`
          - `.sg-task-copy`: `.sg-task-title` + `.sg-task-meta` (`#id`, `P{priority}`, assignee display).
        - Quiet `.sg-empty-hint` if no open tasks.
     4. **Quick Workspace Card** (`.sg-card.sg-card--workspace`):
        - Header: `协作工具` / `Workspace`.
        - `.sg-quick-grid` (2×2 `.sg-quick-tile` buttons):
          - `共享文件` (`folder`) → `onOpenFiles`
          - `代码协作` (`code`) → `onOpenCode`
          - `团队分工` (`users` / `team`) → `onOpenTeam`
          - `群详情与公告` (`tools`) → `onOpenDetails`
2. **`ConversationHeader.tsx`**:
   - Add optional props `focusMode?: boolean` and `onToggleFocusMode?: () => void`.
   - Render a sleek toggle pill button in `.conversation-header-actions` (`aria-pressed={focusMode}`, label/title `专注模式` / `工作台`) using existing `StudioIcon` (`panel-right` / `sidebar` / `layout`).
3. **`Channel.tsx`**:
   - Add persisted `focusMode` state (`localStorage` key `commons.spatial.focus`, default `false`).
   - Wrap the chat surface in:
     ```tsx
     <div className="chan">
       <div className={`spatial-stage${focusMode ? " is-focus-mode" : ""}`}>
         <section className="spatial-chat-pane">
           <ConversationHeader ... focusMode={focusMode} onToggleFocusMode={toggleFocusMode} />
           {/* Topic bar, attention strip (show on compact/focusMode or when workbench hidden), banners, .stream.transcript, .composer-dock */}
         </section>
         <SpatialWorkbench
           focus={channelFocus}
           members={displayedChannelIdentities}
           presence={state.presence}
           tasks={tasks}
           taskOpenCount={taskOpenCount}
           connectionStatus={state.status}
           onOpenFocus={() => openPanel("focus")}
           onJumpSeq={jumpToMention}
           onOpenTask={openFocusedTask}
           onOpenTasks={() => openPanel("tasks")}
           onSelectAgent={(name) => openTeamMember(name)}
           onAddAgent={canMintAgent && accountKey !== null && !state.archived ? () => setAdminSurface("agentJoin", true) : undefined}
           onOpenFiles={() => { collaborationViewMemory.current = null; setCloudConnectTarget(null); setWorkspaceFiles(true); openPanel("collaboration"); }}
           onOpenCode={() => { collaborationViewMemory.current = null; setCloudConnectTarget(null); setWorkspaceFiles(false); openPanel("collaboration"); }}
           onOpenTeam={() => openPanel("team")}
           onOpenDetails={() => setDetailsOpen(true)}
         />
       </div>
       {/* Keep ConversationDetails, ChannelPanelModal, etc. mounted identically! */}
     </div>
     ```
   - Note: Keep `.channel-attention-strip` visible when `focusMode` is ON or on compact/narrow screens (`@media (max-width: 1060px)`), and hide duplicate strip on desktop when the workbench Attention card is already visible right next to the chat! (Or cleanly via CSS: `@media (min-width: 1061px) { .spatial-stage:not(.is-focus-mode) .channel-attention-strip { display: none; } }`!)

### D. Mobile First-Class Spatial Glass (`<=1060px` & compact touch)
- Add a mobile/compact workbench trigger button in `ConversationHeader.tsx` (`.header-action-btn.header-workbench-mobile-btn`, with optional badge when `taskAttentionCount > 0` or `taskOpenCount > 0` or pending decisions exist; calls `onOpenMobileWorkbench`). Keep desktop Focus Mode toggle hidden on `<=1060px` (`header-action-btn--desktop-only`).
- In `Channel.tsx`, when `mobileWorkbenchOpen` is true, render a portal (`ModalPortal`) with:
  ```tsx
  <div className="spatial-mobile-sheet-overlay">
    <button type="button" className="spatial-mobile-sheet-scrim" tabIndex={-1} onClick={() => setMobileWorkbenchOpen(false)} aria-label={zh ? "关闭工作台" : "Close workbench"} />
    <section className="spatial-mobile-sheet" role="dialog" aria-modal="true" aria-label={zh ? "实时工作台" : "Live workbench"}>
      <header className="spatial-mobile-sheet-head">
        <h2>{zh ? "实时工作台" : "Live workbench"}</h2>
        <button type="button" className="spatial-mobile-sheet-close" onClick={() => setMobileWorkbenchOpen(false)} aria-label={zh ? "关闭" : "Close"}><StudioIcon name="close" /></button>
      </header>
      <div className="spatial-mobile-sheet-body">
        {/* Same <SpatialWorkbench ... /> where each action closes mobileWorkbenchOpen before opening target modal/jump! */}
      </div>
    </section>
  </div>
  ```
- Every touch target inside mobile header, mobile drawer, and mobile workbench sheet must stay `>=44px`, input font size `16px`, safe-area respected, and zero horizontal overflow on `390×844` and `844×390`.

### C. Tests & Contracts to Update
- Update `web/src/styles/prototypeShell.test.ts` (update dark `--ac-surface-0` assertion to `#090b13` and verify `spatial-glass.css` loads cleanly).
- Update `web/src/components/PrototypeNativeFrame.test.ts` to assert the new Spatial Top Dock (`spatial-top-dock`) + mobile `ResponsiveSidebar` contract instead of the old desktop left-sidebar collapse rail.
- Add focused tests for `SpatialWorkbench` and `ChannelList` `variant="dock"` + `⌘K` switcher.
- Keep `web/test/app-workspace.browser.mjs` green (notice preserving `.chan-pill` and `.prototype-agent-avatar` makes it pass seamlessly!).
- Do NOT deploy yet until `antigravity-1` runs Playwright visual QA on the wired build and gives visual sign-off!
