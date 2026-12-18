import { QueryClientProvider } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { RouterProvider } from 'react-router'
import { resumeNativeSignIn } from '@/features/auth/api/authActions'
import { AuthProvider } from '@/features/auth/api/AuthProvider'
import { UserDataGuard } from '@/features/auth/api/UserDataGuard'
import { syncInitialOnlineState } from '@/shared/lib/offline'
import { createAppQueryClient } from '@/shared/lib/queryClient'
import { UpdatePrompt } from '@/shared/pwa/UpdatePrompt'
import { DisplayCurrencyProvider } from '@/shared/ui/DisplayCurrencyProvider'
import { HiddenAmountsProvider } from '@/shared/ui/HiddenAmountsProvider'
import { ToastProvider } from '@/shared/ui/Toast'
import { PersistedQueryProvider } from './PersistedQueryProvider'
import { router } from './router'

export function App() {
  const [queryClient] = useState(() => {
    // A page opened without a connection must know it from the first render.
    syncInitialOnlineState()
    return createAppQueryClient()
  })

  // Cold start from the OAuth deep link (native only; no-op on web).
  useEffect(() => {
    void resumeNativeSignIn()
  }, [])

  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <UserDataGuard />
        <PersistedQueryProvider client={queryClient}>
          <DisplayCurrencyProvider>
            <HiddenAmountsProvider>
              <ToastProvider>
                <RouterProvider router={router} />
              </ToastProvider>
            </HiddenAmountsProvider>
          </DisplayCurrencyProvider>
        </PersistedQueryProvider>
        <UpdatePrompt />
      </AuthProvider>
    </QueryClientProvider>
  )
}
