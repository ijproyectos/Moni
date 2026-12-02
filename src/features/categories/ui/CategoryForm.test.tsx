import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CategoryForm } from './CategoryForm'

function setup() {
  const onSubmit = vi.fn()
  render(
    <CategoryForm
      kind="expense"
      validateName={() => null}
      isSubmitting={false}
      submitError={null}
      onSubmit={onSubmit}
    />,
  )
  return onSubmit
}

describe('CategoryForm custom icon and color', () => {
  it('saves a custom emoji and a typed hex color', async () => {
    const user = userEvent.setup()
    const onSubmit = setup()
    await user.type(screen.getByLabelText('Nombre'), 'Verdulería')
    await user.click(screen.getByLabelText('Emoji personalizado'))
    await user.paste('🥑🍕')
    await user.clear(screen.getByLabelText('Color en hexadecimal'))
    await user.type(screen.getByLabelText('Color en hexadecimal'), '#a1b2c3')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalled())
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({ icon: '🥑', color: '#A1B2C3' })
  })

  it('keeps the previous color while the hex is incomplete', async () => {
    const user = userEvent.setup()
    const onSubmit = setup()
    await user.type(screen.getByLabelText('Nombre'), 'Gym')
    await user.clear(screen.getByLabelText('Color en hexadecimal'))
    await user.type(screen.getByLabelText('Color en hexadecimal'), '#12')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalled())
    expect(onSubmit.mock.calls[0]?.[0].color).toBe('#2F9E8F')
  })
})
