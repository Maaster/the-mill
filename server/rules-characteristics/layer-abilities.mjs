import { noteKeywordInstance } from '../engine/keyword-counters.mjs'
import { hasPerSeatShroudBypass } from '../engine/domains/combat-statics.mjs'
import { isAuraEffectIgnoredThisTurn } from '../engine/domains/layers-and-text.mjs'
import { matchesStructuredProtection, resolveProtectionSpec } from '../engine/protection-helpers.mjs'
import { KEYWORD_COUNTER_TYPES, getCounterAmount, getCounterProperty } from '../rules-state/rules-counters.mjs'
import {
  NUMERIC_KEYWORDS,
  allowAdditionalBlock,
  findBattlefieldCard,
  hasCreatureSubtype,
  isCreature,
  state,
} from './shared.mjs'

// ZC23: the catalog lists "Hexproof" beside "Hexproof from" for every
// "hexproof from <quality>" card; such a card has only the narrower ability
// (702.11d), read from its hexproof-from qualities (rules-targeting.mjs).
const PLAIN_HEXPROOF = /(?:^|\n|, |; )hexproof(?! from)\b/i
export function withoutCatalogHexproofOfHexproofFrom(keywords, oracleText) {
  const lower = keywords.map((keyword) => typeof keyword === 'string' ? keyword.toLocaleLowerCase('en') : keyword)
  if (!lower.includes('hexproof from') || !lower.includes('hexproof') || PLAIN_HEXPROOF.test(oracleText ?? '')) return keywords
  return keywords.filter((keyword) => typeof keyword !== 'string' || keyword.toLocaleLowerCase('en') !== 'hexproof')
}

// RW5: the catalog lists every "protection from <quality>" of a creature's text as its keyword, those it only gives to others
// or gains too (Mystic Familiar, Hunted Horror); it has the ones of its keyword lines (702.16).
export function withOwnProtections(keywords, oracleText, typeLine) {
  if (!/\bCreature\b/.test(typeLine ?? '') || !/protection from /i.test(oracleText ?? '')
    || !keywords.some((keyword) => typeof keyword === 'string' && /^protection from /i.test(keyword))) return keywords
  const lines = String(oracleText).replace(/\([^)]*\)/g, '').replace(/"[^"]*"/g, '').split('\n')
    .map((line) => line.trim().replace(/^[^—]{1,40} — /, '').toLocaleLowerCase('en'))
    .filter((line) => !line.endsWith('.'))
  return keywords.map((keyword) => typeof keyword === 'string' && /^protection from /i.test(keyword) ? keyword.split(';', 1)[0].trim() : keyword)
    .filter((keyword) => typeof keyword !== 'string' || !/^protection from /i.test(keyword)
      || lines.some((line) => line.includes(keyword.toLocaleLowerCase('en'))))
}

export function hasKeyword(characteristics, keyword) {
  return characteristics.keywords.some((candidate) =>
    typeof candidate === 'string' && candidate.toLowerCase() === keyword.toLowerCase())
}

export function isValidKeywordValues(values) {
  return values === undefined || (values !== null
    && typeof values === 'object'
    && !Array.isArray(values)
    && Object.entries(values).length <= NUMERIC_KEYWORDS.size
    && Object.entries(values).every(([keyword, value]) =>
      NUMERIC_KEYWORDS.has(keyword) && Number.isSafeInteger(value) && value >= 0 && value <= 999))
}

export function isValidKeywordCosts(costs) {
  return costs === undefined || (costs !== null
    && typeof costs === 'object'
    && !Array.isArray(costs)
    && Object.keys(costs).every((keyword) =>
      [
        'Echo',
        'Unearth',
        'Regenerate',
        'Cumulative upkeep',
        'Embalm',
        'Eternalize',
        'Offspring',
        'Prototype',
        'Disguise',
        'Exhaust',
        'Cycling',
        'Transmute',
        'Affinitycycling',
        'Landcycling',
        'Basic landcycling',
        'Plainscycling',
        'Islandcycling',
        'Swampcycling',
        'Mountaincycling',
        'Forestcycling',
        'Wizardcycling',
        'Slivercycling',
        'Halflingcycling',
        'Warp',
        'Level up',
        'Awaken',
        'Megamorph',
        'Morph',
        'Squad',
        'Bestow',
        'Harmonize',
        'Recover',
        'Aura Swap',
        'Reconfigure',
        'Disturb',
        'More Than Meets the Eye',
        'Craft',
        'Mutate',
        'Splice onto Arcane',
      ].includes(keyword))
    && Object.entries(costs).every(([keyword, cost]) => {
      const validCost = (item) => item !== null
        && typeof item === 'object'
        && !Array.isArray(item)
        && Object.entries(item).every(([color, value]) =>
          (['generic', 'white', 'blue', 'black', 'red', 'green', 'colorless', 'snow'].includes(color)
            || keyword === 'Cumulative upkeep' && color === 'life')
          && Number.isSafeInteger(value) && value >= 0 && value <= 999)
      return ['Exhaust', 'Regenerate'].includes(keyword) && Array.isArray(cost)
        ? cost.length > 0 && cost.length <= 16 && cost.every(validCost)
        : validCost(cost)
    }))
}

const PROTECTION_CREATURE_SUBTYPES = new Map([
  ['angels', 'Angel'], ['archons', 'Archon'], ['assassins', 'Assassin'],
  ['beasts', 'Beast'], ['clerics', 'Cleric'], ['coyotes', 'Coyote'],
  ['demons', 'Demon'], ['dogs', 'Dog'], ['dragons', 'Dragon'], ['elves', 'Elf'],
  ['goblins', 'Goblin'], ['homarids', 'Homarid'], ['humans', 'Human'],
  // ZC26: Shoreline Raider's "protection from Kavu" (the singular).
  ['kavus', 'Kavu'], ['kavu', 'Kavu'], ['robots', 'Robot'], ['spirits', 'Spirit'],
  ['vampires', 'Vampire'], ['werewolves', 'Werewolf'], ['wizards', 'Wizard'],
  ['zombies', 'Zombie'],
])

export function isProtectedFromCard(characteristics, sourceCard, sourceCharacteristics, context = {}) {
  if (!sourceCard) return false
  if (Number.isSafeInteger(characteristics.protectionFromManaValueAtMost)) {
    const manaValue = Number.isSafeInteger(sourceCard.cmc)
      ? sourceCard.cmc
      : Number.isSafeInteger(sourceCard.mana_value) ? sourceCard.mana_value : null
    if (manaValue !== null && manaValue <= characteristics.protectionFromManaValueAtMost) {
      return true
    }
  }
  const helpers = { isCreature, hasCreatureSubtype, matchesObject: state.engineStatics.matchesObject }
  if (Array.isArray(characteristics.protections) && characteristics.protections.length > 0
    && characteristics.protections.some((entry) =>
      matchesStructuredProtection(entry, sourceCard, sourceCharacteristics, context, helpers))) {
    return true
  }
  const protections = characteristics.keywords
    .filter((keyword) => typeof keyword === 'string' && /^protection from /i.test(keyword))
    // "Protection from black and from red" is two qualities (PR1).
    .flatMap((keyword) => keyword.slice('protection from '.length).toLocaleLowerCase('en').split(/,? (?:and )?from /))
  if (protections.length === 0) return false
  const sourceColors = new Set((sourceCharacteristics?.colors ?? sourceCard.colors ?? [])
    .map((color) => color.toLocaleLowerCase('en')))
  const sourceTypeLine = sourceCharacteristics?.typeLine ?? sourceCard.type_line ?? ''
  return protections.some((quality) => {
    if (quality === 'everything') return true
    if (quality === 'creatures') return isCreature(sourceCard, sourceCharacteristics ?? { typeLine: sourceTypeLine })
    if (quality === 'artifacts') return /\bArtifact\b/i.test(sourceTypeLine)
    if (quality === 'enchantments') return /\bEnchantment\b/i.test(sourceTypeLine)
    if (quality === 'planeswalkers') return /\bPlaneswalker\b/i.test(sourceTypeLine)
    if (quality === 'instants') return /\bInstant\b/i.test(sourceTypeLine)
    if (quality === 'lands') return /\bLand\b/i.test(sourceTypeLine)
    // L9: the other card types a "protection from the card type of your choice" can name.
    if (quality === 'sorceries') return /\bSorcery\b/i.test(sourceTypeLine)
    if (quality === 'battles') return /\bBattle\b/i.test(sourceTypeLine)
    if (quality === 'kindred') return /\b(?:Kindred|Tribal)\b/i.test(sourceTypeLine)
    if (quality === 'snow') return /\bSnow\b/i.test(sourceTypeLine)
    // ZC26: "protection from multicolored" / "monocolored" (105.2c, 105.2b:
    // two or more colors, exactly one); "from Arcane" (the spell subtype).
    const colorCount = new Set([...sourceColors].map((color) => ({ white: 'w', blue: 'u', black: 'b', red: 'r', green: 'g' })[color] ?? color)
      .filter((color) => /^[wubrg]$/.test(color))).size
    if (quality === 'multicolored') return colorCount >= 2
    // L9: "protection from colorless" (105.2c: an object with no color).
    if (quality === 'colorless') return colorCount === 0
    if (quality === 'monocolored') return colorCount === 1
    if (quality === 'arcane') return /\bArcane\b/.test(sourceTypeLine)
    // ZC27: "protection from non-Spirit creatures" (Harbinger of Spring).
    if (quality === 'non-spirit creatures') {
      return isCreature(sourceCard, sourceCharacteristics ?? { typeLine: sourceTypeLine })
        && !hasCreatureSubtype(sourceCard, 'Spirit', sourceCharacteristics)
    }
    const protectedSubtype = PROTECTION_CREATURE_SUBTYPES.get(quality)
    if (protectedSubtype) return hasCreatureSubtype(sourceCard, protectedSubtype, sourceCharacteristics)
    const color = {
      white: 'w',
      blue: 'u',
      black: 'b',
      red: 'r',
      green: 'g',
    }[quality]
    if (color !== undefined) return sourceColors.has(color) || sourceColors.has(quality)
    return matchesStructuredProtection(quality, sourceCard, sourceCharacteristics, context, helpers)
  })
}

export function isTargetableCardFrom(
  found,
  controllerSeatId,
  characteristics,
  sourceCard,
  sourceCharacteristics,
  ignoreHexproof = false,
  context = {},
) {
  if (hasKeyword(characteristics, 'Shroud') && !hasPerSeatShroudBypass(context.turnState, found?.card, controllerSeatId)) return false
  if (isProtectedFromCard(characteristics, sourceCard, sourceCharacteristics, {
    ...context,
    sourceSeatId: context.sourceSeatId ?? controllerSeatId,
    targetSeatId: found?.seat?.id,
  })) return false
  return found.seat.id === controllerSeatId || ignoreHexproof
    || !hasKeyword(characteristics, 'Hexproof')
}

const KEYWORD_COUNTER_ENTRIES = [...KEYWORD_COUNTER_TYPES].map(([counterType, keyword]) => [
  counterType,
  keyword,
  getCounterProperty(counterType),
])

// T2-B3 (CR 613.7f): keyword counters apply in Layer 6 at the timestamp they were put on the permanent
// (or its battlefield timestamp if put on as it entered / set directly), so counters placed after "loses all abilities" grant their keyword.
export function buildKeywordCounterEffects(card) {
  const keywordCounterEffects = []
  const hasNestedCounters = Boolean(card.counters && typeof card.counters === 'object')
  for (let i = 0; i < KEYWORD_COUNTER_ENTRIES.length; i += 1) {
    const [counterType, keyword, prop] = KEYWORD_COUNTER_ENTRIES[i]
    const direct = Number.isSafeInteger(card[prop]) ? card[prop] : 0
    const count = hasNestedCounters
      ? (counterType === 'indestructible'
        ? Math.max(direct, getCounterAmount(card, 'indestructible'))
        : (direct > 0 ? direct : getCounterAmount(card, counterType)))
      : direct
    if (count > 0) {
      keywordCounterEffects.push({
        __keywordCounter: true,
        layer: 'ability',
        timestamp: card.keywordCounterTimestamps?.[counterType] ?? card.battlefieldTimestamp ?? 0,
        operation: { type: 'addKeywords', keywords: [keyword] },
      })
    }
  }
  return keywordCounterEffects
}

export function applyAbilityEffect(ctx, effect, operation) {
  const { card, seats, turnState, derived, battlefieldController, keywordsThatCannotBeGained, deriveCardCharacteristics } = ctx
  if (operation.type === 'allowAdditionalBlock' && operation.perAttachedEquipment === true) {
    // A11: one more for each Equipment attached to it (none attached: no additional block).
    const equipmentCount = seats.flatMap((seat) => seat.battlefieldCards ?? [])
      .filter((attachment) => attachment.attachedToCardId === card.id && /\bEquipment\b/i.test(attachment.type_line ?? '')).length
    if (equipmentCount > 0 && isCreature(card, derived)) allowAdditionalBlock(derived, equipmentCount)
    return true
  }
  if (operation.type === 'allowAdditionalBlock' && isCreature(card, derived)) {
    allowAdditionalBlock(derived, operation.count)
    return true
  }
  if (operation.type === 'allowAnyNumberOfBlocks' && isCreature(card, derived)) {
    derived.canBlockAnyNumber = true
    return true
  }
  if (operation.type === 'addKeyword' && typeof operation.keyword === 'string') {
    const lowerKeyword = operation.keyword.toLocaleLowerCase('en')
    if (lowerKeyword === "can't block" && typeof effect.sourceCardId === 'string' && battlefieldController) {
      const srcEntry = findBattlefieldCard(seats, effect.sourceCardId)
      const srcExits = Number.isSafeInteger(srcEntry?.card?.battlefieldExits) ? srcEntry.card.battlefieldExits : 0
      if (srcEntry && isAuraEffectIgnoredThisTurn(turnState, effect.sourceCardId, battlefieldController.id, srcExits)) {
        return true
      }
    }
    if (lowerKeyword === "can't block" && effect.affects !== 'sourcePermanent' && effect.designation !== 'suspected') {
      derived.cantBlockByExternalEffect = true
    }
    if (lowerKeyword === 'must be blocked if able' && effect.affects !== 'sourcePermanent') {
      derived.mustBeBlockedIfAbleByExternalEffect = true
    }
    if (lowerKeyword === 'must be blocked by two or more creatures if able' && effect.affects !== 'sourcePermanent') {
      derived.mustBeBlockedByTwoByExternalEffect = true
    }
    // KC6: each grant of exalted is an instance of its own (702.83b).
    if (operation.keyword.toLocaleLowerCase('en') === 'exalted' && !ctx.blockAllKeywordGains
      && !keywordsThatCannotBeGained.has('exalted')) derived.grantedExaltedCount = (derived.grantedExaltedCount ?? 0) + 1
    if (!ctx.blockAllKeywordGains && !keywordsThatCannotBeGained.has(operation.keyword.toLocaleLowerCase('en'))) {
      noteKeywordInstance(derived, operation.keyword, operation.value)
    }
    if (!ctx.blockAllKeywordGains
      && !keywordsThatCannotBeGained.has(operation.keyword.toLocaleLowerCase('en'))
      && !derived.keywords.includes(operation.keyword)) {
      derived.keywords.push(operation.keyword)
    }
    // A1G: a granted numeric keyword's number (frenzy 1, toxic 1), added to the printed one by getKeywordValue.
    if (!ctx.blockAllKeywordGains && Number.isSafeInteger(operation.value)
      && !keywordsThatCannotBeGained.has(operation.keyword.toLocaleLowerCase('en'))) {
      derived.grantedKeywordValues = { ...(derived.grantedKeywordValues ?? {}),
        [operation.keyword]: (derived.grantedKeywordValues?.[operation.keyword] ?? 0) + operation.value }
    }
    return true
  }
  if (operation.type === 'delveKeywords' && Array.isArray(operation.keywords)) {
    if (!ctx.blockAllKeywordGains && card?.id) {
      const wanted = new Map(operation.keywords.map((k) => [k.toLocaleLowerCase('en'), k]))
      for (const owner of seats ?? []) {
        for (const exiled of owner.exileCards ?? []) {
          if (exiled.delveExiled !== true || exiled.exiledWithCardId !== card.id) continue
          if (exiled.exiledWithLink?.cardId === card.id && exiled.exiledWithLink.exits !== (card.battlefieldExits ?? 0)) continue
          if (!/\bCreature\b/i.test(String(exiled.type_line ?? ''))) continue
          for (const kw of exiled.keywords ?? []) {
            if (typeof kw !== 'string') continue
            const canon = wanted.get(kw.toLocaleLowerCase('en'))
            if (canon && !keywordsThatCannotBeGained.has(canon.toLocaleLowerCase('en')) && !derived.keywords.includes(canon)) {
              derived.keywords.push(canon)
            }
          }
        }
      }
    }
    return true
  }
  if (operation.type === 'requireAttack') {
    derived.mustAttack = true
    return true
  }
  if (operation.type === 'prohibitAttackingController' && Number.isSafeInteger(effect.controllerSeatId)) {
    // SC7: "can't attack you [or planeswalkers you control]".
    derived.attackProhibitedAgainst = [...(derived.attackProhibitedAgainst ?? []),
      { seatId: effect.controllerSeatId, planeswalkers: operation.planeswalkers === true }]
    return true
  }
  if (operation.type === 'addManaWhenTapped' && (Number.isSafeInteger(operation.amount)
    || (operation.amount !== null && typeof operation.amount === 'object'))) {
    // SN7: a triggered mana ability watching this permanent (server/triggered-mana.mjs). PB1A: `colors` (each mana
    // chosen from them), `chosenColor` (the source's choice), and a quantity amount.
    derived.additionalManaWhenTapped = [...(derived.additionalManaWhenTapped ?? []),
      { ...(operation.color ? { color: operation.color } : {}), ...(operation.colors ? { colors: [...operation.colors] } : {}),
        ...(operation.chosenColor === true ? { chosenColor: true } : {}),
        ...(operation.sameAsProduced === true ? { sameAsProduced: true } : {}),
        ...(Number.isSafeInteger(operation.damageToTapper) ? { damageToTapper: operation.damageToTapper } : {}),
        amount: typeof operation.amount === 'object' ? structuredClone(operation.amount) : operation.amount,
        controllerSeatId: effect.controllerSeatId, sourceCardId: effect.sourceCardId }]
    return true
  }
  if (operation.type === 'unblockableWhileDefenderControls' && operation.filter && typeof operation.filter === 'object') {
    // SN6: "can't be blocked as long as defending player controls an artifact" (combat-rules).
    derived.unblockableWhileDefenderControls = [...(derived.unblockableWhileDefenderControls ?? []), operation.filter]
    return true
  }
  if (operation.type === 'unblockableIfDefenderCondition' && operation.condition && typeof operation.condition === 'object') {
    // A4B: "can't be blocked as long as defending player <condition>".
    derived.unblockableIfDefenderConditions = [...(derived.unblockableIfDefenderConditions ?? []), operation.condition]
    return true
  }
  if (['requireMoreThanDefender', 'requireMoreThanAttacker'].includes(operation.type) && operation.filter && typeof operation.filter === 'object') {
    // T4A: "can't attack unless you control more <creatures> than defending player" and "can't block unless you control more <creatures>
    // than attacking player": compared as the attacker or blocker is declared (combat-defender-conditions.mjs, combat-rules.mjs).
    const field = operation.type === 'requireMoreThanDefender' ? 'attackRequiresMoreThanDefender' : 'blockRequiresMoreThanAttacker'
    derived[field] = [...(derived[field] ?? []), { filter: operation.filter, controllerSeatId: effect.controllerSeatId }]
    return true
  }
  if (operation.type === 'prohibitAttackIfDefenderControls' && operation.filter && typeof operation.filter === 'object') {
    // O18: "can't attack if defending player controls <a permanent>" (checked as the attacker is declared, against that defending player).
    derived.attackForbiddenIfDefenderControls = [...(derived.attackForbiddenIfDefenderControls ?? []), operation.filter]
    return true
  }
  if (operation.type === 'requireDefenderControls' && operation.filter && typeof operation.filter === 'object') {
    // SC6: "can't attack unless defending player controls <permanent>".
    derived.attackRequiresDefenderControls = [...(derived.attackRequiresDefenderControls ?? []), operation.filter]
    return true
  }
  if (operation.type === 'requireDefenderCondition' && operation.condition && typeof operation.condition === 'object') {
    // A4B: "can't attack unless defending player <condition>".
    derived.attackRequiresDefenderConditions = [...(derived.attackRequiresDefenderConditions ?? []), operation.condition]
    return true
  }
  if (operation.type === 'requireCombatPayment' && ['attack', 'block'].includes(operation.action)
    && (Number.isSafeInteger(operation.generic) || operation.genericCount || operation.sacrifice)) {
    // MY4: "can't attack [or block] unless its controller pays {N}" (508.1g,
    // 509.1d): each cost, evaluated as the creature is declared.
    const key = operation.action === 'attack' ? 'attackPayments' : 'blockPayments'
    derived[key] = [...(derived[key] ?? []), { ...(Number.isSafeInteger(operation.generic) ? { generic: operation.generic } : {}),
      ...(operation.genericCount ? { genericCount: operation.genericCount } : {}),
      ...(operation.sacrifice ? { sacrifice: operation.sacrifice } : {}),
      ...(operation.attackerFilter ? { attackerFilter: operation.attackerFilter } : {}),
      controllerSeatId: effect.controllerSeatId, sourceCardId: effect.sourceCardId }]
    return true
  }
  if (operation.type === 'prohibitAttack') {
    const srcEntry = typeof effect.sourceCardId === 'string' ? findBattlefieldCard(seats, effect.sourceCardId) : null
    const srcExits = Number.isSafeInteger(srcEntry?.card?.battlefieldExits) ? srcEntry.card.battlefieldExits : 0
    if (srcEntry && battlefieldController && isAuraEffectIgnoredThisTurn(turnState, effect.sourceCardId, battlefieldController.id, srcExits)) {
      // P6.3C: Ignored until end of turn by this player (Lost in Thought / Volrath's Curse).
    } else {
      derived.cantAttack = true
    }
    return true
  }
  if (operation.type === 'prohibitCrew') {
    derived.cantCrew = true
    return true
  }
  if (operation.type === 'prohibitEquip') {
    derived.cantBeEquipped = true
    return true
  }
  if (operation.type === 'prohibitBeamMeUp') {
    derived.cantBeBeamedUp = true
    return true
  }
  if (operation.type === 'prohibitAttackUnlessDefenderControls') {
    // EK2: "can't attack unless defending player controls an Island":
    // checked as the attacker is declared, against that defending player.
    derived.attackRequiresDefenderControls = [...(derived.attackRequiresDefenderControls ?? []), operation.filter]
    return true
  }
  if (operation.type === 'preventUntap') {
    // "Doesn't untap during its controller's untap step".
    derived.doesNotUntap = true
    return true
  }
  if (operation.type === 'cantTurnFaceUp') {
    // D1: "can't be turned face up" (Unable to Scream, Karlov Watchdog).
    derived.cantTurnFaceUp = true
    return true
  }
  if (operation.type === 'cantTransform') {
    // P6.2E: "can't transform" (Bound by Moonsilver, Immerwolf).
    derived.cantTransform = true
    return true
  }
  if (operation.type === 'entersTapped') {
    // "<Permanents> enter tapped" (ET1): read as the permanent enters.
    derived.entersTapped = true
    return true
  }
  if (operation.type === 'entersUntapped') {
    // "<Permanents> enter untapped" (B9): read as the permanent enters.
    derived.entersUntapped = true
    return true
  }
  if (operation.type === 'entersWithCounters') {
    // EW1 / B13: read as the permanent enters (engine/entry-counters.mjs).
    derived.entersWithCounters = [...(derived.entersWithCounters ?? []),
      operation.copySourceKinds === true
        ? { copySourceKinds: true, controllerSeatId: effect.controllerSeatId, sourceCardId: effect.sourceCardId }
        : { counterType: operation.counterType,
          ...(operation.count === undefined ? { amount: operation.amount } : { count: operation.count }),
          ...(operation.ifCastFrom !== undefined ? { ifCastFrom: operation.ifCastFrom } : {}),
          ...(effect.duration === 'whileSourceInGraveyard' ? { sourceZone: 'graveyard' } : {}),
          controllerSeatId: effect.controllerSeatId, sourceCardId: effect.sourceCardId }]
    return true
  }
  if (operation.type === 'requireBlockCondition' && operation.condition && typeof operation.condition === 'object') {
    derived.cantBlockUnlessConditions = [...(derived.cantBlockUnlessConditions ?? []), operation.condition]
    return true
  }
  if (operation.type === 'restrictBlocking') {
    // "Can't block <attackers>" (CB1): checked on the blocker.
    // RW2: `forStaticController`: "you" is the static's controller, not the blocker's.
    if (operation.forStaticController === true) {
      derived.cantBlockControllersOf = [...(derived.cantBlockControllersOf ?? []), effect.controllerSeatId]
    } else derived.cantBlockAttackerFilters = [...(derived.cantBlockAttackerFilters ?? []), operation.attackerFilter]
    return true
  }
  if (operation.type === 'restrictTargeting') {
    // "Can't be the targets of ..." (ST4 / B12): checked by target legality, with
    // the static's controller and source.
    derived.cantBeTargetedBy = [...(derived.cantBeTargetedBy ?? []), {
      ...(operation.sourceFilter ? { sourceFilter: operation.sourceFilter } : {}),
      ...(operation.only ? { only: operation.only } : {}),
      opponentsOnly: operation.opponentsOnly === true,
      controllerSeatId: effect.controllerSeatId, sourceCardId: effect.sourceCardId }]
    return true
  }
  if (operation.type === 'cantBeEnchantedByOtherAuras') {
    derived.cantBeEnchantedByOtherAuras = true
    if (typeof effect.sourceCardId === 'string') {
      derived.cantBeEnchantedByOtherAurasSourceIds = [...new Set([
        ...(derived.cantBeEnchantedByOtherAurasSourceIds ?? []),
        effect.sourceCardId,
      ])]
    }
    return true
  }
  if (operation.type === 'addProtection' && Array.isArray(operation.protections)) {
    const targetSeatId = findBattlefieldCard(seats, card?.id)?.seat?.id
    const resolved = operation.protections
      .map((spec) => resolveProtectionSpec(spec, {
        seats,
        turnState,
        controllerSeatId: effect.controllerSeatId,
        sourceCardId: effect.sourceCardId,
        targetSeatId,
        deriveCharacteristics: (item, effects, s, ts) =>
          item.id === card?.id ? derived : deriveCardCharacteristics(item, effects, s, ts),
      }))
      .filter(Boolean)
    if (resolved.length > 0) derived.protections = [...(derived.protections ?? []), ...resolved]
    return true
  }
  if (operation.type === 'addHexproofFrom' && Array.isArray(operation.qualities)) {
    const expanded = operation.qualities.flatMap((quality) =>
      quality === 'ownColors' ? (derived.colors ?? []) : [quality])
    if (expanded.length > 0) {
      derived.hexproofFrom = [...new Set([...(derived.hexproofFrom ?? []), ...expanded])]
    }
    return true
  }
  if (operation.type === 'removeAllProtection') {
    delete derived.protections
    delete derived.protectionFromManaValueAtMost
    derived.keywords = derived.keywords.filter((keyword) =>
      typeof keyword !== 'string' || !/^protection from /i.test(keyword))
    return true
  }
  if (operation.type === 'restrictBlockers') {
    if (Number.isSafeInteger(operation.powerAtMost)) {
      derived.cantBeBlockedByPowerAtMost = Math.max(
        derived.cantBeBlockedByPowerAtMost ?? -1,
        operation.powerAtMost,
      )
    }
    if (Number.isSafeInteger(operation.powerAtLeast)) {
      derived.cantBeBlockedByPowerAtLeast = Math.min(
        derived.cantBeBlockedByPowerAtLeast ?? Number.POSITIVE_INFINITY,
        operation.powerAtLeast,
      )
    }
    if (operation.flying === true) derived.cantBeBlockedByFlying = true
    // "Can't be blocked by more than one creature" / "except by three or more
    // creatures" (MB1).
    if (operation.maxBlockers === 1) derived.cantBeBlockedByMoreThanOne = true
    if (Number.isSafeInteger(operation.minBlockers)) {
      derived.minimumBlockers = Math.max(derived.minimumBlockers ?? 1, operation.minBlockers)
    }
    // "Can't be blocked by <filter>" (an engine object filter on the blocker).
    if (operation.blockerFilter && typeof operation.blockerFilter === 'object') {
      derived.cantBeBlockedByFilters = [...(derived.cantBeBlockedByFilters ?? []), operation.blockerFilter]
    }
    if (Array.isArray(operation.subtypes)) {
      derived.cantBeBlockedBySubtypes = [...new Set([
        ...(Array.isArray(derived.cantBeBlockedBySubtypes) ? derived.cantBeBlockedBySubtypes : []),
        ...operation.subtypes,
      ])]
    }
    return true
  }
  if (operation.type === 'addKeywords' && Array.isArray(operation.keywords)) {
    for (const keyword of operation.keywords) {
      // T2-B3 / T3: external combat restrictions & requirements (not the permanent's own static ability and not Suspect)
      // are rule-modifying effects, not abilities of the creature, so a later "loses all abilities" does not remove them (CR 509.1c, 113.11).
      const lowerKeyword = typeof keyword === 'string' ? keyword.toLocaleLowerCase('en') : ''
      if (lowerKeyword === "can't block"
        && effect.affects !== 'sourcePermanent' && effect.designation !== 'suspected') {
        derived.cantBlockByExternalEffect = true
      }
      if (lowerKeyword === 'must be blocked if able' && effect.affects !== 'sourcePermanent') {
        derived.mustBeBlockedIfAbleByExternalEffect = true
      }
      if (lowerKeyword === 'must be blocked by two or more creatures if able' && effect.affects !== 'sourcePermanent') {
        derived.mustBeBlockedByTwoByExternalEffect = true
      }
      // KC6: each grant of exalted is an instance of its own (702.83b),
      // counted apart from the keyword list.
      if (typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'exalted'
        && !ctx.blockAllKeywordGains && !keywordsThatCannotBeGained.has('exalted')) {
        derived.grantedExaltedCount = (derived.grantedExaltedCount ?? 0) + 1
      }
      if (typeof keyword === 'string' && !ctx.blockAllKeywordGains
        && !keywordsThatCannotBeGained.has(keyword.toLocaleLowerCase('en'))) noteKeywordInstance(derived, keyword)
      if (typeof keyword === 'string'
        && !ctx.blockAllKeywordGains
        && !keywordsThatCannotBeGained.has(keyword.toLocaleLowerCase('en'))
        && !derived.keywords.includes(keyword)) derived.keywords.push(keyword)
    }
    return true
  }
  if (operation.type === 'removeAllAbilities') {
    // "Loses all abilities": keywords it has so far go, and its own
    // abilities stop existing (`abilitiesRemoved`). Abilities granted by
    // later effects still apply.
    derived.keywords = []
    delete derived.grantedWardAmounts
    delete derived.grantedExaltedCount
    derived.grantedKeywordInstances = {}
    delete derived.grantedKeywordValues
    delete derived.grantedAbilities
    delete derived.protections
    delete derived.protectionFromManaValueAtMost
    delete derived.hexproofFrom
    delete derived.cantBeTargetedBy
    delete derived.cantBeEnchantedByOtherAuras
    delete derived.cantBeEnchantedByOtherAurasSourceIds
    derived.hexproofFromRemoved = true
    derived.abilitiesRemoved = true
    const removalTs = effect.timestamp ?? 0
    if (derived.abilitiesRemovedAt === undefined || removalTs >= derived.abilitiesRemovedAt) {
      derived.abilitiesRemovedAt = removalTs
      derived.abilitiesRemovedBySourceId = effect.sourceCardId ?? null
    }
    return true
  }
  if (operation.type === 'grantAbilities') {
    // GA1: "<affected> has '<ability>'" (613.1f): the permanent has these
    // activated and triggered abilities while the effect applies; "this
    // creature" in them is the permanent (card-rules grantedAbilitiesOf).
    derived.grantedAbilities = [...(derived.grantedAbilities ?? []), {
      sourceCardId: effect.sourceCardId,
      sourceExits: effect.sourceExits ?? (effect.sourceCardId ? findBattlefieldCard(seats, effect.sourceCardId)?.card?.battlefieldExits ?? 0 : 0),
      activatedAbilities: operation.activatedAbilities ?? [],
      triggeredAbilities: operation.triggeredAbilities ?? [],
    }]
    return true
  }
  if (operation.type === 'removeAllKeywordsAndPreventGain') {
    derived.keywords = []
    delete derived.grantedWardAmounts
    delete derived.grantedExaltedCount
    derived.grantedKeywordInstances = {}
    ctx.blockAllKeywordGains = true
    return true
  }
  if (operation.type === 'removeKeyword' && typeof operation.keyword === 'string') {
    // CW5 / B12: keywords match whatever their capitalization ("First Strike" from
    // an effect, "First strike" from the catalog), as hasKeyword reads them.
    const removed = operation.keyword.toLocaleLowerCase('en')
    derived.keywords = derived.keywords.filter((keyword) =>
      typeof keyword !== 'string' || keyword.toLocaleLowerCase('en') !== removed
      && !(removed === 'protection' && /^protection from /i.test(keyword))
      && !(removed === 'ward' && /^ward\b/i.test(keyword)))
    if (removed === 'exalted') delete derived.grantedExaltedCount
    delete derived.grantedKeywordInstances[removed]
    if (removed === 'ward') delete derived.grantedWardAmounts
    if (removed === 'hexproof') {
      delete derived.hexproofFrom
      derived.hexproofFromRemoved = true
    }
    if (removed === 'protection') {
      delete derived.protections
      delete derived.protectionFromManaValueAtMost
    }
    return true
  }
  if (operation.type === 'removeKeywordPrefix'
    && typeof operation.keywordPrefix === 'string') {
    const prefix = operation.keywordPrefix.toLocaleLowerCase('en')
    derived.keywords = derived.keywords.filter((keyword) =>
      !String(keyword).toLocaleLowerCase('en').startsWith(prefix))
    return true
  }
  if (operation.type === 'removeKeywordsAndPreventGain'
    && Array.isArray(operation.keywords)) {
    const blockedKeywords = new Set(operation.keywords.map((keyword) =>
      typeof keyword === 'string' ? keyword.toLocaleLowerCase('en') : ''))
    for (const keyword of blockedKeywords) keywordsThatCannotBeGained.add(keyword)
    if (blockedKeywords.has('exalted')) delete derived.grantedExaltedCount
    for (const keyword of blockedKeywords) delete derived.grantedKeywordInstances[keyword]
    derived.keywords = derived.keywords.filter((keyword) =>
      !blockedKeywords.has(keyword.toLocaleLowerCase('en')))
    return true
  }
  if (operation.type === 'ignoreLandwalk' && typeof operation.keyword === 'string') {
    // SX4: "creatures with forestwalk can be blocked as though they didn't
    // have forestwalk" (the attacker keeps the keyword).
    derived.landwalkIgnoredForBlocking = [...new Set([...(derived.landwalkIgnoredForBlocking ?? []),
      operation.keyword.toLocaleLowerCase('en')])]
    return true
  }
  if (operation.type === 'blockAsThough' && typeof operation.keyword === 'string') {
    // O22: "can block creatures with shadow as though it had shadow", "can block Dragons as though it had reach" (on the blocker).
    derived.blocksAsThough = [...(derived.blocksAsThough ?? []), { keyword: operation.keyword,
      ...(typeof operation.attackerSubtype === 'string' ? { attackerSubtype: operation.attackerSubtype } : {}) }]
    return true
  }
  if (operation.type === 'blockIgnoringLandwalk') {
    // SX4: "can block creatures with landwalk abilities as though they didn't
    // have those abilities" (on the blocker).
    derived.blocksIgnoringLandwalk = true
    return true
  }
  if (operation.type === 'assignCombatDamageByToughness') {
    // SX4: "assigns combat damage equal to its toughness rather than its
    // power" (510.1a; read by the combat damage step).
    // O2A: "... with toughness greater than its power ..." is checked by the combat damage step.
    if (operation.ifToughnessGreaterThanPower === true) derived.assignsCombatDamageByToughnessIfGreater = true
    else derived.assignsCombatDamageByToughness = true
    return true
  }
  if (operation.type === 'grantWard' && Number.isSafeInteger(operation.amount)) {
    // SC5: "has ward {N}" from a static: one ward ability per grant (702.21),
    // listed apart from the keywords (the printed ward keeps its value).
    if (!ctx.blockAllKeywordGains && !keywordsThatCannotBeGained.has('ward')) {
      derived.grantedWardAmounts = [...(derived.grantedWardAmounts ?? []), operation.amount]
    }
    return true
  }
  if (operation.type === 'mayExertAsAttacks') {
    // EX2: "You may exert this creature as it attacks" (701.43; combat-rules
    // declareAttacker): true, or 'ifNotExertedThisTurn' (Combat Celebrant).
    derived.mayExertAsAttacks = derived.mayExertAsAttacks === true ? true : operation.when ?? true
    return true
  }
  if (operation.type === 'untapDuringOtherUntapSteps') {
    // TH2: "untap all permanents you control during each other player's
    // untap step" (502.3): read by combat-rules untapSeat.
    derived.untapsDuringOtherUntapSteps = true
    return true
  }
  if (operation.type === 'changeTapPowerValue' && Array.isArray(operation.abilities)) {
    // TH2: "crews Vehicles as though its power were 2 greater" / "using its
    // toughness rather than its power" / "stations Spacecraft and crews Vehicles as though its power were tripled".
    derived.tapPowerValues = [...(derived.tapPowerValues ?? []), { abilities: [...operation.abilities],
      ...(Number.isSafeInteger(operation.bonus) ? { bonus: operation.bonus } : {}),
      ...(operation.toughness === true ? { toughness: true } : {}),
      ...(Number.isSafeInteger(operation.multiplier) ? { multiplier: operation.multiplier } : {}) }]
    return true
  }
  if (operation.type === 'assignCombatDamageAsUnblocked') {
    // SC4: "you may have it assign its combat damage as though it weren't
    // blocked" (510.1c; chosen in the combat damage step).
    derived.mayAssignCombatDamageAsUnblocked = true
    return true
  }
  if (operation.type === 'goad' && Number.isSafeInteger(effect.controllerSeatId)) {
    // SX4: "enchanted creature is goaded" (701.15): goaded by the static's
    // controller for as long as the static applies.
    derived.goadedBySeatIds = [...new Set([...(derived.goadedBySeatIds ?? []), effect.controllerSeatId])]
    return true
  }
  if (operation.type === 'combatRestriction' && operation.rule && typeof operation.rule === 'object') {
    // P6.3C: Lost in Thought / Volrath's Curse — skip if the enchanted creature's controller paid to ignore this Aura's effect this turn.
    const srcEntry = typeof effect.sourceCardId === 'string' ? findBattlefieldCard(seats, effect.sourceCardId) : null
    const srcExits = Number.isSafeInteger(srcEntry?.card?.battlefieldExits) ? srcEntry.card.battlefieldExits : 0
    if (srcEntry && battlefieldController && isAuraEffectIgnoredThisTurn(turnState, effect.sourceCardId, battlefieldController.id, srcExits)) {
      // Ignored until end of turn by this player.
    } else {
      // A9: combat attack/block restriction, evasion, and goad static rules.
      derived.combatRestrictions = [...(derived.combatRestrictions ?? []), {
        ...operation.rule,
        ...(Number.isSafeInteger(effect.controllerSeatId) ? { controllerSeatId: effect.controllerSeatId } : {}),
        ...(typeof effect.sourceCardId === 'string' ? { sourceCardId: effect.sourceCardId } : {}),
      }]
    }
    return true
  }
  if (operation.type === 'combatStaticRule' && operation.rule && typeof operation.rule === 'object') {
    // P6.3B: combat, keyword, damage, and life static rules.
    derived.combatStaticRules = [...(derived.combatStaticRules ?? []), {
      ...operation.rule,
      ...(Number.isSafeInteger(effect.controllerSeatId) ? { controllerSeatId: effect.controllerSeatId } : {}),
      ...(typeof effect.sourceCardId === 'string' ? { sourceCardId: effect.sourceCardId } : {}),
    }]
    return true
  }
  if (operation.type === 'prohibitActivation') {
    const srcEntry = typeof effect.sourceCardId === 'string' ? findBattlefieldCard(seats, effect.sourceCardId) : null
    const srcExits = Number.isSafeInteger(srcEntry?.card?.battlefieldExits) ? srcEntry.card.battlefieldExits : 0
    if (srcEntry && battlefieldController && isAuraEffectIgnoredThisTurn(turnState, effect.sourceCardId, battlefieldController.id, srcExits)) {
      // Ignored until end of turn by this player.
    } else {
      // SX3: the permanent's activated abilities can't be activated (all, or
      // all but mana abilities; by anyone, or by the static's controller's
      // opponents).
      derived.activationProhibitions = [...(derived.activationProhibitions ?? []), {
        ...(operation.exceptMana === true ? { exceptMana: true } : {}),
        ...(operation.opponentsOnly === true && Number.isSafeInteger(effect.controllerSeatId)
          ? { opponentsOfSeatId: effect.controllerSeatId } : {}) }]
    }
    return true
  }
  if (operation.type === 'cantHaveCounters') {
    derived.cantHaveCounters = true
    return true
  }
  if (operation.type === 'cantHaveCounterTypes' && Array.isArray(operation.counterTypes)) {
    derived.cantHaveCounterTypes = [...new Set([...(derived.cantHaveCounterTypes ?? []), ...operation.counterTypes])]
    return true
  }
  if (operation.type === 'maxCounters' && typeof operation.counterType === 'string' && Number.isSafeInteger(operation.max)) {
    const prev = derived.maxCounters?.[operation.counterType]
    derived.maxCounters = { ...(derived.maxCounters ?? {}), [operation.counterType]: prev === undefined ? operation.max : Math.min(prev, operation.max) }
    return true
  }
  if (operation.type === 'cantBecomeUntapped') {
    derived.cantBecomeUntapped = true
    derived.doesNotUntap = true
    return true
  }
  if (operation.type === 'cantChangeControl') {
    derived.cantChangeControl = true
    return true
  }
  if (operation.type === 'cantBeEnchantedKeepExisting') {
    derived.cantBeEnchantedKeepExisting = true
    return true
  }
  if (operation.type === 'ignoreEffectForCost' && typeof operation.costKind === 'string') {
    derived.ignoreEffectForCosts = [...(derived.ignoreEffectForCosts ?? []), { sourceCardId: effect.sourceCardId, costKind: operation.costKind }]
    return true
  }
  if (operation.type === 'untapRemovePlusOneToUntap') {
    derived.untapRemovePlusOneToUntap = true
    return true
  }
  if (operation.type === 'replaceDestroyRemovePlusOneAndHeal') {
    derived.replaceDestroyRemovePlusOneAndHeal = true
    return true
  }
  if (operation.type === 'cantBeBlockedUnlessAttackingOwner') {
    derived.cantBeBlockedUnlessAttackingOwner = true
    return true
  }
  if (operation.type === 'grantModular' && Number.isSafeInteger(operation.amount)) {
    derived.grantedModular = (derived.grantedModular ?? 0) + operation.amount
    derived.grantedModularInstances = [...(derived.grantedModularInstances ?? []), operation.amount]
    if (!derived.keywords.some((k) => typeof k === 'string' && k.toLocaleLowerCase('en') === 'modular')) {
      derived.keywords.push('Modular')
    }
    return true
  }
  if (operation.type === 'grantBloodthirst' && Number.isSafeInteger(operation.amount)) {
    derived.grantedBloodthirst = (derived.grantedBloodthirst ?? 0) + operation.amount
    if (!derived.keywords.some((k) => typeof k === 'string' && k.toLocaleLowerCase('en') === 'bloodthirst')) {
      derived.keywords.push('Bloodthirst')
    }
    return true
  }
  if (operation.type === 'extraBushido' && Number.isSafeInteger(operation.amount)) {
    derived.extraBushido = (derived.extraBushido ?? 0) + operation.amount
    noteKeywordInstance(derived, 'Bushido', operation.amount)
    return true
  }
  if (operation.type === 'selfEquipCostReduction' && Number.isSafeInteger(operation.amount)) {
    derived.selfEquipCostReduction = (derived.selfEquipCostReduction ?? 0) + operation.amount
    return true
  }
  if (operation.type === 'cantBeBlockedIfPowerAtMost' && Number.isSafeInteger(operation.maxPower)) {
    derived.cantBeBlockedIfPowerAtMost = derived.cantBeBlockedIfPowerAtMost === undefined
      ? operation.maxPower
      : Math.max(derived.cantBeBlockedIfPowerAtMost, operation.maxPower)
    return true
  }
  if (operation.type === 'cantBecomeSuspected') {
    derived.cantBecomeSuspected = true
    return true
  }
  if (operation.type === 'cantBeBlockedByIfDefendingControls' && operation.rule) {
    derived.cantBeBlockedByIfDefendingControls = [...(derived.cantBeBlockedByIfDefendingControls ?? []), operation.rule]
    return true
  }
  if (operation.type === 'doesNotUntapIfHasCounter' && typeof operation.counterType === 'string') {
    if (getCounterAmount(card, operation.counterType) > 0) derived.doesNotUntap = true
    return true
  }
  if (operation.type === 'cantAttackOwner') {
    derived.cantAttackOwner = true
    return true
  }
  if (operation.type === 'addProtectionQualities' && Array.isArray(operation.qualities)) {
    derived.protections = [...new Set([...(derived.protections ?? []), ...operation.qualities])]
    return true
  }
  if (operation.type === 'grantEnchantedLosesFlying') {
    derived.grantsEnchantedLosesFlying = true
    return true
  }
  if (operation.type === 'logGroup' && typeof operation.groupId === 'string' && Array.isArray(operation.memberCardIds)) {
    derived.logGroups = [...(derived.logGroups ?? []), { groupId: operation.groupId, memberCardIds: operation.memberCardIds }]
    return true
  }
  return false
}
