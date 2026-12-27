import type { AgentSessionOptionChoice } from '../../agent-session-wire'
import type { CommitMessageModel } from '../../../source-control/ai/generation/commit-message-agent-spec'
import { labelFromModelId } from './model-id-label'

// Use OMP’s only machine-readable listing; provider-grouped tables require brittle parsing.
export const OMP_MODEL_LIST_ARGS = ['models', '--json']

/** Effective enabledModels patterns after OMP resolves config layers and path scopes. */
export const OMP_ENABLED_MODELS_ARGS = ['config', 'get', 'enabledModels', '--json']

const OMP_THINKING_LABELS: Readonly<Record<string, string>> = {
  off: 'Off',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max',
  auto: 'Auto',
  persistent: 'Persistent'
}

export const OMP_AUTO_THINKING_DESCRIPTION = 'Auto-detect per prompt'

function ompThinkingChoice(level: string): AgentSessionOptionChoice {
  return {
    value: level,
    label: OMP_THINKING_LABELS[level] ?? level,
    ...(level === 'auto' ? { description: OMP_AUTO_THINKING_DESCRIPTION } : {})
  }
}

/**
 * Per-model effort choices from an `omp models --json` row:
 * - `undefined` when the row omits `thinking` (older CLI) or has an unrecognized shape;
 * - `[]` when `thinking` is `null` or empty (no controllable effort levels);
 * - `['off', 'auto', ...levels]` deduplicated to match `omp acp`'s `thought_level` menu.
 */
function parseOmpRowEfforts(row: object): AgentSessionOptionChoice[] | undefined {
  if (!('thinking' in row) || row.thinking === undefined) {
    return undefined
  }
  const raw: unknown = row.thinking
  if (raw === null) {
    return []
  }
  if (!Array.isArray(raw)) {
    return undefined
  }
  if (raw.length === 0) {
    return []
  }
  const levels: string[] = []
  for (const entry of raw) {
    if (typeof entry === 'string') {
      const trimmed = entry.trim()
      if (trimmed.length > 0) {
        levels.push(trimmed)
      }
    }
  }
  if (levels.length === 0) {
    return undefined
  }
  return [...new Set(['off', 'auto', ...levels])].map(ompThinkingChoice)
}

/** The outermost JSON value on stdout, or null when none parses. */
function parseJsonObject(stdout: string): unknown {
  const trimmed = stdout.trim()
  try {
    return JSON.parse(trimmed)
  } catch {
    // Update/extension notices can precede the outermost JSON object on stdout.
    const start = trimmed.indexOf('{')
    const end = trimmed.lastIndexOf('}')
    if (start === -1 || end <= start) {
      return null
    }
    try {
      return JSON.parse(trimmed.slice(start, end + 1))
    } catch {
      return null
    }
  }
}

/** OMP's `provider/model` selector, the id its listing and `--model` share. */
export function ompModelSelector(
  provider: string | undefined,
  model: string | undefined
): string | null {
  return provider && model ? `${provider}/${model}` : null
}

type ParsedOmpModelRow = {
  model: CommitMessageModel
  efforts?: AgentSessionOptionChoice[]
}

function parseOmpModelRows(stdout: string): ParsedOmpModelRow[] {
  const parsed = parseJsonObject(stdout)
  if (!parsed || typeof parsed !== 'object' || !('models' in parsed)) {
    return []
  }
  const rows: unknown = parsed.models
  if (!Array.isArray(rows)) {
    return []
  }
  const byId = new Map<string, ParsedOmpModelRow>()
  for (const row of rows) {
    const value: unknown = row
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      continue
    }
    const provider =
      'provider' in value && typeof value.provider === 'string' ? value.provider.trim() : ''
    const bareId = 'id' in value && typeof value.id === 'string' ? value.id.trim() : ''
    const selector =
      'selector' in value && typeof value.selector === 'string' ? value.selector.trim() : ''
    const id = selector || ompModelSelector(provider, bareId)
    if (!id || byId.has(id)) {
      continue
    }
    const name = 'name' in value && typeof value.name === 'string' ? value.name.trim() : ''
    const contextWindow =
      'contextWindow' in value && typeof value.contextWindow === 'number'
        ? value.contextWindow
        : null
    const efforts = parseOmpRowEfforts(value)
    const model: CommitMessageModel = {
      id,
      label: name || labelFromModelId(id),
      // Provider distinguishes identical model labels across accounts/providers.
      ...(provider ? { description: provider } : {}),
      ...(efforts && efforts.length > 0
        ? { thinkingLevels: efforts.map(({ value: levelId, label }) => ({ id: levelId, label })) }
        : {}),
      ...(contextWindow !== null && Number.isFinite(contextWindow) && contextWindow > 0
        ? { contextWindowTokens: contextWindow }
        : {})
    }
    byId.set(id, { model, ...(efforts !== undefined ? { efforts } : {}) })
  }
  return [...byId.values()]
}

/** Parse provider/model selectors accepted by --model and /model; bare ids collide across providers. */
export function parseOmpModelList(stdout: string): CommitMessageModel[] {
  return parseOmpModelRows(stdout).map((row) => row.model)
}

/** Per-model thinking efforts from `omp models --json`, omitting rows whose `thinking` field is absent. */
export function parseOmpModelEfforts(
  stdout: string
): ReadonlyMap<string, AgentSessionOptionChoice[]> {
  const effortsByModel = new Map<string, AgentSessionOptionChoice[]>()
  for (const row of parseOmpModelRows(stdout)) {
    if (row.efforts !== undefined) {
      effortsByModel.set(row.model.id, row.efforts)
    }
  }
  return effortsByModel
}

/** The effective enabledModels patterns, or null when the probe output is unusable. */
export function parseOmpEnabledModels(stdout: string): string[] | null {
  const parsed = parseJsonObject(stdout)
  if (!parsed || typeof parsed !== 'object' || !('value' in parsed)) {
    return null
  }
  const value: unknown = parsed.value
  if (
    !Array.isArray(value) ||
    !value.every((entry): entry is string => typeof entry === 'string')
  ) {
    return null
  }
  return value
}
