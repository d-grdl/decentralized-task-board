import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { InstanceStatus } from '../src/sync/api'

async function port() {
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address() as AddressInfo
  await new Promise<void>((done, fail) => server.close((error) => (error ? fail(error) : done())))
  return address.port
}

export class Instance {
  private process?: ChildProcess
  private log = ''
  private failure?: Error
  readonly url: string

  static async create(privatePassword = '') {
    const http = await port()
    let peer = await port()
    while (peer === http) peer = await port()
    return new Instance(await mkdtemp(join(tmpdir(), 'dtb-e2e-')), http, peer, privatePassword)
  }

  private constructor(
    private dir: string,
    private http: number,
    private peer: number,
    private password: string,
  ) {
    this.url = 'http://127.0.0.1:' + http
  }

  async start() {
    const executable = resolve(
      process.env.DTB_TEST_BINARY || 'taskboard' + (process.platform === 'win32' ? '.exe' : ''),
    )
    this.log = ''
    this.failure = undefined
    this.process = spawn(executable, [], {
      env: {
        ...process.env,
        DTB_DATA: this.dir,
        DTB_HTTP: '127.0.0.1:' + this.http,
        DTB_P2P: '/ip4/127.0.0.1/tcp/' + this.peer,
        DTB_ORIGIN: this.url,
        DTB_WEB_DIR: '',
        DTB_ADMIN_PASSWORD: this.password,
      },
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    this.process.stderr?.on('data', (chunk) => {
      this.log += String(chunk)
    })
    this.process.on('error', (error) => {
      this.failure = error
    })
    for (let attempt = 0; attempt < 100; attempt++) {
      if (this.failure) throw this.failure
      if (this.process.exitCode !== null) break
      try {
        const result = await fetch(this.url + '/healthz', { signal: AbortSignal.timeout(600) })
        if (result.ok) return
      } catch {
        /* listener is still starting */
      }
      await sleep(75)
    }
    throw new Error('Go instance did not become healthy. ' + this.log)
  }

  async stop() {
    const child = this.process
    this.process = undefined
    if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return
    const closed = once(child, 'exit')
    child.kill()
    await closed
  }

  async destroy() {
    await this.stop()
    await rm(this.dir, { recursive: true, force: true, maxRetries: 5 })
  }

  async api<T>(path: string, method = 'GET', data?: unknown): Promise<T> {
    const credentials = this.password
      ? { Authorization: 'Basic ' + Buffer.from('admin:' + this.password).toString('base64') }
      : undefined
    const session = (await fetch(this.url + '/api/session', { headers: credentials }).then((response) =>
      response.json(),
    )) as { token: string }
    const response = await fetch(this.url + '/api/' + path, {
      method,
      headers: { ...credentials, 'X-DTB-Session': session.token, 'Content-Type': 'application/json' },
      body: data === undefined ? undefined : JSON.stringify(data),
    })
    if (!response.ok) throw new Error((await response.text()).trim())
    return response.json() as Promise<T>
  }

  status() {
    return this.api<InstanceStatus>('status')
  }
}
