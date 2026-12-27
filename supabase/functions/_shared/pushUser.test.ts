import { describe, expect, it, vi } from 'vitest'
import type { PushSubscriptionRow } from '../push-send/lib.ts'
import {
  buildApplePayPendingAccountPush,
  buildApplePayPush,
  buildMovementsPush,
  EXPENSE_PUSH_KIND,
  notifyExpenseLogged,
  type ExpensePushInput,
  type PushUserDeps,
} from './pushUser.ts'

const sub = (id: string): PushSubscriptionRow => ({ id, user_id: 'u1', endpoint: `https://push.example/${id}`, p256dh: 'k', auth: 'a' })
const input: ExpensePushInput = {
  userId: 'u1',
  title: 'Moni',
  body: 'Cargué $2.500 en Comida (almuerzo)',
  genericBody: 'Cargué un gasto nuevo',
  url: '/actividad',
}

function makeDeps(overrides: Partial<PushUserDeps> = {}) {
  const sent: Array<{ id: string; payload: Record<string, unknown> }> = []
  const pruned: string[][] = []
  const deps: PushUserDeps = {
    loadSubscriptions: async () => [sub('s1'), sub('s2')],
    loadSuspendedIds: async () => new Set<string>(),
    isHideDetails: async () => false,
    send: async (s, payload) => {
      sent.push({ id: s.id, payload: JSON.parse(payload) as Record<string, unknown> })
    },
    prune: async (ids) => {
      pruned.push(ids)
    },
    log: vi.fn(),
    ...overrides,
  }
  return { deps, sent, pruned }
}

describe('push content builders', () => {
  it('one WhatsApp expense shows amount, category and note', () => {
    const c = buildMovementsPush([{ kind: 'expense', amountText: '$2.500', categoryName: 'Comida', note: 'almuerzo' }])
    expect(c).toMatchObject({
      title: 'Gasto anotado',
      body: 'Anoté $2.500 en Comida (almuerzo). Si me equivoqué, lo deshacés desde WhatsApp.',
      genericBody: 'Anoté un gasto nuevo',
      url: '/actividad',
    })
  })
  it('one income, without note', () => {
    const c = buildMovementsPush([{ kind: 'income', amountText: '$100', categoryName: 'Sueldo', note: null }])
    expect(c.title).toBe('Ingreso anotado')
    expect(c.body).toBe('Anoté un ingreso de $100. Si me equivoqué, lo deshacés desde WhatsApp.')
    expect(c.genericBody).toBe('Anoté un ingreso nuevo')
  })
  it('several movements collapse into one summary with no amounts', () => {
    const item = { kind: 'expense' as const, amountText: '$1', categoryName: 'X', note: null }
    const c = buildMovementsPush([item, item, item])
    expect(c.title).toBe('Movimientos anotados')
    expect(c.body).toBe('Anoté 3 movimientos. Los ves en Actividad.')
    expect(c.genericBody).toBe('Anoté 3 movimientos. Los ves en Actividad.')
  })
  it('Apple Pay body and generic text', () => {
    expect(buildApplePayPush('$1.200', 'Carrefour')).toMatchObject({
      title: 'Apple Pay',
      body: 'Anoté $1.200 en Carrefour.',
      genericBody: 'Anoté un gasto nuevo',
      url: '/actividad',
    })
  })
  it('Apple Pay pending-account question opens Inicio and hides details when asked', () => {
    expect(buildApplePayPendingAccountPush('$1.200', 'Cocos')).toMatchObject({
      title: 'Apple Pay',
      body: 'Pago de $1.200 con Cocos: ¿lo cargamos en una cuenta?',
      genericBody: 'Guardé un pago pendiente. Abrí Moni para elegir la cuenta.',
      url: '/',
    })
    expect(buildApplePayPendingAccountPush('$1.200', null).body).toBe('Pago de $1.200: ¿lo cargamos en una cuenta?')
  })
})

describe('notifyExpenseLogged', () => {
  it('sends the detailed payload to every subscription', async () => {
    const { deps, sent } = makeDeps()
    await notifyExpenseLogged(deps, input)
    expect(sent.map((s) => s.id)).toEqual(['s1', 's2'])
    expect(sent[0].payload).toEqual({ title: 'Moni', body: input.body, url: '/actividad', kind: EXPENSE_PUSH_KIND })
  })

  it('uses the generic body when the person hides details', async () => {
    const { deps, sent } = makeDeps({ isHideDetails: async () => true })
    await notifyExpenseLogged(deps, input)
    expect(sent[0].payload.body).toBe('Cargué un gasto nuevo')
  })

  it('fails closed (generic body) when the preference cannot be read', async () => {
    const { deps, sent } = makeDeps({ isHideDetails: async () => Promise.reject(new Error('db')) })
    await notifyExpenseLogged(deps, input)
    expect(sent[0].payload.body).toBe('Cargué un gasto nuevo')
  })

  it('sends nothing without subscriptions', async () => {
    const { deps, sent } = makeDeps({ loadSubscriptions: async () => [] })
    await notifyExpenseLogged(deps, input)
    expect(sent).toHaveLength(0)
  })

  it('omits suspended accounts', async () => {
    const { deps, sent } = makeDeps({ loadSuspendedIds: async () => new Set(['u1']) })
    await notifyExpenseLogged(deps, input)
    expect(sent).toHaveLength(0)
  })

  it('prunes subscriptions answering 410 / 404 and keeps the rest', async () => {
    const { deps, sent, pruned } = makeDeps({
      loadSubscriptions: async () => [sub('s1'), sub('s2'), sub('s3')],
      send: async (s) => {
        if (s.id === 's1') throw Object.assign(new Error('gone'), { statusCode: 410 })
        if (s.id === 's2') throw Object.assign(new Error('gone'), { statusCode: 404 })
        sent.push({ id: s.id, payload: {} })
      },
    })
    await notifyExpenseLogged(deps, input)
    expect(pruned).toEqual([['s1', 's2']])
    expect(sent.map((s) => s.id)).toEqual(['s3'])
  })

  it('never throws when the sender fails with another error', async () => {
    const { deps, pruned } = makeDeps({ send: async () => Promise.reject(Object.assign(new Error('x'), { statusCode: 500 })) })
    await expect(notifyExpenseLogged(deps, input)).resolves.toBeUndefined()
    expect(pruned).toHaveLength(0)
  })

  it('never throws when the database fails or prune fails', async () => {
    await expect(
      notifyExpenseLogged(makeDeps({ loadSubscriptions: async () => Promise.reject(new Error('db')) }).deps, input),
    ).resolves.toBeUndefined()
    await expect(
      notifyExpenseLogged(makeDeps({ loadSuspendedIds: async () => Promise.reject(new Error('db')) }).deps, input),
    ).resolves.toBeUndefined()
    await expect(
      notifyExpenseLogged(
        makeDeps({
          send: async () => Promise.reject(Object.assign(new Error('gone'), { statusCode: 410 })),
          prune: async () => Promise.reject(new Error('db')),
        }).deps,
        input,
      ),
    ).resolves.toBeUndefined()
  })

  it('never throws even if the log callback throws', async () => {
    const { deps } = makeDeps({
      loadSubscriptions: async () => Promise.reject(new Error('db')),
      log: () => {
        throw new Error('log')
      },
    })
    await expect(notifyExpenseLogged(deps, input)).resolves.toBeUndefined()
  })

  it('gives up after the timeout without throwing', async () => {
    const { deps } = makeDeps({ loadSubscriptions: () => new Promise(() => {}), timeoutMs: 10 })
    await expect(notifyExpenseLogged(deps, input)).resolves.toBeUndefined()
  })

  it('ignores a non-relative url', async () => {
    const { deps, sent } = makeDeps()
    await notifyExpenseLogged(deps, { ...input, url: 'https://evil.example' })
    expect(sent).toHaveLength(0)
  })
})
