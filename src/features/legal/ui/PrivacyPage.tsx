import { APP_WEB_URL, getSupportEmail } from '@/features/support/domain/support'
import { Link } from 'react-router'
import { LegalLayout, LegalSection } from './LegalLayout'

const LAST_UPDATED = '18 de diciembre de 2026'

/** "Política de privacidad": qué datos guardamos y para qué. */
export function PrivacyPage() {
  const supportEmail = getSupportEmail()

  return (
    <LegalLayout title="Privacidad" subtitle={`Última actualización: ${LAST_UPDATED}`}>
      <LegalSection heading="Qué datos guardamos">
        <p>
          Guardamos lo que hace falta para que Moni funcione: tu nombre y foto (los que trae tu
          cuenta de Google o de Apple), tus gastos e ingresos, categorías, presupuestos, metas de
          ahorro, viajes y la información de los grupos de los que participás. Si usás el Asistente,
          no guardamos tu conversación; solo las notas cortas que se describen en "Memoria del
          Asistente", más abajo. Los datos de tu cuenta y de la app se alojan en Supabase, que nos
          provee la base de datos y el inicio de sesión. No usamos publicidad ni herramientas de
          analítica o seguimiento de terceros.
        </p>
      </LegalSection>

      <LegalSection heading="Cómo entrás a Moni">
        <p>
          Iniciás sesión con tu cuenta de Google o de Apple; no manejamos ni guardamos tu
          contraseña, eso lo hace Google o Apple.
        </p>
      </LegalSection>

      <LegalSection heading="Funciones con inteligencia artificial">
        <p>
          Cuando le sacás una foto a un ticket o subís una factura en foto o PDF, le escribís un
          gasto a Moni por WhatsApp o usás el Asistente, mandamos ese contenido a un proveedor
          externo de inteligencia artificial (Anthropic) para que lo interprete. La imagen o el PDF
          no se guardan: solo queda el gasto que vos confirmás. Un ticket puede incluir datos
          personales (nombres, dígitos de tarjeta, direcciones): revisalo antes de subirlo. No lo
          usamos para entrenar modelos de terceros ni lo compartimos con nadie más que ese proveedor
          y solo para responder tu pedido.
        </p>
        <p>
          Al dictar por voz, el reconocimiento lo puede hacer tu navegador o tu dispositivo, según
          su propia política. Si ese reconocimiento no está disponible o no funciona (Moni Plus),
          grabamos un audio corto y lo mandamos a un proveedor externo de transcripción (OpenAI)
          solo para convertirlo en texto. No lo guardamos nosotros más allá de lo necesario para
          procesarlo, y tu navegador sigue siendo la primera opción, gratis, en el resto de los
          casos.
        </p>
      </LegalSection>

      <LegalSection heading="Memoria del Asistente">
        <p>
          El Asistente puede guardar una nota corta cuando le contás algo sobre vos que sirve para
          próximas charlas (por ejemplo una meta, una preocupación o cómo preferís que te hable). Te
          avisa cuando lo hace. No guardamos tus conversaciones con el Asistente. Podés ver y borrar
          cada nota cuando quieras desde Configuración, y se eliminan junto con tu cuenta. Esas
          notas se mandan al proveedor externo de inteligencia artificial como parte de tu pedido al
          Asistente. También pueden usarse, junto con tu nombre y los datos de la notificación, para
          escribir las notificaciones que te manda Moni; en ese caso también pasan por el proveedor
          externo, aunque no le hayas pedido nada al Asistente en ese momento. Si activás «Ocultar
          detalles en la notificación», no usamos tus notas para escribirlas.
        </p>
      </LegalSection>

      <LegalSection heading="WhatsApp">
        <p>
          Si vinculás tu WhatsApp para cargar gastos escribiéndole a Moni, guardamos tu número
          asociado a tu cuenta y registramos los mensajes que le enviás (número y texto) para poder
          procesarlos. Los mensajes viajan por WhatsApp (Meta) y por el proveedor de mensajería que
          usamos para recibirlos. Podés desvincular tu número cuando quieras y se elimina junto con
          tu cuenta; el registro técnico de mensajes recibidos se elimina a pedido, como se explica
          en la página de eliminación de cuenta.
        </p>
      </LegalSection>

      <LegalSection heading="Mercado Pago">
        <p>
          Si conectás tu cuenta de Mercado Pago, leemos tus movimientos para ayudarte a cargarlos
          automáticamente. No vemos tu clave ni tus datos de tarjeta: esa parte la maneja Mercado
          Pago. Guardamos de forma cifrada el permiso de acceso que nos das, hasta que desconectes
          la cuenta o elimines la tuya.
        </p>
      </LegalSection>

      <LegalSection heading="Suscripción a Moni Plus">
        <p>
          En Android, la suscripción a Moni Plus se cobra y se gestiona a través de Google Play
          Billing; Google procesa tu pago y sus datos de facturación, que nosotros no vemos. Usamos
          RevenueCat como proveedor para procesar los datos de la compra: tu identificador de
          usuario de Moni y el estado de tu suscripción. RevenueCat y Google Play pueden tratar
          además datos de compra y de tu dispositivo o de la app, según sus propias políticas. En la
          versión web, el pago se hace con Mercado Pago.
        </p>
      </LegalSection>

      <LegalSection heading="Notificaciones">
        <p>
          Si activás las notificaciones, usamos ese permiso para avisarte cosas como vencimientos,
          resúmenes o movimientos de tus grupos. Para enviarlas guardamos el identificador de tu
          navegador o dispositivo que te da el servicio de notificaciones (y su tipo de navegador),
          y las entregan los servicios de notificaciones del propio navegador o sistema. Podés
          desactivarlas cuando quieras desde Configuración o desde los permisos de tu dispositivo.
        </p>
      </LegalSection>

      <LegalSection heading="Grupos compartidos">
        <p>
          Dentro de un grupo, las demás personas ven tu nombre, tu foto y los gastos que cargás ahí.
          No vemos razón para compartir esa información con nadie fuera del grupo.
        </p>
      </LegalSection>

      <LegalSection heading="Con quién compartimos datos">
        <p>
          No vendemos tus datos. Los compartimos solo con los proveedores que necesitamos para que
          Moni funcione (por ejemplo, el que aloja la base de datos, el que envía las notificaciones
          push, y los proveedores de inteligencia artificial, de Mercado Pago y de suscripciones
          mencionados arriba), y solo lo necesario para prestar ese servicio.
        </p>
      </LegalSection>

      <LegalSection heading="Tus datos son tuyos">
        <p>
          Podés exportar tus movimientos desde Configuración cuando quieras, y eliminar tu cuenta y
          tus datos desde Perfil &gt; Configuración &gt; Eliminar cuenta. Si no podés entrar a la
          app, mirá{' '}
          <Link to="/legal/eliminar-cuenta" className="font-bold text-ink underline">
            Eliminar tu cuenta y tus datos
          </Link>
          . Si estás en un grupo, lo que cargaste ahí queda visible para los demás hasta que se
          saldan las cuentas pendientes, como se explica en los Términos de uso.
        </p>
      </LegalSection>

      <LegalSection heading="Cambios en esta política">
        <p>
          Si cambiamos algo relevante de esta política, te avisamos dentro de la app antes de que
          entre en vigencia.
        </p>
      </LegalSection>

      <LegalSection heading="Contacto">
        <p>
          Cualquier duda sobre tus datos, escribinos desde{' '}
          <Link to="/soporte" className="font-bold text-ink underline">
            Ayuda y contacto
          </Link>{' '}
          dentro de la app{supportEmail ? ` o a ${supportEmail}` : ''}. Nuestro sitio es{' '}
          {APP_WEB_URL.replace('https://', '')}.
        </p>
      </LegalSection>
    </LegalLayout>
  )
}
