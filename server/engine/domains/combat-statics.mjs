// Browser-bundle-safe helpers for Combat/Blocker Additives,
// Auras/Equipment, Protection/Shroud & Static Filters.
// IMPORTANT: Keep 100% browser-bundle safe (no node:* imports) because
// server/rules-characteristics.mjs imports helpers from here.
// Always guard any battlefield/graveyard scan with an O(1) fast path.

export const CARD_TYPES_LIST = Object.freeze([
  'Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Kindred', 'Land', 'Planeswalker', 'Sorcery',
])

export const BASIC_LAND_TYPES = Object.freeze(['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'])

export const NONBASIC_LAND_TYPES = Object.freeze([
  'Cave', 'Desert', 'Gate', 'Lair', 'Locus', 'Mine', 'Planet', 'Power-Plant', 'Sphere', 'Tower', 'Town', "Urza's",
])

export const ALL_LAND_TYPES = Object.freeze([...BASIC_LAND_TYPES, ...NONBASIC_LAND_TYPES])

export const ODRIC_KEYWORDS = Object.freeze([
  'Flying', 'First strike', 'Double strike', 'Deathtouch', 'Haste', 'Hexproof',
  'Indestructible', 'Lifelink', 'Menace', 'Reach', 'Trample', 'Vigilance',
])

export const CAIRN_WANDERER_KEYWORDS = Object.freeze([
  'Flying', 'Fear', 'First strike', 'Double strike', 'Deathtouch', 'Haste',
  'Landwalk', 'Lifelink', 'Protection', 'Reach', 'Trample', 'Shroud', 'Vigilance',
])

export const CONCERTED_EFFORT_KEYWORDS = Object.freeze([
  'Flying', 'Fear', 'First strike', 'Double strike', 'Landwalk', 'Protection', 'Trample', 'Vigilance',
])

export const WRETCHED_BONEMASS_KEYWORDS = Object.freeze([
  'Flying', 'First strike', 'Double strike', 'Deathtouch', 'Haste', 'Hexproof',
  'Indestructible', 'Lifelink', 'Menace', 'Protection', 'Reach', 'Trample', 'Vigilance',
])

// Snapshot-safe per-turn / per-combat tracking under enumerable Symbols on turnState
// so `{ ...turnState }` preserves them across step transitions while JSON snapshots omit them.
const CHOOSE_ALL_VOTES_SYM = Symbol.for('mtg.p64d.chooseAllVotesThisTurn')
const EXTRA_COMBAT_ATTACKER_FILTER_SYM = Symbol.for('mtg.p64d.extraCombatAttackerFilter')
const ACTIVE_COMBAT_ATTACKER_FILTER_SYM = Symbol.for('mtg.p64d.activeCombatAttackerFilter')
const FORCED_ATTACKERS_THIS_COMBAT_SYM = Symbol.for('mtg.p64d.forcedAttackersThisCombat')
const BRUTAL_HORDECHIEF_COMBAT_SYM = Symbol.for('mtg.p64d.brutalHordechiefCombat')
const CHAOS_DRAGON_CANT_ATTACK_SYM = Symbol.for('mtg.p64d.chaosDragonCantAttack')
const SHROUD_BYPASS_SEATS_SYM = Symbol.for('mtg.p64d.shroudBypassSeats')
const NEXT_FREE_SPELL_TYPE_SYM = Symbol.for('mtg.p64d.nextFreeSpellOfType')

// ---------------------------------------------------------------------------
// 1. Voting & Villainous Choices (#1 Ballot Broker, #2 Illusion of Choice,
//    #3 The Valeyard, #4 Tivit, Seller of Secrets)
// ---------------------------------------------------------------------------
export function getExtraVoteCount(seats, turnState, voterSeatId, cardHasRuleFn, hasLostFn) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(voterSeatId)) return 0
  const seat = seats.find((s) => s.id === voterSeatId && !s.isEliminated)
  if (!seat) return 0
  let count = 0
  for (const perm of seat.battlefieldCards ?? []) {
    if (cardHasRuleFn(perm, 'extraVoteStatic', seats, turnState) === true && !hasLostFn(perm, seats, turnState)) {
      count += 1
    }
  }
  return count
}

export function setChooseAllVotesThisTurn(turnState, controllerSeatId) {
  if (!turnState || !Number.isSafeInteger(controllerSeatId)) return
  const nextTs = (turnState[CHOOSE_ALL_VOTES_SYM]?.timestamp ?? 0) + 1
  turnState[CHOOSE_ALL_VOTES_SYM] = {
    turnNumber: turnState.turnNumber ?? 0,
    controllerSeatId,
    timestamp: nextTs,
  }
}

export function getVoteChooserSeatId(turnState, voterSeatId) {
  const entry = turnState?.[CHOOSE_ALL_VOTES_SYM]
  if (entry && entry.turnNumber === (turnState.turnNumber ?? 0) && Number.isSafeInteger(entry.controllerSeatId)) {
    return entry.controllerSeatId
  }
  return voterSeatId
}

export function getExtraVillainousChoiceCount(seats, turnState, victimSeatId, cardHasRuleFn, hasLostFn) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(victimSeatId)) return 0
  let count = 0
  for (const seat of seats) {
    if (seat.id === victimSeatId || seat.isEliminated) continue
    for (const perm of seat.battlefieldCards ?? []) {
      if (cardHasRuleFn(perm, 'extraVillainousChoiceForOpponents', seats, turnState) === true
        && !hasLostFn(perm, seats, turnState)) {
        count += 1
      }
    }
  }
  return count
}

// ---------------------------------------------------------------------------
// 2. Eminence Command-Zone Cost Reductions (#11 The Ur-Dragon, #12 The Ur-Sphinx)
// ---------------------------------------------------------------------------
export function getEminenceCostReductions(seats, actorSeatId, spellCard, spellTypeLine, getCardRuleDefFn) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(actorSeatId) || !spellCard) return 0
  const seat = seats.find((s) => s.id === actorSeatId && !s.isEliminated)
  if (!seat) return 0
  const commanders = [seat.commanderCard, seat.partnerCommanderCard, ...(seat.commandZoneCards ?? [])].filter(Boolean)
  if (commanders.length === 0) return 0
  const subtypePart = String(spellTypeLine ?? spellCard.type_line ?? '').split(/\s+[—-]\s+/, 2)[1] ?? ''
  const hasAll = Boolean(spellCard.allCreatureTypes || (spellCard.keywords ?? []).some((k) => String(k).toLowerCase() === 'changeling'))
  let totalGeneric = 0
  for (const cmd of commanders) {
    if (cmd.id === spellCard.id) continue
    const def = getCardRuleDefFn(cmd)
    const em = def?.eminenceCostReduction
    if (!em || typeof em !== 'object') continue
    if (em.otherOnly !== false && cmd.id === spellCard.id) continue
    const subtype = em.subtype
    if (typeof subtype === 'string' && subtype.length > 0) {
      const re = new RegExp(`\\b${subtype.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i')
      if (!hasAll && !re.test(subtypePart)) continue
    }
    if (Number.isSafeInteger(em.generic) && em.generic > 0) {
      totalGeneric += em.generic
    }
  }
  return totalGeneric
}

// ---------------------------------------------------------------------------
// 3. Extra Combat Attacker Filter (#50 Bumi, Unleashed)
// ---------------------------------------------------------------------------
export function queueNextExtraCombatAttackerFilter(turnState, filter) {
  if (!turnState || !filter) return
  const existing = Array.isArray(turnState[EXTRA_COMBAT_ATTACKER_FILTER_SYM])
    ? [...turnState[EXTRA_COMBAT_ATTACKER_FILTER_SYM]]
    : []
  existing.push({ turnNumber: turnState.turnNumber ?? 0, filter })
  turnState[EXTRA_COMBAT_ATTACKER_FILTER_SYM] = existing
}

export function consumeQueuedExtraCombatAttackerFilter(turnState) {
  if (!turnState) return
  const queue = Array.isArray(turnState[EXTRA_COMBAT_ATTACKER_FILTER_SYM])
    ? [...turnState[EXTRA_COMBAT_ATTACKER_FILTER_SYM]]
    : []
  const next = queue.shift()
  turnState[EXTRA_COMBAT_ATTACKER_FILTER_SYM] = queue
  if (next && next.turnNumber === (turnState.turnNumber ?? 0)) {
    turnState[ACTIVE_COMBAT_ATTACKER_FILTER_SYM] = {
      turnNumber: turnState.turnNumber ?? 0,
      filter: next.filter,
    }
  } else {
    delete turnState[ACTIVE_COMBAT_ATTACKER_FILTER_SYM]
  }
}

export function clearActiveCombatAttackerFilter(turnState) {
  if (!turnState) return
  delete turnState[ACTIVE_COMBAT_ATTACKER_FILTER_SYM]
}

export function getActiveCombatAttackerFilter(turnState) {
  const active = turnState?.[ACTIVE_COMBAT_ATTACKER_FILTER_SYM]
  if (!active || active.turnNumber !== (turnState.turnNumber ?? 0)) return null
  return active.filter ?? null
}

// ---------------------------------------------------------------------------
// 4. Forced Attackers Tracking (#52 Firkraag, Cunning Instigator)
// ---------------------------------------------------------------------------
export function recordForcedAttackersThisCombat(turnState, forcedEntries) {
  if (!turnState) return
  const set = new Set()
  for (const entry of forcedEntries ?? []) {
    if (entry?.cardId) set.add(`${entry.cardId}\0${entry.exits ?? 0}`)
  }
  turnState[FORCED_ATTACKERS_THIS_COMBAT_SYM] = {
    turnNumber: turnState.turnNumber ?? 0,
    keys: set,
  }
}

export function wasCreatureForcedToAttackThisCombat(turnState, cardId, exits = 0) {
  const rec = turnState?.[FORCED_ATTACKERS_THIS_COMBAT_SYM]
  if (!rec || rec.turnNumber !== (turnState.turnNumber ?? 0)) return false
  return rec.keys.has(`${cardId}\0${exits}`)
}

// ---------------------------------------------------------------------------
// 5. Brutal Hordechief (#30): Opponents' creatures block if able & you choose how
// ---------------------------------------------------------------------------
export function setBrutalHordechiefCombatEffect(turnState, controllerSeatId) {
  if (!turnState || !Number.isSafeInteger(controllerSeatId)) return
  turnState[BRUTAL_HORDECHIEF_COMBAT_SYM] = {
    turnNumber: turnState.turnNumber ?? 0,
    controllerSeatId,
  }
}

export function getBrutalHordechiefCombatEffect(turnState) {
  const rec = turnState?.[BRUTAL_HORDECHIEF_COMBAT_SYM]
  if (!rec || rec.turnNumber !== (turnState.turnNumber ?? 0)) return null
  return rec
}

// ---------------------------------------------------------------------------
// 6. Chaos Dragon (#63): Can't attack highest-rolling opponents or their PWs this combat
// ---------------------------------------------------------------------------
export function setChaosDragonCantAttackSeats(turnState, cardId, exits, seatIds) {
  if (!turnState || typeof cardId !== 'string') return
  const prev = turnState[CHAOS_DRAGON_CANT_ATTACK_SYM]
  const entries = prev && prev.turnNumber === (turnState.turnNumber ?? 0) ? [...prev.entries] : []
  entries.push({ cardId, exits: exits ?? 0, seatIds: [...seatIds] })
  turnState[CHAOS_DRAGON_CANT_ATTACK_SYM] = { turnNumber: turnState.turnNumber ?? 0, entries }
}

export function clearChaosDragonCantAttack(turnState) {
  if (!turnState) return
  delete turnState[CHAOS_DRAGON_CANT_ATTACK_SYM]
}

export function isChaosDragonAttackForbidden(turnState, card, defenderSeatId) {
  const rec = turnState?.[CHAOS_DRAGON_CANT_ATTACK_SYM]
  if (!rec || rec.turnNumber !== (turnState.turnNumber ?? 0) || !card) return false
  const exits = card.battlefieldExits ?? 0
  return rec.entries.some((e) => e.cardId === card.id && e.exits === exits && e.seatIds.includes(defenderSeatId))
}

// ---------------------------------------------------------------------------
// 7. Arctic Foxes (#41) & Hipparion (#28): Defender-conditioned blocker filter
//    and attacker-filtered block payment
// ---------------------------------------------------------------------------
export function isBlockedByArcticFoxesRule(seats, turnState, attackerChars, blockerCard, blockerSeat, defendingSeat, matchesObjectFn) {
  const rules = attackerChars?.cantBeBlockedByIfDefendingControls
  if (!Array.isArray(rules) || rules.length === 0 || !defendingSeat) return false
  for (const rule of rules) {
    const defCtx = { seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: defendingSeat.id } }
    const defMatches = (defendingSeat.battlefieldCards ?? []).some((perm) =>
      matchesObjectFn(defCtx, perm, defendingSeat, rule.defenderControls))
    if (!defMatches) continue
    const blkCtx = { seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: blockerSeat?.id ?? defendingSeat.id } }
    if (matchesObjectFn(blkCtx, blockerCard, blockerSeat, rule.blockerFilter)) return true
  }
  return false
}

export function getFilteredBlockPayment(seats, turnState, blockerChars, attackerCard, attackerSeat, matchesObjectFn) {
  const payments = blockerChars?.blockPayments
  if (!Array.isArray(payments) || payments.length === 0 || !attackerCard) return 0
  let total = 0
  for (const p of payments) {
    if (!p?.attackerFilter) continue
    const ctx = {
      seats, turnState, bindings: {}, subject: null,
      stackObject: { controllerSeatId: p.controllerSeatId ?? attackerSeat?.id, sourceCardId: p.sourceCardId },
    }
    if (matchesObjectFn(ctx, attackerCard, attackerSeat, p.attackerFilter)) {
      if (Number.isSafeInteger(p.generic) && p.generic > 0) total += p.generic
    }
  }
  return total
}

// ---------------------------------------------------------------------------
// 8. Keyword / Protection / Landwalk Extraction (#35 Odric, #38 Wretched Bonemass,
//    #61 Cairn Wanderer, #65 Selective Adaptation, #79 Concerted Effort)
// ---------------------------------------------------------------------------
export function extractKeywordMatches(card, derivedChars, targetList) {
  const foundKeywords = new Set()
  const foundProtections = new Set()
  const rawKeywords = [
    ...(Array.isArray(derivedChars?.keywords) ? derivedChars.keywords : (Array.isArray(card?.keywords) ? card.keywords : [])),
  ]
  const oracle = String(card?.oracle_text ?? card?.card_faces?.[0]?.oracle_text ?? '')
  const wantsLandwalk = targetList.includes('Landwalk')
  const wantsProtection = targetList.includes('Protection')

  for (const kw of rawKeywords) {
    if (typeof kw !== 'string') continue
    const trimmed = kw.trim()
    const lower = trimmed.toLowerCase()
    for (const target of targetList) {
      if (target === 'Landwalk') continue
      if (target === 'Protection') continue
      if (lower === target.toLowerCase()) foundKeywords.add(target)
      else if (target === 'Hexproof' && /^hexproof from\b/i.test(trimmed)) foundKeywords.add('Hexproof')
    }
    if (wantsLandwalk && /(?:walk)$/i.test(trimmed) && !/^planeswalk$/i.test(trimmed)) {
      foundKeywords.add(trimmed)
    }
    if (wantsProtection && /^protection from /i.test(trimmed)) {
      foundKeywords.add(trimmed)
      foundProtections.add(trimmed.replace(/^protection from\s+/i, '').trim())
    }
  }

  // Also capture structured protections from derivedChars or oracle text.
  if (wantsProtection) {
    for (const q of [...(derivedChars?.protections ?? []), ...(derivedChars?.protectionQualities ?? [])]) {
      if (typeof q === 'string' && q.trim()) {
        foundProtections.add(q.trim())
        foundKeywords.add(`Protection from ${q.trim()}`)
      }
    }
    for (const m of oracle.matchAll(/\bprotection from ([^.,;\n()]+)/gi)) {
      const phrase = m[1].trim()
      if (!phrase) continue
      // Split "white and from blue" or "red and green" carefully
      const parts = phrase.split(/\s+and\s+(?:from\s+)?/i).map((s) => s.trim()).filter(Boolean)
      for (const part of parts) {
        if (/^(?:everything|white|blue|black|red|green|multicolored|monocolored|colorless|creatures?|artifacts?|enchantments?|instants?|sorceries|lands?|planeswalkers?|battles?|snow|arcane|[a-z]+s?)$/i.test(part)) {
          foundProtections.add(part)
          foundKeywords.add(`Protection from ${part}`)
        }
      }
    }
  }

  if (wantsLandwalk) {
    for (const m of oracle.matchAll(/\b((?:nonbasic\s+|snow\s+|legendary\s+)?(?:plains|island|swamp|mountain|forest|desert|land)walk)\b/gi)) {
      const lw = m[1].trim()
      foundKeywords.add(lw[0].toUpperCase() + lw.slice(1).toLowerCase())
    }
  }

  return { keywords: [...foundKeywords], protections: [...foundProtections] }
}

export function cardHasAnyMatchingKeyword(card, derivedChars, keywordName) {
  const { keywords } = extractKeywordMatches(card, derivedChars, [keywordName])
  return keywords.length > 0
}

export function countDistinctKeywordsAmongControlledCreatures(seats, turnState, seatId, keywordList, deriveFn) {
  const seat = (seats ?? []).find((s) => s.id === seatId && !s.isEliminated)
  if (!seat) return 0
  const found = new Set()
  for (const perm of seat.battlefieldCards ?? []) {
    const chars = deriveFn(perm, turnState?.continuousEffects ?? [], seats, turnState)
    if (!/\bCreature\b/i.test(chars?.typeLine ?? perm.type_line ?? '')) continue
    const { keywords } = extractKeywordMatches(perm, chars, keywordList)
    for (const k of keywords) found.add(k.toLowerCase())
  }
  return found.size
}

export function countDistinctTwoColorPairs(seats, turnState, seatId, deriveFn) {
  const seat = (seats ?? []).find((s) => s.id === seatId && !s.isEliminated)
  if (!seat) return 0
  const pairs = new Set()
  for (const perm of seat.battlefieldCards ?? []) {
    const chars = deriveFn(perm, turnState?.continuousEffects ?? [], seats, turnState)
    const colors = [...new Set((chars?.colors ?? perm.colors ?? []).map((c) => String(c).toUpperCase()).filter((c) => /^[WUBRG]$/.test(c)))]
    if (colors.length === 2) {
      colors.sort()
      pairs.add(colors.join(''))
    }
  }
  return pairs.size
}

// ---------------------------------------------------------------------------
// 9. Wretched Bonemass (#38) & Cairn Wanderer (#61) characteristics helpers
//    (O(1) guarded — only invoked on cards carrying those exact statics)
// ---------------------------------------------------------------------------
export function computeCraftedTotalPower(seats, permanent, craftMaterialsOfFn) {
  if (!permanent || !Number.isSafeInteger(permanent.craftedExits)) return 0
  if ((permanent.battlefieldExits ?? 0) !== permanent.craftedExits) return 0
  let total = 0
  for (const mat of craftMaterialsOfFn(seats, permanent)) {
    const p = Number(mat?.power)
    if (Number.isFinite(p)) total += p
  }
  return total
}

export function collectCraftedKeywordsAndProtections(seats, permanent, craftMaterialsOfFn) {
  if (!permanent || !Number.isSafeInteger(permanent.craftedExits)) return { keywords: [], protections: [] }
  if ((permanent.battlefieldExits ?? 0) !== permanent.craftedExits) return { keywords: [], protections: [] }
  const kws = new Set()
  const prots = new Set()
  for (const mat of craftMaterialsOfFn(seats, permanent)) {
    const { keywords, protections } = extractKeywordMatches(mat, null, WRETCHED_BONEMASS_KEYWORDS)
    for (const k of keywords) kws.add(k)
    for (const p of protections) prots.add(p)
  }
  return { keywords: [...kws], protections: [...prots] }
}

export function collectGraveyardSharedKeywords(seats, keywordList = CAIRN_WANDERER_KEYWORDS) {
  const kws = new Set()
  const prots = new Set()
  for (const seat of seats ?? []) {
    for (const card of seat.graveyardCards ?? []) {
      const tl = String(card?.card_faces?.[0]?.type_line ?? card?.type_line ?? '')
      if (!/\bCreature\b/i.test(tl)) continue
      const { keywords, protections } = extractKeywordMatches(card, null, keywordList)
      for (const k of keywords) kws.add(k)
      for (const p of protections) prots.add(p)
    }
  }
  return { keywords: [...kws], protections: [...prots] }
}

// ---------------------------------------------------------------------------
// 10. Targeting, Shroud, Hexproof, Ward & Protection (#60 Tomik, #64 Nowhere to Run,
//     #71 Autumn Willow, #72 Runed Halo, #85 Airtight Alibi)
// ---------------------------------------------------------------------------
export function hasNowhereToRunEffect(seats, turnState, targetOwnerSeatId, targetIsCreature, cardHasRuleFn, hasLostFn) {
  if (!targetIsCreature || !Array.isArray(seats) || !Number.isSafeInteger(targetOwnerSeatId)) return false
  for (const seat of seats) {
    if (seat.id === targetOwnerSeatId || seat.isEliminated) continue
    for (const perm of seat.battlefieldCards ?? []) {
      if (cardHasRuleFn(perm, 'ignoreOpponentCreaturesHexproofAndWard', seats, turnState) === true
        && !hasLostFn(perm, seats, turnState)) {
        return true
      }
    }
  }
  return false
}

export function hasTomikLandProtection(seats, turnState, actorSeatId, card, typeLine, cardHasRuleFn, hasLostFn) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(actorSeatId) || !card) return false
  if (!/\bLand\b/i.test(String(typeLine ?? card.type_line ?? ''))) return false
  for (const seat of seats) {
    if (seat.id === actorSeatId || seat.isEliminated) continue
    for (const perm of seat.battlefieldCards ?? []) {
      if (cardHasRuleFn(perm, 'landsAndGraveyardLandsHexproofFromOpponents', seats, turnState) === true
        && !hasLostFn(perm, seats, turnState)) {
        return true
      }
    }
  }
  return false
}

export function isTomikGraveyardLandPlayProhibited(seats, turnState, actorSeatId, cardHasRuleFn, hasLostFn) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(actorSeatId)) return false
  for (const seat of seats) {
    if (seat.id === actorSeatId || seat.isEliminated) continue
    for (const perm of seat.battlefieldCards ?? []) {
      if (cardHasRuleFn(perm, 'opponentsCantPlayLandsFromGraveyard', seats, turnState) === true
        && !hasLostFn(perm, seats, turnState)) {
        return true
      }
    }
  }
  return false
}

export function grantPerSeatShroudBypass(turnState, targetCardId, exits, allowedSeatId) {
  if (!turnState || typeof targetCardId !== 'string' || !Number.isSafeInteger(allowedSeatId)) return
  const prev = turnState[SHROUD_BYPASS_SEATS_SYM]
  const entries = prev && prev.turnNumber === (turnState.turnNumber ?? 0) ? [...prev.entries] : []
  entries.push({ targetCardId, exits: exits ?? 0, allowedSeatId })
  turnState[SHROUD_BYPASS_SEATS_SYM] = { turnNumber: turnState.turnNumber ?? 0, entries }
}

export function hasPerSeatShroudBypass(turnState, targetCard, actorSeatId) {
  const rec = turnState?.[SHROUD_BYPASS_SEATS_SYM]
  if (!rec || rec.turnNumber !== (turnState.turnNumber ?? 0) || !targetCard || !Number.isSafeInteger(actorSeatId)) return false
  const exits = targetCard.battlefieldExits ?? 0
  return rec.entries.some((e) => e.targetCardId === targetCard.id && e.exits === exits && e.allowedSeatId === actorSeatId)
}

export function hasPlayerProtectionFromCardName(seats, turnState, targetSeatId, sourceCard, sourceChars, cardHasRuleFn, hasLostFn) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(targetSeatId) || !sourceCard) return false
  const sourceName = String(sourceChars?.name ?? sourceCard.name ?? '').trim().toLowerCase()
  if (!sourceName) return false
  const targetSeat = seats.find((s) => s.id === targetSeatId && !s.isEliminated)
  if (!targetSeat) return false
  for (const perm of targetSeat.battlefieldCards ?? []) {
    if (typeof perm.chosenCardName !== 'string' || !perm.chosenCardName) continue
    if (cardHasRuleFn(perm, 'playerProtectionFromChosenName', seats, turnState) === true
      && !hasLostFn(perm, seats, turnState)
      && perm.chosenCardName.trim().toLowerCase() === sourceName) {
      return true
    }
  }
  return false
}

// ---------------------------------------------------------------------------
// 11. Next Free Spell Of Chosen Type (#37 Apex Observatory)
// ---------------------------------------------------------------------------
export function grantNextSpellOfTypeFreeThisTurn(turnState, seatId, cardType) {
  if (!turnState || !Number.isSafeInteger(seatId) || typeof cardType !== 'string' || !cardType) return
  const prev = turnState[NEXT_FREE_SPELL_TYPE_SYM]
  const entries = prev && prev.turnNumber === (turnState.turnNumber ?? 0) ? [...prev.entries] : []
  entries.push({ seatId, cardType, used: false })
  turnState[NEXT_FREE_SPELL_TYPE_SYM] = { turnNumber: turnState.turnNumber ?? 0, entries }
}

export function findNextSpellOfTypeFreeGrant(turnState, seatId, cardTypeLine) {
  const rec = turnState?.[NEXT_FREE_SPELL_TYPE_SYM]
  if (!rec || rec.turnNumber !== (turnState.turnNumber ?? 0)) return null
  const types = getCardTypesOfTypeLine(cardTypeLine)
  return rec.entries.find((e) => !e.used && e.seatId === seatId && types.includes(e.cardType)) ?? null
}

export function consumeNextSpellOfTypeFreeGrant(turnState, seatId, cardTypeLine) {
  const grant = findNextSpellOfTypeFreeGrant(turnState, seatId, cardTypeLine)
  if (grant) grant.used = true
  return Boolean(grant)
}

// ---------------------------------------------------------------------------
// 12. Card-Type, Subtype Sharing, Aura Enchant Creature, Read Ahead & Station
// ---------------------------------------------------------------------------
export function getCardTypesOfTypeLine(typeLine) {
  const front = String(typeLine ?? '').split('//')[0].split(/\s+[—-]\s+/)[0]
  const out = []
  for (const t of CARD_TYPES_LIST) {
    if (t === 'Kindred') {
      if (/\b(?:Kindred|Tribal)\b/i.test(front)) out.push('Kindred')
    } else if (new RegExp(`\\b${t}\\b`, 'i').test(front)) {
      out.push(t)
    }
  }
  return out
}

export function cardsShareCardType(typeLineA, typeLineB) {
  const a = getCardTypesOfTypeLine(typeLineA)
  if (a.length === 0) return false
  const b = new Set(getCardTypesOfTypeLine(typeLineB))
  return a.some((t) => b.has(t))
}

export function cardsShareListedType(typeLineA, typeLineB, listedTypes) {
  const a = getCardTypesOfTypeLine(typeLineA).filter((t) => listedTypes.includes(t))
  if (a.length === 0) return false
  const b = new Set(getCardTypesOfTypeLine(typeLineB))
  return a.some((t) => b.has(t))
}

export function controlsCreaturesSharingType(seats, turnState, seatId, minCount, deriveFn, getCreatureTypesFn, hasEveryCreatureTypeFn) {
  const seat = (seats ?? []).find((s) => s.id === seatId && !s.isEliminated)
  if (!seat) return false
  const creatures = []
  let changelingCount = 0
  const typeCounts = new Map()
  for (const perm of seat.battlefieldCards ?? []) {
    const chars = deriveFn(perm, turnState?.continuousEffects ?? [], seats, turnState)
    if (!/\bCreature\b/i.test(chars?.typeLine ?? perm.type_line ?? '')) continue
    creatures.push({ perm, chars })
    if (hasEveryCreatureTypeFn(perm, chars)) {
      changelingCount += 1
    } else {
      const types = new Set(getCreatureTypesFn(perm, chars).map((t) => String(t).toLowerCase()))
      for (const t of types) typeCounts.set(t, (typeCounts.get(t) ?? 0) + 1)
    }
  }
  if (changelingCount >= minCount) return true
  for (const count of typeCounts.values()) {
    if (count + changelingCount >= minCount) return true
  }
  return false
}

export function cardHasEnchantCreature(card) {
  if (!card) return false
  const tl = String(card.card_faces?.[0]?.type_line ?? card.type_line ?? '')
  if (!/\bAura\b/i.test(tl)) return false
  const oracle = String(card.card_faces?.[0]?.oracle_text ?? card.oracle_text ?? '')
  const lines = oracle.split('\n')
  for (const line of lines) {
    const m = /^Enchant\s+(.+)$/i.exec(line.trim())
    if (!m) continue
    const targetPhrase = m[1].replace(/\s*\([^)]*\)\s*$/, '').trim()
    if (/\bnoncreature\b/i.test(targetPhrase)) continue
    if (/\bcreature\b/i.test(targetPhrase)) return true
  }
  return false
}

export function hasReadAheadGrantForSagas(seats, turnState, seatId, cardHasRuleFn, hasLostFn) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(seatId)) return false
  const seat = seats.find((s) => s.id === seatId && !s.isEliminated)
  if (!seat) return false
  for (const perm of seat.battlefieldCards ?? []) {
    if (cardHasRuleFn(perm, 'sagasHaveReadAhead', seats, turnState) === true && !hasLostFn(perm, seats, turnState)) {
      return true
    }
  }
  return false
}

export function hasStationUsingToughness(seats, turnState, seatId, cardHasRuleFn, hasLostFn) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(seatId)) return false
  const seat = seats.find((s) => s.id === seatId && !s.isEliminated)
  if (!seat) return false
  for (const perm of seat.battlefieldCards ?? []) {
    if (cardHasRuleFn(perm, 'stationsUsingToughnessIfGreater', seats, turnState) === true && !hasLostFn(perm, seats, turnState)) {
      return true
    }
  }
  return false
}

export function hasDyingAloneWatcher(seats, getCardRuleDefinitionFn) {
  if (!Array.isArray(seats) || typeof getCardRuleDefinitionFn !== 'function') return false
  for (const seat of seats) {
    for (const card of seat.battlefieldCards ?? []) {
      const rule = getCardRuleDefinitionFn(card)
      if (rule?.triggeredAbilities?.some((t) => t?.filterP64dDyingAlone === true)) return true
    }
  }
  return false
}
