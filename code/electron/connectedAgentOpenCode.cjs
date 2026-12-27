'use strict'

const { execFile, spawn } = require('node:child_process')
const net = require('node:net')
const { randomBytes } = require('node:crypto')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { parse } = require('jsonc-parser')
const { createMcpGateway, abortable, checkAbort } = require('./connectedAgentMcpGateway.cjs')
const { appendDocuments } = require('./connectedAgentAttachments.cjs')

const VERSION = '1.19.0'
const fault = (code, message) => Object.assign(new Error(message), { code })
const connectionError = () => fault('OPENCODE_CONNECTION', 'VelAgent could not start the private OpenCode CLI service.')
const allowed = ['model', 'small_model', 'provider', 'enabled_providers', 'disabled_providers']
const object = value => value && typeof value === 'object' && !Array.isArray(value)
const merge = (base, next) => Object.fromEntries([...new Set([...Object.keys(base), ...Object.keys(next)])]
  .filter(key => !['__proto__', 'constructor', 'prototype'].includes(key))
  .map(key => [key, object(base[key]) && object(next[key]) ? merge(base[key], next[key]) : Object.hasOwn(next, key) ? next[key] : base[key]]))

function keepProviderSettings(text, filename) {
  const errors = []
  const config = parse(text, errors, { allowTrailingComma: true })
  if (errors.length || !object(config)) throw fault('OPENCODE_CONFIG', 'OpenCode global configuration could not be read. Check its JSON or JSONC in your terminal.')
  const selected = Object.fromEntries(allowed.filter(key => Object.hasOwn(config, key)).map(key => [key, config[key]]))
  return JSON.parse(JSON.stringify(selected), (_, value) => typeof value !== 'string' ? value : value
    .replace(/\{file:([^}]+)\}/g, (token, name) => {
      if (!filename || path.isAbsolute(name) || name.startsWith('~/')) return token
      return '{file:' + path.resolve(path.dirname(filename), name) + '}'
    }))
}

async function loadOpenCodeSettings(env = process.env) {
  const home = env.HOME || env.USERPROFILE || os.homedir()
  const root = path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'opencode')
  const configFiles = location => ['config.json', 'opencode.json', 'opencode.jsonc'].map(name => path.join(location, name))
  const files = [...configFiles(root), env.OPENCODE_CONFIG,
    ...(env.OPENCODE_CONFIG_DIR ? configFiles(env.OPENCODE_CONFIG_DIR) : [])].filter(Boolean)
  let settings = {}
  for (const filename of new Set(files)) {
    let text
    try { text = await fs.readFile(filename, 'utf8') }
    catch (error) {
      if (error.code === 'ENOENT' && filename !== env.OPENCODE_CONFIG) continue
      throw fault('OPENCODE_CONFIG', 'OpenCode global configuration could not be read.')
    }
    if (Buffer.byteLength(text) > 1024 * 1024) throw fault('OPENCODE_CONFIG', 'OpenCode global configuration is too large.')
    settings = merge(settings, keepProviderSettings(text, filename))
  }
  if (env.OPENCODE_CONFIG_CONTENT) settings = merge(settings, keepProviderSettings(env.OPENCODE_CONFIG_CONTENT))
  return settings
}

function candidates(env = process.env) {
  const home = env.HOME || env.USERPROFILE || os.homedir()
  const binary = process.platform === 'win32' ? 'opencode.exe' : 'opencode'
  return [...new Set([
    ...String(env.PATH || '').split(path.delimiter).filter(path.isAbsolute).map(dir => path.join(dir, binary)),
    path.join(home, '.opencode', 'bin', binary),
    path.join(home, '.local', 'bin', binary),
    '/opt/homebrew/bin/opencode', '/usr/local/bin/opencode',
  ])]
}

async function locateOpenCode(signal, env = process.env) {
  for (const candidate of candidates(env)) {
    checkAbort(signal)
    try { await fs.access(candidate, fs.constants.X_OK) } catch { continue }
    const version = await new Promise((resolve, reject) => {
      execFile(candidate, ['--version'], { signal, timeout: 4000, maxBuffer: 4096, shell: false, windowsHide: true },
        (error, stdout) => error ? reject(connectionError()) : resolve(stdout.trim()))
    })
    if (version !== VERSION) throw fault('OPENCODE_VERSION', `This VelAgent OpenCode adapter supports CLI ${VERSION}. The detected version is different.`)
    return { executable: candidate, version }
  }
  throw fault('OPENCODE_NOT_FOUND', 'OpenCode CLI was not found. Install it or make opencode available on PATH, then check again.')
}

async function inspectOpenCode(_options, { signal } = {}) {
  try {
    const { version } = await locateOpenCode(signal)
    await loadOpenCodeSettings()
    return { success: true, provider: 'opencode', available: true, vision: true, models: [], version,
      message: 'OpenCode CLI is ready. VelAgent uses your global OpenCode model and credentials.' }
  } catch (error) {
    checkAbort(signal)
    return { success: true, provider: 'opencode', available: false, models: [], code: error.code, message: error.message }
  }
}

async function privatePort() {
  const server = net.createServer()
  const port = await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve(server.address().port))
  })
  await new Promise(resolve => server.close(resolve))
  return port
}

function launchOpenCode({ executable, directory, workingDirectory = directory, settings, gateway, signal, port, spawnImpl = spawn, env = process.env }) {
  const username = 'velagent'
  const password = randomBytes(32).toString('hex')
  const authorization = 'Basic ' + Buffer.from(username + ':' + password).toString('base64')
  // Keep global data/auth locations. Use a private config directory with only
  // inference settings, to avoid starting unrelated global MCP servers/plugins.
  const {
    OPENCODE_CONFIG: _config, OPENCODE_CONFIG_DIR: _configDir, OPENCODE_CONFIG_CONTENT: _configContent,
    OPENCODE_PERMISSION: _permission, OPENCODE_SERVER_URL: _server, ...inherited
  } = env
  const rules = { '*': 'deny', ...(gateway ? { [gateway.serverName + '_*']: 'allow' } : {}) }
  const config = {
    ...settings, permission: rules, autoupdate: false, share: 'disabled',
    ...(gateway ? { mcp: { [gateway.serverName]: { type: 'remote', url: gateway.url, enabled: true, oauth: false,
      timeout: 650000, headers: { Authorization: 'Bearer ' + gateway.bearerToken } } } } : {}),
  }
  const child = spawnImpl(executable, ['serve', '--pure', '--hostname', '127.0.0.1', '--port', String(port)], {
    cwd: workingDirectory, stdio: ['ignore', 'pipe', 'pipe'], shell: false, windowsHide: true,
    env: { ...inherited, PWD: workingDirectory, XDG_CONFIG_HOME: path.join(directory, 'config'), OPENCODE_DISABLE_PROJECT_CONFIG: 'true',
      OPENCODE_DISABLE_AUTOUPDATE: 'true', OPENCODE_DISABLE_MODELS_FETCH: inherited.OPENCODE_DISABLE_MODELS_FETCH || 'false',
      OPENCODE_CONFIG_CONTENT: JSON.stringify(config), OPENCODE_SERVER_USERNAME: username, OPENCODE_SERVER_PASSWORD: password },
  })
  let exited = false; let stopTask
  const closed = new Promise(resolve => { child.once('close', () => { exited = true; resolve() }) })
  const stop = () => stopTask ||= (async () => {
    if (exited) return
    try { child.kill('SIGTERM') } catch {}
    const timer = setTimeout(() => { try { child.kill('SIGKILL') } catch {} }, 750)
    try { await closed } finally { clearTimeout(timer) }
  })()
  const abort = () => { void stop() }
  signal?.addEventListener('abort', abort, { once: true })
  const ready = new Promise((resolve, reject) => {
    let received = ''
    const startup = setTimeout(() => reject(connectionError()), 10000)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', chunk => {
      if (received === null) return
      received += chunk
      const match = /(?:^|\n)opencode server listening on http:\/\/127\.0\.0\.1:(\d+)(?:\r?\n|$)/i.exec(received)
      if (match && Number(match[1]) === port) {
        received = null
        clearTimeout(startup)
        resolve('http://127.0.0.1:' + Number(match[1]))
      } else if (received.length > 8192) { received = null; clearTimeout(startup); reject(connectionError()) }
    })
    child.stderr.resume()
    child.on('error', () => { clearTimeout(startup); reject(connectionError()) })
    child.once('close', () => { clearTimeout(startup); reject(connectionError()) })
  })
  return { ready, authorization, close: async () => { signal?.removeEventListener('abort', abort); await stop() } }
}

async function boundedJson(response) {
  const reader = response.body?.getReader()
  if (!reader) throw connectionError()
  const chunks = []
  let bytes = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if ((bytes += value.byteLength) > 4 * 1024 * 1024) throw fault('RESPONSE_TOO_LARGE', 'OpenCode returned too much data.')
      chunks.push(Buffer.from(value))
    }
  } finally { await reader.cancel().catch(() => {}) }
}

async function sendOpenCode(request, { signal, onEvent = () => {}, instructions, toolSession,
  assertBeforeSend, assertWorkspaceCurrent, fetchImpl = fetch, spawnImpl = spawn, env = process.env, locate = locateOpenCode } = {}) {
  const { executable } = await locate(signal, env)
  const settings = await loadOpenCodeSettings(env)
  checkAbort(signal)
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'velagent-opencode-'))
  let gateway, cli, sessionPath, exchange
  try {
    if (toolSession) gateway = await createMcpGateway({ toolSession, signal })
    const port = await privatePort()
    await assertWorkspaceCurrent?.()
    checkAbort(signal)
    onEvent({ type: 'status', text: 'Starting OpenCode CLI…' })
    cli = launchOpenCode({ executable, directory, workingDirectory: request.workingDirectory, settings, gateway, signal, port, spawnImpl, env })
    const origin = await abortable(cli.ready, signal)
    exchange = async (route, body, requestSignal = signal, method = body == null ? 'GET' : 'POST') => {
      const response = await fetchImpl(origin + route, {
        method, redirect: 'error', signal: requestSignal,
        headers: { authorization: cli.authorization, 'content-type': 'application/json', accept: 'application/json' },
        ...(body == null ? {} : { body: JSON.stringify(body) }),
      })
      if (!response.ok) { await response.body?.cancel(); throw connectionError() }
      return response.status === 204 ? null : boundedJson(response)
    }
    const health = await exchange('/global/health')
    if (health?.healthy !== true || health.version !== VERSION) throw connectionError()
    const permission = [{ permission: '*', pattern: '*', action: 'deny' }]
    if (gateway) permission.push({ permission: gateway.serverName + '_*', pattern: '*', action: 'allow' })
    const session = await exchange('/session', { title: 'VelAgent', permission })
    if (!/^ses[\w-]{1,160}$/.test(session?.id || '')) throw connectionError()
    sessionPath = '/session/' + session.id
    // Fail closed if the running CLI discarded the session permission rules.
    if (!Array.isArray(session.permission) || JSON.stringify(session.permission.map(({ permission, pattern, action }) => ({ permission, pattern, action }))) !== JSON.stringify(permission)) throw connectionError()
    const prompt = JSON.stringify({ context: JSON.parse(request.context), messages: appendDocuments(request.messages, request.documents) })
    const parts = [{ type: 'text', text: prompt }, ...request.images.map(image => ({
      type: 'file', url: image.dataUrl, mime: /^data:([^;]+)/.exec(image.dataUrl)?.[1], filename: image.label,
    }))]
    await assertWorkspaceCurrent?.()
    checkAbort(signal); assertBeforeSend?.()
    onEvent({ type: 'status', text: 'Discussing with OpenCode…' })
    const answer = await exchange(sessionPath + '/message', { system: instructions, parts })
    const content = Array.isArray(answer?.parts) ? answer.parts : []
    if (content.some(part => part.type === 'tool' && (!gateway || !part.tool?.startsWith(gateway.serverName + '_')))) throw fault('OPENCODE_TOOL_SCOPE', 'OpenCode attempted a tool outside its VelAgent session.')
    const text = content.filter(part => part.type === 'text' && typeof part.text === 'string').map(part => part.text).join('\n')
    if (answer?.info?.error || !text.trim() || Buffer.byteLength(text) > 64 * 1024) {
      throw fault('OPENCODE_PROVIDER_ERROR', 'OpenCode could not complete the reply. Check the model and credentials in OpenCode CLI.')
    }
    return { success: true, text }
  } finally {
    await gateway?.close()
    if (sessionPath && exchange && !signal?.aborted) {
      await exchange(sessionPath, null, AbortSignal.timeout(2000), 'DELETE').catch(() => {})
    }
    await cli?.close()
    await fs.rm(directory, { recursive: true, force: true })
  }
}

module.exports = { inspectOpenCode, sendOpenCode, loadOpenCodeSettings, launchOpenCode }
