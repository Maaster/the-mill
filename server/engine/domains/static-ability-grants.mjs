// Static characteristic, keyword, background, Aura, and zone-grant helpers (P6.5A).
// Pure leaf module (NO `node:*` imports) so `server/rules-characteristics.mjs` stays browser-bundle safe.

import { getCounterAmount } from '../../rules-state/rules-counters.mjs'

const P65A_TURN_STATE = Symbol.for('mtg.p65aTurnState')

const COLOR_MAP = {
  white: 'W', w: 'W',
  blue: 'U', u: 'U',
  black: 'B', b: 'B',
  red: 'R', r: 'R',
  green: 'G', g: 'G',
}

const DEATH_MASK_FIXED_KEYWORDS = Object.freeze([
  'Flying',
  'Fear',
  'First strike',
  'Double strike',
  'Haste',
  'Trample',
])

function cardTypeLine(card, derived = null) {
  return String(derived?.typeLine ?? card?.type_line ?? '')
}

function isCreatureType(typeLine) {
  return /\bCreature\b/i.test(typeLine ?? '')
}

function isArtifactType(typeLine) {
  return /\bArtifact\b/i.test(typeLine ?? '')
}

function isLandType(typeLine) {
  return /\bLand\b/i.test(String(typeLine ?? '').split('—', 1)[0])
}

function isInstantOrSorceryType(typeLine) {
  const left = String(typeLine ?? '').split('—', 1)[0]
  return /\b(?:Instant|Sorcery)\b/i.test(left)
}

function hasSubtype(typeLine, subtype, derived = null) {
  if (derived?.allCreatureTypes === true && !['Saga', 'Aura', 'Equipment', 'Vehicle', 'Curse', 'Swamp', 'Island', 'Plains', 'Mountain', 'Forest'].includes(subtype)) {
    return true
  }
  const right = String(typeLine ?? '').split(/\s+[—-]\s+/)[1] ?? ''
  return right.split(/\s+/).some((s) => s.toLowerCase() === subtype.toLowerCase())
}

function isChangeling(card) {
  return Array.isArray(card?.keywords) && card.keywords.some((k) => typeof k === 'string' && k.toLowerCase() === 'changeling')
}

function isCommanderOwnedBySeat(card, ownerSeatId, seat) {
  if (!card || !seat || seat.id !== ownerSeatId) return false
  if (card.isCommander === true && (card.ownerSeatId ?? ownerSeatId) === ownerSeatId) return true
  if (seat.commanderCardId && card.id === seat.commanderCardId) return true
  if (seat.partnerCommanderCardId && card.id === seat.partnerCommanderCardId) return true
  if (seat.commanderCard?.id === card.id || seat.partnerCommanderCard?.id === card.id) return true
  return false
}

function extractManaCost(spell) {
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

function readTurnBucket(turnState) {
  const turnNumber = Number.isSafeInteger(turnState?.turnNumber) ? turnState.turnNumber : 1
  const existing = turnState?.[P65A_TURN_STATE]
  return existing && existing.turnNumber === turnNumber ? existing : null
}

export function getAcolyteOfBahamutReduction(seats, turnState, actorSeatId, card, deps) {
  if (!Array.isArray(seats) || !card || !Number.isSafeInteger(actorSeatId)) return 0
  const tl = cardTypeLine(card)
  if (!hasSubtype(tl, 'Dragon') && !isChangeling(card)) return 0
  const bucket = readTurnBucket(turnState)
  if ((bucket?.dragonSpellsCastBySeat.get(actorSeatId) ?? 0) > 0) return 0
  const seat = seats.find((s) => s.id === actorSeatId)
  if (!seat) return 0
  const { cardHasRule, hasLostAllAbilities } = deps
  let total = 0
  for (const cmd of seat.battlefieldCards ?? []) {
    if (hasLostAllAbilities?.(cmd, seats, turnState)) continue
    const cmdOwner = seats.find((s) => s.id === (cmd.ownerSeatId ?? actorSeatId))
    if (!cmdOwner || !isCommanderOwnedBySeat(cmd, cmdOwner.id, cmdOwner)) continue
    for (const perm of cmdOwner.battlefieldCards ?? []) {
      if (hasLostAllAbilities?.(perm, seats, turnState)) continue
      if (cardHasRule(perm, 'acolyteOfBahamutBackground', seats, turnState) === true) {
        total += 2
      }
    }
  }
  return total
}

export function getInspiringLeaderBonus(seats, turnState, card, controllerSeatId, deps) {
  if (!card || card.isToken !== true || !Array.isArray(seats)) return 0
  const controller = seats.find((s) => s.id === controllerSeatId)
  if (!controller) return 0
  const { cardHasRule, hasLostAllAbilities } = deps
  let total = 0
  for (const cmd of controller.battlefieldCards ?? []) {
    if (cmd.isCommander !== true
      && cmd.id !== controller.commanderCardId
      && cmd.id !== controller.partnerCommanderCardId
      && !seats.some((s) => s.commanderCardId === cmd.id || s.partnerCommanderCardId === cmd.id)) {
      continue
    }
    if (hasLostAllAbilities?.(cmd, seats, turnState)) continue
    const cmdOwner = seats.find((s) => s.id === (cmd.ownerSeatId ?? controllerSeatId))
    if (!cmdOwner || !isCommanderOwnedBySeat(cmd, cmdOwner.id, cmdOwner)) continue
    for (const perm of cmdOwner.battlefieldCards ?? []) {
      if (hasLostAllAbilities?.(perm, seats, turnState)) continue
      if (cardHasRule(perm, 'inspiringLeaderBackground', seats, turnState) === true) {
        total += 2
      }
    }
  }
  return total
}

export function getDeathMaskDuplicantKeywords(seats, card) {
  if (!Array.isArray(seats) || !card?.id) return []
  const exits = card.battlefieldExits ?? 0
  const result = []
  const seen = new Set()
  const addKw = (kw) => {
    const key = kw.toLocaleLowerCase('en')
    if (!seen.has(key)) {
      seen.add(key)
      result.push(kw)
    }
  }
  for (const seat of seats) {
    for (const ex of seat.exileCards ?? []) {
      if (ex.exiledWithCardId !== card.id) continue
      if (ex.exiledWithCardExits !== undefined && ex.exiledWithCardExits !== exits) continue
      const kws = Array.isArray(ex.keywords) ? ex.keywords : []
      for (const kw of kws) {
        if (typeof kw !== 'string') continue
        const lower = kw.toLocaleLowerCase('en').trim()
        if (lower.startsWith('protection from ') || lower.endsWith('walk')) {
          addKw(kw.trim())
          continue
        }
        for (const fixed of DEATH_MASK_FIXED_KEYWORDS) {
          if (lower === fixed.toLocaleLowerCase('en')) {
            addKw(fixed)
            break
          }
        }
      }
      const oracle = String(ex.oracle_text ?? '')
      for (const m of oracle.matchAll(/\bProtection from ([^\n.,;()]+)/gi)) {
        addKw(`Protection from ${m[1].trim()}`)
      }
      for (const m of oracle.matchAll(/\b([A-Za-z]+(?: [A-Za-z]+)?landwalk|[A-Za-z]+walk)\b/gi)) {
        const w = m[1].trim()
        if (!/^planeswalk$/i.test(w)) addKw(w[0].toUpperCase() + w.slice(1))
      }
    }
  }
  return result
}

export function getGrantedReplicateCostP65a(seats, turnState, seatId, card, deps) {
  const seat = seats?.find((s) => s.id === seatId)
  if (!seat || !card) return null
  const { cardHasRule, hasLostAllAbilities, getCardSpell, getCardRuleDefinition } = deps
  const tl = cardTypeLine(card)
  const isInstSorc = isInstantOrSorceryType(tl)
  const isSaga = hasSubtype(tl, 'Saga')
  const isArtifact = isArtifactType(tl)
  if (!isInstSorc && !isSaga && !isArtifact) return null
  for (const perm of seat.battlefieldCards ?? []) {
    if (hasLostAllAbilities?.(perm, seats, turnState)) continue
    if (isInstSorc && cardHasRule(perm, 'grantsInstantSorceryReplicate', seats, turnState) === true) {
      const baseCost = extractManaCost(getCardSpell?.(card))
      if (baseCost) return structuredClone(baseCost)
    }
    if (isSaga && cardHasRule(perm, 'grantsSagaReplicate', seats, turnState) === true) {
      const baseCost = extractManaCost(getCardSpell?.(card))
      if (baseCost) return structuredClone(baseCost)
    }
    if (isArtifact) {
      const artifactReplicate = getCardRuleDefinition?.(perm)?.grantsArtifactReplicate
      if (artifactReplicate) return structuredClone(artifactReplicate)
    }
  }
  return null
}

export function getGrantedHarmonizeCost(card, turnState, getCardSpell) {
  if (!card || !turnState) return null
  if (!Number.isSafeInteger(card.grantedHarmonizeUntilTurnNumber) || card.grantedHarmonizeUntilTurnNumber !== turnState.turnNumber) return null
  if (!isInstantOrSorceryType(cardTypeLine(card))) return null
  const base = card.grantedHarmonizeManaCost ?? extractManaCost(getCardSpell?.(card))
  return base ? structuredClone(base) : { generic: 0 }
}

export function getGrantedEncoreP65a(card, ownerSeatId, seats, turnState, deps) {
  if (!card || !Array.isArray(seats)) return null
  const tl = cardTypeLine(card)
  if (!isArtifactType(tl) || !isCreatureType(tl)) return null
  const owner = seats.find((s) => s.id === ownerSeatId)
  if (!owner) return null
  const { cardHasRule, hasLostAllAbilities, getCardSpell } = deps
  for (const perm of owner.battlefieldCards ?? []) {
    if (hasLostAllAbilities?.(perm, seats, turnState)) continue
    if (cardHasRule(perm, 'grantsArtifactCreatureGraveyardEncore', seats, turnState) === true) {
      const manaCost = extractManaCost(getCardSpell?.(card)) ?? { generic: Number.isSafeInteger(card.cmc) ? card.cmc : 0 }
      return { keyword: 'Encore', sourceZone: 'graveyard', manaCost: structuredClone(manaCost), sorcerySpeed: true }
    }
  }
  return null
}

export function hasNecrobloomDredge(seats, turnState, seatId, card, deps) {
  if (!card || !Array.isArray(seats) || !isLandType(cardTypeLine(card))) return false
  const seat = seats.find((s) => s.id === seatId)
  if (!seat) return false
  const { cardHasRule, hasLostAllAbilities } = deps
  for (const perm of seat.battlefieldCards ?? []) {
    if (hasLostAllAbilities?.(perm, seats, turnState)) continue
    if (cardHasRule(perm, 'landsInGraveyardHaveDredge2', seats, turnState) === true) {
      return true
    }
  }
  return false
}

export function isZurgoCantSacrifice(seats, turnState, seat, card, deps) {
  if (!card || card.isToken !== true || !seat || !turnState) return false
  if (turnState.activeSeatId !== seat.id) return false
  if (turnState.step !== 'endStep' && turnState.step !== 'end') return false
  const { cardHasRule, hasLostAllAbilities, deriveCharacteristics } = deps
  const chars = deriveCharacteristics?.(card, turnState.continuousEffects ?? [], seats, turnState)
  if (!hasSubtype(cardTypeLine(card, chars), 'Warrior', chars) && !isChangeling(card)) return false
  for (const perm of seat.battlefieldCards ?? []) {
    if (hasLostAllAbilities?.(perm, seats, turnState)) continue
    if (cardHasRule(perm, 'zurgoWarriorTokensCantBeSacrificed', seats, turnState) === true) {
      return true
    }
  }
  return false
}

export function getGrantedFabricateBonus(seats, turnState, enteringCard, controllerSeatId, deps) {
  if (!enteringCard || enteringCard.isToken === true || !Array.isArray(seats)) return 0
  const controller = seats.find((s) => s.id === controllerSeatId)
  if (!controller) return 0
  const { cardHasRule, hasLostAllAbilities, deriveCharacteristics } = deps
  const chars = deriveCharacteristics?.(enteringCard, turnState?.continuousEffects ?? [], seats, turnState)
  if (!isCreatureType(cardTypeLine(enteringCard, chars))) return 0
  let count = 0
  for (const perm of controller.battlefieldCards ?? []) {
    if (perm.id === enteringCard.id) continue
    if (hasLostAllAbilities?.(perm, seats, turnState)) continue
    if (cardHasRule(perm, 'otherNontokenCreaturesHaveFabricate1', seats, turnState) === true) {
      count += 1
    }
  }
  return count
}

export function hasCircuCastProhibition(seats, turnState, actorSeatId, card, deps) {
  if (!Array.isArray(seats) || !card?.name) return null
  const spellName = String(card.name).trim().toLowerCase()
  if (!spellName) return null
  const { cardHasRule, hasLostAllAbilities } = deps
  for (const seat of seats) {
    if (seat.id === actorSeatId || seat.isEliminated) continue
    for (const perm of seat.battlefieldCards ?? []) {
      if (hasLostAllAbilities?.(perm, seats, turnState)) continue
      if (cardHasRule(perm, 'opponentsCantCastLinkedExiledNames', seats, turnState) !== true) continue
      const exits = perm.battlefieldExits ?? 0
      for (const s of seats) {
        for (const ex of s.exileCards ?? []) {
          if (ex.exiledWithCardId !== perm.id) continue
          if (ex.exiledWithCardExits !== undefined && ex.exiledWithCardExits !== exits) continue
          if (String(ex.name ?? '').trim().toLowerCase() === spellName) {
            return `Opponents can't cast spells with the same name as a card exiled with ${perm.name}.`
          }
        }
      }
    }
  }
  return null
}

export function hasChromaticArmorDamagePrevention(seats, turnState, targetCard, sourceCard, sourceChars, deps) {
  if (!Array.isArray(seats) || !targetCard?.id || !sourceCard) return false
  const { cardHasRule, hasLostAllAbilities } = deps
  const srcColors = new Set(
    (sourceChars?.colors ?? sourceCard.colors ?? [])
      .map((c) => COLOR_MAP[String(c ?? '').trim().toLowerCase()])
      .filter(Boolean),
  )
  if (srcColors.size === 0) return false
  for (const seat of seats) {
    for (const aura of seat.battlefieldCards ?? []) {
      if (aura.attachedToCardId !== targetCard.id) continue
      if (hasLostAllAbilities?.(aura, seats, turnState)) continue
      if (cardHasRule(aura, 'chromaticArmorDamagePrevention', seats, turnState) !== true) continue
      const chosen = COLOR_MAP[String(aura.chosenColor ?? aura.chosenManaColor ?? aura.chosenOption ?? '').trim().toLowerCase()]
      if (chosen && srcColors.has(chosen)) return true
    }
  }
  return false
}

export function isAuraCounterUntapPrevented(seats, turnState, card, deps) {
  if (!Array.isArray(seats) || !card?.id) return false
  const { cardHasRule, hasLostAllAbilities } = deps
  for (const seat of seats) {
    for (const aura of seat.battlefieldCards ?? []) {
      if (aura.attachedToCardId !== card.id) continue
      if (hasLostAllAbilities?.(aura, seats, turnState)) continue
      if (cardHasRule(aura, 'cocoonUntapLock', seats, turnState) === true && getCounterAmount(aura, 'pupa') > 0) {
        return true
      }
      if (cardHasRule(aura, 'merseineUntapLock', seats, turnState) === true && getCounterAmount(aura, 'net') > 0) {
        return true
      }
    }
  }
  return false
}

export function hasPulmonicSliverReplacement(seats, turnState, card, deps) {
  if (!Array.isArray(seats) || !card || card.isToken === true) return false
  const { cardHasRule, hasLostAllAbilities, deriveCharacteristics } = deps
  const chars = deriveCharacteristics?.(card, turnState?.continuousEffects ?? [], seats, turnState)
  if (!hasSubtype(cardTypeLine(card, chars), 'Sliver', chars) && !isChangeling(card)) return false
  if (hasLostAllAbilities?.(card, seats, turnState)) return false
  for (const seat of seats) {
    if (seat.isEliminated) continue
    for (const perm of seat.battlefieldCards ?? []) {
      if (hasLostAllAbilities?.(perm, seats, turnState)) continue
      if (cardHasRule(perm, 'pulmonicSliverLibraryTop', seats, turnState) === true) {
        return true
      }
    }
  }
  return false
}

export function getWitheringWispsMaxActivations(seats, turnState, controllerSeatId, deps) {
  const seat = seats?.find((s) => s.id === controllerSeatId)
  if (!seat) return 0
  const { deriveCharacteristics } = deps
  let count = 0
  for (const perm of seat.battlefieldCards ?? []) {
    const chars = deriveCharacteristics?.(perm, turnState?.continuousEffects ?? [], seats, turnState)
    const tl = cardTypeLine(perm, chars)
    if (/\bSnow\b/i.test(tl) && hasSubtype(tl, 'Swamp', chars)) {
      count += 1
    }
  }
  return count
}

export function isCastOnlyDuringDeclareBlockersBlocked(turnState, definition) {
  if (definition?.castOnlyDuringDeclareBlockers !== true) return false
  return turnState?.step !== 'declareBlockers'
}

export function isAuraStillAttached(seats, auraCardId, auraExits, targetCardId) {
  if (!Array.isArray(seats) || typeof auraCardId !== 'string' || typeof targetCardId !== 'string') return false
  for (const seat of seats) {
    const aura = (seat.battlefieldCards ?? []).find((p) => p.id === auraCardId)
    if (!aura) continue
    if (Number.isSafeInteger(auraExits) && (aura.battlefieldExits ?? 0) !== auraExits) return false
    return aura.attachedToCardId === targetCardId
  }
  return false
}

export function getMerseineActivatedManaCost(seats, auraCard, getCardSpell) {
  if (!auraCard?.attachedToCardId || !Array.isArray(seats)) return null
  for (const s of seats) {
    const host = (s.battlefieldCards ?? []).find((p) => p.id === auraCard.attachedToCardId)
    if (host) {
      return extractManaCost(getCardSpell?.(host)) ?? { generic: 0 }
    }
  }
  return null
}

export function getEnchantedPermanentControllerSeatId(seats, auraCard) {
  if (!auraCard?.attachedToCardId || !Array.isArray(seats)) return null
  for (const s of seats) {
    if ((s.battlefieldCards ?? []).some((p) => p.id === auraCard.attachedToCardId)) return s.id
  }
  return null
}
