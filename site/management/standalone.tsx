// Public React components are also rendered by the authenticated, standalone manager.
// No Next app router, client prefetch or cross-site credentials are needed there.
import { lazy, Suspense, type ComponentType } from "react";
export default function dynamic(load:()=>Promise<any>, options?:{loading?:ComponentType}) {
  const Component = lazy(async () => {const m=await load();return {default:m.default??m}});
  const Fallback = options?.loading;
  return function Deferred(props:object) {
    return <Suspense fallback={Fallback?<Fallback/>:null}><Component {...props}/></Suspense>;
  };
}
export const useRouter=()=>({refresh:()=>location.reload(),push:(path:string)=>location.assign(path),replace:(path:string)=>location.replace(path)});
export const usePathname=()=>location.pathname;
export const useSearchParams=()=>new URLSearchParams(location.search);
