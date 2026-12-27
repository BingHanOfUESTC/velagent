'use strict'
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const fs = require('node:fs/promises')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { sendCodex } = require('../code/electron/connectedAgentCodex.cjs')

async function main() {
  const home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'velagent-codex-test-')))
  const workspace = path.join(home, 'Video Project 中文')
  await fs.mkdir(workspace)
  const requests = []
  let calls = 0
  const server = http.createServer(async (request, response) => {
    try {
      if (request.method !== 'POST' || request.url !== '/v1/responses') { response.writeHead(404); response.end(); return }
      assert.equal(request.headers.authorization, 'Bearer fixture-codex-key')
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      requests.push(JSON.parse(Buffer.concat(chunks)))
      const output = requests.length === 1
        ? { id: 'ct_fixture', type: 'custom_tool_call', namespace: 'functions', name: 'exec', call_id: 'call_fixture',
          input: 'text(await tools.mcp__velagent_session__get_project({}));', status: 'completed' }
        : { id: 'msg_fixture', type: 'message', role: 'assistant', status: 'completed',
          content: [{ type: 'output_text', text: 'Project: Fixture Project' }] }
      const value = { id: 'resp_fixture_' + requests.length, object: 'response', created_at: 1, status: 'completed',
        model: 'gpt-6-astra', output: [output] }
      response.writeHead(200, { 'Content-Type': 'text/event-stream' })
      for (const event of [
        { type: 'response.created', response: { ...value, status: 'in_progress', output: [] } },
        { type: 'response.output_item.added', output_index: 0, item: output },
        { type: 'response.output_item.done', output_index: 0, item: output },
        { type: 'response.completed', response: value },
      ]) response.write('event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n')
      response.end()
    } catch (error) { console.error(error); response.writeHead(400); response.end('{}') }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const config = `model = "gpt-6-astra"
model_provider = "fixture"

[model_providers.fixture]
name = "Loopback Fixture"
base_url = "http://127.0.0.1:${server.address().port}/v1"
env_key = "VELAGENT_FIXTURE_CODEX_KEY"
wire_api = "responses"
requires_openai_auth = false

[mcp_servers.unrelated]
command = "/must-not-use-global-mcp"
`
    await fs.writeFile(path.join(home, 'config.toml'), config)
    const result = await sendCodex({ workingDirectory: workspace, context: '{}', messages: [{ role: 'user', content: 'Read the project' }], documents: [], images: [] }, {
      sourceEnv: { ...process.env, CODEX_HOME: home, VELAGENT_FIXTURE_CODEX_KEY: 'fixture-codex-key' },
      signal: AbortSignal.timeout(25000),
      spawnImpl: (command, args, options) => { assert.equal(options.cwd, workspace); return spawn(command, args, options) },
      onEvent: event => { if (event.type === 'status') console.log(event.text) },
      toolSession: {
        listTools: async () => [{ name: 'get_project', description: 'Read current project', inputSchema: { type: 'object', properties: {} } }],
        callTool: async name => {
          assert.equal(name, 'get_project')
          calls++
          return { content: [{ type: 'text', text: 'Fixture Project' }] }
        },
      },
    })
    assert.match(result.text, /Fixture Project/)
    assert.equal(calls, 1)
    assert.equal(requests.length, 2)
    assert.equal(requests[0].model, 'gpt-6-astra')
    assert.match(JSON.stringify(requests[1].input), /Fixture Project/)
    console.log('Verified Codex CLI, project working directory, global provider and environment credential, MCP call and final reply.')
  } finally {
    server.close()
    server.closeAllConnections()
    await fs.rm(home, { recursive: true, force: true })
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
