// Combat trigger families: attacks, declared attackers, blocking, and exert.
import { OBJECT_FILTER } from '../filters.mjs'

export default [
  // AT1: "Whenever <a creature matching a filter> attacks (you / you or a planeswalker you control / one of your opponents)".
  {
    trigger: 'permanentAttacks',
    field: 'attacks',
    events(attacks) {
      return [{ eventType: 'creature-attacks', filterBattlefieldCard: structuredClone(attacks.where),
        ...(attacks.defender ? { filterAttackedDefender: attacks.defender } : {}) }]
    },
    valid(attacks) {
      const { where, defender, ...rest } = attacks ?? {}
      return !Object.keys(rest).length && where !== undefined && OBJECT_FILTER.check(where, 'where') === null
        && (defender === undefined || ['you', 'youOrYourPlaneswalker', 'opponent', 'opponentOrOpponentPlaneswalker', 'battle'].includes(defender))
    },
    invalid: 'invalid attacks trigger',
  },
  // AD1: "Whenever <a player> attacks with one or more (N or more) <creatures matching a filter>".
  {
    trigger: 'attackersDeclared',
    field: 'attacking',
    events(attacking) {
      return [{ eventType: 'attackers-declared',
        ...(attacking.player === 'you' ? { filterEventController: 'controller' } : {}),
        ...(attacking.player === 'opponent' ? { filterEventController: 'opponent' } : {}),
        filterAttackers: { ...(attacking.where ? { where: structuredClone(attacking.where) } : {}),
          ...(attacking.atLeast ? { atLeast: attacking.atLeast } : {}) },
        ...(attacking.defender ? { filterAttackedAnyTarget: attacking.defender } : {}) }]
    },
    valid(attacking) {
      const { player, where, atLeast, defender, ...rest } = attacking ?? {}
      return !Object.keys(rest).length && ['you', 'opponent', 'any'].includes(player)
        && (where === undefined || OBJECT_FILTER.check(where, 'where') === null)
        && (atLeast === undefined || Number.isSafeInteger(atLeast) && atLeast >= 1 && atLeast <= 20)
        && (defender === undefined || defender === 'youOrYourPlaneswalkers' || defender === 'anyPlayer')
    },
    invalid: 'invalid attackers trigger',
  },
  // TR1 / V9A / B22: "Whenever you (an opponent / a player) attack a player [or planeswalker] (with N or more <creatures>)".
  {
    trigger: 'attackersDeclaredOneTarget',
    field: 'attackingTarget',
    events(attacking) {
      if (attacking.player === 'opponent' && attacking.defender === 'yourPlaneswalker') {
        return [{ eventType: 'attackers-declared-one-target', filterEventController: 'opponent',
          filterAttackedTarget: 'yourPlaneswalker',
          ...(attacking.oneOrMore === true ? { filterOncePerBatch: true } : {}),
          filterAttackers: { where: structuredClone(attacking.where), ...(attacking.atLeast ? { atLeast: attacking.atLeast } : {}) } }]
      }
      if (attacking.player === 'opponent') {
        return [{ eventType: 'attackers-declared-one-target', filterEventController: 'opponent', filterEventTargetSeat: 'controller',
          filterAttackedTarget: 'player',
          filterAttackers: { where: structuredClone(attacking.where), ...(attacking.atLeast ? { atLeast: attacking.atLeast } : {}) } }]
      }
      if (attacking.player === 'any' && attacking.defender === 'opponent') {
        return [{ eventType: 'attackers-declared-one-target', filterEventTargetSeat: 'opponent', filterAttackedTarget: 'player',
          ...(attacking.oneOrMore === true ? { filterOncePerBatch: true } : {}),
          filterAttackers: { where: structuredClone(attacking.where), ...(attacking.atLeast ? { atLeast: attacking.atLeast } : {}) } }]
      }
      return [{ eventType: 'attackers-declared-one-target', filterEventController: 'controller',
        filterAttackedTarget: attacking.defender,
        filterAttackers: { where: structuredClone(attacking.where), ...(attacking.atLeast ? { atLeast: attacking.atLeast } : {}) } }]
    },
    valid(attacking) {
      const { player, defender, where, atLeast, oneOrMore, ...rest } = attacking ?? {}
      if (oneOrMore !== undefined && !(oneOrMore === true && (player === 'any' && defender === 'opponent' || player === 'opponent' && defender === 'yourPlaneswalker'))) return false
      return !Object.keys(rest).length && (player === 'you' && ['player', 'playerOrPlaneswalker'].includes(defender)
        || player === 'opponent' && ['you', 'yourPlaneswalker'].includes(defender)
        || player === 'any' && defender === 'opponent')
        && where !== undefined && OBJECT_FILTER.check(where, 'where') === null
        && (atLeast === undefined || Number.isSafeInteger(atLeast) && atLeast >= 2 && atLeast <= 9)
    },
    invalid: 'invalid attacks-one-target trigger',
  },
  // BL1 / A11M: "Whenever this creature blocks / becomes blocked by / a creature becomes blocked".
  {
    trigger: 'blockTrigger',
    field: 'block',
    events(block) {
      const where = block.where ? structuredClone(block.where) : undefined
      if (block.kind === 'selfBlocks') {
        return [{ eventType: 'creature-blocks-creature', filterCardId: 'sourceCard', ...(where ? { filterTargetBattlefieldCard: where } : {}) }]
      }
      if (block.kind === 'selfBlockedBy') {
        return [{ eventType: 'creature-blocks-creature', filterTargetIsSource: true, ...(where ? { filterBattlefieldCard: where } : {}) }]
      }
      if (block.kind === 'anyBlocksCreature') return [{ eventType: 'creature-blocks-creature', ...(where ? { filterBattlefieldCard: where } : {}) }]
      return [{ eventType: 'creature-becomes-blocked', filterBattlefieldCard: where,
        ...(block.oncePerBatch === true ? { filterOncePerBatch: true } : {}) }]
    },
    valid(block) {
      const { kind, where, oncePerBatch, ...rest } = block ?? {}
      return !Object.keys(rest).length && ['selfBlocks', 'selfBlockedBy', 'becomesBlocked', 'anyBlocksCreature'].includes(kind)
        && (oncePerBatch === undefined || oncePerBatch === true)
        && (where === undefined || OBJECT_FILTER.check(where, 'where') === null)
        && !(kind === 'becomesBlocked' && where === undefined)
    },
    invalid: 'invalid block trigger',
  },
  // EX2: "When you do" after exerting this creature (`self`) and "Whenever you exert a creature" (`you`).
  {
    trigger: 'creatureExerted',
    field: 'exerted',
    events(exerted) {
      return [exerted.self === true ? { eventType: 'creature-exerted', filterCardId: 'sourceCard' }
        : { eventType: 'creature-exerted', filterSeatId: 'controller', includeSourceCard: true }]
    },
    valid(exerted) {
      if (exerted === null || typeof exerted !== 'object' || Array.isArray(exerted)) return false
      const { self, you, ...rest } = exerted
      return !Object.keys(rest).length && (self === true) !== (you === true)
    },
    invalid: 'invalid exerted trigger',
  },
]
