// Maps database and network failures to short rioplatense messages that are safe to show in the UI.

import { OfflineError, OFFLINE_MESSAGE } from './offline'

/**
 * The action needs Moni Plus (free plan). Raised from the database RPCs (`plus_required`, SQLSTATE 54000) and from
 * the AI Edge Functions (HTTP 402 with `{ error: 'plus_required' }`). The UI turns it into the Plus upsell; the
 * server is the source of truth, the client gate is only UX.
 */
export class PlusRequiredError extends Error {
  constructor() {
    super('plus_required')
    this.name = 'PlusRequiredError'
  }
}

export const PLUS_REQUIRED_CODE = 'plus_required'

/** True for a PlusRequiredError or any error whose message carries the `plus_required` marker. */
export function isPlusRequired(error: unknown): boolean {
  if (error instanceof PlusRequiredError) return true
  if (typeof error !== 'object' || error === null) return false
  const { message } = error as { message?: unknown }
  return typeof message === 'string' && message.includes(PLUS_REQUIRED_CODE)
}

/** Converts a PostgREST error carrying `plus_required` into a PlusRequiredError; any other error passes through. */
export function mapPlusRequired<T>(error: T): T | PlusRequiredError {
  return isPlusRequired(error) ? new PlusRequiredError() : error
}

const MESSAGES: Record<string, string> = {
  invalid_confirmation: 'Escribí ELIMINAR tal cual para confirmar.',
  store_subscription_active:
    'Tu suscripción de Moni Plus es de la App Store o de Google Play y no se puede cancelar desde acá. Cancelala desde tu tienda y volvé a intentar.',
  subscription_cancel_failed:
    'No pudimos cancelar tu suscripción de Moni Plus, así que no eliminamos nada. Probá de nuevo en un rato.',
  result_unknown:
    'No pudimos confirmar si tu cuenta se eliminó (se cortó la conexión). Revisá tu internet y tocá de nuevo: antes de hacer nada, verificamos si ya se eliminó.',
  deletion_failed: 'No pudimos eliminar tu cuenta. No se borró nada a medias: probá de nuevo en un rato.',
  plus_required: 'Esto es parte de Moni Plus. Con un código de acceso lo activás en un toque.',
  already_subscribed: 'Ya tenés una suscripción activa a Moni Plus.',
  too_many_requests: 'Esperá un minuto antes de intentar de nuevo.',
  action_throttled: 'Esperá unos segundos antes de hacer otro cambio en tu suscripción.',
  payment_provider_unavailable:
    'Mercado Pago no responde en este momento. Probá de nuevo en un ratito.',
  payment_provider_error: 'No pudimos iniciar el pago con Mercado Pago. Probá de nuevo en un rato.',
  server_misconfigured: 'El pago con Mercado Pago no está disponible por ahora.',
  consent_required: 'Para vincular Mercado Pago tenés que aceptar el aviso de datos.',
  rate_limited: 'Ya sincronizaste hace poco. Probá de nuevo en unos minutos.',
  needs_reconnect: 'Hay que volver a vincular tu cuenta de Mercado Pago para seguir importando.',
  not_connected: 'No tenés Mercado Pago vinculado.',
  not_active: 'La importación de Mercado Pago está en pausa. Probá de nuevo en un rato.',
  mp_import_unavailable: 'No pudimos conectar con Mercado Pago. Probá de nuevo en un rato.',
  billing_unavailable: 'No pudimos conectar con tu suscripción. Probá de nuevo en un rato.',
  email_required: 'Tu cuenta necesita un email para suscribirse.',
  promo_invalid: 'Ese código no es válido. Revisalo y probá de nuevo.',
  promo_already_used: 'Ya usaste ese código y su período terminó.',
  account_not_found: 'La cuenta elegida no existe.',
  fx_choice_not_found: 'Ese pago ya no está pendiente. Actualizá la pantalla.',
  pending_payment_not_found: 'Ese pago ya no está pendiente. Actualizá la pantalla.',
  card_required: 'Este pago no trae el nombre de la tarjeta: cargalo en una cuenta que elijas.',
  no_category: 'Creá una categoría de gastos para poder cargar este pago.',
  fx_movement_changed:
    'Ese movimiento cambió desde que lo registré, así que no lo pasé a dólares. Si querés, editalo desde Actividad.',
  category_not_found: 'La categoría elegida no existe.',
  category_kind_mismatch: 'La categoría no corresponde al tipo de movimiento.',
  category_archived: 'Esa categoría está archivada. Elegí otra.',
  account_archived: 'No podés cargar movimientos en una cuenta archivada.',
  voided_row_is_immutable: 'Este movimiento está anulado y ya no se puede modificar.',
  not_authenticated: 'Tu sesión venció. Volvé a ingresar.',
  not_group_member: 'No sos parte de este grupo.',
  group_archived: 'Este grupo está archivado.',
  invalid_group_name: 'Ponele un nombre al grupo (hasta 60 caracteres).',
  invalid_group_kind: 'Elegí un tipo de grupo válido.',
  invite_limit_reached: 'Ya hay 5 invitaciones activas. Anulá una o esperá a que venza.',
  personal_invite_limit: 'Ya hay 3 enlaces personales activos. Anulá uno o esperá a que venza.',
  invite_invalid: 'Ese código no es válido o la invitación ya no está disponible. Pedí una nueva.',
  too_many_attempts: 'Demasiados intentos fallidos. Probá de nuevo en una hora.',
  invite_expired: 'Esa invitación venció. Pedí una nueva.',
  invite_revoked: 'Esa invitación fue anulada. Pedí una nueva.',
  invite_exhausted: 'Esa invitación ya se usó el máximo de veces. Pedí una nueva.',
  not_a_home_group: 'Los gastos recurrentes son para grupos de Hogar.',
  recurring_not_found: 'Ese gasto recurrente ya no existe.',
  recurring_removed: 'Ese gasto recurrente fue eliminado.',
  recurring_paused: 'Ese gasto recurrente está en pausa. Reanudalo para registrarlo.',
  recurring_limit: 'Ya hay muchos gastos recurrentes en este grupo.',
  occurrence_skipped: 'Ese período se omitió.',
  occurrence_resolved: 'Ese período ya fue resuelto.',
  split_changed: 'Alguien del reparto ya no está en el grupo. Editá el gasto recurrente y ajustá los porcentajes.',
  savings_funded_locked: 'Este gasto salió de tus ahorros: para cambiar el importe o la cuenta, eliminalo y cargalo de nuevo.',
  booking_has_payments: 'Esta reserva tiene pagos: cancelala, o eliminá primero esos gastos.',
  fx_rate_required: 'Poné la cotización del dólar para registrarlo en pesos.',
  account_required: 'Elegí el medio de pago.',
  ahorro_currency_mismatch: 'Los ahorros tienen que estar en la misma moneda que el gasto.',
  booking_trip_mismatch: 'Ese gasto es de otro viaje.',
  booking_not_found: 'No encontramos esa reserva.',
  trip_not_found: 'No encontramos ese viaje.',
  rate_already_set: 'Este gasto ya tiene su cotización: queda fija.',
  rate_not_needed: 'Este gasto ya está en la moneda del viaje.',
  invalid_rate: 'Poné una cotización mayor a cero.',
  group_not_available: 'Ese grupo no está disponible: restauralo primero.',
  group_not_removed: 'Primero quitá este grupo de tu lista.',
  invitee_needs_plus: 'Esa persona necesita Moni Plus para sumarse a este grupo.',
  not_a_contact: 'Esa persona no está en tus contactos de Moni.',
  contact_blocked: 'Bloqueaste a esta persona. Desbloqueala para invitarla.',
  invitation_unavailable: 'No se puede invitar a esta persona ahora.',
  invitation_not_found: 'Esa invitación ya no existe.',
  invitation_resolved: 'Esa invitación ya fue respondida o cancelada.',
  invitations_limit: 'Este grupo ya tiene muchas invitaciones pendientes. Esperá a que respondan.',
  invitations_throttled: 'Ya invitaste a esta persona varias veces hoy. Probá de nuevo mañana.',
  already_member: 'Esa persona ya es parte del grupo.',
  request_not_found: 'Esa solicitud ya no existe.',
  request_resolved: 'Esa solicitud ya fue respondida.',
  requests_limit: 'Este grupo ya tiene muchas solicitudes pendientes. Pedile a un administrador que las revise.',
  requests_throttled: 'Ya pediste entrar varias veces a este grupo hoy. Probá de nuevo mañana.',
  group_has_open_balances:
    'Todavía hay deudas pendientes en el grupo. Saldalas antes de eliminarlo para todos.',
  open_payment_reports:
    'Hay pagos sin confirmar en el grupo. Confirmalos o rechazalos antes de eliminarlo para todos.',
  name_mismatch: 'El nombre no coincide. Escribí el nombre del grupo tal cual para confirmar.',
  not_group_admin: 'Solo los administradores del grupo pueden hacer esto.',
  last_admin: 'Sos la única persona administradora. Nombrá a otra como administradora antes de salir.',
  invalid_role: 'Ese rol no es válido.',
  balance_not_zero:
    'No podés salir del grupo mientras tengas saldo pendiente. Saldá las cuentas primero.',
  invalid_amount: 'Ingresá un monto válido mayor a cero.',
  fx_unavailable: 'Todavía no tenemos la cotización del dólar. Probá de nuevo en unos minutos.',
  invalid_description: 'Escribí una descripción de hasta 120 caracteres.',
  template_not_found: 'La categoría elegida no existe.',
  invalid_split_method: 'Elegí cómo dividir el gasto.',
  invalid_participants: 'Elegí al menos una persona para dividir el gasto, sin repetidos.',
  participant_not_member: 'Todas las personas elegidas tienen que ser parte del grupo.',
  payer_not_member: 'Quien pagó tiene que ser parte del grupo.',
  percents_must_sum_100: 'Los porcentajes tienen que sumar 100.',
  invalid_percent: 'Revisá los porcentajes: tienen que ser mayores a cero y con hasta 2 decimales.',
  payer_account_requires_payer: 'Solo quien pagó puede descontar el gasto de su cuenta.',
  split_mismatch: 'La división no coincide con el monto. Probá de nuevo.',
  expense_not_found: 'El gasto compartido no existe.',
  settlement_not_found: 'La compensación no existe.',
  not_allowed: 'No tenés permiso para hacer eso.',
  guest_name_taken: 'Ya hay alguien con ese nombre en el grupo.',
  invalid_guest: 'Escribí un nombre de hasta 40 caracteres.',
  guest_not_found: 'Esa persona ya no está en el grupo.',
  guest_has_history:
    'Esa persona ya participó en gastos del grupo, así que no se puede quitar. Podés vincularla con una cuenta de Moni.',
  guest_link_conflict:
    'Esa persona tiene pagos registrados con esa cuenta. Revisalos antes de vincularla.',
  'Bucket not found': 'Las fotos todavía no están disponibles. Probá de nuevo más tarde.',
  'exceeded the maximum allowed size': 'Esa imagen pesa demasiado. Probá con una más chica.',
  'mime type': 'Elegí una imagen JPG, PNG o WebP.',
  expense_has_payments:
    'Este grupo ya tiene pagos registrados después de este gasto. Anulá esos pagos y probá de nuevo.',
  transaction_in_trip: 'Este gasto pertenece a un viaje. Sacalo del viaje antes de compartirlo.',
  transaction_is_installment: 'Los gastos en cuotas no se pueden compartir.',
  transaction_not_found: 'Ese gasto ya no está disponible. Actualizá la pantalla.',
  expense_group_mismatch: 'Ese gasto es de otro grupo.',
  only_payer_can_convert: 'Solo quien pagó puede pasar este gasto a individual.',
  invalid_replacement: 'No pudimos cambiar el gasto. Probá de nuevo.',
  photo_type: 'Elegí una imagen JPG, PNG o WebP.',
  photo_too_big: 'Esa imagen pesa demasiado. Probá con una de hasta 15 MB.',
  photo_unreadable: 'No pudimos leer esa imagen. Probá con otra.',
  photo_not_found: 'No encontramos la foto que se subió. Probá de nuevo.',
  invalid_photo_path: 'No pudimos guardar la foto. Probá de nuevo.',
  account_requires_party: 'Solo podés usar una cuenta tuya en un pago en el que participás vos.',
  person_not_in_group: 'Todas las personas tienen que ser parte del grupo.',
  parts_do_not_add_up: 'Lo que pagó y lo que debe cada persona tiene que sumar el monto del gasto.',
  invalid_parts: 'Revisá cuánto pagó y cuánto le toca a cada persona.',
  participant_left: 'No se puede anular: alguien que participó ya salió del grupo.',
  invalid_settlement_target: 'Elegí a otra persona del grupo para saldar.',
  invalid_note: 'El nombre puede tener hasta 200 caracteres.',
  no_debt: 'Esa deuda ya no está pendiente. Actualizá la pantalla.',
  reminder_too_soon: 'Ya le recordaste este pago hoy. Probá de nuevo mañana.',
  report_already_open: 'Ya informaste este pago: esperá a que lo confirmen.',
  debt_already_settled: 'Esa deuda ya estaba saldada: no registramos nada de más.',
  report_not_open: 'Este pago ya fue resuelto.',
  report_not_found: 'No encontramos ese pago.',
  invalid_transfer_data: 'Los datos para transferir no son válidos. Revisá el alias o el CBU/CVU.',
  not_settlement_receiver: 'Solo quien recibe el pago puede registrarlo.',
  invalid_period: 'El período elegido no es válido. Probá con un rango de hasta 400 días.',
  budgets_owner_category_active_key: 'Esa categoría ya tiene un límite por mes.',
  invite_code_unavailable: 'No pudimos generar el código. Probá de nuevo.',
  profile_not_found: 'No encontramos tu perfil. Cerrá sesión y volvé a entrar.',
  no_categories: 'Elegí al menos una categoría.',
  too_many_goals: 'Elegí hasta 10 objetivos.',
  invalid_goal: 'Revisá los objetivos elegidos.',
  invalid_currency: 'Esa moneda todavía no está disponible.',
  invalid_custom_category: 'Revisá las categorías que creaste: nombre, ícono y color.',
  invalid_custom_categories: 'Podés crear hasta 20 categorías en este paso.',
  invalid_installments: 'Elegí entre 2 y 60 cuotas.',
  invalid_installment_number:
    'La cuota en la que vas tiene que estar entre 1 y el total de cuotas.',
  not_a_credit_card: 'Elegí una tarjeta de crédito.',
  card_not_configured: 'Cargá el día de cierre y de vencimiento de la tarjeta para usar cuotas.',
  invalid_statement:
    'Ese resumen no es válido para esta tarjeta. Elegí uno cercano a la fecha de compra.',
  invalid_date: 'La fecha no es válida.',
  not_enough_savings: 'No tenés tanto ahorrado en esa moneda.',
  not_enough_saved_in_account: 'Esa cuenta no tiene tanto ahorro reservado.',
  would_go_negative: 'No se puede eliminar: tus ahorros quedarían en negativo.',
  invalid_account: 'Esa cuenta no sirve para este ahorro.',
  entry_voided: 'Ese movimiento ya estaba eliminado.',
  not_enough_free_money:
    'No alcanza el dinero libre de esa cuenta. Bajá el importe o liberá parte de otra reserva.',
  withdraw_exceeds_reserve: 'La meta no tiene tanto dinero reservado.',
  goal_not_found: 'No encontramos esa meta.',
  goal_archived: 'La meta está archivada. Reactivala para usarla.',
  goal_not_active: 'La meta tiene que estar activa para sumarle dinero.',
  release_required: 'Para archivar la meta hay que liberar el dinero reservado.',
  reserve_would_be_negative: 'Ese aporte ya se retiró en parte: no se puede anular.',
  invalid_savings_account: 'Las metas se guardan en efectivo, bancos o billeteras, no en tarjetas.',
  invalid_frequency: 'Elegí cada cuánto querés ahorrar.',
  movement_not_found: 'No encontramos ese movimiento.',
  fixed_expense_not_found: 'No encontramos ese gasto fijo.',
  fixed_expense_removed: 'Reactivá el seguimiento para poder editarlo.',
  occurrence_not_found: 'No encontramos ese vencimiento.',
  payment_not_found: 'No encontramos ese pago.',
  already_resolved: 'Ese vencimiento ya fue resuelto. Actualizá la pantalla.',
  invalid_status: 'Ese estado no es válido.',
  invalid_transition: 'Ese cambio no se puede hacer en el estado actual.',
  subscription_not_found: 'No encontramos esa suscripción.',
  subscription_cancelled: 'Reactivá la suscripción para poder editarla.',
  charge_not_found: 'No encontramos ese cobro.',
  invalid_link: 'Ese gasto no se puede vincular a este cobro.',
  invalid_opening_source: 'Elegí de dónde viene esa plata.',
  invalid_opening_kind: 'Esta opción no está disponible para ese tipo de cuenta.',
  nothing_to_classify: 'Este medio no tiene un saldo inicial para clasificar.',
  category_required: 'Elegí una categoría para el ingreso.',
  plan_not_found: 'La compra en cuotas no existe o ya está anulada.',
  plan_voided: 'Esta compra en cuotas está anulada, no se puede modificar.',
  installment_not_found: 'No encontramos esa cuota. Actualizá la pantalla.',
  installment_not_due: 'Esa cuota todavía no se puede confirmar: el resumen no cerró.',
  installment_managed_by_plan: 'Las cuotas se anulan desde la compra completa.',
  ai_quota_exceeded:
    'Llegaste al límite de cargas con Moni por hoy. Probá mañana o cargalo a mano.',
  ai_unavailable: 'Moni no pudo entender eso ahora. Probá de nuevo en un ratito o cargalo a mano.',
  invalid_request: 'No pudimos entender ese texto. Probá con algo más corto (hasta 500 letras).',
  unsupported_currency: 'Moni todavía no puede convertir esa moneda. Cargalo a mano.',
  rate_unavailable:
    'No pudimos traer la cotización para convertir el ticket. Probá de nuevo o cargalo a mano.',
  receipt_unreadable:
    'No pudimos leer el total de la factura. Probá con otra foto, de cerca y con buena luz, o cargalo a mano.',
  invalid_image: 'Esa imagen no se puede usar. Probá con una foto en JPG, PNG o WEBP.',
  image_too_large: 'La foto es demasiado pesada. Probá con otra.',
  image_not_readable: 'No pudimos abrir esa foto. Probá con otra.',
  pdf_too_large: 'El PDF pesa demasiado (máximo 5 MB). Probá con otro o con una foto.',
  pdf_not_readable: 'No pudimos abrir ese PDF. Probá con otro o con una foto.',
  unsupported_file: 'Ese archivo no se puede usar. Subí un PDF o una imagen JPG, PNG o WEBP.',
  pdf_too_many_pages: 'El PDF tiene demasiadas páginas. Subí solo la factura o sacale una foto.',
}

const CONSTRAINT_MESSAGES: Record<string, string> = {
  accounts_opening_balance_check:
    'El saldo inicial no es válido para este tipo de cuenta: una tarjeta empieza con deuda y las demás con saldo cero o más.',
  accounts_kind_check: 'Elegí un tipo de cuenta válido.',
}

const FALLBACK = 'Algo salió mal. Probá de nuevo en un rato.'

/** Raised when INVITING someone who, on the free plan, is already in a group or trip (the server stops it before anything is created). */
export function isInviteeNeedsPlus(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const { message } = error as { message?: unknown }
  return typeof message === 'string' && message.includes('invitee_needs_plus')
}

/** Like toUserMessage, for the person who is trying to JOIN a group or trip: the free plan allows being in one at a time. */
export function joinErrorMessage(error: unknown): string {
  if (isPlusRequired(error)) return 'Con Moni Free solo podés estar en un grupo o viaje a la vez. Con Moni Plus te sumás a todos los que quieras.'
  return toUserMessage(error)
}

export function toUserMessage(error: unknown): string {
  if (error instanceof OfflineError) return OFFLINE_MESSAGE
  if (typeof error !== 'object' || error === null) return FALLBACK
  const { message, code } = error as { message?: unknown; code?: unknown }
  if (typeof message === 'string') {
    const known = Object.keys(MESSAGES).find((key) => message.includes(key))
    if (known) return MESSAGES[known] ?? FALLBACK
  }
  if (typeof message === 'string') {
    const constraint = Object.keys(CONSTRAINT_MESSAGES).find((key) => message.includes(key))
    if (constraint) return CONSTRAINT_MESSAGES[constraint] ?? FALLBACK
  }
  if (code === '23505') return 'Ya existe un elemento con ese nombre.'
  if (code === '42501') return 'No tenés permiso para hacer eso.'
  // PostgREST: the function the screen calls is not in the database yet (its migration has not been applied).
  if (code === 'PGRST202') {
    return 'Esta sección todavía no está habilitada en la base de datos: falta aplicar su migración.'
  }
  return FALLBACK
}
