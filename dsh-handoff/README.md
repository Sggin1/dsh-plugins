# DSH Handoff

Type `/handoff` in a DSH Web project chat and pick an operation, or type its full name, for example `/handoff check`. Each operation opens a confirmation. Cancel sends nothing.

| Command | Result |
| --- | --- |
| `/handoff check` | Ask for a read-only assessment of code, docs, TODOs and Git. |
| `/handoff lint` | Use existing project checks, fix routine issues and verify. |
| `/handoff docs` | Reconcile documentation and TODOs and write a concise root HANDOFF.md. |
| `/handoff git` | Inspect local changes and commit completed work on the current branch. |
| `/handoff all` | Run lint, docs and Git in order in the current conversation. |
| `/handoff fresh` | Open a blank chat in this workspace without housekeeping. |
| `/handoff auto` | Save progress here. Run routine maintenance and local commits in a new chat. Open a fresh chat. |
| `/handoff full` | Save progress here. Run project-wide maintenance and local commits, verify in another fresh chat, then open a fresh chat. |

## Park and Go

Fresh, Auto and Full offer two destinations. **Park** leaves the last chat idle without sending a prompt. **Go** asks that chat to read HANDOFF.md and continue only the existing objective. Fresh with Go needs an existing nonempty handoff. Run Docs first if needed. DSH can reuse an unused blank chat. Previous conversations stay available. The plugin does not manage the inference server's KV cache.

Keep the tab open and selected through Auto or Full. Each automated stage waits for the turn to finish and the model to include a generated success line. The plugin checks that the initial handoff was refreshed and stops if a stage fails, the handoff becomes unavailable, or the destination contains a draft. A missing success line can pause the workflow even after a successful task. Check the last response before retrying.

**Stop next steps** cancels the remaining sequence. Use DSH's own Stop control to interrupt work already submitted. There is no rollback. Closing or reloading the tab loses the sequence.

## Scope

Maintenance runs through visible agent prompts. Local-only work, read-only checks, safe fixes, and limits on Git actions are instructions to the model. DSH permissions and project hooks still apply. This plugin adds no sandbox and grants no permissions. Review changes and commits. The plugin itself runs no shell commands. Edit the instructions near the top of client.js to adjust them.

## Install and test

For DSH Web 0.3.0-rc.4, install this folder as a local bundle through Plugins, then reload the page. No core patches or extra dependencies. Run `node --test client.test.js` from this folder for the simulated session tests.
