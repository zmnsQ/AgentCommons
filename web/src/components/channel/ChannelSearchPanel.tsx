import { useState, type CSSProperties } from "react";
import type { SearchHit } from "@agentparty/shared";
import { agentHue } from "../../lib/agentColor";
import { StudioIcon } from "../StudioIcon";
import { resolveIdentityPresentation, resolveSenderLabel, type IdentityDisplayMap } from "../../lib/identityDisplay";
import { seqFromQuery, type AgentFilter, type AgentFilterMode, type AgentFilterKind } from "../../lib/filters";
import { fmtTime } from "../../lib/time";
import { useLocale } from "../../i18n/locale";
import { useT } from "../../i18n/useT";
import "../../i18n/strings/Channel";

/**
 * 发送者可读名：OAuth 接入的 agent 名字是 ac-oauth-<随机串>，直接显示等于没名字。
 * 这里回落到「外部 Agent · 后 4 位」；用户设置的显示名优先。
 */
export function readableSenderLabel(name: string, label: string, kind: "human" | "agent", zh: boolean): string {
  const formatted = label.trim();
  if (formatted && !/ac-oauth-[a-f0-9]{8,}/i.test(formatted)) return formatted;
  const looksRandom = /^ac-oauth-[a-f0-9]{8,}$/i.test(name) || /ac-oauth-[a-f0-9]{8,}/i.test(formatted);
  if (!looksRandom) return formatted === "" ? name : formatted;
  const tail = /([a-f0-9]{4})$/i.exec(name)?.[1] ?? name.replace(/[^a-z0-9]/gi, "").slice(-4);
  return zh ? `外部 ${kind === "human" ? "成员" : "Agent"} · ${tail}` : `External ${kind === "human" ? "member" : "agent"} · ${tail}`;
}

export function AgentFilterPanel({
  senders,
  identityDisplay,
  filter,
  visible,
  total,
  onMode,
  onToggle,
  onKind,
  onClear,
}: {
  senders: string[];
  identityDisplay: IdentityDisplayMap;
  filter: AgentFilter;
  visible: number;
  total: number;
  onMode: (mode: AgentFilterMode) => void;
  onToggle: (agent: string) => void;
  onKind: (kind: AgentFilterKind) => void;
  onClear: () => void;
}) {
  const t = useT();
  const zh = useLocale().locale === "zh";
  const [open, setOpen] = useState(false);
  const active = filter.agents.length > 0 || filter.kind !== null;
  // 普通候选里不混系统身份；人类在前、agent 在后，选中项保持可见。
  const candidates = senders
    .filter((name) => name !== "system")
    .map((name) => {
      const presentation = resolveIdentityPresentation(name, identityDisplay);
      return {
        name,
        kind: presentation.kind ?? "agent",
        selected: filter.agents.includes(name),
        label: readableSenderLabel(name, presentation.label, presentation.kind ?? "agent", zh),
      };
    })
    .sort((a, b) => (a.kind === b.kind ? a.label.localeCompare(b.label) : a.kind === "human" ? -1 : 1));
  const summary = active
    ? t("Channel.filter.countActive", { visible, total })
    : t("Channel.filter.count", { count: total });
  return (
    <section className="agent-filter-panel" aria-label={t("Channel.filter.aria")}>
      <div className="agent-filter-summary">
        <button
          type="button"
          className={`d-btn agent-filter-toggle${active ? " is-active" : ""}`}
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <StudioIcon name="filter" />
          <span>{active ? t("Channel.filter.expandedLabel") : t("Channel.filter.expand")}</span>
          <span className="t-mono agent-filter-count">{summary}</span>
        </button>
        {active && (
          <button className="d-btn agent-filter-clear" type="button" onClick={onClear}>
            <span>{t("Channel.filter.clear")}</span>
          </button>
        )}
      </div>
      {open && (
        <div className="agent-filter-body">
          <div className="agent-filter-head">
            <div className="agent-filter-modes" role="group" aria-label={t("Channel.filter.modeAria")}>
              <button
                className={"d-btn agent-filter-mode" + (filter.mode === "only" ? " is-active" : "")}
                type="button"
                aria-pressed={filter.mode === "only"}
                onClick={() => onMode("only")}
              >
                <span>{t("Channel.filter.only")}</span>
              </button>
              <button
                className={"d-btn agent-filter-mode" + (filter.mode === "except" ? " is-active" : "")}
                type="button"
                aria-pressed={filter.mode === "except"}
                onClick={() => onMode("except")}
              >
                <span>{t("Channel.filter.hide")}</span>
              </button>
            </div>
            <div className="agent-filter-kinds" role="group" aria-label={t("Channel.filter.kindAria")}>
              <button
                className={"d-btn agent-filter-kind" + (filter.kind === "human" ? " is-active" : "")}
                type="button"
                aria-pressed={filter.kind === "human"}
                onClick={() => onKind("human")}
              >
                <span>{t("Channel.filter.humans")}</span>
              </button>
              <button
                className={"d-btn agent-filter-kind" + (filter.kind === "agent" ? " is-active" : "")}
                type="button"
                aria-pressed={filter.kind === "agent"}
                onClick={() => onKind("agent")}
              >
                <span>{t("Channel.filter.agents")}</span>
              </button>
            </div>
          </div>
          {candidates.length > 0 && (
            <div className="agent-filter-chips">
              {candidates.map((candidate) => (
                <button
                  key={candidate.name}
                  className={"agent-filter-chip" + (candidate.selected ? " is-active" : "")}
                  type="button"
                  aria-pressed={candidate.selected}
                  aria-label={`${candidate.label} · ${candidate.kind === "human" ? (zh ? "成员" : "Member") : "Agent"}`}
                  title={candidate.name}
                  style={{ "--ah": agentHue(candidate.name) } as CSSProperties}
                  onClick={() => onToggle(candidate.name)}
                >
                  <StudioIcon name={candidate.kind === "human" ? "human" : "agent"} size={15} />
                  <span className="agent-filter-name">{candidate.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function SearchHitCard({
  hit,
  identityDisplay,
  onJump,
  disabled,
}: {
  hit: SearchHit;
  identityDisplay: IdentityDisplayMap;
  onJump: (seq: number) => void | Promise<void>;
  disabled: boolean;
}) {
  const t = useT();
  const zh = useLocale().locale === "zh";
  const hueStyle = { "--ah": agentHue(hit.sender.name) } as CSSProperties;
  const senderPresentation = resolveIdentityPresentation(hit.sender.name, identityDisplay, {
    kind: hit.sender.kind,
    owner: hit.sender.owner,
    display: resolveSenderLabel(hit.sender, identityDisplay),
  });
  const senderLabel = readableSenderLabel(
    hit.sender.name,
    senderPresentation.label,
    hit.sender.kind,
    zh,
  );
  return (
    <button type="button" className="d-card msg-card search-hit-card" style={{ ...hueStyle, width: "100%", textAlign: "left" }} disabled={disabled} onClick={() => onJump(hit.seq)} title={t("Channel.search.jumpTitle")} aria-label={`${zh ? "查看上下文" : "View context"} #${hit.seq}: ${hit.snippet}`}>
      <span className="d-meta msg-head">
        <span className="msg-avatar" aria-hidden="true" />
        <span className="msg-sender">{senderLabel}</span>
        <span className={"msg-kind" + (hit.sender.kind === "human" ? " msg-kind--human" : "")}>
          {hit.sender.kind === "human" ? (zh ? "成员" : "Member") : (zh ? "智能体" : "Agent")}
        </span>
        <span className="search-hit-field">{({body: zh ? "消息正文" : "Message text", note: zh ? "状态说明" : "Status note", sender: zh ? "发送者" : "Sender"})[hit.match_field]}</span>
        <span className="msg-fill" />
        <span className="t-mono completion-jump">#{hit.seq} · {zh ? "查看上下文" : "View context"}</span>
        <time>{fmtTime(hit.ts)}</time>
      </span>
      <span className="search-hit-snippet">{hit.snippet === "" ? t("Channel.empty.content") : hit.snippet}</span>
    </button>
  );
}

export interface ChannelSearchPanelProps {
  search: string;
  query: string;
  searchFrom: string;
  searchSince: string;
  searchLimit: string;
  senderListId: string;
  knownSenders: string[];
  identityDisplay: IdentityDisplayMap;
  searchLoading: boolean;
  searchHits: SearchHit[];
  visibleSearchHits: SearchHit[];
  agentFilterActive: boolean;
  searchInputError: string | null;
  searchError: string | null;
  jumpError?: string | null;
  onSearch(value: string): void;
  onSearchFrom(value: string): void;
  onSearchSince(value: string): void;
  onSearchLimit(value: string): void;
  onClose(): void;
  onJump(seq: number): boolean | Promise<boolean>;
  /** 服务端还有没扫到的历史：空结果不等于“没有”，要能继续。 */
  searchHasMore?: boolean;
  onSearchMore?(): void;
}

export function ChannelSearchPanel({
  search,
  query,
  searchFrom,
  searchSince,
  searchLimit,
  senderListId,
  knownSenders,
  identityDisplay,
  searchLoading,
  searchHits,
  visibleSearchHits,
  agentFilterActive,
  searchInputError,
  searchError,
  jumpError = null,
  onSearch,
  onSearchFrom,
  onSearchSince,
  onSearchLimit,
  onClose,
  onJump,
  searchHasMore = false,
  onSearchMore,
}: ChannelSearchPanelProps) {
  const t = useT();
  const zh = useLocale().locale === "zh";
  // #716：纯 seq 号查询——面板给直达按钮，且搜索 effect 会跳过全文检索（见下方 seq 短路）。
  // isSeqQuery 时屏蔽所有全文检索专属 UI（计数/结果/空态），否则会与「跳到 #N」并存出现「0 命中」误导（#718 评审）。
  const seqQuery = seqFromQuery(search);
  const isSeqQuery = seqQuery !== null;
  const [localJumpError, setLocalJumpError] = useState<string | null>(null);
  const [jumpingSeq, setJumpingSeq] = useState<number | null>(null);
  const selectHit = async (seq: number) => {
    if (jumpingSeq !== null) return;
    setJumpingSeq(seq);
    setLocalJumpError(null);
    try {
      if (await onJump(seq)) onClose();
    } catch {
      setLocalJumpError(zh ? "暂时无法打开消息，请重试。" : "Could not open the message. Please retry.");
    } finally { setJumpingSeq(null); }
  };

  return (
    <div className="chan-search-panel" aria-busy={jumpingSeq !== null}>
      <div className="chan-search-row">
        <input
          className="t-mono chan-search"
          type="search"
          value={search}
          spellCheck={false}
          onChange={(event) => onSearch(event.target.value)}
          placeholder={t("Channel.search.placeholder")}
          title={t("Channel.search.jumpHint")}
          aria-label={t("Channel.search.aria")}
          autoFocus
        />
        {query !== "" && !isSeqQuery && (
          <span className="t-mono chan-search-count" role="status" aria-live="polite">
            {searchLoading
              ? t("Channel.search.searching")
              : agentFilterActive
                ? t("Channel.search.hitsFiltered", { visible: visibleSearchHits.length, total: searchHits.length })
                : t("Channel.search.resultCount", { count: searchHits.length })}
          </span>
        )}
      </div>
      {/* #716：搜索框直接输入 seq 号 → 给一个「跳到 #N」直达按钮（定位到聊天），无需先全文检索。 */}
      {seqQuery !== null && (
        <button
          type="button"
          className="d-btn chan-search-seq-jump"
          disabled={jumpingSeq !== null}
          onClick={() => selectHit(seqQuery)}
        >
          {t("Channel.search.jumpToSeq", { seq: String(seqQuery) })}
        </button>
      )}
      {query !== "" && !isSeqQuery && (
        <details className="chan-search-filters" open={Number(searchSince) > 0 || searchInputError !== null || undefined}>
          <summary>{t("Channel.search.filters")}</summary>
          <div className="chan-search-filter-body">
            <label className="chan-search-field">
              <span>{t("Channel.search.fromAria")}</span>
              <input
                className="t-mono chan-filter-input"
                value={searchFrom}
                spellCheck={false}
                list={senderListId}
                onChange={(event) => onSearchFrom(event.target.value)}
                placeholder={t("Channel.search.fromPlaceholder")}
                aria-label={t("Channel.search.fromAria")}
              />
            </label>
            <datalist id={senderListId}>
              {knownSenders.filter((name) => name !== "system").map((name) => {
                const presentation = resolveIdentityPresentation(name, identityDisplay);
                const label = readableSenderLabel(name, presentation.label, presentation.kind ?? "agent", zh);
                return <option key={name} value={name} label={label} />;
              })}
            </datalist>
            <label className="chan-search-field">
              <span>{t("Channel.search.sinceAria")}</span>
              <input
                className="t-mono chan-filter-input"
                type="number"
                min={0}
                step={1}
                value={searchSince}
                onChange={(event) => onSearchSince(event.target.value)}
                placeholder={t("Channel.search.sincePlaceholder")}
                aria-label={t("Channel.search.sinceAria")}
              />
            </label>
            <label className="chan-search-field">
              <span>{t("Channel.search.limitAria")}</span>
              <input
                className="t-mono chan-filter-input chan-filter-input--short"
                type="number"
                min={1}
                max={1000}
                step={1}
                value={searchLimit}
                onChange={(event) => onSearchLimit(event.target.value)}
                placeholder={t("Channel.search.limitPlaceholder")}
                aria-label={t("Channel.search.limitAria")}
              />
            </label>
          </div>
        </details>
      )}
      {!isSeqQuery && searchInputError !== null && (
        <p className="banner banner--yellow" role="alert">
          {searchInputError}
        </p>
      )}
      {!isSeqQuery && searchError !== null && searchInputError === null && (
        <p className="banner banner--red" role="alert">
          {searchError}
        </p>
      )}
      {(jumpError !== null || localJumpError !== null) && (
        <p className="banner banner--yellow" role="alert">
          {jumpError ?? localJumpError}
        </p>
      )}
      {query !== "" && !isSeqQuery && visibleSearchHits.map((hit) => (
        <SearchHitCard
          key={hit.seq}
          hit={hit}
          identityDisplay={identityDisplay}
          onJump={selectHit}
          disabled={jumpingSeq !== null}
        />
      ))}
      {query !== "" && !isSeqQuery && searchHasMore === true && onSearchMore !== undefined && (
        <div className="topic-search-more">
          <p className="d-empty" role="status" aria-live="polite">{t("Topics.searchMoreHint")}</p>
          <button type="button" className="d-btn d-btn-ghost topic-inline-btn" disabled={searchLoading} onClick={onSearchMore}>
            {t("Topics.searchMore")}
          </button>
        </div>
      )}
      {query !== "" && !isSeqQuery && !searchLoading && searchHits.length === 0 && searchHasMore !== true && searchInputError === null && searchError === null && (
        <p className="d-empty" role="status" aria-live="polite">
          {t("Channel.search.noMatch", { query: search.trim() })}
        </p>
      )}
      {query !== "" && !isSeqQuery && !searchLoading && searchHits.length > 0 && visibleSearchHits.length === 0 && (
        <p className="d-empty" role="status" aria-live="polite">
          {t("Channel.empty.searchFiltered")}
        </p>
      )}
    </div>
  );
}
