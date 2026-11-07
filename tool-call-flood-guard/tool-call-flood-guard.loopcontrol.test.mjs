// Tests for the 2026-10-24 additions to tool-call-flood-guard.mjs: presets, the mode file, and the final-write reserve.
// Run: node --test (in this folder). Not loaded by DSH.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  apply, budgetReason, modeFilePath, newTurnState, overBudget, readMode, reserveLeft, resolveLimits,
} from './tool-call-flood-guard.mjs'

/** A fake cordis context that remembers listeners so a test can fire events in order. */
function fakeContext() {
  const listeners = {}
  const ctx = { on: (event, fn) => { listeners[event] = fn } }
  const agent = {}
  return {
    ctx,
    step: (turn) => listeners['agent/pre-step']({ agent, turn }, async () => 'next'),
    call: async (name, args) => {
      const out = await listeners['tools/pre-execute']({ agent, name, arguments: args }, async () => 'ran')
      return out === 'ran' ? 'ran' : out.reason
    },
  }
}

const tmpModeFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'loopmode-')), 'loop-mode')

test('presets: normal is the config as written, research and open override the step budget', () => {
  const cfg = { maxCallsPerStep: 32 }
  assert.equal(resolveLimits(cfg).maxStepsPerTurn, 60)
  assert.equal(resolveLimits(cfg).maxCallsPerStep, 32)
  assert.equal(resolveLimits(cfg, 'research').maxStepsPerTurn, 200)
  assert.equal(resolveLimits(cfg, 'research').maxCallsPerStep, 32, 'a preset only overrides what it names')
  const open = resolveLimits(cfg, 'open')
  assert.equal(open.maxStepsPerTurn, 0)
  assert.equal(open.maxIdenticalAcrossSteps, 6)
})

test('presets: the config can add and override presets; an unknown name throws', () => {
  const cfg = { presets: { research: { maxStepsPerTurn: 120 }, strict: { maxStepsPerTurn: 20, maxCallsPerStep: 8 } } }
  assert.equal(resolveLimits(cfg, 'research').maxStepsPerTurn, 120)
  assert.equal(resolveLimits(cfg, 'strict').maxCallsPerStep, 8)
  assert.throws(() => resolveLimits(cfg, 'nope'), /unknown preset 'nope' \(known: normal, research, open, strict\)/)
})

test('presets: values in a preset are validated like the top-level ones', () => {
  assert.throws(() => resolveLimits({ presets: { bad: { window: 0 } } }, 'bad'), /window must be an integer >= 1/)
  assert.throws(() => resolveLimits({ finalTools: 'write' }), /finalTools must be an array/)
  assert.throws(() => resolveLimits({ finalWriteReserve: -1 }), /finalWriteReserve must be an integer >= 0/)
})

test('the mode file: first line, trimmed; missing, empty and CRLF files are handled', () => {
  const file = tmpModeFile()
  assert.equal(readMode(file), undefined, 'no file')
  fs.writeFileSync(file, '')
  assert.equal(readMode(file), undefined, 'empty file')
  fs.writeFileSync(file, '  research  \r\nignored second line\r\n')
  assert.equal(readMode(file), 'research')
  assert.equal(readMode(undefined), undefined, 'mode file switched off')
})

test('modeFile: default under ~/.dsh, false turns it off, a non-path throws', () => {
  assert.equal(modeFilePath({}, 'H'), path.join('H', '.dsh', 'loop-mode'))
  assert.equal(modeFilePath({ modeFile: false }), undefined)
  assert.equal(modeFilePath({ modeFile: 'x/y' }), 'x/y')
  assert.throws(() => modeFilePath({ modeFile: 7 }), /modeFile must be a path or false/)
})

test('the reserve: the wrap-up message names the tools and how many calls are left', () => {
  const limits = resolveLimits({ maxStepsPerTurn: 2 })
  const turn = newTurnState(1)
  turn.steps = 3
  assert.equal(overBudget(turn, limits), true)
  assert.equal(reserveLeft(turn, limits), 3)
  assert.match(budgetReason(turn, limits), /You may still use write or edit 3 more times to save your results/)
  turn.reserved = 2
  assert.match(budgetReason(turn, limits), /write or edit 1 more time to save/)
  turn.reserved = 3
  assert.doesNotMatch(budgetReason(turn, limits), /You may still use/)
  assert.match(budgetReason(turn, limits), /Do not call more tools/)
})

test('wired up: after the budget only write and edit get through, three times, then nothing; a new turn starts clean', async () => {
  const f = fakeContext()
  apply(f.ctx, { modeFile: false, maxStepsPerTurn: 2 })
  await f.step(1)
  assert.equal(await f.call('read', { path: 'a' }), 'ran')
  await f.step(1)
  assert.equal(await f.call('read', { path: 'b' }), 'ran')
  await f.step(1) // over the budget
  assert.match(await f.call('read', { path: 'c' }), /budget of 2 steps.*write or edit 3 more times/)
  assert.equal(await f.call('write', { path: 'report.md', content: 'x' }), 'ran')
  assert.equal(await f.call('edit', { path: 'report.md', old: 'x', new: 'y' }), 'ran')
  assert.equal(await f.call('write', { path: 'report.md', content: 'z' }), 'ran')
  assert.match(await f.call('write', { path: 'report.md', content: 'w' }), /Do not call more tools/)
  assert.match(await f.call('pwsh', { command: 'ls' }), /budget of 2 steps/)
  await f.step(2)
  assert.equal(await f.call('read', { path: 'd' }), 'ran', 'a new turn has a fresh budget and a fresh reserve')
})

test('wired up: finalWriteReserve 0 restores the old behaviour (everything is denied past the budget)', async () => {
  const f = fakeContext()
  apply(f.ctx, { modeFile: false, maxStepsPerTurn: 1, finalWriteReserve: 0 })
  await f.step(1)
  await f.step(1)
  assert.match(await f.call('write', { path: 'a', content: 'x' }), /budget of 1 steps\. Do not call more tools\./)
})

test('wired up: finalTools can be changed', async () => {
  const f = fakeContext()
  apply(f.ctx, { modeFile: false, maxStepsPerTurn: 1, finalTools: ['save_note'] })
  await f.step(1)
  await f.step(1)
  assert.match(await f.call('write', { path: 'a', content: 'x' }), /budget of 1 steps/)
  assert.equal(await f.call('save_note', { text: 'x' }), 'ran')
})

test('wired up: the repeat limits still apply before the budget, and the reserve skips them after it', async () => {
  const f = fakeContext()
  apply(f.ctx, { modeFile: false, maxStepsPerTurn: 1 })
  await f.step(1)
  assert.equal(await f.call('read', { path: 'a' }), 'ran')
  assert.match(await f.call('read', { path: 'a' }), /identical to an earlier call/)
  await f.step(1)
  assert.equal(await f.call('write', { path: 'r', content: 'x' }), 'ran')
  assert.equal(await f.call('write', { path: 'r', content: 'x' }), 'ran', 'an identical final write is not a loop')
})

test('wired up: the mode file switches presets live, at the next step, in both directions', async () => {
  const file = tmpModeFile()
  const f = fakeContext()
  apply(f.ctx, { modeFile: file, maxStepsPerTurn: 2, finalWriteReserve: 0 })
  await f.step(1)
  await f.step(1)
  await f.step(1)
  assert.match(await f.call('read', { path: 'a' }), /budget of 2 steps/, 'normal: over the budget at step 3')
  fs.writeFileSync(file, 'open\n')
  await f.step(1)
  assert.equal(await f.call('read', { path: 'b' }), 'ran', 'open: no step budget, same turn')
  fs.writeFileSync(file, 'research\n')
  await f.step(1)
  assert.equal(await f.call('read', { path: 'c' }), 'ran', 'research: 200 steps, and the step count so far is below it')
  fs.writeFileSync(file, 'normal\n')
  await f.step(1)
  assert.match(await f.call('read', { path: 'd' }), /budget of 2 steps/, 'back to normal: the budget applies to the steps already used')
  fs.rmSync(file)
  await f.step(1)
  assert.match(await f.call('read', { path: 'e' }), /budget of 2 steps/, 'no file: the configured preset')
})

test('wired up: an unknown name in the mode file keeps the current limits and does not throw', async () => {
  const file = tmpModeFile()
  const f = fakeContext()
  const lines = []
  const log = console.log
  console.log = (...a) => lines.push(a.join(' '))
  try {
    apply(f.ctx, { modeFile: file, maxStepsPerTurn: 1 })
    fs.writeFileSync(file, 'turbo\n')
    await f.step(1)
    await f.step(1)
    await f.step(1)
    assert.match(await f.call('read', { path: 'a' }), /budget of 1 steps/)
  } finally {
    console.log = log
  }
  assert.equal(lines.filter((l) => /unknown preset 'turbo'/.test(l)).length, 1, 'warned once, not at every step')
})

test('config: the configured starting preset is used at load; an unknown one fails loud', () => {
  const f = fakeContext()
  assert.doesNotThrow(() => apply(f.ctx, { modeFile: false, preset: 'research' }))
  assert.throws(() => apply(f.ctx, { modeFile: false, preset: 'nope' }), /unknown preset 'nope'/)
})

test('loop-mode command: status, set, refuse an unknown name, force, clear', async () => {
  const { run } = await import('./loop-mode.mjs')
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'loophome-'))
  const out = []
  const say = (l) => out.push(l)
  assert.equal(run(['status'], home, say), 0)
  assert.match(out.join('\n'), /no mode file/)
  assert.equal(run(['research'], home, say), 0)
  assert.equal(readMode(path.join(home, '.dsh', 'loop-mode')), 'research')
  assert.equal(run(['turbo'], home, say), 1, 'unknown names are refused')
  assert.equal(readMode(path.join(home, '.dsh', 'loop-mode')), 'research', 'a refused name changes nothing')
  assert.equal(run(['strict', '--force'], home, say), 0)
  assert.equal(readMode(path.join(home, '.dsh', 'loop-mode')), 'strict')
  assert.equal(run(['clear'], home, say), 0)
  assert.equal(readMode(path.join(home, '.dsh', 'loop-mode')), undefined)
  const custom = path.join(home, 'elsewhere')
  assert.equal(run(['open', '--file', custom], home, say), 0)
  assert.equal(readMode(custom), 'open')
})
