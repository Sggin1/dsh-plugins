# dsh-guard

A folder guard for model tool calls, driven by one text file. Calls it denies are blocked outright: no approval and no other plugin
can turn the denial back into an allow (it uses `ctx.tools.guard`, which DSH treats as final).

Written for Windows, tested only on DSH 0.3.0-rc.4 on one machine. Treat it as a draft.

## allow.txt

```
# one entry per line; `#` starts a comment
D:\Work            # allowed folder (the whole tree)
!D:\Work\secrets   # vault: no tool call may name it
```

The file is re-read when it changes, so edits apply to the next tool call without a restart. The allow file itself and
`<DSH_HOME>/.credentials.yaml` are always vaults.

## Modes

- **`vaults`**: for every session. A `read`, `write`, `edit`, `apply_patch`, `glob`, `grep`, `read_image`, `pwsh` or `bash` call
  that names a vault path is denied.
- **`playground`**: meant for a dedicated agent preset. Also denies:
  - file paths outside the allowed folders;
  - shell commands whose working folder is outside, or that spell out an absolute path, a `..` path, or a profile or environment
    path (`$HOME`, `$env:...`, `~`, `%VAR%`) outside them;
  - everything file- or shell-related when the session folder is outside, or `allow.txt` is missing.

  DSH's own spill files (`%TEMP%\dsh-spill-*`, where long tool output is saved for the model) stay readable.

The model gets the reason as the call's error, so it can adjust.

## Config

```yaml
- insert:
    - id: dsh-guard
      name: ./dsh-guard.mjs
      config:
        mode: vaults
        allowFile: D:\Work\allow.txt   # default: env DSH_ALLOW_FILE, else <DSH_HOME>/allow.txt
```

For `playground`, put a second copy inside an agent preset's `plugins` list. One way is to copy the Standard preset's plugin list
from `dsh --dump-config`, give it a new `id` and `name`, drop `tool-web` if you want it offline, and add:

```yaml
      - id: dsh-guard-playground
        name: file:///C:/path/to/profile/dsh-guard.mjs
        config:
          mode: playground
          allowFile: D:\Work\allow.txt
```

The preset then shows in the New Session mode picker.

## Limits

- It reads the paths a call spells out. A script or program that opens files by itself is not seen: this narrows what the model
  can name, it is not a sandbox. Running DSH as a separate OS account is what closes that gap.
- Path detection in commands is pattern-based: a path built at run time (string joins, variables other than the profile ones) is
  not seen.
- Vault matching is by path prefix, so a vault also blocks sibling names that start with it (`D:\Work\secrets2`). That errs on the
  side of blocking.

## Tests

```
node --test dsh-guard/dsh-guard.test.mjs
```
