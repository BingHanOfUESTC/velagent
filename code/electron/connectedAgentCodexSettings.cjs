'use strict'

const { readFile } = require('node:fs/promises')
const { homedir } = require('node:os')
const path = require('node:path')
const { parse } = require('smol-toml')
const { randomBytes } = require('node:crypto')

const providerFields = ['name', 'base_url', 'wire_api', 'env_key', 'env_key_instructions', 'requires_openai_auth',
  'request_max_retries', 'stream_max_retries', 'stream_idle_timeout_ms', 'supports_websockets', 'query_params',
  'env_http_headers']
const configError = () => Object.assign(new Error('Codex global configuration could not be read. Check config.toml in Codex.'), { code: 'CODEX_CONFIG' })
const envName = /^[A-Za-z_][A-Za-z0-9_]*$/

function configurationValue(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return '{' + Object.entries(value).map(([key, item]) => JSON.stringify(key) + '=' + configurationValue(item)).join(',') + '}'
  }
  return JSON.stringify(value)
}

async function loadCodexSettings(env, { includeReasoning = true } = {}) {
  const home = env.HOME || env.USERPROFILE || homedir()
  const configPath = path.join(env.CODEX_HOME || path.join(home, '.codex'), 'config.toml')
  let raw = {}
  try {
    const text = await readFile(configPath, 'utf8')
    if (Buffer.byteLength(text) > 1024 * 1024) throw configError()
    raw = parse(text)
  } catch (error) { if (error.code !== 'ENOENT') throw configError() }
  const profile = typeof raw.profile === 'string' ? raw.profiles?.[raw.profile] : null
  const config = { ...raw, ...profile }
  const provider = typeof config.model_provider === 'string' ? config.model_provider : 'openai'
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(provider)) throw configError()
  const details = raw.model_providers?.[provider]
  const selected = { model_provider: provider }
  for (const key of ['model', 'model_reasoning_effort', 'cli_auth_credentials_store', 'openai_base_url']) {
    if ((includeReasoning || key !== 'model_reasoning_effort') && typeof config[key] === 'string') selected[key] = config[key]
  }
  const extraEnv = {}
  const inherit = key => { if (envName.test(key) && typeof env[key] === 'string' && env[key]) extraEnv[key] = env[key] }
  if (provider === 'openai') {
    for (const key of ['OPENAI_API_KEY', 'CODEX_API_KEY', 'OPENAI_BASE_URL']) inherit(key)
  }
  let customReady = false
  if (details && provider !== 'openai') {
    const copy = Object.fromEntries(providerFields.filter(key => Object.hasOwn(details, key)).map(key => [key, details[key]]))
    if (typeof details.env_key === 'string') inherit(details.env_key)
    if (details.env_http_headers && typeof details.env_http_headers === 'object') {
      for (const key of Object.values(details.env_http_headers)) if (typeof key === 'string') inherit(key)
    }
    const privateEnv = value => {
      const name = 'VELAGENT_CODEX_PROVIDER_' + randomBytes(8).toString('hex')
      extraEnv[name] = value
      return name
    }
    if (!copy.env_key && typeof details.experimental_bearer_token === 'string') {
      copy.env_key = privateEnv(details.experimental_bearer_token)
    }
    if (details.http_headers && typeof details.http_headers === 'object') {
      copy.env_http_headers = { ...copy.env_http_headers }
      for (const [key, value] of Object.entries(details.http_headers)) {
        if (typeof value === 'string') copy.env_http_headers[key] = privateEnv(value)
      }
    }
    const providerKey = 'model_providers.' + provider
    selected[providerKey] = copy
    customReady = copy.requires_openai_auth !== true && (!copy.env_key || Boolean(extraEnv[copy.env_key]))
  }
  return { extraEnv, args: Object.entries(selected).flatMap(([key, value]) => ['-c', key + '=' + configurationValue(value)]),
    customReady, envKeyReady: Boolean(extraEnv.OPENAI_API_KEY || extraEnv.CODEX_API_KEY) }
}

module.exports = { loadCodexSettings }
