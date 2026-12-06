import type { TransactionFilters } from '../domain/transactionQueries'

/** Server-side filters only; free-text search runs client-side over the fetched rows. */
export type TransactionQueryFilters = Omit<TransactionFilters, 'search'> & {
  /** Also return installments waiting for confirmation (status 'scheduled'). Only Actividad asks for them. */
  includeScheduled?: boolean
}

export const transactionKeys = {
  all: (userId: string | undefined) => ['transactions', userId] as const,
  list: (userId: string | undefined, filters: TransactionQueryFilters) =>
    [
      'transactions',
      userId,
      'list',
      { ...filters, categoryIds: filters.categoryIds ? [...filters.categoryIds].sort() : null },
    ] as const,
  /** Ids of the movements imported from Mercado Pago (they show its logo). Under `all`, so every money change refreshes it. */
  mpImported: (userId: string | undefined) => ['transactions', userId, 'mp-imported'] as const,
  transfers: (userId: string | undefined, range: { from?: string; to?: string }) =>
    ['transactions', userId, 'transfers', range] as const,
}
