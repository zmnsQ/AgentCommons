import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useT } from "../../i18n/useT";
import "../../i18n/strings/Topics";
import { StudioIcon } from "../StudioIcon";
import {
  ALL_MESSAGES_SCOPE,
  UNASSIGNED_SCOPE,
  formatTopicUnread,
  isSameScope,
  type ConversationTopic,
  type ConversationTopicsListing,
  type ConversationTopicStatus,
  type TopicScope,
} from "../../lib/conversationTopics";

// 主题切换器：只表达「我这个视图在看哪个主题」，绝不代表频道有全局当前主题。
// 切换通过 onSelect 交给上层改视图状态；本组件不自己发消息、不改归属。

export interface TopicSwitcherProps {
  listing: ConversationTopicsListing | null;
  scope: TopicScope;
  loading?: boolean;
  canCreate?: boolean;
  error?: string | null;
  /** 创建：title 为空表示交给服务端确定名称。父组件负责生成 request_id 以支持幂等重试。 */
  onCreate(title: string | undefined): Promise<void>;
  onSelect(scope: TopicScope): void;
  onRename?(topic: ConversationTopic, title: string): Promise<void>;
  onSetStatus?(topic: ConversationTopic, status: ConversationTopicStatus): Promise<void>;
  onRetry?(): void;
  /** 列表还有下一页（next_cursor）；不只显示首屏 30 个主题。 */
  hasMore?: boolean;
  onLoadMore?(): void | Promise<void>;
  onSaveSummary?(topic: ConversationTopic, summary: string): Promise<void>;
  /** 委托命名/整理：null = 撤销。授予成功后才由父组件发 @ 委托消息。 */
  onDelegate?(topic: ConversationTopic, agentName: string | null): Promise<void>;
  delegatableAgents?: string[];
  /** 摘要来源：点一下跳到原消息。 */
  onJumpToSeq?(seq: number): void;
}

interface ConflictNotice {
  text: string;
}

function statusLabel(t: ReturnType<typeof useT>, status: ConversationTopicStatus): string {
  return t(`Topics.status.${status}`);
}

/** 当前作用域对应的标题与未读数。全部＝各主题未读之和（服务端逐项截断在 100）。 */
export function currentScopeSummary(
  listing: ConversationTopicsListing | null,
  scope: TopicScope,
  untitled: string,
): { title: string; unread: number; status: ConversationTopicStatus | null } {
  if (scope.kind === "all") {
    const total = (listing?.topics ?? []).reduce((sum, topic) => sum + topic.unread_count, 0) + (listing?.unassigned.unread_count ?? 0);
    return { title: "", unread: total, status: null };
  }
  if (scope.kind === "unassigned") {
    return { title: "", unread: listing?.unassigned.unread_count ?? 0, status: null };
  }
  const topic = listing?.topics.find((item) => item.id === scope.id) ?? null;
  if (!topic) return { title: scope.id, unread: 0, status: null };
  return { title: topic.title.trim() === "" ? untitled : topic.title, unread: topic.unread_count, status: topic.status };
}

export function TopicSwitcher({
  listing, scope, loading = false, canCreate = true, error = null, onCreate, onSelect, onRename, onSetStatus, onRetry,
  hasMore = false, onLoadMore, onSaveSummary, onDelegate, delegatableAgents = [], onJumpToSeq,
}: TopicSwitcherProps) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<ConflictNotice | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [summaryEditing, setSummaryEditing] = useState(false);
  const [summaryValue, setSummaryValue] = useState("");
  const [agentPick, setAgentPick] = useState("");
  const composing = useRef(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const summary = currentScopeSummary(listing, scope, t("Topics.untitled"));
  const allTitle = scope.kind === "all" ? t("Topics.all") : summary.title;
  const unreadLabel = formatTopicUnread(summary.unread);

  const close = useCallback(() => {
    setOpen(false);
    setQuery("");
    setNotice(null);
    setRenaming(null);
    triggerRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    searchRef.current?.focus();
    // 运行时可能没有 document（测试渲染器/SSR）；监听器只是增强，缺了也不影响可用性。
    if (typeof document === "undefined") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing && event.keyCode !== 229 && !composing.current) {
        event.stopPropagation();
        close();
      }
    };
    const onPointer = (event: MouseEvent) => {
      if (typeof Node === "undefined") return;
      if (rootRef.current && event.target instanceof Node && !rootRef.current.contains(event.target)) close();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onPointer);
    };
  }, [open, close]);

  const choose = useCallback((next: TopicScope) => {
    if (scope.kind === next.kind && (next.kind !== "topic" || (scope.kind === "topic" && scope.id === next.id))) {
      close();
      return;
    }
    onSelect(next);
    close();
  }, [scope, onSelect, close]);

  const submitCreate = useCallback(async () => {
    if (busy || !canCreate) return;
    setBusy(true);
    setNotice(null);
    try {
      const trimmed = title.trim();
      await onCreate(trimmed === "" ? undefined : trimmed);
      setTitle("");
      close();
    } catch (failure) {
      setNotice({ text: failure instanceof Error && failure.message !== "" ? failure.message : t("Topics.loadFailed") });
    } finally {
      setBusy(false);
    }
  }, [busy, canCreate, title, onCreate, t, close]);

  const submitRename = useCallback(async (topic: ConversationTopic) => {
    if (busy || !onRename) return;
    const trimmed = renameValue.trim();
    if (trimmed === "" || trimmed === topic.title) {
      setRenaming(null);
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      await onRename(topic, trimmed);
      setRenaming(null);
    } catch (failure) {
      // 冲突时保留用户输入，只提示并提供刷新过的列表；绝不把输入吞掉。
      setNotice({ text: failure instanceof Error && failure.message !== "" ? failure.message : t("Topics.conflict") });
      onRetry?.();
    } finally {
      setBusy(false);
    }
  }, [busy, renameValue, onRename, onRetry, t]);

  const submitSummary = useCallback(async (topic: ConversationTopic) => {
    if (busy || !onSaveSummary) return;
    setBusy(true);
    setNotice(null);
    try {
      await onSaveSummary(topic, summaryValue);
      setSummaryEditing(false);
    } catch (failure) {
      setNotice({ text: failure instanceof Error && failure.message !== "" ? failure.message : t("Topics.conflict") });
      onRetry?.();
    } finally {
      setBusy(false);
    }
  }, [busy, summaryValue, onSaveSummary, onRetry, t]);

  const submitDelegate = useCallback(async (topic: ConversationTopic, agentName: string | null) => {
    if (busy || !onDelegate) return;
    setBusy(true);
    setNotice(null);
    try {
      await onDelegate(topic, agentName);
    } catch (failure) {
      // 委托失败不阻断聊天；授权成功但通知没发出去时要如实说明，不能显示"已唤醒"。
      setNotice({ text: failure instanceof Error && failure.message !== "" ? failure.message : t("Topics.delegateFailed") });
    } finally {
      setBusy(false);
    }
  }, [busy, onDelegate, t]);

  const visibleTopics = useMemo(() => {
    const topics = listing?.topics ?? [];
    const needle = query.trim().toLowerCase();
    if (needle === "") return topics;
    return topics.filter((topic) => (topic.title.trim() === "" ? t("Topics.untitled") : topic.title).toLowerCase().includes(needle));
  }, [listing, query, t]);

  const currentTopic = scope.kind === "topic" ? listing?.topics.find((item) => item.id === scope.id) ?? null : null;
  const enabled = listing?.topics_enabled === true;

  return (
    <div className="topic-switcher" ref={rootRef}>
      <button
        type="button"
        ref={triggerRef}
        className="topic-switcher-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t("Topics.open")}
        title={summary.status ? statusLabel(t, summary.status) : undefined}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <StudioIcon name="message" size={14} />
        {summary.status !== null && <span className={`topic-status-dot topic-status-dot--${summary.status}`} aria-hidden="true" />}
        <span className="topic-switcher-title">{allTitle}</span>
        {unreadLabel !== "" && (
          <span className="topic-unread" aria-label={t("Topics.unreadLabel", { n: summary.unread })}>
            {unreadLabel}
          </span>
        )}
        <span className="topic-switcher-caret" aria-hidden="true" />
      </button>

      {scope.kind === "topic" && formatTopicUnread(listing?.unassigned.unread_count ?? 0) !== "" && (
        // 主题视图里的未归类提醒：旧 agent 的回复落在这里，不能让它看起来像没回。
        <button
          type="button"
          className="topic-unassigned-chip"
          onClick={() => choose(UNASSIGNED_SCOPE)}
          aria-label={t("Topics.unassignedHint")}
        >
          {t("Topics.unassigned")}
          <span className="topic-unread">{formatTopicUnread(listing?.unassigned.unread_count ?? 0)}</span>
        </button>
      )}

      {open && (
        <div className="topic-panel" role="dialog" aria-modal="false" aria-label={t("Topics.label")}>
          <div className="topic-panel-head">
            <span className="topic-panel-eyebrow">{t("Topics.label")}</span>
            <button type="button" className="topic-icon-btn" aria-label={t("Topics.close")} title={t("Topics.close")} onClick={close}>
              <StudioIcon name="close" />
            </button>
          </div>

          <label className="topic-search">
            <StudioIcon name="search" />
            <input
              ref={searchRef}
              type="search"
              value={query}
              placeholder={t("Topics.search")}
              aria-label={t("Topics.search")}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>

          {error !== null && (
            <div className="topic-panel-error" role="alert">
              <span>{error}</span>
              {onRetry && (
                <button type="button" className="d-btn d-btn-ghost topic-inline-btn" onClick={onRetry}>
                  {t("Topics.retry")}
                </button>
              )}
            </div>
          )}

          {listing?.storage.warning === true && (
            <p className="topic-panel-warning" role="status">{t("Topics.storageWarning")}</p>
          )}

          <div className="topic-list" role="list">
            <button
              type="button"
              role="listitem"
              data-scope="all"
              className={`topic-row${isSameScope(scope, ALL_MESSAGES_SCOPE) ? " topic-row--current" : ""}`}
              aria-current={isSameScope(scope, ALL_MESSAGES_SCOPE) ? "true" : undefined}
              title={t("Topics.allHint")}
              onClick={() => choose(ALL_MESSAGES_SCOPE)}
            >
              <StudioIcon name="message" size={16} />
              <span className="topic-row-main">
                <span className="topic-row-title">{t("Topics.all")}</span>
              </span>
            </button>

            <button
              type="button"
              role="listitem"
              data-scope="unassigned"
              className={`topic-row${isSameScope(scope, UNASSIGNED_SCOPE) ? " topic-row--current" : ""}`}
              aria-current={isSameScope(scope, UNASSIGNED_SCOPE) ? "true" : undefined}
              title={t("Topics.unassignedHint")}
              onClick={() => choose(UNASSIGNED_SCOPE)}
            >
              <StudioIcon name="folder" size={16} />
              <span className="topic-row-main">
                <span className="topic-row-title">{t("Topics.unassigned")}</span>
              </span>
              {formatTopicUnread(listing?.unassigned.unread_count ?? 0) !== "" && (
                <span className="topic-unread">{formatTopicUnread(listing?.unassigned.unread_count ?? 0)}</span>
              )}
            </button>

            {visibleTopics.map((topic) => {
              const selected = scope.kind === "topic" && scope.id === topic.id;
              const label = topic.title.trim() === "" ? t("Topics.untitled") : topic.title;
              return (
                <div key={topic.id} className="topic-row-wrap">
                  <button
                    type="button"
                    role="listitem"
                    data-scope={topic.id}
                    className={`topic-row${selected ? " topic-row--current" : ""}`}
                    aria-current={selected ? "true" : undefined}
                    onClick={() => choose({ kind: "topic", id: topic.id })}
                  >
                    <span className={`topic-status-dot topic-status-dot--${topic.status}`} role="img" aria-label={statusLabel(t, topic.status)} title={statusLabel(t, topic.status)} />
                    <span className="topic-row-main">
                      <span className="topic-row-title">{label}</span>
                      <span className="topic-row-meta">
                        {topic.status !== "active" ? `${statusLabel(t, topic.status)} · ` : ""}{t("Topics.countMessages", { n: topic.message_count })}
                      </span>
                    </span>
                    {formatTopicUnread(topic.unread_count) !== "" && (
                      <span className="topic-unread">{formatTopicUnread(topic.unread_count)}</span>
                    )}
                  </button>
                  {selected && topic.can_edit && (onRename || onSetStatus) && (
                    <div className="topic-edit">
                      {renaming === topic.id ? (
                        <div className="topic-edit-row">
                          <input
                            className="topic-edit-input"
                            value={renameValue}
                            aria-label={t("Topics.rename")}
                            autoFocus
                            onChange={(event) => setRenameValue(event.target.value)}
                            onCompositionStart={() => { composing.current = true; }}
                            onCompositionEnd={() => { composing.current = false; }}
                            onKeyDown={(event) => {
                              if (event.key === "Enter" && !composing.current) {
                                event.preventDefault();
                                void submitRename(topic);
                              }
                              if (event.key === "Escape") {
                                event.stopPropagation();
                                setRenaming(null);
                              }
                            }}
                          />
                          <button type="button" className="d-btn d-btn-ghost topic-inline-btn" disabled={busy} onClick={() => void submitRename(topic)}>
                            {t("Topics.renameSave")}
                          </button>
                          <button type="button" className="d-btn d-btn-ghost topic-inline-btn" onClick={() => setRenaming(null)}>
                            {t("Topics.renameCancel")}
                          </button>
                        </div>
                      ) : (
                        <div className="topic-edit-row">
                          {onRename && (
                            <button
                              type="button"
                              className="d-btn d-btn-ghost topic-inline-btn"
                              onClick={() => { setRenameValue(topic.title); setRenaming(topic.id); }}
                            >
                              {t("Topics.rename")}
                            </button>
                          )}
                          {onSetStatus && (
                            <label className="topic-status-picker">
                              <span>{t("Topics.status")}</span>
                              <select
                                value={topic.status}
                                aria-label={t("Topics.status")}
                                disabled={busy}
                                onChange={(event) => {
                                  setBusy(true);
                                  setNotice(null);
                                  void onSetStatus(topic, event.target.value as ConversationTopicStatus)
                                    .catch(failure => setNotice({ text: failure instanceof Error ? failure.message : t("Topics.loadFailed") }))
                                    .finally(() => setBusy(false));
                                }}
                              >
                                <option value="active">{t("Topics.status.active")}</option>
                                <option value="paused">{t("Topics.status.paused")}</option>
                                <option value="completed">{t("Topics.status.completed")}</option>
                              </select>
                            </label>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {currentTopic !== null && (onSaveSummary !== undefined || onDelegate !== undefined) && (
              <div className="topic-summary">
                <div className="topic-summary-head">
                  <span className="topic-panel-eyebrow">{t("Topics.summary")}</span>
                  {currentTopic.summary_stale && <span className="topic-stale">{t("Topics.summaryStale")}</span>}
                </div>
                {summaryEditing ? (
                  <div className="topic-summary-edit">
                    <textarea
                      className="topic-summary-input"
                      value={summaryValue}
                      aria-label={t("Topics.summary")}
                      onChange={(event) => setSummaryValue(event.target.value)}
                      rows={4}
                    />
                    <div className="topic-edit-row">
                      <button type="button" className="d-btn d-btn-primary topic-inline-btn" disabled={busy} onClick={() => void submitSummary(currentTopic)}>
                        {t("Topics.summarySave")}
                      </button>
                      <button type="button" className="d-btn d-btn-ghost topic-inline-btn" onClick={() => setSummaryEditing(false)}>
                        {t("Topics.summaryCancel")}
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="topic-summary-body">
                    {currentTopic.summary !== null && currentTopic.summary.trim() !== "" ? currentTopic.summary : t("Topics.summaryEmpty")}
                  </p>
                )}
                {(currentTopic.summary_source_seqs ?? []).length > 0 && onJumpToSeq !== undefined && (
                  <div className="topic-sources">
                    <span className="topic-panel-eyebrow">{t("Topics.summarySources")}</span>
                    {(currentTopic.summary_source_seqs ?? []).slice(0, 8).map((seq) => (
                      <button key={seq} type="button" className="topic-source-chip" onClick={() => onJumpToSeq(seq)}>
                        #{seq}
                      </button>
                    ))}
                  </div>
                )}
                {!summaryEditing && currentTopic.can_edit && onSaveSummary && (
                  <button
                    type="button"
                    className="d-btn d-btn-ghost topic-inline-btn"
                    onClick={() => { setSummaryValue(currentTopic.summary ?? ""); setSummaryEditing(true); }}
                  >
                    {t("Topics.summaryEdit")}
                  </button>
                )}
                {onDelegate && currentTopic.can_edit && (
                  currentTopic.editing_agent ? (
                    <div className="topic-delegate">
                      <span>{t("Topics.delegateActive", { agent: currentTopic.editing_agent })}</span>
                      <button type="button" className="d-btn d-btn-ghost topic-inline-btn" disabled={busy} onClick={() => void submitDelegate(currentTopic, null)}>
                        {t("Topics.delegateRevoke")}
                      </button>
                    </div>
                  ) : delegatableAgents.length === 0 ? (
                    <p className="topic-create-hint">{t("Topics.delegateNone")}</p>
                  ) : (
                    <div className="topic-delegate">
                      <select
                        className="topic-delegate-select"
                        value={agentPick}
                        aria-label={t("Topics.delegatePick")}
                        onChange={(event) => setAgentPick(event.target.value)}
                      >
                        <option value="">{t("Topics.delegatePick")}</option>
                        {delegatableAgents.map((name) => <option key={name} value={name}>{name}</option>)}
                      </select>
                      <button
                        type="button"
                        className="d-btn d-btn-ghost topic-inline-btn"
                        disabled={busy || agentPick === ""}
                        onClick={() => void submitDelegate(currentTopic, agentPick)}
                      >
                        {t("Topics.delegateSend")}
                      </button>
                    </div>
                  )
                )}
              </div>
            )}

            {hasMore && onLoadMore && (
              <button type="button" className="d-btn d-btn-ghost topic-load-more" disabled={loading} onClick={() => void onLoadMore()}>
                {t("Topics.loadMore")}
              </button>
            )}
            {query.trim() !== "" && hasMore && (
              <p className="topic-create-hint">{t("Topics.searchPartial")}</p>
            )}

            {visibleTopics.length === 0 && (
              <p className="topic-empty">{query.trim() === "" ? t("Topics.empty") : t("Topics.noMatch")}</p>
            )}
          </div>

          {notice !== null && (
            <p className="topic-panel-notice" role="status">{notice.text}</p>
          )}

          {canCreate && <form
            className="topic-create"
            onSubmit={(event) => { event.preventDefault(); void submitCreate(); }}
          >
            <input
              className="topic-create-input"
              value={title}
              placeholder={t("Topics.createPlaceholder")}
              aria-label={t("Topics.createPlaceholder")}
              onChange={(event) => setTitle(event.target.value)}
              onCompositionStart={() => { composing.current = true; }}
              onCompositionEnd={() => { composing.current = false; }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (composing.current || event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault();
              }}
            />
            <button type="submit" className="d-btn d-btn-primary topic-inline-btn" disabled={busy || loading}>
              <StudioIcon name="plus" />
              {busy ? t("Topics.creating") : t("Topics.createSubmit")}
            </button>
          </form>}
          {!enabled && canCreate && <p className="topic-create-hint">{t("Topics.createFirstHint")}</p>}
          {currentTopic && !currentTopic.can_edit && <p className="topic-create-hint">{t("Topics.readOnly")}</p>}
        </div>
      )}
    </div>
  );
}
