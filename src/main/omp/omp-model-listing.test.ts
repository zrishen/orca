import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { acpLaunchSpecFor } from '../agent-acp/acp-launch-registry'
import {
  createAcpModelCatalogProbe,
  type AcpModelCatalogProbeDeps
} from '../acp/discovery/acp-model-catalog-probe'
import type { AcpSessionStartOptions } from '../acp/protocol/acp-session-setup'

const OMP_LAUNCH_SPEC = acpLaunchSpecFor('omp')!

describe('OMP ACP model listing fallback efforts', () => {
  const accountHome = { variable: 'PI_CODING_AGENT_DIR', path: '/accounts/omp' } as const
  const dataDirectory = mkdtempSync(join(tmpdir(), 'orca-omp-listing-'))
  afterAll(() => rmSync(dataDirectory, { recursive: true, force: true }))

  function makeSession() {
    const start = vi.fn(async (_options: AcpSessionStartOptions) => ({
      kind: 'new' as const,
      sessionId: 'omp-listing',
      response: {
        sessionId: 'omp-listing',
        configOptions: [
          {
            id: 'model',
            name: 'Model',
            category: 'model' as const,
            type: 'select' as const,
            currentValue: 'commandcode/active-model',
            options: [
              { value: 'commandcode/active-model', name: 'Active Model' },
              {
                value: 'commandcode/deepseek/deepseek-v4.1-flash',
                name: 'DeepSeek V4.1 Flash'
              },
              { value: 'commandcode/non-reasoning', name: 'Non Reasoning' },
              { value: 'commandcode/unlisted-in-cli', name: 'Unlisted In CLI' }
            ]
          },
          {
            id: 'thinking',
            name: 'Thinking',
            category: 'thought_level' as const,
            type: 'select' as const,
            currentValue: 'high',
            options: [
              { value: 'auto', name: 'Auto', description: 'Auto-detect per prompt' },
              { value: 'medium', name: 'medium' },
              { value: 'high', name: 'high' }
            ]
          }
        ]
      }
    }))
    const connect = vi.fn<NonNullable<AcpModelCatalogProbeDeps['connectSession']>>(() => ({
      start,
      deleteSession: vi.fn(async () => ({})),
      initialize: async () => ({
        protocolVersion: 1,
        agentCapabilities: {}
      }),
      setConfigOption: async () => ({ configOptions: [] }),
      close: async () => true,
      isRunning: () => false,
      onExit: () => () => {},
      rootVerdict: Promise.resolve('spawned' as const)
    }))
    return { start, connect }
  }

  function makeProbe(
    runListing: NonNullable<AcpModelCatalogProbeDeps['runListing']>,
    connectSession: AcpModelCatalogProbeDeps['connectSession']
  ) {
    return createAcpModelCatalogProbe(OMP_LAUNCH_SPEC, {
      dataDirectory,
      homePath: '/home/test',
      resolveEnvironment: async () => ({ PATH: '/usr/bin' }),
      resolveCommand: () => '/usr/bin/omp',
      probeVersion: async () => ({ version: '19.5.0' }),
      runListing,
      connectSession
    })
  }

  it('fills non-active model efforts from `omp models --json` while preserving the active ACP menu', async () => {
    const runListing = vi.fn<NonNullable<AcpModelCatalogProbeDeps['runListing']>>(async () =>
      JSON.stringify({
        models: [
          {
            provider: 'commandcode',
            id: 'active-model',
            selector: 'commandcode/active-model',
            name: 'Active Model',
            reasoning: true,
            thinking: ['low', 'high']
          },
          {
            provider: 'commandcode',
            id: 'deepseek/deepseek-v4.1-flash',
            selector: 'commandcode/deepseek/deepseek-v4.1-flash',
            name: 'DeepSeek V4.1 Flash',
            reasoning: true,
            thinking: ['low', 'high', 'max']
          },
          {
            provider: 'commandcode',
            id: 'non-reasoning',
            selector: 'commandcode/non-reasoning',
            name: 'Non Reasoning',
            reasoning: false,
            thinking: null
          }
        ]
      })
    )
    const session = makeSession()

    const result = await makeProbe(runListing, session.connect)(accountHome, {
      workspacePath: '/work/repo'
    })

    expect(runListing).toHaveBeenCalledTimes(1)
    expect(runListing.mock.calls[0]?.[0]).toMatchObject({
      command: '/usr/bin/omp',
      args: ['models', '--json'],
      cwd: '/work/repo'
    })

    const byId = new Map(result.models.map((row) => [row.id, row]))
    // Active model keeps its live ACP menu instead of being overwritten by CLI fallback.
    expect(byId.get('commandcode/active-model')).toMatchObject({
      efforts: [
        { value: 'auto', label: 'Auto', description: 'Auto-detect per prompt' },
        { value: 'medium', label: 'medium' },
        { value: 'high', label: 'high' }
      ]
    })
    expect(byId.get('commandcode/active-model')?.effortsKnown).toBeUndefined()

    // Non-active reasoning model gets per-model efforts from `omp models --json`.
    expect(byId.get('commandcode/deepseek/deepseek-v4.1-flash')).toMatchObject({
      efforts: [
        { value: 'off', label: 'Off' },
        { value: 'auto', label: 'Auto', description: 'Auto-detect per prompt' },
        { value: 'low', label: 'Low' },
        { value: 'high', label: 'High' },
        { value: 'max', label: 'Max' }
      ]
    })
    expect(byId.get('commandcode/deepseek/deepseek-v4.1-flash')?.effortsKnown).toBeUndefined()

    // Non-active non-reasoning model is marked known with no efforts.
    expect(byId.get('commandcode/non-reasoning')?.efforts).toEqual([])
    expect(byId.get('commandcode/non-reasoning')?.effortsKnown).toBeUndefined()

    // Model absent from `omp models --json` stays unknown so on-demand probing still applies.
    expect(byId.get('commandcode/unlisted-in-cli')?.efforts).toEqual([])
    expect(byId.get('commandcode/unlisted-in-cli')?.effortsKnown).toBe(false)
  })

  it('keeps ACP session models when `omp models --json` fallback fails', async () => {
    const runListing = vi.fn<NonNullable<AcpModelCatalogProbeDeps['runListing']>>(async () => {
      throw new Error('omp models exited 1')
    })
    const session = makeSession()

    const result = await makeProbe(runListing, session.connect)(accountHome, {
      workspacePath: '/work/repo'
    })

    expect(runListing).toHaveBeenCalledTimes(1)
    const byId = new Map(result.models.map((row) => [row.id, row]))
    expect(byId.get('commandcode/active-model')?.efforts).toHaveLength(3)
    expect(byId.get('commandcode/deepseek/deepseek-v4.1-flash')?.effortsKnown).toBe(false)
  })
})
