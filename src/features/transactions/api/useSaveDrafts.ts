import { validateDraft, type DraftMovement } from '@/features/ai/domain/draft'
import { toUserMessage } from '@/shared/lib/errors'
import type { TransactionFormValues } from '../domain/transaction'
import { useCreateTransactions } from './useTransactions'

export type SaveDraftsOutcome =
  /** Nothing was sent: a draft is not valid (or there is nothing to save). `errors` is keyed by draft. */
  | { status: 'invalid'; errors: Record<string, string> }
  | { status: 'saved'; count: number }
  /** Some movements were saved and some failed; `failedErrors` is keyed by the drafts that failed. */
  | { status: 'partial'; savedCount: number; total: number; failedErrors: Record<string, string> }

/**
 * The one way AI drafts become transactions (the confirmation sheet and the inline card in the chat):
 * validate every draft with the manual-form rules, then create them through the shared mutation (which refreshes the money data).
 */
export function useSaveDrafts() {
  const saveMany = useCreateTransactions()

  async function save(drafts: readonly DraftMovement[]): Promise<SaveDraftsOutcome> {
    const items: { key: string; values: TransactionFormValues }[] = []
    const errors: Record<string, string> = {}
    for (const draft of drafts) {
      const result = validateDraft(draft)
      if (result.ok) items.push({ key: draft.key, values: result.values })
      else errors[draft.key] = result.message
    }
    if (Object.keys(errors).length > 0 || items.length === 0) return { status: 'invalid', errors }

    const results = await saveMany.mutateAsync(items)
    const failed = results.filter((r) => !r.ok)
    if (failed.length === 0) return { status: 'saved', count: items.length }
    const failedErrors: Record<string, string> = {}
    for (const r of failed) if (!r.ok) failedErrors[r.key] = toUserMessage(r.error)
    return {
      status: 'partial',
      savedCount: results.length - failed.length,
      total: results.length,
      failedErrors,
    }
  }

  return { save, isPending: saveMany.isPending }
}
