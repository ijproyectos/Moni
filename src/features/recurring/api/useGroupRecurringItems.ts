import { useQueries } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useAuth } from '@/features/auth/api/authContext'
import { groupKeys } from '@/features/groups/api/queryKeys'
import { useMyGroups } from '@/features/groups/api/useGroups'
import { listGroupRecurring, listRecurringOccurrences, processGroupRecurring } from '@/features/groups/api/groupsRepository'
import {
  buildGroupRecurringItems,
  type GroupRecurringItem,
  type GroupRecurringSource,
} from '../domain/groupRecurringItems'

/** Only Hogar groups have recurring expenses (same rule as the group's own page). */
const HOME_KINDS: readonly string[] = ['hogar', 'casa']

export interface GroupRecurringItems {
  items: GroupRecurringItem[]
  isLoading: boolean
  /** Some group could not be read: what is listed may be incomplete. */
  hasError: boolean
}

/**
 * The recurring expenses of the groups I belong to, for the personal "Pagos recurrentes" hub. It reuses the group's own
 * queries (same keys), so confirming in either place refreshes both. Nothing is copied: the group item stays the source.
 */
export function useGroupRecurringItems(): GroupRecurringItems {
  const { user } = useAuth()
  const groups = useMyGroups()
  const homeGroups = useMemo(() => (groups.data ?? []).filter((g) => HOME_KINDS.includes(g.kind)), [groups.data])

  const recurring = useQueries({
    queries: homeGroups.map((g) => ({
      queryKey: groupKeys.recurring(user?.id, g.id),
      enabled: Boolean(user),
      // Same as the group screen: asks the server to create the periods that are due (idempotent), then reads.
      queryFn: async () => {
        await processGroupRecurring(g.id)
        return listGroupRecurring(g.id)
      },
      retry: false,
    })),
  })
  const occurrences = useQueries({
    queries: homeGroups.map((g, i) => ({
      queryKey: groupKeys.occurrences(user?.id, g.id),
      // After the periods that are due were created.
      enabled: Boolean(user) && recurring[i]?.isSuccess === true,
      queryFn: () => listRecurringOccurrences(g.id),
      retry: false,
    })),
  })

  const items = useMemo(() => {
    if (!user) return []
    const sources: GroupRecurringSource[] = homeGroups.map((g, i) => ({
      groupId: g.id,
      groupName: g.name,
      recurring: recurring[i]?.data ?? [],
      occurrences: occurrences[i]?.data ?? [],
    }))
    return buildGroupRecurringItems(user.id, sources)
  }, [user, homeGroups, recurring, occurrences])

  return {
    items,
    isLoading: groups.isLoading || recurring.some((q) => q.isLoading) || occurrences.some((q) => q.isLoading),
    hasError: groups.isError || recurring.some((q) => q.isError) || occurrences.some((q) => q.isError),
  }
}
