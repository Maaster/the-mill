import type { CastCostPart, DivideAmount } from '../models.ts'
import type { RulesSpellSummary } from '../models.ts'

// Choices the cast dialog makes from a spell's summary before it asks the
// server to cast: which half of a split card, how many modes, and whether a
// modal spell may be cast without a target. The server checks the same rules;
// these keep the dialog from offering what it would refuse.

// How the modes are offered. Only Spree, Escalate and Entwine allow more than
// one mode (Entwine checks them all); Tiered and every other modal spell take
// exactly one, so they get radio buttons.
export function modeSelection(spell: Pick<RulesSpellSummary, 'modeCount' | 'tiered' | 'spree' | 'escalateCost' | 'entwineCost'>):
  { inputType: 'radio' | 'checkbox' | 'number'; legend: string } {
  if (spell.modeCount) {
    const { min, max, moreIf, repeat } = spell.modeCount
    // CM2: "You may choose the same mode more than once": a count for each mode.
    if (repeat) {
      return { inputType: 'number', legend: `Choose ${min === max ? max : min === 0 ? `up to ${max}` : `${min} to ${max}`} modes`
        + ' (you may choose the same mode more than once; enter how many times for each)' }
    }
    // CM1: "choose one" whose modes target different kinds; each mode asks for its own target.
    if (min === 1 && max === 1 && !moreIf) return { inputType: 'radio', legend: 'Choose one mode' }
    const extra = moreIf ? ` (up to ${moreIf.max} if the card's condition is met)` : ''
    return { inputType: 'checkbox', legend: `Choose ${min === max ? max : min === 0 ? `up to ${max}` : `${min} to ${max}`} modes${extra}` }
  }
  if (spell.tiered) return { inputType: 'radio', legend: 'Choose exactly one mode and pay its additional cost' }
  if (spell.spree) return { inputType: 'checkbox', legend: 'Choose one or more modes and pay each selected mode cost' }
  if (spell.escalateCost) {
    return { inputType: 'checkbox', legend: 'Choose one or more modes (Escalate is paid for each mode beyond the first)' }
  }
  if (spell.entwineCost) return { inputType: 'checkbox', legend: 'Choose one mode, or pay Entwine to choose all of them' }
  return { inputType: 'radio', legend: 'Choose one mode' }
}

// "Entwine—Sacrifice three lands.": Entwine is paid as the spell's optional cost of that name (its lands are chosen there), so the
// plain "Pay Entwine" box isn't shown beside it.
export function entwineIsOptionalCost(spell: Pick<RulesSpellSummary, 'optionalCosts'> | undefined): boolean {
  return (spell?.optionalCosts ?? []).some((cost) => cost.id === 'entwine')
}

// CM2: the chosen modes from a count for each mode, in printed order, a mode
// repeated once for each time it was chosen ([2, 0, 1] -> [0, 0, 2]).
export function repeatedModeIndexes(counts: number[]): number[] {
  return counts.flatMap((count, index) => Array.from({ length: Number.isSafeInteger(count) && count > 0 ? count : 0 }, () => index))
}

// Whether a modal spell may be cast without a target: some modes declare
// targets and some don't (imported "choose one" spells such as Selesnya
// Charm). The player then chooses a mode without a target.
export function allowsUntargetedMode(spell: Pick<RulesSpellSummary, 'modes'> | undefined, targetKind: string | undefined): boolean {
  const modes = spell?.modes ?? []
  return Boolean(targetKind) && modes.some((mode) => mode.targetKind) && modes.some((mode) => !mode.targetKind)
}

const CARD_TYPE_REQUIREMENTS: Record<string, RegExp> = {
  requireCreature: /\bCreature\b/i, requireArtifact: /\bArtifact\b/i, requireEnchantment: /\bEnchantment\b/i,
  requireLand: /\bLand\b/i, requirePlaneswalker: /\bPlaneswalker\b/i, requireInstant: /\bInstant\b/i,
  requireSorcery: /\bSorcery\b/i,
}

// Whether a card is worth offering for a counted target. The server checks the
// full declaration; this only keeps obvious misses out of the list.
export function matchesTargetRequirements(
  card: FilterCard,
  controllerSeatId: number,
  casterSeatId: number | undefined,
  requirements: Record<string, unknown> = {},
  sourceId?: string,
): boolean {
  if (requirements.requireController === true && controllerSeatId !== casterSeatId) return false
  if (requirements.requireOpponentControlled === true && controllerSeatId === casterSeatId) return false
  if (requirements.requireNonlandPermanent === true && /\bLand\b/i.test(card.type_line)) return false
  // "Any target": a creature, planeswalker or battle among the permanents.
  if (requirements.requireAnyDamageTarget === true && !/\b(?:Creature|Planeswalker|Battle)\b/i.test(card.type_line)) return false
  // GT6: "target artifact card with mana value 1 or less".
  const manaValue = Number(card.cmc ?? 0)
  if (typeof requirements.requireManaValueAtMost === 'number' && manaValue > requirements.requireManaValueAtMost) return false
  if (typeof requirements.requireManaValueAtLeast === 'number' && manaValue < requirements.requireManaValueAtLeast) return false
  // A target filter (`where`), as far as the client can tell.
  if (requirements.where && typeof requirements.where === 'object'
    && !matchesCostFilter(card, requirements.where as Record<string, unknown>, { sourceId, casterSeatId })) return false
  return Object.entries(CARD_TYPE_REQUIREMENTS).every(([requirement, type]) =>
    requirements[requirement] !== true || type.test(card.type_line))
}

// The amount to divide in words: "3", "X", "X plus 1", "3 or 6 (by the costs you pay)".
export function divideAmountText(amount: DivideAmount): string {
  if (typeof amount !== 'object') return String(amount)
  return 'x' in amount ? `X plus ${amount.plus}` : `${amount.oneOf.join(' or ')} (by the costs you pay)`
}

// The X these shares announce ("X plus 1 damage divided ...": their total minus 1), or undefined when the amount doesn't depend on X.
export function dividedX(amount: DivideAmount, shares: number[]): number | undefined {
  const total = shares.reduce((sum, share) => sum + share, 0)
  if (amount === 'X') return total
  return typeof amount === 'object' && 'x' in amount ? total - amount.plus : undefined
}

// RV44: the alternative costs permanents offer ("you may cast spells without paying their mana costs", "you may collect evidence 10 rather
// than pay the mana cost") that fit the zone the card is cast from. A spell takes one alternative cost (118.9a): none for a zone that has its own.
type StaticCastOffer = NonNullable<RulesSpellSummary['staticCastOffers']>[number]
const ZONES_WITH_AN_ALTERNATIVE_COST = new Set(['graveyard', 'foretell', 'escape', 'madness', 'harmonize', 'beamMeUp', 'disturb', 'aftermath', 'mayhem',
  'airbend', 'cascade', 'discover', 'effect'])
export function applicableStaticCastOffers(card: { rulesSpell?: Pick<RulesSpellSummary, 'staticCastOffers' | 'selfCastZone'>
  landImpulsePermission?: { free?: boolean } }, sourceZone: string): StaticCastOffer[] {
  if (ZONES_WITH_AN_ALTERNATIVE_COST.has(sourceZone) && card.rulesSpell?.selfCastZone !== sourceZone) return []
  if (sourceZone === 'landImpulse' && card.landImpulsePermission?.free === true) return []
  return (card.rulesSpell?.staticCastOffers ?? []).filter((offer) => !offer.fromZones || offer.fromZones.includes(sourceZone))
}
// RV47: the additional costs of the permanent's permission the server casts the card under from this zone.
export function permissionCastCosts(card: { rulesSpell?: Pick<RulesSpellSummary, 'permissionCosts'> }, sourceZone: string): CastCostPart[] {
  return card.rulesSpell?.permissionCosts?.[sourceZone as 'libraryTop'] ?? []
}
export const isFreeStaticCastOffer = (offer: StaticCastOffer): boolean => !offer.manaCost && !offer.energy && !offer.costs?.length
export function staticCastOfferLabel(offer: StaticCastOffer, formatMana: (cost: NonNullable<StaticCastOffer['manaCost']>) => string): string {
  const parts = [...(offer.manaCost ? [`pay ${formatMana(offer.manaCost)}`] : []), ...(offer.energy ? [`pay ${offer.energy} energy`] : []),
    ...(offer.costs ?? []).map((part) => part.label)]
  return `${offer.sourceName}: ${parts.length > 0 ? `instead, ${parts.join(' and ')}` : 'cast without paying the mana cost'}`
}

// Whether the part is paid with objects the player picks.
export function costPartNeedsChoice(part: CastCostPart): boolean {
  return part.zone !== undefined && part.random !== true
}

// Whether a card may pay a cost part, as far as the client can tell from its
// type line and colors: card types, creature types, supertypes and colors, and
// "any of" and "not" over those. The server checks the full filter.
type FilterCard = { id?: string; type_line: string; colors?: string[]; cmc?: number; isToken?: boolean;
  keywords?: string[]; ownerSeatId?: number }
// `sourceId` and `casterSeatId` answer "another" and "you own"; without them
// those parts are not checked.
export function matchesCostFilter(card: FilterCard, filter?: Record<string, unknown>,
  context: { sourceId?: string; casterSeatId?: number; attachedToCardId?: string } = {}): boolean {
  if (!filter) return true
  if (filter.equippedBySource === true && context.attachedToCardId !== undefined && card.id !== context.attachedToCardId) return false
  if (Array.isArray(filter.anyOf) && !filter.anyOf.some((entry) => matchesCostFilter(card, entry as Record<string, unknown>, context))) {
    return false
  }
  const [types, subtypes = ''] = card.type_line.split(/\s+[—-]\s+/, 2)
  const words = (text: string) => text.split(/\s+/).filter(Boolean)
  if (Array.isArray(filter.types) && !filter.types.every((type) => words(types).includes(String(type)))) return false
  if (Array.isArray(filter.supertypes) && !filter.supertypes.every((type) => words(types).includes(String(type)))) return false
  for (const key of ['creatureType', 'subtype']) {
    // RV45: a changeling has every creature type (702.73a).
    if (key === 'creatureType' && (card.keywords ?? []).some((keyword) => /^changeling$/i.test(keyword))) continue
    if (typeof filter[key] === 'string' && !words(subtypes).includes(filter[key] as string)) return false
  }
  if (typeof filter.lacksSubtype === 'string' && words(subtypes).includes(filter.lacksSubtype)) return false
  if (typeof filter.hasColor === 'string' && !(card.colors ?? []).includes(filter.hasColor)) return false
  if (filter.colorless === true && (card.colors ?? []).length > 0) return false
  if (filter.multicolored === true && (card.colors ?? []).length < 2) return false
  if (typeof filter.token === 'boolean' && (card.isToken === true) !== filter.token) return false
  if (typeof filter.hasKeyword === 'string' && !(card.keywords ?? []).some((keyword) =>
    keyword.toLocaleLowerCase('en') === String(filter.hasKeyword).toLocaleLowerCase('en'))) return false
  const manaValue = typeof card.cmc === 'number' ? card.cmc : undefined
  if (typeof filter.manaValueAtMost === 'number' && !(manaValue !== undefined && manaValue <= filter.manaValueAtMost)) return false
  if (typeof filter.manaValueAtLeast === 'number' && !(manaValue !== undefined && manaValue >= filter.manaValueAtLeast)) return false
  if (typeof filter.manaValueIs === 'number' && manaValue !== filter.manaValueIs) return false
  if (filter.another === true && context.sourceId !== undefined && card.id === context.sourceId) return false
  if (filter.owner === 'you' && context.casterSeatId !== undefined && card.ownerSeatId !== undefined
    && card.ownerSeatId !== context.casterSeatId) return false
  if (filter.not && typeof filter.not === 'object' && matchesCostFilter(card, filter.not as Record<string, unknown>, context)) return false
  return true
}

// RV45: whether the permanent is tapped or untapped as the part needs ("Tap an untapped ...", "Untap two tapped ...").
export function costRotationFits(part: CastCostPart, card: { rotation?: number }): boolean {
  const tapped = (card.rotation ?? 0) !== 0
  return part.kind === 'untapTapped' ? tapped : part.kind !== 'tapUntapped' && part.kind !== 'waterbend' || !tapped
}

// The cards of the part's zone the cast dialog offers to pay it (never the spell itself).
export function castCostCandidates<T extends FilterCard & { id: string }>(part: CastCostPart, zoneCards: T[], spellCardId: string): T[] {
  return zoneCards.filter((card) => card.id !== spellCardId && costRotationFits(part, card as { rotation?: number })
    && matchesCostFilter(card, part.filter))
}

// The payments for the cost parts, in part order: the checked card ids of each
// part that needs a choice (empty for the others).
// "Have an opponent gain 3 life" carries the chosen opponent's seat.
export function costPayments(parts: CastCostPart[], checked: (partIndex: number) => string[],
  chosenSeat: (partIndex: number) => string | undefined = () => undefined): { cardIds: string[]; seatId?: number }[] {
  return parts.map((part, index) => {
    const seatId = part.kind === 'opponentGainsLife' ? Number(chosenSeat(index) || NaN) : NaN
    return { cardIds: costPartNeedsChoice(part) ? checked(index) : [], ...(Number.isSafeInteger(seatId) ? { seatId } : {}) }
  })
}
