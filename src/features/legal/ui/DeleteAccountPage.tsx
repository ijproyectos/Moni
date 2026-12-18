import { getSupportEmail } from '@/features/support/domain/support'
import { LegalLayout, LegalSection } from './LegalLayout'

const LAST_UPDATED = '18 de diciembre de 2026'

/** Shown instead of the address while this build has no support email configured (VITE_SUPPORT_EMAIL). */
export const NO_CONTACT_YET = 'El contacto se publica antes del lanzamiento.'

/**
 * "Eliminar tu cuenta y tus datos": the public page Google Play asks for (Data safety > data deletion URL). It is reachable without
 * sesión. What it says mirrors supabase/functions/delete-account and supabase/migrations/20261210000000_delete_account.sql; keep
 * them in sync when either changes.
 */
export function DeleteAccountPage() {
  const supportEmail = getSupportEmail()

  return (
    <LegalLayout
      title="Eliminar tu cuenta y tus datos"
      subtitle={`Última actualización: ${LAST_UPDATED}`}
    >
      <LegalSection heading="Cómo eliminar tu cuenta desde la app">
        <ol className="flex list-decimal flex-col gap-1 pl-5">
          <li>Abrí Moni e iniciá sesión.</li>
          <li>Entrá a Perfil y después a Configuración.</li>
          <li>Al final de la pantalla, tocá «Eliminar cuenta».</li>
          <li>
            Confirmá con «Eliminar mi cuenta» y escribí la palabra ELIMINAR cuando te la pida.
          </li>
        </ol>
        <p>
          La eliminación se hace en ese momento y no se puede deshacer. Si tenés una suscripción a
          Moni Plus contratada por Google Play o App Store, primero cancelala desde la tienda: Moni
          no puede cancelarla por vos y no elimina la cuenta mientras siga activa. Si tenés una
          suscripción por Mercado Pago, la cancelamos nosotros como primer paso; si no se puede
          cancelar, no se borra nada y podés volver a intentarlo.
        </p>
      </LegalSection>

      <LegalSection heading="Qué se elimina">
        <p>Al eliminar tu cuenta se borran de forma permanente:</p>
        <ul className="flex list-disc flex-col gap-1 pl-5">
          <li>Tu cuenta de acceso y tu perfil (nombre y foto).</li>
          <li>
            Tus movimientos, medios de pago, ahorros, metas, viajes personales, categorías, avisos y
            preferencias.
          </li>
          <li>Las notas que guardó el Asistente sobre vos.</li>
          <li>
            Tus suscripciones push (los dispositivos registrados para recibir notificaciones).
          </li>
          <li>
            Tus vinculaciones con servicios externos: la conexión con Mercado Pago y el vínculo con
            tu WhatsApp.
          </li>
          <li>El registro de tus suscripciones y pagos de Moni Plus y tus consultas de soporte.</li>
          <li>Los archivos personales que hayas subido a Moni.</li>
        </ul>
        <p>
          Tampoco se conserva tu sesión: después de eliminar la cuenta la app te lleva a la pantalla
          de bienvenida.
        </p>
      </LegalSection>

      <LegalSection heading="Qué puede quedar">
        <ul className="flex list-disc flex-col gap-1 pl-5">
          <li>
            Grupos y viajes compartidos: lo que cargaste ahí (gastos, pagos y liquidaciones) pasa a
            nombre de «Ex integrante», una cuenta vacía sin tu nombre ni tu correo, para que los
            saldos y el historial de las demás personas no cambien. Las demás personas ven que
            dejaste el grupo. Si eras la única administradora y quedan integrantes, la
            administración pasa a quien lleva más tiempo en el grupo. Las fotos que subiste a grupos
            que siguen quedan en el grupo, sin figurar a tu nombre.
          </li>
          <li>
            Los grupos que quedan sin integrantes se eliminan completos (o se archivan, si alguien
            conserva movimientos propios ligados a ellos).
          </li>
          <li>
            Registro técnico de WhatsApp: si vinculaste tu número, los mensajes que le enviaste a
            Moni (tu número y el texto) se eliminan junto con tu cuenta. Si escribiste desde un
            número que nunca vinculaste, no podemos asociarlo a una cuenta: podés pedir que lo
            eliminemos por correo, como se explica abajo.
          </li>
          <li>
            Proveedores externos (por ejemplo Google Play, RevenueCat, Mercado Pago, WhatsApp y los
            proveedores de inteligencia artificial): Moni no borra los datos que ellos hayan tratado
            por su cuenta; se rigen por sus propias políticas.
          </li>
          <li>
            Copias de seguridad y obligaciones legales de conservación: plazos de retención a
            completar por el titular antes del lanzamiento.
          </li>
        </ul>
      </LegalSection>

      <LegalSection heading="Si no podés entrar a la app">
        {supportEmail ? (
          <p>
            Escribinos a{' '}
            <a href={`mailto:${supportEmail}`} className="font-bold text-ink underline">
              {supportEmail}
            </a>{' '}
            desde el correo de tu cuenta de Google o de Apple, con el asunto «Eliminar mi cuenta».
            Verificamos que seas la persona titular de la cuenta y la eliminamos con el mismo
            procedimiento que la app.
          </p>
        ) : (
          <p>{NO_CONTACT_YET}</p>
        )}
      </LegalSection>
    </LegalLayout>
  )
}
