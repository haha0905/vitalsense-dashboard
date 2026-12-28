import { apiUrl, doctorWebSocketUrl } from './apiBase'

const separateFrontend = Boolean(import.meta.env.VITE_API_BASE_URL) &&
  new URL(import.meta.env.VITE_API_BASE_URL).origin !== location.origin
const tokenKey = 'vitalsense_session_token'

export function saveAccessToken(token?: string | null) {
  if (separateFrontend && token) sessionStorage.setItem(tokenKey, token)
}

export function clearAccessToken() { sessionStorage.removeItem(tokenKey) }

export async function apiRequest(path: string, init?: RequestInit) {
  const token = separateFrontend ? sessionStorage.getItem(tokenKey) : null
  const headers = new Headers(init?.headers)
  headers.set('Content-Type', 'application/json')
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (separateFrontend) headers.set('ngrok-skip-browser-warning', '1')
  const response = await fetch(apiUrl(path), {
    ...init, headers, credentials: separateFrontend ? 'omit' : 'include',
  })
  if (!response.ok) {
    const body = await response.json().catch(() => ({}))
    throw new Error(typeof body.detail === 'string' ? body.detail : `HTTP ${response.status}`)
  }
  return response.json()
}

export function doctorSocket() {
  const token = separateFrontend ? sessionStorage.getItem(tokenKey) : null
  return token ? new WebSocket(doctorWebSocketUrl(), ['vitalsense', token]) : new WebSocket(doctorWebSocketUrl())
}
