import { SHORTCUT_FILE, SHORTCUT_IMPORT_URL, SHORTCUT_NAME } from '../domain/shortcutWorkflow'
import { CopyField } from './CopyField'

const FIELDS = [
  ['amount', 'Cantidad'],
  ['merchant', 'Comercio'],
  ['card', 'Tarjeta o pase'],
  ['name', 'Nombre'],
] as const

/** Setup of the iOS Shortcut that posts every Apple Pay payment to Moni: one tap to install it, or the manual steps. */
export function ShortcutInstructions({ endpointUrl }: { endpointUrl: string }) {
  return (
    <section
      aria-labelledby="wallet-steps"
      className="flex flex-col gap-3 rounded-[20px] border border-line bg-card px-4 py-4"
    >
      <h2 id="wallet-steps" className="font-display text-[17px] font-extrabold text-ink">
        Instalar el atajo en el iPhone
      </h2>
      <ol className="flex list-decimal flex-col gap-2 pl-5 text-[15px] leading-6 text-ink marker:font-bold">
        <li>
          Copiá <strong>tu código</strong> (arriba). Se muestra una sola vez: si ya no lo ves,
          generá uno nuevo.
        </li>
        <li>
          Desde el iPhone, tocá <strong>Instalar atajo</strong> y después{' '}
          <strong>Agregar atajo</strong>. Cuando te lo pida, pegá tu código.
        </li>
        <li>
          Abrí el atajo en <strong>Atajos</strong>, tocá la flecha de <strong>Cuando se use</strong>{' '}
          y activá <strong>Automatización</strong>. Dejá{' '}
          <strong>Confirmar antes de ejecutar</strong> apagado.
        </li>
      </ol>
      <a
        href={SHORTCUT_IMPORT_URL}
        className="flex min-h-11 items-center justify-center rounded-full bg-ink px-5 text-[15px] font-bold text-canvas"
      >
        Instalar atajo
      </a>
      <p className="text-[13px] leading-5 text-text-muted">
        Si no se abre Atajos,{' '}
        <a href={`/${SHORTCUT_FILE}`} className="font-semibold underline">
          descargá el archivo
        </a>{' '}
        y abrilo desde Safari.
      </p>
      <p className="text-[13px] leading-5 text-text-muted">
        Si tu iPhone no incluye el disparador dentro del atajo, creá la automatización: Atajos ›
        Automatización › Nueva › Transacción › Ejecutar inmediatamente, y elegí «{SHORTCUT_NAME}».
      </p>
      <details className="rounded-[14px] bg-sand px-3 py-2.5">
        <summary className="cursor-pointer text-[14px] font-semibold text-ink">
          Prefiero armarlo a mano
        </summary>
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
            En <strong>Encabezados</strong>, agregá uno: clave{' '}
            <code className="font-mono">x-moni-wallet-token</code>, valor <strong>tu código</strong>
            .
          </li>
          <li>
            En <strong>Cuerpo de la solicitud</strong> elegí <strong>JSON</strong> y agregá estos
            campos de texto. Cada valor es una variable: tocá <strong>Entrada del atajo</strong>,
            cambiá el <strong>Tipo</strong> a <strong>Transacción</strong> y elegí:
            <ul className="mt-1 flex flex-col gap-0.5">
              {FIELDS.map(([key, input]) => (
                <li key={key}>
                  <code className="font-mono">{key}</code> = <strong>{input}</strong>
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
      </details>
      <div className="flex flex-col gap-1 rounded-[14px] bg-sand px-3 py-2.5 text-[14px] leading-5 text-text-muted">
        <p>
          Si el iPhone avisa un pago rechazado, Moni igual puede recibirlo: borralo desde Actividad.
        </p>
        <p>Los pagos con Mercado Pago no se duplican.</p>
      </div>
    </section>
  )
}
