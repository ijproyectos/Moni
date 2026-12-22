import { useState } from 'react'
import { Outlet, useLocation } from 'react-router'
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
    // In the flow, after <main>: `sticky bottom-0` keeps it over the content while scrolling, and at the end of the page it
    // rests in its own place, so the content always ends above it (no padding to guess, nothing can hide behind it).
    <div data-bottom-action className="sticky bottom-0 z-30 border-t border-[#DCD8BF] bg-[#FAF8EC] pb-[env(safe-area-inset-bottom)] dark:border-line dark:bg-[#16261C]">
      <BottomNav isPlus={plus.isPlus} onCrownClick={() => setPlansOpen(true)} />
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
  // The bottom bar is in the flow (sticky), so it brings its own room; tab pages only need a small gap above it.
  const guideActive = useGuideActive()
  const bottomRoom = TAB_PATHS.includes(pathname) ? 'pb-4' : 'pb-10'
  // Safety net for the server job: register what is already due for this person when the app opens.
  useSyncDueSubscriptions()
  // Due fixed expenses become pending bills (nothing is charged or registered by itself).
  useSyncFixedExpenses()
  return (
    <MyInitialContext.Provider value={initial}>
      <MovementSheetProvider>
        <div className="mx-auto flex min-h-dvh w-full max-w-[430px] flex-col bg-canvas">
          <OfflineBanner />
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
