import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

type Handler = (event: unknown) => void

function loadServiceWorker() {
  const handlers: Record<string, Handler> = {}
  const shown: Array<{ title: string; options: { body: string; icon: string; data: { url: string } } }> = []
  const opened: string[] = []
  const navigated: string[] = []
  const self = {
    location: { origin: 'https://app.moni.test' },
    addEventListener: (name: string, fn: Handler) => {
      handlers[name] = fn
    },
    registration: {
      showNotification: (title: string, options: never) => {
        shown.push({ title, options })
        return Promise.resolve()
      },
    },
    clients: {
      matchAll: () => Promise.resolve([]),
      openWindow: (url: string) => {
        opened.push(url)
        return Promise.resolve()
      },
    },
  }
  const source = readFileSync(resolve(__dirname, '../../../public/push-sw.js'), 'utf8')
  new Function('self', source)(self)
  return { handlers, shown, opened, navigated }
}

async function tap(url: unknown) {
  const sw = loadServiceWorker()
  const waits: Promise<unknown>[] = []
  sw.handlers.notificationclick?.({
    notification: { close: () => undefined, data: { url } },
    waitUntil: (p: Promise<unknown>) => waits.push(p),
  })
  await Promise.all(waits)
  return sw.opened
}

describe('push-sw.js', () => {
  it('shows the generic text and the Moni icon it was given, with the url only as data', async () => {
    const sw = loadServiceWorker()
    const waits: Promise<unknown>[] = []
    sw.handlers.push?.({
      data: { json: () => ({ title: 'Tenés un recordatorio pendiente', body: 'Abrí Moni para revisarlo', url: '/?aviso=subinc:a:b:c' }) },
      waitUntil: (p: Promise<unknown>) => waits.push(p),
    })
    await Promise.all(waits)
    expect(sw.shown[0]?.title).toBe('Tenés un recordatorio pendiente')
    expect(sw.shown[0]?.options.icon).toBe('/pwa-192x192.png')
    expect(sw.shown[0]?.options.body).toBe('Abrí Moni para revisarlo')
  })

  it('a tap opens the same in-app path, marked as coming from a push', async () => {
    const [target] = await tap('/?aviso=subinc:a:b:c')
    const url = new URL(target as string)
    expect(url.origin).toBe('https://app.moni.test')
    expect(url.searchParams.get('aviso')).toBe('subinc:a:b:c')
    expect(url.searchParams.get('push')).toBe('1')
  })

  it('a tap with an unsafe or missing url opens the app root, never another origin', async () => {
    for (const bad of ['//evil.example/x', 'https://evil.example', '/\\evil', undefined, 42]) {
      const [target] = await tap(bad)
      expect(new URL(target as string).origin).toBe('https://app.moni.test')
      expect(new URL(target as string).pathname).toBe('/')
    }
  })
})
