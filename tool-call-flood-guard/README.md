# tool-call-flood-guard

Stops a looping model from flooding the context with tool calls.

A model that degenerates inside one reply can emit the same tool call hundreds of times. DSH runs every call, the results fill the
context window in a single step, and the session overflows before compaction can act. This plugin is a `tools/pre-execute` listener:
calls reach it in model order, before dispatch and before any approval prompt.

## What it limits

Within one assistant step:
- an identical call (same tool, same arguments, key order ignored) runs once; later copies are denied with a one-line reason;
- at most `maxCallsPerStep` calls run; the rest are denied.

Across steps of one turn (a slow loop slips past the per-reply limits):
- the same call is denied once it has run `maxIdenticalAcrossSteps` times within the last `window` calls;
- after `maxStepsPerTurn` model steps, every further tool call is denied with a wrap-up message, so the agent has to answer. *(Draft change, 2026-10-24: the last `finalWriteReserve` calls (default 3) to the tools in `finalTools` (default `write` and `edit`) are still let through after the budget, with the wrap-up message saying so, so an agent that is cut off can still save what it has. In one observed run the budget denied the write that would have saved a finished report. They still go through permissions and approval. Set `finalWriteReserve: 0` for the old behaviour.)*

A denial becomes a short error result, so every model call still gets exactly one result and the session log replays normally.

## Config

```yaml
- insert:
    - id: tool-call-flood-guard
      name: ./tool-call-flood-guard.mjs
      config:
        maxCallsPerStep: 32          # default 64
        maxIdenticalPerStep: 1       # default 1
        maxIdenticalAcrossSteps: 4   # default 4
        window: 12                   # default 12 (calls remembered per turn)
        maxStepsPerTurn: 60          # default 60; 0 turns the step budget off
        finalWriteReserve: 3         # default 3; 0 = no calls past the budget
        finalTools: [write, edit]    # default
        preset: normal               # default; the preset active at load
        presets:                     # default none; name -> any of the limits above
          research: { maxStepsPerTurn: 200 }
        modeFile: ~/.dsh/loop-mode   # default; false ignores the file
```

All fields are optional. Bad values throw at load.

Pick `maxCallsPerStep` from your own sessions: count tool calls per reply and set the limit above what normal replies use. Replies that
hit the output-token cap with repeated calls are the runaways this is for.

## Presets and switching while DSH runs (draft, 2026-10-24)

A long research turn can need more room than a normal one. Instead of editing the profile, the active preset can be changed while the agent is working:

```
node loop-mode.mjs research     # 200 steps per turn (the rest as configured)
node loop-mode.mjs open         # no step budget; repeat limit 6 in the last 20 calls
node loop-mode.mjs normal       # the profile's own limits
node loop-mode.mjs status
node loop-mode.mjs clear        # remove the file: the configured preset applies
```

The command writes one line (the preset name) to the mode file. The plugin reads that file at the start of every model step, so the change applies on the agent's next step, and the step count so far in the turn is kept (switching back to `normal` after 80 steps means the 60-step budget is already used up). An unknown name in the file keeps the current limits and logs one warning. The loop detection (the same call repeated, too many calls in one reply) stays on in every built-in preset: only `open` loosens the repeat limit, and none of them turns it off.

What this is not: a dropdown in DSH's settings page. These plugins declare no settings schema, so DSH does not build a form for them; a real dropdown would need a client plugin. The file and the command are the simplest thing that changes limits without a restart.

## Tests

```
node --test        # in this folder: the original tests and the 2026-10-24 additions
```
