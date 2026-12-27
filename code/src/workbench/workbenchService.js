import { importAsset } from '../services/fileSystem'
import { getStoryboard } from '../services/storyboard'
import useProjectStore from '../stores/projectStore'
import useTimelineStore from '../stores/timelineStore'
import useAssetsStore from '../stores/assetsStore'
import { isExportBusy } from '../stores/exportActivityStore'
import { planRoughCut } from './roughCut.mjs'

export async function importWorkbenchAsset(file, category) {
  const { currentProjectHandle: handle } = useProjectStore.getState()
  if (!handle) throw new Error('请先打开工程。')
  const session = useTimelineStore.getState().timelineSessionId
  const asset = await importAsset(handle, file, category)
  if (useProjectStore.getState().currentProjectHandle !== handle || useTimelineStore.getState().timelineSessionId !== session) {
    throw new Error('工程或序列已切换。已复制的文件可从原工程素材目录重新导入。')
  }
  return useAssetsStore.getState().addAsset({ ...asset, url: asset.url || URL.createObjectURL(file) })
}

export function inspectRoughCut(choices = {}) {
  const timeline = useTimelineStore.getState()
  if (timeline.compoundEditContext || isExportBusy()) throw new Error('请返回主序列并结束当前导出。')
  const project = useProjectStore.getState()
  if (project.isLoading || !project.currentProject) throw new Error('请先打开工程。')
  const board = getStoryboard()
  const fps = timeline.timelineFps || 24
  const clips = timeline.clips
  const track = timeline.tracks.find(item => item.type === 'video' && !item.locked && item.visible !== false && item.role !== 'captions')
  if (!track) throw new Error('当前序列没有可写入的可见视频轨。')
  const end = clips.reduce((max, clip) => Math.max(max, clip.startTime + clip.duration), 0)
  const startFrame = Math.ceil(end * fps - 1e-7)
  const rows = planRoughCut(board, useAssetsStore.getState().assets, fps, choices)
  return { session: timeline.timelineSessionId, track, startFrame, fps, rows, choices,
    fingerprint: JSON.stringify([board.shots, clips, track, rows.map(item => [
      item.asset?.id, item.asset?.path, item.asset?.duration, item.asset?.sourceVersion, item.startFrame, item.frames, item.issue,
    ])]) }
}

export function applyRoughCut(preview) {
  const live = inspectRoughCut(preview.choices)
  if (live.session !== preview.session || live.fingerprint !== preview.fingerprint || live.fps !== preview.fps) {
    throw new Error('分镜、素材或时间线已变化。请重新预览粗剪。')
  }
  if (live.rows.some(row => row.issue)) throw new Error('请解决预览中的候选问题。')
  const timeline = useTimelineStore.getState()
  timeline.saveToHistory()
  try {
    for (const row of live.rows) {
      const clip = timeline.addClip(live.track.id, row.asset, (live.startFrame + row.startFrame) / live.fps, live.fps, {
        duration: row.frames / live.fps, trimStart: 0, trimEnd: row.frames / live.fps,
        resolveOverlaps: false, saveHistory: false, selectAfterAdd: false,
        metadata: { shotId: row.shot.id, takeId: row.take.id },
      })
      if (!clip) throw new Error(`无法放置镜头 ${row.shot.title}。`)
    }
  } catch (error) {
    timeline.undo()
    throw error
  }
  timeline.setPlayheadPosition(live.startFrame / live.fps)
}

function inspectTakeReplacement(shotId, clipId) {
  const timeline = useTimelineStore.getState()
  if (timeline.compoundEditContext || isExportBusy()) throw new Error('请返回主序列并结束当前导出。')
  const shot = getStoryboard().shots.find(item => item.id === shotId)
  const take = shot?.takes.find(item => item.id === shot.selectedTakeId)
  const asset = useAssetsStore.getState().assets.find(item => item.id === take?.assetId)
  const clip = timeline.clips.find(item => item.id === clipId && item.metadata?.shotId === shotId)
  const track = timeline.tracks.find(item => item.id === clip?.trackId)
  if (!clip || !asset?.url || !track || track.locked || clip.locked) throw new Error('候选离线、片段有变更或轨道已锁定。')
  if (clip.linkGroupId || clip.syncLock || timeline.transitions.some(item => item.clipAId === clip.id || item.clipBId === clip.id)) {
    throw new Error('这个片段带有联动或转场，请在原生剪辑页处理。')
  }
  if (clip.assetId === asset.id) throw new Error('当前片段已使用该候选。')
  const fps = timeline.timelineFps || 24
  const currentFrames = Math.round(clip.duration * fps)
  const scale = Number(clip.sourceTimeScale || clip.speed || 1)
  const seconds = Number(asset.duration || asset.settings?.duration)
  const sourceFrames = asset.type === 'image' ? currentFrames : Math.floor(seconds * fps / scale + 1e-7)
  if (!Number.isFinite(sourceFrames) || sourceFrames < 1) throw new Error('视频源时长未知或不足一帧。')
  return { shotId, clipId, assetId: asset.id, takeId: take.id, sourceSeconds: asset.type === 'image' ? null : seconds,
    seconds: clip.duration, duration: Math.min(currentFrames, sourceFrames) / fps,
    session: timeline.timelineSessionId, clip, track }
}

export const previewTakeReplacement = inspectTakeReplacement

export async function commitTakeReplacement(preview) {
  const { replaceWorkbenchTake } = await import('../services/mcpActions')
  const live = inspectTakeReplacement(preview.shotId, preview.clipId)
  if (live.session !== preview.session || live.clip !== preview.clip || live.track !== preview.track
    || live.assetId !== preview.assetId || live.takeId !== preview.takeId || live.duration !== preview.duration) {
    throw new Error('片段或候选已变化，请重新预览。')
  }
  replaceWorkbenchTake(live)
}
