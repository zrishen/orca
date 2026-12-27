import { describe, expect, it } from 'vitest'
import { OMP_SESSION_OPTION_CATALOG } from '../catalog-providers/agent-session-option-catalog-omp'
import {
  catalogModelsFromModelDiscovery,
  mergeDiscoveredCatalogModels
} from '../../../native-chat/input/session-options/native-chat-discovered-catalog-models'
import { parseOmpModelEfforts, parseOmpModelList } from './omp-model-list-probe'

const SAMPLE_OMP_MODELS_JSON = JSON.stringify({
  models: [
    {
      provider: 'commandcode',
      id: 'deepseek/deepseek-v4.1-flash',
      selector: 'commandcode/deepseek/deepseek-v4.1-flash',
      name: 'DeepSeek V4.1 Flash',
      contextWindow: 131072,
      reasoning: true,
      thinking: ['low', 'high', 'max']
    },
    {
      provider: 'commandcode',
      id: 'acme/dedup-model',
      selector: 'commandcode/acme/dedup-model',
      name: 'Dedup Model',
      reasoning: true,
      thinking: ['off', 'low', 'auto', 'low']
    },
    {
      provider: 'commandcode',
      id: 'acme/non-reasoning',
      selector: 'commandcode/acme/non-reasoning',
      name: 'Non Reasoning',
      reasoning: false,
      thinking: null
    },
    {
      provider: 'commandcode',
      id: 'acme/empty-thinking',
      selector: 'commandcode/acme/empty-thinking',
      name: 'Empty Thinking',
      reasoning: true,
      thinking: []
    },
    {
      provider: 'legacy',
      id: 'old-model',
      selector: 'legacy/old-model',
      name: 'Old Model'
    }
  ]
})

describe('omp models --json thinking parser', () => {
  it('parses per-model thinking efforts, known-empty models, and legacy rows without thinking', () => {
    const models = parseOmpModelList(SAMPLE_OMP_MODELS_JSON)
    expect(models).toEqual([
      {
        id: 'commandcode/deepseek/deepseek-v4.1-flash',
        label: 'DeepSeek V4.1 Flash',
        description: 'commandcode',
        contextWindowTokens: 131072,
        thinkingLevels: [
          { id: 'off', label: 'Off' },
          { id: 'auto', label: 'Auto' },
          { id: 'low', label: 'Low' },
          { id: 'high', label: 'High' },
          { id: 'max', label: 'Max' }
        ]
      },
      {
        id: 'commandcode/acme/dedup-model',
        label: 'Dedup Model',
        description: 'commandcode',
        thinkingLevels: [
          { id: 'off', label: 'Off' },
          { id: 'auto', label: 'Auto' },
          { id: 'low', label: 'Low' }
        ]
      },
      {
        id: 'commandcode/acme/non-reasoning',
        label: 'Non Reasoning',
        description: 'commandcode'
      },
      {
        id: 'commandcode/acme/empty-thinking',
        label: 'Empty Thinking',
        description: 'commandcode'
      },
      {
        id: 'legacy/old-model',
        label: 'Old Model',
        description: 'legacy'
      }
    ])

    const efforts = parseOmpModelEfforts(SAMPLE_OMP_MODELS_JSON)
    expect(efforts.get('commandcode/deepseek/deepseek-v4.1-flash')).toEqual([
      { value: 'off', label: 'Off' },
      { value: 'auto', label: 'Auto', description: 'Auto-detect per prompt' },
      { value: 'low', label: 'Low' },
      { value: 'high', label: 'High' },
      { value: 'max', label: 'Max' }
    ])
    expect(efforts.get('commandcode/acme/dedup-model')).toEqual([
      { value: 'off', label: 'Off' },
      { value: 'auto', label: 'Auto', description: 'Auto-detect per prompt' },
      { value: 'low', label: 'Low' }
    ])
    expect(efforts.get('commandcode/acme/non-reasoning')).toEqual([])
    expect(efforts.get('commandcode/acme/empty-thinking')).toEqual([])
    expect(efforts.has('legacy/old-model')).toBe(false)
  })

  it('attaches per-model --thinking options in OMP catalog parsing and discovery merge', () => {
    const parsedCatalog = OMP_SESSION_OPTION_CATALOG.listModels!.parse(SAMPLE_OMP_MODELS_JSON)
    const flash = parsedCatalog.find((m) => m.id === 'commandcode/deepseek/deepseek-v4.1-flash')
    expect(flash?.options).toHaveLength(1)
    expect(flash?.options[0]?.id).toBe('effort')
    expect(flash?.options[0]?.kind).toEqual({
      type: 'select',
      choices: [
        { value: 'off', label: 'Off' },
        { value: 'auto', label: 'Auto', description: 'Auto-detect per prompt' },
        { value: 'low', label: 'Low' },
        { value: 'high', label: 'High' },
        { value: 'max', label: 'Max' }
      ],
      defaultValue: ''
    })
    expect(parsedCatalog.find((m) => m.id === 'commandcode/acme/non-reasoning')?.options).toEqual(
      []
    )

    const discovered = catalogModelsFromModelDiscovery('omp', {
      success: true,
      catalogOrigin: 'probe',
      models: parseOmpModelList(SAMPLE_OMP_MODELS_JSON)
    })
    expect(discovered).not.toBeNull()
    const merged = mergeDiscoveredCatalogModels('omp', OMP_SESSION_OPTION_CATALOG, discovered!)
    expect(
      merged.find((m) => m.id === 'commandcode/deepseek/deepseek-v4.1-flash')?.options[0]?.kind
    ).toEqual({
      type: 'select',
      choices: [
        { value: 'off', label: 'Off' },
        { value: 'auto', label: 'Auto', description: 'Auto-detect per prompt' },
        { value: 'low', label: 'Low' },
        { value: 'high', label: 'High' },
        { value: 'max', label: 'Max' }
      ],
      defaultValue: ''
    })
    expect(merged.find((m) => m.id === 'commandcode/acme/non-reasoning')?.options).toEqual([])
  })
})
