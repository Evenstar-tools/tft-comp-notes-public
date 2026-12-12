"use client";

import { useEffect, useState } from "react";
import { contentHistoryTime, serializeContentFields, type ContentHistory, type ContentRevisionKind } from "@/domain/content-history";
import { request } from "./api";
import "./owner-page-editor.css";
import "./content-history.css";

const kindLabels: Record<ContentRevisionKind, string> = { draft: "草稿", publish: "发布", restore: "恢复", baseline: "变更前公开版" };
const relativeTime = new Intl.RelativeTimeFormat("zh-CN", { numeric: "auto" });

function since(at: number) {
  const minutes = Math.max(0, Math.floor((Date.now() - at) / 60_000));
  if (minutes === 0) return "刚刚";
  if (minutes < 60) return relativeTime.format(-minutes, "minute");
  if (minutes < 1440) return relativeTime.format(-Math.floor(minutes / 60), "hour");
  return relativeTime.format(-Math.floor(minutes / 1440), "day");
}

function addedItems(before: unknown[], after: unknown[]) {
  const remaining = before.map(serializeContentFields);
  return after.filter(value => {
    const index = remaining.indexOf(serializeContentFields(value));
    if (index === -1) return true;
    remaining.splice(index, 1);
    return false;
  });
}

export function ContentHistoryPanel<T extends object>({ url, version, fields, label, format, onRestore, blocked, busy, initiallyOpen }: {
  url: string;
  version: number | string;
  fields: T;
  label: (name: string) => string;
  format: (name: string, value: unknown, fields: T) => string;
  onRestore?: (id: string) => Promise<void>;
  blocked?: string;
  busy?: boolean;
  initiallyOpen?: boolean;
}) {
  const [open, setOpen] = useState(!!initiallyOpen);
  const [history, setHistory] = useState<ContentHistory<T>>();
  const [selected, select] = useState("");
  const [loadError, setLoadError] = useState("");
  const [restoreError, setRestoreError] = useState("");
  const [retry, setRetry] = useState(0);
  const [publishedOnly, setPublishedOnly] = useState(false);
  const [cursor, setCursor] = useState("");
  const [loading, setLoading] = useState(false);
  const query = url + (publishedOnly ? "&kind=publish" : "");
  useEffect(() => {
    setCursor("");
    select("");
    setHistory(undefined);
  }, [query, version]);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    request<ContentHistory<T>>(query + (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""),
      { signal: controller.signal, cache: "no-store" })
      .then(result => {
        if (controller.signal.aborted) return;
        setHistory(previous => cursor && previous
          ? { ...result, entries: [...previous.entries, ...result.entries] } : result);
        setLoadError("");
      })
      .catch(error => { if (!controller.signal.aborted) setLoadError(error.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [query, version, retry, cursor]);

  const current = history?.current;
  const entry = history?.entries.find(item => item.id === selected);
  const before = entry?.fields as Record<string, unknown> | undefined;
  const after = fields as Record<string, unknown>;
  const changed = before && [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter(name => serializeContentFields(before[name]) !== serializeContentFields(after[name]));
  const edited = current?.lastEditedBy && current.lastEditedAt !== null && <>
    上次修改：{current.lastEditedBy} · <time dateTime={new Date(current.lastEditedAt).toISOString()} title={contentHistoryTime(current.lastEditedAt)}>{since(current.lastEditedAt)}</time>
  </>;
  const published = current?.lastPublishedBy && current.lastPublishedAt !== null && <>
    上次发布：{current.lastPublishedBy} · <time dateTime={new Date(current.lastPublishedAt).toISOString()}>{contentHistoryTime(current.lastPublishedAt)}</time>
  </>;

  const comparison = entry && before && changed && <>
    <p className="content-history-caption">和当前草稿比，改了这些</p>
    {changed.length ? <dl className="content-history-diff">{changed.map(name => {
      const oldValue = before[name], newValue = after[name];
      const oldItems = Array.isArray(oldValue) ? oldValue : [];
      const newItems = Array.isArray(newValue) ? newValue : [];
      const removed = addedItems(newItems, oldItems);
      const added = addedItems(oldItems, newItems);
      return <div key={name}><dt>{label(name)}</dt><dd>
        {removed.length || added.length ? <>
          {!!removed.length && <><strong>这个版本有、当前草稿没有</strong><ul className="old">{removed.map((item, index) =>
            <li key={index}>{format(name, [item], entry.fields)}</li>)}</ul></>}
          {!!added.length && <><strong>当前草稿新加的</strong><ul className="new">{added.map((item, index) =>
            <li key={index}>{format(name, [item], fields)}</li>)}</ul></>}
        </> : <>
          <div className="old"><small>这个版本</small><div>{format(name, oldValue, entry.fields)}</div></div>
          <div className="new"><small>当前草稿</small><div>{format(name, newValue, fields)}</div></div>
        </>}
      </dd></div>;
    })}</dl> : <p>内容相同。</p>}
    {onRestore && <div className="content-history-restore">
      {blocked && <small>{blocked}</small>}
      <button type="button" disabled={busy || !!blocked} onClick={async () => {
        setRestoreError("");
        try {
          await onRestore(entry.id);
          select("");
        } catch (error) {
          setRestoreError(error instanceof Error ? error.message : "恢复失败");
        }
      }} className="owner-page-primary">恢复为草稿</button>
    </div>}
    {restoreError && <p role="alert">{restoreError}</p>}
  </>;

  return <section aria-label="编辑历史" className="content-history">
    <div className="content-history-head">
      {(edited || published) && <small>{edited}{edited && published && "；"}{published}</small>}
      {!initiallyOpen && <button type="button" className="content-history-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "收起历史" : "历史"}</button>}
    </div>
    {open && <>
      <label><input type="checkbox" checked={publishedOnly} onChange={event => setPublishedOnly(event.target.checked)} /> 只看发布</label>
      {loadError ? <p role="alert">{loadError} <button type="button" onClick={() => { setLoadError(""); setRetry(value => value + 1); }}>重试</button></p>
        : !history ? <p role="status">正在读取历史…</p>
        : !history.entries.length ? <p>还没有历史记录。</p>
        : <ul className="content-history-list">{history.entries.map(item => <li key={item.id}>
          <button type="button" aria-pressed={selected === item.id} disabled={busy} onClick={() => { select(selected === item.id ? "" : item.id); setRestoreError(""); }}>
            <time dateTime={new Date(item.at).toISOString()}>{contentHistoryTime(item.at)}</time>
            <b>{item.authorName}</b>
            <span data-kind={item.kind}>{kindLabels[item.kind]}</span>
          </button>
          {selected === item.id && comparison}
        </li>)}</ul>}
      {history?.nextCursor && !loadError && <button type="button" className="content-history-toggle" disabled={loading}
        onClick={() => setCursor(history.nextCursor!)}>{loading ? "读取中…" : "加载更早记录"}</button>}
    </>}
  </section>;
}
