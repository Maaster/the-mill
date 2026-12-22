// Dependency-free LLM HTTP client for the Rules Judge Bot using Node's native `fetch`.
// Targets Gemini's OpenAI-compatible chat-completions endpoint by default, and supports
// swapping to any OpenAI-compatible provider (OpenAI, Ollama, vLLM) via env vars.

import { readBoundedResponseJson } from '../app/site-auth.mjs'

const DEFAULT_JUDGE_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions'
const DEFAULT_JUDGE_MODEL = 'gemini-3.5-flash-lite'
const DEFAULT_JUDGE_TIMEOUT_MS = 30000
const TRANSIENT_RETRY_STATUSES = new Set([429, 502, 503, 504])

export function resolveJudgeConfig(overrides = {}, env = process.env) {
  const apiKey = String(
    overrides.apiKey ?? env.JUDGE_API_KEY ?? env.GEMINI_API_KEY ?? env.OPENAI_API_KEY ?? '',
  ).trim()
  const model = String(overrides.model ?? env.JUDGE_MODEL ?? DEFAULT_JUDGE_MODEL).trim() || DEFAULT_JUDGE_MODEL
  const baseUrl = String(overrides.baseUrl ?? env.JUDGE_API_BASE_URL ?? DEFAULT_JUDGE_BASE_URL).trim() || DEFAULT_JUDGE_BASE_URL
  const rawTimeout = overrides.timeoutMs ?? env.JUDGE_TIMEOUT_MS ?? DEFAULT_JUDGE_TIMEOUT_MS
  const parsedTimeout = Number(rawTimeout)
  const timeoutMs = Number.isFinite(parsedTimeout) && parsedTimeout > 0 ? parsedTimeout : DEFAULT_JUDGE_TIMEOUT_MS
  const rawRetryBaseDelay = overrides.retryBaseDelayMs ?? env.JUDGE_RETRY_BASE_DELAY_MS
  const parsedRetryDelay = Number(rawRetryBaseDelay)
  const retryBaseDelayMs = Number.isFinite(parsedRetryDelay) && parsedRetryDelay >= 0 ? parsedRetryDelay : undefined

  return {
    apiKey,
    model,
    baseUrl,
    timeoutMs,
    ...(retryBaseDelayMs !== undefined ? { retryBaseDelayMs } : {}),
    configured: apiKey.length > 0,
  }
}

export async function callJudgeLlm({
  messages,
  tools = [],
  toolChoice = 'auto',
  config,
  fetchImpl = globalThis.fetch,
  maxTokens = 4096,
  temperature = 0.2,
  maxRetries = 2,
  retryBaseDelayMs = 300,
}) {
  if (!config?.configured) {
    return { ok: false, error: 'Judge LLM API key is not configured.' }
  }
  if (typeof fetchImpl !== 'function') {
    return { ok: false, error: 'HTTP fetch implementation is unavailable.' }
  }

  const baseDelay = Number.isFinite(config?.retryBaseDelayMs) && config.retryBaseDelayMs >= 0
    ? config.retryBaseDelayMs
    : retryBaseDelayMs
  const resolvedToolChoice = toolChoice === 'none' ? 'none' : (toolChoice ?? 'auto')

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), config.timeoutMs)

    try {
      const isGeminiEndpoint = /generativelanguage\.googleapis\.com/i.test(config.baseUrl)
      const body = {
        model: config.model,
        messages,
        temperature,
        max_tokens: maxTokens,
        ...(isGeminiEndpoint ? { reasoning_effort: 'low' } : {}),
        ...(Array.isArray(tools) && tools.length > 0 ? { tools, tool_choice: resolvedToolChoice } : {}),
      }

      const response = await fetchImpl(config.baseUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      })

      if (!response.ok) {
        if (TRANSIENT_RETRY_STATUSES.has(response.status) && attempt < maxRetries) {
          clearTimeout(timer)
          const delayMs = baseDelay * (2 ** attempt)
          await new Promise((r) => setTimeout(r, delayMs))
          continue
        }
        let detail = ''
        try {
          const rawText = (await response.text()).slice(0, 2048)
          try {
            const errJson = JSON.parse(rawText)
            const first = Array.isArray(errJson) ? errJson[0] : errJson
            detail = String(first?.error?.message || first?.message || rawText).replace(/\s+/g, ' ').trim().slice(0, 160)
          } catch {
            detail = rawText.replace(/\s+/g, ' ').trim().slice(0, 160)
          }
        } catch { /* ignore */ }
        return {
          ok: false,
          status: response.status,
          error: detail
            ? `Judge LLM request failed (${response.status}): ${detail}`
            : `Judge LLM request failed with HTTP ${response.status}.`,
        }
      }

      let payload
      try {
        payload = await readBoundedResponseJson(response, 2_000_000)
      } catch {
        return { ok: false, error: 'Judge LLM returned invalid JSON.' }
      }

      const choice = payload?.choices?.[0]
      const message = choice?.message
      if (!message || typeof message !== 'object') {
        return { ok: false, error: 'Judge LLM returned an empty response.' }
      }

      const content = typeof message.content === 'string'
        ? message.content.trim()
        : Array.isArray(message.content)
          ? message.content.map((part) => (typeof part === 'string' ? part : part?.text ?? '')).join('').trim()
          : ''

      const toolCalls = Array.isArray(message.tool_calls)
        ? message.tool_calls.map((tc, idx) => ({
            id: tc.id || `call_${idx + 1}`,
            name: tc.function?.name ?? '',
            argumentsRaw: tc.function?.arguments ?? '{}',
          }))
        : []

      return {
        ok: true,
        content,
        toolCalls,
        rawMessage: message,
        usage: payload?.usage ?? null,
      }
    } catch (err) {
      if (err?.name === 'AbortError') {
        return { ok: false, error: `Judge LLM request timed out after ${Math.round(config.timeoutMs / 1000)}s.` }
      }
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    } finally {
      clearTimeout(timer)
    }
  }
  return { ok: false, error: 'Judge LLM request failed after retries.' }
}
