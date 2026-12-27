'use strict'
const { randomUUID } = require('node:crypto')
const { inspectOpenCode, sendOpenCode } = require('./connectedAgentOpenCode.cjs')

function createOpenCodeBridge({ inspect = inspectOpenCode, send = sendOpenCode, bindWorkspace, recordPrompt } = {}) {
  let running = false
  const probe = async () => {
    const found = await inspect({}, { signal: AbortSignal.timeout(10000) })
    if (!found?.available) throw new Error(found?.message || 'OpenCode CLI is unavailable.')
    return { version: found.version }
  }
  const revise = async input => {
    if (input?.approved !== true || typeof input.text !== 'string' || !input.text.trim() || input.text.length > 12000
      || typeof input.note !== 'string' || !input.note.trim() || input.note.length > 1000) {
      throw new Error('请确认调用并填写有效的场次正文与修改要求。')
    }
    if (running) throw new Error('已有一个编剧草案正在运行。')
    running = true
    try {
      const signal = AbortSignal.timeout(90000)
      const workspace = await bindWorkspace?.({ expectedContext: input.expectedContext, signal })
      let noteSaved = true
      if (workspace && recordPrompt) {
        await recordPrompt(workspace, { requestId: randomUUID(), provider: 'opencode', prompt: input.note })
          .catch(() => { noteSaved = false })
      }
      const result = await send({
        ...(workspace ? { workingDirectory: workspace.directory } : {}),
        context: '{}', messages: [{ role: 'user', content: JSON.stringify({ 原场次: input.text, 修改要求: input.note }) }],
        documents: [], images: [],
      }, {
        signal, assertWorkspaceCurrent: workspace?.assertCurrent,
        instructions: '你是短片编剧。只根据提供的场次文本和修改要求输出改写后的纯正文，保留已建立的事实。',
      })
      if (!result?.success || typeof result.text !== 'string' || !result.text.trim() || result.text.length > 12000) {
        throw new Error('OpenCode 未返回有效的场次草案。')
      }
      return { text: result.text.trim(), cost: null, ...(noteSaved ? {} : { noteSaved: false }) }
    } finally { running = false }
  }
  return { probe, revise }
}

function registerWorkbenchOpenCode({ ipcMain, getMainWindow, bindWorkspace, recordPrompt }) {
  const bridge = createOpenCodeBridge({ bindWorkspace, recordPrompt })
  const allowMainFrame = event => {
    const contents = getMainWindow()?.webContents
    if (!contents || event.sender !== contents || event.senderFrame !== contents.mainFrame) throw new Error('此操作仅可从工作台运行。')
  }
  ipcMain.handle('workbench:openCodeProbe', event => { allowMainFrame(event); return bridge.probe() })
  ipcMain.handle('workbench:openCodeRevise', (event, input) => { allowMainFrame(event); return bridge.revise(input) })
}

module.exports = { createOpenCodeBridge, registerWorkbenchOpenCode }
