import { createId } from "../domain/id.ts";
import { legacyPlayerDraftKey, readPlayerEditorDraft, type PlayerEditorDraft } from "./player-team-storage.ts";

export type RecentDraft = PlayerEditorDraft & { at: number; key: string; dirty: boolean };

// The tab remembers its current board. Each mounted editor has a separate writer,
// even when the browser duplicates the opener's sessionStorage.
export function editorDraftSession(userId?: string) {
  const prefix = "tft-editor-draft-v2:" + (userId ? "owner:" + encodeURIComponent(userId) : "guest") + ":";
  const pointer = prefix + "active";
  const storage = window.localStorage;
  const tab = window.sessionStorage;
  let writer = createId();
  let currentKey = tab.getItem(pointer);
  const entry = (key: string): RecentDraft | null => {
    if (!key.startsWith(prefix)) return null;
    const raw = storage.getItem(key);
    const draft = readPlayerEditorDraft(raw, !!userId);
    if (!draft || !raw) return null;
    const { at, dirty } = JSON.parse(raw);
    return Number.isFinite(at) ? { ...draft, at, key, dirty: dirty === true } : null;
  };
  function list() {
    const drafts: RecentDraft[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key?.startsWith(prefix)) {
        const draft = entry(key);
        if (draft) drafts.push(draft);
      }
    }
    return drafts.sort((a, b) => b.at - a.at);
  }
  function save({ team, stage, guideBoardSource }: PlayerEditorDraft, dirty: boolean) {
    const key = prefix + writer + ":" + team.id;
    const value = JSON.stringify({ team, stage, guideBoardSource, at: Date.now(), dirty });
    storage.setItem(key, value);
    if (currentKey !== key) {
      if (storage.getItem(key) !== value || !entry(key)) throw new Error("本机草稿核对失败");
      tab.setItem(pointer, key);
      currentKey = key;
      // Prune only after a verified write. Saved teams use a different namespace.
      for (const old of list().slice(16)) {
        if (old.key !== key && entry(old.key)?.at === old.at) storage.removeItem(old.key);
      }
    }
  }
  function resume() {
    if (currentKey) return entry(currentKey);
    return list()[0] ?? null;
  }
  function recent() {
    const seen = new Set<string>();
    return list().filter(draft => {
      const contents = JSON.stringify([draft.team, draft.stage, draft.guideBoardSource]);
      if (!draft.dirty || seen.has(contents)) return false;
      seen.add(contents);
      return draft.key !== currentKey;
    });
  }
  function discard(draft: RecentDraft) {
    if (entry(draft.key)?.at !== draft.at) return false;
    storage.removeItem(draft.key);
    if (draft.key === currentKey) {
      tab.removeItem(pointer);
      currentKey = null;
    }
    return true;
  }
  if (!userId) {
    const legacy = storage.getItem(legacyPlayerDraftKey);
    const draft = readPlayerEditorDraft(legacy);
    if (draft) {
      save(draft, true);
      if (storage.getItem(legacyPlayerDraftKey) === legacy) storage.removeItem(legacyPlayerDraftKey);
    }
  }
  return { save, resume, recent, discard, fork() { writer = createId(); } };
}
