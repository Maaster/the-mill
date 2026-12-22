// Grounded Rules Judge orchestrator.
// Supports Private (seat-only, safe for planning around hand cards) and Public (table-wide broadcast,
// strictly public-information-only context) scopes, backed by deterministic engine tools and local CR.

import { randomUUID } from 'node:crypto'
import { DEFAULT_CR_PATH, isCompRulesAvailable, lookupGlossary, lookupRule, lookupRuleById, searchRules } from '../comp-rules.mjs'
import { probeJudgeAction } from './action-probe.mjs'
import { buildJudgeBoardSnapshot } from './board-snapshot.mjs'
import { inspectCardForJudge, lookupCardOracleForJudge } from './card-inspector.mjs'
import { callJudgeLlm, resolveJudgeConfig } from './llm-client.mjs'
import { canViewerSeeLocatedCard, findCardInGame, HIDDEN_OR_NOT_FOUND_REASON } from './visibility.mjs'

const MAX_TOOL_ROUNDS = 4
const MAX_PRIVATE_HISTORY = 12
const MAX_PUBLIC_HISTORY = 20
const MAX_QUESTION_LENGTH = 800
const DEFAULT_MAX_RATE_BUCKETS = 1000

const CR_CITATION_REGEX = /\bCR\s+(\d{3}(?:\.\d+[a-z]*)?)\b/gi

const JUDGE_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'get_board_summary',
      description: 'Get the current redacted board state (turn, phase, priority, stack, life totals, permanents with derived P/T/types/abilities, graveyards, exile, and recent game log). Respects Private vs Public visibility.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'inspect_card',
      description: 'Inspect a specific visible card on the table by its cardId: printed Oracle text, printed vs layer-derived stats/keywords/abilities, active continuous effects modifying it, and linked cards (such as Hideaway exiled cards).',
      parameters: {
        type: 'object',
        properties: {
          cardId: { type: 'string', description: 'The cardId of the card on the table.' },
        },
        required: ['cardId'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'lookup_card_oracle',
      description: 'Look up any Magic card’s printed Oracle text, mana cost, type line, and keywords by card name from the local catalog. Useful for hypothetical questions about cards not currently on the battlefield.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Card name to look up.' },
        },
        required: ['name'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'probe_action',
      description: 'Dry-run the real rules engine on a cloned state to find exact blockers (priority, timing, Hideaway power counts, static locks like Rule of Law / Pithing Needle, mana shortfall, combat restrictions) for a seat or card.',
      parameters: {
        type: 'object',
        properties: {
          cardId: { type: 'string', description: 'Optional cardId to probe.' },
          actionType: {
            type: 'string',
            enum: ['auto', 'cast', 'activate', 'keyword', 'play_land', 'attack', 'block', 'combat'],
            description: 'Which kind of action to probe (default: auto).',
          },
          targetCardId: { type: 'string', description: 'Optional target or attacker cardId.' },
          defenderSeatId: { type: 'integer', description: 'Optional defending seatId for combat probes.' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'lookup_cr',
      description: 'Look up exact verbatim Magic: The Gathering Comprehensive Rules text by rule ID (e.g. "702.75a", "702.18a"), phrase search, or glossary term.',
      parameters: {
        type: 'object',
        properties: {
          ruleId: { type: 'string', description: 'Exact CR number or section (e.g. "702.75a", "608.2c", "702.18").' },
          search: { type: 'string', description: 'Phrase to search across CR rules.' },
          glossary: { type: 'string', description: 'Glossary term to look up (e.g. "Shroud", "Hideaway").' },
        },
        additionalProperties: false,
      },
    },
  },
]

function buildSystemPrompt(scope) {
  const scopeNote = scope === 'public'
    ? 'SCOPE: PUBLIC TABLE RULING — your reply will be shown to EVERY player at the table. You only have access to strictly public information. NEVER mention, speculate about, or attempt to access any player’s hidden hand, unrevealed library cards, or face-down cards.'
    : 'SCOPE: PRIVATE RULING — your reply is visible ONLY to the asking player (like calling a Judge away from the table). You may reference public zones and the asking player’s own hand/visible face-down cards to help them plan plays, but you NEVER know or guess opponents’ hidden hands, face-down cards, or library order.'

  return [
    'You are an expert, concise Magic: The Gathering Rules Judge assisting players inside a live rules-enforced tabletop.',
    scopeNote,
    'Rules for your answers:',
    '1. Ground every board-state claim in the tool outputs (`get_board_summary`, `inspect_card`, `probe_action`, `lookup_card_oracle`). Never invent board numbers, stats, or continuous effects.',
    '2. Cite Comprehensive Rules in the exact format `CR 702.75a` (so the UI makes them clickable), and ONLY cite rule numbers you verified via `lookup_cr` or that appeared in tool output.',
    '3. Keep answers clear and concise (typically 2–5 sentences, or short bullet points for multi-step stack/layer questions).',
    '4. If `probe_action` reports an exact engine blocker or number (e.g. total power 7 vs 10, Pithing Needle, no priority), state it clearly. If the engine rejection ever seems to conflict with the CR, note both plainly.',
    '5. If a player asks about an opponent’s hidden hand, library, or face-down card, firmly decline — hidden information cannot be revealed.',
  ].join('\n')
}

function extractVerifiedCitations(answerText, crPath, extraRuleIds = []) {
  const seen = new Set()
  const citations = []
  if (!isCompRulesAvailable(crPath)) return citations

  const candidateIds = [...extraRuleIds]
  for (const match of String(answerText ?? '').matchAll(CR_CITATION_REGEX)) {
    if (match[1]) candidateIds.push(match[1])
  }

  for (const rawId of candidateIds) {
    const rule = lookupRuleById(rawId, crPath)
    if (rule && !seen.has(rule.id)) {
      seen.add(rule.id)
      citations.push({ id: rule.id, text: rule.text })
    }
  }
  return citations
}

function buildDiagnosticsFallbackAnswer({ question, focusCardId, inspectResult, probeResult, crPath }) {
  const lines = []
  const crHints = []

  if (inspectResult?.found && inspectResult.visible) {
    const header = inspectResult.derived?.pt
      ? `**${inspectResult.name}** (${inspectResult.zone}, currently ${inspectResult.derived.pt})`
      : `**${inspectResult.name}** (${inspectResult.zone})`
    lines.push(header)
    if (inspectResult.derived?.abilitiesRemoved) {
      lines.push('- Currently has lost all abilities due to a continuous effect (`CR 613.1f`).')
      crHints.push('613.1f')
    }
    if (Array.isArray(inspectResult.activeEffects) && inspectResult.activeEffects.length > 0) {
      lines.push(`- Active effects: ${inspectResult.activeEffects.map((e) => e.sourceName ? `${e.sourceName} (${e.description})` : e.description).join('; ')}`)
    }
  }

  if (probeResult?.ok) {
    if (probeResult.blockers.length > 0) {
      lines.push('**Engine blockers found:**')
      for (const b of probeResult.blockers) {
        let extra = ''
        if (b.details?.currentTotalPower !== undefined && b.details?.requiredTotalPower !== undefined) {
          extra = ` (Current total creature power: **${b.details.currentTotalPower} / ${b.details.requiredTotalPower}**)`
        } else if (b.details?.legendaryCreatureCount !== undefined && b.details?.required !== undefined) {
          extra = ` (Current legendary creatures: **${b.details.legendaryCreatureCount} / ${b.details.required}**)`
        } else if (b.details?.smallestLibrarySize !== undefined && b.details?.maximumAllowed !== undefined) {
          extra = ` (Smallest library: **${b.details.smallestLibrarySize}**, needs **${b.details.maximumAllowed} or fewer**)`
        } else if (b.details?.maxOpponentDamageThisTurn !== undefined && b.details?.required !== undefined) {
          extra = ` (Highest opponent damage this turn: **${b.details.maxOpponentDamageThisTurn} / ${b.details.required}**)`
        }
        const crTag = b.crHint ? ` (CR ${b.crHint})` : ''
        if (b.crHint) crHints.push(b.crHint)
        lines.push(`- ${b.reason}${extra}${crTag}`)
      }
    } else if (probeResult.legalActions.length > 0) {
      lines.push(`No engine blockers found. Legal actions detected: ${probeResult.legalActions.map((a) => a.label).join(', ')}.`)
    } else {
      lines.push(`No engine blockers were detected for ${focusCardId ? 'this card' : 'your seat'} right now (Step: ${probeResult.turn?.step ?? 'unknown'}, Priority: Seat ${probeResult.turn?.prioritySeatId ?? 'none'}).`)
    }
  } else if (probeResult?.error) {
    lines.push(probeResult.error)
  }

  if (lines.length === 0) {
    lines.push(`Diagnostics check completed for: "${question}".`)
  }
  lines.push('_Running in Engine Diagnostics mode (set `JUDGE_API_KEY` on the server to enable full Gemini Flash natural-language Judge answers)._')

  const answer = lines.join('\n')
  const citations = extractVerifiedCitations(answer, crPath, crHints)
  return { answer, citations }
}

export function createJudgeService({
  getSeats,
  getTurnState,
  getGameLog = () => [],
  cardCatalog = null,
  fetchImpl = globalThis.fetch,
  config: configOverrides = {},
  crPath = DEFAULT_CR_PATH,
  rateLimitWindowMs = 60_000,
  rateLimitMax = 10,
  maxRateBuckets = DEFAULT_MAX_RATE_BUCKETS,
} = {}) {
  const privateThreads = new Map()
  const publicThread = []
  const inFlightKeys = new Set()
  const rateBuckets = new Map()
  const effectiveMaxRateBuckets = Math.max(1, Number.isInteger(maxRateBuckets) ? maxRateBuckets : DEFAULT_MAX_RATE_BUCKETS)

  function getConfig() {
    return resolveJudgeConfig(configOverrides)
  }

  function getStatus() {
    const cfg = getConfig()
    return {
      configured: cfg.configured,
      mode: cfg.configured ? 'llm' : 'diagnostics-only',
      model: cfg.configured ? cfg.model : null,
      compRulesAvailable: isCompRulesAvailable(crPath),
    }
  }

  function getPublicHistory() {
    return publicThread.map((item) => ({ ...item }))
  }

  function getPrivateHistory(seatId) {
    if (!Number.isInteger(seatId)) return []
    return (privateThreads.get(seatId) ?? []).map((item) => ({ ...item }))
  }

  function clearHistory({ scope = 'private', seatId = null } = {}) {
    if (scope === 'public') {
      publicThread.length = 0
      return { ok: true, scope: 'public' }
    }
    if (Number.isInteger(seatId)) {
      privateThreads.delete(seatId)
    }
    return { ok: true, scope: 'private' }
  }

  function resetAll() {
    privateThreads.clear()
    publicThread.length = 0
    inFlightKeys.clear()
    rateBuckets.clear()
  }

  function pruneRateBuckets(now) {
    for (const [key, list] of rateBuckets.entries()) {
      const fresh = list.filter((ts) => now - ts < rateLimitWindowMs)
      if (fresh.length === 0) {
        rateBuckets.delete(key)
      } else if (fresh.length !== list.length) {
        rateBuckets.set(key, fresh)
      }
    }
    while (rateBuckets.size > effectiveMaxRateBuckets) {
      const oldestKey = rateBuckets.keys().next().value
      if (oldestKey === undefined) break
      rateBuckets.delete(oldestKey)
    }
  }

  function checkRateLimit(rateKey) {
    const now = Date.now()
    const timestamps = (rateBuckets.get(rateKey) ?? []).filter((ts) => now - ts < rateLimitWindowMs)
    if (timestamps.length >= rateLimitMax) {
      rateBuckets.delete(rateKey)
      rateBuckets.set(rateKey, timestamps)
      pruneRateBuckets(now)
      return false
    }
    timestamps.push(now)
    rateBuckets.delete(rateKey)
    rateBuckets.set(rateKey, timestamps)
    if (rateBuckets.size > effectiveMaxRateBuckets) {
      pruneRateBuckets(now)
    } else {
      for (const [key, list] of rateBuckets.entries()) {
        if (key === rateKey) continue
        if (list.length === 0 || now - list[list.length - 1] >= rateLimitWindowMs) {
          rateBuckets.delete(key)
        }
      }
    }
    return true
  }

  function executeTool(name, args, { seats, turnState, gameLog, viewerSeatId, toolsUsed, fetchedRuleIds }) {
    toolsUsed.add(name)
    switch (name) {
      case 'get_board_summary':
        return buildJudgeBoardSnapshot({ seats, turnState, viewerSeatId, gameLog })
      case 'inspect_card':
        return inspectCardForJudge({ seats, turnState, viewerSeatId, cardCatalog, cardId: args?.cardId })
      case 'lookup_card_oracle':
        return lookupCardOracleForJudge(cardCatalog, args?.name)
      case 'probe_action':
        return probeJudgeAction({
          seats,
          turnState,
          viewerSeatId,
          cardId: args?.cardId ?? null,
          actionType: args?.actionType ?? 'auto',
          targetCardId: args?.targetCardId ?? null,
          defenderSeatId: args?.defenderSeatId ?? null,
        })
      case 'lookup_cr': {
        if (!isCompRulesAvailable(crPath)) {
          return { ok: false, error: 'Comprehensive Rules file is not available on this server.' }
        }
        if (args?.ruleId) {
          const rules = lookupRule(args.ruleId, crPath).slice(0, 8)
          for (const r of rules) fetchedRuleIds.add(r.id)
          return rules.length > 0 ? { ok: true, rules } : { ok: false, error: `CR rule "${args.ruleId}" not found.` }
        }
        if (args?.glossary) {
          const entries = lookupGlossary(args.glossary, { limit: 5, crPath })
          return entries.length > 0 ? { ok: true, glossary: entries } : { ok: false, error: `No glossary entry for "${args.glossary}".` }
        }
        if (args?.search) {
          const rules = searchRules(args.search, { limit: 6, crPath })
          for (const r of rules) fetchedRuleIds.add(r.id)
          return rules.length > 0 ? { ok: true, rules } : { ok: false, error: `No CR rules matched "${args.search}".` }
        }
        return { ok: false, error: 'Provide ruleId, search, or glossary.' }
      }
      default:
        return { ok: false, error: `Unknown tool "${name}".` }
    }
  }

  async function ask({
    callerSeat = null,
    callerKey = null,
    question,
    scope: rawScope = 'private',
    focusCardId = null,
    focusStackObjectId = null,
    resetThread = false,
  } = {}) {
    const scope = rawScope === 'public' ? 'public' : 'private'
    const cleanQuestion = String(question ?? '').trim()
    if (!cleanQuestion) {
      return { ok: false, error: 'Please enter a rules question for the Judge.' }
    }
    if (cleanQuestion.length > MAX_QUESTION_LENGTH) {
      return { ok: false, error: `Question is too long (maximum ${MAX_QUESTION_LENGTH} characters).` }
    }

    if (scope === 'private' && !Number.isInteger(callerSeat?.id)) {
      return { ok: false, error: 'Claim a seat to ask Private Judge questions, or switch to Public mode.' }
    }

    const rateKey = callerKey ?? (Number.isInteger(callerSeat?.id) ? `seat:${callerSeat.id}` : 'spectator')
    if (inFlightKeys.has(rateKey)) {
      return { ok: false, error: 'The Judge is already answering your previous question. Please wait a moment.' }
    }
    if (!checkRateLimit(rateKey)) {
      return { ok: false, error: 'Judge rate limit reached. Please wait a few seconds before asking another question.' }
    }

    if (resetThread) {
      clearHistory({ scope, seatId: callerSeat?.id ?? null })
    }

    const seats = getSeats?.() ?? []
    const turnState = getTurnState?.() ?? {}
    const gameLog = getGameLog?.() ?? []
    // CRITICAL ANTI-CHEAT: Public calls ALWAYS use `viewerSeatId = null` (strictly public info only).
    const viewerSeatId = scope === 'public' ? null : callerSeat.id
    const effectiveFocusId = focusCardId || focusStackObjectId || null

    // Guardrail: validate attached focusCardId visibility in the requested scope BEFORE touching the LLM.
    let focusCardName = null
    if (effectiveFocusId) {
      const located = findCardInGame(seats, turnState, effectiveFocusId)
      if (!located) {
        return { ok: false, error: HIDDEN_OR_NOT_FOUND_REASON }
      }
      const access = canViewerSeeLocatedCard(seats, turnState, viewerSeatId, located)
      if (!access.visible) {
        return { ok: false, error: access.reason }
      }
      focusCardName = located.card?.name ?? located.stackObject?.label ?? null
    }

    inFlightKeys.add(rateKey)
    try {
      const toolsUsed = new Set()
      const fetchedRuleIds = new Set()

      // Pre-grounding: run cheap local snapshot + optional card inspect & action probe before LLM turn 1.
      const boardSnapshot = buildJudgeBoardSnapshot({ seats, turnState, viewerSeatId, gameLog })
      toolsUsed.add('get_board_summary')

      let inspectResult = null
      let probeResult = null
      if (effectiveFocusId) {
        inspectResult = inspectCardForJudge({ seats, turnState, viewerSeatId, cardCatalog, cardId: effectiveFocusId })
        toolsUsed.add('inspect_card')
        probeResult = probeJudgeAction({ seats, turnState, viewerSeatId, cardId: effectiveFocusId, actionType: 'auto' })
        toolsUsed.add('probe_action')
      } else {
        probeResult = probeJudgeAction({ seats, turnState, viewerSeatId, cardId: null, actionType: 'auto' })
        toolsUsed.add('probe_action')
      }

      const cfg = getConfig()
      let finalAnswer = ''
      let citations = []
      let mode = cfg.configured ? 'llm' : 'diagnostics-only'

      if (!cfg.configured) {
        const fallback = buildDiagnosticsFallbackAnswer({
          question: cleanQuestion,
          focusCardId: effectiveFocusId,
          inspectResult,
          probeResult,
          crPath,
        })
        finalAnswer = fallback.answer
        citations = fallback.citations
      } else {
        const priorEntries = scope === 'public'
          ? publicThread.slice(-4)
          : (privateThreads.get(callerSeat.id) ?? []).slice(-4)

        const messages = [{ role: 'system', content: buildSystemPrompt(scope) }]
        for (const item of priorEntries) {
          messages.push({ role: 'user', content: item.question })
          messages.push({ role: 'assistant', content: item.answer })
        }

        const contextBlock = {
          boardSnapshot,
          ...(inspectResult ? { focusedCardInspect: inspectResult } : {}),
          ...(probeResult ? { focusedActionProbe: probeResult } : {}),
        }

        const userPrompt = [
          `Player question (${scope === 'public' ? `Public ruling asked by ${callerSeat?.playerName ?? 'Spectator'}` : `Private ruling for ${callerSeat?.playerName ?? `Player ${callerSeat.id}`}`}):`,
          cleanQuestion,
          '',
          'Pre-grounded engine context (authoritative, already redacted for this scope):',
          JSON.stringify(contextBlock),
        ].join('\n')

        messages.push({ role: 'user', content: userPrompt })

        let llmError = null
        for (let round = 0; round <= MAX_TOOL_ROUNDS; round += 1) {
          const llmRes = await callJudgeLlm({
            messages,
            tools: JUDGE_TOOLS,
            toolChoice: round < MAX_TOOL_ROUNDS ? 'auto' : 'none',
            config: cfg,
            fetchImpl,
          })
          if (!llmRes.ok) {
            llmError = llmRes.error
            break
          }

          if (llmRes.toolCalls.length === 0 || round === MAX_TOOL_ROUNDS) {
            finalAnswer = llmRes.content || 'I could not formulate a ruling from the available information.'
            break
          }

          messages.push(llmRes.rawMessage)
          for (const tc of llmRes.toolCalls) {
            let parsedArgs = {}
            try {
              parsedArgs = tc.argumentsRaw ? JSON.parse(tc.argumentsRaw) : {}
            } catch {
              parsedArgs = {}
            }
            const toolOutput = executeTool(tc.name, parsedArgs, {
              seats,
              turnState,
              gameLog,
              viewerSeatId,
              toolsUsed,
              fetchedRuleIds,
            })
            messages.push({
              role: 'tool',
              tool_call_id: tc.id,
              name: tc.name,
              content: JSON.stringify(toolOutput),
            })
          }
        }

        if (llmError) {
          return { ok: false, error: llmError }
        }

        citations = extractVerifiedCitations(finalAnswer, crPath, Array.from(fetchedRuleIds))
      }

      const entry = {
        id: randomUUID(),
        scope,
        seatId: callerSeat?.id ?? null,
        askedByName: callerSeat?.playerName ?? (Number.isInteger(callerSeat?.id) ? `Player ${callerSeat.id}` : 'Spectator'),
        question: cleanQuestion,
        ...(effectiveFocusId ? { focusCardId: effectiveFocusId, focusCardName } : {}),
        answer: finalAnswer,
        citations,
        toolsUsed: Array.from(toolsUsed),
        mode,
        timestamp: new Date().toISOString(),
      }

      if (scope === 'public') {
        publicThread.push(entry)
        if (publicThread.length > MAX_PUBLIC_HISTORY) {
          publicThread.splice(0, publicThread.length - MAX_PUBLIC_HISTORY)
        }
      } else {
        const list = privateThreads.get(callerSeat.id) ?? []
        list.push(entry)
        if (list.length > MAX_PRIVATE_HISTORY) {
          list.splice(0, list.length - MAX_PRIVATE_HISTORY)
        }
        privateThreads.set(callerSeat.id, list)
      }

      return {
        ok: true,
        scope,
        entry,
        answer: entry.answer,
        citations: entry.citations,
        toolsUsed: entry.toolsUsed,
        mode: entry.mode,
      }
    } finally {
      inFlightKeys.delete(rateKey)
    }
  }

  return {
    getStatus,
    getPublicHistory,
    getPrivateHistory,
    clearHistory,
    resetAll,
    ask,
  }
}
