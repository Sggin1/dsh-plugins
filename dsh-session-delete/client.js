// dsh-session-delete (Client): "Delete" in a session's menu.
// DSH has no delete, and a running DSH keeps session files locked, so Delete marks and hides now and purge.mjs (run
// while DSH is stopped, e.g. by your launcher) removes the files. The mark is the title prefix
// below, written through DSH's own rename; the hide is DSH's own archive. Unarchiving and renaming cancels a delete.
// The confirm dialog is DSH's own Modal, drawn in the shell overlay like the Rename dialog, so it follows the theme.
window.__ModuleLoader__.load({
  id: '@local/dsh-session-delete',
  factory(require) {
    const React = require('react')
    const { Modal, Button } = require('@deepseek-ai/dsh-client-ui-primitives/client')
    const h = React.createElement
    const MARK = '[deleted] '

    // The one pending dialog: { sessionId, title, busy, error } or null.
    let pending = null
    const listeners = new Set()
    const set = (next) => { pending = next; for (const l of listeners) l() }
    const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l) }

    return {
      inject: ['contextMenus', 'slots', 'remote', 'remote.session', 'sessions', 'workspaces', 'uiWorkspace', 'locale'],
      apply(ctx) {
        const archived = id => ctx.workspaces.list.getSnapshot().archivedSessionIds.includes(id)

        const remove = async ({ sessionId, title }) => {
          if (!title.startsWith(MARK)) {
            const next = (MARK + title).slice(0, 200)
            // Same path as DSH's own Rename dialog; the plain Remote call is the fallback.
            const renamed = ctx.sessions?.using
              ? await ctx.sessions.using(sessionId, { source: 'workspaceOperation' }, ref => ref.binding.session.rename(next))
              : await ctx.remote.session.rename({ sessionId, title: next })
            if (renamed && renamed.ok === false) throw new Error(renamed.error?.message ?? 'rename refused')
          }
          if (!archived(sessionId)) await ctx.uiWorkspace.archiveSession(sessionId)
        }

        function DeleteDialog() {
          const req = React.useSyncExternalStore(subscribe, () => pending)
          if (req === null) return null
          const close = () => { if (!req.busy) set(null) }
          const confirm = () => {
            set({ ...req, busy: true, error: null })
            remove(req).then(() => set(null)).catch((error) => {
              console.error('[dsh-session-delete]', error)
              set({ ...req, busy: false, error: `${error?.message ?? error}. If the session is still working, stop it and try again.` })
            })
          }
          return h(Modal, {
            open: true, onClose: close, closeLabel: 'Close',
            title: 'Delete session?',
            description: `"${req.title}" is hidden now and removed from disk the next time DSH starts `
              + '(kept 14 days in a holding folder in case you need it back).',
            footer: h(React.Fragment, null,
              h(Button, { variant: 'outline', disabled: req.busy, onClick: close }, 'Cancel'),
              h(Button, { variant: 'outline', disabled: req.busy, onClick: confirm,
                style: { color: 'var(--dsh-color-danger, #e5534b)' } }, req.busy ? 'Deleting…' : 'Delete')),
          }, req.error ? h('p', { style: { color: 'var(--dsh-color-danger, #e5534b)', margin: 0 } }, req.error) : null)
        }

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay', id: 'dsh-session-delete.confirm',
        }, DeleteDialog))

        ctx.effect(() => ctx.contextMenus.register({
          id: 'session.delete', target: 'session', order: 610,
          observe: () => [ctx.workspaces.list, ctx.locale],
          resolve: target => [{
            id: 'delete', label: 'Delete', icon: { key: 'workspace.delete' }, afterContent: true,
            run: () => { set({ sessionId: target.sessionId, title: target.displayTitle || 'Untitled', busy: false, error: null }) },
          }],
        }), 'dsh-session-delete: session menu')
      },
    }
  },
})
