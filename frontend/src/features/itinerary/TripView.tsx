import { useEffect, useMemo, useRef, useState } from 'react'
import { api, assetUrl, geocode, shareLink, type TripPhotoAttachment, type Weather, weatherFor, weatherLabel } from '../../services'
import { type Activity, type Cat, catOf, CATS, type Check, Confirm, defaultTripCover, dayList, daysBetween, display, fmt, fmtTemp, fmtTime, fromBaseCurrency, type Memory, Modal, php, planned, PlusIcon, STATUS, type ActStatus, sortActs, toBaseCurrency, total, totalActual, type Trip, uid } from '../../shared'
import { BudgetModal, BudgetOverview } from '../budget'
import { Discover } from '../discover'
import { MapSnap, MapView } from '../map'
import { compress, delPhotos, downloadMemories, MemoriesModal } from '../memories'
import { Tripboard } from '../tripboard'
import { CoverPicker, DuplicateForm, TripForm } from '../trips'
import { WeatherIcon } from '../weather'
import { ActivityForm } from './ActivityForm'

type Props = { trip: Trip; fresh?: boolean; readOnly?: boolean; onBack: () => void; onUpdate: (t: Trip, attachment?: TripPhotoAttachment) => void | boolean | Promise<void | boolean>; onDelete: () => void; onDuplicate: (t: Trip) => void; notify: (m: string) => void }

type TripViewMode = 'timeline' | 'board' | 'map' | 'discover'

function initialTripViewMode(tripId: string, fresh?: boolean, readOnly?: boolean): TripViewMode {
  try {
    const saved = sessionStorage.getItem(`yonder.trip-view.${readOnly ? 'shared' : 'owned'}.${tripId}`)
    if (saved === 'timeline' || saved === 'board' || saved === 'map' || (saved === 'discover' && !readOnly)) return saved
  } catch {
    // Keep the default view if session storage is unavailable.
  }
  return fresh && !readOnly ? 'discover' : 'timeline'
}

export default function TripView({ trip, fresh, readOnly, onBack, onUpdate, onDelete, onDuplicate, notify }: Props) {
  const [editTrip, setEditTrip] = useState(false)
  const [tripUpdated, setTripUpdated] = useState<Trip | null>(null)
  const [actForm, setActForm] = useState<{ act?: Activity; init?: Partial<Activity> } | null>(null)
  const [confirm, setConfirm] = useState<null | { kind: 'trip' } | { kind: 'act'; id: string }>(null)
  const [mode, setMode] = useState<TripViewMode>(() => initialTripViewMode(trip.id, fresh, readOnly))
  const [activityPhotoVersions, setActivityPhotoVersions] = useState<Record<string, number>>({})
  const [viewMenuOpen, setViewMenuOpen] = useState(false)
  const [share, setShare] = useState('')
  const [shareExpires, setShareExpires] = useState('')
  const [shareBusy, setShareBusy] = useState(false)
  const [dup, setDup] = useState(false)
  const [weather, setWeather] = useState<Record<string, Weather>>({})
  const [locating, setLocating] = useState(false)
  const [budgetOpen, setBudgetOpen] = useState(false)
  const [coverOpen, setCoverOpen] = useState(false)
  const [coverPhotoVersion, setCoverPhotoVersion] = useState(0)
  const [pendingCoverSave, setPendingCoverSave] = useState<Pick<Trip, 'cover' | 'color'> | null>(null)
  const [pendingActivityPhoto, setPendingActivityPhoto] = useState<{ activityId: string; title: string; file: File } | null>(null)
  const [journal, setJournal] = useState<null | 'trip' | string>(null)
  const tripRef = useRef(trip)
  const viewMenuRef = useRef<HTMLDivElement>(null)
  tripRef.current = trip

  useEffect(() => {
    try {
      sessionStorage.setItem(`yonder.trip-view.${readOnly ? 'shared' : 'owned'}.${trip.id}`, mode)
    } catch {
      // The selected view still works for the current page if session storage is unavailable.
    }
  }, [mode, readOnly, trip.id])

  const sorted = useMemo(() => sortActs(trip.activities), [trip.activities])
  const days = useMemo(() => dayList(trip.start, trip.end).map(date => ({ date, acts: sorted.filter(a => a.date === date) })), [sorted, trip.start, trip.end])
  const numbered = useMemo(() => sorted.map((a, i) => ({ ...a, n: i + 1 })), [sorted])
  const sum = total(trip)
  const spent = totalActual(trip)
  const logged = trip.activities.filter(a => a.actual != null)
  const today = new Date().toISOString().slice(0, 10)
  const status = today < trip.start ? `Starts in ${daysBetween(today, trip.start) - 1} days` : today > trip.end ? 'Completed' : 'Happening now'
  const baseCoverUrl = assetUrl(trip.cover ?? defaultTripCover(trip.color, trip.destination))
  const coverUrl = coverPhotoVersion
    ? `${baseCoverUrl}${baseCoverUrl.includes('?') ? '&' : '?'}v=${coverPhotoVersion}`
    : baseCoverUrl
  useEffect(() => {
    if (!viewMenuOpen) return
    const handlePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !viewMenuRef.current?.contains(event.target)) setViewMenuOpen(false)
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setViewMenuOpen(false)
    }
    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [viewMenuOpen])
  // Weather: geocode destination once, then load per-day weather
  useEffect(() => {
    let live = true
    ;(async () => {
      let geo = trip.geo
      if (!geo) {
        geo = (await geocode(trip.destination)) ?? (await geocode(trip.destination.split(',')[0])) ?? undefined
        if (geo && live && !readOnly) onUpdate({ ...tripRef.current, geo })
      }
      if (geo) { const w = await weatherFor(geo, trip.start, trip.end); if (live) setWeather(w) }
    })()
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trip.destination, trip.start, trip.end, trip.geo?.lat])

  const patchAct = (id: string, patch: Partial<Activity>, attachment?: TripPhotoAttachment) => {
    const current = tripRef.current
    return onUpdate({ ...current, activities: current.activities.map(a => a.id === id ? { ...a, ...patch } : a) }, attachment)
  }
  const locate = async (a: Activity) => {
    const g = (await geocode(`${a.location}, ${trip.destination}`)) ?? (await geocode(a.location))
    return !!g && await patchAct(a.id, g) !== false
  }
  const locateAll = async () => {
    setLocating(true)
    let miss = 0
    for (const a of tripRef.current.activities.filter(a => a.lat == null)) {
      if (!(await locate(a))) miss++
      await new Promise(r => setTimeout(r, 1100)) // respect Nominatim rate limit
    }
    setLocating(false)
    notify(miss ? `${miss} location(s) could not be found` : 'All activities pinned')
  }
  const attach = async (a: Activity, f?: File) => {
    if (!f) return
    try {
      const file = await compress(f, 1600)
      const image = `/api/trips/${trip.id}/photos/activities/${a.id}`
      if (await patchAct(a.id, { image }, { kind: 'activity', itemId: a.id, file }) !== false) {
        setActivityPhotoVersions(current => ({ ...current, [a.id]: (current[a.id] ?? 0) + 1 }))
        notify('Photo attached')
      }
    } catch (error) {
      notify(error instanceof Error ? `Could not attach photo: ${error.message}` : 'Could not attach photo')
    }
  }
  const requestActivityPhoto = (activity: Activity, file?: File) => {
    if (file) setPendingActivityPhoto({ activityId: activity.id, title: activity.title, file })
  }
  const confirmActivityPhoto = async () => {
    const pending = pendingActivityPhoto
    setPendingActivityPhoto(null)
    if (!pending) return
    const activity = tripRef.current.activities.find(item => item.id === pending.activityId)
    if (!activity) {
      notify('This activity no longer exists. Refresh the trip and try again.')
      return
    }
    await attach(activity, pending.file)
  }
  const saveCover = async (cover: Pick<Trip, 'cover' | 'color'>) => {
    try {
      const previousCover = tripRef.current.cover
      if (await onUpdate({ ...tripRef.current, ...cover }) === false) return
      if (cover.cover !== previousCover) setCoverPhotoVersion(version => version + 1)
      setPendingCoverSave(null)
      setCoverOpen(false)
      notify('Cover updated')
    } catch (error) {
      notify(error instanceof Error ? `Could not save cover: ${error.message}` : 'Could not save cover')
    }
  }
  const createShare = async () => {
    setShareBusy(true)
    try {
      const result = await api.createShare(trip.id)
      const link = shareLink(result.token)
      setShare(link)
      setShareExpires(new Date(result.expiresAt).toLocaleDateString())
      navigator.clipboard?.writeText(link).then(() => notify('Share link copied'), () => {})
    } catch (error) {
      notify(error instanceof Error ? `Could not create share link: ${error.message}` : 'Could not create share link')
    } finally {
      setShareBusy(false)
    }
  }
  const memCount = (trip.memories?.length ?? 0) + trip.activities.reduce((s, a) => s + (a.memories?.length ?? 0), 0)
  const openAct = journal && journal !== 'trip' ? trip.activities.find(a => a.id === journal) : undefined
  const list = trip.checklist ?? []
  const setList = (c: Check[]) => onUpdate({ ...trip, checklist: c })
  const [item, setItem] = useState('')

  const W = ({ d }: { d: string }) => {
    const w = weather[d]
    if (!w) return null
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-moss px-2.5 py-0.5 text-xs text-ink/80" title={w.kind === 'lastyear' ? 'Same day last year (forecast opens ~16 days before)' : w.kind === 'history' ? 'Recorded weather' : 'Forecast'}>
        <WeatherIcon code={w.code} size={14} /> {weatherLabel(w.code)} {fmtTemp(w.max)}/{fmtTemp(w.min)}
        {w.kind === 'lastyear' && <span className="text-ink/50">· last yr</span>}
        {w.rain != null && <span className="text-ink/50">· {w.rain}% rain</span>}
      </span>
    )
  }

  const tabIcon = (k: typeof mode) => {
    const icon = {
      timeline: <><path d="M6 5h4a4 4 0 0 1 4 4v2a4 4 0 0 0 4 4h1" /><circle cx="5" cy="5" r="1.5" /><circle cx="19" cy="15" r="1.5" /></>,
      board: <><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M4 9h16M9 9v11m6-11v11M7 6.5h.01M12 6.5h.01M17 6.5h.01" /></>,
      map: <><path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3V6Z" /><path d="M9 3v15m6-12v15" /></>,
      discover: <><circle cx="12" cy="12" r="9" /><path d="m15.7 8.3-2.4 5-5 2.4 2.4-5 5-2.4Z" /><path d="M12 3v1m9 8h-1" /></>,
    }[k]

    return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">{icon}</svg>
  }

  const viewOptions: { key: typeof mode; label: string }[] = [
    { key: 'timeline', label: 'Timeline' },
    { key: 'board', label: 'Tripboard' },
    { key: 'map', label: 'Map' },
    ...(!readOnly ? [{ key: 'discover' as const, label: 'Discover' }] : []),
  ]

  const tab = (k: typeof mode, label: string) => {
    const active = mode === k

    return (
      <button
        key={k}
        type="button"
        onClick={() => setMode(k)}
        aria-current={active ? 'page' : undefined}
        className={`group -mb-px inline-flex items-center gap-1 border-b-2 px-1 py-2.5 text-sm transition-colors sm:gap-2 sm:px-4 ${active ? 'border-pine font-semibold text-ink' : 'border-transparent text-ink/50 hover:text-ink'}`}
      >
        <span className={`flex h-6 w-5 shrink-0 items-center justify-center transition-transform duration-200 group-hover:-rotate-6 group-hover:scale-110 motion-reduce:transition-none motion-reduce:group-hover:rotate-0 motion-reduce:group-hover:scale-100 ${active ? 'text-pine' : 'text-ink/50 group-hover:text-ink/75'}`}>
          {tabIcon(k)}
        </span>
        {label}
      </button>
    )
  }

  const heroBtn = 'btn border border-white/25 bg-white/15 px-3 text-white backdrop-blur-md hover:bg-white/30'

  return (
    <div>
      {!readOnly && (
        <div className="no-print mb-5">
          <button
            type="button"
            aria-label={`Back to My trips from ${trip.name}`}
            onClick={onBack}
            className="group inline-flex max-w-full items-center gap-2 rounded-full border border-line bg-card/75 py-1.5 pl-1.5 pr-4 text-sm text-ink/65 shadow-sm backdrop-blur transition-all duration-200 hover:border-pine/25 hover:bg-card hover:text-ink hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pine"
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-pine text-white shadow-sm shadow-pine/20 transition-transform duration-200 group-hover:-translate-x-0.5">
              <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 12H5M12 19l-7-7 7-7" /></svg>
            </span>
            <span className="font-medium">My trips</span>
            <span aria-hidden="true" className="text-ink/30">/</span>
            <span className="max-w-[min(55vw,28rem)] truncate text-ink/50">{trip.name}</span>
          </button>
        </div>
      )}
      <div className="relative mb-8 overflow-hidden rounded-3xl p-6 text-white sm:p-10 print:rounded-none print:!bg-none print:p-0 print:text-black" style={{ backgroundColor: trip.color ?? '#17675b' }}>
        <img key={coverPhotoVersion} src={coverUrl} alt="" className="no-print absolute inset-0 h-full w-full object-cover" />
        <div className="no-print absolute inset-0" style={{ background: `linear-gradient(100deg, ${trip.color ?? '#17675b'} 15%, ${trip.color ?? '#17675b'}99 55%, transparent)` }} />
        <div className="relative">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="no-print mb-4 flex flex-wrap gap-2">
              <span className="inline-block rounded-full bg-white/20 px-3 py-1 text-xs font-medium backdrop-blur">{readOnly ? 'Shared itinerary · view only' : status}</span>
              <span className="inline-block rounded-full bg-white/20 px-3 py-1 text-xs font-medium backdrop-blur">{trip.groupTrip ? <><span>Group trip · {trip.travelers?.length ?? 0} pax</span><span className="sr-only">, travelers</span></> : 'Solo trip'}</span>
            </div>
            <div className="flex items-center gap-1.5 text-sm font-medium opacity-90"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 21s-7-6.5-7-12a7 7 0 0114 0c0 5.5-7 12-7 12z" /><circle cx="12" cy="9" r="2.5" /></svg>{trip.destination}</div>
            <h1 className="mt-3 max-w-3xl font-display text-4xl sm:text-5xl">{trip.name}</h1>
            <p className="mt-2 text-sm opacity-80">{fmt(trip.start, { weekday: 'short', month: 'long', day: 'numeric' })} — {fmt(trip.end, { weekday: 'short', month: 'long', day: 'numeric', year: 'numeric' })}</p>
            {trip.tagline && <p className="mt-3 font-hand text-3xl leading-none opacity-90">{trip.tagline}</p>}
            {trip.description && <p className="mt-4 max-w-xl text-sm opacity-70">{trip.description}</p>}
          </div>
          <div className="no-print flex flex-wrap gap-2">
            {!readOnly && <button className={heroBtn} onClick={() => setEditTrip(true)}>Edit</button>}
            {!readOnly && <button className={heroBtn} onClick={() => setCoverOpen(true)}>Cover</button>}
            {!readOnly && <button className={heroBtn} onClick={() => setDup(true)}>Use as template</button>}
            {!readOnly && <button className={heroBtn} disabled={shareBusy} onClick={() => void createShare()}>{shareBusy ? 'Creating…' : 'Share'}</button>}
            <button className={heroBtn} onClick={() => { setMode(m => (m === 'map' ? 'timeline' : m)); setTimeout(() => window.print(), 50) }}>Print / PDF</button>
            {!readOnly && <button className="btn bg-white/15 px-3 text-white hover:bg-clay" onClick={() => setConfirm({ kind: 'trip' })}>Delete</button>}
          </div>
        </div>
        <div className="mt-8 grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-white/20 bg-white/10 sm:grid-cols-4 print:bg-transparent">
          <div className="bg-white/10 p-3 backdrop-blur-md"><div className="text-xs opacity-70">Days</div><div className="font-display text-2xl">{days.length}</div></div>
          <div className="bg-white/10 p-3 backdrop-blur-md"><div className="text-xs opacity-70">Activities</div><div className="font-display text-2xl">{trip.activities.length}</div></div>
          <div className="bg-white/10 p-3 backdrop-blur-md"><div className="text-xs opacity-70">Budget{trip.budget ? ` · limit ${php(trip.budget)}` : ''}</div><div className="font-display text-2xl">{php(sum)}</div></div>
          <div className="bg-white/10 p-3 backdrop-blur-md"><div className="text-xs opacity-70">Actual spending</div><div className="font-display text-2xl">{logged.length || (trip.extras ?? []).some(e => e.actual != null) ? php(spent) : '—'}</div></div>
        </div>
        </div>
      </div>

      <div className="grid gap-8 lg:grid-cols-[1fr_300px] print:block">
        <div className="min-w-0">
          <div className="no-print mb-6 flex flex-wrap items-center justify-between gap-3">
            <div ref={viewMenuRef} className="relative min-w-0 flex-1 sm:hidden">
              <button
                type="button"
                aria-label="Choose itinerary view"
                aria-haspopup="listbox"
                aria-expanded={viewMenuOpen}
                aria-controls="itinerary-view-options"
                onClick={() => setViewMenuOpen(open => !open)}
                className="flex h-11 w-full items-center gap-3 rounded-xl border border-line2 bg-[#f7f8f6] px-3 text-left text-sm font-semibold text-ink shadow-sm transition hover:border-pine/35 hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pine dark:bg-[#18211f] dark:hover:bg-[#202c29]"
              >
                <span className="flex h-7 w-7 shrink-0 items-center justify-center text-pine">{tabIcon(mode)}</span>
                <span className="min-w-0 flex-1 truncate">{viewOptions.find(option => option.key === mode)?.label}</span>
                <svg aria-hidden="true" className={`h-4 w-4 shrink-0 text-ink/45 transition-transform ${viewMenuOpen ? 'rotate-180' : ''}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m7 10 5 5 5-5" /></svg>
              </button>
              {viewMenuOpen && (
                <div id="itinerary-view-options" role="listbox" aria-label="Itinerary views" className="absolute left-0 top-full z-30 mt-2 w-56 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-line2 bg-[#f7f8f6] p-1.5 shadow-lg dark:bg-[#18211f]">
                  {viewOptions.map(option => {
                    const active = option.key === mode
                    return (
                      <button
                        key={option.key}
                        type="button"
                        role="option"
                        aria-selected={active}
                        onClick={() => { setMode(option.key); setViewMenuOpen(false) }}
                        className={`flex w-full items-center gap-3 rounded-lg px-2.5 py-2.5 text-left text-sm transition ${active ? 'bg-pine/10 font-semibold text-pine' : 'text-ink/70 hover:bg-ink/5 hover:text-ink'}`}
                      >
                        <span className={`flex h-7 w-7 shrink-0 items-center justify-center ${active ? 'text-pine' : 'text-ink/50'}`}>{tabIcon(option.key)}</span>
                        <span className="flex-1">{option.label}</span>
                        {active && <svg aria-hidden="true" className="h-4 w-4 text-pine" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 4 4L19 6" /></svg>}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
            <div className="hidden min-w-0 max-w-full flex-wrap border-b border-line sm:flex">{tab('timeline', 'Timeline')}{tab('board', 'Tripboard')}{tab('map', 'Map')}{!readOnly && tab('discover', 'Discover')}</div>
            <div className="flex gap-2">
              {!readOnly && (mode === 'board' || mode === 'map') && <button className="btn btn-ghost ring-1 ring-line" disabled={locating} onClick={locateAll}>{locating ? 'Pinning…' : 'Pin all locations'}</button>}
              {!readOnly && <button className="btn btn-primary inline-flex items-center justify-center gap-2" onClick={() => setActForm({})}><PlusIcon />Add activity</button>}
            </div>
          </div>

          {mode === 'timeline' && (
            <div className="space-y-8">
              {days.map((d, i) => (
                <section key={d.date} className="break-inside-avoid">
                  <div className="mb-3 flex flex-wrap items-baseline gap-3">
                    <span className="font-display text-lg font-semibold text-clay">Day {i + 1}</span>
                    <span className="text-sm text-ink/60">{fmt(d.date, { weekday: 'long', month: 'long', day: 'numeric' })}</span>
                    <W d={d.date} />
                  </div>
                  {d.acts.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-line2 px-4 py-3 text-sm text-ink/50">Nothing planned — a free day.</p>
                  ) : (
                    <ol className="relative ml-2 space-y-3 border-l-2 border-pine/25 pl-6">
                      {d.acts.map(a => {
                        const stt = a.status ? STATUS[a.status] : null
                        const off = a.status === 'cancelled'
                        return (
                        <li key={a.id} className="relative break-inside-avoid">
                          <span className="absolute -left-[33px] top-4 h-3.5 w-3.5 rounded-full border-2 border-sand" style={{ background: stt?.color ?? 'var(--color-pine)' }} />
                          <div className="group rounded-xl bg-card p-4 ring-1 ring-line transition" style={stt ? { boxShadow: `inset 3px 0 0 ${stt.color}`, background: `color-mix(in srgb, ${stt.color} 7%, var(--color-card))` } : undefined}>
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className={`min-w-0 ${off ? 'opacity-55' : ''}`}>
                              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold"><span className="text-pine">{fmtTime(a.time)}</span><span className="rounded-full px-2 py-0.5 text-[10px] uppercase tracking-wider text-white" style={{ background: CATS[catOf(a)].color }}>{CATS[catOf(a)].label}</span>
                                {stt && <span className="rounded-full px-2 py-0.5 text-[10px] uppercase tracking-wider" style={{ color: stt.color, background: `color-mix(in srgb, ${stt.color} 14%, transparent)` }}>{stt.label}</span>}</div>
                              <div className={`font-semibold ${off ? 'line-through' : ''}`}>{a.title}</div>
                              <div className="text-sm text-ink/60">{a.location}</div>
                              {a.notes && <div className="mt-1 text-xs italic text-ink/50">{a.notes}</div>}
                            </div>
                            <div className="text-right">
                              <div className="text-[10px] uppercase tracking-wider text-ink/45">Budget</div>
                              <div className={`font-semibold ${off ? 'text-ink/40 line-through' : ''}`}>{php(a.cost)}</div>
                              {readOnly && a.actual != null && <div className={`text-xs ${a.actual > a.cost ? 'text-clay' : 'text-pine'}`}>Spent {php(a.actual)}</div>}
                            </div>
                          </div>
                          {!readOnly && (
                            <div className="no-print mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-dashed border-line2 pt-3">
                              <label className="flex items-center gap-2 text-xs text-ink/60">Actual
                                <span className="relative">
                                  <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink/40">{display.currency}</span>
                                  <input key={`${a.id}-${a.actual ?? ''}-${display.currency}`} className="input w-32 py-1 pl-10 text-sm tabular-nums" inputMode="decimal" placeholder="0.00" defaultValue={a.actual == null ? '' : fromBaseCurrency(a.actual).toFixed(2)}
                                    onKeyDown={e => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                                    onBlur={e => { const v = e.target.value.trim(); const initialValue = a.actual == null ? '' : fromBaseCurrency(a.actual).toFixed(2); if (v === initialValue) return; if (v === '') { if (a.actual != null) patchAct(a.id, { actual: undefined }); return } if (!/^\d+(\.\d{1,2})?$/.test(v)) { notify('Enter an amount with up to 2 decimals'); e.target.value = initialValue; return } const baseValue = toBaseCurrency(Number(v)); if (baseValue !== a.actual) { patchAct(a.id, { actual: baseValue }); notify('Spending logged') } }} />
                                </span>
                              </label>
                              {a.actual != null && <span className={`text-xs font-medium ${a.actual > a.cost ? 'text-clay' : 'text-pine'}`}>{a.actual > a.cost ? `${php(a.actual - a.cost)} over` : a.actual < a.cost ? `${php(a.cost - a.actual)} under` : 'On budget'}</span>}
                              <div className="flex rounded-lg bg-ink/5 p-0.5">
                                {(Object.keys(STATUS) as ActStatus[]).map(k => (
                                  <button key={k} onClick={() => patchAct(a.id, { status: a.status === k ? undefined : k })} className={`rounded-md px-2.5 py-1 text-xs transition ${a.status === k ? 'font-semibold text-white shadow-sm' : 'text-ink/60 hover:text-ink'}`} style={a.status === k ? { background: STATUS[k].color } : undefined}>{STATUS[k].label}</button>
                                ))}
                              </div>
                              <div className="ml-auto flex gap-1 opacity-70 group-hover:opacity-100">
                                <button className="btn btn-ghost px-2 py-1 text-xs" onClick={() => setActForm({ act: a })}>Edit</button>
                                <button className="btn btn-danger px-2 py-1 text-xs" onClick={() => setConfirm({ kind: 'act', id: a.id })}>Delete</button>
                              </div>
                            </div>
                          )}
                          </div>
                        </li>
                        )
                      })}
                    </ol>
                  )}
                </section>
              ))}
            </div>
          )}

          {mode === 'board' && <Tripboard trip={trip} days={days} weather={weather} readOnly={readOnly} memCount={memCount} photoVersions={activityPhotoVersions} onOpenJournal={setJournal} onAttach={requestActivityPhoto} onLocate={locate} onPatch={patchAct} notify={notify} />}

          {mode === 'discover' && <Discover trip={trip} fresh={fresh} added={new Set(trip.activities.map(a => a.title.toLowerCase()))} onAdd={init => setActForm({ init })} />}

          {mode === 'map' && (
            <div>
              <MapView acts={numbered} center={trip.geo} />
              <ol className="mt-4 grid min-w-0 gap-2 sm:grid-cols-[repeat(2,minmax(0,1fr))]">
                {numbered.map(a => (
                  <li key={a.id} className="flex min-w-0 items-center gap-3 rounded-lg bg-card px-3 py-2 text-sm ring-1 ring-line">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white" style={{ background: CATS[catOf(a)].color }}>{a.n}</span>
                    <span className="min-w-0 flex-1 truncate">{a.title} <span className="text-ink/50">· {a.location}</span></span>
                    {a.lat == null && !readOnly && <button className="text-xs font-semibold text-pine" onClick={async () => notify((await locate(a)) ? 'Pinned' : 'Location not found')}>Pin</button>}
                  </li>
                ))}
              </ol>
            </div>
          )}
        </div>

        <aside className="h-fit space-y-6 lg:sticky lg:top-24 print:mt-8">
          <div className="rounded-2xl bg-card p-6 ring-1 ring-line break-inside-avoid">
            <h3 className="font-display text-xl font-semibold">Budget</h3>
            <div className="mt-4"><BudgetOverview trip={trip} /></div>
            <button className="no-print btn btn-ghost mt-5 w-full ring-1 ring-line" onClick={() => setBudgetOpen(true)}>View full breakdown</button>
            {!readOnly && <p className="mt-3 text-xs text-ink/50">Log actual spending on each activity, or on misc items in the breakdown.</p>}
          </div>
          <div className="rounded-2xl bg-card p-6 ring-1 ring-line break-inside-avoid">
            <div className="flex items-baseline justify-between"><h3 className="font-display text-xl font-semibold">Packing list</h3><span className="text-xs text-ink/50">{list.filter(c => c.done).length}/{list.length} packed</span></div>
            <ul className="mt-4 space-y-1">
              {list.map(c => (
                <li key={c.id} className="group flex items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-sand">
                  <input type="checkbox" disabled={readOnly} className="h-4 w-4 accent-[#17675b]" checked={c.done} onChange={() => setList(list.map(x => (x.id === c.id ? { ...x, done: !x.done } : x)))} />
                  <span className={`flex-1 text-sm ${c.done ? 'text-ink/40 line-through' : ''}`}>{c.text}</span>
                  {!readOnly && <button className="no-print text-xs text-clay opacity-0 group-hover:opacity-100" aria-label="Remove" onClick={() => setList(list.filter(x => x.id !== c.id))}>✕</button>}
                </li>
              ))}
              {list.length === 0 && <li className="text-sm text-ink/50">No items yet.</li>}
            </ul>
            {!readOnly && (
              <form className="no-print mt-3 flex gap-2" onSubmit={e => { e.preventDefault(); if (item.trim()) { setList([...list, { id: uid(), text: item.trim().slice(0, 120), done: false }]); setItem('') } }}>
                <input className="input" placeholder="Add an item" value={item} onChange={e => setItem(e.target.value)} />
                <button className="btn btn-primary px-3">Add</button>
              </form>
            )}
          </div>
        </aside>
      </div>

      {editTrip && <TripForm trip={trip} onClose={() => setEditTrip(false)} onSave={async v => {
        const updatedTrip = { ...tripRef.current, ...v, geo: v.destination === tripRef.current.destination ? tripRef.current.geo : undefined }
        const saved = await onUpdate(updatedTrip)
        if (saved === false) return false
        setEditTrip(false)
        setTripUpdated(updatedTrip)
        return true
      }} />}
      {tripUpdated && <Modal title="Trip updated" onClose={() => setTripUpdated(null)} animated>
        <div className="text-center">
          <span className="trip-confirm-check mx-auto grid h-14 w-14 place-items-center rounded-full bg-pine/10 text-pine" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className="trip-confirm-checkmark h-7 w-7"><path d="m5 12 4 4L19 6" /></svg>
          </span>
          <p className="trip-confirm-title mt-4 font-display text-xl font-semibold">{tripUpdated.name}</p>
          <p className="trip-confirm-description mt-1 text-sm text-ink/60">{tripUpdated.groupTrip ? `Group trip · ${tripUpdated.travelers?.length ?? 0} travelers` : 'Solo trip'} changes are saved.</p>
          <button type="button" className="trip-confirm-button btn btn-primary mt-6 min-w-28" onClick={() => setTripUpdated(null)}>Done</button>
        </div>
      </Modal>}
      {actForm && <ActivityForm trip={trip} act={actForm.act} initial={actForm.init} onClose={() => setActForm(null)} onSave={a => {
        const prev = actForm.act
        const moved = prev && prev.location !== a.location
        const next = moved ? { ...a, lat: undefined, lon: undefined } : a
        onUpdate({ ...trip, activities: prev ? trip.activities.map(x => (x.id === a.id ? next : x)) : [...trip.activities, next] })
        setActForm(null); notify(prev ? 'Activity updated' : 'Activity added')
      }} />}
      {confirm && <Confirm
        text={confirm.kind === 'trip' ? `"${trip.name}" and all ${trip.activities.length} activities will be permanently deleted.` : 'This activity will be removed from your itinerary.'}
        onNo={() => setConfirm(null)}
        onYes={() => {
          if (confirm.kind === 'trip') onDelete()
          else {
            const gone = trip.activities.find(a => a.id === confirm.id)
            delPhotos((gone?.memories ?? []).filter(m => m.kind === 'photo').map(m => m.id))
            onUpdate({ ...trip, activities: trip.activities.filter(a => a.id !== confirm.id) }); notify('Activity deleted')
          }
          setConfirm(null)
        }} />}
      {share && (
        <Modal title="Share itinerary" onClose={() => setShare('')}>
          <p className="mb-4 text-sm text-ink/70">Anyone with this link can view a read-only copy of this trip, including journal and activity photos. This link expires {shareExpires || 'in 30 days'}; revoking links disables every active share link for this trip.</p>
          <div className="flex gap-2">
            <input className="input" readOnly value={share} onFocus={e => e.target.select()} />
            <button className="btn btn-primary" onClick={() => navigator.clipboard?.writeText(share).then(() => notify('Link copied'), () => notify('Copy failed — select and copy manually'))}>Copy</button>
          </div>
          <div className="mt-4 flex justify-between gap-3">
            <button className="btn btn-ghost ring-1 ring-line" onClick={() => void createShare()} disabled={shareBusy}>Create another link</button>
            <button className="btn btn-danger" onClick={async () => {
              try { await api.revokeShares(trip.id); setShare(''); notify('All share links revoked') }
              catch (error) { notify(error instanceof Error ? `Could not revoke links: ${error.message}` : 'Could not revoke links') }
            }}>Revoke all links</button>
          </div>
        </Modal>
      )}
      {journal && (journal === 'trip' || openAct) && (
        <MemoriesModal
          key={journal}
          readOnly={readOnly}
          title={openAct ? openAct.title : trip.name}
          subtitle={openAct ? `${fmt(openAct.date, { weekday: 'long', month: 'long', day: 'numeric' })} · ${fmtTime(openAct.time)} · ${openAct.location}` : `${trip.destination} · whole-trip journal`}
          cover={openAct ? (openAct.image ? <img src={assetUrl(openAct.image)} alt="" className="h-56 w-full object-cover" /> : openAct.lat != null ? <MapSnap lat={openAct.lat} lon={openAct.lon!} height={224} /> : <div className="h-56 bg-[repeating-linear-gradient(45deg,#f1ece0_0_10px,#ebe4d4_10px_20px)]" />)
            : trip.geo ? <MapSnap lat={trip.geo.lat} lon={trip.geo.lon} zoom={11} height={224} /> : <div className="h-56 bg-moss" />}
          memories={(openAct ? openAct.memories : trip.memories) ?? []}
          onChange={async (change, photo) => {
            const current = tripRef.current
            if (openAct && !current.activities.some(activity => activity.id === openAct.id)) return false
            const updated = openAct
              ? { ...current, activities: current.activities.map(activity => activity.id === openAct.id
                  ? { ...activity, memories: change(activity.memories ?? []) } : activity) }
              : { ...current, memories: change(current.memories ?? []) }
            return (await onUpdate(updated, photo && { kind: 'memory', itemId: photo.memoryId, file: photo.file })) !== false
          }}
          onDownload={() => downloadMemories(trip, openAct?.id)}
          onClose={() => setJournal(null)}
          notify={notify}
        />
      )}
      {pendingActivityPhoto && <Confirm
        title="Upload activity photo?"
        text={`Upload a photo for “${pendingActivityPhoto.title}”? It will replace the current activity photo.`}
        confirmLabel="Upload photo"
        confirmClassName="btn btn-primary"
        onNo={() => setPendingActivityPhoto(null)}
        onYes={() => { void confirmActivityPhoto() }}
      />}
      {pendingCoverSave && <Confirm
        title="Save trip cover photo?"
        text="Confirm to save this trip cover change. The photo will be uploaded to your trip."
        confirmLabel="Save cover"
        confirmClassName="btn btn-primary"
        onNo={() => setPendingCoverSave(null)}
        onYes={() => { void saveCover(pendingCoverSave) }}
      />}
      {coverOpen && <CoverPicker trip={trip} onClose={() => setCoverOpen(false)} onSave={p => {
        if (p.cover !== tripRef.current.cover) setPendingCoverSave(p)
        else void saveCover(p)
      }} />}
      {budgetOpen && <BudgetModal trip={trip} readOnly={readOnly} onUpdate={onUpdate} onClose={() => setBudgetOpen(false)} />}
      {dup && <DuplicateForm trip={trip} onClose={() => setDup(false)} onSave={t => { setDup(false); onDuplicate(t) }} />}
    </div>
  )
}
