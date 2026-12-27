export const SCRIPT_VERSION = 1
const HISTORY_LIMIT = 8
export const emptyScript = () => ({ version: SCRIPT_VERSION, scenes: [] })

function validateText(value, limit) {
  if (typeof value !== 'string' || value.length > limit || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)) {
    throw new Error(`请输入不超过 ${limit} 字的正文。`)
  }
  return value
}

export function normalizeScript(script) {
  if (script == null) return emptyScript()
  if (script.version !== SCRIPT_VERSION || !Array.isArray(script.scenes) || script.scenes.length > 200) {
    throw new Error('无法编辑此剧本版本，或场次数超过 200。')
  }
  const ids = new Set()
  const scenes = script.scenes.map(scene => {
    if (!scene || typeof scene.id !== 'string' || !/^[\w-]{1,100}$/.test(scene.id)
      || ids.has(scene.id) || !Number.isSafeInteger(scene.revision) || scene.revision < 0
      || typeof scene.locked !== 'boolean') throw new Error('场次数据无效。')
    ids.add(scene.id)
    const history = scene.history
    if (history != null && (!Array.isArray(history) || history.length > HISTORY_LIMIT)) {
      throw new Error('场次历史无效。')
    }
    const revisions = history?.map((entry, index) => {
      if (!entry || !Number.isSafeInteger(entry.revision) || entry.revision < 0
        || entry.revision >= scene.revision || (index > 0 && entry.revision <= history[index - 1].revision)) {
        throw new Error('场次历史修订号无效。')
      }
      return { revision: entry.revision, title: validateText(entry.title, 200), text: validateText(entry.text, 12000) }
    })
    return { id: scene.id, revision: scene.revision, locked: scene.locked,
      title: validateText(scene.title, 200), text: validateText(scene.text, 12000),
      ...(revisions?.length ? { history: revisions } : {}) }
  })
  return { version: SCRIPT_VERSION, scenes }
}

export function editScript(raw, edit, idFactory) {
  const script = normalizeScript(raw)
  if (edit.action === 'add') {
    script.scenes.push({ id: idFactory('scene'), revision: 0, locked: false,
      title: edit.title ?? `场次 ${script.scenes.length + 1}`, text: edit.text ?? '' })
    return normalizeScript(script)
  }
  const scene = script.scenes.find(item => item.id === edit.sceneId)
  if (!scene || scene.revision !== edit.expectedRevision) throw new Error('场次已变化。请保留草稿，通过对照检查后重新提交。')
  if (edit.action === 'lock') {
    if (typeof edit.locked !== 'boolean') throw new Error('锁定状态无效。')
    if (scene.locked === edit.locked) return script
    scene.locked = edit.locked
  } else if (edit.action === 'revise') {
    if (scene.locked) throw new Error('场次已锁定，请先解锁。')
    const title = validateText(edit.title, 200)
    const text = validateText(edit.text, 12000)
    if (title === scene.title && text === scene.text) return script
    scene.history = [...(scene.history || []), { revision: scene.revision, title: scene.title, text: scene.text }].slice(-HISTORY_LIMIT)
    scene.title = title
    scene.text = text
  } else throw new Error('未知剧本操作。')
  scene.revision += 1
  return normalizeScript(script)
}
