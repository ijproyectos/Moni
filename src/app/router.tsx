import type { ReactElement } from 'react'
import { createBrowserRouter, Navigate } from 'react-router'
import { AdminRoute } from './AdminRoute'
import { AuthCallbackPage } from '@/features/auth/ui/AuthCallbackPage'
import {
  ONBOARDING_PATH,
  RedirectIfAuthenticated,
  RedirectIfOnboarded,
  RequireActiveAccount,
  RequireAuth,
  RequireOnboarded,
  WELCOME_PATH,
} from '@/features/auth/ui/guards'
import { GroupNoticesPage } from '@/features/debts/ui/GroupNoticesPage'
import { AboutPage } from '@/features/legal/ui/AboutPage'
import { AssistantMemoriesPage } from '@/features/assistant/ui/AssistantMemoriesPage'
import { DeleteAccountPage } from '@/features/legal/ui/DeleteAccountPage'
import { PrivacyPage } from '@/features/legal/ui/PrivacyPage'
import { TermsPage } from '@/features/legal/ui/TermsPage'
import { AccountsPage } from '@/features/accounts/ui/AccountsPage'
import { AhorrosPage } from '@/features/ahorros/ui/AhorrosPage'
import { AhorrosYMetasPage } from '@/features/goals/ui/AhorrosYMetasPage'
import { CategoriesPage } from '@/features/categories/ui/CategoriesPage'
import { HomePage } from '@/features/dashboard/ui/HomePage'
import { MonthReportPage } from '@/features/dashboard/ui/MonthReportPage'
import { IncomeByMonthPage } from '@/features/dashboard/ui/IncomeByMonthPage'
import { YearReportPage } from '@/features/dashboard/ui/YearReportPage'
import { AssistantPage } from '@/features/assistant/ui/AssistantPage'
import { AntsPage } from '@/features/insights/ui/AntsPage'
import { InsightsPage } from '@/features/insights/ui/InsightsPage'
import { HealthPage } from '@/features/health/ui/HealthPage'
import { InstallmentSimulatorPage } from '@/features/cards/ui/InstallmentSimulatorPage'
import { WeeklyDigestPage } from '@/features/insights/ui/WeeklyDigestPage'
import { NotificationsPage } from '@/features/notifications/ui/NotificationsPage'
import { ProPage } from '@/features/pro/ui/ProPage'
import { ReferralPage } from '@/features/pro/ui/ReferralPage'
import {
  AguinaldoDonePage,
  AguinaldoPage,
  AguinaldoSplitPage,
} from '@/features/aguinaldo/ui/AguinaldoPages'
import { DebtsPage } from '@/features/notifications/ui/DebtsPage'
import {
  LegacyFijosRedirect,
  LegacyTarjetasRedirect,
} from '@/features/recurring/ui/LegacyRedirects'
import { RecurringPage } from '@/features/recurring/ui/RecurringPage'
import { GoalDetailPage } from '@/features/goals/ui/GoalDetailPage'
import { AchievementsPage } from '@/features/goals/ui/AchievementsPage'
import { GoalsPage } from '@/features/goals/ui/GoalsPage'
import { InstallmentsPage } from '@/features/goals/ui/InstallmentsPage'
import { GroupDetailPage } from '@/features/groups/ui/GroupDetailPage'
import { GroupsPage } from '@/features/groups/ui/GroupsPage'
import { CreateGroupPage } from '@/features/groups/ui/CreateGroupPage'
import {
  GroupSummaryPage,
  NoticesSentPage,
  ShareSummaryPage,
} from '@/features/groups/ui/GroupSummaryPages'
import {
  GroupLinkLandingPage,
  JoinGroupPage,
  JoinWithCodePage,
} from '@/features/groups/ui/JoinGroupPage'
import { GroupRecurringPage } from '@/features/groups/ui/GroupRecurringPage'
import { PeoplePage } from '@/features/groups/ui/PeoplePage'
import { PersonalTripPage } from '@/features/trips/ui/PersonalTripPage'
import { TripsPage } from '@/features/trips/ui/TripsPage'
import { OnboardingPage } from '@/features/onboarding/ui/OnboardingPage'
import { SupportPage } from '@/features/support/ui/SupportPage'
import { WelcomePage } from '@/features/onboarding/ui/WelcomePage'
import { MorePage } from '@/features/settings/ui/MorePage'
import { PersonalDataPage } from '@/features/settings/ui/PersonalDataPage'
import { ProfilePage } from '@/features/settings/ui/ProfilePage'
import { SettingsPage } from '@/features/settings/ui/SettingsPage'
import { WalletImportPage } from '@/features/walletImport/ui/WalletImportPage'
import { ActivityPage } from '@/features/transactions/ui/ActivityPage'
import { BudgetPage } from '@/features/budgets/ui/BudgetPage'
import type { FeatureFlag } from '@/shared/config/features'
import { AppShell } from './AppShell'
import { FeatureGate } from './FeatureGate'
import { PlusRoute } from './PlusRoute'
import { PlusThanksRoute } from './PlusThanksRoute'

/** Wraps a screen so it is only reachable while its flag is on (otherwise it redirects home). */
function gated(flag: FeatureFlag, element: ReactElement) {
  return <FeatureGate flag={flag}>{element}</FeatureGate>
}

/** Screens backed by simulated data (no Supabase yet); the flagged ones redirect home while off. */
const simulatedRoutes = [
  { path: 'metas', element: <GoalsPage /> },
  { path: 'logros', element: <AchievementsPage /> },
  { path: 'metas/cuotas', element: <InstallmentsPage /> },
  { path: 'metas/:id', element: <GoalDetailPage /> },
  { path: 'hormigas', element: <PlusRoute feature="ants"><AntsPage /></PlusRoute> },
  { path: 'insights', element: <InsightsPage /> },
  { path: 'salud', element: <PlusRoute feature="health"><HealthPage /></PlusRoute> },
  { path: 'tarjetas/simulador', element: <InstallmentSimulatorPage /> },
  { path: 'hormigas/aviso-semanal', element: gated('weeklyDigest', <WeeklyDigestPage />) },
  { path: 'avisos', element: gated('notifications', <NotificationsPage />) },
  { path: 'pro', element: gated('pro', <ProPage />) },
  { path: 'recomendar', element: gated('referral', <ReferralPage />) },
  { path: 'deudas', element: gated('debts', <DebtsPage />) },
  { path: 'aguinaldo', element: gated('aguinaldo', <AguinaldoPage />) },
  { path: 'aguinaldo/reparto', element: gated('aguinaldo', <AguinaldoSplitPage />) },
  { path: 'aguinaldo/listo', element: gated('aguinaldo', <AguinaldoDonePage />) },
  { path: 'recurrentes', element: <PlusRoute feature="recurring"><RecurringPage /></PlusRoute> },
  { path: 'fijos', element: <LegacyFijosRedirect /> },
  // Old standalone credit-card screen: now Medios de pago (Tarjetas / Cuotas tabs).
  { path: 'tarjetas', element: <LegacyTarjetasRedirect /> },
]

/** Everything inside the app shell (private routes). */
export const appRoutes = [
  { index: true, element: <HomePage /> },
  { path: 'actividad', element: <ActivityPage /> },
  { path: 'presupuesto', element: <BudgetPage /> },
  { path: 'grupos', element: <GroupsPage /> },
  { path: 'grupos/nuevo', element: <CreateGroupPage /> },
  { path: 'grupos/avisos', element: <GroupNoticesPage /> },
  { path: 'grupos/unirse', element: <JoinWithCodePage /> },
  { path: 'grupos/:id', element: <GroupDetailPage /> },
  { path: 'grupos/:id/personas', element: <PeoplePage /> },
  { path: 'grupos/:id/recurrentes', element: <GroupRecurringPage /> },
  { path: 'grupos/:id/resumen', element: <GroupSummaryPage /> },
  { path: 'grupos/:id/compartir', element: <ShareSummaryPage /> },
  { path: 'grupos/:id/avisados', element: <NoticesSentPage /> },
  { path: 'viajes', element: <TripsPage /> },
  { path: 'viajes/:id', element: <PersonalTripPage /> },
  { path: 'unirse/:code', element: <JoinGroupPage /> },
  { path: 'mas', element: <MorePage /> },
  { path: 'cuentas', element: <AccountsPage /> },
  { path: 'categorias', element: <CategoriesPage /> },
  { path: 'ahorros', element: <AhorrosPage /> },
  { path: 'ahorros-y-metas', element: <AhorrosYMetasPage /> },
  { path: 'perfil', element: <ProfilePage /> },
  { path: 'perfil/configuracion', element: <SettingsPage /> },
  {
    path: 'perfil/configuracion/apple-pay',
    element: (
      <PlusRoute feature="apple_pay" fallback="/perfil/configuracion">
        <WalletImportPage />
      </PlusRoute>
    ),
  },
  { path: 'perfil/configuracion/memoria', element: <AssistantMemoriesPage /> },
  { path: 'perfil/datos', element: <PersonalDataPage /> },
  { path: 'soporte', element: <SupportPage /> },
  // Return page of the Mercado Pago checkout (back_url). Lazy: it is only opened once, right after paying.
  {
    path: 'plus/gracias',
    element: <PlusThanksRoute />,
  },
  { path: 'este-mes', element: <PlusRoute feature="reports"><MonthReportPage /></PlusRoute> },
  { path: 'tu-anio', element: <PlusRoute feature="reports"><YearReportPage /></PlusRoute> },
  { path: 'ingresos', element: <PlusRoute feature="reports"><IncomeByMonthPage /></PlusRoute> },
  { path: 'informes/asistente', element: <PlusRoute feature="assistant"><AssistantPage /></PlusRoute> },
  ...simulatedRoutes,
]

export const router = createBrowserRouter([
  {
    element: <RedirectIfAuthenticated />,
    children: [{ path: WELCOME_PATH, element: <WelcomePage /> }],
  },
  { path: '/auth/callback', element: <AuthCallbackPage /> },
  // Admin panel: outside the app shell and its guards on purpose. It signs in and checks access by itself, and its
  // code is a separate lazy chunk. The server (admin-panel Edge Function) is what enforces who may see data.
  { path: '/adminmoni/*', element: <AdminRoute /> },
  // Public: what someone without Moni sees when they open a group link (screen 127).
  { path: '/g/:code', element: <GroupLinkLandingPage /> },
  // Public: legal/info pages, reachable from Configuración or straight from a store listing, with or without sesión.
  { path: '/legal/terminos', element: <TermsPage /> },
  { path: '/legal/privacidad', element: <PrivacyPage /> },
  { path: '/legal/acerca-de', element: <AboutPage /> },
  // Public deletion-request URL for Google Play's Data safety form (how to delete the account, what is removed).
  { path: '/legal/eliminar-cuenta', element: <DeleteAccountPage /> },
  {
    element: <RequireAuth />,
    children: [
      {
        element: <RequireActiveAccount />,
        children: [
          {
            element: <RedirectIfOnboarded />,
            children: [{ path: ONBOARDING_PATH, element: <OnboardingPage /> }],
          },
          {
            element: <RequireOnboarded />,
            children: [
              {
                element: <AppShell />,
                children: appRoutes,
              },
            ],
          },
        ],
      },
    ],
  },
  { path: '*', element: <Navigate to="/" replace /> },
])
