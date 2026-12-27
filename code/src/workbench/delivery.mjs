function srtTime(seconds) {
  const ms = Math.round(seconds * 1000)
  const fields = [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60]
  return fields.map(value => String(value).padStart(2, '0')).join(':') + ',' + String(ms % 1000).padStart(3, '0')
}

export function buildDeliverySrt(clips, tracks, duration) {
  const visible = new Set(tracks.filter(track => track.type === 'video' && track.visible !== false).map(track => track.id))
  const cues = clips.filter(clip => clip.type === 'captions' && clip.enabled !== false && visible.has(clip.trackId))
    .flatMap(clip => (clip.captions?.cues || []).map(cue => ({
      start: Math.max(0, clip.startTime + Math.max(0, Number(cue.start))),
      end: Math.min(duration, clip.startTime + Math.min(clip.duration, Number(cue.end))),
      text: typeof cue.text === 'string' ? cue.text.trim().replace(/\r\n?/g, '\n').replace(/\n\s*\n/g, '\n') : '',
    })))
    .filter(cue => Math.round(cue.end * 1000) > Math.round(cue.start * 1000) && cue.text)
    .sort((left, right) => left.start - right.start)
  return cues.map((cue, index) => `${index + 1}\n${srtTime(cue.start)} --> ${srtTime(cue.end)}\n${cue.text}\n`).join('\n')
}
