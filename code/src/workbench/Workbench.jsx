import { deliveryBlocker, deliveryContents } from './deliveryPlan'
import { planRoughCut } from './roughCut.mjs'
import { getStoryboardLabelAllocation } from '../utils/storyboardPresentation.mjs'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Clapperboard, Lock, Plus, Unlock } from 'lucide-react'
import useAssetsStore from '../stores/assetsStore'
import useProjectStore from '../stores/projectStore'
import useTimelineStore from '../stores/timelineStore'
import { applyStoryboardEdit } from '../services/storyboard'
import { getStoryboardShotLabel, normalizeStoryboard } from '../utils/storyboard.mjs'
import { applyRoughCut, commitTakeReplacement, importWorkbenchAsset, inspectRoughCut, previewTakeReplacement } from './workbenchService'
import PromptNotes from './PromptNotes'
import { captureMcpContext } from '../services/mcpContext'
import { References, ShotDirection } from './References'
import './workbench.css'

const edit = (operation, fields) => applyStoryboardEdit({ operation, ...fields })

function ScriptAssistant({ scene, onProposal }) {
  const [note, setNote] = useState('')
  const [approved, setApproved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [proposal, setProposal] = useState(null)
  const api = window.electronAPI
  if (!api?.reviseWithWorkbenchOpenCode) return null
  const run = async task => {
    setBusy(true)
    setMessage('')
    try { setMessage(await task()) }
    catch (error) { setMessage(error.message) }
    finally { setBusy(false) }
  }
  return <details className="wb-direction">
    <summary>OpenCode 编剧草案</summary>
    <div className="wb-fields">
      <label>修改要求<textarea rows="2" maxLength={1000} value={note} onChange={event => setNote(event.target.value)} /></label>
      <div><label className="wb-check"><input type="checkbox" checked={approved}
        onChange={event => setApproved(event.target.checked)} /> 允许将本场正文和修改要求发给 OpenCode 配置的模型，可能产生费用</label></div>
      <div className="wb-actions">
        <button disabled={busy} onClick={() => run(async () => {
          const response = await api.probeWorkbenchOpenCode()
          return `已连接 OpenCode ${response.version}。`
        })}>检查连接</button>
        <button disabled={busy || scene.locked || !note.trim() || !scene.text.trim() || !approved}
          onClick={() => run(async () => {
            setApproved(false)
            const result = await api.reviseWithWorkbenchOpenCode({ text: scene.text, note, approved, expectedContext: captureMcpContext() })
            setProposal({ original: scene, text: result.text })
            const cost = result.cost == null ? '费用未知' : `账单参考 USD ${result.cost}`
            return `草案已返回。${cost}${result.noteSaved === false ? '。提示词记录写入失败。' : ''}`
          })}>{busy ? '等待 OpenCode…' : '生成修订草案'}</button>
      </div>
      {message && <span role="status">{message}</span>}
      {proposal && <><p className="wb-proposal">{proposal.text}</p>
        <div><button disabled={scene.locked} onClick={() => {
          onProposal(proposal.original, proposal.text)
          setProposal(null)
        }}>载入修订草案</button></div></>}
    </div>
  </details>
}

function SceneEditor({ scene, pendingDraft, setDraft, run }) {
  const draft = pendingDraft || scene
  const changed = draft.title !== scene.title || draft.text !== scene.text
  const conflict = pendingDraft && (draft.revision !== scene.revision
    || draft.originalTitle !== scene.title || draft.originalText !== scene.text)
  const updateDraft = patch => setDraft({ ...draft, originalTitle: pendingDraft?.originalTitle ?? scene.title,
    originalText: pendingDraft?.originalText ?? scene.text, ...patch })
  const commit = action => {
    edit('edit_script', { edit: { action, sceneId: scene.id,
      expectedRevision: action === 'lock' ? scene.revision : draft.revision,
      locked: !scene.locked, title: draft.title, text: draft.text } })
    setDraft(null)
  }
  return <>
    <div className="wb-fields">
      <label>场次标题<input maxLength={200} value={draft.title} readOnly={scene.locked}
        onChange={event => updateDraft({ title: event.target.value })} /></label>
      <label>场次草稿<textarea rows="14" maxLength={12000} value={draft.text} readOnly={scene.locked}
        onChange={event => updateDraft({ text: event.target.value })} /></label>
    </div>
    <div className="wb-actions">
      <button className="wb-primary" disabled={!changed || scene.locked || conflict}
        onClick={() => run(() => commit('revise'))}>采用草稿</button>
      <button disabled={changed || conflict} onClick={() => run(() => commit('lock'))}>
        {scene.locked ? <Unlock size={14} /> : <Lock size={14} />}{scene.locked ? '解锁场次' : '锁定场次'}
      </button>
      {(changed || conflict) && <button onClick={() => setDraft(null)}>恢复到当前稿</button>}
    </div>
    {!!scene.history?.length && <details className="wb-direction">
      <summary>历史修订</summary>
      {scene.history.slice().reverse().map(previous => <div className="wb-fields" key={previous.revision}>
        <h3>修订 {previous.revision} · {previous.title}</h3><p className="wb-proposal">{previous.text}</p>
        <div><button disabled={scene.locked} onClick={() => updateDraft({ title: previous.title, text: previous.text })}>载入此修订</button></div>
      </div>)}
    </details>}
    <ScriptAssistant scene={scene} onProposal={(original, text) => setDraft({
      ...original, originalTitle: original.title, originalText: original.text, text,
    })} />
    {conflict && <p role="status">已保存的场次有更新。右栏显示当前稿，草稿仍保留。</p>}
  </>
}

function Brief({ board, run }) {
  return <details className="wb-panel wb-brief">
    <summary>创作简报</summary>
    <form className="wb-fields" key={JSON.stringify([board.title, board.brief])} onSubmit={event => {
      event.preventDefault()
      const data = new FormData(event.currentTarget)
      run(() => edit('update_board', { patch: { title: data.get('title'), brief: data.get('brief') } }))
    }}>
      <label>故事名称<input name="title" maxLength={200} defaultValue={board.title === 'Storyboard' ? '' : board.title} required /></label>
      <label>简报<textarea name="brief" rows="3" maxLength={12000} defaultValue={board.brief}
        placeholder="故事创意、观众、渠道、目标时长和创作约束" /></label>
      <div><button type="submit">保存简报</button></div>
    </form>
  </details>
}

function Writing({ board, drafts, setDrafts, run, writingSession }) {
  const [selected, setSelected] = useState(writingSession.selected)
  useLayoutEffect(() => { writingSession.selected = selected }, [selected, writingSession])
  const scenes = board.script?.scenes || []
  const scene = scenes.find(item => item.id === selected) || scenes[0]
  return <div className="wb-writing">
    <aside className="wb-panel wb-scenes">
      <h2>场次</h2>
      {scenes.map(item => <button key={item.id} aria-pressed={scene?.id === item.id} onClick={() => setSelected(item.id)}>
        {item.title || '未命名场次'} {item.locked && <Lock size={13} aria-label="已锁定" />}
      </button>)}
      <button onClick={() => run(() => {
        const result = edit('edit_script', { edit: { action: 'add' } })
        setSelected(result.board.script.scenes.at(-1).id)
      })}><Plus size={15} /> 新增场次</button>
    </aside>
    <section className="wb-panel">
      <h2>剧本草稿</h2>
      {scene ? <SceneEditor key={scene.id} scene={scene} pendingDraft={drafts[scene.id]}
        setDraft={draft => setDrafts(current => ({ ...current, [scene.id]: draft }))} run={run} />
        : <p>新增场次后，可从现有剧本粘贴正文并逐场确认。</p>}
    </section>
    <aside className="wb-panel wb-current">
      <h2>已采用稿</h2>
      {scene && <><h3>{scene.title || '未命名场次'}</h3><p>{scene.text || '暂无正文'}</p>
        <small>修订 {scene.revision} {scene.locked && '· 已锁定'}</small></>}
    </aside>
  </div>
}

function TakeMedia({ asset, label, videos, onSeek }) {
  if (!asset?.url) return <div className="wb-empty-media">素材离线或预览不可用</div>
  if (asset.type === 'image') return <img src={asset.url} alt={label} />
  return <video
    ref={element => { if (element) videos.current.set(label, element); else videos.current.delete(label) }}
    src={asset.url} aria-label={label} controls muted preload="metadata"
    onSeeked={event => onSeek(event.currentTarget)}
  />
}

function ExistingPlacements({ shot, run }) {
  const clips = useTimelineStore(state => state.clips)
  const [target, setTarget] = useState('')
  const [proposal, setProposal] = useState(null)
  const targets = clips.filter(clip => clip.metadata?.shotId === shot.id)
  if (!targets.length || !shot.selectedTakeId) return null
  return <details className="wb-direction">
    <summary>替换序列中的片段</summary>
    <div className="wb-actions">
      <select aria-label="替换的片段" value={target} onChange={event => { setTarget(event.target.value); setProposal(null) }}>
        <option value="">选择片段</option>{targets.map(clip => <option key={clip.id} value={clip.id}>
          {clip.name} · {clip.startTime.toFixed(2)} 秒
        </option>)}
      </select>
      <button disabled={!target} onClick={() => run(() => setProposal(previewTakeReplacement(shot.id, target)))}>预览替换</button>
    </div>
    {proposal && <div className="wb-actions">
      <p>现有 {proposal.seconds.toFixed(2)} 秒 · 候选源 {proposal.sourceSeconds?.toFixed(2) ?? '静帧'}{proposal.sourceSeconds != null ? ' 秒' : ''}
        {proposal.duration < proposal.seconds && (' · 裁短至 ' + proposal.duration.toFixed(2) + ' 秒，后方留空')}</p>
      <button className="wb-primary" onClick={() => run(async () => {
        await commitTakeReplacement(proposal)
        setProposal(null)
      }, '已替换，可在剪辑页撤销。')}>应用替换</button>
      <button onClick={() => setProposal(null)}>返回</button>
    </div>}
  </details>
}

function ShotEditor({ board, shot, assets, run }) {
  const [assetId, setAssetId] = useState('')
  const [comparison, setComparison] = useState([])
  const videos = useRef(new Map())
  const previewSource = comparison.length ? comparison : [shot.selectedTakeId || shot.takes[0]?.id]
  const selected = previewSource.map(id => shot.takes.find(take => take.id === id)).filter(Boolean)
  const visual = assets.filter(asset => ['image', 'video'].includes(asset.type) && !shot.takes.some(take => take.assetId === asset.id))
  const update = patch => edit('update_shot', { shotId: shot.id, patch })
  const reorder = delta => {
    const ids = board.shots.map(item => item.id)
    const at = ids.indexOf(shot.id)
    ids.splice(at, 1)
    ids.splice(at + delta, 0, shot.id)
    edit('reorder_shots', { shotIds: ids })
  }
  const syncSeek = source => {
    for (const video of videos.current.values()) {
      const next = Math.min(source.currentTime, video.duration)
      if (video !== source && Number.isFinite(next) && Math.abs(video.currentTime - next) > 0.05) video.currentTime = next
    }
  }
  const index = board.shots.indexOf(shot)
  return <section className="wb-panel">
    <div className="wb-actions">
      <h2>{getStoryboardShotLabel(board, shot)} · {shot.title}</h2>
      <button aria-label="上移镜头" disabled={index === 0} onClick={() => run(() => reorder(-1))}><ArrowUp size={14} /></button>
      <button aria-label="下移镜头" disabled={index === board.shots.length - 1} onClick={() => run(() => reorder(1))}><ArrowDown size={14} /></button>
    </div>
    <form className="wb-fields" key={JSON.stringify([shot.title, shot.description, shot.durationSeconds])} onSubmit={event => {
      event.preventDefault()
      const data = new FormData(event.currentTarget)
      run(() => update({ title: data.get('title'), description: data.get('description'), durationSeconds: Number(data.get('duration')) }))
    }}>
      <div className="wb-shot-form">
        <label>镜头标题<input name="title" defaultValue={shot.title} maxLength={200} required /></label>
        <label>时长（秒）<input name="duration" type="number" min="0.001" max="3600" step="any" defaultValue={shot.durationSeconds} required /></label>
      </div>
      <label>画面与动作<textarea name="description" rows="2" defaultValue={shot.description} maxLength={8000} /></label>
      <div><button type="submit">保存镜头</button></div>
    </form>
    <ShotDirection production={board.production} shotId={shot.id}
      onSave={patch => run(() => edit('set_shot_direction', { shotId: shot.id, patch }))} />
    <ExistingPlacements shot={shot} run={run} />
    <h3>候选审片</h3>
    {selected.length ? <div className="wb-comparison">{selected.map(take => <figure key={take.id}>
      <TakeMedia asset={assets.find(asset => asset.id === take.assetId)} label={take.id} videos={videos} onSeek={syncSeek} />
      <figcaption>{take.label} {take.workflowLabel && `· ${take.workflowLabel}`}</figcaption>
    </figure>)}</div> : <p>从素材库添加图片或视频。</p>}
    <div className="wb-takes">{shot.takes.map(take => <div className="wb-actions" key={take.id}>
      <label><input type="checkbox" checked={comparison.includes(take.id)}
        onChange={event => setComparison(event.target.checked ? [...comparison.slice(-1), take.id] : comparison.filter(id => id !== take.id))} /> 对照 {take.label}</label>
      <button disabled={take.id === shot.selectedTakeId} onClick={() => run(() => edit('select_take', { shotId: shot.id, takeId: take.id }))}>
        {take.id === shot.selectedTakeId ? '已采用' : '采用候选'}
      </button>
    </div>)}</div>
    <div className="wb-actions">
      <select aria-label="候选素材" value={assetId} onChange={event => setAssetId(event.target.value)}>
        <option value="">选择工程素材</option>{visual.map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
      </select>
      <button disabled={!assetId} onClick={() => run(() => {
        edit('attach_take', { shotId: shot.id, assetId, selectIfEmpty: false })
        setAssetId('')
      })}>添加候选</button>
      <label className="wb-import">导入候选<input type="file" accept="image/png,image/jpeg,image/webp,video/mp4,video/quicktime,video/webm" onChange={event => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (!file) return
        run(async () => {
          const asset = await importWorkbenchAsset(file, file.type.startsWith('video/') ? 'video' : 'images')
          edit('attach_take', { shotId: shot.id, assetId: asset.id, selectIfEmpty: false })
        })
      }} /></label>
    </div>
  </section>
}

function Shots({ board, assets, run, onEditor, rows }) {
  const [query, setQuery] = useState('')
  const [issuesOnly, setIssuesOnly] = useState(false)
  const { labels } = getStoryboardLabelAllocation(board)
  const visible = rows.filter(({ shot, issue }) => (!issuesOnly || issue)
    && [labels.get(shot.id), shot.title, shot.description].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  const [selected, setSelected] = useState(null)
  const [preview, setPreview] = useState(null)
  const shot = board.shots.find(item => item.id === selected) || board.shots[0]
  return <div className="wb-writing">
    <aside className="wb-panel wb-scenes">
      <h2>镜头顺序</h2>
      <label className="wb-notes-search">
        <input type="search" aria-label="搜索镜头" placeholder="编号、标题或动作" value={query} onChange={event => setQuery(event.target.value)} />
      </label>
      <button aria-pressed={issuesOnly} onClick={() => setIssuesOnly(!issuesOnly)}>只看待处理 · {rows.filter(row => row.issue).length}</button>
      {!visible.length && rows.length > 0 && <button onClick={() => { setQuery(''); setIssuesOnly(false) }}>无匹配镜头，清空筛选</button>}
      {visible.map(({ shot: item, issue }) => <button key={item.id} aria-pressed={shot?.id === item.id} onClick={() => setSelected(item.id)}>
        <span>{labels.get(item.id)} · {item.title}{issue && <small className="wb-warning" title={issue}> · 待处理</small>}</span><small>{item.durationSeconds} 秒</small>
      </button>)}
      <button onClick={() => run(() => setSelected(edit('add_shot').shotId))}><Plus size={15} /> 新增镜头</button>
    </aside>
    {shot ? <ShotEditor key={shot.id} shot={shot} board={board} assets={assets} run={run} />
      : <section className="wb-panel"><h2>分镜计划</h2><p>添加镜头并选择工程素材作为候选。</p></section>}
    <aside className="wb-panel">
      <h2>粗剪预览</h2>
      <p>按分镜顺序追加到当前序列末尾。可在剪辑页撤销整批操作。</p>
      {rows.find(row => row.shot === shot)?.issue && <p className="wb-warning">{rows.find(row => row.shot === shot).issue}</p>}
      <button disabled={!board.shots.length} onClick={() => run(() => setPreview(inspectRoughCut()))}>预览粗剪</button>
      {preview && <>
        <p>{preview.track.name} · 从帧 {preview.startFrame} 开始</p>
        <ol className="wb-cut-rows">{preview.rows.map(row => <li key={row.shot.id}>
          <button onClick={() => setSelected(row.shot.id)}>{row.shot.title || labels.get(row.shot.id)}</button><span>第 {preview.startFrame + row.startFrame} 帧 · {row.frames} 帧</span>
          {row.issue && <small role="status">{row.issue}</small>}
          {row.short && <select aria-label={`${row.shot.title} 时长处理`} value={preview.choices[row.shot.id] || ''}
            onChange={event => run(() => setPreview(inspectRoughCut({ ...preview.choices, [row.shot.id]: event.target.value })))}>
            <option value="">选择处理方式</option><option value="gap">留空</option><option value="shorten">裁短</option>
          </select>}
        </li>)}</ol>
        <button className="wb-primary" disabled={preview.rows.some(row => row.issue)} onClick={() => run(() => {
          applyRoughCut(preview)
          setPreview(null)
          onEditor()
        })}>应用到序列</button>
      </>}
    </aside>
  </div>
}

function DeliverySummary({ duration }) {
  const tracks = useTimelineStore(state => state.tracks)
  const clips = useTimelineStore(state => state.clips)
  const { srt, stems } = useMemo(() => deliveryContents({ tracks, clips }, duration), [tracks, clips, duration])
  return <div className="wb-summary">
    <span>主片 <strong>{duration.toFixed(2)} 秒</strong></span>
    <span>{srt ? '字幕 · captions.srt' : '无有效可见字幕，将跳过 SRT'}</span>
    <span>WAV 分轨 <strong>{stems.length}</strong> · {stems.map(stem => stem.track.name).join('、') || '无可听音轨'}</span>
    <span>版本清单 · manifest.json</span>
  </div>
}

const prompts = {
  writing: '请阅读当前简报和已采用的剧本，指出叙事和对白中最值得改进的三处，给出改写建议，保留锁定场次，先不要修改工程。',
  shots: '请检查当前分镜的候选素材和时长，列出待处理镜头并预览粗剪，等我确认后再应用。',
  delivery: '请预览当前序列的交付清单，检查时长、字幕和音频分轨，等我确认后再导出。',
  references: '请核对角色、场景与分镜的关联，列出缺少参考素材的镜头，先不要修改工程。',
}

function WorkbenchSession({ writingSession, onPrompt, initialMode, onEditor, onExport, onConnections, onAgent, onReferences }) {
  const project = useProjectStore(state => state.currentProject)
  const assets = useAssetsStore(state => state.assets)
  const [mode, setMode] = useState(initialMode)
  const [drafts, setDrafts] = useState(writingSession.drafts)
  useLayoutEffect(() => { writingSession.drafts = drafts }, [drafts, writingSession])
  const [message, setMessage] = useState('')
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const [packagePath, setPackagePath] = useState('')
  const pending = useRef(false)
  const fps = useTimelineStore(state => state.timelineFps || 24)
  const duration = useTimelineStore(state => state.getTimelineEndTime())
  const blocker = useTimelineStore(deliveryBlocker)
  const canUndo = useProjectStore(state => state.projectHistory.length > 0)
  const [stage, setStage] = useState('')
  const { board, rows, problem } = useMemo(() => {
    try {
      const board = normalizeStoryboard(project.storyboard)
      return { board, rows: board.shots.length ? planRoughCut(board, assets, fps) : [] }
    } catch (problem) { return { problem } }
  }, [project.storyboard, assets, fps])
  if (problem) return <div className="wb-root" role="alert">{problem.message}</div>
  const draftCount = (board.script?.scenes || []).filter(scene => {
    const draft = drafts[scene.id]
    return draft && (draft.title !== scene.title || draft.text !== scene.text)
  }).length
  const run = async (action, success = '') => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setMessage('')
    try { await action(); setError(false); setMessage(success); return true }
    catch (problem) { setError(true); setMessage(problem.message) }
    finally { pending.current = false; setBusy(false) }
  }
  const stagePrompt = text => run(async () => {
    const result = await onPrompt(text)
    if (!result.success) throw new Error(result.error)
  }, '已追加到 Agent 草稿，请检查后发送。')
  const save = async () => {
    if (!await useProjectStore.getState().saveProject()) throw new Error('工程保存失败。')
  }
  return <div className="wb-root">
    <header className="wb-heading">
      <div className="wb-project"><Clapperboard size={22} /><div><h1>{board.title === 'Storyboard' ? project.name : board.title}</h1>
        <p>{board.brief || '剧本与分镜'}</p></div></div>
      <div className="wb-actions">
        <button onClick={onConnections}>连接设置</button>
        <button aria-pressed={mode === 'notes'} onClick={() => setMode('notes')}>Note</button>
        <button onClick={onAgent}>Agent</button>
        {prompts[mode] && <button disabled={busy} title="仅填入草稿，确认后再发送" onClick={() => stagePrompt(prompts[mode])}>让 Agent 检查{({writing:'剧本', shots:'分镜', references:'参考', delivery:'交付'})[mode]}</button>}
      </div>
    </header>
    <div className="wb-actions wb-toolbar">
      <button aria-pressed={mode === 'writing'} onClick={() => setMode('writing')}>写作</button>
      <button aria-pressed={mode === 'references'} onClick={() => setMode('references')}>角色与场景</button>
      <button aria-pressed={mode === 'shots'} onClick={() => setMode('shots')}>分镜</button>
      <button onClick={onEditor}>剪辑</button>
      <button aria-pressed={mode === 'delivery'} onClick={() => setMode('delivery')}>交付</button>
      <span style={{ flex: 1 }} />
      <button disabled={busy || !canUndo}
        onClick={() => run(() => useProjectStore.getState().undoTimelineStructureChange(), '已撤销。')}>撤销创作编辑</button>
      <button className="wb-primary" disabled={busy} onClick={() => run(save, draftCount ? '已保存工程，未包含待采用的场次草稿。' : '工程已保存。')}>保存工程</button>
    </div>
    <div className="wb-summary">
      <span>场次 <strong>{board.script?.scenes.length || 0}</strong></span>
      <span>就绪镜头 <strong>{rows.filter(row => !row.issue).length} / {rows.length}</strong></span>
      <span>计划 <strong>{Number(rows.reduce((sum, row) => sum + row.shot.durationSeconds, 0).toFixed(2))} 秒</strong></span>
      <span>序列 <strong>{Number(duration.toFixed(2))} 秒 · {fps} fps</strong></span>
      {draftCount > 0 && <span className="wb-warning">{draftCount} 场草稿尚未采用，关闭或切换工程前请采用并保存</span>}
      {stage && <span role="status">{stage}</span>}
      {message && <span className={error ? 'wb-error' : ''} role={error ? 'alert' : 'status'}>{message}</span>}
    </div>
    {mode === 'writing' && <><Brief board={board} run={run} /><Writing writingSession={writingSession} board={board} drafts={drafts} setDrafts={setDrafts} run={run} /></>}
    {mode === 'notes' && <PromptNotes onPrompt={stagePrompt} />}
    {mode === 'shots' && <Shots rows={rows} board={board} assets={assets} run={run} onEditor={onEditor} />}
    {mode === 'delivery' && <section className="wb-panel">
      <h2>交付当前序列</h2>
      {blocker ? <p className="wb-warning">{blocker}</p> : <DeliverySummary duration={duration} />}
      <p>输出 H.264 主片、可见的字幕、独立 WAV 分轨和版本清单。分轨包含音轨推子与片段自动化。</p>
      <div className="wb-actions">
        <button className="wb-primary" disabled={busy || !!blocker || !window.electronAPI?.runExportInWorker} onClick={() => run(async () => {
          setPackagePath('')
          const { exportWorkbenchPackage } = await import('./deliveryService')
          try { setPackagePath(await exportWorkbenchPackage(undefined, setStage)) }
          finally { setStage('') }
        })}>导出交付包</button>
        <button onClick={onExport}>打开原生导出设置</button>
      </div>
      {packagePath && <div className="wb-actions"><p role="status">交付包已保存至 {packagePath}</p>
        <button onClick={() => run(async () => {
          const result = await window.electronAPI.showItemInFolder(packagePath)
          if (!result.success) throw new Error('无法定位交付包，请检查目录是否已移动。')
        })}>在文件夹中显示</button>
      </div>}
    </section>}
    {mode === 'references' && <References board={board} assets={assets} onBoard={onReferences}
      commit={(operation, fields, start) => run(() => {
        if (start) edit('start_production', start)
        edit(operation, fields)
      })} />}
  </div>
}

export default function Workbench(props) {
  const project = useProjectStore(state => state.currentProject)
  const handle = useProjectStore(state => state.currentProjectHandle)
  const loading = useProjectStore(state => state.isLoading)
  return project && !loading && <WorkbenchSession key={JSON.stringify([String(handle), project.created, project.name])} {...props} />
}
