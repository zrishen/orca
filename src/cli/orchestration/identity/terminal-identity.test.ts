import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { RuntimeClient } from '../../runtime/client'
import { ORCHESTRATION_HANDLERS } from '../orchestration-handlers'

beforeEach(() => {
  for (const name of [
    'ORCA_TERMINAL_HANDLE',
    'ORCA_AGENT_SESSION_ID',
    'ORCA_STRUCTURED_SESSION',
    'CODEX_THREAD_ID'
  ]) {
    vi.stubEnv(name, undefined)
  }
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

async function runBesideAnotherTab(command: string, flags: [string, string][]) {
  const unread = ['msg_1']
  const sentAs: unknown[] = []
  const call = async (method: string, params: { from?: string } = {}) => {
    if (method === 'orchestration.check') {
      return { result: { messages: unread.splice(0), count: 1 } }
    }
    if (method === 'orchestration.send') {
      sentAs.push(params.from)
      return { result: { message: { id: 'msg_2' } } }
    }
    return { result: { worktrees: [], folderWorkspaces: [], handle: 'term_other' } }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these handlers read only isRemote, userDataPath and call().
  const client = { isRemote: false, userDataPath: '/orca-data', call } as unknown as RuntimeClient
  const outcome = await ORCHESTRATION_HANDLERS[command]({
    flags: new Map(flags),
    client,
    cwd: '/repo',
    json: true
  }).then(
    () => 'ran',
    (error: { code?: string }) => error.code
  )
  return { outcome, unread, sentAs }
}

it("check without a caller identity leaves the folder's other tab's mail unread", async () => {
  expect(await runBesideAnotherTab('orchestration check', [])).toEqual({
    outcome: 'no_active_sender_terminal',
    unread: ['msg_1'],
    sentAs: []
  })
})

it("send without a caller identity never goes out as the folder's other tab", async () => {
  const flags: [string, string][] = [
    ['to', 'term_target'],
    ['subject', 'ping'],
    ['body', 'hello']
  ]
  expect(await runBesideAnotherTab('orchestration send', flags)).toEqual({
    outcome: 'no_active_sender_terminal',
    unread: ['msg_1'],
    sentAs: []
  })
})

it('keeps explicit --from in older-runtime run-use recovery after run-create', async () => {
  const call = async (method: string) => {
    if (method === 'status.get') {
      return { result: { capabilities: [] } }
    }
    if (method === 'orchestration.runCurrent') {
      return { result: { run: { id: 'run_previous' } } }
    }
    if (method === 'orchestration.runCreate') {
      return {
        result: { run: { id: 'run_created', objective: 'ship', consumer_generation: 1 } }
      }
    }
    throw new Error(`unexpected RPC method: ${method}`)
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: run-create reads only isRemote, userDataPath and call().
  const client = { isRemote: false, userDataPath: '/orca-data', call } as unknown as RuntimeClient

  await ORCHESTRATION_HANDLERS['orchestration run-create']({
    flags: new Map<string, string | boolean>([
      ['objective', 'ship'],
      ['from', 'term_explicit']
    ]),
    client,
    cwd: '/repo',
    json: true
  })

  const printed = JSON.parse(String(vi.mocked(console.log).mock.calls.at(-1)?.[0]))
  expect(printed.result.next).toContain('run-use --id run_previous --from term_explicit')
})
