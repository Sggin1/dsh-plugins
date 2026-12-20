// Remove DSH sessions marked for deletion, while DSH is stopped (its files are locked while it runs).
// A session is removed when it is archived AND its current title starts with "[deleted] " -- what the session menu's
// Delete item (this bundle's client.js) does. Plain archived sessions are kept.
//
//   node purge.mjs            dry run: list what would go
//   node purge.mjs --apply    move sessions marked [deleted] to the holding area and unlist them
//
// Run it with --apply while DSH is stopped, e.g. from your launcher just before it starts DSH. It refuses while
// something answers on DSH's port (DSH_PORT, default 3080). Nothing is deleted outright: each deleted session's folder
// moves to <holding area>\<date>\ (DSH_PURGE_HOLD, default <DSH_HOME>\deleted-sessions), workspace.json is backed up there first, and holding-area
// days older than KEEP_DAYS are removed (as are entries in ~/.dsh/trash). Restore a chat by moving its folder back and
// restoring workspace.json from the same day's backup.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, appendFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createConnection } from 'node:net'
import { zstdDecompressSync } from 'node:zlib'

const MARK = '[deleted] '

const APPLY = process.argv.includes('--apply')
const KEEP_DAYS = 14
const HOME = process.env.DSH_HOME?.trim() || join(homedir(), '.dsh')
const HOLD = process.env.DSH_PURGE_HOLD?.trim() || join(HOME, 'deleted-sessions')
const WS = join(HOME, 'storages', 'workspace.json')
const CACHE = join(HOME, 'storages', 'session_projcache', 'sessions')
const SESSIONS = join(HOME, 'sessions')
const day = new Date().toISOString().slice(0, 10)
const logFile = join(HOLD, 'purge.log')
const say = (line) => {
  console.log(line)
  if (APPLY) { mkdirSync(HOLD, { recursive: true }); appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`) }
}

/** True when something listens on DSH's port: then files are locked and nothing should move. */
const dshRunning = () => process.env.DSH_PURGE_SKIP_PORT === '1' ? Promise.resolve(false) : new Promise((resolve) => {
  const socket = createConnection({ host: '127.0.0.1', port: Number(process.env.DSH_PORT) || 3080 })
  socket.once('connect', () => { socket.destroy(); resolve(true) })
  socket.once('error', () => resolve(false))
  socket.setTimeout(1500, () => { socket.destroy(); resolve(false) })
})

/** Move across drives (C: home, D: holding area): copy, then remove the original. */
function move(from, to) {
  cpSync(from, to, { recursive: true, errorOnExist: true, force: false })
  rmSync(from, { recursive: true, force: true })
}

/** Folders under sessions\<workspace>\ whose name is the session id (session-<uuid>). */
function sessionFolders(id) {
  if (!existsSync(SESSIONS)) return []
  return readdirSync(SESSIONS).map(w => join(SESSIONS, w, id)).filter(p => existsSync(p))
}

/** The session's current title: the last session/title event in its log, else the projection cache. */
function titleOf(id, folders) {
  for (const f of folders) {
    for (const name of ['session.v4.jsonl.zstd', 'session.v4.jsonl']) {
      const p = join(f, name)
      if (!existsSync(p)) continue
      const raw = readFileSync(p)
      const text = (name.endsWith('.zstd') ? zstdDecompressSync(raw) : raw).toString('utf8')
      let title
      for (const line of text.split('\n')) {
        if (!line.includes('"session/title"')) continue
        try { const e = JSON.parse(line); if (e.type === 'session/title' && typeof e.data?.title === 'string') title = e.data.title } catch {}
      }
      if (title !== undefined) return title
    }
  }
  try { return JSON.parse(readFileSync(join(CACHE, `${id}.json`), 'utf8')).record?.rows?.title?.val } catch { return undefined }
}

/** Remove holding-area days and trash entries older than KEEP_DAYS. */
function expire() {
  const cutoff = Date.now() - KEEP_DAYS * 86400000
  const old = []
  if (existsSync(HOLD)) {
    for (const d of readdirSync(HOLD)) {
      const p = join(HOLD, d)
      if (/^\d{4}-\d{2}-\d{2}$/.test(d) && Date.parse(d) < cutoff) old.push(p)
    }
  }
  const trash = join(HOME, 'trash')
  if (existsSync(trash)) {
    for (const d of readdirSync(trash)) {
      const p = join(trash, d)
      if (statSync(p).mtimeMs < cutoff) old.push(p)
    }
  }
  for (const p of old) {
    say(`${APPLY ? 'removed' : 'would remove'} (older than ${KEEP_DAYS} days): ${p}`)
    if (APPLY) rmSync(p, { recursive: true, force: true })
  }
}

async function main() {
  if (await dshRunning()) { console.log('DSH is running on port 3080; stop it first. Nothing changed.'); return }
  if (!existsSync(WS)) { console.log(`no ${WS}; nothing to do`); return }
  const ws = JSON.parse(readFileSync(WS, 'utf8'))
  const archived = (ws.global?.archivedSessionIds ?? []).filter((id) => {
    const title = titleOf(id, sessionFolders(id))
    return typeof title === 'string' && title.startsWith(MARK)
  })
  if (archived.length === 0) say('no sessions marked for deletion')
  else {
    const dest = join(HOLD, day)
    if (APPLY) {
      mkdirSync(dest, { recursive: true })
      const backup = join(dest, `workspace.json.${Date.now()}`)
      cpSync(WS, backup)
      say(`backed up workspace.json to ${backup}`)
    }
    for (const id of archived) {
      const folders = sessionFolders(id)
      for (const f of folders) {
        const target = join(dest, `${f.split('\\').at(-2)}__${id}`)
        say(`${APPLY ? 'moved' : 'would move'} ${f} -> ${target}`)
        if (APPLY) move(f, target)
      }
      if (folders.length === 0) say(`marked session ${id} has no folder (already gone); unlisting it`)
      const cache = join(CACHE, `${id}.json`)
      if (existsSync(cache)) {
        if (APPLY) move(cache, join(dest, `${id}.projcache.json`))
      }
    }
    if (APPLY) {
      const gone = new Set(archived)
      ws.global.archivedSessionIds = ws.global.archivedSessionIds.filter(s => !gone.has(s))
      for (const w of Object.values(ws.tables?.workspaces ?? {})) {
        if (Array.isArray(w.sessionIds)) w.sessionIds = w.sessionIds.filter(s => !gone.has(s))
      }
      writeFileSync(WS, JSON.stringify(ws, null, 2) + '\n')
      say(`unlisted ${archived.length} deleted session(s) from workspace.json`)
    }
  }
  expire()
  if (!APPLY) console.log('dry run: nothing changed. Run with --apply to do it.')
}

main().catch((error) => { console.log(`purge-archived failed, nothing further changed: ${error?.message ?? error}`); process.exitCode = 0 })
