import { toUserMessage } from '@/shared/lib/errors'

/**
 * Savings-specific wording for the error codes the savings and goals RPCs raise. The shared mapping words some of these
 * for other screens (e.g. `account_required` means "pick a payment method" there), so the savings screens map them first.
 */
const SAVINGS_MESSAGES: Record<string, string> = {
  account_required:
    'Elegí de qué cuenta sale la plata. Si ya lo tenías ahorrado, cargalo como "Lo que ya tenía".',
  savings_movement_locked: 'Este movimiento de ahorro se maneja desde Ahorros o Metas, no desde Actividad.',
  not_enough_free_money:
    'Esa cuenta no tiene dinero libre suficiente para este movimiento. Bajá el importe o liberá parte de otra reserva.',
  would_go_negative: 'No se puede anular: tus ahorros quedarían en negativo.',
  account_archived:
    'Esa cuenta está archivada. Elegí otra o reactivala. Si es la cuenta de una meta, cambiala antes de retirar o archivarla.',
  not_enough_saved_in_account:
    'No tenés tanto ahorro libre para llevar a esa cuenta: parte de lo ahorrado está reservado en otra cuenta.',
  reserve_would_be_negative: 'No se puede anular: ese aporte ya se retiró en parte.',
  goal_account_changed: 'La cuenta de la meta cambió mientras tanto. Probá de nuevo.',
}

/** Clear Spanish message for a failed savings or goals action; falls back to the shared mapping. */
export function savingsErrorMessage(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const { message } = error as { message?: unknown }
    if (typeof message === 'string') {
      const known = Object.keys(SAVINGS_MESSAGES).find((code) => message.includes(code))
      if (known) return SAVINGS_MESSAGES[known] ?? toUserMessage(error)
    }
  }
  return toUserMessage(error)
}
