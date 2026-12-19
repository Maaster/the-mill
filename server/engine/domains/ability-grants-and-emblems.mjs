import { getCounterAmount } from '../../rules-state/rules-counters.mjs'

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

function cloneActivatedList(abilities, extra = {}) {
  if (!Array.isArray(abilities) || abilities.length === 0) return []
  return abilities.map((ability, idx) => ({
    ...structuredClone(ability),
    ...(typeof extra === 'function' ? extra(ability, idx) : extra),
  }))
}

function landActivatedAbilitiesOf(landCard, { getLandRules, normalizeLand, addManaInstruction, includeMana = true }) {
  const out = []
  const rawDef = getLandRules?.(landCard)
  const landDef = rawDef && normalizeLand ? normalizeLand(rawDef) : rawDef
  if (Array.isArray(landDef?.activatedAbilities)) {
    for (const ab of landDef.activatedAbilities) {
      if (!includeMana && ab?.manaAbility === true) continue
      out.push(structuredClone(ab))
    }
  }
  if (includeMana && Array.isArray(landDef?.productions) && typeof addManaInstruction === 'function') {
    const colorNames = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', C: 'colorless' }
    for (const prod of landDef.productions) {
      const symbols = prod?.produces
      if (!Array.isArray(symbols) || symbols.length === 0 || prod.cost || prod.requiresSubtypes
        || prod.requiresLandCount || prod.activationCondition || prod.sacrificeSource
        || prod.lifeCost || prod.spellRestriction
        || symbols.some((s) => !colorNames[s])) continue
      const amounts = Object.fromEntries([...new Set(symbols)].map((s) => [colorNames[s], symbols.filter((x) => x === s).length]))
      out.push({
        kind: 'ruleSequence',
        manaCost: { generic: 0 },
        tapCost: prod.tapCost !== false,
        manaAbility: true,
        sacrificeSource: false,
        instructions: Object.entries(amounts).map(([color, amount]) => addManaInstruction({ seatId: 'controller', color, amount })),
      })
    }
  }
  return out
}

function getCardOwnActivated(sourceCard, deps, { includeMana = true, includeLoyalty = true, includeLand = true } = {}) {
  const stored = deps.getStoredActivated?.(sourceCard) ?? []
  const list = [...stored]
  if (Array.isArray(sourceCard?.copiedActivatedAbilities)) {
    list.push(...sourceCard.copiedActivatedAbilities)
  }
  if (includeLand && isLandTypeLine(cardTypeLine(sourceCard))) {
    list.push(...landActivatedAbilitiesOf(sourceCard, { ...deps, includeMana }))
  }
  return list.filter((ab) => {
    if (!ab || typeof ab !== 'object') return false
    if (!includeMana && ab.manaAbility === true) return false
    if (!includeLoyalty && Number.isSafeInteger(ab.loyaltyCost)) return false
    // Skip abilities that only function in non-battlefield zones (e.g. graveyard/hand-only)
    if (ab.activationZone && ab.activationZone !== 'battlefield') return false
    return true
  })
}

function getCardOwnTriggers(sourceCard, deps) {
  const triggers = deps.getStoredTriggers?.(sourceCard) ?? []
  return triggers.filter((t) => t && typeof t === 'object' && (!t.zone || t.zone === 'battlefield'))
}

// Guard against infinite recursion when two Marvins or similar cards check each other.
const INHERIT_DEPTH = new Set()

export function getP63dInheritedActivatedAbilities(card, seats, turnState, deps) {
  if (!card?.id || !Array.isArray(seats)) return []
  if (INHERIT_DEPTH.has(card.id)) return []
  INHERIT_DEPTH.add(card.id)
  try {
    const out = []
    const controller = seats.find((s) => (s.battlefieldCards ?? []).some((p) => p.id === card.id))
    if (!controller) return out
    const { cardHasRule, hasLostAllAbilities, deriveCharacteristics } = deps
    const selfLost = Boolean(hasLostAllAbilities?.(card, seats, turnState))
    const cardChars = deriveCharacteristics?.(card, turnState?.continuousEffects ?? [], seats, turnState)
    const cardEffectiveTypeLine = cardChars?.typeLine ?? cardTypeLine(card)
    const exits = card.battlefieldExits ?? 0

    // A) Temporary/permanent inherited activated abilities attached directly to this permanent
    //    (Havengul Lich, Grell Philosopher).
    if (Array.isArray(card.p63dInheritedActivated)) {
      for (const entry of card.p63dInheritedActivated) {
        if (!entry) continue
        if (entry.exitsAtGrant !== undefined && entry.exitsAtGrant !== exits) continue
        if (entry.untilTurnNumber !== undefined && turnState?.turnNumber !== entry.untilTurnNumber) continue
        if (entry.requiresCounterType && getCounterAmount(card, entry.requiresCounterType) <= 0) continue
        out.push(...cloneActivatedList(entry.abilities ?? [], (ab) => ({
          ...(entry.blueManaAsAnyColor ? { blueManaAsAnyColor: true } : {}),
          ...(entry.manaAsAnyColor ? { manaAsAnyColor: true } : {}),
          ...(entry.anyTypeMana ? { anyTypeMana: true } : {}),
          ...(entry.onlyActivatorSeatId !== undefined ? { onlyActivatorSeatId: entry.onlyActivatorSeatId } : {}),
          ...ab,
        })))
      }
    }

    // B) Hazel's Brewmaster: Foods you control have all activated abilities of all creature cards exiled with this creature.
    if (hasSubtypeInTypeLine(cardEffectiveTypeLine, 'Food')) {
      for (const perm of controller.battlefieldCards ?? []) {
        if (hasLostAllAbilities?.(perm, seats, turnState)) continue
        if (cardHasRule(perm, 'foodsInheritExiledCreatureActivatedAbilities', seats, turnState) !== true) continue
        const permExits = perm.battlefieldExits ?? 0
        for (const s of seats) {
          for (const ex of s.exileCards ?? []) {
            if (ex.exiledWithCardId !== perm.id) continue
            if (ex.exiledWithCardExits !== undefined && ex.exiledWithCardExits !== permExits) continue
            if (!isCreatureTypeLine(cardTypeLine(ex))) continue
            out.push(...cloneActivatedList(getCardOwnActivated(ex, deps), { inheritedFromCardId: ex.id }))
          }
        }
      }
    }

    // C) Stack-granted activated abilities (Torrent of Lava: while on stack, each creature has "{T}: Prevent the next 1 damage...")
    if (isCreatureTypeLine(cardEffectiveTypeLine) && Array.isArray(turnState?.stack)) {
      for (const stackItem of turnState.stack) {
        if (stackItem?.kind !== 'spell' || !stackItem.cardSnapshot) continue
        if (cardHasRule(stackItem.cardSnapshot, 'grantsCreaturesPreventDamageFromSelfOnStack', seats, turnState) !== true) continue
        out.push({
          kind: 'ruleSequence',
          manaCost: { generic: 0 },
          tapCost: true,
          sacrificeSource: false,
          grantedByStackSpellId: stackItem.id,
          instructions: [{
            type: 'effectProgram',
            label: `Prevent the next 1 damage that would be dealt to this creature by ${stackItem.cardSnapshot.name} this turn.`,
            program: [{
              op: 'addReplacement',
              effect: {
                eventType: 'damage',
                targetCardId: card.id,
                damageSourceCardId: stackItem.sourceCardId ?? stackItem.cardSnapshot.id,
                duration: 'untilEndOfTurn',
                operation: { type: 'prevent', amount: 1 },
              },
            }],
          }],
        })
      }
    }

    if (selfLost) return out

    // D) Marvin, Murderous Mimic: has all activated abilities of creatures you control that don't have the same name as this creature.
    if (cardHasRule(card, 'inheritsOtherNamedCreaturesYouControlActivatedAbilities', seats, turnState) === true) {
      const myName = cardChars?.name ?? card.name
      for (const other of controller.battlefieldCards ?? []) {
        if (other.id === card.id) continue
        const otherChars = deriveCharacteristics?.(other, turnState?.continuousEffects ?? [], seats, turnState)
        if (!isCreatureTypeLine(otherChars?.typeLine ?? cardTypeLine(other))) continue
        const otherName = otherChars?.name ?? other.name
        if (otherName === myName) continue
        if (hasLostAllAbilities?.(other, seats, turnState)) continue
        out.push(...cloneActivatedList(getCardOwnActivated(other, deps), { inheritedFromCardId: other.id }))
      }
    }

    // E) Rex, Cyber-Hound: has all activated abilities of all cards in exile with brain counters on them.
    if (cardHasRule(card, 'inheritsExiledBrainCounterActivatedAbilities', seats, turnState) === true) {
      for (const s of seats) {
        for (const ex of s.exileCards ?? []) {
          if (getCounterAmount(ex, 'brain') <= 0) continue
          out.push(...cloneActivatedList(getCardOwnActivated(ex, deps), { inheritedFromCardId: ex.id }))
        }
      }
    }

    // F) Scheming Fence: has all activated abilities of the chosen permanent except loyalty abilities; spend mana as any color.
    if (cardHasRule(card, 'schemingFenceChosenPermanent', seats, turnState) === true && typeof card.schemingFenceChosenCardId === 'string') {
      let chosen = null
      for (const s of seats) {
        const found = (s.battlefieldCards ?? []).find((p) => p.id === card.schemingFenceChosenCardId)
        if (found) { chosen = found; break }
      }
      if (chosen && (card.schemingFenceChosenExits === undefined || (chosen.battlefieldExits ?? 0) === card.schemingFenceChosenExits)) {
        if (!hasLostAllAbilities?.(chosen, seats, turnState)) {
          out.push(...cloneActivatedList(getCardOwnActivated(chosen, deps, { includeLoyalty: false }), {
            manaAsAnyColor: true,
            inheritedFromCardId: chosen.id,
          }))
        }
      }
    }

    // G) Sharkey, Tyrant of the Shire: has all activated abilities of lands your opponents control except mana abilities; mana of any type.
    if (cardHasRule(card, 'sharkeyOpponentsLandsAbilities', seats, turnState) === true) {
      for (const s of seats) {
        if (s.id === controller.id) continue
        for (const perm of s.battlefieldCards ?? []) {
          const permChars = deriveCharacteristics?.(perm, turnState?.continuousEffects ?? [], seats, turnState)
          if (!isLandTypeLine(permChars?.typeLine ?? cardTypeLine(perm))) continue
          if (hasLostAllAbilities?.(perm, seats, turnState)) continue
          out.push(...cloneActivatedList(getCardOwnActivated(perm, deps, { includeMana: false }), {
            anyTypeMana: true,
            inheritedFromCardId: perm.id,
          }))
        }
      }
    }

    // H) Idris, Soul of the TARDIS: has all activated abilities of the exiled card.
    if (cardHasRule(card, 'idrisLinkedExileAbilities', seats, turnState) === true) {
      for (const s of seats) {
        for (const ex of s.exileCards ?? []) {
          if (ex.exiledWithCardId !== card.id) continue
          if (ex.exiledWithCardExits !== undefined && ex.exiledWithCardExits !== exits) continue
          out.push(...cloneActivatedList(getCardOwnActivated(ex, deps), { inheritedFromCardId: ex.id }))
        }
      }
    }

    // I) Koh, the Face Stealer: has all activated abilities of the last chosen creature card exiled with Koh.
    if (cardHasRule(card, 'kohLastChosenExileAbilities', seats, turnState) === true && typeof card.kohChosenExiledCardId === 'string') {
      for (const s of seats) {
        const ex = (s.exileCards ?? []).find((c) => c.id === card.kohChosenExiledCardId && c.exiledWithCardId === card.id)
        if (ex && (ex.exiledWithCardExits === undefined || ex.exiledWithCardExits === exits)) {
          out.push(...cloneActivatedList(getCardOwnActivated(ex, deps), { inheritedFromCardId: ex.id }))
          break
        }
      }
    }

    // J) Skill Borrower: as long as top card of your library is an artifact or creature card, has all activated abilities of that card.
    if (cardHasRule(card, 'skillBorrowerTopLibraryAbilities', seats, turnState) === true) {
      const top = controller.mainDeck?.at(-1)
      if (top && (isArtifactTypeLine(cardTypeLine(top)) || isCreatureTypeLine(cardTypeLine(top)))) {
        out.push(...cloneActivatedList(getCardOwnActivated(top, deps), { inheritedFromCardId: top.id }))
      }
    }

    // K) Necrotic Ooze: as long as on battlefield, has all activated abilities of all creature cards in all graveyards.
    if (cardHasRule(card, 'necroticOozeGraveyardAbilities', seats, turnState) === true) {
      // Note: Yixlid Jailer removes abilities of cards in graveyards!
      if (!isGraveyardAbilitiesRemoved(seats, turnState, deps)) {
        for (const s of seats) {
          for (const gy of s.graveyardCards ?? []) {
            if (!isCreatureTypeLine(cardTypeLine(gy))) continue
            out.push(...cloneActivatedList(getCardOwnActivated(gy, deps), { inheritedFromCardId: gy.id }))
          }
        }
      }
    }

    // L) Locus of Enlightenment: has each activated ability of the exiled cards used to craft it, each once per turn.
    if (cardHasRule(card, 'locusCraftExiledActivatedAbilities', seats, turnState) === true) {
      const craftedIds = new Set(Array.isArray(card.craftedExiledCardIds) ? card.craftedExiledCardIds : [])
      const hasCraftExits = Number.isSafeInteger(card.craftedExits) && (card.battlefieldExits ?? 0) === card.craftedExits
      for (const s of seats) {
        for (const ex of s.exileCards ?? []) {
          const linked = (hasCraftExits && ex.craftedIntoCardId === card.id && ex.craftedIntoExits === card.craftedExits)
            || (craftedIds.size > 0 && craftedIds.has(ex.id))
            || (ex.exiledWithCardId === card.id && (ex.exiledWithCardExits === undefined || ex.exiledWithCardExits === exits))
          if (!linked) continue
          out.push(...cloneActivatedList(getCardOwnActivated(ex, deps), (_ab, idx) => ({
            oncePerTurn: true,
            oncePerTurnKey: `locus:${ex.id}:${idx}`,
            inheritedFromCardId: ex.id,
          })))
        }
      }
    }

    // Sharkey also says: "Mana of any type can be spent to activate Sharkey's abilities."
    if (cardHasRule(card, 'sharkeyOpponentsLandsAbilities', seats, turnState) === true) {
      for (const ab of out) ab.anyTypeMana = true
    }

    return out
  } finally {
    INHERIT_DEPTH.delete(card.id)
  }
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
  const casts = Number.isSafeInteger(seat.commanderCastCount) ? seat.commanderCastCount : 0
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
