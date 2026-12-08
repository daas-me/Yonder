import type { Trip, User } from '../shared'

type ApiFailure = {
  status: number
  error: string
  message: string
  fieldErrors?: Record<string, string>
}

type NearbyPlace = {
  id: string
  name: string
  kind: 'stay' | 'eat' | 'tour' | 'transport' | 'shop'
  type: string
  source: 'Google Places'
  amenities: string[]
  description?: string
  address?: string
  hours?: string
  phone?: string
  url?: string
  lat?: number
  lon?: number
  rating?: number
  reviewCount?: number
}

export class ApiError extends Error {
  readonly status: number
  readonly fieldErrors: Record<string, string>

  constructor(status: number, message: string, fieldErrors: Record<string, string> = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.fieldErrors = fieldErrors
  }
}

export type TripPhotoAttachment =
  | { kind: 'cover'; file: Blob }
  | { kind: 'activity' | 'memory'; itemId: string; file: Blob }

function tripBody(trip: Trip, attachment?: TripPhotoAttachment) {
  if (!attachment) return JSON.stringify(trip)
  const form = new FormData()
  form.append('trip', new Blob([JSON.stringify(trip)], { type: 'application/json' }))
  form.append('file', attachment.file, 'photo.jpg')
  form.append('kind', attachment.kind)
  if (attachment.kind !== 'cover') form.append('itemId', attachment.itemId)
  return form
}

const baseUrl = (import.meta.env.VITE_API_BASE_URL ?? '/api').replace(/\/$/, '')
let cachedCsrfToken: string | undefined
let csrfTokenRequest: Promise<string> | undefined

export function assetUrl(url: string) {
  if (/^(?:data:|https?:)/i.test(url) || url.startsWith('/sample-images/') || url.startsWith('/covers/') || baseUrl.startsWith('/')) return url
  return new URL(url, new URL(baseUrl, location.origin).origin).toString()
}

export function fetchAsset(url: string) {
  const resolved = assetUrl(url)
  const apiOrigin = new URL(baseUrl, location.origin).origin
  const credentials: RequestCredentials = new URL(resolved, location.origin).origin === apiOrigin ? 'include' : 'same-origin'
  return fetch(resolved, { credentials })
}

async function csrfToken() {
  if (cachedCsrfToken) return cachedCsrfToken
  if (!csrfTokenRequest) {
    csrfTokenRequest = (async () => {
      const response = await fetch(`${baseUrl}/auth/csrf`, { credentials: 'include' })
      if (!response.ok) throw new ApiError(response.status, 'Could not initialize a secure API session')
      const result = (await response.json()) as { token: string }
      cachedCsrfToken = result.token
      return result.token
    })().finally(() => { csrfTokenRequest = undefined })
  }
  return csrfTokenRequest
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase()
  const headers = new Headers(init.headers)
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) headers.set('X-XSRF-TOKEN', await csrfToken())

  const response = await fetch(`${baseUrl}${path}`, { ...init, method, headers, credentials: 'include' })
  if (!response.ok) {
    if (response.status === 403) cachedCsrfToken = undefined
    let failure: Partial<ApiFailure> = {}
    try {
      failure = (await response.json()) as ApiFailure
    } catch {
      failure.message = response.status === 401 ? 'Please sign in to continue' : `Request failed (${response.status})`
    }
    throw new ApiError(response.status, failure.message ?? `Request failed (${response.status})`, failure.fieldErrors)
  }
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

export const api = {
  register: (name: string, email: string, password: string) =>
    request<User>('/auth/register', { method: 'POST', body: JSON.stringify({ name, email, password }) }),
  login: (email: string, password: string) =>
    request<User>('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }),
  requestPasswordReset: (email: string) =>
    request<{ message: string }>('/auth/password-reset/request', { method: 'POST', body: JSON.stringify({ email }) }),
  confirmPasswordReset: (token: string, newPassword: string) =>
    request<{ message: string }>('/auth/password-reset/confirm', {
      method: 'POST',
      body: JSON.stringify({ token, newPassword }),
    }),
  logout: () => request<void>('/auth/logout', { method: 'POST' }),
  currentUser: () => request<User>('/auth/me'),
  updateProfile: (profile: Pick<User, 'name' | 'email' | 'homeCity'>) =>
    request<User>('/me', { method: 'PUT', body: JSON.stringify(profile) }),
  uploadProfilePhoto: async (blob: Blob) => {
    const form = new FormData()
    form.append('file', blob, 'profile.jpg')
    return request<User>('/me/photo', { method: 'PUT', body: form })
  },
  deleteProfilePhoto: () => request<void>('/me/photo', { method: 'DELETE' }),
  updatePassword: (currentPassword: string, newPassword: string) =>
    request<void>('/me/password', { method: 'PUT', body: JSON.stringify({ currentPassword, newPassword }) }),
  deleteAccount: () => request<void>('/me', { method: 'DELETE' }),
  uploadTripCover: async (tripId: string, blob: Blob) => {
    const form = new FormData()
    form.append('file', blob, 'cover.jpg')
    return request<{ url: string }>(`/trips/${encodeURIComponent(tripId)}/photos/cover`, { method: 'PUT', body: form })
  },
  listTrips: () => request<Trip[]>('/trips'),
  getTrip: (id: string) => request<Trip>(`/trips/${encodeURIComponent(id)}`),
  discoverPlaces: (lat: number, lon: number) =>
    request<NearbyPlace[]>(`/discover/places?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`),
  createTrip: (trip: Trip, attachment?: TripPhotoAttachment) =>
    request<Trip>('/trips', { method: 'POST', body: tripBody(trip, attachment) }),
  updateTrip: (trip: Trip, attachment?: TripPhotoAttachment) =>
    request<Trip>(`/trips/${encodeURIComponent(trip.id)}`, { method: 'PUT', body: tripBody(trip, attachment) }),
  deleteTrip: (id: string) => request<void>(`/trips/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  sharedTrip: (token: string) => request<Trip>(`/shared/${encodeURIComponent(token)}`),
  createShare: (tripId: string) =>
    request<{ token: string; expiresAt: string }>(`/trips/${encodeURIComponent(tripId)}/share`, { method: 'POST' }),
  revokeShares: (tripId: string) => request<void>(`/trips/${encodeURIComponent(tripId)}/shares`, { method: 'DELETE' }),
  uploadMemoryPhoto: async (tripId: string, memoryId: string, blob: Blob) => {
    const form = new FormData()
    form.append('file', blob, `${memoryId}.jpg`)
    return request<{ url: string }>(`/trips/${encodeURIComponent(tripId)}/photos/memories/${encodeURIComponent(memoryId)}`, { method: 'PUT', body: form })
  },
  deleteMemoryPhoto: (tripId: string, memoryId: string) =>
    request<void>(`/trips/${encodeURIComponent(tripId)}/photos/memories/${encodeURIComponent(memoryId)}`, { method: 'DELETE' }),
  uploadActivityPhoto: async (tripId: string, activityId: string, blob: Blob) => {
    const form = new FormData()
    form.append('file', blob, `${activityId}.jpg`)
    return request<{ url: string }>(`/trips/${encodeURIComponent(tripId)}/photos/activities/${encodeURIComponent(activityId)}`, { method: 'PUT', body: form })
  },
  deleteActivityPhoto: (tripId: string, activityId: string) =>
    request<void>(`/trips/${encodeURIComponent(tripId)}/photos/activities/${encodeURIComponent(activityId)}`, { method: 'DELETE' }),
}
