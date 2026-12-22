// Consolidated dynamic inherited and granted activated-ability resolution across
// battlefield, graveyard, exile, library-top, Aura, and stack sources.
// Pure leaf module (NO `node:*` imports) so characteristic derivation stays browser-bundle safe.

import { getCounterAmount } from '../../rules-state/rules-counters.mjs'
import { isExiledWithEarlierObject } from '../exile-and-escape-helpers.mjs'

const P65E_QUICKSILVER_GRANTS = Symbol.for('mtg.p65e.quicksilverGrants')
const INHERIT_RECURSION_GUARD = new Set()

function withInheritGuard(cardId, fn) {
  if (typeof cardId !== 'string' || INHERIT_RECURSION_GUARD.has(cardId)) return []
  INHERIT_RECURSION_GUARD.add(cardId)
  try {
    return fn()
  } finally {
    INHERIT_RECURSION_GUARD.delete(cardId)
  }
}

const cardTypeLine = (card, derived = null) => String(derived?.typeLine ?? card?.type_line ?? '')
const typeHead = (card, derived = null) => cardTypeLine(card, derived).split(/\s+[—-]\s+/, 1)[0]
const isCreatureTypeLine = (tl) => /\bCreature\b/i.test(tl ?? '')
const isLandTypeLine = (tl) => /\bLand\b/i.test(String(tl ?? '').split('—', 1)[0])
const isArtifactTypeLine = (tl) => /\bArtifact\b/i.test(tl ?? '')
const isChangelingCard = (card) => Array.isArray(card?.keywords)
  && card.keywords.some((k) => typeof k === 'string' && k.toLowerCase() === 'changeling')

function hasSubtypeInTypeLine(typeLine, subtype, derived = null) {
  if (derived?.allCreatureTypes === true
    && !['Saga', 'Aura', 'Equipment', 'Vehicle', 'Curse', 'Swamp', 'Island', 'Plains', 'Mountain', 'Forest'].includes(subtype)) {
    return true
  }
  const right = String(typeLine ?? '').split(/\s+[—-]\s+/)[1] ?? ''
  return right.split(/\s+/).some((s) => s.toLowerCase() === subtype.toLowerCase())
}

function cloneActivatedList(abilities, extra = {}) {
  if (!Array.isArray(abilities) || abilities.length === 0) return []
  return abilities.map((ability, idx) => ({
    ...structuredClone(ability),
    ...(typeof extra === 'function' ? extra(ability, idx) : extra),
  }))
}

function findBattlefieldEntry(seats, cardId) {
  if (typeof cardId !== 'string') return null
  for (const seat of seats ?? []) {
    const found = (seat.battlefieldCards ?? []).find((c) => c.id === cardId)
    if (found) return { seat, card: found }
  }
  return null
}

function isGraveyardAbilitiesRemovedLocal(seats, turnState, { cardHasRule, hasLostAllAbilities } = {}) {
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

function landActivatedAbilitiesOf(landCard, { getLandRules, normalizeLand, addManaInstruction, includeMana = true, includeBasicSubtypes = false }) {
  const out = []
  const rawDef = getLandRules?.(landCard)
  const landDef = rawDef && normalizeLand ? normalizeLand(rawDef) : rawDef
  if (Array.isArray(landDef?.activatedAbilities)) {
    for (const ab of landDef.activatedAbilities) {
      if (!includeMana && ab?.manaAbility === true) continue
      out.push(structuredClone(ab))
    }
  }
  if (includeMana && Array.isArray(landDef?.manaAbilities) && typeof addManaInstruction === 'function') {
    for (const manaAb of landDef.manaAbilities) {
      out.push({
        kind: 'ruleSequence',
        manaCost: manaAb.manaCost ? structuredClone(manaAb.manaCost) : { generic: 0 },
        tapCost: manaAb.tapCost !== false,
        sacrificeSource: manaAb.sacrificeSource === true,
        manaAbility: true,
        ...(manaAb.manaChoice ? { manaChoice: manaAb.manaChoice } : {}),
        ...(manaAb.manaChoiceColors ? { manaChoiceColors: [...manaAb.manaChoiceColors] } : {}),
        instructions: [addManaInstruction(manaAb)],
      })
    }
  } else if (includeMana && Array.isArray(landDef?.productions) && typeof addManaInstruction === 'function') {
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
  if (includeMana && includeBasicSubtypes && typeof addManaInstruction === 'function') {
    const tl = cardTypeLine(landCard)
    if (/\bLand\b/i.test(tl)) {
      for (const [sub, color] of [['Plains', 'white'], ['Island', 'blue'], ['Swamp', 'black'], ['Mountain', 'red'], ['Forest', 'green']]) {
        if (new RegExp(`\\b${sub}\\b`, 'i').test(tl)) {
          out.push({
            kind: 'ruleSequence',
            manaCost: { generic: 0 },
            tapCost: true,
            sacrificeSource: false,
            manaAbility: true,
            instructions: [addManaInstruction({ produces: { [color]: 1 } })],
          })
        }
      }
    }
  }
  return out
}

function getCardOwnActivated(sourceCard, deps, { includeMana = true, includeLoyalty = true, includeLand = true, includeBasicSubtypes = false } = {}) {
  const stored = deps.getStoredActivated?.(sourceCard) ?? []
  const list = [...stored]
  if (Array.isArray(sourceCard?.copiedActivatedAbilities)) {
    list.push(...sourceCard.copiedActivatedAbilities)
  }
  if (includeLand && isLandTypeLine(cardTypeLine(sourceCard))) {
    list.push(...landActivatedAbilitiesOf(sourceCard, { ...deps, includeMana, includeBasicSubtypes }))
  }
  return list.filter((ab) => {
    if (!ab || typeof ab !== 'object') return false
    if (!includeMana && ab.manaAbility === true) return false
    if (!includeLoyalty && Number.isSafeInteger(ab.loyaltyCost)) return false
    const zone = ab.restrictions?.zone ?? ab.zone ?? ab.activationZone
    if (zone && zone !== 'battlefield') return false
    return true
  })
}

function collectWhileYouControlGrants(card, seats, entries, { attachGrantorId = false } = {}) {
  if (!Array.isArray(entries) || entries.length === 0) return []
  const out = []
  const currentExits = card.battlefieldExits ?? 0
  for (const entry of entries) {
    if (!entry || (entry.targetExits !== undefined && entry.targetExits !== currentExits)) continue
    const grantor = findBattlefieldEntry(seats, entry.grantorCardId)
    if (!grantor || grantor.seat.id !== entry.grantorSeatId) continue
    if (entry.grantorExits !== undefined && (grantor.card.battlefieldExits ?? 0) !== entry.grantorExits) continue
    out.push({
      ...structuredClone(entry.ability),
      ...(attachGrantorId ? { grantedByStaticCardId: entry.grantorCardId } : {}),
    })
  }
  return out
}

export function findAllExiledWithSource(seats, sourceCard) {
  if (!sourceCard || typeof sourceCard.id !== 'string') return []
  const exits = sourceCard.battlefieldExits ?? 0
  const matches = []
  for (const seat of seats ?? []) {
    for (const ex of seat.exileCards ?? []) {
      if (ex?.exiledWithCardId === sourceCard.id && !isExiledWithEarlierObject(ex, sourceCard.id, exits)) {
        matches.push(ex)
      }
    }
  }
  return matches
}

// P6.3D: Hazel's Brewmaster, Marvin, Rex, Scheming Fence, Sharkey, Idris, Koh,
// Skill Borrower, Havengul Lich, Necrotic Ooze, Grell Philosopher, Locus of Enlightenment, Torrent of Lava.
export function getP63dInheritedActivatedAbilities(card, seats, turnState, deps) {
  if (!card?.id || !Array.isArray(seats)) return []
  return withInheritGuard(`p63d:${card.id}`, () => {
    const out = []
    const controller = seats.find((s) => (s.battlefieldCards ?? []).some((p) => p.id === card.id))
    if (!controller) return out
    const { cardHasRule, hasLostAllAbilities, deriveCharacteristics } = deps
    const selfLost = Boolean(hasLostAllAbilities?.(card, seats, turnState))
    const cardChars = deriveCharacteristics?.(card, turnState?.continuousEffects ?? [], seats, turnState)
    const cardEffectiveTypeLine = cardChars?.typeLine ?? cardTypeLine(card)
    const exits = card.battlefieldExits ?? 0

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

    if (cardHasRule(card, 'inheritsOtherNamedCreaturesYouControlActivatedAbilities', seats, turnState) === true) {
      const myName = cardChars?.name ?? card.name
      for (const other of controller.battlefieldCards ?? []) {
        if (other.id === card.id) continue
        const otherChars = deriveCharacteristics?.(other, turnState?.continuousEffects ?? [], seats, turnState)
        if (!isCreatureTypeLine(otherChars?.typeLine ?? cardTypeLine(other))) continue
        if ((otherChars?.name ?? other.name) === myName) continue
        if (hasLostAllAbilities?.(other, seats, turnState)) continue
        out.push(...cloneActivatedList(getCardOwnActivated(other, deps), { inheritedFromCardId: other.id }))
      }
    }

    if (cardHasRule(card, 'inheritsExiledBrainCounterActivatedAbilities', seats, turnState) === true) {
      for (const s of seats) {
        for (const ex of s.exileCards ?? []) {
          if (getCounterAmount(ex, 'brain') <= 0) continue
          out.push(...cloneActivatedList(getCardOwnActivated(ex, deps), { inheritedFromCardId: ex.id }))
        }
      }
    }

    if (cardHasRule(card, 'schemingFenceChosenPermanent', seats, turnState) === true && typeof card.schemingFenceChosenCardId === 'string') {
      const chosen = findBattlefieldEntry(seats, card.schemingFenceChosenCardId)?.card ?? null
      if (chosen && (card.schemingFenceChosenExits === undefined || (chosen.battlefieldExits ?? 0) === card.schemingFenceChosenExits)) {
        if (!hasLostAllAbilities?.(chosen, seats, turnState)) {
          out.push(...cloneActivatedList(getCardOwnActivated(chosen, deps, { includeLoyalty: false }), {
            manaAsAnyColor: true,
            inheritedFromCardId: chosen.id,
          }))
        }
      }
    }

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

    if (cardHasRule(card, 'idrisLinkedExileAbilities', seats, turnState) === true) {
      for (const s of seats) {
        for (const ex of s.exileCards ?? []) {
          if (ex.exiledWithCardId !== card.id) continue
          if (ex.exiledWithCardExits !== undefined && ex.exiledWithCardExits !== exits) continue
          out.push(...cloneActivatedList(getCardOwnActivated(ex, deps), { inheritedFromCardId: ex.id }))
        }
      }
    }

    if (cardHasRule(card, 'kohLastChosenExileAbilities', seats, turnState) === true && typeof card.kohChosenExiledCardId === 'string') {
      for (const s of seats) {
        const ex = (s.exileCards ?? []).find((c) => c.id === card.kohChosenExiledCardId && c.exiledWithCardId === card.id)
        if (ex && (ex.exiledWithCardExits === undefined || ex.exiledWithCardExits === exits)) {
          out.push(...cloneActivatedList(getCardOwnActivated(ex, deps), { inheritedFromCardId: ex.id }))
          break
        }
      }
    }

    if (cardHasRule(card, 'skillBorrowerTopLibraryAbilities', seats, turnState) === true) {
      const top = controller.mainDeck?.at(-1)
      if (top && (isArtifactTypeLine(cardTypeLine(top)) || isCreatureTypeLine(cardTypeLine(top)))) {
        out.push(...cloneActivatedList(getCardOwnActivated(top, deps), { inheritedFromCardId: top.id }))
      }
    }

    if (cardHasRule(card, 'necroticOozeGraveyardAbilities', seats, turnState) === true) {
      if (!isGraveyardAbilitiesRemovedLocal(seats, turnState, deps)) {
        for (const s of seats) {
          for (const gy of s.graveyardCards ?? []) {
            if (!isCreatureTypeLine(cardTypeLine(gy))) continue
            out.push(...cloneActivatedList(getCardOwnActivated(gy, deps), { inheritedFromCardId: gy.id }))
          }
        }
      }
    }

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

    if (cardHasRule(card, 'sharkeyOpponentsLandsAbilities', seats, turnState) === true) {
      for (const ab of out) ab.anyTypeMana = true
    }

    return out
  })
}

// P6.5A: Conspicuous Snoop, Experiment Kraj, Hold for Ransom, Mistform Sliver,
// Quicksmith Spy, Archery Training, Equinox.
export function getP65aInheritedActivatedAbilities(card, seats, turnState, deps) {
  if (!card?.id || !Array.isArray(seats)) return []
  return withInheritGuard(`p65a:${card.id}`, () => {
    const out = []
    const controller = seats.find((s) => (s.battlefieldCards ?? []).some((p) => p.id === card.id))
    if (!controller) return out
    const { cardHasRule, hasLostAllAbilities, deriveCharacteristics } = deps
    const selfLost = Boolean(hasLostAllAbilities?.(card, seats, turnState))
    const cardChars = deriveCharacteristics?.(card, turnState?.continuousEffects ?? [], seats, turnState)
    const tl = cardTypeLine(card, cardChars)

    out.push(...collectWhileYouControlGrants(card, seats, card.p65aWhileYouControlGrantedActivated))

    for (const s of seats) {
      for (const aura of s.battlefieldCards ?? []) {
        if (aura.attachedToCardId !== card.id) continue
        if (hasLostAllAbilities?.(aura, seats, turnState)) continue

        if (cardHasRule(aura, 'holdForRansomGrantedAbility', seats, turnState) === true) {
          out.push({
            kind: 'ruleSequence',
            manaCost: { generic: 7 },
            tapCost: false,
            sacrificeSource: false,
            sorcerySpeed: true,
            grantingAuraCardId: aura.id,
            instructions: [{
              type: 'effectProgram',
              label: "Hold for Ransom's controller sacrifices it and draws a card.",
              program: [{ op: 'p65aHoldForRansomSacrifice', auraCardId: aura.id, auraExits: aura.battlefieldExits ?? 0 }],
            }],
          })
        }

        if (cardHasRule(aura, 'archeryTrainingGrantedAbility', seats, turnState) === true) {
          out.push({
            kind: 'ruleSequence',
            manaCost: { generic: 0 },
            tapCost: true,
            sacrificeSource: false,
            grantingAuraCardId: aura.id,
            targetKind: 'creature',
            instructions: [{
              type: 'effectProgram',
              label: 'This creature deals X damage to target attacking or blocking creature, where X is the number of arrow counters on Archery Training.',
              targets: [{ cardId: 'targetCard', requireCreature: true, requireAttackingOrBlocking: true }],
              targetCardId: 'targetCard',
              program: [{
                op: 'p65aArcheryTrainingDamage',
                auraCardId: aura.id,
                auraExits: aura.battlefieldExits ?? 0,
                target: { card: { slot: 'targetCardId' } },
              }],
            }],
          })
        }

        if (cardHasRule(aura, 'equinoxGrantedAbility', seats, turnState) === true) {
          out.push({
            kind: 'ruleSequence',
            manaCost: { generic: 0 },
            tapCost: true,
            sacrificeSource: false,
            grantingAuraCardId: aura.id,
            target: { kind: 'stackObject' },
            targetKind: 'stackObject',
            instructions: [{
              type: 'effectProgram',
              label: 'Counter target spell if it would destroy a land you control.',
              targets: [{ stackObjectId: 'targetStackObjectId', zone: 'stack', requireStackKinds: ['spell'] }],
              targetStackObjectId: 'targetStackObject',
              program: [{ op: 'p65aEquinoxCounter', stackObject: { slot: 'targetStackObjectId' } }],
            }],
          })
        }
      }
    }

    if (hasSubtypeInTypeLine(tl, 'Sliver', cardChars) || isChangelingCard(card)) {
      let mistformCount = 0
      for (const s of seats) {
        if (s.isEliminated) continue
        for (const perm of s.battlefieldCards ?? []) {
          if (hasLostAllAbilities?.(perm, seats, turnState)) continue
          if (cardHasRule(perm, 'mistformSliverGrant', seats, turnState) === true) {
            mistformCount += 1
          }
        }
      }
      for (let i = 0; i < mistformCount; i += 1) {
        out.push({
          kind: 'ruleSequence',
          manaCost: { generic: 1 },
          tapCost: false,
          sacrificeSource: false,
          instructions: [{
            type: 'effectProgram',
            label: 'This permanent becomes the creature type of your choice in addition to its other types until end of turn.',
            program: [{ op: 'p65aMistformChooseType' }],
          }],
        })
      }
    }

    if (selfLost) return out

    if (cardHasRule(card, 'conspicuousSnoopTopGoblinAbilities', seats, turnState) === true) {
      const top = controller.mainDeck?.at(-1)
      if (top && (hasSubtypeInTypeLine(cardTypeLine(top), 'Goblin') || isChangelingCard(top))) {
        out.push(...cloneActivatedList(getCardOwnActivated(top, deps, { includeLand: false }), { inheritedFromCardId: top.id }))
      }
    }

    if (cardHasRule(card, 'experimentKrajPlusOneCounterAbilities', seats, turnState) === true) {
      for (const s of seats) {
        if (s.isEliminated) continue
        for (const other of s.battlefieldCards ?? []) {
          if (other.id === card.id || getCounterAmount(other, '+1/+1') <= 0) continue
          const otherChars = deriveCharacteristics?.(other, turnState?.continuousEffects ?? [], seats, turnState)
          if (!isCreatureTypeLine(cardTypeLine(other, otherChars))) continue
          if (hasLostAllAbilities?.(other, seats, turnState)) continue
          out.push(...cloneActivatedList(getCardOwnActivated(other, deps, { includeLand: false }), { inheritedFromCardId: other.id }))
        }
      }
    }

    return out
  })
}

// P6.5C: Drana and Linvala (all activated abilities of creatures your opponents control; spend mana as any color).
export function getP65cInheritedActivatedAbilities(card, seats, turnState, deps) {
  if (!card?.id || !Array.isArray(seats)) return []
  return withInheritGuard(`p65c:${card.id}`, () => {
    const { cardHasRule, hasLostAllAbilities, deriveCharacteristics } = deps
    if (cardHasRule(card, 'inheritsOpponentCreatureActivatedAbilities', seats, turnState) !== true) return []
    if (hasLostAllAbilities?.(card, seats, turnState)) return []
    const ownerSeat = seats.find((s) => (s.battlefieldCards ?? []).some((p) => p.id === card.id))
    if (!ownerSeat) return []
    const inherited = []
    for (const seat of seats) {
      if (seat.id === ownerSeat.id || seat.isEliminated) continue
      for (const oppPerm of seat.battlefieldCards ?? []) {
        const chars = deriveCharacteristics(oppPerm, turnState?.continuousEffects ?? [], seats, turnState)
        if (!isCreatureTypeLine(typeHead(oppPerm, chars))) continue
        inherited.push(...cloneActivatedList(getCardOwnActivated(oppPerm, deps, { includeLand: false }), {
          manaAsAnyColor: true,
          inheritedFromCardId: oppPerm.id,
        }))
      }
    }
    return inherited
  })
}

// P6.5E: Quicksmith Rebel, Bigger on the Inside, Quicksilver Elemental, Dark Impostor,
// Patchwork Crawler, Thranduil, Trazyn, Steward of the Harvest.
export function getP65eInheritedActivatedAbilities(card, seats, turnState, opts = {}) {
  if (!card?.id || !Array.isArray(seats) || seats.length === 0) return []
  return withInheritGuard(`p65e:${card.id}`, () => {
    const { cardHasRule, hasLostAllAbilities } = opts
    if (typeof cardHasRule !== 'function') return []
    const ownerEntry = findBattlefieldEntry(seats, card.id)
    if (!ownerEntry) return []
    const controllerSeat = ownerEntry.seat
    const lostAll = typeof hasLostAllAbilities === 'function' ? Boolean(hasLostAllAbilities(card, seats, turnState)) : false
    const out = []

    out.push(...collectWhileYouControlGrants(card, seats, card.p65eWhileYouControlGrantedActivated, { attachGrantorId: true }))

    for (const s of seats) {
      for (const perm of s.battlefieldCards ?? []) {
        if (perm.attachedToCardId !== card.id || perm.isPhasedOut === true) continue
        if (cardHasRule(perm, 'biggerOnTheInsideGrant', seats, turnState) === true
          && !hasLostAllAbilities?.(perm, seats, turnState)) {
          out.push({
            kind: 'ruleSequence',
            manaCost: { generic: 0 },
            tapCost: true,
            sacrificeSource: false,
            grantedByStaticCardId: perm.id,
            instructions: [{
              type: 'effectProgram',
              label: 'Target player adds two mana of any one color. The next spell they cast this turn has cascade.',
              targets: [{ seatId: 'targetSeat', requirePlayer: true }],
              targetSeatId: 'targetSeat',
              program: [{ op: 'p65eBiggerOnTheInsideEffect', player: { seat: { slot: 'targetSeatId' } } }],
            }],
          })
        }
      }
    }

    if (!lostAll) {
      const qsBucket = turnState?.[P65E_QUICKSILVER_GRANTS]
      if (qsBucket && qsBucket.turnNumber === turnState?.turnNumber && Array.isArray(qsBucket.entries)) {
        const exits = card.battlefieldExits ?? 0
        for (const entry of qsBucket.entries) {
          if (entry.cardId === card.id && entry.exits === exits) {
            for (const ab of entry.abilities ?? []) out.push(structuredClone(ab))
          }
        }
      }
    }

    const donorActivated = (donor) => getCardOwnActivated(donor, opts, { includeBasicSubtypes: true })

    if (!lostAll && cardHasRule(card, 'hasActivatedAbilitiesOfExiledCreatures', seats, turnState) === true) {
      for (const ex of findAllExiledWithSource(seats, card)) {
        if (!isCreatureTypeLine(typeHead(ex))) continue
        out.push(...cloneActivatedList(donorActivated(ex), { inheritedFromCardId: ex.id }))
      }
    }

    if (!lostAll && cardHasRule(card, 'hasActivatedAbilitiesOfYourGraveyardElves', seats, turnState) === true) {
      for (const gy of controllerSeat.graveyardCards ?? []) {
        if (!/\bElf\b/i.test(String(gy.type_line ?? ''))) continue
        out.push(...cloneActivatedList(donorActivated(gy), { inheritedFromCardId: gy.id }))
      }
    }

    if (!lostAll && cardHasRule(card, 'hasActivatedAbilitiesOfYourGraveyardArtifacts', seats, turnState) === true) {
      for (const gy of controllerSeat.graveyardCards ?? []) {
        if (!isArtifactTypeLine(typeHead(gy))) continue
        out.push(...cloneActivatedList(donorActivated(gy), { inheritedFromCardId: gy.id }))
      }
    }

    if (!lostAll && isCreatureTypeLine(typeHead(card))) {
      for (const perm of controllerSeat.battlefieldCards ?? []) {
        if (perm.isPhasedOut === true) continue
        if (cardHasRule(perm, 'creaturesYouControlHaveExiledLandAbilities', seats, turnState) !== true) continue
        if (hasLostAllAbilities?.(perm, seats, turnState)) continue
        for (const ex of findAllExiledWithSource(seats, perm)) {
          if (!isLandTypeLine(typeHead(ex))) continue
          out.push(...cloneActivatedList(donorActivated(ex), { inheritedFromCardId: ex.id, grantedByStaticCardId: perm.id }))
        }
      }
    }

    return out
  })
}
