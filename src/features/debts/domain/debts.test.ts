import type { MemberBalance } from '@/features/groups/domain/group'
import type { Cents } from '@/shared/lib/money'
import { makeAccount } from '@/features/accounts/domain/testing'
import {
  buildDebtMessage,
  buildPendingDebts,
  noticeText,
  reportStatusLabel,
  sharedTransferFor,
  toReceiveAccount,
  type Notice,
  type PaymentReport,
} from './debts'

const member = (userId: string, displayName: string | null, netCents: number): MemberBalance => ({
  userId,
  displayName,
  paidCents: 0,
  owedCents: 0,
  settledOutCents: 0,
  settledInCents: 0,
  netCents,
})

const casa = {
  groupId: 'g1',
  groupName: 'Casa',
  // Ana is owed 60.000 by Beto (30.000) and Carla (30.000).
  balances: [
    member('ana', 'Ana Pérez', 60_000_00),
    member('beto', 'Beto', -30_000_00),
    member('carla', 'Carla', -30_000_00),
  ],
}

describe('buildPendingDebts', () => {
  it('lists, for the person, who owes them and whom they owe, with real names and the exact amount', () => {
    const asAna = buildPendingDebts([casa], 'ana', [])
    expect(asAna.map((d) => [d.otherName, d.direction, d.amountCents, d.groupName])).toEqual([
      ['Beto', 'owed', 30_000_00, 'Casa'],
      ['Carla', 'owed', 30_000_00, 'Casa'],
    ])
    const asBeto = buildPendingDebts([casa], 'beto', [])
    expect(asBeto).toHaveLength(1)
    expect(asBeto[0]).toMatchObject({
      otherName: 'Ana Pérez',
      direction: 'owe',
      amountCents: 30_000_00,
    })
  })

  it('shows only the debts the person is part of (not what two others owe each other)', () => {
    const group = {
      groupId: 'g2',
      groupName: 'Viaje',
      balances: [member('x', 'X', 10_000_00), member('y', 'Y', -10_000_00), member('me', 'Yo', 0)],
    }
    expect(buildPendingDebts([group], 'me', [])).toEqual([])
  })

  it('uses the same simplification as the group (the debts of a chain collapse), group by group', () => {
    const chain = {
      groupId: 'g3',
      groupName: 'Amigos',
      balances: [member('a', 'A', 100_00), member('b', 'B', 0), member('c', 'C', -100_00)],
    }
    const forC = buildPendingDebts([chain], 'c', [])
    expect(forC).toHaveLength(1)
    expect(forC[0]).toMatchObject({ otherName: 'A', amountCents: 100_00 })
    const both = buildPendingDebts([casa, chain], 'beto', [])
    expect(both.map((d) => d.groupName)).toEqual(['Casa'])
  })

  it('a member without a name is "Sin nombre", never an invented one', () => {
    const group = {
      groupId: 'g',
      groupName: 'G',
      balances: [member('a', null, 5_00), member('me', 'Yo', -5_00)],
    }
    expect(buildPendingDebts([group], 'me', [])[0]?.otherName).toBe('Sin nombre')
  })

  it('marks a debt with an open report and ignores closed ones', () => {
    const report = (status: PaymentReport['status']): PaymentReport => ({
      id: `r-${status}`,
      groupId: 'g1',
      fromUserId: 'beto',
      toUserId: 'ana',
      amountCents: 30_000_00,
      status,
      reportedAt: '2026-10-30T10:00:00Z',
      resolvedAt: status === 'reported' ? null : '2026-10-30T11:00:00Z',
    })
    const open = buildPendingDebts([casa], 'ana', [report('reported'), report('confirmed')])
    expect(open.find((d) => d.otherName === 'Beto')?.report?.id).toBe('r-reported')
    expect(open.find((d) => d.otherName === 'Carla')?.report).toBeNull()
    const closed = buildPendingDebts([casa], 'ana', [report('rejected'), report('cancelled')])
    expect(closed.every((d) => d.report === null)).toBe(true)
  })
})

describe('buildDebtMessage', () => {
  const base = { debtorName: 'Joni Ríos', groupName: 'IJ', amountCents: 10_000_00 }

  it('is a natural first-person message: who, the group and how much', () => {
    expect(buildDebtMessage({ ...base, account: null })).toBe(
      [
        '¡Hola, Joni! Te paso lo que quedó pendiente del grupo IJ.',
        '',
        'Me debés $10.000.',
        '',
        'Enviado desde Moni',
      ].join('\n'),
    )
  })

  it('without a chosen account it carries no transfer data at all', () => {
    expect(buildDebtMessage({ ...base, account: null })).not.toMatch(
      /Alias|CBU|CVU|transferirme|Banco/,
    )
  })

  it('with the chosen account it adds its bank and its alias / CBU, as in the example', () => {
    const galicia = toReceiveAccount(
      makeAccount({
        name: 'Galicia',
        kind: 'bank',
        transferAlias: 'ana.galicia',
        transferCbu: null,
      }),
    )
    expect(buildDebtMessage({ ...base, account: galicia })).toBe(
      [
        '¡Hola, Joni! Te paso lo que quedó pendiente del grupo IJ.',
        '',
        'Me debés $10.000.',
        '',
        'Podés transferirme a:',
        'Banco: Galicia',
        'Alias: ana.galicia',
        '',
        'Enviado desde Moni',
      ].join('\n'),
    )
    const both = toReceiveAccount(
      makeAccount({
        name: 'Galicia',
        kind: 'bank',
        transferAlias: 'ana.galicia',
        transferCbu: '0070000030000012345678',
      }),
    )
    expect(buildDebtMessage({ ...base, account: both })).toContain('CBU: 0070000030000012345678')
  })

  it('a wallet is introduced as a wallet and its number is a CVU', () => {
    const wallet = toReceiveAccount(
      makeAccount({ name: 'Mercado Pago', kind: 'wallet', transferCbu: '0000003100012345678901' }),
    )
    const text = buildDebtMessage({ ...base, account: wallet })
    expect(text).toContain('Billetera: Mercado Pago')
    expect(text).toContain('CVU: 0000003100012345678901')
  })

  it('an account with no data adds nothing', () => {
    const empty = toReceiveAccount(makeAccount({ name: 'Brubank', kind: 'bank' }))
    expect(buildDebtMessage({ ...base, account: empty })).not.toContain('Brubank')
  })
})

describe('sharedTransferFor', () => {
  const reminder = (over: Partial<Notice>): Notice => ({
    id: 'n',
    kind: 'debt_reminder',
    groupId: 'g1',
    groupName: 'Casa',
    actorId: 'ana',
    actorName: 'Ana',
    amountCents: 100,
    reportId: null,
    transferLabel: 'Galicia',
    transferAlias: 'ana.galicia',
    transferCbu: null,
    createdAt: '2026-10-30T10:00:00Z',
    readAt: null,
    ...over,
  })
  const debt = { groupId: 'g1', otherUserId: 'ana' }

  it('gives what the creditor shared, from their latest reminder for that group', () => {
    const notices = [
      reminder({ id: 'old', transferAlias: 'viejo.alias', createdAt: '2026-10-01T10:00:00Z' }),
      reminder({ id: 'new', transferAlias: 'nuevo.alias', createdAt: '2026-10-30T10:00:00Z' }),
    ]
    expect(sharedTransferFor(debt, notices)).toEqual({
      label: 'Galicia',
      alias: 'nuevo.alias',
      cbu: null,
    })
  })

  it('is null when nothing was shared, or when it came from another group or person', () => {
    expect(sharedTransferFor(debt, [])).toBeNull()
    expect(
      sharedTransferFor(debt, [reminder({ transferAlias: null, transferCbu: null })]),
    ).toBeNull()
    expect(sharedTransferFor(debt, [reminder({ groupId: 'g2' })])).toBeNull()
    expect(sharedTransferFor(debt, [reminder({ actorId: 'beto' })])).toBeNull()
    expect(sharedTransferFor(debt, [reminder({ kind: 'payment_confirmed' })])).toBeNull()
  })
})

describe('notices and statuses', () => {
  const notice = (kind: Notice['kind']): Notice => ({
    id: 'n',
    kind,
    groupId: 'g1',
    groupName: 'Casa',
    actorId: 'ana',
    actorName: 'Ana',
    amountCents: 30_000_00,
    reportId: null,
    transferLabel: null,
    transferAlias: null,
    transferCbu: null,
    createdAt: '2026-10-30T10:00:00Z',
    readAt: null,
  })

  it('says who asks, how much and from which group', () => {
    expect(noticeText(notice('debt_reminder'))).toBe(
      'Ana te recordó que tenés un pago pendiente de $30.000.',
    )
    expect(noticeText(notice('payment_reported'))).toContain(
      'Ana indicó que te pagó $30.000. ¿Recibiste el dinero?',
    )
    expect(noticeText(notice('payment_confirmed'))).toContain(
      'Ana confirmó tu pago de $30.000',
    )
    expect(noticeText(notice('payment_rejected'))).toContain('todavía no confirmó tu pago de $30.000')
  })

  it('says what is still pending for you when a group is deleted with debts', () => {
    const owed = { ...notice('group_archived'), amountCents: 5_000_00 as Cents }
    const owes = { ...notice('group_archived'), amountCents: -3_000_00 as Cents }
    const settled = { ...notice('group_archived'), amountCents: 0 as Cents }
    expect(noticeText(owed)).toBe(
      'Ana eliminó el grupo Casa para todos. Quedaron deudas pendientes: te deben $5.000. Podés consultar el historial.',
    )
    expect(noticeText(owes)).toBe(
      'Ana eliminó el grupo Casa para todos. Quedaron deudas pendientes: debés $3.000. Podés consultar el historial.',
    )
    expect(noticeText(settled)).toBe('Ana eliminó el grupo Casa para todos. Podés consultar el historial.')
  })

  it('labels the states of a payment', () => {
    expect(reportStatusLabel('reported')).toBe('Pago informado')
    expect(reportStatusLabel('confirmed')).toBe('Saldada')
  })
})

describe('recurring expense notice', () => {
  it('says there is a recurring expense to register, with its name', () => {
    const n = { id: 'n', kind: 'recurring_due', groupId: 'g', groupName: 'Hogar', actorId: 'a', actorName: 'Moni', amountCents: 0, reportId: null,
      transferLabel: null, transferAlias: null, transferCbu: null, createdAt: '', readAt: null, subject: 'Alquiler' } as const
    expect(noticeText(n)).toBe('Tenés un gasto recurrente para registrar: Alquiler.')
  })
})

describe('noticeText: somebody left a group or a trip', () => {
  const base = { id: 'n', kind: 'member_left', groupId: 'g', groupName: 'Mate', actorId: 'a', actorName: 'Iara', amountCents: 0, reportId: null, transferLabel: null, transferAlias: null, transferCbu: null, createdAt: '2026-11-25T10:00:00Z', readAt: null } as const
  it('says she stopped being part of the group, and never that the account was deleted', () => {
    expect(noticeText({ ...base, groupKind: 'amigos' })).toBe('Iara dejó de formar parte del grupo Mate.')
    expect(noticeText({ ...base, groupKind: 'amigos' })).not.toMatch(/cuenta|elimin/i)
  })
  it('says trip for a trip', () => {
    expect(noticeText({ ...base, groupKind: 'viaje', groupName: 'Bariloche' })).toBe('Iara dejó de formar parte del viaje Bariloche.')
  })
})
