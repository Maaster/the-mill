import type { CastCostPart, DivideAmount, RulesSpellSummary } from '../models.ts'
import type { ChooseManyStep } from '../ui/prompt-dialog.ts'

// Choices the cast and activation dialogs make from spell/ability summaries
// before asking the server: split-card halves, mode counts, untargeted modes,
// target requirements, divided amounts, and shared cost-part candidates.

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
  requireLand: /\bLand\b/i, requirePlaneswalker: /\bPlaneswalker\b/i, requireBattle: /\bBattle\b/i,
  requireInstant: /\bInstant\b/i, requireSorcery: /\bSorcery\b/i,
  requireInstantOrSorcery: /\b(?:Instant|Sorcery)\b/i,
  requireArtifactOrCreature: /\b(?:Artifact|Creature)\b/i,
  requireCreatureOrArtifact: /\b(?:Artifact|Creature)\b/i,
  requireArtifactOrEnchantment: /\b(?:Artifact|Enchantment)\b/i,
  requireCreatureOrEnchantment: /\b(?:Creature|Enchantment)\b/i,
  requireCreatureOrPlaneswalker: /\b(?:Creature|Planeswalker)\b/i,
  requireArtifactOrLand: /\b(?:Artifact|Land)\b/i,
  requireCreatureOrVehicle: /\b(?:Creature|Vehicle)\b/i,
  requireMountOrVehicle: /\b(?:Mount|Vehicle)\b/i,
  requireVehicle: /\bVehicle\b/i,
}

const NONCREATURE_SUBTYPES_LOWER = new Set([
  // Artifact subtypes (CR 205.3g)
  'attraction', 'blood', 'bobblehead', 'clue', 'contraption', 'equipment', 'food', 'fortification', 'gold',
  'incubator', 'infinity', 'junk', 'lander', 'map', 'mutagen', 'powerstone', 'spacecraft', 'stone', 'treasure',
  'vehicle', 'communicator', 'key', 'vibranium', 'luxior', 'heartwood',
  // Enchantment subtypes (CR 205.3h)
  'aura', 'background', 'cartouche', 'case', 'class', 'curse', 'plan', 'quest', 'realm', 'role', 'room', 'rune',
  'saga', 'shard', 'shrine',
  // Land subtypes (CR 205.3i)
  'barnyard', 'cave', 'cloud', 'desert', 'forest', 'gate', 'island', 'lair', 'locus', 'mine', 'mountain',
  'omenpath', 'planet', 'plains', 'power-plant', 'sphere', 'swamp', 'tower', 'town', "ulamog's", "urza's",
  // Battle subtypes (CR 205.3q) & Spell subtypes (CR 205.3k)
  'siege', 'control', 'point', 'adventure', 'arcane', 'chorus', 'fire', 'lesson', 'omen', 'trap', 'vengeance',
  // Planeswalker subtypes (CR 205.3j)
  'abian', 'ajani', 'aminatou', 'angrath', 'arlinn', 'arzakon', 'ashiok', 'b.o.b.', 'bahamut', 'basri', 'bolas',
  'calix', 'chandra', 'comet', 'dack', 'dakkon', 'daretti', 'davriel', 'deb', 'dellian', 'dihada', 'domri',
  'dovin', 'duck', 'dungeon', 'dyfed', 'ellywick', 'elminster', 'elspeth', 'ersta', 'estrid', 'feroz',
  'freyalise', 'garruk', 'gideon', 'greensleeves', 'grist', 'guff', 'huatli', 'inzerva', 'jace', 'jared',
  'jaya', 'jeska', 'kaito', 'karn', 'kasmina', 'kaya', 'kiora', 'koth', 'liliana', 'lolth', 'lukka', 'master',
  'minsc', 'monopoly', 'mordenkainen', 'nahiri', 'narset', 'niko', 'nissa', 'nixilis', 'oko', 'quintorius',
  'ral', 'rowan', 'saheeli', 'samut', 'sarkhan', 'serra', 'sifa', 'sivitri', 'sorin', 'svega', 'szat', 'tamiyo',
  'tasha', 'teferi', 'teyo', 'tezzeret', 'thomil', 'tibalt', 'tyvar', 'ugin', 'urza', 'venser', 'vivien',
  'vraska', 'vronos', 'wanderer', 'will', 'windgrace', 'worzel', 'wrenn', 'xenagos', 'yanggu', 'yanling',
  'you', 'zariel',
])

function cardMatchesSubtype(
  card: FilterCard,
  typesSection: string,
  subtypesSection: string,
  requiredSubtype: string,
  creatureTypeOnly = false,
): boolean {
  const target = requiredSubtype.trim().toLocaleLowerCase('en')
  if (!target) return false
  const hasChangeling = (card.keywords ?? []).some((kw) => /^changeling$/i.test(kw))
  const canHaveCreatureTypes = /\b(?:Creature|Kindred|Tribal)\b/i.test(typesSection)
  const isCreatureSubtype = creatureTypeOnly || !NONCREATURE_SUBTYPES_LOWER.has(target)
  if (hasChangeling && isCreatureSubtype && (creatureTypeOnly || canHaveCreatureTypes)) {
    return true
  }
  const subtypeTokens = subtypesSection.split(/\s+/).filter(Boolean).map((w) => w.toLocaleLowerCase('en'))
  if (subtypeTokens.includes(target)) return true
  const targetParts = target.split(/\s+/).filter(Boolean)
  if (targetParts.length > 1) {
    return subtypeTokens.some((_, idx) =>
      targetParts.every((part, offset) => subtypeTokens[idx + offset] === part))
  }
  return false
}
export function matchesTargetRequirements(
  card: FilterCard,
  controllerSeatId: number,
  casterSeatId: number | undefined,
  requirements: Record<string, unknown> = {},
  sourceId?: string,
): boolean {
  if (requirements.requireController === true && controllerSeatId !== casterSeatId) return false
  if ((requirements.requireOpponentControlled === true || requirements.requireOpponent === true) && controllerSeatId === casterSeatId) return false
  if ((requirements.requireAnother === true || requirements.excludeSourceCard === true)
    && sourceId !== undefined && card.id === sourceId) return false
  if (typeof requirements.excludeCardId === 'string' && card.id === requirements.excludeCardId) return false
  const [types = '', subtypes = ''] = card.type_line.split(/\s+[—-]\s+/, 2)
  if (requirements.requireNonlandPermanent === true && /\bLand\b/i.test(types)) return false
  if (requirements.requireNoncreature === true && /\bCreature\b/i.test(types)) return false
  if (requirements.requireLegendary === true && !/\bLegendary\b/i.test(types)) return false
  if (requirements.requireNonlegendary === true && /\bLegendary\b/i.test(types)) return false
  if (requirements.requireBasic === true && !/\bBasic\b/i.test(types)) return false
  if (requirements.requireNonbasic === true && /\bBasic\b/i.test(types)) return false
  if (requirements.requireSnow === true && !/\bSnow\b/i.test(types)) return false
  if (requirements.requireNonSnow === true && /\bSnow\b/i.test(types)) return false
  if (requirements.requireToken === true && card.isToken !== true) return false
  if (requirements.requireNontoken === true && card.isToken === true) return false
  if (requirements.requireCommander === true && card.isCommander !== true) return false
  if (requirements.requireTapped === true && (card.rotation ?? 0) === 0) return false
  if (requirements.requireUntapped === true && (card.rotation ?? 0) !== 0) return false
  if (typeof requirements.requireSubtype === 'string'
    && !cardMatchesSubtype(card, types, subtypes, requirements.requireSubtype)) return false
  if (typeof requirements.requireNotSubtype === 'string'
    && cardMatchesSubtype(card, types, subtypes, requirements.requireNotSubtype)) return false
  // "Any target": a creature, planeswalker or battle among the permanents.
  if (requirements.requireAnyDamageTarget === true && !/\b(?:Creature|Planeswalker|Battle)\b/i.test(card.type_line)) return false
  // GT6: "target artifact card with mana value 1 or less".
  const manaValue = Number(card.cmc ?? 0)
  if (typeof requirements.requireManaValue === 'number' && manaValue !== requirements.requireManaValue) return false
  if (typeof requirements.requireManaValueAtMost === 'number' && manaValue > requirements.requireManaValueAtMost) return false
  if (typeof requirements.requireManaValueAtLeast === 'number' && manaValue < requirements.requireManaValueAtLeast) return false
  const power = typeof card.derivedPower === 'number' ? card.derivedPower : (card.power !== undefined ? Number(card.power) : NaN)
  const toughness = typeof card.derivedToughness === 'number' ? card.derivedToughness : (card.toughness !== undefined ? Number(card.toughness) : NaN)
  if (typeof requirements.requirePowerAtMost === 'number' && (!Number.isFinite(power) || power > requirements.requirePowerAtMost)) return false
  if (typeof requirements.requirePowerAtLeast === 'number' && (!Number.isFinite(power) || power < requirements.requirePowerAtLeast)) return false
  if (typeof requirements.requireToughnessAtMost === 'number' && (!Number.isFinite(toughness) || toughness > requirements.requireToughnessAtMost)) return false
  if (typeof requirements.requireToughnessAtLeast === 'number' && (!Number.isFinite(toughness) || toughness < requirements.requireToughnessAtLeast)) return false
  // A target filter (`where`), as far as the client can tell.
  if (requirements.where && typeof requirements.where === 'object'
    && !matchesCostFilter(card, requirements.where as Record<string, unknown>, { sourceId, casterSeatId, controllerSeatId })) return false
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
type FilterCard = {
  id?: string
  type_line: string
  colors?: string[]
  cmc?: number
  isToken?: boolean
  isCommander?: boolean
  rotation?: number
  power?: string
  toughness?: string
  derivedPower?: number
  derivedToughness?: number
  keywords?: string[]
  ownerSeatId?: number
}
// `sourceId` and `casterSeatId` answer "another" and "you own"; without them
// those parts are not checked.
export function matchesCostFilter(card: FilterCard, filter?: Record<string, unknown>,
  context: { sourceId?: string; casterSeatId?: number; attachedToCardId?: string; controllerSeatId?: number } = {}): boolean {
  if (!filter) return true
  if (filter.equippedBySource === true && context.attachedToCardId !== undefined && card.id !== context.attachedToCardId) return false
  if (Array.isArray(filter.allOf) && !filter.allOf.every((entry) => matchesCostFilter(card, entry as Record<string, unknown>, context))) {
    return false
  }
  if (Array.isArray(filter.anyOf) && !filter.anyOf.some((entry) => matchesCostFilter(card, entry as Record<string, unknown>, context))) {
    return false
  }
  if (filter.controller === 'you' && context.casterSeatId !== undefined && context.controllerSeatId !== undefined
    && context.controllerSeatId !== context.casterSeatId) return false
  if ((filter.controller === 'opponent' || filter.controller === 'opponents')
    && context.casterSeatId !== undefined && context.controllerSeatId !== undefined
    && context.controllerSeatId === context.casterSeatId) return false
  const [types, subtypes = ''] = card.type_line.split(/\s+[—-]\s+/, 2)
  const words = (text: string) => text.split(/\s+/).filter(Boolean)
  const typeWords = words(types).map((w) => w.toLocaleLowerCase('en'))
  if (Array.isArray(filter.types) && !filter.types.every((type) => typeWords.includes(String(type).toLocaleLowerCase('en')))) return false
  if (Array.isArray(filter.anyTypes) && filter.anyTypes.length > 0
    && !filter.anyTypes.some((type) => typeWords.includes(String(type).toLocaleLowerCase('en')))) return false
  if (Array.isArray(filter.supertypes) && !filter.supertypes.every((type) => typeWords.includes(String(type).toLocaleLowerCase('en')))) return false
  if (filter.nonland === true && typeWords.includes('land')) return false
  if (filter.noncreature === true && typeWords.includes('creature')) return false
  if (filter.legendary === true && !typeWords.includes('legendary')) return false
  if (filter.nonlegendary === true && typeWords.includes('legendary')) return false
  if (typeof filter.typeLineHas === 'string' && !new RegExp(`\\b${filter.typeLineHas}\\b`, 'i').test(card.type_line)) return false
  if (filter.tapped === true && (card.rotation ?? 0) === 0) return false
  if (filter.untapped === true && (card.rotation ?? 0) !== 0) return false
  for (const key of ['creatureType', 'subtype'] as const) {
    // RV45: a changeling has every creature type (702.73a).
    if (typeof filter[key] === 'string'
      && !cardMatchesSubtype(card, types, subtypes, String(filter[key]), key === 'creatureType')) return false
  }
  if (Array.isArray(filter.anySubtypes) && filter.anySubtypes.length > 0) {
    if (!filter.anySubtypes.some((st) => cardMatchesSubtype(card, types, subtypes, String(st)))) {
      return false
    }
  }
  if (typeof filter.lacksSubtype === 'string'
    && cardMatchesSubtype(card, types, subtypes, filter.lacksSubtype)) return false
  if (typeof filter.hasColor === 'string') {
    const colorMap: Record<string, string> = {
      white: 'w', blue: 'u', black: 'b', red: 'r', green: 'g',
      w: 'w', u: 'u', b: 'b', r: 'r', g: 'g',
    }
    const targetColor = colorMap[filter.hasColor.trim().toLocaleLowerCase('en')] ?? filter.hasColor.toLocaleLowerCase('en')
    const hasMatch = (card.colors ?? []).some((entry) => {
      const normalized = colorMap[String(entry ?? '').trim().toLocaleLowerCase('en')] ?? String(entry ?? '').toLocaleLowerCase('en')
      return normalized === targetColor
    })
    if (!hasMatch) return false
  }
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
export function castCostCandidates<T extends FilterCard & { id: string }>(
  part: CastCostPart,
  zoneCards: T[],
  spellCardId: string,
  casterSeatId?: number,
): T[] {
  return zoneCards.filter((card) => card.id !== spellCardId && costRotationFits(part, card as { rotation?: number })
    && matchesCostFilter(card, part.filter, { sourceId: spellCardId, casterSeatId }))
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

// --- Shared activation & cast cost-part candidate helpers ---

export type CostCandidate = {
  id: string
  name: string
  type_line: string
  colors?: string[]
  rotation?: number
  isToken?: boolean
  keywords?: string[]
  ownerSeatId?: number
  exiledWithCardId?: string
  isSuspended?: boolean
}

type CostZoneSeat = {
  id: number
  isEliminated?: boolean
  battlefieldCards?: readonly CostCandidate[]
  handCards?: readonly CostCandidate[]
  graveyardCards?: readonly CostCandidate[]
  exileCards?: readonly CostCandidate[]
}

// Cards in the zone(s) a cost part draws from (shared by spell-cast and activation dialogs).
export function costPartZoneCards(
  part: CastCostPart,
  seat: CostZoneSeat | undefined,
  tableSeats: readonly CostZoneSeat[],
  sourceCardId?: string,
): CostCandidate[] {
  if (!seat) return []
  if (part.zone === 'opponentExile') {
    return tableSeats.flatMap((holder) => (holder.exileCards ?? []).filter((card) => {
      const ownerSeatId = typeof card.ownerSeatId === 'number' ? card.ownerSeatId : holder.id
      const ownerSeat = tableSeats.find((candidate) => candidate.id === ownerSeatId)
      return card.id !== sourceCardId && ownerSeatId !== seat.id && Boolean(ownerSeat && !ownerSeat.isEliminated)
    }))
  }
  if (part.zone === 'linkedExile') {
    return tableSeats.flatMap((holder) => (holder.exileCards ?? []).filter((card) =>
      sourceCardId !== undefined && card.exiledWithCardId === sourceCardId))
  }
  if (part.zone === 'graveyard' && part.anyGraveyard === true) {
    return tableSeats.filter((holder) => !holder.isEliminated)
      .flatMap((holder) => (holder.graveyardCards ?? []).filter((card) => card.id !== sourceCardId))
  }
  if (part.zone === 'battlefield' && part.includeSuspendedExile === true) {
    const suspended = tableSeats.flatMap((holder) => (holder.exileCards ?? []).filter((card) => {
      const ownerSeatId = typeof card.ownerSeatId === 'number' ? card.ownerSeatId : holder.id
      return ownerSeatId === seat.id && card.isSuspended === true
    }))
    return [...(seat.battlefieldCards ?? []), ...suspended]
  }
  if (part.zone === 'battlefieldOrHand') return [...(seat.battlefieldCards ?? []), ...(seat.handCards ?? [])]
  if (part.zone === 'battlefield') return [...(seat.battlefieldCards ?? [])]
  if (part.zone === 'hand') return [...(seat.handCards ?? [])]
  return [...(seat.graveyardCards ?? [])]
}

// The ability's costs that already take its source, as far as the activation
// prompts need them.
export type ActivationSource = {
  id: string
  zone: 'battlefield' | 'hand' | 'graveyard'
  tapCost?: boolean
  // RV45: {Q} untaps it.
  untapCost?: boolean
  // The permanent an Aura or Equipment is attached to ("Tap enchanted creature").
  attachedToCardId?: string
  leavesByOtherCost?: boolean
}

function sourceMayPay(part: CastCostPart, source: ActivationSource): boolean {
  return part.zone === source.zone && source.leavesByOtherCost !== true
    && !(['tapUntapped', 'waterbend'].includes(part.kind) && source.tapCost === true)
    && !(part.kind === 'untapTapped' && source.untapCost === true)
}

function anotherRequired(filter?: Record<string, unknown>): boolean {
  if (!filter) return false
  if (Array.isArray(filter.anyOf)) return filter.anyOf.every((entry) => anotherRequired(entry as Record<string, unknown>))
  return filter.another === true
}

function tokenRequired(filter?: Record<string, unknown>): boolean {
  return filter?.token === true
}

// The cards in the part's zone that may pay it, leaving out those already
// chosen for another cost.
export function activationCostCandidates(
  part: CastCostPart,
  zoneCards: CostCandidate[],
  source: ActivationSource,
  taken: ReadonlySet<string> = new Set(),
  casterSeatId?: number,
): CostCandidate[] {
  return zoneCards.filter((card) => !taken.has(card.id)
    && (card.id !== source.id || sourceMayPay(part, source) && !anotherRequired(part.filter))
    && costRotationFits(part, card)
    && (!tokenRequired(part.filter) || card.isToken === true)
    && matchesCostFilter(card, part.filter, {
      sourceId: source.id,
      ...(casterSeatId !== undefined ? { casterSeatId } : {}),
      ...(source.attachedToCardId !== undefined ? { attachedToCardId: source.attachedToCardId } : {}),
    }))
}

// The activation dialog step that chooses what pays the part.
export function costPartStep(part: CastCostPart, candidates: CostCandidate[]): ChooseManyStep {
  // RV45: "any number of ..." (the server checks a total or a least number).
  if (part.anyNumber) {
    return {
      kind: 'many',
      eyebrow: 'DECISION',
      question: `${part.label}: choose any number.`,
      options: candidates.map((card) => card.name),
      min: 0,
      max: candidates.length,
    }
  }
  const count = part.count ?? 1
  return {
    kind: 'many',
    eyebrow: 'DECISION',
    question: `${part.label}: choose ${count}.`,
    options: candidates.map((card) => card.name),
    min: count,
    max: count,
  }
}
