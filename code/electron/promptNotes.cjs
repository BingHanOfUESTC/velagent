'use strict'

const fs = require('node:fs/promises')
const { constants } = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')

const changedChannel = 'prompt-notes:changed'
const maxBytes = 32 * 1024 * 1024
const shortReplies = new Set([
  '继续', '请继续', '继续吧', '请继续吧', '继续做', '好的', '好', '可以', '确认', '同意', '收到', '谢谢', '明白了', '嗯', '行',
  'continue', 'please continue', 'go on', 'please go on', 'keep going', 'proceed', 'please proceed',
  'ok', 'okay', 'yes', 'no', 'sure', 'thanks', 'thank you', 'got it', 'confirmed', 'sounds good',
])
const stopWords = new Set([
  '请', '你', '我', '帮', '帮我', '请问', '我们的', '我们', '这个', '那个', '的', '了', '并', '和', '与', '对', '将', '把', '都', '要', '用',
  '给', '在', '里', '中', '到', '为', '一个', '进行', '一下', '一下子', '一下吧', '需要', '希望', '先', '再', '然后', '如何', '能够', '帮忙',
  'please', 'you', 'your', 'the', 'this', 'that', 'these', 'those', 'and', 'or', 'with', 'from', 'for', 'into', 'onto',
  'can', 'could', 'should', 'would', 'will', 'want', 'need', 'make', 'have', 'just', 'then', 'also', 'use', 'using',
])
const filmTerms = [
  '动态分镜', '候选素材', '候选', '分镜', '剧本', '时间线', '剪辑', '转场', '画幅', '字幕', '配音', '配乐', '拟音',
  '对白', '分轨', '交付', '导出', '超分', '混音', '音轨', '关键帧', '角色', '场景', '镜头', '粗剪', '审片',
  'ComfyUI', 'OpenCode', 'Codex', 'H.264', 'MP4', 'SRT', 'WAV', 'storyboard', 'timeline', 'voiceover', 'subtitle',
]
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' })

function shouldRecordPrompt(value) {
  const trimmed = typeof value === 'string' ? value.trim() : ''
  if (!trimmed || !/[\p{L}\p{N}]/u.test(trimmed)) return false
  const normalized = trimmed.normalize('NFKC').toLocaleLowerCase().replace(/[\p{P}\p{S}]/gu, ' ').replace(/\s+/g, ' ').trim()
  return Boolean(normalized && !shortReplies.has(normalized) && !shortReplies.has(normalized.replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu, '')))
}

const tokenPatterns = /[a-zA-Z0-9]+(?:[._-][a-zA-Z0-9]+)*/g
function extractPromptTags(text) {
  const lower = text.toLocaleLowerCase()
  const tokens = new Set(lower.match(tokenPatterns))
  const scores = new Map()
  const score = (label, weight) => {
    const key = label.toLocaleLowerCase()
    if (stopWords.has(key) || !/\p{L}/u.test(label) || Array.from(label).length < 2 || label.length > 30) return
    const previous = scores.get(key)
    if (previous) previous.weight += weight
    else scores.set(key, { label, weight })
  }
  for (const term of filmTerms) {
    if (/^\p{Script=Han}/u.test(term) ? lower.includes(term) : tokens.has(term.toLowerCase())) score(term, 5)
  }
  for (const { segment, isWordLike } of segmenter.segment(text)) {
    if (isWordLike && !/^[A-Z0-9_-]{20,}$/i.test(segment)) score(segment, 1)
  }
  return [...scores.values()].sort((a, b) => b.weight - a.weight).slice(0, 6).map(item => item.label)
}

async function notesPath(directory, create) {
  const folder = path.join(directory, '.velagent')
  if (create) await fs.mkdir(folder, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error })
  try {
    const info = await fs.lstat(folder)
    if (!info.isDirectory() || await fs.realpath(folder) !== folder) throw new Error('Invalid note directory.')
  } catch (error) {
    if (!create && error.code === 'ENOENT') return null
    throw error
  }
  return path.join(folder, 'prompt-notes.json')
}

async function readNotes(file) {
  if (!file) return []
  let handle
  try {
    handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
    const info = await handle.stat()
    if (!info.isFile() || info.size > maxBytes || await fs.realpath(file) !== file) throw new Error('Invalid note file.')
    const data = JSON.parse(await handle.readFile('utf8'))
    if (data?.version !== 1 || !Array.isArray(data.notes)) throw new Error('Invalid note document.')
    if (data.notes.some(note => !note || typeof note.id !== 'string' || typeof note.text !== 'string'
      || !Array.isArray(note.tags) || note.tags.some(tag => typeof tag !== 'string')
      || !Number.isFinite(Date.parse(note.createdAt)))) throw new Error('Invalid prompt note.')
    return data.notes
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  } finally { await handle?.close() }
}

function createPromptNoteStore() {
  const writes = new Map()
  return {
    async list(directory) {
      return readNotes(await notesPath(directory, false))
    },
    async record(directory, { prompt, requestId, provider }) {
      if (typeof prompt !== 'string' || Buffer.byteLength(prompt) > 16 * 1024) throw new Error('Prompt exceeds the note length limit.')
      if (!shouldRecordPrompt(prompt)) return false
      if (typeof requestId !== 'string' || !/^[\w-]{1,100}$/.test(requestId)) throw new Error('Invalid note request.')
      const entry = { id: requestId, text: prompt, provider: ['codex', 'opencode', 'lmstudio', 'luna'].includes(provider) ? provider : 'agent',
        tags: extractPromptTags(prompt), createdAt: new Date().toISOString() }
      const pending = (writes.get(directory) || Promise.resolve()).then(async () => {
        const target = await notesPath(directory, true)
        const notes = await readNotes(target)
        if (notes.some(note => note.id === entry.id)) return false
        const serialized = JSON.stringify({ version: 1, notes: [entry, ...notes] })
        if (Buffer.byteLength(serialized) > maxBytes) throw new Error('Prompt note storage is full.')
        const temporary = target + '.' + randomUUID() + '.tmp'
        try {
          await fs.writeFile(temporary, serialized, { flag: 'wx', mode: 0o600 })
          await fs.rename(temporary, target)
        } finally { await fs.unlink(temporary).catch(() => {}) }
        return true
      })
      const settled = pending.catch(() => {})
      writes.set(directory, settled)
      try { return await pending } finally { if (writes.get(directory) === settled) writes.delete(directory) }
    },
  }
}

function registerPromptNotes({ ipcMain, getMainWindow, bindWorkspace }) {
  const store = createPromptNoteStore()
  function requireWindow(event) {
    const contents = getMainWindow()?.webContents
    if (!contents || event.sender !== contents || event.senderFrame !== contents.mainFrame) throw new Error('Note is available only in the main VelAgent window.')
  }
  async function record(workspace, note) {
    const saved = await store.record(workspace.directory, note)
    const window = getMainWindow()
    if (saved && window && !window.isDestroyed() && !window.webContents.isDestroyed()) {
      window.webContents.send(changedChannel)
    }
    return { saved }
  }
  ipcMain.handle('prompt-notes:list', async (event, expectedContext) => {
    requireWindow(event)
    const workspace = await bindWorkspace({ expectedContext })
    return store.list(workspace.directory)
  })
  ipcMain.handle('prompt-notes:record', async (event, input) => {
    requireWindow(event)
    if (!shouldRecordPrompt(input?.prompt)) return { saved: false }
    const workspace = await bindWorkspace({ expectedContext: input.expectedContext })
    return record(workspace, input)
  })
  return { record }
}

module.exports = { shouldRecordPrompt, extractPromptTags, createPromptNoteStore, registerPromptNotes }
