export interface BoardAccess {
  id: string
  members: string[]
}

export interface PeerStatus {
  id: string
  name: string
  address: string
  connected: boolean
  lastSync?: string
  error?: string
}

export interface InstanceStatus {
  id: string
  addresses: string[]
  boards: BoardAccess[]
  peers: PeerStatus[]
}

export interface Invitation {
  version: number
  grant: { board: string; member: string; signature: string }
  roster: Invitation['grant'][]
  address: string
}

let session: { token: string; id: string } | undefined

export async function getSession(fresh = false) {
  if (session && !fresh) return session
  const response = await fetch('/api/session', { cache: 'no-store', signal: AbortSignal.timeout(5000) })
  if (!response.ok) throw new Error('Cannot reach the local service.')
  session = await response.json() as NonNullable<typeof session>
  return session
}

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const run = async (fresh: boolean) => {
    const { token } = await getSession(fresh)
    return fetch('/api/' + path, {
      method, signal: AbortSignal.timeout(8000),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  }
  let response = await run(false)
  if (response.status === 401) response = await run(true)
  if (!response.ok) throw new Error((await response.text()).trim() || 'Local request failed.')
  return response.json() as Promise<T>
}

export const errorText = (error: unknown) => error instanceof Error ? error.message : String(error)
