export function planRoughCut(board, assets, fps, choices = {}) {
  if (!board.shots.length) throw new Error('请先添加镜头。')
  if (!Number.isFinite(fps) || fps <= 0) throw new Error('当前序列帧率无效。')
  const assetsById = new Map(assets.map(asset => [asset.id, asset]))
  let exactEnd = 0
  let previousFrame = 0
  let shortened = 0
  return board.shots.map(shot => {
    exactEnd += shot.durationSeconds * fps
    const endFrame = Math.max(previousFrame + 1, Math.round(exactEnd))
    const slot = endFrame - previousFrame
    const startFrame = previousFrame - shortened
    previousFrame = endFrame
    const take = shot.takes.find(item => item.id === shot.selectedTakeId)
    const asset = assetsById.get(take?.assetId)
    if (!asset || asset.unavailable || asset.offline || asset.url === null || !['image', 'video'].includes(asset.type)) {
      return { shot, startFrame, slot, frames: 0, issue: '请采用可用的图片或视频候选。' }
    }
    const seconds = Number(asset.duration || asset.settings?.duration)
    const available = asset.type === 'image' ? slot : Math.floor(seconds * fps + 1e-7)
    if (!Number.isFinite(available) || available < 1) {
      return { shot, take, asset, startFrame, slot, frames: 0, issue: '视频源时长未知或不足一帧。' }
    }
    const frames = Math.min(slot, available)
    const short = frames < slot
    const choice = choices[shot.id]
    if (short && choice === 'shorten') shortened += slot - frames
    return { shot, take, asset, startFrame, slot, frames, short,
      issue: short && choice !== 'shorten' && choice !== 'gap' ? '候选短于计划，请选择裁短或留空。' : null }
  })
}
