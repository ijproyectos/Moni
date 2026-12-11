import { onlineManager } from '@tanstack/react-query'
import { OfflineError } from '@/shared/lib/offline'
import { getWhatsAppStatus, requestWhatsAppLinkCode, unlinkWhatsApp } from './whatsappRepository'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/shared/lib/supabase', () => ({ getSupabase: () => ({ rpc }) }))

describe('whatsapp repository', () => {
  beforeEach(() => rpc.mockReset())
  afterEach(() => onlineManager.setOnline(true))

  it('reads the status through its RPC', async () => {
    rpc.mockResolvedValue({ data: [{ linked: true, phone_last4: '9876', linked_at: null }], error: null })
    await expect(getWhatsAppStatus()).resolves.toMatchObject({ linked: true, phoneLast4: '9876' })
    expect(rpc).toHaveBeenCalledWith('whatsapp_link_status')
  })

  it('returns the code and rejects an empty answer', async () => {
    rpc.mockResolvedValue({ data: [{ code: 'ABCD2345', expires_at: '2027-01-01T00:10:00Z' }], error: null })
    await expect(requestWhatsAppLinkCode()).resolves.toEqual({ code: 'ABCD2345', expiresAt: '2027-01-01T00:10:00Z' })
    expect(rpc).toHaveBeenCalledWith('request_whatsapp_link_code')
    rpc.mockResolvedValue({ data: [], error: null })
    await expect(requestWhatsAppLinkCode()).rejects.toThrow()
  })

  it('propagates RPC errors and unlinks through its RPC', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'plus_required' } })
    await expect(requestWhatsAppLinkCode()).rejects.toMatchObject({ message: 'plus_required' })
    rpc.mockResolvedValue({ data: null, error: null })
    await unlinkWhatsApp()
    expect(rpc).toHaveBeenLastCalledWith('unlink_whatsapp')
  })

  it('refuses to generate a code or unlink while offline', async () => {
    onlineManager.setOnline(false)
    await expect(requestWhatsAppLinkCode()).rejects.toBeInstanceOf(OfflineError)
    await expect(unlinkWhatsApp()).rejects.toBeInstanceOf(OfflineError)
  })
})
