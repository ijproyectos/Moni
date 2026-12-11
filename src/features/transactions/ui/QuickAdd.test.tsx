import { FunctionsHttpError } from '@supabase/supabase-js'
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Account } from '@/features/accounts/domain/account'
import type { Category } from '@/features/categories/domain/category'
import { MovementSheetContext } from './movementSheetContext'
import { QuickAdd } from './QuickAdd'

vi.mock('@/features/accounts/api/useDefaultAccount', () => ({
  useDefaultAccountId: () => ({ defaultAccountId: null, isLoading: false }),
  useSetDefaultAccount: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const FOOD_ID = '22222222-2222-4222-8222-222222222222'

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  createTransaction: vi.fn(),
  listTransactions: vi.fn(),
  downscale: vi.fn(),
}))

vi.mock('@/shared/lib/supabase', () => ({
  supabase: null,
  getSupabase: () => ({ functions: { invoke: mocks.invoke } }),
}))
const plusState = vi.hoisted(() => ({ isFree: false }))
vi.mock('@/features/plus/api/usePlus', () => ({
  usePlus: () => ({
    isLoading: false,
    isPlus: !plusState.isFree,
    isFree: plusState.isFree,
    expiresAt: null,
  }),
  useRedeemPromoCode: () => ({ mutateAsync: vi.fn(), isPending: false, data: undefined }),
}))
vi.mock('@/features/auth/api/authContext', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))
vi.mock('../api/transactionsRepository', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/transactionsRepository')>()),
  createTransaction: mocks.createTransaction,
  listTransactions: mocks.listTransactions,
}))
vi.mock('@/features/dashboard/api/useDailyAllowance', () => ({
  useDailyAllowance: () => ({ isLoading: false, allowance: { kind: 'sin-datos' }, status: null, pace: null }),
}))
vi.mock('@/features/accounts/api/useAccounts', () => ({
  useAccounts: () => ({ data: accounts, isLoading: false }),
}))
vi.mock('@/features/categories/api/useCategories', () => ({
  useCategories: () => ({ data: categories, isLoading: false }),
}))
vi.mock('@/features/ai/domain/imageDownscale', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/ai/domain/imageDownscale')>()),
  downscaleImage: mocks.downscale,
}))

const accounts: Account[] = [
  {
    id: ACCOUNT_ID,
    name: 'Efectivo',
    kind: 'cash',
    currency: 'ARS',
    openingBalanceCents: 0,
    balanceCents: 0,
    archivedAt: null,
    creditLimitCents: null,
    closingDay: null,
    dueDay: null,
    transferAlias: null,
    transferCbu: null,
  },
]
const categories: Category[] = [
  {
    id: FOOD_ID,
    kind: 'expense',
    name: 'Comida',
    icon: 'Utensils',
    color: '#E5533D',
    archivedAt: null,
  },
]

const RECEIPT_RESPONSE = {
  movements: [
    {
      kind: 'expense',
      amountCents: 1_234_550,
      note: 'Carrefour Express',
      categoryId: FOOD_ID,
      accountId: null,
      occurredOn: '2026-10-27',
      confidence: 0.9,
    },
  ],
  warnings: [],
}

function renderQuickAdd() {
  const openNew = vi.fn()
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MovementSheetContext.Provider value={{ openNew, openEdit: vi.fn() }}>
        <QuickAdd />
      </MovementSheetContext.Provider>
    </QueryClientProvider>,
  )
  return { openNew, user: userEvent.setup() }
}

function pickPhoto() {
  const file = new File([new Uint8Array(10)], 'ticket.jpg', { type: 'image/jpeg' })
  fireEvent.change(screen.getByTestId('receipt-input'), { target: { files: [file] } })
}

beforeEach(() => {
  plusState.isFree = false
  mocks.invoke.mockReset()
  mocks.createTransaction.mockReset()
  mocks.createTransaction.mockResolvedValue(undefined)
  mocks.listTransactions.mockReset()
  mocks.listTransactions.mockResolvedValue([])
  mocks.downscale.mockReset()
  mocks.downscale.mockResolvedValue({
    base64: 'QUJD',
    mediaType: 'image/jpeg',
    width: 1,
    height: 1,
    bytes: 3,
  })
  mocks.invoke.mockResolvedValue({ data: RECEIPT_RESPONSE, error: null })
})

afterEach(() => {
  act(() => onlineManager.setOnline(true))
  vi.restoreAllMocks()
})

describe('QuickAdd (Foto, Manual, Voz)', () => {
  it('shows the three ways to load a movement and no cat', () => {
    renderQuickAdd()
    const section = screen.getByRole('region', { name: 'Cargar un movimiento' })
    for (const name of [/Foto$/, /^Manual/, /Voz$/]) expect(within(section).getByRole('button', { name })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Hablá con Moni' })).toBeNull()
  })

  it('"Manual" opens the usual new-movement form', async () => {
    const { user, openNew } = renderQuickAdd()
    await user.click(screen.getByRole('button', { name: 'Manual' }))
    expect(openNew).toHaveBeenCalledTimes(1)
    expect(openNew).toHaveBeenCalledWith()
  })

  it('"Foto" opens the camera / file picker in the same tap (the input is always mounted)', async () => {
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined)
    const { user } = renderQuickAdd()
    const input = screen.getByTestId('receipt-input')
    await user.click(screen.getByRole('button', { name: /Foto$/ }))
    expect(click).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('receipt-input')).toBe(input)
    expect(input).toHaveAttribute('accept', 'image/*,application/pdf')
    expect(input).toHaveAttribute('capture', 'environment')
  })

  it('"Voz" opens the existing voice capture', async () => {
    const { user } = renderQuickAdd()
    await user.click(screen.getByRole('button', { name: /Voz$/ }))
    expect(screen.getByRole('dialog', { name: 'Carga por voz' })).toBeInTheDocument()
  })
})

describe('QuickAdd free plan gate', () => {
  it('Free sees the small PLUS label on Foto and Voz only; Moni Plus and Manual have none', () => {
    plusState.isFree = true
    renderQuickAdd()
    expect(screen.getByRole('button', { name: /Foto$/ })).toHaveTextContent('PLUS')
    expect(screen.getByRole('button', { name: /Voz$/ })).toHaveTextContent('PLUS')
    expect(screen.getByRole('button', { name: 'Manual' })).not.toHaveTextContent('PLUS')
    expect(document.querySelectorAll('[data-plus-tag]')).toHaveLength(2)
  })

  it('Moni Plus sees no label', () => {
    plusState.isFree = false
    renderQuickAdd()
    expect(document.querySelectorAll('[data-plus-tag]')).toHaveLength(0)
  })

  it('"Voz" opens the Plus upsell for a free user', async () => {
    plusState.isFree = true
    const { user } = renderQuickAdd()
    await user.click(screen.getByRole('button', { name: /Voz$/ }))
    expect(await screen.findByRole('dialog', { name: 'Contame qué gastaste' })).toBeInTheDocument()
  })

  it('does not open the file picker for a free user and keeps Manual free', async () => {
    plusState.isFree = true
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {})
    const { user, openNew } = renderQuickAdd()
    await user.click(screen.getByRole('button', { name: /Foto$/ }))
    expect(click).not.toHaveBeenCalled()
    expect(await screen.findByRole('dialog', { name: 'Sacá una foto y yo me encargo' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Cerrar' }))
    await user.click(screen.getByRole('button', { name: 'Manual' }))
    expect(openNew).toHaveBeenCalled()
  })

  it('shows the upsell when the server answers 402 plus_required to a scan', async () => {
    mocks.invoke.mockResolvedValue({
      data: null,
      error: new FunctionsHttpError(
        new Response(JSON.stringify({ error: 'plus_required' }), { status: 402 }),
      ),
    })
    const { user } = renderQuickAdd()
    await user.click(screen.getByRole('button', { name: /Foto$/ }))
    pickPhoto()
    expect(
      await screen.findByRole('dialog', { name: 'Sacá una foto y yo me encargo' }),
    ).toBeInTheDocument()
  })
})

describe('QuickAdd receipt scan', () => {
  it('shows the chosen photo with the scan sweep and "Analizando…" while the receipt is read', async () => {
    const originalCreate = URL.createObjectURL
    const originalRevoke = URL.revokeObjectURL
    URL.createObjectURL = vi.fn(() => 'blob:picked-ticket')
    URL.revokeObjectURL = vi.fn()
    try {
      renderQuickAdd()
      pickPhoto()
      // Same as the "Analizando tu factura…" test: the mocked call resolves right after, so assert synchronously.
      expect(screen.getByRole('img', { name: 'Foto de tu factura' })).toHaveAttribute(
        'src',
        'blob:picked-ticket',
      )
      expect(screen.getByTestId('receipt-scan-sweep')).toBeInTheDocument()
      expect(screen.getByText('Analizando…')).toBeInTheDocument()
      expect(await screen.findByText('Revisá y guardá')).toBeInTheDocument()
    } finally {
      cleanup()
      URL.createObjectURL = originalCreate
      URL.revokeObjectURL = originalRevoke
    }
  })

  it('analyzes the photo and shows the confirmation list prefilled, saving nothing by itself', async () => {
    renderQuickAdd()
    pickPhoto()
    expect(screen.getByText('Analizando tu factura…')).toBeInTheDocument()

    expect(await screen.findByText('Revisá y guardá')).toBeInTheDocument()
    expect(mocks.invoke).toHaveBeenCalledWith('parse-receipt', {
      body: {
        image: 'QUJD',
        mediaType: 'image/jpeg',
        today: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      },
      signal: expect.any(AbortSignal),
    })
    expect(
      screen.getByRole('button', { name: 'Monto del movimiento 1: $12.345,50' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Nota del movimiento 1: Carrefour Express' }),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('Fecha del movimiento 1')).toHaveValue('2026-10-27')
    // A single account is not a guess: it is the only one there is.
    expect(screen.getByLabelText('Cuenta del movimiento 1')).toHaveDisplayValue('Efectivo')
    expect(mocks.createTransaction).not.toHaveBeenCalled()
  })

  it('saves the draft only after the explicit Confirmar tap', async () => {
    const { user } = renderQuickAdd()
    pickPhoto()
    await screen.findByText('Revisá y guardá')
    await user.click(screen.getByRole('button', { name: 'Guardar gasto' }))
    await waitFor(() => expect(mocks.createTransaction).toHaveBeenCalledTimes(1))
    expect(mocks.createTransaction.mock.calls[0]?.[0]).toMatchObject({
      kind: 'expense',
      amount: 1_234_550,
      categoryId: FOOD_ID,
      accountId: ACCOUNT_ID,
      note: 'Carrefour Express',
    })
    await waitFor(() => expect(screen.queryByText('Revisá y guardá')).not.toBeInTheDocument())
  })

  it('cancel aborts the request and closes without saving', async () => {
    let aborted = false
    mocks.invoke.mockImplementation(
      (_name: string, options: { signal: AbortSignal }) =>
        new Promise((resolve) => {
          options.signal.addEventListener('abort', () => {
            aborted = true
            resolve({ data: null, error: new Error('aborted') })
          })
        }),
    )
    const { user } = renderQuickAdd()
    pickPhoto()
    await user.click(await screen.findByRole('button', { name: 'Cancelar' }))
    await waitFor(() => expect(aborted).toBe(true))
    expect(screen.queryByText('Analizando tu factura…')).not.toBeInTheDocument()
    expect(mocks.createTransaction).not.toHaveBeenCalled()
  })

  it('shows the unsupported-currency message and offers another photo', async () => {
    mocks.invoke.mockResolvedValue({
      data: null,
      error: new FunctionsHttpError(
        new Response(JSON.stringify({ error: 'unsupported_currency' }), { status: 422 }),
      ),
    })
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined)
    const { user } = renderQuickAdd()
    pickPhoto()
    expect(await screen.findByText(/solo lee facturas en pesos argentinos/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Probar con otra foto' }))
    expect(click).toHaveBeenCalled()
  })

  it('shows the quota message when the daily limit is reached', async () => {
    mocks.invoke.mockResolvedValue({
      data: null,
      error: new FunctionsHttpError(
        new Response(JSON.stringify({ error: 'ai_quota_exceeded' }), { status: 429 }),
      ),
    })
    renderQuickAdd()
    pickPhoto()
    expect(
      await screen.findByText(/Llegaste al límite de cargas con Moni por hoy/),
    ).toBeInTheDocument()
  })

  it('sends a PDF as is (no image downscale) with its own media type', async () => {
    renderQuickAdd()
    const pdf = new File(['%PDF-1.4 hello'], 'factura.pdf', { type: 'application/pdf' })
    fireEvent.change(screen.getByTestId('receipt-input'), { target: { files: [pdf] } })
    expect(await screen.findByText('Revisá y guardá')).toBeInTheDocument()
    expect(mocks.downscale).not.toHaveBeenCalled()
    expect(mocks.invoke).toHaveBeenCalledWith('parse-receipt', {
      body: {
        image: btoa('%PDF-1.4 hello'),
        mediaType: 'application/pdf',
        today: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      },
      signal: expect.any(AbortSignal),
    })
  })

  it('refuses an oversized PDF with a clear message and without calling the function', async () => {
    const { MAX_PDF_BYTES } = await import('@/features/ai/domain/receiptPdf')
    renderQuickAdd()
    const big = new File(['x'], 'grande.pdf', { type: 'application/pdf' })
    Object.defineProperty(big, 'size', { value: MAX_PDF_BYTES + 1 })
    fireEvent.change(screen.getByTestId('receipt-input'), { target: { files: [big] } })
    expect(await screen.findByText(/El PDF pesa demasiado/)).toBeInTheDocument()
    expect(mocks.invoke).not.toHaveBeenCalled()
  })

  it('shows the Plus upsell when the server answers plus_required for a PDF', async () => {
    const { FunctionsHttpError } = await import('@supabase/supabase-js')
    mocks.invoke.mockResolvedValue({
      data: null,
      error: new FunctionsHttpError(
        new Response(JSON.stringify({ error: 'plus_required' }), { status: 402 }),
      ),
    })
    renderQuickAdd()
    const pdf = new File(['%PDF-1.4'], 'factura.pdf', { type: 'application/pdf' })
    fireEvent.change(screen.getByTestId('receipt-input'), { target: { files: [pdf] } })
    expect(await screen.findByRole('dialog', { name: 'Sacá una foto y yo me encargo' })).toBeInTheDocument()
  })

  it('reports an unreadable photo without calling the function', async () => {
    const { DownscaleError } = await import('@/features/ai/domain/imageDownscale')
    mocks.downscale.mockRejectedValue(new DownscaleError('decode_failed'))
    renderQuickAdd()
    pickPhoto()
    expect(
      await screen.findByText('No pudimos abrir esa foto. Probá con otra.'),
    ).toBeInTheDocument()
    expect(mocks.invoke).not.toHaveBeenCalled()
  })
})

describe('QuickAdd AI consent', () => {
  beforeEach(() => localStorage.clear())

  it('"Foto" asks first; declining opens no picker and sends nothing', async () => {
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined)
    const { user } = renderQuickAdd()
    await user.click(screen.getByRole('button', { name: /Foto$/ }))
    expect(screen.getByRole('button', { name: 'Acepto y continuar' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Ahora no' }))
    expect(click).not.toHaveBeenCalled()
    expect(mocks.invoke).not.toHaveBeenCalled()
  })

  it('"Foto" opens the picker after accepting, and does not ask again', async () => {
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined)
    const { user } = renderQuickAdd()
    await user.click(screen.getByRole('button', { name: /Foto$/ }))
    await user.click(screen.getByRole('checkbox'))
    await user.click(screen.getByRole('button', { name: 'Acepto y continuar' }))
    await waitFor(() => expect(click).toHaveBeenCalledTimes(1))
    await user.click(screen.getByRole('button', { name: /Foto$/ }))
    expect(click).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

  it('"Voz" asks first and does not open the capture when declined', async () => {
    const { user } = renderQuickAdd()
    await user.click(screen.getByRole('button', { name: /Voz$/ }))
    await user.click(screen.getByRole('button', { name: 'Ahora no' }))
    expect(screen.queryByRole('dialog', { name: 'Carga por voz' })).toBeNull()
  })

  it('a free person gets the Plus upsell, not the consent', async () => {
    plusState.isFree = true
    const { user } = renderQuickAdd()
    await user.click(screen.getByRole('button', { name: /Foto$/ }))
    expect(screen.queryByRole('checkbox')).toBeNull()
  })
})
