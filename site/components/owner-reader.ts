import { useEffect } from "react";

const positionKey = "tft.owner.return";

export function enterOwnerPage(top:number) {
  const source = new URL(location.href);
  const guide = /^\/guides\/[\w-]+\/?$/.test(source.pathname);
  const dest = new URL(guide ? source.pathname : "/", "https://admin.tftnotes.com");
  if (source.pathname === "/") {
    for (const [k,v] of source.searchParams) {
      if (["sort","view","layout","q","category","rating","scope","exclude","rec","style","cost","direction","metric","limit","gear","gearUnit","peek","trend","fromItem"].includes(k))
        dest.searchParams.append(k,v);
    }
  }
  if (guide) {
    const current = document.querySelector<HTMLElement>(".guide-detail-page [data-guide-team-id]");
    const team = current?.dataset.guideTeamId || source.searchParams.get("team");
    if (team) dest.searchParams.set("team",team);
    if (current?.dataset.readerPhase==="preview") dest.searchParams.set("phase","preview");
  }
  dest.searchParams.set("ownerEdit","1");
  // Keep the original URL (including nested filters) on the reader. Never use it as a remote origin.
  if (source.pathname==="/" || guide) {
    dest.searchParams.set("back",source.pathname+source.search+source.hash);
    if (top>0) dest.searchParams.set("at",String(Math.round(top)));
    try {sessionStorage.setItem(positionKey,JSON.stringify({path:source.pathname,top}));} catch {}
  }
  location.replace(dest.href);
}

export function useOwnerReturn() {
  useEffect(()=>{
    let saved:{path:string;top:number};
    try {
      const raw=sessionStorage.getItem(positionKey);
      if (!raw) return;
      saved=JSON.parse(raw);
      sessionStorage.removeItem(positionKey);
    } catch {return}
    if(saved.path!==location.pathname || !(saved.top>0) || !Number.isFinite(saved.top))return;
    let frame=0;
    const events=["pointerdown","keydown","wheel","touchstart","pagehide","popstate"] as const;
    function stop(){
      cancelAnimationFrame(frame);observer.disconnect();
      for(const name of events)window.removeEventListener(name,stop);
    }
    const observer=new ResizeObserver(()=>{
      cancelAnimationFrame(frame);
      frame=requestAnimationFrame(()=>{
        window.scrollTo({top:saved.top,behavior:"instant"});
        if(Math.abs(scrollY-saved.top)<1)stop();
      });
    });
    observer.observe(document.body);
    for(const name of events)window.addEventListener(name,stop,{passive:true});
    return stop;
  },[]);
}
