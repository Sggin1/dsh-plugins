/**
 * tool-call-flood-guard -- stops one assistant reply from flooding the context
 * with tool calls. Added 2026-09-26.
 *
 * Why: a model can degenerate inside a single reply and emit the same tool call
 * many times until its output cap (observed in the author's setup with one
 * local model; exact counts were not recorded). DSH runs every call, so the
 * results can fill the context window in one step, past compaction's threshold
 * before it can act, and the summary request itself can then overflow. The
 * shipped `repeat-tool-reminder` cannot help: it is advisory by contract and
 * only reminds after a call.
 *
 * What: a `tools/pre-execute` listener. Calls reach it in model order, before
 * dispatch and before any approval prompt. Within one assistant step:
 *   - an identical call (same tool, same arguments ignoring key order) runs
 *     once; later copies are denied with a one-line reason;
 *   - at most `maxCallsPerStep` calls run; the rest are denied.
 * A deny becomes a short error result, so every model call still gets exactly
 * one result and the session log replays normally. State resets at every
 * `agent/pre-step`, so repeating a call across steps is untouched (that is the
 * reminder's job).
 *
 * Added 2026-10-08, two limits that span replies (the per-reply limits above
 * reset at every step, so a slow loop slips through):
 *   - the same call (tool + arguments) is denied once it has run
 *     `maxIdenticalAcrossSteps` times within the agent's last `window` calls
 *     of the current turn; the history resets at each new turn;
 *   - after `maxStepsPerTurn` model steps in one turn every further tool call
 *     is denied with a wrap-up message, so an agent that keeps "diagnosing"
 *     in a long loop (one such session prompted this) has to answer.
 *
 * Added 2026-10-24 (draft, not yet in use):
 *   - a final-write reserve: after the step budget is used up, `finalWriteReserve`
 *     further calls to the tools in `finalTools` (default write and edit) are
 *     still let through (they still go through permissions and approval), so an
 *     agent cut off by the budget can save what it has. In one observed run the
 *     budget denied the very write that would have saved a finished report.
 *   - named presets and an active-preset switch, so a long research turn can be
 *     given more room without editing the profile: `presets` (name -> limits to
 *     override), `preset` (the one active at load), and `modeFile` (default
 *     ~/.dsh/loop-mode). If that file exists, its first line names the active
 *     preset and is read at every step, so `node loop-mode.mjs research` takes
 *     effect on the agent's next step with no restart. Built-in presets:
 *     normal (the config as written), research (200 steps), open (no step
 *     budget, repeat limit 6 in the last 20 calls).
 *
 * Config (all optional; bad values throw at load -- fail loud):
 *   maxCallsPerStep: integer >= 1          default 64
 *   maxIdenticalPerStep: integer >= 1      default 1
 *   maxIdenticalAcrossSteps: integer >= 1  default 4
 *   window: integer >= 1                   default 12 (calls remembered per turn)
 *   maxStepsPerTurn: integer >= 0          default 60 (0 turns the step budget off)
 *   finalWriteReserve: integer >= 0        default 3 (0 restores the old behaviour)
 *   finalTools: array of tool names        default ['write', 'edit']
 *   presets: object                        default {} (name -> any of the limits above)
 *   preset: string                         default 'normal'
 *   modeFile: string or false              default ~/.dsh/loop-mode (false: ignore the file)
 *
 * Loaded by cordis.patch.yml's `insert` list like the other plugins here.
 * NAMED EXPORTS ONLY -- the loader does `exports.default ?? exports`.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const name = 'tool-call-flood-guard'

const DEFAULTS = { maxCallsPerStep: 64, maxIdenticalPerStep: 1, maxIdenticalAcrossSteps: 4, window: 12, maxStepsPerTurn: 60, finalWriteReserve: 3 }
const DEFAULT_FINAL_TOOLS = ['write', 'edit']

/** Built-in presets: overrides applied on top of the config's own limits. `normal` is the config as written. */
export const BUILTIN_PRESETS = {
  normal: {},
  research: { maxStepsPerTurn: 200 },
  open: { maxStepsPerTurn: 0, maxIdenticalAcrossSteps: 6, window: 20 },
}

/** Validate one config field: an integer >= 1, or the default. */
function positiveInt(config, key) {
  const value = config?.[key] ?? DEFAULTS[key]
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`tool-call-flood-guard: ${key} must be an integer >= 1, got ${value}`)
  }
  return value
}

/** Validate one config field that may also be 0 (off): an integer >= 0, or the default. */
function nonNegativeInt(config, key) {
  const value = config?.[key] ?? DEFAULTS[key]
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`tool-call-flood-guard: ${key} must be an integer >= 0, got ${value}`)
  }
  return value
}

/** Validate finalTools: an array of non-empty strings, or the default. */
function toolList(config) {
  const value = config?.finalTools ?? DEFAULT_FINAL_TOOLS
  if (!Array.isArray(value) || value.some((t) => typeof t !== 'string' || t === '')) {
    throw new Error('tool-call-flood-guard: finalTools must be an array of tool names')
  }
  return value
}

/**
 * The limits in force for a preset: the config's own values, with the preset's overrides on top.
 * An unknown preset name throws (callers decide whether that is fatal).
 */
export function resolveLimits(config, presetName = 'normal') {
  const presets = { ...BUILTIN_PRESETS, ...(config?.presets ?? {}) }
  if (!Object.hasOwn(presets, presetName)) {
    throw new Error(`tool-call-flood-guard: unknown preset '${presetName}' (known: ${Object.keys(presets).join(', ')})`)
  }
  const merged = { ...config, ...presets[presetName] }
  return {
    maxCallsPerStep: positiveInt(merged, 'maxCallsPerStep'),
    maxIdenticalPerStep: positiveInt(merged, 'maxIdenticalPerStep'),
    maxIdenticalAcrossSteps: positiveInt(merged, 'maxIdenticalAcrossSteps'),
    window: positiveInt(merged, 'window'),
    maxStepsPerTurn: nonNegativeInt(merged, 'maxStepsPerTurn'),
    finalWriteReserve: nonNegativeInt(merged, 'finalWriteReserve'),
    finalTools: toolList(merged),
  }
}

/** Where the active preset is read from: the config's `modeFile`, the default under ~/.dsh, or nothing (false). */
export function modeFilePath(config, home = os.homedir()) {
  if (config?.modeFile === false) return undefined
  if (config?.modeFile !== undefined && typeof config.modeFile !== 'string') {
    throw new Error('tool-call-flood-guard: modeFile must be a path or false')
  }
  return config?.modeFile || path.join(home, '.dsh', 'loop-mode')
}

/** The first line of the mode file, trimmed, or undefined when there is no usable file. */
export function readMode(file, fsApi = fs) {
  if (file === undefined) return undefined
  try {
    const line = fsApi.readFileSync(file, 'utf8').split(/\r?\n/)[0].trim()
    return line === '' ? undefined : line
  } catch {
    return undefined
  }
}

/** Deep key-sort so argument objects differing only in key order compare equal. */
function sortJson(value) {
  if (Array.isArray(value)) return value.map(sortJson)
  if (value !== null && typeof value === 'object') {
    const sorted = {}
    for (const key of Object.keys(value).sort()) sorted[key] = sortJson(value[key])
    return sorted
  }
  return value
}

/** Identity of one call: tool name plus canonical arguments. */
export function callKey(toolName, args) {
  return JSON.stringify([toolName, JSON.stringify(sortJson(args))])
}

/**
 * The per-step decision, separated from cordis wiring so it can be tested.
 * @returns a deny reason, or undefined to let the call through.
 */
export function judge(state, key, limits) {
  state.calls += 1
  const seen = (state.seen.get(key) ?? 0) + 1
  state.seen.set(key, seen)
  if (seen > limits.maxIdenticalPerStep) {
    state.denied += 1
    return 'Skipped: identical to an earlier call in this same reply, which already ran '
      + '-- its result is above. Do not repeat it; use that result or change the arguments.'
  }
  // Only calls that run count toward the cap: denied duplicates must not
  // crowd out distinct calls later in the same reply.
  if (state.ran >= limits.maxCallsPerStep) {
    state.denied += 1
    return `Skipped: this reply already ran ${limits.maxCallsPerStep} tool calls, the `
      + 'per-reply limit. Review the results so far, then continue in your next reply.'
  }
  state.ran += 1
  return undefined
}

/** Fresh per-turn state for the limits that span replies. */
export function newTurnState(turn) {
  return { turn, steps: 0, recent: [], reserved: 0 }
}

/**
 * The cross-reply decision for a call that passed the per-reply limits: has
 * this exact call already run `maxIdenticalAcrossSteps` times among the last
 * `window` calls? A denied call is not remembered, so the block ends once the
 * earlier copies age out of the window.
 * @returns a deny reason, or undefined to let the call through.
 */
export function judgeAcrossSteps(turnState, key, limits) {
  const same = turnState.recent.filter((k) => k === key).length
  if (same >= limits.maxIdenticalAcrossSteps) {
    return `Skipped: you have already run this exact call ${same} times in your recent steps `
      + 'with the same arguments. Repeating it will not give a different answer. '
      + 'Stop, say what you found and what is blocking you, or try a different approach.'
  }
  turnState.recent.push(key)
  if (turnState.recent.length > limits.window) turnState.recent.shift()
  return undefined
}

/** True once a turn has used its step budget (a budget of 0 is never used up). */
export function overBudget(turnState, limits) {
  return limits.maxStepsPerTurn !== 0 && turnState.steps > limits.maxStepsPerTurn
}

/** The final-write reserve still unused in this turn. */
export function reserveLeft(turnState, limits) {
  return Math.max(0, (limits.finalWriteReserve ?? 0) - turnState.reserved)
}

/** The wrap-up message once a turn has used its step budget, or undefined while within it. */
export function budgetReason(turnState, limits) {
  if (!overBudget(turnState, limits)) return undefined
  const left = reserveLeft(turnState, limits)
  const tools = (limits.finalTools ?? DEFAULT_FINAL_TOOLS).join(' or ')
  const reserve = left > 0
    ? `You may still use ${tools} ${left} more time${left === 1 ? '' : 's'} to save your results. `
    : ''
  return `Skipped: this turn has used its budget of ${limits.maxStepsPerTurn} steps. `
    + (left > 0 ? 'Do not call other tools. ' : 'Do not call more tools. ') + reserve
    + 'Write your answer now with what you have, and say what is unfinished.'
}

/** Fresh per-step state. */
export function newState() {
  return { calls: 0, ran: 0, denied: 0, seen: new Map() }
}

export function apply(ctx, config) {
  let active = config?.preset ?? 'normal'
  let limits = resolveLimits(config, active)
  const modeFile = modeFilePath(config)
  let warned
  const states = new WeakMap()
  const turns = new WeakMap()
  const describe = () => `${limits.maxCallsPerStep} calls/reply, identical x${limits.maxIdenticalPerStep}; `
    + `identical x${limits.maxIdenticalAcrossSteps} in the last ${limits.window} calls; ${limits.maxStepsPerTurn || 'no'} step budget`
  console.log(`tool-call-flood-guard active [preset ${active}] (${describe()})`)

  /** Pick up a change of the active preset from the mode file; an unknown name keeps the current limits and warns once. */
  const refresh = () => {
    const wanted = readMode(modeFile) ?? config?.preset ?? 'normal'
    if (wanted === active) return
    try {
      limits = resolveLimits(config, wanted)
      active = wanted
      warned = undefined
      console.log(`tool-call-flood-guard: preset ${active} (${describe()})`)
    } catch (error) {
      if (warned !== wanted) console.log(`${error.message}; keeping preset ${active}`)
      warned = wanted
    }
  }

  // Waterfall: allow MUST delegate through next() so later listeners
  // (permissions, approval) still decide; a deny short-circuits on purpose.
  ctx.on('tools/pre-execute', async (exec, next) => {
    // Direct ctx.tools.execute() callers have no agent and no reply to flood.
    if (!exec.agent) return next()
    let state = states.get(exec.agent)
    if (state === undefined) {
      state = newState()
      states.set(exec.agent, state)
    }
    const key = callKey(exec.name, exec.arguments)
    const turnState = turns.get(exec.agent) ?? newTurnState(undefined)
    turns.set(exec.agent, turnState)
    // Past the step budget only the final-write reserve gets through, and only for the final tools.
    if (overBudget(turnState, limits)) {
      if (limits.finalTools.includes(exec.name) && reserveLeft(turnState, limits) > 0) {
        turnState.reserved += 1
        return next()
      }
      return { kind: 'deny', reason: budgetReason(turnState, limits) }
    }
    const reason = judge(state, key, limits) ?? judgeAcrossSteps(turnState, key, limits)
    if (reason === undefined) return next()
    return { kind: 'deny', reason }
  })

  // A new model step is a new reply: reset, and report what the last one did.
  ctx.on('agent/pre-step', ({ agent, turn }, next) => {
    refresh()
    let turnState = turns.get(agent)
    if (turnState === undefined || turnState.turn !== turn) {
      turnState = newTurnState(turn)
      turns.set(agent, turnState)
    }
    turnState.steps += 1
    const state = states.get(agent)
    if (state !== undefined && state.denied > 0) {
      console.log(`tool-call-flood-guard: denied ${state.denied} of ${state.calls} calls in one reply`)
    }
    states.delete(agent)
    return next()
  })
}
