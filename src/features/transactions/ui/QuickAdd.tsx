import { Camera, Mic, Paperclip, Pencil } from 'lucide-react'
import { useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import { useParseReceipt } from '@/features/ai/api/useParseReceipt'
import { useAiConsent } from '@/features/ai/ui/useAiConsent'
import { RECEIPT_ACCEPT } from '@/features/ai/domain/receiptPdf'
import { usePlus } from '@/features/plus/api/usePlus'
import type { PlusFeature } from '@/features/plus/domain/entitlements'
import { PlusPromoDialog } from '@/features/plus/ui/PlusPromoDialog'
import { PlusTag } from '@/features/plus/ui/PlusTag'
import { useMovementSheet } from './movementSheetContext'
import { ReceiptScan } from './ReceiptScan'
import { VoiceSheet } from './VoiceSheet'

/**
 * Inicio's four ways to load a movement, as one compact row of icon-only round buttons: Foto (receipt scan), Manual (the form),
 * Voz (dictate it) and Archivo (a PDF or image invoice from the device; same scan and review path as Foto). Free plan: photo,
 * file and voice open the Plus upsell. Moni Agent, the chat, is a separate floating cat.
 */
export function QuickAdd() {
  const { openNew } = useMovementSheet()
  const [voiceOpen, setVoiceOpen] = useState(false)
  // Remount the voice screen per opening so its state starts clean.
  const [voiceCount, setVoiceCount] = useState(0)
  const [receiptOpen, setReceiptOpen] = useState(false)
  /** The photo being read: the analyzing screen shows it under the scan sweep. */
  const [receiptFile, setReceiptFile] = useState<File | null>(null)
  // Free plan: voice and photo open the Plus upsell instead (the server enforces it too). So for Free the highlighted
  // button is Manual, the one that always works: the first tap on Home must not end in a paywall.
  const { isFree } = usePlus()
  const [upsell, setUpsell] = useState<PlusFeature | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  /** Which picker the last scan came from, so "Probar con otra foto" reopens the same one. */
  const lastPickerRef = useRef<'photo' | 'file'>('photo')
  const scan = useParseReceipt()
  const consent = useAiConsent()
  const { mutate: scanReceipt } = scan

  function openPicker(source: 'photo' | 'file' = 'photo') {
    lastPickerRef.current = source
    const input = (source === 'file' ? fileInputRef : inputRef).current
    if (!input) return
    // Picking the same photo twice must still fire `change`.
    input.value = ''
    input.click()
  }

  function onFileChosen(event: ChangeEvent<HTMLInputElement>, strict: boolean) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setReceiptFile(file)
    setReceiptOpen(true)
    scanReceipt({ file, strict })
  }

  // The consent comes after the Plus check: a Free person who gets the upsell is never asked for it.
  function onPhoto() {
    if (isFree) {
      setUpsell('photo')
      return
    }
    // Already granted: open the picker inside the same tap (some browsers require it).
    if (consent.granted) openPicker('photo')
    else void consent.ensure().then((accepted) => accepted && openPicker('photo'))
  }

  // Same gates as the photo: Plus first, then the AI consent.
  function onFile() {
    if (isFree) {
      setUpsell('photo')
      return
    }
    if (consent.granted) openPicker('file')
    else void consent.ensure().then((accepted) => accepted && openPicker('file'))
  }

  function onVoice() {
    if (isFree) {
      setUpsell('voice')
      return
    }
    const openVoice = () => {
      setVoiceCount((n) => n + 1)
      setVoiceOpen(true)
    }
    if (consent.granted) openVoice()
    else void consent.ensure().then((accepted) => accepted && openVoice())
  }

  function onManual() {
    openNew()
  }

  return (
    <>
      {/* Always mounted: the menu closes before the picker opens, and the click must stay in the same tap. */}
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        data-testid="receipt-input"
        aria-hidden="true"
        tabIndex={-1}
        className="hidden"
        onChange={(event) => onFileChosen(event, false)}
      />
      {/* No `capture`: this one browses the device's files (PDF invoices included). */}
      <input
        ref={fileInputRef}
        type="file"
        accept={RECEIPT_ACCEPT}
        data-testid="receipt-file-input"
        aria-hidden="true"
        tabIndex={-1}
        className="hidden"
        onChange={(event) => onFileChosen(event, true)}
      />
      <section aria-label="Cargar un movimiento" className="flex flex-col gap-3 px-[18px]">
        <h2 className="font-display text-[18px] font-extrabold text-[#0C2418] dark:text-[#F1EEDD]">Cargar gasto</h2>
        <div className="grid grid-cols-4 gap-3">
          <CaptureButton label="Cargar gasto con foto" text="Foto" onClick={onPhoto} tag primary={!isFree} icon={<Camera aria-hidden="true" className="size-6" strokeWidth={1.8} />} />
          <CaptureButton label="Cargar gasto manualmente" text="Escribir" onClick={onManual} primary={isFree} icon={<Pencil aria-hidden="true" className="size-6" strokeWidth={1.8} />} />
          <CaptureButton label="Cargar gasto con voz" text="Voz" onClick={onVoice} tag icon={<Mic aria-hidden="true" className="size-6" strokeWidth={1.8} />} />
          <CaptureButton label="Cargar gasto desde un archivo" text="Archivo" onClick={onFile} tag icon={<Paperclip aria-hidden="true" className="size-6" strokeWidth={1.8} />} />
        </div>
      </section>
      {consent.sheet}
      {upsell && <PlusPromoDialog feature={upsell} onClose={() => setUpsell(null)} />}
      {voiceOpen && <VoiceSheet key={voiceCount} onClose={() => setVoiceOpen(false)} />}
      {receiptOpen && (
        <ReceiptScan
          scan={scan}
          file={receiptFile}
          onRetry={() => openPicker(lastPickerRef.current)}
          onClose={() => {
            scan.cancel()
            setReceiptOpen(false)
            setReceiptFile(null)
          }}
        />
      )}
    </>
  )
}

function CaptureButton({
  label,
  text,
  icon,
  onClick,
  primary = false,
  tag = false,
}: {
  label: string
  /** The visible name under the icon. */
  text: string
  icon: ReactNode
  onClick: () => void
  primary?: boolean
  /** Shows the small PLUS label over the button (Free people only). */
  tag?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={`relative flex h-[88px] w-full flex-col items-center justify-center gap-1.5 rounded-[20px] outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1B3A2E] motion-safe:transition motion-safe:active:scale-[0.97] dark:focus-visible:outline-[#F1EEDD] ${
        primary
          ? 'bg-[#F1EEDD] text-[#0E1A13] shadow-[inset_0_0_0_1px_#DCD8BF] dark:shadow-none'
          : 'bg-[#1B3A2E] text-[#F1EEDD] dark:bg-[#1F3D33]'
      }`}
    >
      {icon}
      <span aria-hidden="true" className="text-[14px] font-bold leading-none">
        {text}
      </span>
      {tag && <PlusTag className="absolute -right-1.5 -top-2" />}
    </button>
  )
}
