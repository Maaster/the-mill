// Clean-room compositional effect-clause parser for Scryfall Oracle text.
// Dispatcher & barrel over domain modules under `./effects/`:
// - `shared.mjs`: state, target allocation, noun/player resolution, quantities
// - `damage-life.mjs`: damage, life gain/loss, prevention, poison, mana, upkeep tax, win/lose
// - `tokens-counters.mjs`: tokens, counters, connive, mechanics (energy, manifest, amass, etc.)
// - `zones-movement.mjs`: destroy, exile, blink, sacrifice, bounce, tap/untap, counterspell, transform
// - `library-dig.mjs`: draw, scry/surveil/mill, discard, library search, dig & hand disruption sequences
// - `modifiers-control.mjs`: P/T & keyword mods, animation, combat/cast restrictions, optional cost/reward

import { parsePlainManaCost } from './mana.mjs'
import { normalizeSelfRef, parseQuantity as parseQuantityExpr, parseStaticCondition, stripAbilityWord } from './statics.mjs'
import {
  createEffectState,
  nextBind,
  parseWhereXClause,
  resolvePlayerNoun,
  restoreState,
  snapshotState,
  splitOnHaltingOps,
  splitSentences,
} from './effects/shared.mjs'
import { tryMatchBlockPattern } from './effects/block-patterns.mjs'
import {
  tryParseAddManaClause,
  tryParseLifeAndDamageClause,
  tryParsePoisonClause,
  tryParsePreventDamageMidClause,
  tryParsePreventDamageTailClause,
  tryParseUpkeepTaxClause,
  tryParseWinLoseClause,
} from './effects/damage-life.mjs'
import {
  tryParseAddRemoveCountersClause,
  tryParseConniveClause,
  tryParseCreateTokensClause,
  tryParseMechanicsAndCountersClause,
  tryParseMonstrosityAdaptClause,
  tryParsePutItsCountersClause,
} from './effects/tokens-counters.mjs'
import {
  tryParseControlGoadTransformClause,
  tryParseDestroyExileSacrificeReturnClause,
  tryParseHandToBfAndTapOrUntapClause,
  tryParseRegenerateClause,
  tryParseTapUntapAndCounterspellClause,
} from './effects/zones-movement.mjs'
import {
  tryParseDrawInspectDiscardClause,
  tryParseLibrarySearchClause,
  tryParseLookAtHandClause,
} from './effects/library-dig.mjs'
import {
  tryParseGrantFlashbackClause,
  tryParseModifyUntilEotClause,
  tryParsePlayerCastRestrictionClause,
  tryParseScalingPumpAnimateAndControlClause,
} from './effects/modifiers-control.mjs'

const ATOMIC_CLAUSE_PARSERS = [
  tryParseDrawInspectDiscardClause,
  tryParsePoisonClause,
  tryParsePlayerCastRestrictionClause,
  tryParseMechanicsAndCountersClause,
  tryParseWinLoseClause,
  tryParseLookAtHandClause,
  tryParseGrantFlashbackClause,
  tryParsePutItsCountersClause,
  tryParseAddManaClause,
  tryParseMonstrosityAdaptClause,
  tryParseUpkeepTaxClause,
  tryParseLifeAndDamageClause,
  tryParseModifyUntilEotClause,
  tryParsePreventDamageMidClause,
  tryParseScalingPumpAnimateAndControlClause,
  tryParseAddRemoveCountersClause,
  tryParseDestroyExileSacrificeReturnClause,
  tryParseTapUntapAndCounterspellClause,
  tryParseCreateTokensClause,
  tryParseLibrarySearchClause,
  tryParseRegenerateClause,
  tryParsePreventDamageTailClause,
  tryParseControlGoadTransformClause,
]

/**
 * Parse a single atomic effect sentence into `Step[]`, or return null if unrecognized.
 */
function parseAtomicClause(rawClause, state) {
  const ctx = state.ctx
  const s = normalizeSelfRef(rawClause, ctx).trim().replace(/\.$/, '')
  if (!s) return null

  // --- Leading "Until end of turn, <clause>" (supports single OR "A and B"!) ---
  const leadUeot = /^until end of turn,\s+(.+)$/i.exec(s)
  if (leadUeot) {
    const innerText = leadUeot[1].trim()
    if (!/\b(?:until end of turn|this turn)\b/i.test(innerText)) {
      const snap = snapshotState(state)
      const rewritten = parseAtomicClause(`${innerText} until end of turn`, state)
      if (rewritten) return rewritten
      restoreState(state, snap)
      const rewrittenTurn = parseAtomicClause(`${innerText} this turn`, state)
      if (rewrittenTurn) return rewrittenTurn
      restoreState(state, snap)
      // Two parallel Ueot clauses: "Until end of turn, creatures you control get +1/+1 and creatures your opponents control get -1/-1"
      const ueotAnd = /^(.+?)\s+and\s+(.+)$/i.exec(innerText)
      if (ueotAnd) {
        const left = parseAtomicClause(`${ueotAnd[1].trim()} until end of turn`, state)
        const right = left ? parseAtomicClause(`${ueotAnd[2].trim()} until end of turn`, state) : null
        if (left && right) return [...left, ...right]
        restoreState(state, snap)
      }
    }
  }

  // --- Kicked bonus sentence ("If this spell was kicked, <extra>") ---
  const kickedClause = /^if (?:this spell|it) was kicked,\s+(.+)$/i.exec(s)
  if (kickedClause) {
    const snap = snapshotState(state)
    const beforeTargets = state.targets.length
    const inner = parseSentence(kickedClause[1], state)
    if (inner) {
      for (let ti = beforeTargets; ti < state.targets.length; ti += 1) {
        state.targets[ti] = { ...state.targets[ti], minTargets: 0, maxTargets: 0, kickedTargets: 1 }
      }
      return [{ do: 'if', condition: { costPaid: 'kicker' }, then: inner }]
    }
    restoreState(state, snap)
  }

  // --- Leading "For each <Q>, <clause>" (Brass's Bounty, etc.) ---
  const leadForEach = /^for each (.+?),\s+(.+)$/i.exec(s)
  if (leadForEach && !/\b(?:it|them|that [a-z]+)\b/i.test(leadForEach[2])) {
    const qty = parseQuantityExpr(leadForEach[1].trim())
    if (qty) {
      const snap = snapshotState(state)
      const inner = parseAtomicClause(leadForEach[2].trim(), state)
      if (inner && inner.length === 1 && state.targets.length === snap.targetsLen) {
        if (inner[0].op === 'createTokens' && !inner[0].multiplier) {
          return [{ ...inner[0], multiplier: qty }]
        }
        const feBind = nextBind(state, 'fe')
        return [{ do: 'forEach', times: qty, bind: feBind, body: inner }]
      }
      restoreState(state, snap)
    }
  }

  // --- Inline static condition ("If you control a Swamp, <effect>") ---
  const condClause = /^if\s+([^,]+),\s+(.+)$/i.exec(s)
  if (condClause && !/^you do$/i.test(condClause[1].trim())) {
    const cond = parseStaticCondition(condClause[1].trim())
    if (cond) {
      const snap = snapshotState(state)
      const inner = parseSentence(condClause[2], state)
      if (inner) {
        return [{ do: 'if', condition: cond, then: inner }]
      }
      restoreState(state, snap)
    }
  }

  // --- Pre-"You may" clauses (connive, put from hand, tap or untap) ---
  const conniveSteps = tryParseConniveClause(s, state)
  if (conniveSteps) return conniveSteps
  const preMaySteps = tryParseHandToBfAndTapOrUntapClause(s, state)
  if (preMaySteps) return preMaySteps

  // --- Optional library search (asks may -> then opens searchLibrary with optionalSearch: true) ---
  const optSearchMatch = /^you may (search your library for .+)$/i.exec(s)
  if (optSearchMatch) {
    const inner = parseAtomicClause(optSearchMatch[1], state)
    if (inner && inner.length === 1 && inner[0].op === 'searchLibrary' && inner[0].spec) {
      return [{
        do: 'may',
        chooser: 'you',
        prompt: `${rawClause.trim()}`,
        yesLabel: 'Search',
        noLabel: 'Decline',
        then: [{ ...inner[0], spec: { ...inner[0].spec, optionalSearch: true } }],
      }]
    }
  }

  // --- "<clause> unless (that player|its controller|they) pays? {M}" (BEFORE "You may ..." so Rhystic Study asks the opponent to pay FIRST!) ---
  const unlessPay = /^(.+?)\s+unless (that player|its controller|they) pays? ((?:\{[^}]+\})+)$/i.exec(s)
  if (unlessPay && !/^counter /i.test(unlessPay[1]) && !/^sacrifice /i.test(unlessPay[1])) {
    const mana = parsePlainManaCost(unlessPay[3])
    if (mana) {
      const snap = snapshotState(state)
      const inner = parseAtomicClause(unlessPay[1].trim(), state)
      const payer = inner ? resolvePlayerNoun(unlessPay[2], state) : null
      if (inner && payer && payer.single) {
        return [{
          do: 'payCost',
          payer: payer.players,
          mana,
          prompt: `Pay ${unlessPay[3]}?`,
          payLabel: `Pay ${unlessPay[3]}`,
          declineLabel: 'Decline',
          then: [],
          else: inner,
        }]
      }
      restoreState(state, snap)
    }
  }

  // --- Optional wrapper: "You may have <clause>" / "You may <clause>" ---
  const mayHaveMatch = /^you may have (.+)$/i.exec(s)
  if (mayHaveMatch) {
    const inner = parseAtomicClause(mayHaveMatch[1], state)
    if (inner) {
      return [{
        do: 'may',
        chooser: 'you',
        prompt: `${rawClause.trim()}`,
        yesLabel: 'Do it',
        noLabel: 'Decline',
        then: inner,
      }]
    }
  }
  const mayMatch = /^you may (.+)$/i.exec(s)
  if (mayMatch) {
    // Avoid swallowing "you may choose ..." or complex multi-step may clauses unless inner parses cleanly
    const inner = parseAtomicClause(mayMatch[1], state)
    if (inner) {
      return [{
        do: 'may',
        chooser: 'you',
        prompt: `${rawClause.trim()}`,
        yesLabel: 'Do it',
        noLabel: 'Decline',
        then: inner,
      }]
    }
  }

  for (const parser of ATOMIC_CLAUSE_PARSERS) {
    const steps = parser(s, state)
    if (steps) return steps
  }

  return null
}

/**
 * Parse a single sentence (allowing simple ", then " and " and " compound clauses).
 */
function parseSentence(sentence, state) {
  let trimmed = sentence.trim().replace(/\.$/, '')
  if (!trimmed) return []

  // Strip leading "Then " on sequential follow-up sentences ("Then that creature fights ...", "Then create ...")
  if (/^then\s+/i.test(trimmed)) {
    trimmed = trimmed.replace(/^then\s+/i, '').trim()
  }

  // Handle trailing ", where X is <qty>" by binding state.whereX for this sentence!
  const whereXMatch = /^(.+?),\s+where X is\s+(.+)$/i.exec(trimmed)
  if (whereXMatch) {
    const xExpr = parseWhereXClause(whereXMatch[2], state)
    if (xExpr) {
      const prevWhereX = state.whereX
      const snap = snapshotState(state)
      state.whereX = xExpr
      const steps = parseSentence(whereXMatch[1], state)
      state.whereX = prevWhereX
      if (steps) return steps
      restoreState(state, snap)
    }
  }

  // First try as one atomic clause (snapshot/restore so a partial match that allocates a target never leaks!)
  const atomicSnap = snapshotState(state)
  const whole = parseAtomicClause(trimmed, state)
  if (whole) return whole
  restoreState(state, atomicSnap)

  // Try splitting on ", then " (e.g. "Draw a card, then discard a card", "Exile all Zombies, then return all Human creature cards...")
  const thenIdx = trimmed.indexOf(', then ')
  if (thenIdx !== -1 && !/^exile .+?, then return (?:it|that card)\b/i.test(trimmed)) {
    const left = trimmed.slice(0, thenIdx)
    const right = trimmed.slice(thenIdx + ', then '.length)
    const snap = snapshotState(state)
    const leftSteps = parseSentence(left, state)
    const rightSteps = leftSteps ? parseSentence(right, state) : null
    if (leftSteps && rightSteps) return [...leftSteps, ...rightSteps]
    restoreState(state, snap)
  }

  // Try splitting on " and " for two independent clauses (e.g. "You draw two cards and you lose 2 life",
  // "Tap that creature and it doesn't untap during its controller's next untap step")
  const andMatch = /^(.+?)\s+and\s+((?:you |each |target |it doesn't |that creature doesn't |those creatures don't |draw |draws |discard |discards |scry |surveil |mill |mills |gain |gains |lose |loses |put |destroy |exile |tap |untap |create |creates |return |sacrifice |sacrifices ).+)$/i.exec(trimmed)
  if (andMatch) {
    const snap = snapshotState(state)
    const leftSteps = parseSentence(andMatch[1], state)
    if (leftSteps) {
      let rightRaw = andMatch[2]
      // Shared player subject: "Target player draws two cards and loses 2 life" -> "that player loses 2 life"
      if (/^(?:draws|discards|mills|gains|loses|sacrifices|creates)\s+/i.test(rightRaw)) {
        const subj = /^(target player|target opponent|each opponent|each player|that player|you)\s+/i.exec(andMatch[1].trim())
        if (subj) {
          const inherited = /^target /i.test(subj[1]) ? 'that player' : subj[1]
          rightRaw = `${inherited} ${rightRaw}`
        }
      }
      const rightSteps = parseSentence(rightRaw, state)
      if (rightSteps) return [...leftSteps, ...rightSteps]
    }
    restoreState(state, snap)
  }

  return null
}

const BLOCK_PATTERN_DEPS = { parseSentence }

/**
 * Compile one or more effect sentences into `{ targets, effect: [effectProgram] }` or `null`.
 */
export function compileEffectBlock(text, ctx, { labelOverride = null } = {}) {
  const state = createEffectState(ctx)
  const sentences = splitSentences(text)
  if (sentences.length === 0) return null

  // Track steps grouped by sentence so multi-target / counted-target / optional-target spells
  // can emit per-target instructions (CR 608.2b: each target checked independently, untargeted steps run once!).
  const sentenceGroups = []
  const pushGroup = (steps, targetRange) => {
    sentenceGroups.push({ steps, targetStart: targetRange.start, targetEnd: targetRange.end })
  }

  for (let idx = 0; idx < sentences.length; idx += 1) {
    const sentence = sentences[idx]
    const tStart = state.targets.length

    const patternRes = tryMatchBlockPattern(sentences, idx, state, sentenceGroups, tStart, BLOCK_PATTERN_DEPS)
    if (patternRes) {
      if (patternRes.abort) return null
      if (patternRes.steps) pushGroup(patternRes.steps, { start: tStart, end: state.targets.length })
      idx += patternRes.consumed - 1
      continue
    }

    const steps = parseSentence(sentence, state)
    if (!steps || steps.length === 0) return null
    // Keep pronoun follow-ups ("It doesn't untap...", "Those creatures don't untap...", "Goad them.") inside
    // the previous sentence group so counted/targeted instructions repeat all steps on the target!
    const referencesPrevTarget = sentenceGroups.length > 0 && state.targets.length === tStart
      && (
        /^(?:it|they|those (?:creatures|permanents|artifacts|enchantments|lands)|that (?:creature|permanent|artifact|enchantment|land))\b/i.test(sentence)
        || (state.lastTarget?.field && JSON.stringify(steps).includes(`"slot":"${state.lastTarget.field}"`))
      )
    if (referencesPrevTarget) {
      sentenceGroups.at(-1).steps.push(...steps)
    } else {
      pushGroup(steps, { start: tStart, end: state.targets.length })
    }
  }

  return finalizeEffectProgram(sentenceGroups, state, labelOverride ?? text)
}

function finalizeEffectProgram(sentenceGroups, state, rawLabel) {
  // Only tag `targetGroup: true` when pairedTargets cannot handle the combination
  // (4+ targets, or 2+ targets with a counted group `maxTargets > 1`). Plain 2-target
  // and 3-target spells use native pairedTargets so callers and UI work seamlessly!
  const needsTargetGroups = state.targets.length >= 4
    || (state.targets.length >= 2 && state.targets.some((t) => Number.isSafeInteger(t.maxTargets) && t.maxTargets > 1))
  const finalTargets = needsTargetGroups
    ? state.targets.map((t) => ({ ...t, targetGroup: true }))
    : state.targets

  // Determine whether we should emit per-sentence instructions so each target slot is
  // evaluated independently (CR 608.2b) and untargeted follow-ups run once (Calamitous Tide,
  // Heritage Reclamation, Combat Tutorial, Essence Capture, Bounty of Might, etc.).
  const hasCountedOrOptionalTarget = state.targets.some((t) => t.minTargets === 0 || Number.isSafeInteger(t.maxTargets))
  const splitPerSentence = !needsTargetGroups && sentenceGroups.length >= 2 && (state.targets.length >= 2 || hasCountedOrOptionalTarget)

  const label = rawLabel.trim().slice(0, 200)
  const effect = []

  if (splitPerSentence) {
    for (const grp of sentenceGroups) {
      let grpSteps = grp.steps
      let grpJson = JSON.stringify(grpSteps)
      const grpSlots = {}
      for (const [k, v] of Object.entries(state.slotFields)) {
        if (grpJson.includes(`"slot":"${k}"`)) grpSlots[k] = v
      }
      // Per server/rules-casting/stack.mjs:261-278, a standalone split instruction operating ONLY on
      // the 2nd or 3rd target holds that target in `targetCardId` / `targetSeatId` (not `thirdTargetCardId`).
      if (!grpSlots.targetCardId && grpSlots.thirdTargetCardId && !grpSlots.secondTargetCardId) {
        grpSlots.targetCardId = grpSlots.thirdTargetCardId
        delete grpSlots.thirdTargetCardId
        grpSteps = JSON.parse(grpJson.replaceAll('"slot":"thirdTargetCardId"', '"slot":"targetCardId"'))
        grpJson = JSON.stringify(grpSteps)
      } else if (!grpSlots.targetCardId && grpSlots.secondTargetCardId && !grpSlots.thirdTargetCardId) {
        grpSlots.targetCardId = grpSlots.secondTargetCardId
        delete grpSlots.secondTargetCardId
        grpSteps = JSON.parse(grpJson.replaceAll('"slot":"secondTargetCardId"', '"slot":"targetCardId"'))
        grpJson = JSON.stringify(grpSteps)
      }
      if (!grpSlots.targetSeatId && grpSlots.thirdTargetSeatId && !grpSlots.secondTargetSeatId) {
        grpSlots.targetSeatId = grpSlots.thirdTargetSeatId
        delete grpSlots.thirdTargetSeatId
        grpSteps = JSON.parse(grpJson.replaceAll('"slot":"thirdTargetSeatId"', '"slot":"targetSeatId"'))
        grpJson = JSON.stringify(grpSteps)
      } else if (!grpSlots.targetSeatId && grpSlots.secondTargetSeatId && !grpSlots.thirdTargetSeatId) {
        grpSlots.targetSeatId = grpSlots.secondTargetSeatId
        delete grpSlots.secondTargetSeatId
        grpSteps = JSON.parse(grpJson.replaceAll('"slot":"secondTargetSeatId"', '"slot":"targetSeatId"'))
        grpJson = JSON.stringify(grpSteps)
      }
      // Only attach targets newly introduced by this group so declaredTargetsOf(effect) never duplicates targets!
      const grpTargets = finalTargets.slice(grp.targetStart, grp.targetEnd)
      const needsAllTargets = grpSteps.some((st) => st.op === 'fight' || (st.op === 'dealDamage' && st.sourceCardId && st.targetCardId))
      const subChunks = splitOnHaltingOps(grpSteps)
      for (let ci = 0; ci < subChunks.length; ci += 1) {
        effect.push({
          type: 'effectProgram',
          label,
          ...(ci === 0 && grpTargets.length > 0 ? { targets: grpTargets } : {}),
          ...(needsAllTargets ? { requireAllTargets: true } : {}),
          ...grpSlots,
          ...(Object.keys(state.bindings).length > 0 ? { bindings: state.bindings } : {}),
          program: subChunks[ci],
        })
      }
    }
  } else {
    const flatProgram = sentenceGroups.flatMap((g) => g.steps)
    const needsAllTargets = state.targets.length >= 2 && flatProgram.some((st) => st.op === 'fight' || (st.op === 'dealDamage' && st.sourceCardId && st.targetCardId))
    const chunks = splitOnHaltingOps(flatProgram)
    for (let chunkIdx = 0; chunkIdx < chunks.length; chunkIdx += 1) {
      effect.push({
        type: 'effectProgram',
        label,
        ...(chunkIdx === 0 && finalTargets.length > 0 ? { targets: finalTargets } : {}),
        ...(needsAllTargets ? { requireAllTargets: true } : {}),
        ...(state.dropIllegalTargets ? { dropIllegalTargets: true } : {}),
        ...state.slotFields,
        ...(Object.keys(state.bindings).length > 0 ? { bindings: state.bindings } : {}),
        program: chunks[chunkIdx],
      })
    }
  }

  return {
    ...(finalTargets.length > 0 ? { targets: finalTargets } : {}),
    effect,
  }
}

/**
 * Compile a modal block starting with "Choose one —" / "Choose two —" / "Choose one or both —" / "Choose one or more —"
 * followed by `• ...` bullet lines. Returns `{ modes, modeCount?, effect: [] }` or `null`.
 */
export function compileModalBlock(lines, ctx, { isSpell = false } = {}) {
  if (lines.length < 3) return null
  const header = lines[0].trim()
  let modeCount = null
  let isChooseOne = false
  if (/^choose one\s*[—-]$/i.test(header)) {
    isChooseOne = true
  } else if (/^choose two\s*[—-]$/i.test(header)) {
    modeCount = { min: 2, max: 2 }
  } else if (/^choose one or both\s*[—-]$/i.test(header)) {
    modeCount = { min: 1, max: 2 }
  } else if (/^choose one or more\s*[—-]$/i.test(header)) {
    modeCount = { min: 1, max: lines.length - 1 }
  } else {
    return null
  }

  const modes = []
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i].trim()
    if (!line.startsWith('•')) return null
    const rawBody = line.slice(1).trim()
    const body = stripAbilityWord(rawBody)
    const compiled = compileEffectBlock(body, ctx)
    if (!compiled) return null
    modes.push({
      label: rawBody.slice(0, 200),
      ...(compiled.targets ? { targets: compiled.targets } : {}),
      effect: compiled.effect,
    })
  }
  // Emit `modeCount: { min: 1, max: 1 }` on "Choose one —" spells when modes need per-mode
  // `modeTargets`: counted-target modes (`maxTargets > 1`), stack/graveyard-mixed modes
  // (Archmage's/Darigaaz's/Misery/Ebony/Dawn Charm), or 2-mode all-targeted anyDamage+battlefield
  // spells (Start from Scratch). Omit `modeCount` for plain 1-target charms (Abrade, Selesnya Charm,
  // Healing Salve, Boros Charm, Abuna's Chant) so top-level target slots work cleanly.
  if (isChooseOne && isSpell) {
    const zones = new Set()
    let hasCountedMode = false
    for (const m of modes) {
      for (const t of m.targets ?? []) {
        if (Number.isSafeInteger(t.maxTargets) && t.maxTargets > 1) hasCountedMode = true
        if (t.zone === 'stack') zones.add('stack')
        else if (t.zone === 'graveyard') zones.add('graveyard')
        else if (t.cardId && t.seatId) zones.add('anyDamage')
        else if (t.seatId) zones.add('seat')
        else if (t.cardId) zones.add('battlefield')
      }
    }
    const hasSpecialZone = zones.has('stack') || zones.has('graveyard')
    const isTwoModeAnyPlusBf = modes.length === 2 && modes.every((m) => (m.targets?.length ?? 0) > 0)
      && zones.has('anyDamage') && zones.has('battlefield')
    if (hasCountedMode
      || (hasSpecialZone && zones.size >= 2)
      || (zones.has('stack') && modes.some((m) => !m.targets || m.targets.length === 0))
      || isTwoModeAnyPlusBf) {
      modeCount = { min: 1, max: 1 }
    }
  }
  return {
    modes,
    ...(modeCount ? { modeCount } : {}),
    effect: [],
  }
}
