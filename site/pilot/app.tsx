import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Check, ExternalLink, History, Link2, LogOut, Move, Save, Send, Undo2 } from "lucide-react";
import { Board } from "@/components/Board";
import { BrandMark } from "@/components/Glyphs";
import { Inspector, differences, CompareText } from "./Inspector";
import { isSheet, expandSheet, sameSheet, needsSample, mergeSheet, type Sheet, type Catalog } from "@/domain/pilot-content";
import { movePiece } from "@/domain/team";
import { boardLayout, type BoardLayout } from "@/domain/published-board-layout";
import { changesPath, pilot, pilotLink, projectChange, scope } from "@/domain/position-pilot";
import type { Team } from "@/domain/types";

type Version = { version: number; created?: number; layout: Sheet; conflict?: boolean };
type Snapshot = {
  board: { title: string; team: Team; baseline: string; base: BoardLayout; sheet: Sheet; catalog: Catalog };
  guest: string; extended?:boolean; revision: number; csrf: string; current: Version; draft: Version | null; versions: Version[]; writable: boolean;
};
type Job = { action: "draft" | "publish" | "resolve" | "restore"; operation: string; baseline: string;
  revision: number; scope: string; layout?: BoardLayout; target?: number };
const label = (v: number) => v ? "第 " + v + " 版" : "部署底稿";
const time = (ts?: number) => ts ? new Date(ts).toLocaleString("zh-CN", { hour12: false }) : "";
const message = (e: unknown) => e instanceof Error ? e.message : "暂时无法连接，请重试。";
class Failure extends Error {
  status: number;
  constructor(status: number, reason: string) { super(reason); this.status = status; }
}
async function api(path: string, data?: unknown, csrf?: string) {
  const res = await fetch("/api/" + path, { cache: "no-store", signal: AbortSignal.timeout(6500),
    ...data ? { method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf ?? "" },
      body: JSON.stringify(data) } : {} });
  const result = await res.json();
  if (!res.ok) throw new Failure(res.status, result.error);
  return result;
}

function App() {
  const [state, setState] = useState<Snapshot>();
  const [layout, setLayout] = useState<Sheet>();
  const [selected, select] = useState<string | null>(null);
  const [undo, setUndo] = useState<Sheet[]>([]);
  const [focus, setFocus] = useState("");
  const [tab,setTab] = useState<React.ComponentProps<typeof Inspector>["active"]>("装备与星级");
  const [editing, setEditing] = useState(false);
  const [history, setHistory] = useState<Version>();
  const [hint, setHint] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [login, setLogin] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [retry, setRetry] = useState<Job>();
  const [verify, setVerify] = useState<Version>();
  const [paste, setPaste] = useState(false);
  const lock = useRef(false);
  const source = pilotLink(location.pathname + location.search + location.hash) ?? pilot.href;

  function load(s: Snapshot, keep = false) {
    s.extended = isSheet(s.current.layout) || isSheet(s.draft?.layout);
    for (const v of [s.current, s.draft, ...s.versions]) {
      if (v) v.layout = expandSheet(v.layout,s.board.sheet);
    }
    setState(s);
    setLogin(false);
    setHistory(undefined);
    setVerify(undefined);
    setConflict(keep || !!s.current.conflict || !!s.draft?.conflict);
    if (keep) { setEditing(true); return; }
    setLayout(s.draft?.layout ?? s.current.layout);
    setEditing(false);
    setFocus(old=>old || s.board.sheet.pieces.find(p=>p.unitId==="jinx")?.instanceId || "");
    setUndo([]);
    select(null);
  }
  useEffect(() => {
    api("session").then(s => s.signedIn ? api("state").then(data => load(data)) : setLogin(true)).catch(e => {
      setLogin(true);
      if (e.status !== 401) setError(message(e));
    }).finally(() => setBusy(false));
  }, []);
  const previous = state?.draft?.layout ?? state?.current.layout;
  const dirty = !!(layout && previous && !sameSheet(layout, previous));
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (dirty || retry) { e.preventDefault(); e.returnValue = true; } };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, retry]);

  async function run(operation: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setError(""); setBusy(true);
    try { await operation(); }
    catch (e) {
      if (e instanceof Failure && e.status === 401) setLogin(true);
      setError(e instanceof Failure ? e.message : "暂时无法连接，当前修改已保留。");
    } finally { lock.current = false; setBusy(false); }
  }
  async function check(s: Snapshot, expected: Version) {
    setHint("已保存，正在核对…");
    setVerify(expected);
    try {
      const r = await fetch(s.guest + changesPath, { credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(3200) });
      const { change } = await r.json();
      const actual = change && change.scope === scope && (isSheet(change.base)
        ? mergeSheet(change.base, change.layout, s.board.sheet, s.board.catalog)
        : projectChange(change, s.board.team));
      if (!r.ok || !actual || change.version < expected.version) throw Error();
      if (change.version > expected.version) {
        const next = await api("state");
        load(next);
        setVerify(undefined);
        setHint("已有更新的发布，已载入最新版本。");
        return;
      }
      if (!sameSheet(expandSheet(actual,s.board.sheet), expected.layout)) throw Error();
      if (isSheet(change.layout)) {
        const checked = await fetch(s.guest + pilot.href, {credentials:"omit", cache:"no-store",signal:AbortSignal.timeout(5500)});
        const html = await checked.text();
        if (!checked.ok || !html.includes('data-pilot-version="' + change.version + '"') || !html.includes("data-read-board-cell=")) throw Error();
      }
      setVerify(undefined);
      setHint("已生效 · 游客版已核对");
    } catch { setHint("已保存，待核对。无需重复发布。"); }
  }
  function submit(action: Job["action"], again?: Job) {
    if (!state || !layout) return;
    const positions = boardLayout(layout);
    const simple = !state.extended && positions.pieces.every(p=>state.board.sheet.pieces.some(x=>x.instanceId===p.instanceId && x.unitId===p.unitId)) &&
      sameSheet(expandSheet(positions, state.board.sheet), layout);
    const job = again ?? { action, revision: state.revision, scope, baseline: state.board.baseline,
      operation: crypto.randomUUID(), ...(action === "restore" ? { target: history?.version } : { layout: simple ? positions : layout }) };
    void run(async () => {
      setHint("正在保存…");
      setVerify(undefined);
      setRetry(job);
      try {
        const result = await api("save", job, state.csrf);
        if (action !== "draft") setHint("已保存，正在核对…");
        const s: Snapshot = await api("state");
        setRetry(undefined);
        load(s);
        if (s.revision > result.version) { setHint("这次操作已保存，当前显示更新的版本。"); return; }
        if (action === "draft") { setHint(result.unchanged ? "内容未变" : "草稿已保存"); return; }
        await check(s, s.current);
      } catch (e) {
        setHint("");
        if (e instanceof Failure && e.status < 500 && e.status !== 401) {
          setRetry(undefined);
          if (e.status === 409) load(await api("state"), true);
        }
        throw e;
      }
    });
  }

  function undoLast() {
    const last = undo.at(-1);
    if (!last) return;
    setLayout(last);
    setUndo(undo.slice(0,-1));
    select(null);
    setError(""); setHint(""); setVerify(undefined);
  }
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      // Leave the browser's native undo history intact inside text and search fields.
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== "z" ||
          event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement ||
          !state?.writable || !undo.length || login || busy || history || conflict || retry) return;
      event.preventDefault();
      undoLast();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (login) return <main className="pilot-login">
    <form onSubmit={e => {
      e.preventDefault();
      const code = new FormData(e.currentTarget).get("code");
      void run(async () => {
        await api("login", { code });
        const s: Snapshot = await api("state");
        load(s, !!layout && (dirty || !!retry));
        if (!location.pathname.startsWith("/guides/")) window.history.replaceState(null, "", pilot.href);
      });
    }}>
      <BrandMark size={48} /><h1>云顶笔记 · 站主管理</h1>
      <p>编辑仅修改测试副本，正式站保持原样。</p>
      <label>本次试用口令<input type="password" name="code" required autoComplete="current-password" /></label>
      {error && <p className="issue" role="alert">{error}</p>}
      <button className="btn primary" disabled={busy}>登录管理站</button>
    </form>
  </main>;
  if (!state || !layout) return <p role="status">正在读取棋盘…</p>;
  const { board, current, draft } = state;
  const base: Version = { version: 0, layout: board.sheet };
  const shown = history?.layout ?? layout;
  const pending = needsSample(board.sheet, shown, board.catalog);
  const changes = differences(current.layout, shown);
  const canEdit = state.writable && !busy && !history && !conflict && !retry;
  const canPublish = state.writable && !busy && !conflict && !retry;
  const record = (value: Sheet) => {
    if (!canEdit || sameSheet(layout,value)) return;
    setUndo(old => [...old.slice(-39),layout]);setLayout(value);
    setHint("");setError("");setVerify(undefined);select(null);
  };
  const move = (id:string,n:number) => {
    if (!canEdit) return;
    setFocus(id);
    record({...layout,pieces:movePiece(layout.pieces,id,n)});
  };
  const choose = (id:string) => { setFocus(id);select(null);setEditing(false); };
  const frozen = busy || !!retry;
  const unsaved = dirty || !!retry;
  return <div className="pilot">
    <header className="pilot-head"><div>
      <BrandMark size={34} /><strong>云顶笔记</strong><span>攻略管理</span>
      <button disabled={frozen} onClick={() => setPaste(!paste)}><Link2 />粘贴链接</button>
      <button disabled={busy} onClick={() => {
        if (unsaved && !confirm("当前修改尚未保存，仍要退出吗？")) return;
        void run(async () => { await api("logout", {}, state.csrf); location.replace("/"); });
      }}><LogOut />退出</button>
    </div></header>
    <main>
      {paste && <form className="paste" onSubmit={e => {
        e.preventDefault();
        const url = pilotLink(String(new FormData(e.currentTarget).get("href")).trim());
        if (!url) { setError("请粘贴本站爵士金克丝八级盘的链接。"); return; }
        window.history.replaceState(null, "", url); setPaste(false); setError("");
      }}><input type="text" name="href" aria-label="攻略地址" placeholder="粘贴 tftnotes.com 的八级盘链接" required />
        <button className="btn secondary">打开</button></form>}
      <div className="pilot-title">
        <div><p>云顶之弈 · S19 正式服 <b>测试副本</b></p>
        <h1>{board.title}<span>{board.team.name}</span></h1></div>
        <nav><a href={state.guest + source} target="_blank" rel="noreferrer">查看已发布版 <ExternalLink /></a>
          <a href={"https://tftnotes.com" + pilot.href + "&rum_ignore=1"} target="_blank" rel="noreferrer">查看正式页 <ExternalLink /></a></nav>
      </div>
      <div className="pilot-grid">
        <section className="workspace">
          <div className="tools"><h2>{history ? label(history.version) + " · 预览" : dirty ? "未保存" : draft ? "未发布草稿" : "试点公开版"}</h2>
            {history ? <button onClick={() => {setHistory(undefined);setTab("装备与星级")}}>返回编辑</button> :
              <div className="board-tools"><button aria-pressed={editing} disabled={!canEdit} onClick={()=>{setEditing(!editing);select(null)}}><Move/>{editing?"结束换位":"改站位"}</button>
              <button title="撤销上一步 (Ctrl+Z)" disabled={!undo.length || !canEdit} onClick={undoLast}><Undo2/>撤销</button></div>}
          </div>
          <div className="read-board">
            <Board pieces={shown.pieces} readOnly={!canEdit} selectedId={editing ? selected : focus} targeting={editing && selected ? "move" : null} verifyReadback
              onCell={(n,piece)=>{
                if (!canEdit) return;
                if (editing && selected && selected!==piece?.instanceId) move(selected,n);
                else if (piece) {
                  setFocus(piece.instanceId);
                  if (editing) select(selected?null:piece.instanceId);
                  else if(tab==="历史"||tab==="攻略文案") setTab("装备与星级");
                } else if (!editing && selected) move(selected,n);
              }} onMove={move}/>
          </div>
          <p className="help">{!state.writable ? "当前仅可查看" : history ? "确认恢复会新增一条发布记录，替换现有草稿。" :
            editing ? "点选棋子，再点目标格移动或交换。A 至 D 从前排到后排。" : "点英雄改装备或星级，拖动棋子换位。"}</p>
          {!!changes.length && <div className="deltas">{changes.map(x => <span key={x}>{x}</span>)}</div>}
          {pending && <p className="pending">战绩待更新 · 名单或必备条件已变化，暂停展示旧样本。</p>}
          {conflict && <div role="alert" className="conflict">
            <strong>请核对两个版本</strong><p>棋盘上保留了你的操作。{draft && " 另一设备有草稿。"}</p>
            <p>最新保存版 → 你的修改</p>
            <p>{differences(previous!, layout).join("、") || "内容一致"}</p>
            <CompareText from={previous!} to={layout} />
            <button className="btn secondary" disabled={frozen} onClick={() => {
              setLayout(previous); setEditing(true); setConflict(false); setError(""); setUndo([]);
              if (current.conflict || draft?.conflict) setLayout(board.sheet);
            }}>{current.conflict || draft?.conflict ? "采用新底稿" : "载入最新保存版"}</button>
            <button className="btn secondary" disabled={frozen} onClick={() => {
              setConflict(false); setEditing(true); setError("");
            }}>保留我的修改</button>
          </div>}
          <div aria-live="polite">
            {hint && <p className="result" role="status"><Check />{hint}</p>}
            {error && <p className="issue" role="alert">{error}</p>}
          </div>
          <div className="actions">
            {retry && !busy ? <button className="btn primary" onClick={() => submit(retry.action, retry)}>重试上次操作</button>
              : verify ? <button disabled={busy} className="btn primary" onClick={() => void run(() => check(state, verify))}>重新核对</button>
              : history ? <button className="btn primary" disabled={!canPublish || history.conflict || history.version === current.version}
                onClick={() => { if (confirm("恢复到" + label(history.version) + "并发布？")) submit("restore"); }}>确认恢复并发布</button>
              : !conflict && <>
                <button className="btn secondary" disabled={!canPublish || !dirty || current.conflict} onClick={() => submit("draft")}><Save />保存草稿</button>
                <button className="btn primary" disabled={!canPublish || !changes.length && !draft && !current.conflict}
                  onClick={() => submit(current.conflict ? "resolve" : "publish")}><Send/>保存并发布</button>
              </>}
          </div>
        </section>
        <Inspector key={focus} active={tab} choice={focus} sheet={shown} onSelect={choose} onChange={record} blocked={!canEdit}
          preview={!!history} onMode={next=>{setTab(next);setHistory(undefined);select(null);setEditing(false)}} history={<aside>
          <h2><History />发布历史</h2>
          {draft && <p>草稿保存于 {time(draft.created)}</p>}
          {history && <><p className="history-text">{history.layout.notes}</p>
            <CompareText from={current.layout} to={history.layout} /></>}
          {[...state.versions, base].map(v => <button key={v.version} disabled={frozen || conflict}
            className={history?.version === v.version ? "viewing" : ""} onClick={() => { setHistory(v); select(null); setHint(""); }}>
            <span>{label(v.version)} {v.version === current.version && <em>生效中</em>}</span>
            <small>{v.conflict ? "底稿已变更，需核对" : time(v.created) || "爵士金克丝 · 初始版本"}</small>
          </button>)}
        </aside>}/>
      </div>
    </main>
  </div>;
}
createRoot(document.getElementById("root")!).render(<App />);
