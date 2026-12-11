/**
 * The iOS Shortcut that sends every Apple Pay payment to Moni, as the property list Shortcuts imports. It mirrors a shortcut
 * built by hand on iOS: the Wallet "Transaction" trigger is part of the file, the person's code is asked for at import time
 * (an import question on a Text action) and never travels in the file. scripts/build-wallet-shortcut.mjs turns this into the
 * signed file served from /public.
 *
 * No imports on purpose: the build script loads this file directly with Node.
 */

export const SHORTCUT_ENDPOINT = 'https://ij-moni.netlify.app/pay'
export const TOKEN_HEADER = 'x-moni-wallet-token'
export const SHORTCUT_FILE = 'Moni-Apple-Pay.shortcut'
export const SHORTCUT_NAME = 'Moni Apple Pay'
export const SHORTCUT_ORIGIN = 'https://ij-moni.netlify.app'

/**
 * Opens the Shortcuts app on the "Add shortcut" screen for the published file. A custom-scheme link works from an installed
 * PWA too, where a plain link to a file would just stay inside the app.
 */
export const SHORTCUT_IMPORT_URL = `shortcuts://import-shortcut?url=${encodeURIComponent(`${SHORTCUT_ORIGIN}/${SHORTCUT_FILE}`)}&name=${encodeURIComponent(SHORTCUT_NAME)}`
export const TOKEN_QUESTION = 'Pegá tu código de Moni (Configuración › Apple Pay)'

const TRIGGER = 'WFWalletTransactionTrigger'
const OBJECT_MARK = '￼'

// Fixed ids: the build is reproducible and the actions reference each other.
const TOKEN_ACTION_ID = 'B5E1F0A2-6C1D-4B58-9E0B-3D7A1C2F4A10'
const REQUEST_ACTION_ID = 'B5E1F0A2-6C1D-4B58-9E0B-3D7A1C2F4A20'
const MESSAGE_ACTION_ID = 'B5E1F0A2-6C1D-4B58-9E0B-3D7A1C2F4A30'
const TRIGGER_ID = 'B5E1F0A2-6C1D-4B58-9E0B-3D7A1C2F4A40'

/** Body field sent to Moni → the property of the Wallet transaction that feeds it (internal, English names). */
export const BODY_FIELDS = [
  { key: 'amount', property: 'Amount' },
  { key: 'merchant', property: 'Merchant' },
  { key: 'card', property: 'Card or Pass' },
  { key: 'name', property: 'Name', userInfo: 'WFItemName' },
] as const

function text(value: string) {
  return { Value: { string: value }, WFSerializationType: 'WFTextTokenString' }
}

function attachment(attached: Record<string, unknown>) {
  return {
    Value: { string: OBJECT_MARK, attachmentsByRange: { '{0, 1}': attached } },
    WFSerializationType: 'WFTextTokenString',
  }
}

function field(key: string, value: unknown) {
  return { WFItemType: 0, WFKey: text(key), WFValue: value }
}

function dictionary(items: unknown[]) {
  return {
    Value: { WFDictionaryFieldValueItems: items },
    WFSerializationType: 'WFDictionaryFieldValue',
  }
}

export function buildWalletWorkflow() {
  const bodyItems = BODY_FIELDS.map((f) => {
    const aggrandizement: Record<string, string> = {
      Type: 'WFPropertyVariableAggrandizement',
      PropertyName: f.property,
    }
    if ('userInfo' in f) aggrandizement.PropertyUserInfo = f.userInfo
    return field(
      f.key,
      attachment({
        Type: 'TriggerOutput',
        TriggerIdentifier: TRIGGER,
        Aggrandizements: [aggrandizement],
      }),
    )
  })
  const tokenValue = attachment({
    Type: 'ActionOutput',
    OutputUUID: TOKEN_ACTION_ID,
    OutputName: 'Texto',
  })

  return {
    WFWorkflowClientVersion: '5114.0.8.3',
    WFWorkflowMinimumClientVersion: 900,
    WFWorkflowMinimumClientVersionString: '900',
    WFWorkflowHasOutputFallback: false,
    WFWorkflowIcon: { WFWorkflowIconStartColor: 2071128575, WFWorkflowIconGlyphNumber: 61440 },
    WFWorkflowInputContentItemClasses: ['WFStringContentItem'],
    WFWorkflowTypes: ['WFWorkflowTypeShowInSearch'],
    WFQuickActionSurfaces: [],
    WFWorkflowTriggers: [
      {
        WFTriggerIdentifier: TRIGGER,
        WFTriggerUUID: TRIGGER_ID,
        WFTriggerSerializedParameters: {},
      },
    ],
    // Shortcuts asks this when the shortcut is added and writes the answer into the first Text action.
    WFWorkflowImportQuestions: [
      {
        Category: 'Parameter',
        ActionIndex: 0,
        ParameterKey: 'WFTextActionText',
        Text: TOKEN_QUESTION,
        DefaultValue: '',
      },
    ],
    WFWorkflowActions: [
      {
        WFWorkflowActionIdentifier: 'is.workflow.actions.gettext',
        WFWorkflowActionParameters: { WFTextActionText: '', UUID: TOKEN_ACTION_ID },
      },
      {
        WFWorkflowActionIdentifier: 'is.workflow.actions.downloadurl',
        WFWorkflowActionParameters: {
          WFURL: SHORTCUT_ENDPOINT,
          WFHTTPMethod: 'POST',
          WFHTTPBodyType: 'JSON',
          ShowHeaders: true,
          WFHTTPHeaders: dictionary([field(TOKEN_HEADER, tokenValue)]),
          WFJSONValues: dictionary(bodyItems),
          UUID: REQUEST_ACTION_ID,
        },
      },
      {
        WFWorkflowActionIdentifier: 'is.workflow.actions.getvalueforkey',
        WFWorkflowActionParameters: {
          WFDictionaryKey: 'message',
          WFInput: {
            Value: {
              Type: 'ActionOutput',
              OutputUUID: REQUEST_ACTION_ID,
              OutputName: 'Contenido de URL',
            },
            WFSerializationType: 'WFTextTokenAttachment',
          },
          UUID: MESSAGE_ACTION_ID,
        },
      },
      {
        WFWorkflowActionIdentifier: 'is.workflow.actions.notification',
        WFWorkflowActionParameters: {
          WFNotificationActionBody: attachment({
            Type: 'ActionOutput',
            OutputUUID: MESSAGE_ACTION_ID,
            OutputName: 'Valor del diccionario',
          }),
          UUID: 'B5E1F0A2-6C1D-4B58-9E0B-3D7A1C2F4A50',
        },
      },
    ],
  }
}
