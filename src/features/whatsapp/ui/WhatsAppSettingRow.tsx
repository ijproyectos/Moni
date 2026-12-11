import { useState } from 'react'
import { usePlus } from '@/features/plus/api/usePlus'
import { PlusPromoDialog } from '@/features/plus/ui/PlusPromoDialog'
import { PlusTag } from '@/features/plus/ui/PlusTag'
import { SettingRow } from '@/shared/ui/SettingRow'
import { useWhatsAppStatus } from '../api/useWhatsApp'
import { WhatsAppSheet } from './WhatsAppSheet'

/** Configuración › Tus datos row for WhatsApp. Plus opens the sheet and Free gets the Moni Plus promo. */
export function WhatsAppSettingRow() {
  const plus = usePlus()
  const status = useWhatsAppStatus(!plus.isFree)
  const [open, setOpen] = useState(false)
  const linked = status.data?.linked === true
  const subtitle = linked ? `Vinculado ••••${status.data?.phoneLast4 ?? ''}` : 'Cargá gastos mandando un mensaje'

  return (
    <>
      <SettingRow title="WhatsApp" badge={<PlusTag />} subtitle={subtitle} onClick={() => setOpen(true)} />
      {open && (plus.isFree ? <PlusPromoDialog feature="whatsapp" onClose={() => setOpen(false)} /> : <WhatsAppSheet onClose={() => setOpen(false)} />)}
    </>
  )
}
