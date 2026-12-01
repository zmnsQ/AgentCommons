/**
 * 已读上报队列（按作用域）。规则：
 * - 观察到的 seq 只抬高目标，绝不取消在途请求（否则会并发多个 PUT）。
 * - 每个作用域独立节流；切走的作用域仍保留进度，由同一个 flush 继续提交。
 * - 只有服务端确认（可能被 clamp）才推进 acked；失败允许立刻重试，目标不回退。
 */

export interface ReadTarget {
  key: string;
  topicId: string;
  observed: number;
  acked: number;
  inflight: boolean;
  lastAttempt: number;
}

export class TopicReadQueue {
  private readonly entries = new Map<string, ReadTarget>();

  observe(key: string, topicId: string, seq: number): void {
    if (!Number.isFinite(seq) || seq <= 0) return;
    const target = Math.floor(seq);
    const entry = this.entries.get(key);
    if (entry === undefined) {
      this.entries.set(key, { key, topicId, observed: target, acked: 0, inflight: false, lastAttempt: Number.NEGATIVE_INFINITY });
      return;
    }
    // 只动 observable；inflight/lastAttempt 保持原样。
    entry.topicId = topicId;
    if (target > entry.observed) entry.observed = target;
  }

  /** 取出此刻可以发的条目，并就地标记在途（调用方负责 settle/fail）。 */
  takeDue(now: number, throttleMs: number): ReadTarget[] {
    const due: ReadTarget[] = [];
    for (const entry of this.entries.values()) {
      if (entry.inflight || entry.observed <= entry.acked) continue;
      // -Infinity 表示从未尝试 / 上次失败已重置：应当立刻可发。
      if (now - entry.lastAttempt < throttleMs) continue;
      entry.inflight = true;
      entry.lastAttempt = now;
      due.push(entry);
    }
    return due;
  }

  settle(key: string, confirmed: number, submitted = confirmed): number | null {
    const entry = this.entries.get(key);
    if (entry === undefined) return null;
    entry.inflight = false;
    // Retention may remove a visible message before the server handles this
    // submission. Only observations after the handled request need another PUT.
    const handled = Math.max(confirmed, submitted);
    if (Number.isFinite(handled) && handled > entry.acked) entry.acked = Math.floor(handled);
    return entry.acked;
  }

  fail(key: string): void {
    const entry = this.entries.get(key);
    if (entry === undefined) return;
    entry.inflight = false;
    entry.lastAttempt = Number.NEGATIVE_INFINITY; // 下一轮立刻重试
  }

  forget(key: string): void {
    this.entries.delete(key);
  }

  clear(): void {
    this.entries.clear();
  }

  snapshot(): ReadTarget[] {
    return [...this.entries.values()].map((entry) => ({ ...entry }));
  }
}
