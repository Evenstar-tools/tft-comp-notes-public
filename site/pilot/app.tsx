import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Check, ExternalLink, History, Link2, LogOut, Move, Save, Send, Undo2 } from "lucide-react";
import { Board } from "@/components/Board";
import { BrandMark } from "@/components/Glyphs";
import { season, unitLabel, unitMap } from "@/data";
import { movePiece } from "@/domain/team";
import { boardInstruments, moveBoardInstrument } from "@/domain/board-instruments";
import { applyBoardLayout, boardLayout, sameBoardLayout, type BoardLayout } from "@/domain/published-board-layout";
import { changesPath, pilot, pilotLink, projectChange, scope } from "@/domain/position-pilot";
import type { Team } from "@/domain/types";

type Version = { version: number; created?: number; layout: BoardLayout; conflict?: boolean };
type Snapshot = {
  board: { title: string; team: Team; baseline: string; base: BoardLayout };
  guest: string; revision: number; csrf: string; current: Version; draft: Version | null; versions: Version[]; writable: boolean;
};
type Job = { action: "draft" | "publish" | "resolve" | "restore"; operation: string; baseline: string;
  revision: number; scope: string; layout?: BoardLayout; target?: number };
const label = (v: number) => v ? "第 " + v + " 版" : "部署底稿";
const time = (ts?: number) => ts ? new Date(ts).toLocaleString("zh-CN", { hour12: false }) : "";
const cell = (n: number) => ["A","B","C","D"][Math.floor(n / 7)] + (n % 7 + 1);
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

function differences(a: BoardLayout, b: BoardLayout) {
  return a.pieces.flatMap(p => {
    const next = b.pieces.find(x => x.instanceId === p.instanceId && x.unitId === p.unitId);
    if (next?.position === p.position) return [];
    const unit = unitMap.get(p.unitId);
    return [(unit ? unitLabel(unit).base : p.unitId) + "  " + cell(p.position) + " → " + (next ? cell(next.position) : "棋子已变更")];
  });
}

function App() {
  const [state, setState] = useState<Snapshot>();
  const [layout, setLayout] = useState<BoardLayout>();
  const [selected, select] = useState<string | null>(null);
  const [undo, setUndo] = useState<BoardLayout[]>([]);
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
    setState(s);
    setLogin(false);
    setHistory(undefined);
    setVerify(undefined);
    setConflict(keep || !!s.current.conflict || !!s.draft?.conflict);
    if (keep) { setEditing(true); return; }
    setLayout(s.draft?.layout ?? s.current.layout);
    setEditing(!!s.draft);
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
  const dirty = !!(layout && previous && !sameBoardLayout(layout, previous));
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
      const actual = change && projectChange(change, s.board.team);
      if (!r.ok || !actual || change.version < expected.version) throw Error();
      if (change.version > expected.version) {
        const next = await api("state");
        load(next);
        setVerify(undefined);
        setHint("已有更新的发布，已载入最新版本。");
        return;
      }
      if (!sameBoardLayout(actual, expected.layout)) throw Error();
      setVerify(undefined);
      setHint("已生效 · 游客站位已核对");
    } catch { setHint("已保存，待核对。无需重复发布。"); }
  }
  function submit(action: Job["action"], again?: Job) {
    if (!state || !layout) return;
    const job = again ?? { action, revision: state.revision, scope, baseline: state.board.baseline,
      operation: crypto.randomUUID(), ...(action === "restore" ? { target: history?.version } : { layout }) };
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
        if (action === "draft") { setHint(result.unchanged ? "站位未变" : "草稿已保存"); return; }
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
      <p>站位试用仅修改测试副本，正式站保持原样。</p>
      <label>本次试用口令<input type="password" name="code" required autoComplete="current-password" /></label>
      {error && <p className="issue" role="alert">{error}</p>}
      <button className="btn primary" disabled={busy}>登录管理站</button>
    </form>
  </main>;
  if (!state || !layout) return <p role="status">正在读取棋盘…</p>;
  const { board, current, draft } = state;
  const base: Version = { version: 0, layout: board.base };
  const shown = history?.layout ?? layout;
  const team = applyBoardLayout(board.team, shown);
  const changes = differences(current.layout, shown);
  const canEdit = state.writable && editing && !busy && !history && !conflict && !retry;
  const canPublish = state.writable && !busy && !conflict && !retry;
  const record = (next: Team) => {
    if (!canEdit) return;
    const value = boardLayout(next);
    if (!sameBoardLayout(value, layout)) {
      setUndo(old => [...old.slice(-29), layout]);
      setLayout(value); setHint(""); setError(""); setVerify(undefined);
    }
    select(null);
  };
  const move = (id: string, n: number) => {
    if (!Object.values(team.instrumentPositions ?? {}).includes(n)) record({ ...team, pieces: movePiece(team.pieces, id, n) });
  };
  const frozen = busy || !!retry;
  const unsaved = dirty || !!retry;
  return <div className="pilot">
    <header className="pilot-head"><div>
      <BrandMark size={34} /><strong>云顶笔记</strong><span>站位管理</span>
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
        <nav><a href={state.guest + source} target="_blank" rel="noreferrer">游客预览 <ExternalLink /></a>
          <a href={"https://tftnotes.com" + pilot.href + "&rum_ignore=1"} target="_blank" rel="noreferrer">查看正式页 <ExternalLink /></a></nav>
      </div>
      <div className="pilot-grid">
        <section className="workspace">
          <div className="tools"><h2>{history ? label(history.version) + " · 预览" : dirty ? "未保存" : draft ? "未发布草稿" : "试点公开版"}</h2>
            {history ? <button onClick={() => setHistory(undefined)}>返回编辑</button>
              : editing ? <button disabled={!undo.length || !canEdit} onClick={() => {
                setLayout(undo.at(-1)); setUndo(undo.slice(0, -1)); select(null);
              }}><Undo2/>撤销</button> :
                <button disabled={frozen || !state.writable} onClick={() => {setEditing(true); setHint("");}}><Move />改站位</button>}
          </div>
          <div className="read-board">
            <Board pieces={team.pieces} instrumentPositions={team.instrumentPositions} readOnly={!canEdit}
              selectedId={selected} targeting={selected ? "move" : null} verifyReadback
              onCell={(n, piece) => {
                if (!canEdit) return;
                if (selected && selected !== piece?.instanceId) move(selected, n);
                else select(piece && !selected ? piece.instanceId : null);
              }} onMove={move}
              onMoveInstrument={boardInstruments(team.pieces, season, team.instrumentPositions).size ?
                (id, n) => record(moveBoardInstrument(team, season, id, n)) : undefined}
              onSelectInstrument={() => select(null)} />
          </div>
          <p className="help">{!state.writable ? "当前仅可查看" : history ? "确认恢复会新增一条发布记录，替换现有草稿。" :
            editing ? "拖动或点选棋子换位。A 至 D 从前排到后排。" : "仅在测试站生效，正式站的阵容、装备与战绩不会改变。"}</p>
          {!!changes.length && <div className="deltas">{changes.map(x => <span key={x}>{x}</span>)}</div>}
          {conflict && <div role="alert" className="conflict">
            <strong>请核对两个版本</strong><p>棋盘上保留了你的操作。{draft && " 另一设备有草稿。"}</p>
            <p>最新保存版 → 你的站位</p>
            <p>{differences(previous!, layout).join("、") || "位置一致"}</p>
            <button className="btn secondary" disabled={frozen} onClick={() => {
              setLayout(previous); setEditing(true); setConflict(false); setError(""); setUndo([]);
              if (current.conflict || draft?.conflict) setLayout(board.base);
            }}>{current.conflict || draft?.conflict ? "采用新底稿" : "载入最新保存版"}</button>
            <button className="btn secondary" disabled={frozen} onClick={() => {
              setConflict(false); setEditing(true); setError("");
            }}>保留我的站位</button>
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
              : editing && !conflict && <>
                <button className="btn secondary" disabled={!canPublish || !dirty || current.conflict} onClick={() => submit("draft")}><Save />保存草稿</button>
                <button className="btn primary" disabled={!canPublish || !changes.length && !draft && !current.conflict}
                  onClick={() => submit(current.conflict ? "resolve" : "publish")}><Send/>保存并发布</button>
              </>}
          </div>
        </section>
        <aside>
          <h2><History />发布历史</h2>
          {draft && <p>草稿保存于 {time(draft.created)}</p>}
          {[...state.versions, base].map(v => <button key={v.version} disabled={frozen || conflict}
            className={history?.version === v.version ? "viewing" : ""} onClick={() => { setHistory(v); select(null); setHint(""); }}>
            <span>{label(v.version)} {v.version === current.version && <em>生效中</em>}</span>
            <small>{v.conflict ? "底稿已变更，需核对" : time(v.created) || "爵士金克丝 · 初始站位"}</small>
          </button>)}
        </aside>
      </div>
    </main>
  </div>;
}
createRoot(document.getElementById("root")!).render(<App />);
