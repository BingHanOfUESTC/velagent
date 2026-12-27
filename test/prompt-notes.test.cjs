'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const { bindAgentProjectWorkspace } = require('../code/electron/agentProjectWorkspace.cjs')
const { shouldRecordPrompt, extractPromptTags, createPromptNoteStore } = require('../code/electron/promptNotes.cjs')

async function projects(testContext) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'velagent-notes-')))
  testContext.after(() => fs.rm(root, { recursive: true, force: true }))
  const first = path.join(root, '第一部 电影')
  const second = path.join(root, '第二部电影')
  await Promise.all([fs.mkdir(first), fs.mkdir(second)])
  return { first, second }
}

test('filters acknowledgement and continuation prompts, while keeping terse creative commands', () => {
  for (const value of ['', '。', '请继续！', '请 继续。', '好的，', 'Please continue.', 'OK!']) assert.equal(shouldRecordPrompt(value), false, value)
  for (const value of ['请继续修改第三镜的字幕。', '导出 MP4', 'Trim shot 3 to 4 seconds.', '锁轨']) assert.equal(shouldRecordPrompt(value), true, value)
  const tags = extractPromptTags('请把第三个镜头缩短两秒，重写字幕，再导出 MP4 和分轨 WAV。')
  for (const tag of ['镜头', '字幕', '导出', 'MP4', '分轨', 'WAV']) assert.ok(tags.includes(tag), tag)
})

test('each project retains the exact prompt, with no duplicate or lost concurrent recording', async t => {
  const { first, second } = await projects(t)
  const store = createPromptNoteStore()
  const prompt = '  请把字幕移到画面下方。\n\n保留原对白。  '
  const request = { requestId: 'same-turn', provider: 'opencode', prompt }
  assert.deepEqual(await Promise.all([store.record(first, request), store.record(first, request),
    store.record(first, { requestId: 'other-turn', provider: 'codex', prompt: '导出 MP4。' })]), [true, false, true])
  assert.equal(await store.record(first, { ...request, requestId: 'continue', prompt: '请继续' }), false)
  const afterRestart = await createPromptNoteStore().list(first)
  assert.equal(afterRestart.length, 2)
  assert.equal(afterRestart.find(note => note.id === request.requestId).text, prompt)
  assert.deepEqual((await store.list(second)), [])
  assert.equal((await store.list(first))[0].provider, 'codex')
})

test('workspace binding ignores a supplied working directory and invalidates a switched project', async t => {
  const { first, second } = await projects(t)
  let current = { projectKey: first, session: 'editor', timelineSessionId: 'seq' }
  const getContext = async () => ({ context: current })
  const binding = await bindAgentProjectWorkspace(getContext, { expectedContext: { ...current }, workingDirectory: second })
  assert.equal(binding.directory, first)
  await binding.assertCurrent()
  current = { ...current, projectKey: second }
  await assert.rejects(binding.assertCurrent(), { code: 'CANCELLED' })
  await assert.rejects(bindAgentProjectWorkspace(getContext, { expectedContext: binding.context }), { code: 'CANCELLED' })
})
