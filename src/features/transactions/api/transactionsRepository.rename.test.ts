import { renameTransaction } from './transactionsRepository'

const update = vi.hoisted(() => vi.fn())
const eq = vi.hoisted(() => vi.fn())

vi.mock('@/shared/lib/supabase', () => ({
  getSupabase: () => ({ from: () => ({ update }) }),
}))

describe('renameTransaction', () => {
  beforeEach(() => {
    eq.mockReset().mockResolvedValue({ error: null })
    update.mockReset().mockReturnValue({ eq })
  })

  it('sends only the name (note): never amount, account or any other column', async () => {
    await renameTransaction('t1', 'Alquiler')
    expect(update).toHaveBeenCalledWith({ note: 'Alquiler' })
    expect(eq).toHaveBeenCalledWith('id', 't1')
  })

  it('an empty name is stored as null', async () => {
    await renameTransaction('t1', null)
    expect(update).toHaveBeenCalledWith({ note: null })
  })

  it('throws what the database answers', async () => {
    eq.mockResolvedValue({ error: new Error('nope') })
    await expect(renameTransaction('t1', 'x')).rejects.toThrow('nope')
  })
})
