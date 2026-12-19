// Stack/Spell Copies & Control, Mana Replacements, Coin/Die/Clash & Structural Remainder.
// Pure leaf module (NO `node:*` imports) so `server/rules-characteristics.mjs` remains browser-bundle safe.

const MANA_COLORS = ['white', 'blue', 'black', 'red', 'green', 'colorless']
const COLORED_MANA = ['white', 'blue', 'black', 'red', 'green']

// Snapshot-safe per-turn tracking using enumerable Symbol.for keys on turnState (RV42 compliant:
// survives `{ ...turnState }` step transitions and is invisible to JSON snapshots).
const FIRST_COIN_FLIP_USED = Symbol.for('p63fFirstCoinFlipUsed')
const NIGHT_SHIFT_USED = Symbol.for('p63fNightShiftUsed')
const NO_COMBAT_DAMAGE_CARDS = Symbol.for('p63fNoCombatDamageCards')
const SCHEDULED_TURN_CONTROLS = Symbol.for('p63fScheduledTurnControls')
const ACTIVE_TURN_CONTROL = Symbol.for('p63fActiveTurnControl')

function getTurnBucket(turnState, sym) {
  if (!turnState || !Object.isExtensible(turnState)) return null
  const cur = turnState[sym]
  if (cur && cur.turnNumber === turnState.turnNumber) return cur
  const fresh = { turnNumber: turnState.turnNumber, map: {} }
  turnState[sym] = fresh
  return fresh
}

// ---------------------------------------------------------------------------
// 1. Unspent Mana Loss Replacement (#60 Ozai, #70 Omnath, Locus of All, Kruphix, Horizon Stone)
// ---------------------------------------------------------------------------

export function getUnspentManaLossColor(seat, hasLostFn = null, seats = null, turnState = null, cardHasRuleFn = null) {
  if (!seat) return null
  for (const card of seat.battlefieldCards ?? []) {
    if (typeof hasLostFn === 'function' && hasLostFn(card, seats, turnState)) continue
    if (typeof cardHasRuleFn === 'function' && cardHasRuleFn(card, 'unspentManaBecomesColorless', seats, turnState) === true) return 'colorless'
    const text = String(card.oracle_text ?? card.oracleText ?? '')
    const match = /If you would lose unspent mana, that mana becomes (colorless|white|blue|black|red|green) instead/i.exec(text)
    if (match) return match[1].toLowerCase()
  }
  return null
}

// ---------------------------------------------------------------------------
// 2. Land Mana Replacements (#24 Hall of Gemstone, #25 Pale Moon, #26 Pulse of Llanowar)
// ---------------------------------------------------------------------------

export function isBasicLandCard(card, typeLine = null) {
  const tl = String(typeLine ?? card?.type_line ?? '').split('//', 1)[0]
  const [front] = tl.split(/\s+[—-]\s+/)
  return /\bBasic\b/i.test(front) && /\bLand\b/i.test(front)
}

export function isNonbasicLandCard(card, typeLine = null) {
  const tl = String(typeLine ?? card?.type_line ?? '').split('//', 1)[0]
  const [front] = tl.split(/\s+[—-]\s+/)
  return /\bLand\b/i.test(front) && !/\bBasic\b/i.test(front)
}

export function getHallOfGemstoneColor(turnState) {
  const effects = turnState?.playerEffects ?? []
  for (let i = effects.length - 1; i >= 0; i -= 1) {
    const e = effects[i]
    if (e?.kind === 'hallOfGemstoneColor' && COLORED_MANA.includes(e.color)
      && (e.expiresAtTurnNumber === undefined || e.expiresAtTurnNumber >= (turnState?.turnNumber ?? 0))) {
      return e.color
    }
  }
  return null
}

export function hasPaleMoonEffect(turnState) {
  const effects = turnState?.playerEffects ?? []
  return effects.some((e) => e?.kind === 'paleMoonNonbasicColorless'
    && (e.expiresAtTurnNumber === undefined || e.expiresAtTurnNumber >= (turnState?.turnNumber ?? 0)))
}

export function controlsPulseOfLlanowar(seats, turnState, controllerSeatId, cardHasRuleFn = null, hasLostFn = null) {
  const seat = Array.isArray(seats) ? seats.find((s) => s.id === controllerSeatId && !s.isEliminated) : null
  if (!seat) return false
  return (seat.battlefieldCards ?? []).some((card) => {
    if (typeof hasLostFn === 'function' && hasLostFn(card, seats, turnState)) return false
    if (typeof cardHasRuleFn === 'function' && cardHasRuleFn(card, 'basicLandsProduceAnyColor', seats, turnState) === true) return true
    return /If a basic land you control is tapped for mana, it produces mana of a color of your choice instead of any other type/i.test(
      String(card.oracle_text ?? card.oracleText ?? ''),
    )
  })
}

export function applyLandManaReplacementColor(seats, turnState, landCard, landControllerSeatId, producedColor, {
  typeLine = null,
  chosenColor = null,
  cardHasRuleFn = null,
  hasLostFn = null,
} = {}) {
  if (!landCard || !MANA_COLORS.includes(producedColor)) return producedColor
  let color = producedColor
  // #26 Pulse of Llanowar: basic land you control produces mana of a color of your choice instead of any other type.
  if (isBasicLandCard(landCard, typeLine)
    && controlsPulseOfLlanowar(seats, turnState, landControllerSeatId, cardHasRuleFn, hasLostFn)
    && COLORED_MANA.includes(chosenColor)) {
    color = chosenColor
  }
  // #25 Pale Moon: nonbasic land tapped for mana produces colorless mana instead of any other type.
  if (isNonbasicLandCard(landCard, typeLine) && hasPaleMoonEffect(turnState)) {
    color = 'colorless'
  }
  // #24 Hall of Gemstone: lands tapped for mana produce mana of the chosen color instead of any other color.
  // Note CR / Oracle ruling: only replaces colored mana ("instead of any other color"); colorless stays colorless.
  const gemstoneColor = getHallOfGemstoneColor(turnState)
  if (gemstoneColor && COLORED_MANA.includes(color)) {
    color = gemstoneColor
  }
  return color
}

// ---------------------------------------------------------------------------
// 3. Piracy (#69): Until end of turn, you may tap lands you don't control for mana.
// ---------------------------------------------------------------------------

export function canTapOpponentLandsForMana(turnState, actorSeatId) {
  const effects = turnState?.playerEffects ?? []
  return effects.some((e) => e?.kind === 'tapOpponentLandsForMana'
    && e.seatId === actorSeatId
    && (e.expiresAtTurnNumber === undefined || e.expiresAtTurnNumber >= (turnState?.turnNumber ?? 0)))
}

// ---------------------------------------------------------------------------
// 4. Coin Flip Replacement (#12 Edgar, King of Figaro)
// ---------------------------------------------------------------------------

export function controlsFirstCoinFlipWinsHeads(seats, turnState, seatId, cardHasRuleFn = null, hasLostFn = null) {
  const seat = Array.isArray(seats) ? seats.find((s) => s.id === seatId && !s.isEliminated) : null
  if (!seat) return false
  return (seat.battlefieldCards ?? []).some((card) => {
    if (typeof hasLostFn === 'function' && hasLostFn(card, seats, turnState)) return false
    if (typeof cardHasRuleFn === 'function' && cardHasRuleFn(card, 'firstCoinFlipWinsHeads', seats, turnState) === true) return true
    return /The first time you flip one or more coins each turn, those coins come up heads and you win those flips/i.test(
      String(card.oracle_text ?? card.oracleText ?? ''),
    )
  })
}

export function consumeFirstCoinFlipReplacement(seats, turnState, seatId, cardHasRuleFn = null, hasLostFn = null) {
  if (!turnState || !Number.isSafeInteger(seatId)) return false
  const bucket = getTurnBucket(turnState, FIRST_COIN_FLIP_USED)
  if (!bucket) return false
  const key = String(seatId)
  if (bucket.map[key] === true) return false
  bucket.map[key] = true
  return controlsFirstCoinFlipWinsHeads(seats, turnState, seatId, cardHasRuleFn, hasLostFn)
}

export function recordCoinFlipUsedThisTurn(turnState, seatId) {
  if (!turnState || !Number.isSafeInteger(seatId)) return
  const bucket = getTurnBucket(turnState, FIRST_COIN_FLIP_USED)
  if (bucket) bucket.map[String(seatId)] = true
}

// ---------------------------------------------------------------------------
// 5. Night Shift of the Living Dead once-per-turn tracker (#18)
// ---------------------------------------------------------------------------

export function hasUsedNightShiftThisTurn(turnState, card) {
  if (!turnState || !card?.id) return false
  const cur = turnState[NIGHT_SHIFT_USED]
  if (!cur || cur.turnNumber !== turnState.turnNumber) return false
  return cur.map[`${card.id}:${card.battlefieldExits ?? 0}`] === true
}

export function markNightShiftUsedThisTurn(turnState, card) {
  if (!turnState || !card?.id) return
  const bucket = getTurnBucket(turnState, NIGHT_SHIFT_USED)
  if (bucket) bucket.map[`${card.id}:${card.battlefieldExits ?? 0}`] = true
}

// ---------------------------------------------------------------------------
// 6. Pygmy Hippo (#28): assigns no combat damage this turn
// ---------------------------------------------------------------------------

export function markAssignsNoCombatDamageThisTurn(turnState, card) {
  if (!turnState || !card?.id) return
  const bucket = getTurnBucket(turnState, NO_COMBAT_DAMAGE_CARDS)
  if (bucket) bucket.map[`${card.id}:${card.battlefieldExits ?? 0}`] = true
}

export function assignsNoCombatDamageThisTurn(turnState, card) {
  if (!turnState || !card?.id) return false
  const cur = turnState[NO_COMBAT_DAMAGE_CARDS]
  if (!cur || cur.turnNumber !== turnState.turnNumber) return false
  return cur.map[`${card.id}:${card.battlefieldExits ?? 0}`] === true
}

// ---------------------------------------------------------------------------
// 7. Turn Control (#41 Construct a Cosmic Cube, #48 Emrakul, the Promised End)
// ---------------------------------------------------------------------------

export function scheduleNextTurnControl(turnState, victimSeatId, controllerSeatId, { extraTurnAfter = false } = {}) {
  if (!turnState || !Object.isExtensible(turnState)) return
  const existing = Array.isArray(turnState[SCHEDULED_TURN_CONTROLS]) ? turnState[SCHEDULED_TURN_CONTROLS] : []
  turnState[SCHEDULED_TURN_CONTROLS] = [
    ...existing,
    { victimSeatId, controllerSeatId, extraTurnAfter: extraTurnAfter === true },
  ]
}

export function activateScheduledTurnControlForTurn(turnState, activeSeatId) {
  if (!turnState || !Object.isExtensible(turnState)) return null
  // First check if the PREVIOUS turn had an extraTurnAfter queued for its victim
  const prev = turnState[ACTIVE_TURN_CONTROL]
  delete turnState[ACTIVE_TURN_CONTROL]
  const queue = Array.isArray(turnState[SCHEDULED_TURN_CONTROLS]) ? turnState[SCHEDULED_TURN_CONTROLS] : []
  const idx = queue.findIndex((entry) => entry.victimSeatId === activeSeatId)
  let activated = null
  if (idx >= 0) {
    // Most recent matching control effect wins per CR 718.1a; consume all for this turn's victim
    let lastMatch = null
    let extraAfter = false
    const remaining = []
    for (const entry of queue) {
      if (entry.victimSeatId === activeSeatId) {
        lastMatch = entry
        if (entry.extraTurnAfter) extraAfter = true
      } else {
        remaining.push(entry)
      }
    }
    turnState[SCHEDULED_TURN_CONTROLS] = remaining
    activated = {
      victimSeatId: activeSeatId,
      controllerSeatId: lastMatch.controllerSeatId,
      extraTurnAfter: extraAfter,
      turnNumber: turnState.turnNumber,
    }
    turnState[ACTIVE_TURN_CONTROL] = activated
  }
  return { prev, activated }
}

export function getActiveTurnControl(turnState) {
  const cur = turnState?.[ACTIVE_TURN_CONTROL]
  if (!cur) return null
  if (Number.isSafeInteger(cur.turnNumber) && Number.isSafeInteger(turnState?.turnNumber) && cur.turnNumber !== turnState.turnNumber) {
    return null
  }
  return cur
}

export function effectiveControllerForSeat(turnState, seatId) {
  const active = getActiveTurnControl(turnState)
  if (active && active.victimSeatId === seatId) return active.controllerSeatId
  return seatId
}

export function isSeatControlledBy(turnState, victimSeatId, actorSeatId) {
  const active = getActiveTurnControl(turnState)
  return Boolean(active && active.victimSeatId === victimSeatId && active.controllerSeatId === actorSeatId)
}

// ---------------------------------------------------------------------------
// 8. Guardian Project (#5) & Volo, Guide to Monsters (#17)
// ---------------------------------------------------------------------------

function cardPublicName(card) {
  if (!card) return ''
  if (card.isMorphedFaceDown || card.isDisguisedFaceDown || card.isManifestedFaceDown || card.isCloakedFaceDown || card.faceDown) {
    return ''
  }
  return typeof card.name === 'string' ? card.name.trim() : ''
}

function isCreatureTypeLine(tl) {
  return /\bCreature\b/i.test(String(tl ?? '').split('//', 1)[0])
}

export function creatureHasUniqueNameOnFieldAndGraveyard(seats, turnState, controllerSeat, enteringCard, deriveFn = null) {
  if (!controllerSeat || !enteringCard) return false
  const name = cardPublicName(enteringCard)
  // CR 201.2a: An object with no name (e.g. face-down creature) cannot share a name with anything.
  if (!name) return true
  for (const perm of controllerSeat.battlefieldCards ?? []) {
    if (perm.id === enteringCard.id) continue
    const ch = typeof deriveFn === 'function' ? deriveFn(perm, turnState?.continuousEffects ?? [], seats, turnState) : null
    if (!isCreatureTypeLine(ch?.typeLine ?? perm.type_line)) continue
    const permName = cardPublicName(ch?.name !== undefined ? { ...perm, name: ch.name } : perm)
    if (permName && permName === name) return false
  }
  for (const gy of controllerSeat.graveyardCards ?? []) {
    if (gy.id === enteringCard.id) continue
    if (!isCreatureTypeLine(gy.type_line)) continue
    const gyName = cardPublicName(gy)
    if (gyName && gyName === name) return false
  }
  return true
}

function extractCreatureSubtypes(card, derived = null) {
  const keywords = derived?.keywords ?? card?.keywords ?? []
  const isChangeling = keywords.some((k) => typeof k === 'string' && k.toLowerCase() === 'changeling')
  const tl = String(derived?.typeLine ?? card?.type_line ?? '').split('//', 1)[0]
  if (!/\bCreature\b/i.test(tl)) return { isCreature: false, isChangeling: false, subtypes: [] }
  const parts = tl.split(/\s+[—-]\s+/)
  const subtypes = (parts[1] ?? '').split(/\s+/).filter(Boolean).map((s) => s.toLowerCase())
  return { isCreature: true, isChangeling, subtypes }
}

export function creatureSpellSharesNoTypeWithFieldOrGraveyard(seats, turnState, controllerSeat, spellCard, deriveFn = null) {
  if (!controllerSeat || !spellCard) return false
  const spellInfo = extractCreatureSubtypes(spellCard)
  if (!spellInfo.isCreature) return false
  const checkAgainst = (info) => {
    if (!info.isCreature) return false
    if (spellInfo.isChangeling && (info.isChangeling || info.subtypes.length > 0)) return true
    if (info.isChangeling && spellInfo.subtypes.length > 0) return true
    return spellInfo.subtypes.some((s) => info.subtypes.includes(s))
  }
  for (const perm of controllerSeat.battlefieldCards ?? []) {
    const ch = typeof deriveFn === 'function' ? deriveFn(perm, turnState?.continuousEffects ?? [], seats, turnState) : null
    if (checkAgainst(extractCreatureSubtypes(perm, ch))) return false
  }
  for (const gy of controllerSeat.graveyardCards ?? []) {
    if (checkAgainst(extractCreatureSubtypes(gy))) return false
  }
  return true
}

// ---------------------------------------------------------------------------
// 9. Multi-Chosen Card Name Tracker (#62 Day of the Moon)
// ---------------------------------------------------------------------------

export function recordMultiChosenCardName(sourceCard, chosenName) {
  if (!sourceCard || typeof chosenName !== 'string' || !chosenName.trim()) return
  const exits = sourceCard.battlefieldExits ?? 0
  if (sourceCard.chosenCardNamesExits !== exits) {
    sourceCard.chosenCardNames = []
    sourceCard.chosenCardNamesExits = exits
  }
  sourceCard.chosenCardNames ??= []
  if (!sourceCard.chosenCardNames.includes(chosenName.trim())) {
    sourceCard.chosenCardNames.push(chosenName.trim())
  }
}

export function getMultiChosenCardNames(sourceCard) {
  if (!sourceCard || !Array.isArray(sourceCard.chosenCardNames)) return []
  const exits = sourceCard.battlefieldExits ?? 0
  if (sourceCard.chosenCardNamesExits !== undefined && sourceCard.chosenCardNamesExits !== exits) return []
  return sourceCard.chosenCardNames
}

// ---------------------------------------------------------------------------
// 10. Duration Cleanup: Until Your Next Upkeep (#71 Xenic Poltergeist)
// ---------------------------------------------------------------------------

export function endUntilYourNextUpkeepEffects(effects, turnState) {
  if (!Array.isArray(effects)) return effects
  return effects.filter((effect) => {
    if (effect?.duration !== 'untilYourNextUpkeep') return true
    if (effect.expiresForSeatId !== turnState?.activeSeatId) return true
    // If created during this same upkeep step, wait for the next one
    if (effect.createdAtTurnNumber === turnState?.turnNumber && effect.createdDuringUpkeep === true) return true
    return false
  })
}

// ---------------------------------------------------------------------------
// 11. Off-Battlefield Land Subtype Statics (#58 Dune Chanter)
// ---------------------------------------------------------------------------

export function getOffBattlefieldStaticLandSubtypes(card, zone, seats, turnState, cardHasRuleFn, isLostFn) {
  if (!card || !Array.isArray(seats) || typeof cardHasRuleFn !== 'function') return []
  const isLand = /\bLand\b/i.test((card.type_line ?? '').split('//', 1)[0])
  if (!isLand) return []
  const extra = []
  const ownerSeatId = card.ownerSeatId
  for (const seat of seats) {
    if (seat.isEliminated) continue
    for (const source of seat.battlefieldCards ?? []) {
      if (cardHasRuleFn(source, 'landsOutsideBattlefieldAreDeserts') === true && !isLostFn?.(source, seats, turnState)) {
        if (ownerSeatId === seat.id && !extra.includes('Desert')) {
          extra.push('Desert')
        }
      }
    }
  }
  return extra
}

// ---------------------------------------------------------------------------
// 12. Sasaya's Essence (#29): count other lands you control with same name
// ---------------------------------------------------------------------------

export function countOtherControlledLandsWithSameName(seat, tappedLand, seats = null, turnState = null, deriveFn = null) {
  if (!seat || !tappedLand) return 0
  const name = cardPublicName(tappedLand)
  if (!name) return 0
  let count = 0
  for (const perm of seat.battlefieldCards ?? []) {
    if (perm.id === tappedLand.id) continue
    const ch = typeof deriveFn === 'function' ? deriveFn(perm, turnState?.continuousEffects ?? [], seats, turnState) : null
    const tl = String(ch?.typeLine ?? perm.type_line ?? '').split('//', 1)[0]
    if (!/\bLand\b/i.test(tl)) continue
    const permName = cardPublicName(ch?.name !== undefined ? { ...perm, name: ch.name } : perm)
    if (permName === name) count += 1
  }
  return count
}

// ---------------------------------------------------------------------------
// 13. Team Play (#6 Imperial Mask)
// ---------------------------------------------------------------------------

export function getTeammateSeats(seats, seatId) {
  if (!Array.isArray(seats)) return []
  const me = seats.find((s) => s.id === seatId)
  if (!me || me.teamId === undefined || me.teamId === null) return []
  return seats.filter((s) => s.id !== seatId && !s.isEliminated && s.teamId === me.teamId)
}

// ---------------------------------------------------------------------------
// 14. Static Cost Modifiers & Alternative Costs (#33 Kentaro, #36 Chorus, #52 Warbringer, #54 Mutagen Man, #68 Dream Halls)
// ---------------------------------------------------------------------------

export function controlsRuleStatic(seats, turnState, seatId, ruleFlag, cardHasRuleFn, hasLostFn = null) {
  const seat = Array.isArray(seats) ? seats.find((s) => s.id === seatId && !s.isEliminated) : null
  if (!seat || typeof cardHasRuleFn !== 'function') return false
  return (seat.battlefieldCards ?? []).some((p) =>
    !hasLostFn?.(p, seats, turnState) && cardHasRuleFn(p, ruleFlag, seats, turnState) === true)
}

export function anySeatControlsRuleStatic(seats, turnState, ruleFlag, cardHasRuleFn, hasLostFn = null) {
  if (!Array.isArray(seats) || typeof cardHasRuleFn !== 'function') return false
  return seats.some((seat) => !seat.isEliminated && (seat.battlefieldCards ?? []).some((p) =>
    !hasLostFn?.(p, seats, turnState) && cardHasRuleFn(p, ruleFlag, seats, turnState) === true))
}

export function getDashCostGenericReduction(seats, turnState, seatId, cardHasRuleFn, hasLostFn = null) {
  const seat = Array.isArray(seats) ? seats.find((s) => s.id === seatId && !s.isEliminated) : null
  if (!seat || typeof cardHasRuleFn !== 'function') return 0
  let reduction = 0
  for (const p of seat.battlefieldCards ?? []) {
    if (hasLostFn?.(p, seats, turnState)) continue
    if (cardHasRuleFn(p, 'dashCostsTwoLess', seats, turnState) === true) reduction += 2
  }
  return reduction
}

export function getArtifactTokenActivatedReduction(seats, turnState, seatId, sourceCard, cardHasRuleFn, hasLostFn = null) {
  if (!sourceCard || sourceCard.isToken !== true) return 0
  const tl = String(sourceCard.type_line ?? '').split('//', 1)[0]
  if (!/\bArtifact\b/i.test(tl)) return 0
  const seat = Array.isArray(seats) ? seats.find((s) => s.id === seatId && !s.isEliminated) : null
  if (!seat || typeof cardHasRuleFn !== 'function') return 0
  let reduction = 0
  for (const p of seat.battlefieldCards ?? []) {
    if (hasLostFn?.(p, seats, turnState)) continue
    if (cardHasRuleFn(p, 'artifactTokenActivatedCostsOneLess', seats, turnState) === true) reduction += 1
  }
  return reduction
}

// ---------------------------------------------------------------------------
// 15. Colored Mana Symbol Count in Mana Cost (#70 Omnath, Locus of All)
// ---------------------------------------------------------------------------

export function countColoredManaSymbols(manaCostStr) {
  if (typeof manaCostStr !== 'string' || !manaCostStr) return 0
  const symbols = [...manaCostStr.matchAll(/\{([^}]+)\}/g)].map((m) => m[1].toUpperCase())
  let count = 0
  for (const sym of symbols) {
    if (/[WUBRG]/.test(sym)) count += 1
  }
  return count
}

export function extractColorsFromManaCost(manaCostStr) {
  if (typeof manaCostStr !== 'string') return []
  const map = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' }
  const out = []
  for (const [letter, color] of Object.entries(map)) {
    if (manaCostStr.toUpperCase().includes(letter)) out.push(color)
  }
  return out
}

// ---------------------------------------------------------------------------
// 16. World Rule SBA helper (#24 Hall of Gemstone, CR 704.5k)
// ---------------------------------------------------------------------------

export function isWorldPermanent(card, typeLine = null) {
  const tl = String(typeLine ?? card?.type_line ?? '').split('//', 1)[0]
  const [front] = tl.split(/\s+[—-]\s+/)
  return /\bWorld\b/i.test(front)
}

// ---------------------------------------------------------------------------
// 17. Imperiosaur (#67): Spend only mana produced by basic lands
// ---------------------------------------------------------------------------

export function getBasicLandManaPayment(seat, manaCost) {
  if (!seat || !manaCost) return null
  const entries = (seat.landManaProvenance ?? []).filter((e) => e && e.fromBasicLand === true)
  const avail = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  for (const e of entries) {
    if (MANA_COLORS.includes(e.color)) avail[e.color] += 1
  }
  // Clamp to actual current mana pool
  const pool = seat.manaCounters ?? {}
  for (const c of MANA_COLORS) avail[c] = Math.min(avail[c], Math.max(0, pool[c] ?? 0))
  const spent = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  for (const c of MANA_COLORS) {
    const need = Math.max(0, Number.isSafeInteger(manaCost[c]) ? manaCost[c] : 0)
    if (avail[c] < need) return null
    avail[c] -= need
    spent[c] += need
  }
  let genericNeed = Math.max(0, Number.isSafeInteger(manaCost.generic) ? manaCost.generic : 0)
  for (const c of ['colorless', 'white', 'blue', 'black', 'red', 'green']) {
    if (genericNeed <= 0) break
    const take = Math.min(avail[c], genericNeed)
    avail[c] -= take
    spent[c] += take
    genericNeed -= take
  }
  if (genericNeed > 0) return null
  return spent
}

// ---------------------------------------------------------------------------
// 18. Soul Burn (#74): Spend only black and/or red mana on X
// ---------------------------------------------------------------------------

export function getSoulBurnManaPayment(seat, baseManaCost, xValue, preferredBlackOnX = null) {
  if (!seat || !baseManaCost || !Number.isSafeInteger(xValue) || xValue < 0) return null
  const pool = seat.manaCounters ?? {}
  const avail = {}
  for (const c of MANA_COLORS) avail[c] = Math.max(0, Number.isSafeInteger(pool[c]) ? pool[c] : 0)
  const spent = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  // 1. Pay colored non-X parts first ({B} in {X}{2}{B})
  for (const c of MANA_COLORS) {
    const need = Math.max(0, Number.isSafeInteger(baseManaCost[c]) ? baseManaCost[c] : 0)
    if (avail[c] < need) return null
    avail[c] -= need
    spent[c] += need
  }
  // 2. Pay X using ONLY black and/or red mana!
  const maxBlackForX = Math.min(avail.black, xValue)
  const minBlackForX = Math.max(0, xValue - avail.red)
  if (minBlackForX > maxBlackForX) return null
  const blackOnX = Number.isSafeInteger(preferredBlackOnX)
    ? Math.max(minBlackForX, Math.min(maxBlackForX, preferredBlackOnX))
    : maxBlackForX // default maximizes black on X (beneficial for Soul Burn life gain)
  const redOnX = xValue - blackOnX
  avail.black -= blackOnX
  avail.red -= redOnX
  spent.black += blackOnX
  spent.red += redOnX
  // 3. Pay generic non-X part ({2} in {X}{2}{B}) using remaining mana (any color/colorless)
  let genericNeed = Math.max(0, Number.isSafeInteger(baseManaCost.generic) ? baseManaCost.generic : 0)
  for (const c of ['colorless', 'white', 'blue', 'green', 'red', 'black']) {
    if (genericNeed <= 0) break
    const take = Math.min(avail[c], genericNeed)
    avail[c] -= take
    spent[c] += take
    genericNeed -= take
  }
  if (genericNeed > 0) return null
  return { payment: spent, blackSpentOnX: blackOnX }
}

// ---------------------------------------------------------------------------
// 19. Dynamic Annihilator X (#72 Ulamog, the Defiler)
// ---------------------------------------------------------------------------

export function getDynamicAnnihilatorValue(card, seats, turnState, cardHasRuleFn, hasLostFn = null) {
  if (!card || typeof cardHasRuleFn !== 'function') return 0
  if (hasLostFn?.(card, seats, turnState)) return 0
  if (cardHasRuleFn(card, 'annihilatorEqualToPlusOneCounters', seats, turnState) !== true) return 0
  const plusOne = Number.isSafeInteger(card.plusOneCounters) ? card.plusOneCounters : 0
  return Math.max(0, plusOne)
}

// ---------------------------------------------------------------------------
// 20. Land Equilibrium (#59): check BEFORE land enters whether opponent has >= lands
// ---------------------------------------------------------------------------

export function needsLandEquilibriumSacrifice(seats, turnState, enteringSeatId, card, deriveFn = null, hasLostFn = null, getRuleFn = null) {
  if (!card || !/\bLand\b/i.test((card.type_line ?? '').split('//', 1)[0])) return false
  const enteringSeat = Array.isArray(seats) ? seats.find((s) => s.id === enteringSeatId && !s.isEliminated) : null
  if (!enteringSeat) return false
  const countLands = (seat) => (seat.battlefieldCards ?? []).filter((p) => {
    const ch = typeof deriveFn === 'function' ? deriveFn(p, turnState?.continuousEffects ?? [], seats, turnState) : null
    return /\bLand\b/i.test(ch?.typeLine ?? p.type_line ?? '')
  }).length
  const enteringLands = countLands(enteringSeat)
  for (const opponent of seats) {
    if (opponent.id === enteringSeatId || opponent.isEliminated) continue
    const hasEq = (opponent.battlefieldCards ?? []).some((p) =>
      !hasLostFn?.(p, seats, turnState)
      && (getRuleFn?.(p)?.landEquilibriumReplacement === true
        || /If an opponent who controls at least as many lands as you do would put a land onto the battlefield/i.test(p.oracle_text ?? '')))
    if (hasEq && enteringLands >= countLands(opponent)) return true
  }
  return false
}

// Additive Costs, Mana Spend, Echo/Upkeep, Casting Restrictions & Compleated PWs.
// Pure leaf module (NO `node:*` imports) so `server/rules-characteristics.mjs` stays browser-bundle safe.

const BASIC_LAND_TYPES = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']
const BASIC_LAND_MANA = Object.freeze({
  plains: 'white',
  island: 'blue',
  swamp: 'black',
  mountain: 'red',
  forest: 'green',
})
const COLOR_LETTER_TO_MANA = Object.freeze({
  W: 'white',
  U: 'blue',
  B: 'black',
  R: 'red',
  G: 'green',
  C: 'colorless',
})
const MANA_TO_COLOR_LETTER = Object.freeze({
  white: 'W',
  blue: 'U',
  black: 'B',
  red: 'R',
  green: 'G',
})
const ALL_MANA_KEYS = ['white', 'blue', 'black', 'red', 'green', 'colorless']
const COLORED_MANA_KEYS = ['white', 'blue', 'black', 'red', 'green']

// Snapshot-safe per-turn trackers (enumerable Symbol.for keys survive `{ ...turnState }` step transitions
// and remain invisible to JSON snapshots — RV42 compliant).
const FIRST_FORETELL_USED = Symbol.for('p64b.firstForetellUsed')
const BENDING_DONE_THIS_TURN = Symbol.for('p64b.bendingDoneThisTurn')

function getTurnMap(turnState, sym) {
  if (!turnState || !Object.isExtensible(turnState)) return null
  const cur = turnState[sym]
  if (cur && cur.turnNumber === turnState.turnNumber) return cur
  const fresh = { turnNumber: turnState.turnNumber, bySeat: {} }
  turnState[sym] = fresh
  return fresh
}

// ---------------------------------------------------------------------------
// 1. Bending tracker (#87 Avatar Aang // Aang, Master of Elements)
// ---------------------------------------------------------------------------
export const BEND_KINDS = Object.freeze(['waterbend', 'earthbend', 'firebend', 'airbend'])
let bendWatcherCheck = null
export function registerBendWatcherCheck(fn) {
  bendWatcherCheck = typeof fn === 'function' ? fn : null
}

export function recordPlayerBend(turnState, seatId, bendKind, events = null, seats = null) {
  if (!Number.isSafeInteger(seatId) || !BEND_KINDS.includes(bendKind)) return
  const bucket = getTurnMap(turnState, BENDING_DONE_THIS_TURN)
  if (bucket) {
    const prev = Array.isArray(bucket.bySeat[seatId]) ? bucket.bySeat[seatId] : []
    if (!prev.includes(bendKind)) bucket.bySeat[seatId] = [...prev, bendKind]
  }
  if (Array.isArray(events)) {
    const shouldEmit = !Array.isArray(seats) || !bendWatcherCheck || bendWatcherCheck(seats)
    if (shouldEmit) events.push({ type: 'player-bent', seatId, bendKind })
  }
}

export function hasDoneAllFourBendsThisTurn(turnState, seatId) {
  if (!Number.isSafeInteger(seatId)) return false
  const bucket = turnState?.[BENDING_DONE_THIS_TURN]
  if (!bucket || bucket.turnNumber !== turnState?.turnNumber) return false
  const list = bucket.bySeat?.[seatId]
  return Array.isArray(list) && BEND_KINDS.every((k) => list.includes(k))
}

// ---------------------------------------------------------------------------
// 2. First foretell free (#53 Ranar the Ever-Watchful)
// ---------------------------------------------------------------------------
export function hasForetoldThisTurn(turnState, seatId) {
  const bucket = turnState?.[FIRST_FORETELL_USED]
  if (!bucket || bucket.turnNumber !== turnState?.turnNumber) return false
  return bucket.bySeat?.[seatId] === true
}

export function markForetoldThisTurn(turnState, seatId) {
  if (!Number.isSafeInteger(seatId)) return
  const bucket = getTurnMap(turnState, FIRST_FORETELL_USED)
  if (bucket) bucket.bySeat[seatId] = true
}

export function isFirstForetellFree(seats, turnState, seatId, cardHasRuleFn, hasLostFn) {
  if (!Number.isSafeInteger(seatId) || hasForetoldThisTurn(turnState, seatId)) return false
  const seat = Array.isArray(seats) ? seats.find((s) => s.id === seatId && !s.isEliminated) : null
  if (!seat) return false
  return (seat.battlefieldCards ?? []).some((perm) =>
    !(typeof hasLostFn === 'function' && hasLostFn(perm, seats, turnState))
    && typeof cardHasRuleFn === 'function' && cardHasRuleFn(perm, 'firstForetellFree', seats, turnState) === true)
}

// ---------------------------------------------------------------------------
// 3. Illusionary Terrain (#2): O(1)-guarded basic land type replacement (CR 305.7)
// ---------------------------------------------------------------------------
export function applyIllusionaryTerrainToLand(card, derived, seats, turnState, hasLostFn = null) {
  if (!card || !derived || !Array.isArray(seats)) return
  const tl = String(derived.typeLine ?? '')
  const [frontTypes = '', subtypeLine = ''] = tl.split(/\s+[—-]\s+/, 2)
  if (!/\bBasic\b/i.test(frontTypes) || !/\bLand\b/i.test(frontTypes)) return
  // O(1) fast path: only inspect permanents that actually carry chosenSecondBasicLandType.
  const terrainSources = []
  for (const s of seats) {
    for (const perm of s.battlefieldCards ?? []) {
      if (typeof perm.chosenBasicLandType !== 'string' || typeof perm.chosenSecondBasicLandType !== 'string') continue
      if (typeof hasLostFn === 'function' && hasLostFn(perm, seats, turnState)) continue
      terrainSources.push(perm)
    }
  }
  if (terrainSources.length === 0) return
  terrainSources.sort((a, b) => (a.enteredTimestamp ?? 0) - (b.enteredTimestamp ?? 0))
  for (const src of terrainSources) {
    const first = src.chosenBasicLandType
    const second = src.chosenSecondBasicLandType
    if (!BASIC_LAND_TYPES.includes(first) || !BASIC_LAND_TYPES.includes(second)) continue
    const [curFront = '', curSub = ''] = String(derived.typeLine ?? '').split(/\s+[—-]\s+/, 2)
    const subs = curSub.split(/\s+/).filter(Boolean)
    if (!subs.some((sub) => sub.toLocaleLowerCase('en') === first.toLocaleLowerCase('en'))) continue
    const basicSet = new Set(BASIC_LAND_TYPES.map((t) => t.toLocaleLowerCase('en')))
    const kept = subs.filter((sub) => !basicSet.has(sub.toLocaleLowerCase('en')))
    kept.push(second)
    derived.typeLine = `${curFront} — ${[...new Set(kept)].join(' ')}`
    derived.keywords = []
    derived.rulesTextAbilitiesRemoved = true
  }
}

// ---------------------------------------------------------------------------
// 4. Land-producible mana types (#59 Incubation Druid, #85 Benthic Explorers)
// ---------------------------------------------------------------------------
export function getLandProducibleManaTypes(landCard, derivedTypeLine = null, rulesTextAbilitiesRemoved = false) {
  if (!landCard) return []
  const types = new Set()
  const tl = String(derivedTypeLine ?? landCard.type_line ?? '').split('//', 1)[0]
  const [, subLine = ''] = tl.split(/\s+[—-]\s+/, 2)
  for (const sub of subLine.split(/\s+/)) {
    const mapped = BASIC_LAND_MANA[sub.toLocaleLowerCase('en')]
    if (mapped) types.add(mapped)
  }
  if (!rulesTextAbilitiesRemoved) {
    if (Array.isArray(landCard.produced_mana)) {
      for (const sym of landCard.produced_mana) {
        const mapped = COLOR_LETTER_TO_MANA[String(sym).toUpperCase()]
        if (mapped) types.add(mapped)
      }
    }
    const text = String(landCard.oracle_text ?? landCard.oracleText ?? '')
    if (/Add (?:one|two|three|four|five|X|\d+) mana of any color/i.test(text)
      || /Add (?:one|two|three) mana of any type/i.test(text)) {
      for (const c of COLORED_MANA_KEYS) types.add(c)
    }
    for (const match of text.matchAll(/Add [^.\n]*?(\{[WUBRGC]\}(?:\s*(?:or|,)\s*\{[WUBRGC]\})*)/gi)) {
      for (const sym of match[1].matchAll(/\{([WUBRGC])\}/g)) {
        const mapped = COLOR_LETTER_TO_MANA[sym[1].toUpperCase()]
        if (mapped) types.add(mapped)
      }
    }
  }
  return ALL_MANA_KEYS.filter((k) => types.has(k))
}

export function getControlledLandsProducibleManaTypes(seat, seats, turnState, deriveFn) {
  const types = new Set()
  if (!seat) return []
  for (const perm of seat.battlefieldCards ?? []) {
    const ch = typeof deriveFn === 'function'
      ? deriveFn(perm, turnState?.continuousEffects ?? [], seats, turnState)
      : { typeLine: perm.type_line ?? '' }
    if (!/\bLand\b/i.test(ch.typeLine ?? '')) continue
    for (const t of getLandProducibleManaTypes(perm, ch.typeLine, ch.rulesTextAbilitiesRemoved === true)) {
      types.add(t)
    }
  }
  return ALL_MANA_KEYS.filter((k) => types.has(k))
}

// ---------------------------------------------------------------------------
// 5. Activation & spell mana spend helpers (#10, #11, #41, #66, #67, #76, #79)
// ---------------------------------------------------------------------------
export function extractManaColorsFromPayment(payment) {
  if (!payment || typeof payment !== 'object') return []
  const out = []
  for (const key of COLORED_MANA_KEYS) {
    if (Number.isSafeInteger(payment[key]) && payment[key] > 0) {
      out.push(MANA_TO_COLOR_LETTER[key])
    }
  }
  return out
}

export function totalManaInPayment(payment) {
  if (!payment || typeof payment !== 'object') return 0
  return ALL_MANA_KEYS.reduce((sum, key) => sum + (Number.isSafeInteger(payment[key]) ? payment[key] : 0), 0)
}

export function snapshotManaPayment(payment) {
  if (!payment || typeof payment !== 'object') return {}
  const snap = {}
  for (const key of ALL_MANA_KEYS) {
    if (Number.isSafeInteger(payment[key]) && payment[key] > 0) snap[key] = payment[key]
  }
  return snap
}

export function paidSnowManaMatchingSpellColors(payment, spellColors) {
  const snowByColor = payment?.snowManaByColor
  if (!snowByColor || !Array.isArray(spellColors) || spellColors.length === 0) return false
  for (const c of spellColors) {
    const key = COLOR_LETTER_TO_MANA[String(c).toUpperCase()]
    if (key && Number.isSafeInteger(snowByColor[key]) && snowByColor[key] > 0) return true
  }
  return false
}

export function getCreatureOnlyManaPayment(seat, manaCost) {
  if (!seat || !manaCost || typeof manaCost !== 'object') return null
  const provenance = Array.isArray(seat.landManaProvenance) ? seat.landManaProvenance : []
  const available = Object.fromEntries(ALL_MANA_KEYS.map((k) => [k, 0]))
  for (const entry of provenance) {
    if (entry?.sourceIsCreature === true && ALL_MANA_KEYS.includes(entry.color)) {
      available[entry.color] += 1
    }
  }
  const payment = Object.fromEntries(ALL_MANA_KEYS.map((k) => [k, 0]))
  for (const key of ALL_MANA_KEYS) {
    const need = Number.isSafeInteger(manaCost[key]) ? manaCost[key] : 0
    if (need > available[key]) return null
    payment[key] = need
    available[key] -= need
  }
  let generic = Number.isSafeInteger(manaCost.generic) ? manaCost.generic : 0
  for (const key of ['colorless', ...COLORED_MANA_KEYS]) {
    if (generic <= 0) break
    const use = Math.min(generic, available[key])
    payment[key] += use
    available[key] -= use
    generic -= use
  }
  if (generic > 0) return null
  return payment
}

export function countCreatureManaInProvenance(spentProvenance) {
  if (!Array.isArray(spentProvenance)) return 0
  return spentProvenance.filter((entry) => entry?.sourceIsCreature === true).length
}

export function countTreasureManaInProvenance(spentProvenance) {
  if (!Array.isArray(spentProvenance)) return 0
  return spentProvenance.filter((entry) =>
    entry?.fromTreasure === true
    || /\bTreasure\b/i.test(String(entry?.sourceTypeLine ?? ''))
    || entry?.sourceName === 'Treasure'
    || entry?.sourceCardName === 'Treasure').length
}

// ---------------------------------------------------------------------------
// 6. Angel of Jubilation (#36): Players can't pay life or sacrifice creatures
// ---------------------------------------------------------------------------
export function isAngelOfJubilationCostProhibited(seats, turnState, kind, card = null, ch = null, cardHasRuleFn = null, hasLostFn = null) {
  if (!Array.isArray(seats)) return false
  const active = seats.some((s) => (s.battlefieldCards ?? []).some((p) => {
    if (typeof hasLostFn === 'function' && hasLostFn(p, seats, turnState)) return false
    return typeof cardHasRuleFn === 'function'
      && cardHasRuleFn(p, 'prohibitsLifeOrCreatureSacrificeCost', seats, turnState) === true
  }))
  if (!active) return false
  if (kind === 'payLife') return true
  if (kind === 'sacrifice') {
    const tl = String(ch?.typeLine ?? card?.type_line ?? '')
    return /\bCreature\b/i.test(tl)
  }
  return false
}

// ---------------------------------------------------------------------------
// 7. Casting restrictions, permissions & cost helpers (#25, #29, #64, #65, #69, #71, #78, #83, #87)
// ---------------------------------------------------------------------------
export function getCastLimitRestOfTurnError(turnState, actorSeatId) {
  const effects = turnState?.playerEffects ?? []
  const hit = effects.find((e) => e?.kind === 'castLimitRestOfTurn'
    && e.seatId === actorSeatId
    && (e.expiresAtTurnNumber === undefined || e.expiresAtTurnNumber >= (turnState?.turnNumber ?? 0))
    && (e.remaining ?? 0) <= 0)
  return hit ? 'You cannot cast any more spells this turn.' : null
}

export function consumeCastLimitRestOfTurn(turnState, actorSeatId) {
  for (const e of turnState?.playerEffects ?? []) {
    if (e?.kind === 'castLimitRestOfTurn'
      && e.seatId === actorSeatId
      && (e.expiresAtTurnNumber === undefined || e.expiresAtTurnNumber >= (turnState?.turnNumber ?? 0))
      && Number.isSafeInteger(e.remaining) && e.remaining > 0) {
      e.remaining -= 1
    }
  }
}

export function getP64bCastRestrictionError(turnState, actorSeatId, card, sourceZone, characteristics) {
  const effects = turnState?.playerEffects ?? []
  for (const e of effects) {
    if (!e || e.seatId !== actorSeatId) continue
    if (e.expiresAtTurnNumber !== undefined && e.expiresAtTurnNumber < (turnState?.turnNumber ?? 0)) continue
    if (e.kind === 'cantCastNonHand' && sourceZone !== 'hand') {
      return 'You cannot cast spells from anywhere other than your hand.'
    }
    if (e.kind === 'cantCastNamedSpell' && typeof e.chosenName === 'string' && e.chosenName.length > 0) {
      const cardName = String(characteristics?.name ?? card?.name ?? '')
      if (cardName.toLocaleLowerCase('en') === e.chosenName.toLocaleLowerCase('en')) {
        return `You cannot cast spells named ${e.chosenName}.`
      }
    }
    if (e.kind === 'cantCastInstantOrSorceryNextTurn' && e.activeOnTurnNumber === turnState?.turnNumber) {
      const tl = String(characteristics?.typeLine ?? card?.type_line ?? '').split('//', 1)[0]
      if (/\b(?:Instant|Sorcery)\b/i.test(tl)) {
        return 'You cannot cast instant or sorcery spells during this turn.'
      }
    }
  }
  return null
}

export function activateScheduledNextTurnRestrictions(turnState, activeSeatId) {
  if (!turnState || !Number.isSafeInteger(activeSeatId)) return
  const effects = turnState.playerEffects ?? []
  for (const e of effects) {
    if (e?.kind === 'cantCastInstantOrSorceryNextTurn' && e.seatId === activeSeatId && e.activeOnTurnNumber === undefined) {
      e.activeOnTurnNumber = turnState.turnNumber
      e.expiresAtTurnNumber = turnState.turnNumber
    }
  }
}

export function hasTopLibraryPlayPayLifeEffect(turnState, seatId) {
  return (turnState?.playerEffects ?? []).some((e) =>
    e?.kind === 'topLibraryPlayPayLife'
    && e.seatId === seatId
    && (e.expiresAtTurnNumber === undefined || e.expiresAtTurnNumber >= (turnState?.turnNumber ?? 0)))
}

export function findNextSpellPayLifeForManaValue(turnState, seatId) {
  return (turnState?.playerEffects ?? []).find((e) =>
    e?.kind === 'nextSpellPayLifeForManaValue'
    && e.seatId === seatId
    && (e.used !== true)
    && (e.expiresAtTurnNumber === undefined || e.expiresAtTurnNumber >= (turnState?.turnNumber ?? 0))) ?? null
}

export function controlsRuleFlag(seats, turnState, seatId, ruleName, cardHasRuleFn, hasLostFn) {
  const seat = Array.isArray(seats) ? seats.find((s) => s.id === seatId && !s.isEliminated) : null
  if (!seat || typeof cardHasRuleFn !== 'function') return false
  return (seat.battlefieldCards ?? []).some((p) =>
    !(typeof hasLostFn === 'function' && hasLostFn(p, seats, turnState))
    && cardHasRuleFn(p, ruleName, seats, turnState) === true)
}

export function controlsActivateOtherCreatureAbilitiesAsHaste(seats, turnState, seatId, sourceCardId, cardHasRuleFn, hasLostFn) {
  const seat = Array.isArray(seats) ? seats.find((s) => s.id === seatId && !s.isEliminated) : null
  if (!seat || typeof cardHasRuleFn !== 'function') return false
  return (seat.battlefieldCards ?? []).some((p) =>
    p.id !== sourceCardId
    && !(typeof hasLostFn === 'function' && hasLostFn(p, seats, turnState))
    && cardHasRuleFn(p, 'activateOtherCreatureAbilitiesWithHaste', seats, turnState) === true)
}

// #71 Battlefield Thaumaturge: each instant/sorcery spell you cast costs {1} less for each creature it targets.
export function getPerTargetedCreatureCostReduction(seats, turnState, actorSeatId, spellTypeLine, targetedCreatureCount, cardHasRuleFn, hasLostFn) {
  if (!targetedCreatureCount || targetedCreatureCount <= 0) return 0
  if (!/\b(?:Instant|Sorcery)\b/i.test(String(spellTypeLine ?? ''))) return 0
  const seat = Array.isArray(seats) ? seats.find((s) => s.id === actorSeatId && !s.isEliminated) : null
  if (!seat || typeof cardHasRuleFn !== 'function') return 0
  let sources = 0
  for (const p of seat.battlefieldCards ?? []) {
    if (typeof hasLostFn === 'function' && hasLostFn(p, seats, turnState)) continue
    if (cardHasRuleFn(p, 'instantSorceryCostsOneLessPerTargetedCreature', seats, turnState) === true) sources += 1
  }
  return sources * targetedCreatureCount
}

// #87 Aang, Master of Elements (CR 118.7c): "{W}{U}{B}{R}{G} less to cast. (This can reduce generic costs.)"
// Never mutates input `manaCost` — returns a new cost object.
export function reduceManaCostUnusedColoredToGeneric(manaCost, reduction) {
  const result = { ...manaCost }
  let leftover = 0
  for (const key of COLORED_MANA_KEYS) {
    const red = Number.isSafeInteger(reduction?.[key]) ? reduction[key] : 0
    if (red <= 0) continue
    const have = Number.isSafeInteger(result[key]) ? result[key] : 0
    const used = Math.min(have, red)
    if (used > 0) result[key] = have - used
    leftover += red - used
  }
  const genRed = (Number.isSafeInteger(reduction?.generic) ? reduction.generic : 0) + leftover
  if (genRed > 0) {
    result.generic = Math.max(0, (Number.isSafeInteger(result.generic) ? result.generic : 0) - genRed)
  }
  return result
}

// ---------------------------------------------------------------------------
// 8. Repeatable additional mana costs (#4 Primitive Justice, #5 Taste of Paradise)
// ---------------------------------------------------------------------------
export function validateRepeatableCostCounts(specs, counts) {
  if (!Array.isArray(specs) || specs.length === 0) return { ok: true, normalized: {}, totalTimes: 0 }
  if (counts === undefined) return { ok: true, normalized: {}, totalTimes: 0 }
  if (!counts || typeof counts !== 'object' || Array.isArray(counts)) {
    return { ok: false, error: 'Invalid repeatable additional cost counts.' }
  }
  const allowed = new Set(specs.map((s) => s.key))
  const normalized = {}
  let totalTimes = 0
  for (const [key, val] of Object.entries(counts)) {
    if (!allowed.has(key)) return { ok: false, error: `Unknown additional cost key: ${key}.` }
    if (!Number.isSafeInteger(val) || val < 0 || val > 20) {
      return { ok: false, error: 'Repeatable additional cost count must be an integer between 0 and 20.' }
    }
    normalized[key] = val
    totalTimes += val
  }
  return { ok: true, normalized, totalTimes }
}

export function addRepeatableManaCosts(manaCost, specs, normalizedCounts) {
  const next = { ...manaCost }
  for (const spec of specs ?? []) {
    const n = normalizedCounts?.[spec.key] ?? 0
    if (n <= 0 || !spec.manaCost) continue
    for (const [k, v] of Object.entries(spec.manaCost)) {
      if (Number.isSafeInteger(v) && v > 0) next[k] = (next[k] ?? 0) + v * n
    }
  }
  return next
}

// ---------------------------------------------------------------------------
// 9. Stack target / protection / graveyard / combat helpers (#38, #56, #70, #80, #81)
// ---------------------------------------------------------------------------
export function countDistinctManaCosts(cards) {
  const seen = new Set()
  for (const card of cards ?? []) {
    const raw = String(card?.mana_cost ?? '').trim()
    // CR ruling (Embodiment of Agonies): cards with no mana cost are not counted.
    if (!raw) continue
    seen.add(raw)
  }
  return seen.size
}

export function hasProtectionFromSpellsAndCastThisTurnPermanents(sourceObj, turnState) {
  if (!sourceObj) return false
  if (sourceObj.kind === 'spell' || sourceObj.isStackSpell === true) return true
  return sourceObj.enteredTurnNumber === turnState?.turnNumber && sourceObj.wasCast === true
}

export function isSpellNotCastFromOwnersHand(stackObject) {
  if (!stackObject || stackObject.kind !== 'spell') return false
  if (stackObject.spellCopy === true || stackObject.wasNotCast === true) return true
  const fromZone = stackObject.castFromZone ?? stackObject.sourceZone
  return fromZone !== 'hand'
}

export function isSpellNotCast(stackObject) {
  if (!stackObject || stackObject.kind !== 'spell') return false
  return stackObject.spellCopy === true || stackObject.wasNotCast === true
}

export function getPerCounterAttackTax(seats, turnState, attackerCard, defenderSeatId, defenderCardId, cardHasRuleFn, hasLostFn, getTotalCountersFn = null) {
  if (!attackerCard || !Array.isArray(seats)) return 0
  const totalCounters = typeof getTotalCountersFn === 'function'
    ? getTotalCountersFn(attackerCard)
    : Object.values(attackerCard.counters ?? {}).reduce((s, n) => s + (Number.isSafeInteger(n) && n > 0 ? n : 0), 0)
  if (totalCounters <= 0) return 0
  const defSeat = seats.find((s) => s.id === defenderSeatId && !s.isEliminated)
  if (!defSeat || typeof cardHasRuleFn !== 'function') return 0
  // Applies when attacking the player or a planeswalker that player controls.
  let defendingPlayerOrPw = true
  if (typeof defenderCardId === 'string') {
    const pw = (defSeat.battlefieldCards ?? []).find((c) => c.id === defenderCardId)
    defendingPlayerOrPw = Boolean(pw && /\bPlaneswalker\b/i.test(pw.type_line ?? ''))
  }
  if (!defendingPlayerOrPw) return 0
  let sources = 0
  for (const p of defSeat.battlefieldCards ?? []) {
    if (typeof hasLostFn === 'function' && hasLostFn(p, seats, turnState)) continue
    if (cardHasRuleFn(p, 'attackTaxPerCounterOnAttacker', seats, turnState) === true) sources += 1
  }
  return sources * totalCounters
}
