import { lazy, Suspense, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import CareManagement from './CareManagement'
import { apiRequest, clearAccessToken, doctorSocket, saveAccessToken } from './authClient'

type Any = Record<string, any>
const ReactECharts = lazy(() => import('echarts-for-react'))
type Sort = 'attention' | 'recent' | 'name' | 'number'
const metricNames: Any = { sbp: '收縮壓', dbp: '舒張壓', hr: '心率', spo2: '血氧', subcutaneous_fat: '皮下脂肪', visceral_fat_percentage: '內臟脂肪' }
// Keep the legacy visceral_fat_percentage API key for compatibility; demo values are shown as levels.
const units: Any = { sbp: 'mmHg', dbp: 'mmHg', hr: 'bpm', spo2: '%', subcutaneous_fat: '級', visceral_fat_percentage: '級' }
const metricKeys = Object.keys(metricNames)
const slotLabels: Any = { morning: '上午', afternoon: '下午', evening: '晚間', daily: '每日' }
const statusLabels: Any = { not_due: '尚未到時間', waiting: '等待量測', completed: '已完成', overdue: '已逾期', quality_uncertain: '品質待確認' }
const personalLabels: Any = { baseline_building: '個人基準建立中', quality_uncertain: '品質待確認', unstable_baseline: '基準變異過低', research_signal: '個人變化待確認', within_baseline: '未超出研究性基準', missing: '未提供' }

function parseTime(s?: string) { return s ? new Date(/[Zz]|[+-]\d\d:\d\d$/.test(s) ? s : `${s}Z`) : null }
function date(s?: string) { const d = parseTime(s); return d ? d.toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }) : '尚未量測' }
function taipeiDay(s?: string) {
  const d = parseTime(s)
  if (!d) return ''
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d)
  const part = (type: string) => parts.find(p => p.type === type)?.value || ''
  return `${part('year')}-${part('month')}-${part('day')}`
}
function shiftDay(day: string, offset: number) { return new Date(Date.parse(`${day}T00:00:00Z`) + offset * 86400000).toISOString().slice(0, 10) }
function weekStart(day: string) { const weekday = new Date(`${day}T00:00:00Z`).getUTCDay(); return shiftDay(day, -(weekday === 0 ? 6 : weekday - 1)) }
function number(value: unknown) { return value == null ? '—' : String(value) }
function metricUnit(key: string, measurement?: Any | null) { return key === 'subcutaneous_fat' ? measurement?.subcutaneous_fat_unit || units[key] : units[key] }

async function api(path: string, init?: RequestInit) {
  return apiRequest(path, init)
}

function useLive(enabled: boolean, refresh: () => void) {
  const [state, setState] = useState('未連線')
  const latest = useRef(refresh)
  latest.current = refresh
  useEffect(() => {
    if (!enabled) return
    let closed = false, firstConnection = true, ws: WebSocket | undefined, retry: number | undefined, ping: number | undefined
    const connect = () => {
      setState('連線中')
      ws = doctorSocket()
      ws.onopen = () => { setState('已連線'); if (firstConnection) firstConnection = false; else latest.current(); ping = window.setInterval(() => ws?.readyState === 1 && ws.send(JSON.stringify({ type: 'ping' })), 20000) }
      ws.onmessage = event => {
        const data = JSON.parse(event.data)
        if (['measurement_created', 'measurement_updated', 'measurement_progress_updated', 'personal_baseline_updated', 'reminder_updated', 'notification_updated', 'resident_created', 'resident_updated', 'resident_deleted', 'resident_restored'].includes(data.type)) latest.current()
      }
      ws.onclose = () => { clearInterval(ping); setState('重新連線中'); if (!closed) retry = window.setTimeout(connect, 3000) }
    }
    connect()
    const visible = () => { if (!document.hidden) latest.current() }
    document.addEventListener('visibilitychange', visible)
    return () => { closed = true; clearTimeout(retry); clearInterval(ping); ws?.close(); document.removeEventListener('visibilitychange', visible) }
  }, [enabled])
  return state
}

export default function App() {
  const localBrowser = ['127.0.0.1', 'localhost'].includes(location.hostname)
  const [me, setMe] = useState<Any | null>(null)
  const [authReady, setAuthReady] = useState(false)
  const [loginName, setLoginName] = useState('doctor')
  const [loginPassword, setLoginPassword] = useState('')
  const [error, setError] = useState('')
  const [board, setBoard] = useState<Any | null>(null)
  const [rules, setRules] = useState<Any>({})
  const [search, setSearch] = useState('')
  const [careType, setCareType] = useState('all')
  const [alertFilter, setAlertFilter] = useState('all')
  const [sort, setSort] = useState<Sort>('attention')
  const [expanded, setExpanded] = useState<string | null>(null)
  const [frozenOrder, setFrozenOrder] = useState<string[] | null>(null)
  const [history, setHistory] = useState<Any[]>([])
  const [historicalId, setHistoricalId] = useState<string | null>(null)
  const [record, setRecord] = useState<Any | null>(null)
  const [wave, setWave] = useState<Any | null>(null)
  const [trend, setTrend] = useState('bp')
  const [trendPeriod, setTrendPeriod] = useState<'day' | 'week'>('day')
  const [trendAnchor, setTrendAnchor] = useState('')
  const measurementSectionRef = useRef<HTMLElement | null>(null)
  const [info, setInfo] = useState<{ key: string, resident: Any } | null>(null)
  const [toast, setToast] = useState('')
  const [refreshTick, setRefreshTick] = useState(0)
  const skipNextBoardFetch = useRef(false)
  const [view, setView] = useState<'overview' | 'manage'>('overview')
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const refresh = () => setRefreshTick(v => v + 1)
  const live = useLive(me?.role === 'doctor', refresh)

  useEffect(() => {
    const role = location.pathname.startsWith('/patient') ? 'patient' : 'doctor'
    const demo = () => api(`/auth/demo-session?role=${role}`, { method: 'POST' }).then(setMe).catch(e => setError(e.message))
    const initial = role === 'doctor' ? api('/care/bootstrap').then(({ account, board }) => {
      skipNextBoardFetch.current = true
      setBoard(board)
      setMe(account)
    }) : api('/auth/me').then(account => account.role === role ? setMe(account) : localBrowser ? demo() : undefined)
    initial
      .catch(() => localBrowser ? demo() : undefined).finally(() => setAuthReady(true))
  }, [])
  const submitLogin = async (event: FormEvent) => {
    event.preventDefault()
    try {
      const account = await api('/auth/login', { method: 'POST', body: JSON.stringify({ username: loginName, password: loginPassword }) })
      if (account.role !== 'doctor') throw new Error('此頁僅供授權照護人員使用')
      saveAccessToken(account.access_token)
      setMe(account); setError('')
    } catch (e: any) { setError(e.message) }
    finally { setLoginPassword('') }
  }
  const logout = async () => {
    try { await api('/auth/logout', { method: 'POST' }); clearAccessToken(); setMe(null); setBoard(null); setError('') }
    catch (e: any) { setError(e.message) }
  }
  useEffect(() => {
    if (me?.role !== 'doctor' && me?.role !== 'admin') return
    if (skipNextBoardFetch.current) { skipNextBoardFetch.current = false; return }
    api('/care/residents').then(setBoard).catch(e => setError(e.message))
  }, [me, refreshTick])
  useEffect(() => {
    if (me?.role !== 'doctor' && me?.role !== 'admin') return
    api('/clinical-rules').then((items: Any[]) => setRules(Object.fromEntries(items.map(x => [x.key, x])))).catch(() => {})
    const timer = window.setInterval(refresh, 60000)
    return () => clearInterval(timer)
  }, [me])
  useEffect(() => {
    if (!expanded) return
    let cancelled = false
    const load = async () => {
      const items: Any[] = []
      let cursor: number | null = 0
      while (cursor !== null) {
        const page = await api(`/patients/${expanded}/measurements?limit=500&cursor=${cursor}`)
        items.push(...page.items)
        cursor = page.next_cursor
      }
      if (!cancelled) setHistory(items)
    }
    load().catch(e => !cancelled && setError(e.message))
    return () => { cancelled = true }
  }, [expanded, refreshTick])

  const resident = board?.residents?.find((r: Any) => r.id === expanded)
  const activeId = historicalId || resident?.latest?.id
  useEffect(() => {
    if (!activeId) { setRecord(null); setWave(null); return }
    let cancelled = false
    const available = history.find((item: Any) => item.id === activeId) || (resident?.latest?.id === activeId ? resident.latest : null)
    if (available) setRecord(available)
    setWave(null)
    api(`/measurements/${activeId}`).then(m => { if (!cancelled) setRecord(m) })
      .catch(e => { if (!cancelled) setError(e.message) })
    api(`/measurements/${activeId}/waveform`).then(w => { if (!cancelled) setWave(w) })
      .catch(e => { if (!cancelled) setError(e.message) })
    return () => { cancelled = true }
  }, [activeId, refreshTick])

  const sorted = useMemo(() => {
    const rows = (board?.residents || []).filter((r: Any) => {
      const term = search.trim().toLowerCase()
      return (!term || `${r.name} ${r.patient_number} ${r.room_number || ''}`.toLowerCase().includes(term)) &&
        (careType === 'all' || r.care_type === careType) &&
        (alertFilter === 'all' || r.alerts.some((a: Any) => a.kind === alertFilter))
    }).slice()
    rows.sort((a: Any, b: Any) => sort === 'name' ? a.name.localeCompare(b.name, 'zh-TW') :
      sort === 'number' ? a.patient_number.localeCompare(b.patient_number) :
      sort === 'recent' ? (parseTime(b.latest?.measured_at)?.getTime() || 0) - (parseTime(a.latest?.measured_at)?.getTime() || 0) :
      a.attention_rank - b.attention_rank || (parseTime(b.latest?.measured_at)?.getTime() || 0) - (parseTime(a.latest?.measured_at)?.getTime() || 0) || a.patient_number.localeCompare(b.patient_number))
    if (frozenOrder) rows.sort((a: Any, b: Any) => {
      const ai = frozenOrder.indexOf(a.id), bi = frozenOrder.indexOf(b.id)
      return (ai < 0 ? Infinity : ai) - (bi < 0 ? Infinity : bi)
    })
    return rows
  }, [board, search, careType, alertFilter, sort, frozenOrder])

  const toggle = (id: string) => {
    if (expanded === id) { setExpanded(null); setFrozenOrder(null); setHistoricalId(null); return }
    if (!frozenOrder) setFrozenOrder(sorted.map((r: Any) => r.id))
    const next = sorted.find((r: Any) => r.id === id)
    setExpanded(id); setHistoricalId(null); setHistory([]); setRecord(next?.latest || null); setWave(null)
    setTrendPeriod('day'); setTrendAnchor(taipeiDay(next?.latest?.measured_at) || taipeiDay(new Date().toISOString()))
  }
  const viewMeasurement = (id: string | null) => {
    setRecord(id ? history.find((item: Any) => item.id === id) || null : resident?.latest || null)
    setWave(null)
    setHistoricalId(id)
    window.requestAnimationFrame(() => measurementSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start', inline: 'nearest' }))
  }
  const remind = async (patientId?: string, kind = 'measurement_reminder') => {
    if (!confirm(patientId ? '確認建立此長者的模擬量測提醒？' : '確認批次建立所有逾期長者的模擬量測提醒？')) return
    try {
      const result = await api('/care/reminders', { method: 'POST', body: JSON.stringify(patientId ? { patient_id: patientId, kind } : { overdue_only: true, kind }) })
      const created = result.items.filter((x: Any) => x.status === 'mock_not_sent').length
      setToast(`已記錄 ${created} 筆模擬提醒；未實際發送 LINE。其餘 ${result.items.length - created} 筆在避免重複發送的冷卻期間。`)
      refresh()
    } catch (e: any) { setError(e.message) }
  }

  if (!me && !authReady) return <main className="loading">正在開啟 VITALSENSE…</main>
  if (!me && !localBrowser) return <main className="login-page"><form className="login-card" onSubmit={submitLogin}>
    <strong>VITALSENSE</strong><h1>照護人員登入</h1>
    <label>帳號<input autoComplete="username" value={loginName} onChange={e => setLoginName(e.target.value)} required /></label>
    <label>密碼<input type="password" autoComplete="current-password" value={loginPassword} onChange={e => setLoginPassword(e.target.value)} required /></label>
    {error && <p role="alert" className="login-error">{error}</p>}
    <button className="primary" type="submit">登入</button>
  </form></main>
  if (!me) return <main className="loading">{error || '正在開啟 VITALSENSE…'}</main>
  if (me.role === 'patient') return <PatientTool me={me} />

  const showMetric = (r: Any, key: string) => {
    const m = r.latest
    const value = m?.[key]
    const absolute = !!m?.reference_flags?.[key]
    const personal = m?.personal_changes?.[key]?.status === 'research_signal'
    const className = value == null || r.stale ? 'metric-button muted' : absolute ? 'metric-button danger' : personal ? 'metric-button personal' : 'metric-button'
    return <button className={className} onClick={() => setInfo({ key, resident: r })} aria-label={`${r.name} ${metricNames[key]} ${number(value)} ${absolute ? '偏離參考範圍' : personal ? '個人變化待確認' : ''}`}>
      {number(value)}{r.stale && value != null && <small>舊值</small>}
    </button>
  }
  const trendKeys = trend === 'bp' ? ['sbp', 'dbp'] : [trend]
  const anchor = trendAnchor || taipeiDay(new Date().toISOString())
  const firstWeekDay = weekStart(anchor)
  const weekDays = Array.from({ length: 7 }, (_, index) => shiftDay(firstWeekDay, index))
  const dayItems = history.filter((m: Any) => taipeiDay(m.measured_at) === anchor).slice().reverse()
  const weekItems = weekDays.map(day => history.filter((m: Any) => taipeiDay(m.measured_at) === day))
  const trendHasData = trendPeriod === 'day' ? dayItems.some((m: Any) => trendKeys.some(key => m[key] != null)) :
    weekItems.some(items => items.some((m: Any) => trendKeys.some(key => m[key] != null)))
  const trendOption = { textStyle: { fontSize: 14 }, tooltip: { trigger: 'axis' }, legend: { show: trendKeys.length > 1 }, grid: { left: 52, right: 22, top: 35, bottom: 65 },
    xAxis: trendPeriod === 'day' ? { type: 'time' as const, min: Date.parse(`${anchor}T00:00:00+08:00`), max: Date.parse(`${shiftDay(anchor, 1)}T00:00:00+08:00`), axisLabel: { formatter: '{HH}:{mm}' } } :
      { type: 'category' as const, data: weekDays.map(day => day.slice(5)) },
    yAxis: { type: 'value' as const, scale: true },
    series: trendKeys.map(key => ({ name: metricNames[key], type: 'line' as const, connectNulls: false, showSymbol: true,
      data: trendPeriod === 'day' ? dayItems.filter((m: Any) => m[key] != null).map((m: Any) => [parseTime(m.measured_at)?.getTime(), m[key]]) :
        weekItems.map(items => { const values = items.map((m: Any) => m[key]).filter((value: unknown): value is number => typeof value === 'number'); return values.length ? Math.round(values.reduce((sum: number, value: number) => sum + value, 0) / values.length * 10) / 10 : null }) })) }
  const samples: number[] = wave?.samples || []
  const rate = wave?.sampling_rate_hz || null
  const duration = Math.max(record?.duration_seconds || 0, rate ? samples.length / rate : 0) || null
  const waveOption = { textStyle: { fontSize: 14 }, tooltip: { trigger: 'axis' }, grid: { left: 50, right: 20, top: 20, bottom: 65 },
    xAxis: { type: 'value', name: '秒', min: 0, max: duration || undefined }, yAxis: { type: 'value', scale: true },
    dataZoom: [{ type: 'inside' }, { type: 'slider', bottom: 5 }],
    series: [{ type: 'line', name: 'rPPG', showSymbol: false, data: rate ? samples.map((v, i) => [i / rate, v]) : [] }] }

  return <>
    <div className="app-shell">
      <button className="mobile-nav-toggle" aria-label={mobileNavOpen ? '關閉選單' : '開啟選單'} aria-expanded={mobileNavOpen} onClick={() => setMobileNavOpen(open => !open)}>☰</button>
      {mobileNavOpen && <div className="nav-backdrop" onClick={() => setMobileNavOpen(false)} />}
      <nav className={`side-nav ${mobileNavOpen ? 'open' : ''}`} aria-label="主要選單">
        <div className="side-brand"><span className="nav-glyph">V</span><span className="side-label">VITALSENSE</span></div>
        <button className={view === 'overview' ? 'active' : ''} onClick={() => { setView('overview'); setMobileNavOpen(false); refresh() }}><span className="nav-glyph">▦</span><span className="side-label">監控總覽</span></button>
        <button className={view === 'manage' ? 'active' : ''} onClick={() => { setView('manage'); setMobileNavOpen(false); setInfo(null) }}><span className="nav-glyph">☷</span><span className="side-label">照護對象管理</span></button>
        {!localBrowser && <button onClick={logout}><span className="nav-glyph">↪</span><span className="side-label">登出</span></button>}
      </nav>
      <div className="app-content">
    <header className="site-header"><div><strong>VITALSENSE</strong><small>智慧高齡照護 · 健康監控平台</small></div></header>
    <main className="care-main">
      {view === 'manage' ? <CareManagement onChanged={refresh} /> : <>
      <div className="heading"><h1>監控總覽</h1><div className="live-status">{board?.local_date || '—'} · <span className={live === '已連線' ? 'live-dot' : 'offline-dot'} /> 即時連線：{live}</div></div>
      {error && <div className="error-banner" role="alert">{error}<button onClick={() => setError('')}>關閉</button></div>}
      <div className="toolbar">
        <input type="search" placeholder="搜尋姓名、照護編號、房號" value={search} onChange={e => setSearch(e.target.value)} aria-label="搜尋長者" />
        <select value={careType} onChange={e => { setCareType(e.target.value); setFrozenOrder(null) }} aria-label="照護類型"><option value="all">全部照護類型</option><option value="institution">機構住民</option><option value="home">居家長者</option></select>
        <select value={alertFilter} onChange={e => { setAlertFilter(e.target.value); setFrozenOrder(null) }} aria-label="提醒來源"><option value="all">全部長者</option><option value="absolute">生理數值偏離</option><option value="personal">個人生理變化</option><option value="adherence">量測進度異常</option></select>
        <select value={sort} onChange={e => { setSort(e.target.value as Sort); setFrozenOrder(null) }} aria-label="排序"><option value="attention">需要關注優先</option><option value="recent">最後量測時間</option><option value="name">姓名</option><option value="number">照護編號</option></select>
        <button onClick={() => remind()}>批次提醒逾期長者</button>
      </div>
      <div className="legend"><span><i className="dot red" /> 生理數值偏離</span><span><i className="dot blue" /> 個人變化研究提示</span><span><i className="dot orange" /> 量測逾期</span></div>
      <p className="mobile-scroll-hint">可左右滑動表格查看全部數值；「詳細」與「提醒」按鈕會留在右側。</p>
      <div className="table-card"><div className="table-scroll"><table className="residents-table"><thead><tr><th>長者 / 編號 / 類型</th><th>血壓 (mmHg)</th><th>心率 (bpm)</th><th>血氧 (%)</th><th>皮下脂肪 (級)</th><th>內臟脂肪 (級)</th><th>最後量測</th><th>今日量測</th><th>操作</th></tr></thead><tbody>
        {sorted.map((r: Any) => <FragmentRow key={r.id} resident={r} expanded={expanded === r.id} onToggle={() => toggle(r.id)} onRemind={() => remind(r.id)} metric={showMetric}>
          {expanded === r.id && <div className="expanded-content">
            <div className="detail-title"><h2>{r.name} · 量測詳細資訊</h2></div>
            <section className="detail-section" ref={measurementSectionRef}><h3>A. {historicalId ? '當次' : '最新一次'}生理量測</h3><div className="metric-grid">{metricKeys.map(key => <div className="metric-card" key={key}><span>{metricNames[key]}</span><b>{record?.[key] == null ? '未提供' : <>{number(record[key])} <small>{metricUnit(key, record)}</small></>}</b></div>)}</div></section>
            <div className="charts-row">
              <section className="detail-section"><h3>B. rPPG 脈搏波形</h3>{samples.length && rate ? <Suspense fallback={<div className="empty">載入波形圖表中…</div>}><ReactECharts option={waveOption} style={{ height: 190, width: '100%' }} /></Suspense> : <div className="empty">無法建立波形時間軸：缺少波形或取樣率。</div>}</section>
              <section className="detail-section"><div className="section-row"><h3>C. 歷史生理趨勢</h3><select value={trend} onChange={e => setTrend(e.target.value)} aria-label="趨勢指標"><option value="bp">血壓 SBP / DBP</option><option value="hr">心率</option><option value="spo2">血氧</option><option value="subcutaneous_fat">皮下脂肪</option><option value="visceral_fat_percentage">內臟脂肪</option></select></div><div className="trend-controls"><div className="period-switch" role="group" aria-label="趨勢期間"><button className={trendPeriod === 'day' ? 'active' : ''} aria-pressed={trendPeriod === 'day'} onClick={() => { setTrendPeriod('day'); setTrendAnchor(taipeiDay(record?.measured_at || r.latest?.measured_at) || taipeiDay(new Date().toISOString())) }}>每日</button><button className={trendPeriod === 'week' ? 'active' : ''} aria-pressed={trendPeriod === 'week'} onClick={() => { setTrendPeriod('week'); if (weekStart(anchor) === weekStart(taipeiDay(new Date().toISOString()))) setTrendAnchor(shiftDay(anchor, -7)) }}>每週</button></div><div className="period-nav"><button onClick={() => setTrendAnchor(shiftDay(anchor, trendPeriod === 'day' ? -1 : -7))} aria-label="上一個期間">‹</button><span>{trendPeriod === 'day' ? anchor : `${firstWeekDay} ～ ${weekDays[6]}`}</span><button onClick={() => setTrendAnchor(shiftDay(anchor, trendPeriod === 'day' ? 1 : 7))} aria-label="下一個期間">›</button></div></div>{trendHasData ? <Suspense fallback={<div className="empty">載入趨勢圖表中…</div>}><ReactECharts option={trendOption} notMerge style={{ height: 190, width: '100%' }} /></Suspense> : <div className="empty">這段期間沒有{trendKeys.map(key => metricNames[key]).join('、')}量測資料。</div>}</section>
            </div>
            <section className="detail-section"><h3>D. 歷史量測紀錄</h3><div className="table-scroll history-scroll"><table className="history-table"><thead><tr><th>量測時間</th><th>SBP</th><th>DBP</th><th>HR</th><th>SpO₂</th><th>皮下脂肪 (級)</th><th>內臟脂肪 (級)</th><th>波形長度</th><th>操作</th></tr></thead><tbody>{history.map((m: Any) => <tr key={m.id} className={activeId === m.id ? 'selected' : ''}><td>{date(m.measured_at)}</td><td>{number(m.sbp)}</td><td>{number(m.dbp)}</td><td>{number(m.hr)}</td><td>{number(m.spo2)}</td><td>{number(m.subcutaneous_fat)}{m.subcutaneous_fat == null ? '' : ` ${metricUnit('subcutaneous_fat', m)}`}</td><td>{number(m.visceral_fat_percentage)}{m.visceral_fat_percentage == null ? '' : ' 級'}</td><td>{number(m.duration_seconds)} 秒 / {number(m.sample_count)} 點</td><td><button disabled={activeId === m.id} onClick={() => viewMeasurement(m.id)}>{activeId === m.id ? '目前查看' : '查看當次'}</button></td></tr>)}</tbody></table></div>{historicalId && <button onClick={() => viewMeasurement(null)}>回到最新量測</button>}</section>
          </div>}
        </FragmentRow>)}
        {!sorted.length && <tr><td colSpan={9} className="empty">沒有符合目前搜尋或篩選條件的長者。</td></tr>}
      </tbody></table></div></div>
      <footer>顯示 {sorted.length} / {board?.residents?.length || 0} 位長者。量測進度與提醒為平台研究設定，並非醫學規定；LINE 提醒目前為模擬紀錄。</footer>
      </>}
    </main></div></div>
    {info && <div className="info-backdrop" onClick={() => setInfo(null)}><section className="info-panel" role="dialog" aria-modal="true" aria-label="數值判定說明" onClick={e => e.stopPropagation()}><div className="section-row"><h2>{info.resident.name} · {metricNames[info.key]}</h2><button onClick={() => setInfo(null)}>關閉</button></div><MetricExplanation keyName={info.key} resident={info.resident} rules={rules} /></section></div>}
    {toast && <div className="toast" role="status" onClick={() => setToast('')}>{toast}　×</div>}
  </>
}

function FragmentRow({ resident: r, expanded, onToggle, onRemind, metric, children }: { resident: Any, expanded: boolean, onToggle: () => void, onRemind: () => void, metric: (r: Any, key: string) => ReactNode, children: ReactNode }) {
  const p = r.progress
  return <><tr className={expanded ? 'selected' : ''}><td><div className="identity"><span className="avatar">{r.name?.[0] || '長'}</span><span><strong>{r.name}</strong><small>{r.patient_number} · {number(r.age)} 歲 · {r.care_type === 'institution' ? `機構 ${r.room_number || '房號未提供'}` : '居家'}</small></span></div></td><td className="num">{metric(r, 'sbp')} / {metric(r, 'dbp')}</td><td className="num">{metric(r, 'hr')}</td><td className="num">{metric(r, 'spo2')}</td><td className="num">{metric(r, 'subcutaneous_fat')} <small>{r.latest?.subcutaneous_fat == null ? '' : metricUnit('subcutaneous_fat', r.latest)}</small></td><td className="num">{metric(r, 'visceral_fat_percentage')} <small>{r.latest?.visceral_fat_percentage == null ? '' : '級'}</small></td><td className={r.stale ? 'muted' : ''}>{r.latest ? date(r.latest.measured_at) : '尚未量測'}{r.stale && <small className="block">{r.latest ? '缺乏近期資料' : '尚無資料'}</small>}</td><td><strong>{p.completed}/{p.goal}</strong>{p.overdue && <span className="late">逾期</span>}{p.slots.some((s: Any) => s.status === 'quality_uncertain') && <small className="block">品質待確認</small>}<div className="progress" role="progressbar" aria-valuenow={p.completed} aria-valuemax={p.goal}><i style={{ width: `${p.goal ? p.completed / p.goal * 100 : 0}%` }} /></div><small className="muted block">{p.slots.map((s: Any) => `${slotLabels[s.key] || s.key}：${statusLabels[s.status] || s.status}`).join(' · ')}</small></td><td><div className="actions"><button onClick={onRemind}>提醒</button><button onClick={onToggle} aria-expanded={expanded}>{expanded ? '收合' : '詳細 ›'}</button></div></td></tr>{expanded && <tr className="expanded-row"><td colSpan={9}>{children}</td></tr>}</>
}

function MetricExplanation({ keyName, resident: r, rules }: { keyName: string, resident: Any, rules: Any }) {
  const m = r.latest
  const personal = m?.personal_changes?.[keyName]
  const clinicalKey = keyName === 'sbp' || keyName === 'dbp' ? 'bp' : keyName
  const rule = rules[clinicalKey]
  const config = rule?.config || {}
  const referenceText = keyName === 'sbp' ? `SBP 一般參考小於 ${number(config.normal_sbp_lt)}、低值提示小於 ${number(config.low_sbp_lt)} mmHg。` :
    keyName === 'dbp' ? `DBP 一般參考小於 ${number(config.normal_dbp_lt)}、低值提示小於 ${number(config.low_dbp_lt)} mmHg。` :
    keyName === 'hr' ? `靜息心率一般參考 ${number(config.low_lt)}–${number(config.high_gt)} bpm。` :
    `一般血氧參考 ${number(config.normal_gte)}–100%；${number(config.confirm_lte)}% 以下優先確認。`
  return <div className="explanation"><p>本次數值：<strong>{number(m?.[keyName])} {metricUnit(keyName, m)}</strong> · {date(m?.measured_at)}</p>
    {['subcutaneous_fat', 'visceral_fat_percentage'].includes(keyName) ? <p>此指標目前只顯示與保存數值，未啟用固定參考範圍或個人變化提示。</p> : <>
      <p>固定參考判定：<strong>{m?.reference_flags?.[keyName] ? '偏離研究用參考範圍' : m?.[keyName] == null ? '資料不足' : '未標示偏離'}</strong>。{referenceText}</p>
      {rule && <p className="muted">規則版本：{rule.version} · 適用情境：{rule.context} · 驗證狀態：{rule.validation_status} · <a href={rule.source_url} target="_blank" rel="noreferrer">參考來源</a></p>}
      <p>個人變化：<strong>{personalLabels[personal?.status] || '尚無分析'}</strong>。{personal?.reason || '尚未建立個人比較結果。'}</p>
      {personal && <p>歷史平均 {number(personal.baseline_mean)}、標準差 {number(personal.baseline_sd)}、有效紀錄 {personal.sample_count} 筆；研究性控制區間 {number(personal.lower_limit)}–{number(personal.upper_limit)}，本次變化 {number(personal.change_amount)}{keyName === 'spo2' ? ' 個百分點' : ` ${metricUnit(keyName, m)}`}。</p>}
      {personal && <p className="muted">演算法：{personal.algorithm_version} · 驗證狀態：研究原型、尚未臨床驗證 · <a href={personal.source_url} target="_blank" rel="noreferrer">研究參考</a></p>}
    </>}
    <p className="muted">影像估測與個人統計偏離不能單獨作為疾病診斷或醫療處置依據。</p>
  </div>
}

function PatientTool({ me }: { me: Any }) {
  const [profile, setProfile] = useState<Any | null>(null)
  const [values, setValues] = useState<Any>({ sbp: '120', dbp: '80', spo2: '97', hr: '75', subcutaneous_fat: '18', visceral_fat_percentage: '9' })
  const [duration, setDuration] = useState('16')
  const [result, setResult] = useState('')
  useEffect(() => { api(`/patients/${me.patient_id}/profile`).then(setProfile).catch(e => setResult(e.message)) }, [me.patient_id])
  const submit = async () => {
    try {
      const rate = 20
      const seconds = Number(duration)
      const sampleCount = Math.round(seconds * rate)
      if (!Number.isFinite(seconds) || seconds < 0.05 || seconds > 1500 || sampleCount < 1 || sampleCount > 30000) {
        setResult('請輸入 0.05–1500 秒的波形長度（20 Hz、最多 30,000 個取樣點）。')
        return
      }
      const payload: Any = { patient_id: me.patient_id, source_event_id: crypto.randomUUID(), measured_at: new Date().toISOString(), duration_seconds: seconds, sampling_rate_hz: rate, model_version: 'manual-mock-1', measurement_source: 'rppg_estimate', measurement_context: 'resting', composition_source: 'manual_mock', subcutaneous_fat_unit: '級', sqi: .9, is_mock_data: true, waveform: Array.from({ length: sampleCount }, (_, i) => Math.sin(i * .3)) }
      for (const key in values) payload[key] = values[key] === '' ? null : Number(values[key])
      const created = await api('/measurements', { method: 'POST', body: JSON.stringify(payload) })
      setResult(`已儲存模擬量測 ${created.id}；可回到監控總覽查看即時更新。`)
    } catch (e: any) { setResult(e.message) }
  }
  return <><header className="site-header"><div><strong>VITALSENSE</strong><small>病人模擬量測工具</small></div></header><main className="patient-tool"><h1>病人量測測試工具</h1><p className="muted">{profile?.name} · {profile?.patient_number} · 僅限模擬資料</p><div className="metric-inputs">{metricKeys.map(key => <label key={key}>{metricNames[key]}{key === 'subcutaneous_fat' || key === 'visceral_fat_percentage' ? ' (級)' : ''}<input type="number" value={values[key]} onChange={e => setValues({ ...values, [key]: e.target.value })} /></label>)}</div><label className="duration-label">模擬 rPPG 波形長度 <input type="number" min="0.05" max="1500" step="any" value={duration} onChange={e => setDuration(e.target.value)} aria-label="模擬 rPPG 波形長度（秒）" /> 秒</label><p className="muted">可自行輸入秒數；目前以 20 Hz 產生模擬 rPPG 波形，單筆上限 30,000 個取樣點（約 1,500 秒）。</p><button className="primary" onClick={submit}>上傳模擬量測</button>{result && <p role="status">{result}</p>}<p className="research-notice">數值為手動輸入，rPPG 波形為程式產生的模擬訊號；目前沒有連接相機或生理估測模型。</p></main></>
}
