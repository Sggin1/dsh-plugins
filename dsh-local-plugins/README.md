# dsh-local-plugins

Adds a **Local** tab to DSH's Plugins page that lists the plugins you run from your own files and folders, which are otherwise hard to find:

- **Running from your profile:** plugins loaded from a file path in your profile's `cordis.patch.yml`.
- **Local bundles:** bundles installed from a local folder.

Each row shows:
- a status dot: green running, grey off, red failed, with the startup error printed under the row;
- the file name and folder;
- **Open folder**, which opens it in your file manager;
- an on/off switch, which uses DSH's own Plugin Manager, so DSH writes the change to `cordis.patch.yml`.

**Install from folder** installs a bundle folder through the Plugins page's own install dialog. The box starts in the folder your other local bundles are linked from.

## Install

In DSH, open **Plugins → Add plugin**, paste the full path of this folder into the package box, and install. Then hard-reload the page.

## Limits

- Tested on Windows with DSH 0.3.0-rc.4.
- Rows that belong to an agent preset (rather than the profile) are not listed.
- The tab cannot list folders you have not installed yet; use **Open plugins folder** to browse them.
- Commit or back up `cordis.patch.yml` before toggling: DSH rewrites that file when you switch a plugin.
