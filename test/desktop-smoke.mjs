import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { access, mkdir, mkdtemp, readFile, readdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const runtime = join(here, '.runtime')
const require = createRequire(join(runtime, 'package.json'))
const { _electron: electron } = require('playwright-core')
const baseline = process.argv.includes('--upstream')
const source = baseline ? join(runtime, 'upstream') : join(root, 'code')
const executablePath = process.env.VELAGENT_ELECTRON || join(runtime, 'electron', 'Electron.app', 'Contents', 'MacOS', 'Electron')
const ffmpeg = process.env.VELAGENT_FFMPEG || join(runtime, 'node_modules', '@ffmpeg-installer', 'darwin-arm64', 'ffmpeg')
const ffprobe = process.env.VELAGENT_FFPROBE || join(runtime, 'node_modules', '@ffprobe-installer', 'darwin-arm64', 'ffprobe')
const dir = await mkdtemp(join(runtime, baseline ? 'upstream-' : 'product-'))
const projects = join(dir, 'projects')
await Promise.all([access(executablePath), access(ffmpeg), access(ffprobe)])
const runMedia = (file, args) => execFileSync(file, args, { maxBuffer: 32 * 1024 ** 2, timeout: 60000 })
const render = args => runMedia(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args])

async function until(callback, message, timeout = 60000) {
  const end = Date.now() + timeout
  let cause
  while (Date.now() < end) {
    try { const result = await callback(); if (result) return result }
    catch (error) { cause = error }
    await delay(350)
  }
  throw new Error(message, { cause })
}

let rpcId = 0
async function rpc(name, args = {}) {
  const response = await fetch('http://127.0.0.1:19790/mcp', { method: 'POST',
    headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(60000),
    body: JSON.stringify({ id: ++rpcId, jsonrpc: '2.0', method: 'tools/call', params: { name, arguments: args } }) })
  const reply = await response.json()
  assert.ok(!reply.error, name + ': ' + JSON.stringify(reply.error))
  const result = reply.result.structuredContent ?? JSON.parse(reply.result.content[0].text)
  if (name !== 'get_export_status') console.log(name, JSON.stringify(result).slice(0, 180))
  assert.ok(!reply.result.isError && !result.error, name + ': ' + JSON.stringify(result).slice(0, 2500))
  return result.result ?? result
}

async function requestMaster(filePath) {
  const job = await rpc('export_timeline', { target: 'h264_project', outputPath: filePath, includeAudio: true, previewOnly: false })
  const jobId = job.jobId ?? job.job?.jobId
  assert.ok(jobId, JSON.stringify(job))
  const done = await until(async () => {
    const { job } = await rpc('get_export_status', { jobId })
    return ['completed', 'failed', 'cancelled'].includes(job?.status) && job
  }, 'Export did not finish', 120000)
  assert.equal(done.status, 'completed', JSON.stringify(done))
}

function verifyMaster(filePath, expectedSeconds, onFrame, audioStart) {
  const probe = JSON.parse(runMedia(ffprobe, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', filePath]))
  const video = probe.streams.find(stream => stream.codec_type === 'video')
  const audio = probe.streams.find(stream => stream.codec_type === 'audio')
  assert.equal(video.codec_name, 'h264')
  assert.equal(audio.codec_name, 'aac')
  assert.equal(video.avg_frame_rate, '24/1')
  assert.equal(Number(video.nb_frames), expectedSeconds * 24)
  const mono = render(['-i', filePath, '-vn', '-ac', '1', '-ar', '48000', '-f', 's16le', '-'])
  let recordedPulse
  for (let i = Math.max(0, Math.round((audioStart - 0.1) * 48000)); i * 2 + 1 < mono.length; i++) {
    if (Math.abs(mono.readInt16LE(i * 2)) > 4000) { recordedPulse = i / 48000; break }
  }
  const pixels = render(['-i', filePath, '-vf', 'scale=2:2,format=rgb24', '-an', '-f', 'rawvideo', '-'])
  assert.ok(onFrame(pixels.subarray((audioStart * 24 - 1) * 12, audioStart * 24 * 12),
                   pixels.subarray(audioStart * 24 * 12, (audioStart * 24 + 1) * 12)), 'Expected cut on marker frame')
  assert.ok(Math.abs(recordedPulse - audioStart) <= 1 / 24, `Pulse at ${recordedPulse}, expected ${audioStart}`)
  console.log(JSON.stringify({ filePath, frames: Number(video.nb_frames), width: video.width, height: video.height,
    marker: audioStart, pulse: recordedPulse, offsetFrames: (recordedPulse - audioStart) * 24 }))
}

async function verifyUpstream(page) {
  await page.getByRole('button', { name: /choose projects folder/i }).click()
  const result = await rpc('create_project', { name: 'Sync baseline', width: 320, height: 180, fps: 24, previewOnly: false })
  const projectPath = result.project?.path || join(projects, 'Sync baseline')
  const media = join(dir, 'media')
  await mkdir(media)
  const placements = []
  for (const [index, color] of ['blue', 'red', 'green'].entries()) {
    const file = join(media, color + '.mp4')
    render(['-f', 'lavfi', '-i', `color=c=${color}:s=320x180:r=24:d=2`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file])
    placements.push({ file, startSeconds: index * 2, createTrack: false })
  }
  const sources = [
    ['dialog.wav', 'sine=frequency=440:sample_rate=48000:duration=0.5', 0.5],
    ['music.wav', 'sine=frequency=110:sample_rate=48000:duration=6', 0],
    ['pulse.wav', 'aevalsrc=0.75*cos(2*PI*100*t)*exp(-50*t):s=48000:d=0.25', 2],
  ]
  for (const [name, source, startSeconds] of sources) {
    const file = join(media, name)
    render(['-f', 'lavfi', '-i', source, '-c:a', 'pcm_s16le', file])
    placements.push({ file, startSeconds, createTrack: true })
  }
  let first
  for (const item of placements) {
    const imported = await rpc('import_asset_from_path', { path: item.file, asSequence: false, previewOnly: false })
    const placed = await rpc('add_asset_to_timeline', { assetId: imported.asset.id, startSeconds: item.startSeconds,
      createTrack: item.createTrack, previewOnly: false })
    first ||= placed.clip
  }
  assert.ok(first?.id)
  await rpc('split_clip', { clipId: first.id, timeSeconds: 1, previewOnly: false })
  await rpc('add_timeline_markers', { markers: [{ timeSeconds: 2, label: 'Impact' }], previewOnly: false })
  await rpc('save_project', { previewOnly: false })
  await rpc('open_project', { projectPath, previewOnly: false })
  const onDisk = JSON.parse(await readFile(join(projectPath, 'project.comfystudio'), 'utf8'))
  assert.equal(onDisk.assets.length, 6)
  assert.equal(onDisk.timelines[0].clips.length, 7)
  const output = join(projectPath, 'renders', 'baseline.mp4')
  await requestMaster(output)
  verifyMaster(output, 6, (before, after) => before[2] > before[0] && after[0] > after[2], 2)
}

async function verifyProduct(page) {
  await page.getByRole('button', { name: '打开样片《失物招领》' }).click()
  await page.getByRole('heading', { name: '失物招领', exact: true }).waitFor({ timeout: 90000 })
  await page.screenshot({ path: join(dir, "workbench.png") })
  await page.getByRole('button', { name: '明天？', exact: true }).click()
  const draft = page.getByLabel('场次草稿')
  const original = await draft.inputValue()
  if (process.env.VELAGENT_TEST_CLI) {
    await page.getByText('OpenCode 编剧草案', { exact: true }).click()
    await page.getByRole('button', { name: '检查连接', exact: true }).click()
    await page.getByText('已连接 OpenCode 1.19.0。', { exact: true }).waitFor()
  }
  await draft.fill('夜班员低声问：“是明天？”')
  await page.getByText(/1 场草稿尚未采用/).waitFor()
  await page.getByRole('button', { name: '剪辑', exact: true }).click()
  await page.getByRole('button', { name: '创作工作台', exact: true }).click()
  assert.equal(await draft.inputValue(), '夜班员低声问：“是明天？”')
  await page.locator('.wb-scenes button').filter({ hasText: '夜班' }).click()
  await page.locator('.wb-scenes button').filter({ hasText: '明天？' }).click()
  assert.equal(await draft.inputValue(), '夜班员低声问：“是明天？”')
  await page.getByRole('button', { name: '采用草稿' }).click()
  await page.locator('.wb-current').getByText('夜班员低声问：“是明天？”', { exact: true }).waitFor()
  await page.getByRole('button', { name: '撤销创作编辑' }).click()
  assert.equal(await draft.inputValue(), original)
  await page.locator('.wb-scenes button').filter({ hasText: '收件人' }).click()
  assert.ok(await draft.getAttribute('readonly') !== null)
  await page.getByRole('button', { name: '角色与场景', exact: true }).click()
  await page.locator('.wb-reference-layout').getByText('夜班员', { exact: true }).waitFor()
  await page.locator('.wb-reference-layout').getByText('失物招领大厅', { exact: true }).waitFor()
  await page.getByRole('button', { name: '分镜', exact: true }).click()
  await page.getByLabel('搜索镜头').fill('不存在的镜头')
  await page.getByText('无匹配镜头，清空筛选').click()
  await page.locator('.wb-scenes button').filter({ hasText: '包裹' }).click()
  await page.getByLabel('对照 构图 A').check()
  await page.getByLabel('对照 构图 B').check()
  assert.equal(await page.locator('.wb-comparison figure').count(), 2)
  await page.getByRole('button', { name: '采用候选', exact: true }).click()
  await page.getByText('替换序列中的片段', { exact: true }).click()
  await page.getByLabel('替换的片段').selectOption({ index: 1 })
  await page.getByRole('button', { name: '预览替换' }).click()
  await page.getByRole('button', { name: '应用替换' }).click()
  await page.getByText('已替换，可在剪辑页撤销。', { exact: true }).waitFor()
  await page.getByRole('button', { name: '预览粗剪' }).click()
  assert.equal(await page.locator('.wb-cut-rows li').count(), 6)
  await page.getByRole('button', { name: '应用到序列' }).click()
  await rpc('undo')
  const [folder] = (await readdir(projects)).filter(name => name.startsWith('失物招领'))
  const projectPath = join(projects, folder)
  await rpc('save_project', { previewOnly: false })
  await rpc('open_project', { projectPath, previewOnly: false })
  if (process.env.VELAGENT_TEST_CLI) {
    const plan = await rpc('assemble_workbench_rough_cut')
    assert.equal(plan.plan.shots.length, 6)
    await rpc('assemble_workbench_rough_cut', plan.suggestedApplyPayload)
    await rpc('undo')
    await rpc('save_project', { previewOnly: false })
  }
  const onDisk = JSON.parse(await readFile(join(projectPath, 'project.comfystudio'), 'utf8'))
  assert.equal(onDisk.storyboard.script.scenes.length, 6)
  assert.equal(onDisk.storyboard.script.scenes.at(-1).locked, true)
  assert.equal(onDisk.timelines[0].clips.filter(clip => clip.type === 'image').length, 6)
  assert.equal(onDisk.timelines[0].clips.filter(clip => clip.type === 'audio').length, 3)
  assert.ok(onDisk.timelines[0].clips.some(clip => clip.name === 'shot-3-b.png' && clip.startTime === 9))
  assert.ok(onDisk.timelines[0].markers.some(marker => marker.time === 9))
  await page.getByRole('button', { name: '创作工作台', exact: true }).click()
  await page.getByRole('button', { name: '交付', exact: true }).click()
  if (process.env.VELAGENT_TEST_CLI) {
    const plan = await rpc('export_workbench_package')
    assert.equal(plan.plan.duration, 30)
    assert.ok(plan.plan.files.includes('captions.srt'))
    assert.equal(plan.plan.files.filter(file => file.endsWith('.wav')).length, 3)
    const job = await rpc('export_workbench_package', plan.suggestedApplyPayload)
    assert.ok(job.jobId)
    const complete = await until(async () => {
      const status = await rpc('get_workbench_delivery_status', { jobId: job.jobId })
      return ['completed', 'failed'].includes(status.status) && status
    }, 'Agent delivery did not finish')
    assert.equal(complete.status, 'completed', complete.error)
  } else {
    await page.getByRole('button', { name: '导出交付包', exact: true }).click()
    await page.locator('.wb-root [role=alert], .wb-root [role=status]').filter({ hasText: /交付包已保存至|失败|未完成/ }).first().waitFor({ timeout: 120000 })
    assert.equal(await page.locator('.wb-root [role=alert]').count(), 0)
    await page.getByText('在文件夹中显示').waitFor()
    await page.screenshot({ path: join(dir, 'delivery.png') })
  }
  const renders = join(projectPath, 'renders')
  const [version] = (await readdir(renders)).filter(name => name.startsWith('delivery-'))
  const packagePath = join(renders, version)
  const manifest = JSON.parse(await readFile(join(packagePath, 'manifest.json'), 'utf8'))
  assert.equal(manifest.version, version)
  assert.equal(manifest.stems.length, 3)
  assert.equal(manifest.durationSeconds, 30)
  const srt = await readFile(join(packagePath, manifest.subtitles), 'utf8')
  assert.match(srt, /00:00:23,000 --> 00:00:24,200/)
  assert.match(srt, /明天？/)
  for (const stem of manifest.stems) {
    const wav = JSON.parse(runMedia(ffprobe, ['-v', 'error', '-show_streams', '-of', 'json', join(packagePath, stem.file)]))
    assert.equal(wav.streams[0].sample_rate, '48000')
    assert.equal(Number(wav.streams[0].duration), 30)
  }
  verifyMaster(join(packagePath, manifest.master), 30, (before, after) => before.compare(after) !== 0, 9)
  if (process.env.VELAGENT_TEST_CLI) {
    await page.getByRole('button', { name: '创作工作台', exact: true }).click()
    await page.getByRole('button', { name: 'Agent', exact: true }).click()
    const settings = page.getByRole('button', { name: 'Assistant settings', exact: true })
    await settings.click()
    const provider = page.getByLabel('Assistant selection', { exact: true })
    await provider.selectOption('opencode')
    await page.getByRole('button', { name: 'Start OpenCode CLI chat', exact: true }).click()
    await settings.click()
    await page.getByRole('button', { name: 'Check connection', exact: true }).click()
    await page.getByText('OpenCode CLI is ready. VelAgent uses your global OpenCode model and credentials.', { exact: true }).waitFor()
    console.log('OpenCode CLI selected and checked in the actual Agent panel.')
    if (process.env.VELAGENT_TEST_NOTES) {
      await page.getByRole('button', { name: 'Back to chat', exact: true }).click()
      const note = '请把第三个镜头缩短两秒。\n保留原对白，重写字幕，再导出 MP4。'
      const composer = page.getByRole('textbox', { name: 'Message your agent' })
      await composer.fill(note)
      await page.getByRole('button', { name: 'Send message', exact: true }).click()
      await page.getByRole('button', { name: 'Note', exact: true }).click()
      const card = page.locator('.wb-note-entry')
      await card.locator('summary').click()
      assert.equal(await card.locator('pre').textContent(), note)
      await card.getByRole('button', { name: '复制提示词' }).click()
      await page.getByText('已复制提示词。', { exact: true }).waitFor()
      const tagFilter = page.locator('.wb-note-tags').getByRole('button', { name: /^字幕/ })
      await tagFilter.click()
      assert.equal(await tagFilter.getAttribute('aria-pressed'), 'true')
      assert.equal(await card.count(), 1)
      await tagFilter.click()
      await page.screenshot({ path: join(dir, 'prompt-notes.png') })
      await page.getByRole('button', { name: 'Stop response', exact: true }).click({ timeout: 3000 }).catch(() => {})
      await composer.fill('保留已有草稿')
      await page.getByLabel('搜索提示词或标签').fill('第三个 MP4')
      await page.getByLabel('筛选 Agent 来源').selectOption('opencode')
      await card.getByRole('button', { name: '追加到 Agent 草稿' }).click()
      await page.getByText('已追加到 Agent 草稿，请检查后发送。').waitFor({ timeout: 6000 })
      assert.equal(await composer.inputValue(), '保留已有草稿\n\n' + note)
      await page.getByText('清空筛选', { exact: true }).click()
      await composer.fill('请继续')
      await page.getByRole('button', { name: 'Send message', exact: true }).click()
      await page.getByRole('button', { name: 'Stop response', exact: true }).click({ timeout: 3000 }).catch(() => {})
      const saved = JSON.parse(await readFile(join(projectPath, '.velagent', 'prompt-notes.json'), 'utf8'))
      assert.deepEqual(saved.notes.map(entry => entry.text), [note])
      assert.ok(saved.notes[0].tags.includes('字幕'))
      await page.getByLabel('搜索提示词或标签').fill('找不到的字串')
      await page.getByText('没有符合筛选条件的提示词。', { exact: true }).waitFor()
      await rpc('open_project', { projectPath, previewOnly: false })
      await page.getByRole('button', { name: '创作工作台', exact: true }).click()
      await page.getByRole('button', { name: 'Note', exact: true }).click()
      await page.getByLabel('搜索提示词或标签').fill('')
      await page.locator('.wb-note-entry summary').first().waitFor()
      console.log('Verified live prompt capture, continuation filtering, tags, copy and project reopen.')
    }
  }
}

let server, app
try {
  for (const port of [5173, 19790]) {
    const occupied = await fetch(`http://127.0.0.1:${port}`, { signal: AbortSignal.timeout(800) })
      .then(() => true, () => false)
    assert.ok(!occupied, `Port ${port} is already in use. Stop the other development session before testing.`)
  }
  server = spawn(process.execPath, [join(root, 'code/node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--strictPort'], {
    cwd: source, stdio: 'inherit',
  })
  await until(async () => (await fetch('http://127.0.0.1:5173/')).ok, 'Vite did not start')
  const notesFixture = process.env.VELAGENT_TEST_NOTES ? {
    OPENCODE_CONFIG_CONTENT: JSON.stringify({ model: 'fixture/local-test', provider: { fixture: {
      npm: '@ai-sdk/openai-compatible', name: 'Note Fixture',
      options: { baseURL: 'http://127.0.0.1:9/v1', apiKey: 'note-fixture' },
      models: { 'local-test': { name: 'Note Fixture' } },
    } } }),
    OPENCODE_DISABLE_MODELS_FETCH: 'true', XDG_CONFIG_HOME: join(dir, 'cli-config'),
    XDG_DATA_HOME: join(dir, 'cli-data'), XDG_CACHE_HOME: join(dir, 'cli-cache'), XDG_STATE_HOME: join(dir, 'cli-state'),
  } : {}
  app = await electron.launch({ executablePath, args: [join(here, 'desktop-bootstrap.cjs')], env: {
    ...process.env, ...notesFixture, VELAGENT_TEST_DIR: dir, VELAGENT_TEST_APP: source,
    VELAGENT_TEST_FFMPEG: ffmpeg, VELAGENT_TEST_FFPROBE: ffprobe,
    VELAGENT_TEST_EXPECT_NAME: baseline ? '' : 'VelAgent',
  }, timeout: 45000 })
  app.process().stdout?.on('data', data => process.stdout.write(data))
  app.process().stderr?.on('data', data => process.stderr.write(data))
  const page = await until(() => app.windows().find(window => window.url().startsWith('http://127.0.0.1:5173')), 'Desktop window did not start')
  page.on('pageerror', error => console.error('Renderer:', error))
  await page.waitForLoadState('domcontentloaded')
  if (!baseline) {
    const title = await page.title()
    assert.match(title, /^VelAgent\b/)
    console.log('Window title:', title)
    const response = await until(() => fetch('http://127.0.0.1:19790/mcp', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method: 'initialize', params: {} }) }), 'MCP server did not start', 10000)
    const { result } = await response.json()
    assert.equal(result.serverInfo.name, 'velagent')
    console.log('MCP server name:', result.serverInfo.name)
    await page.getByRole('heading', { name: 'VelAgent', exact: true }).waitFor({ timeout: 15000 })
  }
  await (baseline ? verifyUpstream(page) : verifyProduct(page))
  if (!baseline && process.env.VELAGENT_TEST_LEGACY_PROJECT) {
    const legacy = await rpc('open_project', { projectPath: process.env.VELAGENT_TEST_LEGACY_PROJECT, previewOnly: false })
    assert.equal(legacy.project.name, 'Sync baseline')
    const result = await rpc('list_velorn_workflows', { limit: 1 })
    assert.ok(result)
    console.log('Opened the original Velorn project and resolved the legacy workflow tool name.')
  }
  console.log('Verified:', dir)
} catch (error) {
  console.error(error)
  throw error
} finally {
  if (app) {
    const child = app.process()
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit')
      child.kill('SIGKILL')
      await exited
    }
  }
  if (server && server.exitCode === null) {
    server.kill()
    await once(server, 'exit')
  }
}
