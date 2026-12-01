export const assistantKeys = {
  /** Prefix of everything the assistant caches (any person). */
  all: ['assistant'] as const,
  memories: (userId: string | undefined) => ['assistant', userId, 'memories'] as const,
}
