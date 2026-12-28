import { useEffect, useState, type FormEvent } from 'react'
import { apiRequest } from './authClient'

type Resident = {
  id: string; patient_number: string; name: string; age: number | null; birth_date: string | null
  sex: string | null; height_cm: number | null; weight_kg: number | null; chronic_diseases: string[]
  care_type: 'institution' | 'home'; room_number: string | null; notes: string | null; deleted_at: string | null
}
type Form = { name: string; birth_date: string; sex: string; height_cm: string; weight_kg: string; chronic_diseases: string; care_type: 'institution' | 'home'; room_number: string; notes: string }

const blank: Form = { name: '', birth_date: '', sex: '', height_cm: '', weight_kg: '', chronic_diseases: '', care_type: 'institution', room_number: '', notes: '' }

async function request(path: string, init?: RequestInit) {
  return apiRequest(path, init)
}

function formFrom(row: Resident): Form {
  return { name: row.name, birth_date: row.birth_date || '', sex: row.sex || '',
    height_cm: row.height_cm == null ? '' : String(row.height_cm), weight_kg: row.weight_kg == null ? '' : String(row.weight_kg),
    chronic_diseases: row.chronic_diseases.join('、'), care_type: row.care_type,
    room_number: row.room_number || '', notes: row.notes || '' }
}

export default function CareManagement({ onChanged }: { onChanged: () => void }) {
  const [rows, setRows] = useState<Resident[]>([])
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<'active' | 'deleted'>('active')
  const [editing, setEditing] = useState<string | 'new' | null>(null)
  const [form, setForm] = useState<Form>(blank)
  const [tick, setTick] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  useEffect(() => {
    let cancelled = false
    request(`/care/manage/residents?status=${status}&search=${encodeURIComponent(search)}`)
      .then(items => { if (!cancelled) { setRows(items); setError('') } })
      .catch(e => { if (!cancelled) setError(e.message) })
    return () => { cancelled = true }
  }, [status, search, tick])

  const reload = () => { setTick(value => value + 1); onChanged() }
  const begin = (row?: Resident) => { setEditing(row?.id || 'new'); setForm(row ? formFrom(row) : blank); setError(''); setMessage('') }
  const field = (key: keyof Form, value: string) => setForm(previous => ({ ...previous, [key]: value }))
  const save = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true); setError('')
    try {
      const payload = { name: form.name.trim(), birth_date: form.birth_date || null, sex: form.sex || null,
        height_cm: form.height_cm ? Number(form.height_cm) : null, weight_kg: form.weight_kg ? Number(form.weight_kg) : null,
        chronic_diseases: form.chronic_diseases.split(/[、,，\n]/).map(value => value.trim()).filter(Boolean),
        care_type: form.care_type, room_number: form.care_type === 'institution' ? form.room_number.trim() || null : null,
        notes: form.notes.trim() || null }
      if (editing === 'new' && !payload.birth_date) throw new Error('請輸入出生日期。')
      const row = await request(editing === 'new' ? '/care/manage/residents' : `/care/manage/residents/${editing}`,
        { method: editing === 'new' ? 'POST' : 'PATCH', body: JSON.stringify(payload) })
      setMessage(`${row.name}（${row.patient_number}）已儲存。`)
      setEditing(null); setStatus('active'); reload()
    } catch (e: any) { setError(e.message) }
    finally { setBusy(false) }
  }
  const remove = async (row: Resident) => {
    if (!confirm(`確認刪除 ${row.name}（${row.patient_number}）？歷史量測會保留，可稍後恢復。`)) return
    setBusy(true); setError('')
    try { await request(`/care/manage/residents/${row.id}`, { method: 'DELETE' }); setMessage(`已刪除 ${row.name}，可在「已刪除」清單恢復。`); reload() }
    catch (e: any) { setError(e.message) }
    finally { setBusy(false) }
  }
  const restore = async (row: Resident) => {
    setBusy(true); setError('')
    try { await request(`/care/manage/residents/${row.id}/restore`, { method: 'POST' }); setMessage(`已恢復 ${row.name}。`); reload() }
    catch (e: any) { setError(e.message) }
    finally { setBusy(false) }
  }

  return <section className="manage-page">
    <div className="heading"><h1>照護對象管理</h1><button className="primary" onClick={() => begin()}>新增照護對象</button></div>
    {error && <div className="error-banner" role="alert">{error}<button onClick={() => setError('')}>關閉</button></div>}
    {message && <p className="manage-message" role="status">{message}</p>}
    {editing && <form className="manage-form table-card" onSubmit={save}>
      <div className="section-row"><h2>{editing === 'new' ? '新增照護對象' : '編輯基本資料'}</h2><button type="button" onClick={() => setEditing(null)}>取消</button></div>
      <p className="muted">長者編號由系統在儲存時自動產生；年齡依出生日期計算。</p>
      <div className="manage-fields">
        <label>姓名 <input required maxLength={100} value={form.name} onChange={e => field('name', e.target.value)} /></label>
        <label>性別 <select value={form.sex} onChange={e => field('sex', e.target.value)}><option value="">未提供</option><option value="男">男</option><option value="女">女</option><option value="其他">其他</option></select></label>
        <label>出生日期 <input type="date" required={editing === 'new'} value={form.birth_date} onChange={e => field('birth_date', e.target.value)} /></label>
        <label>照護類型 <select value={form.care_type} onChange={e => field('care_type', e.target.value as Form['care_type'])}><option value="institution">機構（每日 3 次）</option><option value="home">居家（每日 1 次）</option></select></label>
        <label>身高（cm） <input type="number" min="0.1" max="250" step="0.1" value={form.height_cm} onChange={e => field('height_cm', e.target.value)} /></label>
        <label>體重（kg） <input type="number" min="0.1" max="500" step="0.1" value={form.weight_kg} onChange={e => field('weight_kg', e.target.value)} /></label>
        {form.care_type === 'institution' && <label>房號 <input maxLength={30} value={form.room_number} onChange={e => field('room_number', e.target.value)} /></label>}
        <label className="manage-wide">慢性病史（以頓號或逗號分隔） <input value={form.chronic_diseases} onChange={e => field('chronic_diseases', e.target.value)} /></label>
        <label className="manage-wide">備註 <textarea maxLength={5000} rows={3} value={form.notes} onChange={e => field('notes', e.target.value)} /></label>
      </div>
      <div className="manage-actions"><button className="primary" type="submit" disabled={busy}>儲存基本資料</button></div>
    </form>}
    <div className="manage-filters"><input type="search" aria-label="搜尋姓名或長者編號" placeholder="搜尋姓名或長者編號" value={search} onChange={e => setSearch(e.target.value)} /><div className="period-switch" role="group" aria-label="對象狀態"><button className={status === 'active' ? 'active' : ''} onClick={() => setStatus('active')}>照護中</button><button className={status === 'deleted' ? 'active' : ''} onClick={() => setStatus('deleted')}>已刪除</button></div></div>
    <div className="table-card table-scroll"><table className="manage-table"><thead><tr><th>長者編號</th><th>姓名</th><th>性別 / 年齡</th><th>出生日期</th><th>照護類型</th><th>身高 / 體重</th><th>慢性病史</th><th>備註</th><th>操作</th></tr></thead><tbody>
      {rows.map(row => <tr key={row.id}><td>{row.patient_number}</td><td><strong>{row.name}</strong></td><td>{row.sex || '—'} / {row.age == null ? '—' : `${row.age} 歲`}</td><td>{row.birth_date || '—'}</td><td>{row.care_type === 'institution' ? `機構 · 每日 3 次${row.room_number ? ` · ${row.room_number}` : ''}` : '居家 · 每日 1 次'}</td><td>{row.height_cm ?? '—'} cm / {row.weight_kg ?? '—'} kg</td><td>{row.chronic_diseases.length ? row.chronic_diseases.join('、') : '—'}</td><td className="manage-notes">{row.notes || '—'}</td><td><div className="actions">{row.deleted_at ? <button disabled={busy} onClick={() => restore(row)}>恢復</button> : <><button onClick={() => begin(row)}>編輯</button><button className="danger-action" disabled={busy} onClick={() => remove(row)}>刪除</button></>}</div></td></tr>)}
      {!rows.length && <tr><td className="empty" colSpan={9}>沒有符合條件的照護對象。</td></tr>}
    </tbody></table></div>
  </section>
}
