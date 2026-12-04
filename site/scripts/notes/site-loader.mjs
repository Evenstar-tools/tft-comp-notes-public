// 让 Node 直接加载网站源码（@/ 别名、无扩展名导入、TSX、CSS、JSON），供 notes 命令行复用网站口径。
import { readFileSync, statSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

export const siteRoot = new URL("../../", import.meta.url);
const candidates = ["", ".ts", ".tsx", ".mjs", "/index.ts", "/index.tsx"];
// 界面层源码可能用到 Node 原生去类型不支持的语法（如构造参数属性），交给 TypeScript 转译。
const interfaceSource = /\/(components|hooks|app)\/[^?#]*\.tsx?$/;

function isFile(url) {
  try { return statSync(fileURLToPath(url)).isFile(); } catch { return false; }
}

function localTarget(specifier, parentURL) {
  if (specifier.startsWith("@/")) return new URL(specifier.slice(2), siteRoot);
  if ((specifier.startsWith("./") || specifier.startsWith("../")) && parentURL?.startsWith(siteRoot.href)) return new URL(specifier, parentURL);
  return null;
}

function formatOf(url) {
  if (url.endsWith(".json")) return "json";
  if (interfaceSource.test(url)) return "module";
  if (url.endsWith(".ts")) return "module-typescript";
  return undefined;
}

// 浏览器路由只在 Next 页面里存在；命令行只读渲染时给一个不会跳转的空路由。
const packageStubs = new Map([["next/navigation", `
const router = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
export const useRouter = () => router;
export const usePathname = () => "/";
export const useSearchParams = () => new URLSearchParams();
export const useParams = () => ({});
export function notFound() { throw new Error("notFound"); }
export function redirect() { throw new Error("redirect"); }
export function permanentRedirect() { throw new Error("redirect"); }
`]]);

const stubs = new Map();
/** 用替身源码顶替某个站内模块（仅用于只读截取组件入参，不改口径）。 */
export function stubSiteModule(relativePath, source) {
  stubs.set(new URL(relativePath, siteRoot).href, source);
}

let hooks;
export function installSiteLoader() {
  hooks ??= registerHooks({
    resolve(specifier, context, next) {
      if (packageStubs.has(specifier) && context.parentURL?.startsWith(siteRoot.href)) {
        return { url: "data:text/javascript," + encodeURIComponent(packageStubs.get(specifier)), format: "module", shortCircuit: true };
      }
      const base = localTarget(specifier, context.parentURL);
      const found = base && candidates.map(suffix => new URL(base.href + suffix)).find(isFile);
      if (found) {
        const importAttributes = found.href.endsWith(".json") ? { ...context.importAttributes, type: "json" } : context.importAttributes;
        return { url: found.href, format: formatOf(found.href), importAttributes, shortCircuit: true };
      }
      try {
        return next(specifier, context);
      } catch (error) {
        // next/dynamic 等包子路径在 Next 打包器之外需要显式的 .js 扩展名。
        if (error?.code !== "ERR_MODULE_NOT_FOUND" || !/^next\/[a-z-]+$/.test(specifier)) throw error;
        return next(specifier + ".js", context);
      }
    },
    load(url, context, next) {
      if (stubs.has(url)) return { format: "module", source: stubs.get(url), shortCircuit: true };
      if (url.startsWith(siteRoot.href) && url.endsWith(".css")) return { format: "module", source: "export default {};", shortCircuit: true };
      if (url.startsWith(siteRoot.href) && interfaceSource.test(url)) {
        const fileName = fileURLToPath(url);
        const { outputText } = ts.transpileModule(readFileSync(fileName, "utf8"), { fileName, compilerOptions: {
          module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
        } });
        return { format: "module", source: outputText, shortCircuit: true };
      }
      return next(url, url.endsWith(".json") ? { ...context, importAttributes: { type: "json" } } : context);
    },
  });
  return hooks;
}
