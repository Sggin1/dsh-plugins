# dsh-plugins

Small plugins for [DSH (DeepSeek Harness)](https://github.com/deepseek-ai/deepseek-harness), written while running local model servers.
These are independent community plugins, not part of DSH or affiliated with its authors.
Each folder contains one plugin and its README. Check that README for platform and DSH version requirements.

| Plugin | What it does |
|---|---|
| [`serve-pull`](serve-pull/) | Models that a local control plane ("serve") is running show up in DSH as providers by themselves, and go when they stop. |
| [`web-search-keyless`](web-search-keyless/) | A `web_search` provider that needs no paid key by default (DuckDuckGo), with Bing (scraping, opt-in) and the Brave Search API (keyed, opt-in) as options. |
| [`live-model-refresh`](live-model-refresh/) | Keeps each provider's model list fresh and marks it `[up]` / `[down]` by probing its endpoint (DSH's own dot only means "route registered"). |
| [`tool-call-flood-guard`](tool-call-flood-guard/) | Stops a looping model from flooding the context: an identical tool call runs once per reply, repeats across replies are capped, and a turn has a step budget. |
| [`dsh-auto`](dsh-auto/) | A "DSH Auto" permission mode: escalation requests that match fixed rules (local programs, paths inside allowed folders) are approved automatically, the rest ask you; `/auto net` for time- or count-limited network access. Windows / `pwsh`. |
| [`dsh-guard`](dsh-guard/) | Blocks tool calls that name a vault folder, and in a dedicated preset anything outside the allowed folders, from one `allow.txt`. |
| [`dsh-session-delete`](dsh-session-delete/) | Adds **Delete** to a session's menu: the session is marked and archived at once, and `purge.mjs`, run while DSH is stopped, moves it to a holding folder for 14 days. Plain Archive keeps sessions. |
| [`dsh-handoff`](dsh-handoff/) | Type `/handoff` to check or maintain the project and park or continue in a fresh session. DSH Web 0.3.0-rc.4. |
| [`dsh-local-plugins`](dsh-local-plugins/) | A **Local** tab on the Plugins page listing the plugins you run from your own files and folders: status, startup errors, on/off, open folder, and install from a folder. |

## Installing a plugin

**Local bundles** such as `dsh-handoff`, `dsh-local-plugins` and `dsh-session-delete` include a package.json. In DSH Web, open **Plugins → Add plugin**, install the local plugin folder and reload the page.

**Single-file plugins** use the profile configuration below.

1. Copy the plugin's `.mjs` file into your DSH profile folder (next to your `cordis.patch.yml`).
2. Add an `insert` block for it to `cordis.patch.yml` (each plugin's README has a copy-paste example).
3. Restart DSH.

Single-file plugins can be removed by deleting their block
from the config. On bad config, `tool-call-flood-guard` throws at load; `serve-pull` falls back to its defaults and skips entries it
cannot use, and `web-search-keyless` throws at load on an unknown engine or a missing API key.

"serve" in `serve-pull` is the author's own local control plane for LLM inference servers; it is not published. The plugin only needs
an endpoint that returns the JSON shape described in its README, so it works with anything that provides one.

## Questions, bugs and security

Questions and bug reports: open an issue. For a security problem, see [SECURITY.md](SECURITY.md) and report it privately.

## Testing

Run `node --test` from the repository root. Put PowerShell 7 (`pwsh`) on PATH for the Windows command tests. Without it, six tests skip.

The handoff tests simulate DSH sessions. The plugin was also exercised in DSH Web 0.3.0-rc.4 on Windows. See [the handoff guide](dsh-handoff/) for the difference between Park and Go and how to stop a sequence.
