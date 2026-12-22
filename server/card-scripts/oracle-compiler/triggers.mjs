// Clean-room compositional triggered ability parser for Scryfall Oracle text.
// Compiles "When / Whenever / At the beginning of ..." lines (and modal trigger
// blocks) into validated native `{ kind: 'triggered', ... }` abilities.

import { parseSmallInt } from './mana.mjs'
import { normalizeSelfRef, parseStaticCondition, stripAbilityWord } from './statics.mjs'
import { parseObjectFilter } from './filters.mjs'
import { compileEffectBlock, compileModalBlock } from './effects.mjs'

const SELF_NOUN = '(?:this (?:creature|artifact|enchantment|planeswalker|permanent|aura|equipment|card))'

/**
 * Parse a trigger event header (text before the first comma after When/Whenever/At).
 * Returns `{ trigger, extra?, effectCtx? }` or `null`.
 */
function parseTriggerHeader(rawHeader, ctx) {
  const h = normalizeSelfRef(rawHeader, ctx).trim()
  const lower = h.toLocaleLowerCase('en')
  const isAuraOrEquip = /\b(?:Aura|Equipment)\b/i.test(ctx.typeLine)

  // --- Self lifecycle triggers ---
  if (new RegExp(`^when ${SELF_NOUN} enters$`, 'i').test(lower)) {
    return { trigger: 'selfEnters' }
  }
  if (new RegExp(`^when(?:ever)? ${SELF_NOUN} enters or attacks$`, 'i').test(lower)) {
    return { multiTriggers: [{ trigger: 'selfEnters' }, { trigger: 'selfAttacks' }] }
  }
  if (new RegExp(`^when ${SELF_NOUN} enters or dies$`, 'i').test(lower)) {
    return { multiTriggers: [{ trigger: 'selfEnters' }, { trigger: 'selfDies' }] }
  }
  if (new RegExp(`^when ${SELF_NOUN} enters or leaves the battlefield$`, 'i').test(lower)) {
    return { multiTriggers: [{ trigger: 'selfEnters' }, { trigger: 'selfLeavesBattlefield' }] }
  }
  if (new RegExp(`^when ${SELF_NOUN} dies$`, 'i').test(lower)) {
    return { trigger: 'selfDies', effectCtx: { inGraveyardTrigger: true } }
  }
  if (new RegExp(`^when ${SELF_NOUN} leaves the battlefield$`, 'i').test(lower)) {
    return { trigger: 'selfLeavesBattlefield' }
  }
  if (new RegExp(`^when ${SELF_NOUN} is put into a graveyard from the battlefield$`, 'i').test(lower)) {
    const isCreature = /\bCreature\b/i.test(ctx.typeLine)
    return { trigger: isCreature ? 'selfDies' : 'selfPutIntoGraveyard', effectCtx: { inGraveyardTrigger: true } }
  }
  if (new RegExp(`^when ${SELF_NOUN} is put into a graveyard from anywhere$`, 'i').test(lower)) {
    return { trigger: 'selfPutIntoGraveyard', effectCtx: { inGraveyardTrigger: true } }
  }
  if (new RegExp(`^when you cast (?:this spell|${SELF_NOUN})$`, 'i').test(lower)) {
    return { trigger: 'selfCast' }
  }
  if (new RegExp(`^when ${SELF_NOUN} is turned face up$`, 'i').test(lower)) {
    return { trigger: 'selfTurnedFaceUp' }
  }
  if (new RegExp(`^when you cycle this card$`, 'i').test(lower)) {
    return { trigger: 'selfCycled' }
  }
  if (new RegExp(`^when this permanent transforms$`, 'i').test(lower)) {
    return { trigger: 'selfTransforms' }
  }

  // --- Self combat / tap / damage / target triggers ---
  // Battalion: "Whenever this creature and at least two other creatures attack"
  const battalionMatch = new RegExp(`^whenever ${SELF_NOUN} and at least (two|three|four|\\d+) other creatures attack$`, 'i').exec(h)
  if (battalionMatch) {
    const n = parseSmallInt(battalionMatch[1], { min: 1, max: 10 })
    if (n !== null) {
      return {
        trigger: 'selfAttacks',
        extra: { triggerCondition: { compare: { count: { types: ['Creature'], attacking: true, another: true } }, is: 'gte', to: n } },
        effectCtx: { defaultDefenderSeat: 'eventDefenderSeat' },
      }
    }
  }
  if (new RegExp(`^whenever ${SELF_NOUN} attacks and isn't blocked$`, 'i').test(lower)) {
    return { trigger: 'selfUnblocked', effectCtx: { defaultDefenderSeat: 'eventDefenderSeat' } }
  }
  // CR 603.4 non-intervening "attacks while <cond>" -> triggerCondition
  const attacksWhile = new RegExp(`^whenever ${SELF_NOUN} attacks while (.+)$`, 'i').exec(h)
  if (attacksWhile) {
    const cond = parseStaticCondition(attacksWhile[1])
    if (cond) {
      return { trigger: 'selfAttacks', extra: { triggerCondition: cond }, effectCtx: { defaultDefenderSeat: 'eventDefenderSeat' } }
    }
  }
  if (new RegExp(`^whenever ${SELF_NOUN} attacks$`, 'i').test(lower)) {
    return { trigger: 'selfAttacks', effectCtx: { defaultDefenderSeat: 'eventDefenderSeat' } }
  }
  if (new RegExp(`^whenever ${SELF_NOUN} attacks alone$`, 'i').test(lower)) {
    return { trigger: 'selfAttacksAlone', effectCtx: { defaultDefenderSeat: 'eventDefenderSeat' } }
  }
  if (new RegExp(`^whenever ${SELF_NOUN} blocks$`, 'i').test(lower)) {
    return { trigger: 'selfBlocks' }
  }
  if (new RegExp(`^whenever ${SELF_NOUN} becomes blocked$`, 'i').test(lower)) {
    return { trigger: 'selfBecomesBlocked', effectCtx: { defaultDefenderSeat: 'eventDefenderSeat' } }
  }
  if (new RegExp(`^whenever ${SELF_NOUN} attacks or blocks$`, 'i').test(lower)) {
    return { multiTriggers: [{ trigger: 'selfAttacks', effectCtx: { defaultDefenderSeat: 'eventDefenderSeat' } }, { trigger: 'selfBlocks' }] }
  }
  if (new RegExp(`^whenever ${SELF_NOUN} blocks or becomes blocked$`, 'i').test(lower)) {
    return { multiTriggers: [{ trigger: 'selfBlocks' }, { trigger: 'selfBecomesBlocked', effectCtx: { defaultDefenderSeat: 'eventDefenderSeat' } }] }
  }
  if (new RegExp(`^whenever ${SELF_NOUN} blocks a creature$`, 'i').test(lower)) {
    return { trigger: 'blockTrigger', extra: { block: { kind: 'selfBlocks' } }, effectCtx: { defaultPronounEventTargetCard: true } }
  }
  if (new RegExp(`^whenever ${SELF_NOUN} becomes blocked by a creature$`, 'i').test(lower)) {
    return { trigger: 'blockTrigger', extra: { block: { kind: 'selfBlockedBy' } }, effectCtx: { defaultPronounEventCard: true } }
  }
  if (new RegExp(`^whenever ${SELF_NOUN} blocks or becomes blocked by a creature$`, 'i').test(lower)) {
    return {
      multiTriggers: [
        { trigger: 'blockTrigger', extra: { block: { kind: 'selfBlocks' } }, effectCtx: { defaultPronounEventTargetCard: true } },
        { trigger: 'blockTrigger', extra: { block: { kind: 'selfBlockedBy' } }, effectCtx: { defaultPronounEventCard: true } },
      ],
    }
  }
  if (new RegExp(`^whenever ${SELF_NOUN} blocks a creature with flying$`, 'i').test(lower)) {
    return { trigger: 'blockTrigger', extra: { block: { kind: 'selfBlocks', where: { hasKeyword: 'flying' } } }, effectCtx: { defaultPronounEventTargetCard: true } }
  }
  if (new RegExp(`^whenever ${SELF_NOUN} deals damage$`, 'i').test(lower)) {
    return {
      trigger: 'damageDealt',
      extra: { damage: { conditions: { sourceIsSelf: true } } },
      effectCtx: { eventDamageAmount: true },
    }
  }
  if (new RegExp(`^whenever a creature dealt damage by ${SELF_NOUN} this turn dies$`, 'i').test(lower)) {
    return { trigger: 'victimOfSourceDies', extra: { victimDies: {} } }
  }
  if (new RegExp(`^whenever you cast a spell that targets ${SELF_NOUN}$`, 'i').test(lower)) {
    return { trigger: 'youCastSpellTargetingSelf' }
  }
  // State trigger: "When you control no Islands" (CR 603.8: triggerCondition checks only at trigger time, not resolution)
  const stateNoCtrl = /^when you control no ([A-Z][a-z]+)$/i.exec(h)
  if (stateNoCtrl) {
    const filter = parseObjectFilter(stateNoCtrl[1])
    if (filter && Object.keys(filter).length > 0) {
      return {
        trigger: 'stateCondition',
        extra: { triggerCondition: { not: { exists: { ...filter, controller: 'you' } } } },
      }
    }
  }
  if (new RegExp(`^whenever ${SELF_NOUN} becomes tapped$`, 'i').test(lower)) {
    return { trigger: 'selfBecomesTapped' }
  }
  if (new RegExp(`^whenever ${SELF_NOUN} becomes untapped$`, 'i').test(lower)) {
    return { trigger: 'selfBecomesUntapped' }
  }
  if (new RegExp(`^whenever ${SELF_NOUN} deals combat damage to a player$`, 'i').test(lower)) {
    return { trigger: 'selfCombatDamagesPlayer', effectCtx: { defaultEventPlayer: 'eventTargetSeat', eventDamageAmount: true } }
  }
  if (new RegExp(`^whenever ${SELF_NOUN} deals combat damage to an opponent$`, 'i').test(lower)) {
    return { trigger: 'selfCombatDamagesOpponent', effectCtx: { defaultEventPlayer: 'eventTargetSeat', eventDamageAmount: true } }
  }
  if (new RegExp(`^whenever ${SELF_NOUN} deals damage to a player$`, 'i').test(lower)) {
    return { trigger: 'selfDamagesPlayer', effectCtx: { defaultEventPlayer: 'eventTargetSeat', eventDamageAmount: true } }
  }
  if (new RegExp(`^whenever ${SELF_NOUN} deals damage to an opponent$`, 'i').test(lower)) {
    return { trigger: 'selfDamagesOpponent', effectCtx: { defaultEventPlayer: 'eventTargetPlayer', eventDamageAmount: true } }
  }
  if (new RegExp(`^whenever ${SELF_NOUN} deals combat damage to a creature$`, 'i').test(lower)) {
    return { trigger: 'selfCombatDamagesCreature', effectCtx: { defaultPronounEventTargetCard: true, eventDamageAmount: true } }
  }
  if (new RegExp(`^whenever ${SELF_NOUN} deals damage to a creature$`, 'i').test(lower)) {
    return { trigger: 'selfDamagesCreature', effectCtx: { defaultPronounEventTargetCard: true, eventDamageAmount: true } }
  }
  if (new RegExp(`^whenever ${SELF_NOUN} is dealt damage$`, 'i').test(lower)) {
    return { trigger: 'selfIsDamaged', effectCtx: { eventDamageAmount: true } }
  }
  if (new RegExp(`^when(?:ever)? ${SELF_NOUN} becomes the target of a spell or ability$`, 'i').test(lower)) {
    return { trigger: 'becomesTarget', extra: { targeted: { by: 'spellOrAbility', controller: 'any', self: true } } }
  }
  if (new RegExp(`^whenever ${SELF_NOUN} becomes the target of a spell you control$`, 'i').test(lower)) {
    return { trigger: 'becomesTarget', extra: { targeted: { by: 'spell', controller: 'you', self: true } } }
  }
  if (new RegExp(`^whenever ${SELF_NOUN} becomes the target of a spell or ability an opponent controls$`, 'i').test(lower)) {
    return { trigger: 'becomesTarget', extra: { targeted: { by: 'spellOrAbility', controller: 'opponent', self: true } } }
  }

  // --- Attached creature (Aura / Equipment) triggers ---
  if (isAuraOrEquip) {
    if (/^whenever (?:enchanted|equipped) creature attacks$/i.test(lower)) {
      return {
        trigger: 'attachedCreatureAttacks',
        effectCtx: { defaultPronounObject: { attachedToSource: true }, defaultDefenderSeat: 'eventDefenderSeat' },
      }
    }
    if (/^whenever (?:enchanted|equipped) creature deals damage to an opponent$/i.test(lower)) {
      return {
        trigger: 'damageDealt',
        extra: { damage: { conditions: { sourceIsAttached: true, recipient: { players: 'opponents' } } } },
        effectCtx: { defaultPronounObject: { attachedToSource: true }, defaultEventPlayer: 'eventTargetSeat', eventDamageAmount: true },
      }
    }
    if (/^whenever (?:enchanted|equipped) creature deals combat damage to a player$/i.test(lower)) {
      return {
        trigger: 'attachedCreatureCombatDamagesPlayer',
        effectCtx: { defaultPronounObject: { attachedToSource: true }, defaultEventPlayer: 'eventTargetSeat' },
      }
    }
    if (/^when(?:ever)? (?:enchanted|equipped) creature dies$/i.test(lower)) {
      return {
        trigger: 'permanentLeaves',
        extra: { leaves: { destination: 'graveyard', attachedBy: /\bAura\b/i.test(ctx.typeLine) ? 'aura' : 'equipment' } },
        effectCtx: { defaultPronounEventCard: true, inGraveyardTrigger: true },
      }
    }
    if (/^whenever enchanted creature becomes tapped$/i.test(lower)) {
      return {
        trigger: 'permanentTapped',
        extra: { tapped: { event: 'tapped', where: { enchantedBySource: true } } },
        effectCtx: { defaultPronounObject: { attachedToSource: true } },
      }
    }
  }

  // --- Step / Phase triggers ---
  if (lower === 'at the beginning of your upkeep') return { trigger: 'yourUpkeep' }
  if (lower === 'at the beginning of each upkeep' || lower === "at the beginning of each player's upkeep") {
    return { trigger: 'eachUpkeep', effectCtx: { defaultEventPlayer: 'eventPlayer' } }
  }
  if (lower === "at the beginning of each opponent's upkeep") return { trigger: 'opponentUpkeep' }
  if (lower === 'at the beginning of your draw step') return { trigger: 'yourDrawStep' }
  if (lower === 'at the beginning of combat on your turn') return { trigger: 'yourBeginCombat' }
  if (lower === 'at the beginning of each combat') return { trigger: 'eachBeginCombat' }
  if (lower === 'at the beginning of your end step') return { trigger: 'yourEndStep' }
  if (lower === 'at the beginning of each end step' || lower === 'at the beginning of the end step') return { trigger: 'eachEndStep' }
  if (lower === "at the beginning of each opponent's end step") return { trigger: 'opponentEndStep' }
  if (lower === 'at the beginning of your precombat main phase' || lower === 'at the beginning of your first main phase') {
    return { trigger: 'yourPrecombatMain' }
  }
  if (lower === 'at the beginning of your postcombat main phase' || lower === 'at the beginning of your second main phase') {
    return { trigger: 'yourPostcombatMain' }
  }
  if (isAuraOrEquip && /^at the beginning of the upkeep of enchanted (?:creature's|permanent's|land's|player's) controller$/i.test(lower)) {
    return { trigger: 'enchantedControllerUpkeep', effectCtx: { defaultEventPlayer: 'eventPlayer' } }
  }
  if (isAuraOrEquip && /^at the beginning of the end step of enchanted (?:creature's|permanent's|land's) controller$/i.test(lower)) {
    return { trigger: 'enchantedControllerEndStep', effectCtx: { defaultEventPlayer: 'eventPlayer' } }
  }

  // --- Landfall & enters triggers ---
  if (lower === 'whenever a land you control enters' || lower === 'whenever a land enters the battlefield under your control') {
    return { trigger: 'landfall' }
  }
  if (lower === 'whenever another creature you control enters') {
    return { trigger: 'anotherCreatureEnters', effectCtx: { defaultPronounEventCard: true } }
  }
  if (lower === 'whenever a creature you control enters') {
    return { trigger: 'creatureYouControlEnters', effectCtx: { defaultPronounEventCard: true } }
  }
  if (lower === 'whenever another creature enters') {
    return { trigger: 'anotherCreatureEntersAnyController', effectCtx: { defaultPronounEventCard: true } }
  }
  if (lower === 'whenever an artifact you control enters') {
    return { trigger: 'artifactYouControlEnters' }
  }
  if (lower === 'whenever another artifact you control enters') {
    return { trigger: 'anotherArtifactYouControlEnters' }
  }
  if (lower === 'whenever an enchantment you control enters') {
    return { trigger: 'enchantmentYouControlEnters' }
  }
  if (new RegExp(`^whenever ${SELF_NOUN} or another ally you control enters$`, 'i').test(lower)) {
    return { trigger: 'selfOrAnotherAllyEnters' }
  }
  const selfOrOtherEnters = new RegExp(`^whenever ${SELF_NOUN} or another (.+?) enters$`, 'i').exec(h)
  if (selfOrOtherEnters) {
    const filter = parseObjectFilter(selfOrOtherEnters[1])
    if (filter) {
      return {
        trigger: 'permanentEnters',
        extra: { enters: { where: { anyOf: [{ isSource: true }, { ...filter, another: true }] } } },
        effectCtx: { defaultPronounEventCard: true },
      }
    }
  }
  const genEnters = /^when(?:ever)? (?:a|an) (.+?) enters$/i.exec(h)
  if (genEnters) {
    const filter = parseObjectFilter(genEnters[1])
    if (filter) {
      return { trigger: 'permanentEnters', extra: { enters: { where: filter } }, effectCtx: { defaultPronounEventCard: true } }
    }
  }
  const genOtherEnters = /^when(?:ever)? another (.+?) enters$/i.exec(h)
  if (genOtherEnters) {
    const filter = parseObjectFilter(genOtherEnters[1])
    if (filter) {
      return { trigger: 'permanentEnters', extra: { enters: { where: { ...filter, another: true } } }, effectCtx: { defaultPronounEventCard: true } }
    }
  }

  // --- Dies triggers ---
  if (lower === 'whenever a creature you control dies') return { trigger: 'creatureYouControlDies', effectCtx: { defaultPronounEventCard: true, inGraveyardTrigger: true } }
  if (lower === 'whenever a nontoken creature you control dies') return { trigger: 'nontokenCreatureYouControlDies', effectCtx: { defaultPronounEventCard: true, inGraveyardTrigger: true } }
  if (lower === 'whenever another creature you control dies') return { trigger: 'anotherCreatureYouControlDies', effectCtx: { defaultPronounEventCard: true, inGraveyardTrigger: true } }
  if (lower === 'whenever a creature dies') return { trigger: 'anyCreatureDies', effectCtx: { defaultPronounEventCard: true, inGraveyardTrigger: true } }
  if (lower === 'whenever another creature dies') return { trigger: 'anotherCreatureDies', effectCtx: { defaultPronounEventCard: true, inGraveyardTrigger: true } }
  if (lower === 'whenever a creature an opponent controls dies') return { trigger: 'creatureOpponentControlsDies', effectCtx: { defaultPronounEventCard: true, defaultEventPlayer: 'eventPlayer', inGraveyardTrigger: true } }
  const selfOrOtherDies = new RegExp(`^whenever ${SELF_NOUN} or another (.+?) dies$`, 'i').exec(h)
  if (selfOrOtherDies) {
    const filter = parseObjectFilter(selfOrOtherDies[1])
    if (filter) {
      return {
        trigger: 'permanentLeaves',
        extra: { leaves: { destination: 'graveyard', where: { anyOf: [{ isSource: true }, { ...filter, another: true }] } } },
        effectCtx: { defaultPronounEventCard: true, inGraveyardTrigger: true },
      }
    }
  }
  const genPutGyBf = /^whenever (?:a|an|another) (.+?) is put into a graveyard from the battlefield$/i.exec(h)
  if (genPutGyBf) {
    const isAnother = /^whenever another /i.test(h)
    const filter = parseObjectFilter(genPutGyBf[1])
    if (filter) {
      return {
        trigger: 'permanentLeaves',
        extra: { leaves: { destination: 'graveyard', where: isAnother ? { ...filter, another: true } : filter } },
        effectCtx: { defaultPronounEventCard: true, inGraveyardTrigger: true },
      }
    }
  }
  const genDies = /^whenever (?:a|an|another) (.+?) dies$/i.exec(h)
  if (genDies) {
    const isAnother = /^whenever another /i.test(h)
    const filter = parseObjectFilter(genDies[1])
    if (filter) {
      return {
        trigger: 'permanentLeaves',
        extra: { leaves: { destination: 'graveyard', where: isAnother ? { ...filter, another: true } : filter } },
        effectCtx: { defaultPronounEventCard: true, inGraveyardTrigger: true },
      }
    }
  }

  // --- Attack & Combat damage triggers for controlled creatures ---
  if (lower === 'whenever a creature you control attacks') {
    return { trigger: 'youControlCreatureAttacks', effectCtx: { defaultPronounEventCard: true } }
  }
  if (lower === 'whenever a creature you control attacks alone') {
    return { trigger: 'youControlCreatureAttacksAlone', effectCtx: { defaultPronounEventCard: true } }
  }
  const atkWithN = /^whenever you attack with (two|three|four|five|\d+) or more creatures$/i.exec(lower)
  if (atkWithN) {
    const atLeast = parseSmallInt(atkWithN[1], { min: 2, max: 20 })
    if (atLeast !== null) {
      return { trigger: 'attackersDeclared', extra: { attacking: { player: 'you', atLeast, where: { types: ['Creature'] } } } }
    }
  }
  if (lower === 'whenever a creature you control deals combat damage to a player') {
    return { trigger: 'creatureYouControlCombatDamagesPlayer', effectCtx: { defaultEventPlayer: 'eventTargetSeat', defaultPronounEventCard: true } }
  }
  if (lower === 'whenever you attack') {
    return { trigger: 'youDeclareAttackers' }
  }
  if (lower === 'whenever one or more creatures attack you') {
    return { trigger: 'creaturesAttackYou' }
  }
  const genAttacks = /^whenever (?:a|an|another) (.+?) attacks$/i.exec(h)
  if (genAttacks) {
    const isAnother = /^whenever another /i.test(h)
    const filter = parseObjectFilter(genAttacks[1])
    if (filter) {
      return {
        trigger: 'permanentAttacks',
        extra: { attacks: { where: isAnother ? { ...filter, another: true } : filter } },
        effectCtx: { defaultPronounEventCard: true },
      }
    }
  }

  // --- Spell cast triggers ---
  if (lower === 'whenever you cast a spell') return { trigger: 'youCastAnySpell' }
  if (lower === 'whenever you cast a creature spell') return { trigger: 'youCastCreatureSpell' }
  if (lower === 'whenever you cast an enchantment spell') return { trigger: 'youCastEnchantmentSpell' }
  if (lower === 'whenever you cast an artifact spell') return { trigger: 'youCastArtifactSpell' }
  if (lower === 'whenever you cast a noncreature spell') return { trigger: 'youCastNoncreatureSpell' }
  if (lower === 'whenever you cast an instant or sorcery spell') return { trigger: 'youCastInstantOrSorcery' }
  if (lower === 'whenever you cast or copy an instant or sorcery spell') return { trigger: 'youCastOrCopyInstantOrSorcery' }
  if (lower === 'whenever you cast an instant spell') return { trigger: 'youCastInstantSpell' }
  if (lower === 'whenever you cast a historic spell') return { trigger: 'youCastHistoricSpell' }
  if (lower === 'whenever you cast a multicolored spell') return { trigger: 'youCastMulticoloredSpell' }
  if (lower === 'whenever you cast a colorless spell') return { trigger: 'youCastColorlessSpell' }
  if (lower === 'whenever you cast a kicked spell') return { trigger: 'youCastKickedSpell' }
  if (lower === 'whenever you cast a white spell') return { trigger: 'youCastWhiteSpell' }
  if (lower === 'whenever you cast a blue spell') return { trigger: 'youCastBlueSpell' }
  if (lower === 'whenever you cast a black spell') return { trigger: 'youCastBlackSpell' }
  if (lower === 'whenever you cast a red spell') return { trigger: 'youCastRedSpell' }
  if (lower === 'whenever you cast a green spell') return { trigger: 'youCastGreenSpell' }
  if (lower === 'whenever you cast an elf spell') return { trigger: 'youCastElfSpell' }
  if (lower === 'whenever you cast an aura spell') return { trigger: 'youCastAuraSpell' }
  if (lower === 'whenever you cast a merfolk spell') return { trigger: 'youCastMerfolkSpell' }
  if (lower === 'whenever you cast a spirit or arcane spell') return { trigger: 'youCastSpiritOrArcaneSpell' }
  if (lower === 'whenever an opponent casts a spirit or arcane spell') return { trigger: 'opponentCastsSpiritOrArcaneSpell' }
  if (lower === 'whenever you cast your second spell each turn') return { trigger: 'youCastSecondSpellEachTurn' }
  if (lower === 'whenever an opponent casts a spell') return { trigger: 'opponentCastsAnySpell', effectCtx: { defaultEventPlayer: 'eventPlayer' } }
  if (lower === 'whenever an opponent casts a creature spell') return { trigger: 'opponentCastsCreatureSpell' }
  if (lower === 'whenever a player casts a creature spell') return { trigger: 'anyPlayerCastsCreatureSpell' }
  if (lower === 'whenever an opponent casts a noncreature spell') return { trigger: 'opponentCastsNoncreatureSpell' }
  if (lower === 'whenever a player casts a noncreature spell') return { trigger: 'anyPlayerCastsNoncreatureSpell' }
  if (lower === 'whenever an opponent casts an artifact spell') return { trigger: 'opponentCastsArtifactSpell' }
  if (lower === 'whenever a player casts an artifact spell') return { trigger: 'anyPlayerCastsArtifactSpell' }
  if (lower === 'whenever an opponent casts a multicolored spell') return { trigger: 'opponentCastsMulticoloredSpell' }
  if (lower === 'whenever an opponent casts a white spell') return { trigger: 'opponentCastsWhiteSpell' }
  if (lower === 'whenever an opponent casts a blue spell') return { trigger: 'opponentCastsBlueSpell' }
  if (lower === 'whenever an opponent casts a black spell') return { trigger: 'opponentCastsBlackSpell' }
  if (lower === 'whenever an opponent casts a red spell') return { trigger: 'opponentCastsRedSpell' }
  if (lower === 'whenever an opponent casts a green spell') return { trigger: 'opponentCastsGreenSpell' }
  if (lower === 'whenever a player casts a white spell') return { trigger: 'anyPlayerCastsWhiteSpell' }
  if (lower === 'whenever a player casts a blue spell') return { trigger: 'anyPlayerCastsBlueSpell' }
  if (lower === 'whenever a player casts a black spell') return { trigger: 'anyPlayerCastsBlackSpell' }
  if (lower === 'whenever a player casts a red spell') return { trigger: 'anyPlayerCastsRedSpell' }
  if (lower === 'whenever a player casts a green spell') return { trigger: 'anyPlayerCastsGreenSpell' }
  if (lower === 'whenever an opponent casts an instant or sorcery spell') return { trigger: 'opponentCastsInstantOrSorcery' }
  if (lower === 'whenever a player casts an instant or sorcery spell') return { trigger: 'anyPlayerCastsInstantOrSorcery' }
  if (lower === 'whenever you cast a spell from your graveyard') {
    return { trigger: 'spellCast', extra: { cast: { caster: 'you', origin: 'yourGraveyard' } } }
  }
  if (lower === 'whenever a player casts their second spell each turn') {
    return { trigger: 'spellCast', extra: { cast: { caster: 'any', second: true } } }
  }
  if (lower === 'whenever an opponent casts their second spell each turn') {
    return { trigger: 'spellCast', extra: { cast: { caster: 'opponent', second: true } } }
  }
  if (lower === "whenever you cast your first spell during each opponent's turn") {
    return { trigger: 'spellCast', extra: { cast: { caster: 'you', first: true }, triggerCondition: { not: { fact: 'yourTurn' } } } }
  }
  const castTwoColors = /^whenever (you|an opponent|a player) casts? (?:a|an) (white|blue|black|red|green) or (white|blue|black|red|green) spell$/i.exec(h)
  if (castTwoColors) {
    const casterRaw = castTwoColors[1].toLocaleLowerCase('en')
    const caster = casterRaw === 'you' ? 'you' : casterRaw === 'an opponent' ? 'opponent' : 'any'
    const cMap = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }
    return {
      trigger: 'spellCast',
      extra: { cast: { caster, where: { anyOf: [{ hasColor: cMap[castTwoColors[2].toLocaleLowerCase('en')] }, { hasColor: cMap[castTwoColors[3].toLocaleLowerCase('en')] }] } } },
    }
  }
  if (lower === 'whenever you cast a spell with mana value 4 or greater') return { trigger: 'youCastSpellManaValue4OrMore' }
  if (lower === 'whenever you cast a spell with mana value 5 or greater') return { trigger: 'youCastSpellManaValue5OrMore' }
  const castMv = /^whenever (you|an opponent|a player) casts? (?:a|an) (.+?)?\s*spell with mana value (\d+) or (greater|less)$/i.exec(h)
  if (castMv) {
    const casterRaw = castMv[1].toLocaleLowerCase('en')
    const caster = casterRaw === 'you' ? 'you' : casterRaw === 'an opponent' ? 'opponent' : 'any'
    const n = Number(castMv[3])
    const mvKey = castMv[4].toLocaleLowerCase('en') === 'greater' ? 'manaValueAtLeast' : 'manaValueAtMost'
    const baseFilter = castMv[2]?.trim() ? parseObjectFilter(castMv[2].trim(), { allowCardWord: true }) : {}
    if (baseFilter) {
      return { trigger: 'spellCast', extra: { cast: { caster, where: { ...baseFilter, [mvKey]: n } } } }
    }
  }
  const castSpec = /^whenever (you|an opponent|a player) casts? (?:a|an) (.+?) spell$/i.exec(h)
  if (castSpec) {
    const casterRaw = castSpec[1].toLocaleLowerCase('en')
    const caster = casterRaw === 'you' ? 'you' : casterRaw === 'an opponent' ? 'opponent' : 'any'
    const rawKind = castSpec[2].trim()
    const colorMap = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }
    const lowerKind = rawKind.toLocaleLowerCase('en')
    const nonColor = /^non(white|blue|black|red|green)$/.exec(lowerKind)
    const filter = colorMap[lowerKind]
      ? { hasColor: colorMap[lowerKind] }
      : nonColor ? { not: { hasColor: colorMap[nonColor[1]] } }
      : lowerKind === 'multicolored' ? { multicolored: true }
      : lowerKind === 'colorless' ? { colorless: true }
      : lowerKind === 'noncreature' ? { not: { types: ['Creature'] } }
      : parseObjectFilter(rawKind, { allowCardWord: true })
    if (filter && Object.keys(filter).length > 0) {
      return { trigger: 'spellCast', extra: { cast: { caster, where: filter } } }
    }
  }

  // --- Player action & misc family triggers ---
  if (lower === 'whenever you commit a crime') {
    return { trigger: 'youCommitCrime', extra: { crime: {} } }
  }
  if (lower === 'whenever one or more cards leave your graveyard') {
    return { trigger: 'cardsLeaveGraveyard', extra: { leftGraveyard: {} } }
  }
  if (new RegExp(`^whenever one or more \\+1\\/\\+1 counters are put on ${SELF_NOUN}$`, 'i').test(lower)) {
    return { trigger: 'countersPutOnSelf', extra: { countersPut: { counterType: '+1/+1' } } }
  }
  if (lower === 'whenever you gain life') return { trigger: 'youGainLife', effectCtx: { eventLifeGained: true } }
  if (lower === 'whenever you lose life') return { trigger: 'youLoseLife' }
  if (lower === 'whenever an opponent loses life') return { trigger: 'opponentLosesLife' }
  if (lower === 'whenever you draw a card') return { trigger: 'youDrawCard' }
  if (lower === 'whenever an opponent draws a card') return { trigger: 'opponentDrawsCard', effectCtx: { defaultEventPlayer: 'eventPlayer' } }
  if (lower === 'whenever a player draws a card') return { trigger: 'anyPlayerDrawsCard', effectCtx: { defaultEventPlayer: 'eventPlayer' } }
  if (lower === 'whenever you draw your second card each turn') return { trigger: 'youDrawSecondCardEachTurn' }
  if (lower === 'whenever an opponent draws their second card each turn') return { trigger: 'opponentDrawsSecondCardEachTurn' }
  if (lower === 'whenever a player draws their second card each turn') return { trigger: 'playerDrawsSecondCardEachTurn' }
  if (lower === 'whenever you discard a card') return { trigger: 'youDiscardCard' }
  if (lower === 'whenever an opponent discards a card') return { trigger: 'opponentDiscardsCard', effectCtx: { defaultEventPlayer: 'eventPlayer' } }
  if (lower === 'when a spell or ability an opponent controls causes you to discard this card') {
    return { trigger: 'selfDiscardedByOpponent' }
  }
  const discFiltered = /^whenever (you|an opponent|a player) discards? (?:a|an) (.+?) card$/i.exec(h)
  if (discFiltered) {
    const who = discFiltered[1].toLocaleLowerCase('en')
    const player = who === 'you' ? 'you' : who === 'an opponent' ? 'opponent' : 'any'
    const where = parseObjectFilter(discFiltered[2], { allowCardWord: true })
    if (where && Object.keys(where).length > 0) {
      return { trigger: 'cardDiscarded', extra: { discarded: { player, where } } }
    }
  }
  if (lower === 'whenever you scry') return { trigger: 'youScry' }
  if (lower === 'whenever you surveil') return { trigger: 'youSurveil' }
  if (lower === 'whenever you scry or surveil') return { multiTriggers: [{ trigger: 'youScry' }, { trigger: 'youSurveil' }] }
  if (lower === 'whenever you cycle a card') return { trigger: 'youCycleCard' }
  if (lower === 'whenever a player cycles a card') return { trigger: 'anyPlayerCyclesCard' }
  if (lower === 'whenever you cycle or discard a card') return { trigger: 'youDiscardCard' }

  // --- Sacrifice triggers ("Whenever you/a player sacrifices a/an <filter>") ---
  const sacTrig = /^whenever (you|a player|an opponent) sacrifices? (?:a|an|another) (.+)$/i.exec(h)
  if (sacTrig) {
    const who = sacTrig[1].toLocaleLowerCase('en')
    const isAnother = /^whenever (?:you|a player|an opponent) sacrifices? another /i.test(h)
    const filter = parseObjectFilter(sacTrig[2])
    if (filter && Object.keys(filter).length > 0) {
      const where = {
        ...filter,
        ...(who === 'you' ? { controller: 'you' } : who === 'an opponent' ? { controller: 'opponents' } : {}),
        ...(isAnother ? { another: true } : {}),
      }
      return { trigger: 'permanentSacrificed', extra: { sacrificed: { where } } }
    }
  }

  return null
}

const ROMAN_TO_CHAPTER = Object.freeze({
  I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7,
})

/**
 * Parse a Saga chapter ability line ("I — ...", "I, II — ...", "III — ...").
 * Returns `{ consumed, abilities: [{ kind: 'chapter', chapters, ... }] }` or `null`.
 */
export function tryParseChapterAt(lines, startIndex, ctx) {
  if (!ctx.isPermanent || !/\bSaga\b/i.test(ctx.typeLine)) return null
  const rawLine = lines[startIndex]?.trim() ?? ''
  const m = /^([IVX]+(?:,\s*[IVX]+)*)\s+—\s+(.+)$/.exec(rawLine)
  if (!m) return null
  const chapters = m[1].split(/,\s*/).map((r) => ROMAN_TO_CHAPTER[r.trim()])
  if (chapters.length === 0 || chapters.some((c) => !c)) return null
  const body = m[2].trim()

  if (/^choose (?:one|two|one or both|one or more)\s*[—-]$/i.test(body)) {
    const modalLines = [body]
    let idx = startIndex + 1
    while (idx < lines.length && lines[idx].trim().startsWith('•')) {
      modalLines.push(lines[idx])
      idx += 1
    }
    const compiledModal = compileModalBlock(modalLines, ctx)
    if (!compiledModal) return null
    return { consumed: idx - startIndex, abilities: [{ kind: 'chapter', chapters, ...compiledModal }] }
  }

  const compiled = compileEffectBlock(body, ctx)
  if (!compiled) return null
  return {
    consumed: 1,
    abilities: [{
      kind: 'chapter',
      chapters,
      ...(compiled.targets ? { targets: compiled.targets } : {}),
      effect: compiled.effect,
    }],
  }
}

/**
 * Attempt to parse a triggered ability starting at `lines[startIndex]`.
 * May consume multiple lines if modal (`When this creature enters, choose one —` + bullet lines).
 * Returns `{ consumed, abilities }` or `null`.
 */
export function tryParseTriggerAt(lines, startIndex, ctx) {
  const rawLine = lines[startIndex]
  const stripped = stripAbilityWord(rawLine)

  // Exert as it attacks: "You may exert this creature as it attacks. When you do, <effect>."
  const exertMatch = new RegExp(`^you may exert ${SELF_NOUN} as it attacks\\.\\s+when you do,\\s+(.+)$`, 'i').exec(normalizeSelfRef(stripped, ctx))
  if (exertMatch && ctx.isPermanent) {
    const compiledExert = compileEffectBlock(exertMatch[1].trim(), ctx)
    if (compiledExert) {
      return {
        consumed: 1,
        abilities: [
          { kind: 'static', affected: 'self', mayExertAsAttacks: true },
          {
            kind: 'triggered',
            trigger: 'creatureExerted',
            exerted: { self: true },
            ...(compiledExert.targets ? { targets: compiledExert.targets } : {}),
            effect: compiledExert.effect,
          },
        ],
      }
    }
  }

  if (!/^(?:When|Whenever|At the beginning of)\b/i.test(stripped)) return null

  const commaIdx = stripped.indexOf(',')
  if (commaIdx === -1) return null

  const headerText = stripped.slice(0, commaIdx).trim()
  let bodyText = stripped.slice(commaIdx + 1).trim()
  if (!bodyText) return null

  // CR 603.4 Intervening-if triggers: parse ", if <cond>, <effect>" and emit BOTH
  // trigger.condition AND a resolution-time `if` guard inside effectProgram!
  let interveningCond = null
  let specialTriggerOverride = null
  let explicitZone = null
  if (/^if\s+/i.test(bodyText)) {
    const ifComma = bodyText.indexOf(',')
    if (ifComma === -1) return null
    const condRaw = bodyText.slice(3, ifComma).trim()
    bodyText = bodyText.slice(ifComma + 1).trim()
    if (!bodyText) return null
    const condLower = normalizeSelfRef(condRaw, ctx).toLocaleLowerCase('en')
    if (condLower === 'you cast it') {
      specialTriggerOverride = 'selfEntersCast'
    } else if (condLower === 'you cast it from your hand') {
      specialTriggerOverride = 'selfEntersCastFromHand'
    } else if (new RegExp(`^${SELF_NOUN} is in your graveyard$`, 'i').test(condLower)) {
      explicitZone = 'graveyard'
    } else {
      interveningCond = parseInterveningCondition(condRaw)
      if (!interveningCond) return null
    }
  }

  // Strip trailing "This ability triggers only once each turn."
  let oncePerTurn = false
  if (/\s*This ability triggers only once each turn\.$/i.test(bodyText)) {
    oncePerTurn = true
    bodyText = bodyText.replace(/\s*This ability triggers only once each turn\.$/i, '').trim()
  }

  const parsedHeader = parseTriggerHeader(headerText, ctx)
  if (!parsedHeader) return null
  if (specialTriggerOverride) {
    if (parsedHeader.trigger !== 'selfEnters') return null
    parsedHeader.trigger = specialTriggerOverride
  }

  const effectCtx = { ...ctx, ...(parsedHeader.effectCtx ?? {}) }

  // Modal trigger? ("When this creature enters, choose one —" followed by `• ...` lines)
  if (/^choose (?:one|two|one or both|one or more)\s*[—-]$/i.test(bodyText)) {
    const modalLines = [bodyText]
    let idx = startIndex + 1
    while (idx < lines.length && lines[idx].trim().startsWith('•')) {
      modalLines.push(lines[idx])
      idx += 1
    }
    const compiledModal = compileModalBlock(modalLines, effectCtx)
    if (!compiledModal) return null
    const isGraveyardZoneTrigger = explicitZone === 'graveyard'
      || modalLines.some((line) => /\breturn this card from your graveyard\b/i.test(line))
    const wrapModalIf = (modal) => interveningCond
      ? {
        ...modal,
        modes: modal.modes.map((mode) => ({
          ...mode,
          effect: mode.effect.map((instr) => ({
            ...instr,
            program: [{ do: 'if', condition: structuredClone(interveningCond), then: instr.program }],
          })),
        })),
      }
      : modal
    const triggerList = parsedHeader.multiTriggers ?? [parsedHeader]
    const abilities = []
    for (const t of triggerList) {
      const tCtx = { ...ctx, ...(parsedHeader.effectCtx ?? {}), ...(t.effectCtx ?? {}) }
      const tModal = t.effectCtx ? compileModalBlock(modalLines, tCtx) : compiledModal
      if (!tModal) return null
      abilities.push({
        kind: 'triggered',
        trigger: t.trigger,
        ...(t.extra ?? {}),
        ...(isGraveyardZoneTrigger ? { zone: 'graveyard' } : {}),
        ...(interveningCond ? { condition: structuredClone(interveningCond) } : {}),
        ...(oncePerTurn ? { oncePerTurn: true } : {}),
        ...wrapModalIf(tModal),
      })
    }
    return { consumed: idx - startIndex, abilities }
  }

  const stateLabel = parsedHeader.trigger === 'stateCondition'
    ? rawLine.trim().replace(/\bthis (?:creature|permanent|enchantment|artifact)\b/gi, ctx.cardName || 'this creature')
    : null
  const compiled = compileEffectBlock(bodyText, effectCtx, { labelOverride: stateLabel })
  if (!compiled) return null

  const finalEffect = interveningCond
    ? compiled.effect.map((instr) => ({
      ...instr,
      program: [{ do: 'if', condition: structuredClone(interveningCond), then: instr.program }],
    }))
    : compiled.effect

  const triggerList = parsedHeader.multiTriggers ?? [parsedHeader]
  const isGraveyardZoneTrigger = explicitZone === 'graveyard' || /\breturn this card from your graveyard\b/i.test(bodyText)
  const abilities = []
  for (const t of triggerList) {
    const tCtx = { ...ctx, ...(parsedHeader.effectCtx ?? {}), ...(t.effectCtx ?? {}) }
    const tCompiled = t.effectCtx ? compileEffectBlock(bodyText, tCtx, { labelOverride: stateLabel }) : compiled
    if (!tCompiled) return null
    const tFinalEffect = interveningCond
      ? tCompiled.effect.map((instr) => ({
        ...instr,
        program: [{ do: 'if', condition: structuredClone(interveningCond), then: instr.program }],
      }))
      : tCompiled.effect
    abilities.push({
      kind: 'triggered',
      trigger: t.trigger,
      ...(t.extra ?? {}),
      ...(isGraveyardZoneTrigger ? { zone: 'graveyard' } : {}),
      ...(interveningCond ? { condition: structuredClone(interveningCond) } : {}),
      ...(oncePerTurn ? { oncePerTurn: true } : {}),
      ...(tCompiled.targets ? { targets: tCompiled.targets } : {}),
      effect: tFinalEffect,
    })
  }
  return { consumed: 1, abilities }
}

function parseInterveningCondition(condRaw) {
  const lower = condRaw.trim().toLocaleLowerCase('en')
  if (/^(?:it|he|she|they|this creature|this permanent) was kicked$/.test(lower)) {
    return { costPaid: 'kicker' }
  }
  if (lower === 'no spells were cast last turn') {
    return { compare: { spellsCastLastTurn: 'all' }, is: 'eq', to: 0 }
  }
  if (lower === 'a player cast two or more spells last turn') {
    return { compare: { spellsCastLastTurn: 'mostByAPlayer' }, is: 'gte', to: 2 }
  }
  if (lower === 'a creature died this turn') {
    return { compare: { watcher: 'creaturesDiedThisTurn' }, is: 'gte', to: 1 }
  }
  if (lower === 'you attacked this turn') {
    return { compare: { watcher: 'attackersDeclaredThisTurn', player: 'you' }, is: 'gte', to: 1 }
  }
  if (lower === 'a permanent you controlled left the battlefield this turn'
    || lower === 'a permanent left the battlefield under your control this turn') {
    return { fact: 'permanentLeftBattlefieldThisTurn' }
  }
  if (lower === 'you descended this turn') {
    return { fact: 'descendedThisTurn' }
  }
  if (lower === 'you gained life this turn') {
    return { compare: { watcher: 'lifeGainedThisTurn', player: 'you' }, is: 'gte', to: 1 }
  }
  const gainedN = /^you gained (\d+) or more life this turn$/i.exec(lower)
  if (gainedN) {
    return { compare: { watcher: 'lifeGainedThisTurn', player: 'you' }, is: 'gte', to: Number(gainedN[1]) }
  }
  if (lower === 'an opponent lost life this turn') {
    return { compare: { watcher: 'lifeLostThisTurn', players: 'opponents' }, is: 'gte', to: 1 }
  }
  if (lower === 'you have no cards in hand') {
    return { compare: { handSize: 'you' }, is: 'eq', to: 0 }
  }
  return parseStaticCondition(condRaw)
}
