import { countExpectedAudioMixClips } from '../../electron/audioMixEligibility.mjs'
import { deliveryContents, deliveryBlocker } from './deliveryPlan'
import useAssetsStore from '../stores/assetsStore'
import useProjectStore from '../stores/projectStore'
import useTimelineStore from '../stores/timelineStore'
import { MCP_EXPORT_ACTIONS } from '../services/mcpExportParity'
import { isExportBusy } from '../stores/exportActivityStore'
import { serializeAudioAssetsForMix, serializeAudioClipForMix, serializeAudioTracksForMix } from '../services/exporter'

const delay = () => new Promise(resolve => setTimeout(resolve, 500))
const requireSuccess = (result, label) => {
  if (!result?.success) throw new Error(`${label}失败：${result?.error || '未知错误'}`)
}

let delivering = false

export async function exportWorkbenchPackage(verifyCurrent = () => {}, report = () => {}) {
  const api = window.electronAPI
  const project = useProjectStore.getState()
  if (!api?.runExportInWorker || typeof project.currentProjectHandle !== 'string') throw new Error('请在桌面端打开一个本地工程。')
  if (delivering || isExportBusy()) throw new Error('已有交付任务正在运行。')
  delivering = true
  let dir
  try {
    const version = `delivery-${crypto.randomUUID().slice(0, 12)}`
    const outputFolder = await api.pathJoin(project.currentProjectHandle, 'renders', version)
    const masterPath = await api.pathJoin(outputFolder, 'master.mp4')
    if (useProjectStore.getState().currentProjectHandle !== project.currentProjectHandle
      || useProjectStore.getState().currentTimelineId !== project.currentTimelineId) throw new Error('工程或序列已切换，请重新开始交付。')
    verifyCurrent()
    const timeline = useTimelineStore.getState()
    const blocker = deliveryBlocker(timeline)
    if (blocker) throw new Error(blocker)
    const duration = timeline.getTimelineEndTime()
    const snapshot = structuredClone({
      clips: timeline.clips, tracks: timeline.tracks,
      assets: useAssetsStore.getState().assets.map(asset => ({
        id: asset.id, type: asset.type, name: asset.name, path: asset.path, url: asset.url,
        contentHash: asset.contentHash ?? asset.sha256 ?? null, sourceVersion: asset.sourceVersion ?? null,
      })),
    })
    const clipManifest = snapshot.clips.map(clip => ({
      id: clip.id, trackId: clip.trackId, assetId: clip.assetId || null, start: clip.startTime,
      duration: clip.duration, sourceIn: clip.trimStart, sourceOut: clip.trimEnd,
      enabled: clip.enabled !== false, shotId: clip.metadata?.shotId ?? null, takeId: clip.metadata?.takeId ?? null,
    }))
    const { srt, stems } = deliveryContents(snapshot, duration)
    const audioAssets = serializeAudioAssetsForMix(snapshot.assets)
    report('正在渲染主片…')
    const started = await MCP_EXPORT_ACTIONS.export_timeline({ target: 'h264_project', outputPath: masterPath, previewOnly: false })
    if (!started.started) throw new Error(started.error || '主片导出未开始。')
    dir = outputFolder
    for (;;) {
      const { job } = await MCP_EXPORT_ACTIONS.get_export_status({ jobId: started.jobId })
      if (job.status === 'completed') break
      if (job.status === 'failed' || job.status === 'cancelled') throw new Error(job.error || '主片导出已中断。')
      await delay()
    }
    for (const [index, stem] of stems.entries()) {
      report(`正在混音 ${index + 1} / ${stems.length} · ${stem.track.name}`)
      const mix = await api.mixAudio({
        projectPath: project.currentProjectHandle, outputPath: await api.pathJoin(dir, stem.name),
        rangeStart: 0, rangeEnd: duration, sampleRate: 48000, channels: 2, masterVolume: 100,
        clips: stem.clips.map(serializeAudioClipForMix), tracks: serializeAudioTracksForMix([stem.track]), assets: audioAssets,
      })
      requireSuccess(mix, stem.track.name)
      if (mix.clipCount !== countExpectedAudioMixClips(stem.clips, 0, duration)) throw new Error(`分轨 ${stem.track.name} 缺少素材。`)
    }
    report('正在写入字幕和版本清单…')
    if (srt) requireSuccess(await api.writeFile(await api.pathJoin(dir, 'captions.srt'), srt), '字幕写入')
    const referenced = new Set(clipManifest.map(clip => clip.assetId))
    const manifest = {
      schemaVersion: 1, version, project: project.currentProject.name, timelineId: project.currentTimelineId,
      durationSeconds: duration, createdAt: new Date().toISOString(), master: 'master.mp4',
      width: started.plan.options.width, height: started.plan.options.height, fps: started.plan.options.fps,
      subtitles: srt ? 'captions.srt' : null,
      stemPolicy: 'Audible tracks, with clip automation and track faders, before track/master inserts and the master fader.',
      stems: stems.map(stem => ({ trackId: stem.track.id, name: stem.track.name, file: stem.name })),
      clips: clipManifest,
      assets: snapshot.assets.filter(asset => referenced.has(asset.id)).map(({ url, ...asset }) => ({
        ...asset, path: asset.path?.startsWith('assets/') ? asset.path : null,
      })),
    }
    requireSuccess(await api.writeFile(await api.pathJoin(dir, 'manifest.json'), JSON.stringify(manifest, null, 2)), '版本清单写入')
    return dir
  } catch (error) {
    if (dir) throw new Error(`${error.message} 未完成的输出保留在 ${dir}。`)
    throw error
  } finally {
    delivering = false
  }
}
