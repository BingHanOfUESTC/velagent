import { applyStoryboardEdit, getStoryboard } from '../services/storyboard'
import useProjectStore from '../stores/projectStore'
import useTimelineStore from '../stores/timelineStore'
import { applyRoughCut, importWorkbenchAsset, inspectRoughCut } from './workbenchService'

const scenes = [
  ['夜班', '夜班员独坐柜台。窗外的蓝光投进大厅。', 5],
  ['门响', '玻璃门无人经过，却缓缓闭合。', 4],
  ['包裹', '一个包裹突然落在柜台上。', 4],
  ['寄件单', '夜班员翻到寄件日期，用手指遮住署名。', 7],
  ['明天？', '夜班员盯着日期，低声问：“明天？”', 7],
  ['收件人', '末三秒，手指移开。收件人是他自己。', 3],
]

function renderCard(index, alternate = false) {
  const canvas = document.createElement('canvas')
  canvas.width = 540
  canvas.height = 960
  const ctx = canvas.getContext('2d')
  const colors = ['#142e45', '#193944', '#4c322a', '#49402d', '#1a3640', '#35263d']
  const glow = ctx.createRadialGradient(278, 355, 15, 278, 355, 560)
  glow.addColorStop(0, alternate ? '#6f6854' : colors[index])
  glow.addColorStop(1, '#0d1019')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, 540, 960)
  ctx.save()
  ctx.translate(270, 432)
  ctx.strokeStyle = '#93b5b9'
  ctx.fillStyle = '#bc9570'
  ctx.lineWidth = 4
  if (index === 1) {
    ctx.strokeRect(-122, -254, 244, 460)
    ctx.strokeRect(-59, -210, 165, 410)
    ctx.fillRect(49, -18, 42, 7)
  } else if (index === 0 || index === 4) {
    ctx.beginPath()
    ctx.ellipse(0, -80, 72, 104, 0, 0, Math.PI * 2)
    ctx.stroke()
    ctx.beginPath()
    ctx.ellipse(0, 150, 164, 110, 0, Math.PI, 0)
    ctx.stroke()
    ctx.fillRect(-197, 182, 394, 9)
  } else {
    ctx.rotate(index === 3 ? -0.14 : 0.08)
    ctx.fillRect(-142, -109, 284, 218)
    ctx.fillStyle = '#373031'
    ctx.fillRect(-32, -109, 64, 218)
    if (index !== 2) {
      ctx.fillStyle = '#f2e8cc'
      ctx.fillRect(-110, -38, 220, 110)
      ctx.fillStyle = '#281e20'
      ctx.font = '28px system-ui, sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText(index === 3 ? '寄出 · 明天' : '收件人 · 夜班员', 0, 29)
    }
  }
  ctx.restore()
  ctx.fillStyle = '#eff0ea'
  ctx.font = '600 37px system-ui, sans-serif'
  ctx.fillText(scenes[index][0], 38, 842)
  ctx.font = '19px system-ui, sans-serif'
  ctx.fillStyle = '#aebcc5'
  ctx.fillText(`镜 ${String(index + 1).padStart(2, '0')}  /  动态分镜`, 39, 888)
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob
    ? resolve(new File([blob], `shot-${index + 1}${alternate ? '-b' : ''}.png`, { type: 'image/png' }))
    : reject(new Error('无法生成样片的分镜图。')), 'image/png'))
}

function wave(name, duration, signal) {
  const rate = 48000
  const frames = Math.round(duration * rate)
  const buffer = new ArrayBuffer(44 + frames * 2)
  const view = new DataView(buffer)
  const putTag = (offset, tag) => [...tag].forEach((letter, index) => view.setUint8(offset + index, letter.charCodeAt(0)))
  putTag(0, 'RIFF')
  view.setUint32(4, buffer.byteLength - 8, true)
  putTag(8, 'WAVE')
  putTag(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  putTag(36, 'data')
  view.setUint32(40, frames * 2, true)
  for (let index = 0; index < frames; index++) view.setInt16(44 + index * 2, Math.round(signal(index / rate) * 32767), true)
  return new File([buffer], name, { type: 'audio/wav' })
}

export async function createLostAndFound() {
  const store = useProjectStore.getState()
  if (store.currentProject || store.isLoading) throw new Error('请在欢迎页打开样片。')
  if (!store.defaultProjectsHandle && !await store.selectDefaultProjectsLocation()) return false
  const project = await store.createProject({
    name: `失物招领 ${crypto.randomUUID().slice(0, 8)}`, width: 540, height: 960, fps: 24,
  })
  if (!project) throw new Error(useProjectStore.getState().error || '创建样片失败。')
  const edit = (operation, fields) => applyStoryboardEdit({ operation, ...fields })
  edit('update_board', { patch: { title: '失物招领', brief: '夜班员收到明天才会寄出的包裹。悬疑 · 竖屏 · 30 秒。' } })
  edit('start_production', { productionType: 'short-film', targetDurationSeconds: 30 })
  let memberId, locationId
  for (const [index, [title, text, durationSeconds]] of scenes.entries()) {
    const added = edit('edit_script', { edit: { action: 'add', title, text } })
    if (index === 5) {
      const sceneId = added.board.script.scenes.at(-1).id
      edit('edit_script', { edit: { action: 'lock', sceneId, expectedRevision: 0, locked: true } })
    }
    const { shotId } = edit('add_shot', { shot: { title, description: text, durationSeconds } })
    const asset = await importWorkbenchAsset(await renderCard(index), 'images')
    edit('attach_take', { shotId, assetId: asset.id, label: '构图 A', workflowLabel: '内置分镜草图' })
    if (index === 0) {
      memberId = edit('add_cast_member', { member: {
        name: '夜班员', role: '主角', description: '深色工作服，面对柜台，听见门声时先抬眼。',
        referenceAssetIds: [asset.id],
      } }).memberId
      locationId = edit('add_location', { location: {
        name: '失物招领大厅', description: '柜台与玻璃门相对，夜间主光从门侧打入。',
        referenceAssetIds: [asset.id],
      } }).locationId
    }
    edit('set_shot_direction', { shotId, patch: {
      castIds: index === 1 ? [] : [memberId], locationId, lipSync: index === 4, notes: text,
    } })
    if (index === 2) {
      const candidate = await importWorkbenchAsset(await renderCard(index, true), 'images')
      edit('attach_take', { shotId, assetId: candidate.id, label: '构图 B', workflowLabel: '内置分镜草图' })
    }
  }
  applyRoughCut(inspectRoughCut())
  const timeline = useTimelineStore.getState()
  const dialog = timeline.tracks.find(track => track.type === 'audio') || timeline.addTrack('audio')
  timeline.renameTrack(dialog.id, '对白占位')
  const music = timeline.addTrack('audio', { name: '配乐' })
  const effects = timeline.addTrack('audio', { name: '拟音' })
  const sine = (hz, t) => Math.sin(2 * Math.PI * hz * t)
  for (const [track, start, file] of [
    [dialog, 23, wave('明天-试听占位.wav', 1.2, t => 0.11 * sine(t < 0.48 ? 255 : 313, t) * Math.sin(Math.PI * t / 1.2) ** 2)],
    [music, 0, wave('夜班-配乐.wav', 30, t => (0.06 * sine(73, t) + 0.03 * sine(110, t))
      * Math.min(1, t, 30 - t) * (t > 22.5 && t < 24.5 ? 0.28 : 1))],
    [effects, 9, wave('落桌-拟音.wav', 0.5, t => 0.65 * Math.exp(-21 * t) * Math.cos(2 * Math.PI * 85 * t))],
  ]) {
    const asset = await importWorkbenchAsset(file, 'audio')
    if (!timeline.addClip(track.id, asset, start)) throw new Error('无法放置样片音轨。')
  }
  timeline.addMarker(9, '包裹落桌')
  timeline.placeLiveCaptions({ cues: [{ id: 'tomorrow', start: 23, end: 24.2, text: '明天？' }],
    name: '中文字幕', duration: 30 })
  if (!await useProjectStore.getState().saveProject()) throw new Error('样片已打开，保存失败。请再次保存工程。')
  return Boolean(getStoryboard().shots.length)
}
