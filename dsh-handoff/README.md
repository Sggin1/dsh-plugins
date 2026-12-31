# DSH Handoff

Type `/handoff` in a DSH Web project chat and pick an operation, or type its full name, for example `/handoff check`. Each operation opens a confirmation. Cancel before submitting to send nothing.

| Command | Result |
| --- | --- |
| `/handoff init` | Ask the current agent about the project, review its answers and confirm the local record. |
| `/handoff check` | Ask for a read-only assessment of code, docs, TODOs and Git. |
| `/handoff lint` | Use existing project checks, fix routine issues and verify. |
| `/handoff docs` | Reconcile documentation and TODOs and update the configured handoff document. |
| `/handoff git` | Inspect local changes and commit completed work on the current branch. |
| `/handoff all` | Run lint, docs and Git in order in the current conversation. |
| `/handoff fresh` | Open a blank chat without housekeeping. Optionally update progress in the existing local record first. |
| `/handoff quick` | Have the current agent wrap up, commit completed work locally and open one fresh chat. |
| `/handoff auto` | Save progress here. Run routine maintenance and local commits in a new chat. Open a fresh chat. |
| `/handoff full` | Save progress here. Run project-wide maintenance and local commits, verify in another fresh chat, then open a fresh chat. |

## Project record

Run `/handoff init` in the conversation that knows the project.

1. **Questions** - Review the ten prompts covering the handoff document, plan, task file, section, instructions, objective, completed work, next step, restrictions and status. Edit the wording to fit the project.
2. **Ask agent** - The current agent receives a read-only discovery request. It uses the conversation and targeted document reads to propose settings. No configuration write is requested at this stage. The question and response stay in the chat.
3. **Review** - Correct any proposed values. Use workspace-relative document paths. Choose **Back** to change the questions and ask again, or **Cancel** to discard the proposal. An unknown objective or next step defaults to unclear.
4. **Confirm** - The agent saves the questions and approved values to the local record. The plugin compares the result with the confirmed form. A conversation or configuration change during review requires a new review.

The two agent requests use model tokens and existing DSH permissions. Read-only discovery is a prompt instruction. Init does not grant new permissions or start development. Existing records without custom questions use the defaults.

For initialized projects, `.dsh/handoff.json` stores the checkpoint. Newer verified progress can supersede an old next step. Without a record, the plugin uses HANDOFF.md as before. Invalid or incomplete JSON pauses the operation, except plain Fresh with Park which needs no record.

| JSON field | Content |
| --- | --- |
| `schemaVersion` | 1 |
| `questions` | Editable discovery questions, keyed by review field |
| `sources` | Handoff path, plan, task file, section and instruction file |
| `continuation` | Objective, status, completed work, next authorized action, outstanding approvals |
| `lastRun` | Success ID, operation, ISO completion time, HEAD, working tree, scope, docs, lint, tests and exceptions |

Init, Lint, Docs, Git, All, Quick, Auto and Full replace the latest run. Full finishes with a verification entry covering the maintenance results and independent checks. Check stays read-only. The plugin matches the success marker with the saved run ID, operation and configured paths. Results, Git details and timestamps are agent-reported.

**Fresh progress update** is off by default. Select it before Park or Go to have the outgoing agent refresh only `continuation.completed`, `continuation.next` and `continuation.status`. It needs an initialized record and an existing conversation. It requires no document layout. The agent must preserve the objective, approvals, configuration and last verification results. The plugin rereads the record and stops before switching chats on unexpected edits. It cannot undo an agent write.

Use `awaiting_direction` with an empty next step when the authorized work is done and proposed follow-ups need a choice. Go asks for direction whenever status is not ready. A progress update does not rerun verification or change its timestamp.

The agent must keep the record untracked. In a Git repository it checks the local exclude rules and, if needed, adds the specific workspace record to Git's local info/exclude file. It must stop if the record is tracked or safe exclusion is denied. Never force-add the record. Verify with `git check-ignore .dsh/handoff.json`. Keep secrets out of both the record and the handoff document.

## Park and Go

Fresh, Quick, Auto and Full offer two destinations. Go has keyboard focus when the dialog opens. Press **Enter** for Go, **Shift+Tab** then **Enter** for Park, or **Escape** to cancel. **Park** leaves the last chat idle without sending a prompt. **Go** asks that chat to read the checkpoint and continue only the existing objective. Fresh with Go needs a valid project record or a nonempty HANDOFF.md. Run Docs first if needed. DSH can reuse an unused blank chat. Previous conversations stay available. The plugin does not manage the inference server's KV cache.

**Quick** runs one wrap-up turn in the current chat. The agent reviews the diff, reuses recent results for unchanged work, runs focused checks for gaps and updates the handoff. It commits verified changes on the current branch and updates the local record if initialized. It reports what ran, what was reused and what was skipped. Unrelated warnings stay out of scope. Failed relevant checks or unclear ownership should stop the agent before committing. Quick requires enough remaining context for that turn.

Handoff writers put **Continuation state** first in HANDOFF.md. It records the authorized objective, verified progress, next task, starting file, focused check and any outstanding approvals. Older handoffs still work.

Go asks for a short visible progress update before implementation. With a clear task, the agent should continue in the same turn and verify the change. If the authorized list is complete, it should suggest next options and wait for your choice. If blocked or unsure, it should ask a focused question. These are model instructions, so the exact wording and number of tool calls can vary.

Keep the tab open and selected through Quick, Auto or Full. The maintenance report and DSH's edited-files list stay in their original chat. The plugin waits for both the completed turn and an idle session, then runs the same final transition as Fresh with your original Park or Go choice. A successful maintenance marker alone does not start development.

When the starting chat has a title, new untitled chats inherit it with a local `_YYYYMMDD_HHmm` suffix. Intermediate chats add `_auto`, `_full` or `_verify`. Repeated handoffs replace the previous suffix. DSH controls sorting and may show a parked chat as New Session until its first message.

Each automated stage waits for the turn to finish and the model to include a generated success line. Auto and Full require the initial save to refresh the handoff. Quick accepts a handoff that was already current. The plugin stops if a stage fails, the handoff becomes unavailable, or the destination contains a draft. A missing success line can pause the workflow even after a successful task. Check the last response before retrying.

**Stop next steps** cancels the remaining sequence. Use DSH's own Stop control to interrupt work already submitted. There is no rollback. If you reload the same tab during Quick, Auto maintenance or Full verification, the plugin checks a short-lived sessionStorage receipt against the selected chat and completed turn. It can offer Fresh for confirmation without repeating maintenance. The receipt contains a session ID, sequence number, marker, record mode and expiration only. Other interruptions can end the sequence. If maintenance already succeeded, use `/handoff fresh` and choose Go or Park.

## Scope

Maintenance runs through visible agent prompts. Local-only work, read-only checks, safe fixes, and limits on Git actions are instructions to the model. DSH permissions and project hooks still apply. This plugin adds no sandbox and grants no permissions. Review changes and commits. The plugin itself runs no shell commands. Edit the instructions near the top of client.js to adjust them.

## Install and test

For DSH Web 0.3.0-rc.4, install this folder as a local bundle through Plugins, then reload the page. No core patches or extra dependencies. Run `node --test client.test.js` from this folder for the simulated session tests.
