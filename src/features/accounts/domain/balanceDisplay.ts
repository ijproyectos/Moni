import { brandForAccountName } from './bankCatalog'
import { isCreditCard, type Account } from './account'

export const DERIVED_BALANCE_CAPTION = 'Según tus movimientos'
export const REVIEW_BALANCE_CHIP = 'Revisá este saldo'
export const ADJUST_TO_REAL_LABEL = 'Ajustar al saldo real'

const NEGATIVE_NOTICE =
  'Registraste más gastos que saldo en esta cuenta. Si el saldo real es otro, ajustalo.'
/** A negative bank balance can be a genuine overdraft, so the wording does not call it an error. */
const NEGATIVE_BANK_NOTICE =
  'Registraste más gastos que saldo en esta cuenta. Si no es un descubierto, ajustalo.'

export interface BalanceDisplay {
  /** Wallet balances are not real (derived from recorded movements), so the UI shows no amount, caption or warning. */
  hidden: boolean
  /** The amount is derived from recorded movements (cash, bank and wallet); credit cards keep their own presentation. */
  derived: boolean
  /** Short label shown next to the amount; null for credit cards. */
  caption: string | null
  /** Whether the balance is below zero and deserves a look. */
  review: boolean
  chip: string | null
  notice: string | null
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
    return { hidden: false, derived: false, caption: null, review: false, chip: null, notice: null }
  }
  if (account.kind === 'wallet') {
    return { hidden: true, derived: true, caption: null, review: false, chip: null, notice: null }
  }
  const review = account.balanceCents < 0
  return {
    hidden: false,
    derived: true,
    caption: DERIVED_BALANCE_CAPTION,
    review,
    chip: review ? REVIEW_BALANCE_CHIP : null,
    notice: review ? (account.kind === 'bank' ? NEGATIVE_BANK_NOTICE : NEGATIVE_NOTICE) : null,
  }
}
