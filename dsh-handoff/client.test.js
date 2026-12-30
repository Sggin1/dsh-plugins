import test from 'node:test'
import assert from 'node:assert/strict'

// Load the actual browser plugin with in-memory DSH session and dialog faces.
let plugin
globalThis.window = { __ModuleLoader__: { load(module) {
  plugin = module.factory(() => ({
    createElement: (type, props, ...children) => ({ type, props, children }),
    useSyncExternalStore: (_, read) => read(),
  }))
} } }
await import('./client.js')
delete globalThis.window

function harness({ missing, failed, noMarker, busy, draft, unchanged, switched } = {}) {
  const prompts = []
  let version = missing ? 0 : 1
  let current, menu, dialog, source, opens = 0
  const workspace = { workspaceId: 'project', sessionIds: ['original'], path: 'project' }
  const bind = sessionId => {
    const entries = []
    current = {
      sessionId, ctx: { bail: () => true },
      eventSource: { getSnapshot: () => ({ entries }) },
      session: {
        projections: { faceOf: () => ({ getSnapshot: () => undefined }) },
        getSnapshot: () => ({ openState: 'open', running: busy, pendingSubmissions: [], blank: !entries.length }),
        async prompt([{ text }]) {
          prompts.push({ sessionId, text })
          const token = text.match(/HANDOFF_OK_\w+/)?.[0]
          if (!unchanged && text.includes('Refresh HANDOFF.md')) version++
          if (switched) bind('different')
          const message = { content: [{ type: 'text', text: noMarker ? 'Blocked' : token }] }
          entries.push({ event: { seq: 1, type: 'assistant/message', data: { turn: 1, message } } },
            { event: { seq: 2, type: 'turn/end', data: { turn: 1, reason: { kind: failed ? 'error' : 'completed' } } } })
          return { ok: true }
        },
      },
    }
  }
  bind('original')
  plugin.apply({
    commandUi: { register: c => { menu = c } },
    inputTriggers: { registerSource: s => { source = s } },
    slots: { inject: (_, f) => f(), register: (_, d) => { dialog = d } },
    effect: f => f(), on() {},
    sessions: {
      binding: id => id === current.sessionId ? current : undefined,
      list: { getSnapshot: () => ({ byId: { [current.sessionId]: { retainedBy: { mainView: 1 } } } }) },
    },
    workspaces: { list: { getSnapshot: () => ({ items: [workspace] }) } },
    uiWorkspace: { openWorkspace: async (id, cb) => {
      assert.equal(id, workspace.workspaceId)
      bind('new' + ++opens)
      cb(current.sessionId)
    } },
    conversation: { input: { for: () => ({ snapshot: { draft: draft || '', attachmentIds: [] } }) } },
    remote: { workspaceFiles: { read: async () => ({ ok: !!version, error: { code: 'workspace-file/not-found' }, value: { text: 'objective', version } }) } },
  })
  return {
    menu, prompts, source, dialog, opens: () => opens,
    async run(id, choice) {
      menu.ui.onSelect({ id }, current)
      const button = dialog().props.footer.children.find(b => b.children[0] === choice)
      assert.ok(button)
      await button.props.onClick()
      return dialog()?.props.description
    },
  }
}

test('one namespace and eight operations', async () => {
  const { menu, source } = harness()
  assert.equal(menu.name, 'handoff')
  assert.deepEqual((await menu.ui.options()).map(o => o.id), ['check','lint','docs','git','all','fresh','auto','full'])
  assert.equal(await source.matchEnter({}, '/clear'), undefined)
  await assert.rejects(source.matchEnter({}, '/handoff docs', new AbortController().signal, { attachments: 1 }))
})

for (const task of ['check','lint','docs','git','all']) test(task + ' stays in place', async () => {
  const h = harness()
  assert.equal(await h.run(task,'Proceed'), undefined)
  assert.equal(h.opens(), 0)
  assert.equal(h.prompts.length, 1)
  const text = h.prompts[0].text
  if (task === 'check') assert.match(text, /Read-only/)
  if (task === 'all') {
    assert.ok(text.indexOf('Identify project') < text.indexOf('Reconcile documentation'))
    assert.ok(text.indexOf('Reconcile documentation') < text.indexOf('Inspect local Git'))
  }
})

for (const [task, count] of [['fresh',1],['auto',2],['full',3]]) {
  for (const choice of ['Cancel','Park','Go']) test(task + ' ' + choice, async () => {
    const h = harness()
    assert.equal(await h.run(task, choice), undefined)
    assert.equal(h.opens(), choice === 'Cancel' ? 0 : count)
    const preparation = task === 'fresh' ? 0 : count
    assert.equal(h.prompts.length, choice === 'Cancel' ? 0 : preparation + Number(choice === 'Go'))
    assert.equal(new Set(h.prompts.map(p => p.sessionId)).size, h.prompts.length)
    if (choice === 'Go') assert.match(h.prompts.at(-1).text, /^Read HANDOFF/)
    if (task === 'full' && choice !== 'Cancel') assert.match(h.prompts[2].text, /Independently verify/)
  })
}

for (const flag of ['failed','noMarker','unchanged','switched','busy','draft','missing']) {
  test('stop on ' + flag, async () => {
    const h = harness({ [flag]: true })
    assert.ok(await h.run(flag === 'missing' ? 'fresh' : 'auto', 'Go'))
    assert.equal(h.opens(), flag === 'draft' ? 1 : 0)
    assert.ok(h.prompts.length <= 1)
    assert.ok(!h.prompts.some(p => p.text.startsWith('Read HANDOFF')))
  })
}
