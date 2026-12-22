// Stack/Spell Copies & Control, Mana Replacements, Coin/Die/Clash & Structural Remainder.
// Pure leaf module (NO `node:*` imports) so `server/rules-characteristics.mjs` remains browser-bundle safe.

const MANA_COLORS = ['white', 'blue', 'black', 'red', 'green', 'colorless']
const COLORED_MANA = ['white', 'blue', 'black', 'red', 'green']

// Snapshot-safe per-turn tracking using enumerable Symbol.for keys on turnState (RV42 compliant:
// survives `{ ...turnState }` step transitions and is invisible to JSON snapshots).
const FIRST_COIN_FLIP_USED = Symbol.for('p63fFirstCoinFlipUsed')
const NIGHT_SHIFT_USED = Symbol.for('p63fNightShiftUsed')
const NO_COMBAT_DAMAGE_CARDS = Symbol.for('p63fNoCombatDamageCards')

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

export {
  BEND_KINDS,
  registerBendWatcherCheck,
  recordPlayerBend,
  hasDoneAllFourBendsThisTurn,
  hasForetoldThisTurn,
  markForetoldThisTurn,
  isFirstForetellFree,
  applyIllusionaryTerrainToLand,
  getLandProducibleManaTypes,
  getControlledLandsProducibleManaTypes,
  extractManaColorsFromPayment,
  totalManaInPayment,
  snapshotManaPayment,
  paidSnowManaMatchingSpellColors,
  getCreatureOnlyManaPayment,
  countCreatureManaInProvenance,
  isAngelOfJubilationCostProhibited,
  getCastLimitRestOfTurnError,
  consumeCastLimitRestOfTurn,
  getP64bCastRestrictionError,
  activateScheduledNextTurnRestrictions,
  hasTopLibraryPlayPayLifeEffect,
  findNextSpellPayLifeForManaValue,
  controlsRuleFlag,
  controlsActivateOtherCreatureAbilitiesAsHaste,
  getPerTargetedCreatureCostReduction,
  reduceManaCostUnusedColoredToGeneric,
  validateRepeatableCostCounts,
  addRepeatableManaCosts,
  countDistinctManaCosts,
  isSpellNotCastFromOwnersHand,
  isSpellNotCast,
  getPerCounterAttackTax,
} from './bending-and-provenance.mjs'
