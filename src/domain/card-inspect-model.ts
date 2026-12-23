import type { BattlefieldCard, HandCard, SeatSnapshot, TurnState } from '../models.ts'
import { MANA_SYMBOL_LABELS } from '../../shared/mana-cost.ts'
import { findCardAcrossSeats } from './card-lookup.ts'

export type CardInspectFace = {
  name: string
  manaCost?: string
  typeLine?: string
  oracleText?: string
  stats?: string
  imageUrl?: string
}

export type CardInspectRelation = {
  label: string
  detail?: string
  linkedCardId?: string
}

export type CardInspectData = {
  cardId?: string
  name: string
  manaCost?: string
  zoneLabel?: string
  imageUrl?: string
  frontImageUrl?: string
  backImageUrl?: string
  isTransformed?: boolean
  isFaceDownPeek?: boolean
  peekName?: string
  peekManaCost?: string
  peekTypeLine?: string
  peekOracleText?: string
  currentTypeLine?: string
  printedTypeLine?: string
  currentPt?: string
  printedPt?: string
  colors?: string[]
  keywords?: string[]
  abilitiesRemoved?: boolean
  stickers?: { kind: string; text: string; sheetName: string }[]
  attractionLights?: number[]
  visitedThisTurn?: boolean
  myraImprintedCardName?: string
  faces: CardInspectFace[]
  affectingThis: CardInspectRelation[]
  affectedByThis: CardInspectRelation[]
}

export type InspectableCard = Partial<BattlefieldCard> & Pick<HandCard, 'id' | 'name' | 'type_line' | 'imageUrl'>

function formatStats(power?: string, toughness?: string, loyalty?: string, defense?: string): string | undefined {
  if (power !== undefined && toughness !== undefined) return `${power}/${toughness}`
  if (loyalty !== undefined) return `Loyalty ${loyalty}`
  if (defense !== undefined) return `Defense ${defense}`
  return undefined
}

function formatCounterSummary(card: Partial<BattlefieldCard>): string[] {
  const parts: string[] = []
  if (Number.isInteger(card.plusOneCounters) && card.plusOneCounters! !== 0) {
    parts.push(`${card.plusOneCounters! > 0 ? '+' : ''}${card.plusOneCounters}/+${card.plusOneCounters} counters (${Math.abs(card.plusOneCounters!)})`)
  }
  if (Number.isInteger(card.minusOneCounters) && card.minusOneCounters! > 0) {
    parts.push(`${card.minusOneCounters} -1/-1 counter${card.minusOneCounters === 1 ? '' : 's'}`)
  }
  const named: Array<[string, number | undefined]> = [
    ['loyalty', card.showNumberCounter && card.loyalty !== undefined ? card.numberCounter : undefined],
    ['defense', card.defenseCounters],
    ['fade', card.fadeCounters],
    ['time', card.timeCounters],
    ['age', card.ageCounters],
    ['charge', card.chargeCounters],
    ['mining', card.miningCounters],
    ['hatchling', card.hatchlingCounters],
    ['luck', card.luckCounters],
    ['depletion', card.depletionCounters],
    ['level', card.levelCounters],
    ['shield', card.shieldCounters],
    ['shadow', card.shadowCounters],
    ['storage', card.storageCounters],
    ['indestructible', card.indestructibleCounters],
  ]
  for (const [label, count] of named) {
    if (typeof count === 'number' && Number.isInteger(count) && count > 0) {
      parts.push(`${count} ${label} counter${count === 1 ? '' : 's'}`)
    }
  }
  if (card.counters && typeof card.counters === 'object') {
    for (const [kind, count] of Object.entries(card.counters)) {
      if (typeof count === 'number' && Number.isInteger(count) && count > 0) {
        parts.push(`${count} ${kind} counter${count === 1 ? '' : 's'}`)
      }
    }
  }
  return parts
}

export function buildCardInspectData(
  card: InspectableCard,
  seats: SeatSnapshot[],
  turnState: TurnState,
  getSeatDisplayName: (seat: Pick<SeatSnapshot, 'id' | 'playerName'>) => string,
  zoneLabel?: string,
): CardInspectData {
  const isFaceDownPeek = Boolean(card.isFlipped && card.faceDownIdentityVisible === true)
  const faces: CardInspectFace[] = Array.isArray(card.card_faces) && card.card_faces.length > 0
    ? card.card_faces.map((face) => ({
      name: face.name ?? card.name,
      manaCost: face.mana_cost,
      typeLine: face.type_line,
      oracleText: face.oracle_text,
      stats: formatStats(face.power, face.toughness, face.loyalty, face.defense),
      imageUrl: face.image_uris?.normal ?? face.image_uris?.grid ?? face.image_uris?.jpeg,
    }))
    : [{
      name: isFaceDownPeek && card.peekName ? card.peekName : card.name,
      manaCost: isFaceDownPeek ? card.peekManaCost : card.mana_cost,
      typeLine: isFaceDownPeek ? (card.peekTypeLine ?? card.type_line) : (card.printedTypeLine ?? card.type_line),
      oracleText: isFaceDownPeek ? card.peekOracleText : card.oracle_text,
      stats: formatStats(card.power, card.toughness, card.loyalty, card.defense),
      imageUrl: isFaceDownPeek && card.peekImageUrl ? card.peekImageUrl : card.imageUrl,
    }]

  const printedTypeLine = card.printedTypeLine ?? card.type_line
  const currentTypeLine = card.type_line
  const printedPt = card.power !== undefined && card.toughness !== undefined
    ? `${card.power}/${card.toughness}`
    : undefined
  const currentPt = typeof card.derivedPower === 'number' && typeof card.derivedToughness === 'number'
    ? `${card.derivedPower}/${card.derivedToughness}`
    : printedPt

  const affectingThis: CardInspectRelation[] = []
  const affectedByThis: CardInspectRelation[] = []

  // 1. Permanents attached TO this card (Auras / Equipment / Fortifications)
  for (const seat of seats) {
    for (const perm of seat.battlefieldCards) {
      if (perm.attachedToCardId === card.id) {
        const isAura = /\bAura\b/i.test(perm.type_line ?? '')
        const isEquip = /\bEquipment\b/i.test(perm.type_line ?? '')
        const verb = isAura ? 'Enchanted by' : isEquip ? 'Equipped by' : 'Attached by'
        affectingThis.push({
          label: `${verb} ${perm.name} (${getSeatDisplayName(seat)})`,
          linkedCardId: perm.id,
        })
      }
    }
  }

  // 2. Active continuous effects from the rules engine applying to this card
  for (const effect of card.activeEffects ?? []) {
    affectingThis.push({
      label: effect.sourceName,
      detail: effect.duration ? `${effect.description} (${effect.duration})` : effect.description,
      linkedCardId: effect.sourceCardId && effect.sourceCardId !== card.id ? effect.sourceCardId : undefined,
    })
  }

  // 3b. Brief reminder text for common evergreen & high-impact keywords (e.g. Blightsteel Colossus).
  const KEYWORD_GLOSSARY: Record<string, string> = {
    trample: 'Excess combat damage dealt to blockers is dealt to the defending player or planeswalker.',
    infect: 'Deals damage to creatures as -1/-1 counters and to players as poison counters.',
    indestructible: 'Damage and effects that say "destroy" don’t destroy this permanent.',
    deathtouch: 'Any amount of damage this deals to a creature is lethal.',
    lifelink: 'Damage dealt by this also causes its controller to gain that much life.',
    flying: 'Can only be blocked by creatures with flying or reach.',
    reach: 'Can block creatures with flying.',
    hexproof: 'Can’t be the target of spells or abilities your opponents control.',
    shroud: 'Can’t be the target of spells or abilities.',
    vigilance: 'Attacking doesn’t cause this creature to tap.',
    haste: 'Can attack and tap immediately upon entering.',
    menace: 'Can’t be blocked except by two or more creatures.',
    'first strike': 'Deals combat damage before creatures without first strike.',
    'double strike': 'Deals both first-strike and regular combat damage.',
    flash: 'May be cast any time you could cast an instant.',
    defender: 'Can’t attack.',
    fear: 'Can’t be blocked except by artifact creatures and/or black creatures.',
    intimidate: 'Can’t be blocked except by artifact creatures and/or creatures sharing a color.',
    wither: 'Deals damage to creatures in the form of -1/-1 counters.',
    toxic: 'Players dealt combat damage by this also get poison counters.',
    annihilator: 'Whenever this creature attacks, defending player sacrifices permanents.',
  }
  const seenKeywords = new Set<string>()
  for (const kw of card.keywords ?? []) {
    const key = String(kw).toLocaleLowerCase('en').replace(/\s+\d+$/, '')
    const gloss = KEYWORD_GLOSSARY[key]
    if (gloss && !seenKeywords.has(key)) {
      seenKeywords.add(key)
      affectingThis.push({ label: String(kw), detail: gloss })
    }
  }
  // 3. Counters, marked damage, combat status, owner & chosen values
  const chosenFields: Array<[keyof Record<string, unknown>, string]> = [
    ['chosenCreatureType', 'Chosen creature type'],
    ['chosenColor', 'Chosen color'],
    ['chosenManaColor', 'Chosen color'],
    ['chosenProtectionColor', 'Chosen protection color'],
    ['chosenBasicLandType', 'Chosen basic land type'],
    ['chosenCardName', 'Chosen card name'],
    ['chosenSpellType', 'Chosen spell type'],
  ]
  const rawChoices = card as Record<string, unknown>
  const seenChoiceLabels = new Set<string>()
  for (const [key, label] of chosenFields) {
    const val = rawChoices[key]
    if (typeof val === 'string' && val.trim() && !seenChoiceLabels.has(label)) {
      seenChoiceLabels.add(label)
      affectingThis.push({ label, detail: val })
    }
  }
  const ownerSeatId = (card as { ownerSeatId?: number }).ownerSeatId
  if (typeof ownerSeatId === 'number') {
    const controllerSeat = seats.find((s) =>
      s.battlefieldCards.some((c) => c.id === card.id)
      || s.handCards.some((c) => c.id === card.id)
      || s.graveyardCards.some((c) => c.id === card.id)
      || s.exileCards.some((c) => c.id === card.id))
    if (controllerSeat && controllerSeat.id !== ownerSeatId) {
      const ownerSeat = seats.find((s) => s.id === ownerSeatId)
      if (ownerSeat) {
        affectingThis.push({ label: 'Owner', detail: getSeatDisplayName(ownerSeat) })
      }
    }
  }
  const counters = formatCounterSummary(card)
  if (counters.length > 0) {
    affectingThis.push({ label: 'Counters', detail: counters.join(', ') })
  }
  if (typeof card.damageMarked === 'number' && card.damageMarked > 0) {
    affectingThis.push({
      label: 'Marked damage',
      detail: `${card.damageMarked} damage${card.deathtouchDamageMarked ? ' (deathtouch)' : ''}`,
    })
  }
  const attack = turnState.attackers?.find((entry) => entry.cardId === card.id)
  if (attack) {
    const defenderPerm = attack.defenderCardId
      ? seats.flatMap((s) => s.battlefieldCards).find((c) => c.id === attack.defenderCardId)
      : undefined
    const defenderSeat = seats.find((s) => s.id === attack.defenderSeatId)
    affectingThis.push({
      label: `Attacking ${defenderPerm?.name ?? getSeatDisplayName(defenderSeat ?? { id: attack.defenderSeatId, playerName: null })}`,
      linkedCardId: defenderPerm?.id,
    })
  }
  const block = turnState.blockers?.find((entry) => entry.cardId === card.id)
  if (block) {
    const attackerPerm = seats.flatMap((s) => s.battlefieldCards).find((c) => c.id === block.attackerId)
    affectingThis.push({
      label: `Blocking ${attackerPerm?.name ?? 'attacker'}`,
      linkedCardId: attackerPerm?.id,
    })
  }

  // 4. What THIS card is attached to (Aura / Equipment / Fortification)
  if (card.attachedToCardId) {
    const target = findCardAcrossSeats(seats, card.attachedToCardId)
    if (target) {
      const isAura = /\bAura\b/i.test(card.type_line ?? '')
      const isEquip = /\bEquipment\b/i.test(card.type_line ?? '')
      const verb = isAura ? 'Enchanting' : isEquip ? 'Equipped to' : 'Attached to'
      affectedByThis.push({
        label: `${verb} ${target.card.name} (${getSeatDisplayName(target.seat)})`,
        linkedCardId: target.card.id,
      })
    }
  }
  if (Number.isInteger(card.attachedToSeatId)) {
    const targetSeat = seats.find((s) => s.id === card.attachedToSeatId)
    affectedByThis.push({
      label: `Enchanting ${getSeatDisplayName(targetSeat ?? { id: card.attachedToSeatId!, playerName: null })}`,
    })
  }

  // 5. Permanents on the battlefield currently affected by continuous effects sourced from this card
  for (const seat of seats) {
    for (const perm of seat.battlefieldCards) {
      if (perm.id === card.id) continue
      const matching = (perm.activeEffects ?? []).filter((effect) => effect.sourceCardId === card.id)
      for (const effect of matching) {
        affectedByThis.push({
          label: `${perm.name} (${getSeatDisplayName(seat)})`,
          detail: effect.duration ? `${effect.description} (${effect.duration})` : effect.description,
          linkedCardId: perm.id,
        })
      }
    }
  }

  // 6. Linked cards (Soulbond, Hideaway, Cipher, Champion, Haunt)
  if (card.pairedCardId) {
    const paired = findCardAcrossSeats(seats, card.pairedCardId)
    if (paired) {
      affectedByThis.push({
        label: `Paired with ${paired.card.name}`,
        linkedCardId: paired.card.id,
      })
    }
  }
  if (card.hideawayCardId) {
    const exiled = findCardAcrossSeats(seats, card.hideawayCardId)
    const isHidden = !exiled || exiled.card.isHidden === true || exiled.card.name === 'Face-down card'
    affectedByThis.push({
      label: isHidden ? 'Hideaway: Face-down exiled card' : `Hideaway: ${exiled.card.name}`,
      linkedCardId: isHidden ? undefined : exiled.card.id,
    })
  }
  if (card.cipherEncodedCardId) {
    const encoded = findCardAcrossSeats(seats, card.cipherEncodedCardId)
    if (encoded) affectedByThis.push({ label: `Cipher encoded: ${encoded.card.name}`, linkedCardId: encoded.card.id })
  }
  if (card.championedCardId) {
    const champ = findCardAcrossSeats(seats, card.championedCardId)
    if (champ) affectedByThis.push({ label: `Championed: ${champ.card.name}`, linkedCardId: champ.card.id })
  }
  if (card.hauntsCardId) {
    const haunted = findCardAcrossSeats(seats, card.hauntsCardId)
    if (haunted) affectedByThis.push({ label: `Haunting: ${haunted.card.name}`, linkedCardId: haunted.card.id })
  }
  for (const seat of seats) {
    for (const exiled of seat.exileCards ?? []) {
      const link = exiled as { id: string; name: string; isHidden?: boolean; exiledWithCardId?: string; linkedToCardId?: string }
      if (link.exiledWithCardId === card.id || link.linkedToCardId === card.id) {
        const isHidden = link.isHidden === true || link.name === 'Face-down card'
        affectedByThis.push({
          label: isHidden ? 'Exiled: Face-down card' : `Exiled: ${link.name}`,
          linkedCardId: isHidden ? undefined : link.id,
        })
      }
    }
  }

  return {
    cardId: card.id,
    name: isFaceDownPeek && card.peekName ? `${card.name} (${card.peekName})` : card.name,
    manaCost: isFaceDownPeek ? card.peekManaCost : (card.mana_cost ?? faces[0]?.manaCost),
    zoneLabel,
    imageUrl: isFaceDownPeek && card.peekImageUrl
      ? card.peekImageUrl
      : card.isTransformed && card.backImageUrl ? card.backImageUrl : card.imageUrl,
    frontImageUrl: isFaceDownPeek && card.peekImageUrl ? card.peekImageUrl : card.imageUrl,
    backImageUrl: card.backImageUrl,
    isTransformed: card.isTransformed,
    isFaceDownPeek: isFaceDownPeek || undefined,
    peekName: isFaceDownPeek ? card.peekName : undefined,
    peekManaCost: isFaceDownPeek ? card.peekManaCost : undefined,
    peekTypeLine: isFaceDownPeek ? card.peekTypeLine : undefined,
    peekOracleText: isFaceDownPeek ? card.peekOracleText : undefined,
    currentTypeLine,
    printedTypeLine: printedTypeLine !== currentTypeLine ? printedTypeLine : undefined,
    currentPt,
    printedPt: printedPt !== currentPt ? printedPt : undefined,
    colors: card.colors?.map((code) => MANA_SYMBOL_LABELS[code.toUpperCase()] ?? code),
    keywords: card.keywords,
    abilitiesRemoved: card.abilitiesRemoved === true,
    stickers: Array.isArray(card.stickers) && card.stickers.length > 0
      ? card.stickers.map((s) => ({ kind: s.kind, text: s.text, sheetName: s.sheetName }))
      : undefined,
    attractionLights: Array.isArray(card.attractionLights) && card.attractionLights.length > 0
      ? card.attractionLights
      : undefined,
    visitedThisTurn: card.visitedThisTurn === true,
    myraImprintedCardName: card.myraImprintedCardName,
    faces,
    affectingThis,
    affectedByThis,
  }
}
