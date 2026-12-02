import { SettingRow } from '@/shared/ui/SettingRow'
import { useAchievements } from '../api/useAchievements'
import { unlockedCount } from '../domain/achievements'

/** Entry of the profile to "Mis logros", with how many achievements the person has unlocked. */
export function AchievementsRow() {
  const state = useAchievements()
  const ready = !state.isLoading && !state.isError
  return (
    <SettingRow
      title="Mis logros"
      trailing={ready ? `${unlockedCount(state.achievements)} de ${state.achievements.length}` : undefined}
      to="/logros"
    />
  )
}
