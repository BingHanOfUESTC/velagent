function ReferenceForm({ entity, cast, assets, onSave }) {
  return <form className="wb-fields" key={JSON.stringify(entity)} onSubmit={event => {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const saved = onSave({ name: data.get('name'), description: data.get('description'),
      ...(cast ? { role: data.get('role') } : {}), referenceAssetIds: data.getAll('assetIds') })
    if (!entity) Promise.resolve(saved).then(success => { if (success) form.reset() })
  }}>
    <label>名称<input name="name" defaultValue={entity?.name} maxLength={200} required /></label>
    {cast && <label>角色定位<input name="role" defaultValue={entity?.role} maxLength={200} /></label>}
    <label>设定<textarea name="description" rows="2" defaultValue={entity?.description} maxLength={4000} /></label>
    <label>参考素材<select name="assetIds" multiple size={Math.min(4, assets.length + 1)}
      defaultValue={entity?.referenceAssetIds || []}>
      {entity?.referenceAssetIds.filter(id => !assets.some(asset => asset.id === id)).map(id => <option key={id} value={id}>离线参考 · {id}</option>)}
      {assets.map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
    </select></label>
    <div><button type="submit">{entity ? '保存设定' : cast ? '添加角色' : '添加场景'}</button></div>
  </form>
}

export function References({ board, assets, commit, onBoard }) {
  const visual = assets.filter(asset => ['image', 'video'].includes(asset.type))
  const production = board.production
  const sections = [
    { title: '角色', cast: true, entities: production?.cast, idKey: 'memberId', noun: 'cast_member', input: 'member' },
    { title: '场景', cast: false, entities: production?.locations, idKey: 'locationId', noun: 'location', input: 'location' },
  ]
  return <div className="wb-reference-layout">
    {sections.map(({ title, cast, entities, idKey, noun, input }) => <section className="wb-panel" key={title}>
      <h2>{title}</h2>
      {entities?.map(entity => <details key={entity.id}>
        <summary>{entity.name}</summary>
        <ReferenceForm entity={entity} cast={cast} assets={visual}
          onSave={patch => commit(`update_${noun}`, { [idKey]: entity.id, patch })} />
      </details>)}
      <ReferenceForm cast={cast} assets={visual} onSave={details => commit(`add_${noun}`, { [input]: details },
        !production ? { productionType: 'short-film', targetDurationSeconds: 30 } : null)} />
    </section>)}
    <aside className="wb-panel">
      <h2>参考墙</h2><button onClick={onBoard}>打开参考墙</button>
    </aside>
  </div>
}

export function ShotDirection({ production, shotId, onSave }) {
  if (!production) return null
  const direction = production.shotDirections.find(item => item.shotId === shotId)
  return <details className="wb-direction">
    <summary>角色、场景与拍摄备注</summary>
    <form key={JSON.stringify(direction)} className="wb-fields" onSubmit={event => {
      event.preventDefault()
      const data = new FormData(event.currentTarget)
      onSave({ castIds: data.getAll('cast'), locationId: data.get('location') || null,
        lipSync: data.get('lipSync') === 'on', notes: data.get('notes') })
    }}>
      <label>角色<select name="cast" multiple defaultValue={direction?.castIds || []}>
        {production.cast.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <label>场景<select name="location" defaultValue={direction?.locationId || ''}>
        <option value="">选择场景</option>{production.locations.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <div><label className="wb-check"><input name="lipSync" type="checkbox" defaultChecked={direction?.lipSync} /> 需要口型</label></div>
      <label>拍摄备注<textarea name="notes" rows="2" maxLength={4000} defaultValue={direction?.notes} /></label>
      <div><button type="submit">保存拍摄设定</button></div>
    </form>
  </details>
}
