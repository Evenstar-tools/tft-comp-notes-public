import { execFileSync } from "node:child_process"
import {
  copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync,
  readFileSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync,
} from "node:fs"
import { homedir } from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { isDeepStrictEqual } from "node:util"

// Next prefixes its webpack client entries with "./". On different Windows
// drives path.relative returns an absolute path, producing e.g. "./D:/...".
export function canUseRelativeEntry(site, entry) {
  const root = value => path.win32.parse(path.win32.resolve(value)).root.toLowerCase()
  return root(site) === root(entry)
}

const manifests = ["package.json", "package-lock.json", ".npmrc"]
const entries = ["next/dist/client/next.js", "next/dist/client/app-next.js", ".bin/next.cmd"]

function usable(site, source) {
  return entries.every(file => {
    const entry = path.join(source, "node_modules", file)
    return existsSync(entry) && canUseRelativeEntry(site, realpathSync.native(entry))
  })
}

function inputs(source) {
  const read = name => readFileSync(path.join(source, name), "utf8").replaceAll("\r\n", "\n")
  const pkg = JSON.parse(read("package.json"))
  delete pkg.scripts // ci --ignore-scripts; a new task command doesn't change the install
  return [pkg, read("package-lock.json"), read(".npmrc")]
}

function matches(site, source) {
  return usable(site, source) && manifests.every(file => existsSync(path.join(source, file)))
    && isDeepStrictEqual(inputs(site), inputs(source))
}

function install(site, cache) {
  // npm ci empties node_modules. Always run it in a new directory, never
  // through the checkout's junction or in an existing shared installation.
  const stage = mkdtempSync(path.join(cache, "install-"))
  try {
    for (const file of manifests) copyFileSync(path.join(site, file), path.join(stage, file))
    const npm = process.env.npm_execpath || path.join(path.dirname(process.execPath), "node_modules/npm/bin/npm-cli.js")
    execFileSync(process.execPath, [npm, "ci", "--ignore-scripts", "--prefer-offline"], {
      cwd: stage, stdio: "inherit",
    })
    if (!matches(site, stage)) throw new Error("新安装的 Next.js 入口不可用，保留原依赖。")
    const ready = path.join(cache, path.basename(stage).replace("install-", "ready-"))
    renameSync(stage, ready)
    return ready
  } catch (error) {
    rmSync(stage, { recursive: true, force: true })
    throw error
  }
}

export function prepareWorktree(site, cache, worktrees) {
  const modules = path.join(site, "node_modules")
  const existing = lstatSync(modules, { throwIfNoEntry: false })
  if (existing && !existing.isSymbolicLink()) {
    if (usable(site, site)) return modules
    throw new Error("本地 node_modules 不完整或 Next.js 跨盘，请检查独立安装。")
  }
  mkdirSync(cache, { recursive: true })
  cache = realpathSync.native(cache)
  if (!canUseRelativeEntry(site, cache)) throw new Error("请用同盘目录设置 TFT_WORKTREE_CACHE。")
  const sources = readdirSync(cache).filter(name => name.startsWith("ready-")).map(name => path.join(cache, name))
  if (existing) {
    const target = realpathSync.native(modules)
    const known = [...sources, ...worktrees.map(root => path.join(root, "site"))]
      .find(source => !path.relative(path.join(source, "node_modules"), target))
    if (!known) throw new Error("node_modules 指向未知目录，已保留原链接。")
    if (matches(site, known)) return target
  }
  const source = sources.find(dir => matches(site, dir)) ?? install(site, cache)
  const target = path.join(source, "node_modules")
  if (existing) unlinkSync(modules) // unlink only the junction, never the shared files
  symlinkSync(target, modules, "junction")
  return target
}

function main() {
  const site = realpathSync.native(process.cwd())
  if (process.platform !== "win32" || !lstatSync(path.join(site, "../.git"), { throwIfNoEntry: false })?.isFile()) {
    if (process.argv.includes("--if-worktree")) return
    throw new Error("仅用于 Windows Git 附加工作树的 site 目录。")
  }
  const roots = execFileSync("git", ["worktree", "list", "--porcelain", "-z"], { encoding: "utf8" })
    .split("\0").filter(line => line.startsWith("worktree ")).map(line => line.slice("worktree ".length))
  if (!roots.slice(1).some(root => !path.relative(path.join(root, "site"), site))) {
    throw new Error("仅用于 Windows Git 附加工作树的 site 目录。")
  }
  const local = process.env.LOCALAPPDATA || homedir()
  const base = canUseRelativeEntry(site, local) ? path.join(local, "TftNotes", "deps") : path.join(site, "../.worktree-deps")
  const cache = path.join(process.env.TFT_WORKTREE_CACHE || base, `${process.arch}-${process.versions.modules}`)
  console.log("工作树依赖", prepareWorktree(site, cache, roots))
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main()
