import assert from "node:assert/strict"
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import test from "node:test"
import { canUseRelativeEntry, prepareWorktree } from "../scripts/prepare-worktree.mjs"

test("webpack can only prefix a relative Windows Next entry with ./", () => {
  assert.equal(canUseRelativeEntry("C:/work/site", "D:/site/node_modules/next/dist/client/next.js"), false)
  assert.equal(canUseRelativeEntry("C:/work/site", "c:/cache/node_modules/next/dist/client/next.js"), true)
  assert.equal(canUseRelativeEntry("//host/a/site", "//host/b/modules/next.js"), false)
})

test("changing the lock switches only the worktree junction, leaving the previous install intact", t => {
  const root = realpathSync.native(mkdtempSync(path.join(tmpdir(), "tft-worktree-")))
  const site = path.join(root, "site")
  const other = path.join(root, "other")
  t.after(() => {
    // Remove the two junctions while the cache they point to still exists.
    for (const dir of [site, other]) {
      const link = path.join(dir, "node_modules")
      if (lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) unlinkSync(link)
    }
    rmSync(root, { recursive: true, force: true })
  })
  const cache = path.join(root, "cache")
  const modules = path.join(site, "node_modules")
  const manifest = (dir, lock) => {
    mkdirSync(dir, { recursive: true })
    writeFileSync(path.join(dir, "package.json"), "{}")
    writeFileSync(path.join(dir, ".npmrc"), "audit=false")
    writeFileSync(path.join(dir, "package-lock.json"), lock)
  }
  const install = (name, lock) => {
    const dir = path.join(cache, name)
    manifest(dir, lock)
    for (const entry of ["next/dist/client/next.js", "next/dist/client/app-next.js", ".bin/next.cmd"]) {
      const file = path.join(dir, "node_modules", entry)
      mkdirSync(path.dirname(file), { recursive: true })
      writeFileSync(file, lock)
    }
    return path.join(dir, "node_modules")
  }
  const first = install("ready-first", "v1")
  install("install-unfinished", "v2")
  const second = install("ready-second", "v2")
  manifest(site, "v1")
  assert.equal(prepareWorktree(site, cache, []), first)
  manifest(site, "v2")
  assert.equal(prepareWorktree(site, cache, []), second)
  assert.equal(realpathSync.native(modules), second)
  assert.equal(prepareWorktree(site, cache, []), second)
  assert.equal(readFileSync(path.join(first, "next/dist/client/next.js"), "utf8"), "v1")

  mkdirSync(other)
  symlinkSync(first, path.join(other, "node_modules"), "junction")
  assert.throws(() => prepareWorktree(other, path.join(root, "unknown"), []), /未知目录/)
  assert.equal(realpathSync.native(path.join(other, "node_modules")), first)
})
