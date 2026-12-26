import { useState } from 'react'
import { Outlet, ScrollRestoration, useLocation } from 'react-router'
import { useAuth } from '@/features/auth/api/authContext'
import { useProfile } from '@/features/auth/api/useProfile'
import { initialOf } from '@/features/auth/domain/profile'
import { useSyncFixedExpenses } from '@/features/fixedExpenses/api/useFixedExpenses'
import { useSyncDueSubscriptions } from '@/features/subscriptions/api/useSubscriptions'
import { GuideHost } from '@/features/guide/ui/GuideHost'
import { useGuideActive } from '@/features/guide/ui/guideStore'
import { RewardCelebration } from '@/features/goals/ui/RewardCelebration'
import { usePlus } from '@/features/plus/api/usePlus'
import { PlusSheet } from '@/features/plus/ui/PlusSheet'
import { usePushOpenedNotice } from '@/features/notifications/ui/usePushOpenedNotice'
import { PushEnrollmentPrompt } from '@/features/push/ui/PushEnrollmentPrompt'
import { MyInitialContext } from '@/shared/ui/myInitialContext'
import { MovementSheetProvider } from '@/features/transactions/ui/MovementSheetProvider'
import { BottomNav } from '@/shared/ui/BottomNav'
import { OfflineBanner } from '@/shared/ui/OfflineBanner'
import { useKeyboardOpen } from '@/shared/ui/useKeyboardOpen'

/** The bottom bar only lives on the main tabs; inner screens are full height (designs/). */
const TAB_PATHS = ['/', '/actividad', '/grupos', '/cuentas', '/mas', '/perfil', '/perfil/configuracion']

export function ShellBottomBar() {
  const { pathname: path } = useLocation()
  const keyboardOpen = useKeyboardOpen()
  const plus = usePlus()
  const [plansOpen, setPlansOpen] = useState(false)
  if (!TAB_PATHS.includes(path) || keyboardOpen) return null
  return (
    // Zero tall and `fixed` to the bottom of the screen (centered at the app width; `sticky` jittered while scrolling on iOS), and the bar itself floats above its
    // bottom edge (lifted by the safe area), so the page scrolls visibly behind the glass. <main> reserves the room.
    <div data-bottom-action className="pointer-events-none fixed inset-x-0 bottom-0 z-30 mx-auto h-0 w-full max-w-[430px]">
      <div className="absolute inset-x-0 bottom-0 pb-[var(--nav-bottom)]">
      <BottomNav isPlus={plus.isPlus} onCrownClick={() => setPlansOpen(true)} />
      </div>
      {plansOpen && <PlusSheet onClose={() => setPlansOpen(false)} />}
    </div>
  )
}

export function AppShell() {
  usePushOpenedNotice()
  const { user } = useAuth()
  const { data: profile } = useProfile()
  const initial = initialOf(profile?.display_name, user?.email ?? '') || 'V'
  const { pathname } = useLocation()
  // The floating bar covers 64px + its distance to the bottom edge (--nav-bottom): tab pages reserve that room (plus a little air).
  const guideActive = useGuideActive()
  const bottomRoom = TAB_PATHS.includes(pathname) ? 'pb-[calc(var(--nav-bottom)+5rem)]' : 'pb-10'
  // Safety net for the server job: register what is already due for this person when the app opens.
  useSyncDueSubscriptions()
  // Due fixed expenses become pending bills (nothing is charged or registered by itself).
  useSyncFixedExpenses()
  return (
    <MyInitialContext.Provider value={initial}>
      <MovementSheetProvider>
        <div className="mx-auto flex min-h-dvh w-full max-w-[430px] flex-col bg-canvas">
          <OfflineBanner />
          {/* A new screen opens at its top (going back returns to where it was): without this the page kept the previous screen's scroll. */}
          <ScrollRestoration />
          <main className={`flex-1 ${bottomRoom}`}>
            <Outlet />
          </main>
          <ShellBottomBar />
          <RewardCelebration />
          {!guideActive && <PushEnrollmentPrompt />}
          <GuideHost />
        </div>
      </MovementSheetProvider>
    </MyInitialContext.Provider>
  )
}
