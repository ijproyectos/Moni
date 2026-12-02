import { brandForAccountName } from './bankCatalog'
import { isCreditCard, type Account } from './account'

export const DERIVED_BALANCE_CAPTION = 'Según tus movimientos'
export const REVIEW_BALANCE_CHIP = 'Revisá este saldo'
export const ADJUST_TO_REAL_LABEL = 'Ajustar al saldo real'
export const MERCADO_PAGO_BALANCE_NOTE =
  'No es el saldo de tu cuenta de Mercado Pago: Moni solo suma los pagos que importa. Podés ajustarlo para que coincida.'

const NEGATIVE_NOTICE =
  'Registraste más gastos que saldo en esta cuenta. Si el saldo real es otro, ajustalo.'
/** A negative bank balance can be a genuine overdraft, so the wording does not call it an error. */
const NEGATIVE_BANK_NOTICE =
  'Registraste más gastos que saldo en esta cuenta. Si no es un descubierto, ajustalo.'

export interface BalanceDisplay {
  /** The amount is derived from recorded movements (cash, bank and wallet); credit cards keep their own presentation. */
  derived: boolean
  /** Short label shown next to the amount; null for credit cards. */
  caption: string | null
  /** Whether the balance is below zero and deserves a look. */
  review: boolean
  chip: string | null
  notice: string | null
  /** Extra explanation for the Mercado Pago wallet, shown whether or not the balance is negative. */
  mercadoPagoNote: string | null
}

/**
 * The Mercado Pago wallet. The client does not receive `mp_connections.account_id` (`get_my_mp_connection` omits it),
 * so it is recognized by the same exact brand match used elsewhere (catalog entry `mercado-pago`).
 */
export function isMercadoPagoWallet(account: Pick<Account, 'kind' | 'name'>): boolean {
  return account.kind === 'wallet' && brandForAccountName(account.name)?.id === 'mercado-pago'
}

/** How the balance of an account is presented: caption, warning level and messages. Pure. */
export function describeBalance(account: Pick<Account, 'kind' | 'name' | 'balanceCents'>): BalanceDisplay {
  if (isCreditCard(account)) {
    return { derived: false, caption: null, review: false, chip: null, notice: null, mercadoPagoNote: null }
  }
  const review = account.balanceCents < 0
  return {
    derived: true,
    caption: DERIVED_BALANCE_CAPTION,
    review,
    chip: review ? REVIEW_BALANCE_CHIP : null,
    notice: review ? (account.kind === 'bank' ? NEGATIVE_BANK_NOTICE : NEGATIVE_NOTICE) : null,
    mercadoPagoNote: isMercadoPagoWallet(account) ? MERCADO_PAGO_BALANCE_NOTE : null,
  }
}
