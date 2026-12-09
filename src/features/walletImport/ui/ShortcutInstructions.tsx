import { CopyField } from './CopyField'

const FIELDS = [
  ['amount', 'Importe'],
  ['merchant', 'Comercio'],
  ['card', 'Tarjeta'],
  ['name', 'Nombre'],
] as const

/** Step-by-step setup of the iOS Shortcuts automation that posts every Apple Pay payment to Moni. */
export function ShortcutInstructions({ endpointUrl }: { endpointUrl: string }) {
  return (
    <section aria-labelledby="wallet-steps" className="flex flex-col gap-3 rounded-[20px] border border-line bg-card px-4 py-4">
      <h2 id="wallet-steps" className="font-display text-[17px] font-extrabold text-ink">
        Cómo armar el atajo en el iPhone
      </h2>
      <ol className="flex list-decimal flex-col gap-2 pl-5 text-[15px] leading-6 text-ink marker:font-bold">
        <li>
          Abrí la app <strong>Atajos</strong> y andá a <strong>Automatización</strong>.
        </li>
        <li>
          Tocá <strong>Nueva automatización</strong> y elegí <strong>Transacción</strong>.
        </li>
        <li>Elegí las tarjetas de Apple Pay que querés registrar en Moni.</li>
        <li>
          Marcá <strong>Ejecutar inmediatamente</strong> y tocá <strong>Siguiente</strong>.
        </li>
        <li>
          Agregá la acción <strong>Obtener contenido de URL</strong> y pegá esta URL:
          <div className="mt-1.5">
            <CopyField label="URL del atajo" value={endpointUrl} />
          </div>
        </li>
        <li>
          Tocá la flecha de la acción y poné <strong>Método: POST</strong>.
        </li>
        <li>
          En <strong>Encabezados</strong>, agregá uno: clave <code className="font-mono">x-moni-wallet-token</code>, valor{' '}
          <strong>tu código</strong>.
        </li>
        <li>
          En <strong>Cuerpo de la solicitud</strong> elegí <strong>JSON</strong> y agregá estos campos de texto:
          <ul className="mt-1 flex flex-col gap-0.5">
            {FIELDS.map(([key, input]) => (
              <li key={key}>
                <code className="font-mono">{key}</code> = Entrada del atajo › {input}
              </li>
            ))}
          </ul>
        </li>
        <li>
          Agregá la acción <strong>Obtener valor del diccionario</strong> con la clave{' '}
          <code className="font-mono">message</code>.
        </li>
        <li>
          Agregá la acción <strong>Mostrar notificación</strong> con ese valor. Listo.
        </li>
      </ol>
      <div className="flex flex-col gap-1 rounded-[14px] bg-sand px-3 py-2.5 text-[14px] leading-5 text-text-muted">
        <p>Si el iPhone avisa un pago rechazado, Moni igual puede recibirlo: borralo desde Actividad.</p>
        <p>Los pagos con Mercado Pago no se duplican.</p>
      </div>
    </section>
  )
}
