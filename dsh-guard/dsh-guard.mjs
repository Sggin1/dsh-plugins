/**
 * dsh-guard (2026-12-19): folder guard for model tool calls, driven by one text file (allow.txt).
 *
 * allow.txt (config `allowFile`, env DSH_ALLOW_FILE, default <DSH_HOME>/allow.txt), one entry per line, `#` comments:
 *   D:\Work                allowed folder (whole tree)
 *   !D:\Work\secrets       vault: no tool call may name it, in any mode
 * The allow file itself and <DSH_HOME>/.credentials.yaml are always vaults.
 *
 * Two modes, set in config:
 *   vaults      (global insert)       deny any file tool or shell command that names a vault path
 *   playground  (Playground preset)   also deny anything outside the allowed folders: file tools whose
 *               path is outside, shell commands whose working folder is outside or that name an absolute
 *               path, `..` escape, or profile variable ($HOME, $env:..., ~) outside the allowed folders
 *
 * Uses ctx.tools.guard: a denial is final, no approval or other plugin can turn it back into an allow.
 * Shell commands are checked by the paths they spell out; a script that opens files by itself is not
 * seen (that is what the separate Windows account is for). If allow.txt is missing or unreadable,
 * playground mode denies file and shell tools and vaults mode keeps the built-in vaults.
 */

import { readFileSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { win32 } from 'node:path'

export const name = 'dsh-guard'
export const inject = ['tools', 'workingDirectory']

const FILE_TOOLS = { read: 'file_path', write: 'file_path', edit: 'file_path', read_image: 'file_path', glob: 'path', grep: 'path' }
const SHELL_TOOLS = new Set(['pwsh', 'bash'])
const PATCH_HEADER = /^\*\*\* (?:Add File|Update File|Delete File|Move to):\s*(.+?)\s*$/gm
const ABS_PATH = /(?<![\w$])(?:[a-z]:[\\/][^\s'"`;|&<>(){},]*|\\\\[^\s'"`;|&<>(){},]+)/gi
const PROFILE_REF = /\$env:|\$home\b|\$profile\b|(?<![\w\\/])~[\\/]|%[a-z_]+%/i
const READ_TOOLS = new Set(['read', 'grep', 'glob', 'read_image'])
// DSH spills long tool output to %TEMP%\dsh-spill-*\ and tells the model to read it there.
const SPILL = /^[a-z]:\\.*\\dsh-spill-[^\\]+(\\|$)/i
export const isSpill = (p, temp = tmpdir()) => within(p, temp) && SPILL.test(win32.normalize(p))
const ESCAPE = /(?:^|[\s'"`=(\\/])\.\.(?:[\\/]|$)/m

export const norm = p => win32.normalize(String(p)).replace(/[\\/]+$/, '').toLowerCase()
export const within = (child, root) => { const c = norm(child), r = norm(root); return c === r || c.startsWith(`${r}\\`) }

/** Parse allow.txt text into allowed folders and vaults. */
export function parseAllow(text) {
  const allow = [], vaults = []
  for (const raw of String(text).replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim().replace(/^"|"$/g, '')
    if (line === '') continue
    if (line.startsWith('!')) vaults.push(win32.resolve(line.slice(1).trim()))
    else allow.push(win32.resolve(line))
  }
  return { allow, vaults }
}

/** Arguments as an object (the live pipeline passes them parsed; logs keep a JSON string). */
const argsOf = a => { if (typeof a !== 'string') return a ?? {}; try { return JSON.parse(a) } catch { return {} } }
const strip = s => String(s).trim().replace(/^["']|["']$/g, '')

/**
 * Judge one call. Returns a denial reason or undefined.
 * @param {{ name: string, args: object, cwd?: string, list?: {allow: string[], vaults: string[]}, mode: string, builtinVaults: string[] }} c
 */
export function judge({ name, args, cwd, list, mode, builtinVaults }) {
  const playground = mode === 'playground'
  const vaults = [...builtinVaults, ...(list?.vaults ?? [])]
  const isShell = SHELL_TOOLS.has(name)
  const isFile = name in FILE_TOOLS || name === 'apply_patch'
  if (!isShell && !isFile) return undefined
  if (playground && list === undefined) return 'dsh-guard: allow.txt is missing or unreadable, so file and shell tools are blocked in Playground mode'
  const inVault = p => vaults.some(v => within(p, v))
  const outside = p => playground && !list.allow.some(a => within(p, a))
  const base = cwd ?? homedir()
  if (playground && (cwd === undefined || outside(cwd))) return `dsh-guard: this session's folder ${cwd ?? '(unknown)'} is outside the allowed folders in allow.txt`

  /** Check concrete paths; returns a reason. */
  const check = (paths, what) => {
    for (const raw of paths) {
      const p = strip(raw)
      if (p === '') continue
      if (/^[a-z][a-z0-9+.-]{2,}:\/\//i.test(p)) continue // URL, not a path
      const full = win32.resolve(base, p)
      if (inVault(full)) return `dsh-guard: ${what} ${full} is in a vault (allow.txt); it cannot be used`
      if (READ_TOOLS.has(name) && isSpill(full)) continue
      if (outside(full)) return `dsh-guard: ${what} ${full} is outside the allowed folders in allow.txt`
    }
    return undefined
  }

  if (name === 'apply_patch') {
    const text = String(args.input ?? '')
    return check([...text.matchAll(PATCH_HEADER)].map(m => m[1]), 'patch path')
  }
  if (isFile) {
    const key = FILE_TOOLS[name]
    const paths = [args[key] ?? '']
    if (name === 'glob' && typeof args.pattern === 'string' && win32.isAbsolute(args.pattern)) paths.push(args.pattern.replace(/[*?[{].*$/, ''))
    return check(paths, 'path')
  }

  // shell
  const command = String(args.command ?? '')
  const workdir = typeof args.workdir === 'string' && args.workdir !== '' ? args.workdir : undefined
  const why = check(workdir === undefined ? [] : [workdir], 'working folder')
  if (why !== undefined) return why
  const lower = command.replace(/\//g, '\\').toLowerCase()
  for (const v of vaults) if (lower.includes(norm(v))) return `dsh-guard: the command names ${v}, which is a vault (allow.txt)`
  const abs = check(command.match(ABS_PATH) ?? [], 'command path')
  if (abs !== undefined) return abs
  if (playground && PROFILE_REF.test(command)) return 'dsh-guard: profile and environment paths ($HOME, $env:, ~, %VAR%) are blocked in Playground mode; use paths inside the allowed folders'
  if (playground && ESCAPE.test(command)) {
    const wd = workdir === undefined ? base : win32.resolve(base, strip(workdir))
    // allow `..` only while every `..` path stays inside: check tokens that contain ..
    const tokens = command.split(/[\s'"`;|&<>(){},=]+/).filter(t => /(^|[\\/])\.\.([\\/]|$)/.test(t))
    const r = check(tokens.map(t => win32.resolve(wd, t)), 'command path')
    if (r !== undefined) return r
  }
  return undefined
}

export function apply(ctx, config) {
  const mode = config?.mode === 'playground' ? 'playground' : 'vaults'
  const dshHome = process.env.DSH_HOME?.trim() || win32.join(homedir(), '.dsh')
  const file = config?.allowFile ?? process.env.DSH_ALLOW_FILE ?? win32.join(dshHome, 'allow.txt')
  const builtinVaults = [file, win32.join(dshHome, '.credentials.yaml')]
  let cache // { mtime, list }
  const load = () => {
    try {
      const mtime = statSync(file).mtimeMs
      if (cache?.mtime !== mtime) cache = { mtime, list: parseAllow(readFileSync(file, 'utf8')) }
      return cache.list
    } catch { cache = undefined; return undefined }
  }
  ctx.effect(() => ctx.tools.guard((exec) => {
    try {
      let cwd
      try { const s = exec.agent?.session; if (s !== undefined) cwd = ctx.workingDirectory.get(s) } catch { cwd = undefined }
      const reason = judge({ name: exec.name, args: argsOf(exec.arguments), cwd, list: load(), mode, builtinVaults })
      return reason
    } catch (error) {
      return mode === 'playground' || SHELL_TOOLS.has(exec.name) || exec.name in FILE_TOOLS
        ? `dsh-guard: check failed (${error?.message ?? error}); call blocked`
        : undefined
    }
  }), `dsh-guard ${mode}`)
  if (mode === 'vaults') console.log(`dsh-guard active (${file})`)
}
