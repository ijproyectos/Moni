export const accountKeys = {
  all: (userId: string | undefined) => ['accounts', userId] as const,
  list: (userId: string | undefined, includeArchived: boolean) =>
    ['accounts', userId, 'list', { includeArchived }] as const,
  /** Installments waiting for confirmation, per card. Under 'accounts': every money movement already refreshes it. */
  cardCommitments: (userId: string | undefined) => ['accounts', userId, 'card-commitments'] as const,
}
