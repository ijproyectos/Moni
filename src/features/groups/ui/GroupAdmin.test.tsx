import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import type { GroupMember, HiddenGroup } from '../domain/group'
import { ArchiveGroupSheet, AdminMembersSection, HideGroupSheet, JoinRequestsSection } from './GroupAdminSections'
import { HiddenGroupsEntry } from './HiddenGroups'
import { ContactsInvite } from './ContactsInvite'
import { PendingInvitations } from './PendingInvitations'
import { PendingRequests } from './PendingRequests'

const GROUP = '99999999-9999-4999-8999-999999999999'
const archive = vi.hoisted(() => vi.fn())
const hide = vi.hoisted(() => vi.fn())
const restore = vi.hoisted(() => vi.fn())
const purge = vi.hoisted(() => vi.fn())
const setRole = vi.hoisted(() => vi.fn())
const membersData = vi.hoisted(() => ({ current: [] as GroupMember[] }))
const hiddenData = vi.hoisted(() => ({ current: [] as HiddenGroup[] }))
const myRequestsData = vi.hoisted(() => ({ current: [] as unknown[] }))
const requestsData = vi.hoisted(() => ({ current: [] as unknown[] }))
const contactsData = vi.hoisted(() => ({ current: [] as unknown[] }))
const hiddenContactsData = vi.hoisted(() => ({ current: [] as unknown[] }))
const groupInvitationsData = vi.hoisted(() => ({ current: [] as unknown[] }))
const myInvitationsData = vi.hoisted(() => ({ current: [] as unknown[] }))
const inviteC = vi.hoisted(() => vi.fn())
const cancelInv = vi.hoisted(() => vi.fn())
const setPref = vi.hoisted(() => vi.fn())
const respondInv = vi.hoisted(() => vi.fn())
const cancelReq = vi.hoisted(() => vi.fn())
const approveReq = vi.hoisted(() => vi.fn())
const rejectReq = vi.hoisted(() => vi.fn())

const ledgerData = vi.hoisted(() => ({
  people: [] as { id: string; name: string; hasMoni: boolean; isMe: boolean }[],
  transfers: [] as { fromUserId: string; toUserId: string; amountCents: number }[],
  balancesLoading: false,
}))
const refetchBalances = vi.hoisted(() => vi.fn())

vi.mock('../api/useGroupLedger', () => ({
  useGroupLedger: () => ({
    meId: 'me',
    ledger: { people: ledgerData.people, transfers: ledgerData.transfers },
    balances: { isLoading: ledgerData.balancesLoading, refetch: refetchBalances },
  }),
}))

vi.mock('../api/useGroups', () => ({
  useDeleteGroupForAll: () => ({ mutateAsync: archive, isPending: false }),
  useHideGroup: () => ({ mutateAsync: hide, isPending: false }),
  useRestoreGroup: () => ({ mutateAsync: restore, isPending: false }),
  usePurgeGroup: () => ({ mutateAsync: purge, isPending: false }),
  useSetMemberRole: () => ({ mutateAsync: setRole, isPending: false }),
  useGroupMembers: () => ({ data: membersData.current }),
  useHiddenGroups: () => ({ data: hiddenData.current }),
  useContacts: () => ({ data: contactsData.current }),
  useHiddenContacts: () => ({ data: hiddenContactsData.current }),
  useGroupInvitations: () => ({ data: groupInvitationsData.current }),
  useInviteContact: () => ({ mutateAsync: inviteC, isPending: false }),
  useCancelInvitation: () => ({ mutateAsync: cancelInv, isPending: false }),
  useSetContactPref: () => ({ mutateAsync: setPref, isPending: false }),
  useMyInvitations: () => ({ data: myInvitationsData.current }),
  useRespondInvitation: () => ({ mutateAsync: respondInv, isPending: false }),
  useMyJoinRequests: () => ({ data: myRequestsData.current }),
  useCancelJoinRequest: () => ({ mutateAsync: cancelReq, isPending: false }),
  useJoinRequests: () => ({ data: requestsData.current }),
  useApproveJoinRequest: () => ({ mutateAsync: approveReq, isPending: false }),
  useRejectJoinRequest: () => ({ mutateAsync: rejectReq, isPending: false }),
}))

const member = (userId: string, role: 'owner' | 'member', name: string): GroupMember => ({
  userId, displayName: name, avatarUrl: null, role, joinedAt: '2026-11-01T00:00:00Z', leftAt: null,
})
const hiddenGroup = (over: Partial<HiddenGroup>): HiddenGroup => ({
  id: 'g1', name: 'Depto', kind: 'hogar', role: 'member', memberCount: 3, myNetCents: 0,
  lastActivity: '2026-11-01T00:00:00Z', hiddenAt: null, archivedAt: null, ...over,
})

beforeEach(() => {
  archive.mockReset().mockResolvedValue(undefined)
  refetchBalances.mockReset()
  ledgerData.people = []
  ledgerData.transfers = []
  ledgerData.balancesLoading = false
  hide.mockReset().mockResolvedValue(undefined)
  restore.mockReset().mockResolvedValue(undefined)
  purge.mockReset().mockResolvedValue({ outcome: 'deleted', photoPath: null })
  setRole.mockReset().mockResolvedValue(undefined)
  cancelReq.mockReset().mockResolvedValue(undefined)
  approveReq.mockReset().mockResolvedValue('g1')
  rejectReq.mockReset().mockResolvedValue(undefined)
  myRequestsData.current = []
  membersData.current = []
  contactsData.current = []
  hiddenContactsData.current = []
  groupInvitationsData.current = []
  myInvitationsData.current = []
  inviteC.mockReset().mockResolvedValue('inv')
  cancelInv.mockReset().mockResolvedValue(undefined)
  setPref.mockReset().mockResolvedValue(undefined)
  respondInv.mockReset().mockResolvedValue('g1')
  requestsData.current = []
})

describe('ArchiveGroupSheet ("Eliminar para todos")', () => {
  it('explains that it is archived (not deleted), has no name field and archives with one tap', async () => {
    const onDone = vi.fn()
    render(<ArchiveGroupSheet groupId={GROUP} name="Depto" serverName="Depto Palermo" onClose={vi.fn()} onDone={onDone} />)
    const user = userEvent.setup()
    expect(screen.getByRole('heading', { name: /Depto/ })).toBeInTheDocument()
    expect(screen.getByText(/el historial se conserva/)).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Eliminar para todos' }))
    expect(archive).toHaveBeenCalledTimes(1)
    expect(archive).toHaveBeenCalledWith({ groupId: GROUP, name: 'Depto Palermo', acceptOpenBalances: false })
    await waitFor(() => expect(onDone).toHaveBeenCalled())
  })

  it('does not send twice while it is processing', async () => {
    archive.mockReturnValue(new Promise(() => {}))
    render(<ArchiveGroupSheet groupId={GROUP} name="Depto" onClose={vi.fn()} onDone={vi.fn()} />)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Eliminar para todos' }))
    expect(screen.getByRole('button', { name: 'Eliminando…' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Eliminando…' }))
    expect(archive).toHaveBeenCalledTimes(1)
  })

  it('does not say it worked when the server refuses (unconfirmed payments): nothing closes and it can be retried', async () => {
    archive.mockRejectedValue({ message: 'open_payment_reports' })
    const onDone = vi.fn()
    render(<ArchiveGroupSheet groupId={GROUP} name="Depto" onClose={vi.fn()} onDone={onDone} />)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Eliminar para todos' }))
    await waitFor(() => expect(archive).toHaveBeenCalled())
    expect(onDone).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Eliminar para todos' })).toBeEnabled())
  })

  it('waits for the balances before it can delete', () => {
    ledgerData.balancesLoading = true
    render(<ArchiveGroupSheet groupId={GROUP} name="Depto" onClose={vi.fn()} onDone={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Eliminar para todos' })).toBeDisabled()
  })

  describe('with pending debts', () => {
    beforeEach(() => {
      ledgerData.people = [
        { id: 'me', name: 'Vos', hasMoni: true, isMe: true },
        { id: 'juan', name: 'Juan', hasMoni: true, isMe: false },
        { id: 'ana', name: 'Ana', hasMoni: true, isMe: false },
      ]
      ledgerData.transfers = [
        { fromUserId: 'juan', toUserId: 'me', amountCents: 5_000_00 },
        { fromUserId: 'me', toUserId: 'ana', amountCents: 3_000_00 },
      ]
    })

    it('lists what is pending and explains that the debts stay recorded', () => {
      render(<ArchiveGroupSheet groupId={GROUP} name="Depto" onClose={vi.fn()} onDone={vi.fn()} />)
      const box = screen.getByRole('group', { name: 'Deudas pendientes' })
      expect(within(box).getByText(/Hay deudas pendientes en el grupo/)).toBeInTheDocument()
      expect(within(box).getByText(/^Juan te debe \$\s?5\.000/)).toBeInTheDocument()
      expect(within(box).getByText(/^Le debés \$\s?3\.000.* a Ana$/)).toBeInTheDocument()
      expect(within(box).getByText(/les avisamos a todos/)).toBeInTheDocument()
      expect(within(box).getByText(/quedan\s+registradas en el historial/)).toBeInTheDocument()
    })

    it('requires the explicit confirmation, then deletes accepting the open balances', async () => {
      const onDone = vi.fn()
      render(<ArchiveGroupSheet groupId={GROUP} name="Depto" onClose={vi.fn()} onDone={onDone} />)
      const user = userEvent.setup()
      const button = screen.getByRole('button', { name: 'Eliminar igual' })
      expect(button).toBeDisabled()
      await user.click(button)
      expect(archive).not.toHaveBeenCalled()
      await user.click(screen.getByRole('checkbox', { name: /Entiendo, las deudas quedan pendientes/ }))
      expect(button).toBeEnabled()
      await user.click(button)
      expect(archive).toHaveBeenCalledWith({ groupId: GROUP, name: 'Depto', acceptOpenBalances: true })
      await waitFor(() => expect(onDone).toHaveBeenCalled())
    })
  })

  it('debts the screen did not know about: asks for the confirmation instead of failing for good', async () => {
    archive.mockRejectedValueOnce({ code: '23514', message: 'group_has_open_balances' })
    const onDone = vi.fn()
    render(<ArchiveGroupSheet groupId={GROUP} name="Depto" onClose={vi.fn()} onDone={onDone} />)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Eliminar para todos' }))
    expect(archive).toHaveBeenLastCalledWith({ groupId: GROUP, name: 'Depto', acceptOpenBalances: false })
    await waitFor(() => expect(screen.getByRole('group', { name: 'Deudas pendientes' })).toBeInTheDocument())
    expect(refetchBalances).toHaveBeenCalled()
    expect(onDone).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Eliminar igual' })).toBeDisabled()
    await user.click(screen.getByRole('checkbox', { name: /Entiendo/ }))
    await user.click(screen.getByRole('button', { name: 'Eliminar igual' }))
    expect(archive).toHaveBeenLastCalledWith({ groupId: GROUP, name: 'Depto', acceptOpenBalances: true })
    await waitFor(() => expect(onDone).toHaveBeenCalled())
  })
})

describe('HideGroupSheet ("Eliminar para mí")', () => {
  it('says that only I stop seeing it, then hides it', async () => {
    const onDone = vi.fn()
    render(<HideGroupSheet groupId={GROUP} name="Depto" onClose={vi.fn()} onDone={onDone} />)
    expect(screen.getByText(/Los demás siguen con acceso/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Eliminar para mí' }))
    expect(hide).toHaveBeenCalledWith(GROUP)
    await waitFor(() => expect(onDone).toHaveBeenCalled())
  })

  it('stays open when it fails', async () => {
    hide.mockRejectedValue(new Error('x'))
    const onDone = vi.fn()
    render(<HideGroupSheet groupId={GROUP} name="Depto" onClose={vi.fn()} onDone={onDone} />)
    await userEvent.click(screen.getByRole('button', { name: 'Eliminar para mí' }))
    await waitFor(() => expect(hide).toHaveBeenCalled())
    expect(onDone).not.toHaveBeenCalled()
  })
})

describe('AdminMembersSection', () => {
  it('promotes a member and the last administrator cannot be removed', async () => {
    membersData.current = [member('me', 'owner', 'Iara'), member('b', 'member', 'Jonatan')]
    render(<AdminMembersSection groupId={GROUP} meId="me" />)
    const user = userEvent.setup()
    expect(screen.getByRole('button', { name: 'Quitar administrador a Vos' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Hacer administrador a Jonatan' }))
    expect(setRole).toHaveBeenCalledWith({ groupId: GROUP, userId: 'b', role: 'owner' })
  })

  it('with two administrators either can step down', () => {
    membersData.current = [member('me', 'owner', 'Iara'), member('b', 'owner', 'Jonatan')]
    render(<AdminMembersSection groupId={GROUP} meId="me" />)
    expect(screen.getByRole('button', { name: 'Quitar administrador a Jonatan' })).toBeEnabled()
  })
})

describe('Eliminados y archivados', () => {
  it('shows nothing without hidden or archived groups', () => {
    hiddenData.current = []
    render(<MemoryRouter><HiddenGroupsEntry /></MemoryRouter>)
    expect(screen.queryByText(/Eliminados y archivados/)).toBeNull()
  })

  it('restores a hidden group and opens an archived one only to read it', async () => {
    hiddenData.current = [
      hiddenGroup({ id: 'h1', name: 'Depto', hiddenAt: '2026-11-02T00:00:00Z' }),
      hiddenGroup({ id: 'a1', name: 'Viaje', archivedAt: '2026-11-03T00:00:00Z' }),
    ]
    render(<MemoryRouter><HiddenGroupsEntry /></MemoryRouter>)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /Eliminados y archivados \(2\)/ }))
    await user.click(screen.getByRole('button', { name: 'Restaurar Depto' }))
    expect(restore).toHaveBeenCalledWith('h1')
    expect(screen.getByRole('link', { name: 'Ver historial' })).toHaveAttribute('href', '/grupos/a1')
    expect(screen.queryByRole('button', { name: 'Restaurar Viaje' })).toBeNull()
  })

  async function openList() {
    render(<MemoryRouter><HiddenGroupsEntry /></MemoryRouter>)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /Eliminados y archivados/ }))
    return user
  }

  it('deletes one for good only after the confirmation, and never from a plain press of the row', async () => {
    hiddenData.current = [hiddenGroup({ id: 'h1', name: 'Depto', hiddenAt: '2026-11-02T00:00:00Z' }), hiddenGroup({ id: 'v1', name: 'Bariloche', kind: 'viaje', hiddenAt: '2026-11-02T00:00:00Z' })]
    const user = await openList()
    expect(screen.getByRole('button', { name: 'Restaurar Depto' })).toBeInTheDocument()
    await user.click(screen.getAllByRole('button', { name: 'Eliminar Bariloche definitivamente' })[0] as HTMLElement)
    expect(purge).not.toHaveBeenCalled()
    expect(screen.getByText('¿Querés eliminar este viaje definitivamente?')).toBeInTheDocument()
    expect(screen.getByText(/No vas a poder restaurarlo/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(purge).not.toHaveBeenCalled()
    await user.click(screen.getAllByRole('button', { name: 'Eliminar Depto definitivamente' })[0] as HTMLElement)
    expect(screen.getByText('¿Querés eliminar este grupo definitivamente?')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Eliminar definitivamente' }))
    expect(purge).toHaveBeenCalledWith('h1')
  })

  it('"Eliminar todos" says how many will go and that it cannot be undone; then the list says there is nothing left', async () => {
    hiddenData.current = [hiddenGroup({ id: 'h1', name: 'Depto', hiddenAt: '2026-11-02T00:00:00Z' }), hiddenGroup({ id: 'a1', name: 'Viaje', archivedAt: '2026-11-03T00:00:00Z' })]
    purge.mockImplementation(async () => {
      hiddenData.current = []
      return { outcome: 'deleted', photoPath: null }
    })
    const user = await openList()
    await user.click(screen.getByRole('button', { name: 'Eliminar todos' }))
    expect(screen.getByText('¿Eliminar definitivamente 2 grupos y viajes?')).toBeInTheDocument()
    expect(screen.getByText(/no se puede deshacer/)).toBeInTheDocument()
    await user.click(screen.getAllByRole('button', { name: 'Eliminar todos' }).at(-1) as HTMLElement)
    expect(purge).toHaveBeenCalledTimes(2)
    expect(await screen.findByText('No tenés grupos eliminados ni archivados.')).toBeInTheDocument()
  })

  it('what the server refuses stays in the list and says WHY, group by group (never a generic error)', async () => {
    hiddenData.current = [hiddenGroup({ id: 'h1', name: 'Depto', hiddenAt: '2026-11-02T00:00:00Z' }), hiddenGroup({ id: 'h2', name: 'Casa', hiddenAt: '2026-11-02T00:00:00Z' })]
    purge.mockImplementation(async (id: string) => {
      if (id === 'h1') throw new Error('balance_not_zero')
      hiddenData.current = hiddenData.current.filter((g) => g.id !== id)
      return { outcome: 'deleted', photoPath: null }
    })
    const user = await openList()
    await user.click(screen.getByRole('button', { name: 'Eliminar todos' }))
    await user.click(screen.getAllByRole('button', { name: 'Eliminar todos' }).at(-1) as HTMLElement)
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('No se pudo eliminar:')
    expect(alert).toHaveTextContent('Depto')
    expect(alert).toHaveTextContent('todavía tenés saldo pendiente en el grupo')
    expect(alert).not.toHaveTextContent('Casa')
    expect(screen.queryByText(/Algo salió mal/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Restaurar Depto' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Restaurar Casa' })).toBeNull()
  })

  it('«Eliminar todos» works with a single item: the list empties at once, says so, and the button goes away', async () => {
    hiddenData.current = [hiddenGroup({ id: 'h1', name: 'Depto', hiddenAt: '2026-11-02T00:00:00Z' })]
    purge.mockImplementation(async () => {
      hiddenData.current = []
      return { outcome: 'deleted', photoPath: null }
    })
    const user = await openList()
    await user.click(screen.getByRole('button', { name: 'Eliminar todos' }))
    expect(screen.getByText('¿Eliminar definitivamente 1 grupo o viaje?')).toBeInTheDocument()
    await user.click(screen.getAllByRole('button', { name: 'Eliminar todos' }).at(-1) as HTMLElement)
    expect(await screen.findByText('No tenés grupos eliminados ni archivados.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Eliminar todos' })).toBeNull()
    expect(purge).toHaveBeenCalledTimes(1)
  })

  it('an unknown server error says nothing was deleted instead of «Algo salió mal»', async () => {
    hiddenData.current = [hiddenGroup({ id: 'h1', name: 'Depto', hiddenAt: '2026-11-02T00:00:00Z' })]
    purge.mockRejectedValue(new Error('boom'))
    const user = await openList()
    await user.click(screen.getByRole('button', { name: 'Eliminar todos' }))
    await user.click(screen.getAllByRole('button', { name: 'Eliminar todos' }).at(-1) as HTMLElement)
    expect(await screen.findByRole('alert')).toHaveTextContent('no se borró nada')
  })
})

describe('Invitations are for administrators', () => {
  it('the header shows Invitar only when an invite handler is given (administrators)', async () => {
    const { GroupDetailHeader } = await import('./GroupDetailHeader')
    const props = { name: 'Depto', kind: 'hogar' as const, photoUrl: null, onBack: vi.fn(), onOptions: vi.fn() }
    const view = render(<GroupDetailHeader {...props} onInvite={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Invitar' })).toBeInTheDocument()
    view.unmount()
    render(<GroupDetailHeader {...props} />)
    expect(screen.queryByRole('button', { name: 'Invitar' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Opciones del grupo' })).toBeInTheDocument()
  })

  it('the add-person sheet hides the code card from people who are not administrators', async () => {
    const { AddPersonSheet } = await import('./AddPersonSheet')
    const props = { code: 'ABCD2345', groupName: 'Depto', onClose: vi.fn(), onAddGuest: vi.fn() }
    const view = render(<AddPersonSheet {...props} />)
    expect(screen.getByText('Invitar con código')).toBeInTheDocument()
    view.unmount()
    render(<AddPersonSheet {...props} canInvite={false} />)
    expect(screen.queryByText('Invitar con código')).toBeNull()
    expect(screen.getByText('Agregar por nombre')).toBeInTheDocument()
  })
})

describe('Solicitudes de ingreso', () => {
  it('administrators see who is waiting and can accept or refuse', async () => {
    requestsData.current = [{ id: 'r1', userId: 'u2', displayName: 'Dani', avatarUrl: null, createdAt: '2026-11-21T00:00:00Z' }]
    render(<JoinRequestsSection groupId={GROUP} />)
    const user = userEvent.setup()
    expect(screen.getByText(/Solicitudes de ingreso \(1\)/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Aceptar a Dani' }))
    expect(approveReq).toHaveBeenCalledWith('r1')
    await user.click(screen.getByRole('button', { name: 'Rechazar a Dani' }))
    expect(rejectReq).toHaveBeenCalledWith('r1')
  })

  it('says so when nobody is waiting', () => {
    render(<JoinRequestsSection groupId={GROUP} />)
    expect(screen.getByText(/No hay solicitudes pendientes/)).toBeInTheDocument()
  })

  it('the person sees only the group name while the request is pending, and can cancel it', async () => {
    myRequestsData.current = [
      { id: 'r1', groupId: GROUP, groupName: 'Asado', status: 'pending', createdAt: '2026-11-21T00:00:00Z' },
      { id: 'r2', groupId: 'g2', groupName: 'Viaje', status: 'rejected', createdAt: '2026-11-20T00:00:00Z' },
    ]
    render(<PendingRequests />)
    expect(screen.getByText('Esperando que un administrador te acepte')).toBeInTheDocument()
    expect(screen.getByText('No te aceptaron esta vez')).toBeInTheDocument()
    expect(screen.queryByRole('link')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar solicitud a Asado' }))
    expect(cancelReq).toHaveBeenCalledWith('r1')
    expect(screen.queryByRole('button', { name: 'Cancelar solicitud a Viaje' })).toBeNull()
  })

  it('renders nothing without requests', () => {
    const { container } = render(<PendingRequests />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe('Personas de Moni', () => {
  const contact = (id: string, name: string) => ({ userId: id, displayName: name, avatarUrl: null })

  it('shows nothing without contacts: the code stays the way in', () => {
    const { container } = render(<ContactsInvite groupId={GROUP} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('lists contacts who are not in the group yet and invites one with a tap', async () => {
    contactsData.current = [contact('b', 'Beto'), contact('c', 'Cami')]
    membersData.current = [member('b', 'member', 'Beto')]
    render(<ContactsInvite groupId={GROUP} />)
    expect(screen.queryByText('Beto')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Invitar a Cami' }))
    expect(inviteC).toHaveBeenCalledWith({ groupId: GROUP, userId: 'c' })
  })

  it('shows only 3 people at first and "Ver más" opens everybody with a search by name (accents and case do not matter)', async () => {
    contactsData.current = ['Ana María', 'Beto', 'Cami', 'Dani', 'Eze'].map((n, i) => contact('u' + i, n))
    render(<ContactsInvite groupId={GROUP} />)
    expect(screen.getByText('Cami')).toBeInTheDocument()
    expect(screen.queryByText('Dani')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Ver más' }))
    expect(screen.getByText('Eze')).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Buscar entre tus contactos'), 'maria')
    expect(screen.getAllByText('Ana María').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Beto')).toHaveLength(1) // only the preview behind the sheet
  })

  it('when the person needs Moni Plus the invitation is not sent and a popup explains it', async () => {
    contactsData.current = [{ userId: 'c', displayName: 'Cami', avatarUrl: null }]
    inviteC.mockRejectedValueOnce(Object.assign(new Error('invitee_needs_plus'), {}))
    render(<ContactsInvite groupId={GROUP} />)
    await userEvent.click(screen.getByRole('button', { name: 'Invitar a Cami' }))
    expect(await screen.findByText('No pudimos enviar la invitación')).toBeInTheDocument()
    expect(screen.getByText('Cami necesita Moni Plus para sumarse a este grupo')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Entendido' }))
    expect(screen.queryByText('No pudimos enviar la invitación')).toBeNull()
  })

  it('never lists a deleted account stand-in even from stale data', () => {
    contactsData.current = [{ userId: 'x', displayName: 'Ex integrante', avatarUrl: null }, { userId: 'a', displayName: 'Ana', avatarUrl: null }]
    render(<ContactsInvite groupId={GROUP} />)
    expect(screen.queryByText('Ex integrante')).toBeNull()
  })

  it('has no "Ver más" with 3 people or fewer', () => {
    contactsData.current = ['Ana', 'Beto', 'Cami'].map((n, i) => contact('u' + i, n))
    render(<ContactsInvite groupId={GROUP} />)
    expect(screen.queryByRole('button', { name: 'Ver más' })).toBeNull()
  })

  it('shows how each invitation stands and lets the administrator cancel a pending one', async () => {
    contactsData.current = [contact('b', 'Beto'), contact('c', 'Cami'), contact('d', 'Dani')]
    groupInvitationsData.current = [
      { id: 'i1', userId: 'b', displayName: 'Beto', avatarUrl: null, status: 'pending', createdAt: '' },
      { id: 'i2', userId: 'c', displayName: 'Cami', avatarUrl: null, status: 'declined', createdAt: '' },
    ]
    render(<ContactsInvite groupId={GROUP} />)
    expect(screen.getByText('Invitación enviada')).toBeInTheDocument()
    expect(screen.getByText('No aceptó')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Volver a invitar a Cami' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar invitación a Beto' }))
    expect(cancelInv).toHaveBeenCalledWith('i1')
  })

  it('the only option of the menu is "Quitar de la lista": it hides the person, never blocks them', async () => {
    contactsData.current = [contact('b', 'Beto')]
    hiddenContactsData.current = [{ ...contact('x', 'Xavi'), hidden: true, blocked: true }]
    render(<ContactsInvite groupId={GROUP} />)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Más opciones de Beto' }))
    expect(screen.queryByRole('button', { name: 'Bloquear' })).toBeNull()
    expect(screen.queryByText(/Ocultos y bloqueados/)).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Quitar de la lista' }))
    expect(setPref).toHaveBeenCalledWith({ contactId: 'b', hidden: true, blocked: false })
  })

  it('the invited person sees only the group name and who invited them, and answers', async () => {
    myInvitationsData.current = [{ id: 'i1', groupId: 'g1', groupName: 'Hogar', invitedByName: 'Ana', createdAt: '' }]
    render(<MemoryRouter><PendingInvitations /></MemoryRouter>)
    expect(screen.getByText('Te invitó Ana')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Rechazar invitación a Hogar' }))
    expect(respondInv).toHaveBeenCalledWith({ invitationId: 'i1', accept: false })
    await userEvent.click(screen.getByRole('button', { name: 'Aceptar invitación a Hogar' }))
    expect(respondInv).toHaveBeenCalledWith({ invitationId: 'i1', accept: true })
  })
})
