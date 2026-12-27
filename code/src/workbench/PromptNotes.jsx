import { useEffect, useMemo, useState } from 'react'
import { Clipboard, Search } from 'lucide-react'
import useProjectStore from '../stores/projectStore'
import { captureMcpContext } from '../services/mcpContext'

const providers = { codex: 'Codex CLI', opencode: 'OpenCode CLI', lmstudio: 'LM Studio', luna: 'Velo' }
const formatTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })

export default function PromptNotes({ onPrompt }) {
  const handle = useProjectStore(state => state.currentProjectHandle)
  const loadingProject = useProjectStore(state => state.isLoading)
  const [entries, setEntries] = useState([])
  const [query, setQuery] = useState('')
  const [tag, setTag] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [copyStatus, setCopyStatus] = useState('')
  const [provider, setProvider] = useState('')
  const [limit, setLimit] = useState(30)
  useEffect(() => { setLimit(30); setCopyStatus('') }, [query, tag, provider])
  const api = window.electronAPI?.promptNotes

  useEffect(() => {
    let disposed = false
    let request = 0
    setEntries([])
    setQuery('')
    setProvider('')
    setTag('')
    setCopyStatus('')
    if (!api || !handle || loadingProject) return
    async function refresh() {
      const version = ++request
      try {
        const values = await api.list(captureMcpContext())
        if (!disposed && version === request) { setEntries(values); setError('') }
      } catch {
        if (!disposed && version === request) setError('读取提示词记录失败，请重新打开工程。')
      } finally {
        if (!disposed && version === request) setLoading(false)
      }
    }
    setLoading(true)
    const unsubscribe = api.onChanged(refresh)
    void refresh()
    return () => { disposed = true; unsubscribe() }
  }, [api, handle, loadingProject])

  const tags = useMemo(() => {
    const counts = new Map()
    for (const entry of entries) for (const label of entry.tags) counts.set(label, (counts.get(label) || 0) + 1)
    return [...counts].sort((a, b) => b[1] - a[1])
  }, [entries])
  const terms = query.toLocaleLowerCase().split(/\s+/).filter(Boolean)
  const filtered = entries.filter(entry => (!tag || entry.tags.includes(tag))
    && (!provider || entry.provider === provider)
    && terms.every(term => entry.text.toLocaleLowerCase().includes(term) || entry.tags.some(label => label.toLocaleLowerCase().includes(term))))

  async function copy(text) {
    try {
      await window.electronAPI.writeClipboardText(text)
      setCopyStatus('已复制提示词。')
    } catch {
      setCopyStatus('无法复制，请选择正文手动复制。')
    }
  }

  return <section className="wb-panel wb-prompt-notes" aria-label="提示词记录">
    <div className="wb-notes-header">
      <div><h2>提示词记录</h2><p>发送给 Agent 的实质性提示词会自动记录在当前工程。</p></div>
      <label className="wb-notes-search"><Search size={15} aria-hidden="true" />
        <input type="search" aria-label="搜索提示词或标签" value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索提示词或标签" />
      </label>
    </div>
    <div className="wb-actions">
      <select aria-label="筛选 Agent 来源" value={provider} onChange={event => setProvider(event.target.value)}>
        <option value="">全部来源</option>
        {[...new Set(entries.map(entry => entry.provider))].map(id => <option key={id} value={id}>{providers[id] || id}</option>)}
      </select>
      <small>{filtered.length} / {entries.length} 条</small>
      {(query || tag || provider) && <button onClick={() => { setQuery(''); setTag(''); setProvider('') }}>清空筛选</button>}
      {copyStatus && <span role="status">{copyStatus}</span>}
    </div>
    {tags.length > 0 && <div className="wb-actions wb-note-tags" aria-label="按标签筛选">
      <button aria-pressed={!tag} onClick={() => setTag('')}>全部</button>
      {tags.map(([label, count]) => <button key={label} aria-pressed={tag === label} onClick={() => setTag(tag === label ? '' : label)}>
        {label} <small>{count}</small>
      </button>)}
    </div>}
    {!api || !handle ? <p>请在桌面端打开一个已保存的工程。</p>
      : loading ? <p role="status">正在读取提示词…</p>
      : error ? <p className="wb-error" role="alert">{error}</p>
      : filtered.length === 0 ? <p>{entries.length ? '没有符合筛选条件的提示词。' : '当前工程暂无提示词记录。'}</p>
      : <div className="wb-notes-list">{filtered.slice(0, limit).map(entry => <details className="wb-note-entry" key={entry.id}>
        <summary>
          <span className="wb-note-title">{entry.text.trim().replace(/\s+/g, ' ').slice(0, 120)}</span>
          <small>{providers[entry.provider] || 'Agent'} · {formatTime.format(new Date(entry.createdAt))}</small>
        </summary>
        <div className="wb-note-body">
          <div className="wb-actions">{entry.tags.map(label => <button key={label} aria-pressed={tag === label} onClick={() => setTag(tag === label ? '' : label)}>{label}</button>)}</div>
          <pre className="wb-note-text">{entry.text}</pre>
          <div className="wb-actions">
            <button className="wb-primary" onClick={() => onPrompt(entry.text)}>追加到 Agent 草稿</button>
            <button onClick={() => void copy(entry.text)}><Clipboard size={14} />复制提示词</button></div>
        </div>
      </details>)}</div>}
    {filtered.length > limit && <button onClick={() => setLimit(limit + 30)}>加载更多记录</button>}
  </section>
}
