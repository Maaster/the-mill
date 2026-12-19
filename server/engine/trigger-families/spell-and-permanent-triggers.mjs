// Spell, activation, targeting, land-play, tapping, phasing, transform, and
// enchanted-player trigger families.
import { OBJECT_FILTER } from '../filters.mjs'

const TARGET_CONTROLLERS = Object.freeze({
  you: { filterEventController: 'controller' },
  opponent: { filterEventController: 'opponent' },
  any: {},
})

const TAP_PLAYER_FILTERS = Object.freeze({
  you: { filterEventController: 'controller' },
  opponent: { filterEventController: 'opponent' },
  notActive: { filterEventNotActivePlayer: true },
  any: {},
})

const ENCHANTED_PLAYER_STEP_EVENTS = {
  upkeep: 'turn-upkeep-begins',
  drawStep: 'draw-step-begins',
  endStep: 'turn-end-step-begins',
  beginCombat: 'beginning-of-combat',
  draws: 'card-drawn',
  losesGame: 'player-lost',
  postcombatMain: 'second-main-phase-begins',
}

export default [
  // SC1: "Whenever you (an opponent, a player) cast <a spell matching a filter>".
  {
    trigger: 'spellCast',
    field: 'cast',
    events(cast) {
      return [{ eventType: 'spell-cast',
        ...(cast.caster === 'you' ? { filterEventController: 'controller' } : {}),
        ...(cast.caster === 'opponent' ? { filterEventController: 'opponent' } : {}),
        ...(cast.caster === 'chosenPlayer' ? { filterEventController: 'chosenPlayer' } : {}),
        ...(cast.where ? { filterSpellCard: structuredClone(cast.where) } : {}),
        ...(cast.first ? { filterEventSpellNumberThisTurn: 1 } : {}),
        ...(cast.second ? { filterEventSpellNumberThisTurn: 2 } : {}),
        ...(cast.number ? { filterEventSpellNumberThisTurn: cast.number } : {}),
        ...(cast.notFirst ? { filterEventSpellNumberAtLeast: 2 } : {}),
        ...(cast.notActivePlayer ? { filterEventNotActivePlayer: true } : {}),
        ...(cast.activePlayer ? { filterEventActivePlayer: true } : {}),
        ...(cast.targets === 'creature' ? { filterSpellTargetsCreature: true } : {}),
        ...(cast.targets === 'creatureYouControl' ? { filterSpellTargetsCreature: 'controller' } : {}),
        ...(cast.targetsOnly !== undefined ? { filterSpellTargetsOnly: structuredClone(cast.targetsOnly) } : {}),
        ...(cast.targetsAny !== undefined ? { filterSpellTargetsAny: structuredClone(cast.targetsAny) } : {}),
        ...(cast.origin === 'yourGraveyard' ? { filterEventSpellFromGraveyard: 'owner' } : {}),
        ...(cast.origin === 'graveyard' ? { filterEventSpellFromGraveyard: 'any' } : {}),
        ...(cast.origin === 'exile' ? { filterEventSpellFromZone: 'exile' } : {}),
        ...(cast.origin === 'hand' ? { filterEventSpellFromZone: 'hand' } : {}),
        ...(cast.origin === 'yourLibrary' ? { filterEventSpellFromZone: 'yourLibrary' } : {}),
        ...(cast.origin === 'notHand' ? { filterEventSpellNotFromHand: true } : {}),
        ...(cast.adventure === 'spell' ? { filterEventAdventureSpell: true } : {}),
        ...(cast.adventure === 'card' ? { filterEventSpellHasAdventure: true } : {}),
        ...(Number.isSafeInteger(cast.minTargets) ? { requiresEventTargetCountAtLeast: cast.minTargets } : {}),
        ...(Number.isSafeInteger(cast.exactTargets) ? { requiresEventExactTargetCount: cast.exactTargets } : {}),
        ...(cast.notFirstMatching === true ? { requiresNotFirstMatchingSpellThisTurn: true } : {}),
        ...(cast.treasureManaSpent ? { requiresTreasureManaSpent: true } : {}),
        ...(cast.manaFromSource ? { requiresManaFromSource: true } : {}),
        ...(cast.assistedByAnotherPlayer ? { requiresAssistedByAnotherPlayer: true } : {}) }]
    },
    valid(cast) {
      const { caster, where, first, second, number, notFirst, notFirstMatching, exactTargets, targets, notActivePlayer, activePlayer, origin, adventure, minTargets, treasureManaSpent, manaFromSource, assistedByAnotherPlayer, targetsOnly, targetsAny, ...rest } = cast ?? {}
      const counts = [first, second, number, notFirst, notFirstMatching].filter((value) => value !== undefined).length
      return !Object.keys(rest).length && ['you', 'opponent', 'any', 'chosenPlayer'].includes(caster) && (first === undefined || first === true)
        && (second === undefined || second === true) && (notFirst === undefined || notFirst === true)
        && (notFirstMatching === undefined || notFirstMatching === true)
        && (number === undefined || number === 3) && counts <= 1
        && (notActivePlayer === undefined || notActivePlayer === true && caster !== 'you')
        && (activePlayer === undefined || activePlayer === true)
        && (targets === undefined || targets === 'creature' || targets === 'creatureYouControl')
        && (origin === undefined || ['yourGraveyard', 'graveyard', 'exile', 'yourLibrary', 'notHand', 'hand'].includes(origin))
        && (adventure === undefined || adventure === 'spell' || adventure === 'card')
        && (minTargets === undefined || Number.isSafeInteger(minTargets) && minTargets >= 1 && minTargets <= 20)
        && (exactTargets === undefined || Number.isSafeInteger(exactTargets) && exactTargets >= 1 && exactTargets <= 20)
        && (treasureManaSpent === undefined || treasureManaSpent === true)
        && (manaFromSource === undefined || manaFromSource === true)
        && (assistedByAnotherPlayer === undefined || assistedByAnotherPlayer === true)
        && (where === undefined || OBJECT_FILTER.check(where, 'where') === null)
        && (targetsOnly === undefined || targetsOnly === 'source' || OBJECT_FILTER.check(targetsOnly, 'targetsOnly') === null)
        && (targetsAny === undefined || targetsAny === 'source' || OBJECT_FILTER.check(targetsAny, 'targetsAny') === null)
    },
    invalid: 'invalid cast trigger',
  },
  // P6.3C: "Whenever a spell you've cast is countered" (Multani's Presence).
  {
    trigger: 'spellCountered',
    field: 'countered',
    events(spec) {
      return [{
        eventType: 'spell-countered',
        filterSpellCounteredController: spec.player ?? 'you',
        ...(spec.mustBeCast === true ? { filterSpellCounteredCastOnly: true } : {}),
      }]
    },
    valid(spec) {
      const { player, mustBeCast, ...rest } = spec ?? {}
      if (Object.keys(rest).length > 0) return false
      if (player !== undefined && !['you', 'opponent', 'any'].includes(player)) return false
      if (mustBeCast !== undefined && mustBeCast !== true) return false
      return true
    },
    invalid: 'invalid spellCountered trigger',
  },
  // CW5 / RW5 / O21J / T6 / A4E / B27 / P6.2B: "Whenever a player activates an ability...".
  {
    trigger: 'abilityActivated',
    field: 'activated',
    events(activated) {
      return [{ eventType: 'activated-ability-activated',
        ...(activated.activator === 'you' ? { filterEventController: 'controller' } : {}),
        ...(activated.activator === 'opponent' ? { filterEventController: 'opponent' } : {}),
        ...(activated.permanent || activated.anyZone ? { filterBattlefieldCard: structuredClone(activated.where ?? {}) } : {}),
        ...(activated.anyZone === true ? { filterEventSourceAnyZone: true } : {}),
        ...(activated.kind === 'nonMana' ? { requiresNonManaAbility: true } : {}),
        ...(activated.kind === 'exhaust' ? { requiresExhaustAbility: true } : {}),
        ...(activated.kind === 'withoutTapCost' ? { requiresNoTapCostAbility: true } : {}),
        ...(activated.kind === 'loyalty' ? { requiresLoyaltyAbility: true } : {}),
        ...(activated.kind === 'boast' ? { requiresBoastAbility: true } : {}),
        ...(activated.kind === 'ninjutsu' ? { requiresNinjutsuAbility: true } : {}),
        ...(activated.kind === 'powerUp' ? { requiresPowerUpAbility: true } : {}),
        ...(Number.isSafeInteger(activated.minLoyaltyRemoved) ? { requiresMinLoyaltyRemoved: activated.minLoyaltyRemoved } : {}),
        ...(activated.hasXInCost === true ? { requiresHasXInCost: true } : {}),
        ...(activated.controlledByActivator === true ? { requiresSourceControlledByActivator: true } : {}) }]
    },
    valid(activated) {
      const { activator, kind, permanent, anyZone, where, controlledByActivator, minLoyaltyRemoved, hasXInCost, ...rest } = activated ?? {}
      return !Object.keys(rest).length && (permanent === undefined || permanent === true) && (anyZone === undefined || anyZone === true) && ['you', 'opponent', 'any'].includes(activator)
        && (controlledByActivator === undefined || (controlledByActivator === true && permanent === true))
        && (hasXInCost === undefined || hasXInCost === true)
        && (where === undefined || (permanent === true || anyZone === true) && OBJECT_FILTER.check(where, 'where') === null)
        && (minLoyaltyRemoved === undefined || (kind === 'loyalty' && Number.isSafeInteger(minLoyaltyRemoved) && minLoyaltyRemoved >= 1 && minLoyaltyRemoved <= 99))
        && (kind === 'any' || kind === 'nonMana' || kind === 'loyalty' || kind === 'withoutTapCost' || kind === 'boast' || kind === 'ninjutsu' || kind === 'powerUp' || (kind === 'exhaust' && activator === 'you'))
    },
    invalid: 'invalid ability-activated trigger',
  },
  // TM1 / B17: "Whenever <permanent / you / creature spell> becomes the target of a spell or ability".
  {
    trigger: 'becomesTarget',
    field: 'targeted',
    events(targeted) {
      const kinds = targeted.by === 'spell' ? ['spell-targeted'] : targeted.by === 'activatedAbility' ? ['ability-targeted'] : ['spell-targeted', 'ability-targeted']
      const objects = [
        ...(targeted.self ? [{ filterTargetIsSource: true }] : []),
        ...(targeted.attached ? [{ filterTargetCardId: 'attachedCreature' }] : []),
        ...(targeted.where ? [{ filterTargetBattlefieldCard: structuredClone(targeted.where) }] : []),
        ...(targeted.you ? [{ filterEventTargetSeat: 'controller' }] : []),
        ...(targeted.creatureSpellYouControl ? [{ filterTargetCreatureSpellController: 'controller' }] : []),
      ]
      return kinds.flatMap((eventType) => objects.map((object) => ({ eventType, ...object,
        ...TARGET_CONTROLLERS[targeted.controller],
        ...(targeted.instantOrSorcery ? { filterSpellType: 'instant-or-sorcery' } : {}),
        ...(targeted.aura ? { filterSpellType: 'aura' } : {}),
        ...(targeted.by === 'activatedAbility' ? { filterTargetingStackKind: 'activatedAbility' } : {}),
        ...(targeted.targetsOnly !== undefined ? { filterSpellTargetsOnly: structuredClone(targeted.targetsOnly) } : {}),
        ...(targeted.oncePerBatch === true ? { filterOncePerBatch: true } : {}) })))
    },
    valid(targeted) {
      const { by, controller, instantOrSorcery, aura, self, attached, where, you, creatureSpellYouControl, targetsOnly, oncePerBatch, ...rest } = targeted ?? {}
      const objects = [self, attached, where, you, creatureSpellYouControl].filter((value) => value !== undefined).length
      return !Object.keys(rest).length && ['spell', 'spellOrAbility', 'activatedAbility'].includes(by)
        && (targetsOnly === undefined || targetsOnly === 'source' || OBJECT_FILTER.check(targetsOnly, 'targetsOnly') === null)
        && (oncePerBatch === undefined || oncePerBatch === true)
        && Object.hasOwn(TARGET_CONTROLLERS, controller)
        && (instantOrSorcery === undefined || instantOrSorcery === true && by === 'spell')
        && (aura === undefined || aura === true && by === 'spell')
        && !(instantOrSorcery === true && aura === true)
        && (self === undefined || self === true) && (attached === undefined || attached === true)
        && (you === undefined || you === true)
        && (creatureSpellYouControl === undefined || creatureSpellYouControl === true)
        && objects >= 1 && (objects === 1 || (objects === 2 && (you === true || creatureSpellYouControl === true) && where !== undefined))
        && (where === undefined || OBJECT_FILTER.check(where, 'where') === null)
    },
    invalid: 'invalid becomes-target trigger',
  },
  // TT4: "Whenever you (an opponent, a player) play a land [matching a filter]" (305.1).
  {
    trigger: 'landPlayed',
    field: 'played',
    events(played) {
      return [{ eventType: 'land-played',
        ...(played.player === 'you' ? { filterEventController: 'controller' } : {}),
        ...(played.player === 'opponent' ? { filterEventController: 'opponent' } : {}),
        ...(played.origin === 'exile' ? { filterEventSpellFromZone: 'exile' } : {}),
        ...(played.where ? { filterEnteringCard: structuredClone(played.where) } : {}) }]
    },
    valid(played) {
      const { player, origin, where, ...rest } = played ?? {}
      return !Object.keys(rest).length && ['you', 'opponent', 'any'].includes(player)
        && (origin === undefined || origin === 'exile')
        && (where === undefined || OBJECT_FILTER.check(where, 'where') === null)
    },
    invalid: 'invalid land-played trigger',
  },
  // P6.2C: "Whenever a player (or you) plays a card exiled with this permanent".
  {
    trigger: 'playedExiledWithSource',
    field: 'exiledPlay',
    events(spec) {
      const controllerFilter = spec.player === 'you' ? { filterEventController: 'controller' }
        : spec.player === 'opponent' ? { filterEventController: 'opponent' } : {}
      return [
        { eventType: 'spell-cast', filterEventExiledWithSource: true, ...controllerFilter },
        { eventType: 'land-played', filterEventExiledWithSource: true, ...controllerFilter },
      ]
    },
    valid(spec) {
      const { player, ...rest } = spec ?? {}
      return !Object.keys(rest).length && ['you', 'opponent', 'any'].includes(player)
    },
    invalid: 'invalid playedExiledWithSource trigger',
  },
  // TV2: "Whenever a <permanent> becomes tapped (untapped)" and "taps a <permanent> for mana".
  {
    trigger: 'permanentTapped',
    field: 'tapped',
    events(tapped) {
      if (tapped.event !== 'tappedForMana') {
        return [{ eventType: tapped.event === 'tapped' ? 'permanent-became-tapped' : 'permanent-became-untapped',
          filterEventPermanent: structuredClone(tapped.where),
          ...(tapped.byYou === true ? { filterTappedByController: true } : {}) }]
      }
      return [{ eventType: 'mana-produced', requiresPermanentTappedForMana: true, ...TAP_PLAYER_FILTERS[tapped.player],
        filterManaSource: tapped.self ? 'self' : structuredClone(tapped.where) }]
    },
    valid(tapped) {
      const { event, where, player, self, byYou, ...rest } = tapped ?? {}
      if (Object.keys(rest).length) return false
      if (event === 'tapped' || event === 'untapped') {
        return player === undefined && self === undefined
          && (byYou === undefined || (byYou === true && event === 'tapped'))
          && where !== undefined && OBJECT_FILTER.check(where, 'where') === null
      }
      return event === 'tappedForMana' && Object.hasOwn(TAP_PLAYER_FILTERS, player)
        && (self === true ? where === undefined && player === 'you'
          : self === undefined && where !== undefined && OBJECT_FILTER.check(where, 'where') === null)
    },
    invalid: 'invalid tapped trigger',
  },
  // B31: "Whenever one or more <permanents> become tapped" (Deeproot Pilgrimage).
  {
    trigger: 'permanentsTappedTogether',
    field: 'tappedTogether',
    events(value) {
      return [{ eventType: 'permanent-became-tapped', filterEventPermanent: structuredClone(value.where), filterOncePerBatch: true }]
    },
    valid(value) {
      const { where, ...rest } = value ?? {}
      return !Object.keys(rest).length && where !== undefined && OBJECT_FILTER.check(where, 'where') === null
    },
    invalid: 'invalid tapped-together trigger',
  },
  // B3: "Whenever this permanent phases in (out)" and "whenever <a permanent> phases in" (702.26).
  {
    trigger: 'permanentPhases',
    field: 'phases',
    events(phases) {
      return [{ eventType: phases.direction === 'in' ? 'permanent-phased-in' : 'permanent-phased-out',
        ...(phases.self === true ? { filterCardId: 'sourceCard' } : { filterEventPermanent: structuredClone(phases.where) }) }]
    },
    valid(phases) {
      const { direction, self, where, ...rest } = phases ?? {}
      if (Object.keys(rest).length || !['in', 'out'].includes(direction)) return false
      return self === true ? where === undefined
        : self === undefined && direction === 'in' && where !== undefined && OBJECT_FILTER.check(where, 'where') === null
    },
    invalid: 'invalid phasing trigger',
  },
  // P6.2E: "Whenever a permanent you control transforms [into a non-Human creature]".
  {
    trigger: 'permanentTransforms',
    field: 'transforms',
    events(spec) {
      const controllerFilter = spec.player === 'you' ? { filterEventController: 'controller' }
        : spec.player === 'opponent' ? { filterEventController: 'opponent' } : {}
      return [{
        eventType: 'permanent-transformed',
        ...controllerFilter,
        ...(spec.where ? { filterBattlefieldCard: spec.where } : {}),
      }]
    },
    valid(spec) {
      const { player, where, ...rest } = spec ?? {}
      if (Object.keys(rest).length > 0) return false
      if (player !== undefined && !['you', 'opponent', 'any'].includes(player)) return false
      if (where !== undefined && OBJECT_FILTER.check(where, 'transforms.where') !== null) return false
      return true
    },
    invalid: 'invalid permanentTransforms trigger',
  },
  // AP1 / B23: triggers of an Aura attached to a player.
  {
    trigger: 'enchantedPlayer',
    field: 'enchantedPlayer',
    events(value) {
      if (ENCHANTED_PLAYER_STEP_EVENTS[value.event]) return [{ eventType: ENCHANTED_PLAYER_STEP_EVENTS[value.event], filterEnchantedPlayer: 'seat' }]
      if (value.event === 'casts') {
        return [{ eventType: 'spell-cast', filterEnchantedPlayer: 'seat',
          ...(value.where ? { filterSpellCard: structuredClone(value.where) } : {}),
          ...(value.notFirst ? { filterEventSpellNumberAtLeast: 2 } : {}) },
        ...(value.orCopies ? [{ eventType: 'spell-copied', filterEnchantedPlayer: 'seat' }] : [])]
      }
      if (value.event === 'attacked') {
        return [{ eventType: 'attackers-declared-one-target',
          ...(value.defender ? { filterEnchantedPlayer: 'defender', filterAttackedTarget: 'playerOrPlaneswalker' } : { filterEnchantedPlayer: 'targetSeat' }),
          ...(value.by === 'you' ? { filterEventController: 'controller' } : {}),
          ...(value.once ? { filterOncePerBatch: true } : {}) }]
      }
      if (value.event === 'attacks') {
        return [{ eventType: 'attackers-declared-one-target', filterEnchantedPlayer: 'seat', filterAttackedTarget: 'playerOrPlaneswalker',
          filterEventAttacksController: true, ...(value.once ? { filterOncePerBatch: true } : {}) }]
      }
      return [{ eventType: 'creature-attacks', filterEnchantedPlayer: 'targetSeat' }]
    },
    valid(value) {
      const { event, where, notFirst, orCopies, by, defender, once, ...rest } = value ?? {}
      if (Object.keys(rest).length || once !== undefined && once !== true) return false
      if (event === 'attacks') return defender === 'youOrYourPlaneswalker' && [where, notFirst, orCopies, by].every((entry) => entry === undefined)
      if (defender !== undefined && !(event === 'attacked' && defender === 'playerOrPlaneswalker')) return false
      if (once !== undefined && event !== 'attacked') return false
      if (event === 'casts') {
        return (where === undefined || OBJECT_FILTER.check(where, 'where') === null)
          && (notFirst === undefined || notFirst === true) && (orCopies === undefined || orCopies === true) && by === undefined
      }
      if (where !== undefined || notFirst !== undefined || orCopies !== undefined) return false
      if (event === 'attacked') return by === undefined || by === 'you'
      return by === undefined && (Boolean(ENCHANTED_PLAYER_STEP_EVENTS[event]) || event === 'creatureAttacks')
    },
    invalid: 'invalid enchanted-player trigger',
  },
]
