import { test } from 'node:test'
import assert from 'node:assert/strict'
import { judge, parseAllow } from './dsh-guard.mjs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const list = parseAllow('# c\nD:\\Work\n!D:\\Work\\dsh\n!D:\\Work\\secret # vault\n')
const builtinVaults = ['C:\\Users\\me\\.dsh\\.credentials.yaml']
const cwd = 'D:\\Work\\app'
const pg = (name, args, extra = {}) => judge({ name, args, cwd, list, mode: 'playground', builtinVaults, ...extra })
const vt = (name, args, extra = {}) => judge({ name, args, cwd, list, mode: 'vaults', builtinVaults, ...extra })

test('parseAllow', () => {
  assert.deepEqual(list.allow, ['D:\\Work'])
  assert.deepEqual(list.vaults, ['D:\\Work\\dsh', 'D:\\Work\\secret'])
})

test('playground: inside allowed is fine', () => {
  assert.equal(pg('read', { file_path: 'pipelines\\x.py' }), undefined)
  assert.equal(pg('write', { file_path: 'D:\\Work\\scratch\\a.txt' }), undefined)
  assert.equal(pg('glob', { pattern: '**/*.py' }), undefined)
  assert.equal(pg('pwsh', { command: 'python -m pytest tests; ruff check D:\\Work\\app\\x.py 2>&1' }), undefined)
  assert.equal(pg('pwsh', { command: 'cd ..; Get-ChildItem' }), undefined)
  assert.equal(pg('pwsh', { command: 'curl https://example.com/a/b' }), undefined, 'URLs are not paths (network is DSH Auto\'s job)')
  assert.equal(pg('todo', { items: [] }), undefined)
})

test('playground: outside is denied', () => {
  assert.match(pg('read', { file_path: 'C:\\Users\\me\\Desktop\\x.txt' }), /outside/)
  assert.match(pg('read', { file_path: '..\\..\\..\\Windows\\win.ini' }), /outside/)
  assert.match(pg('pwsh', { command: 'Get-Content C:/Users/me/.ssh/id_rsa' }), /outside/)
  assert.match(pg('pwsh', { command: 'Get-Content $env:USERPROFILE\\x' }), /environment/)
  assert.match(pg('pwsh', { command: 'gc ~/x' }), /environment/)
  assert.match(pg('pwsh', { command: 'Get-Content ..\\..\\..\\x' }), /outside/)
  assert.match(pg('pwsh', { command: 'dir', workdir: 'C:\\' }), /outside/)
  assert.match(pg('apply_patch', { input: '*** Begin Patch\n*** Add File: C:\\temp\\x.txt\n+hi\n*** End Patch' }), /outside/)
  assert.match(pg('read', { file_path: 'x' }, { cwd: 'C:\\Users\\me' }), /session's folder/)
  assert.match(pg('read', { file_path: 'x' }, { list: undefined }), /missing/)
})

test('vaults: blocked in every mode, other paths free in vaults mode', () => {
  assert.match(vt('read', { file_path: 'D:\\Work\\dsh\\launcher\\launch.ps1' }), /vault/)
  assert.match(vt('pwsh', { command: 'Get-Content "D:/Work/dsh/allow.txt"' }), /vault/)
  assert.match(vt('pwsh', { command: 'type d:\\work\\SECRET\\k.txt' }), /vault/)
  assert.match(vt('grep', { pattern: 'key', path: 'C:\\Users\\me\\.dsh\\.credentials.yaml' }), /vault/)
  assert.match(pg('edit', { file_path: '..\\dsh\\x' }), /vault/)
  assert.equal(vt('read', { file_path: 'C:\\Users\\me\\Desktop\\x.txt' }), undefined)
  assert.equal(vt('pwsh', { command: 'Get-Content $env:USERPROFILE\\x' }), undefined)
  assert.equal(vt('read', { file_path: 'x' }, { list: undefined }), undefined)
})

test('playground: DSH spill files can be read, not written', () => {
  const spill = join(tmpdir(), 'dsh-spill-x5amKl', 'session-c4', 'a-pwsh.txt')
  assert.equal(pg('grep', { pattern: 'href', path: spill }), undefined)
  assert.equal(pg('read', { file_path: spill }), undefined)
  assert.match(pg('write', { file_path: spill }), /outside/)
  assert.match(pg('read', { file_path: join(tmpdir(), 'other', 'x.txt') }), /outside/)
})

