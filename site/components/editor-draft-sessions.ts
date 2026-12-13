import { createId } from "../domain/id.ts";
import { legacyPlayerDraftKey, readPlayerEditorDraft, readPlayerTeam, type PlayerEditorDraft } from "./player-team-storage.ts";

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
  let wasDirty = false;
  const entry = (key: string): RecentDraft | null => {
    if (!key.startsWith(prefix)) return null;
    const raw = storage.getItem(key) ?? (key === currentKey ? tab.getItem(key) : null);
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
    return drafts.sort((a, b) => b.at - a.at || Number(b.key === currentKey) - Number(a.key === currentKey));
  }
  function unchanged(draft: RecentDraft) {
    // Separate tabs can write twice within the same millisecond.
    return JSON.stringify(entry(draft.key)) === JSON.stringify(draft);
  }
  function distinctUnsaved(drafts: RecentDraft[]) {
    const seen = new Set<string>();
    return drafts.filter(draft => {
      if (!draft.dirty) return false;
      const contents = JSON.stringify([draft.team, draft.stage, draft.guideBoardSource]);
      if (seen.has(contents)) return false;
      seen.add(contents);
      return true;
    });
  }
  function save({ team, stage, guideBoardSource }: PlayerEditorDraft, dirty: boolean) {
    const key = prefix + writer + ":" + team.id;
    const value = JSON.stringify({ team, stage, guideBoardSource, at: Date.now(), dirty });
    storage.setItem(key, value);
    // Another tab can prune our shared entry when it resumes the same draft.
    // Keep just this tab's active board available for a refresh.
    tab.setItem(key, value);
    if (currentKey !== key || (dirty && !wasDirty)) {
      if (storage.getItem(key) !== value || !entry(key)) throw new Error("本机草稿核对失败");
      tab.setItem(pointer, key);
      if (currentKey !== key && currentKey !== pointer && currentKey?.startsWith(prefix)) tab.removeItem(currentKey);
      currentKey = key;
      // Keep 16 different edits before filling spare slots with saved views and reloads.
      const drafts = list();
      if (drafts.length > 16) {
        const keep = new Set(distinctUnsaved(drafts).slice(0, 16).map(draft => draft.key));
        keep.add(key);
        for (const old of drafts) {
          if (keep.size < 16) keep.add(old.key);
          if (!keep.has(old.key) && unchanged(old)) storage.removeItem(old.key);
        }
      }
    }
    wasDirty = dirty;
  }
  function resume() {
    const draft = currentKey ? entry(currentKey) : list()[0] ?? null;
    if (!draft || draft.dirty || userId) return draft;
    const latest = readPlayerTeam(draft.team.id);
    return latest && latest.revision > draft.team.revision ? { ...draft, team: latest } : draft;
  }
  function recent() {
    return distinctUnsaved(list()).filter(draft => draft.key !== currentKey);
  }
  function discard(draft: RecentDraft) {
    if (!unchanged(draft)) return false;
    storage.removeItem(draft.key);
    if (draft.key === currentKey) {
      tab.removeItem(draft.key);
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
  return { save, resume, recent, unchanged, discard, fork() { writer = createId(); } };
}
