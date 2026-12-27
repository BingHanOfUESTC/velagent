import { deliveryContents, deliveryBlocker } from './deliveryPlan'
import { captureMcpContext, assertMcpContext } from '../services/mcpContext'
import useTimelineStore from '../stores/timelineStore'
import useProjectStore from '../stores/projectStore'
import { applyRoughCut, inspectRoughCut } from './workbenchService'

const previews = new Map()
const jobs = new Map()
const maxRecords = 40
const tokenAgeMs = 10 * 60 * 1000

function remember(map, key, value) {
  map.set(key, value)
  if (map.size > maxRecords) map.delete(map.keys().next().value)
}

function previewPayload(action, payload, plan, publicPlan) {
  const context = captureMcpContext()
  const previewToken = crypto.randomUUID()
  remember(previews, previewToken, { action, context, plan, expires: Date.now() + tokenAgeMs })
  return { previewOnly: true, plan: publicPlan, context,
    suggestedApplyPayload: { ...payload, previewToken, expectedContext: context, previewOnly: false } }
}

function takePreview(action, payload) {
  const prior = previews.get(payload.previewToken)
  if (!prior || prior.action !== action || prior.expires < Date.now()) throw new Error('Create and review a fresh preview before applying.')
  previews.delete(payload.previewToken)
  assertMcpContext(prior.context, action)
  return prior
}

function roughCut(payload = {}) {
  const action = 'assemble_workbench_rough_cut'
  assertMcpContext(payload.expectedContext, action)
  if (payload.previewOnly !== false) {
    const draft = inspectRoughCut(payload.choices)
    return previewPayload(action, { choices: draft.choices }, draft, {
      track: draft.track.name, fps: draft.fps, startFrame: draft.startFrame,
      shots: draft.rows.map(({ shot, asset, startFrame, frames, slot, issue }) => ({
        shotId: shot.id, title: shot.title, assetId: asset?.id, startFrame: draft.startFrame + startFrame, frames, plannedFrames: slot, issue,
      })),
    })
  }
  const prior = takePreview(action, payload)
  applyRoughCut(prior.plan)
  return { success: true, assembledShots: prior.plan.rows.length, startFrame: prior.plan.startFrame, track: prior.plan.track.name }
}

function delivery(payload = {}) {
  const action = 'export_workbench_package'
  assertMcpContext(payload.expectedContext, action)
  if (payload.previewOnly !== false) {
    const project = useProjectStore.getState()
    const timeline = useTimelineStore.getState()
    if (typeof project.currentProjectHandle !== 'string') throw new Error('请先保存本地工程。')
    const blocker = deliveryBlocker(timeline)
    if (blocker) throw new Error(blocker)
    const duration = timeline.getTimelineEndTime()
    const { srt, stems } = deliveryContents(timeline, duration)
    return previewPayload(action, {}, null, {
      output: 'Project renders folder, in a new version directory',
      files: ['master.mp4', ...(srt ? ['captions.srt'] : []), ...stems.map(stem => stem.name), 'manifest.json'],
      duration, frameRate: timeline.timelineFps, timelineId: project.currentTimelineId,
    })
  }
  const prior = takePreview(action, payload)
  const jobId = crypto.randomUUID()
  const job = { status: 'running', jobId, session: prior.context.session, projectKey: prior.context.projectKey }
  remember(jobs, jobId, job)
  void import('./deliveryService').then(({ exportWorkbenchPackage }) => {
    assertMcpContext(prior.context, action)
    return exportWorkbenchPackage(() => assertMcpContext(prior.context, action), stage => { job.stage = stage })
  }).then(directory => Object.assign(job, { status: 'completed', directory }),
    error => Object.assign(job, { status: 'failed', error: error.message }))
  return { success: true, started: true, jobId }
}

export const MCP_WORKBENCH_ACTIONS = {
  assemble_workbench_rough_cut: roughCut,
  export_workbench_package: delivery,
  get_workbench_delivery_status: ({ jobId } = {}) => {
    const job = jobs.get(jobId), context = captureMcpContext()
    if (!job || job.session !== context.session || job.projectKey !== context.projectKey) {
      throw new Error('No matching delivery job in this project session.')
    }
    const { session, projectKey, ...publicJob } = job
    return publicJob
  },
}
