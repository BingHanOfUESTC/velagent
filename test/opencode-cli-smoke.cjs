'use strict'
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const fs = require('node:fs/promises')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { sendOpenCode } = require('../code/electron/connectedAgentOpenCode.cjs')

async function main() {
  const home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'velagent-opencode-test-')))
  const workspace = path.join(home, 'Video Project 中文')
  await fs.mkdir(workspace)
  const config = path.join(home, 'config', 'opencode')
  await fs.mkdir(config, { recursive: true })
  const contents = []
  let toolCalls = 0
  const server = http.createServer(async (request, response) => {
    try {
      assert.equal(request.url, '/v1/chat/completions')
      assert.equal(request.headers.authorization, 'Bearer fixture-only')
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      const body = JSON.parse(Buffer.concat(chunks).toString())
      contents.push(body)
      const tool = body.tools?.find(entry => entry.function?.name === 'velagent_session_get_project')
      assert.ok(tool, JSON.stringify(body.tools).slice(0, 500))
      assert.ok(body.tools.every(entry => entry.function?.name.startsWith('velagent_session_')), JSON.stringify(body.tools).slice(0, 500))
      const replied = body.messages.some(message => message.role === 'tool')
      const delta = replied ? { role: 'assistant', content: 'Project: Fixture Project' } : { role: 'assistant',
        tool_calls: [{ index: 0, id: 'call_fixture', type: 'function', function: { name: tool.function.name, arguments: '{}' } }] }
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      const data = (choice, finish_reason) => 'data: ' + JSON.stringify({ id: 'chatcmpl-fixture', object: 'chat.completion.chunk',
        created: 1, model: 'fixture-model', choices: [{ index: 0, delta: choice, finish_reason }] }) + '\n\n'
      response.end(data(delta, null) + data({}, replied ? 'stop' : 'tool_calls') + 'data: [DONE]\n\n')
    } catch (error) { console.error(error); response.writeHead(400); response.end('{}') }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const globalSettings = { model: 'fixture/fixture-model',
      provider: { fixture: { npm: '@ai-sdk/openai-compatible', name: 'Loopback Fixture',
        options: { baseURL: `http://127.0.0.1:${server.address().port}/v1`, apiKey: '{env:VELAGENT_MODEL_FIXTURE_KEY}' },
        models: { 'fixture-model': { name: 'Fixture' } } } },
      mcp: { unrelated: { type: 'local', command: ['/no-such-unrelated-command'] } },
    }
    await fs.writeFile(path.join(config, 'opencode.jsonc'), '// Global CLI settings fixture\n' + JSON.stringify(globalSettings))
    const env = { ...process.env, XDG_CONFIG_HOME: path.dirname(config), XDG_DATA_HOME: path.join(home, 'data'),
      XDG_CACHE_HOME: path.join(home, 'cache'), XDG_STATE_HOME: path.join(home, 'state'),
      OPENCODE_DISABLE_MODELS_FETCH: 'true', VELAGENT_MODEL_FIXTURE_KEY: 'fixture-only' }
    delete env.OPENCODE_CONFIG
    delete env.OPENCODE_CONFIG_DIR
    delete env.OPENCODE_CONFIG_CONTENT
    const result = await sendOpenCode({ workingDirectory: workspace, context: '{}', messages: [{ role: 'user', content: 'Read the project.' }], documents: [], images: [] }, {
      env, signal: AbortSignal.timeout(45000), instructions: 'Use the VelAgent get_project tool and report the project name.',
      spawnImpl: (command, args, options) => { assert.equal(options.cwd, workspace); return spawn(command, args, options) },
      onEvent: value => console.log(value.text),
      toolSession: {
        listTools: async () => [{ name: 'get_project', description: 'Read current project', inputSchema: { type: 'object', properties: {} } }],
        callTool: async name => {
          assert.equal(name, 'get_project')
          toolCalls++
          return { content: [{ type: 'text', text: 'Fixture Project' }] }
        },
      },
    })
    assert.match(result.text, /Fixture Project/)
    assert.equal(toolCalls, 1)
    assert.equal(contents.length, 2)
    console.log('Verified OpenCode CLI, project working directory, global config, loopback-only MCP tool and final reply.')
  } finally {
    server.close()
    server.closeAllConnections()
    await fs.rm(home, { recursive: true, force: true })
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
