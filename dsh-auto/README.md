# dsh-auto

A "DSH Auto" permission mode: escalation requests that match a fixed set of rules are approved automatically, and everything else
asks you as usual. Every decision is logged with its reason.

Written for Windows with the `pwsh` tool, and tested only on DSH 0.3.0-rc.4 on one machine. Treat it as a draft.

## How it works

In DSH's `workspace-write` sandbox, a command that needs more access fails, and the model retries it with `sandbox_permissions`.
That retry becomes an approval request. This plugin answers `approval/request` before the human prompt, but only in sessions whose
permission preset is `dsh-auto`; in any other mode it does nothing. Outside those requests the sandbox works as before.

It approves:
- `write` / `edit` of a file inside the session folder or an allowed folder (see below), and not inside a protected folder;
- `pwsh` commands where every command is a known local program or cmdlet (python, ruff, pytest, node, ffmpeg, git status/diff/log,
  Get-ChildItem, Copy-Item, ...) and every absolute or `..` path stays inside those folders.

Commands are read with PowerShell's own parser (`dsh-auto-parse.ps1`, `Parser::ParseInput`; it never runs the command), so commands
inside script blocks, `$(...)` and pipelines are seen.

It still asks for:
- network and install commands (curl, Invoke-WebRequest, pip, npm, uv add, git push, ...), unless `/auto net` is on (below);
- Invoke-Expression, Start-Process, other shells, registry, ACL and service tools;
- recursive deletes, `python -c`, `$env:` / `$HOME` paths, URLs, static .NET calls outside a short safe list;
- a command name computed at run time, anything the parser rejects, and every other tool.

Any error inside the plugin also means "ask", never "allow".

## Commands

| Command | Effect |
|---|---|
| `/auto on` / `/auto off` | switch this session to `dsh-auto` / back to `workspace-write` |
| `/auto status` | counts for this session, network state, log path |
| `/auto log` | the last 20 decisions with their reasons |
| `/auto net on` / `off` | fetch-only network commands (curl, wget, Invoke-WebRequest/RestMethod, git fetch/pull/clone/ls-remote) approved for the session / ask again |
| `/auto net 15m` / `2h` / `5` | the same for a time or a number of requests |

Network state is per session and resets when DSH restarts. Installs, git push and fetch-into-run (`curl ... \| iex`) always ask.

## Config

Add the preset to your existing `permission` presets, and insert the plugin:

```yaml
# under the permission-presets row's config.presets:
dsh-auto:
  name: DSH Auto
  description: Workspace sandbox. Rule-matched requests are approved automatically; the rest ask you.
  sandbox: workspace-write
  approval: ask

- insert:
    - id: dsh-auto
      name: ./dsh-auto.mjs
      config:
        allowFile: D:\Work\allow.txt      # default: env DSH_ALLOW_FILE, else <DSH_HOME>/allow.txt
        uvxTools: [ruff]                  # tools `uvx <tool>` may run (default [ruff])
        extraPrograms: [magick]           # more program names to treat as local
        offPreset: workspace-write        # what /auto off switches to (default)
        pwsh: pwsh                        # PowerShell used to parse (default: pwsh on PATH)
```

Copy `dsh-auto.mjs` and `dsh-auto-parse.ps1` next to your `cordis.patch.yml`. The preset then shows in the Permissions picker.

Allowed folders come from the session folder, from `allow.txt` (format in [dsh-guard](../dsh-guard/)), and from the file in
`DSH_ACL_ALLOWLIST` if set. Protected folders come from `!` lines in `allow.txt` and from `DSH_GRANT_REFUSE` (semicolon-separated)
if set. The two environment variables belong to a local DSH patch; without them only `allow.txt` and the session folder count.

Decisions are appended to `<DSH_HOME>/logs/dsh-auto.jsonl`.

## Limits

- It judges what a command says, not what a program does once it runs: `python script.py` is approved, and the script can do
  whatever your user can. The sandbox still applies to the command; the approval is what lets it run with more access.
- The program list reflects one person's work (Python, Node, media tools). Review `LOCAL_PROGRAMS` before use.
- Parsing starts a `pwsh` process per request (about 0.3 s).
- Windows `pwsh` only; `bash` requests always ask.

## Tests

```
node --test dsh-auto/dsh-auto.test.mjs
```

The PowerShell cases need `pwsh` on PATH (or `DSH_AUTO_TEST_PWSH=<path to pwsh.exe>`); without it they are skipped.
