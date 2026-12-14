export const API_URL = process.env.NEXT_PUBLIC_API_URL || 'https://ai-virtual-receptionist-sigma.vercel.app'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// Wakes a sleeping free-tier backend before real requests are made.
// The first /api/health call boots the instance; we poll until it answers.
export async function warmUpBackend(maxAttempts = 40, delayMs = 2000) {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 30000)
      const res = await fetch(`${API_URL}/api/health`, { signal: controller.signal })
      clearTimeout(timer)
      if (res.ok) return true
    } catch {
      // still booting (connection refused / timeout) — keep waiting
    }
    await sleep(delayMs)
  }
  return false
}

// Access tokens live 15 minutes. Without this, an admin session silently
// dies (every fetch 401s, dashboard shows zeros) while the UI still looks
// signed in. Single-flight: parallel polls share one refresh round trip.
let refreshInFlight: Promise<boolean> | null = null

async function refreshAccessToken(): Promise<boolean> {
  const stored = typeof window !== 'undefined' ? localStorage.getItem('refreshToken') : null
  if (!stored) return false
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      try {
        const res = await fetch(`${API_URL}/auth/refresh`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken: stored }),
        })
        if (!res.ok) return false
        const data = await res.json().catch(() => ({}))
        const newToken = data.token || data.accessToken
        if (!newToken) return false
        localStorage.setItem('token', newToken)
        if (data.refreshToken) localStorage.setItem('refreshToken', data.refreshToken)
        return true
      } catch {
        return false
      } finally {
        refreshInFlight = null
      }
    })()
  }
  return refreshInFlight
}

export async function apiFetch(path: string, options?: RequestInit, { retries = 2, retryDelayMs = 2500 } = {}) {
  let lastError: unknown
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await rawFetch(path, options)
    } catch (err) {
      lastError = err
      const status = (err as any)?.status
      const isAuth = status === 401 || (err instanceof Error && (err.message.includes('401') || err.message.includes('Unauthorized')))
      if (isAuth) {
        const isAuthPath = path.startsWith('/auth/login') || path.startsWith('/auth/register') || path.startsWith('/auth/refresh')
        if (!isAuthPath && (await refreshAccessToken())) {
          return await rawFetch(path, options)
        }
        throw err // refresh unavailable/failed: surface the auth failure
      }
      if (attempt < retries) await sleep(retryDelayMs)
    }
  }
  throw lastError
}

async function rawFetch(path: string, options?: RequestInit) {
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null
  const isFormData = typeof FormData !== 'undefined' && options?.body instanceof FormData
  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      ...(!isFormData ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options?.headers,
    },
  })
  if (!res.ok) {
    const error = await res.json().catch(() => ({ message: 'Request failed' }))
    const err = new Error(error.message || error.error || 'Request failed')
    ;(err as any).status = res.status
    throw err
  }
  return res.json()
}

export function getApiUrl() {
  return API_URL
}

export function formatBytes(bytes: number) {
  if (!bytes) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  const i = Math.floor(Math.log(bytes) / Math.log(1024))
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`
}

export function formatDate(dateStr?: string) {
  if (!dateStr) return '—'
  return new Date(dateStr).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

// Downloads a binary file with the auth token attached (JSON helpers won't work).
export async function downloadFile(path: string, fallbackName = 'download') {
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null
  const res = await fetch(`${API_URL}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
  if (!res.ok) {
    const error = await res.json().catch(() => ({ message: 'Download failed' }))
    throw new Error(error.message || 'Download failed')
  }
  const blob = await res.blob()
  const disposition = res.headers.get('Content-Disposition') || ''
  const match = /filename="([^"]+)"/.exec(disposition)
  const name = match ? decodeURIComponent(match[1]) : fallbackName
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

export function getSocketUrl() {
  return process.env.NEXT_PUBLIC_WS_URL || API_URL
}

/**
 * Whether the backend actually hosts WebSockets, checked before any socket
 * is attempted: the health payload carries a `ws` flag that is false on
 * serverless hosts (e.g. Vercel), where a socket would only produce
 * connect_error noise. `null` means health was unreachable — the caller
 * should still try the socket and let connect_error degrade to REST.
 */
export async function probeWsSupport(): Promise<boolean | null> {
  try {
    const data = await apiFetch('/api/health', undefined, { retries: 0 })
    if (data && typeof (data as { ws?: unknown }).ws === 'boolean') {
      return (data as { ws: boolean }).ws
    }
    return null
  } catch {
    return null
  }
}

// ---- REST realtime (used when WebSockets are unavailable, e.g. Vercel) ----
// POST returns the user message + AI answer in one round trip.

export interface RealtimeResult {
  userMessage?: any
  aiMessage?: any
  ai?: any
}

export async function restSendMessage(
  conversationId: string,
  content: string,
  opts: { companyId?: string; senderType?: 'user' | 'agent' } = {},
): Promise<RealtimeResult> {
  return apiFetch(`/realtime/conversations/${conversationId}/messages`, {
    method: 'POST',
    body: JSON.stringify({ content, ...opts }),
  }, { retries: 1 })
}

// Returns messages created after `sinceId` (or all messages if sinceId unknown).
export async function restPollMessages(conversationId: string, sinceId?: string, companyId?: string): Promise<any[]> {
  const params = new URLSearchParams()
  if (sinceId) params.set('since', sinceId)
  if (companyId) params.set('companyId', companyId)
  const qs = params.toString() ? `?${params.toString()}` : ''
  const data = await apiFetch(`/realtime/conversations/${conversationId}/messages${qs}`, undefined, { retries: 0 })
  return Array.isArray(data) ? data : []
}

// Normalizes paginated responses ({items, total, page, perPage}) and plain arrays
// into {items, total, page, perPage} for consistent consumption in views.
export function paginate<T = any>(data: any): { items: T[]; total: number; page: number; perPage: number } {
  if (Array.isArray(data)) return { items: data as T[], total: data.length, page: 1, perPage: data.length }
  if (data && Array.isArray(data.items)) {
    return { items: data.items as T[], total: data.total ?? data.items.length, page: data.page ?? 1, perPage: data.perPage ?? data.items.length }
  }
  return { items: [], total: 0, page: 1, perPage: 50 }
}
