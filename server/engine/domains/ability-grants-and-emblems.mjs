import { getCounterAmount } from '../../rules-state/rules-counters.mjs'
import { getP63dInheritedActivatedAbilities } from './inherited-abilities.mjs'

export { getP63dInheritedActivatedAbilities }

// Triggered, Activated, Modal, Emblem, Boast/Behold/Encore & Granted Abilities.
// Pure leaf module (NO `node:*` imports) so `server/rules-characteristics.mjs` stays browser-bundle safe.


const OUTLAW_SUBTYPES = new Set(['Assassin', 'Mercenary', 'Pirate', 'Rogue', 'Warlock'])
const MANA_COLORS = ['white', 'blue', 'black', 'red', 'green', 'colorless']

function cardTypeLine(card) {
  return typeof card?.type_line === 'string' ? card.type_line : ''
}

function isCreatureTypeLine(typeLine) {
  return /\bCreature\b/i.test(typeLine ?? '')
}

function isLandTypeLine(typeLine) {
  return /\bLand\b/i.test((typeLine ?? '').split('—', 1)[0])
}

function isArtifactTypeLine(typeLine) {
  return /\bArtifact\b/i.test(typeLine ?? '')
}

function hasSubtypeInTypeLine(typeLine, subtype) {
  const right = (typeLine ?? '').split(/\s+[—-]\s+/)[1] ?? ''
  return right.split(/\s+/).some((s) => s.toLowerCase() === subtype.toLowerCase())
}

function hasChangeling(card) {
  return (card?.keywords ?? []).some((k) => typeof k === 'string' && k.toLowerCase() === 'changeling')
}

export function isOutlawCard(card) {
  if (!card) return false
  if (hasChangeling(card)) return true
  const right = cardTypeLine(card).split(/\s+[—-]\s+/)[1] ?? ''
  return right.split(/\s+/).some((s) => OUTLAW_SUBTYPES.has(s))
}

export function isSliverCard(card) {
  if (!card) return false
  return hasChangeling(card) || hasSubtypeInTypeLine(cardTypeLine(card), 'Sliver')
}

export function isCommanderOwnedBySeat(card, ownerSeatId, seat) {
  if (!card || !seat || seat.id !== ownerSeatId) return false
  if (card.isCommander === true && (card.ownerSeatId ?? ownerSeatId) === ownerSeatId) return true
  if (seat.commanderCardId && card.id === seat.commanderCardId) return true
  if (seat.partnerCommanderCardId && card.id === seat.partnerCommanderCardId) return true
  if (seat.commanderCard?.id === card.id || seat.partnerCommanderCard?.id === card.id) return true
  return false
}

// ============================================================================
// 1. Global / Zone Ability Removal Statics (Yixlid Jailer, Blood Sun)
// ============================================================================

export function isGraveyardAbilitiesRemoved(seats, turnState, { cardHasRule, hasLostAllAbilities } = {}) {
  if (!Array.isArray(seats) || typeof cardHasRule !== 'function') return false
  for (const seat of seats) {
    for (const perm of seat.battlefieldCards ?? []) {
      if (cardHasRule(perm, 'graveyardCardsLoseAllAbilities', seats, turnState) !== true) continue
      if (hasLostAllAbilities?.(perm, seats, turnState)) continue
      return true
    }
  }
  return false
}

export function isBloodSunActive(seats, turnState, { cardHasRule, hasLostAllAbilities } = {}) {
  if (!Array.isArray(seats) || typeof cardHasRule !== 'function') return false
  for (const seat of seats) {
    for (const perm of seat.battlefieldCards ?? []) {
      if (cardHasRule(perm, 'landsLoseAllAbilitiesExceptMana', seats, turnState) !== true) continue
      if (hasLostAllAbilities?.(perm, seats, turnState)) continue
      return true
    }
  }
  return false
}

// ============================================================================
// 2. Dynamic Ability Inheritance (13 cards!)
//    Hazel's Brewmaster, Marvin, Rex, Scheming Fence, Sharkey, Idris, Koh,
//    Skill Borrower, Havengul Lich, Necrotic Ooze, Grell Philosopher,
//    Locus of Enlightenment, plus Torrent of Lava stack-granted ability.
// ============================================================================

function getCardOwnTriggers(sourceCard, deps) {
  const triggers = deps.getStoredTriggers?.(sourceCard) ?? []
  return triggers.filter((t) => t && typeof t === 'object' && (!t.zone || t.zone === 'battlefield'))
}

export function getP63dInheritedTriggeredAbilities(card, seats, turnState, deps) {
  if (!card?.id || !Array.isArray(seats)) return []
  const { cardHasRule, hasLostAllAbilities } = deps
  if (hasLostAllAbilities?.(card, seats, turnState)) return []
  const exits = card.battlefieldExits ?? 0
  const out = []

  // Idris, Soul of the TARDIS: triggered abilities of exiled card.
  if (cardHasRule(card, 'idrisLinkedExileAbilities', seats, turnState) === true) {
    for (const s of seats) {
      for (const ex of s.exileCards ?? []) {
        if (ex.exiledWithCardId !== card.id) continue
        if (ex.exiledWithCardExits !== undefined && ex.exiledWithCardExits !== exits) continue
        out.push(...getCardOwnTriggers(ex, deps).map((t) => structuredClone(t)))
      }
    }
  }

  // Koh, the Face Stealer: triggered abilities of last chosen exiled creature card.
  if (cardHasRule(card, 'kohLastChosenExileAbilities', seats, turnState) === true && typeof card.kohChosenExiledCardId === 'string') {
    for (const s of seats) {
      const ex = (s.exileCards ?? []).find((c) => c.id === card.kohChosenExiledCardId && c.exiledWithCardId === card.id)
      if (ex && (ex.exiledWithCardExits === undefined || ex.exiledWithCardExits === exits)) {
        out.push(...getCardOwnTriggers(ex, deps).map((t) => structuredClone(t)))
        break
      }
    }
  }

  return out
}

export function isP63dAbilityActivationProhibited(card, ability, actorSeatId, seats, turnState, deps) {
  if (!card || !Array.isArray(seats)) return null
  const { cardHasRule, hasLostAllAbilities, deriveCharacteristics } = deps
  const isMana = ability?.manaAbility === true

  // Martyrdom: "Only you may activate this ability."
  if (Number.isSafeInteger(ability?.onlyActivatorSeatId) && ability.onlyActivatorSeatId !== actorSeatId) {
    return 'Only the player who granted this ability may activate it.'
  }

  // Braided Net: "Its activated abilities can't be activated for as long as it remains tapped."
  if (card.cantActivateWhileTapped === true) {
    if ((card.rotation ?? 0) === 90) {
      return 'That permanent\'s activated abilities cannot be activated while it remains tapped.'
    }
    delete card.cantActivateWhileTapped
  }

  // Blood Sun: "All lands lose all abilities except mana abilities."
  if (!isMana) {
    const chars = deriveCharacteristics?.(card, turnState?.continuousEffects ?? [], seats, turnState)
    if (isLandTypeLine(chars?.typeLine ?? cardTypeLine(card)) && isBloodSunActive(seats, turnState, deps)) {
      return 'Lands have lost all abilities except mana abilities.'
    }
  }

  // Scheming Fence: "Activated abilities of the chosen permanent can't be activated."
  const exits = card.battlefieldExits ?? 0
  for (const s of seats) {
    for (const perm of s.battlefieldCards ?? []) {
      if (hasLostAllAbilities?.(perm, seats, turnState)) continue
      if (cardHasRule(perm, 'schemingFenceChosenPermanent', seats, turnState) === true
        && perm.schemingFenceChosenCardId === card.id
        && (perm.schemingFenceChosenExits === undefined || perm.schemingFenceChosenExits === exits)) {
        return 'Activated abilities of the chosen permanent cannot be activated.'
      }
      // Sharkey, Tyrant of the Shire: "Activated abilities of lands your opponents control can't be activated unless they're mana abilities."
      if (!isMana && cardHasRule(perm, 'sharkeyOpponentsLandsAbilities', seats, turnState) === true) {
        const cardOwnerSeat = seats.find((seat) => (seat.battlefieldCards ?? []).some((p) => p.id === card.id))
        if (cardOwnerSeat && cardOwnerSeat.id !== s.id) {
          const chars = deriveCharacteristics?.(card, turnState?.continuousEffects ?? [], seats, turnState)
          if (isLandTypeLine(chars?.typeLine ?? cardTypeLine(card))) {
            return 'Nonmana activated abilities of lands opponents control cannot be activated.'
          }
        }
      }
    }
  }

  return null
}

// ============================================================================
// 3. Granted Encore (Araumi, Graywater's Fixer, Sliver Gravemother)
// ============================================================================

function extractSpellManaCost(spell) {
  if (!spell || typeof spell !== 'object') return null
  const raw = spell.manaCost ?? spell.cost?.mana ?? spell.cost
  if (!raw || typeof raw !== 'object') return null
  const out = {}
  for (const [k, v] of Object.entries(raw)) {
    if (['generic', 'white', 'blue', 'black', 'red', 'green', 'colorless'].includes(k) && Number.isSafeInteger(v) && v >= 0) {
      out[k] = v
    }
  }
  return Object.keys(out).length > 0 ? out : null
}

export function getGrantedEncoreSummary(card, ownerSeatId, seats, turnState, deps) {
  if (!card || !Array.isArray(seats)) return null
  if (isGraveyardAbilitiesRemoved(seats, turnState, deps)) return null
  const { cardHasRule, hasLostAllAbilities, getCardSpell } = deps
  const owner = seats.find((s) => s.id === ownerSeatId)
  if (!owner) return null
  if (!isCreatureTypeLine(cardTypeLine(card))) return null

  // Araumi temporary encore until end of turn (cost = card's mana cost).
  if (Number.isSafeInteger(card.grantedEncoreUntilTurnNumber)
    && card.grantedEncoreUntilTurnNumber === turnState?.turnNumber) {
    const manaCost = extractSpellManaCost(getCardSpell?.(card)) ?? card.grantedEncoreManaCost
    if (manaCost) {
      return { keyword: 'Encore', sourceZone: 'graveyard', manaCost: structuredClone(manaCost), sorcerySpeed: true }
    }
  }

  // Static grants from battlefield permanents controlled by the graveyard's owner.
  const cmc = Number.isSafeInteger(card.cmc) ? Math.max(0, card.cmc) : 0
  for (const perm of owner.battlefieldCards ?? []) {
    if (hasLostAllAbilities?.(perm, seats, turnState)) continue
    if (cardHasRule(perm, 'grantsOutlawGraveyardEncore', seats, turnState) === true && isOutlawCard(card)) {
      return { keyword: 'Encore', sourceZone: 'graveyard', manaCost: { generic: cmc }, sorcerySpeed: true }
    }
    if (cardHasRule(perm, 'grantsSliverGraveyardEncore', seats, turnState) === true && isSliverCard(card)) {
      return { keyword: 'Encore', sourceZone: 'graveyard', manaCost: { generic: cmc }, sorcerySpeed: true }
    }
  }
  return null
}

// ============================================================================
// 4. Boast Cost Reduction (Dragonkin Berserker) & Loyalty Cost Delta (Carth)
// ============================================================================

export function getBoastCostReduction(seats, turnState, actorSeatId, deps) {
  const seat = seats?.find((s) => s.id === actorSeatId)
  if (!seat) return 0
  const { cardHasRule, hasLostAllAbilities, deriveCharacteristics } = deps
  let perDragonSources = 0
  for (const perm of seat.battlefieldCards ?? []) {
    if (hasLostAllAbilities?.(perm, seats, turnState)) continue
    if (cardHasRule(perm, 'boastCostsLessPerDragon', seats, turnState) === true) perDragonSources += 1
  }
  if (perDragonSources === 0) return 0
  let dragons = 0
  for (const perm of seat.battlefieldCards ?? []) {
    const chars = deriveCharacteristics?.(perm, turnState?.continuousEffects ?? [], seats, turnState)
    const tl = chars?.typeLine ?? cardTypeLine(perm)
    if (hasSubtypeInTypeLine(tl, 'Dragon') || chars?.allCreatureTypes === true) dragons += 1
  }
  return perDragonSources * dragons
}

export function getLoyaltyCostDelta(seats, turnState, actorSeatId, deps) {
  const seat = seats?.find((s) => s.id === actorSeatId)
  if (!seat) return 0
  const { cardHasRule, hasLostAllAbilities } = deps
  let delta = 0
  for (const perm of seat.battlefieldCards ?? []) {
    if (hasLostAllAbilities?.(perm, seats, turnState)) continue
    if (cardHasRule(perm, 'loyaltyAbilitiesCostAdditionalPlusOne', seats, turnState) === true) delta += 1
  }
  return delta
}

// ============================================================================
// 5. Granted Casting Keywords (Peter Parker // Amazing Spider-Man, Henzie, Hatchery Sliver)
// ============================================================================

export function getGrantedWebSlingingCost(seats, turnState, seatId, card, deps) {
  const seat = seats?.find((s) => s.id === seatId)
  if (!seat || !card) return null
  const { cardHasRule, hasLostAllAbilities } = deps
  const isLegendary = /\bLegendary\b/i.test(cardTypeLine(card))
  const colors = Array.isArray(card.colors) ? card.colors : []
  if (!isLegendary || colors.length === 0) return null
  for (const perm of seat.battlefieldCards ?? []) {
    if (hasLostAllAbilities?.(perm, seats, turnState)) continue
    if (cardHasRule(perm, 'grantsLegendaryColoredWebSlingingGWU', seats, turnState) === true) {
      return { generic: 0, green: 1, white: 1, blue: 1 }
    }
  }
  return null
}

export function getGrantedBlitzCost(seats, turnState, seatId, card, deps) {
  const seat = seats?.find((s) => s.id === seatId)
  if (!seat || !card) return null
  const { cardHasRule, hasLostAllAbilities, getCardSpell } = deps
  if (!isCreatureTypeLine(cardTypeLine(card))) return null
  const cmc = Number.isSafeInteger(card.cmc) ? card.cmc : 0
  if (cmc < 4) return null
  for (const perm of seat.battlefieldCards ?? []) {
    if (hasLostAllAbilities?.(perm, seats, turnState)) continue
    if (cardHasRule(perm, 'grantsCreatureMv4Blitz', seats, turnState) === true) {
      const baseCost = extractSpellManaCost(getCardSpell?.(card))
      if (baseCost) return structuredClone(baseCost)
    }
  }
  return null
}

export function getBlitzCostReduction(seats, turnState, seatId, deps) {
  const seat = seats?.find((s) => s.id === seatId)
  if (!seat) return 0
  const { cardHasRule, hasLostAllAbilities } = deps
  let sources = 0
  for (const perm of seat.battlefieldCards ?? []) {
    if (hasLostAllAbilities?.(perm, seats, turnState)) continue
    if (cardHasRule(perm, 'blitzCostsLessPerCommanderCast', seats, turnState) === true) sources += 1
  }
  if (sources === 0) return 0
  const countsObj = seat.commanderCastCounts
  const casts = countsObj && typeof countsObj === 'object' && !Array.isArray(countsObj) && Object.keys(countsObj).length > 0
    ? Object.values(countsObj).reduce((sum, n) => sum + (Number.isFinite(Number(n)) && Number(n) > 0 ? Math.floor(Number(n)) : 0), 0)
    : (Number.isSafeInteger(seat.commanderCastCount) ? Math.max(0, seat.commanderCastCount) : 0)
  return sources * casts
}

export function getGrantedReplicateCost(seats, turnState, seatId, card, deps) {
  const seat = seats?.find((s) => s.id === seatId)
  if (!seat || !card) return null
  const { cardHasRule, hasLostAllAbilities, getCardSpell } = deps
  if (!isSliverCard(card)) return null
  for (const perm of seat.battlefieldCards ?? []) {
    if (hasLostAllAbilities?.(perm, seats, turnState)) continue
    if (cardHasRule(perm, 'grantsSliverSpellsReplicate', seats, turnState) === true) {
      const baseCost = extractSpellManaCost(getCardSpell?.(card))
      if (baseCost) return structuredClone(baseCost)
    }
  }
  return null
}

// ============================================================================
// 6. Backgrounds: Master Chef, Scion of Halaster, Criminal Past
// ============================================================================

export function getMasterChefEntryCounterBonus(seats, turnState, enteringCard, controllerSeatId, deps) {
  if (!enteringCard || !Array.isArray(seats)) return 0
  if (!isCreatureTypeLine(cardTypeLine(enteringCard))) return 0
  const { cardHasRule, hasLostAllAbilities } = deps
  let bonus = 0
  const ownerSeat = seats.find((s) => s.id === (enteringCard.ownerSeatId ?? controllerSeatId))
  // 1) "Commander creatures you own have 'This creature enters with an additional +1/+1 counter on it'"
  if (ownerSeat && isCommanderOwnedBySeat(enteringCard, ownerSeat.id, ownerSeat)) {
    for (const perm of ownerSeat.battlefieldCards ?? []) {
      if (hasLostAllAbilities?.(perm, seats, turnState)) continue
      if (cardHasRule(perm, 'masterChefBackground', seats, turnState) === true) bonus += 1
    }
  }
  // 2) "and 'Other creatures you control enter with an additional +1/+1 counter on them.'"
  const controllerSeat = seats.find((s) => s.id === controllerSeatId)
  if (controllerSeat) {
    for (const cmd of controllerSeat.battlefieldCards ?? []) {
      if (cmd.id === enteringCard.id) continue
      if (hasLostAllAbilities?.(cmd, seats, turnState)) continue
      const cmdOwner = seats.find((s) => s.id === (cmd.ownerSeatId ?? controllerSeatId))
      if (!cmdOwner || !isCommanderOwnedBySeat(cmd, cmdOwner.id, cmdOwner)) continue
      // Count Master Chefs owned/controlled by the commander's owner.
      for (const perm of cmdOwner.battlefieldCards ?? []) {
        if (hasLostAllAbilities?.(perm, seats, turnState)) continue
        if (cardHasRule(perm, 'masterChefBackground', seats, turnState) === true) bonus += 1
      }
    }
  }
  return bonus
}

export function getScionOfHalasterDrawReplacement(seats, turnState, seatId, deps) {
  if (!Array.isArray(seats)) return null
  const seat = seats.find((s) => s.id === seatId)
  if (!seat) return null
  const { cardHasRule, hasLostAllAbilities } = deps
  for (const cmd of seat.battlefieldCards ?? []) {
    if (hasLostAllAbilities?.(cmd, seats, turnState)) continue
    const cmdOwner = seats.find((s) => s.id === (cmd.ownerSeatId ?? seatId))
    if (!cmdOwner || !isCommanderOwnedBySeat(cmd, cmdOwner.id, cmdOwner)) continue
    for (const perm of cmdOwner.battlefieldCards ?? []) {
      if (hasLostAllAbilities?.(perm, seats, turnState)) continue
      if (cardHasRule(perm, 'scionOfHalasterBackground', seats, turnState) === true) {
        return { sourceCardId: cmd.id, backgroundCardId: perm.id }
      }
    }
  }
  return null
}

export function getCriminalPastPowerBonus(seats, turnState, card, controllerSeatId, deps) {
  if (!card || !Array.isArray(seats)) return { power: 0, menace: false }
  const { cardHasRule, hasLostAllAbilities } = deps
  const ownerSeat = seats.find((s) => s.id === (card.ownerSeatId ?? controllerSeatId))
  if (!ownerSeat || !isCommanderOwnedBySeat(card, ownerSeat.id, ownerSeat)) return { power: 0, menace: false }
  let count = 0
  for (const perm of ownerSeat.battlefieldCards ?? []) {
    if (cardHasRule(perm, 'criminalPastBackground', seats, turnState) !== true) continue
    if (hasLostAllAbilities?.(perm, seats, turnState)) continue
    count += 1
  }
  if (count === 0) return { power: 0, menace: false }
  const controller = seats.find((s) => s.id === controllerSeatId) ?? ownerSeat
  const gyCreatures = (controller.graveyardCards ?? []).filter((c) => isCreatureTypeLine(cardTypeLine(c))).length
  return { power: count * gyCreatures, menace: true }
}

// ============================================================================
// 7. Emblem Activated Abilities (Karn, Living Legacy; Ob Nixilis of the Black Oath)
// ============================================================================

export function findSeatEmblem(seats, seatId, emblemId) {
  if (!Array.isArray(seats) || typeof emblemId !== 'string') return null
  const seat = seats.find((s) => s.id === seatId)
  if (!seat) return null
  const emblem = (seat.emblems ?? []).find((e) => e?.id === emblemId)
  return emblem ? { seat, emblem } : null
}

export function emblemAsCardSnapshot(emblem, seatId) {
  return {
    id: emblem.id,
    ownerSeatId: seatId,
    name: emblem.name ?? 'Emblem',
    type_line: 'Emblem',
    colors: [],
    keywords: [],
    oracle_text: emblem.text ?? '',
    isEmblem: true,
  }
}

// ============================================================================
// 8. Counter Prohibitions (Suncleanser) & Peace Talks Two-Turn Prohibition
// ============================================================================

export function isPlayerCantGetCounters(seats, turnState, seatId) {
  const list = turnState?.p63dPlayerCantGetCounters
  if (!Array.isArray(list) || list.length === 0) return false
  for (const entry of list) {
    if (entry.seatId !== seatId) continue
    if (entry.sourceCardId) {
      let alive = false
      for (const s of seats ?? []) {
        const perm = (s.battlefieldCards ?? []).find((p) => p.id === entry.sourceCardId)
        if (perm && (entry.sourceExits === undefined || (perm.battlefieldExits ?? 0) === entry.sourceExits)) {
          alive = true
          break
        }
      }
      if (!alive) continue
    }
    return true
  }
  return false
}

export function isPeaceTalksBlockingAttack(turnState) {
  const until = turnState?.peaceTalksUntilTurnNumber
  return Number.isSafeInteger(until) && Number.isSafeInteger(turnState?.turnNumber) && turnState.turnNumber <= until
}

export function isPeaceTalksBlockingTarget(turnState, sourceKind) {
  if (!isPeaceTalksBlockingAttack(turnState)) return false
  // Blocks spells and activated abilities, NOT triggered abilities!
  return sourceKind === 'spell' || sourceKind === 'activatedAbility'
}

// ============================================================================
// 9. Pawprint Modal Validation (CR 700.2h: Season of Gathering, Season of Weaving)
// ============================================================================

export function validatePawprintModes(modes, chosenIndexes, budget = 5) {
  if (!Array.isArray(modes) || !Array.isArray(chosenIndexes)) {
    return { ok: false, error: 'Choose pawprint modes for this spell.' }
  }
  let total = 0
  for (const idx of chosenIndexes) {
    if (!Number.isSafeInteger(idx) || idx < 0 || idx >= modes.length) {
      return { ok: false, error: 'One of the chosen pawprint modes is invalid.' }
    }
    const cost = Number.isSafeInteger(modes[idx]?.pawprintCost) ? modes[idx].pawprintCost : 1
    total += cost
  }
  if (total > budget) {
    return { ok: false, error: `Chosen modes cost ${total} pawprints, exceeding the budget of ${budget}.` }
  }
  return { ok: true, total }
}

// ============================================================================
// 10. Guardian Angel Delayed Special Actions
// ============================================================================

export function getGuardianAngelSpecialActions(turnState, seatId) {
  const list = turnState?.p63dGuardianAngelActions
  if (!Array.isArray(list)) return []
  return list.filter((entry) => entry.seatId === seatId && entry.turnNumber === turnState.turnNumber)
}

export function spendBlueManaSubstitutions(ability) {
  if (ability?.blueManaAsAnyColor !== true) return {}
  return {
    white: ['blue'],
    black: ['blue'],
    red: ['blue'],
    green: ['blue'],
  }
}

export function countBlackManaSymbols(manaCostString) {
  if (typeof manaCostString !== 'string') return 0
  const matches = manaCostString.match(/\{[^}]*\}/g) ?? []
  let count = 0
  for (const sym of matches) {
    const inner = sym.slice(1, -1).toUpperCase()
    if (inner === 'B' || inner.split('/').includes('B')) count += 1
  }
  return count
}

export function applyManaGenericReduction(manaCost, reduction) {
  if (!manaCost || typeof manaCost !== 'object' || !Number.isSafeInteger(reduction) || reduction <= 0) {
    return manaCost
  }
  return { ...manaCost, generic: Math.max(0, (manaCost.generic ?? 0) - reduction) }
}

// Parse mana prefix from compound Eternalize/Embalm costs like "Eternalize—{3}{U}{U}, Discard a card."
export function parseKeywordManaFallback(oracleText, keyword) {
  if (typeof oracleText !== 'string' || typeof keyword !== 'string') return undefined
  const re = new RegExp(`\\b${keyword}[—\\-\\s]+((?:\\{[^}]+\\})+)`, 'i')
  const match = oracleText.match(re)
  if (!match) return undefined
  const symbols = match[1].match(/\{([^}]+)\}/g) ?? []
  if (symbols.length === 0) return undefined
  const cost = {}
  const map = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', C: 'colorless' }
  for (const sym of symbols) {
    const inner = sym.slice(1, -1).toUpperCase()
    if (/^\d+$/.test(inner)) cost.generic = (cost.generic ?? 0) + Number.parseInt(inner, 10)
    else if (map[inner]) cost[map[inner]] = (cost[map[inner]] ?? 0) + 1
  }
  return Object.keys(cost).length > 0 ? cost : undefined
}

export { MANA_COLORS }
