import { useEffect, useState } from 'react'
import { assetUrl, fetchAsset, resizeImage } from '../../services'
import { defaultTripCover, Modal, THEMES, type Trip } from '../../shared'
import { getPhoto } from '../memories'

/* Choose a trip cover: upload, reuse a postcard/journal photo, or pick a theme color */
export default function CoverPicker({ trip, onSave, onClose }: { trip: Trip; onSave: (p: Pick<Trip, 'cover' | 'color'>) => void | Promise<void>; onClose: () => void }) {
  const [cover, setCover] = useState(trip.cover)
  const [color, setColor] = useState(trip.color ?? THEMES[0])
  const [pool, setPool] = useState<{ key: string; src: string; from: string }[]>([])
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const urls: string[] = []
    const items = trip.activities.filter(a => a.image).map(a => ({ key: a.id, src: assetUrl(a.image!), from: a.title }))
    ;(async () => {
      const mems = [...(trip.memories ?? []).map(m => ({ m, from: 'Trip journal' })), ...trip.activities.flatMap(a => (a.memories ?? []).map(m => ({ m, from: a.title })))].filter(x => x.m.kind === 'photo').slice(0, 30)
      for (const { m, from } of mems) {
        const b = await getPhoto(m.id, m.photoUrl).catch(() => undefined)
        if (b) { const u = URL.createObjectURL(b); urls.push(u); items.push({ key: m.id, src: u, from }) }
      }
      setPool([...items])
    })()
    return () => urls.forEach(URL.revokeObjectURL)
  }, [trip])

  // Blob URLs are temporary, so re-encode the chosen photo as a compact data URL
  const pick = async (src: string) => {
    if (src.startsWith('data:')) return setCover(src)
    setBusy(true)
    setError('')
    try {
      const response = await fetchAsset(src)
      if (!response.ok) throw new Error(`Photo request failed (${response.status})`)
      setCover(await resizeImage(new File([await response.blob()], 'c.jpg'), 1200))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not prepare the selected photo.')
    } finally {
      setBusy(false)
    }
  }

  const save = async () => {
    if (busy || saving) return
    setSaving(true)
    setError('')
    try {
      await onSave({ cover, color })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save the trip cover.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal title="Trip cover" onClose={() => { if (!busy && !saving) onClose() }}>
      <div aria-busy={busy || saving} className="topo relative mb-5 h-36 overflow-hidden rounded-xl" style={{ backgroundColor: color }}>
        <img src={assetUrl(cover ?? defaultTripCover(color, trip.destination))} alt="" className="absolute inset-0 h-full w-full object-cover opacity-90" />
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/50 to-transparent p-3">
          <div className="font-display text-lg font-semibold text-white">{trip.name}</div>
          {trip.tagline && <div className="font-hand text-xl leading-none text-white/90">{trip.tagline}</div>}
        </div>
        {(busy || saving) && (
          <div role="status" aria-live="polite" className="absolute inset-0 flex items-center justify-center gap-2 bg-black/45 text-sm font-medium text-white">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-r-transparent" aria-hidden="true" />
            {saving ? 'Saving cover…' : 'Preparing photo…'}
          </div>
        )}
      </div>

      <div className="mb-5 flex flex-wrap gap-2">
        <label className={`btn btn-primary cursor-pointer ${(busy || saving) ? 'pointer-events-none opacity-60' : ''}`}>Upload photo<input type="file" accept="image/*" disabled={busy || saving} className="hidden" onChange={async e => {
          const file = e.target.files?.[0]
          e.currentTarget.value = ''
          if (!file) return
          setBusy(true)
          setError('')
          try { setCover(await resizeImage(file, 1200)) }
          catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not prepare the cover photo.') }
          finally { setBusy(false) }
        }} /></label>
        {cover && <button className="btn btn-danger ring-1 ring-line" disabled={busy || saving} onClick={() => setCover(undefined)}>Remove photo</button>}
      </div>
      {error && <p role="alert" className="mb-4 text-sm text-clay">{error}</p>}

      <div className="mb-2 text-[13px] font-medium text-ink/80">From this trip</div>
      {pool.length ? (
        <div className="mb-5 grid max-h-52 grid-cols-4 gap-2 overflow-auto">
          {pool.map(p => (
            <button key={p.key} title={p.from} disabled={busy || saving} onClick={() => pick(p.src)} className="group relative aspect-square overflow-hidden rounded-lg ring-1 ring-line hover:ring-2 hover:ring-pine disabled:opacity-60">
              <img src={p.src} alt={p.from} className="h-full w-full object-cover" />
              <span className="absolute inset-x-0 bottom-0 truncate bg-black/50 px-1 text-[10px] text-white opacity-0 group-hover:opacity-100">{p.from}</span>
            </button>
          ))}
        </div>
      ) : <p className="mb-5 rounded-lg bg-moss/60 p-3 text-sm text-ink/60">No trip photos yet. Photos you attach to Tripboard postcards or add to the journal will show up here.</p>}

      <div className="mb-2 text-[13px] font-medium text-ink/80">Theme colour</div>
      <div className="mb-6 flex flex-wrap gap-1.5">{THEMES.map(c => <button key={c} aria-label={`Theme ${c}`} disabled={busy || saving} onClick={() => setColor(c)} className={`h-8 w-8 rounded-full ring-offset-2 ring-offset-sand disabled:opacity-60 ${color === c ? 'ring-2 ring-ink' : ''}`} style={{ background: c }} />)}</div>

      <div className="flex justify-end gap-2"><button className="btn btn-ghost" disabled={busy || saving} onClick={onClose}>Cancel</button><button className="btn btn-primary inline-flex items-center gap-2" disabled={busy || saving} onClick={() => { void save() }}>
        {saving && <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-r-transparent" aria-hidden="true" />}
        {saving ? 'Saving…' : 'Save cover'}
      </button></div>
    </Modal>
  )
}
