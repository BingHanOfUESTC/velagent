const { app, dialog } = require('electron')
const { join } = require('node:path')
const { mkdirSync } = require('node:fs')

const dir = process.env.VELAGENT_TEST_DIR
const source = process.env.VELAGENT_TEST_APP
if (!dir || !source) throw new Error('Missing isolated test configuration.')
const profile = join(dir, 'profile')
const projects = join(dir, 'projects')
mkdirSync(profile, { recursive: true })
mkdirSync(projects, { recursive: true })
app.setPath('userData', profile)
app.setPath('sessionData', profile)
process.env.FFMPEG_BIN = process.env.VELAGENT_TEST_FFMPEG
process.env.FFPROBE_BIN = process.env.VELAGENT_TEST_FFPROBE
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [projects] })
require(join(source, 'electron/main.js'))

if (process.env.VELAGENT_TEST_EXPECT_NAME) {
  require('node:assert/strict').equal(app.getName(), process.env.VELAGENT_TEST_EXPECT_NAME)
  console.log('Native application name:', app.getName())
}
