import type { ConversationTopic, ConversationTopicList } from "@agentparty/shared";

export const TOPIC_BODY_QUOTA = 64 * 1024 * 1024;
export const TOPIC_ID = /^ct_[a-f0-9]{32}$/;
const REQUEST_ID = /^[A-Za-z0-9_.:-]{1,128}$/;
type Row = Record<string, unknown>;
export interface TopicViewer {
  principal: string;
  name: string;
  human: boolean;
  canWrite: boolean;
  moderator: boolean;
  delegatePrincipal?: string;
}
export class TopicError extends Error {
  constructor(public status: number, public code: string, message: string, public topic?: ConversationTopic) { super(message); }
}
const bad = (message: string): never => { throw new TopicError(400, "bad_request", message); };
function object(value: unknown): Row {
  if (!value || typeof value !== "object" || Array.isArray(value)) return bad("JSON object required");
  return value as Row;
}
function title(value: unknown, fallback?: string): string {
  if (value === undefined && fallback !== undefined) return fallback;
  if (typeof value !== "string" || !value.trim() || value.trim().length > 160 || /[\u0000-\u001f\u007f]/.test(value)) return bad("title must contain 1–160 printable characters");
  return value.trim();
}

/** All methods execute synchronously within the owning channel's storage gate. */
export class ConversationTopics {
  private legacyBinding: { id: string | null; cutoff: number } | undefined;
  constructor(private storage: DurableObjectStorage) {}
  private get sql() { return this.storage.sql; }
  initialize(): void {
    const columns = this.sql.exec("PRAGMA table_info(messages)").toArray();
    if (!columns.some(row => row.name === "conversation_topic_id")) this.sql.exec("ALTER TABLE messages ADD COLUMN conversation_topic_id TEXT");
    this.sql.exec(`CREATE INDEX IF NOT EXISTS messages_conversation_topic_seq ON messages(conversation_topic_id, seq);
      CREATE TABLE IF NOT EXISTS conversation_topics (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', revision INTEGER NOT NULL DEFAULT 1,
        summary TEXT, summary_stale INTEGER NOT NULL DEFAULT 0, created_by TEXT NOT NULL, creator_principal TEXT NOT NULL,
        editor_principal TEXT, editor_agent TEXT, editor_expires_at INTEGER, summary_sources_json TEXT, title_agent_generated INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, last_message_seq INTEGER NOT NULL DEFAULT 0,
        message_count INTEGER NOT NULL DEFAULT 0, body_bytes INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS conversation_topics_activity ON conversation_topics(updated_at DESC,id DESC);
      CREATE TABLE IF NOT EXISTS conversation_topic_state (
        singleton INTEGER PRIMARY KEY CHECK(singleton=1), enabled INTEGER NOT NULL DEFAULT 0,
        legacy_topic_id TEXT, legacy_cutoff_seq INTEGER, message_count INTEGER NOT NULL DEFAULT 0,
        body_bytes INTEGER NOT NULL DEFAULT 0, last_message_seq INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS conversation_topic_requests (
        principal TEXT NOT NULL, request_id TEXT NOT NULL, payload TEXT NOT NULL, topic_id TEXT NOT NULL,
        legacy_topic_id TEXT, PRIMARY KEY(principal,request_id)
      );
      CREATE TABLE IF NOT EXISTS conversation_topic_reads (
        principal TEXT NOT NULL, viewer_name TEXT NOT NULL, topic_id TEXT NOT NULL, last_visible_seq INTEGER NOT NULL,
        PRIMARY KEY(principal,topic_id)
      );`);
    // One migration-time aggregate, never a scan on topic creation or switching.
    if (this.sql.exec("SELECT 1 FROM conversation_topic_state WHERE singleton=1").toArray().length === 0) {
      this.sql.exec(`INSERT INTO conversation_topic_state(singleton,message_count,body_bytes,last_message_seq)
        SELECT 1,COUNT(*),COALESCE(SUM(length(CAST(body AS BLOB))),0),COALESCE(MAX(seq),0) FROM messages`);
    }
    this.sql.exec("CREATE INDEX IF NOT EXISTS conversation_unread_seq ON messages(conversation_topic_id,seq) WHERE kind='message' AND retracted_at IS NULL");
    const topicColumns = new Set(this.sql.exec("PRAGMA table_info(conversation_topics)").toArray().map(row => String(row.name)));
    for (const [name, definition] of [["editor_principal", "TEXT"], ["editor_agent", "TEXT"], ["editor_expires_at", "INTEGER"], ["summary_sources_json", "TEXT"], ["title_agent_generated", "INTEGER NOT NULL DEFAULT 0"]]) {
      if (!topicColumns.has(name!)) this.sql.exec(`ALTER TABLE conversation_topics ADD COLUMN ${name} ${definition}`);
    }
    const scope = (row: string) => `COALESCE(${row}.conversation_topic_id,
      (SELECT legacy_topic_id FROM conversation_topic_state WHERE singleton=1 AND ${row}.seq<=legacy_cutoff_seq))`;
    this.sql.exec(`CREATE TRIGGER IF NOT EXISTS conversation_message_insert AFTER INSERT ON messages BEGIN
      UPDATE conversation_topic_state SET message_count=message_count+1,body_bytes=body_bytes+length(CAST(NEW.body AS BLOB)),last_message_seq=MAX(last_message_seq,NEW.seq) WHERE singleton=1;
      UPDATE conversation_topics SET message_count=message_count+1,body_bytes=body_bytes+length(CAST(NEW.body AS BLOB)),
        last_message_seq=MAX(last_message_seq,NEW.seq),updated_at=MAX(updated_at,NEW.ts),summary_stale=CASE WHEN summary IS NOT NULL THEN 1 ELSE summary_stale END WHERE id=${scope("NEW")};
    END;
    CREATE TRIGGER IF NOT EXISTS conversation_message_delete AFTER DELETE ON messages BEGIN
      UPDATE conversation_topic_state SET message_count=MAX(0,message_count-1),body_bytes=MAX(0,body_bytes-length(CAST(OLD.body AS BLOB))) WHERE singleton=1;
      UPDATE conversation_topics SET message_count=MAX(0,message_count-1),body_bytes=MAX(0,body_bytes-length(CAST(OLD.body AS BLOB))),summary=NULL,summary_stale=1,
        title=CASE WHEN title_agent_generated=1 THEN '主题 · ' || date(created_at/1000,'unixepoch') ELSE title END,title_agent_generated=0,
        editor_principal=NULL,editor_agent=NULL,editor_expires_at=NULL,summary_sources_json=NULL,revision=revision+1 WHERE id=${scope("OLD")};
    END;
    CREATE TRIGGER IF NOT EXISTS conversation_message_edit AFTER UPDATE OF body ON messages WHEN NEW.body IS NOT OLD.body BEGIN
      UPDATE conversation_topic_state SET body_bytes=MAX(0,body_bytes+length(CAST(NEW.body AS BLOB))-length(CAST(OLD.body AS BLOB))) WHERE singleton=1;
      UPDATE conversation_topics SET body_bytes=MAX(0,body_bytes+length(CAST(NEW.body AS BLOB))-length(CAST(OLD.body AS BLOB))),
        summary=NULL,summary_stale=1,title=CASE WHEN title_agent_generated=1 THEN '主题 · ' || date(created_at/1000,'unixepoch') ELSE title END,title_agent_generated=0,
        editor_principal=NULL,editor_agent=NULL,editor_expires_at=NULL,summary_sources_json=NULL,revision=revision+1 WHERE id=${scope("NEW")};
    END;`);
  }
  state(): Row { return this.sql.exec("SELECT * FROM conversation_topic_state WHERE singleton=1").one(); }
  enabled(): boolean { return Number(this.state().enabled) === 1; }
  effective(row: Row): string | null {
    if (typeof row.conversation_topic_id === "string") return row.conversation_topic_id;
    if (!this.legacyBinding) {
      const state = this.state();
      this.legacyBinding = { id: state.legacy_topic_id as string | null, cutoff: Number(state.legacy_cutoff_seq ?? 0) };
    }
    return Number(row.seq) <= this.legacyBinding.cutoff ? this.legacyBinding.id : null;
  }
  row(id: string): Row {
    if (!TOPIC_ID.test(id)) return bad("invalid conversation_topic_id");
    const row = this.sql.exec("SELECT * FROM conversation_topics WHERE id=?", id).toArray()[0];
    if (!row) throw new TopicError(404, "not_found", "topic not found in this channel");
    return row;
  }
  /** SQL fragment only contains fixed syntax; every external value is bound. */
  scope(id: string | null): { clause: string; values: Array<string | number> } {
    if (id === null) return { clause: "1=1", values: [] };
    const state = this.state();
    if (id === "unassigned") return { clause: "conversation_topic_id IS NULL AND seq>?", values: [Number(state.legacy_cutoff_seq ?? 0)] };
    this.row(id);
    if (id === state.legacy_topic_id) return { clause: "(conversation_topic_id=? OR (conversation_topic_id IS NULL AND seq<=?))", values: [id, Number(state.legacy_cutoff_seq)] };
    return { clause: "conversation_topic_id=?", values: [id] };
  }
  resolve(input: string | null | undefined, parentSeq: number | null): string | null {
    if (input !== undefined && input !== null) this.row(input);
    if (parentSeq !== null) {
      const parent = this.sql.exec("SELECT seq,conversation_topic_id FROM messages WHERE seq=?", parentSeq).toArray()[0];
      if (!parent) {
        if (this.enabled()) return bad("reply target is no longer available; use a source link and explicit topic");
        return input ?? null;
      }
      const inherited = this.effective(parent);
      if (input !== undefined && input !== inherited) return bad("conversation topic mismatch: reply must remain in the original topic");
      return inherited;
    }
    return input ?? null;
  }
  quota(body: string, oldBody = ""): boolean {
    const s = this.state();
    return !Number(s.enabled) || Number(s.body_bytes) + new TextEncoder().encode(body).length - new TextEncoder().encode(oldBody).length <= TOPIC_BODY_QUOTA;
  }
  messages(query: URLSearchParams): { rows: Row[]; has_more: boolean; next_after: number | null; next_before: number | null } {
    const scope = this.scope(query.get("conversation_topic_id"));
    const number = (key: string, fallback: number) => {
      const raw = query.get(key);
      if (raw === null) return fallback;
      const n = Number(raw);
      if (!/^\d+$/.test(raw) || !Number.isSafeInteger(n)) return bad(`invalid ${key}`);
      return n;
    };
    const since = number("since", number("after", 0)), before = number("before", 0), around = number("around", 0);
    const limit = Math.min(Math.max(number("limit", 100), 1), 1000);
    const completion = query.get("completion") === "1" ? " AND completion_artifact_json IS NOT NULL" : "";
    const read = (op: string, seq: number, direction: "ASC" | "DESC", count: number) => this.sql.exec(
      `SELECT seq FROM messages WHERE ${scope.clause} AND seq ${op} ?${completion} ORDER BY seq ${direction} LIMIT ?`, ...scope.values, seq, count,
    ).toArray();
    let rows: Row[];
    if (around > 0) {
      const lower = read("<=", around, "DESC", Math.ceil(limit / 2));
      if (Number(lower[0]?.seq) !== around) return { rows: [], has_more: false, next_after: null, next_before: null };
      const upper = read(">", around, "ASC", limit - lower.length);
      const missing = limit - lower.length - upper.length;
      const back = missing > 0 ? read("<", Number(lower.at(-1)!.seq), "DESC", missing) : [];
      rows = [...lower, ...back].reverse().concat(upper);
    } else rows = before > 0 ? read("<", before, "DESC", limit + 1) : read(">", since, "ASC", limit + 1);
    let more = rows.length > limit;
    rows = rows.slice(0, limit);
    // Row and byte bounds are independent. Always retain an individual complete message.
    let bytes = 0, kept: Row[] = [];
    if (around > 0) rows.sort((a, b) => Math.abs(Number(a.seq) - around) - Math.abs(Number(b.seq) - around));
    for (const header of rows) {
      const row = this.sql.exec("SELECT * FROM messages WHERE seq=?", Number(header.seq)).one();
      const size = new TextEncoder().encode(JSON.stringify(row)).length;
      if (kept.length && bytes + size > 2 * 1024 * 1024) { more = true; break; }
      kept.push(row); bytes += size;
    }
    if (around > 0) kept.sort((a, b) => Number(a.seq) - Number(b.seq));
    else if (before > 0) kept.reverse();
    return { rows: kept, has_more: more, next_after: kept.length ? Number(kept.at(-1)!.seq) : null, next_before: kept.length ? Number(kept[0]!.seq) : null };
  }
  search(query: URLSearchParams): { rows: Row[]; next_before: number | null; has_more: boolean } {
    const scope = this.scope(query.get("conversation_topic_id"));
    const q = (query.get("q") ?? "").trim().toLowerCase();
    if (!q || q.length > 500) return bad("q must contain 1–500 characters");
    const since = Number(query.get("since") ?? 0), before = Number(query.get("before") ?? Number.MAX_SAFE_INTEGER);
    const limit = Math.min(100, Math.max(1, Number(query.get("limit") ?? 50)));
    if (![since, before, limit].every(Number.isSafeInteger) || since < 0 || before < 0) return bad("invalid search cursor or limit");
    const from = query.get("from");
    // Bound examined records and bytes, even when there are zero text matches.
    const candidates = this.sql.exec(`SELECT seq FROM messages WHERE ${scope.clause} AND seq>? AND seq<? ORDER BY seq DESC LIMIT 501`, ...scope.values, since, before).toArray();
    const hits: Row[] = []; let bytes = 0, last: number | null = null, scanned = 0;
    for (const header of candidates.slice(0, 500)) {
      const row = this.sql.exec("SELECT * FROM messages WHERE seq=?", Number(header.seq)).one();
      const size = new TextEncoder().encode(String(row.body)).length;
      if (scanned > 0 && bytes + size > 2 * 1024 * 1024) break;
      scanned++; bytes += size; last = Number(row.seq);
      if (row.retracted_at !== null || (from !== null && row.sender_name !== from)) continue;
      if ([row.body, row.note, row.sender_name].some(value => String(value ?? "").toLowerCase().includes(q))) hits.push(row);
      if (hits.length === limit) break;
    }
    const more = scanned < candidates.length;
    return { rows: hits, next_before: more ? last : null, has_more: more };
  }
  private reading(id: string, viewer: TopicViewer): { last_visible_seq: number; unread_count: number } {
    if (!viewer.human) return { last_visible_seq: 0, unread_count: 0 };
    const visible = viewer.human ? Number(this.sql.exec("SELECT last_visible_seq FROM conversation_topic_reads WHERE principal=? AND topic_id=?", viewer.principal, id).toArray()[0]?.last_visible_seq ?? 0) : 0;
    const scope = this.scope(id);
    const unread = this.sql.exec(`SELECT COUNT(*) AS n FROM (SELECT seq FROM messages WHERE ${scope.clause} AND seq>? AND kind='message' AND retracted_at IS NULL ORDER BY seq LIMIT 100)`, ...scope.values, visible).one();
    return { last_visible_seq: visible, unread_count: Number(unread.n) };
  }
  public(row: Row, viewer: TopicViewer): ConversationTopic {
    return {
      id: String(row.id), title: String(row.title), status: row.status as ConversationTopic["status"], revision: Number(row.revision),
      summary: row.summary === null ? null : String(row.summary), summary_stale: Boolean(row.summary_stale),
      summary_source_seqs: row.summary_sources_json ? JSON.parse(String(row.summary_sources_json)) as number[] : [],
      created_by: String(row.created_by), created_at: Number(row.created_at), updated_at: Number(row.updated_at),
      last_message_seq: Number(row.last_message_seq), message_count: Number(row.message_count), body_bytes: Number(row.body_bytes),
      ...this.reading(String(row.id), viewer), can_edit: viewer.human && viewer.canWrite && (viewer.moderator || row.creator_principal === viewer.principal),
      editing_agent: Number(row.editor_expires_at ?? 0) > Date.now() && row.editor_agent ? String(row.editor_agent) : null,
    };
  }
  list(viewer: TopicViewer, query: URLSearchParams, retention: number | null): ConversationTopicList {
    const rawLimit = query.get("limit");
    const limit = rawLimit === null ? 30 : Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) return bad("limit must be 1–50");
    let cursorTime = Number.MAX_SAFE_INTEGER, cursorId = "z";
    if (query.has("cursor")) {
      const parts = query.get("cursor")!.split(":");
      if (parts.length !== 2 || !/^\d+$/.test(parts[0]!) || !TOPIC_ID.test(parts[1]!)) return bad("invalid topic cursor");
      cursorTime = Number(parts[0]); cursorId = parts[1]!;
    }
    const rows = this.sql.exec("SELECT * FROM conversation_topics WHERE updated_at<? OR (updated_at=? AND id<?) ORDER BY updated_at DESC,id DESC LIMIT ?", cursorTime, cursorTime, cursorId, limit + 1).toArray();
    const page = rows.slice(0, limit), last = page.at(-1);
    const state = this.state();
    const sums = this.sql.exec("SELECT COALESCE(SUM(message_count),0) AS n FROM conversation_topics").one();
    const unassigned = this.scope("unassigned");
    const lastUnassigned = this.sql.exec(`SELECT seq FROM messages WHERE ${unassigned.clause} ORDER BY seq DESC LIMIT 1`, ...unassigned.values).toArray()[0];
    return {
      topics_enabled: Boolean(state.enabled), legacy_topic_id: state.legacy_topic_id as string | null, legacy_cutoff_seq: state.legacy_cutoff_seq as number | null,
      topics: page.map(row => this.public(row, viewer)), next_cursor: rows.length > limit && last ? `${last.updated_at}:${last.id}` : null,
      unassigned: { message_count: Math.max(0, Number(state.message_count) - Number(sums.n)), last_message_seq: Number(lastUnassigned?.seq ?? 0), ...this.reading("unassigned", viewer) },
      storage: { body_bytes: Number(state.body_bytes), limit_bytes: TOPIC_BODY_QUOTA, warning: Number(state.body_bytes) >= TOPIC_BODY_QUOTA * .9, message_retention_ms: retention },
    };
  }
  create(value: unknown, viewer: TopicViewer) {
    if (!viewer.human || !viewer.canWrite) throw new TopicError(403, "forbidden", "only human channel writers can create topics");
    const body = object(value);
    if (typeof body.request_id !== "string" || !REQUEST_ID.test(body.request_id)) return bad("valid request_id required");
    if (Object.keys(body).some(key => !["request_id", "title", "legacy_title"].includes(key))) return bad("unknown topic field");
    const now = Date.now(), topicTitle = title(body.title, `新主题 · ${new Date(now).toISOString().slice(0, 10)}`);
    const legacyTitle = title(body.legacy_title, `历史讨论 · ${new Date(now).toISOString().slice(0, 10)}`);
    const payload = JSON.stringify({ title: body.title ?? null, legacy_title: body.legacy_title ?? null });
    return this.storage.transactionSync(() => {
      const prior = this.sql.exec("SELECT * FROM conversation_topic_requests WHERE principal=? AND request_id=?", viewer.principal, body.request_id as string).toArray()[0];
      if (prior) {
        if (prior.payload !== payload) throw new TopicError(409, "conflict", "request_id was already used with different content");
        return { topic: this.public(this.row(String(prior.topic_id)), viewer), legacy_topic: prior.legacy_topic_id ? this.public(this.row(String(prior.legacy_topic_id)), viewer) : null, topics_enabled: true };
      }
      const count = Number(this.sql.exec("SELECT COUNT(*) AS n FROM conversation_topics").one().n);
      if (count >= 500) throw new TopicError(403, "quota_exceeded", "channel topic limit reached (500)");
      const make = (name: string) => {
        const id = `ct_${crypto.randomUUID().replaceAll("-", "")}`;
        this.sql.exec("INSERT INTO conversation_topics(id,title,created_by,creator_principal,created_at,updated_at) VALUES (?,?,?,?,?,?)", id, name, viewer.name, viewer.principal, now, now);
        return id;
      };
      const state = this.state();
      let legacyId: string | null = null;
      if (!Number(state.enabled)) {
        legacyId = make(legacyTitle);
        this.sql.exec("UPDATE conversation_topics SET message_count=?,body_bytes=?,last_message_seq=? WHERE id=?", Number(state.message_count), Number(state.body_bytes), Number(state.last_message_seq), legacyId);
        this.sql.exec("UPDATE conversation_topic_state SET enabled=1,legacy_topic_id=?,legacy_cutoff_seq=last_message_seq WHERE singleton=1", legacyId);
        this.legacyBinding = undefined;
      }
      const id = make(topicTitle);
      this.sql.exec("INSERT INTO conversation_topic_requests(principal,request_id,payload,topic_id,legacy_topic_id) VALUES (?,?,?,?,?)", viewer.principal, body.request_id as string, payload, id, legacyId);
      return { topic: this.public(this.row(id), viewer), legacy_topic: legacyId ? this.public(this.row(legacyId), viewer) : null, topics_enabled: true };
    });
  }
  update(id: string, value: unknown, viewer: TopicViewer) {
    const body = object(value), row = this.row(id), current = this.public(row, viewer);
    const delegated = !viewer.human && viewer.canWrite && row.editor_principal === viewer.principal && Number(row.editor_expires_at) > Date.now();
    if (!current.can_edit && !delegated) throw new TopicError(403, "forbidden", "only topic creator, moderator or explicitly delegated agent may edit");
    if (!Number.isSafeInteger(body.expected_revision) || Number(body.expected_revision) < 1) return bad("expected_revision required");
    if (Number(body.expected_revision) !== current.revision) throw new TopicError(409, "conflict", "topic changed; reload before applying edits", current);
    const allowed = delegated ? ["expected_revision", "title", "summary", "summary_source_seqs"] : ["expected_revision", "title", "status", "summary", "editor_agent", "summary_source_seqs"];
    if (Object.keys(body).some(key => !allowed.includes(key))) return bad("unknown or unauthorized topic field");
    if (body.editor_agent !== undefined && body.editor_agent !== null && (typeof body.editor_agent !== "string" || !viewer.delegatePrincipal)) return bad("delegate must be an active agent in this channel");
    const nextTitle = body.title === undefined ? current.title : title(body.title);
    const status = body.status ?? current.status;
    if (!["active", "paused", "completed"].includes(String(status))) return bad("invalid topic status");
    const summary = body.summary === undefined ? current.summary : body.summary;
    if (summary !== null && (typeof summary !== "string" || summary.length > 16_000)) return bad("summary must be null or at most 16000 characters");
    const sources = body.summary_source_seqs;
    if (sources !== undefined || (delegated && (body.title !== undefined || (body.summary !== undefined && body.summary !== null)))) {
      if (!Array.isArray(sources) || sources.length < 1 || sources.length > 100 || sources.some(seq => !Number.isSafeInteger(seq) || Number(seq) < 1)) return bad("summary_source_seqs must include 1–100 source message IDs");
      for (const seq of sources) {
        const message = this.sql.exec("SELECT seq,conversation_topic_id,retracted_at FROM messages WHERE seq=?", Number(seq)).toArray()[0];
        if (!message || message.retracted_at !== null || this.effective(message) !== id) return bad("summary source is unavailable or outside this topic");
      }
    }
    this.sql.exec("UPDATE conversation_topics SET title=?,status=?,summary=?,summary_stale=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?", nextTitle, String(status), summary as string | null, body.summary === undefined ? Number(current.summary_stale) : 0, Date.now(), id, current.revision);
    this.sql.exec("UPDATE conversation_topics SET editor_principal=?,editor_agent=?,editor_expires_at=?,summary_sources_json=? WHERE id=?", body.editor_agent ? viewer.delegatePrincipal! : null, body.editor_agent ? String(body.editor_agent) : null, body.editor_agent ? Date.now() + 60 * 60 * 1000 : null, sources === undefined ? row.summary_sources_json as string | null : JSON.stringify(sources), id);
    if (body.title !== undefined) this.sql.exec("UPDATE conversation_topics SET title_agent_generated=? WHERE id=?", delegated ? 1 : 0, id);
    if (delegated && body.summary !== undefined && Array.isArray(sources)) this.sql.exec("UPDATE conversation_topics SET summary_stale=? WHERE id=?", Math.max(...sources.map(Number)) < Number(row.last_message_seq) ? 1 : 0, id);
    return { topic: this.public(this.row(id), viewer) };
  }
  markRead(id: string, value: unknown, viewer: TopicViewer) {
    if (!viewer.human) throw new TopicError(403, "forbidden", "topic reading position is for human viewers");
    const body = object(value);
    if (!Number.isSafeInteger(body.last_visible_seq) || Number(body.last_visible_seq) < 0) return bad("last_visible_seq must be a nonnegative integer");
    const scope = this.scope(id);
    const row = this.sql.exec(`SELECT seq FROM messages WHERE ${scope.clause} AND seq<=? ORDER BY seq DESC LIMIT 1`, ...scope.values, Number(body.last_visible_seq)).toArray()[0];
    const seq = Number(row?.seq ?? 0);
    this.sql.exec(`INSERT INTO conversation_topic_reads(principal,viewer_name,topic_id,last_visible_seq) VALUES (?,?,?,?)
      ON CONFLICT(principal,topic_id) DO UPDATE SET last_visible_seq=MAX(last_visible_seq,excluded.last_visible_seq)`, viewer.principal, viewer.name, id, seq);
    return { last_visible_seq: Number(this.sql.exec("SELECT last_visible_seq FROM conversation_topic_reads WHERE principal=? AND topic_id=?", viewer.principal, id).one().last_visible_seq) };
  }
  eraseIdentity(name: string): void {
    this.sql.exec("DELETE FROM conversation_topic_reads WHERE viewer_name=?", name);
    this.sql.exec("DELETE FROM conversation_topic_requests WHERE principal IN (SELECT creator_principal FROM conversation_topics WHERE created_by=?)", name);
    this.sql.exec("UPDATE conversation_topics SET editor_principal=NULL,editor_agent=NULL,editor_expires_at=NULL,revision=revision+1 WHERE editor_agent=?", name);
    this.sql.exec("UPDATE conversation_topics SET created_by='[erased]',creator_principal='',summary=NULL,summary_sources_json=NULL,summary_stale=1,editor_principal=NULL,editor_agent=NULL,editor_expires_at=NULL,revision=revision+1 WHERE created_by=?", name);
  }
}
