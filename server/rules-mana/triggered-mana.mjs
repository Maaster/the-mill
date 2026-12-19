// SN7: triggered mana abilities (605.1b) that add mana as a permanent is
// tapped for mana ("Whenever enchanted land is tapped for mana, its
// controller adds an additional {G}"). They don't use the stack (605.3b): the
// mana is added as the mana ability that tapped the permanent resolves, to
// the tapped permanent's controller. Imported statics give the watched
// permanent `additionalManaWhenTapped` in its derived characteristics.
import { deriveCardCharacteristics, evaluateSourceQuantity, findBattlefieldCard, hasLostAllAbilities } from '../rules-characteristics.mjs'
import { cardHasRule, getCardRuleDefinition } from '../card-rules.mjs'
import { temporaryTapManaAdditions } from '../engine/domains/multiface-and-rooms.mjs'
import { countOtherControlledLandsWithSameName } from '../engine/domains/mana-rules.mjs'
import { getChaosMoonModesThisTurn } from '../engine/domains/zone-and-target-rules.mjs'
import { dealDamageForRules } from '../rules-state/rules-damage.mjs'

const BASIC_COLORS = ['white', 'blue', 'black', 'red', 'green']

// PB1A: the player's picks for "each mana a color of your choice" additions, carried by the request that taps the
// permanent (`triggeredManaColors`) and in force only while that request runs. Each `colors` addition takes the next
// picks in order (the client asks for them from `getTriggeredManaColorChoices`); without valid picks the first listed
// color is added.
export function withTriggeredManaChoice(turnState, colors, run) {
  turnState.triggeredManaColorChoice = Array.isArray(colors) ? { colors, next: 0 } : undefined
  try { return run() } finally { delete turnState.triggeredManaColorChoice }
}

function additionColors(seats, turnState, addition, amount, produced = []) {
  // A2D: "one mana of any type that land produced": a type the tapped permanent's mana ability produced.
  if (addition.sameAsProduced) {
    const types = [...new Set(produced.filter((color) => BASIC_COLORS.includes(color) || color === 'colorless'))]
    // RV43: several types: the player's pick (the first without a valid one).
    const choice = types.length > 1 ? turnState.triggeredManaColorChoice : undefined
    const picked = choice ? choice.colors.slice(choice.next, choice.next + amount) : []
    if (choice) choice.next += amount
    if (picked.length === amount && amount > 0 && picked.every((color) => types.includes(color))) return [...picked]
    const type = types[0]
    return type ? Array.from({ length: amount }, () => type) : []
  }
  if (addition.colors) {
    const choice = turnState.triggeredManaColorChoice
    const picked = choice ? choice.colors.slice(choice.next, choice.next + amount) : []
    if (choice) choice.next += amount
    return picked.length === amount && picked.every((color) => addition.colors.includes(color))
      ? [...picked] : Array.from({ length: amount }, () => addition.colors[0])
  }
  if (addition.chosenColor) {
    const source = seats.flatMap((seat) => seat.battlefieldCards ?? []).find((card) => card.id === addition.sourceCardId)
    const color = BASIC_COLORS.includes(source?.chosenManaColor) ? source.chosenManaColor : undefined
    return color ? Array.from({ length: amount }, () => color) : []
  }
  return Array.from({ length: amount }, () => addition.color)
}

function additionAmount(seats, turnState, addition, seatId) {
  return Number.isSafeInteger(addition.amount) ? addition.amount
    : evaluateSourceQuantity(addition.amount, seats, turnState, seatId, addition.sourceCardId)
}

// RV43S: mana produced by a snow permanent pays {S} (107.4h), a permanent made snow by an effect included.
export function isSnowSource(seats, turnState, card) {
  return Boolean(card) && /\bSnow\b/i.test(deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState).typeLine
    ?? card.type_line ?? '')
}
export function noteSnowMana(seat, color, amount) {
  seat.snowManaCounters ??= { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  seat.snowManaCounters[color] = Math.min(seat.manaCounters[color] ?? 0, (seat.snowManaCounters[color] ?? 0) + amount)
}

// The color choices tapping `card` for mana would ask for, in order: `[{ colors, amount }]` (empty when none). Sent to
// the client with the card, which prompts for them and returns the picks as `triggeredManaColors`.
// `manaOptions`: the permanent's mana abilities ({ colors }), for "any type that land produced" of a land that makes several at once.
export function getTriggeredManaColorChoices(card, seats, turnState, manaOptions = []) {
  const seatId = seats.find((seat) => (seat.battlefieldCards ?? []).some((entry) => entry.id === card.id))?.id
  if (!seatId) return []
  const additions = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState).additionalManaWhenTapped ?? []
  const several = [...new Set(manaOptions.map((option) => [...new Set(option?.colors ?? [])]).filter((types) => types.length > 1).flat())]
  return additions.filter((addition) => addition.colors || addition.sameAsProduced && several.length > 1)
    .map((addition) => ({ colors: [...addition.colors ?? several], amount: additionAmount(seats, turnState, addition, seatId) }))
    .filter((choice) => Number.isSafeInteger(choice.amount) && choice.amount > 0)
}

// RV46S: what would add mana as `card` is tapped for mana, taken before the costs are paid: a permanent sacrificed for its own mana
// (Crystal Vein, a Treasure) was tapped for mana too, and is looked at as it last existed on the battlefield (603.10a).
export function additionsWhenTapped(seats, turnState, card) {
  const permanentAdditions = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState).additionalManaWhenTapped ?? []
  const holder = seats.find((seat) => (seat.battlefieldCards ?? []).some((entry) => entry.id === card.id))
  const temporaryAdditions = holder ? temporaryTapManaAdditions(seats, turnState, card, holder) : []
  // P6.3F (Sasaya's Essence): "Whenever a land you control is tapped for mana, add an additional one mana of any type that land produced for each other land you control with the same name as it."
  const sasayaAdditions = []
  if (holder && /\bLand\b/i.test(String(deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState).typeLine ?? card.type_line ?? ''))) {
    for (const perm of holder.battlefieldCards ?? []) {
      if (hasLostAllAbilities(perm, seats, turnState)) continue
      if (cardHasRule(perm, 'sasayaSameNameLandMana', seats, turnState) === true) {
        const sameNameCount = countOtherControlledLandsWithSameName(holder, card, seats, turnState, deriveCardCharacteristics)
        if (sameNameCount > 0) {
          sasayaAdditions.push({ sameAsProduced: true, amount: sameNameCount, sourceCardId: perm.id })
        }
      }
    }
  }
  // P6.4E: Snowfall (Island tapped for mana -> +{U}, or +{U}{U} if snow, restricted to cumulative upkeep)
  // and Chaos Moon odd mode (Mountain tapped for mana -> +{R}).
  const p64eAdditions = []
  if (holder) {
    const tappedTypeLine = String(deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState).typeLine ?? card.type_line ?? '')
    if (/\bIsland\b/i.test(tappedTypeLine)) {
      const snowIsland = /\bSnow\b/i.test(tappedTypeLine)
      for (const s of seats) {
        if (s.isEliminated) continue
        for (const perm of s.battlefieldCards ?? []) {
          if (hasLostAllAbilities(perm, seats, turnState)) continue
          if (cardHasRule(perm, 'snowfallIslandManaBonus', seats, turnState) === true) {
            p64eAdditions.push({
              color: 'blue',
              amount: snowIsland ? 2 : 1,
              spellRestriction: 'cumulative-upkeep',
              sourceCardId: perm.id,
            })
          }
        }
      }
    }
    if (/\bMountain\b/i.test(tappedTypeLine)) {
      const oddCount = getChaosMoonModesThisTurn(turnState).filter((m) => m === 'odd').length
      if (oddCount > 0) {
        p64eAdditions.push({ color: 'red', amount: oddCount })
      }
    }
  }
  return [...permanentAdditions, ...temporaryAdditions, ...sasayaAdditions, ...p64eAdditions]
}

// The same for an activated mana ability with {T} in its cost, kept on its stack object while it resolves.
export function noteTapAdditions(seats, turnState, stackObject, card) {
  if (stackObject?.manaAbility !== true || stackObject.tappedForMana !== true) return
  const additions = additionsWhenTapped(seats, turnState, card)
  if (additions.length > 0) Object.defineProperty(stackObject, 'tapAdditions', { value: additions, enumerable: false, configurable: true })
}

// Add the triggered mana for `card`, controlled by `seat`, just tapped for
// mana. Returns the mana-produced events. `noted`: its additions from before the costs, for a permanent that is gone.
// When `options.deferredDamages` is an array, tapper damage (Overabundance, Barbflare Gremlin, etc.) is pushed onto it
// instead of dealt synchronously so the caller can run it resumably with CR 616.1 replacement choices.
export function addTriggeredManaWhenTapped(seats, turnState, card, seat, produced = [], noted = [], options = {}) {
  const additions = card && findBattlefieldCard(seats, card.id) ? additionsWhenTapped(seats, turnState, card) : noted
  const events = []
  for (const addition of additions) {
    const amount = additionAmount(seats, turnState, addition, seat.id)
    const colors = amount > 0 ? additionColors(seats, turnState, addition, amount, produced) : []
    if (colors.length === 0) continue
    seat.manaCounters ??= { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    const snow = isSnowSource(seats, turnState, findBattlefieldCard(seats, addition.sourceCardId)?.card)
    for (const color of colors) {
      if (addition.spellRestriction) {
        seat.restrictedManaCounters ??= {}
        seat.restrictedManaCounters[addition.spellRestriction] ??= { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
        seat.restrictedManaCounters[addition.spellRestriction][color] = (seat.restrictedManaCounters[addition.spellRestriction][color] ?? 0) + 1
      } else {
        seat.manaCounters[color] = (seat.manaCounters[color] ?? 0) + 1
      }
      if (snow) noteSnowMana(seat, color, 1)
    }
    events.push({ type: 'mana-produced', sourceCardId: addition.sourceCardId, seatId: seat.id,
      manaColors: colors, triggeredManaAbility: true })
    // B29: "... and this enchantment deals 1 damage to the player" (the source deals it as the mana ability resolves).
    if (Number.isSafeInteger(addition.damageToTapper) && addition.damageToTapper > 0) {
      const source = findBattlefieldCard(seats, addition.sourceCardId)
      if (source) {
        if (Array.isArray(options?.deferredDamages)) {
          options.deferredDamages.push({
            sourceCardId: source.card.id,
            sourceControllerSeatId: source.seat.id,
            cardSnapshot: structuredClone(source.card),
            targetSeatId: seat.id,
            amount: addition.damageToTapper,
          })
        } else {
          dealDamageForRules(seats, turnState, { sourceCardId: source.card.id, controllerSeatId: source.seat.id, cardSnapshot: source.card },
            { sourceCardId: source.card.id, targetSeatId: seat.id }, events, () => addition.damageToTapper)
        }
      }
    }
  }
  return events
}
