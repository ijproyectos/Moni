import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { CreateGroupPage } from './CreateGroupPage'

const createGroup = vi.fn().mockResolvedValue('g1')
const addGuest = vi.fn().mockResolvedValue(undefined)

vi.mock('../api/useGroups', () => ({
  useCreateGroup: () => ({ mutateAsync: createGroup, isPending: false }),
}))
vi.mock('../api/useGroupGuests', () => ({
  useAddGuest: () => ({ mutateAsync: addGuest }),
}))
vi.mock('../api/useGroupPhotos', () => ({
  useSetGroupPhoto: () => ({ mutateAsync: vi.fn() }),
}))
vi.mock('@/shared/ui/toastContext', () => ({ useToast: () => ({ show: vi.fn() }) }))
vi.mock('./ContactsInvite', () => ({ ContactsInvite: () => null }))
vi.mock('./InvitePanel', () => ({ InvitePanel: () => null }))

async function addPerson(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole('button', { name: /Agregar persona/ }))
  await user.click(screen.getByRole('button', { name: /Agregar por nombre/ }))
  await user.type(screen.getByLabelText('Nombre'), name)
  await user.click(screen.getByRole('button', { name: 'Agregar 1 persona' }))
}

describe('CreateGroupPage: people added while creating', () => {
  beforeEach(() => {
    createGroup.mockClear()
    addGuest.mockClear()
  })

  it('removes an added person before submitting; the creator cannot be removed', async () => {
    const user = userEvent.setup()
    render(
      <MemoryRouter>
        <CreateGroupPage />
      </MemoryRouter>,
    )
    await user.click(screen.getByRole('button', { name: /Amigos/ }))
    await user.type(screen.getByLabelText('Nombre'), 'Asado')
    await addPerson(user, 'Fran')
    await addPerson(user, 'Lola')
    expect(screen.queryByRole('button', { name: 'Quitar a Vos' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Quitar a Fran' }))
    expect(screen.queryByText('Fran')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Crear grupo' }))
    await waitFor(() => expect(addGuest).toHaveBeenCalledTimes(1))
    expect(addGuest).toHaveBeenCalledWith({ groupId: 'g1', name: 'Lola', alias: '' })
  })
})
