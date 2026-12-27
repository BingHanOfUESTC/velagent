import { collectAudioMixClips, countExpectedAudioMixClips } from '../../electron/audioMixEligibility.mjs'
import { hasAudioSolo, isAudioTrackAudible } from '../utils/audioTrackAudibility'
import { buildDeliverySrt } from './delivery.mjs'

export function deliveryContents({ clips, tracks }, duration) {
  const srt = buildDeliverySrt(clips, tracks, duration)
  const audioClips = collectAudioMixClips(clips, tracks)
  const anySolo = hasAudioSolo(tracks)
  const stems = tracks.filter(track => track.type === 'audio' && isAudioTrackAudible(track, anySolo))
    .map((track, index) => ({ track, name: `stem-${String(index + 1).padStart(2, '0')}.wav`,
      clips: audioClips.filter(clip => clip.trackId === track.id) }))
    .filter(stem => countExpectedAudioMixClips(stem.clips, 0, duration) > 0)
  return { srt, stems }
}

export function deliveryBlocker(timeline) {
  if (timeline.compoundEditContext || timeline.clips.some(clip => clip.type === 'compound' && clip.enabled !== false)) {
    return '请先展开复合片段，或打开原生导出设置导出主片。'
  }
  if (!(timeline.getTimelineEndTime() > 0)) return '序列为空，请先在剪辑页添加片段，或在分镜页应用粗剪。'
  return ''
}
