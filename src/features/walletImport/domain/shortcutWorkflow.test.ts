// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  BODY_FIELDS,
  SHORTCUT_ENDPOINT,
  SHORTCUT_FILE,
  TOKEN_HEADER,
  buildWalletWorkflow,
} from './shortcutWorkflow'

const workflow = buildWalletWorkflow()
const actions = workflow.WFWorkflowActions
const request = actions.find(
  (a) => a.WFWorkflowActionIdentifier === 'is.workflow.actions.downloadurl',
)?.WFWorkflowActionParameters as {
  WFURL: string
  WFHTTPMethod: string
  WFHTTPBodyType: string
  WFHTTPHeaders: {
    Value: { WFDictionaryFieldValueItems: { WFKey: { Value: { string: string } } }[] }
  }
  WFJSONValues: {
    Value: { WFDictionaryFieldValueItems: { WFKey: { Value: { string: string } } }[] }
  }
}

describe('Apple Pay Shortcut workflow', () => {
  it('posts JSON to the production /pay address', () => {
    expect(request.WFURL).toBe(SHORTCUT_ENDPOINT)
    expect(request.WFHTTPMethod).toBe('POST')
    expect(request.WFHTTPBodyType).toBe('JSON')
  })

  it('sends the four fields Moni expects, fed by the Wallet transaction', () => {
    const items = request.WFJSONValues.Value.WFDictionaryFieldValueItems
    expect(items.map((i) => i.WFKey.Value.string)).toEqual(BODY_FIELDS.map((f) => f.key))
    expect(JSON.stringify(items)).toContain('WFWalletTransactionTrigger')
    for (const f of BODY_FIELDS) expect(JSON.stringify(items)).toContain(f.property)
  })

  it('never carries a code: it is asked for on import and sent in the personal-token header', () => {
    expect(
      request.WFHTTPHeaders.Value.WFDictionaryFieldValueItems.map((i) => i.WFKey.Value.string),
    ).toEqual([TOKEN_HEADER])
    const first = actions[0]
    expect(first?.WFWorkflowActionIdentifier).toBe('is.workflow.actions.gettext')
    expect(
      (first?.WFWorkflowActionParameters as { WFTextActionText: string }).WFTextActionText,
    ).toBe('')
    expect(workflow.WFWorkflowImportQuestions).toEqual([
      expect.objectContaining({ ActionIndex: 0, ParameterKey: 'WFTextActionText' }),
    ])
  })

  it('declares the Wallet transaction trigger and ends with the notification', () => {
    expect(workflow.WFWorkflowTriggers.map((t) => t.WFTriggerIdentifier)).toEqual([
      'WFWalletTransactionTrigger',
    ])
    expect(actions.at(-1)?.WFWorkflowActionIdentifier).toBe('is.workflow.actions.notification')
  })

  it('ships the signed file that the install button points to', () => {
    const file = resolve(__dirname, '../../../../public', SHORTCUT_FILE)
    expect(existsSync(file)).toBe(true)
    expect(readFileSync(file).length).toBeGreaterThan(1000)
  })
})
