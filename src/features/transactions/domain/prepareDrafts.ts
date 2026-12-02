import type { Account } from '@/features/accounts/domain/account'
import { pickDefaultAccountId } from '@/features/accounts/domain/defaultAccount'
import { toDrafts, type DraftMovement, type ParseResponse } from '@/features/ai/domain/draft'
import type { Category } from '@/features/categories/domain/category'

/** When the AI cannot tell the category: "Otros" if the person has one (a category is never invented). */
export function fallbackCategory(
  categories: readonly Category[],
  kind: DraftMovement['kind'],
): string {
  return categories.find((c) => c.kind === kind && /^otros?$/i.test(c.name.trim()))?.id ?? ''
}

/**
 * Drafts for the confirmation cards. When the AI names no account: the person's default account if it is still valid, the only
 * account if there is just one, otherwise it stays empty and the person picks it (never guessed among several). The card shows the
 * account either way, so nothing is saved to a surprising account. Without a category the draft gets "Otros" when it exists.
 */
export function prepareDrafts(
  response: ParseResponse,
  accounts: readonly Account[],
  categories: readonly Category[],
  defaultAccountId: string | null = null,
): DraftMovement[] {
  const fallbackAccount = pickDefaultAccountId({ defaultAccountId, accounts, fallback: 'single' })
  return toDrafts(response, fallbackAccount).map((d) => ({
    ...d,
    categoryId: d.categoryId || fallbackCategory(categories, d.kind),
  }))
}
