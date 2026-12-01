import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '@/features/auth/api/authContext'
import { deleteAllAssistantMemories, deleteAssistantMemory, listAssistantMemories } from './memoryRepository'
import { assistantKeys } from './queryKeys'

export function useAssistantMemories() {
  const { user } = useAuth()
  return useQuery({
    queryKey: assistantKeys.memories(user?.id),
    enabled: Boolean(user),
    queryFn: listAssistantMemories,
  })
}

export function useDeleteAssistantMemory() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: deleteAssistantMemory,
    onSettled: () => queryClient.invalidateQueries({ queryKey: assistantKeys.memories(user?.id) }),
  })
}

export function useDeleteAllAssistantMemories() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: deleteAllAssistantMemories,
    onSettled: () => queryClient.invalidateQueries({ queryKey: assistantKeys.memories(user?.id) }),
  })
}
