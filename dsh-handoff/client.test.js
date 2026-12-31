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
// Keep the simulated window available for tab-local recovery tests.

function harness({ missing, failed, noMarker, busy, draft, unchanged, switched, delayed, interrupted, stale, title, recovered, record, skipRecord, badMarker, changedRecord, proposal, wrongState, checkpointEdit } = {}) {
  let generation = 1
  const prompts = [], names = [], history = [], watchers = new Set()
  const subscribe = fn => { watchers.add(fn); return () => watchers.delete(fn) }
  let version = missing ? 0 : 1
  let current, menu, dialog, source, opens = 0
  const workspace = { workspaceId: 'project', sessionIds: ['original'], path: 'project' }
  const bind = sessionId => {
    const entries = []
    history.push(entries)
    if (recovered) entries.push(...recovered)
    let running = busy
    current = {
      sessionId, ctx: { bail: () => true },
      eventSource: { subscribe, getSnapshot: () => ({ entries }) },
      session: {
        subscribe,
        async rename(value) { names.push(value); return { ok: true } },
        projections: { faceOf: () => ({ getSnapshot: () => undefined }) },
        getSnapshot: () => ({ openState: 'open', running, pendingSubmissions: [], blank: !entries.length }),
        async prompt([{ text }]) {
          prompts.push({ sessionId, text })
          const token = text.match(/HANDOFF_(?:INIT|OK)_\w+/g)?.at(-1)
          const discovering = token?.startsWith('HANDOFF_INIT_')
          const answers = proposal ?? JSON.stringify({
            handoff: 'HANDOFF.md', tasks: 'TODO.md', section: 'Section 7', instructions: 'AGENTS.md',
            objective: 'Work through roadmap', completed: 'section 6', next: 'section 7', approvals: 'none', status: 'ready',
          })
          if (!unchanged && /Refresh .* at the workspace root/.test(text)) version++
          const template = text.split('\n').find(line => line.startsWith('{"schemaVersion":'))
          if (checkpointEdit && text.includes('Update only continuation.completed')) {
            checkpointEdit(record)
            generation++
          }
          if (template && !skipRecord) {
            record = JSON.parse(template)
            if (record.lastRun.operation !== 'init') Object.assign(record.continuation, { status: 'ready', next: 'section 7' })
            if (wrongState) record.continuation.next = 'wrong'
            Object.assign(record.lastRun, { tree: 'clean', completedAt: new Date().toISOString() })
            if (badMarker) record.lastRun.id = 'HANDOFF_OK_deadbeef'
            generation++
          }
          if (switched) bind('different')
          const complete = () => {
            const offset = entries.length * 100
            const message = { content: [{ type: 'reasoning', text: token }, { type: 'text',
              text: noMarker ? 'Blocked' : (discovering ? answers + '\n' : 'Maintenance complete.\n\n') + (stale ? 'HANDOFF_OK_stale' : token) }] }
            entries.push({ event: { seq: offset + 273, type: 'assistant/message', data: { turn: 1, message, interrupted } } },
              { event: { seq: offset + 274, type: 'step/end', data: { turn: 1 } } },
              { event: { seq: offset + 275, type: 'workspace/changes', data: { turn: 1 } } })
            const notify = () => { for (const fn of watchers) fn() }
            const end = () => {
              entries.push({ event: { seq: offset + 276, type: 'turn/end', data: { turn: 1, reason: { kind: failed ? 'error' : 'completed' } } } })
              notify()
            }
            const idle = () => { running = false; notify() }
            if (delayed === 'idle-first') { idle(); setImmediate(end) }
            else { end(); if (delayed) setImmediate(idle); else idle() }
          }
          if (delayed) { running = true; setImmediate(complete) }
          else complete()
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
      list: { getSnapshot: () => ({ byId: { [current.sessionId]: { id: current.sessionId, title: current.sessionId === 'original' ? title : undefined, retainedBy: { mainView: 1 } } } }) },
    },
    workspaces: { list: { getSnapshot: () => ({ items: [workspace] }) } },
    uiWorkspace: { openWorkspace: async (id, cb) => {
      assert.equal(id, workspace.workspaceId)
      bind('new' + ++opens)
      if (changedRecord) generation++
      cb(current.sessionId)
    } },
    conversation: { input: { for: () => ({ snapshot: { draft: draft || '', attachmentIds: [] } }) } },
    remote: { workspaceFiles: {
      stat: async (_, file) => ({ ok: ['TODO.md','AGENTS.md','README.md'].includes(file) }),
      read: async (_, file) => {
        if (file === '.dsh/handoff.json') return record == null
          ? { ok: false, error: { code: 'workspace-file/not-found' } }
          : { ok: true, value: { text: typeof record === 'string' ? record : JSON.stringify(record), version: generation, eof: true } }
        return { ok: !!version, error: { code: 'workspace-file/not-found' }, value: { text: 'objective', version } }
      },
    } },
  })
  return {
    menu, prompts, source, dialog, saved: () => record, names, history, watchers, opens: () => opens,
    async checkpoint(choice) {
      history[0].push({ event: { seq: 1, type: 'turn/end' } })
      menu.ui.onSelect({ id: 'fresh' }, current)
      const box = dialog().children.find(el => el?.type === 'label').children[0]
      assert.equal(box.props.checked, false)
      box.props.onChange({ target: { checked: true } })
      return this.click(choice)
    },
    async run(id, choice) {
      menu.ui.onSelect({ id }, current)
      if (id === 'init') await new Promise(resolve => setImmediate(resolve))
      if (id === 'init' && choice === 'Confirm') await this.click('Ask agent')
      return this.click(choice)
    },
    edit(name, value) {
      const label = dialog().children.find(child => child?.props?.key === name)
      label.children[1].props.onChange({ target: { value } })
    },
    async click(choice) {
      const button = dialog().props.footer.children.find(b => b?.children[0] === choice)
      assert.ok(button)
      await button.props.onClick()
      return dialog()?.props.description
    },
  }
}

test('one namespace and ten operations', async () => {
  const { menu, source } = harness()
  assert.equal(menu.name, 'handoff')
  assert.equal(menu.description(), 'Maintain this project or start a fresh session\ninit · check · lint · docs · git · all · fresh · quick · auto · full')
  assert.deepEqual((await menu.ui.options()).map(o => o.id), ['init','check','lint','docs','git','all','fresh','quick','auto','full'])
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

for (const [task, count] of [['fresh',1],['quick',1],['auto',2],['full',3]]) {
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

for (const delayed of ['idle-first', 'end-first']) test('Auto Go preserves the report and edited files, ' + delayed, async () => {
  const h = harness({ delayed, title: 'Project_20260101_0000_auto' })
  assert.equal(await h.run('auto', 'Go'), undefined)
  assert.deepEqual(h.prompts.map(p => p.sessionId), ['original', 'new1', 'new2'])
  assert.deepEqual(h.history[1].map(e => e.event.type), ['assistant/message','step/end','workspace/changes','turn/end'])
  assert.match(h.prompts[2].text, /Resume development/)
  assert.match(h.names[0], /^Project_\d{8}_\d{4}_auto$/)
  assert.match(h.names[1], /^Project_\d{8}_\d{4}$/)
  assert.equal(h.watchers.size, 0)
})

test('Full Park keeps distinct titles within the UTF-8 budget', async () => {
  const h = harness({ title: '??'.repeat(45) })
  assert.equal(await h.run('full', 'Park'), undefined)
  assert.match(h.names[0], /_full$/)
  assert.match(h.names[1], /_verify$/)
  assert.match(h.names[2], /_\d{8}_\d{4}$/)
  assert.ok(h.names.every(name => Buffer.byteLength(name) <= 80))
})

for (const flag of ['interrupted','stale']) test('refuses ' + flag + ' completion', async () => {
  const h = harness({ [flag]: true, delayed: 'end-first' })
  assert.match(await h.run('auto','Go'), /Success was not confirmed/)
  assert.equal(h.opens(), 0)
  assert.equal(h.watchers.size, 0)
})

test('reload offers Fresh for a matching completed turn without sending a prompt', async () => {
  const data = new Map()
  window.sessionStorage = {
    setItem: (k,v) => data.set(k,v), getItem: k => data.get(k) ?? null, removeItem: k => data.delete(k),
  }
  try {
    const marker = 'HANDOFF_OK_12345678'
    const message = { content: [{ type: 'text', text: 'Done\n' + marker }] }
    const recovered = [
      { event: { seq: 10, type: 'assistant/message', data: { turn: 1, message } } },
      { event: { seq: 11, type: 'workspace/changes', data: { turn: 1 } } },
      { event: { seq: 12, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } } },
    ]
    for (const expected of [marker, 'HANDOFF_OK_wrong']) {
      data.set('dsh-handoff.pendingFresh', JSON.stringify({
        id: 'original', baseline: 2, marker: expected, expires: Date.now() + 10000,
      }))
      const h = harness({ recovered })
      await new Promise(resolve => setImmediate(resolve))
      assert.equal(h.dialog()?.props.title, expected === marker ? 'Start a fresh chat' : undefined)
      assert.equal(h.prompts.length, 0)
      assert.equal(h.opens(), 0)
      assert.equal(data.size, 0)
    }
    const h = harness({ delayed: 'end-first' })
    await h.run('auto', 'Go')
    assert.equal(data.size, 0)
  } finally { delete window.sessionStorage }
})

test('handoff writers preserve scope, next action and approval boundaries', async () => {
  for (const task of ['docs', 'all', 'quick', 'auto', 'full']) {
    const h = harness()
    await h.run(task, ['docs', 'all'].includes(task) ? 'Proceed' : 'Park')
    const writers = h.prompts.filter(p => p.text.includes('Refresh HANDOFF.md'))
    assert.equal(writers.length, ['docs', 'all', 'quick'].includes(task) ? 1 : 2)
    for (const { text } of writers) {
      assert.match(text, /## Continuation state/)
      assert.match(text, /Next authorized step/)
      assert.match(text, /Blockers and approvals/)
      assert.match(text, /Keep proposed work separate/)
    }
  }
})

test('every Go requests a visible update, focused execution and a stop at scope end', async () => {
  for (const task of ['fresh', 'quick', 'auto', 'full']) {
    const h = harness()
    await h.run(task, 'Go')
    const { text } = h.prompts.at(-1)
    assert.match(text, /visible chat update/)
    assert.match(text, /continue immediately in this turn/)
    assert.match(text, /Do not repeat housekeeping/)
    assert.match(text, /all authorized work is complete/)
    assert.match(text, /ask which to pursue/)
    assert.match(text, /Honor explicit user stops/)
    assert.match(text, /Never start a proposed milestone without authorization/)
  }
})

async function initialized() {
  const h = harness()
  assert.equal(await h.run('init','Confirm'), undefined)
  return h.saved()
}

for (const choice of ['Park', 'Go']) test('Fresh optionally checkpoints just progress before ' + choice, async () => {
  const record = await initialized()
  const original = structuredClone(record)
  const h = harness({ record, missing: true, delayed: 'end-first', checkpointEdit: data => {
    Object.assign(data.continuation, { completed: 'section 7', next: '', status: 'awaiting_direction' })
  } })
  assert.equal(await h.checkpoint(choice), undefined)
  assert.equal(h.opens(), 1)
  assert.equal(h.prompts.length, choice === 'Go' ? 2 : 1)
  assert.equal(h.prompts[0].sessionId, 'original')
  assert.match(h.prompts[0].text, /No other writes/)
  assert.deepEqual(record.lastRun, original.lastRun)
  if (choice === 'Go') {
    assert.match(h.prompts[1].text, /awaiting_direction/)
    assert.match(h.prompts[1].text, /Do not start work/)
    assert.doesNotMatch(h.prompts[1].text, /continue immediately/)
  }
})

test('Fresh accepts an agent clearing next to null without rewriting the file', async () => {
  const record = await initialized()
  const h = harness({ record, checkpointEdit: data => {
    Object.assign(data.continuation, { status: 'awaiting_direction', next: null })
  } })
  assert.equal(await h.checkpoint('Park'), undefined)
  assert.equal(h.opens(), 1)
  assert.equal(h.prompts.length, 1)
  assert.match(h.prompts[0].text, /empty string ""/)
  assert.equal(record.continuation.next, null)
  const fresh = harness({ record })
  assert.equal(await fresh.run('fresh', 'Go'), undefined)
  assert.match(fresh.prompts[0].text, /"next":""/)
  assert.match(fresh.prompts[0].text, /Do not start work/)
})

test('Ready still requires an explicit next action', async () => {
  for (const next of [null, undefined, '', '  ', 0]) {
    const record = await initialized()
    Object.assign(record.continuation, { status: 'ready', next })
    const h = harness({ record })
    assert.match(await h.run('fresh', 'Go'), /nonempty continuation.next/)
    assert.equal(h.opens(), 0)
  }
})

test('Fresh checkpoint fails closed for missing records, interrupted turns or protected edits', async () => {
  for (const params of [{record:null}, {interrupted:true}, {noMarker:true},
    { checkpointEdit: data => { data.lastRun.tests = 'changed' } },
    { checkpointEdit: data => { data.continuation.approvals = 'changed' } },
    { checkpointEdit: data => { data.sources.tasks = 'changed.md' } },
    { checkpointEdit: data => { data.continuation.status = 'complete' } }]) {
    const h = harness({record:await initialized(), ...params})
    assert.ok(await h.checkpoint('Go'))
    assert.equal(h.opens(), 0)
  }
})

test('init discovers sources and requires confirmation before writing', async () => {
  const h = harness()
  await h.run('init','Cancel')
  assert.equal(h.prompts.length, 0)
  const record = await initialized()
  assert.equal(record.sources.tasks, 'TODO.md')
  assert.equal(record.sources.instructions, 'AGENTS.md')
  assert.equal(record.lastRun.operation, 'init')
})

test('Quick uses the current agent for a single wrap-up, including local Git and verification notes', async () => {
  const h = harness({ record: await initialized(), delayed: 'idle-first', unchanged: true })
  h.history[0].push({event: {seq: 1, type: 'turn/end'}})
  assert.equal(await h.run('quick', 'Go'), undefined)
  assert.deepEqual(h.prompts.map(p => p.sessionId), ['original', 'new1'])
  const { text } = h.prompts[0]
  assert.match(text, /Reuse recent passing results/)
  assert.match(text, /focused offline checks/)
  assert.match(text, /run, reused and skipped separately/)
  assert.match(text, /Commit verified completed work/)
  assert.match(text, /Stage explicit paths or hunks/)
  assert.match(text, /No empty commits/)
  assert.doesNotMatch(text, /When verifying Full|Limit maintenance to recent|Correct stale guidance/)
  assert.equal(h.saved().lastRun.operation, 'quick')
  assert.match(h.prompts[1].text, /"operation":"quick"/)
})

test('Quick stops before opening a new chat on an incomplete or invalid wrap-up', async () => {
  for (const params of [{noMarker:true}, {interrupted:true}, {failed:true}, {missing:true, unchanged:true},
    {record:await initialized(), badMarker:true}, {record:await initialized(), skipRecord:true}]) {
    const h = harness(params)
    assert.ok(await h.run('quick','Go'))
    assert.equal(h.opens(), 0)
    assert.equal(h.prompts.length, 1)
  }
})

test('configurable documents and sections guide Fresh, Quick, Auto and Full', async () => {
  const record = await initialized()
  Object.assign(record.sources, { handoff: 'notes/summary.md', tasks: 'README.md', section: 'Section 7' })
  for (const task of ['fresh','quick','auto','full']) {
    const h = harness({ record, missing: task === 'fresh' })
    assert.equal(await h.run(task,'Go'), undefined)
    const text = h.prompts.at(-1).text
    assert.match(text, /^Read \.dsh\/handoff\.json first/)
    assert.match(text, /Section 7/)
    assert.match(text, /notes\/summary.md/)
    assert.doesNotMatch(text, /HANDOFF\.md/)
    assert.equal(h.saved().lastRun.operation, task === 'fresh' ? 'init' : task === 'full' ? 'verify' : task)
  }
})

test('bad records fail closed while Fresh Park stays available', async () => {
  const record = await initialized()
  for (const bad of ['{', {}, { ...record, sources: { ...record.sources, handoff: '../outside.md' } }]) {
    const h = harness({ record: bad })
    assert.ok(await h.run('fresh','Go'))
    assert.equal(h.prompts.length, 0)
    assert.equal(h.opens(), 0)
    assert.equal(await harness({ record: bad }).run('fresh','Park'), undefined)
  }
})

test('init refuses a success reply if no matching record was saved', async () => {
  for (const opts of [{ skipRecord: true }, { badMarker: true }]) {
    assert.match(await harness(opts).run('init','Confirm'), /does not match/)
  }
})

test('Go refuses a changed record between sessions', async () => {
  const h = harness({ record: await initialized(), changedRecord: true })
  assert.match(await h.run('fresh','Go'), /record changed/)
  assert.equal(h.prompts.length, 0)
})

test('check leaves metadata untouched, other maintenance records its own results', async () => {
  for (const task of ['check','lint','docs','git','all']) {
    const h = harness({ record: await initialized() })
    assert.equal(await h.run(task,'Proceed'), undefined)
    assert.equal(h.saved().lastRun.operation, task === 'check' ? 'init' : task)
    if (task !== 'check') assert.match(h.prompts[0].text, /git check-ignore/)
  }
})

test('question edits and reviewed answers reach the record only after confirmation', async () => {
  const h = harness()
  h.menu.ui.onSelect({ id: 'init' }, { sessionId: 'original' })
  await new Promise(resolve => setImmediate(resolve))
  h.edit('tasks', 'Which checklist tracks release tasks?')
  await h.click('Ask agent')
  assert.equal(h.dialog().props.title, 'Review handoff settings')
  assert.equal(h.prompts.length, 1)
  assert.match(h.prompts[0].text, /Read-only handoff discovery/)
  assert.match(h.prompts[0].text, /Which checklist/)
  assert.equal(h.saved(), undefined)
  h.edit('section', '8b')
  h.edit('next', 'Implement 8b')
  await h.click('Confirm')
  assert.equal(h.saved().questions.tasks, 'Which checklist tracks release tasks?')
  assert.equal(h.saved().sources.section, '8b')
  assert.equal(h.saved().continuation.next, 'Implement 8b')
  assert.equal(h.prompts.length, 2)
  assert.equal(h.dialog(), null)
})

test('canceling after discovery leaves an existing configuration untouched', async () => {
  const record = await initialized()
  const h = harness({ record })
  await h.run('init','Ask agent')
  await h.click('Cancel')
  assert.equal(h.prompts.length, 1)
  assert.equal(h.saved(), record)
})

test('bad or stale proposals cannot trigger a write', async () => {
  const h = harness({ proposal: 'invalid' })
  assert.match(await h.run('init','Ask agent'), /valid proposal/)
  assert.equal(h.saved(), undefined)
  const other = harness()
  await other.run('init','Ask agent')
  other.history[0].push({ event: { type: 'turn/start', seq: 300 } })
  assert.match(await other.click('Confirm'), /conversation changed/)
  assert.equal(other.prompts.length, 1)
})

test('unknown scope defaults to unclear and mismatched saves fail validation', async () => {
  const h = harness({ proposal: '{"status":"ready","completed":"unknown"}' })
  await h.run('init','Confirm')
  assert.equal(h.saved().continuation.status, 'unclear')
  const wrong = harness({ wrongState: true })
  assert.match(await wrong.run('init','Confirm'), /does not match/)
})

test('only Go receives initial keyboard focus, repeated Enter does not activate it', () => {
  for (const id of ['fresh', 'quick', 'auto', 'full', 'git']) {
    const h = harness()
    h.menu.ui.onSelect({ id }, { sessionId: 'original' })
    const buttons = h.dialog().props.footer.children
    const focused = buttons.filter(b => b.props['data-modal-autofocus'] !== undefined)
    assert.deepEqual(focused.map(b => b.children[0]), id === 'git' ? [] : ['Go'])
    if (focused.length) {
      const prevented = []
      for (const repeat of [true, false]) {
        focused[0].props.onKeyDown({ key: 'Enter', repeat, preventDefault: () => prevented.push(repeat) })
      }
      assert.deepEqual(prevented, [true])
    }
  }
})
