# dsh-plugins

Small plugins for [DSH (DeepSeek Harness)](https://github.com/deepseek-ai/deepseek-harness), written while running local model servers.
These are independent community plugins, not part of DSH or affiliated with its authors.
Each folder is one plugin with its own README. All but `live-model-refresh` have unit tests (`node --test <folder>/<name>.test.mjs`, Node 22). `dsh-auto` and `dsh-guard` are Windows-only and tested on DSH 0.3.0-rc.4; the others predate it.

| Plugin | What it does |
|---|---|
| [`serve-pull`](serve-pull/) | Models that a local control plane ("serve") is running show up in DSH as providers by themselves, and go when they stop. |
| [`web-search-keyless`](web-search-keyless/) | A `web_search` provider that needs no paid key by default (DuckDuckGo), with Bing (scraping, opt-in) and the Brave Search API (keyed, opt-in) as options. |
| [`live-model-refresh`](live-model-refresh/) | Keeps each provider's model list fresh and marks it `[up]` / `[down]` by probing its endpoint (DSH's own dot only means "route registered"). |
| [`tool-call-flood-guard`](tool-call-flood-guard/) | Stops a looping model from flooding the context: an identical tool call runs once per reply, repeats across replies are capped, and a turn has a step budget. |
| [`dsh-auto`](dsh-auto/) | A "DSH Auto" permission mode: escalation requests that match fixed rules (local programs, paths inside allowed folders) are approved automatically, the rest ask you; `/auto net` for time- or count-limited network access. Windows / `pwsh`. |
| [`dsh-guard`](dsh-guard/) | Blocks tool calls that name a vault folder, and in a dedicated preset anything outside the allowed folders, from one `allow.txt`. |
| [`dsh-session-delete`](dsh-session-delete/) | Adds **Delete** to a session's menu: the session is marked and archived at once, and `purge.mjs`, run while DSH is stopped, moves it to a holding folder for 14 days. Plain Archive keeps sessions. |
| [`dsh-local-plugins`](dsh-local-plugins/) | A **Local** tab on the Plugins page listing the plugins you run from your own files and folders: status, startup errors, on/off, open folder, and install from a folder. |

## Installing a plugin

1. Copy the plugin's `.mjs` file into your DSH profile folder (next to your `cordis.patch.yml`).
2. Add an `insert` block for it to `cordis.patch.yml` (each plugin's README has a copy-paste example).
3. Restart DSH.

All plugins use named exports only (the loader does `exports.default ?? exports`) and can be removed by deleting their block
from the config. On bad config, `tool-call-flood-guard` throws at load; `serve-pull` falls back to its defaults and skips entries it
cannot use, and `web-search-keyless` throws at load on an unknown engine or a missing API key.

"serve" in `serve-pull` is the author's own local control plane for LLM inference servers; it is not published. The plugin only needs
an endpoint that returns the JSON shape described in its README, so it works with anything that provides one.

## Questions, bugs and security

Questions and bug reports: open an issue. For a security problem, see [SECURITY.md](SECURITY.md) and report it privately.

## Status

Written for a personal setup and shared as is. `serve-pull`, `tool-call-flood-guard` and `web-search-keyless` have unit tests;
`live-model-refresh` has none. The plugins that read settings use `describe()`, which the code comments tie to DSH 0.1.7 or newer.
Last run by the author with DSH 0.2.1-rc.2 (October 2026); other versions are not tested, so check the DSH version you run.
