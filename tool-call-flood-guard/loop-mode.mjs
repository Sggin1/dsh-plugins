#!/usr/bin/env node
// loop-mode: switch the active preset of tool-call-flood-guard while DSH is running.
//
//   node loop-mode.mjs status            show the active preset and the built-in ones
//   node loop-mode.mjs research          200 steps per turn (everything else as configured)
//   node loop-mode.mjs open              no step budget, looser repeat limit
//   node loop-mode.mjs normal            the profile's own limits
//   node loop-mode.mjs clear             remove the file (the configured preset applies)
//   node loop-mode.mjs <name> --force    a preset defined in the profile's `presets`
//   add  --file PATH  to use a different mode file than ~/.dsh/loop-mode (it must match the plugin's `modeFile`)
//
// The plugin reads the file at the start of each model step, so a change applies on the agent's next step: no restart and no edit of
// cordis.patch.yml. The file holds one line, the preset name. Written 2026-10-24 (draft).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { BUILTIN_PRESETS, readMode } from './tool-call-flood-guard.mjs'

export function run(argv, home = os.homedir(), out = console.log) {
  const args = argv.filter((a) => !a.startsWith('--') && argv[argv.indexOf(a) - 1] !== '--file')
  const fileFlag = argv.indexOf('--file')
  const file = fileFlag >= 0 ? argv[fileFlag + 1] : path.join(home, '.dsh', 'loop-mode')
  const force = argv.includes('--force')
  const want = args[0] ?? 'status'
  const known = Object.keys(BUILTIN_PRESETS)
  if (want === 'status') {
    const current = readMode(file)
    out(`mode file: ${file}`)
    out(current ? `active preset: ${current}` : 'no mode file: the preset configured in the profile applies (normal unless it sets `preset`)')
    out(`built-in presets: ${known.join(', ')}  (research = 200 steps, open = no step budget)`)
    return 0
  }
  if (want === 'clear') {
    fs.rmSync(file, { force: true })
    out(`removed ${file}`)
    return 0
  }
  if (!known.includes(want) && !force) {
    out(`'${want}' is not a built-in preset (${known.join(', ')}). Use --force if the profile defines it in \`presets\`.`)
    return 1
  }
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, want + '\n')
  out(`preset ${want} written to ${file}; it applies on the agent's next step`)
  return 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = run(process.argv.slice(2))
