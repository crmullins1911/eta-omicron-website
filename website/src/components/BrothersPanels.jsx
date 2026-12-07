import { useEffect, useState } from 'react'
import { getSupabase } from '../context/AuthContext'
import { DUES_SCHEDULE, DEFAULT_DUES, duesCategoryFor, money } from '../data/dues'

// Brothers Only dashboard panels.
//   FinancialStanding: the signed-in brother's dues for this year, from the member app's records
//                      (members + dues_payments). Nothing to enter here; it updates when dues are paid.
//   MeetingMinutes:    the "meeting_minutes" table, members only. PDFs sit in the private "minutes" bucket;
//                      officers post them with the "+ Add minutes" form.

const card = 'p-6 rounded-lg border border-ink/10 bg-plum/60'
const APP_URL = 'https://app.etaomicron.org'

function useSupabaseLoad(load, deps) {
  const [state, setState] = useState({ status: 'loading' })
  useEffect(() => {
    let active = true
    getSupabase()
      .then(load)
      .then((data) => active && setState({ status: 'ready', data }))
      .catch((error) => active && setState({ status: 'error', error }))
    return () => {
      active = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return state
}

export function FinancialStanding({ userId }) {
  const year = new Date().getFullYear()
  const state = useSupabaseLoad(async (supabase) => {
    const { data: member, error } = await supabase
      .from('members')
      .select('id,dues_amount')
      .eq('auth_user_id', userId)
      .maybeSingle()
    if (error) throw error
    if (!member) return { member: null }
    const { data: paid, error: payErr } = await supabase
      .from('dues_payments')
      .select('member_id')
      .eq('member_id', member.id)
      .eq('year', year)
      .limit(1)
    if (payErr) throw payErr
    return { member, paid: (paid || []).length > 0 }
  }, [userId, year])

  return (
    <div className={card}>
      <h3 className="font-display text-2xl font-semibold text-ink mb-2">Financial Standing</h3>
      {state.status === 'loading' && <div className="skeleton h-12" />}
      {state.status === 'error' && <p className="text-sm text-ink/70">Couldn&apos;t load your dues right now. Check the member app instead.</p>}
      {state.status === 'ready' && !state.data.member && (
        <p className="text-sm text-ink/70">Your sign-in isn&apos;t linked to a member record yet. Ask the Keeper of Records to add you in the member app.</p>
      )}
      {state.status === 'ready' && state.data.member && (
        <>
          <p className="text-lg">
            {year} dues:{' '}
            {state.data.paid ? (
              <span className="font-semibold text-gold-light">Paid ✓</span>
            ) : (
              <span className="font-semibold">Not paid yet · {money(state.data.member.dues_amount ?? DEFAULT_DUES)}</span>
            )}
          </p>
          {(() => {
            const cat = duesCategoryFor(state.data.member.dues_amount ?? DEFAULT_DUES)
            return (
              <p className="mt-1 text-sm text-ink/70">
                {cat ? `${cat.label} (${cat.code})` : 'Custom amount'}
                {!state.data.paid && cat ? ` · ${money(cat.cashApp)} by CashApp/PayPal` : ''}
              </p>
            )
          })()}
          <DuesSchedule highlight={duesCategoryFor(state.data.member.dues_amount ?? DEFAULT_DUES)?.code} />
          <a href={APP_URL} className="mt-3 inline-block text-sm font-semibold text-gold hover:text-gold-light">
            {state.data.paid ? 'View in the member app →' : 'Pay in the member app (Dues tab) →'}
          </a>
        </>
      )}
    </div>
  )
}

function DuesSchedule({ highlight }) {
  return (
    <details className="mt-4 text-sm">
      <summary className="cursor-pointer font-semibold text-gold hover:text-gold-light">Dues schedule</summary>
      <table className="mt-3 w-full text-left">
        <thead className="text-xs uppercase tracking-wide text-ink/60">
          <tr><th className="py-1 font-medium">Category</th><th className="py-1 text-right font-medium">Annual</th><th className="py-1 text-right font-medium">CashApp/PayPal</th></tr>
        </thead>
        <tbody>
          {DUES_SCHEDULE.map((c) => (
            <tr key={c.code} className={`border-t border-ink/10 ${c.code === highlight ? 'text-gold-light font-semibold' : ''}`}>
              <td className="py-1.5 pr-2" title={c.label}>{c.code}</td>
              <td className="py-1.5 text-right">{money(c.annual)}</td>
              <td className="py-1.5 text-right text-ink/70">{money(c.cashApp)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-ink/60">The annual amount is what Pay Dues charges in the member app. CashApp/PayPal amounts cover the processing fee.</p>
    </details>
  )
}

// Minutes PDFs live in the private "minutes" bucket (supabase/migrations/20261129_private_meeting_minutes.sql).
// Each time the list loads we ask Supabase for signed links, which it only hands to signed-in brothers.
const MINUTES_BUCKET = 'minutes'
const SIGNED_LINK_SECONDS = 4 * 60 * 60
const MAX_MINUTES_BYTES = 25 * 1024 * 1024
// Word files need 20261207_brothers_documents.sql (it widens the "minutes" bucket).
const MINUTES_TYPES = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
}
const minutesExt = (name) => (String(name).match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase()

async function loadMinutes(supabase) {
  let { data, error } = await supabase
    .from('meeting_minutes')
    .select('id,meeting_date,title,summary,file_url,storage_path')
    .order('meeting_date', { ascending: false })
    .limit(12)
  if (error && /storage_path/.test(error.message || '')) {
    // Private-minutes SQL not run yet: fall back to the original columns.
    ;({ data, error } = await supabase
      .from('meeting_minutes')
      .select('id,meeting_date,title,summary,file_url')
      .order('meeting_date', { ascending: false })
      .limit(12))
  }
  if (error) throw error
  const rows = data || []
  const paths = rows.map((m) => m.storage_path).filter(Boolean)
  if (paths.length) {
    const { data: signed } = await supabase.storage.from(MINUTES_BUCKET).createSignedUrls(paths, SIGNED_LINK_SECONDS)
    const byPath = new Map((signed || []).filter((s) => s.signedUrl).map((s) => [s.path, s.signedUrl]))
    for (const m of rows) if (m.storage_path) m.link = byPath.get(m.storage_path) || ''
  }
  for (const m of rows) if (!m.storage_path) m.link = m.file_url
  return rows
}

export function MeetingMinutes({ isOfficer = false }) {
  const [reloadKey, setReloadKey] = useState(0)
  const state = useSupabaseLoad(loadMinutes, [reloadKey])
  const reload = () => setReloadKey((k) => k + 1)

  async function remove(m) {
    if (!window.confirm(`Remove the ${formatDate(m.meeting_date)} minutes from Brothers Only?`)) return
    const supabase = await getSupabase()
    const { error } = await supabase.from('meeting_minutes').delete().eq('id', m.id)
    if (error) return window.alert('Couldn’t remove it. Make sure your account is marked as an officer.')
    if (m.storage_path) await supabase.storage.from(MINUTES_BUCKET).remove([m.storage_path])
    reload()
  }

  return (
    <div className={card}>
      <h3 className="font-display text-2xl font-semibold text-ink mb-2">Meeting Minutes</h3>
      {state.status === 'loading' && <div className="skeleton h-12" />}
      {state.status === 'error' && (
        <p className="text-sm text-ink/70">Minutes aren&apos;t set up yet. (Run the editable content setup SQL in Supabase.)</p>
      )}
      {state.status === 'ready' && state.data.length === 0 && <p className="text-sm text-ink/70">No minutes posted yet.</p>}
      {state.status === 'ready' && state.data.length > 0 && (
        <ul className="divide-y divide-ink/10">
          {state.data.map((m) => (
            <li key={m.id} className="py-3 first:pt-0 last:pb-0">
              <div className="flex items-baseline justify-between gap-3">
                <p className="font-semibold">{m.title}</p>
                <p className="text-xs text-ink/60 whitespace-nowrap">{formatDate(m.meeting_date)}</p>
              </div>
              {m.summary && <p className="mt-1 text-sm text-ink/75 whitespace-pre-line">{m.summary}</p>}
              <div className="mt-1 flex items-center gap-4">
                {m.link && (
                  <a href={m.link} target="_blank" rel="noreferrer" className="text-sm font-semibold text-gold hover:text-gold-light">
                    Open minutes →
                  </a>
                )}
                {m.storage_path && !m.link && (
                  <button type="button" onClick={reload} className="text-sm text-ink/70 underline">
                    Link expired, refresh
                  </button>
                )}
                {isOfficer && (
                  <button type="button" onClick={() => remove(m)} className="text-xs text-ink/50 hover:text-red-300">
                    Remove
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {isOfficer && <MinutesUpload onPosted={reload} />}
    </div>
  )
}

// Officers only (the dashboard hides it for everyone else; the database enforces it too).
function MinutesUpload({ onPosted }) {
  const [open, setOpen] = useState(false)
  const [file, setFile] = useState(null)
  const [date, setDate] = useState('')
  const [title, setTitle] = useState('Chapter Meeting')
  const [summary, setSummary] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState(null)

  function pick(e) {
    const f = e.target.files?.[0] || null
    setStatus(null)
    if (f && !MINUTES_TYPES[minutesExt(f.name)]) {
      e.target.value = ''
      return setStatus({ kind: 'error', text: 'Minutes must be a PDF or Word file.' })
    }
    if (f && f.size > MAX_MINUTES_BYTES) {
      e.target.value = ''
      return setStatus({ kind: 'error', text: 'That file is over 25 MB. Compress it and try again.' })
    }
    setFile(f)
    if (f && !date) {
      const guess = guessDate(f.name)
      if (guess) setDate(guess)
    }
  }

  async function submit(e) {
    e.preventDefault()
    if (!file) return setStatus({ kind: 'error', text: 'Choose the minutes file (PDF or Word).' })
    if (!date) return setStatus({ kind: 'error', text: 'Add the meeting date.' })
    setBusy(true)
    setStatus({ kind: 'info', text: 'Uploading…' })
    const supabase = await getSupabase()
    const ext = minutesExt(file.name)
    const path = `${date.slice(0, 4)}/${date}-${Math.random().toString(36).slice(2, 8)}.${ext}`
    try {
      const { error: upErr } = await supabase.storage.from(MINUTES_BUCKET).upload(path, file, { contentType: MINUTES_TYPES[ext] })
      if (upErr) throw minutesError(upErr)
      const { error: rowErr } = await supabase
        .from('meeting_minutes')
        .insert({ meeting_date: date, title: title.trim() || 'Chapter Meeting', summary: summary.trim(), file_url: '', storage_path: path })
      if (rowErr) {
        await supabase.storage.from(MINUTES_BUCKET).remove([path]) // don't leave an orphaned file
        throw minutesError(rowErr)
      }
      setStatus({ kind: 'ok', text: 'Posted. Only signed-in brothers can open it.' })
      setFile(null)
      setDate('')
      setTitle('Chapter Meeting')
      setSummary('')
      e.target.reset()
      onPosted()
    } catch (err) {
      setStatus({ kind: 'error', text: err.message || 'Upload failed. Check your connection and try again.' })
    } finally {
      setBusy(false)
    }
  }

  const input = 'rounded-md border border-ink/20 bg-night/40 px-3 py-2 text-ink placeholder:text-ink/40'
  return (
    <div className="mt-5 border-t border-ink/10 pt-4">
      {!open ? (
        <button type="button" onClick={() => setOpen(true)} className="text-sm font-semibold text-gold hover:text-gold-light">
          + Add minutes (officers)
        </button>
      ) : (
        <form onSubmit={submit} className="grid gap-3">
          <label className="grid gap-1">
            <span className="text-sm font-semibold">Minutes file (PDF or Word)</span>
            <input
              type="file"
              accept=".pdf,.doc,.docx"
              onChange={pick}
              disabled={busy}
              className="text-sm file:mr-3 file:rounded-full file:border-0 file:bg-gold file:px-4 file:py-2 file:font-semibold file:text-night"
            />
          </label>
          <label className="grid gap-1">
            <span className="text-sm font-semibold">Meeting date</span>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} disabled={busy} className={input} />
          </label>
          <label className="grid gap-1">
            <span className="text-sm font-semibold">Title</span>
            <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} disabled={busy} className={input} />
          </label>
          <label className="grid gap-1">
            <span className="text-sm font-semibold">Short summary (optional)</span>
            <textarea value={summary} onChange={(e) => setSummary(e.target.value)} rows={2} maxLength={500} disabled={busy} className={input} />
          </label>
          <div className="flex items-center gap-4">
            <button type="submit" disabled={busy} className="rounded-full bg-gold px-5 py-2 font-semibold text-night hover:bg-gold-light disabled:opacity-60">
              {busy ? 'Uploading…' : 'Post minutes'}
            </button>
            <button type="button" onClick={() => setOpen(false)} disabled={busy} className="text-sm text-ink/60">
              Cancel
            </button>
          </div>
          <p className="text-xs text-ink/60">Private: stored where only signed-in brothers can open it.</p>
          {status && (
            <p
              role={status.kind === 'error' ? 'alert' : 'status'}
              className={`text-sm ${status.kind === 'error' ? 'text-red-300' : status.kind === 'ok' ? 'text-gold-light' : 'text-ink/75'}`}
            >
              {status.text}
            </p>
          )}
        </form>
      )}
    </div>
  )
}

// "Chapter_Meeting_Minutes_-_October_25_2026.pdf" -> "2026-10-25"
function guessDate(name) {
  const m = String(name).match(/(January|February|March|April|May|June|July|August|September|October|November|December)[\s_-]+(\d{1,2})[\s_,-]+(\d{4})/i)
  if (!m) return ''
  const month = new Date(`${m[1]} 1, 2000`).getMonth() + 1
  return `${m[3]}-${String(month).padStart(2, '0')}-${m[2].padStart(2, '0')}`
}

function minutesError(err) {
  const msg = String(err?.message || err || '')
  if (/bucket not found/i.test(msg) || /storage_path/.test(msg)) {
    return new Error('Private minutes aren’t set up yet. Run 20261129_private_meeting_minutes.sql in Supabase.')
  }
  if (/row-level security|policy|unauthorized|403/i.test(msg)) {
    return new Error('The database didn’t accept it. Make sure your account is marked as an officer.')
  }
  if (/mime|not supported/i.test(msg)) return new Error('Word minutes need the documents setup SQL (20261207_brothers_documents.sql) run in Supabase. PDFs work now.')
  if (/exceeded|too large|413/i.test(msg)) return new Error('That file is too large (25 MB max).')
  return new Error(msg || 'Upload failed.')
}

function formatDate(d) {
  const [y, m, day] = String(d).split('-').map(Number)
  if (!y) return d
  return new Date(y, m - 1, day).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}
