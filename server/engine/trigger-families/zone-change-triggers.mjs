// Zone-change trigger families: entering, leaving/dying, sacrifice, discard,
// graveyard/exile/library movement, and death-replacement reflexive triggers.
import { OBJECT_FILTER } from '../filters.mjs'
import { ENTRY_CAST, ENTRY_FROM } from '../entry-origin.mjs'
import { sacrificedEventPatterns } from '../trigger-events.mjs'

const DEATH_EVENT_TYPES = ['permanent-destroyed', 'permanent-sacrificed', 'permanent-left-battlefield']
const LEAVE_EVENT_TYPES = ['creature-died', 'permanent-destroyed', 'permanent-sacrificed', 'creature-exiled',
  'permanent-exiled', 'permanent-left-battlefield', 'permanent-returned', 'creature-returned', 'permanent-put-on-library']
const OWNER_FILTERS = Object.freeze({
  you: { filterEventController: 'controller' },
  opponent: { filterEventController: 'opponent' },
  any: {},
})
const EXILE_ZONES = new Set(['hand', 'library', 'graveyard', 'battlefield', 'stack', 'command'])

function listLeaveEvents(leaves) {
  const base = {
    filterLeftBattlefield: true,
    ...(leaves.where ? { filterLeavingCard: structuredClone(leaves.where) } : {}),
    ...(leaves.attachedBy ? { filterAttachedBySource: leaves.attachedBy } : {}),
  }
  if (leaves.destination === 'any') return LEAVE_EVENT_TYPES.map((eventType) => ({ eventType, ...base }))
  // TV5: exiled from the battlefield.
  const exile = [
    ...['creature-exiled', 'permanent-exiled'].map((eventType) => ({ eventType, ...base })),
    { eventType: 'permanent-left-battlefield', filterDestination: 'exile', ...base },
  ]
  if (leaves.destination === 'exile') return exile
  // O19: "returned to a player's hand" (bounced; the event's `ownerSeatId` is the player whose hand it went to).
  if (leaves.destination === 'hand') {
    return ['permanent-returned', 'creature-returned', 'permanent-returned-to-hand'].map((eventType) => ({ eventType, ...base }))
  }
  // U1: "leaves the battlefield without dying": exiled, returned to a hand or put into a library.
  if (leaves.destination === 'notGraveyard') {
    return [...exile, ...['permanent-returned', 'creature-returned', 'permanent-put-on-library'].map((eventType) => ({ eventType, ...base }))]
  }
  const graveyard = [
    { eventType: 'creature-died', ...base },
    // RW2: an Aura put into a graveyard by a state-based action has an event of its own (704.5m).
    ...['permanent-destroyed', 'permanent-sacrificed', 'permanent-left-battlefield', 'aura-put-into-graveyard']
      .map((eventType) => ({ eventType, filterDestination: 'graveyard', ...base })),
  ]
  // ZT1: "dies or is put into exile from the battlefield".
  return leaves.destination === 'graveyardOrExile' ? [...graveyard, ...exile] : graveyard
}

export default [
  // TX6: before permanentLeaves, which matches the same zone-change event.
  // "Whenever a creature dealt damage by this creature this turn dies" (603.10a).
  {
    trigger: 'victimOfSourceDies',
    field: 'victimDies',
    events(victimDies) {
      // S6C: `where`, an object filter on the dying creature ("a creature with flying dealt damage by this creature this turn dies").
      const base = { filterLeftBattlefield: true, filterLeavingCard: { types: ['Creature'], ...(victimDies?.where ?? {}) }, filterDamagedBySource: true }
      return [{ eventType: 'creature-died', ...base },
        ...DEATH_EVENT_TYPES.map((eventType) => ({ eventType, filterDestination: 'graveyard', ...base }))]
    },
    valid(value) {
      const { where, ...rest } = value ?? {}
      return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && Object.keys(rest).length === 0
        && (where === undefined || OBJECT_FILTER.check(where, 'where') === null)
    },
    invalid: 'invalid victimDies trigger',
  },
  // LB2: "Whenever <a permanent matching a filter> dies / leaves the battlefield", or the source's enchanted/equipped creature.
  {
    trigger: 'permanentLeaves',
    field: 'leaves',
    events(leaves) {
      // O19: `oneOrMore`: "whenever one or more creatures leave the battlefield": once for all the events of one action (the trigger batch).
      const specs = listLeaveEvents(leaves)
      return leaves.oneOrMore === true ? specs.map((spec) => ({ ...spec, filterOncePerBatch: true })) : specs
    },
    valid(leaves) {
      const { destination, where, attachedBy, oneOrMore, ...rest } = leaves ?? {}
      if (oneOrMore !== undefined && oneOrMore !== true) return false
      return !Object.keys(rest).length && ['graveyard', 'any', 'exile', 'graveyardOrExile', 'notGraveyard', 'hand'].includes(destination)
        // T8: both may be given ("when enchanted permanent leaves the battlefield, if it was historic"): the filter is read on the permanent as it left.
        && !(where === undefined && attachedBy === undefined)
        && (where === undefined || OBJECT_FILTER.check(where, 'where') === null)
        && (attachedBy === undefined || ['aura', 'equipment'].includes(attachedBy))
    },
    invalid: 'invalid leaves trigger',
  },
  // ET1 / R1B: "Whenever <a permanent matching a filter> enters": the permanent as it is on the battlefield (603.6a).
  {
    trigger: 'permanentEnters',
    field: 'enters',
    events(enters) {
      const { from, cast, either } = enters
      return [{ eventType: 'permanent-entered', filterEnteringCard: structuredClone(enters.where),
        ...(from !== undefined || cast !== undefined ? { filterEventEntryOrigin: { ...(from !== undefined ? { from } : {}),
          ...(cast !== undefined ? { cast } : {}), ...(either === true ? { either } : {}) } } : {}) }]
    },
    valid(enters) {
      const { where, from, cast, either, ...rest } = enters ?? {}
      return !Object.keys(rest).length && where !== undefined && OBJECT_FILTER.check(where, 'where') === null
        && (from === undefined || ENTRY_FROM.includes(from)) && (cast === undefined || ENTRY_CAST.includes(cast))
        && (either === undefined || either === true && from !== undefined && cast !== undefined)
    },
    invalid: 'invalid enters trigger',
  },
  // SA1 / TV5 / RV46R: "Whenever you (a player) sacrifice <a permanent matching a filter>" / "when you sacrifice this permanent".
  {
    trigger: 'permanentSacrificed',
    field: 'sacrificed',
    events: sacrificedEventPatterns,
    valid(sacrificed) {
      const { where, self, ...rest } = sacrificed ?? {}
      if (self === true) return !Object.keys(rest).length && where === undefined
      return !Object.keys(rest).length && self === undefined && where !== undefined && OBJECT_FILTER.check(where, 'where') === null
    },
    invalid: 'invalid sacrificed trigger',
  },
  // TN1: "Whenever one or more (other) creatures (and/or artifacts) (you control) die".
  {
    trigger: 'permanentsDie',
    field: 'died',
    events(died) {
      const base = { filterLeftBattlefield: true, filterLeavingCard: structuredClone(died.where), filterOncePerBatch: true }
      return [{ eventType: 'creature-died', ...base },
        ...DEATH_EVENT_TYPES.map((eventType) => ({ eventType, filterDestination: 'graveyard', ...base }))]
    },
    valid(died) {
      const { where, ...rest } = died ?? {}
      return !Object.keys(rest).length && where !== undefined && OBJECT_FILTER.check(where, 'where') === null
    },
    invalid: 'invalid dies-together trigger',
  },
  // ET2: "Whenever one or more <permanents> you control enter" (603.2c).
  {
    trigger: 'permanentsEnter',
    field: 'entered',
    events(entered) {
      const { from, cast, either } = entered
      return [{
        eventType: 'permanent-entered', filterEnteringCard: structuredClone(entered.where), filterOncePerBatch: true,
        ...(from !== undefined || cast !== undefined ? {
          filterEventEntryOrigin: {
            ...(from !== undefined ? { from } : {}),
            ...(cast !== undefined ? { cast } : {}),
            ...(either === true ? { either } : {}),
          },
        } : {}),
      }]
    },
    valid(entered) {
      const { where, from, cast, either, ...rest } = entered ?? {}
      return !Object.keys(rest).length && where !== undefined && OBJECT_FILTER.check(where, 'where') === null
        && (from === undefined || ENTRY_FROM.includes(from)) && (cast === undefined || ENTRY_CAST.includes(cast))
        && (either === undefined || either === true && from !== undefined && cast !== undefined)
    },
    invalid: 'invalid enters-together trigger',
  },
  // B18: "If a creature an opponent controls would die, exile it instead. When you do, <effect>" (603.12).
  {
    trigger: 'diesReplacedBySelf',
    field: 'diesReplacedBySelf',
    events() {
      return ['creature-exiled', 'permanent-exiled', 'permanent-left-battlefield']
        .map((eventType) => ({ eventType, filterLeftBattlefield: true, filterDiesReplacedBySource: true }))
    },
    valid(value) {
      return value === true
    },
    invalid: 'invalid diesReplacedBySelf trigger',
  },
  // TV1: "Whenever you (an opponent, a player) discard a(n) / one or more <kind> card(s)" (702.29a).
  {
    trigger: 'cardDiscarded',
    field: 'discarded',
    events(discarded) {
      return [{ eventType: 'card-discarded',
        ...(discarded.player === 'you' ? { filterEventController: 'controller' } : {}),
        ...(discarded.player === 'opponent' ? { filterEventController: 'opponent' } : {}),
        ...(discarded.where ? { filterDiscardedCard: structuredClone(discarded.where) } : {}),
        ...(discarded.batch === 'all' ? { filterOncePerBatch: true } : {}),
        ...(discarded.batch === 'player' ? { filterOncePerPlayerBatch: true } : {}),
        ...(discarded.firstThisTurn === true ? { filterFirstMatchingThisTurn: true } : {}) }]
    },
    valid(discarded) {
      const { player, where, batch, firstThisTurn, ...rest } = discarded ?? {}
      return !Object.keys(rest).length && ['you', 'opponent', 'any'].includes(player)
        && (batch === undefined || batch === 'all' || batch === 'player')
        && (firstThisTurn === undefined || firstThisTurn === true)
        && (where === undefined || OBJECT_FILTER.check(where, 'where') === null)
    },
    invalid: 'invalid discard trigger',
  },
  // B31: "Whenever a spell or ability an opponent controls causes you to discard a card" (Spiritual Focus).
  {
    trigger: 'youDiscardByOpponent',
    field: 'discardedByOpponent',
    events() {
      return [{ eventType: 'card-discarded', filterEventController: 'controller', requiresOpponentDiscardCause: true }]
    },
    valid(value) {
      return value === true
    },
    invalid: 'invalid discarded-by-opponent trigger',
  },
  // TM3: "Whenever one or more (creature, artifact ...) cards leave your graveyard".
  {
    trigger: 'cardsLeaveGraveyard',
    field: 'leftGraveyard',
    events(leftGraveyard) {
      return [{ eventType: 'cards-left-graveyard', filterEventController: 'controller',
        ...(leftGraveyard.where ? { filterLeftGraveyardCards: structuredClone(leftGraveyard.where) } : {}) }]
    },
    valid(leftGraveyard) {
      const { where, ...rest } = leftGraveyard ?? {}
      return !Object.keys(rest).length && (where === undefined || OBJECT_FILTER.check(where, 'where') === null)
    },
    invalid: 'invalid leaves-graveyard trigger',
  },
  // TV3 / O19 / A7: "Whenever one or more <kind> cards are put into your (an opponent's / any) graveyard".
  {
    trigger: 'cardsPutIntoGraveyard',
    field: 'putIntoGraveyard',
    events(putIntoGraveyard) {
      return [{ eventType: putIntoGraveyard.player === 'together' ? 'cards-put-into-graveyards-together' : putIntoGraveyard.perCard ? 'card-put-into-graveyard' : 'cards-put-into-graveyard',
        ...(['any', 'together'].includes(putIntoGraveyard.player) ? {} : putIntoGraveyard.player === 'opponent' ? { filterEventController: 'opponent' } : { filterEventController: 'controller' }),
        filterPutIntoGraveyardCards: { ...(putIntoGraveyard.where ? { where: structuredClone(putIntoGraveyard.where) } : {}),
          ...(putIntoGraveyard.fromLibrary ? { fromLibrary: true } : {}), ...(putIntoGraveyard.milled ? { milled: true } : {}) } }]
    },
    valid(putIntoGraveyard) {
      const { where, fromLibrary, milled, player, perCard, ...rest } = putIntoGraveyard ?? {}
      return !Object.keys(rest).length && (fromLibrary === undefined || fromLibrary === true) && (milled === undefined || milled === true)
        && (player === undefined || player === 'any' || player === 'opponent' || player === 'together') && (perCard === undefined || perCard === true && player !== 'together')
        && (where === undefined || OBJECT_FILTER.check(where, 'where') === null)
    },
    invalid: 'invalid put-into-graveyard trigger',
  },
  // TV4: "Whenever a(n) <kind> card is put into your (an opponent's, a) graveyard from anywhere", and "when this card is put into a graveyard from anywhere".
  {
    trigger: 'cardPutIntoGraveyard',
    field: 'cardIntoGraveyard',
    events(cardIntoGraveyard) {
      const cards = { ...(cardIntoGraveyard.where ? { where: structuredClone(cardIntoGraveyard.where) } : {}),
        ...(cardIntoGraveyard.fromLibrary ? { fromLibrary: true } : {}),
        ...(cardIntoGraveyard.notFromBattlefield ? { notFromBattlefield: true } : {}) }
      return [{ eventType: 'card-put-into-graveyard',
        ...(cardIntoGraveyard.self ? { filterCardId: 'sourceCard', triggerFromGraveyard: true } : OWNER_FILTERS[cardIntoGraveyard.owner]),
        filterPutIntoGraveyardCards: cards }]
    },
    valid(cardIntoGraveyard) {
      const { self, owner, where, fromLibrary, notFromBattlefield, ...rest } = cardIntoGraveyard ?? {}
      if (Object.keys(rest).length || fromLibrary !== undefined && fromLibrary !== true
        || notFromBattlefield !== undefined && notFromBattlefield !== true) return false
      if (self === true) return owner === undefined && where === undefined
      return self === undefined && Object.hasOwn(OWNER_FILTERS, owner)
        && (where === undefined || OBJECT_FILTER.check(where, 'where') === null)
    },
    invalid: 'invalid put-into-graveyard card trigger',
  },
  // B14: "Whenever one or more cards are put into exile [from <zones>] [during your turn]".
  {
    trigger: 'cardsPutIntoExile',
    field: 'exiled',
    events(exiled) {
      const base = {
        filterOncePerBatch: true,
        ...(exiled.owner === 'you' ? { filterEventController: 'controller' }
          : exiled.owner === 'opponents' ? { filterEventController: 'opponent' } : {}),
        ...(exiled.yourTurn === true ? { filterYourTurn: true } : {}),
        ...(Array.isArray(exiled.from) ? { filterEventFromZones: [...exiled.from] } : {}),
        ...(exiled.creatureOnly === true ? { filterExiledCreatureOnly: true } : {}),
        ...(exiled.causedBy === 'you' ? { requiresExiledByController: true } : {}),
      }
      return [
        { eventType: 'card-exiled', ...base },
        { eventType: 'creature-exiled', ...base },
        { eventType: 'permanent-exiled', ...base },
        { eventType: 'land-impulse-card-exiled', ...base },
        { eventType: 'card-moved', filterDestination: 'exile', ...base },
      ]
    },
    valid(exiled) {
      const { from, owner, yourTurn, creatureOnly, causedBy, ...rest } = exiled ?? {}
      return !Object.keys(rest).length
        && (owner === undefined || ['you', 'opponents', 'any'].includes(owner))
        && (yourTurn === undefined || yourTurn === true)
        && (creatureOnly === undefined || creatureOnly === true)
        && (causedBy === undefined || causedBy === 'you')
        && (from === undefined || (Array.isArray(from) && from.length > 0 && from.every((z) => EXILE_ZONES.has(z))))
    },
    invalid: 'invalid cards-put-into-exile trigger',
  },
  // B14: "Whenever one or more cards are put into a library from anywhere".
  {
    trigger: 'cardsPutIntoLibrary',
    field: 'toLibrary',
    events(toLibrary) {
      const base = {
        filterOncePerBatch: true,
        ...(toLibrary.owner === 'you' ? { filterEventController: 'controller' }
          : toLibrary.owner === 'opponents' ? { filterEventController: 'opponent' } : {}),
      }
      return [
        { eventType: 'permanent-put-on-library', ...base },
        { eventType: 'card-put-into-library', ...base },
        { eventType: 'card-moved', filterDestination: 'library', ...base },
      ]
    },
    valid(toLibrary) {
      const { owner, ...rest } = toLibrary ?? {}
      return !Object.keys(rest).length && (owner === undefined || ['you', 'opponents', 'any'].includes(owner))
    },
    invalid: 'invalid cards-put-into-library trigger',
  },
]
