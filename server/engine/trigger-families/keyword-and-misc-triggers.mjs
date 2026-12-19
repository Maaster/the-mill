// Keyword-action, player-event, and miscellaneous trigger families:
// crime, Ring tempts, expend, coin flips, dice rolls, day/night, gift,
// life loss together, cumulative upkeep payment, plot, collect evidence, foretell.
import { OBJECT_FILTER } from '../filters.mjs'

export default [
  // TN3 / TT5: "Whenever you (an opponent) commit a crime".
  {
    trigger: 'youCommitCrime',
    field: 'crime',
    events(crime) {
      return [crime.player === 'opponent' ? { eventType: 'crime-committed', filterEventController: 'opponent' }
        : { eventType: 'crime-committed', filterSeatId: 'controller' }]
    },
    valid(crime) {
      if (crime === null || typeof crime !== 'object' || Array.isArray(crime)) return false
      const { player, ...rest } = crime
      return !Object.keys(rest).length && (player === undefined || player === 'opponent')
    },
    invalid: 'invalid crime trigger',
  },
  // RG2: "Whenever the Ring tempts you" (701.54d).
  {
    trigger: 'ringTemptsYou',
    field: 'ring',
    events(ring) {
      return [{ eventType: 'ring-tempted', filterSeatId: 'controller',
        ...(ring.where ? { filterEnteringCard: structuredClone(ring.where) } : {}) }]
    },
    valid(ring) {
      if (ring === null || typeof ring !== 'object' || Array.isArray(ring)) return false
      const { where, ...rest } = ring
      return !Object.keys(rest).length && (where === undefined || OBJECT_FILTER.check(where, 'where') === null)
    },
    invalid: 'invalid ring-tempts trigger',
  },
  // EK3: "Whenever you expend N" (Bloomburrow).
  {
    trigger: 'youExpend',
    field: 'expend',
    events(expend) {
      return [{ eventType: 'mana-expended', filterSeatId: 'controller', filterExpendAmount: expend.amount }]
    },
    valid(expend) {
      if (expend === null || typeof expend !== 'object' || Array.isArray(expend)) return false
      const { amount, ...rest } = expend
      return !Object.keys(rest).length && Number.isSafeInteger(amount) && amount >= 1 && amount <= 20
    },
    invalid: 'invalid expend trigger',
  },
  // T6: "Whenever you win a coin flip".
  {
    trigger: 'coinFlipWon',
    field: 'coinFlip',
    events(flip) {
      return [{ eventType: 'coin-flipped', requiresCoinFlipWon: true,
        ...(flip.player === 'you' ? { filterSeatId: 'controller' } : {}),
        ...(flip.player === 'opponent' ? { filterEventController: 'opponent' } : {}) }]
    },
    valid(flip) {
      const { player, ...rest } = flip ?? {}
      return !Object.keys(rest).length && ['you', 'opponent', 'any'].includes(player)
    },
    invalid: 'invalid coin-flip trigger',
  },
  // T8 / B3: "Whenever you roll a N or higher" / "Whenever you roll one or more dice".
  {
    trigger: 'diceRolled',
    field: 'diceRoll',
    events(roll) {
      return [{ eventType: 'dice-rolled',
        ...(Number.isSafeInteger(roll.atLeast) ? { requiresDieResultAtLeast: roll.atLeast } : {}),
        ...(Number.isSafeInteger(roll.atMost) ? { requiresDiceResultAtMost: roll.atMost } : {}),
        ...(roll.highestNatural === true ? { requiresHighestNaturalDie: true } : {}),
        ...(roll.perDie === true ? { filterPerDie: true } : {}),
        ...(Number.isSafeInteger(roll.natural) ? { requiresNaturalDieResult: roll.natural } : {}),
        ...(roll.player === 'you' ? { filterEventController: 'controller' } : {}),
        ...(roll.player === 'opponent' ? { filterEventController: 'opponent' } : {}) }]
    },
    valid(roll) {
      const { player, atLeast, atMost, highestNatural, perDie, natural, ...rest } = roll ?? {}
      return !Object.keys(rest).length && ['you', 'opponent', 'any'].includes(player)
        && (atLeast === undefined || Number.isSafeInteger(atLeast) && atLeast >= 1 && atLeast <= 100)
        && (atMost === undefined || Number.isSafeInteger(atMost) && atMost >= 1 && atMost <= 100)
        && (highestNatural === undefined || highestNatural === true)
        && (perDie === undefined || perDie === true)
        && (natural === undefined || Number.isSafeInteger(natural) && natural >= 1 && natural <= 100)
    },
    invalid: 'invalid dice-roll trigger',
  },
  // V2: "Whenever day becomes night or night becomes day" (726.2).
  {
    trigger: 'dayNightChanges',
    field: 'dayNightChange',
    events() {
      return [{ eventType: 'day-night-changed' }]
    },
    valid(value) {
      return value === true
    },
    invalid: 'invalid day-night trigger',
  },
  // B27: "Whenever you give a gift" (Jolly Gerbils).
  {
    trigger: 'giftGiven',
    field: 'giftGiven',
    events() {
      return [{ eventType: 'gift-given', filterEventController: 'controller' }]
    },
    valid(value) {
      return value !== null && typeof value === 'object' && !Array.isArray(value) && value.giver === 'you' && Object.keys(value).length === 1
    },
    invalid: "giftGiven: expected { giver: 'you' }",
  },
  // V4AA / A11J: "Whenever one or more opponents lose life".
  {
    trigger: 'opponentsLoseLifeTogether',
    field: 'lifeLostTogether',
    events(value) {
      return [{ eventType: 'life-changed', filterEventController: 'opponent', requiresEventLifeLoss: true, filterOncePerBatch: true,
        ...(value?.exactly ? { requiresEventLifeLossExactly: value.exactly } : {}) }]
    },
    valid(value) {
      return value === true || (Boolean(value) && typeof value === 'object' && Object.keys(value).length === 1
        && Number.isSafeInteger(value.exactly) && value.exactly >= 1 && value.exactly <= 99)
    },
    invalid: 'invalid life-lost trigger',
  },
  // B16: "Whenever you pay / don't pay this enchantment's cumulative upkeep" (603.10a).
  {
    trigger: 'cumulativeUpkeepPayment',
    field: 'cumulativeUpkeepPayment',
    events(spec) {
      return [{ eventType: spec.paid ? 'cumulative-upkeep-paid' : 'cumulative-upkeep-not-paid', filterCardId: 'sourceCard',
        ...(spec.paid ? {} : { triggerFromGraveyard: true, triggerFromExile: true }) }]
    },
    valid(spec) {
      const { paid, ...rest } = spec ?? {}
      return !Object.keys(rest).length && typeof paid === 'boolean'
    },
    invalid: 'invalid cumulative upkeep payment trigger',
  },
  // B24: "When this card becomes plotted" (702.170).
  {
    trigger: 'selfBecomesPlotted',
    field: 'plotted',
    events() {
      return [{ eventType: 'card-plotted', filterCardId: 'sourceCard', triggerFromExile: true, requiresSourceInExile: true }]
    },
    valid(plotted) {
      return plotted !== null && typeof plotted === 'object' && !Array.isArray(plotted) && Object.keys(plotted).length === 0
    },
    invalid: 'invalid becomes-plotted trigger',
  },
  // B24: "Whenever you collect evidence" (701.59).
  {
    trigger: 'youCollectEvidence',
    field: 'evidence',
    events() {
      return [{ eventType: 'evidence-collected', filterSeatId: 'controller' }]
    },
    valid(evidence) {
      return evidence !== null && typeof evidence === 'object' && !Array.isArray(evidence) && Object.keys(evidence).length === 0
    },
    invalid: 'invalid collect-evidence trigger',
  },
  // B24: "Whenever you foretell a card" (702.143a).
  {
    trigger: 'youForetell',
    field: 'foretold',
    events() {
      return [{ eventType: 'card-foretold', filterSeatId: 'controller' }]
    },
    valid(foretold) {
      return foretold !== null && typeof foretold === 'object' && !Array.isArray(foretold) && Object.keys(foretold).length === 0
    },
    invalid: 'invalid foretell trigger',
  },
  // MBC (Chira, All In): "Whenever you discard one or more cards at random, select one or more targets at random,
  // choose one or more modes at random, flip one or more coins, or roll one or more dice".
  {
    trigger: 'randomAction',
    field: 'randomAction',
    events(spec) {
      const seatFilter = spec.player === 'you' ? { filterEventController: 'controller' }
        : spec.player === 'opponent' ? { filterEventController: 'opponent' } : {}
      const coinSeat = spec.player === 'you' ? { filterSeatId: 'controller' }
        : spec.player === 'opponent' ? { filterEventController: 'opponent' } : {}
      return [
        { eventType: 'card-discarded', ...seatFilter, requiresDiscardedAtRandom: true, filterOncePerBatch: true },
        { eventType: 'random-target-selected', ...seatFilter, filterOncePerBatch: true },
        { eventType: 'mode-chosen-at-random', ...seatFilter, filterOncePerBatch: true },
        { eventType: 'coin-flipped', ...coinSeat, filterOncePerBatch: true },
        { eventType: 'dice-rolled', ...seatFilter, filterOncePerBatch: true },
      ]
    },
    valid(spec) {
      const { player, ...rest } = spec ?? {}
      return !Object.keys(rest).length && ['you', 'opponent', 'any'].includes(player)
    },
    invalid: 'invalid random-action trigger',
  },
  // MBC (Sahir, Visitor in Darkness): "Whenever a source you control deals exactly N damage to you and
  // whenever a spell or ability you control causes you to lose exactly N life".
  {
    trigger: 'exactSelfDamageOrLifeLoss',
    field: 'exactSelfDamageOrLifeLoss',
    events(spec) {
      return [
        {
          eventType: 'damage-dealt',
          filterDamageConditions: {
            sourceFilter: { controller: 'you' },
            recipient: { players: 'you' },
            amount: { eq: spec.amount },
          },
        },
        {
          eventType: 'life-changed',
          filterEventController: 'controller',
          requiresEventLifeLoss: true,
          requiresEventLifeLossExactly: spec.amount,
          requiresLifeLossByOwnSpellOrAbility: true,
        },
      ]
    },
    valid(spec) {
      const { amount, ...rest } = spec ?? {}
      return !Object.keys(rest).length && Number.isSafeInteger(amount) && amount >= 1 && amount <= 99
    },
    invalid: 'invalid exact-self-damage-or-life-loss trigger',
  },
]
