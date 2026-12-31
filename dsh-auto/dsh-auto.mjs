/**
 * dsh-auto -- rule-based auto-approval for sandbox escalation prompts. Added 2026-12-19.
 *
 * What: a "DSH Auto" permission preset (configured in cordis.patch.yml: workspace-write sandbox, ask
 * approval) plus an `approval/request` answerer that runs before the human prompt. In a session whose
 * current preset is `dsh-auto`, a request that matches the rules below is answered `allowed-once`; anything
 * else goes on to the human prompt unchanged. In every other preset this plugin does nothing.
 *
 * Rules (decide() below, pure and tested in dsh-auto.test.mjs):
 *   write / edit  allowed when the file is inside the session folder or a folder in the ACL allowlist or allow.txt,
 *                 and not inside a protected folder (DSH_GRANT_REFUSE entries that do not contain the
 *                 session folder: the DSH checkouts, launcher, ~/.dsh, backups).
 *   pwsh          parsed by PowerShell's own parser (dsh-auto-parse.ps1, never run); allowed when every
 *                 command, including those in script blocks and $(...), is a known local program or cmdlet, no network
 *                 or install command appears (Invoke-Expression and Start-Process included), no recursive delete or
 *                 Stop-Process, no $env:/$HOME path argument, no URL, no unsafe .NET call, and every absolute or ..\ path
 *                 is inside the allowed folders.
 *   anything else asks.
 * Any error inside this plugin asks too: it never allows by failure.
 *
 * Commands (human-only):  /auto on | off | status | log
 *   on/off switch this session between `dsh-auto` and `workspace-write` (the same sandbox), so the
 *   Permissions picker shows the same state.
 *
 * Every decision is appended to <DSH_HOME>/logs/dsh-auto.jsonl.
 *
 * Config (all optional):
 *   preset: string          default 'dsh-auto'
 *   offPreset: string       default 'workspace-write'
 *   allowlistFile: string   default process.env.DSH_ACL_ALLOWLIST
 *   allowFile: string       allow.txt shared with dsh-guard (env DSH_ALLOW_FILE, default <DSH_HOME>/allow.txt)
 *   extraPrograms: string[] more program/cmdlet names to allow (lowercase, no .exe)
 *   uvxTools: string[]      tools `uvx <tool>` may run (default ['ruff']); uvx with options always asks
 *   pwsh: string            PowerShell used to parse commands, default 'pwsh' (the launcher puts 7.6 on PATH)
 *
 * NAMED EXPORTS ONLY -- the loader does `exports.default ?? exports`.
 */

import { execFile } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, win32 } from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'dsh-auto'
export const inject = ['approval', 'permissionPresets', 'commands', 'workingDirectory']

const LOCAL_PROGRAMS = [
  // interpreters, linters, test runners, media tools used in the local pipelines
  'python', 'python3', 'py', 'pytest', 'ruff', 'black', 'mypy', 'flake8', 'radon', 'isort', 'node',
  'ffmpeg', 'ffprobe', 'sd-cli', 'sd-server', 'magick', 'exiftool', 'rg', 'tsx', 'vitest', 'tsc',
  // read-only and in-folder cmdlets (aliases included)
  'get-childitem', 'ls', 'dir', 'gci', 'get-content', 'cat', 'type', 'gc', 'select-string', 'sls',
  'test-path', 'get-item', 'gi', 'get-itemproperty', 'resolve-path', 'join-path', 'split-path',
  'write-output', 'echo', 'write-host', 'measure-object', 'select-object', 'select', 'where-object',
  'where', '?', 'foreach-object', 'foreach', '%', 'sort-object', 'sort', 'group-object', 'format-table',
  'ft', 'format-list', 'fl', 'out-string', 'out-null', 'convertfrom-json', 'convertto-json', 'get-date',
  'start-sleep', 'get-process', 'get-command', 'get-filehash', 'get-location', 'pwd', 'set-location',
  'cd', 'push-location', 'pop-location', 'new-item', 'ni', 'mkdir', 'md', 'copy-item', 'cp', 'copy',
  'move-item', 'mv', 'move', 'rename-item', 'ren', 'remove-item', 'rm', 'del', 'rmdir', 'rd', 'erase',
  'set-content', 'add-content', 'out-file', 'tee-object', 'compare-object', 'get-unique',
]

const DELETE_CMDLETS = new Set(['remove-item', 'rm', 'del', 'rmdir', 'rd', 'erase', 'ri'])

const NETWORK_OR_INSTALL = new Set([
  'curl', 'curl.exe', 'wget', 'iwr', 'invoke-webrequest', 'irm', 'invoke-restmethod', 'ssh', 'scp',
  'sftp', 'ftp', 'start-bitstransfer', 'npm', 'npx', 'pnpm', 'yarn', 'winget', 'choco', 'scoop',
  'pip', 'pip3', 'uvx', 'conda', 'install-module', 'install-package', 'invoke-expression', 'iex',
  'start-process', 'saps', 'start', 'invoke-command', 'icm', 'new-pssession', 'enter-pssession',
  'set-executionpolicy', 'reg', 'regedit', 'set-itemproperty', 'new-itemproperty', 'icacls', 'takeown',
  'net', 'netsh', 'sc', 'schtasks', 'runas', 'powershell', 'pwsh', 'cmd', 'bash', 'wsl',
])

/** git subcommands that only read or change the local repository. */
const GIT_LOCAL = new Set(['status', 'diff', 'log', 'show', 'add', 'commit', 'restore', 'branch', 'rev-parse',
  'ls-files', 'blame', 'describe', 'tag', 'stash', 'switch', 'checkout', 'mv', 'rm', 'grep', 'shortlog'])

/** `python -m <module>` modules that install or fetch. */
// Fetch-only network tools that `/auto net` may allow. Installs (pip, npm, uv add) and git push never are.
export const NET_FETCH = new Set(['curl', 'wget', 'iwr', 'irm', 'invoke-webrequest', 'invoke-restmethod'])
const GIT_NET_READ = new Set(['fetch', 'pull', 'clone', 'ls-remote'])
/** True when `/auto net` may cover this command. */
export function isNetFetch(cmd) {
  if (typeof cmd.name !== 'string') return false
  const program = programName(cmd.name)
  if (NET_FETCH.has(program)) return true
  if (program !== 'git') return false
  const sub = (cmd.args ?? []).map(a => String(a).toLowerCase()).find(a => !a.startsWith('-')) ?? ''
  return GIT_NET_READ.has(sub)
}
const PY_NETWORK_MODULES = new Set(['pip', 'ensurepip', 'http.server', 'venv', 'urllib', 'urllib.request', 'webbrowser'])

/** Static .NET calls that are safe to run: timing, math, path and string helpers. */
const SAFE_STATIC_TYPES = new Set(['[diagnostics.stopwatch]', '[system.diagnostics.stopwatch]', '[math]', '[system.math]',
  '[io.path]', '[system.io.path]', '[datetime]', '[system.datetime]', '[string]', '[system.string]', '[timespan]',
  '[int]', '[double]', '[convert]', '[system.convert]', '[guid]', '[regex]', '[environment]::newline'])

/** Instance members that delete, move, kill or run things. */
const RISKY_MEMBERS = /^(delete|moveto|copyto|kill|start|invoke|invokescript|downloadfile|downloadstring|uploadfile|create|open|openwrite|replace|encrypt|decrypt)$/i

/** Variables whose value is a path outside anything the rules can see. */
const PATH_VARIABLES = /^(env:|home$|pshome$|profile$)/i

// ---------------------------------------------------------------- pure helpers

/** Normalize a Windows path for prefix checks (lowercase, backslashes, no trailing slash). */
export function normPath(p) {
  return win32.normalize(p).replace(/[\\/]+$/, '').toLowerCase()
}

/** True when `child` is `root` or inside it. */
export function within(child, root) {
  const c = normPath(child)
  const r = normPath(root)
  return c === r || c.startsWith(r + '\\')
}

/** Resolve a possibly relative path against `base`; undefined for URIs and UNC shares. */
export function resolveLocal(p, base) {
  const value = String(p).trim().replace(/^["']|["']$/g, '')
  if (value === '' || /^[a-z][a-z0-9+.-]{2,}:\/\//i.test(value) || value.startsWith('\\\\') || value.startsWith('//')) return undefined
  return win32.resolve(base, value)
}

/** The program name of a command: basename, lowercase, without .exe/.cmd/.bat/.ps1. */
export function programName(name) {
  return win32.basename(String(name).replace(/^["']|["']$/g, '')).toLowerCase().replace(/\.(exe|cmd|bat|ps1|com)$/, '')
}

/** Judge one parsed command. Returns undefined when allowed, else the reason to ask. */
export function judgeCommand(cmd, programs, uvxTools = new Set()) {
  if (typeof cmd.name !== 'string' || cmd.name === '') return 'the command name is computed at run time'
  const program = programName(cmd.name)
  const args = cmd.args ?? []
  const lower = args.map(a => String(a).toLowerCase())
  if (DELETE_CMDLETS.has(program) && lower.some(a => /^-r(ecurse)?(:|$)/.test(a))) return 'recursive deletes always ask'
  const pathVar = (cmd.vars ?? []).find(v => PATH_VARIABLES.test(v))
  if (pathVar !== undefined) return `$${pathVar} points somewhere the rules cannot check`
  if (program === 'uvx') {
    // `uvx <tool> ...` for a named tool only; options such as --from/--with could pull anything.
    if (lower[0] === undefined || lower[0].startsWith('-')) return 'uvx with options can fetch any package'
    return uvxTools.has(lower[0]) ? undefined : `uvx ${lower[0]} is not on the uvx allow list`
  }
  if (NETWORK_OR_INSTALL.has(program)) return `${program} can reach the network, install software or run code outside the rules`
  if (program === 'git') {
    const sub = lower.find(a => !a.startsWith('-')) ?? ''
    return GIT_LOCAL.has(sub) ? undefined : `git ${sub || '(no subcommand)'} is not a local-only git command`
  }
  if (['python', 'python3', 'py'].includes(program)) {
    const m = lower.indexOf('-m')
    if (m >= 0 && PY_NETWORK_MODULES.has(lower[m + 1] ?? '')) return `python -m ${args[m + 1]} can install or reach the network`
    if (lower.includes('-c')) return 'python -c runs inline code the rules cannot check'
  }
  if (program === 'uv') return lower[0] === 'run' ? undefined : `uv ${lower[0] ?? ''} can install or fetch packages`
  return programs.has(program) ? undefined : `${program} is not on the auto-allow list`
}

/**
 * Judge a parsed pwsh command (dsh-auto-parse.ps1 output).
 * @returns {{ allow: boolean, rule: string, why: string }}
 */
export function judgeParsed(parsed, workdir, guard, programs, uvxTools, net = false) {
  let usedNet = false
  if (parsed === undefined) return { allow: false, rule: 'parse', why: 'the command could not be parsed' }
  if (parsed.errors > 0) return { allow: false, rule: 'parse', why: 'PowerShell reports syntax errors' }
  const commands = parsed.commands ?? []
  if (commands.length === 0 && (parsed.methods ?? []).length === 0) return { allow: false, rule: 'no-command', why: 'nothing to run' }
  for (const cmd of commands) {
    if (net && isNetFetch(cmd)) { usedNet = true; continue }
    const why = judgeCommand(cmd, programs, uvxTools)
    if (why !== undefined) return { allow: false, rule: 'program', why }
  }
  for (const m of parsed.methods ?? []) {
    const target = String(m.target).toLowerCase()
    if (m.static && !SAFE_STATIC_TYPES.has(target)) return { allow: false, rule: 'dotnet', why: `${m.target}::${m.member} is not a safe .NET call` }
    if (!m.static && RISKY_MEMBERS.test(m.member)) return { allow: false, rule: 'dotnet', why: `.${m.member}() can delete, move or run things` }
  }
  for (const s of parsed.strings ?? []) {
    const value = String(s)
    if (/\bhttps?:\/\//i.test(value) || /\bftp:\/\//i.test(value)) {
      if (net) { usedNet = true; continue }
      return { allow: false, rule: 'url', why: 'the command mentions a URL' }
    }
    if (/^[a-z]:[\\/]/i.test(value) || /(^|[\\/])\.\.([\\/]|$)/.test(value)) {
      const bad = guard(win32.resolve(workdir, value))
      if (bad !== undefined) return { allow: false, rule: 'path-outside', why: bad }
    }
    if (value.startsWith('\\\\') || value.startsWith('~')) return { allow: false, rule: 'path-outside', why: `${value} is not a plain local path` }
  }
  const names = [...new Set(commands.map(c => programName(c.name)))]
  return { allow: true, rule: usedNet ? 'net' : 'local-command', why: names.join(', ') || 'expressions only' }
}

/**
 * Decide one approval request. For pwsh, `parsed` is the parser output for args.command.
 * @param {{ toolName: string, args: Record<string, unknown> | undefined, cwd: string | undefined,
 *   allowRoots: string[], protectedRoots: string[], programs: Set<string>, parsed?: object }} input
 * @returns {{ allow: boolean, rule: string, why: string }}
 */
export function decide(input) {
  const { toolName, args, cwd, allowRoots, protectedRoots, programs, parsed, uvxTools, net } = input
  if (cwd === undefined) return { allow: false, rule: 'no-cwd', why: 'session folder unknown' }
  const roots = [cwd, ...allowRoots]
  const guard = (path) => {
    if (protectedRoots.some(p => within(path, p))) return `${path} is in a protected folder`
    if (!roots.some(r => within(path, r))) return `${path} is outside the session folder and the allowlist`
    return undefined
  }
  if (toolName === 'write' || toolName === 'edit') {
    const file = args === undefined ? undefined : resolveLocal(args.file_path ?? '', cwd)
    if (file === undefined) return { allow: false, rule: 'file-path', why: 'no local file path' }
    const bad = guard(file)
    return bad === undefined
      ? { allow: true, rule: 'file-in-folder', why: file }
      : { allow: false, rule: 'file-outside', why: bad }
  }
  if (toolName === 'pwsh') {
    if (typeof args?.command !== 'string' || args.command.trim() === '') return { allow: false, rule: 'no-command', why: 'empty command' }
    const workdir = typeof args.workdir === 'string' && args.workdir !== '' ? resolveLocal(args.workdir, cwd) : cwd
    if (workdir === undefined) return { allow: false, rule: 'workdir', why: 'workdir is not a local path' }
    const badDir = guard(workdir)
    if (badDir !== undefined) return { allow: false, rule: 'workdir-outside', why: badDir }
    return judgeParsed(parsed, workdir, guard, programs, uvxTools, net === true)
  }
  return { allow: false, rule: 'tool', why: `${toolName} is not covered by the rules` }
}

/** Tool arguments as an object: the live pipeline passes them parsed, the session log as a JSON string. */
export function parseArgs(value) {
  if (typeof value !== 'string') return value ?? undefined
  try { return JSON.parse(value) } catch { return undefined }
}

const PARSER = fileURLToPath(new URL('./dsh-auto-parse.ps1', import.meta.url))

/**
 * Parse a PowerShell command with PowerShell's own parser (dsh-auto-parse.ps1). The command is passed on
 * stdin and never run. Resolves undefined on any failure, which makes the request ask.
 */
export function parsePwsh(command, pwsh = 'pwsh', timeoutMs = 8000) {
  return new Promise((resolve) => {
    const child = execFile(pwsh, ['-NoProfile', '-NonInteractive', '-File', PARSER], { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 << 20 },
      (error, stdout) => {
        if (error) { resolve(undefined); return }
        try { resolve(JSON.parse(stdout)) } catch { resolve(undefined) }
      })
    child.stdin.on('error', () => {})
    child.stdin.end(command)
  })
}

/** Read the folders of an acl-allowlist.txt (one per line, # comments). */
/** allow.txt (same format as dsh-guard): plain lines are allowed folders, `!` lines are vaults. */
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
export function readAllowlist(file) {
  if (file === undefined || file === '' || !existsSync(file)) return []
  return readFileSync(file, 'utf8').split(/\r?\n/).map(l => l.trim().replace(/^"|"$/g, '').replace(/^\uFEFF/, ''))
    .filter(l => l !== '' && !l.startsWith('#'))
}

/** DSH_GRANT_REFUSE entries that do not contain `cwd` (a broad entry like D:\Work would cover every project). */
export function protectedFor(cwd, refuse) {
  return refuse.filter(p => cwd === undefined || !within(cwd, p))
}

// ---------------------------------------------------------------- plugin

export function apply(ctx, config) {
  const preset = config?.preset ?? 'dsh-auto'
  const offPreset = config?.offPreset ?? 'workspace-write'
  const allowlistFile = config?.allowlistFile ?? process.env.DSH_ACL_ALLOWLIST
  const pwsh = config?.pwsh ?? 'pwsh'
  const uvxTools = new Set((config?.uvxTools ?? ['ruff']).map(t => String(t).toLowerCase()))
  const programs = new Set([...LOCAL_PROGRAMS, ...(config?.extraPrograms ?? []).map(p => String(p).toLowerCase())])
  const refuse = (process.env.DSH_GRANT_REFUSE ?? '').split(';').map(s => s.trim()).filter(Boolean)
  // allow.txt (shared with dsh-guard): allowed folders widen auto-approval, vaults are always protected.
  const allowFile = config?.allowFile ?? process.env.DSH_ALLOW_FILE ?? join(process.env.DSH_HOME?.trim() || join(homedir(), '.dsh'), 'allow.txt')
  const guardList = () => {
    try { return parseAllow(readFileSync(allowFile, 'utf8')) } catch { return { allow: [], vaults: [] } }
  }
  const logDir = join(process.env.DSH_HOME?.trim() || join(homedir(), '.dsh'), 'logs')
  const logFile = join(logDir, 'dsh-auto.jsonl')
  const calls = new Map() // callId -> { name, args }, bounded
  const recent = new WeakMap() // session -> { allowed, asked, entries[] }
  const netState = new WeakMap() // session -> { until?: ms, left?: count } (both unset = on for the session)
  const netActive = (session) => {
    const n = netState.get(session)
    if (n === undefined) return false
    if (n.until !== undefined && Date.now() >= n.until) { netState.delete(session); return false }
    if (n.left !== undefined && n.left <= 0) { netState.delete(session); return false }
    return true
  }
  const netDescribe = (session) => {
    if (!netActive(session)) return 'Network: asks (off).'
    const n = netState.get(session)
    if (n.until !== undefined) return `Network: auto-allowed for ${Math.max(1, Math.ceil((n.until - Date.now()) / 60000))} more min.`
    if (n.left !== undefined) return `Network: auto-allowed for ${n.left} more request(s).`
    return 'Network: auto-allowed for this session (until /auto net off).'
  }

  const remember = (callId, value) => {
    calls.set(callId, value)
    if (calls.size > 1000) calls.delete(calls.keys().next().value)
  }
  const record = (session, entry) => {
    let r = recent.get(session)
    if (r === undefined) { r = { allowed: 0, asked: 0, entries: [] }; recent.set(session, r) }
    if (entry.allow) r.allowed++; else r.asked++
    r.entries.push(entry)
    if (r.entries.length > 20) r.entries.shift()
    try {
      mkdirSync(logDir, { recursive: true })
      appendFileSync(logFile, JSON.stringify(entry) + '\n')
    } catch (error) {
      console.log('dsh-auto: log write failed: ' + (error && error.message))
    }
  }

  console.log(`dsh-auto active (preset ${preset}; log ${logFile})`)

  // Observe only: remember each call's arguments so the approval answerer can judge the real command.
  ctx.on('tools/pre-execute', (exec, next) => {
    if (exec.callId !== undefined) remember(String(exec.callId), { name: exec.name, args: parseArgs(exec.arguments) })
    return next()
  })

  ctx.on('approval/request', async (req, next) => {
    const session = req.agent?.session
    if (session === undefined || ctx.permissionPresets.current(session) !== preset) return next()
    let verdict
    try {
      const call = req.callId === undefined ? undefined : calls.get(String(req.callId))
      const cwd = await ctx.workingDirectory.ensure(req.agent, req.signal ?? new AbortController().signal)
      const parsed = req.toolName === 'pwsh' && typeof call?.args?.command === 'string' ? await parsePwsh(call.args.command, pwsh) : undefined
      verdict = decide({
        toolName: req.toolName,
        args: call?.args,
        cwd,
        allowRoots: [...readAllowlist(allowlistFile), ...guardList().allow],
        protectedRoots: [...protectedFor(cwd, refuse), ...guardList().vaults],
        programs,
        parsed,
        uvxTools,
        net: netActive(session),
      })
      if (verdict.allow && verdict.rule === 'net') {
        const n = netState.get(session)
        if (n?.left !== undefined) n.left--
      }
    } catch (error) {
      verdict = { allow: false, rule: 'error', why: String(error && error.message || error) }
    }
    const call = req.callId === undefined ? undefined : calls.get(String(req.callId))
    record(session, {
      time: new Date().toISOString(),
      session: String(session.id ?? ''),
      tool: req.toolName,
      allow: verdict.allow,
      rule: verdict.rule,
      why: verdict.why,
      command: typeof call?.args?.command === 'string' ? call.args.command.slice(0, 300) : call?.args?.file_path,
    })
    return verdict.allow ? 'allowed-once' : next()
  }, { prepend: true })

  const text = (kind, value) => ({ kind, text: value })
  ctx.effect(() => ctx.commands.register({
    name: 'auto',
    description: 'Rule-based approvals for this session\n/auto on · off · status · log\n/auto net on · off · status · 15m · 2h · 5 (requests)',
    input: { hint: 'on | off | status | log | net on|off|status|15m|2h|5' },
    handler: ({ agent, rawInput }) => {
      const session = agent.session
      const arg = rawInput.trim().toLowerCase() || 'status'
      const r = recent.get(session) ?? { allowed: 0, asked: 0, entries: [] }
      const current = ctx.permissionPresets.current(session)
      if (arg === 'net' || arg.startsWith('net ')) {
        const v = arg.slice(3).trim()
        if (v === '' || v === 'status') return text('success', netDescribe(session))
        if (v === 'off') { netState.delete(session); return text('success', 'Network requests ask you again.') }
        let state
        if (v === 'on') state = {}
        else if (/^\d+\s*m(in)?$/.test(v)) state = { until: Date.now() + Number.parseInt(v, 10) * 60000 }
        else if (/^\d+\s*h$/.test(v)) state = { until: Date.now() + Number.parseInt(v, 10) * 3600000 }
        else if (/^\d+$/.test(v)) state = { left: Number.parseInt(v, 10) }
        else return text('error', 'Usage: /auto net on | off | <minutes>m | <hours>h | <count> | status')
        netState.set(session, state)
        return text('success', `${netDescribe(session)} Covers curl, wget, Invoke-WebRequest/RestMethod and git fetch/pull/clone; installs and git push still ask.`
          + (current === preset ? '' : ' (DSH Auto is off in this session, so this applies once you run /auto on.)'))
      }
      if (arg === 'on' || arg === 'off') {
        ctx.permissionPresets.set(session, arg === 'on' ? preset : offPreset)
        return text('success', arg === 'on'
          ? 'DSH Auto is on for this session: rule-matched requests are approved, the rest ask you. /auto off to stop.'
          : `DSH Auto is off: this session is back on ${offPreset} and every request asks you.`)
      }
      if (arg === 'status') {
        return text('success', `DSH Auto is ${current === preset ? 'on' : `off (current mode: ${current})`}. `
          + `This session: ${r.allowed} approved automatically, ${r.asked} passed to you. ${netDescribe(session)} Log: ${logFile}`)
      }
      if (arg === 'log') {
        if (r.entries.length === 0) return text('success', 'No DSH Auto decisions in this session yet.')
        return text('success', r.entries.map(e => `${e.time.slice(11, 19)} ${e.allow ? 'ALLOW' : 'ASK  '} ${e.tool}: ${e.why}`).join('\n'))
      }
      return text('error', 'Usage: /auto on | off | status | log | net on|off|status|<minutes>m|<hours>h|<count>')
    },
  }), 'dsh-auto: /auto')
}
