// dsh-local-plugins (Client): a "Local" tab on the Plugins page listing our own plugins.
// Data comes from DSH's own Plugin Manager (listPlugins / listBundles / setPluginEnabled / setBundleEnabled);
// installs go through the Plugins page's own install dialog; "Open folder" uses DSH's desktopFiles reveal.
// The install box starts in the folder your other local bundles are linked from (or empty when there are none).
window.__ModuleLoader__.load({
  id: '@local/dsh-local-plugins',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const isLocalModule = m => /^(\.\.?\/|file:|[A-Za-z]:[\\/]|\/|@local\/)/.test(m)
    // A file path for a module specifier or bundle source, or undefined when it has none.
    const pathOf = (spec) => {
      if (!spec) return undefined
      let s = String(spec)
      if (s.startsWith('file:///')) s = decodeURIComponent(s.slice(8))
      else s = s.replace(/^(link|file):(?=[A-Za-z]:)/, '')
      if (!/^[A-Za-z]:[\\/]/.test(s)) return undefined
      return s.replace(/\//g, '\\')
    }
    // Display text from DSH's LocalizedText: a plain string or { en, zh, ... }.
    const text = (v) => {
      if (typeof v === 'string') return v
      if (v && typeof v === 'object') { const t = v.en ?? Object.values(v).find(x => typeof x === 'string'); if (typeof t === 'string') return t }
      return undefined
    }
    const baseName = p => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop()
    const parentOf = p => p.replace(/[\\/]+$/, '').replace(/[\\/][^\\/]*$/, '')
    const titleOf = (meta, fallback) => text(meta?.title) || String(fallback)
    const unwrap = (r) => {
      if (r && typeof r === 'object' && 'ok' in r) { if (!r.ok) throw new Error(r.error?.message ?? 'refused'); return r.value }
      return r
    }

    const S = {
      wrap: { padding: '8px 0 24px', display: 'flex', flexDirection: 'column', gap: 18, fontSize: 13 },
      head: { fontWeight: 600, fontSize: 13, margin: '0 0 6px', opacity: 0.85 },
      card: { border: '1px solid var(--dsh-border, rgba(127,127,127,.25))', borderRadius: 8, overflow: 'hidden' },
      row: { display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', borderTop: '1px solid var(--dsh-border, rgba(127,127,127,.15))' },
      dot: c => ({ width: 8, height: 8, borderRadius: 4, background: c, flex: 'none' }),
      name: { fontWeight: 500, minWidth: 150 },
      path: { flex: 1, opacity: 0.6, fontFamily: 'var(--dsh-font-mono, monospace)', fontSize: 11.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      err: { color: '#e5534b', fontSize: 12, padding: '0 12px 8px 30px', whiteSpace: 'pre-wrap' },
      btn: { font: 'inherit', fontSize: 12, padding: '3px 10px', borderRadius: 6, border: '1px solid rgba(127,127,127,.35)', background: 'transparent', color: 'inherit', cursor: 'pointer' },
      input: { flex: 1, font: 'inherit', fontSize: 12.5, padding: '5px 8px', borderRadius: 6, border: '1px solid rgba(127,127,127,.35)', background: 'transparent', color: 'inherit' },
      note: { opacity: 0.6, fontSize: 12 },
    }

    const phaseColor = (p) => p.diagnostic ? '#e5534b' : !p.enabled ? '#8b8b8b' : /run|active|ready|loaded/i.test(String(p.fiberPhase)) ? '#3fb950' : '#d29922'

    function Toggle({ on, disabled, onChange, label }) {
      return h('button', { type: 'button', role: 'switch', 'aria-checked': on, 'aria-label': label, disabled,
        title: on ? 'On: click to turn off' : 'Off: click to turn on',
        onClick: () => onChange(!on),
        style: { flex: 'none', width: 34, height: 20, borderRadius: 10, border: 'none', padding: 2, cursor: disabled ? 'default' : 'pointer',
          background: on ? 'var(--dsh-color-accent, #3b82f6)' : 'rgba(127,127,127,.35)', opacity: disabled ? 0.5 : 1,
          transition: 'background .15s' } },
        h('span', { style: { display: 'block', width: 16, height: 16, borderRadius: 8, background: '#fff',
          transform: on ? 'translateX(14px)' : 'none', transition: 'transform .15s' } }))
    }

    function LocalTab(props) {
      const ctx = props.ctx
      const [data, setData] = React.useState({ loading: true })
      const [busy, setBusy] = React.useState('')
      const [path, setPath] = React.useState(null)
      const [msg, setMsg] = React.useState('')

      const load = React.useCallback(async () => {
        try {
          const [plugins, bundles] = await Promise.all([
            ctx.remote.pluginManager.listPlugins().then(unwrap),
            ctx.remote.pluginManager.listBundles({}).then(unwrap),
          ])
          setData({ plugins: (plugins ?? []).filter(p => isLocalModule(p.moduleName) && !String(p.moduleName).startsWith('@local/')),
            bundles: (bundles ?? []).filter(b => !b.official && (String(b.name).startsWith('@local/') || pathOf(b.source))) })
        } catch (e) { setData({ error: String(e?.message ?? e) }) }
      }, [ctx])
      React.useEffect(() => {
        void load()
        return ctx.remote.$on('plugin-manager/changed', () => { void load() })
      }, [load])

      const act = async (key, fn) => {
        setBusy(key); setMsg('')
        try {
          const v = unwrap(await fn())
          if (v?.application === 'restart-required') setMsg('Saved; DSH needs a restart for this one.')
        } catch (e) { setMsg(`Failed: ${e?.message ?? e}`) }
        setBusy(''); void load()
      }
      const reveal = async (p) => {
        try { unwrap(await ctx.remote.desktopFiles.open({ path: p, action: 'reveal' })) }
        catch (e) { setMsg(`Could not open ${p}: ${e?.message ?? e}`) }
      }
      const pluginsDir = (data.bundles ?? []).map(b => pathOf(b.source)).filter(Boolean).map(parentOf)[0]
      const box = path ?? (pluginsDir ? pluginsDir + '\\' : '')
      const openBtn = p => p ? h('button', { type: 'button', style: S.btn, title: p, onClick: () => { void reveal(p) } }, 'Open folder') : null

      if (data.loading) return h('div', { style: S.wrap }, h('div', { style: S.note }, 'Reading plugins…'))
      if (data.error) return h('div', { style: S.wrap }, h('div', { style: S.err }, data.error))

      const pluginRows = data.plugins.map(p => {
        const file = pathOf(p.moduleName)
        const name = titleOf(p.meta, String(p.moduleName).split(/[\\/]/).pop().replace(/\.(m?js|ts)$/, ''))
        return h(React.Fragment, { key: p.entryId },
          h('div', { style: S.row },
            h('span', { style: S.dot(phaseColor(p)), title: String(p.fiberPhase) }),
            h('span', { style: S.name }, name),
            h('span', { style: S.path, title: file ?? p.moduleName }, file ? `${baseName(file)}  ·  ${parentOf(file)}` : p.moduleName),
            openBtn(file),
            p.readOnlyReason ? h('span', { style: S.note, title: p.readOnlyReason }, 'fixed')
              : h(Toggle, { on: p.enabled, label: name, disabled: busy !== '', onChange: on => act(p.entryId, () => ctx.remote.pluginManager.setPluginEnabled(p.entryId, on)) })),
          p.diagnostic ? h('div', { style: S.err }, String(p.diagnostic)) : null)
      })
      const bundleRows = data.bundles.map(b => h(React.Fragment, { key: b.name },
        h('div', { style: S.row },
          h('span', { style: S.dot(b.error ? '#e5534b' : b.enabled ? '#3fb950' : '#8b8b8b') }),
          h('span', { style: S.name }, titleOf(b.meta, b.name)),
          h('span', { style: S.path, title: `${b.name}\n${b.source ?? ''}` }, pathOf(b.source) ? `${baseName(pathOf(b.source))}  ·  ${parentOf(pathOf(b.source))}` : (b.source ?? b.name)),
          openBtn(pathOf(b.source)),
          h('button', { type: 'button', style: S.btn, onClick: () => props.openPackage(b.name) }, 'Details'),
          h(Toggle, { on: b.enabled, label: titleOf(b.meta, b.name), disabled: busy !== '' || b.readOnlyReason !== undefined,
            onChange: on => act(b.name, () => ctx.remote.pluginManager.setBundleEnabled(b.name, on)) })),
        b.error ? h('div', { style: S.err }, String(b.error.message ?? JSON.stringify(b.error))) : null))

      const install = () => {
        const spec = box.trim().replace(/[\\/]+$/, '')
        if (!/^([A-Za-z]:[\\/]|\/)/.test(spec) || spec === pluginsDir) { setMsg('Enter the full path of one plugin folder.'); return }
        props.install({ spec, title: spec.split(/[\\/]/).pop(), version: 'local' })
      }

      return h('div', { style: S.wrap },
        h('div', null,
          h('div', { style: S.head }, `Running from your profile (${data.plugins.length})`),
          h('div', { style: S.card }, data.plugins.length ? pluginRows : h('div', { style: S.row }, h('span', { style: S.note }, 'None')))),
        h('div', null,
          h('div', { style: S.head }, `Local bundles (${data.bundles.length})`),
          h('div', { style: S.card }, data.bundles.length ? bundleRows : h('div', { style: S.row }, h('span', { style: S.note }, 'None')))),
        h('div', null,
          h('div', { style: S.head }, 'Install from folder'),
          h('div', { style: { display: 'flex', gap: 8 } },
            h('input', { style: S.input, value: box, placeholder: 'Full path of a plugin folder', spellCheck: false, onChange: e => setPath(e.target.value),
              onKeyDown: e => { if (e.key === 'Enter') install() } }),
            h('button', { type: 'button', style: S.btn, onClick: install }, 'Install'),
            pluginsDir ? h('button', { type: 'button', style: S.btn, onClick: () => { void reveal(pluginsDir) } }, 'Open plugins folder') : null),
          h('div', { style: { ...S.note, marginTop: 6 } }, 'A folder with a package.json that declares a DSH bundle. Single-file plugins (like dsh-auto) are added in cordis.patch.yml instead.')),
        msg ? h('div', { style: S.note }, msg) : null)
    }

    // Shows a render error in the tab instead of a blank panel.
    class Guard extends React.Component {
      constructor(p) { super(p); this.state = { error: null } }
      static getDerivedStateFromError(error) { return { error } }
      componentDidCatch(error) { console.error('[dsh-local-plugins]', error) }
      render() {
        return this.state.error
          ? h('div', { style: S.err }, `Local tab failed to draw: ${this.state.error?.message ?? this.state.error}`)
          : this.props.children
      }
    }

    return {
      inject: ['slots', 'remote', 'remote.pluginManager', 'remote.desktopFiles'],
      apply(ctx) {
        const Tab = props => h(Guard, null, h(LocalTab, { ...props, ctx }))
        ctx.slots.inject('plugins.tab', () => ctx.slots.register({
          name: 'plugins.tab', id: 'local', label: () => 'Local', order: 50,
        }, Tab))
      },
    }
  },
})
