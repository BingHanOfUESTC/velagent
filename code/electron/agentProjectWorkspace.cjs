'use strict'
const fs = require('node:fs/promises')
const path = require('node:path')

const problem = (code, message) => Object.assign(new Error(message), { code })
const cancelled = () => problem('CANCELLED', '工程或会话已切换。请从当前工程重新发送。')
const contextOf = result => result?.context || result
const sameProject = (left, right) => ['session', 'projectKey', 'timelineSessionId'].every(key => left?.[key] === right?.[key])

async function bindAgentProjectWorkspace(getContext, { expectedContext, signal } = {}) {
  if (signal?.aborted) throw cancelled()
  const current = contextOf(await getContext())
  if (signal?.aborted || (expectedContext && !sameProject(current, expectedContext))) throw cancelled()
  const projectKey = current?.projectKey
  if (typeof projectKey !== 'string' || !path.isAbsolute(projectKey) || /[\x00-\x1f]/.test(projectKey)) {
    throw problem('INVALID_REQUEST', '请先打开一个已保存的本地视频工程。')
  }

  const readDirectory = async () => {
    try {
      const directory = await fs.realpath(projectKey)
      if (!(await fs.stat(directory)).isDirectory()) throw new Error('Not a directory')
      return directory
    } catch {
      throw problem('INVALID_REQUEST', '无法访问当前视频工程目录。')
    }
  }

  const directory = await readDirectory()
  const assertCurrent = async () => {
    if (signal?.aborted || await readDirectory() !== directory) throw cancelled()
    const live = contextOf(await getContext())
    if (signal?.aborted || !sameProject(current, live)) throw cancelled()
  }
  await assertCurrent()
  return { directory, context: current, assertCurrent }
}

module.exports = { bindAgentProjectWorkspace }
