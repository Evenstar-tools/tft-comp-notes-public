// A path passed from the reader must never choose the destination origin.
export function visitorReturn(search:string,guest:string,fallback:string){
  const raw=new URLSearchParams(search).get("back");
  if(raw?.startsWith("/")&&!raw.startsWith("//")&&!/[\\\x00-\x1f]/.test(raw)){
    const url=new URL(raw,guest);
    if(url.origin===guest&&(url.pathname==="/"||/^\/guides\/[\w-]+\/?$/.test(url.pathname)))return url.href;
  }
  return new URL(fallback,guest).href;
}
