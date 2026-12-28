// VITE_API_BASE_URL is a public origin (never a secret), for a later separately hosted frontend.
const base = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '')

export function apiUrl(path: string) { return `${base}/api${path}` }

export function doctorWebSocketUrl() {
  const url = new URL('/ws/doctor', base || location.origin)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  return url.toString()
}
