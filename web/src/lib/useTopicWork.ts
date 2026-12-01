import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Attachment } from "@agentparty/shared";
import {
  emptyTopicWorkState,
  failUpload,
  pendingUploadsInScope,
  readTopicWork,
  setDraftAttachments,
  setDraftBody,
  setDraftReplyTo,
  setScopeScroll,
  settleUpload,
  startUpload,
  topicDraft,
  topicWorkStorageKey,
  writeTopicWork,
  type TopicWorkOwner,
  type TopicWorkState,
  type TopicUpload,
} from "./conversationTopics";

type Updater<T> = T | ((previous: T) => T);

function resolve<T>(updater: Updater<T>, previous: T): T {
  return typeof updater === "function" ? (updater as (value: T) => T)(previous) : updater;
}

// 按主题隔离的草稿/附件/上传。键是 scopeKey（all / unassigned / topic:<id>），
// 所以切换主题既不丢当前输入，也不会把 A 的草稿带进 B。
export function useTopicWork(owner: TopicWorkOwner, scopeKey: string) {
  // owner 每次 render 都是新对象字面量：必须化成稳定 key，否则 400ms 落盘计时永远被重置，
  // 而且换账号/服务器时不会重新加载，会串草稿。
  const ownerKey = topicWorkStorageKey(owner);
  const ownerRef = useRef(owner);
  const ownerKeyRef = useRef(ownerKey);
  const [work, setWork] = useState<TopicWorkState>(() => {
    try {
      return readTopicWork(localStorage, ownerRef.current);
    } catch {
      return emptyTopicWorkState();
    }
  });

  useEffect(() => {
    if (ownerKeyRef.current === ownerKey) return;
    ownerKeyRef.current = ownerKey;
    ownerRef.current = owner;
    try {
      setWork(readTopicWork(localStorage, owner));
    } catch {
      setWork(emptyTopicWorkState());
    }
  }, [ownerKey, owner]);

  // 落盘节流：输入每个字符都写 localStorage 太吵，400ms 合并一次。
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        writeTopicWork(localStorage, ownerRef.current, work);
      } catch {
        // 隐私模式：内存态继续可用。
      }
    }, 400);
    return () => window.clearTimeout(timer);
  }, [work, ownerKey]);

  const draft = useMemo(() => topicDraft(work, scopeKey), [work, scopeKey]);
  const uploads = useMemo(() => pendingUploadsInScope(work, scopeKey), [work, scopeKey]);

  const setDraft = useCallback((next: Updater<string>) => {
    setWork((current) => setDraftBody(current, scopeKey, resolve(next, topicDraft(current, scopeKey).body)));
  }, [scopeKey]);

  const setReplyTo = useCallback((next: Updater<number | null>) => {
    setWork((current) => setDraftReplyTo(current, scopeKey, resolve(next, topicDraft(current, scopeKey).replyTo)));
  }, [scopeKey]);

  const setAttachments = useCallback((next: Updater<Attachment[]>) => {
    setWork((current) => setDraftAttachments(current, scopeKey, resolve(next, topicDraft(current, scopeKey).attachments)));
  }, [scopeKey]);

  const beginUpload = useCallback((upload: { id: string; filename: string; size?: number }) => {
    setWork((current) => startUpload(current, { ...upload, size: upload.size ?? 0, scopeKey }));
  }, [scopeKey]);

  const retryUpload = useCallback((id: string) => {
    setWork((current) => {
      const upload = current.uploads[id];
      if (!upload) return current;
      return { ...current, uploads: { ...current.uploads, [id]: { ...upload, status: "uploading", error: undefined } } };
    });
  }, []);

  const dropUpload = useCallback((id: string) => {
    setWork((current) => {
      if (!(id in current.uploads)) return current;
      const uploads = { ...current.uploads };
      delete uploads[id];
      return { ...current, uploads };
    });
  }, []);

  const completeUpload = useCallback((id: string, attachment: Attachment) => {
    setWork((current) => settleUpload(current, id, attachment));
  }, []);

  const fail = useCallback((id: string, error: string) => {
    setWork((current) => failUpload(current, id, error));
  }, []);

  const clearUploads = useCallback(() => {
    setWork((current) => {
      const uploads = { ...current.uploads };
      let changed = false;
      for (const [id, upload] of Object.entries(uploads)) {
        if (upload.scopeKey === scopeKey) {
          delete uploads[id];
          changed = true;
        }
      }
      return changed ? { ...current, uploads } : current;
    });
  }, [scopeKey]);

  const removeAttachment = useCallback((key: string) => {
    setWork((current) => {
      const draftNow = topicDraft(current, scopeKey);
      return setDraftAttachments(current, scopeKey, draftNow.attachments.filter((item) => item.key !== key));
    });
  }, [scopeKey]);

  /**
   * 发送成功后的清理必须回到**发出去的那个作用域**，不能清当前视图的草稿：
   * 用户在等待 ack 期间切到别的主题、而两个主题正文恰好相同时，会把 B 的草稿抹掉。
   */
  const applySentAck = useCallback((scope: string, body: string, replyTo: number | null) => {
    setWork((current) => {
      const sent = topicDraft(current, scope);
      if (sent.body !== body) return current; // 用户已经在原主题里继续输入新内容
      let next = setDraftBody(current, scope, "");
      if (sent.replyTo === replyTo) next = setDraftReplyTo(next, scope, null);
      return next;
    });
  }, []);

  const clearDraft = useCallback(() => {
    setWork((current) => setDraftAttachments(setDraftReplyTo(setDraftBody(current, scopeKey, ""), scopeKey, null), scopeKey, []));
  }, [scopeKey]);

  const setScroll = useCallback((top: number) => {
    setWork((current) => setScopeScroll(current, scopeKey, top));
  }, [scopeKey]);

  return {
    draft: draft.body,
    replyTo: draft.replyTo,
    attachments: draft.attachments,
    uploads: uploads as TopicUpload[],
    setDraft,
    setReplyTo,
    setAttachments,
    beginUpload,
    retryUpload,
    dropUpload,
    completeUpload,
    failUpload: fail,
    removeAttachment,
    applySentAck,
    clearUploads,
    clearDraft,
    setScroll,
    scrollTop: work.scroll[scopeKey] ?? 0,
  };
}
