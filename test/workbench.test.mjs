import assert from 'node:assert/strict'
import test from 'node:test'
import { editScript, normalizeScript } from '../code/src/workbench/script.mjs'
import { planRoughCut } from '../code/src/workbench/roughCut.mjs'
import { normalizeStoryboard, planStoryboardEdit } from '../code/src/utils/storyboard.mjs'

const idFactory = () => 'scene-test'

test('legacy boards remain editable and newly authored scripts round-trip', () => {
  const legacy = normalizeStoryboard(null)
  assert.equal(legacy.script, undefined)
  const result = planStoryboardEdit(legacy, {
    operation: 'edit_script', edit: { action: 'add', title: '夜班', text: '柜台旁有一个包裹。' },
  }, [], { idFactory })
  assert.deepEqual(normalizeStoryboard(JSON.parse(JSON.stringify(result.board))), result.board)
  assert.equal(result.board.script.scenes[0].id, 'scene-test')
})

test('revision is scoped to the scene and locked or stale edits are rejected', () => {
  const raw = { version: 1, scenes: [
    { id: 'first', title: '第一场', text: '保留', revision: 0, locked: false },
    { id: 'last', title: '第二场', text: '较长台词', revision: 0, locked: false },
  ] }
  const revised = editScript(raw, { action: 'revise', sceneId: 'last', expectedRevision: 0, title: '第二场', text: '明天？' })
  assert.deepEqual(revised.scenes[0], raw.scenes[0])
  assert.equal(raw.scenes[1].text, '较长台词')
  assert.throws(() => editScript(revised, { action: 'revise', sceneId: 'last', expectedRevision: 0 }), /已变化/)
  const locked = editScript(revised, { action: 'lock', sceneId: 'last', expectedRevision: 1, locked: true })
  assert.throws(() => editScript(locked, { action: 'revise', sceneId: 'last', expectedRevision: 2 }), /锁定/)
  assert.throws(() => normalizeScript({ ...locked, version: 2 }), /版本/)
})

const shot = (id, durationSeconds, assetId = id) => ({ id, durationSeconds, selectedTakeId: 'take-' + id,
  takes: [{ id: 'take-' + id, assetId }] })

test('fractional frame rates use cumulative rounding without drift', () => {
  const shots = Array.from({ length: 100 }, (_, index) => shot(String(index), 0.49, 'still'))
  const rows = planRoughCut({ shots }, [{ id: 'still', type: 'image' }], 24000 / 1001)
  assert.ok(rows.every((row, index) => index === 0 || row.startFrame === rows[index - 1].startFrame + rows[index - 1].frames))
  const end = rows.at(-1).startFrame + rows.at(-1).frames
  assert.equal(end, Math.round(49 * 24000 / 1001))
})

test('short take requires a choice and never changes other clip lengths', () => {
  const board = { shots: [shot('a', 5), shot('b', 5)] }
  const assets = [{ id: 'a', type: 'video', duration: 3 }, { id: 'b', type: 'image' }]
  assert.match(planRoughCut(board, assets, 24)[0].issue, /裁短或留空/)
  const gap = planRoughCut(board, assets, 24, { a: 'gap' })
  const short = planRoughCut(board, assets, 24, { a: 'shorten' })
  assert.deepEqual(gap.map(row => [row.startFrame, row.frames]), [[0, 72], [120, 120]])
  assert.deepEqual(short.map(row => [row.startFrame, row.frames]), [[0, 72], [72, 120]])
  assert.match(planRoughCut(board, [assets[1]], 24)[0].issue, /可用/)
  assert.match(planRoughCut(board, [{ ...assets[0], duration: null }, assets[1]], 24)[0].issue, /未知/)
})

import { buildDeliverySrt } from '../code/src/workbench/delivery.mjs'
import openCode from '../code/electron/workbenchOpenCode.cjs'

test('subtitle export offsets cues by clip position, clamps to duration and skips hidden tracks', () => {
  const clip = { type: 'captions', trackId: 'captions', startTime: 9, duration: 3,
    captions: { cues: [{ start: 0.5, end: 4, text: '落桌\r\n\r\n明天？' }] } }
  assert.equal(buildDeliverySrt([clip], [{ id: 'captions', type: 'video' }], 11),
    '1\n00:00:09,500 --> 00:00:11,000\n落桌\n明天？\n')
  assert.equal(buildDeliverySrt([clip], [{ id: 'captions', type: 'video', visible: false }], 11), '')
})

test('workbench uses the shared OpenCode CLI without sending an unapproved draft', async () => {
  const requests = []
  const bridge = openCode.createOpenCodeBridge({
    inspect: async () => ({ available: true, version: '1.19.0' }),
    send: async request => { requests.push(request); return { success: true, text: '明天？' } },
  })
  await assert.rejects(bridge.revise({ text: '场次', note: '缩短' }), /确认/)
  assert.equal(requests.length, 0)
  assert.deepEqual(await bridge.probe(), { version: '1.19.0' })
  assert.deepEqual(await bridge.revise({ text: '场次', note: '缩短', approved: true }), { text: '明天？', cost: null })
  assert.equal(requests.length, 1)
  assert.equal(requests[0].messages[0].role, 'user')
})

test('branding preserves legacy workflow markers and publishes new ones', async () => {
  const { ENDPOINTS, analyzeMyWorkflowRecord } = await import('../code/electron/myWorkflowCatalog.js')
  assert.equal(ENDPOINTS.prompt, 'VELAGENT_PROMPT')
  for (const prefix of ['VELAGENT', 'VELORN', 'COMFYSTUDIO']) {
    const result = analyzeMyWorkflowRecord({ uiWorkflow: { nodes: [
      { id: 1, title: `${prefix}_PROMPT`, type: 'PrimitiveString' },
      { id: 2, title: `${prefix}_OUTPUT_IMAGE`, type: 'SaveImage' },
    ] } })
    assert.equal(result.outputType, 'image')
    assert.deepEqual(result.blockers, [])
  }
})
