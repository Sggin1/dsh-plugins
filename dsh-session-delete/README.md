# dsh-session-delete

DSH can archive a session but not delete it. This bundle adds **Delete** to a session's right-click menu.

- **Delete** asks for confirmation in DSH's own themed dialog, then renames the session to `[deleted] <title>` and archives it, so it leaves the list at once.
- **`purge.mjs`** removes marked sessions from disk. DSH keeps session files open while it runs, so run it while DSH is stopped, for example from the script that starts DSH:

  ```
  node <path>/dsh-session-delete/purge.mjs           # dry run: lists what would go
  node <path>/dsh-session-delete/purge.mjs --apply   # moves marked sessions out and unlists them
  ```

  It only touches sessions that are archived **and** whose title starts with `[deleted] `. Plain archived sessions are kept.

Nothing is deleted outright. Each session folder moves to `<holding area>/<date>/`, and `workspace.json` is backed up there first. Holding-area days older than 14 days are removed, as are entries older than 14 days in DSH's own `~/.dsh/trash`.

To change your mind before the purge runs, unarchive the session and rename it back. After the purge, move its folder back from the holding area and restore `workspace.json` from the same day's backup.

## Settings (environment variables for purge.mjs)

| Variable | Default | Meaning |
| --- | --- | --- |
| `DSH_HOME` | `~/.dsh` | DSH data folder |
| `DSH_PURGE_HOLD` | `<DSH_HOME>/deleted-sessions` | Holding area |
| `DSH_PORT` | `3080` | The script refuses to run while something answers on this port |

## Install

In DSH, open **Plugins → Add plugin**, paste the full path of this folder into the package box, and install. Then hard-reload the page.

## Limits

Tested on Windows with DSH 0.3.0-rc.4. A session that is still running may refuse to archive; stop it and try again.
