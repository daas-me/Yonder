import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { AccountPage, type AccountTab } from '../features/account'
import { AuthPage } from '../features/auth'
import { ImportModal } from '../features/import'
import { TripView } from '../features/itinerary'
import { delPhotos, photoIds } from '../features/memories'
import { NotificationBell } from '../features/notifications'
import { TripForm, TripList } from '../features/trips'
import { api, ApiError, assetUrl, fetchCurrencyQuote, readShareToken, type CurrencyQuote, type TripPhotoAttachment } from '../services'
import { Confirm, DEFAULT_PREFS, display, load, Logo, Notice, notificationsFor, prefsOf, Toast, type CurrencyCode, type Note, type Prefs, type ThemePref, type Trip, uid, type User } from '../shared'

/* ---------------- App ---------------- */
type AppView = { page: 'landing' | 'trips' | 'login' | 'register' } | { page: 'trip'; id: string; fresh?: boolean } | { page: 'account'; tab?: AccountTab } | { page: 'password-reset'; token: string }

function initialTheme(): ThemePref {
  const saved = load<unknown>('yonder.theme', null)
  if (saved === 'light' || saved === 'dark' || saved === 'system') return saved
  if (localStorage.getItem('yonder.dark') != null) return load<boolean>('yonder.dark', false) ? 'dark' : 'light'
  return 'system'
}

function initialView(): AppView {
  const path = location.pathname.replace(/\/+$/, '') || '/'
  if (path === '/') return { page: 'landing' }
  if (path === '/login') return { page: 'login' }
  if (path === '/register') return { page: 'register' }
  if (path === '/reset-password') {
    return { page: 'password-reset', token: new URLSearchParams(location.search).get('token') ?? '' }
  }
  if (path === '/account') {
    const tab = new URLSearchParams(location.search).get('tab')
    if (tab === 'profile' || tab === 'defaults' || tab === 'notifications' || tab === 'display' || tab === 'security') {
      return { page: 'account', tab }
    }
    return { page: 'account' }
  }
  const tripMatch = path.match(/^\/trips\/([^/]+)$/)
  if (tripMatch) {
    try {
      return { page: 'trip', id: decodeURIComponent(tripMatch[1]) }
    } catch {
      return { page: 'trips' }
    }
  }
  if (path === '/home') return { page: 'trips' }

  try {
    const saved = sessionStorage.getItem('yonder.view')
    if (saved) {
      const view = JSON.parse(saved) as AppView
      if (view.page === 'trip' && typeof view.id === 'string') return { page: 'trip', id: view.id }
      if (view.page === 'account') return view
    }
  } catch {
    // Ignore unavailable or malformed session state and start at the trip list.
  }
  return { page: 'trips' }
}

function viewPath(view: AppView) {
  if (view.page === 'landing') return '/'
  if (view.page === 'login' || view.page === 'register') return `/${view.page}`
  if (view.page === 'password-reset') {
    return view.token ? `/reset-password?token=${encodeURIComponent(view.token)}` : '/reset-password'
  }
  if (view.page === 'account') return view.tab ? `/account?tab=${encodeURIComponent(view.tab)}` : '/account'
  if (view.page === 'trip') return `/trips/${encodeURIComponent(view.id)}`
  return '/home'
}

function UserAvatar({ user, className = 'h-10 w-10' }: { user: User; className?: string }) {
  return (
    <span className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-semibold text-white ring-1 ring-ink/5 ${className}`} style={{ backgroundColor: user.avatarColor ?? '#ec6a3c' }} aria-hidden="true">
      {user.photoUrl
        ? <img src={assetUrl(user.photoUrl)} alt="" className="h-full w-full object-cover" />
        : user.name.trim().split(/\s+/).filter(Boolean).map(part => part[0]).slice(0, 2).join('').toUpperCase() || user.email[0]?.toUpperCase() || '?'}
    </span>
  )
}

export default function App() {
  const [user, setUser] = useState<User | null>(null)
  const [trips, setTrips] = useState<Trip[]>([])
  const [view, setView] = useState<AppView>(initialView)
  const sessionEpoch = useRef(0)
  const tripListRequest = useRef(0)
  const [tripLoad, setTripLoad] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [checkingSession, setCheckingSession] = useState(() =>
    view.page !== 'login' && view.page !== 'register' && view.page !== 'password-reset' && !readShareToken())
  const pendingProtectedView = useRef<AppView | null>(null)
  const navigate = (next: AppView) => {
    const path = viewPath(next)
    if (`${location.pathname}${location.search}` !== path) {
      const switchingAuthMode = (view.page === 'login' || view.page === 'register')
        && (next.page === 'login' || next.page === 'register')
      const completingPasswordReset = view.page === 'password-reset' && next.page === 'login'
      history[switchingAuthMode || completingPasswordReset ? 'replaceState' : 'pushState'](null, '', path)
    }
    setView(next)
  }
  useEffect(() => {
    const onPopState = () => setView(initialView())
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])
  useEffect(() => {
    const path = viewPath(view)
    if (`${location.pathname}${location.search}` !== path) history.replaceState(null, '', path)
    try {
      if (view.page === 'password-reset') sessionStorage.removeItem('yonder.view')
      else sessionStorage.setItem('yonder.view', JSON.stringify(view))
    } catch {
      // Navigation still works for the current page if session storage is unavailable.
    }
  }, [view])
  const [newTrip, setNewTrip] = useState(false)
  const [importing, setImporting] = useState(false)
  const [shared, setShared] = useState<Trip | null>(null)
  const [shareLoading, setShareLoading] = useState(false)
  const [shareError, setShareError] = useState('')
  const [theme, setTheme] = useState<ThemePref>(initialTheme)
  const [systemDark, setSystemDark] = useState(() => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false)
  const dark = theme === 'system' ? systemDark : theme === 'dark'
  const setDark = (value: boolean) => setTheme(value ? 'dark' : 'light')
  useEffect(() => {
    const media = window.matchMedia?.('(prefers-color-scheme: dark)')
    if (!media) return
    const update = (event: MediaQueryListEvent) => setSystemDark(event.matches)
    setSystemDark(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
    localStorage.setItem('yonder.theme', JSON.stringify(theme))
  }, [dark, theme])
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS)
  const prefsRef = useRef<Prefs>(DEFAULT_PREFS)
  const [currencyQuote, setCurrencyQuote] = useState<CurrencyQuote | null>({ currency: 'PHP', rate: 1, date: new Date().toISOString().slice(0, 10) })
  const [currencyError, setCurrencyError] = useState('')
  useEffect(() => {
    const saved = user ? prefsOf(load<Partial<Prefs> | null>(`yonder.prefs.${user.id}`, null)) : DEFAULT_PREFS
    prefsRef.current = saved
    setPrefs(saved)
  }, [user?.id])
  useEffect(() => {
    let active = true
    if (prefs.currency === 'PHP') {
      setCurrencyQuote({ currency: 'PHP', rate: 1, date: new Date().toISOString().slice(0, 10) })
      setCurrencyError('')
    } else {
      setCurrencyError('')
      void fetchCurrencyQuote(prefs.currency)
        .then(quote => { if (active) setCurrencyQuote(quote) })
        .catch(error => { if (active) setCurrencyError(`${error instanceof Error ? error.message : 'Exchange rates are temporarily unavailable.'} Amounts remain displayed in PHP until a rate is available.`) })
    }
    return () => { active = false }
  }, [prefs.currency])
  const ensureCurrencyRate = async (currency: CurrencyCode) => {
    const quote = await fetchCurrencyQuote(currency)
    setCurrencyQuote(quote)
    setCurrencyError('')
  }
  const savePrefs = (patch: Partial<Prefs>) => {
    const next = prefsOf({
      ...prefsRef.current,
      ...patch,
      splitRules: patch.splitRules ?? prefsRef.current.splitRules,
      notify: patch.notify ?? prefsRef.current.notify,
    })
    prefsRef.current = next
    setPrefs(next)
    if (user) localStorage.setItem(`yonder.prefs.${user.id}`, JSON.stringify(next))
  }
  const packingList = () => prefsRef.current.packing.map(text => ({ id: uid(), text, done: false }))
  display.clock24 = prefs.clock === '24'
  display.fahrenheit = prefs.temp === 'f'
  display.currency = currencyQuote?.currency === prefs.currency ? prefs.currency : 'PHP'
  display.currencyRate = currencyQuote?.currency === prefs.currency ? currencyQuote.rate : 1
  const mine = user ? trips.filter(trip => trip.ownerId === user.id) : []
  const allNotes = user ? notificationsFor(mine, prefs.notify) : []
  const [dismissedState, setDismissedState] = useState<{ userId: string; ids: string[] }>({ userId: '', ids: [] })
  useEffect(() => {
    setDismissedState(user ? { userId: user.id, ids: load<string[]>(`yonder.dismissed.${user.id}`, []) } : { userId: '', ids: [] })
  }, [user?.id])
  const dismissed = user && dismissedState.userId === user.id ? dismissedState.ids : []
  const notes = allNotes.filter(note => !dismissed.includes(note.id))
  const dismissNotes = (ids: string[]) => {
    if (!user) return
    const active = new Set(allNotes.map(note => note.id))
    const next = [...new Set([...dismissed, ...ids])].filter(id => active.has(id))
    setDismissedState({ userId: user.id, ids: next })
    localStorage.setItem(`yonder.dismissed.${user.id}`, JSON.stringify(next))
  }
  const noteSignature = notes.map(note => note.id).join('|')
  useEffect(() => {
    if (!user || !prefs.notify.browser || typeof Notification === 'undefined' || Notification.permission !== 'granted') return
    const key = `yonder.notified.${user.id}`
    const shown = new Set(load<string[]>(key, []))
    for (const note of notes) {
      if (shown.has(note.id)) continue
      const popup = new Notification(note.title, { body: note.body, tag: note.id, icon: '/favicon.ico' })
      popup.onclick = () => { window.focus(); navigate({ page: 'trip', id: note.tripId }); popup.close() }
      shown.add(note.id)
    }
    localStorage.setItem(key, JSON.stringify([...shown].slice(-200)))
  }, [noteSignature, prefs.notify.browser, user?.id])
  useEffect(() => {
    let active = true
    let requestId = 0
    const loadShared = () => {
      const currentRequest = ++requestId
      const token = readShareToken()
      setShared(null)
      setShareError('')
      setShareLoading(Boolean(token))
      if (token) {
        api.sharedTrip(token)
          .then(trip => { if (active && currentRequest === requestId) setShared(trip) })
          .catch(error => { if (active && currentRequest === requestId) setShareError(error instanceof Error ? error.message : 'This share link is unavailable') })
          .finally(() => { if (active && currentRequest === requestId) setShareLoading(false) })
      }
    }
    loadShared()
    window.addEventListener('hashchange', loadShared)
    return () => { active = false; window.removeEventListener('hashchange', loadShared) }
  }, [])
  const [notice, setNotice] = useState<{ id: number; text: string; kind: 'toast' | 'major' } | null>(null)
  const noticeId = useRef(0)
  const notify = useCallback((text: string, kind: 'toast' | 'major' = 'toast') => {
    setNotice({ id: ++noticeId.current, text, kind })
  }, [])
  const dismissNotice = useCallback(() => setNotice(null), [])
  const [menu, setMenu] = useState(false)
  const [confirmSignOut, setConfirmSignOut] = useState(false)
  const [side, setSide] = useState<'full' | 'rail' | 'hidden'>(() => load('yonder.sidebar', 'full'))
  useEffect(() => localStorage.setItem('yonder.sidebar', JSON.stringify(side)), [side])

  const loadTrips = async () => {
    const session = sessionEpoch.current
    const request = ++tripListRequest.current
    const isCurrent = () => session === sessionEpoch.current && request === tripListRequest.current
    setTripLoad('loading')
    try {
      const fetched = await api.listTrips()
      if (!isCurrent()) return
      setTrips(current => {
        // A trip can be created from the sidebar while the initial request is pending.
        const localIds = new Set(current.map(trip => trip.id))
        return [...fetched.filter(trip => !localIds.has(trip.id)), ...current]
      })
      setTripLoad('ready')
    } catch {
      if (isCurrent()) setTripLoad('failed')
    }
  }
  const openSession = (account: User, destination: AppView) => {
    setTrips([])
    setUser({ ...account, avatarColor: load<string>(`yonder.avatarColor.${account.id}`, '#ec6a3c') })
    pendingProtectedView.current = null
    navigate(destination)
    void loadTrips()
  }
  useEffect(() => {
    if (!checkingSession) return
    const session = sessionEpoch.current
    let active = true
    api.currentUser()
      .then(account => {
        if (!active || session !== sessionEpoch.current) return
        const destination: AppView = view.page === 'trip' || view.page === 'account' ? view : { page: 'trips' }
        openSession(account, destination)
      })
      .catch(() => {
        // Anonymous visitors can continue through interactive sign-in.
      })
      .finally(() => { if (active && session === sessionEpoch.current) setCheckingSession(false) })
    return () => { active = false }
  }, [])
  useEffect(() => {
    if (checkingSession || user || readShareToken() || view.page === 'landing' || view.page === 'login' || view.page === 'register' || view.page === 'password-reset') return
    pendingProtectedView.current = view
    history.replaceState(null, '', '/login')
    setView({ page: 'login' })
  }, [checkingSession, user, view])
  const signIn = async (email: string, password: string) => {
    const session = ++sessionEpoch.current
    setCheckingSession(false)
    const signedInUser = await api.login(email, password)
    if (session === sessionEpoch.current) openSession(signedInUser, pendingProtectedView.current ?? { page: 'trips' })
  }
  const register = async (name: string, email: string, password: string) => {
    await api.register(name, email, password)
    await signIn(email, password)
  }
  const tripsRef = useRef(trips)
  tripsRef.current = trips
  const saveQueues = useRef(new Map<string, { confirmed: Trip; tail: Promise<Trip> }>())
  const persistTrip = async (trip: Trip, photo?: TripPhotoAttachment) => {
    const epoch = sessionEpoch.current
    const key = `${epoch}:${trip.id}`
    const current = tripsRef.current.find(item => item.id === trip.id)
    if (!current || trip.revision == null || trip.revision !== current.revision) {
      notify('This trip has changed. Review the latest version and try your edit again.')
      return false
    }
    const publish = (value: Trip) => flushSync(() => {
      setTrips(items => items.map(item => item.id === value.id ? value : item))
    })
    const queue = saveQueues.current.get(key) ?? { confirmed: current, tail: Promise.resolve(current) }
    const coverData = trip.cover?.startsWith('data:') ? trip.cover : undefined
    const draft = coverData ? { ...trip, cover: `/api/trips/${trip.id}/photos/cover` } : trip
    // Later snapshots depend on every preceding save succeeding. A rejected write
    // cancels the dependent writes instead of replaying them over a newer trip.
    const pending = queue.tail.then(async () => {
      if (sessionEpoch.current !== epoch) throw new Error('Your session changed.')
      const attachment = coverData ? { kind: 'cover' as const, file: await (await fetch(coverData)).blob() } : photo
      const saved = await api.updateTrip(draft, attachment)
      queue.confirmed = saved
      return saved
    })
    queue.tail = pending
    saveQueues.current.set(key, queue)
    publish({ ...draft, revision: trip.revision + 1 })
    try {
      const saved = await pending
      if (sessionEpoch.current !== epoch) return false
      if (queue.tail === pending) publish(saved)
      return true
    } catch (error) {
      if (sessionEpoch.current !== epoch || queue.tail !== pending) return false
      let latest = queue.confirmed
      let message = error instanceof Error ? error.message : 'Could not save trip.'
      let deleted = false
      try {
        latest = await api.getTrip(trip.id)
      } catch (reloadError) {
        deleted = reloadError instanceof ApiError && reloadError.status === 404
        if (!deleted) message += ' The latest version could not be loaded. Refresh before retrying.'
      }
      if (sessionEpoch.current === epoch && queue.tail === pending) {
        if (deleted) flushSync(() => setTrips(items => items.filter(item => item.id !== trip.id)))
        else publish(latest)
        notify(message)
      }
      return false
    } finally {
      if (queue.tail === pending) saveQueues.current.delete(key)
    }
  }
  const createTrip = async (trip: Trip) => {
    const epoch = sessionEpoch.current
    const coverData = trip.cover?.startsWith('data:') ? trip.cover : undefined
    const attachment = coverData ? { kind: 'cover' as const, file: await (await fetch(coverData)).blob() } : undefined
    const saved = await api.createTrip({ ...trip, revision: undefined, cover: coverData ? undefined : trip.cover }, attachment)
    if (sessionEpoch.current !== epoch) throw new Error('Your session changed.')
    setTrips(items => [...items.filter(item => item.id !== saved.id), saved])
    return saved
  }
  const signOut = async () => {
    try {
      await api.logout()
      ++sessionEpoch.current
      pendingProtectedView.current = null
      setUser(null); setTrips([]); setMenu(false); setConfirmSignOut(false)
      navigate({ page: 'login' })
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not sign out')
    }
  }
  const themeBtn = (
    <button onClick={() => setDark(!dark)} aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'} className="no-print flex h-9 w-9 items-center justify-center rounded opacity-80 hover:bg-current/10 hover:opacity-100">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">{dark ? <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></> : <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />}</svg>
    </button>
  )
  const bell = (up: boolean) => <NotificationBell
    notes={notes}
    up={up}
    onOpenTrip={id => navigate({ page: 'trip', id })}
    onDismiss={note => dismissNotes([note.id])}
    onDismissAll={() => dismissNotes(notes.map((note: Note) => note.id))}
    onSettings={() => navigate({ page: 'account', tab: 'notifications' })}
  />
  const noticeEl = notice && (notice.kind === 'major'
    ? <Notice key={notice.id} text={notice.text} onClose={dismissNotice} />
    : <Toast key={notice.id} text={notice.text} onClose={dismissNotice} />)
  const exitShare = () => {
    history.replaceState(null, '', '/home')
    setShared(null)
    setShareError('')
    setShareLoading(false)
    navigate({ page: 'trips' })
  }
  if (shareLoading) return <div className="flex min-h-screen items-center justify-center text-sm text-ink/60">Opening shared itinerary…</div>
  if (shareError) return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center">
      <Logo />
      <p className="max-w-md text-sm text-ink/70">{shareError}. Share links are revocable and expire after 30 days.</p>
      <button className="btn btn-primary" onClick={exitShare}>Continue to Yonder</button>
    </div>
  )
  if (shared) return (
    <div className="min-h-screen">
      <header className="no-print sticky top-0 z-40 border-b border-line bg-card text-ink dark:bg-ink dark:text-sand">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-3">
          <Logo />
          <div className="flex items-center gap-2">{themeBtn}
            {user && <button className="btn btn-ghost ring-1 ring-line" onClick={() => {
              const copy: Trip = {
                ...shared,
                id: uid(),
                ownerId: user.id,
                memories: undefined,
                checklist: shared.checklist?.map(item => ({ ...item, id: uid() })),
                extras: shared.extras?.map(item => ({ ...item, id: uid() })),
                activities: shared.activities.map(activity => ({ ...activity, id: uid(), image: undefined, memories: undefined })),
              }
              void createTrip(copy)
                .then(t => { exitShare(); navigate({ page: 'trip', id: t.id }); notify('Saved to your trips', 'major') })
                .catch(error => notify(error instanceof Error ? error.message : 'Could not save trip'))
            }}>Save to my trips</button>}
            <button className="btn btn-primary" onClick={exitShare}>{user ? 'Back to Yonder' : 'Plan your own'}</button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-5 py-10"><TripView trip={shared} readOnly onBack={exitShare} onUpdate={() => {}} onDelete={() => {}} onDuplicate={() => {}} notify={notify} /></main>
      {noticeEl}
    </div>
  )
  if (!user && checkingSession && (view.page === 'trip' || view.page === 'trips' || view.page === 'account')) {
    return <main role="status" className="flex min-h-screen items-center justify-center text-sm text-ink/60">Opening Yonder…</main>
  }
  if (!user) return <div className="relative"><div className="absolute right-4 top-4 z-10">{themeBtn}</div><AuthPage
    initialMode={view.page === 'landing' ? 'landing' : view.page === 'register' ? 'register' : view.page === 'password-reset' ? 'reset-password' : 'login'}
    resetToken={view.page === 'password-reset' ? view.token : undefined}
    onModeChange={mode => navigate({ page: mode })}
    onPasswordResetComplete={() => {
      notify('Password updated. Sign in with your new password.', 'major')
      navigate({ page: 'login' })
    }}
    onLogin={signIn}
    onRegister={register}
  />{noticeEl}</div>

  const current = view.page === 'trip' ? mine.find(t => t.id === view.id) : undefined
  const updateTrip = persistTrip

  const today = new Date().toISOString().slice(0, 10)
  const hasUpcomingTrips = mine.some(trip => trip.end >= today)
  const navItems: { key: 'trips' | 'new' | 'import' | 'account'; label: string; active: boolean; on: () => void }[] = [
    { key: 'trips', label: 'My trips', active: view.page !== 'account', on: () => navigate({ page: 'trips' }) },
    { key: 'new', label: 'New trip', active: false, on: () => setNewTrip(true) },
    { key: 'import', label: 'Import', active: false, on: () => setImporting(true) },
    { key: 'account', label: 'Account', active: view.page === 'account', on: () => navigate({ page: 'account' }) },
  ]
  const Icon = ({ d, className = '' }: { d: string; className?: string }) => <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className}><path d={d} /></svg>
  const NavIcon = ({ name, className = '' }: { name: typeof navItems[number]['key']; className?: string }) => (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className}>
      {name === 'trips' && <><rect x="3.5" y="7" width="17" height="13" rx="2.5" /><path d="M8 7V5.5A1.5 1.5 0 0 1 9.5 4h5A1.5 1.5 0 0 1 16 5.5V7M3.5 12h17M12 11v2" /></>}
      {name === 'new' && <><path d="m21 3-6.5 18-3.5-8-8-3.5L21 3Z" /><path d="M11 13 21 3" /></>}
      {name === 'import' && <><path d="M5 4h14v5a2 2 0 0 0 0 4v5H5v-5a2 2 0 0 0 0-4V4Z" /><path d="M12 7v7m-2.5-2.5L12 14l2.5-2.5" /></>}
      {name === 'account' && <><circle cx="12" cy="8" r="3.5" /><path d="M5 20a7 7 0 0 1 14 0" /><path d="M18.5 4.5v4m-2-2h4" /></>}
    </svg>
  )
  const openAccount = () => { navigate({ page: 'account' }); setMenu(false) }
  const navButtonClass = (active: boolean, compact: boolean) =>
    `group relative flex w-full items-center gap-3 rounded-2xl py-2.5 text-sm transition-all duration-200 ${compact ? 'justify-center px-0' : 'px-3'} ${active ? 'bg-pine/[.08] font-semibold text-ink shadow-sm ring-1 ring-pine/10' : 'text-ink/65 hover:bg-ink/[.035] hover:text-ink'}`

  return (
    <div className={`min-h-screen transition-[padding] duration-200 ${side === 'full' ? 'lg:pl-60' : side === 'rail' ? 'lg:pl-16' : 'lg:pl-0'}`}>
      {/* Sidebar (desktop): full / icon rail / hidden */}
      {side !== 'hidden' && (
        <aside className={`no-print fixed inset-y-0 left-0 z-40 hidden flex-col border-r border-line bg-card/90 shadow-[8px_0_32px_-24px_rgba(22,32,29,.35)] backdrop-blur-xl transition-[width] duration-200 lg:flex ${side === 'rail' ? 'w-[4.5rem]' : 'w-64'}`}>
          <div className={`flex min-h-16 items-center border-b border-line py-4 ${side === 'rail' ? 'justify-center px-2' : 'justify-between px-4'}`}>
            <button onClick={() => navigate({ page: 'trips' })} title="Yonder"><Logo compact={side === 'rail'} /></button>
            {side === 'full' && (
              <div className="flex">
                <button title="Collapse sidebar" aria-label="Collapse sidebar" onClick={() => setSide('rail')} className="rounded-md p-1.5 text-ink/50 hover:bg-ink/5 hover:text-ink"><Icon d="M15 6l-6 6 6 6" /></button>
                <button title="Hide sidebar" aria-label="Hide sidebar" onClick={() => setSide('hidden')} className="rounded-md p-1.5 text-ink/50 hover:bg-ink/5 hover:text-ink"><Icon d="M6 6l12 12M18 6L6 18" /></button>
              </div>
            )}
          </div>
          <nav aria-label="Main navigation" className="flex-1 space-y-1 px-3 py-5">
            {side === 'full' && <div className="px-3 pb-2 mono text-[10px] font-medium uppercase tracking-[.18em] text-ink/40">Plan your journey</div>}
            {navItems.map(n => (
              <button key={n.key} onClick={n.on} title={side === 'rail' ? n.label : undefined} aria-label={side === 'rail' ? n.label : undefined} aria-current={n.active ? 'page' : undefined} className={navButtonClass(n.active, side === 'rail')}>
                {n.active && side === 'full' && <span className="absolute inset-y-2 left-0 w-1 rounded-full bg-pine" />}
                <span data-nav-key={n.key} className={`nav-tile relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${n.active ? 'is-active' : ''}`}>
                  <NavIcon name={n.key} className="h-[18px] w-[18px]" />
                  {n.key === 'trips' && hasUpcomingTrips && (
                    <span className="nav-upcoming-dot" aria-label="Upcoming trips" />
                  )}
                </span>{side === 'full' && <span className="flex-1 text-left">{n.label}</span>}
                {side === 'full' && n.key === 'trips' && tripLoad === 'ready' && <span className={`rounded-full px-2 py-0.5 text-[10px] tabular-nums ${n.active ? 'bg-pine/10' : 'bg-ink/5 text-ink/45'}`}>{mine.length}</span>}
              </button>
            ))}
          </nav>
          {side === 'full' && tripLoad === 'ready' && (
            <div className="mx-3 mb-3 rounded-2xl border border-line bg-gradient-to-br from-pine/10 via-card to-clay/10 p-3.5">
              <div className="mb-3 flex items-center justify-between"><span className="mono text-[10px] font-medium uppercase tracking-wider text-ink/45">Your journeys</span><Icon d="M3 12h18m-7-7 7 7-7 7" className="h-4 w-4 text-pine" /></div>
              <div className="grid grid-cols-2 gap-3">
                <div><div className="font-display text-2xl leading-none">{mine.length}</div><div className="mt-1 text-[11px] text-ink/50">total trips</div></div>
                <div><div className="font-display text-2xl leading-none">{mine.filter(t => t.end >= today).length}</div><div className="mt-1 text-[11px] text-ink/50">upcoming</div></div>
              </div>
              <button onClick={() => setNewTrip(true)} className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-pine px-3 py-2 text-xs font-semibold text-white transition hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pine">
                <Icon d="M12 5v14M5 12h14" className="h-4 w-4" /> Plan a trip
              </button>
            </div>
          )}
          <div className={`border-t border-line p-3 ${side === 'rail' ? 'flex flex-col items-center gap-2' : 'space-y-2'}`}>
            {side === 'full' ? (
              <>
                <button onClick={openAccount} aria-current={view.page === 'account' ? 'page' : undefined} className={`profile-trigger group flex w-full items-center gap-3 rounded-xl p-2 text-left transition ${view.page === 'account' ? 'bg-pine/10' : 'hover:bg-ink/5'}`}>
                  <UserAvatar user={user} className="profile-avatar h-10 w-10" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{user.name}</span>
                    <span className="block truncate text-xs text-ink/50">{user.homeCity || user.email}</span>
                  </span>
                  <Icon d="M9 18l6-6-6-6" className="h-4 w-4 text-ink/35" />
                </button>
                <div className="flex items-center gap-2">
                  {bell(true)}
                  <button onClick={() => setDark(!dark)} aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'} title={dark ? 'Switch to light mode' : 'Switch to dark mode'} className="flex h-9 w-9 items-center justify-center rounded-lg text-ink/55 transition hover:bg-ink/5 hover:text-ink">
                    <Icon d={dark ? 'M12 2v2m0 16v2m10-10h-2M4 12H2m17.07 7.07-1.42-1.42M6.35 6.35 4.93 4.93m14.14 0-1.42 1.42M6.35 17.65l-1.42 1.42M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0' : 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z'} className="h-4 w-4" />
                  </button>
                  <button onClick={() => setConfirmSignOut(true)} title="Sign out" aria-label="Sign out of Yonder" className="flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold text-ink/50 transition hover:bg-clay/10 hover:text-clay focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-clay">
                    <Icon d="M10 17l5-5-5-5m5 5H3m9-9h5a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-5" className="h-4 w-4" /><span>Sign out</span>
                  </button>
                </div>
              </>
            ) : (
              <>
                <button onClick={openAccount} title={`${user.name} — Account`} aria-label={`${user.name} — Account`} className="profile-trigger group rounded-full transition"><UserAvatar user={user} className="profile-avatar h-9 w-9" /></button>
                <button onClick={() => setConfirmSignOut(true)} title="Sign out" aria-label="Sign out of Yonder" className="flex h-9 w-9 items-center justify-center rounded-lg text-ink/45 transition hover:bg-clay/10 hover:text-clay"><Icon d="M10 17l5-5-5-5m5 5H3m9-9h5a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-5" /></button>
                {themeBtn}
                {bell(true)}
                <button title="Expand sidebar" aria-label="Expand sidebar" onClick={() => setSide('full')} className="rounded-md p-1.5 text-ink/50 hover:bg-ink/5 hover:text-ink"><Icon d="M9 6l6 6-6 6" /></button>
              </>
            )}
          </div>
        </aside>
      )}
      {side === 'hidden' && (
        <button onClick={() => setSide('full')} title="Show sidebar" aria-label="Show sidebar" className="no-print soft fixed left-4 top-4 z-40 hidden h-10 w-10 items-center justify-center rounded-xl border border-line bg-card text-ink/70 hover:text-ink lg:flex">
          <Icon d="M4 6h16M4 12h16M4 18h16" />
        </button>
      )}

      {/* Top bar (mobile) */}
      <header className="no-print sticky top-0 z-40 flex items-center justify-between border-b border-line2 bg-sand px-4 py-3 text-ink shadow-sm lg:hidden">
        <button onClick={() => navigate({ page: 'trips' })}><Logo /></button>
        <div className="flex items-center gap-1">{themeBtn}{bell(false)}
          <button onClick={() => setMenu(!menu)} aria-label="Open account menu" aria-expanded={menu} className="profile-trigger group rounded-full transition"><UserAvatar user={user} className="profile-avatar h-9 w-9" /></button>
        </div>
        {menu && (
          <div className="absolute right-3 top-14 w-64 rounded-2xl border border-line bg-card p-2 text-ink shadow-xl backdrop-blur-xl">
            <div className="flex items-center gap-3 border-b border-line px-2 pb-3 pt-1"><UserAvatar user={user} /><span className="min-w-0"><span className="block truncate text-sm font-semibold">{user.name}</span><span className="block truncate text-xs text-ink/50">{user.email}</span></span></div>
            <button onClick={openAccount} className="mt-2 flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm text-ink/75 transition hover:bg-ink/5 hover:text-ink"><Icon d="M12 12a4 4 0 100-8 4 4 0 000 8zm-7 9a7 7 0 0114 0" />Account settings<Icon d="M9 18l6-6-6-6" className="ml-auto h-4 w-4" /></button>
            <button onClick={() => setConfirmSignOut(true)} className="mt-1 flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-clay transition hover:bg-clay/10"><Icon d="M10 17l5-5-5-5m5 5H3m9-9h5a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-5" />Sign out of Yonder</button>
          </div>
        )}
      </header>
      {/* Bottom nav (mobile) */}
      <nav aria-label="Main navigation" className="no-print fixed inset-x-0 bottom-0 z-40 grid grid-cols-4 border-t border-line2 bg-sand/90 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] text-ink shadow-[0_-8px_24px_-20px_rgba(22,32,29,.5)] backdrop-blur-md lg:hidden">
        {navItems.map(n => (
          <button key={n.key} onClick={n.on} aria-current={n.active ? 'page' : undefined} className={`group flex flex-col items-center gap-1 py-2.5 text-[11px] transition ${n.active ? 'font-semibold text-pine' : 'text-ink/75 hover:text-ink'}`}>
            <span data-nav-key={n.key} className={`nav-tile relative flex h-8 w-10 items-center justify-center rounded-xl ${n.active ? 'is-active' : ''}`}>
              <NavIcon name={n.key} className="h-[18px] w-[18px]" />
              {n.key === 'trips' && hasUpcomingTrips && (
                <span className="nav-upcoming-dot" aria-label="Upcoming trips" />
              )}
            </span>
            {n.label}
          </button>
        ))}
      </nav>
      <main className="mx-auto max-w-6xl px-4 pb-28 pt-8 sm:px-8 lg:pb-12 lg:pt-10">
        {tripLoad === 'loading' && <p role="status" className="py-10 text-center text-sm text-ink/60">Loading your trips…</p>}
        {tripLoad === 'failed' && (
          <div className="space-y-3 py-10 text-center">
            <p role="alert">Your trips couldn’t be loaded.</p>
            <button className="btn btn-primary" onClick={() => void loadTrips()}>Retry loading trips</button>
          </div>
        )}
        {tripLoad === 'ready' && view.page === 'trips' && <TripList trips={mine} user={user} onOpen={id => navigate({ page: 'trip', id })} onNew={() => setNewTrip(true)} onImport={() => setImporting(true)} onCover={async (id, p) => {
          const trip = mine.find(item => item.id === id)
          if (!trip) return false
          const saved = await persistTrip({ ...trip, ...p })
          if (saved !== false) notify(p.cover !== trip.cover ? 'Trip cover photo updated' : 'Cover updated', p.cover !== trip.cover ? 'major' : 'toast')
          return saved
        }} onEditTrip={persistTrip} onDeleteTrip={async trip => {
          try {
            await api.deleteTrip(trip.id)
            delPhotos(photoIds(trip))
            setTrips(items => items.filter(item => item.id !== trip.id))
            notify('Trip deleted', 'major')
            return true
          } catch (error) {
            notify(error instanceof Error ? error.message : 'Could not delete trip')
            return false
          }
        }} />}
        {tripLoad === 'ready' && view.page === 'trip' && (current ? (
          <TripView trip={current} fresh={view.page === 'trip' && view.fresh} onBack={() => navigate({ page: 'trips' })} onUpdate={updateTrip} notify={notify} key={current.id}
            onDuplicate={t => {
              void createTrip({ ...t, id: uid(), ownerId: user.id })
                .then(c => { navigate({ page: 'trip', id: c.id }); notify('Template copied', 'major') })
                .catch(error => notify(error instanceof Error ? error.message : 'Could not copy trip'))
            }}
            onDelete={() => {
              void api.deleteTrip(current.id).then(() => {
                delPhotos(photoIds(current)); setTrips(ts => ts.filter(t => t.id !== current.id)); navigate({ page: 'trips' }); notify('Trip deleted', 'major')
              }).catch(error => notify(error instanceof Error ? error.message : 'Could not delete trip'))
            }} />
        ) : (
          <div className="py-20 text-center"><div className="text-sm text-clay">Error 404</div><h2 className="mt-1 font-display text-3xl">Trip not found</h2><button className="btn btn-primary mt-6" onClick={() => navigate({ page: 'trips' })}>Back to trips</button></div>
        ))}
        {tripLoad === 'ready' && view.page === 'account' && <AccountPage user={user} trips={mine} prefs={prefs} theme={theme} notes={allNotes} initialTab={view.tab} onPrefs={savePrefs} onEnsureCurrency={ensureCurrencyRate}
          currencyRateDate={currencyQuote?.currency === prefs.currency ? currencyQuote.date : undefined} currencyError={currencyError} onTheme={setTheme}
          onSave={async profile => {
            const saved = await api.updateProfile(profile)
            setUser(currentUser => currentUser ? { ...saved, avatarColor: currentUser.avatarColor } : saved)
          }}
          onPhotoUpload={async photo => {
            const saved = await api.uploadProfilePhoto(photo)
            const updated = { ...saved, photoUrl: saved.photoUrl ? `${saved.photoUrl}?v=${Date.now()}` : undefined }
            setUser(currentUser => currentUser ? { ...updated, avatarColor: currentUser.avatarColor } : updated)
          }}
          onPhotoRemove={async () => { await api.deleteProfilePhoto(); setUser(current => current ? { ...current, photoUrl: undefined } : current) }}
          onPasswordChange={(current, next) => api.updatePassword(current, next)}
          onAvatarColor={color => {
            localStorage.setItem(`yonder.avatarColor.${user.id}`, color)
            setUser(current => current ? { ...current, avatarColor: color } : current)
          }}
          onSignOut={() => setConfirmSignOut(true)}
          notify={notify}
          onDeleteAccount={async () => {
            await api.deleteAccount()
            ++sessionEpoch.current
            pendingProtectedView.current = null
            delPhotos(mine.flatMap(photoIds))
            setTrips([]); setUser(null); navigate({ page: 'login' })
          }} />}
      </main>
      {newTrip && <TripForm defaults={prefs} onClose={() => setNewTrip(false)} onSave={v => {
        const t: Trip = { ...v, id: uid(), ownerId: user.id, activities: [], checklist: packingList() }
        void createTrip(t).then(saved => { setNewTrip(false); navigate({ page: 'trip', id: saved.id, fresh: true }); notify('Trip created', 'major') })
          .catch(error => notify(error instanceof Error ? error.message : 'Could not create trip'))
      }} />}
      {importing && <ImportModal onClose={() => setImporting(false)} onCreate={v => {
        const t: Trip = { ...v, id: uid(), ownerId: user.id, checklist: v.checklist?.length ? v.checklist : packingList() }
        void createTrip(t).then(saved => { setImporting(false); navigate({ page: 'trip', id: saved.id, fresh: true }); notify('Itinerary imported', 'major') })
          .catch(error => notify(error instanceof Error ? error.message : 'Could not import itinerary'))
      }} />}
      {confirmSignOut && <Confirm
        title="Sign out of Yonder?"
        text="Your trips and account will be here whenever you’re ready to sign back in."
        eyebrow="YOUR YONDER SESSION"
        icon={<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><path d="M10 17l5-5-5-5m5 5H3" /><path d="M12 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6" /></svg>}
        animated
        confirmLabel="Sign out"
        confirmClassName="btn bg-clay text-white shadow-sm transition hover:brightness-95"
        onNo={() => setConfirmSignOut(false)}
        onYes={() => void signOut()}
      />}
      {noticeEl}
    </div>
  )
}
