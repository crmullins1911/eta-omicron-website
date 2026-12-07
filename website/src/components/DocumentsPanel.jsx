import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { getSupabase } from '../context/AuthContext'
import { revalidate } from '../lib/cache'
import { committeeDocsQuery } from '../lib/queries'
import { committees } from '../data/placeholders'

/**
 * Brothers Only documents: chapter files and committee files in one private place.
 *
 * Files sit in the private "brothers-docs" bucket with a row in brothers_documents
 * (supabase/migrations/20261207_brothers_documents.sql). Any signed-in brother can open them through
 * short-lived signed links; only officers see the upload box and Remove buttons (the database enforces
 * that too).
 *
 * An officer can also choose "Public" for a committee file: it then goes to the public "committee-docs"
 * bucket and the committee_documents table, and shows on that committee's public page instead.
 *
 * Pass committeeSlug to show just one committee's files (used on the committee pages).
 */

const BUCKET = 'brothers-docs'
const PUBLIC_BUCKET = 'committee-docs'
const MAX_BYTES = 25 * 1024 * 1024
const SIGNED_LINK_SECONDS = 4 * 60 * 60
const CATEGORIES = ['Document', 'Minutes', 'Flyer', 'Form', 'Report', 'Budget', 'Presentation']

// Phones sometimes leave the type blank for Office files, so go by the extension too.
const TYPES = {
  pdf: ['application/pdf', 'PDF'],
  doc: ['application/msword', 'Word'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'Word'],
  xls: ['application/vnd.ms-excel', 'Excel'],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Excel'],
  csv: ['text/csv', 'Excel'],
  ppt: ['application/vnd.ms-powerpoint', 'PowerPoint'],
  pptx: ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'PowerPoint'],
  txt: ['text/plain', 'Text'],
  jpg: ['image/jpeg', 'Image'],
  jpeg: ['image/jpeg', 'Image'],
  png: ['image/png', 'Image'],
  webp: ['image/webp', 'Image'],
  gif: ['image/gif', 'Image'],
}
const ACCEPT = Object.keys(TYPES).map((x) => '.' + x).join(',')
const extOf = (name) => (String(name).match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase()
const kindOf = (name) => TYPES[extOf(name)]?.[1] || 'File'
const committeeName = (slug) => committees.find((c) => c.slug === slug)?.name || 'Chapter'
const shortCommittee = (slug) => (slug ? committeeName(slug).replace(/\s+Committee$/i, '').split(' / ')[0] : 'Chapter-wide')

// "Talent_Hunt-flyer_2026 (final).docx" -> "Talent Hunt flyer 2026 (final)"
const titleFromName = (name) =>
  String(name)
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)

async function loadDocs(committeeSlug) {
  const supabase = await getSupabase()
  let q = supabase
    .from('brothers_documents')
    .select('id,title,category,committee_slug,storage_path,file_name,size_bytes,created_at')
    .order('created_at', { ascending: false })
    .limit(200)
  if (committeeSlug) q = q.eq('committee_slug', committeeSlug)
  const { data, error } = await q
  if (error) throw error
  const rows = data || []
  if (rows.length) {
    const { data: signed } = await supabase.storage.from(BUCKET).createSignedUrls(rows.map((r) => r.storage_path), SIGNED_LINK_SECONDS)
    const byPath = new Map((signed || []).filter((s) => s.signedUrl).map((s) => [s.path, s.signedUrl]))
    for (const r of rows) r.link = byPath.get(r.storage_path) || ''
  }
  return rows
}

export default function DocumentsPanel({ isOfficer = false, committeeSlug = null, initialFilter = '' }) {
  const [state, setState] = useState({ status: 'loading', data: [] })
  const [filter, setFilter] = useState(initialFilter || 'all')
  const [search, setSearch] = useState('')

  const reload = useCallback(() => {
    loadDocs(committeeSlug)
      .then((data) => setState({ status: 'ready', data }))
      .catch((error) => setState({ status: 'error', data: [], error }))
  }, [committeeSlug])
  useEffect(reload, [reload])

  const docs = state.data
  const groups = useMemo(() => {
    const seen = new Set(docs.map((d) => d.committee_slug || ''))
    if (filter !== 'all') seen.add(filter) // keep a chip for a committee linked from its page, even with no files yet
    return [...seen].sort((a, b) => (a === '' ? -1 : b === '' ? 1 : shortCommittee(a).localeCompare(shortCommittee(b))))
  }, [docs])
  const shown = docs.filter((d) => {
    if (filter !== 'all' && (d.committee_slug || '') !== filter) return false
    const s = search.trim().toLowerCase()
    return !s || `${d.title} ${d.category} ${d.file_name} ${shortCommittee(d.committee_slug)}`.toLowerCase().includes(s)
  })

  async function remove(d) {
    if (!window.confirm(`Remove “${d.title}”? Brothers won’t be able to open it anymore.`)) return
    const supabase = await getSupabase()
    const { error } = await supabase.from('brothers_documents').delete().eq('id', d.id)
    if (error) return window.alert('Couldn’t remove it. Make sure your account is marked as an officer.')
    await supabase.storage.from(BUCKET).remove([d.storage_path])
    reload()
  }

  const chip = (value, label) => (
    <button
      key={value}
      type="button"
      onClick={() => setFilter(value)}
      className={`rounded-full border px-3 py-1 text-sm ${filter === value ? 'border-gold bg-gold text-night font-semibold' : 'border-ink/20 text-ink/80 hover:border-gold'}`}
    >
      {label}
    </button>
  )

  return (
    <section className="p-6 rounded-lg border border-ink/10 bg-plum/60">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-display text-2xl font-semibold text-ink">{committeeSlug ? 'Brothers Only Files' : 'Chapter Documents'}</h3>
        <p className="text-xs text-ink/60">Private: only signed-in brothers can open these.</p>
      </div>

      {isOfficer && <DocumentUpload committeeSlug={committeeSlug} defaultCommittee={filter === 'all' ? '' : filter} onPosted={reload} />}

      {state.status === 'loading' && <div className="skeleton mt-4 h-24" />}
      {state.status === 'error' && (
        <p className="mt-4 text-sm text-ink/70">
          Documents aren&apos;t set up yet.{isOfficer ? ' Run 20261207_brothers_documents.sql in Supabase.' : ''}
        </p>
      )}
      {state.status === 'ready' && docs.length === 0 && <p className="mt-4 text-sm text-ink/70">No documents posted yet.</p>}

      {state.status === 'ready' && docs.length > 0 && (
        <>
          <div className="mt-5 grid gap-3">
            {docs.length > 6 && (
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search documents"
                className="rounded-md border border-ink/20 bg-night/40 px-3 py-2 text-ink placeholder:text-ink/40"
              />
            )}
            {!committeeSlug && (groups.length > 1 || filter !== 'all') && (
              <div className="flex flex-wrap gap-2">
                {chip('all', 'All')}
                {groups.map((g) => chip(g, shortCommittee(g || null)))}
              </div>
            )}
          </div>

          <ul className="mt-4 divide-y divide-ink/10">
            {shown.map((d) => (
              <li key={d.id} className="flex items-center gap-3 py-3">
                <span className="w-14 flex-none rounded bg-night/50 px-2 py-1 text-center text-[11px] font-semibold uppercase tracking-wide text-gold">
                  {kindOf(d.file_name)}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 break-words font-semibold">{d.title}</p>
                  <p className="text-xs text-ink/60">
                    {d.category}
                    {!committeeSlug && ` · ${shortCommittee(d.committee_slug)}`} · {formatDate(d.created_at)}
                    {d.size_bytes ? ` · ${formatSize(d.size_bytes)}` : ''}
                  </p>
                </div>
                <div className="flex flex-none flex-col items-end gap-1">
                  {d.link ? (
                    <a href={d.link} target="_blank" rel="noreferrer" className="rounded-full border border-gold/60 px-3 py-1 text-sm font-semibold text-gold hover:border-gold hover:text-gold-light">
                      Open
                    </a>
                  ) : (
                    <button type="button" onClick={reload} className="text-sm text-ink/70 underline">
                      Refresh
                    </button>
                  )}
                  {isOfficer && (
                    <button type="button" onClick={() => remove(d)} className="text-xs text-ink/50 hover:text-red-300">
                      Remove
                    </button>
                  )}
                </div>
              </li>
            ))}
            {shown.length === 0 && <li className="py-3 text-sm text-ink/70">Nothing matches.</li>}
          </ul>
        </>
      )}
    </section>
  )
}

// Officers only. Drop or choose any number of files, set where they go once, and post them all.
function DocumentUpload({ committeeSlug, defaultCommittee, onPosted }) {
  const [items, setItems] = useState([]) // { file, title, state: 'ready'|'uploading'|'done'|'error', note }
  const [committee, setCommittee] = useState(committeeSlug || defaultCommittee || '')
  const [category, setCategory] = useState('Document')
  const [visibility, setVisibility] = useState('private')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)
  const [dragging, setDragging] = useState(false)
  const inputRef = useRef(null)

  function add(fileList) {
    setMessage(null)
    const next = []
    for (const file of Array.from(fileList || [])) {
      if (!TYPES[extOf(file.name)]) {
        next.push({ file, title: titleFromName(file.name), state: 'error', note: 'Not a supported file type (PDF, Word, Excel, PowerPoint, images).' })
      } else if (file.size > MAX_BYTES) {
        next.push({ file, title: titleFromName(file.name), state: 'error', note: 'Over 25 MB. Compress it or save a smaller copy.' })
      } else {
        next.push({ file, title: titleFromName(file.name), state: 'ready', note: '' })
      }
    }
    setItems((cur) => [...cur.filter((x) => x.state !== 'done'), ...next])
    if (inputRef.current) inputRef.current.value = ''
  }

  const update = (i, patch) => setItems((cur) => cur.map((x, j) => (j === i ? { ...x, ...patch } : x)))
  const ready = items.filter((x) => x.state === 'ready' || (x.state === 'error' && x.note.startsWith('Upload')))
  const isPublic = visibility === 'public' && committee

  async function post() {
    if (!ready.length) return setMessage({ kind: 'error', text: 'Add at least one file.' })
    setBusy(true)
    setMessage(null)
    const supabase = await getSupabase()
    let ok = 0, failed = 0
    for (let i = 0; i < items.length; i++) {
      const it = items[i]
      if (!(it.state === 'ready' || (it.state === 'error' && it.note.startsWith('Upload')))) continue
      update(i, { state: 'uploading', note: 'Uploading…' })
      const ext = extOf(it.file.name)
      const contentType = TYPES[ext][0]
      const title = (it.title || titleFromName(it.file.name)).trim()
      const folder = committee || 'chapter'
      const path = `${folder}/${new Date().getFullYear()}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
      try {
        if (isPublic) {
          const { error: upErr } = await supabase.storage.from(PUBLIC_BUCKET).upload(path, it.file, { contentType })
          if (upErr) throw upErr
          const { data: pub } = supabase.storage.from(PUBLIC_BUCKET).getPublicUrl(path)
          const { error: rowErr } = await supabase
            .from('committee_documents')
            .insert({ committee_slug: committee, title, category, file_url: pub.publicUrl, storage_path: path })
          if (rowErr) {
            await supabase.storage.from(PUBLIC_BUCKET).remove([path])
            throw rowErr
          }
        } else {
          const { error: upErr } = await supabase.storage.from(BUCKET).upload(path, it.file, { contentType })
          if (upErr) throw upErr
          const { error: rowErr } = await supabase.from('brothers_documents').insert({
            title, category, committee_slug: committee || null, storage_path: path,
            file_name: it.file.name, mime_type: contentType, size_bytes: it.file.size,
          })
          if (rowErr) {
            await supabase.storage.from(BUCKET).remove([path]) // don't leave an orphaned file
            throw rowErr
          }
        }
        update(i, { state: 'done', note: 'Posted' })
        ok++
      } catch (err) {
        update(i, { state: 'error', note: `Upload failed: ${friendly(err)}` })
        failed++
      }
    }
    setBusy(false)
    if (ok && isPublic) revalidate(committeeDocsQuery(committee)).catch(() => {})
    if (ok) onPosted()
    setMessage(
      failed
        ? { kind: 'error', text: `${ok} posted, ${failed} didn’t go through. Tap Post again to retry those.` }
        : { kind: 'ok', text: isPublic ? `Posted ${ok} to the public ${shortCommittee(committee)} page.` : `Posted ${ok}. Only signed-in brothers can open ${ok === 1 ? 'it' : 'them'}.` },
    )
  }

  const input = 'w-full min-w-0 rounded-md border border-ink/20 bg-night/40 px-3 py-2 text-ink'
  return (
    <div className="mt-5 min-w-0 rounded-lg border border-gold/35 bg-night/30 p-4">
      <p className="text-sm font-semibold text-ink">Upload documents <span className="font-normal text-ink/60">(officers)</span></p>

      <div
        onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); if (!busy) add(e.dataTransfer.files) }}
        onClick={() => !busy && inputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && inputRef.current?.click()}
        className={`mt-3 cursor-pointer rounded-lg border-2 border-dashed p-5 text-center transition-colors ${dragging ? 'border-gold bg-gold/10' : 'border-ink/25 hover:border-gold'}`}
      >
        <p className="font-semibold text-ink">Choose files{' '}<span className="hidden sm:inline">or drop them here</span></p>
        <p className="mt-1 text-xs text-ink/60">PDF, Word, Excel, PowerPoint or images · up to 25 MB each · several at once is fine</p>
        <input ref={inputRef} type="file" multiple accept={ACCEPT} onChange={(e) => add(e.target.files)} className="hidden" />
      </div>

      {items.length > 0 && (
        <ul className="mt-3 grid gap-2">
          {items.map((it, i) => (
            <li key={i} className="flex min-w-0 items-center gap-2">
              <span className="w-12 flex-none text-[11px] font-semibold uppercase text-gold">{kindOf(it.file.name)}</span>
              <input
                type="text"
                value={it.title}
                onChange={(e) => update(i, { title: e.target.value })}
                maxLength={120}
                disabled={busy || it.state === 'done'}
                aria-label="Title"
                className={`${input} min-w-0 flex-1 py-1.5 text-sm`}
              />
              <span className={`w-16 flex-none truncate text-right text-xs ${it.state === 'error' ? 'text-red-300' : it.state === 'done' ? 'text-gold-light' : 'text-ink/60'}`} title={it.note}>
                {it.state === 'ready' ? formatSize(it.file.size) : it.state === 'error' ? 'Problem' : it.note}
              </span>
              {!busy && it.state !== 'done' && (
                <button type="button" onClick={() => setItems((cur) => cur.filter((_, j) => j !== i))} aria-label="Remove from list" className="flex-none px-1 text-ink/50 hover:text-red-300">
                  ✕
                </button>
              )}
            </li>
          ))}
          {items.filter((x) => x.state === 'error').map((x, k) => (
            <li key={`e${k}`} className="break-words text-xs text-red-300">{x.file.name}: {x.note}</li>
          ))}
        </ul>
      )}

      <div className="mt-3 grid min-w-0 gap-3 sm:grid-cols-3">
        {!committeeSlug && (
          <label className="grid gap-1">
            <span className="text-xs font-semibold text-ink/80">Committee</span>
            <select value={committee} onChange={(e) => setCommittee(e.target.value)} disabled={busy} className={input}>
              <option value="">Chapter-wide</option>
              {committees.map((c) => (
                <option key={c.slug} value={c.slug}>{c.name}</option>
              ))}
            </select>
          </label>
        )}
        <label className="grid gap-1">
          <span className="text-xs font-semibold text-ink/80">Type</span>
          <select value={category} onChange={(e) => setCategory(e.target.value)} disabled={busy} className={input}>
            {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
          </select>
        </label>
        {committee && (
          <label className="grid gap-1">
            <span className="text-xs font-semibold text-ink/80">Who can see it</span>
            <select value={visibility} onChange={(e) => setVisibility(e.target.value)} disabled={busy} className={input}>
              <option value="private">Brothers only</option>
              <option value="public">Public: on the committee page</option>
            </select>
          </label>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-4">
        <button
          type="button"
          onClick={post}
          disabled={busy || !ready.length}
          className="rounded-full bg-gold px-5 py-2 font-semibold text-night hover:bg-gold-light disabled:opacity-60"
        >
          {busy ? 'Posting…' : `Post ${ready.length || ''} ${ready.length === 1 ? 'file' : 'files'}`.replace('  ', ' ')}
        </button>
        {items.some((x) => x.state === 'done') && !busy && (
          <button type="button" onClick={() => { setItems([]); setMessage(null) }} className="text-sm text-ink/60 underline">
            Clear list
          </button>
        )}
      </div>
      {isPublic && <p className="mt-2 text-xs text-gold-light">Public: anyone visiting the {shortCommittee(committee)} page can open these.</p>}
      {message && (
        <p role={message.kind === 'error' ? 'alert' : 'status'} className={`mt-2 text-sm ${message.kind === 'error' ? 'text-red-300' : 'text-gold-light'}`}>
          {message.text}
        </p>
      )}
    </div>
  )
}

function friendly(err) {
  const msg = String(err?.message || err || '')
  if (/bucket not found|brothers_documents|relation .* does not exist|storage_path/i.test(msg)) return 'documents aren’t set up yet (run 20261207_brothers_documents.sql in Supabase).'
  if (/row-level security|policy|unauthorized|403/i.test(msg)) return 'the database didn’t accept it. Make sure your account is marked as an officer.'
  if (/mime|type .* not supported|invalid_mime/i.test(msg)) return 'that file type isn’t allowed.'
  if (/exceeded|too large|413/i.test(msg)) return 'the file is too large (25 MB max).'
  return msg || 'check your connection and try again.'
}

function formatDate(iso) {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

function formatSize(n) {
  if (!n) return ''
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}
