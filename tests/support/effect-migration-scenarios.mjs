// Scenarios for legacy instruction types migrated to the effect engine.
// Used by tests/effect-migration-snapshot.test.ts and
// scripts/update-effect-snapshot.mjs (the stored snapshot of verified results).

import { createRulesRuntimeState } from '../../server/rules-engine.mjs'
import { optionalManaPaymentProgram } from '../../server/engine/common-programs.mjs'
import { getCardSpellDefinition } from '../../server/card-rules.mjs'
import { artifactZoneProgram } from './artifact-zone-programs.mjs'

export function card(id, name, typeLine, extra = {}) {
  return {
    id, name, type_line: typeLine, ownerSeatId: 1, rotation: 0, colors: [], keywords: [],
    oracle_text: '', mana_cost: '', cmc: 0, produced_mana: [], card_faces: [], tokens: [], ...extra,
  }
}

export function createTable() {
  const seats = [1, 2, 3].map((id) => ({
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 20,
    poisonCounters: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    mainDeck: [1, 2, 3, 4, 5].map((index) => card(`deck-${id}-${index}`, `Deck Card ${index}`, 'Instant',
      { ownerSeatId: id })),
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
  }))
  seats[0].handCards = [card('h1', 'Hand One', 'Instant'), card('h2', 'Hand Two', 'Sorcery'),
    card('h3', 'Hand Three', 'Instant')]
  seats[1].handCards = [card('h4', 'Hand Four', 'Instant')]
  seats[0].battlefieldCards = [
    card('source', 'Test Source', 'Artifact', { chargeCounters: 2, counters: { soul: 3 } }),
    card('bear', 'Bear', 'Creature — Bear', { colors: ['G'] }),
    card('golem', 'Golem', 'Artifact Creature — Golem', { rotation: 90 }),
    card('construct', 'Construct', 'Artifact Creature — Construct'),
    card('forest', 'Forest', 'Basic Land — Forest'),
    card('forest2', 'Forest', 'Basic Land — Forest'),
    card('plains', 'Plains', 'Basic Land — Plains'),
  ]
  seats[1].battlefieldCards = [
    card('elf', 'Elf', 'Creature — Elf Warrior', { ownerSeatId: 2, colors: ['G'], rotation: 90 }),
    card('opp-forest', 'Forest', 'Basic Land — Forest', { ownerSeatId: 2 }),
  ]
  seats[2].poisonCounters = 4
  const turnState = {
    ...createRulesRuntimeState(),
    rulesEnabled: true,
    turnNumber: 3,
    activeSeatId: 1,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    spellCastCountsBySeatThisTurn: { 1: 2, 2: 0 },
    lifeLostTotalThisTurn: 5,
  }
  return { seats, turnState }
}

const GOD = card('god', 'Test God', 'Legendary Enchantment Creature — God')
// Resolve the scenario as an activated ability (some legacy resolvers only
// accepted those).
const activated = (t) => { t.stack.kind = 'activatedAbility' }
const LEGENDARY_ENCHANTMENT = card('relic', 'Relic', 'Legendary Enchantment')

// Each scenario: type, instruction, optional table changes, optional answer
// ('yes' | 'no') for a single optional choice.
export const SCENARIOS = [
  ['noncombat damage replacement order: prevent then exile-for-damage',
    { type: 'effectProgram', program: [{ op: 'dealDamage', amount: 2, targetSeatId: 2 }] },
    ({ turnState }) => {
      turnState.replacementEffects = [
        { id: 'exile-for-damage', eventType: 'damage', operation: { type: 'exileCardsForDamage' },
          sourceCardId: 'source', timestamp: 1 },
        { id: 'prevent-damage', eventType: 'damage', operation: { type: 'prevent' },
          sourceCardId: 'source', timestamp: 2 },
      ]
    },
    { cardIds: ['prevent-damage', 'exile-for-damage'] }],
  ['life gain replacement order: double then set',
    { type: 'effectProgram', program: [{ op: 'gainLife', players: 'you', amount: 3 }] },
    ({ turnState }) => {
      turnState.replacementEffects = [
        { id: 'set-two', eventType: 'life-gain', operation: { type: 'setAmount', amount: 2 },
          sourceCardId: 'source', timestamp: 1 },
        { id: 'double-gain', eventType: 'life-gain', operation: { type: 'doubleLifeGain' },
          sourceCardId: 'source', timestamp: 2 },
      ]
    },
    { cardIds: ['double-gain', 'set-two'] }],
  ['gainLife', {"type":"effectProgram","label":"Gain life.","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The target player cannot gain life right now."},{"op":"gainLife","players":"you","amount":3}]}],
  ['gainLife target seat', {"type":"effectProgram","label":"Gain life.","targetSeatId":2,"program":[{"do":"require","condition":{"playerExists":{"seat":{"slot":"targetSeatId"}}},"error":"The target player cannot gain life right now."},{"op":"gainLife","players":{"seat":{"slot":"targetSeatId"}},"amount":2}]}, (t) => { t.stack.targetSeatId = 2 }],
  ['gainLife fixed seat', {"type":"effectProgram","label":"Gain life.","program":[{"do":"require","condition":{"playerExists":{"seat":3}},"error":"The target player cannot gain life right now."},{"op":"gainLife","players":{"seat":3},"amount":4}]}],
  ['gainLife missing seat', {"type":"effectProgram","label":"Gain life.","program":[{"do":"require","condition":{"playerExists":{"seat":9}},"error":"The target player cannot gain life right now."},{"op":"gainLife","players":{"seat":9},"amount":4}]}],
  ['gainLife eliminated seat', {"type":"effectProgram","label":"Gain life.","program":[{"do":"require","condition":{"playerExists":{"seat":2}},"error":"The target player cannot gain life right now."},{"op":"gainLife","players":{"seat":2},"amount":4}]}, (t) => { t.seats[1].isEliminated = true }],
  ['gainLife unresolved X', {"type":"effectProgram","label":"Gain life.","amount":"eventXValue","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The target player cannot gain life right now."},{"op":"gainLife","players":"you","amount":{"slot":"amount"}}]}],
  ['gainLifeForHandSize', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":1}},"error":"The target player cannot gain life right now."},{"op":"gainLife","players":{"seat":1},"amount":{"atLeast":0,"of":{"minus":[{"handSize":{"seat":1}},1]}}}]}],
  ['gainLifeForHandSize none', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":2}},"error":"The target player cannot gain life right now."},{"op":"gainLife","players":{"seat":2},"amount":{"atLeast":0,"of":{"minus":[{"handSize":{"seat":2}},4]}}}]}],
  ['gainLifeForHandSize missing', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":8}},"error":"The target player cannot gain life right now."},{"op":"gainLife","players":{"seat":8},"amount":{"atLeast":0,"of":{"minus":[{"handSize":{"seat":8}},0]}}}]}],
  ['gainLifeForSpellCastCountThisTurn', {
    type: 'effectProgram',
    program: [
      {
        do: 'require',
        condition: { playerExists: 'you' },
        error: 'The artifact controller can no longer gain life.',
      },
      {
        op: 'gainLife',
        players: 'you',
        amount: { watcher: 'spellsCastThisTurn', player: 'you' },
        limit: 10000,
      },
    ],
  }],
  ['gainLifeForSpellCastCountThisTurn zero', {
    type: 'effectProgram',
    program: [
      {
        do: 'require',
        condition: { playerExists: 'you' },
        error: 'The artifact controller can no longer gain life.',
      },
      {
        op: 'gainLife',
        players: 'you',
        amount: { watcher: 'spellsCastThisTurn', player: 'you' },
        limit: 10000,
      },
    ],
  }, (t) => { t.turnState.spellCastCountsBySeatThisTurn = {} }],
  ['gainLifeForSpellCastCountThisTurn over limit', {
    type: 'effectProgram',
    program: [
      {
        do: 'require',
        condition: { playerExists: 'you' },
        error: 'The artifact controller can no longer gain life.',
      },
      {
        op: 'gainLife',
        players: 'you',
        amount: { watcher: 'spellsCastThisTurn', player: 'you' },
        limit: 10000,
      },
    ],
  }, (t) => { t.turnState.spellCastCountsBySeatThisTurn = { 1: 10001 } }],
  ['gainLifeForSourceCounterCount', {
    type: 'effectProgram',
    program: [
      {
        do: 'require',
        condition: { playerExists: 'you' },
        error: 'The artifact controller can no longer gain life.',
      },
      {
        op: 'gainLife',
        players: 'you',
        amount: { counters: 'charge', of: { lookup: 'battlefieldOrSnapshot' } },
      },
    ],
  }],
  ['gainLifeForSourceCounterCount snapshot', {
    type: 'effectProgram',
    program: [
      {
        do: 'require',
        condition: { playerExists: 'you' },
        error: 'The artifact controller can no longer gain life.',
      },
      {
        op: 'gainLife',
        players: 'you',
        amount: { counters: 'charge', of: { lookup: 'battlefieldOrSnapshot' } },
      },
    ],
  }, (t) => {
    t.seats[0].battlefieldCards.shift()
    t.stack.cardSnapshot = card('source', 'Test Source', 'Artifact', { chargeCounters: 5 })
  }],
  ['gainLifeForTotalLifeLostThisTurn', {
    type: 'effectProgram',
    program: [
      {
        do: 'require',
        condition: { playerExists: 'you' },
        error: 'The artifact controller can no longer gain life.',
      },
      { op: 'gainLife', players: 'you', amount: { watcher: 'lifeLostThisTurn' }, limit: 999 },
    ],
  }],
  ['gainLifeForTotalLifeLostThisTurn over limit', {
    type: 'effectProgram',
    program: [
      {
        do: 'require',
        condition: { playerExists: 'you' },
        error: 'The artifact controller can no longer gain life.',
      },
      { op: 'gainLife', players: 'you', amount: { watcher: 'lifeLostThisTurn' }, limit: 999 },
    ],
  }, (t) => { t.turnState.lifeLostTotalThisTurn = 1000 }],
  ['gainLifePerSubtypeOnBattlefield', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The land ability controller can no longer gain life."},{"op":"gainLife","players":"you","amount":{"times":[{"count":{"types":["Land"],"subtype":"Forest"}},2]},"limit":10000}]}],
  ['gainLifePerControlledColorlessCreature', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The land ability controller can no longer gain life."},{"op":"gainLife","players":"you","amount":{"times":[{"count":{"controller":"you","types":["Creature"],"colorless":true}},3]},"limit":10000}]}],
  ['gainLifePerControlledCreature', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The land ability controller can no longer gain life."},{"op":"gainLife","players":"you","amount":{"times":[{"count":{"controller":"you","types":["Creature"]}},1]},"limit":10000}]}],
  ['gainLifePerControlledCreature controller gone', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The land ability controller can no longer gain life."},{"op":"gainLife","players":"you","amount":{"times":[{"count":{"controller":"you","types":["Creature"]}},1]},"limit":10000}]}, (t) => { t.seats[0].isEliminated = true }],
  ['gainLifeIfControlledSubtypeCountAtLeast met', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The land ability controller can no longer gain life."},{"do":"if","condition":{"compare":{"count":{"controller":"you","types":["Land"],"subtype":"Forest"}},"is":"gte","to":2},"then":[{"op":"gainLife","players":"you","amount":4}]}]}],
  ['gainLifeIfControlledSubtypeCountAtLeast unmet', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The land ability controller can no longer gain life."},{"do":"if","condition":{"compare":{"count":{"controller":"you","types":["Land"],"subtype":"Forest"}},"is":"gte","to":3},"then":[{"op":"gainLife","players":"you","amount":4}]}]}],
  ['gainLifeIfLandCountAtMost met', {
    type: 'effectProgram',
    program: [
      {
        do: 'require',
        condition: { playerExists: 'you' },
        error: 'The land ability controller can no longer gain life.',
      },
      {
        do: 'if',
        condition: { compare: { count: { controller: 'you', types: ['Land'] } }, is: 'lte', to: 3 },
        then: [{ op: 'gainLife', players: 'you', amount: 2 }],
      },
    ],
  }],
  ['gainLifeIfLandCountAtMost unmet', {
    type: 'effectProgram',
    program: [
      {
        do: 'require',
        condition: { playerExists: 'you' },
        error: 'The land ability controller can no longer gain life.',
      },
      {
        do: 'if',
        condition: { compare: { count: { controller: 'you', types: ['Land'] } }, is: 'lte', to: 2 },
        then: [{ op: 'gainLife', players: 'you', amount: 2 }],
      },
    ],
  }],
  ['gainLifeIfControlsGodDemigodOrLegendaryEnchantment none', {
    type: 'effectProgram',
    program: [
      {
        do: 'if',
        condition: {
          exists: {
            controller: 'you',
            anyOf: [
              { subtype: 'God' },
              { subtype: 'Demigod' },
              { supertypes: ['Legendary'], types: ['Enchantment'] },
            ],
          },
        },
        then: [{ op: 'gainLife', players: 'you', amount: 1 }],
      },
    ],
  }],
  ['gainLifeIfControlsGodDemigodOrLegendaryEnchantment god', {
    type: 'effectProgram',
    program: [
      {
        do: 'if',
        condition: {
          exists: {
            controller: 'you',
            anyOf: [
              { subtype: 'God' },
              { subtype: 'Demigod' },
              { supertypes: ['Legendary'], types: ['Enchantment'] },
            ],
          },
        },
        then: [{ op: 'gainLife', players: 'you', amount: 1 }],
      },
    ],
  }, (t) => { t.seats[0].battlefieldCards.push(structuredClone(GOD)) }],
  ['gainLifeIfControlsGodDemigodOrLegendaryEnchantment enchantment', {
    type: 'effectProgram',
    program: [
      {
        do: 'if',
        condition: {
          exists: {
            controller: 'you',
            anyOf: [
              { subtype: 'God' },
              { subtype: 'Demigod' },
              { supertypes: ['Legendary'], types: ['Enchantment'] },
            ],
          },
        },
        then: [{ op: 'gainLife', players: 'you', amount: 1 }],
      },
    ],
  }, (t) => { t.seats[0].battlefieldCards.push(structuredClone(LEGENDARY_ENCHANTMENT)) }],
  ['optionalGainLife accept', {"type":"effectProgram","program":[{"do":"may","chooser":"you","prompt":"You may gain 3 life.","yesLabel":"Gain 3 life","noLabel":"Decline","then":[{"do":"require","condition":{"playerExists":"you"},"error":"The target player cannot gain life right now."},{"op":"gainLife","players":"you","amount":3}]}]}, null, 'yes'],
  ['optionalGainLife decline', {"type":"effectProgram","program":[{"do":"may","chooser":"you","prompt":"You may gain 3 life.","yesLabel":"Gain 3 life","noLabel":"Decline","then":[{"do":"require","condition":{"playerExists":"you"},"error":"The target player cannot gain life right now."},{"op":"gainLife","players":"you","amount":3}]}]}, null, 'no'],
  ['loseLife seat', {"seatId":2,"amount":3,"type":"effectProgram","clause":"loseLife","program":[{"op":"loseLife","players":{"seat":2},"amount":3,"failSilently":true}]}],
  ['loseLife target seat', {"targetSeatId":3,"amount":2,"type":"effectProgram","clause":"loseLife","targeted":false,"program":[{"op":"loseLife","players":{"seat":3},"amount":2,"failSilently":true}]}],
  ['loseLife half rounded up', {"targetSeatId":2,"amount":{"kind":"halfLifeRoundedUp"},"type":"effectProgram","clause":"loseLife","targeted":false,"program":[{"op":"loseLife","players":{"seat":2},"amount":{"half":{"lifeTotal":"subject"},"round":"up"},"failSilently":true}]}, (t) => { t.seats[1].lifeTotal = 7 }],
  ['loseLife source counters', {"targetSeatId":2,"amount":{"kind":"sourceCounterCount","counterType":"charge"},"type":"effectProgram","clause":"loseLife","targeted":false,"program":[{"op":"loseLife","players":{"seat":2},"amount":{"counters":"charge","of":{"lookup":"battlefieldOrSnapshot"}},"failSilently":true}]}],
  ['loseLife stack X', {"seatId":2,"amount":"eventXValue","type":"effectProgram","clause":"loseLife","program":[{"op":"loseLife","players":{"seat":2},"amount":{"stackX":{"max":999}},"failSilently":true}]}, (t) => { t.stack.xValue = 4 }],
  ['loseLife unresolved seat', {"seatId":"controller","amount":3,"type":"effectProgram","clause":"loseLife","program":[{"op":"loseLife","players":"you","amount":3,"failSilently":true}]}],
  ['loseLife missing seat', {"seatId":9,"amount":3,"type":"effectProgram","clause":"loseLife","program":[{"op":"loseLife","players":{"seat":9},"amount":3,"failSilently":true}]}],
  ['loseLifeEqualToHandSize', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":1}},"error":"The player cannot lose life right now."},{"op":"loseLife","players":{"seat":1},"amount":{"handSize":{"seat":1}}}]}],
  ['loseLifeEqualToHandSize empty hand', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":3}},"error":"The player cannot lose life right now."},{"op":"loseLife","players":{"seat":3},"amount":{"handSize":{"seat":3}}}]}],
  ['loseLifeEqualToHandSize missing', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":7}},"error":"The player cannot lose life right now."},{"op":"loseLife","players":{"seat":7},"amount":{"handSize":{"seat":7}}}]}],
  ['loseLifeEachOpponent', {"amount":2,"type":"effectProgram","clause":"loseLifeEachOpponent","program":[{"op":"loseLife","players":"opponents","amount":2,"error":"An opponent cannot lose that much life."}]}],
  ['loseLifeEachOpponent tapped creatures', {"amount":{"kind":"tappedCreatureCount"},"type":"effectProgram","clause":"loseLifeEachOpponent","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The player controlling this ability is no longer in the game."},{"op":"loseLife","players":"opponents","amount":{"count":{"controller":"you","tapped":true,"types":["Creature"]}},"error":"An opponent cannot lose that much life."}]}],
  ['loseLifeEachOpponent tapped creatures controller gone', {"amount":{"kind":"tappedCreatureCount"},"type":"effectProgram","clause":"loseLifeEachOpponent","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The player controlling this ability is no longer in the game."},{"op":"loseLife","players":"opponents","amount":{"count":{"controller":"you","tapped":true,"types":["Creature"]}},"error":"An opponent cannot lose that much life."}]}, (t) => { t.seats[0].isEliminated = true }],
  ['loseLifeEachOpponent eliminated opponent', {"amount":2,"type":"effectProgram","clause":"loseLifeEachOpponent","program":[{"op":"loseLife","players":"opponents","amount":2,"error":"An opponent cannot lose that much life."}]}, (t) => { t.seats[2].isEliminated = true }],
  ['loseLifeToEachOpponent', {"type":"effectProgram","program":[{"op":"loseLife","players":"opponents","amount":1,"failSilently":true}]}],
  ['loseLifeEachOpponentAndGainLifeLost', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The ability controller can no longer gain life."},{"do":"require","condition":{"compare":{"times":[{"countPlayers":"opponents"},2]},"is":"lte","to":10000},"error":"The life gain amount exceeds the supported limit."},{"op":"loseLife","players":"opponents","amount":2,"error":"An opponent cannot lose that much life."},{"op":"gainLife","players":"you","amount":{"times":[{"countPlayers":"opponents"},2]}}]}],
  ['loseLifeEachOpponentAndGainLifeLost over limit', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The ability controller can no longer gain life."},{"do":"require","condition":{"compare":{"times":[{"countPlayers":"opponents"},6000]},"is":"lte","to":10000},"error":"The life gain amount exceeds the supported limit."},{"op":"loseLife","players":"opponents","amount":6000,"error":"An opponent cannot lose that much life."},{"op":"gainLife","players":"you","amount":{"times":[{"countPlayers":"opponents"},6000]}}]}],
  ['loseLifeIfControllerControlsSubtype met', {"type":"effectProgram","program":[{"do":"if","condition":{"all":[{"playerExists":"you"},{"exists":{"controller":"you","creatureType":"Bear"}}]},"then":[{"op":"loseLife","players":{"seat":2},"amount":2,"error":"The target player cannot lose that much life."}]}]}],
  ['loseLifeIfControllerControlsSubtype unmet', {"type":"effectProgram","program":[{"do":"if","condition":{"all":[{"playerExists":"you"},{"exists":{"controller":"you","creatureType":"Elf"}}]},"then":[{"op":"loseLife","players":{"seat":2},"amount":2,"error":"The target player cannot lose that much life."}]}]}],
  ['loseLifeIfControllerControlsSubtype changeling', {"type":"effectProgram","program":[{"do":"if","condition":{"all":[{"playerExists":"you"},{"exists":{"controller":"you","creatureType":"Elf"}}]},"then":[{"op":"loseLife","players":{"seat":2},"amount":2,"error":"The target player cannot lose that much life."}]}]}, (t) => {
    t.seats[0].battlefieldCards.push(card('shape', 'Shapeshifter', 'Creature — Shapeshifter', { keywords: ['Changeling'] }))
  }],
  ['loseLifeToOpponentsWithPoisonCounters', {
    type: 'effectProgram',
    program: [
      {
        op: 'loseLife',
        players: { set: 'opponents', where: { poisonCounters: { gte: 3 } } },
        amount: 2,
        error: 'An opponent cannot lose that much life.',
      },
    ],
  }],
  ['loseLifeToEachOpponentBySourceCounter', {
    type: 'effectProgram',
    program: [
      {
        op: 'loseLife',
        players: { set: 'opponents', seatedOnly: true },
        amount: { counters: 'soul', of: { lookup: 'anyZone' } },
        error: 'The opponent cannot lose that much life.',
      },
    ],
  }],
  ['loseLifeToEachOpponentBySourceCounter graveyard source', {
    type: 'effectProgram',
    program: [
      {
        op: 'loseLife',
        players: { set: 'opponents', seatedOnly: true },
        amount: { counters: 'soul', of: { lookup: 'anyZone' } },
        error: 'The opponent cannot lose that much life.',
      },
    ],
  }, (t) => {
    const [source] = t.seats[0].battlefieldCards.splice(0, 1)
    t.seats[0].graveyardCards.push(source)
  }],
  ['loseLifeToEachOpponentBySourceCounter unseated opponent', {
    type: 'effectProgram',
    program: [
      {
        op: 'loseLife',
        players: { set: 'opponents', seatedOnly: true },
        amount: { counters: 'soul', of: { lookup: 'anyZone' } },
        error: 'The opponent cannot lose that much life.',
      },
    ],
  }, (t) => { delete t.seats[2].resumeToken }],
  ['tapPermanent', {"targetCardId":"bear","type":"effectProgram","clause":"tapPermanent","targeted":false,"program":[{"op":"tap","objects":{"card":"bear"}}]}],
  ['tapPermanent already tapped', {"targetCardId":"golem","type":"effectProgram","clause":"tapPermanent","targeted":false,"program":[{"op":"tap","objects":{"card":"golem"}}]}],
  ['tapPermanent missing', {"targetCardId":"nothing","type":"effectProgram","clause":"tapPermanent","targets":[{"cardId":"targetCard"}],"program":[{"op":"tap","objects":{"card":{"slot":"targetCardId"}}}]}],
  ['tapPermanent second combat', {"targetCardId":"bear","requiresFirstCombatPhase":true,"type":"effectProgram","clause":"tapPermanent","targeted":false,"program":[{"do":"if","condition":{"fact":"firstCombatPhase"},"then":[{"op":"tap","objects":{"card":"bear"}}]}]}, (t) => { t.turnState.combatPhaseNumber = 2 }],
  ['tapPermanent first combat', {"targetCardId":"bear","requiresFirstCombatPhase":true,"type":"effectProgram","clause":"tapPermanent","targeted":false,"program":[{"do":"if","condition":{"fact":"firstCombatPhase"},"then":[{"op":"tap","objects":{"card":"bear"}}]}]}, (t) => { t.turnState.combatPhaseNumber = 1 }],
  ['tapPermanent attached to source', {"targetCardId":"attachedToSource","type":"effectProgram","clause":"tapPermanent","targeted":false,"program":[{"op":"tap","objects":{"attachedToSource":true}}]}, (t) => { t.seats[0].battlefieldCards[0].attachedToCardId = 'bear' }],
  ['untapPermanent', {"targetCardId":"golem","type":"effectProgram","clause":"untapPermanent","targeted":false,"program":[{"op":"untap","objects":{"card":"golem"}}]}],
  ['untapPermanent restores linked control', {"targetCardId":"golem","type":"effectProgram","clause":"untapPermanent","targeted":false,"program":[{"op":"untap","objects":{"card":"golem"}}]}, (t) => {
    t.seats[0].battlefieldCards.push(card('stolen', 'Stolen', 'Creature — Ox', {
      ownerSeatId: 2, controlLinkedSourceCardId: 'golem', controlLinkedOriginalControllerSeatId: 2,
      controlLinkedControllerSeatId: 1, controlLinkedRequiresSourceTapped: true,
    }))
  }],
  ['untapSourcePermanent', {"type":"effectProgram","program":[{"op":"untap","objects":{"source":true}}]}, (t) => { t.seats[0].battlefieldCards[0].rotation = 90 }],
  ['untapSourcePermanent declined', {"type":"effectProgram","program":[]}, (t) => { t.seats[0].battlefieldCards[0].rotation = 90 }],
  ['tapOrUntapAttachedCreature tap', {"type":"effectProgram","program":[{"op":"tap","objects":{"attachedToSource":true}}]}, (t) => { t.seats[0].battlefieldCards[0].attachedToCardId = 'bear' }],
  ['tapOrUntapAttachedCreature untap', {"type":"effectProgram","program":[{"op":"untap","objects":{"attachedToSource":true}}]}, (t) => { t.seats[0].battlefieldCards[0].attachedToCardId = 'golem' }],
  ['tapOrUntapAttachedCreature decline', {"type":"effectProgram","program":[]}, (t) => { t.seats[0].battlefieldCards[0].attachedToCardId = 'golem' }],
  ['tapOrUntapAttachedCreature no choice', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"attachedToSource":true},"match":{}},"then":[{"do":"if","condition":{"objects":{"attachedToSource":true},"match":{"tapped":true}},"then":[{"do":"chooseOption","chooser":"you","bind":"tapOrUntap","prompt":"You may untap the equipped creature.","from":{"values":[{"value":"untap","label":"Untap it"},{"value":"decline","label":"Decline"}]}},{"do":"if","condition":{"chosen":"tapOrUntap","value":"untap"},"then":[{"op":"untap","objects":{"attachedToSource":true}}]}],"else":[{"do":"chooseOption","chooser":"you","bind":"tapOrUntap","prompt":"You may tap the equipped creature.","from":{"values":[{"value":"tap","label":"Tap it"},{"value":"decline","label":"Decline"}]}},{"do":"if","condition":{"chosen":"tapOrUntap","value":"tap"},"then":[{"op":"tap","objects":{"attachedToSource":true}}]}]}]}]}],
  ['tapOrUntapTargetCreature tap', {
    type: 'effectProgram',
    program: [{ op: 'tap', objects: { card: 'bear', where: { types: ['Creature'] } } }],
  }],
  ['tapOrUntapTargetCreature untap', {
    type: 'effectProgram',
    program: [{ op: 'untap', objects: { card: 'golem', where: { types: ['Creature'] } } }],
  }],
  ['tapOrUntapTargetCreature noncreature', {
    type: 'effectProgram',
    program: [{ op: 'tap', objects: { card: 'forest', where: { types: ['Creature'] } } }],
  }],
  ['tapOrUntapTargetCreature no choice', {
    type: 'effectProgram',
    program: [
      {
        do: 'if',
        condition: { objects: { card: 'bear', where: { types: ['Creature'] } }, match: {} },
        then: [
          {
            do: 'chooseOption',
            chooser: 'you',
            prompt: 'Tap or untap the targeted creature?',
            bind: 'tapChoice',
            from: {
              values: [
                { value: 'tap', label: 'Tap it' },
                { value: 'untap', label: 'Untap it' },
                { value: 'decline', label: 'Decline' },
              ],
            },
          },
          {
            do: 'if',
            condition: { chosen: 'tapChoice', value: 'tap' },
            then: [{ op: 'tap', objects: { card: 'bear', where: { types: ['Creature'] } } }],
          },
          {
            do: 'if',
            condition: { chosen: 'tapChoice', value: 'untap' },
            then: [{ op: 'untap', objects: { card: 'bear', where: { types: ['Creature'] } } }],
          },
        ],
      },
    ],
  }],
  ['tapAllCreaturesOfTargetSeat', {"type":"effectProgram","program":[{"do":"if","condition":{"playerExists":{"seat":2}},"then":[{"op":"tap","objects":{"all":{"controller":{"seat":2},"types":["Creature"]}}}]}]}, (t) => {
    t.seats[1].battlefieldCards.push(card('wolf', 'Wolf', 'Creature — Wolf', { ownerSeatId: 2 }))
  }],
  ['tapAllCreaturesOfTargetSeat own', {"type":"effectProgram","program":[{"do":"if","condition":{"playerExists":{"seat":1}},"then":[{"op":"tap","objects":{"all":{"controller":{"seat":1},"types":["Creature"]}}}]}]}],
  ['tapAllCreaturesOfTargetSeat eliminated', {"type":"effectProgram","program":[{"do":"if","condition":{"playerExists":{"seat":2}},"then":[{"op":"tap","objects":{"all":{"controller":{"seat":2},"types":["Creature"]}}}]}]}, (t) => {
    t.seats[1].battlefieldCards.push(card('wolf', 'Wolf', 'Creature — Wolf', { ownerSeatId: 2 }))
    t.seats[1].isEliminated = true
  }],
  ['untapControlledLands', {"type":"effectProgram","program":[{"op":"untap","objects":{"all":{"controller":"you","types":["Land"],"tapped":true}}}]}, (t) => {
    for (const entry of t.seats[0].battlefieldCards) entry.rotation = 90
  }],
  ['untapControlledLands other seat', {"type":"effectProgram","program":[{"do":"if","condition":{"playerExists":{"seat":2}},"then":[{"op":"untap","objects":{"all":{"controller":{"seat":2},"types":["Land"],"tapped":true}}}]}]}, (t) => { t.seats[1].battlefieldCards[1].rotation = 90 }],
  ['untapAttackingCreatures', {
    type: 'effectProgram',
    program: [{ op: 'untap', objects: { all: { attacking: true, types: ['Creature'] } } }],
  }, (t) => {
    t.turnState.attackers = [{ cardId: 'golem', defenderSeatId: 2 }, { cardId: 'source', defenderSeatId: 2 }]
    t.seats[0].battlefieldCards[0].rotation = 90
  }],
  ['drawCards unresolved controller', {"type":"effectProgram","label":"Draw cards.","program":[{"op":"draw","players":"you","amount":2}]}],
  ['drawCards', {"type":"effectProgram","label":"Draw cards.","program":[{"op":"draw","players":{"seat":1},"amount":2}]}],
  ['native Omen Machine prevents a draw', {"type":"effectProgram","label":"Draw cards.","program":[{"op":"draw","players":{"seat":1},"amount":1}]}, ({ seats }) => {
    seats[0].battlefieldCards[0] = card('source', 'Omen Machine', 'Artifact', {
      oracle_text: "Players can't draw cards. At the beginning of each player's draw step, that player exiles the top card of their library. If it's a land card, the player puts it onto the battlefield. Otherwise, the player casts it without paying its mana cost if able.",
    })
  }],
  ['native Omen Machine and Uba Mask suspend a noncommuting draw replacement order',
    { type: 'effectProgram', program: [{ op: 'draw', players: { seat: 1 }, amount: 1 }] }, ({ seats, turnState }) => {
      seats[0].battlefieldCards[0] = card('omen', 'Omen Machine', 'Artifact', {
        oracle_text: "Players can't draw cards. At the beginning of each player's draw step, that player exiles the top card of their library. If it's a land card, the player puts it onto the battlefield. Otherwise, the player casts it without paying its mana cost if able.",
      })
      seats[0].battlefieldCards.push(card('uba', 'Uba Mask', 'Artifact', {
        oracle_text: 'If a player would draw a card, that player exiles that card face up instead.\nEach player may play lands and cast spells from among cards they exiled with this artifact this turn.',
      }))
      turnState.replacementEffects = [
        { id: 'card:omen:0', eventType: 'draw', operation: { type: 'prevent' }, sourceCardId: 'omen',
          controllerSeatId: 1, timestamp: 1 },
        { id: 'card:uba:0', eventType: 'draw', operation: { type: 'ubaMaskDraw' }, sourceCardId: 'uba',
          controllerSeatId: 1, timestamp: 2 },
      ]
    }, { cardIds: ['card:uba:0', 'card:omen:0'] }],
  ['drawCards other seat', {"type":"effectProgram","label":"Draw cards.","program":[{"op":"draw","players":{"seat":2},"amount":1}]}],
  ['drawCards missing seat', {"type":"effectProgram","label":"Draw cards.","program":[{"op":"draw","players":{"seat":9},"amount":1}]}],
  ['drawCards over limit', { type: 'drawCards', seatId: 1, count: 101 }],
  ['drawCards empty library', {"type":"effectProgram","label":"Draw cards.","program":[{"op":"draw","players":{"seat":3},"amount":2}]}, (t) => { t.seats[2].mainDeck = [] }],
  ['drawCards X', {"type":"effectProgram","label":"Draw cards.","program":[{"op":"draw","players":{"seat":1},"amount":{"stackX":{"max":999}}}]}, (t) => { t.stack.xValue = 3 }],
  ['drawCards count controlledPermanentNotOwnedCount', {"type":"effectProgram","label":"Draw cards.","program":[{"op":"draw","players":{"seat":1},"amount":{"count":{"controller":"you","ownedByController":false}}}]}, (t) => { t.seats[0].battlefieldCards[1].ownerSeatId = 2 }],
  ['drawCards count controlledCreatureSubtypeCount', {"type":"effectProgram","label":"Draw cards.","program":[{"op":"draw","players":{"seat":1},"amount":{"count":{"controller":"you","types":["Creature"],"creatureType":"Golem"}}}]}, null],
  ['drawCards count sourceLinkedExileCount', {"type":"effectProgram","label":"Draw cards.","program":[{"op":"draw","players":{"seat":1},"amount":{"linkedExileCount":true}}]}, (t) => {
    t.seats[1].exileCards.push(card('x1', 'Linked', 'Instant', { exiledWithCardId: 'source' }))
  }],
  ['drawCards count controlledEquipmentCount', {"type":"effectProgram","label":"Draw cards.","program":[{"op":"draw","players":{"seat":1},"amount":{"count":{"controller":"you","typeLineHas":"Equipment"}}}]}, (t) => { t.seats[0].battlefieldCards.push(card('eq', 'Sword', 'Artifact — Equipment')) }],
  ['drawCards count controlledCreatureCount', {"type":"effectProgram","label":"Draw cards.","program":[{"op":"draw","players":{"seat":1},"amount":{"count":{"controller":"you","types":["Creature"]}}}]}, null],
  ['drawCards count tappedOpponentCreatureCount', {"type":"effectProgram","label":"Draw cards.","program":[{"op":"draw","players":{"seat":1},"amount":{"count":{"controller":"opponents","tapped":true,"types":["Creature"]}}}]}, null],
  ['drawCards count controlledArtifactCount', {"type":"effectProgram","label":"Draw cards.","program":[{"op":"draw","players":{"seat":1},"amount":{"count":{"controller":"you","types":["Artifact"]}}}]}, null],
  ['drawCards count controlledMulticoloredPermanentCount', {"type":"effectProgram","label":"Draw cards.","program":[{"op":"draw","players":{"seat":1},"amount":{"count":{"controller":"you","multicolored":true}}}]}, (t) => { t.seats[0].battlefieldCards[1].colors = ['G', 'W'] }],
  ['drawCards count sourceCounterCount', {"type":"effectProgram","label":"Draw cards.","program":[{"op":"draw","players":{"seat":1},"amount":{"counters":"charge","of":{"lookup":"battlefieldOrSnapshot"}}}]}, null],
  ['drawCards count sourceCounterCountAtResolution', {"type":"effectProgram","label":"Draw cards.","program":[{"op":"draw","players":{"seat":1},"amount":{"counters":"charge","of":{"lookup":"battlefield"}}}]}, null],
  ['drawCards count maximumHandSizeDifference', {"type":"effectProgram","label":"Draw cards.","program":[{"op":"draw","players":{"seat":1},"amount":{"atLeast":0,"of":{"minus":[5,{"handSize":"you"}]}}}]}, null],
  ['drawCards count modifiedCreatureCount', {"type":"effectProgram","label":"Draw cards.","program":[{"op":"draw","players":{"seat":1},"amount":{"count":{"controller":"you","types":["Creature"],"modified":true}}}]}, (t) => {
    t.seats[0].battlefieldCards[1].plusOneCounters = 1
    t.seats[0].battlefieldCards.push(card('aura', 'Aura', 'Enchantment — Aura', { attachedToCardId: 'construct' }))
  }],
  ['drawCards count controlledArtifactSubtypeCount', {"type":"effectProgram","label":"Draw cards.","program":[{"op":"draw","players":{"seat":1},"amount":{"count":{"controller":"you","types":["Artifact"],"subtype":"Golem"}}}]}, null],
  ['drawCards count unknownCount', { type: 'drawCards', seatId: 1, count: { kind: 'unknownCount' } }, null],
  ['drawCards condition attachedToSourceTypeLine', {"type":"effectProgram","label":"Draw cards.","program":[{"do":"if","condition":{"objects":{"attachedToSource":true},"match":{"typeLineHas":"Creature"}},"then":[{"op":"draw","players":{"seat":1},"amount":1}]}]}, (t) => { t.seats[0].battlefieldCards[0].attachedToCardId = 'bear' }],
  ['drawCards condition attachedToSourceTypeLine negated', {"type":"effectProgram","label":"Draw cards.","program":[{"do":"if","condition":{"not":{"objects":{"attachedToSource":true},"match":{"typeLineHas":"Creature"}}},"then":[{"op":"draw","players":{"seat":1},"amount":1}]}]}, null],
  ['drawCards condition landNotPlayedThisTurn', {"type":"effectProgram","label":"Draw cards.","program":[{"do":"if","condition":{"all":[{"playerExists":"you"},{"not":{"fact":"landPlayedThisTurn"}}]},"then":[{"op":"draw","players":{"seat":1},"amount":1}]}]}, null],
  ['drawCards condition landNotPlayedThisTurn played', {"type":"effectProgram","label":"Draw cards.","program":[{"do":"if","condition":{"all":[{"playerExists":"you"},{"not":{"fact":"landPlayedThisTurn"}}]},"then":[{"op":"draw","players":{"seat":1},"amount":1}]}]}, (t) => { t.turnState.landPlayedSeatIdsThisTurn = [1] }],
  ['drawCards condition emptyHandAtTurnStart', {"type":"effectProgram","label":"Draw cards.","program":[{"do":"if","condition":{"all":[{"playerExists":"you"},{"fact":"handEmptyAtTurnStart"}]},"then":[{"op":"draw","players":{"seat":1},"amount":1}]}]}, (t) => { t.turnState.handSizeAtTurnStartBySeatId = { 1: 0 } }],
  ['drawCards condition nonemptyHandAtTurnStart', {"type":"effectProgram","label":"Draw cards.","program":[{"do":"if","condition":{"all":[{"playerExists":"you"},{"fact":"handNonemptyAtTurnStart"}]},"then":[{"op":"draw","players":{"seat":1},"amount":1}]}]}, (t) => { t.turnState.handSizeAtTurnStartBySeatId = { 1: 4 } }],
  ['drawCards condition controlledPermanentTypeCountAtLeast', {"type":"effectProgram","label":"Draw cards.","program":[{"do":"if","condition":{"all":[{"playerExists":"you"},{"compare":{"count":{"controller":"you","types":["artifact"]}},"is":"gte","to":3}]},"then":[{"op":"draw","players":{"seat":1},"amount":1}]}]}, null],
  ['drawCards condition distinctControlledLandNamesAtLeast', {"type":"effectProgram","label":"Draw cards.","program":[{"do":"if","condition":{"all":[{"playerExists":"you"},{"compare":{"distinctNames":{"controller":"you","types":["Land"]}},"is":"gte","to":2}]},"then":[{"op":"draw","players":{"seat":1},"amount":1}]}]}, null],
  ['drawCards condition distinctControlledLandNamesAtLeast unmet', {"type":"effectProgram","label":"Draw cards.","program":[{"do":"if","condition":{"all":[{"playerExists":"you"},{"compare":{"distinctNames":{"controller":"you","types":["Land"]}},"is":"gte","to":3}]},"then":[{"op":"draw","players":{"seat":1},"amount":1}]}]}, null],
  ['drawCards condition controlledLandSubtypeCountAtLeast', {"type":"effectProgram","label":"Draw cards.","program":[{"do":"if","condition":{"all":[{"playerExists":"you"},{"compare":{"count":{"controller":"you","types":["Land"],"subtype":"Forest","excludeCard":"forest2"}},"is":"gte","to":2}]},"then":[{"op":"draw","players":{"seat":1},"amount":1}]}]}, null],
  ['drawCards condition unknownCondition', {"type":"effectProgram","label":"Draw cards.","program":[]}, null],
  ['drawEachPlayerCards', {"type":"effectProgram","program":[{"op":"draw","players":{"set":"all","seatedOnly":true},"amount":1}]}],
  ['drawEachPlayerCards unseated', {"type":"effectProgram","program":[{"op":"draw","players":{"set":"all","seatedOnly":true},"amount":2}]}, (t) => { delete t.seats[1].resumeToken }],
  ['drawEachPlayerCards counters', {"type":"effectProgram","program":[{"op":"draw","players":{"set":"all","seatedOnly":true},"amount":{"counters":"charge","of":{"lookup":"battlefield"}}}]}],
  ['drawEachPlayerWithNamedPermanent', {
    type: 'effectProgram',
    program: [
      {
        op: 'draw',
        players: { set: 'all', seatedOnly: true, where: { controls: { name: 'Forest' } } },
        amount: 1,
      },
    ],
  }],
  ['drawForDifferentlyNamedLands', {"type":"effectProgram","program":[{"op":"draw","players":{"seat":1},"amount":{"distinctNames":{"controller":{"seat":1},"types":["Land"]}},"limit":1000}]}],
  ['drawForDifferentlyNamedLands missing', {"type":"effectProgram","program":[{"op":"draw","players":{"seat":9},"amount":{"distinctNames":{"controller":{"seat":9},"types":["Land"]}},"limit":1000}]}],
  ['drawForControlledColors', {"type":"effectProgram","program":[{"op":"draw","players":{"seat":1},"amount":{"distinctColors":{"controller":{"seat":1}}},"limit":1000}]}, (t) => { t.seats[0].battlefieldCards[2].colors = ['U', 'B'] }],
  ['optionalDrawCards accept', {
    type: 'effectProgram',
    program: [
      {
        do: 'may',
        chooser: { seat: 1 },
        prompt: 'You may draw 2 cards.',
        yesLabel: 'Draw 2 cards',
        noLabel: 'Decline',
        then: [{ op: 'draw', players: { seat: 1 }, amount: 2 }],
      },
    ],
  }, null, 'yes'],
  ['optionalDrawCards decline', {
    type: 'effectProgram',
    program: [
      {
        do: 'may',
        chooser: { seat: 1 },
        prompt: 'You may draw 2 cards.',
        yesLabel: 'Draw 2 cards',
        noLabel: 'Decline',
        then: [{ op: 'draw', players: { seat: 1 }, amount: 2 }],
      },
    ],
  }, null, 'no'],
  ...(() => {
    const stats = (t) => {
      Object.assign(t.seats[0].battlefieldCards[1], { power: '2', toughness: '2' })
      Object.assign(t.seats[0].battlefieldCards[2], { power: '3', toughness: '3' })
      Object.assign(t.seats[1].battlefieldCards[0], { power: '1', toughness: '1' })
    }
    const withSource = (extra) => (t) => {
      stats(t)
      Object.assign(t.seats[0].battlefieldCards[0], extra)
    }
    const damage = (name, instruction, setup = stats) => [name, instruction, setup]
    return [
      ["artifact Executioner's Capsule nonblack destroy",
        { type: 'effectProgram', targetCardId: 'bear', targets: [{ cardId: 'targetCard', requireCreature: true }],
          program: [{ op: 'destroy', objects: { card: { slot: 'targetCardId' },
            where: { not: { hasColor: 'B' } } } }] }, null, null,
        { type: 'destroyCreature', targetCardId: 'bear', targetFilter: 'nonblack' }],
      ['artifact damage Armageddon Clock',
        { type: 'effectProgram', program: [{ do: 'forEach',
          players: { set: 'all', seatedOnly: true }, bind: 'clockPlayer', body: [
            { op: 'dealDamage', amount: { damageSourceCounters: 'doom' },
              targetSeatId: { binding: 'clockPlayer' } },
          ] }] },
        (t) => { t.seats[0].battlefieldCards[0].doomCounters = 2 }, null,
        { type: 'artifactZoneAction', action: 'armageddonClockDamage' }],
      ['artifact energy Unstable Amulet',
        { type: 'effectProgram', program: [{ op: 'addEnergy', players: 'you', amount: 2,
          event: 'energy-counters-added' }] }, null, null,
        { type: 'artifactZoneAction', action: 'unstableAmuletEnergy' }],
      ['artifact counter Lightning Coils charge',
        {"type":"effectProgram","label":"Put counters.","program":[{"op":"addCounters","objects":{"source":true},"counterType":"charge","amount":1,"reportEvent":false}]}, null, null,
        { type: 'artifactZoneAction', action: 'lightningCoilsCounter' }],
      ['artifact designation King Solomon Frogs monarch',
        { type: 'effectProgram', program: [{ op: 'playerDesignation', player: 'you',
          designation: 'monarch', event: 'monarch-changed' }] }, null, null,
        { type: 'artifactZoneAction', action: 'becomeMonarch' }],
  ['artifact Knowledge Pool replaces spell cast',
    { type: 'effectProgram', eventCardId: 'pool-event', eventSeatId: 1, program: [
      // The other cards exiled with Knowledge Pool, bound before the cast spell
      // joins them.
      { do: 'chooseObjects', chooser: 'you', prompt: 'The cards exiled with Knowledge Pool.',
        from: { cards: { zones: [{ zone: 'exile', where: { exiledWith: 'source', not: { types: ['Land'] } } }] } },
        min: 0, max: 30, all: true, bind: 'poolCards' },
      { op: 'exileSpellFromStack', card: { slot: 'eventCardId' } },
      { do: 'offerCast', chooser: { seat: { slot: 'eventSeatId' } },
        prompt: 'You may cast a card exiled with Knowledge Pool without paying its mana cost.',
        cardsFrom: 'poolCards', cast: { free: true }, bind: 'knowledgePoolCast' },
    ] },
    ({ seats, below }) => {
      seats[0].battlefieldCards[0] = card('source', 'Knowledge Pool', 'Artifact')
      seats[0].exileCards.push(card('pool-linked', 'Divination', 'Sorcery', {
        ownerSeatId: 1, exiledWithCardId: 'source', oracle_text: 'Draw two cards.', cmc: 3,
      }))
      below.push({ id: 'pool-event-stack', kind: 'spell', sourceZone: 'hand', ownerSeatId: 1,
        controllerSeatId: 1, cardSnapshot: card('pool-event', 'Pool Event', 'Instant') })
    }, null,
    { type: 'artifactZoneAction', action: 'knowledgePoolReplace', eventCardId: 'pool-event', seatId: 1 }],
      ['artifact Knowledge Pool imprints three from each library',
        artifactZoneProgram('knowledgePoolImprint'),
        ({ seats }) => {
          seats[0].battlefieldCards[0] = card('source', 'Knowledge Pool', 'Artifact')
          seats.forEach((seat) => { seat.mainDeck.push(card(`pool-${seat.id}-top`, 'Pool Top', 'Instant', {
            ownerSeatId: seat.id,
          })) })
        }, null, { type: 'artifactZoneAction', action: 'knowledgePoolImprint' }],
      ['artifact King Solomon frogs exiles entrant and draws',
        { type: 'effectProgram', targets: [{ cardId: 'targetCard', requirePermanent: true, requireOpponentControlled: true, requireManaValueAtLeast: 3 }], targetCardId: 'targetCard', program: [{ do: 'forEach', bind: 'exiled',
          objects: { card: { slot: 'targetCardId' }, where: { controller: 'opponents', manaValueAtLeast: 3 } },
          body: [
            { op: 'exilePermanent', objects: { binding: 'exiled' }, linkToSource: true },
            { op: 'draw', players: { binding: 'exiled' }, amount: 1 },
          ] }] },
        ({ seats, stack }) => {
          seats[0].battlefieldCards[0] = card('source', "King Solomon's Frogs", 'Artifact')
          seats[1].battlefieldCards.push(card('frogs-target', 'Target Artifact', 'Artifact', {
            ownerSeatId: 2, cmc: 3,
          }))
          stack.targetCardId = 'frogs-target'
        }, null,
        { type: 'artifactZoneAction', action: 'kingSolomonsFrogsEnter', targetCardId: 'targetCard' }],
      ['artifact Lightning Coils spends charge for Elementals',
        artifactZoneProgram('lightningCoilsTokens'),
        ({ seats }) => {
          const coils = card('source', 'Lightning Coils', 'Artifact', { chargeCounters: 5 })
          seats[0].battlefieldCards[0] = coils
        }, null, { type: 'artifactZoneAction', action: 'lightningCoilsTokens' }],
      ['artifact Phoenix Down returns a tapped creature',
        {"type":"effectProgram","choiceCardId":"phoenix-creature","program":[{"do":"if","condition":{"cardIn":{"card":{"slot":"choiceCardId"},"zone":"graveyard","player":"you","where":{"types":["Creature"],"manaValueAtMost":4}}},"then":[{"op":"returnCreatureFromGraveyard","card":{"slot":"choiceCardId"},"tapped":true}],"else":[{"do":"if","condition":{"objects":{"card":{"slot":"choiceCardId"},"where":{"anyOf":[{"subtype":"Skeleton"},{"subtype":"Spirit"},{"subtype":"Zombie"}]}},"match":{}},"then":[{"op":"exilePermanent","objects":{"card":{"slot":"choiceCardId"}}}]}]}]},
        ({ seats, stack }) => {
          const phoenixDownCard = card('source', 'Phoenix Down', 'Artifact')
          seats[0].battlefieldCards[0] = phoenixDownCard
          seats[0].graveyardCards.push(card('phoenix-creature', 'Phoenix', 'Creature — Phoenix', {
            ownerSeatId: 1, cmc: 4,
          }))
          stack.targetCardId = 'phoenix-creature'
        }, null,
        { type: 'artifactZoneAction', action: 'phoenixDown', targetCardId: 'targetCard' }],
      ['artifact Perpetual Timepiece returns a selected graveyard card',
        {"type":"effectProgram","targetCardIds":["timepiece-card"],"program":[{"do":"forEach","cardIds":{"slot":"targetCardIds"},"bind":"card","body":[{"op":"moveGraveyardCard","cardFrom":"card","to":"libraryBottom"}]},{"op":"shuffle","players":{"set":"all","seatedOnly":true}}]},
        ({ seats }) => {
          seats[0].battlefieldCards[0] = card('source', 'Perpetual Timepiece', 'Artifact')
          seats[0].graveyardCards.push(card('timepiece-card', 'Selected Card', 'Sorcery', { ownerSeatId: 1 }))
        }, null,
        { type: 'artifactZoneAction', action: 'perpetualTimepiece', targetCardIds: ['timepiece-card'] }],
      // The baseline took the chosen card from the activation; the program
      // has the target opponent choose it on resolution.
      ['artifact Phyrexian Grimoire exiles one of the top two',
        { type: 'effectProgram', targetSeatId: 2, program: [
          { do: 'chooseObjects', chooser: { seat: { slot: 'targetSeatId' } }, prompt: 'Choose one of the top two cards of that player’s graveyard to exile.',
            from: { cards: { player: 'you', zones: [{ zone: 'graveyard', top: 2 }] } }, min: 1, max: 1, bind: 'exiled' },
          { do: 'chooseObjects', chooser: 'you', prompt: 'The other card goes to your hand.',
            from: { cards: { player: 'you', zones: [{ zone: 'graveyard', top: 2, where: { notBound: 'exiled' } }] } },
            min: 1, max: 1, bind: 'kept' },
          { op: 'exileGraveyardCard', cardFrom: 'exiled', reportEvent: false },
          { op: 'moveGraveyardCard', cardFrom: 'kept', to: 'hand' },
        ] },
        ({ seats, stack }) => {
          seats[0].battlefieldCards[0] = card('source', 'Phyrexian Grimoire', 'Artifact')
          seats[0].graveyardCards.push(card('grimoire-first', 'First', 'Instant', { ownerSeatId: 1 }),
            card('grimoire-second', 'Second', 'Creature — Wizard', { ownerSeatId: 1 }))
          stack.targetCardId = 'grimoire-first'
        }, { cardIds: ['grimoire-first'] },
        { type: 'artifactZoneAction', action: 'phyrexianGrimoire' }],
      ['artifact Thought Prison damages for matching spell',
        { type: 'effectProgram', targetSeatId: 2,
          program: [{ op: 'dealDamage', targetSeatId: { slot: 'targetSeatId' }, amount: 2 }] },
        ({ seats, stack }) => {
          seats[0].battlefieldCards[0] = card('source', 'Thought Prison', 'Artifact', {
            imprintedCardName: 'Imprinted Sorcery', imprintedCardManaValue: 3,
            imprintedCardColors: ['blue'],
          })
          stack.eventCardSnapshot = card('matching-spell', 'Matching Spell', 'Sorcery', {
            cmc: 3, colors: ['blue'],
          })
          stack.eventSeatId = 2
        }, null,
        { type: 'artifactZoneAction', action: 'thoughtPrisonDamage', eventSeatId: 2 }],
      ['artifact Thought Prison chooses a nonland card from a revealed hand',
        {"type":"effectProgram","targets":[{"seatId":"targetSeat"}],"targetSeatId":2,"program":[{"do":"if","condition":{"playerExists":{"seat":{"slot":"targetSeatId"}}},"then":[{"op":"mark","mark":"handRevealed","player":{"seat":{"slot":"targetSeatId"}}},{"do":"chooseObjects","chooser":"you","prompt":"Choose a nonland card from the revealed hand to exile.","from":{"cards":{"player":{"seat":{"slot":"targetSeatId"}},"zones":[{"zone":"hand","where":{"not":{"types":["Land"]},"manaValueAtMost":999}}]}},"min":1,"max":1,"bind":"thoughtPrisonCard"},{"op":"mark","mark":"thoughtPrisonCardImprinted","cardFrom":"thoughtPrisonCard","data":{"targetSeatId":{"slot":"targetSeatId"}}}]}]},
        ({ seats, stack }) => {
          seats[0].battlefieldCards[0] = card('source', 'Thought Prison', 'Artifact')
          seats[1].handCards.push(
            card('prison-selected', 'Selected Sorcery', 'Sorcery', { ownerSeatId: 2, cmc: 2 }),
            card('prison-other', 'Other Sorcery', 'Sorcery', { ownerSeatId: 2, cmc: 3 }),
            card('prison-land', 'Land', 'Basic Land', { ownerSeatId: 2 }),
          )
          stack.targets = [{ seatId: 2 }]
        }, { cardIds: ['prison-selected'] },
        { type: 'artifactZoneAction', action: 'thoughtPrisonImprint', targetSeatId: 2 }],
      ['artifact Spellweaver Helix imprints two sorceries',
        { type: 'effectProgram', targetCardIds: ['helix-first', 'helix-second'],
          program: [
            { do: 'forEach', cardIds: { slot: 'targetCardIds' }, limit: 2, bind: 'helixCard', body: [
              { op: 'exileGraveyardCard', cardFrom: 'helixCard', linkToSource: true, reason: 'artifact-zone-action' },
            ] },
            { op: 'mark', mark: 'spellweaverHelixImprintedCards', data: { cardIds: { slot: 'targetCardIds' } } },
          ] },
        ({ seats, stack }) => {
          seats[0].battlefieldCards[0] = card('source', 'Spellweaver Helix', 'Artifact')
          seats[0].graveyardCards.push(
            card('helix-first', 'First Sorcery', 'Sorcery', { ownerSeatId: 1 }),
            card('helix-second', 'Second Sorcery', 'Sorcery', { ownerSeatId: 1 }),
          )
          stack.targetCardIds = ['helix-first', 'helix-second']
        }, null,
        { type: 'artifactZoneAction', action: 'spellweaverHelixImprint',
          targetCardIds: ['helix-first', 'helix-second'] }],
      ['artifact Scroll Rack draws and puts selected cards on top',
        {"type":"effectProgram","targetCardIds":["rack-selected"],"program":[{"do":"forEach","cardIds":{"slot":"targetCardIds"},"bind":"rackCard","body":[{"do":"if","condition":{"compare":{"librarySize":"you"},"is":"gt","to":0},"then":[{"op":"draw","players":"you","amount":1}]}]},{"do":"forEach","cardIds":{"slot":"targetCardIds"},"bind":"rackCard","body":[{"op":"mark","mark":"handCardPutOnLibraryTop","cardFrom":"rackCard"}]}]},
        ({ seats, stack }) => {
          seats[0].battlefieldCards[0] = card('source', 'Scroll Rack', 'Artifact')
          seats[0].handCards.push(card('rack-selected', 'Selected Card', 'Sorcery', { ownerSeatId: 1 }))
          seats[0].mainDeck.push(card('rack-drawn', 'Top Card', 'Sorcery', { ownerSeatId: 1 }))
          stack.targetCardIds = ['rack-selected']
        }, null,
        { type: 'artifactZoneAction', action: 'scrollRack', targetCardIds: ['rack-selected'] }],
      ['artifact Isochron Scepter imprints a selected instant',
        { type: 'effectProgram', program: [
          { do: 'chooseObjects', chooser: 'you', prompt: 'Choose an instant card with mana value 2 or less to exile.',
            from: { cards: { player: 'you', zones: [{ zone: 'hand', where: { types: ['Instant'], manaValueAtMost: 2 } }] } },
            min: 1, max: 1, bind: 'imprinted' },
          { op: 'exileHandCard', cardFrom: 'imprinted', linkToSource: true, imprintSource: true,
            reason: 'artifact-zone-action' },
        ] },
        ({ seats, stack }) => {
          seats[0].battlefieldCards[0] = card('source', 'Isochron Scepter', 'Artifact')
          seats[0].handCards.push(card('isochron-card', 'Instant Card', 'Instant', {
            ownerSeatId: 1, cmc: 2,
          }))
          stack.targetCardId = 'isochron-card'
        }, { cardIds: ['isochron-card'] },
        { type: 'artifactZoneAction', action: 'isochronImprint', targetCardId: 'isochron-card' }],
      ['artifact Sphere of Annihilation exiles eligible permanents and graveyard cards',
        { type: 'effectProgram', program: [
          { op: 'bindNumber', bind: 'voidCounters', amount: { counters: 'void', of: { lookup: 'battlefieldOrSnapshot' } } },
          { op: 'exilePermanent', objects: { all: { anyTypes: ['Creature', 'Planeswalker'],
            manaValueAtMostBound: 'voidCounters' } } },
          { op: 'exileGraveyard', players: 'all', linkTo: 'source', reportCards: true,
            where: { anyTypes: ['Creature', 'Planeswalker'], manaValueAtMostBound: 'voidCounters' } },
          { op: 'exilePermanent', objects: { source: true } },
        ] },
        ({ seats }) => {
          seats[0].battlefieldCards[0] = card('source', 'Sphere of Annihilation', 'Artifact', {
            voidCounters: 2,
          })
          seats[0].battlefieldCards.push(card('sphere-creature', 'Small Creature', 'Creature — Bear', {
            ownerSeatId: 1, cmc: 2,
          }), card('sphere-safe', 'Large Creature', 'Creature — Giant', { ownerSeatId: 1, cmc: 3 }))
          seats[1].graveyardCards.push(card('sphere-graveyard', 'Dead Creature', 'Creature — Bear', {
            ownerSeatId: 2, cmc: 1,
          }))
        }, null,
        { type: 'artifactZoneAction', action: 'sphereOfAnnihilation' }],
      ['artifact Semblance Anvil imprints a nonland card',
        {"type":"effectProgram","targets":[{"cardId":"targetCard","requirePermanent":true}],"targetCardId":"anvil-card","program":[{"do":"if","condition":{"cardIn":{"card":{"slot":"targetCardId"},"zone":"hand","player":"you","where":{"not":{"types":["Land"]}}}},"then":[{"op":"exileHandCard","card":{"slot":"targetCardId"},"linkToSource":true,"imprintSource":true,"recordTypeLine":true,"reason":"artifact-zone-action"}]}]},
        ({ seats, stack }) => {
          seats[0].battlefieldCards[0] = card('source', 'Semblance Anvil', 'Artifact')
          seats[0].handCards.push(card('anvil-card', 'Imprinted Spell', 'Sorcery', { ownerSeatId: 1 }))
          stack.targetCardId = 'anvil-card'
        }, null,
        { type: 'artifactZoneAction', action: 'semblanceAnvilImprint', targetCardId: 'anvil-card' }],
      ['artifact Wishing Well offers a matching graveyard spell',
        { type: 'effectProgram', targetCardId: 'well-card', program: [
          { op: 'bindNumber', bind: 'coins', amount: { counters: 'coin', of: { lookup: 'battlefieldOrSnapshot' } } },
          { do: 'chooseObjects', chooser: 'you', prompt: 'The target card, if it still matches.',
            from: { cards: { zones: [{ zone: 'graveyard', where: { cardIds: [{ slot: 'targetCardId' }],
              anyTypes: ['Instant', 'Sorcery'], manaValueIsBound: 'coins' } }] } },
            min: 0, max: 1, all: true, bind: 'wishedCard' },
          { do: 'offerCast', chooser: 'you',
            prompt: 'You may cast the matching instant or sorcery from your graveyard without paying its mana cost.',
            cardsFrom: 'wishedCard', cast: { free: true, exileOnResolve: true }, bind: 'wishingWellCast' },
        ] },
        ({ seats, stack }) => {
          seats[0].battlefieldCards[0] = card('source', 'Wishing Well', 'Artifact', {
            counters: { coin: 3 },
          })
          seats[0].graveyardCards.push(card('well-card', 'Matching Sorcery', 'Sorcery', {
            ownerSeatId: 1, cmc: 3,
          }))
          stack.targetCardId = 'well-card'
        }, { cardIds: ['well-card'] },
        { type: 'artifactZoneAction', action: 'wishingWellCast', targetCardId: 'well-card' }],
      ['artifact Wand of Wonder exiles an instant or sorcery from opponents',
        artifactZoneProgram('wandOfWonder'),
        ({ seats }) => {
          seats[0].battlefieldCards[0] = card('source', 'Wand of Wonder', 'Artifact')
          seats[1].mainDeck.push(
            card('wand-spell', 'Exiled Sorcery', 'Sorcery', { ownerSeatId: 2 }),
            card('wand-remainder', 'Remainder', 'Creature', { ownerSeatId: 2 }),
          )
        }, null, { type: 'artifactZoneAction', action: 'wandOfWonder' }],
      ["artifact River Song's Diary grants a random linked card permission",
        artifactZoneProgram('riverSongsDiaryCast'),
        ({ seats }) => {
          seats[0].battlefieldCards[0] = card('source', "River Song's Diary", 'Artifact')
          seats[0].exileCards.push(...Array.from({ length: 4 }, (_, index) =>
            card(`diary-linked-${index}`, `Linked Card ${index}`, 'Instant', {
              ownerSeatId: 1, exiledWithCardId: 'source',
            })))
        }, null, { type: 'artifactZoneAction', action: 'riverSongsDiaryCast' }],
      ["artifact Angel's Trumpet taps and damages the active player",
        { type: 'effectProgram', targetSeatId: 2, program: [
          { op: 'tap', bind: 'trumpeted', objects: { all: { controller: { seat: { slot: 'targetSeatId' } },
            types: ['Creature'], attackedThisTurn: false } } },
          { do: 'if', condition: { compare: { boundCards: 'trumpeted' }, is: 'gte', to: 1 },
            then: [{ op: 'dealDamage', targetSeatId: { slot: 'targetSeatId' }, amount: { boundCards: 'trumpeted' } }] },
        ] },
        ({ seats, turnState }) => {
          seats[0].battlefieldCards[0] = card('source', "Angel's Trumpet", 'Artifact')
          seats[1].battlefieldCards.push(
            card('trumpet-attacker', 'Attacker', 'Creature — Bear', { ownerSeatId: 2 }),
            card('trumpet-untapped', 'Untapped', 'Creature — Bear', { ownerSeatId: 2 }),
          )
          turnState.attackers = [{ cardId: 'trumpet-attacker' }]
        }, null,
        { type: 'artifactZoneAction', action: 'angelsTrumpet', eventSeatId: 2 }],
      ["artifact General's Regalia redirects damage from the chosen source",
        {"type":"effectProgram","targetCardId":"regalia-target","damageSourceCardId":"chosen-fire","program":[{"do":"if","condition":{"all":[{"filled":"damageSourceCardId"},{"objects":{"card":{"slot":"targetCardId"},"where":{"controller":"you"}},"match":{}}]},"then":[{"op":"addReplacement","effect":{"eventType":"damage","targetSeatId":"controller","sourceCardId":"sourceCard","damageSourceCardId":{"slot":"damageSourceCardId"},"duration":"untilEndOfTurn","remainingUses":1,"operation":{"type":"redirectCard","cardId":{"slot":"targetCardId"}}}}]}]},
        ({ seats, stack }) => {
          seats[0].battlefieldCards[0] = card('source', "General's Regalia", 'Artifact')
          seats[0].battlefieldCards.push(card('regalia-target', 'Shielded Creature', 'Creature — Bear', {
            ownerSeatId: 1,
          }))
          stack.chosenDamageSourceCardId = 'chosen-fire'
        }, null,
        { type: 'artifactZoneAction', action: 'generalsRegalia', targetCardId: 'regalia-target', damageSourceCardId: 'chosen-fire' }],
      ['artifact Jade Monolith redirects chosen-source damage to its controller',
        {"type":"effectProgram","targetCardId":"jade-target","damageSourceCardId":"jade-fire","program":[{"do":"if","condition":{"all":[{"filled":"damageSourceCardId"},{"objects":{"card":{"slot":"targetCardId"}},"match":{}}]},"then":[{"op":"addReplacement","effect":{"eventType":"damage","targetCardId":{"slot":"targetCardId"},"sourceCardId":"sourceCard","damageSourceCardId":{"slot":"damageSourceCardId"},"duration":"untilEndOfTurn","remainingUses":1,"operation":{"type":"redirectSeat","seatId":"controller"}}}]}]},
        ({ seats, stack }) => {
          seats[0].battlefieldCards[0] = card('source', 'Jade Monolith', 'Artifact')
          seats[0].battlefieldCards.push(card('jade-target', 'Shielded Creature', 'Creature — Bear', {
            ownerSeatId: 1,
          }))
          stack.chosenDamageSourceCardId = 'jade-fire'
        }, null,
        { type: 'artifactZoneAction', action: 'jadeMonolith', targetCardId: 'jade-target', damageSourceCardId: 'jade-fire' }],
      ['artifact Pentagram of the Ages prevents chosen-source damage to its controller',
        {"type":"effectProgram","damageSourceCardId":"pentagram-fire","program":[{"do":"if","condition":{"filled":"damageSourceCardId"},"then":[{"op":"addReplacement","effect":{"eventType":"damage","targetSeatId":"controller","sourceCardId":"sourceCard","damageSourceCardId":{"slot":"damageSourceCardId"},"duration":"untilEndOfTurn","remainingUses":1,"operation":{"type":"prevent"}}}]}]},
        ({ seats, stack }) => {
          seats[0].battlefieldCards[0] = card('source', 'Pentagram of the Ages', 'Artifact')
          stack.chosenDamageSourceCardId = 'pentagram-fire'
        }, null,
        { type: 'artifactZoneAction', action: 'pentagramOfTheAges', damageSourceCardId: 'pentagram-fire' }],
      ["artifact Mourner's Shield prevents damage from a source sharing the imprinted card's color",
        { type: 'effectProgram', damageSourceCardId: 'mourner-fire', program: [{ do: 'if', condition: { all: [
          { filled: 'damageSourceCardId' },
          { sharesColor: { card: { slot: 'damageSourceCardId' }, with: 'sourceImprinted' } },
        ] }, then: [{ op: 'addReplacement', effect: {
          eventType: 'damage', sourceCardId: 'sourceCard', damageSourceCardId: { slot: 'damageSourceCardId' },
          duration: 'untilEndOfTurn', controllerSeatId: 'controller', operation: { type: 'prevent' },
        } }] }] },
        ({ seats }) => {
          seats[0].battlefieldCards[0] = card('source', "Mourner's Shield", 'Artifact', {
            imprintedCardId: 'mourner-imprint',
          })
          seats[0].exileCards.push(card('mourner-imprint', 'Imprinted Red Card', 'Instant', {
            ownerSeatId: 1, colors: ['R'], exiledWithCardId: 'source',
          }))
          seats[0].battlefieldCards.push(card('mourner-fire', 'Red Source', 'Creature — Bear', {
            ownerSeatId: 1, colors: ['R'],
          }))
        }, null,
        { type: 'artifactZoneAction', action: 'mournersShieldPrevent', targetCardId: 'mourner-fire' }],
      ['artifact Nova Pentacle redirects the chosen source to an opponent creature',
        { type: 'effectProgram', targetCardId: 'nova-target', damageSourceCardId: 'nova-fire',
          program: [{ do: 'if', condition: { all: [
            { filled: 'damageSourceCardId' },
            { objects: { card: { slot: 'targetCardId' } }, match: { types: ['Creature'], controller: 'opponents' } },
          ] }, then: [{ op: 'addReplacement', effect: {
            eventType: 'damage', targetSeatId: 'controller', sourceCardId: 'sourceCard',
            damageSourceCardId: { slot: 'damageSourceCardId' }, duration: 'untilEndOfTurn', remainingUses: 1,
            operation: { type: 'redirectCard', cardId: { slot: 'targetCardId' } },
          } }] }] },
        ({ seats, stack }) => {
          seats[0].battlefieldCards[0] = card('source', 'Nova Pentacle', 'Artifact')
          seats[1].battlefieldCards.push(card('nova-target', 'Opponent Creature', 'Creature — Bear', {
            ownerSeatId: 2,
          }))
          stack.chosenDamageSourceCardId = 'nova-fire'
        }, null,
        { type: 'artifactZoneAction', action: 'novaPentacle', targetCardId: 'nova-target',
          damageSourceCardId: 'chosenDamageSource' }],
      ['artifact The Animus exiles a legendary creature and adds a memory counter',
        {"type":"effectProgram","targets":[{"cardId":"targetCard","requirePermanent":true}],"targetCardId":"animus-memory","program":[{"do":"if","condition":{"all":[{"objects":{"source":true},"match":{}},{"cardIn":{"card":{"slot":"targetCardId"},"zone":"graveyard","where":{"types":["Creature"],"supertypes":["Legendary"]}}}]},"then":[{"op":"exileGraveyardCard","card":{"slot":"targetCardId"},"linkToSource":true,"reportEvent":false},{"op":"addCounters","objects":{"card":{"slot":"targetCardId"}},"zone":"exile","counterType":"memory","amount":1}]}]},
        ({ seats }) => {
          seats[0].battlefieldCards[0] = card('source', 'The Animus', 'Artifact')
          seats[0].graveyardCards.push(card('animus-memory', 'Legendary Creature',
            'Legendary Creature — Elf', { ownerSeatId: 1 }))
        }, null,
        { type: 'artifactZoneAction', action: 'theAnimusImprint', targetCardId: 'animus-memory' }],
      ['artifact The Stasis Coffin grants protection from everything',
        artifactZoneProgram('theStasisCoffin'), null, null, { type: 'artifactZoneAction', action: 'theStasisCoffin' }],
      ['artifact Synthesis Pod exiles and grants the next mana value card',
        { type: 'effectProgram', targetSeatId: 2, program: [
          { do: 'if', condition: { playerExists: { seat: { slot: 'targetSeatId' } } }, then: [
            { op: 'exileTopUntil', library: { seat: { slot: 'targetSeatId' } }, until: 'manaValueOneAboveCostSpell',
              bind: 'synthesisPodHit', shuffleAfter: true, reportEvent: true, linkToSource: false },
            { op: 'grantLinkedExilePlayPermission', cardFrom: 'synthesisPodHit', source: 'source',
              linked: false, free: true, maxCasts: 1, duration: 'endOfCurrentTurn' },
          ] },
        ] },
        ({ seats, stack }) => {
          seats[0].battlefieldCards[0] = card('source', 'Synthesis Pod', 'Artifact')
          stack.costSpellSnapshot = card('pod-cost', 'Cost Spell', 'Sorcery', { cmc: 2 })
          seats[1].mainDeck.push(card('pod-hit', 'Hit', 'Sorcery', { cmc: 3, ownerSeatId: 2 }))
        }, null,
        { type: 'artifactZoneAction', action: 'synthesisPod', targetSeatId: 2 }],
      ['artifact The Animus copies a memory-imprinted creature until its controller\'s next turn',
        { type: 'effectProgram', targetCardId: 'animus-copy-target', secondTargetCardId: 'animus-copy-source',
          program: [{ do: 'if', condition: { all: [
            { objects: { card: { slot: 'targetCardId' } }, match: { types: ['Creature'], supertypes: ['Legendary'] } },
            { cardIn: { card: { slot: 'secondTargetCardId' }, zone: 'exile',
              where: { types: ['Creature'], counters: { type: 'memory', count: { gte: 1 } } } } },
          ] }, then: [{ op: 'modify', objects: { card: { slot: 'targetCardId' } }, duration: 'untilControllerNextTurn',
            copyOf: { slot: 'secondTargetCardId' } }] }] },
        ({ seats, stack }) => {
          seats[0].battlefieldCards[0] = card('source', 'The Animus', 'Artifact')
          seats[0].battlefieldCards.push(card('animus-copy-target', 'Target Legend',
            'Legendary Creature — Human', { ownerSeatId: 1 }))
          seats[0].exileCards.push(card('animus-copy-source', 'Exiled Legend',
            'Legendary Creature — Elf', { ownerSeatId: 1, counters: { memory: 1 } }))
          stack.secondTargetCardId = 'animus-copy-source'
        }, null,
        { type: 'artifactZoneAction', action: 'theAnimusCopy', targetCardId: 'animus-copy-target' }],
      ['artifact Territory Forge copies activated abilities from an exiled artifact',
        {"type":"effectProgram","targets":[{"cardId":"targetCard","requirePermanent":true}],"targetCardId":"forge-target","program":[{"do":"if","condition":{"all":[{"objects":{"source":true},"match":{}},{"objects":{"card":{"slot":"targetCardId"},"where":{"anyTypes":["Artifact","Land"]}},"match":{}}]},"then":[{"op":"exilePermanent","objects":{"card":{"slot":"targetCardId"}}},{"op":"copyActivatedAbilitiesFromExiledCard","card":{"slot":"targetCardId"}}]}]},
        ({ seats }) => {
          seats[0].battlefieldCards[0] = card('source', 'Territory Forge', 'Artifact')
          seats[1].battlefieldCards.push(card('forge-target', 'The Animus', 'Artifact', {
            ownerSeatId: 2,
          }))
        }, null,
        { type: 'artifactZoneAction', action: 'territoryForge', targetCardId: 'forge-target' }],
      ['artifact Whip of Erebos returns a creature with haste and next end step exile',
        {"type":"effectProgram","targets":[{"cardId":"targetCard","requirePermanent":true}],"targetCardId":"whip-returned","program":[{"op":"returnCreatureFromGraveyard","card":{"slot":"targetCardId"}},{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"duration":"untilEndOfTurn","addKeywords":["Haste"]},{"op":"scheduleAtEndStep","objects":{"card":{"slot":"targetCardId"}},"action":"exile"}]},
        ({ seats }) => {
          seats[0].battlefieldCards[0] = card('source', 'Whip of Erebos', 'Artifact')
          seats[0].graveyardCards.push(card('whip-returned', 'Returned Creature',
            'Creature — Bear', { ownerSeatId: 1, power: '2', toughness: '2' }))
        }, null,
        { type: 'artifactZoneAction', action: 'whipOfErebos', targetCardId: 'whip-returned' }],
      ['artifact Goblin Charbelcher reveals to a Mountain and deals doubled damage',
        { type: 'effectProgram', targetSeatId: 2, program: [
          { op: 'revealTopUntil', player: 'you', until: 'land', bind: 'revealed' },
          { do: 'forEach', entries: 'revealed', bind: 'revealedCard', body: [{ op: 'putTopOnBottom', player: 'you' }] },
          { op: 'dealDamage', targetCardId: { slot: 'targetCardId' }, targetSeatId: { slot: 'targetSeatId' },
            amount: { times: [
              { boundCards: 'revealed', where: { not: { types: ['Land'] } } },
              { if: { compare: { boundCards: 'revealed', where: { subtype: 'Mountain' } }, is: 'gte', to: 1 }, then: 2, else: 1 },
            ] } },
          { op: 'recordCardsRevealed', player: 'you', cardsFrom: 'revealed' },
        ] },
        ({ seats }) => {
          seats[0].battlefieldCards[0] = card('source', 'Goblin Charbelcher', 'Artifact')
          seats[0].mainDeck.push(card('belcher-spell', 'Spell', 'Sorcery', { ownerSeatId: 1 }),
            card('belcher-mountain', 'Mountain', 'Basic Land — Mountain', { ownerSeatId: 1 }))
        }, null,
        { type: 'artifactZoneAction', action: 'goblinCharbelcher', targetSeatId: 2 }],
      ['artifact Illusionary Mask casts a selected creature face down',
        { type: 'effectProgram', choiceCardId: 'mask-creature', program: [{ op: 'castCreatureFaceDown', card: { slot: 'choiceCardId' } }] },
        ({ seats, stack }) => {
          seats[0].battlefieldCards[0] = card('source', 'Illusionary Mask', 'Artifact')
          seats[0].handCards.push(card('mask-creature', 'Mask Creature', 'Creature — Human', {
            ownerSeatId: 1, cmc: 2, power: '3', toughness: '3', colors: ['G'],
          }))
          stack.xValue = 2
        }, null,
        { type: 'artifactZoneAction', action: 'illusionaryMask', targetCardId: 'mask-creature' }],
      ['artifact Timesifter exiles tied reveals until one player wins',
        artifactZoneProgram('timesifter'),
        ({ seats }) => {
          seats[0].battlefieldCards[0] = card('source', 'Timesifter', 'Artifact')
          seats[0].mainDeck.push(card('timesifter-low', 'Low', 'Sorcery', { ownerSeatId: 1, cmc: 1 }),
            card('timesifter-tie', 'Tie A', 'Sorcery', { ownerSeatId: 1, cmc: 3 }))
          seats[1].mainDeck.push(card('timesifter-high', 'High', 'Sorcery', { ownerSeatId: 2, cmc: 5 }),
            card('timesifter-tie-b', 'Tie B', 'Sorcery', { ownerSeatId: 2, cmc: 3 }))
        }, null, { type: 'artifactZoneAction', action: 'timesifter' }],
      ['artifact Isochron Scepter copies its linked spell',
        { type: 'effectProgram', program: [{ op: 'copyLinkedSpell', imprinted: true }] },
        ({ seats }) => {
          seats[0].battlefieldCards[0] = card('source', 'Isochron Scepter', 'Artifact', {
            imprintedCardId: 'linked-spell',
          })
          seats[0].exileCards.push(card('linked-spell', 'Differential Instant', 'Instant', {
            ownerSeatId: 1, exiledWithCardId: 'source',
          }))
        }, null, { type: 'artifactZoneAction', action: 'isochronCopy' }],
      ['artifact Panoptic Mirror copies its linked spell',
        { type: 'effectProgram', program: [{ op: 'copyLinkedSpell', imprinted: true }] },
        ({ seats }) => {
          seats[0].battlefieldCards[0] = card('source', 'Panoptic Mirror', 'Artifact', {
            imprintedCardId: 'linked-spell',
          })
          seats[0].exileCards.push(card('linked-spell', 'Differential Instant', 'Instant', {
            ownerSeatId: 1, exiledWithCardId: 'source',
          }))
        }, null, { type: 'artifactZoneAction', action: 'panopticCopy' }],
      ['artifact Jester’s Scepter exiles and remembers five card names',
        artifactZoneProgram('jestersImprint', { targetSeatId: 1 }),
        ({ seats }) => {
          seats[0].battlefieldCards[0] = card('source', "Jester's Scepter", 'Artifact')
          for (let index = 0; index < 5; index += 1) {
            seats[0].mainDeck.push(card(`jester-card-${index}`, `Card ${index}`, 'Sorcery', { ownerSeatId: 1 }))
          }
        }, null, { type: 'artifactZoneAction', action: 'jestersImprint', targetSeatId: 1 }],
      ['artifact Jester’s Scepter consumes a linked card and counters a name match',
        { type: 'effectProgram', choiceCardId: 'jester-linked', targetStackObjectId: 'target-spell',
          program: [{ do: 'if',
            condition: { cardIn: { card: { slot: 'choiceCardId' }, zone: 'exile', where: { exiledWith: 'source' } } },
            then: [
              { op: 'moveLinkedExileCardToGraveyard', card: { slot: 'choiceCardId' }, source: 'source' },
              { do: 'if', condition: { sameName: { card: { slot: 'choiceCardId' }, stackObject: { slot: 'targetStackObjectId' } } },
                then: [{ op: 'markSpellCountered', stackObject: { slot: 'targetStackObjectId' } }] },
            ] }] },
        ({ seats, stack, below }) => {
          seats[0].battlefieldCards[0] = card('source', "Jester's Scepter", 'Artifact', {
            jestersScepterImprintedNames: ['Shared Name'],
          })
          seats[0].exileCards.push(card('jester-linked', 'Shared Name', 'Sorcery', {
            ownerSeatId: 1, exiledWithCardId: 'source', faceDown: true,
          }))
          stack.targetStackObjectId = 'target-spell'
          stack.targetCardId = 'jester-linked'
          below.push({ id: 'target-spell', kind: 'spell', instructions: [],
            cardSnapshot: { name: 'Shared Name' } })
        }, null,
        { type: 'artifactZoneAction', action: 'jestersCounter',
          targetCardId: 'jester-linked', targetStackObjectId: 'target-spell' }],
      ['artifact Spellweaver Helix copies its other linked spell',
        { type: 'effectProgram', eventCardName: 'Matched Sorcery', program: [
          // The other card exiled with the Helix: the one without the cast spell's
          // name (either one when both share it).
          { do: 'chooseObjects', chooser: 'you', prompt: 'Choose the other card exiled with Spellweaver Helix to copy.',
            from: { cards: { zones: [{ zone: 'exile', where: { exiledWith: 'source', not: { name: { slot: 'eventCardName' } } } }] } },
            min: 1, max: 1, bind: 'helixOther' },
          { do: 'if', condition: { bound: 'helixOther' },
            then: [{ op: 'copyLinkedSpell', cardFrom: 'helixOther', chooseNewTargets: false }],
            else: [
              { do: 'chooseObjects', chooser: 'you', prompt: 'Choose a card exiled with Spellweaver Helix to copy.',
                from: { cards: { zones: [{ zone: 'exile', where: { exiledWith: 'source', name: { slot: 'eventCardName' } } }] } },
                min: 1, max: 1, bind: 'helixSameName' },
              { op: 'copyLinkedSpell', cardFrom: 'helixSameName', chooseNewTargets: false },
            ] },
        ] },
        ({ seats }) => {
          seats[0].battlefieldCards[0] = card('source', 'Spellweaver Helix', 'Artifact', {
            spellweaverHelixCardIds: ['helix-matched', 'helix-copy'],
          })
          seats[0].exileCards.push(card('helix-matched', 'Matched Sorcery', 'Sorcery', {
            ownerSeatId: 1, exiledWithCardId: 'source',
          }), card('helix-copy', 'Copied Sorcery', 'Sorcery', {
            ownerSeatId: 1, exiledWithCardId: 'source',
          }))
        }, null,
        { type: 'artifactZoneAction', action: 'spellweaverHelixCopy',
          eventCardSnapshot: { name: 'Matched Sorcery' } }],
      ['artifact Memory Vessel grants each player linked exile permissions',
        artifactZoneProgram('memoryVessel'),
        ({ seats }) => {
          seats[0].battlefieldCards[0] = card('source', 'Memory Vessel', 'Artifact')
        }, null, { type: 'artifactZoneAction', action: 'memoryVessel' }],
      ['artifact The Stone Brain exiles named cards and draws for hand hits',
        {"type":"effectProgram","targets":[{"seatId":"targetSeat"}],"targetSeatId":2,"program":[{"do":"if","condition":{"playerExists":{"seat":{"slot":"targetSeatId"}}},"then":[{"do":"if","condition":{"not":{"bound":"chosenCardName"}},"then":[{"do":"chooseName","chooser":"you","nameKind":"cardName","bind":"chosenCardName","prompt":"Choose a card name."}]},{"op":"exileCardsNamedFromZones","player":{"seat":{"slot":"targetSeatId"}},"nameFrom":"chosenCardName","zones":["graveyard","hand","library"],"maximum":4,"bindHandCount":"stoneBrainHandCount"},{"op":"draw","players":{"seat":{"slot":"targetSeatId"}},"amount":{"boundNumber":"stoneBrainHandCount"}},{"op":"shuffle","players":{"seat":{"slot":"targetSeatId"}}}]}]},
        ({ seats, stack }) => {
          seats[0].battlefieldCards[0] = card('source', 'The Stone Brain', 'Artifact')
          seats[1].graveyardCards.push(card('stone-yard', 'Shared Name', 'Sorcery', { ownerSeatId: 2 }))
          seats[1].handCards.push(card('stone-hand', 'Shared Name', 'Sorcery', { ownerSeatId: 2 }))
          seats[1].mainDeck.push(card('stone-library', 'Shared Name', 'Sorcery', { ownerSeatId: 2 }))
          stack.chosenCardName = 'Shared Name'
        }, null,
        { type: 'artifactZoneAction', action: 'theStoneBrain', targetSeatId: 2, chosenCardName: 'Shared Name' }],
      ['artifact Wizard’s Spellbook exiles and copies a graveyard spell',
        { type: 'effectProgram', targetCardId: 'spellbook-yard', program: [{ do: 'if',
          condition: { cardIn: { card: { slot: 'targetCardId' }, zone: 'graveyard', where: { anyTypes: ['Instant', 'Sorcery'] } } },
          then: [
            { op: 'exileGraveyardCard', card: { slot: 'targetCardId' }, linkToSource: true, reason: 'artifact-zone-action',
              reportEvent: false },
            { op: 'rollDie', sides: 20, bind: 'wizardSpellbookRoll', event: 'artifact-die-rolled' },
            { do: 'if', condition: { compare: { boundNumber: 'wizardSpellbookRoll' }, is: 'eq', to: 20 },
              // 20: copy each card exiled with the Spellbook; cast them free.
              then: [
                { do: 'chooseObjects', chooser: 'you', prompt: 'The cards exiled with Wizard’s Spellbook.',
                  from: { cards: { zones: [{ zone: 'exile', where: { exiledWith: 'source', anyTypes: ['Instant', 'Sorcery'] } }] } },
                  min: 0, max: 100, all: true, bind: 'spellbookCards' },
                { do: 'forEach', entries: 'spellbookCards', bind: 'spellbookCard',
                  body: [{ op: 'copySpellCard', cardFrom: 'spellbookCard', castWithoutPayingManaCost: true }] },
              ],
              else: [{ do: 'if', condition: { compare: { boundNumber: 'wizardSpellbookRoll' }, is: 'gte', to: 10 },
                // 10-19: copy it; cast the copy for {1}. 1-9: cast it free.
                then: [{ op: 'copySpellCard', card: { slot: 'targetCardId' }, manaCost: { generic: 1 } }],
                else: [{ op: 'copySpellCard', card: { slot: 'targetCardId' }, castWithoutPayingManaCost: true }] }] },
          ] }] },
        ({ seats }) => {
          seats[0].battlefieldCards[0] = card('source', "Wizard's Spellbook", 'Artifact')
          seats[0].graveyardCards.push(card('spellbook-yard', 'Spellbook Instant', 'Instant', { ownerSeatId: 1 }))
        }, null,
        { type: 'artifactZoneAction', action: 'wizardsSpellbook', targetCardId: 'spellbook-yard' }],
      ['artifact Wondrous Crucible exiles and copies a nonland card',
        artifactZoneProgram('wondrousCrucible'),
        ({ seats }) => {
          seats[0].battlefieldCards[0] = card('source', 'Wondrous Crucible', 'Artifact')
          seats[0].mainDeck = []
          seats[0].graveyardCards.push(card('crucible-yard', 'Crucible Spell', 'Instant', { ownerSeatId: 1 }))
        }, null, { type: 'artifactZoneAction', action: 'wondrousCrucible' }],
      ['artifact Phyrexian Portal begins its generic pile decision',
        { type: 'effectProgram', targetSeatId: 2, program: [{ do: 'if', condition: { all: [
          { playerExists: { seat: { slot: 'targetSeatId' } } },
          { compare: { librarySize: 'you' }, is: 'gte', to: 10 },
        ] }, then: [
          { do: 'chooseObjects', chooser: 'you', prompt: 'The top ten cards of your library.',
            from: { cards: { player: 'you', zones: [{ zone: 'library', top: 10 }] } }, min: 0, max: 10, all: true,
            bind: 'portalTopTen' },
          { do: 'chooseObjects', chooser: { seat: { slot: 'targetSeatId' } }, prompt: 'Divide the ten cards into two nonempty piles.',
            from: { binding: 'portalTopTen' }, min: 1, max: 9, bind: 'portalPileOne' },
          { op: 'splitCardBindings', cardsFrom: 'portalTopTen', selected: 'portalPileOne', bind: 'portalPileTwo' },
          { do: 'chooseOption', chooser: 'you', prompt: 'Choose one pile to exile; search the other pile.',
            from: { values: [{ value: 'pile-one', label: 'Pile one' }, { value: 'pile-two', label: 'Pile two' }] },
            bind: 'portalExileChoice' },
          { op: 'selectOppositeCardPile', choice: 'portalExileChoice', pileOne: 'portalPileOne',
            pileTwo: 'portalPileTwo', exile: 'portalExilePile', search: 'portalSearchPile' },
          { do: 'chooseObjects', chooser: 'you', prompt: 'Choose a card from the other pile to put into your hand.',
            from: { binding: 'portalSearchPile' }, min: 1, max: 1, bind: 'portalSearchCard' },
          { op: 'resolveLibraryCardPiles', search: 'portalSearchCard', exile: 'portalExilePile' },
        ] }] },
        ({ seats, stack }) => {
          activated({ stack })
          seats[0].battlefieldCards[0] = card('source', 'Phyrexian Portal', 'Artifact')
          seats[0].mainDeck = Array.from({ length: 10 }, (_, index) =>
            card(`portal-diff-${index}`, `Portal Card ${index}`, index % 2 ? 'Creature' : 'Sorcery'))
          stack.targetSeatId = 2
        }, null,
        { type: 'artifactZoneAction', action: 'phyrexianPortal', targetSeatId: 2 }],
      ['artifact Wand of Vertebrae shuffles selected graveyard cards',
        {"type":"effectProgram","targetCardIds":["vertebrae-card"],"program":[{"do":"forEach","cardIds":{"slot":"targetCardIds"},"limit":5,"bind":"card","body":[{"op":"moveGraveyardCard","cardFrom":"card","to":"libraryTop","reportEvent":false}]},{"op":"shuffle","players":"you"}]},
        ({ seats, stack }) => {
          seats[0].battlefieldCards[0] = card('source', 'Wand of Vertebrae', 'Artifact')
          seats[0].graveyardCards.push(card('vertebrae-card', 'Selected Card', 'Sorcery', { ownerSeatId: 1 }))
          stack.targetCardIds = ['vertebrae-card']
        }, null,
        { type: 'artifactZoneAction', action: 'wandOfVertebraeShuffle', targetCardIds: ['vertebrae-card'] }],
      ['artifact exile Legacy Weapon',
        { type: 'effectProgram', targetCardId: 'bear', targets: [{ cardId: 'targetCard' }],
          program: [{ op: 'exilePermanent', objects: { card: { slot: 'targetCardId' } } }] }, null, null,
        { type: 'artifactZoneAction', action: 'legacyWeaponExile', targetCardId: 'bear' }],
      ['artifact mill Wand of Vertebrae',
        {"type":"effectProgram","label":"Mill cards.","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The player milling cards is no longer in the game."},{"op":"mill","players":"you","amount":1,"error":"The player library or graveyard is unavailable."}]}, null, null,
        { type: 'artifactZoneAction', action: 'wandOfVertebraeMill' }],
      ['artifact mill Perpetual Timepiece',
        {"type":"effectProgram","label":"Mill cards.","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The player milling cards is no longer in the game."},{"op":"mill","players":"you","amount":2,"error":"The player library or graveyard is unavailable.","eventCardOrder":"bottomFirst","reportAmount":true}]}, null, null,
        { type: 'artifactZoneAction', action: 'timepieceMill' }],
      ['artifact exile Perilous Vault',
        { type: 'effectProgram', program: [{ op: 'exilePermanent',
          objects: { all: { another: true, not: { types: ['Land'] } } } }] }, null, null,
        { type: 'artifactZoneAction', action: 'perilousVault' }],
      ['artifact Oracle Vault play permission',
        { type: 'effectProgram', program: [
          { op: 'exileTopForPlay', library: 'you',
            permission: 'play', duration: 'endOfCurrentTurn', linkToSource: true },
          { op: 'addCounters', objects: { source: true }, counterType: 'brick', amount: 1 },
        ] },
        (t) => { t.seats[0].mainDeck.push(card('vault-top', 'Test Sorcery', 'Sorcery', {
          ownerSeatId: 1, mana_cost: '{1}{U}', cmc: 2,
        })) }, null,
        { type: 'artifactZoneAction', action: 'oraclesVaultPlay' }],
      ['artifact Oracle Vault free play permission',
        { type: 'effectProgram', program: [{ do: 'if',
          condition: { compare: { counters: 'brick', of: { lookup: 'battlefield' } }, is: 'gte', to: 3 },
          then: [
            { op: 'exileTopForPlay', library: 'you', permission: 'play',
              duration: 'endOfCurrentTurn', linkToSource: true, free: true },
            { op: 'addCounters', objects: { source: true }, counterType: 'brick', amount: 1 },
          ],
        }] },
        (t) => { t.stack.cardSnapshot.brickCounters = 3; t.stack.cardSnapshot.counters = { brick: 3 };
          t.seats[0].battlefieldCards.push(t.stack.cardSnapshot);
          t.seats[0].mainDeck.push(card('vault-free-top', 'Free Sorcery', 'Sorcery', { ownerSeatId: 1 })) }, null,
        { type: 'artifactZoneAction', action: 'oraclesVaultFreeCast' }],
      ['artifact Yggdrasil exile top three',
        { type: 'effectProgram', program: [{ op: 'exileFromLibrary', player: 'you',
          amount: 3, linkToSource: true, reason: 'artifact-zone-action' }] },
        (t) => { t.seats[0].mainDeck.push(
          card('yggdrasil-bottom', 'Bottom Card', 'Sorcery', { ownerSeatId: 1 }),
          card('yggdrasil-middle', 'Middle Card', 'Sorcery', { ownerSeatId: 1 }),
          card('yggdrasil-top', 'Top Card', 'Sorcery', { ownerSeatId: 1 }),
        ) }, null,
        { type: 'artifactZoneAction', action: 'yggdrasilExileTop' }],
      ['artifact Yggdrasil imprint creatures',
        { type: 'effectProgram', program: [{ op: 'exileGraveyard', players: 'you',
          cardTypes: 'creature', linkTo: 'source', reportCards: true }] },
        (t) => { t.seats[0].graveyardCards.push(
          card('ygg-graveyard-creature', 'Ygg Graveyard Creature', 'Creature — Bear', { ownerSeatId: 1 }),
          card('ygg-graveyard-spell', 'Ygg Graveyard Spell', 'Sorcery', { ownerSeatId: 1 }),
        ) }, null,
        { type: 'artifactZoneAction', action: 'yggdrasilImprint' }],
      ['artifact Serpent Soul-Jar Elf exile',
        { type: 'effectProgram', eventCardId: 'eventCard', program: [
          { op: 'exileGraveyardCard', card: { slot: 'eventCardId' }, linkToSource: true },
        ] },
        (t) => { t.stack.eventCardId = 'souljar-elf';
          t.stack.instructions[0].eventCardId = 'souljar-elf';
          t.seats[0].graveyardCards.push(card('souljar-elf', 'Dying Elf', 'Creature — Elf', {
            ownerSeatId: 1,
          })) }, null,
        { type: 'artifactZoneAction', action: 'serpentsSoulJarExile', eventCardId: 'souljar-elf' }],
      ['artifact Idol of Endurance imprint',
        { type: 'effectProgram', program: [{ op: 'exileGraveyard', players: 'you',
          cardTypes: 'creature', maxManaValue: 3, linkTo: 'source',
          playPermission: { duration: 'game', free: true }, reportCards: true }] },
        (t) => { t.seats[0].graveyardCards.push(
          card('idol-eligible', 'Eligible Creature', 'Creature — Soldier', { ownerSeatId: 1, cmc: 3 }),
          card('idol-expensive', 'Expensive Creature', 'Creature — Giant', { ownerSeatId: 1, cmc: 4 }),
        ) }, null,
        { type: 'artifactZoneAction', action: 'idolImprint' }],
      ['artifact Muse Vessel exile hand card',
        { type: 'effectProgram', choiceCardId: 'choiceCard', targetSeatId: 'targetSeat',
          targets: [{ seatId: 'targetSeat' }],
          program: [{ op: 'exileHandCard', card: { slot: 'choiceCardId' }, linkToSource: true }] },
        (t) => { t.stack.choiceCardId = 'muse-selected'; t.stack.targetSeatId = 2;
          t.stack.targets = [{ seatId: 2 }];
          t.stack.instructions[0].choiceCardId = 'muse-selected';
          t.stack.instructions[0].targetSeatId = 2; t.stack.instructions[0].targets = [{ seatId: 2 }];
          t.seats[1].handCards.push(card('muse-selected', 'Selected Sorcery', 'Sorcery', { ownerSeatId: 2 })) }, null,
        { type: 'artifactZoneAction', action: 'museVesselExile', targetSeatId: 2,
          choiceCardId: 'muse-selected' }],
      ['artifact Gustha Scepter imprint',
        { type: 'effectProgram', targetCardId: 'targetCard', targets: [{ cardId: 'targetCard' }],
          program: [{ op: 'exileHandCard', card: { slot: 'targetCardId' },
            linkToSource: true, faceDown: true }] },
        (t) => { t.stack.targetCardId = 'gustha-hand'; t.stack.targets = [{ cardId: 'gustha-hand' }];
          t.stack.instructions[0].targetCardId = 'gustha-hand';
          t.stack.instructions[0].targets = [{ cardId: 'gustha-hand' }];
          t.seats[0].handCards.push(card('gustha-hand', 'Hidden Card', 'Sorcery', { ownerSeatId: 1 })) }, null,
        { type: 'artifactZoneAction', action: 'gusthasScepterImprint', targetCardId: 'gustha-hand' }],
      ['artifact Mirror of Life Trapping entry',
        { type: 'effectProgram', eventCardId: 'eventCard',
          program: [{ op: 'exileUntilSourceLeaves', card: { slot: 'eventCardId' }, returnOthers: true }] },
        (t) => { t.stack.eventCardId = 'mirror-entrant';
          t.stack.instructions[0].eventCardId = 'mirror-entrant';
          t.seats[0].battlefieldCards.push(card('mirror-entrant', 'Entering Creature', 'Creature — Elf', {
            ownerSeatId: 1, power: '2', toughness: '2',
          }));
          t.seats[0].exileCards.push(card('mirror-old-linked', 'Old Creature', 'Creature — Bear', {
            ownerSeatId: 1, exiledWithCardId: 'source', power: '2', toughness: '2',
          })) }, null,
        { type: 'artifactZoneAction', action: 'mirrorOfLifeTrapping', eventCardId: 'mirror-entrant' }],
      ['artifact Portcullis creature entry',
        { type: 'effectProgram', eventCardId: 'eventCard',
          program: [{ do: 'if',
            condition: { compare: { count: { types: ['Creature'] } }, is: 'gte', to: 3 },
            then: [{ op: 'exileUntilSourceLeaves', card: { slot: 'eventCardId' } }],
          }] },
        (t) => { t.stack.eventCardId = 'portcullis-entrant';
          t.stack.instructions[0].eventCardId = 'portcullis-entrant';
          t.seats[0].battlefieldCards.push(
            card('portcullis-other-a', 'Other A', 'Creature — Bear', { ownerSeatId: 1 }),
            card('portcullis-other-b', 'Other B', 'Creature — Bear', { ownerSeatId: 1 }),
            card('portcullis-entrant', 'Entrant', 'Creature — Elf', { ownerSeatId: 1 }),
          ) }, null,
        { type: 'artifactZoneAction', action: 'portcullis', eventCardId: 'portcullis-entrant' }],
      ['artifact Nine-Ringed Bo damage Spirit',
        { type: 'effectProgram', targetCardId: 'targetCard', targets: [{ cardId: 'targetCard' }],
          program: [
            { op: 'dealDamage', targetCardId: { slot: 'targetCardId' }, amount: 1 },
            { op: 'mark', mark: 'exileIfWouldDieUntilTurn', objects: { card: { slot: 'targetCardId' } } },
          ] },
        (t) => { t.stack.targetCardId = 'bo-spirit'; t.stack.targets = [{ cardId: 'bo-spirit' }];
          t.stack.instructions[0].targetCardId = 'bo-spirit';
          t.stack.instructions[0].targets = [{ cardId: 'bo-spirit' }];
          t.seats[0].battlefieldCards.push(card('bo-spirit', 'Spirit', 'Creature — Spirit', {
            ownerSeatId: 1, power: '1', toughness: '1',
          })) }, null,
        { type: 'artifactZoneAction', action: 'nineRingedBo', targetCardId: 'bo-spirit' }],
      ['artifact Unstable Amulet exile top',
        { type: 'effectProgram', program: [{ op: 'exileTopForPlay', library: 'you',
          permission: 'play', duration: 'untilAnotherCardExiledWithSource',
          linkToSource: true, clearPreviousLinkedPermission: true }] },
        (t) => { t.seats[0].mainDeck.push(card('amulet-top', 'Top Spell', 'Sorcery', { ownerSeatId: 1 })) }, null,
        { type: 'artifactZoneAction', action: 'unstableAmuletExileTop' }],
      ['artifact Mourner Shield imprint',
        { type: 'effectProgram', targetCardId: 'targetCard', targets: [{ cardId: 'targetCard' }],
          program: [{ op: 'exileGraveyardCard', card: { slot: 'targetCardId' },
            linkToSource: true, imprintSource: true }] },
        (t) => { t.stack.targetCardId = 'shield-selected'; t.stack.targets = [{ cardId: 'shield-selected' }];
          t.stack.instructions[0].targetCardId = 'shield-selected';
          t.stack.instructions[0].targets = [{ cardId: 'shield-selected' }];
          t.seats[0].graveyardCards.push(card('shield-selected', 'Selected Instant', 'Instant', {
            ownerSeatId: 1, colors: ['R'],
          })) }, null,
        { type: 'artifactZoneAction', action: 'mournersShieldImprint', targetCardId: 'shield-selected' }],
      ['artifact Panoptic Mirror imprint',
        { type: 'effectProgram', choiceCardId: 'choiceCard',
          program: [{ op: 'exileHandCard', card: { slot: 'choiceCardId' },
            linkToSource: true, imprintSource: true }] },
        (t) => { t.stack.choiceCardId = 'panoptic-selected'; t.stack.targetCardId = 'panoptic-selected';
          t.stack.targets = [{ cardId: 'panoptic-selected' }];
          t.stack.instructions[0].choiceCardId = 'panoptic-selected';
          t.stack.instructions[0].targetCardId = 'panoptic-selected';
          t.stack.instructions[0].targets = [{ cardId: 'panoptic-selected' }];
          t.stack.instructions[0].xValue = 2;
          t.seats[0].handCards.push(card('panoptic-selected', 'Chosen Instant', 'Instant', {
            ownerSeatId: 1, cmc: 2,
          })) }, null,
        { type: 'artifactZoneAction', action: 'panopticImprint', targetCardId: 'panoptic-selected', xValue: 2 }],
      ['artifact Serpent Soul-Jar play permission',
        { type: 'effectProgram', program: [{ op: 'grantLinkedExilePlayPermission',
          source: 'source', all: true, creatureOnly: true, maxCasts: 1 }] },
        (t) => { t.seats[0].exileCards.push(
          card('souljar-creature', 'Linked Creature', 'Creature — Bear', { ownerSeatId: 1, exiledWithCardId: 'source' }),
          card('souljar-spell', 'Linked Spell', 'Sorcery', { ownerSeatId: 1, exiledWithCardId: 'source' }),
        ) }, null,
        { type: 'artifactZoneAction', action: 'serpentsSoulJarPermission' }],
      ['artifact Idol of Endurance linked play permission',
        { type: 'effectProgram', program: [{ op: 'grantLinkedExilePlayPermission',
          source: 'source', all: true, filterCreatures: true, free: true,
          ownedByControllerOnly: true }] },
        (t) => { t.seats[0].exileCards.push(
          card('idol-linked-creature', 'Linked Creature', 'Creature — Bear', {
            ownerSeatId: 1, exiledWithCardId: 'source',
          }),
          card('idol-linked-spell', 'Linked Spell', 'Sorcery', {
            ownerSeatId: 1, exiledWithCardId: 'source',
          }),
        ) }, null,
        { type: 'artifactZoneAction', action: 'idolCast' }],
      ['artifact Darkness Crystal reanimate',
        { type: 'effectProgram', choiceCardId: 'choiceCard',
          program: [
            { op: 'returnExiledToBattlefield', card: { slot: 'choiceCardId' },
              source: 'source', under: 'controller', tapped: true },
            { op: 'addCounters', objects: { card: { slot: 'choiceCardId' } },
              counterType: '+1/+1', amount: 2 },
          ] },
        (t) => { t.stack.choiceCardId = 'darkness-linked';
          t.stack.targetCardId = 'darkness-linked';
          t.stack.targets = [{ cardId: 'darkness-linked', zone: 'exile', requireCreature: true }];
          t.stack.instructions[0].choiceCardId = 'darkness-linked';
          t.stack.instructions[0].targetCardId = 'darkness-linked';
          t.stack.instructions[0].targets = [{ cardId: 'darkness-linked', zone: 'exile', requireCreature: true }];
          t.seats[1].exileCards.push(card('darkness-linked', 'Linked Creature', 'Creature — Bear', {
            ownerSeatId: 2, exiledWithCardId: 'source', power: '2', toughness: '2',
          })) }, null,
        { type: 'artifactZoneAction', action: 'theDarknessCrystalReanimate',
          targetCardId: 'darkness-linked', choiceCardId: 'darkness-linked' }],
      ['artifact Muse Vessel linked play permission',
        { type: 'effectProgram', choiceCardId: 'choiceCard',
          program: [{ op: 'grantLinkedExilePlayPermission',
            card: { slot: 'choiceCardId' }, source: 'source' }] },
        (t) => { t.stack.choiceCardId = 'muse-linked'; t.stack.targetCardId = 'muse-linked';
          t.stack.targets = [{ cardId: 'muse-linked' }];
          t.stack.instructions[0].choiceCardId = 'muse-linked';
          t.stack.instructions[0].targetCardId = 'muse-linked';
          t.stack.instructions[0].targets = [{ cardId: 'muse-linked' }];
          t.seats[1].exileCards.push(card('muse-linked', 'Muse Spell', 'Sorcery', {
            ownerSeatId: 2, exiledWithCardId: 'source',
          })) }, null,
        { type: 'artifactZoneAction', action: 'museVesselPlay', targetCardId: 'muse-linked' }],
      ['artifact Gustha return linked card',
        { type: 'effectProgram', targetCardId: 'targetCard', targets: [{ cardId: 'targetCard' }],
          program: [{ op: 'returnLinkedExileToHand', source: 'source', card: 'targetCard' }] },
        (t) => { t.stack.targetCardId = 'gustha-selected'; t.stack.targets = [{ cardId: 'gustha-selected' }];
          t.stack.instructions[0].targetCardId = 'gustha-selected';
          t.stack.instructions[0].targets = [{ cardId: 'gustha-selected' }];
          t.seats[0].exileCards.push(card('gustha-selected', 'Hidden Sorcery', 'Sorcery', {
            ownerSeatId: 1, exiledWithCardId: 'source', faceDown: true,
          })) }, null,
        { type: 'artifactZoneAction', action: 'gusthasScepterReturn', targetCardId: 'gustha-selected' }],
      ['artifact Yggdrasil return linked creature',
        { type: 'effectProgram', choiceCardId: 'choiceCard',
          program: [
            { op: 'returnExiledToBattlefield', card: { slot: 'choiceCardId' }, source: 'source' },
            { op: 'modify', effect: { targetCardId: { slot: 'choiceCardId' }, duration: 'untilEndOfTurn',
              layer: 'ability', operation: { type: 'addKeyword', keyword: 'Haste' } } },
          ] },
        (t) => { t.stack.instructions[0].choiceCardId = 'ygg-creature';
          t.seats[0].exileCards.push(card('ygg-creature', 'Ygg Creature', 'Creature — Bear', {
            ownerSeatId: 1, exiledWithCardId: 'source', power: '2', toughness: '2',
          })) }, null,
        { type: 'artifactZoneAction', action: 'yggdrasilReturn', choiceCardId: 'ygg-creature' }],
      ['artifact shuffle Thran Foundry',
        { type: 'effectProgram', targetSeatId: 'targetSeat', targets: [{ seatId: 'targetSeat' }],
          program: [{ op: 'shuffleGraveyard', player: { seat: { slot: 'targetSeatId' } } }] },
        (t) => { t.stack.targetSeatId = 2; t.stack.targets = [{ seatId: 2 }];
          t.stack.instructions[0].targetSeatId = 2; t.stack.instructions[0].targets = [{ seatId: 2 }];
          t.seats[1].graveyardCards.push(card('thran-graveyard', 'Test Spell', 'Sorcery')) }, null,
        { type: 'artifactZoneAction', action: 'thranFoundry', targetSeatId: 2 }],
      ['artifact damage Sphinx-Bone Wand',
        { type: 'effectProgram', targetCardId: 'targetCard', targetSeatId: 'targetSeat',
          targets: [{ seatId: 'targetSeat' }],
          targets: [{ cardId: 'targetCard', seatId: 'targetSeat', requireAnyDamageTarget: true }],
          program: [
            { op: 'addCounters', objects: { source: true }, counterType: 'charge', amount: 1, reportRemaining: true },
            { op: 'dealDamage', amount: { counters: 'charge', of: { lookup: 'battlefieldOrSnapshot' } },
              targetCardId: { slot: 'targetCardId' }, targetSeatId: { slot: 'targetSeatId' } },
          ] },
        (t) => { t.seats[0].battlefieldCards.push(card('source', 'Sphinx-Bone Wand', 'Artifact', { chargeCounters: 2 }));
          t.stack.targetSeatId = 2; t.stack.targets = [{ seatId: 2 }];
          delete t.stack.instructions[0].targetCardId;
          t.stack.instructions[0].targetSeatId = 2; t.stack.instructions[0].targets = [{ seatId: 2 }] }, null,
        { type: 'artifactZoneAction', action: 'sphinxBoneWand', targetSeatId: 2 }],
      ['artifact damage Unerring Sling',
        { type: 'effectProgram', targetCardId: 'targetCard',
          targets: [{ cardId: 'targetCard', requireCreature: true }],
          program: [{ op: 'dealDamage', amount: { costTappedCreaturePower: true },
            targetCardId: { slot: 'targetCardId' } }] },
        (t) => { t.stack.costTappedCreaturePower = 4; t.stack.targetCardId = 'bear';
          t.stack.targets = [{ cardId: 'bear' }]; t.stack.instructions[0].targetCardId = 'bear';
          t.stack.instructions[0].targets = [{ cardId: 'bear', requireCreature: true }];
          t.seats[1].battlefieldCards.push(card('bear', 'Flying Bear', 'Creature — Bear',
            { power: '2', toughness: '6', keywords: ['Flying'] })) }, null,
        { type: 'artifactZoneAction', action: 'unerringSling', targetCardId: 'bear',
          costTappedCreaturePower: 4 }],
      ['artifact transfer Jinxed Choker',
        { type: 'effectProgram', targetSeatId: 'targetSeat', targets: [{ seatId: 'targetSeat' }],
          program: [
            { op: 'giveControl', objects: { source: true }, to: { seat: { slot: 'targetSeatId' } }, reportChange: true },
            { op: 'addCounters', objects: { source: true }, counterType: 'charge', amount: 1, reportRemaining: true },
          ] },
        (t) => { t.seats[0].battlefieldCards = t.seats[0].battlefieldCards.filter((item) => item.id !== 'source');
          t.seats[0].battlefieldCards.push(structuredClone(t.stack.cardSnapshot));
          t.stack.targetSeatId = 2; t.stack.targets = [{ seatId: 2 }];
          t.stack.instructions[0].targetSeatId = 2; t.stack.instructions[0].targets = [{ seatId: 2 }];
          if (Array.isArray(t.stack.instructions[0].program)) t.stack.instructions[0].program[0].to.seat = 2 }, null,
        { type: 'artifactZoneAction', action: 'jinxedChokerTransfer', targetSeatId: 2 }],
      ['artifact exile Ornate Kanzashi',
        { type: 'effectProgram', targetSeatId: 'targetSeat', targets: [{ seatId: 'targetSeat' }],
          program: [{ op: 'exileTopForPlay', library: { seat: { slot: 'targetSeatId' } },
            permission: 'play', duration: 'endOfCurrentTurn', permissionController: 'you', linkToSource: true }] },
        (t) => { t.stack.targetSeatId = 2; t.stack.targets = [{ seatId: 2 }];
          t.stack.instructions[0].targetSeatId = 2; t.stack.instructions[0].targets = [{ seatId: 2 }];
          if (Array.isArray(t.stack.instructions[0].program)) t.stack.instructions[0].program[0].library.seat = 2;
          t.seats[1].mainDeck.push(card('kanzashi-card', 'Exiled Spell', 'Sorcery', { ownerSeatId: 2 })) }, null,
        { type: 'artifactZoneAction', action: 'ornateKanzashi', targetSeatId: 2 }],
      ['artifact exile Portable Hole',
        { type: 'effectProgram', targetCardId: 'targetCard', targets: [{ cardId: 'targetCard', requirePermanent: true }],
          program: [{ op: 'exilePermanent', objects: { card: { slot: 'targetCardId' } }, linkToSource: true }] },
        (t) => { t.stack.targetCardId = 'portable-target'; t.stack.targets = [{ cardId: 'portable-target' }];
          t.seats[1].battlefieldCards.push(card('portable-target', 'Portable Target', 'Artifact',
            { ownerSeatId: 2, cmc: 2 })) }, null,
        { type: 'artifactZoneAction', action: 'portableHole', targetCardId: 'portable-target' }],
      ['artifact exile Graveyard Shovel',
        { type: 'effectProgram', choiceCardId: 'choiceCard', targetSeatId: 'targetSeat',
          targets: [{ seatId: 'targetSeat' }],
          program: [{ op: 'exileGraveyardCard', card: { slot: 'choiceCardId' },
            gainLifeForCreature: 2 }] },
        (t) => {
          t.seats[1].graveyardCards.push(card('shovel-creature', 'Shovel Zombie',
            'Creature — Zombie', { ownerSeatId: 2 }))
          t.stack.choiceCardId = 'shovel-creature'; t.stack.targetSeatId = 2
          t.stack.targets = [{ seatId: 2 }]
          t.stack.instructions[0].choiceCardId = 'shovel-creature'
          t.stack.instructions[0].targetSeatId = 2; t.stack.instructions[0].targets = [{ seatId: 2 }]
        }, null,
        { type: 'artifactZoneAction', action: 'graveyardShovel', targetSeatId: 2,
          choiceCardId: 'shovel-creature' }],
      ['artifact counter Shell of the Last Kappa',
        { type: 'effectProgram', targetStackObjectId: 'targetStackObject',
          targets: [{ stackObjectId: 'targetStackObjectId' }],
          program: [{ op: 'counter', stackObject: { slot: 'targetStackObjectId' },
            exileWithSource: true }] },
        (t) => {
          t.turnState.stack.push({ id: 'shell-spell', kind: 'spell', controllerSeatId: 2,
            ownerSeatId: 2, cardSnapshot: card('shell-spell', 'Targeting Spell', 'Instant'),
            instructions: [], targets: [{ seatId: 1 }] })
          t.stack.targetStackObjectId = 'shell-spell'; t.stack.targets = [{ stackObjectId: 'shell-spell' }]
          t.stack.instructions[0].targetStackObjectId = 'shell-spell'
          t.stack.instructions[0].targets = [{ stackObjectId: 'shell-spell' }]
        }, null,
        { type: 'artifactZoneAction', action: 'shellCounterSpell', targetStackObjectId: 'shell-spell' }],
      ['artifact cast Shell linked spell',
        {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","all":true,"bind":"linkedSpells","prompt":"Choose the cards that can be cast.","from":{"cards":{"zones":[{"zone":"exile","where":{"exiledWithSource":true,"not":{"types":["Land"]},"anyTypes":["Instant","Sorcery"]}}]}}},{"do":"offerCast","chooser":"you","bind":"castSpells","cardsFrom":"linkedSpells","cast":{"free":true},"prompt":"You may cast one instant or sorcery spell from among the cards exiled with this without paying its mana cost."}]},
        (t) => { t.seats[0].exileCards.push(card('shell-linked', 'Divination', 'Sorcery', {
          ownerSeatId: 1, exiledWithCardId: 'source', mana_cost: '{2}{U}', cmc: 3,
          oracle_text: 'Draw two cards.',
        })) }, null,
        { type: 'artifactZoneAction', action: 'shellCastExiledSpell' }],
      ['artifact counter Wishing Well coin',
        { type: 'effectProgram', program: [{ op: 'addCounters', objects: { source: true },
          counterType: 'coin', amount: 1 }] }, null, null,
        { type: 'artifactZoneAction', action: 'wishingWell' }],
      ['artifact damage Whirling Catapult',
        { type: 'effectProgram', program: [
          { do: 'forEach', players: { set: 'all', seatedOnly: true }, bind: 'catapultPlayer', body: [
            { do: 'forEach', objects: { all: { types: ['Creature'], hasKeyword: 'Flying',
              controller: { binding: 'catapultPlayer' } } }, bind: 'catapultFlyer',
              body: [{ op: 'dealDamage', amount: 1,
                targetCardId: { binding: 'catapultFlyer' } }] },
            { op: 'dealDamage', amount: 1, targetSeatId: { binding: 'catapultPlayer' } },
          ] },
        ] },
        (t) => { stats(t); t.seats[1].battlefieldCards[0].keywords = ['Flying'] }, null,
        { type: 'artifactZoneAction', action: 'whirlingCatapult' }],
      ['artifact damage Unstable Amulet',
        {"seatId":"controller","amount":1,"type":"effectProgram","clause":"dealDamageToEachOpponent","program":[{"do":"forEach","players":{"set":"opponents"},"bind":"opponent","body":[{"op":"dealDamage","amount":1,"targetSeatId":{"binding":"opponent"}}]}]}, null,
        (t) => { t.stack.eventCardSnapshot = card('outside-spell', 'Outside Spell', 'Sorcery') },
        { type: 'artifactZoneAction', action: 'unstableAmuletDamage',
          eventCardSnapshot: 'eventCardSnapshot', eventSourceZone: 'graveyard' }],
      ['artifact damage Warmaker Gunship',
        { type: 'effectProgram', targetCardId: 'elf',
          targets: [{ cardId: 'targetCard', requireCreature: true }],
          program: [{ op: 'dealDamage',
            amount: { count: { controller: 'you', types: ['Artifact'] } },
            targetCardId: { slot: 'targetCardId' } }] },
        (t) => { stats(t); t.stack.targets = [{ cardId: 'elf' }] }, null,
        { type: 'artifactZoneAction', action: 'warmakerGunship', targetCardId: 'elf' }],
      ['artifact Gustha Scepter release',
        { type: 'effectProgram', program: [{ op: 'moveLinkedExileToGraveyards', source: 'source', reportMoves: true }] },
        (t) => {
          const [linked] = t.seats[0].battlefieldCards.splice(1, 1)
          t.seats[0].exileCards.push({ ...linked, exiledWithCardId: 'source' })
        }, null,
        { type: 'artifactZoneAction', action: 'gusthasScepterRelease' }],
      ['artifact Helvault exile',
        { type: 'effectProgram', program: [{ op: 'exileUntilSourceLeaves', card: 'bear' }] },
        (t) => Object.assign(t.seats[0].battlefieldCards[1], {
          plusOneCounters: 0, minusOneCounters: 0, chargeCounters: 0,
          showPlusOneCounters: false, damageMarked: 0, deathtouchDamageMarked: false,
          isRenowned: false, isMonstrous: false, isCaseSolved: false, isFlipped: false,
        }), null,
        { type: 'artifactZoneAction', action: 'helvaultExile', targetCardId: 'bear' }],
      ['artifact Helvault return',
        { type: 'effectProgram', program: [{ op: 'returnLinkedExile', source: 'source', under: 'owner',
          markSourceForLinkedExile: true }] },
        (t) => {
          const [exiled] = t.seats[0].battlefieldCards.splice(1, 1)
          t.seats[0].exileCards.push({ ...exiled, exiledWithCardId: 'source' })
        }, null,
        { type: 'artifactZoneAction', action: 'helvaultReturn' }],
      ['artifact counter Armageddon Clock doom',
        {"type":"effectProgram","label":"Put counters.","program":[{"op":"addCounters","objects":{"source":true},"counterType":"doom","amount":1,"reportRemaining":true}]}, null, null,
        { type: 'artifactZoneAction', action: 'armageddonClockDoom' }],
      ['artifact counter Jinxed Choker charge',
        {"type":"effectProgram","label":"Put counters.","program":[{"op":"addCounters","objects":{"source":true},"counterType":"charge","amount":1,"reportRemaining":true}]}, null, null,
        { type: 'artifactZoneAction', action: 'jinxedChokerAddCharge' }],
      ['artifact counter Talon of Pain charge',
        {"type":"effectProgram","label":"Put counters.","program":[{"op":"addCounters","objects":{"source":true},"counterType":"charge","amount":1,"reportRemaining":true}]}, null, null,
        { type: 'artifactZoneAction', action: 'talonOfPainAddCharge' }],
      ['artifact counter Torture Chamber pain',
        {"type":"effectProgram","label":"Put counters.","program":[{"op":"addCounters","objects":{"source":true},"counterType":"pain","amount":1,"reportRemaining":true}]}, null, null,
        { type: 'artifactZoneAction', action: 'tortureChamberPain' }],
      ['artifact damage Jinxed Choker',
        {"amount":{"kind":"sourceCounterCount","counterType":"charge"},"targetSeatId":1,"type":"effectProgram","clause":"dealDamage","targeted":false,"program":[{"op":"dealDamage","amount":{"slot":"amount","else":{"damageSourceCounters":"charge"}},"targetSeatId":1}]},
        (t) => { t.seats[0].battlefieldCards[0].chargeCounters = 1 }, null,
        { type: 'artifactZoneAction', action: 'jinxedChokerDamage' }],
      ['artifact damage Talon of Pain',
        {"amount":"eventXValue","targetCardId":"bear","type":"effectProgram","clause":"dealDamage","targeted":false,"program":[{"op":"dealDamage","amount":{"stackX":{"max":999}},"targetCardId":"bear"}]},
        (t) => { t.stack.xValue = 3 }, null,
        { type: 'artifactZoneAction', action: 'talonOfPainDamage', targetCardId: 'bear' }],
      ['artifact damage Torture Chamber end step',
        {"amount":{"kind":"sourceCounterCount","counterType":"pain"},"targetSeatId":1,"type":"effectProgram","clause":"dealDamage","targeted":false,"program":[{"op":"dealDamage","amount":{"slot":"amount","else":{"damageSourceCounters":"pain"}},"targetSeatId":1}]},
        (t) => { t.seats[0].battlefieldCards[0].painCounters = 3 }, null,
        { type: 'artifactZoneAction', action: 'tortureChamberDamage' }],
      ['artifact damage Rage Extractor', {"amount":4,"targetSeatId":2,"type":"effectProgram","clause":"dealDamage","targeted":false,"program":[{"op":"dealDamage","amount":4,"targetSeatId":2}]}, null, null,
        { type: 'artifactZoneAction', action: 'rageExtractor', eventManaValue: 4, targetSeatId: 2 }],
      ['artifact damage Sentinel Tower', {"amount":3,"targetSeatId":2,"type":"effectProgram","clause":"dealDamage","targeted":false,"program":[{"op":"dealDamage","amount":3,"targetSeatId":2}]}, null, null,
        { type: 'artifactZoneAction', action: 'sentinelTower', eventSpellNumberThisTurn: 3, targetSeatId: 2 }],
      ['artifact damage Torture Chamber fire', {"amount":"eventXValue","targetCardId":"bear","type":"effectProgram","clause":"dealDamage","targeted":false,"program":[{"op":"dealDamage","amount":{"stackX":{"max":999}},"targetCardId":"bear"}]},
        (t) => { t.stack.xValue = 3 }, null,
        { type: 'artifactZoneAction', action: 'tortureChamberFire', targetCardId: 'bear' }],
      damage('dealDamage creature', {"amount":1,"targetCardId":"elf","type":"effectProgram","clause":"dealDamage","targeted":false,"program":[{"op":"dealDamage","amount":1,"targetCardId":"elf"}]}),
      damage('dealDamage lethal', {"amount":3,"targetCardId":"bear","type":"effectProgram","clause":"dealDamage","targeted":false,"program":[{"op":"dealDamage","amount":3,"targetCardId":"bear"}]}),
      damage('dealDamage player', {"amount":2,"targetSeatId":2,"type":"effectProgram","clause":"dealDamage","targeted":false,"program":[{"op":"dealDamage","amount":2,"targetSeatId":2}]}),
      damage('dealDamage controller', {"amount":2,"type":"effectProgram","clause":"dealDamage","targeted":false,"program":[{"do":"forEach","players":"you","bind":"damagedPlayer","body":[{"op":"dealDamage","amount":2,"targetSeatId":{"binding":"damagedPlayer"}}]}]}),
      damage('dealDamage zero', {"amount":0,"targetSeatId":2,"type":"effectProgram","clause":"dealDamage","targeted":false,"program":[{"op":"dealDamage","amount":0,"targetSeatId":2}]}),
      damage('dealDamage lifelink source', {"amount":2,"targetSeatId":3,"type":"effectProgram","clause":"dealDamage","targeted":false,"program":[{"op":"dealDamage","amount":2,"targetSeatId":3}]}, withSource({ keywords: ['Lifelink'] })),
      damage('dealDamage prevented', {"amount":2,"targetSeatId":2,"type":"effectProgram","clause":"dealDamage","targeted":false,"program":[{"op":"dealDamage","amount":2,"targetSeatId":2}]}, (t) => {
        stats(t)
        t.turnState.replacementEffects = [{ id: 'shield', eventType: 'damage', timestamp: 1, targetSeatId: 2,
          operation: { type: 'prevent' } }]
      }),
      damage('dealDamage reduced', {"amount":3,"targetCardId":"golem","type":"effectProgram","clause":"dealDamage","targeted":false,"program":[{"op":"dealDamage","amount":3,"targetCardId":"golem"}]}, (t) => {
        stats(t)
        t.turnState.replacementEffects = [{ id: 'reduce', eventType: 'damage', timestamp: 1, targetCardId: 'golem',
          operation: { type: 'modifyAmount', amount: -1 } }]
      }),
      damage('dealDamage intensity', {"amount":"sourceIntensity","targetSeatId":2,"type":"effectProgram","clause":"dealDamage","targeted":false,"program":[{"op":"dealDamage","amount":{"damageSourceIntensity":true},"targetSeatId":2}]}, withSource({ intensity: 3 })),
      damage('dealDamage source counters', {"amount":{"kind":"sourceCounterCount","counterType":"charge"},"targetSeatId":2,"type":"effectProgram","clause":"dealDamage","targeted":false,"program":[{"op":"dealDamage","amount":{"slot":"amount","else":{"damageSourceCounters":"charge"}},"targetSeatId":2}]}),
      damage('dealDamage source power', {"amount":{"kind":"sourceCardPower"},"targetSeatId":2,"type":"effectProgram","clause":"dealDamage","targeted":false,"program":[{"op":"dealDamage","amount":{"damageSourcePower":{}},"targetSeatId":2}]}, withSource({ type_line: 'Artifact Creature — Golem', power: '4', toughness: '4' })),
      damage('dealDamage last known power', {"amount":{"kind":"sourceCardPower","lastKnownPower":5},"targetSeatId":2,"sourceCardId":"gone","type":"effectProgram","clause":"dealDamage","targeted":false,"program":[{"op":"dealDamage","amount":{"damageSourcePower":{"lastKnown":5}},"targetSeatId":2,"sourceCardId":"gone"}]}),
      damage('dealDamage attached creature power', {"amount":{"kind":"attachedCreaturePower"},"targetSeatId":2,"type":"effectProgram","clause":"dealDamage","targeted":false,"program":[{"op":"dealDamage","amount":{"attachedCreaturePower":true},"targetSeatId":2}]}, withSource({ attachedToCardId: 'golem' })),
      damage('dealDamage hand size above', {"amount":{"kind":"handSizeAbove","threshold":0},"targetSeatId":1,"type":"effectProgram","clause":"dealDamage","targeted":false,"program":[{"op":"dealDamage","amount":{"atLeast":0,"of":{"minus":[{"handSize":"subject"},0]}},"targetSeatId":1}]}),
      damage('dealDamage hand size below', {"amount":{"kind":"handSizeBelow","threshold":4},"targetSeatId":2,"type":"effectProgram","clause":"dealDamage","targeted":false,"program":[{"op":"dealDamage","amount":{"atLeast":0,"of":{"minus":[4,{"handSize":"subject"}]}},"targetSeatId":2}]}),
      damage('dealDamage named artifacts', {"amount":{"kind":"ifControlsArtifactsNamed","cardNames":["Golem","Construct"],"ifControlled":4,"otherwise":1},"targetSeatId":2,"type":"effectProgram","clause":"dealDamage","targeted":false,"program":[{"op":"dealDamage","amount":{"if":{"all":[{"playerExists":"you"},{"exists":{"controller":"you","name":"Golem","types":["Artifact"]}},{"exists":{"controller":"you","name":"Construct","types":["Artifact"]}}]},"then":4,"else":1},"targetSeatId":2}]}),
      damage('dealDamage named artifacts missing', {"amount":{"kind":"ifControlsArtifactsNamed","cardNames":["Golem","Nope"],"ifControlled":4,"otherwise":1},"targetSeatId":2,"type":"effectProgram","clause":"dealDamage","targeted":false,"program":[{"op":"dealDamage","amount":{"if":{"all":[{"playerExists":"you"},{"exists":{"controller":"you","name":"Golem","types":["Artifact"]}},{"exists":{"controller":"you","name":"Nope","types":["Artifact"]}}]},"then":4,"else":1},"targetSeatId":2}]}),
      damage('dealDamage subtype count', {"amount":{"kind":"controlledSubtypeCount","subtype":"Forest","multiplier":2},"targetSeatId":2,"type":"effectProgram","clause":"dealDamage","targeted":false,"program":[{"op":"dealDamage","amount":{"if":{"playerExists":"you"},"then":{"times":[{"count":{"controller":"you","subtype":"Forest"}},2]},"else":0},"targetSeatId":2}]}),
      damage('dealDamage X', {"amount":"eventXValue","targetSeatId":2,"type":"effectProgram","clause":"dealDamage","targeted":false,"program":[{"op":"dealDamage","amount":{"stackX":{"max":999}},"targetSeatId":2}]}, (t) => { stats(t); t.stack.xValue = 3 }),
      [...damage('dealDamage wrong controller', {"amount":2,"targetCardId":"elf","targetControllerSeatId":1,"type":"effectProgram","clause":"dealDamage","targets":[{"cardId":"targetCard","requireControllerSeatId":1}],"program":[{"op":"dealDamage","amount":2,"targetCardId":{"slot":"targetCardId"},"targetSeatId":{"slot":"targetSeatId"},"targetControllerSeatId":1}]}), null, { type: 'dealDamage', amount: 2, targetCardId: 'elf', targetControllerSeatId: 1 }],
      damage('dealDamage tap colorless', {"amount":1,"targetCardId":"construct","tapTargetIfColorlessIfDamaged":true,"type":"effectProgram","clause":"dealDamage","targeted":false,"program":[{"op":"dealDamage","amount":1,"targetCardId":"construct","tapTargetIfColorlessIfDamaged":true}]}, (t) => {
        stats(t)
        Object.assign(t.seats[0].battlefieldCards[3], { power: '2', toughness: '2' })
      }),
      damage('dealDamage condition met', {"amount":2,"targetSeatId":2,"condition":{"type":"controlledPermanentTypeCountAtLeast","permanentType":"artifact","minimum":3},"type":"effectProgram","clause":"dealDamage","targeted":false,"program":[{"do":"if","condition":{"all":[{"playerExists":"you"},{"compare":{"count":{"controller":"you","types":["artifact"]}},"is":"gte","to":3}]},"then":[{"op":"dealDamage","amount":2,"targetSeatId":2}]}]}),
      damage('dealDamage condition unmet', {"amount":2,"targetSeatId":2,"condition":{"type":"controlledPermanentTypeCountAtLeast","permanentType":"artifact","minimum":4},"type":"effectProgram","clause":"dealDamage","targeted":false,"program":[{"do":"if","condition":{"all":[{"playerExists":"you"},{"compare":{"count":{"controller":"you","types":["artifact"]}},"is":"gte","to":4}]},"then":[{"op":"dealDamage","amount":2,"targetSeatId":2}]}]}),
      damage('dealDamage condition invalid shape', {"amount":2,"targetSeatId":2,"condition":{"type":"controlledPermanentTypeCountAtLeast","permanentType":"land","minimum":3},"type":"effectProgram","clause":"dealDamage","targeted":false,"program":[]}),
      damage('dealDamage snapshot source', {"amount":2,"targetSeatId":2,"sourceCardId":"gone","sourceCardSnapshot":{"id":"gone","name":"Gone","type_line":"Creature — Bat","ownerSeatId":1,"rotation":0,"colors":["B"],"keywords":["Lifelink"],"oracle_text":"","mana_cost":"","cmc":0,"produced_mana":[],"card_faces":[],"tokens":[]},"type":"effectProgram","clause":"dealDamage","targeted":false,"program":[{"op":"dealDamage","amount":2,"targetSeatId":2,"sourceCardId":"gone","sourceCardSnapshot":{"id":"gone","name":"Gone","type_line":"Creature — Bat","ownerSeatId":1,"rotation":0,"colors":["B"],"keywords":["Lifelink"],"oracle_text":"","mana_cost":"","cmc":0,"produced_mana":[],"card_faces":[],"tokens":[]}}]}),
      ['dealDamageToEachOpponent', {"seatId":1,"amount":2,"type":"effectProgram","clause":"dealDamageToEachOpponent","program":[{"do":"forEach","players":{"set":"all","where":{"excludeSeat":1}},"bind":"opponent","body":[{"op":"dealDamage","amount":2,"targetSeatId":{"binding":"opponent"}}]}]}, stats],
      ['dealDamageToEachOpponent counters', {"seatId":1,"amount":{"kind":"sourceCounterCount","counterType":"charge"},"type":"effectProgram","clause":"dealDamageToEachOpponent","program":[{"do":"forEach","players":{"set":"all","where":{"excludeSeat":1}},"bind":"opponent","body":[{"op":"dealDamage","amount":{"slot":"amount","else":{"counters":"charge","of":{"lookup":"battlefieldOrSnapshot"}}},"targetSeatId":{"binding":"opponent"}}]}]}, stats],
      ['dealDamageToEachCreatureAndPlayer', {"type":"effectProgram","program":[{"do":"forEach","objects":{"all":{"types":["Creature"]}},"bind":"creature","body":[{"op":"dealDamage","amount":1,"targetCardId":{"binding":"creature"}}]},{"do":"forEach","players":{"set":"all","seatedOnly":true},"bind":"player","body":[{"op":"dealDamage","amount":1,"targetSeatId":{"binding":"player"}}]}]}, stats, null,
        { type: 'dealDamageToEachCreatureAndPlayer', amount: 1 }],
      ['dealDamageToEachCreatureAndPlayer counters', {"type":"effectProgram","program":[{"do":"forEach","objects":{"all":{"types":["Creature"]}},"bind":"creature","body":[{"op":"dealDamage","amount":{"counters":"charge","of":{"lookup":"battlefield"}},"targetCardId":{"binding":"creature"}}]},{"do":"forEach","players":{"set":"all","seatedOnly":true},"bind":"player","body":[{"op":"dealDamage","amount":{"counters":"charge","of":{"lookup":"battlefield"}},"targetSeatId":{"binding":"player"}}]}]}, stats, null,
        { type: 'dealDamageToEachCreatureAndPlayer', amount: { kind: 'sourceCounterCount', counterType: 'charge' } }],
      ['dealDamageToEachOtherCreatureControlledByTargetSeat', {"type":"effectProgram","program":[{"do":"if","condition":{"playerExists":{"seat":1}},"then":[{"do":"forEach","objects":{"all":{"controller":{"seat":1},"types":["Creature"],"excludeCard":"bear"}},"bind":"creature","body":[{"op":"dealDamage","amount":1,"targetCardId":{"binding":"creature"}}]}]}]}, stats, null, { type: 'dealDamageToEachOtherCreatureControlledByTargetSeat', targetSeatId: 1, amount: 1, excludeCardId: 'bear' }],
      ['dealDamageToAttackingCreaturesWithoutFlying', {
        type: 'effectProgram',
        program: [
          {
            do: 'forEach',
            objects: { all: { attacking: true, types: ['Creature'], lacksKeyword: 'Flying' } },
            bind: 'creature',
            body: [{ op: 'dealDamage', amount: 2, targetCardId: { binding: 'creature' } }],
          },
        ],
      }, (t) => {
        stats(t)
        t.seats[0].battlefieldCards[2].keywords = ['Flying']
        t.turnState.attackers = [{ cardId: 'bear', defenderSeatId: 2 }, { cardId: 'golem', defenderSeatId: 2 }]
      }, null, { type: 'dealDamageToAttackingCreaturesWithoutFlying', amount: 2 }],
      ['dealDamageToEachOpponentEqualToTappedCreatureCount', {"type":"effectProgram","program":[{"do":"forEach","players":"opponents","bind":"opponent","body":[{"do":"if","condition":{"compare":{"count":{"controller":{"binding":"opponent"},"tapped":true,"types":["Creature"]}},"is":"gt","to":0},"then":[{"op":"dealDamage","amount":{"count":{"controller":{"binding":"opponent"},"tapped":true,"types":["Creature"]}},"targetSeatId":{"binding":"opponent"}}]}]}]}, stats, null,
        { type: 'dealDamageToEachOpponentEqualToTappedCreatureCount' }],
    ]
  })(),
  ...(() => {
    const destroyCreature = (name, instruction, setup) => [`destroyCreature ${name}`, instruction, setup ?? null]
    const destroyPermanent = (name, instruction, setup) => [`destroyPermanent ${name}`, instruction, setup ?? null]
    return [
      destroyCreature('basic', {"targetCardId":"bear","type":"effectProgram","clause":"destroyCreature","targets":[{"cardId":"targetCard"}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"}},"creaturesOnly":true}]}),
      destroyCreature('opponent creature', {"targetCardId":"elf","type":"effectProgram","clause":"destroyCreature","targets":[{"cardId":"targetCard"}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"}},"creaturesOnly":true}]}),
      destroyCreature('stolen creature', {"targetCardId":"elf","type":"effectProgram","clause":"destroyCreature","targets":[{"cardId":"targetCard"}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"}},"creaturesOnly":true}]}, (t) => {
        const [elf] = t.seats[1].battlefieldCards.splice(0, 1)
        t.seats[0].battlefieldCards.push(elf)
      }),
      destroyCreature('noncreature', {"targetCardId":"forest","type":"effectProgram","clause":"destroyCreature","targets":[{"cardId":"targetCard"}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"}},"creaturesOnly":true}]}),
      destroyCreature('indestructible', {"targetCardId":"bear","type":"effectProgram","clause":"destroyCreature","targets":[{"cardId":"targetCard"}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"}},"creaturesOnly":true}]}, (t) => { t.seats[0].battlefieldCards[1].keywords = ['Indestructible'] }),
      destroyCreature('regenerates', {"targetCardId":"bear","type":"effectProgram","clause":"destroyCreature","targets":[{"cardId":"targetCard"}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"}},"creaturesOnly":true}]}, (t) => { t.seats[0].battlefieldCards[1].regenerationShields = 1 }),
      destroyCreature('cannot regenerate', {"targetCardId":"bear","cantBeRegenerated":true,"type":"effectProgram","clause":"destroyCreature","targets":[{"cardId":"targetCard"}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"}},"creaturesOnly":true,"cantBeRegenerated":true}]}, (t) => { t.seats[0].battlefieldCards[1].regenerationShields = 1 }),
      destroyCreature('umbra armor', {"targetCardId":"bear","type":"effectProgram","clause":"destroyCreature","targets":[{"cardId":"targetCard"}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"}},"creaturesOnly":true}]}, (t) => {
        t.seats[0].battlefieldCards[1].damageMarked = 1
        t.seats[0].battlefieldCards.push(card('umbra', 'Hyena Umbra', 'Enchantment — Aura', {
          attachedToCardId: 'bear', keywords: ['Umbra armor'],
          oracle_text: 'Umbra armor (If enchanted creature would be destroyed, instead remove all damage from it and destroy this Aura.)',
        }))
      }),
      destroyCreature('token', {"targetCardId":"bear","type":"effectProgram","clause":"destroyCreature","targets":[{"cardId":"targetCard"}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"}},"creaturesOnly":true}]}, (t) => { t.seats[0].battlefieldCards[1].isToken = true }),
      destroyCreature('unearthed', {"targetCardId":"bear","type":"effectProgram","clause":"destroyCreature","targets":[{"cardId":"targetCard"}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"}},"creaturesOnly":true}]}, (t) => { Object.assign(t.seats[0].battlefieldCards[1], { unearthThisTurn: true, unearthGrantedHaste: true, keywords: ['Haste'] }) }),
      destroyCreature('with counters and attachment', {"targetCardId":"bear","type":"effectProgram","clause":"destroyCreature","targets":[{"cardId":"targetCard"}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"}},"creaturesOnly":true}]}, (t) => {
        t.seats[0].battlefieldCards[1].plusOneCounters = 2
        t.seats[0].battlefieldCards.push(card('sword', 'Sword', 'Artifact — Equipment', { attachedToCardId: 'bear' }))
        t.turnState.continuousEffects = [{ id: 'pump', targetCardId: 'bear', layer: 'powerToughnessModify', timestamp: 1, operation: { type: 'modifyPowerToughness', power: 1, toughness: 1 } }]
      }),
      destroyCreature('optional declined', {"targetCardId":"bear","optionalAction":true,"type":"effectProgram","clause":"destroyCreature","targets":[{"cardId":"targetCard"}],"program":[{"do":"may","chooser":"you","prompt":"Use this optional effect?","yesLabel":"Do it","noLabel":"Decline","then":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"}},"creaturesOnly":true}],"else":[]}]}),
      destroyCreature('optional accepted', {"targetCardId":"bear","optionalAction":true,"choice":"do","type":"effectProgram","clause":"destroyCreature","targets":[{"cardId":"targetCard"}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"}},"creaturesOnly":true}]}),
      destroyCreature('tap source', {"targetCardId":"bear","optionalAction":true,"choice":"do","tapSourceOnOptionalAction":true,"type":"effectProgram","clause":"destroyCreature","targets":[{"cardId":"targetCard"}],"program":[{"do":"if","condition":{"objects":{"source":true},"match":{"tapped":false}},"then":[{"op":"tap","objects":{"source":true},"eventStyle":"cardName"},{"op":"destroy","objects":{"card":{"slot":"targetCardId"}},"creaturesOnly":true}]}]}),
      destroyCreature('tap source already tapped', {"targetCardId":"bear","optionalAction":true,"choice":"do","tapSourceOnOptionalAction":true,"type":"effectProgram","clause":"destroyCreature","targets":[{"cardId":"targetCard"}],"program":[{"do":"if","condition":{"objects":{"source":true},"match":{"tapped":false}},"then":[{"op":"tap","objects":{"source":true},"eventStyle":"cardName"},{"op":"destroy","objects":{"card":{"slot":"targetCardId"}},"creaturesOnly":true}]}]}, (t) => { t.seats[0].battlefieldCards[0].rotation = 90 }),
      destroyCreature('damaged you', {"targetCardId":"bear","mustHaveDamagedControllerThisTurn":true,"type":"effectProgram","clause":"destroyCreature","targets":[{"cardId":"targetCard"}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"},"where":{"damagedYouThisTurn":true}},"creaturesOnly":true}]}, (t) => { t.turnState.damageSourceCardIdsBySeatThisTurn = { 1: ['bear'] } }),
      destroyCreature('did not damage you', {"targetCardId":"bear","mustHaveDamagedControllerThisTurn":true,"type":"effectProgram","clause":"destroyCreature","targets":[{"cardId":"targetCard"}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"},"where":{"damagedYouThisTurn":true}},"creaturesOnly":true}]}),
      destroyCreature('tapped filter', {"targetCardId":"golem","targetFilter":"tapped","type":"effectProgram","clause":"destroyCreature","targets":[{"cardId":"targetCard","requireTapped":true}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"},"where":{"tapped":true}},"creaturesOnly":true}]}),
      destroyCreature('tapped filter untapped', {"targetCardId":"bear","targetFilter":"tapped","type":"effectProgram","clause":"destroyCreature","targets":[{"cardId":"targetCard","requireTapped":true}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"},"where":{"tapped":true}},"creaturesOnly":true}]}),
      destroyCreature('nonblack', {"targetCardId":"bear","targetFilter":"nonblack","type":"effectProgram","clause":"destroyCreature","targets":[{"cardId":"targetCard","requireNonblack":true}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"},"where":{"not":{"hasColor":"B"}}},"creaturesOnly":true}]}),
      destroyCreature('nonblack black', {"targetCardId":"bear","targetFilter":"nonblack","type":"effectProgram","clause":"destroyCreature","targets":[{"cardId":"targetCard","requireNonblack":true}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"},"where":{"not":{"hasColor":"B"}}},"creaturesOnly":true}]}, (t) => { t.seats[0].battlefieldCards[1].colors = ['B'] }),
      destroyCreature('nonartifact nonblack artifact', {"targetCardId":"golem","targetFilter":"nonartifactNonblack","type":"effectProgram","clause":"destroyCreature","targets":[{"cardId":"targetCard","requireNonartifact":true,"requireNonblack":true}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"},"where":{"not":{"anyOf":[{"typeLineHas":"Artifact"},{"hasColor":"B"}]}}},"creaturesOnly":true}]}),
      destroyCreature('attacking', {"targetCardId":"bear","targetFilter":"attacking","type":"effectProgram","clause":"destroyCreature","targets":[{"cardId":"targetCard","requireAttacking":true}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"},"where":{"attacking":true}},"creaturesOnly":true}]}, (t) => { t.turnState.attackers = [{ cardId: 'bear', defenderSeatId: 2 }] }),
      destroyCreature('power at least', {"targetCardId":"bear","targetFilter":"powerAtLeast","targetPower":2,"type":"effectProgram","clause":"destroyCreature","targets":[{"cardId":"targetCard","requirePowerAtLeast":2}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"},"where":{"power":{"gte":2}}},"creaturesOnly":true}]}, (t) => { t.seats[0].battlefieldCards[1].power = '3' }),
      destroyCreature('power at most', {"targetCardId":"bear","targetFilter":"powerAtMost","targetPower":2,"type":"effectProgram","clause":"destroyCreature","targets":[{"cardId":"targetCard","requirePowerAtMost":2}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"},"where":{"power":{"lte":2}}},"creaturesOnly":true}]}, (t) => { t.seats[0].battlefieldCards[1].power = '3' }),
      destroyPermanent('artifact default', {"targetCardId":"source","type":"effectProgram","clause":"destroyPermanent","targets":[{"cardId":"targetCard","requirePermanent":true}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"},"where":{"anyOf":[{"typeLineHas":"Artifact"},{"typeLineHas":"Land"}]}}}]}),
      destroyPermanent('land default', {"targetCardId":"forest","type":"effectProgram","clause":"destroyPermanent","targets":[{"cardId":"targetCard","requirePermanent":true}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"},"where":{"anyOf":[{"typeLineHas":"Artifact"},{"typeLineHas":"Land"}]}}}]}),
      destroyPermanent('creature default filter', {"targetCardId":"bear","type":"effectProgram","clause":"destroyPermanent","targets":[{"cardId":"targetCard","requirePermanent":true}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"},"where":{"anyOf":[{"typeLineHas":"Artifact"},{"typeLineHas":"Land"}]}}}]}),
      destroyPermanent('creature permanent', {"targetCardId":"bear","targetFilter":"permanent","type":"effectProgram","clause":"destroyPermanent","targets":[{"cardId":"targetCard","requirePermanent":true}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"},"where":{"anyOf":[{"typeLineHas":"Artifact"},{"typeLineHas":"Battle"},{"typeLineHas":"Creature"},{"typeLineHas":"Enchantment"},{"typeLineHas":"Land"},{"typeLineHas":"Planeswalker"}]}}}]}),
      destroyPermanent('artifact creature', {"targetCardId":"golem","targetFilter":"artifact","type":"effectProgram","clause":"destroyPermanent","targets":[{"cardId":"targetCard","requirePermanent":true,"requireArtifact":true}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"},"where":{"typeLineHas":"Artifact"}}}]}),
      destroyPermanent('opponent only on own', {"targetCardId":"forest","targetController":"opponent","targetFilter":"land","type":"effectProgram","clause":"destroyPermanent","targets":[{"cardId":"targetCard","requireLand":true,"requirePermanent":true,"requireOpponentControlled":true}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"},"where":{"allOf":[{"not":{"controller":"you"}},{"typeLineHas":"Land"}]}}}]}),
      destroyPermanent('opponent only on theirs', {"targetCardId":"opp-forest","targetController":"opponent","targetFilter":"land","type":"effectProgram","clause":"destroyPermanent","targets":[{"cardId":"targetCard","requireLand":true,"requirePermanent":true,"requireOpponentControlled":true}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"},"where":{"allOf":[{"not":{"controller":"you"}},{"typeLineHas":"Land"}]}}}]}),
      destroyPermanent('controller seat', {"targetCardId":"opp-forest","targetControllerSeatId":3,"targetFilter":"land","type":"effectProgram","clause":"destroyPermanent","targets":[{"cardId":"targetCard","requireLand":true,"requirePermanent":true,"requireControllerSeatId":3}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"},"where":{"allOf":[{"controller":{"seat":3}},{"typeLineHas":"Land"}]}}}]}),
      destroyPermanent('owner', {"targetCardId":"opp-forest","targetOwner":"controller","targetFilter":"land","type":"effectProgram","clause":"destroyPermanent","targets":[{"cardId":"targetCard","requireLand":true,"requirePermanent":true,"requireOwner":true}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"},"where":{"allOf":[{"owner":"you"},{"typeLineHas":"Land"}]}}}]}),
      destroyPermanent('require creature', {"targetCardId":"forest","requireCreature":true,"targetFilter":"permanent","type":"effectProgram","clause":"destroyPermanent","targets":[{"cardId":"targetCard","requirePermanent":true,"requireCreature":true}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"},"where":{"allOf":[{"types":["Creature"]},{"anyOf":[{"typeLineHas":"Artifact"},{"typeLineHas":"Battle"},{"typeLineHas":"Creature"},{"typeLineHas":"Enchantment"},{"typeLineHas":"Land"},{"typeLineHas":"Planeswalker"}]}]}}}]}),
      destroyPermanent('mana value', {"targetCardId":"source","manaValue":2,"type":"effectProgram","clause":"destroyPermanent","targets":[{"cardId":"targetCard","requirePermanent":true}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"},"where":{"allOf":[{"manaValueIs":2},{"anyOf":[{"typeLineHas":"Artifact"},{"typeLineHas":"Land"}]}]}}}]}, (t) => { t.seats[0].battlefieldCards[0].cmc = 2 }),
      destroyPermanent('mana value mismatch', {"targetCardId":"source","manaValue":3,"type":"effectProgram","clause":"destroyPermanent","targets":[{"cardId":"targetCard","requirePermanent":true}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"},"where":{"allOf":[{"manaValueIs":3},{"anyOf":[{"typeLineHas":"Artifact"},{"typeLineHas":"Land"}]}]}}}]}, (t) => { t.seats[0].battlefieldCards[0].cmc = 2 }),
      destroyPermanent('mana value at most', {"targetCardId":"source","targetManaValueAtMost":2,"type":"effectProgram","clause":"destroyPermanent","targets":[{"cardId":"targetCard","requirePermanent":true,"requireManaValueAtMost":2}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"},"where":{"allOf":[{"manaValueAtMost":2},{"anyOf":[{"typeLineHas":"Artifact"},{"typeLineHas":"Land"}]}]}}}]}, (t) => { t.seats[0].battlefieldCards[0].cmc = 2 }),
      destroyPermanent('nonbasic land', {"targetCardId":"forest","targetFilter":"artifactOrEnchantmentOrNonbasicLand","type":"effectProgram","clause":"destroyPermanent","targets":[{"cardId":"targetCard","requirePermanent":true,"requireArtifactOrEnchantmentOrNonbasicLand":true}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"},"where":{"anyOf":[{"typeLineHas":"Artifact"},{"typeLineHas":"Enchantment"},{"allOf":[{"typeLineHas":"Land"},{"not":{"supertypes":["Basic"]}}]}]}}}]}),
      destroyPermanent('nonbasic land nonbasic', {"targetCardId":"forest","targetFilter":"artifactOrEnchantmentOrNonbasicLand","type":"effectProgram","clause":"destroyPermanent","targets":[{"cardId":"targetCard","requirePermanent":true,"requireArtifactOrEnchantmentOrNonbasicLand":true}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"},"where":{"anyOf":[{"typeLineHas":"Artifact"},{"typeLineHas":"Enchantment"},{"allOf":[{"typeLineHas":"Land"},{"not":{"supertypes":["Basic"]}}]}]}}}]}, (t) => { t.seats[0].battlefieldCards[4].type_line = 'Land — Forest' }),
      destroyPermanent('equipment', {"targetCardId":"sword","targetFilter":"equipment","type":"effectProgram","clause":"destroyPermanent","targets":[{"cardId":"targetCard","requireEquipment":true,"requirePermanent":true}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"},"where":{"allOf":[{"typeLineHas":"Artifact"},{"typeLineHas":"Equipment"}]}}}]}, (t) => { t.seats[0].battlefieldCards.push(card('sword', 'Sword', 'Artifact — Equipment', { attachedToCardId: 'bear' })) }),
      destroyPermanent('vehicle', {"targetCardId":"car","targetFilter":"creatureOrVehicle","type":"effectProgram","clause":"destroyPermanent","targets":[{"cardId":"targetCard","requirePermanent":true,"requireCreatureOrVehicle":true}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"},"where":{"anyOf":[{"typeLineHas":"Creature"},{"subtype":"Vehicle"}]}}}]}, (t) => { t.seats[0].battlefieldCards.push(card('car', 'Car', 'Artifact — Vehicle')) }),
      destroyPermanent('indestructible artifact', {"targetCardId":"source","targetFilter":"artifact","type":"effectProgram","clause":"destroyPermanent","targets":[{"cardId":"targetCard","requirePermanent":true,"requireArtifact":true}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"},"where":{"typeLineHas":"Artifact"}}}]}, (t) => { t.seats[0].battlefieldCards[0].keywords = ['Indestructible'] }),
      destroyPermanent('regenerating artifact', {"targetCardId":"source","targetFilter":"artifact","type":"effectProgram","clause":"destroyPermanent","targets":[{"cardId":"targetCard","requirePermanent":true,"requireArtifact":true}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"},"where":{"typeLineHas":"Artifact"}}}]}, (t) => { t.seats[0].battlefieldCards[0].regenerationShields = 1 }),
      destroyPermanent('declined', {"targetCardId":"source","choice":"decline","type":"effectProgram","clause":"destroyPermanent","targets":[{"cardId":"targetCard","requirePermanent":true}],"program":[]}),
      destroyPermanent('missing', {"targetCardId":"nothing","type":"effectProgram","clause":"destroyPermanent","targets":[{"cardId":"targetCard","requirePermanent":true}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"},"where":{"anyOf":[{"typeLineHas":"Artifact"},{"typeLineHas":"Land"}]}}}]}),
    ]
  })(),
  ...(() => {
    const crystal = (t) => {
      t.seats[0].battlefieldCards.push(card('crystal', 'The Earth Crystal', 'Legendary Artifact', {
        oracle_text: 'Green spells you cast cost {1} less to cast.\nIf one or more +1/+1 counters would be put on a creature you control, twice that many +1/+1 counters are put on that creature instead.\n{4}{G}{G}, {T}: Distribute two +1/+1 counters among one or two target creatures you control.',
      }))
    }
    const planeswalker = (t) => {
      t.seats[0].battlefieldCards.push(card('walker', 'Walker', 'Legendary Planeswalker — Test', { loyalty: '3' }))
    }
    const add = (name, instruction, setup, baseline) => [`counters ${name}`, instruction, setup ?? null, null, baseline ?? null]
    return [
      ['counters Dragon Blood activated +1/+1 counter',
        { type: 'effectProgram', targets: [{ cardId: 'targetCard', requireCreature: true }], targetCardId: 'bear',
          program: [{ op: 'addCounters', objects: { card: { slot: 'targetCardId' } },
            counterType: '+1/+1', amount: 1 }] }, null, null,
        { type: 'addCounter', targetCardId: 'bear', counterType: '+1/+1', amount: 1 }],
      ['artifact Essence Bottle double life per elixir counter',
        { type: 'effectProgram', program: [{ op: 'gainLife', players: 'you',
          amount: { times: [2, { stackX: { max: 999 } }] } }] },
        (t) => { t.stack.eventXValue = 3 }, null,
        // The legacy activation replaced 'eventXValue' with the number of
        // removed counters before the ability went on the stack; mirror that
        // so the baseline resolves as it did in play.
        { type: 'gainLife', seatId: 'controller', amount: 3 }],
      ['artifact Grindclock mills by charge counters',
        { type: 'effectProgram', targets: [{ seatId: 'targetSeat' }], targetSeatId: 'targetSeat',
          program: [{ op: 'mill', players: { seat: { slot: 'targetSeatId' } },
            amount: { counters: 'charge', of: { lookup: 'battlefieldOrSnapshot' } },
            eventCardOrder: 'bottomFirst' }] },
        (t) => { t.stack.targetSeatId = 2; t.stack.targets = [{ seatId: 2 }];
          t.stack.instructions[0].targetSeatId = 2 }, null,
        { type: 'millTargetPlayer', targetSeatId: 2,
          count: { kind: 'sourceCounterCountAtResolution', counterType: 'charge' } }],
      ['artifact Font of Progress mills by oil counters',
        { type: 'effectProgram', targets: [{ seatId: 'targetSeat' }], targetSeatId: 'targetSeat',
          program: [{ op: 'mill', players: { seat: { slot: 'targetSeatId' } },
            amount: { counters: 'oil', of: { lookup: 'battlefieldOrSnapshot' } }, eventCardOrder: 'bottomFirst' }] },
        (t) => { t.stack.targetSeatId = 2; t.stack.targets = [{ seatId: 2 }];
          t.stack.instructions[0].targetSeatId = 2; t.seats[0].battlefieldCards[0].oilCounters = 2 }, null,
        { type: 'millTargetPlayer', targetSeatId: 2,
          count: { kind: 'sourceCounterCountAtResolution', counterType: 'oil' } }],
      ['artifact Birthing Boughs creates a Changeling Shapeshifter',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Shapeshifter', typeLine: 'Token Creature — Shapeshifter', power: 2, toughness: 2,
          colors: [], keywords: ['Changeling'] } }] },
        (t) => { t.stack.sourceCardId = 'source' }, null,
        { type: 'createTokens', tokenName: 'Shapeshifter', count: 1,
          tokenDefinition: { typeLine: 'Token Creature — Shapeshifter', colors: [], power: 2,
            toughness: 2, keywords: ['Changeling'], oracleText: '' } }],
      ['artifact Automated Assembly Line creates a tapped Robot',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, tapped: true, token: {
          name: 'Robot', typeLine: 'Token Artifact Creature — Robot', power: 3, toughness: 3,
          colors: [], keywords: [], oracleText: '' } }] },
        (t) => { t.stack.sourceCardId = 'source' }, null,
        { type: 'createTokens', tokenName: 'Robot', count: 1, tapped: true,
          tokenDefinition: { typeLine: 'Token Artifact Creature — Robot', colors: [], power: 3,
            toughness: 3, keywords: [], oracleText: '' } }],
      ['artifact Chitterspitter creates a Squirrel',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Squirrel', typeLine: 'Token Creature — Squirrel', power: 1, toughness: 1,
          colors: ['G'], keywords: [], oracleText: '' } }] },
        (t) => { t.stack.sourceCardId = 'source' }, null,
        { type: 'createTokens', tokenName: 'Squirrel', count: 1,
          tokenDefinition: { typeLine: 'Token Creature — Squirrel', colors: ['G'], power: 1,
            toughness: 1, keywords: [], oracleText: '' } }],
      ['artifact Baku Altar creates a Spirit',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Spirit', typeLine: 'Token Creature — Spirit', power: 1, toughness: 1,
          colors: [], keywords: [], oracleText: '' } }] },
        (t) => { t.stack.sourceCardId = 'source' }, null,
        { type: 'createTokens', tokenName: 'Spirit', count: 1,
          tokenDefinition: { typeLine: 'Token Creature — Spirit', colors: [], power: 1,
            toughness: 1, keywords: [], oracleText: '' } }],
      ['artifact Golem Foundry creates a Golem',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Golem', typeLine: 'Token Artifact Creature — Golem', power: 3, toughness: 3,
          colors: [], keywords: [], oracleText: '' } }] },
        (t) => { t.stack.sourceCardId = 'source' }, null,
        { type: 'createTokens', tokenName: 'Golem', count: 1,
          tokenDefinition: { typeLine: 'Token Artifact Creature — Golem', colors: [], power: 3,
            toughness: 3, keywords: [], oracleText: '' } }],
      ['artifact Golem Foundry gains a charge counter',
        { type: 'effectProgram', program: [{ do: 'may', chooser: 'you',
          prompt: 'You may put a charge counter on Golem Foundry.', yesLabel: 'Place the counter',
          noLabel: 'Decline', then: [{ op: 'addCounters', objects: { source: true },
            counterType: 'charge', amount: 1, reportRemaining: true }] }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, 'yes',
        { type: 'optionalCounterPlacement', targetCardId: 'sourceCard', counterType: 'charge', amount: 1 }],
      ['artifact Baku Altar gains a ki counter',
        { type: 'effectProgram', program: [{ do: 'may', chooser: 'you',
          prompt: 'You may put a ki counter on Baku Altar.', yesLabel: 'Place the counter',
          noLabel: 'Decline', then: [{ op: 'addCounters', objects: { source: true },
            counterType: 'ki', amount: 1, reportRemaining: true }] }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, 'yes',
        { type: 'optionalCounterPlacement', targetCardId: 'sourceCard', counterType: 'ki', amount: 1 }],
      ['keyword Afterlife creates associated Spirit token',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Spirit', typeLine: 'Token Creature — Spirit', power: 1, toughness: 1,
          colors: ['W'], keywords: ['Flying'], oracleText: '' } }] },
        (t) => { t.stack.cardSnapshot.tokens = [{ name: 'Spirit', type_line: 'Token Creature — Spirit',
          power: '1', toughness: '1', colors: ['W'], keywords: ['Flying'], oracle_text: '' }] },
        null,
        { type: 'createTokens', tokenName: 'Spirit', count: 1,
          tokenDefinition: { typeLine: 'Token Creature — Spirit', colors: ['W'], power: 1,
            toughness: 1, keywords: ['Flying'], oracleText: '' } }],
      ['keyword Afflict loses defending player life',
        { type: 'effectProgram', targetSeatId: 'eventDefenderSeat', program: [{ op: 'loseLife',
          players: { seat: { slot: 'targetSeatId' } }, amount: 2 }] },
        (t) => { t.stack.instructions[0].targetSeatId = 2 }, null,
        { type: 'loseLife', targetSeatId: 2, amount: 2 }],
      ['keyword Bushido grants power and toughness',
        { type: 'effectProgram', program: [{ op: 'modify', objects: { source: true },
          power: 2, toughness: 2, duration: 'untilEndOfTurn' }] },
        (t) => { t.stack.sourceCardId = 'bear' }, null,
        { type: 'addContinuousEffect', effect: { targetCardId: 'bear', sourceCardId: 'sourceCard', duration: 'untilEndOfTurn',
          layer: 'powerToughnessModify', operation: { type: 'modifyPowerToughness', power: 2, toughness: 2 } } }],
      ['keyword Rampage grants the bonus for extra blockers',
        { type: 'effectProgram', program: [{ op: 'modify', objects: { source: true },
          power: 4, toughness: 4, duration: 'untilEndOfTurn' }] },
        (t) => { t.stack.sourceCardId = 'bear' }, null,
        { type: 'addContinuousEffect', effect: { targetCardId: 'bear', sourceCardId: 'sourceCard',
          duration: 'untilEndOfTurn', layer: 'powerToughnessModify',
          operation: { type: 'modifyPowerToughness', power: 4, toughness: 4 } } }],
      ['keyword Dethrone adds a +1/+1 counter to the attacker',
        { type: 'effectProgram', eventCardId: 'eventCard', program: [{ op: 'addCounters',
          objects: { card: { slot: 'eventCardId' } }, counterType: '+1/+1', amount: 1 }] },
        (t) => { t.stack.instructions[0].eventCardId = 'bear' }, null,
        { type: 'addPlusOneCounter', targetCardId: 'bear' }],
      ['keyword Melee grants power and toughness for opponents attacked',
        { type: 'effectProgram', program: [{ op: 'modify', objects: { source: true },
          power: 2, toughness: 2, duration: 'untilEndOfTurn' }] },
        (t) => { t.stack.sourceCardId = 'bear' }, null,
        { type: 'addContinuousEffect', effect: { targetCardId: 'bear', sourceCardId: 'sourceCard',
          duration: 'untilEndOfTurn', layer: 'powerToughnessModify',
          operation: { type: 'modifyPowerToughness', power: 2, toughness: 2 } } }],
      ['keyword Ingest exiles the damaged player’s top card',
        { type: 'effectProgram', targetSeatId: 'eventTargetSeat', program: [{ op: 'exileFromLibrary',
          player: { seat: { slot: 'targetSeatId' } }, reason: 'ingest' }] },
        (t) => { t.stack.instructions[0].targetSeatId = 2 }, null,
        { type: 'exileTopCard', targetSeatId: 2 }],
      ['keyword Renown marks its creature and adds counters',
        { type: 'effectProgram', program: [{ op: 'mark', mark: 'renowned',
          objects: { source: true }, amount: 2 }] },
        (t) => { t.stack.sourceCardId = 'bear' }, null,
        { type: 'renown', targetCardId: 'bear', amount: 2 }],
      ['keyword Battle cry buffs other attacking creatures',
        { type: 'effectProgram', program: [
          { op: 'modify', objects: { card: 'bear' }, power: 1, toughness: 0, duration: 'untilEndOfTurn' },
          { op: 'modify', objects: { card: 'golem' }, power: 1, toughness: 0, duration: 'untilEndOfTurn' },
        ] }, null, null, [
          { type: 'addContinuousEffect', effect: { targetCardId: 'bear', sourceCardId: 'sourceCard',
            duration: 'untilEndOfTurn', layer: 'powerToughnessModify',
            operation: { type: 'modifyPowerToughness', power: 1, toughness: 0 } } },
          { type: 'addContinuousEffect', effect: { targetCardId: 'golem', sourceCardId: 'sourceCard',
            duration: 'untilEndOfTurn', layer: 'powerToughnessModify',
            operation: { type: 'modifyPowerToughness', power: 1, toughness: 0 } } },
        ]],
      ['artifact Reckoner Bankbuster creates tokens at zero charge counters',
        { type: 'effectProgram', program: [{ do: 'if',
          condition: { compare: { counters: 'charge', of: { lookup: 'battlefieldOrSnapshot' } }, is: 'eq', to: 0 },
          then: [
            { op: 'createTokens', amount: 1, token: { name: 'Treasure',
              typeLine: 'Token Artifact — Treasure', colors: [], keywords: [],
              oracleText: '{T}, Sacrifice this token: Add one mana of any color.' } },
            { op: 'createTokens', amount: 1, token: { name: 'Pilot',
              typeLine: 'Token Creature — Pilot', power: 1, toughness: 1, colors: [], keywords: [],
              crewPowerBonus: 2,
              oracleText: 'This token crews Vehicles as though its power were 2 greater.' } },
          ] }] },
        (t) => { t.seats[0].battlefieldCards[0].chargeCounters = 0;
          t.stack.cardSnapshot.chargeCounters = 0 }, null,
        { type: 'ifSourceCounterCount', counterType: 'charge', maximum: 0, instructions: [
          { type: 'createTokens', tokenName: 'Treasure', count: 1,
            tokenDefinition: { typeLine: 'Token Artifact — Treasure', colors: [], keywords: [],
              oracleText: '{T}, Sacrifice this token: Add one mana of any color.' } },
          { type: 'createTokens', tokenName: 'Pilot', count: 1,
            tokenDefinition: { typeLine: 'Token Creature — Pilot', power: 1, toughness: 1,
              colors: [], keywords: [], crewPowerBonus: 2,
              oracleText: 'This token crews Vehicles as though its power were 2 greater.' } },
        ] }],
      ['artifact Sunset Pyramid draws with a brick counter',
        { type: 'effectProgram', program: [{ op: 'draw', players: 'you', amount: 1 }] }, null, null,
        { type: 'drawCards', seatId: 1, count: 1 }],
      ['artifact Sunset Pyramid scries',
        { type: 'effectProgram', program: [{ op: 'inspectLibrary', player: 'you', mode: 'scry', count: 1 }] }, null, null,
        { type: 'scry', seatId: 1, count: 1 }],
      ['artifact Grindstone repeats milling when colors match',
        { type: 'effectProgram', targets: [{ seatId: 'targetSeat' }], targetSeatId: 'targetSeat',
          program: [{ op: 'mill', players: { seat: { slot: 'targetSeatId' } }, amount: 2,
            repeatWhileMilledCardsShareColor: true }] },
        (t) => { t.stack.targetSeatId = 2; t.stack.targets = [{ seatId: 2 }];
          t.stack.instructions.forEach((instruction) => { instruction.targetSeatId = 2 })
          const deck = t.seats[1].mainDeck
          deck[4].colors = ['B']; deck[3].colors = ['B'];
          deck[2].colors = ['W']; deck[1].colors = ['W']; deck[0].colors = ['G'] }, null,
        { type: 'millTargetPlayer', targetSeatId: 2, count: 2, repeatWhileMilledCardsShareColor: true }],
      ['artifact Decimator Web life poison and mill',
        { type: 'effectProgram', targets: [{ seatId: 'targetSeat' }], targetSeatId: 'targetSeat',
          program: [
            { op: 'loseLife', players: { seat: { slot: 'targetSeatId' } }, amount: 2 },
            { op: 'addPoison', players: { seat: { slot: 'targetSeatId' } }, amount: 1 },
            { op: 'mill', players: { seat: { slot: 'targetSeatId' } }, amount: 6,
              eventCardOrder: 'bottomFirst' },
          ] },
        (t) => { t.stack.targetSeatId = 2; t.stack.targets = [{ seatId: 2 }];
          t.stack.instructions.forEach((instruction) => { instruction.targetSeatId = 2 })
          t.seats[1].mainDeck.push(card('decimator-extra', 'Extra Deck Card', 'Instant', { ownerSeatId: 2 })) }, null,
        [
          { type: 'loseLife', targetSeatId: 2, amount: 2 },
          { type: 'addPoisonCounters', targetSeatId: 2, amount: 1 },
          { type: 'millTargetPlayer', targetSeatId: 2, count: 6 },
        ]],
      ['artifact Tawnos Wand target with power at most two',
        { type: 'effectProgram', targets: [{ cardId: 'targetCard', requireCreature: true }],
          targetCardId: 'targetCard', program: [{ op: 'modify',
            objects: { card: { slot: 'targetCardId' } }, addKeywords: ["Can't be blocked"],
            duration: 'untilEndOfTurn' }] },
        (t) => { t.stack.targetCardId = 'bear'; t.stack.targets = [{ cardId: 'bear' }];
          t.stack.instructions[0].targetCardId = 'bear' }, null,
        { type: 'addContinuousEffect', effect: { targetCardId: 'bear', duration: 'untilEndOfTurn',
          layer: 'ability', operation: { type: 'addKeyword', keyword: "Can't be blocked" } } }],
      ['artifact Chimeric Egg animation',
        { type: 'effectProgram', program: [{ op: 'animate', objects: { source: true }, power: 6,
          toughness: 6, subtype: 'Construct', replaceSubtypes: true, allowNonland: true,
          addKeywords: ['Trample'], duration: 'untilEndOfTurn' }] },
        (t) => { t.stack.sourceCardId = 'source' }, null,
        { type: 'animatePermanentUntilEndOfTurn', targetCardId: 'source', power: 6, toughness: 6,
          subtype: 'Construct', allowNonland: true, addKeywords: ['Trample'], duration: 'untilEndOfTurn' }],
      ['artifact Chimeric Egg charge trigger',
        { type: 'effectProgram', program: [{ op: 'addCounters', objects: { source: true },
          counterType: 'charge', amount: 1 }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'addCounter', targetCardId: 'sourceCard', counterType: 'charge', amount: 1 }],
      ['artifact Levitating Statue animation',
        { type: 'effectProgram', program: [{ op: 'animate', objects: { source: true }, power: 1,
          toughness: 1, subtype: 'Construct', replaceSubtypes: true, allowNonland: true,
          duration: 'untilEndOfTurn' }] },
        (t) => { t.stack.sourceCardId = 'source' }, null,
        { type: 'animatePermanentUntilEndOfTurn', targetCardId: 'source', power: 1, toughness: 1,
          subtype: 'Construct', allowNonland: true, duration: 'untilEndOfTurn' }],
      ['artifact Levitating Statue counter trigger',
        { type: 'effectProgram', program: [{ op: 'addCounters', objects: { source: true },
          counterType: '+1/+1', amount: 1 }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'addCounter', targetCardId: 'sourceCard', counterType: '+1/+1', amount: 1 }],
      ['artifact Atmospheric Greenhouse entry counters',
        { type: 'effectProgram', program: [{ do: 'forEach',
          objects: { all: { types: ['Creature'], controller: 'you' } }, bind: 'creature',
          body: [{ op: 'addCounters', objects: { binding: 'creature' }, counterType: '+1/+1', amount: 1 }] }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'addCounterToEachControlledCreature', counterType: '+1/+1', amount: 1 }],
      ['artifact Contagion Clasp entry counter',
        { type: 'effectProgram', targets: [{ cardId: 'targetCard', requireCreature: true }],
          targetCardId: 'bear', program: [{ op: 'addCounters',
            objects: { card: { slot: 'targetCardId' } }, counterType: '-1/-1', amount: 1 }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility';
          t.stack.targetCardId = 'bear'; t.stack.targets = [{ cardId: 'bear' }];
          t.stack.instructions[0].targetCardId = 'bear'; t.stack.instructions[0].targets = [{ cardId: 'bear' }] }, null,
        { type: 'addCounter', targetCardId: 'bear', counterType: '-1/-1', amount: 1 }],
      ['artifact Fabrication Module energy counter trigger',
        { type: 'effectProgram', targetCardId: 'bear', targets: [{ cardId: 'targetCard', requireCreature: true }],
          program: [{ op: 'addCounters', objects: { card: { slot: 'targetCardId' } },
            counterType: '+1/+1', amount: 1 }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.targetCardId = 'bear';
          t.stack.targets = [{ cardId: 'bear' }]; t.stack.instructions[0].targetCardId = 'bear';
          t.stack.instructions[0].targets = [{ cardId: 'bear' }] }, null,
        { type: 'addCounter', targetCardId: 'bear', counterType: '+1/+1', amount: 1 }],
      ['artifact Weapon Rack counter transfer',
        { type: 'effectProgram', targetCardId: 'bear', targets: [{ cardId: 'targetCard', requireCreature: true }],
          program: [{ op: 'addCounters', objects: { card: { slot: 'targetCardId' } },
            counterType: '+1/+1', amount: 1 }] },
        (t) => { t.stack.kind = 'activatedAbility'; t.stack.targetCardId = 'bear';
          t.stack.targets = [{ cardId: 'bear' }]; t.stack.instructions[0].targetCardId = 'bear' }, null,
        { type: 'addCounter', targetCardId: 'targetCard', counterType: '+1/+1', amount: 1 }],
      ['artifact Serrated Arrows counter shot',
        { type: 'effectProgram', targetCardId: 'bear', targets: [{ cardId: 'targetCard', requireCreature: true }],
          program: [{ op: 'addCounters', objects: { card: { slot: 'targetCardId' } },
            counterType: '-1/-1', amount: 1 }] },
        (t) => { t.stack.kind = 'activatedAbility'; t.stack.targetCardId = 'bear';
          t.stack.targets = [{ cardId: 'bear' }]; t.stack.instructions[0].targetCardId = 'bear' }, null,
        { type: 'addCounter', targetCardId: 'targetCard', counterType: '-1/-1', amount: 1 }],
      ['keyword Prowess trigger expansion',
        { type: 'effectProgram', program: [{ op: 'modify', objects: { source: true },
          power: 1, toughness: 1, duration: 'untilEndOfTurn' }] },
        (t) => { t.stack.kind = 'triggeredAbility'; t.stack.sourceCardId = 'source';
          t.stack.targets = [{ cardId: 'source' }] }, null,
        { type: 'addContinuousEffect', effect: { targetCardId: 'source',
          layer: 'powerToughnessModify', duration: 'untilEndOfTurn',
          operation: { type: 'modifyPowerToughness', power: 1, toughness: 1 } } }],
      ['counters Ent-Draught Basin X ability',
        { type: 'effectProgram', targets: [{ cardId: 'targetCard', requireCreature: true }], targetCardId: 'bear',
          program: [{ op: 'addCounters', objects: { card: { slot: 'targetCardId' } },
            counterType: '+1/+1', amount: 1 }] }, null, null,
        { type: 'addCounter', targetCardId: 'bear', counterType: '+1/+1', amount: 1 }],
      ['counters Life Matrix activated matrix counter',
        { type: 'effectProgram', targets: [{ cardId: 'targetCard', requireCreature: true }], targetCardId: 'bear',
          program: [{ op: 'addCounters', objects: { card: { slot: 'targetCardId' } },
            counterType: 'matrix', amount: 1 }] }, null, null,
        { type: 'addCounter', targetCardId: 'bear', counterType: 'matrix', amount: 1 }],
      ['counters Gnarled Effigy activated -1/-1 counter',
        { type: 'effectProgram', targets: [{ cardId: 'targetCard', requireCreature: true }], targetCardId: 'bear',
          program: [{ op: 'addCounters', objects: { card: { slot: 'targetCardId' } },
            counterType: '-1/-1', amount: 1 }] }, null, null,
        { type: 'addCounter', targetCardId: 'bear', counterType: '-1/-1', amount: 1 }],
      add('addCounter +1/+1', {"type":"effectProgram","label":"Put counters.","targetCardId":"bear","program":[{"op":"addCounters","objects":{"card":{"slot":"targetCardId"}},"counterType":"+1/+1","amount":2}]}),
      add('addCounter doubled', {"type":"effectProgram","label":"Put counters.","targetCardId":"bear","program":[{"op":"addCounters","objects":{"card":{"slot":"targetCardId"}},"counterType":"+1/+1","amount":2}]}, crystal),
      add('addCounter charge on source', {"type":"effectProgram","label":"Put counters.","program":[{"op":"addCounters","objects":{"source":true},"counterType":"charge","amount":1}]}),
      add('addCounter attached', {"type":"effectProgram","label":"Put counters.","program":[{"op":"addCounters","objects":{"attachedToSource":true},"counterType":"+1/+1","amount":1}]}, (t) => { t.seats[0].battlefieldCards[0].attachedToCardId = 'golem' }),
      add('addCounter source limit reached', {"type":"effectProgram","label":"Put counters.","program":[{"do":"if","condition":{"all":[{"objects":{"source":true},"match":{}},{"compare":{"counters":"charge","of":{"lookup":"battlefieldOrSnapshot"}},"is":"lt","to":2}]},"then":[{"op":"addCounters","objects":{"source":true},"counterType":"charge","amount":1}]}]}),
      add('addCounter source limit below', {"type":"effectProgram","label":"Put counters.","program":[{"do":"if","condition":{"all":[{"objects":{"source":true},"match":{}},{"compare":{"counters":"charge","of":{"lookup":"battlefieldOrSnapshot"}},"is":"lt","to":3}]},"then":[{"op":"addCounters","objects":{"source":true},"counterType":"charge","amount":1}]}]}),
      add('addCounter exclude source', {"type":"effectProgram","label":"Put counters.","excludeSourceCard":true,"program":[{"op":"addCounters","objects":{"source":true,"where":{"another":true}},"counterType":"charge","amount":1}]}),
      add('addCounter artifact filter', {"type":"effectProgram","label":"Put counters.","targetCardId":"bear","targetFilter":"artifact","program":[{"op":"addCounters","objects":{"card":{"slot":"targetCardId"},"where":{"typeLineHas":"Artifact"}},"counterType":"charge","amount":1}]}),
      add('addCounter artifact creature filter', {"type":"effectProgram","label":"Put counters.","targetCardId":"golem","targetFilter":"artifactCreature","program":[{"op":"addCounters","objects":{"card":{"slot":"targetCardId"},"where":{"allOf":[{"typeLineHas":"Artifact"},{"types":["Creature"]}]}},"counterType":"+1/+1","amount":1}]}),
      add('addCounter noncreature artifact filter', {"type":"effectProgram","label":"Put counters.","targetCardId":"golem","targetFilter":"noncreatureArtifact","program":[{"op":"addCounters","objects":{"card":{"slot":"targetCardId"},"where":{"allOf":[{"typeLineHas":"Artifact"},{"not":{"types":["Creature"]}}]}},"counterType":"charge","amount":1}]}),
      add('addCounter creature filter', {"type":"effectProgram","label":"Put counters.","targetCardId":"forest","targetFilter":"creature","program":[{"op":"addCounters","objects":{"card":{"slot":"targetCardId"},"where":{"types":["Creature"]}},"counterType":"charge","amount":1}]}),
      add('addCounter cap', {"type":"effectProgram","label":"Put counters.","targetCardId":"bear","program":[{"op":"addCounters","objects":{"card":{"slot":"targetCardId"}},"counterType":"+1/+1","amount":5}]}, (t) => { t.seats[0].battlefieldCards[1].plusOneCounters = 997 }),
      add('addCounter loyalty', {"type":"effectProgram","label":"Put counters.","targetCardId":"walker","program":[{"op":"addCounters","objects":{"card":{"slot":"targetCardId"}},"counterType":"loyalty","amount":2}]}, planeswalker),
      add('addCounter players lost life', {"type":"effectProgram","label":"Put counters.","targetCardId":"bear","program":[{"op":"addCounters","objects":{"card":{"slot":"targetCardId"}},"counterType":"+1/+1","amount":{"watcher":"playersWhoLostLifeThisTurn"}}]}, (t) => { t.turnState.lifeLostSeatIdsThisTurn = [2, 3, 2] }),
      add('addCounter artifact subtype count', {"type":"effectProgram","label":"Put counters.","targetCardId":"bear","program":[{"op":"addCounters","objects":{"card":{"slot":"targetCardId"}},"counterType":"+1/+1","amount":{"count":{"controller":"you","types":["Artifact"],"subtype":"Golem"}}}]}),
      add('addCounter mount or vehicle', {"type":"effectProgram","label":"Put counters.","targetCardId":"bear","program":[{"op":"addCounters","objects":{"card":{"slot":"targetCardId"}},"counterType":"+1/+1","amount":{"count":{"controller":"you","another":true,"anyOf":[{"subtype":"Vehicle"},{"allOf":[{"subtype":"Mount"},{"types":["Creature"]}]}]}}}]}, (t) => {
        t.seats[0].battlefieldCards.push(card('car', 'Car', 'Artifact — Vehicle'), card('horse', 'Horse', 'Creature — Horse Mount'))
      }),
      add('addCounter attached subtype bonus', {"type":"effectProgram","label":"Put counters.","targetCardId":"bear","program":[{"op":"addCounters","objects":{"card":{"slot":"targetCardId"}},"counterType":"+1/+1","amount":{"if":{"objects":{"attachedToSource":true},"match":{"creatureType":"Golem"}},"then":2,"else":1}}]}, (t) => { t.seats[0].battlefieldCards[0].attachedToCardId = 'golem' }),
      add('addCounter X', {"type":"effectProgram","label":"Put counters.","targetCardId":"bear","program":[{"op":"addCounters","objects":{"card":{"slot":"targetCardId"}},"counterType":"+1/+1","amount":{"stackX":{"max":999}}}]}, (t) => { t.stack.xValue = 3 }),
      add('addCounter unresolved amount', {"type":"effectProgram","label":"Put counters.","targetCardId":"bear","amount":"eventManaValue","program":[{"op":"addCounters","objects":{"card":{"slot":"targetCardId"}},"counterType":"+1/+1","amount":{"slot":"amount"}}]}),
      add('addCounterToEachTargetCreature', {"type":"effectProgram","program":[{"do":"if","condition":{"playerExists":{"seat":1}},"then":[{"do":"forEach","objects":{"all":{"controller":{"seat":1},"types":["Creature"]}},"bind":"creature","body":[{"op":"addCounters","objects":{"binding":"creature"},"counterType":"+1/+1","amount":1}]}]}]}, crystal, { type: 'addCounterToEachTargetCreature', targetSeatId: 1, counterType: '+1/+1', amount: 1 }),
      add('addCounterToEachControlledCreature city blessing', {type: 'effectProgram', program: [{do: 'forEach', objects: {all: {controller: 'you', types: ['Creature']}}, bind: 'creature', body: [{op: 'addCounters', objects: {binding: 'creature'}, counterType: '+1/+1', amount: {if: {fact: 'hasCityBlessing'}, then: 2, else: 1}}]}]}, (t) => { t.seats[0].hasCityBlessing = true }, { type: 'addCounterToEachControlledCreature', counterType: '+1/+1', amount: { kind: 'cityBlessingMultiplier', blessedAmount: 2, ordinaryAmount: 1 } }),
      add('addCounterToEachControlledCreature', {type: 'effectProgram', program: [{do: 'forEach', objects: {all: {controller: 'you', types: ['Creature']}}, bind: 'creature', body: [{op: 'addCounters', objects: {binding: 'creature'}, counterType: 'charge', amount: 1}]}]}, undefined, { type: 'addCounterToEachControlledCreature', counterType: 'charge', amount: 1 }),
      add('addPlusOneCountersToPermanent', {"type":"effectProgram","program":[{"op":"addCounters","objects":{"card":"forest"},"counterType":"+1/+1","amount":2}]}, null, { type: 'addPlusOneCountersToPermanent', targetCardId: 'forest', amount: 2 }),
      add('addPlusOneCounter', {"type":"effectProgram","program":[{"op":"addCounters","objects":{"card":"bear","where":{"types":["Creature"]}},"counterType":"+1/+1","amount":1}]}, crystal, { type: 'addPlusOneCounter', targetCardId: 'bear' }),
      add('addPlusOneCounter mentor', {"type":"effectProgram","program":[{"op":"addCounters","objects":{"card":"bear","where":{"types":["Creature"]}},"counterType":"+1/+1","amount":1,"mentorSourceCardId":"golem"}]}, null, { type: 'addPlusOneCounter', targetCardId: 'bear', mentorSourceCardId: 'golem' }),
      add('addPlusOneCounter noncreature', {"type":"effectProgram","program":[{"op":"addCounters","objects":{"card":"forest","where":{"types":["Creature"]}},"counterType":"+1/+1","amount":1}]}, null, { type: 'addPlusOneCounter', targetCardId: 'forest' }),
      add('addPlusOneCountersToCreatures', {"type":"effectProgram","program":[{"do":"forEach","objects":{"all":{"types":["Creature"],"controllerInGame":true}},"bind":"creature","body":[{"op":"addCounters","objects":{"binding":"creature"},"counterType":"+1/+1","amount":1}]}]}, null, { type: 'addPlusOneCountersToCreatures', amount: 1 }),
      add('addPlusOneCountersToCreatures filtered', {"type":"effectProgram","program":[{"do":"forEach","objects":{"all":{"types":["Creature"],"controllerInGame":true,"controller":"you","hasColor":"G","anyOf":[{"creatureType":"Bear"},{"creatureType":"Elf"}]}},"bind":"creature","body":[{"op":"addCounters","objects":{"binding":"creature"},"counterType":"+1/+1","amount":2}]}]}, null, { type: 'addPlusOneCountersToCreatures', amount: 2, controller: 'controller', color: 'G', subtypes: ['Bear', 'Elf'] }),
      add('addPlusOneCountersToCreatures entered', {"type":"effectProgram","program":[{"do":"forEach","objects":{"all":{"types":["Creature"],"controllerInGame":true,"enteredThisTurn":true}},"bind":"creature","body":[{"op":"addCounters","objects":{"binding":"creature"},"counterType":"+1/+1","amount":1}]}]}, (t) => { t.seats[1].battlefieldCards[0].enteredTurnNumber = 3 }, { type: 'addPlusOneCountersToCreatures', amount: 1, enteredThisTurn: true }),
      add('addPlusOneCountersToCreatures eliminated', {"type":"effectProgram","program":[{"do":"forEach","objects":{"all":{"types":["Creature"],"controllerInGame":true}},"bind":"creature","body":[{"op":"addCounters","objects":{"binding":"creature"},"counterType":"+1/+1","amount":1}]}]}, (t) => { t.seats[1].isEliminated = true }, { type: 'addPlusOneCountersToCreatures', amount: 1 }),
      add('addIndestructibleCounterToTarget', { type: 'effectProgram', program: [{ op: 'addCounters', objects: { card: 'bear' }, counterType: 'Indestructible', amount: 1 }] },
        undefined, { type: 'addIndestructibleCounterToTarget', targetCardId: 'bear' }),
      add('addChargeCounters', {"type":"effectProgram","program":[{"op":"addCounters","objects":{"card":"source"},"counterType":"charge","amount":3}]}, null, { type: 'addChargeCounters', targetCardId: 'source', amount: 3 }),
      add('addStorageCounterIfTapped', {"type":"effectProgram","program":[{"op":"addCounters","objects":{"card":"golem","where":{"tapped":true}},"counterType":"storage","amount":1}]}, null, { type: 'addStorageCounterIfTapped', targetCardId: 'golem' }),
      add('addStorageCounterIfTapped untapped', {"type":"effectProgram","program":[{"op":"addCounters","objects":{"card":"bear","where":{"tapped":true}},"counterType":"storage","amount":1}]}, null, { type: 'addStorageCounterIfTapped', targetCardId: 'bear' }),
      add('addStorageCounter source', { type: 'effectProgram', program: [{ op: 'addCounters', objects: { source: true }, counterType: 'storage', amount: 1 }] },
        undefined, { type: 'addStorageCounter', targetCardId: 'sourceCard' }),
      add('addLevelCounter', {"type":"effectProgram","program":[{"op":"addCounters","objects":{"card":"","where":{"hasKeyword":"Level up"}},"counterType":"Level","amount":1}]}, null, { type: 'addLevelCounter', targetCardId: 'bear' }, (t) => { t.seats[0].battlefieldCards[1].keywords = ['Level up'] }),
      add('addLevelCounter without level up', {"type":"effectProgram","program":[{"op":"addCounters","objects":{"card":"bear","where":{"hasKeyword":"Level up"}},"counterType":"Level","amount":1}]}, null, { type: 'addLevelCounter', targetCardId: 'bear' }),
    ]
  })(),
  ...(() => {
    const zone = (name, instruction, setup) => [`zones ${name}`, instruction, setup ?? null]
    const stolenElf = (t) => {
      const [elf] = t.seats[1].battlefieldCards.splice(0, 1)
      t.seats[0].battlefieldCards.push(elf)
    }
    return [
      [...zone('sacrificePermanent', { type: 'effectProgram', program: [{ op: 'sacrifice', objects: { card: 'bear' } }] }), null, { type: 'sacrificePermanent', targetCardId: 'bear' }],
      [...zone('sacrificePermanent token', { type: 'effectProgram', program: [{ op: 'sacrifice', objects: { card: 'bear' } }] }, (t) => { t.seats[0].battlefieldCards[1].isToken = true }), null,
        { type: 'sacrificePermanent', targetCardId: 'bear' }],
      [...zone('sacrificePermanent missing', { type: 'effectProgram', program: [{ op: 'sacrifice', objects: { card: 'nothing' } }] }), null, { type: 'sacrificePermanent', targetCardId: 'nothing' }],
      zone('returnCreature', {"targetCardId":"bear","type":"effectProgram","clause":"returnCreature","targeted":false,"program":[{"op":"move","objects":{"card":"bear","where":{"types":["Creature"]}},"to":"hand","creature":true}]}),
      zone('returnCreature stolen', {"targetCardId":"elf","type":"effectProgram","clause":"returnCreature","targeted":false,"program":[{"op":"move","objects":{"card":"elf","where":{"types":["Creature"]}},"to":"hand","creature":true}]}, stolenElf),
      [...zone('returnCreature noncreature', {"targetCardId":"forest","type":"effectProgram","clause":"returnCreature","targets":[{"cardId":"targetCard"}],"program":[{"op":"move","objects":{"card":{"slot":"targetCardId"},"where":{"types":["Creature"]}},"to":"hand","creature":true}]}), null, { type: 'returnCreature', targetCardId: 'forest' }],
      zone('returnCreature token', {"targetCardId":"bear","type":"effectProgram","clause":"returnCreature","targeted":false,"program":[{"op":"move","objects":{"card":"bear","where":{"types":["Creature"]}},"to":"hand","creature":true}]}, (t) => { t.seats[0].battlefieldCards[1].isToken = true }),
      zone('returnCreature with counters', {"targetCardId":"bear","type":"effectProgram","clause":"returnCreature","targeted":false,"program":[{"op":"move","objects":{"card":"bear","where":{"types":["Creature"]}},"to":"hand","creature":true}]}, (t) => {
        Object.assign(t.seats[0].battlefieldCards[1], { plusOneCounters: 2, damageMarked: 1 })
        t.seats[0].battlefieldCards.push(card('aura', 'Aura', 'Enchantment — Aura', { attachedToCardId: 'bear' }))
      }),
      zone('returnPermanent', {"targetCardId":"forest","type":"effectProgram","clause":"returnPermanent","targeted":false,"program":[{"op":"move","objects":{"card":"forest"},"to":"hand"}]}),
      [...zone('returnPermanent filtered land', {"targetCardId":"forest","targetFilter":"artifactCreatureEnchantmentPlaneswalker","type":"effectProgram","clause":"returnPermanent","targets":[{"cardId":"targetCard","requirePermanent":true,"requireArtifactCreatureEnchantmentPlaneswalker":true}],"program":[{"op":"move","objects":{"card":{"slot":"targetCardId"},"where":{"anyOf":[{"typeLineHas":"Artifact"},{"typeLineHas":"Creature"},{"typeLineHas":"Enchantment"},{"typeLineHas":"Planeswalker"}]}},"to":"hand"}]}), null, { type: 'returnPermanent', targetCardId: 'forest', targetFilter: 'artifactCreatureEnchantmentPlaneswalker' }],
      zone('returnPermanent owner gone', {"targetCardId":"forest","type":"effectProgram","clause":"returnPermanent","targeted":false,"program":[{"op":"move","objects":{"card":"forest"},"to":"hand"}]}, (t) => { t.seats[0].battlefieldCards[4].ownerSeatId = 9 }),
      zone('putPermanentOnLibrary top', {"targetCardId":"bear","targetFilter":"creature","libraryPosition":"top","type":"effectProgram","clause":"putPermanentOnLibrary","targeted":false,"program":[{"op":"move","objects":{"card":"bear","where":{"types":["Creature"]}},"to":"library","libraryPosition":"top"}]}),
      zone('putPermanentOnLibrary bottom', {"targetCardId":"source","targetFilter":"permanent","libraryPosition":"bottom","type":"effectProgram","clause":"putPermanentOnLibrary","targeted":false,"program":[{"op":"move","objects":{"card":"source","where":{"anyOf":[{"typeLineHas":"Artifact"},{"typeLineHas":"Battle"},{"typeLineHas":"Creature"},{"typeLineHas":"Enchantment"},{"typeLineHas":"Land"},{"typeLineHas":"Planeswalker"}]}},"to":"library","libraryPosition":"bottom"}]}),
      [...zone('putPermanentOnLibrary nonland on land', {"targetCardId":"forest","targetFilter":"nonlandPermanent","type":"effectProgram","clause":"putPermanentOnLibrary","targets":[{"cardId":"targetCard","requirePermanent":true,"requireNonlandPermanent":true}],"program":[{"op":"move","objects":{"card":{"slot":"targetCardId"},"where":{"allOf":[{"anyOf":[{"typeLineHas":"Artifact"},{"typeLineHas":"Battle"},{"typeLineHas":"Creature"},{"typeLineHas":"Enchantment"},{"typeLineHas":"Land"},{"typeLineHas":"Planeswalker"}]},{"not":{"typeLineHas":"Land"}}]}},"to":"library"}]}), null, { type: 'putPermanentOnLibrary', targetCardId: 'forest', targetFilter: 'nonlandPermanent' }],
      zone('putPermanentOnLibrary no filter', {"targetCardId":"bear","type":"effectProgram","clause":"putPermanentOnLibrary","targeted":false,"program":[{"op":"move","objects":{"card":"bear","where":{"not":{}}},"to":"library"}]}),
      zone('putPermanentOnLibrary artifact creature planeswalker', {"targetCardId":"golem","targetFilter":"artifactCreatureOrPlaneswalker","type":"effectProgram","clause":"putPermanentOnLibrary","targeted":false,"program":[{"op":"move","objects":{"card":"golem","where":{"anyOf":[{"typeLineHas":"Artifact"},{"typeLineHas":"Creature"},{"typeLineHas":"Planeswalker"}]}},"to":"library"}]}),
      zone('exileCreature', {"targetCardId":"bear","type":"effectProgram","clause":"exileCreature","targeted":false,"program":[{"op":"move","objects":{"card":"bear","where":{"types":["Creature"]}},"to":"exile","creature":true}]}),
      zone('exileCreature linked', {"targetCardId":"elf","exiledWithCardId":"sourceCard","type":"effectProgram","clause":"exileCreature","targeted":false,"program":[{"op":"move","objects":{"card":"elf","where":{"types":["Creature"]}},"to":"exile","creature":true,"exiledWithCardId":"sourceCard"}]}),
      zone('exileCreature tapped filter', {"targetCardId":"golem","targetFilter":"tapped","type":"effectProgram","clause":"exileCreature","targeted":false,"program":[{"op":"move","objects":{"card":"golem","where":{"types":["Creature"],"tapped":true}},"to":"exile","creature":true}]}),
      [...zone('exileCreature tapped filter untapped', {"targetCardId":"bear","targetFilter":"tapped","type":"effectProgram","clause":"exileCreature","targets":[{"cardId":"targetCard","requireTapped":true}],"program":[{"op":"move","objects":{"card":{"slot":"targetCardId"},"where":{"types":["Creature"],"tapped":true}},"to":"exile","creature":true}]}), null, { type: 'exileCreature', targetCardId: 'bear', targetFilter: 'tapped' }],
      zone('exileCreature attacking', {"targetCardId":"bear","targetFilter":"attacking","type":"effectProgram","clause":"exileCreature","targeted":false,"program":[{"op":"move","objects":{"card":"bear","where":{"types":["Creature"],"attacking":true}},"to":"exile","creature":true}]}, (t) => { t.turnState.attackers = [{ cardId: 'bear', defenderSeatId: 2 }] }),
      zone('exileCreature airbend', {"targetCardId":"elf","airbend":true,"type":"effectProgram","clause":"exileCreature","targeted":false,"program":[{"op":"move","objects":{"card":"elf","where":{"types":["Creature"]}},"to":"exile","creature":true,"airbend":true}]}),
      zone('exileCreature unearthed', {"targetCardId":"bear","type":"effectProgram","clause":"exileCreature","targeted":false,"program":[{"op":"move","objects":{"card":"bear","where":{"types":["Creature"]}},"to":"exile","creature":true}]}, (t) => { Object.assign(t.seats[0].battlefieldCards[1], { unearthThisTurn: true }) }),
      ['zones exileCreatureUntilNextEndStep', { type: 'effectProgram', program: [{ op: 'move',
        objects: { card: 'bear', where: { types: ['Creature'] } }, to: 'exile', untilNextEndStep: true }] }, null, null,
      { type: 'exileCreatureUntilNextEndStep', targetCardId: 'bear' }],
      zone('exilePermanent land', {"targetCardId":"forest","type":"effectProgram","clause":"exilePermanent","targeted":false,"program":[{"op":"move","objects":{"card":"forest","where":{"anyOf":[{"anyOf":[{"typeLineHas":"Artifact"},{"typeLineHas":"Battle"},{"typeLineHas":"Creature"},{"typeLineHas":"Enchantment"},{"typeLineHas":"Land"},{"typeLineHas":"Planeswalker"}]},{"types":["Creature"]}]}},"to":"exile"}]}),
      zone('exilePermanent creature', {"targetCardId":"golem","exiledWithCardId":"source-x","type":"effectProgram","clause":"exilePermanent","targeted":false,"program":[{"op":"move","objects":{"card":"golem","where":{"anyOf":[{"anyOf":[{"typeLineHas":"Artifact"},{"typeLineHas":"Battle"},{"typeLineHas":"Creature"},{"typeLineHas":"Enchantment"},{"typeLineHas":"Land"},{"typeLineHas":"Planeswalker"}]},{"types":["Creature"]}]}},"to":"exile","exiledWithCardId":"source-x"}]}),
      zone('exilePermanent maze', {"targetCardId":"bear","mystifyingMazeReturn":true,"type":"effectProgram","clause":"exilePermanent","targeted":false,"program":[{"op":"move","objects":{"card":"bear","where":{"anyOf":[{"anyOf":[{"typeLineHas":"Artifact"},{"typeLineHas":"Battle"},{"typeLineHas":"Creature"},{"typeLineHas":"Enchantment"},{"typeLineHas":"Land"},{"typeLineHas":"Planeswalker"}]},{"types":["Creature"]}]}},"to":"exile","mystifyingMazeReturn":true}]}, (t) => { t.turnState.step = 'endStep' }),
      zone('exilePermanent token', {"targetCardId":"bear","type":"effectProgram","clause":"exilePermanent","targeted":false,"program":[{"op":"move","objects":{"card":"bear","where":{"anyOf":[{"anyOf":[{"typeLineHas":"Artifact"},{"typeLineHas":"Battle"},{"typeLineHas":"Creature"},{"typeLineHas":"Enchantment"},{"typeLineHas":"Land"},{"typeLineHas":"Planeswalker"}]},{"types":["Creature"]}]}},"to":"exile"}]}, (t) => { t.seats[0].battlefieldCards[1].isToken = true }),
      zone('exilePermanent with effects', {"targetCardId":"bear","type":"effectProgram","clause":"exilePermanent","targeted":false,"program":[{"op":"move","objects":{"card":"bear","where":{"anyOf":[{"anyOf":[{"typeLineHas":"Artifact"},{"typeLineHas":"Battle"},{"typeLineHas":"Creature"},{"typeLineHas":"Enchantment"},{"typeLineHas":"Land"},{"typeLineHas":"Planeswalker"}]},{"types":["Creature"]}]}},"to":"exile"}]}, (t) => {
        t.turnState.continuousEffects = [{ id: 'pump', targetCardId: 'bear', layer: 'powerToughnessModify', timestamp: 1, operation: { type: 'modifyPowerToughness', power: 1, toughness: 1 } }]
        t.seats[0].battlefieldCards[1].unearthGrantedHaste = true
        t.seats[0].battlefieldCards[1].keywords = ['Haste']
      }),
    ]
  })(),
  ...(() => {
    const soldier = { typeLine: 'Token Creature — Soldier', power: '1', toughness: '1', colors: ['W'], keywords: [], oracleText: '' }
    const thopter = { typeLine: 'Token Artifact Creature — Thopter', power: '1', toughness: '1', colors: [], keywords: ['Flying'], oracleText: 'Flying' }
    const tokens = (name, instruction, setup) => [`tokens ${name}`, instruction, setup ?? null]
    return [
      tokens('one soldier', {"tokenName":"Soldier","count":1,"tokenDefinition":{"typeLine":"Token Creature — Soldier","power":"1","toughness":"1","colors":["W"],"keywords":[],"oracleText":""},"type":"effectProgram","clause":"createTokens","program":[{"op":"createTokens","fromInstruction":true,"amount":{"slot":"count"}}]}),
      ['artifact Incubation Sac creates a Phyrexian Golem',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Phyrexian Golem', typeLine: 'Token Artifact Creature — Phyrexian Golem',
          power: 3, toughness: 3, colors: [], keywords: [], oracleText: '',
        } }] }, null, null,
        { type: 'createTokens', tokenName: 'Phyrexian Golem', count: 1,
          tokenDefinition: { typeLine: 'Token Artifact Creature — Phyrexian Golem', colors: [],
            power: 3, toughness: 3, keywords: [], oracleText: '' } }],
      ['artifact The Hive creates a flying Wasp',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Wasp', typeLine: 'Token Artifact Creature — Insect', power: 1, toughness: 1,
          colors: [], keywords: ['Flying'], oracleText: '',
        } }] }, null, null,
        { type: 'createTokens', tokenName: 'Wasp', count: 1,
          tokenDefinition: { typeLine: 'Token Artifact Creature — Insect', colors: [], power: 1,
            toughness: 1, keywords: ['Flying'], oracleText: '' } }],
      ['artifact Serpent Generator creates a poison Snake',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Snake', typeLine: 'Token Artifact Creature — Snake', power: 1, toughness: 1,
          colors: [], keywords: [], oracleText: 'Whenever this creature deals damage to a player, that player gets a poison counter.',
        } }] }, null, null,
        { type: 'createTokens', tokenName: 'Snake', count: 1,
          tokenDefinition: { typeLine: 'Token Artifact Creature — Snake', colors: [], power: 1,
            toughness: 1, keywords: [], oracleText: 'Whenever this creature deals damage to a player, that player gets a poison counter.' } }],
      ['artifact The Circle of Loyalty creates a vigilant Knight',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Knight', typeLine: 'Token Creature — Knight', power: 2, toughness: 2,
          colors: ['W'], keywords: ['Vigilance'], oracleText: '',
        } }] }, (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'createTokens', tokenName: 'Knight', count: 1,
          tokenDefinition: { typeLine: 'Token Creature — Knight', colors: ['W'], power: 2,
            toughness: 2, keywords: ['Vigilance'], oracleText: '' } }],
      ['artifact Glass-Cast Heart creates a Blood token',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Blood', typeLine: 'Token Artifact — Blood', colors: [], keywords: [],
          oracleText: '{1}, {T}, Discard a card, Sacrifice this token: Draw a card.',
        } }] }, (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'createTokens', tokenName: 'Blood', count: 1,
          tokenDefinition: { typeLine: 'Token Artifact — Blood', colors: [], keywords: [],
            oracleText: '{1}, {T}, Discard a card, Sacrifice this token: Draw a card.' } }],
      ['artifact Oni-Cult Anvil creates a Construct',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Construct', typeLine: 'Token Artifact Creature — Construct', power: 1,
          toughness: 1, colors: [], keywords: [], oracleText: '',
        } }] }, (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'createTokens', tokenName: 'Construct', count: 1,
          tokenDefinition: { typeLine: 'Token Artifact Creature — Construct', colors: [], power: 1,
            toughness: 1, keywords: [], oracleText: '' } }],
      ['artifact Broadcast Rambler creates a flying Thopter',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Thopter', typeLine: 'Token Artifact Creature — Thopter', power: 1, toughness: 1,
          colors: [], keywords: ['Flying'], oracleText: '',
        } }] }, (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'createTokens', tokenName: 'Thopter', count: 1,
          tokenDefinition: { typeLine: 'Token Artifact Creature — Thopter', colors: [], power: 1,
            toughness: 1, keywords: ['Flying'], oracleText: '' } }],
      ['artifact Enchanted Carriage creates two Mice',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 2, token: {
          name: 'Mouse', typeLine: 'Token Creature — Mouse', power: 1, toughness: 1,
          colors: ['W'], keywords: [], oracleText: '',
        } }] }, (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'createTokens', tokenName: 'Mouse', count: 2,
          tokenDefinition: { typeLine: 'Token Creature — Mouse', colors: ['W'], power: 1,
            toughness: 1, keywords: [], oracleText: '' } }],
      ['artifact S.H.I.E.L.D. Helicarrier creates two Soldiers',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 2, token: {
          name: 'Soldier', typeLine: 'Token Creature — Soldier', power: 1, toughness: 1,
          colors: ['W'], keywords: [], oracleText: '',
        } }] }, (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'createTokens', tokenName: 'Soldier', count: 2,
          tokenDefinition: { typeLine: 'Token Creature — Soldier', colors: ['W'], power: 1,
            toughness: 1, keywords: [], oracleText: '' } }],
      ['artifact Night Scythe creates a Necron Warrior',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Necron Warrior', typeLine: 'Token Artifact Creature — Necron Warrior', power: 2,
          toughness: 2, colors: ['B'], keywords: [], oracleText: '',
        } }] }, (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'createTokens', tokenName: 'Necron Warrior', count: 1,
          tokenDefinition: { typeLine: 'Token Artifact Creature — Necron Warrior', colors: ['B'], power: 2,
            toughness: 2, keywords: [], oracleText: '' } }],
      ['artifact Vibranium Mining Mech creates a tapped Vibranium',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, tapped: true, token: {
          name: 'Vibranium', typeLine: 'Token Artifact — Vibranium',
          colors: [], keywords: ['Indestructible'],
          oracleText: '{T}: Add {C}. This mana can\'t be spent to cast a nonartifact spell.',
        } }] }, (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'createTokens', tokenName: 'Vibranium', count: 1, tapped: true,
          tokenDefinition: { typeLine: 'Token Artifact — Vibranium', colors: [],
            keywords: ['Indestructible'],
            oracleText: '{T}: Add {C}. This mana can\'t be spent to cast a nonartifact spell.' } }],
      ['artifact Turtle Blimp creates a Mutant',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Mutant', typeLine: 'Token Creature — Mutant', power: 2, toughness: 2,
          colors: ['R'], keywords: [], oracleText: '',
        } }] }, (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'createTokens', tokenName: 'Mutant', count: 1,
          tokenDefinition: { typeLine: 'Token Creature — Mutant', colors: ['R'], power: 2,
            toughness: 2, keywords: [], oracleText: '' } }],
      ['artifact Marauding Dreadship creates an Incubator',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Incubator', typeLine: 'Token Artifact — Incubator', plusOneCounters: 2,
          colors: [], keywords: [],
          oracleText: '{2}: Transform this artifact. It transforms into a 0/0 Phyrexian artifact creature.',
        } }] }, (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'createTokens', tokenName: 'Incubator', count: 1,
          tokenDefinition: { typeLine: 'Token Artifact — Incubator', plusOneCounters: 2,
            colors: [], keywords: [],
            oracleText: '{2}: Transform this artifact. It transforms into a 0/0 Phyrexian artifact creature.' } }],
      ['artifact Magitek Armor creates a Hero',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Hero', typeLine: 'Token Creature — Hero', power: 1, toughness: 1,
          colors: [], keywords: [], oracleText: '',
        } }] }, (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'createTokens', tokenName: 'Hero', count: 1,
          tokenDefinition: { typeLine: 'Token Creature — Hero', colors: [], power: 1,
            toughness: 1, keywords: [], oracleText: '' } }],
      ['artifact Recon Craft Theta creates an Alien',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Alien', typeLine: 'Token Creature — Alien', power: 0, toughness: 0,
          plusOneCounters: 1, colors: ['U'], keywords: [], oracleText: '',
        } }] }, (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'createTokens', tokenName: 'Alien', count: 1,
          tokenDefinition: { typeLine: 'Token Creature — Alien', power: 0, toughness: 0,
            plusOneCounters: 1, colors: ['U'], keywords: [], oracleText: '' } }],
      ['artifact Parhelion II creates attacking Angels',
        { type: 'effectProgram', bindings: { attackTarget: { seatId: 2 } },
          program: [{ op: 'createTokens', amount: 2, tapped: true,
            attacking: { defender: { binding: 'attackTarget' } },
            token: { name: 'Angel', typeLine: 'Token Creature — Angel', power: 4, toughness: 4,
              colors: ['W'], keywords: ['Flying', 'Vigilance'], oracleText: '' } }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'createTokens', tokenName: 'Angel', count: 2, attacking: true, tapped: true,
          defendingSeatId: 2, tokenDefinition: { typeLine: 'Token Creature — Angel', colors: ['W'],
            power: 4, toughness: 4, keywords: ['Flying', 'Vigilance'], oracleText: '' } }],
      ['artifact Royal Talon Fighter Jet creates Soldiers for its counters',
        { type: 'effectProgram', program: [{ op: 'createTokens',
          amount: { counters: '+1/+1', of: { lookup: 'battlefieldOrSnapshot' } },
          token: { name: 'Soldier', typeLine: 'Token Creature — Soldier', power: 1, toughness: 1,
            colors: ['W'], keywords: [], oracleText: '' } }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility';
          t.seats[0].battlefieldCards[0].plusOneCounters = 3 }, null,
        { type: 'createTokens', tokenName: 'Soldier', count: { kind: 'sourceCounterCount', counterType: '+1/+1' },
          tokenDefinition: { typeLine: 'Token Creature — Soldier', colors: ['W'], power: 1,
            toughness: 1, keywords: [], oracleText: '' } }],
      ['artifact RMS Titanic creates damage-matching Treasures',
        { type: 'effectProgram', count: 3,
          program: [{ op: 'createTokens', amount: { slot: 'count' },
            token: { name: 'Treasure', typeLine: 'Token Artifact — Treasure', colors: [],
              keywords: [], oracleText: '{T}, Sacrifice this token: Add one mana of any color.' } }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'createTokens', tokenName: 'Treasure', count: 3 }],
      ['artifact Cryptcaller Chariot creates a tapped Zombie',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, tapped: true,
          token: { name: 'Zombie', typeLine: 'Token Creature — Zombie', power: 2, toughness: 2,
            colors: ['B'], keywords: [], oracleText: '' } }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'createTokens', tokenName: 'Zombie', count: 1, tapped: true,
          tokenDefinition: { typeLine: 'Token Creature — Zombie', colors: ['B'], power: 2,
            toughness: 2, keywords: [], oracleText: '' } }],
      ['artifact The Belligerent creates an attacking Treasure trigger token',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1,
          token: { name: 'Treasure', typeLine: 'Token Artifact — Treasure', colors: [],
            keywords: [], oracleText: '{T}, Sacrifice this token: Add one mana of any color.' } }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'createTokens', tokenName: 'Treasure', count: 1,
          tokenDefinition: { typeLine: 'Token Artifact — Treasure', colors: [], keywords: [],
            oracleText: '{T}, Sacrifice this token: Add one mana of any color.' } }],
      ["artifact Valor's Flagship creates X enhanced Pilots",
        { type: 'effectProgram', count: 2,
          program: [{ op: 'createTokens', amount: { slot: 'count' },
            token: { name: 'Pilot', typeLine: 'Token Creature — Pilot', power: 1, toughness: 1,
              colors: [], keywords: [], crewPowerBonus: 2,
              oracleText: 'This token saddles Mounts and crews Vehicles as though its power were 2 greater.' } }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'createTokens', tokenName: 'Pilot', count: 2,
          tokenDefinition: { typeLine: 'Token Creature — Pilot', colors: [], power: 1,
            toughness: 1, keywords: [], crewPowerBonus: 2,
            oracleText: 'This token saddles Mounts and crews Vehicles as though its power were 2 greater.' } }],
      ["artifact Prodigy's Prototype creates a crew-bonus Pilot",
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1,
          token: { name: 'Pilot', typeLine: 'Token Creature — Pilot', power: 1, toughness: 1,
            colors: [], keywords: [], crewPowerBonus: 2,
            oracleText: 'This token crews Vehicles as though its power were 2 greater.' } }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'createTokens', tokenName: 'Pilot', count: 1,
          tokenDefinition: { typeLine: 'Token Creature — Pilot', colors: [], power: 1,
            toughness: 1, keywords: [], crewPowerBonus: 2,
            oracleText: 'This token crews Vehicles as though its power were 2 greater.' } }],
      ['artifact Thopter Fabricator creates a Thopter',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1,
          token: { name: 'Thopter', typeLine: 'Token Artifact Creature — Thopter', power: 1,
            toughness: 1, colors: [], keywords: ['Flying'], oracleText: '' } }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'createTokens', tokenName: 'Thopter', count: 1,
          tokenDefinition: { typeLine: 'Token Artifact Creature — Thopter', colors: [], power: 1,
            toughness: 1, keywords: ['Flying'], oracleText: '' } }],
      ["artifact Rangers' Aetherhive creates an Exhaust Thopter",
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1,
          token: { name: 'Thopter', typeLine: 'Token Artifact Creature — Thopter', power: 1,
            toughness: 1, colors: [], keywords: ['Flying'], oracleText: '' } }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'createTokens', tokenName: 'Thopter', count: 1,
          tokenDefinition: { typeLine: 'Token Artifact Creature — Thopter', colors: [], power: 1,
            toughness: 1, keywords: ['Flying'], oracleText: '' } }],
      ['artifact Rolling Hamsphere creates three Hamsters',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 3,
          token: { name: 'Hamster', typeLine: 'Token Creature — Hamster', power: 1, toughness: 1,
            colors: ['R'], keywords: [], oracleText: '' } }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'createTokens', tokenName: 'Hamster', count: 3,
          tokenDefinition: { typeLine: 'Token Creature — Hamster', colors: ['R'], power: 1,
            toughness: 1, keywords: [], oracleText: '' } }],
      ['artifact The Prydwen creates a Human Knight with artifact-entry bonus',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1,
          token: { name: 'Human Knight', typeLine: 'Token Creature — Human Knight', power: 2, toughness: 2,
            colors: ['W'], keywords: [], powerBonusIfArtifactEnteredThisTurn: { power: 2, toughness: 2 },
            oracleText: 'This token gets +2/+2 as long as an artifact entered the battlefield under your control this turn.' } }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility';
          t.turnState.artifactsEnteredThisTurnBySeatId = { 1: 1 } }, null,
        { type: 'createTokens', tokenName: 'Human Knight', count: 1,
          tokenDefinition: { typeLine: 'Token Creature — Human Knight', colors: ['W'], power: 2,
            toughness: 2, keywords: [], powerBonusIfArtifactEnteredThisTurn: { power: 2, toughness: 2 },
            oracleText: 'This token gets +2/+2 as long as an artifact entered the battlefield under your control this turn.' } }],
      ['artifact Shorikai creates a crew-bonus Pilot',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1,
          token: { name: 'Pilot', typeLine: 'Token Creature — Pilot', power: 1, toughness: 1,
            colors: [], keywords: [], crewPowerBonus: 2,
            oracleText: 'This token crews Vehicles as though its power were 2 greater.' } }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'activatedAbility' }, null,
        { type: 'createTokens', tokenName: 'Pilot', count: 1,
          tokenDefinition: { typeLine: 'Token Creature — Pilot', colors: [], power: 1,
            toughness: 1, keywords: [], crewPowerBonus: 2,
            oracleText: 'This token crews Vehicles as though its power were 2 greater.' } }],
      ['artifact Fire Nation Warship creates a Clue when it dies',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1,
          token: { name: 'Clue', typeLine: 'Token Artifact — Clue', colors: [], keywords: [],
            oracleText: '{2}, Sacrifice this artifact: Draw a card.' } }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'createTokens', tokenName: 'Clue', count: 1,
          tokenDefinition: { typeLine: 'Token Artifact — Clue', colors: [], keywords: [],
            oracleText: '{2}, Sacrifice this artifact: Draw a card.' } }],
      ['artifact Mechtitan Core creates a linked Mechtitan',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, linkExiledSource: true,
          token: { name: 'Mechtitan', typeLine: 'Token Legendary Artifact Creature — Construct',
            power: 10, toughness: 10, colors: ['W', 'U', 'B', 'R', 'G'],
            keywords: ['Flying', 'Vigilance', 'Trample', 'Lifelink', 'Haste'], oracleText: '' } }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'activatedAbility';
          t.seats[0].exileCards.push({ id: 'source', name: 'Mechtitan Core', ownerSeatId: 1 }) }, null,
        { type: 'createTokens', tokenName: 'Mechtitan', count: 1,
          tokenDefinition: { typeLine: 'Token Legendary Artifact Creature — Construct', power: 10,
            toughness: 10, colors: ['W', 'U', 'B', 'R', 'G'],
            keywords: ['Flying', 'Vigilance', 'Trample', 'Lifelink', 'Haste'], oracleText: '' },
          linkExiledSourceToCreatedToken: true }],
      ["artifact Tinker's Tote creates two Gnomes on entry",
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 2, token: {
          name: 'Gnome', typeLine: 'Token Artifact Creature — Gnome', power: 1, toughness: 1,
          colors: [], keywords: [], oracleText: '',
        } }] }, (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'createTokens', tokenName: 'Gnome', count: 2,
          tokenDefinition: { typeLine: 'Token Artifact Creature — Gnome', colors: [], power: 1,
            toughness: 1, keywords: [], oracleText: '' } }],
      ['artifact Titan Forge adds a charge counter',
        { type: 'effectProgram', program: [{ op: 'addCounters', objects: { source: true },
          counterType: 'charge', amount: 1 }] }, null, null,
        { type: 'addCounter', targetCardId: 'sourceCard', counterType: 'charge', amount: 1 }],
      ['artifact Titan Forge creates a 9/9 Golem',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Golem', typeLine: 'Token Artifact Creature — Golem', power: 9, toughness: 9,
          colors: [], keywords: [], oracleText: '',
        } }] }, null, null,
        { type: 'createTokens', tokenName: 'Golem', count: 1,
          tokenDefinition: { typeLine: 'Token Artifact Creature — Golem', colors: [], power: 9,
            toughness: 9, keywords: [], oracleText: '' } }],
      ['artifact Trigon of Infestation adds a charge counter',
        { type: 'effectProgram', program: [{ op: 'addCounters', objects: { source: true },
          counterType: 'charge', amount: 1 }] }, null, null,
        { type: 'addCounter', targetCardId: 'sourceCard', counterType: 'charge', amount: 1 }],
      ['artifact Trigon of Infestation creates an infect Insect',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Phyrexian Insect', typeLine: 'Token Creature — Phyrexian Insect', power: 1, toughness: 1,
          colors: ['G'], keywords: ['Infect'], oracleText: '',
        } }] }, null, null,
        { type: 'createTokens', tokenName: 'Phyrexian Insect', count: 1,
          tokenDefinition: { typeLine: 'Token Creature — Phyrexian Insect', colors: ['G'], power: 1,
            toughness: 1, keywords: ['Infect'], oracleText: '' } }],
      ['artifact Summoning Station creates a Pincher',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Pincher', typeLine: 'Token Creature — Pincher', power: 2, toughness: 2,
          colors: [], keywords: [], oracleText: '',
        } }] }, null, null,
        { type: 'createTokens', tokenName: 'Pincher', count: 1,
          tokenDefinition: { typeLine: 'Token Creature — Pincher', colors: [], power: 2,
            toughness: 2, keywords: [], oracleText: '' } }],
      ['artifact Summoning Station untaps itself',
        { type: 'effectProgram', program: [{ do: 'may', chooser: 'you',
          prompt: 'You may untap Summoning Station.', yesLabel: 'Untap it', noLabel: 'Decline',
          then: [{ op: 'untap', objects: { source: true } }] }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, 'yes',
        { type: 'untapSourcePermanent' }],
      ['artifact Wand of the Elements sacrifices an Island for a flying Elemental',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Elemental', typeLine: 'Token Creature — Elemental', power: 2, toughness: 2,
          colors: ['U'], keywords: ['Flying'], oracleText: '',
        } }] }, ({ seats }) => { seats[0].battlefieldCards.push(card('island', 'Island', 'Basic Land — Island')) }, null,
        { type: 'createTokens', tokenName: 'Elemental', count: 1,
          tokenDefinition: { typeLine: 'Token Creature — Elemental', colors: ['U'], power: 2,
            toughness: 2, keywords: ['Flying'], oracleText: '' } }],
      ['artifact Wand of the Elements sacrifices a Mountain for an Elemental',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Elemental', typeLine: 'Token Creature — Elemental', power: 3, toughness: 3,
          colors: ['R'], keywords: [], oracleText: '',
        } }] }, ({ seats }) => { seats[0].battlefieldCards.push(card('mountain', 'Mountain', 'Basic Land — Mountain')) }, null,
        { type: 'createTokens', tokenName: 'Elemental', count: 1,
          tokenDefinition: { typeLine: 'Token Creature — Elemental', colors: ['R'], power: 3,
            toughness: 3, keywords: [], oracleText: '' } }],
      ['artifact Throne of Empires creates five Soldiers with the Empires set',
        { type: 'effectProgram', program: [{ do: 'if', condition: { all: [
          { exists: { controller: 'you', types: ['Artifact'], name: 'Crown of Empires' } },
          { exists: { controller: 'you', types: ['Artifact'], name: 'Scepter of Empires' } },
        ] }, then: [{ op: 'createTokens', amount: 5, token: { name: 'Soldier',
          typeLine: 'Token Creature — Soldier', power: 1, toughness: 1, colors: ['W'],
          keywords: [], oracleText: '' } }], else: [{ op: 'createTokens', amount: 1, token: { name: 'Soldier',
          typeLine: 'Token Creature — Soldier', power: 1, toughness: 1, colors: ['W'],
          keywords: [], oracleText: '' } }] }] },
        ({ seats }) => { seats[0].battlefieldCards.push(card('crown', 'Crown of Empires', 'Artifact'),
          card('scepter', 'Scepter of Empires', 'Artifact')) }, null,
        { type: 'createTokens', tokenName: 'Soldier', count: 5,
          tokenDefinition: { typeLine: 'Token Creature — Soldier', colors: ['W'], power: 1,
            toughness: 1, keywords: [], oracleText: '' } }],
      ['artifact Throne of Empires creates one Soldier without the Empires set',
        { type: 'effectProgram', program: [{ do: 'if', condition: { all: [
          { exists: { controller: 'you', types: ['Artifact'], name: 'Crown of Empires' } },
          { exists: { controller: 'you', types: ['Artifact'], name: 'Scepter of Empires' } },
        ] }, then: [{ op: 'createTokens', amount: 5, token: { name: 'Soldier',
          typeLine: 'Token Creature — Soldier', power: 1, toughness: 1, colors: ['W'],
          keywords: [], oracleText: '' } }], else: [{ op: 'createTokens', amount: 1, token: { name: 'Soldier',
          typeLine: 'Token Creature — Soldier', power: 1, toughness: 1, colors: ['W'],
          keywords: [], oracleText: '' } }] }] }, null, null,
        { type: 'createTokens', tokenName: 'Soldier', count: 1,
          tokenDefinition: { typeLine: 'Token Creature — Soldier', colors: ['W'], power: 1,
            toughness: 1, keywords: [], oracleText: '' } }],
      ['artifact Staff of the Storyteller draws for a story counter',
        { type: 'effectProgram', program: [{ op: 'draw', players: 'you', amount: 1 }] }, null, null,
        { type: 'drawCards', seatId: 1, count: 1 }],
      ['artifact Staff of the Storyteller creates a Spirit on entry',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Spirit', typeLine: 'Token Creature — Spirit', power: 1, toughness: 1,
          colors: ['W'], keywords: ['Flying'], oracleText: '',
        } }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'createTokens', tokenName: 'Spirit', count: 1,
          tokenDefinition: { typeLine: 'Token Creature — Spirit', colors: ['W'], power: 1,
            toughness: 1, keywords: ['Flying'], oracleText: '' } }],
      ['artifact The Book of Exalted Deeds creates a flying Angel',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Angel', typeLine: 'Token Creature — Angel', power: 3, toughness: 3,
          colors: ['W'], keywords: ['Flying'], oracleText: '',
        } }] }, null, null,
        { type: 'createTokens', tokenName: 'Angel', count: 1,
          tokenDefinition: { typeLine: 'Token Creature — Angel', colors: ['W'], power: 3,
            toughness: 3, keywords: ['Flying'], oracleText: '' } }],
      ['artifact The Book of Vile Darkness creates a Zombie',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Zombie', typeLine: 'Token Creature — Zombie', power: 2, toughness: 2,
          colors: ['B'], keywords: [], oracleText: '',
        } }] }, null, null,
        { type: 'createTokens', tokenName: 'Zombie', count: 1,
          tokenDefinition: { typeLine: 'Token Creature — Zombie', colors: ['B'], power: 2,
            toughness: 2, keywords: [], oracleText: '' } }],
      ['artifact Wedgelight Rammer creates a Robot on entry',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Robot', typeLine: 'Token Artifact Creature — Robot', power: 2, toughness: 2,
          colors: [], keywords: [], oracleText: '',
        } }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'createTokens', tokenName: 'Robot', count: 1,
          tokenDefinition: { typeLine: 'Token Artifact Creature — Robot', colors: [], power: 2,
            toughness: 2, keywords: [], oracleText: '' } }],
      ['artifact Thopter Shop creates a flying Thopter',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Thopter', typeLine: 'Token Artifact Creature — Thopter', power: 1, toughness: 1,
          colors: [], keywords: ['Flying'], oracleText: '',
        } }] },
        (t) => { t.stack.sourceCardId = 'source' }, null,
        { type: 'createTokens', tokenName: 'Thopter', count: 1,
          tokenDefinition: { typeLine: 'Token Artifact Creature — Thopter', colors: [], power: 1,
            toughness: 1, keywords: ['Flying'], oracleText: '' } }],
      ['artifact Simulacrum Synthesizer creates a scaling Construct',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Construct', typeLine: 'Token Artifact Creature — Construct', power: 0, toughness: 0,
          colors: [], keywords: [], oracleText: 'This token gets +1/+1 for each artifact you control.',
        } }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'createTokens', tokenName: 'Construct', count: 1,
          tokenDefinition: { typeLine: 'Token Artifact Creature — Construct', colors: [], power: 0,
            toughness: 0, keywords: [], oracleText: 'This token gets +1/+1 for each artifact you control.' } }],
      ['artifact Thunderhawk Gunship creates two vigilant Astartes Warriors',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 2, token: {
          name: 'Astartes Warrior', typeLine: 'Token Creature — Astartes Warrior', power: 2,
          toughness: 2, colors: ['W'], keywords: ['Vigilance'], oracleText: '',
        } }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'createTokens', tokenName: 'Astartes Warrior', count: 2,
          tokenDefinition: { typeLine: 'Token Creature — Astartes Warrior', colors: ['W'], power: 2,
            toughness: 2, keywords: ['Vigilance'], oracleText: '' } }],
      ['artifact Blood Fountain creates Blood on entry',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Blood', typeLine: 'Token Artifact — Blood', colors: [], keywords: [],
          oracleText: '{1}, {T}, Discard a card, Sacrifice this token: Draw a card.',
        } }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'createTokens', tokenName: 'Blood', count: 1,
          tokenDefinition: { typeLine: 'Token Artifact — Blood', colors: [], keywords: [],
            oracleText: '{1}, {T}, Discard a card, Sacrifice this token: Draw a card.' } }],
      ['artifact Metrognome creates four Gnomes on discard',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 4, token: {
          name: 'Gnome', typeLine: 'Token Artifact Creature — Gnome', colors: [], power: 1,
          toughness: 1, keywords: [], oracleText: '',
        } }] }, null, null,
        { type: 'createTokens', tokenName: 'Gnome', count: 4,
          tokenDefinition: { typeLine: 'Token Artifact Creature — Gnome', colors: [], power: 1,
            toughness: 1, keywords: [], oracleText: '' } }],
      ['artifact Snake Basket creates X Snakes',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: { stackX: { max: 1000000 } },
          token: { name: 'Snake', typeLine: 'Token Creature — Snake', power: 1, toughness: 1,
            colors: ['G'], keywords: [], oracleText: '' } }] },
        (t) => { t.stack.xValue = 3 }, null,
        { type: 'createTokens', tokenName: 'Snake', count: 'eventXValue',
          tokenDefinition: { typeLine: 'Token Creature — Snake', colors: ['G'], power: 1,
            toughness: 1, keywords: [], oracleText: '' } }],
      ["artifact Cogworker's Puzzleknot creates a Servo on entry",
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Servo', typeLine: 'Token Artifact Creature — Servo', power: 1, toughness: 1,
          colors: [], keywords: [], oracleText: '' } }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'createTokens', tokenName: 'Servo', count: 1,
          tokenDefinition: { typeLine: 'Token Artifact Creature — Servo', colors: [], power: 1,
            toughness: 1, keywords: [], oracleText: '' } }],
      ["artifact Cogworker's Puzzleknot sacrifices for a Servo",
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Servo', typeLine: 'Token Artifact Creature — Servo', power: 1, toughness: 1,
          colors: [], keywords: [], oracleText: '' } }] },
        (t) => { t.stack.sourceCardId = 'source' }, null,
        { type: 'createTokens', tokenName: 'Servo', count: 1,
          tokenDefinition: { typeLine: 'Token Artifact Creature — Servo', colors: [], power: 1,
            toughness: 1, keywords: [], oracleText: '' } }],
      ['artifact Desecrated Tomb creates a flying Bat',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Bat', typeLine: 'Token Creature — Bat', power: 1, toughness: 1,
          colors: ['B'], keywords: ['Flying'], oracleText: '' } }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'createTokens', tokenName: 'Bat', count: 1,
          tokenDefinition: { typeLine: 'Token Creature — Bat', colors: ['B'], power: 1,
            toughness: 1, keywords: ['Flying'], oracleText: '' } }],
      ["artifact Grim Reaper's Scythe creates a Zombie",
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Zombie', typeLine: 'Token Creature — Zombie', power: 2, toughness: 2,
          colors: ['B'], keywords: [], oracleText: '' } }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'createTokens', tokenName: 'Zombie', count: 1,
          tokenDefinition: { typeLine: 'Token Creature — Zombie', colors: ['B'], power: 2,
            toughness: 2, keywords: [], oracleText: '' } }],
      ["artifact Grim Reaper's Scythe returns a creature with finality",
        { type: 'effectProgram', targetCardId: 'dead', targets: [{ cardId: 'dead', requireCreature: true }],
          program: [{ op: 'returnCreatureFromGraveyard', card: 'dead', finality: true }] },
        (t) => { t.stack.targets = [{ cardId: 'dead' }];
          t.seats[0].graveyardCards.push(card('dead', 'Dead Bear', 'Creature — Bear', { power: 2, toughness: 2 })) },
        null,
        { type: 'returnCreatureCardFromGraveyard', targetCardId: 'dead', finality: true }],
      ['artifact Chocobo Racetrack creates its landfall Bird',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Bird', typeLine: 'Token Creature — Bird', power: 2, toughness: 2,
          colors: ['G'], keywords: [],
          oracleText: 'Whenever a land you control enters, this token gets +1/+0 until end of turn.' } }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'createTokens', tokenName: 'Bird', count: 1,
          tokenDefinition: { typeLine: 'Token Creature — Bird', colors: ['G'], power: 2,
            toughness: 2, keywords: [],
            oracleText: 'Whenever a land you control enters, this token gets +1/+0 until end of turn.' } }],
      ['artifact Automated Assembly Line gains energy from combat damage',
        { type: 'effectProgram', program: [{ op: 'addEnergy', players: 'you', amount: 1 }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'addEnergyCounters', seatId: 'controller', amount: 1 }],
      ['artifact Stone Idol Generator gains energy when a creature attacks',
        { type: 'effectProgram', program: [{ op: 'addEnergy', players: 'you', amount: 1 }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'addEnergyCounters', seatId: 'controller', amount: 1 }],
      ['artifact Shrine of Loyal Legions gains a charge counter on upkeep',
        { type: 'effectProgram', program: [{ op: 'addCounters', objects: { source: true },
          counterType: 'charge', amount: 1 }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'addCounter', targetCardId: 'sourceCard', counterType: 'charge', amount: 1 }],
      ['artifact Shrine of Loyal Legions gains a charge counter from a white spell',
        { type: 'effectProgram', program: [{ op: 'addCounters', objects: { source: true },
          counterType: 'charge', amount: 1 }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility' }, null,
        { type: 'addCounter', targetCardId: 'sourceCard', counterType: 'charge', amount: 1 }],
      ['artifact Churning Reservoir adds an oil counter to its target',
        { type: 'effectProgram', targetCardId: 'bear', targets: [{ cardId: 'bear', requirePermanent: true,
          requireController: true, requireNonToken: true, excludeSourceCard: true, requireArtifactOrCreature: true }],
          program: [{ op: 'addCounters', objects: { card: { slot: 'targetCardId' } },
          counterType: 'oil', amount: 1 }] },
        (t) => { t.stack.sourceCardId = 'source'; t.stack.kind = 'triggeredAbility';
          t.seats[0].battlefieldCards.push(card('bear', 'Artifact', 'Artifact')) }, null,
        { type: 'addCounter', targetCardId: 'bear', counterType: 'oil', amount: 1 }],
      ['artifact Hornet Cannon creates a hasty flying Hornet until next end step',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Hornet', typeLine: 'Token Artifact Creature — Insect', power: 1, toughness: 1,
          colors: [], keywords: ['Flying', 'Haste'], oracleText: '',
        }, hasteUntilEndOfTurn: true, destroyAtNextEndStep: true }] }, null, null,
        { type: 'createTokens', tokenName: 'Hornet', count: 1, sacrificeAtNextEndStep: true,
          grantHasteUntilEndOfTurn: true,
          tokenDefinition: { typeLine: 'Token Artifact Creature — Insect', colors: [], power: 1,
            toughness: 1, keywords: ['Flying', 'Haste'], oracleText: '' } }],
      ['artifact Nuisance Engine creates a Pest token',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Pest', typeLine: 'Token Artifact Creature — Pest', power: 0, toughness: 1,
          colors: [], keywords: [], oracleText: '',
        } }] }, null, null,
        { type: 'createTokens', tokenName: 'Pest', count: 1,
          tokenDefinition: { typeLine: 'Token Artifact Creature — Pest', colors: [], power: 0,
            toughness: 1, keywords: [], oracleText: '' } }],
      ['artifact Myr Matrix creates a Myr token',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Myr', typeLine: 'Token Artifact Creature — Myr', power: 1, toughness: 1,
          colors: [], keywords: [], oracleText: '',
        } }] }, null, null,
        { type: 'createTokens', tokenName: 'Myr', count: 1,
          tokenDefinition: { typeLine: 'Token Artifact Creature — Myr', colors: [], power: 1,
            toughness: 1, keywords: [], oracleText: '' } }],
      ['artifact Origin Spellbomb creates a Myr token',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Myr', typeLine: 'Token Artifact Creature — Myr', power: 1, toughness: 1,
          colors: [], keywords: [], oracleText: '',
        } }] }, null, null,
        { type: 'createTokens', tokenName: 'Myr', count: 1,
          tokenDefinition: { typeLine: 'Token Artifact Creature — Myr', colors: [], power: 1,
            toughness: 1, keywords: [], oracleText: '' } }],
      ['artifact Metrognome creates a Gnome token',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Gnome', typeLine: 'Token Artifact Creature — Gnome', power: 1, toughness: 1,
          colors: [], keywords: [], oracleText: '',
        } }] }, null, null,
        { type: 'createTokens', tokenName: 'Gnome', count: 1,
          tokenDefinition: { typeLine: 'Token Artifact Creature — Gnome', colors: [], power: 1,
            toughness: 1, keywords: [], oracleText: '' } }],
      ['artifact Maskwood Nexus creates a Shapeshifter token',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Shapeshifter', typeLine: 'Token Creature — Shapeshifter', power: 2,
          toughness: 2, colors: ['U'], keywords: ['Changeling'], oracleText: '',
        } }] }, null, null,
        { type: 'createTokens', tokenName: 'Shapeshifter', count: 1,
          tokenDefinition: { typeLine: 'Token Creature — Shapeshifter', colors: ['U'], power: 2,
            toughness: 2, keywords: ['Changeling'], oracleText: '' } }],
      ['artifact Orochi Hatchery creates tokens equal to its charge counters',
        { type: 'effectProgram', program: [{ op: 'createTokens',
          amount: { counters: 'charge', of: { lookup: 'battlefieldOrSnapshot' } }, token: {
            name: 'Snake', typeLine: 'Token Creature — Snake', power: 1, toughness: 1,
            colors: ['G'], keywords: [], oracleText: '',
          } }] }, null, null,
        { type: 'createTokens', tokenName: 'Snake', count: { kind: 'sourceCounterCount', counterType: 'charge' },
          tokenDefinition: { typeLine: 'Token Creature — Snake', colors: ['G'], power: 1,
            toughness: 1, keywords: [], oracleText: '' } }],
      ['artifact Legion Extruder creates a Golem',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Golem', typeLine: 'Token Artifact Creature — Golem', power: 3,
          toughness: 3, colors: [], keywords: [], oracleText: '',
        } }] }, null, null,
        { type: 'createTokens', tokenName: 'Golem', count: 1,
          tokenDefinition: { typeLine: 'Token Artifact Creature — Golem', colors: [], power: 3,
            toughness: 3, keywords: [], oracleText: '' } }],
      ['artifact Phyrexian Ironworks creates a Phyrexian Golem',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Phyrexian Golem', typeLine: 'Token Artifact Creature — Phyrexian Golem',
          power: 3, toughness: 3, colors: [], keywords: [], oracleText: '',
        } }] }, null, null,
        { type: 'createTokens', tokenName: 'Phyrexian Golem', count: 1,
          tokenDefinition: { typeLine: 'Token Artifact Creature — Phyrexian Golem', colors: [],
            power: 3, toughness: 3, keywords: [], oracleText: '' } }],
      ['artifact Churning Reservoir creates a Phyrexian Goblin',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Phyrexian Goblin', typeLine: 'Token Creature — Phyrexian Goblin',
          power: 1, toughness: 1, colors: ['R'], keywords: [], oracleText: '',
        } }] }, null, null,
        { type: 'createTokens', tokenName: 'Phyrexian Goblin', count: 1,
          tokenDefinition: { typeLine: 'Token Creature — Phyrexian Goblin', colors: ['R'],
            power: 1, toughness: 1, keywords: [], oracleText: '' } }],
      ['artifact Myr Turbine creates a Myr token',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Myr', typeLine: 'Token Artifact Creature — Myr', power: 1, toughness: 1,
          colors: [], keywords: [], oracleText: '',
        } }] }, null, null,
        { type: 'createTokens', tokenName: 'Myr', count: 1,
          tokenDefinition: { typeLine: 'Token Artifact Creature — Myr', colors: [], power: 1,
            toughness: 1, keywords: [], oracleText: '' } }],
      ['artifact Retrofitter Foundry creates a Servo',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Servo', typeLine: 'Token Artifact Creature — Servo', power: 1, toughness: 1,
          colors: [], keywords: [], oracleText: '',
        } }] }, null, null,
        { type: 'createTokens', tokenName: 'Servo', count: 1,
          tokenDefinition: { typeLine: 'Token Artifact Creature — Servo', colors: [], power: 1,
            toughness: 1, keywords: [], oracleText: '' } }],
      ['artifact Retrofitter Foundry creates a flying Thopter',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Thopter', typeLine: 'Token Artifact Creature — Thopter', power: 1,
          toughness: 1, colors: [], keywords: ['Flying'], oracleText: '',
        } }] }, null, null,
        { type: 'createTokens', tokenName: 'Thopter', count: 1,
          tokenDefinition: { typeLine: 'Token Artifact Creature — Thopter', colors: [], power: 1,
            toughness: 1, keywords: ['Flying'], oracleText: '' } }],
      ['artifact Retrofitter Foundry creates a Construct',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Construct', typeLine: 'Token Artifact Creature — Construct', power: 4,
          toughness: 4, colors: [], keywords: [], oracleText: '',
        } }] }, null, null,
        { type: 'createTokens', tokenName: 'Construct', count: 1,
          tokenDefinition: { typeLine: 'Token Artifact Creature — Construct', colors: [], power: 4,
            toughness: 4, keywords: [], oracleText: '' } }],
      ['artifact Myr Turbine searches for a Myr creature',
        [{"seatId":1,"searchKind":"subtype","searchValue":"Myr","searchLabel":"Myr creature","keyword":"Myr Turbine","destination":"battlefield","reveal":true,"type":"effectProgram","clause":"searchLibraryForCard","program":[{"op":"searchLibrary","fromInstruction":true}]},{"type":"shuffleLibrary","seatId":1}], (t) => {
          t.seats[0].mainDeck.push(card('myr-search-target', 'Myr Scout', 'Creature — Myr'))
        }],
      ['artifact Essence Anchor creates a Zombie Druid',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Zombie Druid', typeLine: 'Token Creature — Zombie Druid', power: 2,
          toughness: 2, colors: ['B'], keywords: [], oracleText: '',
        } }] }, null, null,
        { type: 'createTokens', tokenName: 'Zombie Druid', count: 1,
          tokenDefinition: { typeLine: 'Token Creature — Zombie Druid', colors: ['B'],
            power: 2, toughness: 2, keywords: [], oracleText: '' } }],
      ['artifact Idol of Oblivion draws after a token is created',
        { type: 'effectProgram', program: [{ op: 'draw', players: 'you', amount: 1 }] }, null, null,
        { type: 'drawCards', seatId: 1, count: 1 }],
      ['artifact Idol of Oblivion creates an Eldrazi token',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Eldrazi', typeLine: 'Token Creature — Eldrazi', power: 10, toughness: 10,
          colors: [], keywords: [], oracleText: '',
        } }] }, null, null,
        { type: 'createTokens', tokenName: 'Eldrazi', count: 1,
          tokenDefinition: { typeLine: 'Token Creature — Eldrazi', colors: [], power: 10,
            toughness: 10, keywords: [], oracleText: '' } }],
      ['artifact Jeskai Monument creates two Bird tokens',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 2, token: {
          name: 'Bird', typeLine: 'Token Creature — Bird', power: 1, toughness: 1,
          colors: ['W'], keywords: ['Flying'], oracleText: '',
        } }] }, null, null,
        { type: 'createTokens', tokenName: 'Bird', count: 2,
          tokenDefinition: { typeLine: 'Token Creature — Bird', colors: ['W'], power: 1,
            toughness: 1, keywords: ['Flying'], oracleText: '' } }],
      ['artifact Mardu Monument creates temporary Menace and Haste Warriors',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 3, token: {
          name: 'Warrior', typeLine: 'Token Creature — Warrior', power: 1, toughness: 1,
          colors: ['R'], keywords: [], oracleText: '',
        }, temporaryKeywords: ['Menace', 'Haste'] }] }, null, null,
        { type: 'createTokens', tokenName: 'Warrior', count: 3,
          temporaryKeywords: ['Menace', 'Haste'],
          tokenDefinition: { typeLine: 'Token Creature — Warrior', colors: ['R'], power: 1,
            toughness: 1, keywords: [], oracleText: '' } }],
      ['artifact Sultai Monument creates Zombie Druid tokens',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 2, token: {
          name: 'Zombie Druid', typeLine: 'Token Creature — Zombie Druid', power: 2, toughness: 2,
          colors: ['B'], keywords: [], oracleText: '',
        } }] }, null, null,
        { type: 'createTokens', tokenName: 'Zombie Druid', count: 2,
          tokenDefinition: { typeLine: 'Token Creature — Zombie Druid', colors: ['B'], power: 2,
            toughness: 2, keywords: [], oracleText: '' } }],
      ['artifact Temur Monument creates an Elephant token',
        { type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: {
          name: 'Elephant', typeLine: 'Token Creature — Elephant', power: 5, toughness: 5,
          colors: ['G'], keywords: [], oracleText: '',
        } }] }, null, null,
        { type: 'createTokens', tokenName: 'Elephant', count: 1,
          tokenDefinition: { typeLine: 'Token Creature — Elephant', colors: ['G'], power: 5,
            toughness: 5, keywords: [], oracleText: '' } }],
      ['createTokensOnNextAttack', {"type":"effectProgram","program":[{"do":"delayedTrigger","label":"Source attack trigger","when":{"events":["attackers-declared"],"seat":"you"},"repeat":"thisTurn","eventBindings":{"attackTarget":"eventAttackTarget"},"keepTokens":true,"program":[{"op":"createTokens","token":{"name":"Warrior","typeLine":"Token Creature — Warrior","power":1,"toughness":1,"colors":["R"],"keywords":[]},"amount":2,"tapped":true,"attacking":{"defender":{"binding":"attackTarget"}},"sacrificeAtNextEndStep":true}]}]}, (t) => {
        t.stack.cardSnapshot.tokens = [{ name: 'Warrior', type_line: 'Token Creature — Warrior', power: '1', toughness: '1',
          scryfall_uri: 'local:warrior', colors: ['R'], keywords: [] }]
      }, null, { type: 'createTokensOnNextAttack', tokenName: 'Warrior', count: 2, tapped: true,
        sacrificeAtNextEndStep: true }],
      ['createTokensOnNextAttack no token', {"type":"effectProgram","program":[{"do":"delayedTrigger","label":"Source attack trigger","when":{"events":["attackers-declared"],"seat":"you"},"repeat":"thisTurn","eventBindings":{"attackTarget":"eventAttackTarget"},"keepTokens":true,"program":[{"op":"createTokens","token":{"name":"Warrior","typeLine":"Token Creature — Warrior","power":1,"toughness":1,"colors":["R"],"keywords":[]},"amount":2,"tapped":true,"attacking":{"defender":{"binding":"attackTarget"}},"sacrificeAtNextEndStep":true}]}]}, null, null, { type: 'createTokensOnNextAttack', tokenName: 'Warrior', count: 2, tapped: true,
        sacrificeAtNextEndStep: true }],
      tokens('three soldiers', {"tokenName":"Soldier","count":3,"tokenDefinition":{"typeLine":"Token Creature — Soldier","power":"1","toughness":"1","colors":["W"],"keywords":[],"oracleText":""},"type":"effectProgram","clause":"createTokens","program":[{"op":"createTokens","fromInstruction":true,"amount":{"slot":"count"}}]}),
      tokens('for opponent', {"tokenName":"Soldier","count":1,"tokenDefinition":{"typeLine":"Token Creature — Soldier","power":"1","toughness":"1","colors":["W"],"keywords":[],"oracleText":""},"targetSeatId":2,"type":"effectProgram","clause":"createTokens","targeted":false,"program":[{"op":"createTokens","fromInstruction":true,"amount":{"slot":"count"}}]}),
      tokens('eliminated target', {"tokenName":"Soldier","count":1,"tokenDefinition":{"typeLine":"Token Creature — Soldier","power":"1","toughness":"1","colors":["W"],"keywords":[],"oracleText":""},"targetSeatId":2,"type":"effectProgram","clause":"createTokens","targeted":false,"program":[{"op":"createTokens","fromInstruction":true,"amount":{"slot":"count"}}]}, (t) => { t.seats[1].isEliminated = true }),
      tokens('tapped and attacking', {"tokenName":"Soldier","count":1,"tokenDefinition":{"typeLine":"Token Creature — Soldier","power":"1","toughness":"1","colors":["W"],"keywords":[],"oracleText":""},"tapped":true,"attacking":true,"defendingSeatId":2,"type":"effectProgram","clause":"createTokens","program":[{"op":"createTokens","fromInstruction":true,"amount":{"slot":"count"}}]}),
      tokens('sacrifice at end step', {"tokenName":"Soldier","count":1,"tokenDefinition":{"typeLine":"Token Creature — Soldier","power":"1","toughness":"1","colors":["W"],"keywords":[],"oracleText":""},"sacrificeAtNextEndStep":true,"grantHasteUntilEndOfTurn":true,"type":"effectProgram","clause":"createTokens","program":[{"op":"createTokens","fromInstruction":true,"amount":{"slot":"count"}}]}),
      tokens('treasure default', {"tokenName":"Treasure","count":1,"type":"effectProgram","clause":"createTokens","program":[{"op":"createTokens","fromInstruction":true,"amount":{"slot":"count"}}]}),
      tokens('catalog token', {"tokenName":"Spirit","count":1,"type":"effectProgram","clause":"createTokens","program":[{"op":"createTokens","fromInstruction":true,"amount":{"slot":"count"}}]}, (t) => {
        t.stack.cardSnapshot.tokens = [{ name: 'Spirit', type_line: 'Token Creature — Spirit', power: '1', toughness: '1', scryfall_uri: 'local:spirit', colors: ['W'], keywords: ['Flying'] }]
      }),
      tokens('missing catalog token', {"tokenName":"Ghost","count":1,"type":"effectProgram","clause":"createTokens","program":[{"op":"createTokens","fromInstruction":true,"amount":{"slot":"count"}}]}),
      tokens('count per opponent', {"tokenName":"Soldier","count":1,"tokenDefinition":{"typeLine":"Token Creature — Soldier","power":"1","toughness":"1","colors":["W"],"keywords":[],"oracleText":""},"countPerOpponent":true,"type":"effectProgram","clause":"createTokens","program":[{"op":"createTokens","fromInstruction":true,"amount":{"slot":"count"},"multiplier":{"countPlayers":{"set":"opponents","seatedOnly":true}}}]}),
      tokens('count per artifact of target seat', {"tokenName":"Soldier","count":1,"tokenDefinition":{"typeLine":"Token Creature — Soldier","power":"1","toughness":"1","colors":["W"],"keywords":[],"oracleText":""},"countPerArtifactOfTargetSeat":true,"targetSeatId":1,"type":"effectProgram","clause":"createTokens","targeted":false,"program":[{"op":"createTokens","fromInstruction":true,"amount":{"slot":"count"},"multiplier":{"if":{"playerExists":{"seat":1}},"then":{"count":{"controller":{"seat":1},"types":["Artifact"]}},"else":0}}]}),
      tokens('count per crewed creature', {"tokenName":"Soldier","count":1,"tokenDefinition":{"typeLine":"Token Creature — Soldier","power":"1","toughness":"1","colors":["W"],"keywords":[],"oracleText":""},"countPerCreatureThatCrewedSourceThisTurn":true,"sourceCardId":"source","type":"effectProgram","clause":"createTokens","program":[{"op":"createTokens","fromInstruction":true,"amount":{"slot":"count"},"multiplier":{"crewedBy":"source"}}]}, (t) => {
        t.seats[0].battlefieldCards[0].crewedByCardIdsThisTurn = ['bear', 'golem']
      }),
      tokens('count kind creatures', {"tokenName":"Soldier","count":{"kind":"controlledCreatureCount"},"tokenDefinition":{"typeLine":"Token Creature — Soldier","power":"1","toughness":"1","colors":["W"],"keywords":[],"oracleText":""},"type":"effectProgram","clause":"createTokens","program":[{"op":"createTokens","fromInstruction":true,"amount":{"count":{"controller":"you","types":["Creature"]}}}]}),
      tokens('count X', {"tokenName":"Soldier","count":"eventXValue","tokenDefinition":{"typeLine":"Token Creature — Soldier","power":"1","toughness":"1","colors":["W"],"keywords":[],"oracleText":""},"type":"effectProgram","clause":"createTokens","program":[{"op":"createTokens","fromInstruction":true,"amount":{"stackX":{"max":999}}}]}, (t) => { t.stack.xValue = 2 }),
      tokens('invalid count', {"tokenName":"Soldier","count":1000,"tokenDefinition":{"typeLine":"Token Creature — Soldier","power":"1","toughness":"1","colors":["W"],"keywords":[],"oracleText":""},"type":"effectProgram","clause":"createTokens","program":[{"op":"createTokens","fromInstruction":true,"amount":{"slot":"count"}}]}),
      tokens('condition met', {"tokenName":"Soldier","count":1,"tokenDefinition":{"typeLine":"Token Creature — Soldier","power":"1","toughness":"1","colors":["W"],"keywords":[],"oracleText":""},"condition":{"type":"controlledPermanentTypeCountAtLeast","permanentType":"artifact","minimum":2},"type":"effectProgram","clause":"createTokens","program":[{"do":"if","condition":{"all":[{"playerExists":"you"},{"compare":{"count":{"controller":"you","types":["artifact"]}},"is":"gte","to":2}]},"then":[{"op":"createTokens","fromInstruction":true,"amount":{"slot":"count"}}]}]}),
      tokens('condition unmet', {"tokenName":"Soldier","count":1,"tokenDefinition":{"typeLine":"Token Creature — Soldier","power":"1","toughness":"1","colors":["W"],"keywords":[],"oracleText":""},"condition":{"type":"controlledPermanentTypeCountAtLeast","permanentType":"artifact","minimum":9},"type":"effectProgram","clause":"createTokens","program":[{"do":"if","condition":{"all":[{"playerExists":"you"},{"compare":{"count":{"controller":"you","types":["artifact"]}},"is":"gte","to":9}]},"then":[{"op":"createTokens","fromInstruction":true,"amount":{"slot":"count"}}]}]}),
      tokens('worldwalker helm', {"tokenName":"Thopter","count":2,"tokenDefinition":{"typeLine":"Token Artifact Creature — Thopter","power":"1","toughness":"1","colors":[],"keywords":["Flying"],"oracleText":"Flying"},"type":"effectProgram","clause":"createTokens","program":[{"op":"createTokens","fromInstruction":true,"amount":{"slot":"count"}}]}, (t) => {
        t.seats[0].battlefieldCards.push(card('helm', 'Worldwalker Helm', 'Artifact', {
          oracle_text: 'If you would create one or more artifact tokens, instead create those tokens plus an additional Map token. (It\'s an artifact with "{1}, {T}, Sacrifice this token: Target creature you control explores. Activate only as a sorcery.")\n{1}{U}, {T}: Create a token that\'s a copy of target artifact token you control.',
        }))
      }),
      tokens('plus-one counters on definition', {"tokenName":"Soldier","count":1,"tokenDefinition":{"typeLine":"Token Creature — Soldier","power":"1","toughness":"1","colors":["W"],"keywords":[],"oracleText":"","plusOneCounters":2},"type":"effectProgram","clause":"createTokens","program":[{"op":"createTokens","fromInstruction":true,"amount":{"slot":"count"}}]}),
    ]
  })(),
  ...(() => {
    const pump = { layer: 'powerToughnessModify', duration: 'untilEndOfTurn', operation: { type: 'modifyPowerToughness', power: 2, toughness: 2 } }
    // `baseline`: the legacy instruction the program replaced.
    const fx = (name, instruction, setup, baseline) => [`effects ${name}`, instruction, setup ?? null,
      ...(baseline ? [null, baseline] : [])]
    return [
      fx('addContinuousEffect target', {"effect":{"layer":"powerToughnessModify","duration":"untilEndOfTurn","operation":{"type":"modifyPowerToughness","power":2,"toughness":2},"targetCardId":"bear"},"type":"effectProgram","clause":"addContinuousEffect","program":[{"op":"modify","effect":{"layer":"powerToughnessModify","duration":"untilEndOfTurn","operation":{"type":"modifyPowerToughness","power":2,"toughness":2},"targetCardId":"bear"}}]}),
      fx('addContinuousEffect source', {"effect":{"layer":"powerToughnessModify","duration":"untilEndOfTurn","operation":{"type":"modifyPowerToughness","power":2,"toughness":2},"targetCardId":"sourceCard","sourceCardId":"sourceCard"},"type":"effectProgram","clause":"addContinuousEffect","program":[{"op":"modify","effect":{"layer":"powerToughnessModify","duration":"untilEndOfTurn","operation":{"type":"modifyPowerToughness","power":2,"toughness":2},"targetCardId":"sourceCard","sourceCardId":"sourceCard"}}]}),
      fx('addContinuousEffect attached', {"effect":{"layer":"powerToughnessModify","duration":"untilEndOfTurn","operation":{"type":"modifyPowerToughness","power":2,"toughness":2},"targetCardId":"attachedToSource"},"type":"effectProgram","clause":"addContinuousEffect","program":[{"op":"modify","effect":{"layer":"powerToughnessModify","duration":"untilEndOfTurn","operation":{"type":"modifyPowerToughness","power":2,"toughness":2},"targetCardId":"attachedToSource"}}]}, (t) => { t.seats[0].battlefieldCards[0].attachedToCardId = 'golem' }),
      fx('addContinuousEffect attached missing', {"effect":{"layer":"powerToughnessModify","duration":"untilEndOfTurn","operation":{"type":"modifyPowerToughness","power":2,"toughness":2},"targetCardId":"attachedToSource"},"type":"effectProgram","clause":"addContinuousEffect","program":[{"op":"modify","effect":{"layer":"powerToughnessModify","duration":"untilEndOfTurn","operation":{"type":"modifyPowerToughness","power":2,"toughness":2},"targetCardId":"attachedToSource"}}]}),
      fx('addContinuousEffect gone target', {"effect":{"layer":"powerToughnessModify","duration":"untilEndOfTurn","operation":{"type":"modifyPowerToughness","power":2,"toughness":2},"targetCardId":"targetCard"},"type":"effectProgram","clause":"addContinuousEffect","targetCardId":"nothing","targets":[{"cardId":"targetCard"}],"program":[{"op":"modify","effect":{"layer":"powerToughnessModify","duration":"untilEndOfTurn","operation":{"type":"modifyPowerToughness","power":2,"toughness":2},"targetCardId":{"slot":"targetCardId"}}}]}, null, { type: 'addContinuousEffect', effect: { ...pump, targetCardId: 'nothing' } }),
      fx('addContinuousEffect selector', {"effect":{"layer":"powerToughnessModify","duration":"untilEndOfTurn","operation":{"type":"modifyPowerToughness","power":2,"toughness":2},"targetSelector":"creaturesYouControl","controllerSeatId":"controller"},"type":"effectProgram","clause":"addContinuousEffect","program":[{"op":"modify","effect":{"layer":"powerToughnessModify","duration":"untilEndOfTurn","operation":{"type":"modifyPowerToughness","power":2,"toughness":2},"targetSelector":"creaturesYouControl","controllerSeatId":"controller"}}]}),
      fx('addContinuousEffect until next turn', {"effect":{"layer":"powerToughnessModify","duration":"untilControllerNextTurn","operation":{"type":"modifyPowerToughness","power":2,"toughness":2},"targetCardId":"bear"},"type":"effectProgram","clause":"addContinuousEffect","program":[{"op":"modify","effect":{"layer":"powerToughnessModify","duration":"untilControllerNextTurn","operation":{"type":"modifyPowerToughness","power":2,"toughness":2},"targetCardId":"bear"}}]}),
      fx('addContinuousEffect condition', {"effect":{"layer":"powerToughnessModify","duration":"untilEndOfTurn","operation":{"type":"modifyPowerToughness","power":2,"toughness":2},"targetCardId":"bear"},"condition":{"type":"landNotPlayedThisTurn"},"type":"effectProgram","clause":"addContinuousEffect","program":[{"do":"if","condition":{"all":[{"playerExists":"you"},{"not":{"fact":"landPlayedThisTurn"}}]},"then":[{"op":"modify","effect":{"layer":"powerToughnessModify","duration":"untilEndOfTurn","operation":{"type":"modifyPowerToughness","power":2,"toughness":2},"targetCardId":"bear"}}]}]}, (t) => { t.turnState.landPlayedSeatIdsThisTurn = [1] }),
      fx('addContinuousEffect timestamps', [{"effect":{"layer":"powerToughnessModify","duration":"untilEndOfTurn","operation":{"type":"modifyPowerToughness","power":2,"toughness":2},"targetCardId":"bear"},"type":"effectProgram","clause":"addContinuousEffect","program":[{"op":"modify","effect":{"layer":"powerToughnessModify","duration":"untilEndOfTurn","operation":{"type":"modifyPowerToughness","power":2,"toughness":2},"targetCardId":"bear"}}]},{"effect":{"layer":"powerToughnessModify","duration":"untilEndOfTurn","operation":{"type":"modifyPowerToughness","power":2,"toughness":2},"targetCardId":"golem"},"type":"effectProgram","clause":"addContinuousEffect","program":[{"op":"modify","effect":{"layer":"powerToughnessModify","duration":"untilEndOfTurn","operation":{"type":"modifyPowerToughness","power":2,"toughness":2},"targetCardId":"golem"}}]}], (t) => { t.turnState.nextEffectTimestamp = 7 }),
      fx('grantKeywordsToTarget', {"type":"effectProgram","program":[{"op":"modify","effect":{"targetCardId":"bear","duration":"untilEndOfTurn","layer":"ability","operation":{"type":"addKeywords","keywords":["Flying","Trample"]}}}]}, null, { type: 'grantKeywordsToTarget', targetCardId: 'bear', keywords: ['Flying', 'Trample'] }),
      fx('grantKeywordsToTargetIfSubtype match', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"bear"},"match":{"types":["Creature"],"creatureType":"Bear"}},"then":[{"op":"modify","effect":{"targetCardId":"bear","duration":"untilEndOfTurn","layer":"ability","operation":{"type":"addKeywords","keywords":["Haste"]}}}]}]}, null, { type: 'grantKeywordsToTargetIfSubtype', targetCardId: 'bear', subtype: 'Bear', keywords: ['Haste'] }),
      fx('grantKeywordsToTargetIfSubtype miss', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"bear"},"match":{"types":["Creature"],"creatureType":"Elf"}},"then":[{"op":"modify","effect":{"targetCardId":"bear","duration":"untilEndOfTurn","layer":"ability","operation":{"type":"addKeywords","keywords":["Haste"]}}}]}]}, null, { type: 'grantKeywordsToTargetIfSubtype', targetCardId: 'bear', subtype: 'Elf', keywords: ['Haste'] }),
      fx('setTargetBaseToughness', { type: 'effectProgram', program: [{ op: 'modify', effect: { targetCardId: 'bear',
        duration: 'untilEndOfTurn', layer: 'powerToughnessSet', operation: { type: 'setPowerToughness', toughness: 5 } } }] },
      null, { type: 'setTargetBaseToughness', targetCardId: 'bear', toughness: 5 }),
      fx('setTargetBasePowerToughness', {"type":"effectProgram","program":[{"op":"modify","effect":{"targetCardId":"bear","duration":"untilEndOfTurn","layer":"powerToughnessSet","operation":{"type":"setPowerToughness","power":0,"toughness":1}}}]}, null, { type: 'setTargetBasePowerToughness', targetCardId: 'bear', power: 0, toughness: 1 }),
      fx('modifyTargetPowerToughnessByX', {"type":"effectProgram","program":[{"op":"modify","objects":{"card":"bear"},"duration":"untilEndOfTurn","power":{"stackX":{"max":1000}},"toughness":{"stackX":{"max":1000}}}]}, (t) => { t.stack.xValue = 3 },
        { type: 'modifyTargetPowerToughnessByX', targetCardId: 'bear' }),
      fx('modifyTargetPowerToughnessByX no X', {"type":"effectProgram","program":[{"op":"modify","objects":{"card":"bear"},"duration":"untilEndOfTurn","power":{"stackX":{"max":1000}},"toughness":{"stackX":{"max":1000}}}]}, null,
        { type: 'modifyTargetPowerToughnessByX', targetCardId: 'bear' }),
    ]
  })(),
  ['soulripper sacrifice artifact', {
    type: 'effectProgram',
    program: [
      {
        do: 'chooseObjects',
        chooser: 'you',
        prompt: 'You may sacrifice another artifact or creature you control.',
        from: {
          controller: 'you',
          another: true,
          flipped: false,
          canBeSacrificed: true,
          anyOf: [{ types: ['Creature'] }, { typeLineHas: 'Artifact' }],
        },
        min: 0,
        max: 1,
        bind: 'sacrificed',
      },
      {
        do: 'if',
        condition: { bound: 'sacrificed' },
        then: [
          { op: 'sacrifice', objects: { binding: 'sacrificed' } },
          { op: 'addCounters', objects: { source: true }, counterType: '+1/+1', amount: 1 },
          {
            op: 'modify',
            effect: {
              targetCardId: 'sourceCard',
              duration: 'untilEndOfTurn',
              layer: 'ability',
              operation: { type: 'addKeywords', keywords: ['Menace'] },
            },
          },
        ],
      },
    ],
  }, (t) => {
    t.seats[0].battlefieldCards[0].type_line = 'Artifact Creature — Vehicle'
  }, { cardIds: ['golem'] }],
  ['soulripper sacrifice creature', {
    type: 'effectProgram',
    program: [
      {
        do: 'chooseObjects',
        chooser: 'you',
        prompt: 'You may sacrifice another artifact or creature you control.',
        from: {
          controller: 'you',
          another: true,
          flipped: false,
          canBeSacrificed: true,
          anyOf: [{ types: ['Creature'] }, { typeLineHas: 'Artifact' }],
        },
        min: 0,
        max: 1,
        bind: 'sacrificed',
      },
      {
        do: 'if',
        condition: { bound: 'sacrificed' },
        then: [
          { op: 'sacrifice', objects: { binding: 'sacrificed' } },
          { op: 'addCounters', objects: { source: true }, counterType: '+1/+1', amount: 1 },
          {
            op: 'modify',
            effect: {
              targetCardId: 'sourceCard',
              duration: 'untilEndOfTurn',
              layer: 'ability',
              operation: { type: 'addKeywords', keywords: ['Menace'] },
            },
          },
        ],
      },
    ],
  }, null, { cardIds: ['bear'] }],
  ['soulripper decline', {
    type: 'effectProgram',
    program: [
      {
        do: 'chooseObjects',
        chooser: 'you',
        prompt: 'You may sacrifice another artifact or creature you control.',
        from: {
          controller: 'you',
          another: true,
          flipped: false,
          canBeSacrificed: true,
          anyOf: [{ types: ['Creature'] }, { typeLineHas: 'Artifact' }],
        },
        min: 0,
        max: 1,
        bind: 'sacrificed',
      },
      {
        do: 'if',
        condition: { bound: 'sacrificed' },
        then: [
          { op: 'sacrifice', objects: { binding: 'sacrificed' } },
          { op: 'addCounters', objects: { source: true }, counterType: '+1/+1', amount: 1 },
          {
            op: 'modify',
            effect: {
              targetCardId: 'sourceCard',
              duration: 'untilEndOfTurn',
              layer: 'ability',
              operation: { type: 'addKeywords', keywords: ['Menace'] },
            },
          },
        ],
      },
    ],
  }, null, { cardIds: [] }],
  ['soulripper no candidates', {
    type: 'effectProgram',
    program: [
      {
        do: 'chooseObjects',
        chooser: 'you',
        prompt: 'You may sacrifice another artifact or creature you control.',
        from: {
          controller: 'you',
          another: true,
          flipped: false,
          canBeSacrificed: true,
          anyOf: [{ types: ['Creature'] }, { typeLineHas: 'Artifact' }],
        },
        min: 0,
        max: 1,
        bind: 'sacrificed',
      },
      {
        do: 'if',
        condition: { bound: 'sacrificed' },
        then: [
          { op: 'sacrifice', objects: { binding: 'sacrificed' } },
          { op: 'addCounters', objects: { source: true }, counterType: '+1/+1', amount: 1 },
          {
            op: 'modify',
            effect: {
              targetCardId: 'sourceCard',
              duration: 'untilEndOfTurn',
              layer: 'ability',
              operation: { type: 'addKeywords', keywords: ['Menace'] },
            },
          },
        ],
      },
    ],
  }, (t) => {
    t.seats[0].battlefieldCards = [t.seats[0].battlefieldCards[0]]
  }],
  ...(() => {
    const mana = (name, instruction, setup) => [`mana ${name}`, instruction, setup ?? null]
    const permanent = (id, name, typeLine, extra) => card(id, name, typeLine, extra)
    return [
      mana('fixed', {"type":"effectProgram","mana":{"seatId":1,"color":"green","amount":2},"program":[{"op":"addMana","fromMana":true}]}),
      mana('other seat', {"type":"effectProgram","mana":{"seatId":2,"color":"blue","amount":1},"program":[{"op":"addMana","fromMana":true}]}),
      mana('missing seat', {"type":"effectProgram","mana":{"seatId":9,"color":"green","amount":2},"program":[{"op":"addMana","fromMana":true}]}),
      mana('colorless', {"type":"effectProgram","mana":{"seatId":1,"color":"colorless","amount":3},"program":[{"op":"addMana","fromMana":true}]}),
      mana('restricted', {"type":"effectProgram","mana":{"seatId":1,"color":"green","amount":2,"spellRestriction":"creature"},"program":[{"op":"addMana","fromMana":true}]}),
      mana('until end of turn', {"type":"effectProgram","mana":{"seatId":1,"color":"green","amount":2,"persistsUntilEndOfTurn":true},"program":[{"op":"addMana","fromMana":true}]}),
      mana('firebending red', {"type":"effectProgram","mana":{"seatId":1,"color":"red","amount":1},"program":[{"op":"addMana","fromMana":true}]}),
      mana('firebending off', {"type":"effectProgram","mana":{"seatId":1,"color":"red","amount":1,"firebending":false},"program":[{"op":"addMana","fromMana":true}]}),
      mana('spend effect provenance', {"type":"effectProgram","mana":{"seatId":1,"color":"green","amount":2,"spendEffect":{"type":"grantHaste"}},"program":[{"op":"addMana","fromMana":true}]}),
      mana('artifact source provenance', {"type":"effectProgram","mana":{"seatId":1,"color":"green","amount":2},"program":[{"op":"addMana","fromMana":true}]}, (t) => { t.stack.cardSnapshot.type_line = 'Artifact' }),
      mana('source counters', {"type":"effectProgram","mana":{"seatId":1,"color":"green","amount":{"kind":"sourceCounterCount","counterType":"charge"},"sourceCardId":"source"},"program":[{"op":"addMana","fromMana":true}]}),
      mana('source counters from snapshot', {"type":"effectProgram","mana":{"seatId":1,"color":"green","amount":{"kind":"sourceCounterCount","counterType":"charge"},"sourceCardId":"source"},"program":[{"op":"addMana","fromMana":true}]},
        (t) => { t.seats[0].battlefieldCards.shift() }),
      mana('subtype count', {"type":"effectProgram","mana":{"seatId":1,"color":"green","amount":{"kind":"controlledSubtypeCount","subtype":"clue"}},"program":[{"op":"addMana","fromMana":true}]}, (t) => {
        t.seats[0].battlefieldCards.push(permanent('clue1', 'Clue', 'Token Artifact — Clue'), permanent('clue2', 'Clue', 'Token Artifact — Clue'))
      }),
      mana('named card count', {"type":"effectProgram","mana":{"seatId":1,"color":"green","amount":{"kind":"controlledNamedCardCount","name":"Powerstone Shard"}},"program":[{"op":"addMana","fromMana":true}]}, (t) => {
        t.seats[0].battlefieldCards.push(permanent('shard', 'Powerstone Shard', 'Artifact'))
      }),
      mana('artifact count', {"type":"effectProgram","mana":{"seatId":1,"color":"green","amount":{"kind":"controlledArtifactCount"}},"program":[{"op":"addMana","fromMana":true}]}),
      mana('devotion', {"type":"effectProgram","mana":{"seatId":1,"color":"green","amount":{"kind":"devotion"}},"program":[{"op":"addMana","fromMana":true}]}, (t) => {
        t.seats[0].battlefieldCards[1].mana_cost = '{1}{G}{G}'
        t.seats[0].battlefieldCards.push(permanent('altar', 'Altar of the Pantheon', 'Artifact', {
          mana_cost: '{3}',
          oracle_text: 'Your devotion to each color and each combination of colors is increased by one.\n{T}: Add one mana of any color. If you control a God, a Demigod, or a legendary enchantment, you gain 1 life.',
        }))
      }),
      mana('domain', {"type":"effectProgram","mana":{"seatId":1,"color":"green","amount":{"kind":"domain"}},"program":[{"op":"addMana","fromMana":true}]}, (t) => {
        t.seats[0].battlefieldCards.push(permanent('dual', 'Dual', 'Land — Island Swamp'))
      }),
      mana('largest shared creature type', {"type":"effectProgram","mana":{"seatId":1,"color":"green","amount":{"kind":"largestSharedCreatureTypeCount"}},"program":[{"op":"addMana","fromMana":true}]}, (t) => {
        t.seats[0].battlefieldCards.push(permanent('bear2', 'Bear Two', 'Creature — Bear'))
      }),
      mana('zero amount', {"type":"effectProgram","mana":{"seatId":1,"color":"green","amount":{"kind":"controlledSubtypeCount","subtype":"food"}},"program":[{"op":"addMana","fromMana":true}]}),
      mana('damping sphere', {"type":"effectProgram","mana":{"seatId":1,"color":"green","amount":2},"program":[{"op":"addMana","fromMana":true}]}, (t) => {
        Object.assign(t.stack, { manaAbility: true, tappedForMana: true, sourceCardId: 'forest' })
        t.seats[1].battlefieldCards.push(permanent('sphere', 'Damping Sphere', 'Artifact', {
          ownerSeatId: 2,
          oracle_text: 'If a land is tapped for two or more mana, it produces {C} instead of any other type and amount.\nEach spell a player casts costs {1} more to cast for each other spell that player has cast this turn.',
        }))
        t.stack.instructions.push({"type":"effectProgram","mana":{"seatId":1,"color":"white","amount":1},"program":[{"op":"addMana","fromMana":true}]})
      }),
    ]
  })(),
  ['library scry', {"seatId":1,"count":2,"type":"effectProgram","clause":"scry","program":[{"op":"inspectLibrary","player":{"seat":1},"mode":"scry","count":2}]}],
  ['library scry controller', {"seatId":"controller","count":1,"type":"effectProgram","clause":"scry","program":[{"op":"inspectLibrary","player":"you","mode":"scry","count":1}]}],
  ['library scry missing count', {"seatId":1,"type":"effectProgram","clause":"scry","program":[{"op":"inspectLibrary","player":{"seat":1},"mode":"scry"}]}],
  ['library scry bad count', {"seatId":1,"count":0,"type":"effectProgram","clause":"scry","program":[{"op":"inspectLibrary","player":{"seat":1},"mode":"scry","count":0}]}],
  ['library scry empty library', {"seatId":1,"count":2,"type":"effectProgram","clause":"scry","program":[{"op":"inspectLibrary","player":{"seat":1},"mode":"scry","count":2}]}, (t) => { t.seats[0].mainDeck = [] }],
  ['library scry missing player', {"seatId":9,"count":2,"type":"effectProgram","clause":"scry","program":[{"op":"inspectLibrary","player":{"seat":9},"mode":"scry","count":2}]}],
  ['library surveil', {"seatId":2,"count":3,"type":"effectProgram","clause":"surveil","program":[{"op":"inspectLibrary","player":{"seat":2},"mode":"surveil","count":3}]}],
  ['Essence Anchor upkeep surveil', {"seatId":"controller","count":1,"type":"effectProgram","clause":"surveil","program":[{"op":"inspectLibrary","player":"you","mode":"surveil","count":1}]}, (t) => {
    t.stack.kind = 'triggeredAbility'
    t.stack.sourceCardId = 'source'
  }],
  ['library reorder', {"seatId":1,"count":3,"type":"effectProgram","clause":"reorderTopCards","program":[{"op":"inspectLibrary","player":{"seat":1},"mode":"reorder","count":3}]}],
  ['library reorder empty library', {"seatId":1,"count":3,"type":"effectProgram","clause":"reorderTopCards","program":[{"op":"inspectLibrary","player":{"seat":1},"mode":"reorder","count":3}]}, (t) => { t.seats[0].mainDeck = [] }],
  ['library explore nonland', {"seatId":1,"targetCardId":"bear","type":"effectProgram","clause":"explore","targeted":false,"program":[{"op":"inspectLibrary","player":{"seat":1},"mode":"explore","creatureCardId":"bear"}]}],
  ['library explore land', {"seatId":1,"targetCardId":"bear","type":"effectProgram","clause":"explore","targeted":false,"program":[{"op":"inspectLibrary","player":{"seat":1},"mode":"explore","creatureCardId":"bear"}]}, (t) => {
    t.seats[0].mainDeck.push(card('top-land', 'Top Land', 'Basic Land — Forest'))
  }],
  ['library explore missing creature', {"seatId":1,"targetCardId":"nothing","type":"effectProgram","clause":"explore","targeted":false,"program":[{"op":"inspectLibrary","player":{"seat":1},"mode":"explore","creatureCardId":"nothing"}]}],
  ['library scry then draw', [{"seatId":1,"count":1,"type":"effectProgram","clause":"scry","program":[{"op":"inspectLibrary","player":{"seat":1},"mode":"scry","count":1}]},{"type":"effectProgram","label":"Draw cards.","program":[{"op":"draw","players":{"seat":1},"amount":1}]}]],
  ...(() => {
    const equip = (t) => { t.seats[0].battlefieldCards[0].type_line = 'Artifact — Equipment' }
    // The program written from the legacy description (baseline).
    const attachProgram = (i) => {
      const where = [{ types: ['Creature'] }, i.allowOpponentTarget === true ? null : { controller: 'you' },
        Number.isSafeInteger(i.targetManaValueAtLeast) ? { manaValueAtLeast: i.targetManaValueAtLeast } : null,
        i.targetSubtype ? { creatureType: i.targetSubtype } : null, i.targetNotSubtype ? { not: { creatureType: i.targetNotSubtype } } : null,
        i.targetLegendary === true ? { supertypes: ['Legendary'] } : null].filter(Boolean)
      return { type: 'effectProgram', program: i.choice === 'decline' ? [] : [{ op: 'attach', equipment: { source: true, where: { controller: 'you', typeLineHas: 'Equipment' } },
        to: { card: i.targetCardId, where: { allOf: where } }, ...(i.keywordsToGrant?.length > 0 ? { grantKeywords: [...i.keywordsToGrant] } : {}),
        ...(i.mustBeBlockedThisTurn === true ? { mustBeBlockedThisTurn: true } : {}) }] }
    }
    const attach = (name, extra, setup) => {
      const legacyInstruction = { type: 'attachSourceToTarget', targetCardId: 'bear', ...extra }
      return [`attach ${name}`, attachProgram(legacyInstruction), (t) => { equip(t); setup?.(t) }, null, legacyInstruction]
    }
    return [
      attach('basic', {}),
      attach('choice variant', { type: 'attachSourceToCreatureChoice' }),
      attach('declined', { choice: 'decline' }),
      attach('opponent creature', { targetCardId: 'elf' }),
      attach('opponent creature allowed', { targetCardId: 'elf', allowOpponentTarget: true }),
      attach('noncreature', { targetCardId: 'forest' }),
      attach('mana value met', { targetManaValueAtLeast: 2 }, (t) => { t.seats[0].battlefieldCards[1].cmc = 3 }),
      attach('mana value unmet', { targetManaValueAtLeast: 4 }, (t) => { t.seats[0].battlefieldCards[1].cmc = 3 }),
      attach('subtype', { targetSubtype: 'Bear' }),
      attach('subtype unmet', { targetSubtype: 'Elf' }),
      attach('not subtype', { targetNotSubtype: 'Bear' }),
      attach('legendary unmet', { targetLegendary: true }),
      attach('legendary', { targetLegendary: true }, (t) => { t.seats[0].battlefieldCards[1].type_line = 'Legendary Creature — Bear' }),
      attach('keywords and must be blocked', { keywordsToGrant: ['Haste'], mustBeBlockedThisTurn: true }),
      attach('moves from another creature', {}, (t) => { t.seats[0].battlefieldCards[0].attachedToCardId = 'golem' }),
      ['attach source not equipment', {"type":"effectProgram","program":[{"op":"attach","equipment":{"source":true,"where":{"controller":"you","typeLineHas":"Equipment"}},"to":{"card":"bear","where":{"allOf":[{"types":["Creature"]},{"controller":"you"}]}}}]}, null, null, { type: 'attachSourceToTarget', targetCardId: 'bear' }],
    ]
  })(),
  ...(() => {
    // The program written from the legacy description (baseline).
    const animateProgram = (i) => {
      const stat = (fromTarget, value) => fromTarget === true ? 'fromTarget' : value
      return { type: 'effectProgram', program: [{ op: 'animate', objects: { card: i.targetCardId },
        power: stat(i.powerFromTarget, i.power), toughness: stat(i.toughnessFromTarget, i.toughness),
        ...(i.subtype ? { subtype: i.subtype } : {}), ...(i.removeEquipmentSubtype ? { removeEquipmentSubtype: true } : {}),
        ...(i.allowNonland === true ? { allowNonland: true } : {}), ...(i.addKeywords?.length ? { addKeywords: i.addKeywords } : {}),
        ...(i.removeKeywords?.length ? { removeKeywords: i.removeKeywords } : {}), ...(i.duration ? { duration: i.duration } : {}),
        ...(i.condition ? { condition: i.condition } : {}) }] }
    }
    const animate = (name, extra, setup) => {
      const legacyInstruction = { type: 'animatePermanentUntilEndOfTurn', targetCardId: 'forest', power: 3, toughness: 3, ...extra }
      return [`animate ${name}`, animateProgram(legacyInstruction), setup ?? null, null, legacyInstruction]
    }
    return [
      animate('land', {}),
      animate('land with subtype and keywords', { subtype: 'Elemental', addKeywords: ['Haste', 'Trample'], removeKeywords: ['Defender'] }),
      animate('nonland refused', { targetCardId: 'source' }),
      animate('nonland allowed', { targetCardId: 'source', allowNonland: true }),
      animate('equipment subtype removed', { targetCardId: 'source', allowNonland: true, removeEquipmentSubtype: true },
        (t) => { t.seats[0].battlefieldCards[0].type_line = 'Artifact — Equipment' }),
      animate('stats from target', { targetCardId: 'golem', allowNonland: true, powerFromTarget: true, toughnessFromTarget: true },
        (t) => { Object.assign(t.seats[0].battlefieldCards[2], { power: '4', toughness: '5' }) }),
      animate('duration and condition', { duration: 'whileSourceOnBattlefield', condition: { type: 'sourceTapped' } }),
      animate('missing target', { targetCardId: 'nothing' }),
    ]
  })(),
  ...(() => {
    const withLibrary = (t) => {
      t.seats[0].mainDeck = [
        card('lib-forest', 'Forest', 'Basic Land — Forest'),
        card('lib-island', 'Island', 'Basic Land — Island'),
        card('lib-bear', 'Library Bear', 'Creature — Bear'),
      ]
    }
    const search = (name, instruction, setup) => [`search ${name}`, instruction, (t) => { withLibrary(t); setup?.(t) }]
    return [
      search('basic land', {"seatId":1,"keyword":"Search","searchKind":"basic-land-or-gate","searchValue":"basic","searchLabel":"basic land","type":"effectProgram","clause":"searchLibraryForCard","program":[{"op":"searchLibrary","fromInstruction":true}]}),
      search('by name', {"seatId":1,"keyword":"Search","searchKind":"name","searchValue":"Island","searchLabel":"Island","type":"effectProgram","clause":"searchLibraryForCard","program":[{"op":"searchLibrary","fromInstruction":true}]}),
      search('permanent', {"seatId":1,"keyword":"Search","searchKind":"permanent","searchValue":"permanent","searchLabel":"permanent","type":"effectProgram","clause":"searchLibraryForCard","program":[{"op":"searchLibrary","fromInstruction":true}]}),
      search('not found shuffles', {"seatId":1,"keyword":"Search","searchKind":"name","searchValue":"Mountain","searchLabel":"Mountain","type":"effectProgram","clause":"searchLibraryForCard","program":[{"op":"searchLibrary","fromInstruction":true}]}),
      search('not found optional', {"seatId":1,"keyword":"Search","searchKind":"name","searchValue":"Mountain","searchLabel":"Mountain","optionalSearch":true,"type":"effectProgram","clause":"searchLibraryForCard","program":[{"op":"searchLibrary","fromInstruction":true}]}),
      search('not found sacrifices source', {"seatId":1,"keyword":"Search","searchKind":"name","searchValue":"Mountain","searchLabel":"Mountain","sacrificeSourceAfterSearch":true,"type":"effectProgram","clause":"searchLibraryForCard","program":[{"op":"searchLibrary","fromInstruction":true}]}),
      search('search steps', {"seatId":1,"keyword":"Search","searchKind":"name","searchValue":"Mountain","searchLabel":"Mountain","searchSteps":[{},{"searchKind":"name","searchValue":"Forest","searchLabel":"Forest"}],"searchCount":2,"type":"effectProgram","clause":"searchLibraryForCard","program":[{"op":"searchLibrary","fromInstruction":true}]}),
      search('destination and reveal', {"seatId":1,"keyword":"Search","searchKind":"basic-land-or-gate","searchValue":"basic","searchLabel":"basic land","destination":"battlefieldTapped","reveal":true,"type":"effectProgram","clause":"searchLibraryForCard","program":[{"op":"searchLibrary","fromInstruction":true}]}),
      search('return at cleanup', {"seatId":1,"keyword":"Search","searchKind":"basic-land-or-gate","searchValue":"basic","searchLabel":"basic land","returnAtCleanup":true,"sourceCardId":"source","type":"effectProgram","clause":"searchLibraryForCard","program":[{"op":"searchLibrary","fromInstruction":true}]}),
      search('missing player', {"seatId":9,"keyword":"Search","searchKind":"basic-land-or-gate","searchValue":"basic","searchLabel":"basic land","type":"effectProgram","clause":"searchLibraryForCard","program":[{"op":"searchLibrary","fromInstruction":true}]}),
      search('pending library choice', {"seatId":1,"keyword":"Search","searchKind":"basic-land-or-gate","searchValue":"basic","searchLabel":"basic land","type":"effectProgram","clause":"searchLibraryForCard","program":[{"op":"searchLibrary","fromInstruction":true}]}, (t) => { t.seats[0].pendingInspection = 'scry' }),
      search('then gain life', {"seatId":1,"keyword":"Search","searchKind":"basic-land-or-gate","searchValue":"basic","searchLabel":"basic land","type":"effectProgram","clause":"searchLibraryForCard","program":[{"op":"searchLibrary","fromInstruction":true}]}),
    ].map(([name, instruction, setup]) => name === 'search then gain life'
      ? [name, [instruction, {"type":"effectProgram","label":"Gain life.","program":[{"do":"require","condition":{"playerExists":{"seat":1}},"error":"The target player cannot gain life right now."},{"op":"gainLife","players":{"seat":1},"amount":2}]}], setup]
      : [name, instruction, setup])
  })(),
  ...(() => {
    const waterCrystal = (t) => { t.seats[1].battlefieldCards.push(card('crystal', 'The Water Crystal', 'Legendary Artifact', { ownerSeatId: 2,
      oracle_text: 'Blue spells you cast cost {1} less to cast.\nIf an opponent would mill one or more cards, they mill that many cards plus four instead.\n{4}{U}{U}, {T}: Each opponent mills cards equal to the number of cards in your hand.' })) }
    const sarcophagus = (t) => {
      t.seats[0].battlefieldCards.push(card('02d6e8f7-1b47-426d-a898-bf52c2e3877e', 'Abandoned Sarcophagus', 'Artifact',
        { oracle_text: "You may cast spells that have a cycling ability from your graveyard.\nIf a card that has a cycling ability would be put into your graveyard from anywhere and it wasn't cycled, exile it instead." }))
      t.seats[1].mainDeck.at(-1).keywords = ['Cycling']
      t.seats[0].mainDeck.at(-1).keywords = ['Cycling']
    }
    const colored = (t) => {
      t.seats[1].mainDeck.forEach((entry, index) => { entry.colors = index % 2 === 0 ? ['U'] : ['R'] })
    }
    return [
      ['millCards controller', {"type":"effectProgram","label":"Mill cards.","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The player milling cards is no longer in the game."},{"op":"mill","players":"you","amount":2,"error":"The player library or graveyard is unavailable."}]}],
      ['millCards target seat', {"type":"effectProgram","label":"Mill cards.","targetSeatId":2,"program":[{"do":"require","condition":{"playerExists":{"seat":{"slot":"targetSeatId"}}},"error":"The player milling cards is no longer in the game."},{"op":"mill","players":{"seat":{"slot":"targetSeatId"}},"amount":1,"error":"The player library or graveyard is unavailable."}]}, (t) => { t.stack.targets = [{ seatId: 2 }] }],
      ['millCards X', {"type":"effectProgram","label":"Mill cards.","program":[{"do":"require","condition":{"playerExists":{"seat":1}},"error":"The player milling cards is no longer in the game."},{"op":"mill","players":{"seat":1},"amount":{"stackX":{"max":999}},"error":"The player library or graveyard is unavailable."}]}, (t) => { t.stack.eventXValue = 3 }],
      ['millCards whole library', {"type":"effectProgram","label":"Mill cards.","program":[{"do":"require","condition":{"playerExists":{"seat":2}},"error":"The player milling cards is no longer in the game."},{"op":"mill","players":{"seat":2},"amount":9,"error":"The player library or graveyard is unavailable."}]}],
      ['millCards missing seat', {"type":"effectProgram","label":"Mill cards.","program":[{"do":"require","condition":{"playerExists":{"seat":9}},"error":"The player milling cards is no longer in the game."},{"op":"mill","players":{"seat":9},"amount":1,"error":"The player library or graveyard is unavailable."}]}],
      ['millCards mill bonus', {"type":"effectProgram","label":"Mill cards.","program":[{"do":"require","condition":{"playerExists":{"seat":1}},"error":"The player milling cards is no longer in the game."},{"op":"mill","players":{"seat":1},"amount":1,"error":"The player library or graveyard is unavailable."}]}, waterCrystal],
      ['millCards sarcophagus', {"type":"effectProgram","label":"Mill cards.","program":[{"do":"require","condition":{"playerExists":{"seat":1}},"error":"The player milling cards is no longer in the game."},{"op":"mill","players":{"seat":1},"amount":2,"error":"The player library or graveyard is unavailable."}]}, sarcophagus],
      ['millTargetPlayer', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":2}},"error":"The targeted player cannot mill cards right now."},{"op":"mill","players":{"seat":2},"amount":2,"error":"The targeted player cannot mill cards right now."}]}, null, null, { type: 'millTargetPlayer', targetSeatId: 2, count: 2 }],
      ['millTargetPlayer graveyard count', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":2}},"error":"The targeted player cannot mill cards right now."},{"op":"mill","players":{"seat":2},"amount":{"graveyardSize":"subject"},"error":"The targeted player cannot mill cards right now."}]}, (t) => { t.seats[1].graveyardCards = [card('gy-a', 'Old A', 'Instant', { ownerSeatId: 2 }), card('gy-b', 'Old B', 'Instant', { ownerSeatId: 2 })] }, null, { type: 'millTargetPlayer', targetSeatId: 2, count: 'targetGraveyardCount' }],
      ['millTargetPlayer Locus', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":2}},"error":"The targeted player cannot mill cards right now."},{"op":"mill","players":{"seat":2},"amount":{"count":{"controller":"you","types":["Land"],"subtype":"Locus"}},"error":"The targeted player cannot mill cards right now."}]}, (t) => { t.seats[0].battlefieldCards.push(card('locus', 'Cloudpost', 'Land — Locus')) }, null, { type: 'millTargetPlayer', targetSeatId: 2, count: 0, countPerControlledSubtype: 'Locus' }],
      ['millTargetPlayer counters', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":2}},"error":"The targeted player cannot mill cards right now."},{"op":"mill","players":{"seat":2},"amount":{"counters":"charge","of":{"lookup":"battlefield"}},"error":"The targeted player cannot mill cards right now."}]}, null, null, { type: 'millTargetPlayer', targetSeatId: 2,
        count: { kind: 'sourceCounterCountAtResolution', counterType: 'charge' } }],
      ['millTargetPlayer repeat shared color', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":2}},"error":"The targeted player cannot mill cards right now."},{"op":"mill","players":{"seat":2},"amount":2,"repeatWhileMilledCardsShareColor":true,"error":"The targeted player cannot mill cards right now."}]}, (t) => { t.seats[1].mainDeck.forEach((entry) => { entry.colors = ['U'] }) }, null, { type: 'millTargetPlayer', targetSeatId: 2, count: 2,
        repeatWhileMilledCardsShareColor: true }],
      ['millTargetPlayer repeat no shared color', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":2}},"error":"The targeted player cannot mill cards right now."},{"op":"mill","players":{"seat":2},"amount":2,"repeatWhileMilledCardsShareColor":true,"error":"The targeted player cannot mill cards right now."}]}, colored, null, { type: 'millTargetPlayer', targetSeatId: 2, count: 2,
        repeatWhileMilledCardsShareColor: true }],
      ['millTargetPlayer missing', {"type":"effectProgram","targetSeatId":8,"targets":[{"seatId":"targetSeat"}],"program":[{"do":"require","condition":{"playerExists":{"seat":{"slot":"targetSeatId"}}},"error":"The targeted player cannot mill cards right now."},{"op":"mill","players":{"seat":{"slot":"targetSeatId"}},"amount":2,"error":"The targeted player cannot mill cards right now."}]}, null, null, { type: 'millTargetPlayer', targetSeatId: 8, count: 2 }],
      ['millTargetPlayer mill bonus', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":1}},"error":"The targeted player cannot mill cards right now."},{"op":"mill","players":{"seat":1},"amount":1,"error":"The targeted player cannot mill cards right now."}]}, waterCrystal, null, { type: 'millTargetPlayer', targetSeatId: 1, count: 1 }],
      ['millTargetPlayer sarcophagus', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":2}},"error":"The targeted player cannot mill cards right now."},{"op":"mill","players":{"seat":2},"amount":1,"error":"The targeted player cannot mill cards right now."}]}, sarcophagus, null, { type: 'millTargetPlayer', targetSeatId: 2, count: 1 }],
      ['millTargetPlayers', {"type":"effectProgram","program":[{"op":"mill","players":{"set":"all","where":{"seats":[2,3]}},"amount":1,"error":"The targeted player cannot mill cards right now."}]}, null, null, { type: 'millTargetPlayers', targetSeatIds: [2, 3], count: 1 }],
      ['millTargetPlayers graveyard count', {"type":"effectProgram","program":[{"op":"mill","players":{"set":"all","where":{"seats":[1,2]}},"amount":{"graveyardSize":"subject"},"error":"The targeted player cannot mill cards right now."}]}, (t) => { t.seats[0].graveyardCards = [card('gy-c', 'Old C', 'Instant')] }, null, { type: 'millTargetPlayers', targetSeatIds: [1, 2], count: 'targetGraveyardCount' }],
      ['millTargetPlayers skips eliminated', {"type":"effectProgram","program":[{"op":"mill","players":{"set":"all","where":{"seats":[2,3]}},"amount":1,"error":"The targeted player cannot mill cards right now."}]}, (t) => { t.seats[1].isEliminated = true }, null, { type: 'millTargetPlayers', targetSeatIds: [2, 3], count: 1 }],
      ['millTargetPlayers unresolved', {"type":"effectProgram","targetSeatIds":"targetSeats","program":[{"do":"require","condition":{"filled":"targetSeatIds"},"error":"The targeted players for this effect are unavailable."},{"op":"mill","players":{"set":"all","where":{"seats":{"slot":"targetSeatIds"}}},"amount":1,"error":"The targeted player cannot mill cards right now."}]}, null, null, { type: 'millTargetPlayers', targetSeatIds: 'targetSeats', count: 1 }],
      ['millEachPlayer', {
        type: 'effectProgram',
        program: [
          {
            op: 'mill',
            players: { set: 'all', seatedOnly: true },
            amount: 1,
            error: 'The targeted player cannot mill cards right now.',
          },
        ],
      }, (t) => { delete t.seats[2].resumeToken }, null, { type: 'millEachPlayer', count: 1 }],
      ['millEachOpponent', {
        type: 'effectProgram',
        program: [
          {
            op: 'mill',
            players: 'opponents',
            amount: 2,
            error: 'The player library or graveyard is unavailable.',
          },
        ],
      }, null, null, { type: 'millEachOpponent', count: 2 }],
      ['millEachOpponent hand size', {
        type: 'effectProgram',
        program: [
          {
            op: 'mill',
            players: 'opponents',
            amount: { handSize: 'subject' },
            error: 'The player library or graveyard is unavailable.',
          },
        ],
      }, null, null, { type: 'millEachOpponent', count: 'handSize' }],
      ['addEnergyCounters', {"type":"effectProgram","program":[{"op":"addEnergy","players":"you","amount":3}]}, null, null, { type: 'addEnergyCounters', seatId: 'controller', amount: 3 }],
      ['addEnergyCounters other seat', {"type":"effectProgram","program":[{"op":"addEnergy","players":{"seat":2},"amount":2}]}, (t) => { t.seats[1].energyCounters = 4 }, null, { type: 'addEnergyCounters', seatId: 2, amount: 2 }],
      ['addEnergyCounters missing seat', {"type":"effectProgram","program":[{"op":"addEnergy","players":{"seat":9},"amount":2}]}, null, null, { type: 'addEnergyCounters', seatId: 9, amount: 2 }],
      ['addEnergyCounters over limit', {"type":"effectProgram","program":[{"op":"addEnergy","players":"you","amount":2}]}, (t) => { t.seats[0].energyCounters = 998 }, null, { type: 'addEnergyCounters', seatId: 'controller', amount: 2 }],
      ['addEnergyCounters replacements', {"type":"effectProgram","program":[{"op":"addEnergy","players":"you","amount":2}]}, (t) => {
        t.seats[0].battlefieldCards.push(card('generatorium', 'Izzet Generatorium', 'Artifact', {
          oracle_text: "If you would get one or more {E} (energy counters), you get that many plus one {E} instead.\n{T}: Draw a card. Activate only if you've paid or lost four or more {E} this turn.",
        }),
          card('refinery', 'Aether Refinery', 'Artifact', {
            oracle_text: 'If you would get one or more {E} (energy counters), you get twice that many {E} instead.\n{T}: You get {E}, then you may pay one or more {E}. If you do, create an X/X black Aetherborn creature token, where X is the amount of {E} paid this way.',
          }))
      }, null, { type: 'addEnergyCounters', seatId: 'controller', amount: 2 }],
      ['addPlusOneCounters', {"targetCardId":"bear","amount":2,"type":"effectProgram","clause":"addPlusOneCounters","targeted":false,"program":[{"op":"addCounters","objects":{"card":"bear","where":{"types":["Creature"]}},"counterType":"+1/+1","amount":2}]}],
      ['addPlusOneCounters source', {"targetCardId":"sourceCard","amount":1,"type":"effectProgram","clause":"addPlusOneCounters","targeted":false,"program":[{"op":"addCounters","objects":{"source":true,"where":{"types":["Creature"]}},"counterType":"+1/+1","amount":1}]},
        (t) => { t.stack.sourceCardId = 'golem' }],
      ['addPlusOneCounters noncreature', {"targetCardId":"source","amount":1,"type":"effectProgram","clause":"addPlusOneCounters","targeted":false,"program":[{"op":"addCounters","objects":{"card":"source","where":{"types":["Creature"]}},"counterType":"+1/+1","amount":1}]}],
      ['addPlusOneCounters zero', {"targetCardId":"bear","amount":0,"type":"effectProgram","clause":"addPlusOneCounters","targeted":false,"program":[{"op":"addCounters","objects":{"card":"bear","where":{"types":["Creature"]}},"counterType":"+1/+1","amount":0}]}],
      ['addPlusOneCounters cap', {"targetCardId":"bear","amount":5,"type":"effectProgram","clause":"addPlusOneCounters","targeted":false,"program":[{"op":"addCounters","objects":{"card":"bear","where":{"types":["Creature"]}},"counterType":"+1/+1","amount":5}]},
        (t) => { t.seats[0].battlefieldCards[1].plusOneCounters = 997 }],
      ['addPlusOneCounters mentor', {"targetCardId":"elf","amount":1,"mentorSourceCardId":"bear","type":"effectProgram","clause":"addPlusOneCounters","targeted":false,"program":[{"op":"addCounters","objects":{"card":"elf","where":{"types":["Creature"]}},"counterType":"+1/+1","amount":1,"mentorSourceCardId":"bear"}]}],
      ['addPlusOneCountersToTarget', {"targetCardId":"targetCard","amount":3,"type":"effectProgram","clause":"addPlusOneCountersToTarget","targets":[{"cardId":"targetCard"}],"program":[{"op":"addCounters","objects":{"card":{"slot":"targetCardId"},"where":{"types":["Creature"]}},"counterType":"+1/+1","amount":3}]},
        (t) => { t.stack.targetCardId = 'elf' }],
      ['addPlusOneCountersToTarget missing', {"targetCardId":"nothing","amount":3,"type":"effectProgram","clause":"addPlusOneCountersToTarget","targets":[{"cardId":"targetCard"}],"program":[{"op":"addCounters","objects":{"card":{"slot":"targetCardId"},"where":{"types":["Creature"]}},"counterType":"+1/+1","amount":3}]}, null, null, { type: 'addPlusOneCountersToTarget', targetCardId: 'nothing', amount: 3 }],
      ['adaptCreature', {"type":"effectProgram","program":[{"op":"addCounters","objects":{"card":"bear","where":{"allOf":[{"counters":{"type":"+1/+1","count":{"eq":0}}},{"types":["Creature"]}]}},"counterType":"+1/+1","amount":2}]}, null, null, { type: 'adaptCreature', targetCardId: 'bear', amount: 2 }],
      ['adaptCreature has counters', {"type":"effectProgram","program":[{"op":"addCounters","objects":{"card":"bear","where":{"allOf":[{"counters":{"type":"+1/+1","count":{"eq":0}}},{"types":["Creature"]}]}},"counterType":"+1/+1","amount":2}]}, (t) => { t.seats[0].battlefieldCards[1].plusOneCounters = 1 }, null, { type: 'adaptCreature', targetCardId: 'bear', amount: 2 }],
      ['monstrosity', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"bear"},"match":{"monstrous":false}},"then":[{"op":"designate","objects":{"card":"bear"},"designation":"monstrous"},{"op":"addCounters","objects":{"card":"bear","where":{"types":["Creature"]}},"counterType":"+1/+1","amount":3}]}]}, null, null, { type: 'monstrosity', targetCardId: 'bear', amount: 3 }],
      ['monstrosity already monstrous', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"bear"},"match":{"monstrous":false}},"then":[{"op":"designate","objects":{"card":"bear"},"designation":"monstrous"},{"op":"addCounters","objects":{"card":"bear","where":{"types":["Creature"]}},"counterType":"+1/+1","amount":3}]}]}, (t) => { t.seats[0].battlefieldCards[1].isMonstrous = true }, null, { type: 'monstrosity', targetCardId: 'bear', amount: 3 }],
      ['monstrosity noncreature', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"source"},"match":{"monstrous":false}},"then":[{"op":"designate","objects":{"card":"source"},"designation":"monstrous"},{"op":"addCounters","objects":{"card":"source","where":{"types":["Creature"]}},"counterType":"+1/+1","amount":3}]}]}, null, null, { type: 'monstrosity', targetCardId: 'source', amount: 3 }],
    ]
  })(),
  ...(() => {
    const room = (t) => {
      t.seats[0].battlefieldCards.push(card('room', 'Test Room', 'Enchantment — Room', {
        card_faces: [{ name: 'Door A', type_line: 'Enchantment — Room' }, { name: 'Door B', type_line: 'Enchantment — Room' }],
        unlockedRoomDoors: [0],
      }))
    }
    const equipment = (t) => {
      t.seats[0].battlefieldCards[0].type_line = 'Artifact — Equipment'
      t.seats[0].battlefieldCards[0].resolvedXValue = 2
    }
    const germ = { type: 'createTokenAndAttachSource', tokenName: 'Phyrexian Germ',
      tokenDefinition: { typeLine: 'Token Creature — Phyrexian Germ', power: 0, toughness: 0, colors: ['B'], keywords: [] } }
    // The program for a legacy createTokenAndAttachSource (kept as the row's baseline).
    const attached = (name, legacy, setup) => [name, { type: 'effectProgram', program: [{ op: 'createAttachedToken',
      token: { name: legacy.tokenName, typeLine: legacy.tokenDefinition.typeLine, power: legacy.tokenDefinition.power,
        toughness: legacy.tokenDefinition.toughness,
        ...(legacy.tokenDefinition.colors !== undefined ? { colors: legacy.tokenDefinition.colors } : {}),
        ...(legacy.tokenDefinition.keywords !== undefined ? { keywords: legacy.tokenDefinition.keywords } : {}) },
      ...(legacy.initialPlusOneCountersFromSourceX ? { countersFromSourceX: true } : {}) }] }, setup ?? null, null, legacy]
    return [
      ['unlockRoomDoor', {"type":"effectProgram","program":[{"op":"unlockDoor","objects":{"card":"room"},"door":1}]}, room, null, { type: 'unlockRoomDoor', targetCardId: 'room', doorIndex: 1 }],
      ['unlockRoomDoor already unlocked', {"type":"effectProgram","program":[{"op":"unlockDoor","objects":{"card":"room"},"door":0}]}, room, null, { type: 'unlockRoomDoor', targetCardId: 'room', doorIndex: 0 }],
      ['unlockRoomDoor not a room', {"type":"effectProgram","program":[{"op":"unlockDoor","objects":{"card":"bear"},"door":1}]}, null, null, { type: 'unlockRoomDoor', targetCardId: 'bear', doorIndex: 1 }],
      attached('createTokenAndAttachSource', germ, equipment),
      attached('createTokenAndAttachSource string stats', { ...germ, tokenName: 'Dwarf',
        tokenDefinition: { typeLine: 'Token Creature — Dwarf', power: '2', toughness: '2', colors: ['red'] } }, equipment),
      attached('createTokenAndAttachSource X counters', { ...germ, initialPlusOneCountersFromSourceX: true }, equipment),
      attached('createTokenAndAttachSource not equipment', germ),
      ['investigate', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The player investigating cannot create Clue tokens right now."},{"op":"createTokens","token":{"name":"Clue","typeLine":"Token Artifact — Clue","colors":[],"keywords":[],"oracleText":"{2}, Sacrifice this token: Draw a card."},"amount":2}]}, null, null, { type: 'investigate', count: 2 }],
      ['investigate missing controller', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The player investigating cannot create Clue tokens right now."},{"op":"createTokens","token":{"name":"Clue","typeLine":"Token Artifact — Clue","colors":[],"keywords":[],"oracleText":"{2}, Sacrifice this token: Draw a card."},"amount":1}]}, (t) => { t.seats[0].isEliminated = true }, null, { type: 'investigate', count: 1 }],
      ['shuffleLibrary', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The library to shuffle is unavailable."},{"op":"shuffle","players":"you","error":"The library to shuffle is unavailable."}]}, null, null, { type: 'shuffleLibrary', seatId: 'controller' }],
      ['shuffleLibrary other seat', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":2}},"error":"The library to shuffle is unavailable."},{"op":"shuffle","players":{"seat":2},"error":"The library to shuffle is unavailable."}]}, null, null, { type: 'shuffleLibrary', seatId: 2 }],
      ['shuffleLibrary missing seat', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":9}},"error":"The library to shuffle is unavailable."},{"op":"shuffle","players":{"seat":9},"error":"The library to shuffle is unavailable."}]}, null, null, { type: 'shuffleLibrary', seatId: 9 }],
      ['exileAllGraveyards', { type: 'effectProgram', program: [{ op: 'exileGraveyard', players: 'all' }] }, (t) => {
        t.seats[0].graveyardCards = [card('gy-1', 'Old One', 'Instant')]
        t.seats[1].graveyardCards = [card('gy-2', 'Old Two', 'Sorcery', { ownerSeatId: 2 })]
      }, null, { type: 'exileAllGraveyards' }],
      ['noOp', { type: 'effectProgram', program: [] }, null, null, { type: 'noOp' }],
    ]
  })(),
  ...(() => {
    const spell = (extra = {}) => (t) => {
      t.below.push({ id: 'spell-1', kind: 'spell', controllerSeatId: 2, ownerSeatId: 2, sourceCardId: 'bolt',
        label: 'Bolt', targets: [], instructions: [],
        cardSnapshot: card('bolt', 'Lightning Bolt', 'Instant', { ownerSeatId: 2, ...extra }) })
    }
    const graveyard = (t) => {
      t.seats[1].graveyardCards = [card('gy-bear', 'Dead Bear', 'Creature — Bear', { ownerSeatId: 2 }),
        card('gy-token', 'Dead Token', 'Creature — Soldier', { ownerSeatId: 2, isToken: true })]
    }
    const move = (destination, cardId = 'gy-bear') => ({ type: 'moveTargetGraveyardCard', targetCardId: cardId,
      targetFilter: 'creature', destination })
    // The program the producers write (batch I.183).
    const moveProgram = (destination, cardId = 'gy-bear') => ({ type: 'effectProgram', targetCardId: cardId,
      targets: [{ cardId: 'targetCard', zone: 'graveyard', requireLandGraveyardFilter: 'creature' }],
      program: [{ op: 'moveGraveyardCard', card: { slot: 'targetCardId' }, to: destination }] })
    return [
      ['regeneratePermanent', {"type":"effectProgram","program":[{"op":"regenerate","objects":{"card":"bear"}}]}, null, null, { type: 'regeneratePermanent', targetCardId: 'bear' }],
      ['regeneratePermanent source', {"type":"effectProgram","program":[{"op":"regenerate","objects":{"source":true}}]}, (t) => { t.stack.sourceCardId = 'golem'; t.seats[0].battlefieldCards[2].regenerationShields = 2 }, null, { type: 'regeneratePermanent', targetCardId: 'sourceCard' }],
      ['regeneratePermanent missing', {"type":"effectProgram","program":[{"op":"regenerate","objects":{"card":"nothing"}}]}, null, null, { type: 'regeneratePermanent', targetCardId: 'nothing' }],
      ['preventNextDamageToTarget creature', {"type":"effectProgram","program":[{"op":"preventDamage","objects":{"card":"bear"},"amount":3}]}, null, null, { type: 'preventNextDamageToTarget', targetCardId: 'bear', amount: 3 }],
      ['preventNextDamageToTarget controller', {"type":"effectProgram","program":[{"op":"preventDamage","players":"you","amount":2}]}, null, null, { type: 'preventNextDamageToTarget', targetSeatId: 'controller', amount: 2 }],
      ['preventNextDamageToTarget seat', {"type":"effectProgram","program":[{"op":"preventDamage","players":{"seat":2},"amount":1}]}, null, null, { type: 'preventNextDamageToTarget', targetSeatId: 2, amount: 1 }],
      ['preventNextDamageToTarget missing', {"type":"effectProgram","program":[{"op":"preventDamage","objects":{"card":"nothing"},"amount":1}]}, null, null, { type: 'preventNextDamageToTarget', targetCardId: 'nothing', amount: 1 }],
      ['preventNextDamageToTarget eliminated', {"type":"effectProgram","program":[{"op":"preventDamage","players":{"seat":3},"amount":1}]}, (t) => { t.seats[2].isEliminated = true }, null, { type: 'preventNextDamageToTarget', targetSeatId: 3, amount: 1 }],
      ['counterStackObject', {"stackObjectId":"spell-1","type":"effectProgram","clause":"counterStackObject","program":[{"op":"counter","stackObject":"spell-1"}]}, spell()],
      ['counterStackObject cant be countered', {"stackObjectId":"spell-1","type":"effectProgram","clause":"counterStackObject","program":[{"op":"counter","stackObject":"spell-1"}]},
        spell({ cantBeCountered: true })],
      ['counterStackObject copy', {"stackObjectId":"spell-1","type":"effectProgram","clause":"counterStackObject","program":[{"op":"counter","stackObject":"spell-1"}]},
        (t) => { spell()(t); t.below[0].spellCopy = true }],
      ['counterStackObject missing', {"stackObjectId":"nothing","type":"effectProgram","clause":"counterStackObject","program":[{"op":"counter","stackObject":{"slot":"stackObjectId"}}]}, null, null, { type: 'counterStackObject', stackObjectId: 'nothing' }],
      ['moveTargetGraveyardCard hand', moveProgram('hand'), graveyard, null, move('hand')],
      ['moveTargetGraveyardCard library top', moveProgram('libraryTop'), graveyard, null, move('libraryTop')],
      ['moveTargetGraveyardCard library bottom', moveProgram('libraryBottom'), graveyard, null, move('libraryBottom')],
      ['moveTargetGraveyardCard battlefield', moveProgram('battlefield'), graveyard, null, move('battlefield')],
      ['moveTargetGraveyardCard token', moveProgram('hand', 'gy-token'), graveyard, null, move('hand', 'gy-token')],
      ['moveTargetGraveyardCard owner gone', moveProgram('hand'), (t) => { graveyard(t); t.seats[1].isEliminated = true }, null, move('hand')],
    ]
  })(),
  ...(() => {
    const graveyard = (t) => {
      t.seats[0].graveyardCards = [
        card('gy-wolf', 'Dead Wolf', 'Creature — Wolf', { power: '2', toughness: '2', cmc: 2 }),
        card('gy-relic', 'Old Relic', 'Artifact', { cmc: 5 }),
        card('gy-spell', 'Old Spell', 'Sorcery', { cmc: 1 }),
        card('gy-token', 'Dead Token', 'Creature — Soldier', { isToken: true }),
      ]
    }
    const equipment = (t) => { graveyard(t); t.seats[0].battlefieldCards[0].type_line = 'Artifact — Equipment' }
    const creatureLegacy = (extra) => ({ type: 'returnCreatureCardFromGraveyard', targetCardId: 'gy-wolf', ...extra })
    const creature = (extra = {}) => ({ type: 'effectProgram', program: [{ op: 'returnCreatureFromGraveyard',
      card: extra.targetCardId ?? 'gy-wolf', ...(extra.subtype ? { subtype: extra.subtype } : {}),
      ...(extra.finality ? { finality: true } : {}), ...(extra.attachSource ? { attachSource: true } : {}) }] })
    const toHand = (extra) => ({ type: 'returnCardFromGraveyardToHand', targetCardId: 'gy-wolf', ...extra })
    return [
      ['returnCreatureCardFromGraveyard', creature(), graveyard, null, creatureLegacy()],
      ['returnCreatureCardFromGraveyard subtype and finality', creature({ subtype: 'Zombie', finality: true }), graveyard, null, creatureLegacy({ subtype: 'Zombie', finality: true })],
      ['returnCreatureCardFromGraveyard attach source', creature({ attachSource: true }), equipment, null, creatureLegacy({ attachSource: true })],
      ['returnCreatureCardFromGraveyard noncreature', creature({ targetCardId: 'gy-relic' }), graveyard, null, creatureLegacy({ targetCardId: 'gy-relic' })],
      ['returnCreatureCardFromGraveyard token', creature({ targetCardId: 'gy-token' }), graveyard, null, creatureLegacy({ targetCardId: 'gy-token' })],
      ['returnCreatureCardFromGraveyard controller gone', creature(), (t) => { graveyard(t); t.seats[0].isEliminated = true }, null, creatureLegacy()],
      ['returnPermanentFromGraveyardUnderController', {"type":"effectProgram","program":[{"op":"returnPermanentFromGraveyard","card":"gy-relic"}]}, graveyard, null, { type: 'returnPermanentFromGraveyardUnderController', targetCardId: 'gy-relic' }],
      ['returnPermanentFromGraveyardUnderController declined', {"type":"effectProgram","program":[]}, graveyard, null, { type: 'returnPermanentFromGraveyardUnderController',
        targetCardId: 'gy-relic', choice: 'decline' }],
      ['returnPermanentFromGraveyardUnderController source', {"type":"effectProgram","program":[{"op":"returnPermanentFromGraveyard","card":"gy-relic"}]}, (t) => { graveyard(t); t.stack.sourceCardId = 'gy-relic' }, null, { type: 'returnPermanentFromGraveyardUnderController',
        targetCardId: 'sourceCard' }],
      ['returnCardFromGraveyardToHand', {"targetCardId":"gy-wolf","type":"effectProgram","clause":"returnCardFromGraveyardToHand","targeted":false,"program":[{"op":"returnGraveyardCardToHand","card":"gy-wolf"}]}, graveyard],
      ['returnCardFromGraveyardToHand filter match', {"targetCardId":"gy-spell","targetFilter":"instantOrSorcery","type":"effectProgram","clause":"returnCardFromGraveyardToHand","targeted":false,"program":[{"op":"returnGraveyardCardToHand","card":"gy-spell","cardTypes":"instantOrSorcery"}]}, graveyard],
      ['returnCardFromGraveyardToHand filter mismatch', {"targetCardId":"gy-wolf","targetFilter":"artifact","type":"effectProgram","clause":"returnCardFromGraveyardToHand","targets":[{"cardId":"targetCard","zone":"graveyard","requireArtifact":true}],"program":[{"op":"returnGraveyardCardToHand","card":{"slot":"targetCardId"},"cardTypes":"artifact"}]}, graveyard, null, toHand({ targetFilter: 'artifact' })],
      ['returnCardFromGraveyardToHand mana value', {"targetCardId":"gy-relic","targetManaValueAtMost":3,"type":"effectProgram","clause":"returnCardFromGraveyardToHand","targets":[{"cardId":"targetCard","zone":"graveyard","requireManaValueAtMost":3}],"program":[{"op":"returnGraveyardCardToHand","card":{"slot":"targetCardId"},"manaValueAtMost":3}]}, graveyard, null, toHand({ targetCardId: 'gy-relic', targetManaValueAtMost: 3 })],
      ['returnCardFromGraveyardToHand token', {"targetCardId":"gy-token","type":"effectProgram","clause":"returnCardFromGraveyardToHand","targets":[{"cardId":"targetCard","zone":"graveyard"}],"program":[{"op":"returnGraveyardCardToHand","card":{"slot":"targetCardId"}}]}, graveyard, null, toHand({ targetCardId: 'gy-token' })],
      ['returnSourceToHand', {"type":"effectProgram","program":[{"op":"move","objects":{"source":true},"to":"hand","reportDestination":true,"error":"The land owner is no longer at the table."}]}, null, null, { type: 'returnSourceToHand', sourceCardId: 'sourceCard' }],
      ['returnSourceToHand named', {"type":"effectProgram","program":[{"op":"move","objects":{"card":"forest"},"to":"hand","reportDestination":true,"error":"The land owner is no longer at the table."}]}, null, null, { type: 'returnSourceToHand', sourceCardId: 'forest' }],
      ['returnSourceToHand missing', {"type":"effectProgram","program":[{"op":"move","objects":{"card":"nothing"},"to":"hand","reportDestination":true,"error":"The land owner is no longer at the table."}]}, null, null, { type: 'returnSourceToHand', sourceCardId: 'nothing' }],
      ['returnSourceToHand opponent permanent', {"type":"effectProgram","program":[{"op":"move","objects":{"card":"opp-forest"},"to":"hand","reportDestination":true,"error":"The land owner is no longer at the table."}]}, null, null, { type: 'returnSourceToHand', sourceCardId: 'opp-forest' }],
      ['skipNextUntap', {"targetCardId":"elf","type":"effectProgram","clause":"skipNextUntap","targeted":false,"program":[{"op":"preventUntap","objects":{"card":"elf"}}]}],
      ['skipNextUntap missing', {"targetCardId":"nothing","type":"effectProgram","clause":"skipNextUntap","targets":[{"cardId":"targetCard","requireCreature":true}],"program":[{"op":"preventUntap","objects":{"card":{"slot":"targetCardId"}}}]}, null, null, { type: 'skipNextUntap', targetCardId: 'nothing' }],
      ['sacrificeSourcePermanent', { type: 'effectProgram', program: [{ op: 'sacrifice', objects: { source: true } }] }, null, null, { type: 'sacrificeSourcePermanent' }],
      ['sacrificeSourcePermanent gone', { type: 'effectProgram', program: [{ op: 'sacrifice', objects: { source: true } }] }, (t) => { t.stack.sourceCardId = 'nothing' }, null, { type: 'sacrificeSourcePermanent' }],
    ]
  })(),
  ['becomeMonarch', {"type":"effectProgram","program":[{"op":"playerDesignation","player":"you","designation":"monarch","error":"The ability controller can no longer become the monarch."}]}],
  ['becomeMonarch replaces monarch', {"type":"effectProgram","program":[{"op":"playerDesignation","player":"you","designation":"monarch","error":"The ability controller can no longer become the monarch."}]}, (t) => { t.turnState.monarchSeatId = 2 }],
  ['becomeMonarch controller gone', {"type":"effectProgram","program":[{"op":"playerDesignation","player":"you","designation":"monarch","error":"The ability controller can no longer become the monarch."}]}, (t) => { t.seats[0].isEliminated = true }],
  ['takeInitiative', {"type":"effectProgram","program":[{"op":"playerDesignation","player":{"seat":2},"designation":"initiative","error":"The player taking the initiative is no longer in the game."}]}],
  ['takeInitiative already', {"type":"effectProgram","program":[{"op":"playerDesignation","player":{"seat":1},"designation":"initiative","error":"The player taking the initiative is no longer in the game."}]}, (t) => { t.turnState.initiativeSeatId = 1 }],
  ['takeInitiative missing', {"type":"effectProgram","program":[{"op":"playerDesignation","player":{"seat":9},"designation":"initiative","error":"The player taking the initiative is no longer in the game."}]}],
  ['startYourEngines', {
    type: 'effectProgram',
    program: [
      {
        do: 'require',
        condition: { playerExists: 'you' },
        error: 'The player starting their engines is no longer in the game.',
      },
      { op: 'speed', players: 'you', change: 'start' },
    ],
  }],
  ['startYourEngines already fast', {
    type: 'effectProgram',
    program: [
      {
        do: 'require',
        condition: { playerExists: 'you' },
        error: 'The player starting their engines is no longer in the game.',
      },
      { op: 'speed', players: 'you', change: 'start' },
    ],
  }, (t) => { t.seats[0].speed = 3 }],
  ['startYourEngines controller gone', {
    type: 'effectProgram',
    program: [
      {
        do: 'require',
        condition: { playerExists: 'you' },
        error: 'The player starting their engines is no longer in the game.',
      },
      { op: 'speed', players: 'you', change: 'start' },
    ],
  }, (t) => { t.seats[0].isEliminated = true }],
  ['advanceSpeed', {
    type: 'effectProgram',
    program: [
      {
        do: 'require',
        condition: { playerExists: 'you' },
        error: 'The player advancing speed is no longer in the game.',
      },
      { op: 'speed', players: 'you', change: 'advance' },
    ],
  }, (t) => { t.seats[0].speed = 1 }],
  ['advanceSpeed twice this turn', {
    type: 'effectProgram',
    program: [
      {
        do: 'require',
        condition: { playerExists: 'you' },
        error: 'The player advancing speed is no longer in the game.',
      },
      { op: 'speed', players: 'you', change: 'advance' },
    ],
  },
    (t) => { t.seats[0].speed = 1; t.turnState.speedAdvancedSeatIdsThisTurn = [1] }],
  ['advanceSpeed at maximum', {
    type: 'effectProgram',
    program: [
      {
        do: 'require',
        condition: { playerExists: 'you' },
        error: 'The player advancing speed is no longer in the game.',
      },
      { op: 'speed', players: 'you', change: 'advance' },
    ],
  }, (t) => { t.seats[0].speed = 4 }],
  ['scheduleExtraTurn', {"type":"effectProgram","program":[{"op":"extraTurn","players":"you"}]}],
  ['scheduleExtraTurn queue full', {"type":"effectProgram","program":[{"op":"extraTurn","players":"you"}]}, (t) => { t.turnState.extraTurnSeatIds = Array(10).fill(2) }],
  ['giveControlOfSourceToTargetPlayer', {"type":"effectProgram","program":[{"op":"giveControl","objects":{"source":true},"to":{"seat":2}}]}],
  ['giveControlOfSourceToTargetPlayer to controller', {"type":"effectProgram","program":[{"op":"giveControl","objects":{"source":true},"to":"you"}]}],
  ['giveControlOfSourceToTargetPlayer eliminated', {"type":"effectProgram","program":[{"op":"giveControl","objects":{"source":true},"to":{"seat":3}}]}, (t) => { t.seats[2].isEliminated = true }],
  ['transferPermanentControl', {"type":"effectProgram","program":[{"op":"giveControl","objects":{"card":"golem"},"to":{"seat":2},"untap":true}]}],
  ['transferPermanentControl keep tapped', {"type":"effectProgram","program":[{"op":"giveControl","objects":{"card":"golem"},"to":{"seat":2}}]}],
  ['transferPermanentControl player to right', {"type":"effectProgram","program":[{"op":"giveControl","objects":{"source":true},"to":"playerToRight","untap":true}]}],
  ['transferPermanentControl right skips unseated', {"type":"effectProgram","program":[{"op":"giveControl","objects":{"source":true},"to":"playerToRight","untap":true}]}, (t) => { delete t.seats[2].resumeToken }],
  ['transferPermanentControl missing', {"type":"effectProgram","program":[{"op":"giveControl","objects":{"card":"nothing"},"to":{"seat":2},"untap":true}]}],
  ['removeDepletionCounter', {"type":"effectProgram","program":[{"op":"removeCounters","objects":{"card":"forest"},"counterType":"depletion","amount":1}]}, (t) => { t.seats[0].battlefieldCards[4].depletionCounters = 2 }],
  ['removeDepletionCounter last', {"type":"effectProgram","program":[{"op":"removeCounters","objects":{"card":"forest"},"counterType":"depletion","amount":1}]}, (t) => { t.seats[0].battlefieldCards[4].depletionCounters = 1 }],
  ['removeDepletionCounter none', {"type":"effectProgram","program":[{"op":"removeCounters","objects":{"card":"forest"},"counterType":"depletion","amount":1}]}],
  ['doubleCountersOnPermanent', {"type":"effectProgram","program":[{"op":"doubleCounters","objects":{"card":"bear"}}]}, (t) => { Object.assign(t.seats[0].battlefieldCards[1], { plusOneCounters: 2, oilCounters: 1 }) }],
  ['doubleCountersOnPermanent one kind', {"type":"effectProgram","program":[{"op":"doubleCounters","objects":{"card":"bear"},"counterType":"+1/+1"}]}, (t) => { Object.assign(t.seats[0].battlefieldCards[1], { plusOneCounters: 2, oilCounters: 1 }); t.stack.targetCardId = 'bear' }],
  ['doubleCountersOnPermanent cap', {"type":"effectProgram","program":[{"op":"doubleCounters","objects":{"card":"bear"}}]}, (t) => { t.seats[0].battlefieldCards[1].plusOneCounters = 600 }],
  ['dealDamageToAllCreatures', {"amount":1,"type":"effectProgram","clause":"dealDamageToAllCreatures","program":[{"do":"forEach","objects":{"all":{"types":["Creature"]}},"bind":"creature","body":[{"op":"dealDamage","amount":1,"targetCardId":{"binding":"creature"}}]}]}],
  ['dealDamageToAllCreatures lethal', {"amount":3,"type":"effectProgram","clause":"dealDamageToAllCreatures","program":[{"do":"forEach","objects":{"all":{"types":["Creature"]}},"bind":"creature","body":[{"op":"dealDamage","amount":3,"targetCardId":{"binding":"creature"}}]}]},
    (t) => { for (const seat of t.seats) for (const permanent of seat.battlefieldCards) Object.assign(permanent, { power: '2', toughness: '2' }) }],
  ['destroyNonlandPermanentsWithManaValue', {"type":"effectProgram","program":[{"op":"bindNumber","bind":"manaValue","amount":2},{"op":"destroy","objects":{"all":{"anyTypes":["Artifact","Battle","Creature","Enchantment","Planeswalker"],"manaValueIsBound":"manaValue"}}}]},
    (t) => { t.seats[0].battlefieldCards[1].cmc = 2; t.seats[1].battlefieldCards[0].cmc = 2; t.seats[0].battlefieldCards[4].cmc = 2 }],
  ['destroyNonlandPermanentsWithManaValue zero', {"type":"effectProgram","program":[{"op":"bindNumber","bind":"manaValue","amount":0},{"op":"destroy","objects":{"all":{"anyTypes":["Artifact","Battle","Creature","Enchantment","Planeswalker"],"manaValueIsBound":"manaValue"}}}]}],
  ['destroyNonlandPermanentsWithManaValue source counters', {"type":"effectProgram","program":[{"op":"bindNumber","bind":"manaValue","amount":{"counters":"charge","of":{"lookup":"battlefieldOrSnapshot"}}},{"op":"destroy","objects":{"all":{"anyTypes":["Artifact","Battle","Creature","Enchantment","Planeswalker"],"manaValueIsBound":"manaValue"}}}]},
    (t) => { t.seats[0].battlefieldCards[0].chargeCounters = 2; t.seats[0].battlefieldCards[1].cmc = 2 }],
  ['phaseOutPermanent', {"type":"effectProgram","program":[{"op":"phaseOut","objects":{"card":"bear","where":{"types":["Creature"]}}}]}],
  ['phaseOutPermanent noncreature required', {"type":"effectProgram","program":[{"op":"phaseOut","objects":{"card":"source","where":{"types":["Creature"]}}}]}],
  ['phaseOutPermanent any permanent', {"type":"effectProgram","program":[{"op":"phaseOut","objects":{"card":"sourceCard"},"phaseInWhenSourceUntapped":"source"}]}],
  ['phaseOutPermanent with attachment', {"type":"effectProgram","program":[{"op":"phaseOut","objects":{"card":"bear","where":{"types":["Creature"]}},"phaseInWhenSourceLeaves":"source"}]}, (t) => { t.seats[0].battlefieldCards[3].attachedToCardId = 'bear' }],
  ...(() => {
    const linked = (t) => {
      t.seats[1].exileCards = [card('linked-1', 'Linked One', 'Creature — Elf', { ownerSeatId: 2, exiledWithCardId: 'source' }),
        card('linked-2', 'Linked Two', 'Instant', { ownerSeatId: 2, exiledWithCardId: 'source', airbendCastPermission: true })]
    }
    const hideaway = (t) => {
      t.stack.cardSnapshot.hideawayCardId = 'hidden'
      t.seats[0].exileCards = [card('hidden', 'Hidden Card', 'Sorcery', { isHideawayFaceDown: true, hideawaySourceCardId: 'source' })]
    }
    return [
      ['exileTopCard', {"type":"effectProgram","program":[{"op":"exileFromLibrary","player":{"seat":2},"reason":"ingest"}]}, null, null, { type: 'exileTopCard', targetSeatId: 2 }],
      ['exileTopCard linked face down', {"type":"effectProgram","program":[{"op":"exileFromLibrary","player":"you","linkToSource":true,"faceDown":true,"reason":"ingest"}]}, null, null, { type: 'exileTopCard', targetSeatId: 'controller', exiledWithCardId: 'sourceCard', faceDown: true }],
      ['exileTopCard empty library', {"type":"effectProgram","program":[{"op":"exileFromLibrary","player":{"seat":2},"reason":"ingest"}]}, (t) => { t.seats[1].mainDeck = [] }, null, { type: 'exileTopCard', targetSeatId: 2 }],
      ['exileTopCard missing player', {"type":"effectProgram","program":[{"op":"exileFromLibrary","player":{"seat":9},"reason":"ingest"}]}, null, null, { type: 'exileTopCard', targetSeatId: 9 }],
      ['exileTargetCreatureUntilSourceLeaves', {"type":"effectProgram","program":[{"op":"exileUntilSourceLeaves","card":"elf"}]}, null, null, { type: 'exileTargetCreatureUntilSourceLeaves', targetCardId: 'elf' }],
      ['exileTargetCreatureUntilSourceLeaves artifact', {"type":"effectProgram","program":[{"op":"exileUntilSourceLeaves","card":"source","allowArtifact":true}]}, (t) => { t.stack.sourceCardId = 'golem' }, null, { type: 'exileTargetCreatureUntilSourceLeaves', targetCardId: 'source',
        allowArtifact: true }],
      ['exileTargetCreatureUntilSourceLeaves noncreature', {"type":"effectProgram","program":[{"op":"exileUntilSourceLeaves","card":"forest"}]}, null, null, { type: 'exileTargetCreatureUntilSourceLeaves', targetCardId: 'forest' }],
      ['exileTargetCreatureUntilSourceLeaves return others', {"type":"effectProgram","program":[{"op":"exileUntilSourceLeaves","card":"bear","returnOthers":true}]}, linked, null, { type: 'exileTargetCreatureUntilSourceLeaves', targetCardId: 'bear',
        returnOtherLinkedExileCardsWhenSuccessful: true }],
      ['returnAssociatedExileToHand first', {"type":"effectProgram","program":[{"op":"returnLinkedExileToHand","source":"source"}]}, linked, null, { type: 'returnAssociatedExileToHand', sourceCardId: 'sourceCard' }],
      ['returnAssociatedExileToHand all', {"type":"effectProgram","program":[{"op":"returnLinkedExileToHand","source":"source","all":true}]}, linked, null, { type: 'returnAssociatedExileToHand', sourceCardId: 'source', all: true }],
      ['returnAssociatedExileToHand none', {"type":"effectProgram","program":[{"op":"returnLinkedExileToHand","source":"source"}]}, null, null, { type: 'returnAssociatedExileToHand', sourceCardId: 'sourceCard' }],
      ['grantHideawayPlayPermission', {"type":"effectProgram","program":[{"op":"grantHideawayPlay","source":"source"}]}, hideaway, 'decline', { type: 'grantHideawayPlayPermission', sourceCardId: 'source' }],
      ['grantHideawayPlayPermission this turn', {"type":"effectProgram","program":[{"op":"grantHideawayPlay","source":"source","duration":"endOfCurrentTurn"}]}, hideaway, 'decline', { type: 'grantHideawayPlayPermission', sourceCardId: 'source',
        duration: 'endOfCurrentTurn' }],
      ['grantHideawayPlayPermission missing card', {"type":"effectProgram","program":[{"op":"grantHideawayPlay","source":"source"}]}, null, null, { type: 'grantHideawayPlayPermission', sourceCardId: 'source' }],
      ['grantSpellCastingPermission', {"type":"effectProgram","program":[{"op":"grantCastingPermission","scope":"allNonlandSpells","duration":"endOfCurrentTurn"}]}, null, null, { type: 'grantSpellCastingPermission', scope: 'allNonlandSpells', duration: 'endOfCurrentTurn' }],
      ['grantSpellCastingPermission graveyard', {"type":"effectProgram","program":[{"op":"grantCastingPermission","scope":"creatureSpells","duration":"game","graveyardSeatId":2,"anyColorMana":true}]}, null, null, { type: 'grantSpellCastingPermission', scope: 'creatureSpells', duration: 'game',
        graveyardSeatId: 2, anyColorMana: true }],
    ]
  })(),
  ...(() => {
    const spellSnapshot = { id: 'spell-1', kind: 'spell', controllerSeatId: 2, ownerSeatId: 2, sourceCardId: 'bolt',
      label: 'Bolt', targets: [{ seatId: 1 }], instructions: [{ type: 'gainLife', seatId: 'controller', amount: 1 }],
      cardSnapshot: card('bolt', 'Lightning Bolt', 'Instant', { ownerSeatId: 2, colors: ['R'] }) }
    const twinningStaff = (t) => {
      t.seats[0].battlefieldCards.push(card('staff', 'Twinning Staff', 'Artifact', {
        oracle_text: 'If you would copy a spell one or more times, instead copy it that many times plus an additional time. You may choose new targets for the additional copy.\n{7}, {T}: Copy target instant or sorcery spell you control. You may choose new targets for the copy.',
      }))
    }
    const artifactToken = (t) => {
      t.seats[0].battlefieldCards.push(card('clue-token', 'Clue', 'Token Artifact — Clue', { isToken: true }),
        card('helm', 'Worldwalker Helm', 'Artifact', {
          oracle_text: 'If you would create one or more artifact tokens, instead create those tokens plus an additional Map token. (It\'s an artifact with "{1}, {T}, Sacrifice this token: Target creature you control explores. Activate only as a sorcery.")\n{1}{U}, {T}: Create a token that\'s a copy of target artifact token you control.',
        }))
    }
    const copyCreature = (extra) => ({ type: 'copyCreatureToken', targetCardId: 'bear', additionalPlusOneCounters: 0, ...extra })
    return [
      ['copyStackObject', { type: 'effectProgram', program: [{ op: 'copyStackObject', source: spellSnapshot }] }, null, null, { type: 'copyStackObject', sourceStackObjectSnapshot: spellSnapshot }],
      ['copyStackObject twinning staff', { type: 'effectProgram', program: [{ op: 'copyStackObject', source: spellSnapshot }] }, twinningStaff, null, { type: 'copyStackObject', sourceStackObjectSnapshot: spellSnapshot }],
      ['copyStackObject count and new targets', { type: 'effectProgram', program: [{ op: 'copyStackObject', source: spellSnapshot, count: 2, mayChooseNewTargets: true }] }, null, null, { type: 'copyStackObject', sourceStackObjectSnapshot: spellSnapshot,
        copyCount: 2, mayChooseNewTargets: true }],
      ['copyStackObject ability', { type: 'effectProgram', program: [{ op: 'copyStackObject', source: { ...spellSnapshot, kind: 'activatedAbility', cardSnapshot: undefined } }] }, null, null, { type: 'copyStackObject', sourceStackObjectSnapshot: { ...spellSnapshot, kind: 'activatedAbility',
        cardSnapshot: undefined } }],
      ['copyPermanentToken', {"type":"effectProgram","program":[{"op":"createTokenCopy","of":"permanent","card":"source","targetFilter":"artifactOrEnchantment","makeLegendary":true}]}, null, null, { type: 'copyPermanentToken', targetCardId: 'source', targetFilter: 'artifactOrEnchantment',
        targetController: 'controller' }],
      ['copyPermanentToken not legendary', {"type":"effectProgram","program":[{"op":"createTokenCopy","of":"permanent","card":"source","targetFilter":"artifactOrEnchantment","makeLegendary":false}]}, null, null, { type: 'copyPermanentToken', targetCardId: 'source', targetFilter: 'artifactOrEnchantment',
        targetController: 'controller', makeLegendary: false }],
      ['copyPermanentToken artifact token with helm', {"type":"effectProgram","program":[{"op":"createTokenCopy","of":"permanent","card":"clue-token","targetFilter":"artifactToken","makeLegendary":true}]}, artifactToken, null, { type: 'copyPermanentToken', targetCardId: 'clue-token',
        targetFilter: 'artifactToken', targetController: 'controller' }],
      ['copyPermanentToken wrong filter', {"type":"effectProgram","program":[{"op":"createTokenCopy","of":"permanent","card":"bear","targetFilter":"token","makeLegendary":true}]}, null, null, { type: 'copyPermanentToken', targetCardId: 'bear', targetFilter: 'token',
        targetController: 'controller' }],
      ['copyCreatureToken', {"type":"effectProgram","program":[{"op":"createTokenCopy","of":"creature","card":"bear","plusOneCounters":1}]}, null, null, copyCreature({ additionalPlusOneCounters: 1 })],
      ['copyCreatureToken declined', {"type":"effectProgram","program":[]}, null, null, copyCreature({ optionalAction: true, choice: 'decline' })],
      ['copyCreatureToken sacrifice source', {"type":"effectProgram","program":[{"op":"createTokenCopy","of":"creature","card":"bear","plusOneCounters":0,"sacrificeSource":true,"makeNonlegendary":true,"addKeywords":["Haste"]}]}, null, null, copyCreature({ sacrificeSource: true, makeNonlegendary: true, addKeywords: ['Haste'] })],
      ['copyCreatureToken exile next end step', {"type":"effectProgram","program":[{"op":"createTokenCopy","of":"creature","card":"bear","plusOneCounters":0,"temporaryKeywords":["Haste"],"exileAtNextEndStep":true}]}, null, null, copyCreature({ exileAtNextEndStep: true, temporaryKeywords: ['Haste'] })],
      ['copyCreatureToken opponent creature', {"type":"effectProgram","program":[{"op":"createTokenCopy","of":"creature","card":"elf","plusOneCounters":0,"targetController":"any","sacrificeAtNextEndStep":true}]}, null, null, copyCreature({ targetCardId: 'elf', targetController: 'any', sacrificeAtNextEndStep: true })],
    ]
  })(),
  ...(() => {
    const mana = (t) => {
      t.seats[0].manaCounters.colorless = 3
      t.seats[0].manaCounters.blue = 1
      t.seats[0].battlefieldCards[0].rotation = 90
    }
    const pay = (extra) => ({ type: 'optionalManaPayment', seatId: 1, amount: 2, sourceCardId: 'sourceCard', ...extra })
    // The program for a legacy payment instruction (its fields filled as the
    // trigger would fill them).
    const program = ({ type: _type, artifactSnapshot: snapshot, targetCardId, ...fields }) => ({
      ...optionalManaPaymentProgram(fields),
      ...(snapshot ? { eventCardSnapshot: snapshot } : {}), ...(targetCardId ? { targetCardId } : {}) })
    const row = (name, instructions, setup, answer) => [name,
      Array.isArray(instructions) ? instructions.map((item) => item.type === 'optionalManaPayment' ? program(item) : item) : program(instructions),
      setup ?? null, answer ?? null, instructions]
    const artifactSnapshot = card('relic-copy', 'Copied Relic', 'Artifact', { chargeCounters: 2 })
    return [
      row('optionalManaPayment untap source paid', pay(), mana, 'pay'),
      row('optionalManaPayment untap source declined', pay(), mana, 'decline'),
      row('optionalManaPayment untap other permanent', pay({ sourceCardId: 'golem' }), mana, 'pay'),
      row('optionalManaPayment colored draw', pay({ color: 'blue', amount: 1, paymentEffect: 'drawCard' }), mana, 'pay'),
      row('optionalManaPayment mana cost draw and lose life', pay({ manaCost: { generic: 1, blue: 1 },
        paymentEffect: 'drawCardAndLoseLife', lifeLossAmount: 2 }), mana, 'pay'),
      row('optionalManaPayment gain life', pay({ paymentEffect: 'gainLife', lifeGainAmount: 3 }), mana, 'pay'),
      row('optionalManaPayment create tokens', pay({ paymentEffect: 'createTokens', tokenName: 'Soldier', tokenCount: 2,
        tokenDefinition: { typeLine: 'Token Creature — Soldier', power: 1, toughness: 1, colors: ['W'], keywords: [] } }),
      mana, 'pay'),
      row('optionalManaPayment unblockable', pay({ paymentEffect: 'grantUnblockableToTarget', targetCardId: 'bear' }), mana, 'pay'),
      row('optionalManaPayment no effect', pay({ paymentEffect: 'noEffect' }), mana, 'pay'),
      row('optionalManaPayment cannot pay declined', pay({ amount: 9 }), mana, 'decline'),
      row('optionalManaPayment pay skips rest', [pay({ paySkipsRemainingInstructions: true }),
        {"type":"effectProgram","label":"Gain life.","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The target player cannot gain life right now."},{"op":"gainLife","players":"you","amount":5}]}], mana, 'pay'),
      row('optionalManaPayment decline keeps rest', [pay({ paySkipsRemainingInstructions: true }),
        {"type":"effectProgram","label":"Gain life.","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The target player cannot gain life right now."},{"op":"gainLife","players":"you","amount":5}]}], mana, 'decline'),
      row('optionalManaPayment decline skips rest', [pay({ paymentEffect: 'noEffect', declineRemainingInstructions: true }),
        {"type":"effectProgram","label":"Gain life.","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The target player cannot gain life right now."},{"op":"gainLife","players":"you","amount":5}]}], mana, 'decline'),
      row('optionalManaPayment sacrifice if declined', pay({ paymentEffect: 'noEffect', sacrificeSourceIfDeclined: true }),
        mana, 'decline'),
      row('optionalManaPayment payer gone', pay({ seatId: 2 }), (t) => { mana(t); t.seats[1].isEliminated = true }),
      row('optionalManaPayment schedule draw', pay({ paymentEffect: 'scheduleDrawAtNextEndStep' }), mana, 'pay'),
      row('optionalManaPayment schedule artifact copy', pay({ paymentEffect: 'scheduleArtifactCopy', artifactSnapshot }), mana, 'pay'),
      ['createArtifactTokenCopy snapshot', { type: 'effectProgram', program: [{ op: 'copyArtifactAsToken', snapshot: artifactSnapshot }] }, null, null, { type: 'createArtifactTokenCopy', artifactSnapshot }],
      ['createArtifactTokenCopy source', {"type":"effectProgram","program":[{"op":"copyArtifactAsToken","fromSource":true}]}, null, null, { type: 'createArtifactTokenCopy', artifactSnapshot: 'sourceCard' }],
      ['createArtifactTokenCopy for target seat', {"type":"effectProgram","program":[{"op":"copyArtifactAsToken","for":{"seat":2},"fromSource":true}]}, (t) => { t.stack.targetSeatId = 2 }, null, { type: 'createArtifactTokenCopy', artifactSnapshot: 'sourceCard',
        targetSeatId: 'targetSeat' }],
      ['createArtifactTokenCopy not an artifact', { type: 'effectProgram', program: [{ op: 'copyArtifactAsToken', snapshot: card('not-artifact', 'Bear', 'Creature — Bear') }] }, null, null, { type: 'createArtifactTokenCopy',
        artifactSnapshot: card('not-artifact', 'Bear', 'Creature — Bear') }],
    ]
  })(),
  ...(() => {
    const stats = (t) => {
      for (const seat of t.seats) for (const permanent of seat.battlefieldCards) Object.assign(permanent, { power: '2', toughness: '2' })
    }
    const soldier = { typeLine: 'Token Creature — Soldier', power: 1, toughness: 1, colors: ['W'], keywords: [] }
    return [
      ['destroyAllCreatures', {"type":"effectProgram","clause":"destroyAllCreatures","program":[{"do":"forEach","objects":{"all":{"types":["Creature"]}},"bind":"creature","body":[{"op":"destroy","objects":{"binding":"creature"},"creaturesOnly":true}]}]}],
      ['destroyAllCreatures with indestructible', {"type":"effectProgram","clause":"destroyAllCreatures","program":[{"do":"forEach","objects":{"all":{"types":["Creature"]}},"bind":"creature","body":[{"op":"destroy","objects":{"binding":"creature"},"creaturesOnly":true}]}]},
        (t) => { t.seats[0].battlefieldCards[1].keywords = ['Indestructible'] }],
      ['modifyControlledCreaturesUntilEndOfTurn', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The ability controller cannot modify creatures right now."},{"op":"modify","objects":{"all":{"controller":"you","types":["Creature"]}},"duration":"untilEndOfTurn","power":1,"toughness":1,"addKeywords":["Trample"]}]}, null, null,
        { type: 'modifyControlledCreaturesUntilEndOfTurn', power: 1, toughness: 1, addKeywords: ['Trample'] }],
      ['modifyControlledCreaturesUntilEndOfTurn subtype', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The ability controller cannot modify creatures right now."},{"op":"modify","objects":{"all":{"controller":"you","types":["Creature"],"creatureType":"Bear"}},"duration":"untilEndOfTurn","power":2,"toughness":0}]}, null, null,
        { type: 'modifyControlledCreaturesUntilEndOfTurn', power: 2, toughness: 0, addKeywords: [], subtype: 'Bear' }],
      ['modifyControlledCreaturesUntilEndOfTurn controller gone', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The ability controller cannot modify creatures right now."},{"op":"modify","objects":{"all":{"controller":"you","types":["Creature"]}},"duration":"untilEndOfTurn","power":1,"toughness":1}]},
        (t) => { t.seats[0].isEliminated = true }, null,
        { type: 'modifyControlledCreaturesUntilEndOfTurn', power: 1, toughness: 1, addKeywords: [] }],
      ['fightCreatures', {"type":"effectProgram","targetCardId":"bear","secondTargetCardId":"elf","requireAllTargets":true,"program":[{"op":"fight","first":"bear","second":"elf"}]},
        (t) => { stats(t); t.stack.targets = [{ cardId: 'bear' }, { cardId: 'elf' }] }, null,
        { type: 'fightCreatures', firstTargetCardId: 'bear', secondTargetCardId: 'elf', targetCardId: 'bear' }],
      ['fightCreatures uneven', {"type":"effectProgram","targetCardId":"bear","secondTargetCardId":"elf","requireAllTargets":true,"program":[{"op":"fight","first":"bear","second":"elf"}]},
        (t) => {
          stats(t); t.stack.targets = [{ cardId: 'bear' }, { cardId: 'elf' }]
          t.seats[0].battlefieldCards[1].power = '4'; t.seats[0].battlefieldCards[1].toughness = '4'
        }, null, { type: 'fightCreatures', firstTargetCardId: 'bear', secondTargetCardId: 'elf', targetCardId: 'bear' }],
      ['fightCreatures one gone', {"type":"effectProgram","targetCardId":"bear","secondTargetCardId":"nothing","requireAllTargets":true,"program":[{"op":"fight","first":"bear","second":"nothing"}]}, stats, null,
        { type: 'fightCreatures', firstTargetCardId: 'bear', secondTargetCardId: 'nothing', targetCardId: 'bear' }],
      ['chooseOpponentFightTarget', { type: 'effectProgram', program: [{ op: 'tap', objects: { card: 'bear' } },
        { op: 'fight', first: 'bear', second: 'elf' }] }, (t) => { stats(t); t.stack.targets = [{ cardId: 'bear' }, { cardId: 'elf' }] },
        null, { type: 'chooseOpponentFightTarget', firstTargetCardId: 'bear', targetCardId: 'bear', targetSeatId: 2, chosenCardId: 'elf' }],
      ['chooseOpponentFightTarget not chosen', { type: 'effectProgram', targetCardId: 'bear', secondTargetCardId: 'opponentChoiceCard',
        requireAllTargets: true, program: [{ op: 'fight', first: 'bear', second: { slot: 'secondTargetCardId' } }] },
        (t) => { stats(t); t.stack.targets = [{ cardId: 'bear' }] }, null,
        { type: 'chooseOpponentFightTarget', firstTargetCardId: 'bear', targetCardId: 'bear', targetSeatId: 2 }],
      ['chooseOpponentCreatureTarget', {"type":"effectProgram","program":[{"op":"createTokenCopy","of":"creature","card":"elf","plusOneCounters":0,"targetController":"any","temporaryKeywords":["Haste"],"exileAtNextEndStep":true}]}, null, null, { type: 'chooseOpponentCreatureTarget', targetSeatId: 2, temporaryKeywords: ['Haste'],
        exileAtNextEndStep: true, chosenCardId: 'elf', targetCardId: 'elf' }],
      ['exilePlayerGraveyard', {"type":"effectProgram","targets":[{"seatId":"targetSeat"}],"targetSeatId":2,"program":[{"op":"exileGraveyard","players":{"seat":2},"linkTo":"source","reportCards":true}]},
        (t) => { t.seats[1].graveyardCards = [card('gy-x', 'Old X', 'Instant', { ownerSeatId: 2 }), card('gy-y', 'Old Y', 'Sorcery', { ownerSeatId: 2 })] },
        null, { type: 'exilePlayerGraveyard', targetSeatId: 2, exiledWithCardId: 'sourceCard' }],
      ['exilePlayerGraveyard missing', {"type":"effectProgram","targets":[{"seatId":"targetSeat"}],"targetSeatId":9,"program":[{"op":"exileGraveyard","players":{"seat":9},"reportCards":true}]}, null, null, { type: 'exilePlayerGraveyard', targetSeatId: 9 }],
      ['sacrificeSourceAndCreateTokens', { type: 'effectProgram', program: [{ do: 'if', condition: { objects: { source: true },
        match: { allOf: [{ canBeSacrificed: true }] } },
        then: [{ op: 'sacrifice', objects: { source: true } },
          { op: 'createTokens', spec: { type: 'createTokens', tokenName: 'Soldier', count: 1, tokenDefinition: soldier }, amount: 2 }] }] }, null, null,
        { type: 'sacrificeSourceAndCreateTokens', tokenName: 'Soldier', count: 2, tokenDefinition: soldier }],
      ['sacrificeSourceAndCreateTokens enough counters', { type: 'effectProgram', program: [{ do: 'if', condition: { objects: { source: true },
        match: { allOf: [{ canBeSacrificed: true }, { counters: { type: 'charge', count: { gte: 2 } } }] } },
        then: [{ op: 'sacrifice', objects: { source: true } },
          { op: 'createTokens', spec: { type: 'createTokens', tokenName: 'Soldier', count: 1, tokenDefinition: soldier }, amount: 1 }] }] }, null, null,
        { type: 'sacrificeSourceAndCreateTokens', tokenName: 'Soldier', count: 1, tokenDefinition: soldier, sourceCounterType: 'charge', sourceCounterMinimum: 2 }],
      ['sacrificeSourceAndCreateTokens too few counters', { type: 'effectProgram', program: [{ do: 'if', condition: { objects: { source: true },
        match: { allOf: [{ canBeSacrificed: true }, { counters: { type: 'charge', count: { gte: 3 } } }] } },
        then: [{ op: 'sacrifice', objects: { source: true } },
          { op: 'createTokens', spec: { type: 'createTokens', tokenName: 'Soldier', count: 1, tokenDefinition: soldier }, amount: 1 }] }] }, null, null,
        { type: 'sacrificeSourceAndCreateTokens', tokenName: 'Soldier', count: 1, tokenDefinition: soldier, sourceCounterType: 'charge', sourceCounterMinimum: 3 }],
      ['sacrificeSourceAndCreateTokens source gone', { type: 'effectProgram', program: [{ do: 'if', condition: { objects: { source: true },
        match: { allOf: [{ canBeSacrificed: true }] } },
        then: [{ op: 'sacrifice', objects: { source: true } },
          { op: 'createTokens', spec: { type: 'createTokens', tokenName: 'Soldier', count: 1, tokenDefinition: soldier }, amount: 1 }] }] }, (t) => { t.stack.sourceCardId = 'nothing' }, null,
        { type: 'sacrificeSourceAndCreateTokens', tokenName: 'Soldier', count: 1, tokenDefinition: soldier }],
      ['optionalSacrificeSourceThenDealDamage', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"source":true},"match":{"allOf":[{"canBeSacrificed":true}]}},"then":[{"op":"sacrifice","objects":{"source":true}},{"op":"dealDamage","amount":2,"targetSeatId":2}]}]}, null, null,
        { type: 'optionalSacrificeSourceThenDealDamage', amount: 2, targetSeatId: 2, optionalAction: true, choice: 'do' }],
      ['optionalSacrificeSourceThenDealDamage creature', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"source":true},"match":{"allOf":[{"canBeSacrificed":true}]}},"then":[{"op":"sacrifice","objects":{"source":true}},{"op":"dealDamage","amount":1,"targetCardId":"elf"}]}]}, stats, null,
        { type: 'optionalSacrificeSourceThenDealDamage', amount: 1, targetCardId: 'elf', optionalAction: true, choice: 'do' }],
      ['optionalSacrificeSourceThenDealDamage declined', { type: 'effectProgram', program: [] }, null, null,
        { type: 'optionalSacrificeSourceThenDealDamage', amount: 2, targetSeatId: 2, optionalAction: true, choice: 'decline' }],
    ]
  })(),
  ...(() => {
    const dtd = (extra) => ({ type: 'drawThenDiscard', targetSeatId: 1, drawCount: 1, discardCount: 1, ...extra })
    // The program the legacy instruction became (batch I.180).
    const program = (i) => {
      const seat = i.targetSeatId === 'controller' ? 'you' : { seat: i.targetSeatId }
      return { type: 'effectProgram', program: [
        { do: 'require', condition: { playerExists: seat }, error: 'The targeted player cannot draw and discard cards right now.' },
        { op: 'draw', players: seat, amount: i.drawCount },
        { op: 'discard', player: seat, count: i.discardCount,
          ...(i.createTokenIfNonlandDiscarded ? { createTokenIfNonland: i.createTokenIfNonlandDiscarded } : {}),
          ...(i.loseLifeByDiscardedCardManaValue ? { loseLifeByManaValue: { seat: i.lifeLossSeatId } } : {}) }] }
    }
    const row = (name, legacyInstruction, setup = null, answer = null) => [name, program(legacyInstruction), setup, answer,
      legacyInstruction]
    const soldier = { tokenName: 'Soldier', tokenDefinition: { typeLine: 'Token Creature — Soldier', power: 1, toughness: 1,
      colors: ['W'], keywords: [] } }
    return [
      row('drawThenDiscard', dtd(), undefined, 'h1'),
      row('drawThenDiscard controller', dtd({ targetSeatId: 'controller', drawCount: 2 }), undefined, 'h3'),
      row('drawThenDiscard discard drawn card', dtd(), undefined, 'deck-1-5'),
      row('drawThenDiscard token for nonland', dtd({ createTokenIfNonlandDiscarded: soldier }), undefined, 'h2'),
      row('drawThenDiscard no token for land', dtd({ createTokenIfNonlandDiscarded: soldier }),
        (t) => { t.seats[0].handCards[0].type_line = 'Basic Land — Island' }, 'h1'),
      row('drawThenDiscard life loss by mana value', dtd({ loseLifeByDiscardedCardManaValue: true, lifeLossSeatId: 2 }),
        (t) => { t.seats[0].handCards[1].cmc = 3 }, 'h2'),
      row('drawThenDiscard other player', dtd({ targetSeatId: 2 }), undefined, 'h4'),
      row('drawThenDiscard missing player', dtd({ targetSeatId: 9 })),
    ]
  })(),
  ['discardTargetPlayer', {"type":"effectProgram","program":[{"op":"discard","player":{"seat":2},"count":1}]}, null, 'h4'],
  ['discardTargetPlayer default count', {"type":"effectProgram","program":[{"op":"discard","player":{"seat":1},"count":1}]}, null, 'h2'],
  ['discardTargetPlayer zero', {"type":"effectProgram","program":[]}],
  ['discardTargetPlayer empty hand', {"type":"effectProgram","program":[{"op":"discard","player":{"seat":3},"count":1}]}],
  ['discardThenDraw', {
    type: 'effectProgram',
    program: [
      { op: 'discard', player: { seat: 1 }, count: 1, bind: 'discarded' },
      {
        do: 'if',
        condition: { bound: 'discarded' },
        then: [{ op: 'draw', players: { seat: 1 }, amount: 1 }],
      },
    ],
  }, undefined, 'h1'],
  ['discardThenDraw draw two', {
    type: 'effectProgram',
    program: [
      { op: 'discard', player: { seat: 1 }, count: 1, bind: 'discarded' },
      {
        do: 'if',
        condition: { bound: 'discarded' },
        then: [{ op: 'draw', players: { seat: 1 }, amount: 2 }],
      },
    ],
  }, undefined, 'h3'],
  ['discardThenDraw declined', {
    type: 'effectProgram',
    program: [
      { op: 'discard', player: { seat: 1 }, count: 1, bind: 'discarded', optional: true },
      {
        do: 'if',
        condition: { bound: 'discarded' },
        then: [{ op: 'draw', players: { seat: 1 }, amount: 1 }],
      },
    ],
  }, undefined, 'decline'],
  ['discardThenDraw empty hand', {
    type: 'effectProgram',
    program: [
      { op: 'discard', player: { seat: 3 }, count: 1, bind: 'discarded' },
      {
        do: 'if',
        condition: { bound: 'discarded' },
        then: [{ op: 'draw', players: { seat: 3 }, amount: 1 }],
      },
    ],
  }],
  ...(() => {
    const graveyard = (t) => {
      t.seats[0].graveyardCards = [card('gy-beast', 'Dead Beast', 'Creature — Beast'), card('gy-bolt', 'Used Bolt', 'Instant')]
      t.seats[1].graveyardCards = [card('gy-opp', 'Opponent Spell', 'Sorcery', { ownerSeatId: 2 })]
    }
    const linked = (t) => {
      t.seats[1].exileCards = [card('lx-bear', 'Linked Bear', 'Creature — Bear', { ownerSeatId: 2, exiledWithCardId: 'source' }),
        card('lx-relic', 'Linked Relic', 'Artifact', { ownerSeatId: 2, exiledWithCardId: 'source' })]
    }
    const counterGate = (extra) => ({ type: 'ifSourceCounterCount', counterType: 'charge', ...extra,
      instructions: [{ type: 'drawCards', seatId: 1, count: 1 }] })
    return [
      ['putGraveyardCardOnLibrary creature', {"type":"effectProgram","program":[{"op":"moveGraveyardCard","card":"gy-beast","to":"libraryTop","cardTypes":"creature","skipIfOwnerGone":true}]}, graveyard, null, { type: 'putGraveyardCardOnLibrary', targetCardId: 'gy-beast', targetFilter: 'creature' }],
      ['putGraveyardCardOnLibrary instant', {"type":"effectProgram","program":[{"op":"moveGraveyardCard","card":"gy-bolt","to":"libraryTop","cardTypes":"instantOrSorcery","skipIfOwnerGone":true}]}, graveyard, null, { type: 'putGraveyardCardOnLibrary', targetCardId: 'gy-bolt', targetFilter: 'instantOrSorcery' }],
      ['putGraveyardCardOnLibrary wrong type', {"type":"effectProgram","program":[{"op":"moveGraveyardCard","card":"gy-bolt","to":"libraryTop","cardTypes":"creature","skipIfOwnerGone":true}]}, graveyard, null, { type: 'putGraveyardCardOnLibrary', targetCardId: 'gy-bolt', targetFilter: 'creature' }],
      ['putGraveyardCardOnLibrary opponent card', {"type":"effectProgram","program":[{"op":"moveGraveyardCard","card":"gy-opp","to":"libraryTop","cardTypes":"instantOrSorcery","skipIfOwnerGone":true}]}, graveyard, null, { type: 'putGraveyardCardOnLibrary', targetCardId: 'gy-opp', targetFilter: 'instantOrSorcery' }],
      ['putGraveyardCardOnLibrary owner gone', {"type":"effectProgram","program":[{"op":"moveGraveyardCard","card":"gy-opp","to":"libraryTop","cardTypes":"instantOrSorcery","skipIfOwnerGone":true}]}, (t) => { graveyard(t); t.seats[1].isEliminated = true }, null, { type: 'putGraveyardCardOnLibrary', targetCardId: 'gy-opp', targetFilter: 'instantOrSorcery' }],
      ['putGraveyardCardOnLibraryBottom owner', {"type":"effectProgram","program":[{"op":"moveGraveyardCard","card":"gy-opp","to":"libraryBottom","skipIfOwnerGone":true}]}, graveyard, null, { type: 'putGraveyardCardOnLibraryBottom', targetCardId: 'gy-opp', targetSeatId: 'cardOwner' }],
      ['putGraveyardCardOnLibraryBottom controller own card', {"type":"effectProgram","program":[{"op":"moveGraveyardCard","card":"gy-beast","to":"libraryBottom","skipIfOwnerGone":true}]}, graveyard, null, { type: 'putGraveyardCardOnLibraryBottom', targetCardId: 'gy-beast',
        targetSeatId: 'controller' }],
      ['returnLinkedExile to owners', {"type":"effectProgram","program":[{"op":"returnLinkedExile","source":"source","under":"owner"}]}, linked, null, { type: 'returnLinkedExile', sourceCardId: 'sourceCard', destination: 'ownerBattlefield', filter: 'all' }],
      ['returnLinkedExile creatures to controller tapped', {"type":"effectProgram","program":[{"op":"returnLinkedExile","source":"source","under":"controller","creaturesOnly":true,"tapped":true}]}, linked, null, { type: 'returnLinkedExile', sourceCardId: 'source',
        destination: 'controllerBattlefield', filter: 'creature', tapped: true }],
      ['rollD20', {"type":"effectProgram","program":[{"op":"rollDie","sides":20}]}, null, null, { type: 'rollD20' }],
      ['rollD6', {"type":"effectProgram","program":[{"op":"rollDie","sides":6}]}, null, null, { type: 'rollD6' }],
      ['ifSourceCounterCount met', { type: 'effectProgram', program: [{ do: 'if', condition: { compare: { counters: 'charge', of: { lookup: 'battlefield' } }, is: 'gte', to: 2 },
        then: [{ op: 'draw', players: { seat: 1 }, amount: 1 }] }] }, null, null, counterGate({ minimum: 2 })],
      ['ifSourceCounterCount not met', { type: 'effectProgram', program: [{ do: 'if', condition: { compare: { counters: 'charge', of: { lookup: 'battlefield' } }, is: 'gte', to: 3 },
        then: [{ op: 'draw', players: { seat: 1 }, amount: 1 }] }] }, null, null, counterGate({ minimum: 3 })],
      ['ifSourceCounterCount maximum', { type: 'effectProgram', program: [{ do: 'if', condition: { compare: { counters: 'charge', of: { lookup: 'battlefield' } }, is: 'lte', to: 1 },
        then: [{ op: 'draw', players: { seat: 1 }, amount: 1 }] }] }, null, null, counterGate({ maximum: 1 })],
      ['ifSourceCounterCount source target', {
        type: 'effectProgram',
        program: [
          {
            do: 'if',
            condition: { compare: { counters: 'charge', of: { lookup: 'battlefield' } }, is: 'gte', to: 1 },
            then: [{ op: 'sacrifice', objects: { source: true } }],
          },
        ],
      }, null, null, { type: 'ifSourceCounterCount', counterType: 'charge', minimum: 1,
        instructions: [{ type: 'sacrificePermanent', targetCardId: 'sourceCard' }] }],
    ]
  })(),
  ['exileTopCardWithLandPermission', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The player exiling the top card is no longer in the game."},{"op":"exileTopForPlay","library":"you","permission":"play","duration":"endOfNextTurn"}]}],
  ['exileTopCardWithLandPermission instants', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":2}},"error":"The player exiling the top card is no longer in the game."},{"op":"exileTopForPlay","library":{"seat":2},"permission":"castInstantSorcery","duration":"endOfCurrentTurn"}]}],
  ['exileTopCardWithLandPermission empty library', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":1}},"error":"The player exiling the top card is no longer in the game."},{"op":"exileTopForPlay","library":{"seat":1},"permission":"play","duration":"endOfCurrentTurn"}]}, (t) => { t.seats[0].mainDeck = [] }],
  ['exileTopCardWithLandPermission missing player', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":9}},"error":"The player exiling the top card is no longer in the game."},{"op":"exileTopForPlay","library":{"seat":9},"permission":"play","duration":"endOfCurrentTurn"}]}],
  ['exileTopCardWithPlayPermission opponent library', {"type":"effectProgram","program":[{"op":"exileTopForPlay","library":{"seat":2},"permission":"play","duration":"game","forController":true,"faceDown":true,"anyColorMana":true}]}],
  ['exileTopCardWithPlayPermission own library', {"type":"effectProgram","program":[{"op":"exileTopForPlay","library":"you","permission":"play","duration":"endOfCurrentTurn","forController":true,"anyColorMana":false}]}],
  ['exileTopCardWithPlayPermission missing player', {"type":"effectProgram","program":[{"op":"exileTopForPlay","library":{"seat":9},"permission":"play","duration":"game","forController":true,"anyColorMana":false}]}],
  ['gainControlWhileSourceOnBattlefield', {"type":"effectProgram","program":[{"op":"gainControlWhileSource","objects":{"card":"elf"}}]}],
  ['gainControlWhileSourceOnBattlefield tapped source', {"type":"effectProgram","program":[{"op":"gainControlWhileSource","objects":{"card":"elf"},"requireSourceTapped":true,"prohibitAttackAndBlock":true}]}, (t) => { t.seats[0].battlefieldCards[0].rotation = 90 }],
  ['gainControlWhileSourceOnBattlefield untapped source', {"type":"effectProgram","program":[{"op":"gainControlWhileSource","objects":{"card":"elf"},"requireSourceTapped":true}]}],
  ['gainControlWhileSourceOnBattlefield own permanent', {"type":"effectProgram","program":[{"op":"gainControlWhileSource","objects":{"card":"bear"}}]}],
  ...(() => {
    const stats = (t) => {
      for (const seat of t.seats) for (const permanent of seat.battlefieldCards) Object.assign(permanent, { power: '2', toughness: '2' })
    }
    const ability = (t) => {
      t.below.push({ id: 'ability-1', kind: 'activatedAbility', controllerSeatId: 1, ownerSeatId: 1, sourceCardId: 'golem',
        label: 'Golem ability', targets: [], instructions: [{ type: 'gainLife', seatId: 'controller', amount: 1 }] })
    }
    const zombie = { typeLine: 'Token Creature — Zombie', power: 2, toughness: 2, colors: ['B'], keywords: [] }
    return [
      ['addMinusOneCounter', {"type":"effectProgram","program":[{"op":"addCounters","objects":{"card":"elf","where":{"types":["Creature"]}},"counterType":"-1/-1","amount":2}]}, stats, null, { type: 'addMinusOneCounter', targetCardId: 'elf', amount: 2 }],
      ['addMinusOneCounter default', {"type":"effectProgram","program":[{"op":"addCounters","objects":{"card":"bear","where":{"types":["Creature"]}},"counterType":"-1/-1","amount":1}]}, stats, null, { type: 'addMinusOneCounter', targetCardId: 'bear' }],
      ['addMinusOneCounter noncreature', {"type":"effectProgram","program":[{"op":"addCounters","objects":{"card":"source","where":{"types":["Creature"]}},"counterType":"-1/-1","amount":1}]}, null, null, { type: 'addMinusOneCounter', targetCardId: 'source' }],
      ['scheduleDestroyAtNextEndStep', {"type":"effectProgram","program":[{"op":"scheduleAtEndStep","action":"destroy","objects":{"card":"elf"},"cantBeRegenerated":true}]}, null, null, { type: 'scheduleDestroyAtNextEndStep', targetCardId: 'elf', cantBeRegenerated: true }],
      ['scheduleDestroyAtNextEndStep during end step', {"type":"effectProgram","program":[{"op":"scheduleAtEndStep","action":"destroy","objects":{"card":"elf"}}]}, (t) => { t.turnState.step = 'endStep' }, null, { type: 'scheduleDestroyAtNextEndStep', targetCardId: 'elf' }],
      ['addReplacementEffect', {"type":"effectProgram","program":[{"op":"addReplacement","effect":{"eventType":"draw","targetSeatId":"controller","sourceCardId":"sourceCard","duration":"whileSourceOnBattlefield","remainingUses":1,"operation":{"type":"drawFromMangaraTome","amount":1}}}]}, null, null, { type: 'addReplacementEffect', effect: { eventType: 'draw', targetSeatId: 'controller',
        sourceCardId: 'sourceCard', duration: 'whileSourceOnBattlefield', remainingUses: 1,
        operation: { type: 'drawFromMangaraTome', amount: 1 } } }],
      ['dealDamageToOpponentCreatures', {"seatId":1,"amount":2,"type":"effectProgram","clause":"dealDamageToOpponentCreatures","program":[{"do":"forEach","objects":{"all":{"types":["Creature"],"not":{"controller":{"seat":1}}}},"bind":"creature","body":[{"op":"dealDamage","amount":2,"targetCardId":{"binding":"creature"}}]}]}, stats],
      ['destroyAllPermanentsExceptSource', {"type":"effectProgram","program":[{"op":"destroy","objects":{"all":{"another":true}}}]}, null, null, { type: 'destroyAllPermanentsExceptSource' }],
      ['destroyAllPermanentsExceptSource keep artifacts and lands', {"type":"effectProgram","program":[{"op":"destroy","objects":{"all":{"another":true,"not":{"anyTypes":["Artifact","Land"]}}}}]}, null, null,
        { type: 'destroyAllPermanentsExceptSource', preserveArtifactsAndLands: true }],
      ['destroyCreatureAndGiveToken', { type: 'effectProgram', program: [{ do: 'forEach', objects: { card: 'elf', where: { types: ['Creature'] } },
        bind: 'victim', body: [{ op: 'destroy', objects: { binding: 'victim' }, creaturesOnly: true },
          { do: 'if', condition: { not: { objects: { binding: 'victim' }, match: {} } },
            then: [{ op: 'createTokens', token: { name: 'Zombie', ...zombie }, for: { binding: 'victim' }, amount: 1 }] }] }] }, null, null,
        { type: 'destroyCreatureAndGiveToken', targetCardId: 'elf', tokenName: 'Zombie', tokenDefinition: zombie }],
      ['destroyCreatureAndGiveToken indestructible', { type: 'effectProgram', program: [{ do: 'forEach', objects: { card: 'elf', where: { types: ['Creature'] } },
        bind: 'victim', body: [{ op: 'destroy', objects: { binding: 'victim' }, creaturesOnly: true },
          { do: 'if', condition: { not: { objects: { binding: 'victim' }, match: {} } },
            then: [{ op: 'createTokens', token: { name: 'Zombie', ...zombie }, for: { binding: 'victim' }, amount: 1 }] }] }] },
        (t) => { t.seats[1].battlefieldCards[0].keywords = ['Indestructible'] }, null,
        { type: 'destroyCreatureAndGiveToken', targetCardId: 'elf', tokenName: 'Zombie', tokenDefinition: zombie }],
      ['copyTargetStackObject', {"type":"effectProgram","program":[{"op":"copyStackObject","stackObjectId":"ability-1","require":"ability","mayChooseNewTargets":true}]}, ability, null, { type: 'copyTargetStackObject', targetStackObjectId: 'ability-1' }],
      ['copyTargetStackObject missing', {"type":"effectProgram","program":[{"op":"copyStackObject","stackObjectId":"nothing","require":"ability","mayChooseNewTargets":true}]}, null, null, { type: 'copyTargetStackObject', targetStackObjectId: 'nothing' }],
      ['controlTargetPlayerNextTurn', { type: 'effectProgram', program: [{ op: 'controlPlayerNextTurn', player: { seat: 2 } }] }, null, null, { type: 'controlTargetPlayerNextTurn', targetSeatId: 2 }],
      ['controlTargetPlayerNextTurn unseated', { type: 'effectProgram', program: [{ op: 'controlPlayerNextTurn', player: { seat: 3 } }] },
        (t) => { delete t.seats[2].resumeToken }, null, { type: 'controlTargetPlayerNextTurn', targetSeatId: 3 }],
    ]
  })(),
  ['forceTargetToAttackIfAble', {
    type: 'effectProgram',
    program: [{ op: 'combatRequirement', objects: { card: 'elf' }, requirement: 'mustAttack' }],
  }],
  ['goadTargetCreature', {"targetCardId":"elf","type":"effectProgram","clause":"goadTargetCreature","targeted":false,"program":[{"op":"combatRequirement","objects":{"card":"elf","where":{"types":["Creature"]}},"requirement":"goad"}]}],
  ['goadTargetCreature already goaded', {"targetCardId":"elf","type":"effectProgram","clause":"goadTargetCreature","targeted":false,"program":[{"op":"combatRequirement","objects":{"card":"elf","where":{"types":["Creature"]}},"requirement":"goad"}]},
    (t) => { t.seats[1].battlefieldCards[0].goadedBySeatIds = [1] }],
  ['goadTargetCreature noncreature', {"targetCardId":"opp-forest","type":"effectProgram","clause":"goadTargetCreature","targets":[{"cardId":"targetCard","requireCreature":true}],"program":[{"op":"combatRequirement","objects":{"card":{"slot":"targetCardId"},"where":{"types":["Creature"]}},"requirement":"goad"}]}],
  ['setTargetBlockingRestriction', {"type":"effectProgram","program":[{"op":"combatRequirement","objects":{"card":"elf","where":{"types":["Creature"]}},"requirement":"blockOnlySubtype","subtype":"Wall"}]}],
  ['setTargetBlockingRestriction not subtype', {"type":"effectProgram","program":[{"op":"combatRequirement","objects":{"card":"bear","where":{"types":["Creature"]}},"requirement":"blockNotSubtype","subtype":"Wall"}]}],
  ['gainControlUntilEndOfTurn', {"type":"effectProgram","program":[{"op":"gainControlUntilEndOfTurn","objects":{"card":"elf"}}]}],
  ['gainControlUntilEndOfTurn own permanent', {"type":"effectProgram","program":[{"op":"gainControlUntilEndOfTurn","objects":{"card":"bear"}}]}],
  ['grantAdditionalLandPlay', { type: 'effectProgram', program: [{ op: 'turnStructure', change: 'extraLandPlay' }] }],
  ['grantAdditionalLandPlay again', { type: 'effectProgram', program: [{ op: 'turnStructure', change: 'extraLandPlay' }] }, (t) => { t.turnState.additionalLandPlaysThisTurn = 2 }],
  ['scheduleAdditionalCombatPhase', { type: 'effectProgram', program: [{ op: 'turnStructure', change: 'extraCombat' }] }],
  ['scheduleAdditionalCombatPhase full', { type: 'effectProgram', program: [{ op: 'turnStructure', change: 'extraCombat' }] },
    (t) => { t.turnState.additionalCombatPhasesPending = 20 }],
  ['skipNextTurn', {"type":"effectProgram","program":[{"op":"turnStructure","change":"skipNextTurn"}]}],
  ['winGame', {"type":"effectProgram","program":[{"op":"endGame","result":"win"}]}],
  ['loseGame', {"type":"effectProgram","program":[{"op":"endGame","result":"lose","player":{"seat":2}}]}],
  ['loseGame missing', {"type":"effectProgram","program":[{"op":"endGame","result":"lose","player":{"seat":9}}]}],
  ['exchangeLifeTotals with controller', {"type":"effectProgram","program":[{"op":"exchangeLife","first":"you","second":{"seat":2}}]}, (t) => { t.seats[1].lifeTotal = 7 }],
  ['exchangeLifeTotals two players', {"type":"effectProgram","program":[{"op":"exchangeLife","first":{"seat":2},"second":{"seat":3}}]}, (t) => { t.seats[2].lifeTotal = 31 }],
  ['exchangeLifeTotals eliminated', {"type":"effectProgram","program":[{"op":"exchangeLife","first":"you","second":{"seat":3}}]}, (t) => { t.seats[2].isEliminated = true }],
  ['scheduleSacrificeAtNextEndStep', {
    type: 'effectProgram',
    program: [{ op: 'scheduleAtEndStep', action: 'sacrifice', objects: { card: 'elf' } }],
  }],
  ['scheduleSacrificeAtNextEndStep during end step', {
    type: 'effectProgram',
    program: [{ op: 'scheduleAtEndStep', action: 'sacrifice', objects: { card: 'bear' } }],
  },
    (t) => { t.turnState.step = 'endStep' }],
  ['preventAllDamageFromSource', {"type":"effectProgram","program":[{"op":"addReplacement","effect":{"sourceCardId":"sourceCard","eventType":"damage","duration":"untilEndOfTurn","damageSourceCardId":"elf","operation":{"type":"prevent"}}}]}],
  ['preventAllDamageFromSource damage source field', {"type":"effectProgram","program":[{"op":"addReplacement","effect":{"sourceCardId":"sourceCard","eventType":"damage","duration":"untilEndOfTurn","damageSourceCardId":"golem","operation":{"type":"prevent"}}}]}],
  ...(() => {
    const equipped = (t) => { t.seats[0].battlefieldCards[0].attachedToCardId = 'bear' }
    const linked = (t) => {
      t.seats[1].exileCards = [card('lx-1', 'Linked One', 'Creature — Elf', { ownerSeatId: 2, exiledWithCardId: 'source', faceDown: true }),
        card('lx-2', 'Linked Two', 'Artifact', { ownerSeatId: 2, exiledWithCardId: 'other' })]
    }
    const graveyard = (t) => {
      t.seats[0].graveyardCards = [card('gy-l', 'Old Land', 'Land'), card('gy-s', 'Old Spell', 'Sorcery')]
    }
    return [
      ['modifyAttachedCreatureUntilEndOfTurn', {
        type: 'effectProgram',
        program: [
          {
            op: 'modify',
            effect: {
              targetCardId: 'attachedToSource',
              duration: 'untilEndOfTurn',
              layer: 'powerToughnessModify',
              operation: { type: 'modifyPowerToughness', power: 2, toughness: 1 },
            },
          },
        ],
      }, equipped, null, { type: 'modifyAttachedCreatureUntilEndOfTurn', power: 2, toughness: 1 }],
      ['modifyAttachedCreatureUntilEndOfTurn unattached', {
        type: 'effectProgram',
        program: [
          {
            op: 'modify',
            effect: {
              targetCardId: 'attachedToSource',
              duration: 'untilEndOfTurn',
              layer: 'powerToughnessModify',
              operation: { type: 'modifyPowerToughness', power: 2, toughness: 1 },
            },
          },
        ],
      }, null, null, { type: 'modifyAttachedCreatureUntilEndOfTurn', power: 2, toughness: 1 }],
      ['distributeTwoPlusOneCountersAmongTargets one target', {"type":"effectProgram","program":[{"do":"forEach","cardIds":["bear"],"bind":"target","body":[{"op":"addCounters","objects":{"binding":"target"},"counterType":"+1/+1","amount":{"if":{"compare":{"listSize":["bear"]},"is":"eq","to":1},"then":2,"else":1}}]}]}, (t) => { t.stack.targets = [{ cardId: 'bear' }] }, null, { type: 'distributeTwoPlusOneCountersAmongTargets',
        targetCardId: 'targetCard', targetController: 'controller', targetFilter: 'creature', excludeSourceCard: true,
        minimumTargets: 1, maxTargets: 2 }],
      ['distributeTwoPlusOneCountersAmongTargets two targets', {"type":"effectProgram","program":[{"do":"forEach","cardIds":["bear","golem"],"bind":"target","body":[{"op":"addCounters","objects":{"binding":"target"},"counterType":"+1/+1","amount":{"if":{"compare":{"listSize":["bear","golem"]},"is":"eq","to":1},"then":2,"else":1}}]}]}, (t) => { t.stack.targets = [{ cardId: 'bear' }, { cardId: 'golem' }] }, null, { type: 'distributeTwoPlusOneCountersAmongTargets',
        targetCardId: 'targetCard', targetController: 'controller', targetFilter: 'creature', excludeSourceCard: true,
        minimumTargets: 1, maxTargets: 2 }],
      ['moveAssociatedExileToOwnerGraveyards', {"type":"effectProgram","program":[{"op":"moveLinkedExileToGraveyards","source":"source"}]}, linked, null, { type: 'moveAssociatedExileToOwnerGraveyards', sourceCardId: 'sourceCard' }],
      ['returnExiledCardToBattlefield', {"type":"effectProgram","program":[{"op":"returnExiledToBattlefield","card":"lx-1"}]}, linked, null, { type: 'returnExiledCardToBattlefield', targetCardId: 'lx-1' }],
      ['returnExiledCardToBattlefield tapped', {"type":"effectProgram","program":[{"op":"returnExiledToBattlefield","card":"lx-2","tapped":true}]}, linked, null, { type: 'returnExiledCardToBattlefield', targetCardId: 'lx-2', tapped: true }],
      ['returnExiledCardToBattlefield missing', {"type":"effectProgram","program":[{"op":"returnExiledToBattlefield","card":"nothing"}]}, null, null, { type: 'returnExiledCardToBattlefield', targetCardId: 'nothing' }],
      ['exileTopCardsWithLandPermission', {"type":"effectProgram","program":[{"op":"exileTopForPlay","library":"you","permission":"play","duration":"endOfNextTurn","amount":2}]}, null, null, { type: 'exileTopCardsWithLandPermission', seatId: 'controller', amount: 2, kind: 'play',
        duration: 'endOfNextTurn' }],
      ['exileTopCardsWithLandPermission more than library', {"type":"effectProgram","program":[{"op":"exileTopForPlay","library":{"seat":2},"permission":"play","duration":"endOfCurrentTurn","amount":9}]}, null, null, { type: 'exileTopCardsWithLandPermission', seatId: 2, amount: 9,
        kind: 'play', duration: 'endOfCurrentTurn' }],
      ['shuffleGraveyardIntoLibrary all', {"type":"effectProgram","program":[{"op":"shuffleGraveyard","player":"you"}]}, graveyard, null, { type: 'shuffleGraveyardIntoLibrary', seatId: 'controller', filter: 'all' }],
      ['shuffleGraveyardIntoLibrary nonland', {"type":"effectProgram","program":[{"op":"shuffleGraveyard","player":{"seat":1},"nonlandOnly":true}]}, graveyard, null, { type: 'shuffleGraveyardIntoLibrary', seatId: 1, filter: 'nonland' }],
      ['shuffleGraveyardIntoLibrary empty', {"type":"effectProgram","program":[{"op":"shuffleGraveyard","player":{"seat":1}}]}, null, null, { type: 'shuffleGraveyardIntoLibrary', seatId: 1, filter: 'all' }],
      ['shuffleGraveyardIntoLibrary gain life', {"type":"effectProgram","program":[{"op":"shuffleGraveyard","player":{"seat":1},"gainLifePerCard":true}]}, graveyard, null, { type: 'shuffleGraveyardIntoLibrary', seatId: 1, filter: 'all',
        gainLifeByCardsShuffled: true }],
    ]
  })(),
  ['addFadeCounterToPermanentsWithFading', {
    type: 'effectProgram',
    program: [
      {
        do: 'forEach',
        objects: { all: { controller: 'you', hasKeyword: 'Fading' } },
        bind: 'permanent',
        body: [{ op: 'addCounters', objects: { binding: 'permanent' }, counterType: 'fade', amount: 1 }],
      },
    ],
  },
    (t) => { t.seats[0].battlefieldCards[1].keywords = ['Fading']; t.seats[0].battlefieldCards[2].keywords = ['Fading'] }],
  ['addFadeCounterToPermanentsWithFading none', {
    type: 'effectProgram',
    program: [
      {
        do: 'forEach',
        objects: { all: { controller: 'you', hasKeyword: 'Fading' } },
        bind: 'permanent',
        body: [{ op: 'addCounters', objects: { binding: 'permanent' }, counterType: 'fade', amount: 1 }],
      },
    ],
  }],
  ['addHoneCountersForTargetPlayerCreatures', {"type":"effectProgram","program":[{"do":"if","condition":{"playerExists":{"seat":2}},"then":[{"op":"addCounters","objects":{"source":true},"counterType":"hone","amount":{"count":{"controller":{"seat":2},"types":["Creature"]}}}]}]}],
  ['addHoneCountersForTargetPlayerCreatures self', {"type":"effectProgram","program":[]}],
  ['addHoneCountersForTargetPlayerCreatures no creatures', {"type":"effectProgram","program":[{"do":"if","condition":{"playerExists":{"seat":3}},"then":[{"op":"addCounters","objects":{"source":true},"counterType":"hone","amount":{"count":{"controller":{"seat":3},"types":["Creature"]}}}]}]}],
  ['addShadowCounter', {
    type: 'effectProgram',
    program: [
      {
        op: 'addCounters',
        objects: { card: 'bear', where: { types: ['Creature'] } },
        counterType: 'shadow',
        amount: 1,
      },
    ],
  }],
  ['addPoisonCounters', {"type":"effectProgram","program":[{"op":"addPoison","players":{"seat":3},"amount":2}]}],
  ['addPoisonCounters zero', {"type":"effectProgram","program":[{"op":"addPoison","players":{"seat":2},"amount":0}]}],
  ['addTwoPlusOneCountersIfControllerCreatureDestroyed', [{"targetCardId":"bear","type":"effectProgram","clause":"destroyCreature","targeted":false,"program":[{"op":"destroy","objects":{"card":"bear"},"creaturesOnly":true}]},{"type":"effectProgram","program":[{"do":"if","condition":{"happened":{"event":"creatureDestroyed","controller":"you"}},"then":[{"op":"addCounters","objects":{"source":true},"counterType":"+1/+1","amount":2}]}]}],
    (t) => { t.stack.sourceCardId = 'golem' }],
  ['addTwoPlusOneCountersIfControllerCreatureDestroyed nothing destroyed', {"type":"effectProgram","program":[{"do":"if","condition":{"happened":{"event":"creatureDestroyed","controller":"you"}},"then":[{"op":"addCounters","objects":{"source":true},"counterType":"+1/+1","amount":2}]}]},
    (t) => { t.stack.sourceCardId = 'golem' }],
  ['createAetherbornTokenWithX', {"type":"effectProgram","program":[{"do":"if","condition":{"compare":{"stackX":{"max":999}},"is":"gte","to":1},"then":[{"op":"createTokens","amount":1,"token":{"name":"Aetherborn","typeLine":"Token Creature — Aetherborn","colors":["B"],"power":{"stackX":{"max":999}},"toughness":{"stackX":{"max":999}},"keywords":[],"oracleText":""}}]}]}, (t) => { t.stack.eventXValue = 3 }],
  ['createAetherbornTokenWithX zero', {"type":"effectProgram","program":[{"do":"if","condition":{"compare":{"stackX":{"max":999}},"is":"gte","to":1},"then":[{"op":"createTokens","amount":1,"token":{"name":"Aetherborn","typeLine":"Token Creature — Aetherborn","colors":["B"],"power":{"stackX":{"max":999}},"toughness":{"stackX":{"max":999}},"keywords":[],"oracleText":""}}]}]}],
  ['prepareCreature', {"type":"effectProgram","program":[{"op":"designate","objects":{"card":"bear","where":{"types":["Creature"]}},"designation":"prepared"}]}],
  ['prepareCreature noncreature', {"type":"effectProgram","program":[{"op":"designate","objects":{"card":"source","where":{"types":["Creature"]}},"designation":"prepared"}]}],
  ['animateVehiclePermanently', {
    type: 'effectProgram',
    program: [
      {
        op: 'designate',
        objects: { source: true, where: { typeLineHas: 'Vehicle' } },
        designation: 'permanentlyAnimatedVehicle',
      },
    ],
  },
    (t) => { t.seats[0].battlefieldCards[0].type_line = 'Artifact — Vehicle' }],
  ['animateVehiclePermanently not a vehicle', {
    type: 'effectProgram',
    program: [
      {
        op: 'designate',
        objects: { card: 'golem', where: { typeLineHas: 'Vehicle' } },
        designation: 'permanentlyAnimatedVehicle',
      },
    ],
  }],
  ...(() => {
    const spell = (extra = {}) => (t) => {
      t.below.push({ id: 'spell-1', kind: 'spell', controllerSeatId: 1, ownerSeatId: 1, sourceCardId: 'bolt', label: 'Bolt',
        targets: [{ seatId: 2 }], instructions: [{ type: 'gainLife', seatId: 'controller', amount: 1 }],
        cardSnapshot: card('bolt', 'Lightning Bolt', 'Instant', { colors: ['R'] }), ...extra })
    }
    const vehicles = (t) => {
      t.seats[0].battlefieldCards.push(card('van', 'Van', 'Artifact — Vehicle'), card('cart', 'Cart', 'Artifact — Vehicle'))
    }
    return [
      ['copyTargetSpell', {"type":"effectProgram","program":[{"op":"copyStackObject","stackObjectId":"spell-1","require":"instantOrSorcery","mayChooseNewTargets":true,"countWithTwinningStaff":true}]}, spell(), null, { type: 'copyTargetSpell', targetStackObjectId: 'spell-1' }],
      ['copyTargetSpell twinning staff', {"type":"effectProgram","program":[{"op":"copyStackObject","stackObjectId":"spell-1","require":"instantOrSorcery","mayChooseNewTargets":true,"countWithTwinningStaff":true}]}, (t) => {
        spell()(t)
        t.seats[0].battlefieldCards.push(card('staff', 'Twinning Staff', 'Artifact', {
          oracle_text: 'If you would copy a spell one or more times, instead copy it that many times plus an additional time. You may choose new targets for the additional copy.\n{7}, {T}: Copy target instant or sorcery spell you control. You may choose new targets for the copy.',
        }))
      }, null, { type: 'copyTargetSpell', targetStackObjectId: 'spell-1' }],
      ['copyTargetSpell opponent spell', {"type":"effectProgram","targetStackObjectId":"spell-1","targets":[{"stackObjectId":"targetStackObjectId","requireController":true,"requireInstantOrSorcery":true}],"program":[{"op":"copyStackObject","stackObjectId":"spell-1","require":"instantOrSorcery","mayChooseNewTargets":true,"countWithTwinningStaff":true}]}, spell({ controllerSeatId: 2 }), null, { type: 'copyTargetSpell', targetStackObjectId: 'spell-1' }],
      ['copyTargetPermanentSpell', {"type":"effectProgram","program":[{"op":"copyStackObject","stackObjectId":"spell-1","require":"permanentSpell","mayChooseNewTargets":true}]}, spell({ permanentType: 'creature', cardSnapshot: card('ogre', 'Ogre', 'Creature — Ogre') }), null, { type: 'copyTargetPermanentSpell', targetStackObjectId: 'spell-1' }],
      ['copyTargetPermanentSpell not permanent', {"type":"effectProgram","program":[{"op":"copyStackObject","stackObjectId":"spell-1","require":"permanentSpell","mayChooseNewTargets":true}]}, spell(), null, { type: 'copyTargetPermanentSpell', targetStackObjectId: 'spell-1' }],
      ['animateVehiclesUntilEndOfTurn', {"type":"effectProgram","program":[{"op":"modify","objects":{"all":{"controller":"you","types":["Artifact"],"subtype":"Vehicle"}},"duration":"untilEndOfTurn","addCardTypes":["Creature"]}]}, vehicles, null,
        { type: 'animateVehiclesUntilEndOfTurn', seatId: 'controller' }],
      ['animateVehiclesUntilEndOfTurn none', {"type":"effectProgram","program":[{"op":"modify","objects":{"all":{"controller":{"seat":2},"types":["Artifact"],"subtype":"Vehicle"}},"duration":"untilEndOfTurn","addCardTypes":["Creature"]}]}, null, null, { type: 'animateVehiclesUntilEndOfTurn', seatId: 2 }],
      ['animateSourceForXAndSacrificeNextEndStep', {"type":"effectProgram","program":[{"op":"animate","objects":{"source":true},"power":{"stackX":{"max":999}},"toughness":{"stackX":{"max":999}},"subtype":"Construct","allowNonland":true},{"op":"scheduleAtEndStep","action":"sacrifice","objects":{"source":true}}]},
        (t) => { t.stack.xValue = 3 }, null, { type: 'animateSourceForXAndSacrificeNextEndStep' }],
      ['changeTargetSupertype add', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"forest"},"match":{"types":["Land"]}},"then":[{"op":"modify","effect":{"targetCardId":"forest","sourceCardId":"forest","duration":"whileSourceOnBattlefield","layer":"type","operation":{"type":"addSupertype","supertype":"Snow"}}}]}]}, null, null,
        { type: 'changeTargetSupertype', targetCardId: 'forest', action: 'add', supertype: 'Snow' }],
      ['changeTargetSupertype remove', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"forest"},"match":{"types":["Land"]}},"then":[{"op":"modify","effect":{"targetCardId":"forest","sourceCardId":"forest","duration":"whileSourceOnBattlefield","layer":"type","operation":{"type":"removeSupertype","supertype":"Snow"}}}]}]}, null, null,
        { type: 'changeTargetSupertype', targetCardId: 'forest', action: 'remove', supertype: 'Snow' }],
      ['changeTargetSupertype nonland', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"bear"},"match":{"types":["Land"]}},"then":[{"op":"modify","effect":{"targetCardId":"bear","sourceCardId":"bear","duration":"whileSourceOnBattlefield","layer":"type","operation":{"type":"addSupertype","supertype":"Snow"}}}]}]}, null, null,
        { type: 'changeTargetSupertype', targetCardId: 'bear', action: 'add', supertype: 'Snow' }],
    ]
  })(),
  ...(() => {
    const equipment = (t) => { t.seats[0].battlefieldCards.push(card('sword', 'Sword', 'Artifact — Equipment')) }
    const portal = (t) => {
      Object.assign(t.seats[0].battlefieldCards[0], { imprintedCardId: 'imprinted' })
      t.seats[0].exileCards = [card('imprinted', 'Imprinted Relic', 'Artifact', { exiledWithCardId: 'source' })]
    }
    return [
      ['transferControlToDamageSourceController', {"type":"effectProgram","program":[{"op":"giveControl","objects":{"card":"bear"},"to":{"controllerOf":{"card":"elf"}},"reportChange":true}]}, null, null, { type: 'transferControlToDamageSourceController', targetCardId: 'bear',
        damageSourceCardId: 'elf', fallbackSeatId: 'eventSourceController' }],
      ['transferControlToDamageSourceController fallback', {"type":"effectProgram","program":[{"op":"giveControl","objects":{"card":"bear"},"to":{"seat":3},"reportChange":true}]}, null, null, { type: 'transferControlToDamageSourceController', targetCardId: 'bear',
        damageSourceCardId: 'nothing', fallbackSeatId: 3 }],
      ['transferControlToDamageSourceController same controller', {"type":"effectProgram","program":[{"op":"giveControl","objects":{"card":"bear"},"to":{"controllerOf":{"card":"golem"}},"reportChange":true}]}, null, null, { type: 'transferControlToDamageSourceController',
        targetCardId: 'bear', damageSourceCardId: 'golem', fallbackSeatId: 'eventSourceController' }],
      ['attachEventEquipmentToTarget', {"type":"effectProgram","program":[{"op":"attach","equipment":{"card":"sword","where":{"allOf":[{"controller":"you"},{"typeLineHas":"Equipment"}]}},"to":{"card":"bear","where":{"allOf":[{"controller":"you"},{"types":["Creature"]}]}}}]}, equipment, null,
        { type: 'attachEventEquipmentToTarget', equipmentCardId: 'sword', targetCardId: 'bear' }],
      ['attachEventEquipmentToTarget declined', { type: 'effectProgram', program: [] }, equipment, null,
        { type: 'attachEventEquipmentToTarget', equipmentCardId: 'sword', targetCardId: 'bear', choice: 'decline' }],
      ['attachEventEquipmentToTarget opponent creature', {"type":"effectProgram","program":[{"op":"attach","equipment":{"card":"sword","where":{"allOf":[{"controller":"you"},{"typeLineHas":"Equipment"}]}},"to":{"card":"elf","where":{"allOf":[{"controller":"you"},{"types":["Creature"]}]}}}]}, equipment, null,
        { type: 'attachEventEquipmentToTarget', equipmentCardId: 'sword', targetCardId: 'elf' }],
      ['blinkTargetCreature', {"type":"effectProgram","program":[{"op":"blink","objects":{"card":"bear","where":{"types":["Creature"]}}}]}, null, null, { type: 'blinkTargetCreature', targetCardId: 'bear' }],
      ['blinkTargetCreature opponent creature', {"type":"effectProgram","program":[{"op":"blink","objects":{"card":"elf","where":{"types":["Creature"]}}}]}, null, null, { type: 'blinkTargetCreature', targetCardId: 'elf' }],
      ['blinkTargetCreature noncreature', {"type":"effectProgram","program":[{"op":"blink","objects":{"card":"forest","where":{"types":["Creature"]}}}]}, null, null, { type: 'blinkTargetCreature', targetCardId: 'forest' }],
      ['grantNextInstantSorcerySpellCopy', { type: 'effectProgram', program: [{ op: 'grantNextSpellCopy' }] }, null, null, { type: 'grantNextInstantSorcerySpellCopy' }],
      ['createProcessorMinion', {"type":"effectProgram","program":[{"op":"bindNumber","bind":"life","amount":{"recordedOnSource":"processorLifePaid"}},{"do":"if","condition":{"compare":{"boundNumber":"life"},"is":"gt","to":0},"then":[{"op":"createTokens","amount":1,"token":{"name":"Minion","typeLine":"Token Creature — Phyrexian Minion","colors":["B"],"power":{"boundNumber":"life"},"toughness":{"boundNumber":"life"},"keywords":[],"oracleText":""}}]}]}, (t) => { t.seats[0].battlefieldCards[0].processorLifePaid = 4 }, null, { type: 'createProcessorMinion' }],
      ['createProcessorMinion no life paid', {"type":"effectProgram","program":[{"op":"bindNumber","bind":"life","amount":{"recordedOnSource":"processorLifePaid"}},{"do":"if","condition":{"compare":{"boundNumber":"life"},"is":"gt","to":0},"then":[{"op":"createTokens","amount":1,"token":{"name":"Minion","typeLine":"Token Creature — Phyrexian Minion","colors":["B"],"power":{"boundNumber":"life"},"toughness":{"boundNumber":"life"},"keywords":[],"oracleText":""}}]}]}, null, null, { type: 'createProcessorMinion' }],
      ['createPrototypePortalArtifactCopy', {"type":"effectProgram","program":[{"op":"copyArtifactAsToken","imprinted":true}]}, portal, null, { type: 'createPrototypePortalArtifactCopy' }],
      ['createPrototypePortalArtifactCopy nothing imprinted', {"type":"effectProgram","program":[{"op":"copyArtifactAsToken","imprinted":true}]}, null, null, { type: 'createPrototypePortalArtifactCopy' }],
    ]
  })(),
  ...(() => {
    const manaValues = (t) => {
      const cmc = { source: 1, bear: 2, golem: 3, construct: 4, elf: 2 }
      for (const seat of t.seats) for (const permanent of seat.battlefieldCards) permanent.cmc = cmc[permanent.id] ?? 0
    }
    const auraOnLand = (t) => {
      t.seats[1].battlefieldCards.push(card('aura', 'Wild Growth', 'Enchantment — Aura', { ownerSeatId: 2, attachedToCardId: 'forest' }))
    }
    return [
      ['destroyArtifactsAndCreaturesWithManaValue', {"type":"effectProgram","program":[{"op":"bindNumber","bind":"manaValue","amount":2},{"op":"destroy","objects":{"all":{"anyTypes":["Artifact","Creature"],"manaValueIsBound":"manaValue"}}}]}, manaValues, null,
        { type: 'destroyArtifactsAndCreaturesWithManaValue', manaValue: 2 }],
      ['destroyNonlandPermanentsWithManaValueAtMost', {"type":"effectProgram","program":[{"op":"bindNumber","bind":"x","amount":2},{"op":"destroy","objects":{"all":{"anyTypes":["Artifact","Battle","Creature","Enchantment","Planeswalker"],"manaValueAtMostBound":"x"}}}]}, manaValues, null, { type: 'destroyNonlandPermanentsWithManaValueAtMost', manaValue: 2 }],
      ['destroyNonlandPermanentsWithManaValueAtMostSourceCounters', {"type":"effectProgram","program":[{"op":"bindNumber","bind":"manaValue","amount":{"counters":"charge","of":{"lookup":"battlefieldOrSnapshot"}}},{"op":"destroy","objects":{"all":{"anyTypes":["Artifact","Battle","Creature","Enchantment","Planeswalker"],"manaValueAtMostBound":"manaValue"}}}]}, manaValues, null,
        { type: 'destroyNonlandPermanentsWithManaValueAtMostSourceCounters', counterType: 'charge' }],
      ['destroyPermanentsByType artifacts', {"type":"effectProgram","program":[{"op":"destroy","objects":{"all":{"anyTypes":["Artifact"]}}}]}, null, null, { type: 'destroyPermanentsByType', types: ['Artifact'] }],
      ['destroyPermanentsByType excluding source', {"type":"effectProgram","program":[{"op":"destroy","objects":{"all":{"anyTypes":["Artifact","Enchantment"],"another":true}}}]},
        null, null, { type: 'destroyPermanentsByType', types: ['Artifact', 'Enchantment'], excludeSource: true }],
      ['destroyPermanentsWithDoomCounters', {"type":"effectProgram","program":[{"op":"destroy","objects":{"all":{"counters":{"type":"doom","count":{"gt":0}}}}}]},
        (t) => { t.seats[1].battlefieldCards[0].doomCounters = 1 }, null, { type: 'destroyPermanentsWithDoomCounters' }],
      ['destroyPermanentsWithNames', {"type":"effectProgram","program":[{"op":"destroy","objects":{"all":{"token":false,"names":["Bear","Forest"]}}}]}, null, null, { type: 'destroyPermanentsWithNames', cardNames: ['Bear', 'Forest'] }],
      ['detonateOblivionStone', {"type":"effectProgram","program":[{"op":"destroy","objects":{"all":{"anyTypes":["Artifact","Battle","Creature","Enchantment","Planeswalker"],"not":{"counters":{"type":"fate","count":{"gt":0}}}}}},{"do":"forEach","objects":{"all":{"counters":{"type":"fate","count":{"gt":0}}}},"bind":"marked","body":[{"op":"removeCounters","objects":{"binding":"marked"},"counterType":"fate","amount":999}]}]}, (t) => { t.seats[0].battlefieldCards[1].fateCounters = 1 }, null, { type: 'detonateOblivionStone' }],
      ['destroyIfLowestManaValueNonland lowest', {"type":"effectProgram","program":[{"op":"bindNumber","bind":"lowest","amount":{"leastManaValue":{"anyTypes":["Artifact","Battle","Creature","Enchantment","Planeswalker"]}}},{"op":"destroy","objects":{"card":"source","where":{"anyTypes":["Artifact","Battle","Creature","Enchantment","Planeswalker"],"manaValueIsBound":"lowest"}}}]}, manaValues, null,
        { type: 'destroyIfLowestManaValueNonland', targetCardId: 'source' }],
      ['destroyIfLowestManaValueNonland not lowest', {"type":"effectProgram","program":[{"op":"bindNumber","bind":"lowest","amount":{"leastManaValue":{"anyTypes":["Artifact","Battle","Creature","Enchantment","Planeswalker"]}}},{"op":"destroy","objects":{"card":"golem","where":{"anyTypes":["Artifact","Battle","Creature","Enchantment","Planeswalker"],"manaValueIsBound":"lowest"}}}]}, manaValues, null,
        { type: 'destroyIfLowestManaValueNonland', targetCardId: 'golem' }],
      ['destroyAuraAttachedToLand', {"type":"effectProgram","program":[{"op":"destroy","objects":{"card":"aura","where":{"typeLineHas":"Aura","attachedTo":{"types":["Land"]}}}}]}, auraOnLand, null, { type: 'destroyAuraAttachedToLand', targetCardId: 'aura' }],
      ['destroyAuraAttachedToLand not on land', {"type":"effectProgram","program":[{"op":"destroy","objects":{"card":"aura","where":{"typeLineHas":"Aura","attachedTo":{"types":["Land"]}}}}]},
        (t) => { auraOnLand(t); t.seats[1].battlefieldCards.at(-1).attachedToCardId = 'elf' }, null,
        { type: 'destroyAuraAttachedToLand', targetCardId: 'aura' }],
      ['destroyCursesAttachedToController', {"type":"effectProgram","program":[{"op":"destroy","objects":{"all":{"controller":"you","subtype":"Curse","typeLineHas":"Aura","attachedToPlayer":"you"}}}]}, (t) => {
        t.seats[0].battlefieldCards.push(card('curse', 'Curse of Death', 'Enchantment — Aura Curse', { attachedToSeatId: 1 }))
      }, null, { type: 'destroyCursesAttachedToController' }],
    ]
  })(),
  ...(() => {
    const stats = (t) => {
      for (const seat of t.seats) for (const permanent of seat.battlefieldCards) Object.assign(permanent, { power: '2', toughness: '2' })
    }
    const equipped = (t) => { stats(t); t.seats[0].battlefieldCards[0].attachedToCardId = 'bear' }
    return [
      ['doubleAttachedCreaturePowerUntilEndOfTurn', {"type":"effectProgram","program":[{"op":"modify","objects":{"attachedToSource":true},"duration":"untilEndOfTurn","power":{"attachedCreaturePower":true},"toughness":0}]}, equipped, null, { type: 'doubleAttachedCreaturePowerUntilEndOfTurn' }],
      ['doubleAttachedCreaturePowerUntilEndOfTurn unattached', {"type":"effectProgram","program":[{"op":"modify","objects":{"attachedToSource":true},"duration":"untilEndOfTurn","power":{"attachedCreaturePower":true},"toughness":0}]}, stats, null, { type: 'doubleAttachedCreaturePowerUntilEndOfTurn' }],
      ['doublePlusOneCountersIfSubtype', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"bear"},"match":{"anyOf":[{"creatureType":"Bear"}]}},"then":[{"op":"doubleCounters","objects":{"card":"bear"},"counterType":"+1/+1"}]}]},
        (t) => { t.seats[0].battlefieldCards[1].plusOneCounters = 2 }, null,
        { type: 'doublePlusOneCountersIfSubtype', targetCardId: 'bear', subtypes: ['Bear'] }],
      ['doublePlusOneCountersIfSubtype other subtype', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"bear"},"match":{"anyOf":[{"creatureType":"Elf"}]}},"then":[{"op":"doubleCounters","objects":{"card":"bear"},"counterType":"+1/+1"}]}]},
        (t) => { t.seats[0].battlefieldCards[1].plusOneCounters = 2 }, null,
        { type: 'doublePlusOneCountersIfSubtype', targetCardId: 'bear', subtypes: ['Elf'] }],
      ['endTurn', {"type":"effectProgram","program":[{"op":"turnStructure","change":"endTurn"}]}, null, null, { type: 'endTurn' }],
      ['exchangePermanentControl', { type: 'effectProgram', program: [{ op: 'exchangeControl', objects: { card: 'elf' } }] }, null, null, { type: 'exchangePermanentControl', targetCardId: 'elf' }],
      ['exileBottomGraveyardCard', {"type":"effectProgram","program":[{"op":"exileGraveyardBottom","player":{"seat":2}}]}, (t) => { t.seats[1].graveyardCards = [card('gy-a', 'Bottom', 'Instant', { ownerSeatId: 2 }), card('gy-b', 'Top', 'Sorcery', { ownerSeatId: 2 })] }, null, { type: 'exileBottomGraveyardCard', targetSeatId: 2 }],
      ['exileBottomGraveyardCard empty', {"type":"effectProgram","program":[{"op":"exileGraveyardBottom","player":{"seat":2}}]}, null, null, { type: 'exileBottomGraveyardCard', targetSeatId: 2 }],
      ['discardHandAndDrawForArtifacts', {"type":"effectProgram","program":[{"op":"discardHand","player":"you"},{"op":"draw","players":"you","amount":{"count":{"controller":"you","types":["Artifact"]}}}]}, null, null,
        { type: 'discardHandAndDrawForArtifacts' }],
      ['destroyDragonIfTargetDealtDamage', [{"amount":1,"targetCardId":"elf","type":"effectProgram","clause":"dealDamage","targeted":false,"program":[{"op":"dealDamage","amount":1,"targetCardId":"elf"}]},{"type":"effectProgram","program":[{"do":"if","condition":{"happened":{"event":"damage","card":"elf"}},"then":[{"op":"destroy","objects":{"card":"elf","where":{"allOf":[{"types":["Creature"]},{"creatureType":"Dragon"}]}}}]}]}],
        (t) => { stats(t); t.seats[1].battlefieldCards[0].type_line = 'Creature — Dragon'; t.seats[1].battlefieldCards[0].toughness = '5' },
        null, [{ type: 'dealDamage', amount: 1, targetCardId: 'elf' }, { type: 'destroyDragonIfTargetDealtDamage', targetCardId: 'elf' }]],
      ['destroyDragonIfTargetDealtDamage no damage', {"type":"effectProgram","program":[{"do":"if","condition":{"happened":{"event":"damage","card":"elf"}},"then":[{"op":"destroy","objects":{"card":"elf","where":{"allOf":[{"types":["Creature"]},{"creatureType":"Dragon"}]}}}]}]},
        (t) => { t.seats[1].battlefieldCards[0].type_line = 'Creature — Dragon' }, null,
        { type: 'destroyDragonIfTargetDealtDamage', targetCardId: 'elf' }],
      ['damageAndDestroyWerewolf', {"type":"effectProgram","program":[{"op":"dealDamage","amount":3,"targetCardId":"elf"},{"do":"if","condition":{"objects":{"card":"elf"},"match":{"typeLineHas":"Werewolf"}},"then":[{"op":"destroy","objects":{"card":"elf"}}]}]},
        (t) => { stats(t); Object.assign(t.seats[1].battlefieldCards[0], { type_line: 'Creature — Werewolf', toughness: '5' }) }, null,
        { type: 'damageAndDestroyWerewolf', targetCardId: 'elf', amount: 3 }],
      ['damageAndDestroyWerewolf not a werewolf', {"type":"effectProgram","program":[{"op":"dealDamage","amount":3,"targetCardId":"elf"},{"do":"if","condition":{"objects":{"card":"elf"},"match":{"typeLineHas":"Werewolf"}},"then":[{"op":"destroy","objects":{"card":"elf"}}]}]},
        (t) => { stats(t); t.seats[1].battlefieldCards[0].toughness = '5' }, null,
        { type: 'damageAndDestroyWerewolf', targetCardId: 'elf', amount: 3 }],
      ['createTokenForAnyDamageTargetController creature', {"type":"effectProgram","program":[{"op":"createTokens","amount":1,"for":{"playerOrController":{"card":"elf"}},"token":{"name":"Squirrel","typeLine":"Token Creature — Squirrel","power":1,"toughness":1,"colors":["G"],"keywords":[],"oracleText":""},"error":"The target of this ability can no longer create the token."}]}, null, null, { type: 'createTokenForAnyDamageTargetController', targetCardId: 'elf' }],
      ['createTokenForAnyDamageTargetController player', {"type":"effectProgram","program":[{"op":"createTokens","amount":1,"for":{"playerOrController":{"seat":3}},"token":{"name":"Squirrel","typeLine":"Token Creature — Squirrel","power":1,"toughness":1,"colors":["G"],"keywords":[],"oracleText":""},"error":"The target of this ability can no longer create the token."}]}, null, null, { type: 'createTokenForAnyDamageTargetController', targetSeatId: 3 }],
      ['createTokenForAnyDamageTargetController gone', {"type":"effectProgram","program":[{"op":"createTokens","amount":1,"for":{"playerOrController":{"seat":3}},"token":{"name":"Squirrel","typeLine":"Token Creature — Squirrel","power":1,"toughness":1,"colors":["G"],"keywords":[],"oracleText":""},"error":"The target of this ability can no longer create the token."}]}, (t) => { t.seats[2].isEliminated = true }, null, { type: 'createTokenForAnyDamageTargetController', targetSeatId: 3 }],
      ['createTokensForSharedCreatureTypes', {"type":"effectProgram","program":[{"op":"createTokens","amount":{"count":{"controller":"you","types":["Creature"],"sharesCreatureTypeWithEquipped":true}},"token":{"name":"Soldier","typeLine":"Token Creature — Soldier","power":1,"toughness":1,"colors":["W"],"keywords":[]}}]}, (t) => {
        t.seats[0].battlefieldCards[0].attachedToCardId = 'bear'
        t.stack.cardSnapshot.tokens = [{ name: 'Soldier', type_line: 'Token Creature — Soldier', power: '1', toughness: '1',
          scryfall_uri: 'local:soldier', colors: ['W'], keywords: [] }]
      }, null, { type: 'createTokensForSharedCreatureTypes', tokenName: 'Soldier' }],
      ['chooseTargetKeywordToGrant', {"type":"effectProgram","program":[{"op":"modify","effect":{"targetCardId":"bear","duration":"untilEndOfTurn","layer":"ability","operation":{"type":"addKeywords","keywords":["Trample"]}}}]}, null, null,
        { type: 'chooseTargetKeywordToGrant', targetCardId: 'bear', candidateKeywords: ['Trample', 'Deathtouch'], chosenKeyword: 'Trample' }],
    ]
  })(),
  ...(() => {
    const graveyards = (t) => {
      t.seats[0].graveyardCards = [card('g1', 'Mine', 'Instant')]
      t.seats[1].graveyardCards = [card('g2', 'Theirs', 'Sorcery', { ownerSeatId: 2 }), card('g3', 'Theirs Too', 'Instant', { ownerSeatId: 2 })]
      t.seats[2].graveyardCards = [card('g4', 'Third', 'Instant', { ownerSeatId: 3 })]
    }
    const spell = (t) => {
      t.below.push({ id: 'spell-1', kind: 'spell', controllerSeatId: 1, ownerSeatId: 1, sourceCardId: 'relic-spell', label: 'Relic',
        targets: [], instructions: [], cardSnapshot: card('relic-spell', 'Relic', 'Artifact') })
    }
    return [
      ['grantNextSpellConvoke', { type: 'effectProgram', program: [{ op: 'grantNextSpellPermission', kind: 'convoke' }] }, null, null, { type: 'grantNextSpellConvoke' }],
      ['grantNextSpellImprovise', { type: 'effectProgram', program: [{ op: 'grantNextSpellPermission', kind: 'improvise' }] }, null, null, { type: 'grantNextSpellImprovise' }],
      ['grantNextSpellUncounterable', { type: 'effectProgram', program: [{ op: 'grantNextSpellPermission', kind: 'uncounterable' }] }, null, null, { type: 'grantNextSpellUncounterable' }],
      ['grantCascadeToNextSpellThisTurn', {
        type: 'effectProgram',
        program: [{ op: 'grantNextSpellPermission', kind: 'cascade', player: 'you' }],
      }, null, null, { type: 'grantCascadeToNextSpellThisTurn', seatId: 'controller' }],
      ['grantCascadeToNextSpellThisTurn other seat', {
        type: 'effectProgram',
        program: [{ op: 'grantNextSpellPermission', kind: 'cascade', player: { seat: 2 } }],
      }, null, null, { type: 'grantCascadeToNextSpellThisTurn', seatId: 2 }],
      ['grantCascadeToNextInstantAndSorceryThisTurn', {
        type: 'effectProgram',
        program: [
          { op: 'grantNextSpellPermission', kind: 'cascade', player: 'you', spellType: 'Instant' },
          { op: 'grantNextSpellPermission', kind: 'cascade', player: 'you', spellType: 'Sorcery' },
        ],
      }, null, null, { type: 'grantCascadeToNextInstantAndSorceryThisTurn', seatId: 'controller' }],
      ['grantNorthStarManaPermission', {"type":"effectProgram","program":[{"op":"grantNextSpellPermission","kind":"anyTypeMana","error":"The player with North Star is no longer in the game."}]}, null, null, { type: 'grantNorthStarManaPermission' }],
      ['grantNextArtifactSpellSunburst', {"type":"effectProgram","program":[{"op":"grantNextSpellPermission","kind":"artifactSunburst","player":{"seat":1},"error":"The player receiving the Sunburst permission is no longer in the game."}]}, null, null, { type: 'grantNextArtifactSpellSunburst', seatId: 1 }],
      ['grantNextArtifactSpellSunburst missing', {"type":"effectProgram","program":[{"op":"grantNextSpellPermission","kind":"artifactSunburst","player":{"seat":9},"error":"The player receiving the Sunburst permission is no longer in the game."}]}, null, null, { type: 'grantNextArtifactSpellSunburst', seatId: 9 }],
      ['grantSunburstToEventSpell', {"type":"effectProgram","program":[{"op":"setSpellSunburst","stackObject":"spell-1","colors":["W","u","U","C"]}]}, spell, null, { type: 'grantSunburstToEventSpell', stackObjectId: 'spell-1', manaColors: ['W', 'u', 'U', 'C'] }],
      ['exileEachOpponentGraveyards', { type: 'effectProgram', program: [{ op: 'exileGraveyard', players: 'opponents', reportCards: true }] }, graveyards, null, { type: 'exileEachOpponentGraveyards' }],
      ['exilePlayerGraveyards', {"type":"effectProgram","program":[{"op":"exileGraveyard","players":{"set":"all","where":{"seats":[1,3]}},"reportCards":true}]}, graveyards, null, { type: 'exilePlayerGraveyards', targetSeatIds: [1, 3] }],
      ['exileTargetPlayersGraveyard', {
        type: 'effectProgram',
        program: [
          {
            do: 'require',
            condition: { playerExists: { seat: 2 } },
            error: 'The targeted player is no longer in the game.',
          },
          { op: 'exileGraveyard', players: { seat: 2 }, reportCards: true },
        ],
      }, graveyards, null, { type: 'exileTargetPlayersGraveyard', targetSeatId: 2 }],
      ['exileTargetPlayersGraveyard missing', {
        type: 'effectProgram',
        program: [
          {
            do: 'require',
            condition: { playerExists: { seat: 9 } },
            error: 'The targeted player is no longer in the game.',
          },
          { op: 'exileGraveyard', players: { seat: 9 }, reportCards: true },
        ],
      }, graveyards, null, { type: 'exileTargetPlayersGraveyard', targetSeatId: 9 }],
    ]
  })(),
  ...(() => {
    const stats = (t) => {
      for (const seat of t.seats) for (const permanent of seat.battlefieldCards) Object.assign(permanent, { power: '2', toughness: '2' })
    }
    return [
      ['grantKeywordsToMultipleTargets', {"type":"effectProgram","program":[{"do":"forEach","cardIds":["bear","golem"],"bind":"target","body":[{"op":"modify","objects":{"binding":"target"},"duration":"untilEndOfTurn","addKeywords":["Flying"]}]}]}, null, null,
        { type: 'grantKeywordsToMultipleTargets', targetCardIds: ['bear', 'golem'], keywords: ['Flying'] }],
      ['grantMenaceToAttackingCreaturesUntilEndOfTurn', {"type":"effectProgram","program":[{"op":"modify","objects":{"all":{"attacking":true,"types":["Creature"]}},"duration":"untilEndOfTurn","addKeywords":["Menace"]}]},
        (t) => { t.turnState.attackers = [{ cardId: 'bear', defendingSeatId: 2 }] }, null,
        { type: 'grantMenaceToAttackingCreaturesUntilEndOfTurn' }],
      ['grantMenaceToAttackingCreaturesUntilEndOfTurn no attackers', {"type":"effectProgram","program":[{"op":"modify","objects":{"all":{"attacking":true,"types":["Creature"]}},"duration":"untilEndOfTurn","addKeywords":["Menace"]}]}, null, null,
        { type: 'grantMenaceToAttackingCreaturesUntilEndOfTurn' }],
      ['grantExaltedToControlledDefenders', {"type":"effectProgram","program":[{"op":"modify","objects":{"all":{"controller":"you","types":["Creature"],"hasKeyword":"Defender"}},"duration":"untilEndOfTurn","addKeywords":["Exalted"]}]},
        (t) => { t.seats[0].battlefieldCards[1].keywords = ['Defender'] }, null, { type: 'grantExaltedToControlledDefenders' }],
      ['loseGameIfControllerGraveyardEmpty', {
        type: 'effectProgram',
        program: [
          {
            do: 'if',
            condition: { all: [{ playerExists: 'you' }, { compare: { graveyardSize: 'you' }, is: 'eq', to: 0 }] },
            then: [{ op: 'endGame', result: 'lose', player: 'you' }],
          },
        ],
      }, null, null, { type: 'loseGameIfControllerGraveyardEmpty' }],
      ['loseGameIfControllerGraveyardEmpty not empty', {
        type: 'effectProgram',
        program: [
          {
            do: 'if',
            condition: { all: [{ playerExists: 'you' }, { compare: { graveyardSize: 'you' }, is: 'eq', to: 0 }] },
            then: [{ op: 'endGame', result: 'lose', player: 'you' }],
          },
        ],
      },
        (t) => { t.seats[0].graveyardCards = [card('g1', 'Old', 'Instant')] }, null, { type: 'loseGameIfControllerGraveyardEmpty' }],
      ['fightAttachedCreatureWithTarget', {"type":"effectProgram","program":[{"op":"fight","firstAttachedBySource":true,"second":"elf"}]},
        (t) => { stats(t); t.seats[0].battlefieldCards[0].attachedToCardId = 'bear' }, null,
        { type: 'fightAttachedCreatureWithTarget', targetCardId: 'elf' }],
      ['fightAttachedCreatureWithTarget unattached', {"type":"effectProgram","program":[{"op":"fight","firstAttachedBySource":true,"second":"elf"}]},
        stats, null, { type: 'fightAttachedCreatureWithTarget', targetCardId: 'elf' }],
      ['exilePermanentAndControllerDrawCards', {"type":"effectProgram","program":[{"do":"forEach","objects":{"card":"elf","where":{"anyTypes":["Artifact","Battle","Creature","Enchantment","Planeswalker"],"not":{"types":["Land"]}}},"bind":"exiled","body":[{"op":"exilePermanent","objects":{"binding":"exiled"}},{"do":"if","condition":{"not":{"objects":{"binding":"exiled"},"match":{}}},"then":[{"op":"draw","players":{"binding":"exiled"},"amount":2}]}]}]}, null, null,
        { type: 'exilePermanentAndControllerDrawCards', targetCardId: 'elf', count: 2 }],
      ['exilePermanentAndControllerDrawCards land', {"type":"effectProgram","program":[{"do":"forEach","objects":{"card":"opp-forest","where":{"anyTypes":["Artifact","Battle","Creature","Enchantment","Planeswalker"],"not":{"types":["Land"]}}},"bind":"exiled","body":[{"op":"exilePermanent","objects":{"binding":"exiled"}},{"do":"if","condition":{"not":{"objects":{"binding":"exiled"},"match":{}}},"then":[{"op":"draw","players":{"binding":"exiled"},"amount":2}]}]}]}, null, null,
        { type: 'exilePermanentAndControllerDrawCards', targetCardId: 'opp-forest', count: 2 }],
    ]
  })(),
  ...(() => {
    const stats = (t) => {
      for (const seat of t.seats) for (const permanent of seat.battlefieldCards) Object.assign(permanent, { power: '2', toughness: '2' })
    }
    return [
      ['modifyAttackingCreaturesUntilEndOfTurn', {"type":"effectProgram","program":[{"op":"modify","objects":{"all":{"attacking":true,"types":["Creature"]}},"duration":"untilEndOfTurn","power":1,"toughness":0}]},
        (t) => { t.turnState.attackers = [{ cardId: 'bear', defendingSeatId: 2 }, { cardId: 'golem', defendingSeatId: 2 }] }, null,
        { type: 'modifyAttackingCreaturesUntilEndOfTurn', power: 1, toughness: 0 }],
      ['modifyOpponentCreaturesUntilEndOfTurn', {"type":"effectProgram","program":[{"op":"modify","objects":{"all":{"controller":"opponents","types":["Creature"]}},"power":-1,"toughness":-1}]}, null, null, { type: 'modifyOpponentCreaturesUntilEndOfTurn' }],
      ['modifyTargetPowerByCurrentPowerUntilEndOfTurn', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"bear"},"match":{"types":["Creature"]}},"then":[{"op":"modify","objects":{"card":"bear"},"duration":"untilEndOfTurn","power":{"powerOf":{"card":"bear"}},"toughness":0},{"op":"scheduleAtEndStep","action":"sacrifice","objects":{"source":true}}]}]}, stats, null,
        { type: 'modifyTargetPowerByCurrentPowerUntilEndOfTurn', targetCardId: 'bear', scheduleSourceSacrificeAtNextEndStep: true }],
      ['modifyTargetPowerByCurrentPowerUntilEndOfTurn noncreature', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"forest"},"match":{"types":["Creature"]}},"then":[{"op":"modify","objects":{"card":"forest"},"duration":"untilEndOfTurn","power":{"powerOf":{"card":"forest"}},"toughness":0}]}]}, null, null,
        { type: 'modifyTargetPowerByCurrentPowerUntilEndOfTurn', targetCardId: 'forest' }],
      ['modifyTargetPowerToughnessByBasicLandTypes', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"bear"},"match":{"types":["Creature"]}},"then":[{"op":"modify","objects":{"card":"bear"},"duration":"untilEndOfTurn","power":{"domain":"you"},"toughness":{"domain":"you"}}]}]}, null, null,
        { type: 'modifyTargetPowerToughnessByBasicLandTypes', targetCardId: 'bear' }],
      ['modifyTargetPowerToughnessByCreatureCount', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"bear"},"match":{"types":["Creature"]}},"then":[{"op":"modify","objects":{"card":"bear"},"duration":"untilEndOfTurn","power":{"count":{"controller":"you","types":["Creature"],"excludeCard":"bear"}},"toughness":{"count":{"controller":"you","types":["Creature"],"excludeCard":"bear"}}}]}]}, null, null,
        { type: 'modifyTargetPowerToughnessByCreatureCount', targetCardId: 'bear', duration: 'untilEndOfTurn' }],
      ['modifyTargetPowerToughnessBySubtypeCount', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"bear"},"match":{"types":["Creature"]}},"then":[{"op":"modify","objects":{"card":"bear"},"duration":"untilEndOfTurn","power":{"count":{"controller":"you","creatureType":"Golem"}},"toughness":{"count":{"controller":"you","creatureType":"Golem"}}}]}]}, null, null,
        { type: 'modifyTargetPowerToughnessBySubtypeCount', targetCardId: 'bear', subtype: 'Golem', duration: 'untilEndOfTurn' }],
      ['modifyTargetPowerToughnessBySubtypeCount gates', {"type":"effectProgram","program":[{"op":"modify","objects":{"card":"bear"},"duration":"untilEndOfTurn","power":{"count":{"controller":"you","types":["Land"],"subtype":"Gate"}},"toughness":{"count":{"controller":"you","types":["Land"],"subtype":"Gate"}}}]},
        (t) => { t.seats[0].battlefieldCards.push(card('gate', 'Gate', 'Land — Gate')) }, null,
        { type: 'modifyTargetPowerToughnessBySubtypeCount', targetCardId: 'bear', subtype: 'Gate', duration: 'untilEndOfTurn' }],
      ['modifyTargetToughnessByManaValue', {"type":"effectProgram","program":[{"op":"modify","objects":{"card":"bear"},"duration":"untilEndOfTurn","power":0,"toughness":{"manaValueOf":"bear"}}]},
        (t) => { t.seats[0].battlefieldCards[1].cmc = 3 }, null, { type: 'modifyTargetToughnessByManaValue', targetCardId: 'bear' }],
      ['modifyAttachedCreatureByEventLifeGain', {"type":"effectProgram","program":[{"do":"if","condition":{"compare":2,"is":"gt","to":0},"then":[{"op":"modify","objects":{"attachedToSource":true},"duration":"untilEndOfTurn","power":2,"toughness":2}]}]},
        (t) => { t.seats[0].battlefieldCards[0].attachedToCardId = 'bear' }, null, { type: 'modifyAttachedCreatureByEventLifeGain', amount: 2 }],
    ]
  })(),
  ['preventAllCombatDamageThisTurn', {
    type: 'effectProgram',
    program: [
      {
        op: 'addReplacement',
        effect: {
          sourceCardId: 'sourceCard',
          eventType: 'damage',
          duration: 'untilEndOfTurn',
          combatDamageOnly: true,
          operation: { type: 'prevent' },
        },
      },
    ],
  }],
  ['preventCombatDamageToTarget', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"bear"},"match":{}},"then":[{"op":"addReplacement","effect":{"sourceCardId":"sourceCard","eventType":"damage","duration":"untilEndOfTurn","targetCardId":"bear","combatDamageOnly":true,"operation":{"type":"prevent"}}}]}]}],
  ['preventCombatDamageToTarget missing', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"nothing"},"match":{}},"then":[{"op":"addReplacement","effect":{"sourceCardId":"sourceCard","eventType":"damage","duration":"untilEndOfTurn","targetCardId":"nothing","combatDamageOnly":true,"operation":{"type":"prevent"}}}]}]}],
  ['preventDamageToControllerFromAttackingNonFlyingCreatures', {
    type: 'effectProgram',
    program: [
      {
        op: 'addReplacement',
        effect: {
          sourceCardId: 'sourceCard',
          eventType: 'damage',
          duration: 'untilEndOfTurn',
          targetSeatId: 'controller',
          combatDamageOnly: true,
          preventsDamageToControllerFromAttackingNonFlyingCreatures: true,
          operation: { type: 'prevent' },
        },
      },
    ],
  }],
  ['preventNextDamageFromSource', {"type":"effectProgram","program":[{"op":"addReplacement","effect":{"sourceCardId":"sourceCard","eventType":"damage","duration":"untilEndOfTurn","damageSourceCardId":"sourceCard","remainingAmount":3,"operation":{"type":"preventUpToAmount","amount":3}}}]}],
  ['removeTargetCreatureFromCombat', {"type":"effectProgram","program":[{"op":"removeFromCombat","objects":{"card":"bear"}}]}, (t) => { t.turnState.attackers = [{ cardId: 'bear', defendingSeatId: 2 }, { cardId: 'golem', defendingSeatId: 2 }] }],
  ['putTopCardOnBottom', { type: 'effectProgram', program: [{ op: 'putTopOnBottom', player: 'you' }] }],
  ['putTopCardOnBottom missing', { type: 'effectProgram', program: [{ op: 'putTopOnBottom', player: { seat: 9 } }] }],
  ['returnAllEnchantmentCardsFromGraveyard', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","prompt":"The enchantment cards in your graveyard.","min":0,"max":100,"all":true,"from":{"cards":{"player":"you","zones":[{"zone":"graveyard","where":{"token":false,"typeLineHas":"Enchantment"}}]}},"bind":"enchantments"},{"do":"forEach","entries":"enchantments","bind":"enchantment","body":[{"op":"moveGraveyardCard","cardFrom":"enchantment","to":"hand"}]}]}, (t) => {
    t.seats[0].graveyardCards = [card('e1', 'Aura', 'Enchantment — Aura'), card('e2', 'Spell', 'Instant'),
      card('e3', 'Saga', 'Enchantment — Saga')]
  }],
  ['removeUpToCounters none', {
    type: 'effectProgram',
    program: [
      {
        op: 'removeCounters',
        objects: { card: 'bear' },
        counterType: 'charge',
        amount: 2,
        reportRemaining: true,
      },
    ],
  }],
  ['removeSourceCounter', {
    type: 'effectProgram',
    program: [
      {
        op: 'removeCounters',
        objects: { source: true },
        counterType: 'charge',
        amount: 1,
        reportRemaining: true,
      },
    ],
  }],
  ['returnTargetToHandAtNextEndStep', {
    type: 'effectProgram',
    program: [{ op: 'scheduleAtEndStep', action: 'returnToHand', objects: { card: 'elf' } }],
  }],
  ['returnSourceToHandAtNextEndStep', {
    type: 'effectProgram',
    program: [{ op: 'scheduleAtEndStep', action: 'returnToHand', objects: { source: true } }],
  }],
  ['returnMultipleCreaturesToOwnersHand', { type: 'effectProgram', targetCardIds: ['bear', 'elf', 'forest'],
    program: [{ do: 'forEach', cardIds: { slot: 'targetCardIds' }, bind: 'returned', body: [{ do: 'if',
      condition: { objects: { binding: 'returned' }, match: { types: ['Creature'], lacksTypeLineHas: 'Spacecraft' } },
      then: [{ op: 'move', objects: { binding: 'returned' }, to: 'hand' }] }] }] },
  (t) => { t.stack.targets = [{ cardId: 'bear' }, { cardId: 'elf' }, { cardId: 'forest' }] }],
  ['sacrificeSourceThenTargetUnblockable', {"type":"effectProgram","program":[{"op":"modify","objects":{"card":"bear"},"addKeywords":["Can't be blocked"],"duration":"untilEndOfTurn"}]}],
  ['sacrificeSourceThenTargetUnblockable not sacrificed', {"type":"effectProgram","program":[]}],
  ['setLifeToHalfStartingLife', {
    type: 'effectProgram',
    program: [
      {
        do: 'require',
        condition: { playerExists: 'you' },
        error: 'The life-total target is no longer in the game.',
      },
      { op: 'setLife', players: 'you', to: 'halfStarting' },
    ],
  }, (t) => { t.seats[0].startingLifeTotal = 25 }],
  ['setLifeToHalfStartingLife missing', {
    type: 'effectProgram',
    program: [
      {
        do: 'require',
        condition: { playerExists: { seat: 9 } },
        error: 'The life-total target is no longer in the game.',
      },
      { op: 'setLife', players: { seat: 9 }, to: 'halfStarting' },
    ],
  }],
  ['setDayIfUnset', {"type":"effectProgram","program":[{"op":"dayNight","change":"setDayIfUnset"}]}],
  ['setDayIfUnset already night', {"type":"effectProgram","program":[{"op":"dayNight","change":"setDayIfUnset"}]}, (t) => { t.turnState.dayNight = 'night' }],
  ['toggleDayNight', { type: 'effectProgram', program: [{ op: 'dayNight', change: 'toggle' }] }],
  ['toggleDayNight from night', { type: 'effectProgram', program: [{ op: 'dayNight', change: 'toggle' }] }, (t) => { t.turnState.dayNight = 'night' }],
  ['returnCreatureToBattlefieldAtNextEndStep', { type: 'effectProgram', program: [{ op: 'scheduleGraveyardReturn', card: 'g1' }] },
    (t) => { t.seats[0].graveyardCards = [card('g1', 'Dead Bear', 'Creature — Bear')] }],
  ['returnCreatureToBattlefieldAtNextEndStep noncreature', { type: 'effectProgram', program: [{ op: 'scheduleGraveyardReturn', card: 'g1' }] }, (t) => { t.seats[0].graveyardCards = [card('g1', 'Spell', 'Instant')] }],
  ['scheduleDestroyAtNextEndStepIfDidNotAttack', {
    type: 'effectProgram',
    program: [{ op: 'scheduleAtEndStep', action: 'destroyIfDidNotAttack', objects: { card: 'bear' } }],
  }],
  ['scheduleDestroyAtNextEndStepIfDidNotAttack end step', {
    type: 'effectProgram',
    program: [{ op: 'scheduleAtEndStep', action: 'destroyIfDidNotAttack', objects: { card: 'elf' } }],
  }, (t) => { t.turnState.step = 'endStep' }],
  ['shuffleSourceIntoOwnerLibrary', {"type":"effectProgram","program":[{"op":"shuffleGraveyardCardIntoLibrary","source":true,"ownerFallback":"sourceOwner","error":"The artifact owner's library is unavailable."}]}, (t) => {
    const [source] = t.seats[0].battlefieldCards.splice(0, 1)
    t.seats[0].graveyardCards = [source]
  }],
  ['shuffleSourceIntoOwnerLibrary still on battlefield', {"type":"effectProgram","program":[{"op":"shuffleGraveyardCardIntoLibrary","source":true,"ownerFallback":"sourceOwner","error":"The artifact owner's library is unavailable."}]}],
  ['shuffleSourceIntoOwnerLibrary no library', {"type":"effectProgram","program":[{"op":"shuffleGraveyardCardIntoLibrary","source":true,"ownerFallback":"sourceOwner","error":"The artifact owner's library is unavailable."}]}, (t) => {
    const [source] = t.seats[0].battlefieldCards.splice(0, 1)
    t.seats[0].graveyardCards = [source]
    delete t.seats[0].mainDeck
  }],
  ['markCreatureDoesNotUntapWhileSourceOnBattlefield', {
    type: 'effectProgram',
    program: [{ op: 'preventUntap', objects: { card: 'elf' }, whileSourceOnBattlefield: true }],
  }],
  ['markCreatureDoesNotUntapWhileSourceOnBattlefield twice', {
    type: 'effectProgram',
    program: [{ op: 'preventUntap', objects: { card: 'elf' }, whileSourceOnBattlefield: true }],
  }, (t) => { t.seats[1].battlefieldCards[0].doesNotUntapWhileSourceOnBattlefieldCardIds = ['source'] }],
  ['markCreatureDoesNotUntapWhileSourceOnBattlefield source gone', {
    type: 'effectProgram',
    program: [{ op: 'preventUntap', objects: { card: 'elf' }, whileSourceOnBattlefield: true }],
  }, (t) => { t.seats[0].battlefieldCards.splice(0, 1) }],
  ['restoreOwnedCreatureControl', { type: 'effectProgram', program: [{ op: 'restoreOwnerControl', cardTypes: 'creature' }] }, (t) => {
    const [elf] = t.seats[1].battlefieldCards.splice(0, 1)
    t.seats[0].battlefieldCards.push(elf)
    t.seats[1].battlefieldCards.push(Object.assign(card('stolen', 'Stolen', 'Creature — Bear'), { ownerSeatId: 1 }))
    t.seats[0].battlefieldCards.push(card('opp-land', 'Land', 'Land', { ownerSeatId: 2 }))
  }],
  ['returnLandToHandChoice', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","from":{"controller":"you","typeLineHas":"Land","flipped":false},"min":1,"max":1,"bind":"land","prompt":"Choose a land you control to return to its owner's hand."},{"op":"move","objects":{"binding":"land"},"to":"hand"}]}, null, { cardIds: ['forest'] }],
  ['returnLandToHandChoice opponent-owned', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","from":{"controller":"you","typeLineHas":"Land","flipped":false},"min":1,"max":1,"bind":"land","prompt":"Choose a land you control to return to its owner's hand."},{"op":"move","objects":{"binding":"land"},"to":"hand"}]}, (t) => {
    const [land] = t.seats[1].battlefieldCards.splice(1, 1)
    t.seats[0].battlefieldCards.push(land)
  }, { cardIds: ['opp-forest'] }],
  ['returnLandToHandChoice optional decline', [{"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","from":{"controller":"you","typeLineHas":"Land","flipped":false},"min":0,"max":1,"bind":"land","prompt":"Choose a land you control to return to its owner's hand, or none."},{"do":"if","condition":{"not":{"bound":"land"}},"then":[{"do":"skipRemainingInstructions"}]},{"op":"move","objects":{"binding":"land"},"to":"hand"}]},{"type":"effectProgram","label":"Gain life.","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The target player cannot gain life right now."},{"op":"gainLife","players":"you","amount":2}]}], null, { cardIds: [] }],
  ['returnLandToHandChoice optional', [{"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","from":{"controller":"you","typeLineHas":"Land","flipped":false},"min":0,"max":1,"bind":"land","prompt":"Choose a land you control to return to its owner's hand, or none."},{"do":"if","condition":{"not":{"bound":"land"}},"then":[{"do":"skipRemainingInstructions"}]},{"op":"move","objects":{"binding":"land"},"to":"hand"}]},{"type":"effectProgram","label":"Gain life.","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The target player cannot gain life right now."},{"op":"gainLife","players":"you","amount":2}]}], null, { cardIds: ['plains'] }],
  ['returnLandToHandChoice desert not returned', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","from":{"controller":"you","typeLineHas":"Land","flipped":false},"min":1,"max":1,"bind":"land","prompt":"Choose a land you control to return to its owner's hand."},{"do":"if","condition":{"objects":{"binding":"land"},"match":{"subtype":"Desert","another":true}},"then":[{"op":"move","objects":{"binding":"land"},"to":"hand"},{"op":"inspectLibrary","player":"you","mode":"surveil","count":1}],"else":[{"op":"move","objects":{"binding":"land"},"to":"hand"}]}]}, null, { cardIds: ['forest'] }],
  ['optionalCounterPlacement place', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"source":true},"match":{}},"then":[{"do":"require","condition":{"playerExists":"you"},"error":"The player choosing whether to place a counter is no longer in the game."},{"do":"may","chooser":"you","prompt":"You may put a charge counter on this artifact.","yesLabel":"Place the counter","noLabel":"Decline","then":[{"op":"addCounters","objects":{"source":true},"counterType":"charge","amount":1,"reportRemaining":true}]}]}]}, null, 'yes'],
  ['optionalCounterPlacement decline', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"source":true},"match":{}},"then":[{"do":"require","condition":{"playerExists":"you"},"error":"The player choosing whether to place a counter is no longer in the game."},{"do":"may","chooser":"you","prompt":"You may put a charge counter on this artifact.","yesLabel":"Place the counter","noLabel":"Decline","then":[{"op":"addCounters","objects":{"source":true},"counterType":"charge","amount":1,"reportRemaining":true}]}]}]}, null, 'no'],
  ['optionalCounterPlacement amount', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"bear"},"match":{}},"then":[{"do":"require","condition":{"playerExists":"you"},"error":"The player choosing whether to place a counter is no longer in the game."},{"do":"may","chooser":"you","prompt":"You may put that many charge counters on this artifact.","yesLabel":"Place the counter","noLabel":"Decline","then":[{"op":"addCounters","objects":{"card":"bear"},"counterType":"charge","amount":3,"reportRemaining":true}]}]}]}, null, 'yes'],
  ['optionalCounterPlacement missing', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"nothing"},"match":{}},"then":[{"do":"require","condition":{"playerExists":"you"},"error":"The player choosing whether to place a counter is no longer in the game."},{"do":"may","chooser":"you","prompt":"You may put a charge counter on this artifact.","yesLabel":"Place the counter","noLabel":"Decline","then":[{"op":"addCounters","objects":{"card":"nothing"},"counterType":"charge","amount":1,"reportRemaining":true}]}]}]}, null, 'yes'],
  ['sacrificeCreatureChoice', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":{"seat":1},"min":1,"max":1,"bind":"sacrificed","from":{"controller":{"seat":1},"types":["Creature"]},"prompt":"Choose a creature to sacrifice."},{"op":"sacrifice","objects":{"binding":"sacrificed"}}]}, (t) => { t.stack.kind = 'triggeredAbility' }, { cardIds: ['bear'] }],
  ['sacrificeCreatureChoice opponent', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":{"seat":2},"min":1,"max":1,"bind":"sacrificed","from":{"controller":{"seat":2},"types":["Creature"]},"prompt":"Choose a creature to sacrifice."},{"op":"sacrifice","objects":{"binding":"sacrificed"}}]}, (t) => {
    t.stack.kind = 'triggeredAbility'
    t.seats[1].battlefieldCards.push(card('elf2', 'Elf', 'Creature — Elf', { ownerSeatId: 2 }))
  }, { cardIds: ['elf'] }],
  ['sacrificeCreatureChoice token', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":{"seat":1},"min":1,"max":1,"bind":"sacrificed","from":{"controller":{"seat":1},"types":["Creature"]},"prompt":"Choose a creature to sacrifice."},{"op":"sacrifice","objects":{"binding":"sacrificed"}},{"do":"if","condition":{"bound":"sacrificed"},"then":[{"op":"createTokens","token":{"name":"Walker","typeLine":"Token Creature — Zombie","power":2,"toughness":2,"colors":["B"],"keywords":[]},"amount":1}]}]}, (t) => { t.stack.kind = 'triggeredAbility' }, { cardIds: ['golem'] }],
  ['sacrificeCreatureChoice nontoken', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":{"seat":1},"min":1,"max":1,"bind":"sacrificed","from":{"controller":{"seat":1},"types":["Creature"],"token":false},"prompt":"Choose a nontoken creature to sacrifice."},{"op":"sacrifice","objects":{"binding":"sacrificed"}}]}, (t) => {
    t.stack.kind = 'triggeredAbility'
    t.seats[0].battlefieldCards.push(card('tok', 'Token', 'Token Creature — Bear', { isToken: true }))
  }, { cardIds: ['construct'] }],
  ['sacrificeCreatureChoice decline', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":{"seat":1},"min":0,"max":1,"bind":"sacrificed","from":{"controller":{"seat":1},"types":["Creature"]},"prompt":"Choose a creature to sacrifice, or none."},{"op":"sacrifice","objects":{"binding":"sacrificed"}}]}, (t) => { t.stack.kind = 'triggeredAbility' }, { cardIds: [] }],
  ['sacrificeCreatureChoice unseated', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":{"seat":2},"min":1,"max":1,"bind":"sacrificed","from":{"controller":{"seat":2},"types":["Creature"]},"prompt":"Choose a creature to sacrifice."},{"op":"sacrifice","objects":{"binding":"sacrificed"}}]}, (t) => { delete t.seats[1].resumeToken }],
  ['sacrificeCreatureChoice no creatures', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":{"seat":3},"min":1,"max":1,"bind":"sacrificed","from":{"controller":{"seat":3},"types":["Creature"]},"prompt":"Choose a creature to sacrifice."},{"op":"sacrifice","objects":{"binding":"sacrificed"}}]}, (t) => { t.stack.kind = 'triggeredAbility' }],
  ['beginDiscover', {"type":"effectProgram","program":[{"op":"discover","player":"you","manaValue":3}]}],
  ['beginDiscover missing', {"type":"effectProgram","program":[{"op":"discover","player":{"seat":9},"manaValue":3}]}],
  ['preventCombatDamageByTarget', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"elf"},"match":{}},"then":[{"op":"addReplacement","effect":{"sourceCardId":"sourceCard","eventType":"damage","duration":"untilEndOfTurn","damageSourceCardId":"elf","combatDamageOnly":true,"operation":{"type":"prevent"}}}]}]}],
  ['preventCombatDamageByTarget missing', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"nothing"},"match":{}},"then":[{"op":"addReplacement","effect":{"sourceCardId":"sourceCard","eventType":"damage","duration":"untilEndOfTurn","damageSourceCardId":"nothing","combatDamageOnly":true,"operation":{"type":"prevent"}}}]}]}],
  ['preventCombatDamageToOrByTarget', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"bear"},"match":{}},"then":[{"op":"addReplacement","effect":{"sourceCardId":"sourceCard","eventType":"damage","duration":"untilEndOfTurn","damageToOrByCardId":"bear","combatDamageOnly":true,"operation":{"type":"prevent"}}}]}]}],
  ['addDiceResultToSource', {"type":"effectProgram","program":[{"op":"addCounters","objects":{"source":true},"counterType":"charge","amount":4,"reportRemaining":true}]}],
  ['addDiceResultToSource roll', { type: 'effectProgram', program: [{ op: 'rollDie', sides: 20, bind: 'roll' },
    { op: 'addCounters', objects: { source: true }, counterType: 'charge', amount: { boundNumber: 'roll' }, reportRemaining: true }] }],
  ['addDiceResultToSource no roll', {"type":"effectProgram","program":[{"op":"addCounters","objects":{"source":true},"counterType":"charge","amount":0,"reportRemaining":true}]}],
  ['returnArtifactCardFromGraveyardToHand', {"type":"effectProgram","program":[{"do":"if","condition":{"cardIn":{"card":"a1","zone":"graveyard","player":"you","where":{"token":false,"typeLineHas":"Artifact"}}},"then":[{"op":"returnGraveyardCardToHand","card":"a1"}]}]}, (t) => {
    t.seats[0].graveyardCards = [card('a1', 'Relic', 'Artifact'), card('a2', 'Golem', 'Artifact Creature — Golem'),
      card('a3', 'Spell', 'Instant')]
    t.seats[1].graveyardCards = [card('a4', 'Opp Relic', 'Artifact', { ownerSeatId: 2 })]
  }],
  ['returnArtifactCardFromGraveyardToHand creature filter', {"type":"effectProgram","program":[{"do":"if","condition":{"cardIn":{"card":"a1","zone":"graveyard","player":"you","where":{"token":false,"typeLineHas":"Artifact","types":["Creature"]}}},"then":[{"op":"returnGraveyardCardToHand","card":"a1"}]}]}, (t) => {
    t.seats[0].graveyardCards = [card('a1', 'Relic', 'Artifact'), card('a2', 'Golem', 'Artifact Creature — Golem'),
      card('a3', 'Spell', 'Instant')]
    t.seats[1].graveyardCards = [card('a4', 'Opp Relic', 'Artifact', { ownerSeatId: 2 })]
  }],
  ['returnArtifactCardFromGraveyardToHand artifact creature', {"type":"effectProgram","program":[{"do":"if","condition":{"cardIn":{"card":"a2","zone":"graveyard","player":"you","where":{"token":false,"typeLineHas":"Artifact","types":["Creature"]}}},"then":[{"op":"returnGraveyardCardToHand","card":"a2"}]}]}, (t) => {
    t.seats[0].graveyardCards = [card('a1', 'Relic', 'Artifact'), card('a2', 'Golem', 'Artifact Creature — Golem'),
      card('a3', 'Spell', 'Instant')]
    t.seats[1].graveyardCards = [card('a4', 'Opp Relic', 'Artifact', { ownerSeatId: 2 })]
  }],
  ['returnArtifactCardFromGraveyardToHand instant', {"type":"effectProgram","program":[{"do":"if","condition":{"cardIn":{"card":"a3","zone":"graveyard","player":"you","where":{"token":false,"typeLineHas":"Artifact"}}},"then":[{"op":"returnGraveyardCardToHand","card":"a3"}]}]}, (t) => {
    t.seats[0].graveyardCards = [card('a1', 'Relic', 'Artifact'), card('a2', 'Golem', 'Artifact Creature — Golem'),
      card('a3', 'Spell', 'Instant')]
    t.seats[1].graveyardCards = [card('a4', 'Opp Relic', 'Artifact', { ownerSeatId: 2 })]
  }],
  ['returnArtifactCardFromGraveyardToHand opponent graveyard', {"type":"effectProgram","program":[{"do":"if","condition":{"cardIn":{"card":"a4","zone":"graveyard","player":"you","where":{"token":false,"typeLineHas":"Artifact"}}},"then":[{"op":"returnGraveyardCardToHand","card":"a4"}]}]}, (t) => {
    t.seats[0].graveyardCards = [card('a1', 'Relic', 'Artifact'), card('a2', 'Golem', 'Artifact Creature — Golem'),
      card('a3', 'Spell', 'Instant')]
    t.seats[1].graveyardCards = [card('a4', 'Opp Relic', 'Artifact', { ownerSeatId: 2 })]
  }],
  ['putCreatureFromHandToBattlefieldChoice any', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"handCreature","prompt":"You may put a creature card from your hand onto the battlefield.","from":{"cards":{"player":"you","decline":"Decline","zones":[{"zone":"hand","label":"Put","where":{"token":false,"typeLineHas":"Creature"}}]}}},{"op":"putHandCreatureOntoBattlefield","cardFrom":"handCreature"}]}, (t) => {
    t.seats[0].handCards.push(card('hc1', 'Hero', 'Creature — Human Hero'), card('hc2', 'Wolf', 'Creature — Wolf'))
  }, 'hc2'],
  ['putCreatureFromHandToBattlefieldChoice subtype', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"handCreature","prompt":"You may put a Hero creature card from your hand onto the battlefield.","from":{"cards":{"player":"you","decline":"Decline","zones":[{"zone":"hand","label":"Put","where":{"token":false,"typeLineHas":"Creature","creatureType":"Hero"}}]}}},{"op":"putHandCreatureOntoBattlefield","cardFrom":"handCreature"}]}, (t) => {
    t.seats[0].handCards.push(card('hc1', 'Hero', 'Creature — Human Hero'), card('hc2', 'Wolf', 'Creature — Wolf'))
  }, 'hc1'],
  ['putCreatureFromHandToBattlefieldChoice decline', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"handCreature","prompt":"You may put a creature card from your hand onto the battlefield.","from":{"cards":{"player":"you","decline":"Decline","zones":[{"zone":"hand","label":"Put","where":{"token":false,"typeLineHas":"Creature"}}]}}},{"op":"putHandCreatureOntoBattlefield","cardFrom":"handCreature"}]}, (t) => {
    t.seats[0].handCards.push(card('hc1', 'Hero', 'Creature — Human Hero'), card('hc2', 'Wolf', 'Creature — Wolf'))
  }, 'decline'],
  ['putCreatureFromHandToBattlefieldChoice shared types', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"handCreature","prompt":"You may put a creature card from your hand onto the battlefield.","from":{"cards":{"player":"you","decline":"Decline","zones":[{"zone":"hand","label":"Put","where":{"token":false,"typeLineHas":"Creature","anyOf":[{"creatureType":"Wolf"}]}}]}}},{"op":"putHandCreatureOntoBattlefield","cardFrom":"handCreature"}]}, (t) => {
    t.seats[0].handCards.push(card('hc1', 'Hero', 'Creature — Human Hero'), card('hc2', 'Wolf', 'Creature — Wolf'))
  }, 'hc2'],
  ['putCreatureFromHandToBattlefieldChoice none', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"handCreature","prompt":"You may put a Hero creature card from your hand onto the battlefield.","from":{"cards":{"player":"you","decline":"Decline","zones":[{"zone":"hand","label":"Put","where":{"token":false,"typeLineHas":"Creature","creatureType":"Hero"}}]}}},{"op":"putHandCreatureOntoBattlefield","cardFrom":"handCreature"}]}],
  ['returnAurasFromTargetPermanent', {"type":"effectProgram","program":[{"op":"returnAttachedAuras","card":"elf"}]}, (t) => {
    t.seats[0].battlefieldCards.push(card('aura1', 'My Aura', 'Enchantment — Aura', { attachedToCardId: 'elf' }))
    t.seats[1].battlefieldCards.push(card('aura2', 'Their Aura', 'Enchantment — Aura', { ownerSeatId: 2, attachedToCardId: 'elf' }),
      card('equip', 'Sword', 'Artifact — Equipment', { ownerSeatId: 2, attachedToCardId: 'elf' }))
  }],
  ['returnAurasFromTargetPermanent controller only', {"type":"effectProgram","program":[{"op":"returnAttachedAuras","card":"elf","controllersOnly":true}]}, (t) => {
    t.seats[0].battlefieldCards.push(card('aura1', 'My Aura', 'Enchantment — Aura', { attachedToCardId: 'elf' }))
    t.seats[1].battlefieldCards.push(card('aura2', 'Their Aura', 'Enchantment — Aura', { ownerSeatId: 2, attachedToCardId: 'elf' }),
      card('equip', 'Sword', 'Artifact — Equipment', { ownerSeatId: 2, attachedToCardId: 'elf' }))
  }],
  ['returnAurasFromTargetPermanent missing', {"type":"effectProgram","program":[{"op":"returnAttachedAuras","card":"nothing"}]}],
  ['createZombieCopyFromGraveyardTarget', {"type":"effectProgram","program":[{"op":"createGraveyardCopyToken","card":"dead","manaValue":2,"spec":{}}]}, (t) => {
    t.seats[1].graveyardCards = [card('dead', 'Dead Elf', 'Creature — Elf', { ownerSeatId: 2, cmc: 2, colors: ['G'] }),
      card('dead3', 'Dead Ogre', 'Creature — Ogre', { ownerSeatId: 2, cmc: 3 })]
  }],
  ['createZombieCopyFromGraveyardTarget options', {"type":"effectProgram","program":[{"op":"createGraveyardCopyToken","card":"dead3","manaValue":3,"spec":{"power":1,"toughness":1,"addSubtype":"Spirit","replaceSubtypes":true,"addArtifact":true,"addColor":"W","temporaryKeywords":["Haste"]}}]}, (t) => {
    t.seats[1].graveyardCards = [card('dead', 'Dead Elf', 'Creature — Elf', { ownerSeatId: 2, cmc: 2, colors: ['G'] }),
      card('dead3', 'Dead Ogre', 'Creature — Ogre', { ownerSeatId: 2, cmc: 3 })]
  }],
  ['createZombieCopyFromGraveyardTarget wrong mana value', {"type":"effectProgram","program":[{"op":"createGraveyardCopyToken","card":"dead","manaValue":3,"spec":{}}]}, (t) => {
    t.seats[1].graveyardCards = [card('dead', 'Dead Elf', 'Creature — Elf', { ownerSeatId: 2, cmc: 2, colors: ['G'] }),
      card('dead3', 'Dead Ogre', 'Creature — Ogre', { ownerSeatId: 2, cmc: 3 })]
  }],
  ['copySpell', {"type":"effectProgram","program":[{"op":"copySpell","stackObjectId":"spell-1","count":1}]}, (t) => {
    t.below.push({ id: 'spell-1', kind: 'spell', controllerSeatId: 2, sourceCardId: 'spell-card', ownerSeatId: 2, label: 'Shock',
      targets: [{ cardId: 'bear' }], instructions: [{ type: 'dealDamage', amount: 2, targetCardId: 'bear' }],
      cardSnapshot: card('spell-card', 'Shock', 'Instant', { ownerSeatId: 2, colors: ['R'] }) })
  }],
  ['copySpell twice', {"type":"effectProgram","program":[{"op":"copySpell","stackObjectId":"spell-1","count":2}]}, (t) => {
    t.below.push({ id: 'spell-1', kind: 'spell', controllerSeatId: 2, sourceCardId: 'spell-card', ownerSeatId: 2, label: 'Shock',
      targets: [{ cardId: 'bear' }], instructions: [{ type: 'dealDamage', amount: 2, targetCardId: 'bear' }],
      cardSnapshot: card('spell-card', 'Shock', 'Instant', { ownerSeatId: 2, colors: ['R'] }) })
  }],
  ['copySpell missing', {"type":"effectProgram","program":[{"op":"copySpell","stackObjectId":"nothing","count":1}]}],
  ['copyEquipmentSourceToken', { type: 'effectProgram', program: [{ op: 'copyGrantingEquipment' }] }, (t) => { Object.assign(t.seats[0].battlefieldCards[0], { type_line: 'Artifact — Equipment', attachedToCardId: 'bear' }) }],
  ['copyEquipmentSourceToken not equipment', { type: 'effectProgram', program: [{ op: 'copyGrantingEquipment' }] }],
  ['copyPermanentUntilEndOfTurn', {"type":"effectProgram","program":[{"op":"becomeCopyUntilEndOfTurn","card":"elf"}]}],
  ['copyPermanentUntilEndOfTurn retain ability', {"type":"effectProgram","program":[{"op":"becomeCopyUntilEndOfTurn","card":"golem","retainActivatedAbilityId":"mizzium-transreliquat-copy"}]}],
  ['putSourceFromHandOntoBattlefield', {"type":"effectProgram","program":[{"op":"putSourceFromHand"}]}, (t) => {
    const [source] = t.seats[0].battlefieldCards.splice(0, 1)
    t.seats[0].handCards.push(Object.assign(source, { type_line: 'Land — Desert' }))
  }],
  ['putSourceFromHandOntoBattlefield tapped', {"type":"effectProgram","program":[{"op":"putSourceFromHand","tapped":true}]}, (t) => {
    const [source] = t.seats[0].battlefieldCards.splice(0, 1)
    t.seats[0].handCards.push(Object.assign(source, { type_line: 'Land — Desert' }))
  }],
  ['putSourceFromHandOntoBattlefield not in hand', {"type":"effectProgram","program":[{"op":"putSourceFromHand"}]}],
  ['returnArtifactFromGraveyardWithFinality', {"type":"effectProgram","program":[{"op":"returnFromGraveyardToBattlefield","kind":"artifact","card":"relic","finality":true}]}, (t) => {
    t.seats[0].graveyardCards = [card('relic', 'Relic', 'Artifact'), card('spell', 'Spell', 'Instant')]
    t.seats[1].graveyardCards = [card('opp-relic', 'Opp Relic', 'Artifact Creature — Golem', { ownerSeatId: 2 })]
  }],
  ['returnArtifactFromGraveyardWithFinality opponent', {"type":"effectProgram","program":[{"op":"returnFromGraveyardToBattlefield","kind":"artifact","card":"opp-relic"}]}, (t) => {
    t.seats[0].graveyardCards = [card('relic', 'Relic', 'Artifact'), card('spell', 'Spell', 'Instant')]
    t.seats[1].graveyardCards = [card('opp-relic', 'Opp Relic', 'Artifact Creature — Golem', { ownerSeatId: 2 })]
  }],
  ['returnArtifactFromGraveyardWithFinality not artifact', {"type":"effectProgram","program":[{"op":"returnFromGraveyardToBattlefield","kind":"artifact","card":"spell"}]}, (t) => {
    t.seats[0].graveyardCards = [card('relic', 'Relic', 'Artifact'), card('spell', 'Spell', 'Instant')]
    t.seats[1].graveyardCards = [card('opp-relic', 'Opp Relic', 'Artifact Creature — Golem', { ownerSeatId: 2 })]
  }],
  ['returnSourceFromGraveyardTapped', {"type":"effectProgram","program":[{"op":"returnFromGraveyardToBattlefield","kind":"tapped","card":"relic"}]}, (t) => {
    t.seats[0].graveyardCards = [card('relic', 'Relic', 'Artifact'), card('spell', 'Spell', 'Instant')]
    t.seats[1].graveyardCards = [card('opp-relic', 'Opp Relic', 'Artifact Creature — Golem', { ownerSeatId: 2 })]
  }],
  ['returnSourceFromGraveyardTapped missing', {"type":"effectProgram","program":[{"op":"returnFromGraveyardToBattlefield","kind":"tapped","card":"nothing"}]}],
  ['millAndGrantPlayPermission', { type: 'effectProgram', program: [{ op: 'millWithPlayPermission', player: 'you' }] }],
  ['millAndGrantPlayPermission empty library', { type: 'effectProgram', program: [{ op: 'millWithPlayPermission', player: { seat: 2 } }] },
    (t) => { t.seats[1].mainDeck = [] }],
  ['millAndGrantPlayPermission missing', { type: 'effectProgram', program: [{ op: 'millWithPlayPermission', player: { seat: 9 } }] }],
  ['discardCardsChoice', {"type":"effectProgram","program":[{"op":"discard","player":"you","count":1}]}, null, 'h1'],
  ['discardCardsChoice other player', {"type":"effectProgram","program":[{"op":"discard","player":{"seat":2},"count":1}]}, null, 'h4'],
  ['discardCardsChoice draw after', {"type":"effectProgram","program":[{"op":"discard","player":"you","count":1,"bind":"discarded"},{"do":"if","condition":{"bound":"discarded"},"then":[{"op":"draw","players":"you","amount":2}]}]}, null, 'h2'],
  ['discardCardsChoice optional decline', {"type":"effectProgram","program":[{"op":"discard","player":"you","count":1,"bind":"discarded","optional":true},{"do":"if","condition":{"bound":"discarded"},"then":[{"op":"draw","players":"you","amount":1}]}]}, null, 'decline'],
  ['discardCardsChoice empty hand loses', {"type":"effectProgram","program":[{"op":"discard","player":{"seat":3},"count":1},{"do":"if","condition":{"compare":{"handSize":{"seat":3}},"is":"eq","to":0},"then":[{"op":"endGame","result":"lose","player":{"seat":3}}]}]}],
  ['discardCardsChoice last card loses', {"type":"effectProgram","program":[{"op":"discard","player":{"seat":2},"count":1},{"do":"if","condition":{"compare":{"handSize":{"seat":2}},"is":"eq","to":0},"then":[{"op":"endGame","result":"lose","player":{"seat":2}}]}]}, null, 'h4'],
  ['discardCardsChoice unless pirate', {"type":"effectProgram","program":[{"op":"discard","player":"you","count":2,"stopIfSubtype":"Pirate"}]}, (t) => { t.seats[0].handCards.push(card('pirate', 'Pirate', 'Creature — Human Pirate')) }, 'pirate'],
  ['bounceLandChoice return', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","min":0,"max":1,"bind":"land","from":{"controller":"you","typeLineHas":"Land","flipped":false,"another":true,"subtype":"Forest","tapped":false},"prompt":"Return a qualifying land to its owner's hand, or choose none to sacrifice the entering land."},{"do":"if","condition":{"bound":"land"},"then":[{"op":"move","objects":{"binding":"land"},"to":"hand"}],"else":[{"op":"sacrifice","objects":{"source":true}}]}]}, null, { cardIds: ['forest2'] }],
  ['bounceLandChoice none qualify', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","min":0,"max":1,"bind":"land","from":{"controller":"you","typeLineHas":"Land","flipped":false,"another":true,"subtype":"Island","tapped":false},"prompt":"Return a qualifying land to its owner's hand, or choose none to sacrifice the entering land."},{"do":"if","condition":{"bound":"land"},"then":[{"op":"move","objects":{"binding":"land"},"to":"hand"}],"else":[{"op":"sacrifice","objects":{"source":true}}]}]}],
  ['bounceLandChoice excluded subtype', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","min":0,"max":1,"bind":"land","from":{"controller":"you","typeLineHas":"Land","flipped":false,"another":true,"not":{"subtype":"Forest"}},"prompt":"Return a qualifying land to its owner's hand, or choose none to sacrifice the entering land."},{"do":"if","condition":{"bound":"land"},"then":[{"op":"move","objects":{"binding":"land"},"to":"hand"}],"else":[{"op":"sacrifice","objects":{"source":true}}]}]}, null, { cardIds: ['plains'] }],
  ['sacrificePermanentsChoice nobody to sacrifice', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":{"seat":3},"from":{"controller":{"seat":3}},"min":2,"max":2,"bind":"sacrificed","prompt":"Choose 2 permanents to sacrifice."},{"op":"sacrifice","objects":{"binding":"sacrificed"}}]}],
  ['sacrificeLandsChoice no lands', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","from":{"controller":"you","typeLineHas":"Land"},"min":2,"max":2,"bind":"sacrificed","prompt":"Choose 2 lands to sacrifice."},{"op":"sacrifice","objects":{"binding":"sacrificed"}}]}, (t) => {
    t.seats[0].battlefieldCards = t.seats[0].battlefieldCards.filter((item) => !/Land/.test(item.type_line))
  }],
  ['chooseGraveyardCard hand', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"graveyardCard","prompt":"Choose a qualifying card in your graveyard to move to your hand.","from":{"cards":{"player":"you","zones":[{"zone":"graveyard","label":"Move","where":{"token":false,"typeLineHas":"Creature"}}]}}},{"op":"moveChosenGraveyardCard","cardFrom":"graveyardCard","to":"hand"}]}, (t) => {
    t.seats[0].graveyardCards = [card('gy-bear', 'Dead Bear', 'Creature — Bear', { cmc: 2 }),
      card('gy-relic', 'Relic', 'Artifact', { cmc: 4 }), card('gy-spell', 'Spell', 'Instant', { cmc: 1 })]
  }, 'gy-bear'],
  ['chooseGraveyardCard library top', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"graveyardCard","prompt":"Choose a qualifying card in your graveyard to move to the top of your library.","from":{"cards":{"player":"you","zones":[{"zone":"graveyard","label":"Move","where":{"token":false}}]}}},{"op":"moveChosenGraveyardCard","cardFrom":"graveyardCard","to":"libraryTop"}]}, (t) => {
    t.seats[0].graveyardCards = [card('gy-bear', 'Dead Bear', 'Creature — Bear', { cmc: 2 }),
      card('gy-relic', 'Relic', 'Artifact', { cmc: 4 }), card('gy-spell', 'Spell', 'Instant', { cmc: 1 })]
  }, 'gy-spell'],
  ['chooseGraveyardCard battlefield tapped', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"graveyardCard","prompt":"Choose a qualifying card in your graveyard to move to the battlefield tapped.","from":{"cards":{"player":"you","zones":[{"zone":"graveyard","label":"Move","where":{"token":false,"typeLineHas":"Artifact"}}]}}},{"op":"moveChosenGraveyardCard","cardFrom":"graveyardCard","to":"battlefieldTapped"}]}, (t) => {
    t.seats[0].graveyardCards = [card('gy-bear', 'Dead Bear', 'Creature — Bear', { cmc: 2 }),
      card('gy-relic', 'Relic', 'Artifact', { cmc: 4 }), card('gy-spell', 'Spell', 'Instant', { cmc: 1 })]
  }, 'gy-relic'],
  ['chooseGraveyardCard optional decline', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"graveyardCard","prompt":"Choose a qualifying card in your graveyard to move to your hand, or decline.","from":{"cards":{"player":"you","decline":"Decline","zones":[{"zone":"graveyard","label":"Move","where":{"token":false}}]}}},{"op":"moveChosenGraveyardCard","cardFrom":"graveyardCard","to":"hand"}]}, (t) => {
    t.seats[0].graveyardCards = [card('gy-bear', 'Dead Bear', 'Creature — Bear', { cmc: 2 }),
      card('gy-relic', 'Relic', 'Artifact', { cmc: 4 }), card('gy-spell', 'Spell', 'Instant', { cmc: 1 })]
  }, 'decline'],
  ['chooseGraveyardCard none qualify', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"graveyardCard","prompt":"Choose a qualifying card in your graveyard to move to your hand.","from":{"cards":{"player":"you","zones":[{"zone":"graveyard","label":"Move","where":{"token":false,"typeLineHas":"Enchantment"}}]}}},{"op":"moveChosenGraveyardCard","cardFrom":"graveyardCard","to":"hand"}]}, (t) => {
    t.seats[0].graveyardCards = [card('gy-bear', 'Dead Bear', 'Creature — Bear', { cmc: 2 }),
      card('gy-relic', 'Relic', 'Artifact', { cmc: 4 }), card('gy-spell', 'Spell', 'Instant', { cmc: 1 })]
  }],
  ['putHandCardOntoBattlefield creature', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"handCard","prompt":"Choose a card from your hand to put onto the battlefield.","from":{"cards":{"player":"you","zones":[{"zone":"hand","label":"Put","where":{"types":["Creature"]}}]}}},{"op":"putHandPermanent","player":"you","cardFrom":"handCard"}]}, (t) => {
    t.seats[0].handCards.push(card('hp-bear', 'Bear', 'Creature — Bear', { cmc: 2 }), card('hp-relic', 'Relic', 'Artifact', { cmc: 5 }),
      card('hp-land', 'Forest', 'Basic Land — Forest'))
  }, 'hp-bear'],
  ['putHandCardOntoBattlefield any land', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"handCard","prompt":"Choose a card from your hand to put onto the battlefield.","from":{"cards":{"player":"you","zones":[{"zone":"hand","label":"Put"}]}}},{"op":"putHandPermanent","player":"you","cardFrom":"handCard"}]}, (t) => {
    t.seats[0].handCards.push(card('hp-bear', 'Bear', 'Creature — Bear', { cmc: 2 }), card('hp-relic', 'Relic', 'Artifact', { cmc: 5 }),
      card('hp-land', 'Forest', 'Basic Land — Forest'))
  }, 'hp-land'],
  ['putHandCardOntoBattlefield mana value', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"handCard","prompt":"Choose a card from your hand to put onto the battlefield, or decline.","from":{"cards":{"player":"you","decline":"Decline","zones":[{"zone":"hand","label":"Put","where":{"manaValueAtMost":3}}]}}},{"op":"putHandPermanent","player":"you","cardFrom":"handCard"}]}, (t) => {
    t.seats[0].handCards.push(card('hp-bear', 'Bear', 'Creature — Bear', { cmc: 2 }), card('hp-relic', 'Relic', 'Artifact', { cmc: 5 }),
      card('hp-land', 'Forest', 'Basic Land — Forest'))
  }, 'decline'],
  ['putHandCardOntoBattlefield manifest', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"handCard","prompt":"Choose a card from your hand to put onto the battlefield.","from":{"cards":{"player":"you","zones":[{"zone":"hand","label":"Put"}]}}},{"op":"putHandPermanent","player":"you","cardFrom":"handCard","manifest":true}]}, (t) => {
    t.seats[0].handCards.push(card('hp-bear', 'Bear', 'Creature — Bear', { cmc: 2 }), card('hp-relic', 'Relic', 'Artifact', { cmc: 5 }),
      card('hp-land', 'Forest', 'Basic Land — Forest'))
  }, 'hp-relic'],
  ['putHandCardOntoBattlefield none', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"handCard","prompt":"Choose a card from your hand to put onto the battlefield.","from":{"cards":{"player":"you","zones":[{"zone":"hand","label":"Put","where":{"anyTypes":["Artifact","Battle","Creature","Enchantment","Land","Planeswalker"],"creatureType":"Minotaur"}}]}}},{"op":"putHandPermanent","player":"you","cardFrom":"handCard"}]}, (t) => {
    t.seats[0].handCards.push(card('hp-bear', 'Bear', 'Creature — Bear', { cmc: 2 }), card('hp-relic', 'Relic', 'Artifact', { cmc: 5 }),
      card('hp-land', 'Forest', 'Basic Land — Forest'))
  }],
  ['sacrificeLandForSearch', {"type":"effectProgram","program":[{"op":"sacrifice","objects":{"card":"forest"},"landSearchTrigger":true}]}],
  ['sacrificeLandForSearch missing', {"type":"effectProgram","program":[{"op":"sacrifice","objects":{"card":"nothing"},"landSearchTrigger":true}]}],
  ['armNextInstantSorceryCopy', {
    type: 'effectProgram',
    program: [{ op: 'mark', mark: 'nextInstantSorceryCopy', objects: { source: true } }],
  }],
  ['grantVorpalSwordAbility', {"type":"effectProgram","program":[{"op":"mark","mark":"vorpalSwordAbility","objects":{"card":"source"}}]}],
  ['harnessMindStone', { type: 'effectProgram', program: [{ op: 'mark', mark: 'mindStoneHarnessed', objects: { source: true } }] }],
  ['harnessSoulStone', { type: 'effectProgram', program: [{ op: 'mark', mark: 'soulStoneHarnessed', objects: { source: true } }] }],
  ['harnessMindStone source gone', { type: 'effectProgram', program: [{ op: 'mark', mark: 'mindStoneHarnessed', objects: { source: true } }] }, (t) => { t.seats[0].battlefieldCards.shift() }],
  ['delifsCubeMarkUnblockedAttack', {
    type: 'effectProgram',
    program: [{ op: 'mark', mark: 'delifsCubeUnblocked', objects: { card: 'bear', where: { types: ['Creature'] } } }],
  }],
  ['delifsCubeMarkUnblockedAttack noncreature', {
    type: 'effectProgram',
    program: [
      {
        op: 'mark',
        mark: 'delifsCubeUnblocked',
        objects: { card: 'forest', where: { types: ['Creature'] } },
      },
    ],
  }],
  ['grantTreasureOnCombatDamageUntilEndOfTurn', {
    type: 'effectProgram',
    program: [
      {
        op: 'mark',
        mark: 'treasureOnCombatDamage',
        objects: { card: 'golem', where: { types: ['Creature'] } },
      },
    ],
  }],
  ['grantTreasureOnCombatDamageUntilEndOfTurn land', {
    type: 'effectProgram',
    program: [
      {
        op: 'mark',
        mark: 'treasureOnCombatDamage',
        objects: { card: 'forest', where: { types: ['Creature'] } },
      },
    ],
  }],
  ['grantFirebendingUntilEndOfTurn', {
    type: 'effectProgram',
    program: [
      {
        op: 'mark',
        mark: 'firebending',
        objects: { card: 'bear', where: { types: ['Creature'] } },
        amount: 2,
      },
    ],
  }],
  ['grantSagaLandAbility', [{type: 'effectProgram', program: [{op: 'mark', mark: 'sagaLandAbility', objects: {source: true}, value: 'mana'}]}, {type: 'effectProgram', program: [{op: 'mark', mark: 'sagaLandAbility', objects: {source: true}, value: 'construct'}]}, {type: 'effectProgram', program: [{op: 'mark', mark: 'sagaLandAbility', objects: {source: true}, value: 'mana'}]}]],
  ['addSubtypeToTarget', [
    { type: 'effectProgram', program: [{ op: 'mark', mark: 'subtype', objects: { card: 'bear' }, value: 'God' }] },
    { type: 'effectProgram', program: [{ op: 'mark', mark: 'subtype', objects: { card: 'bear' }, value: 'god' }] },
  ]],
  ['addSubtypeToTarget missing', {
    type: 'effectProgram',
    program: [{ op: 'mark', mark: 'subtype', objects: { card: 'nothing' }, value: 'God' }],
  }],
  ['grantCombatDamageDrawAbility', {"type":"effectProgram","program":[{"op":"mark","mark":"combatDamageDraw","objects":{"card":"bear"}}]}],
  ['grantCombatDamageDrawAbility count', {"type":"effectProgram","program":[{"op":"mark","mark":"combatDamageDraw","objects":{"card":"bear"},"amount":3}]}],
  ['grantCombatDamageDrawAbility counter kinds', {"type":"effectProgram","targetCardId":"source","targets":[{"cardId":"targetCard","requireCreature":true}],"program":[{"op":"mark","mark":"combatDamageDraw","objects":{"card":{"slot":"targetCardId"}},"value":"counterKinds"}]}],
  ['gainEnduringStory', {"type":"effectProgram","program":[{"op":"mark","mark":"enduringStory","player":{"seat":2}}]}],
  ['gainEnduringStory eliminated', {"type":"effectProgram","program":[{"op":"mark","mark":"enduringStory","player":{"seat":2}}]}, (t) => { t.seats[1].isEliminated = true }],
  ['armRingOfMarufDrawReplacement', { type: 'effectProgram', program: [{ op: 'mark', mark: 'ringOfMarufReplacement', player: 'you' }] }],
  ['planetariumTopCardPermission nonland', { type: 'effectProgram', program: [{ op: 'mark', mark: 'planetariumTopCard', player: 'you' }] }],
  ['planetariumTopCardPermission land', { type: 'effectProgram', program: [{ op: 'mark', mark: 'planetariumTopCard', player: 'you' }] },
    (t) => { t.seats[0].mainDeck.push(card('top-land', 'Forest', 'Basic Land — Forest')) }],
  ['planetariumTopCardPermission empty library', { type: 'effectProgram', program: [{ op: 'mark', mark: 'planetariumTopCard', player: 'you' }] }, (t) => { t.seats[0].mainDeck = [] }],
  ['grantNextSpellFlash', {"type":"effectProgram","program":[{"op":"mark","mark":"nextSpellFlash","value":"Elf"}]}],
  ['grantArtifactSpellCostReduction', { type: 'effectProgram', program: [{ op: 'mark', mark: 'artifactSpellCostReduction', amount: 2 }] }],
  ['grantNextFaceDownCreatureSpellCostReduction', {
    type: 'effectProgram',
    program: [{ op: 'mark', mark: 'nextFaceDownCreatureSpellCostReduction', amount: 2 }],
  }],
  ['grantTopGraveyardSpellPermission', { type: 'effectProgram', program: [{ op: 'mark', mark: 'topGraveyardSpellPermission' }] }],
  ['grantGrimCaptainEscape', {
    type: 'effectProgram',
    program: [
      {
        op: 'mark',
        mark: 'grimCaptainEscape',
        player: 'you',
        error: 'The Grim Captain’s Locker controller is no longer in the game.',
      },
    ],
  }, (t) => {
    t.seats[0].graveyardCards = [card('gy-bear', 'Bear', 'Creature — Bear'),
      card('gy-token', 'Spirit', 'Token Creature — Spirit', { isToken: true }), card('gy-bolt', 'Bolt', 'Instant')]
  }],
  ['addManaIfInitiative', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":1}},"error":"The mana controller is no longer in the game."},{"op":"addMana","player":{"seat":1},"color":"colorless","amount":{"if":{"fact":"hasInitiative"},"then":2,"else":1}}]}],
  ['addManaIfInitiative with initiative', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":1}},"error":"The mana controller is no longer in the game."},{"op":"addMana","player":{"seat":1},"color":"colorless","amount":{"if":{"fact":"hasInitiative"},"then":2,"else":1}}]}, (t) => { t.turnState.initiativeSeatId = 1 }],
  ['addManaIfInitiative missing seat', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":9}},"error":"The mana controller is no longer in the game."},{"op":"addMana","player":{"seat":9},"color":"colorless","amount":{"if":{"fact":"hasInitiative"},"then":2,"else":1}}]}],
  ['removeImpendingCounter', { type: 'effectProgram', program: [{ op: 'mark', mark: 'impendingCounterRemoved', objects: { source: true } }] }, (t) => { Object.assign(t.seats[0].battlefieldCards[0], { impendingUntilCounterless: true, timeCounters: 1 }) }],
  ['removeImpendingCounter not impending', { type: 'effectProgram', program: [{ op: 'mark', mark: 'impendingCounterRemoved', objects: { source: true } }] }, (t) => { t.seats[0].battlefieldCards[0].timeCounters = 2 }],
  ['vanishingUpkeep last counter', { type: 'effectProgram', program: [{ op: 'mark', mark: 'vanishingTick', objects: { source: true } }] },
    (t) => { t.seats[0].battlefieldCards[0].timeCounters = 1 }],
  ['vanishingUpkeep', { type: 'effectProgram', program: [{ op: 'mark', mark: 'vanishingTick', objects: { source: true } }] },
    (t) => { t.seats[0].battlefieldCards[0].timeCounters = 3 }],
  ['fadingUpkeep', { type: 'effectProgram', program: [{ op: 'mark', mark: 'fadingTick', objects: { source: true } }] }, (t) => { t.seats[0].battlefieldCards[0].fadeCounters = 2 }],
  ['fadingUpkeep sacrifice', { type: 'effectProgram', program: [{ op: 'mark', mark: 'fadingTick', objects: { source: true } }] }],
  ['quicksilverFountainUpkeep', { type: 'effectProgram', program: [{ op: 'mark', mark: 'floodCounter', objects: { card: 'forest' } }] }],
  ['quicksilverFountainUpkeep island', { type: 'effectProgram', program: [{ op: 'mark', mark: 'floodCounter', objects: { card: 'island' } }] },
    (t) => { t.seats[0].battlefieldCards.push(card('island', 'Island', 'Basic Land — Island')) }],
  ['quicksilverFountainUpkeep creature', { type: 'effectProgram', program: [{ op: 'mark', mark: 'floodCounter', objects: { card: 'bear' } }] }],
  ['addRopeCounterToCreature', {"type":"effectProgram","program":[{"op":"mark","mark":"ropeCounter","objects":{"card":"bear","where":{"types":["Creature"]}}}]}],
  ['addRopeCounterToCreature opponent', {"type":"effectProgram","program":[{"op":"mark","mark":"ropeCounter","objects":{"card":"elf","where":{"types":["Creature"]}}}]}],
  ['acidicDaggerMarkTarget', {
    type: 'effectProgram',
    program: [{ op: 'mark', mark: 'acidicDaggerTarget', objects: { card: 'elf', where: { types: ['Creature'] } } }],
  }],
  ['acidicDaggerMarkTarget land', {
    type: 'effectProgram',
    program: [{ op: 'mark', mark: 'acidicDaggerTarget', objects: { card: 'forest', where: { types: ['Creature'] } } }],
  }],
  ['grantPersistUntilEndOfTurn', {"type":"effectProgram","program":[{"op":"mark","mark":"persistUntilEndOfTurn","objects":{"card":"bear","where":{"types":["Creature"]}}},{"op":"mark","mark":"persistUntilEndOfTurn","objects":{"card":"forest","where":{"types":["Creature"]}}},{"op":"mark","mark":"persistUntilEndOfTurn","objects":{"card":"elf","where":{"types":["Creature"]}}}]}],
  ['registerTargetDeathDestroySource', {"type":"effectProgram","program":[{"do":"delayedTrigger","label":"Delayed destruction trigger","expires":"endOfTurn","when":{"events":["creature-died"],"card":{"cardId":"elf"}},"program":[{"op":"destroy","objects":{"source":true}}]}]}],
  ['registerSourceLeavesDestroyTarget', {
    type: 'effectProgram',
    program: [
      {
        do: 'delayedTrigger',
        label: 'Delayed destruction trigger',
        expires: 'endOfTurn',
        when: { events: ['leaves-battlefield'], card: 'source' },
        program: [{ op: 'destroy', objects: { card: 'elf' }, cantBeRegenerated: true }],
      },
    ],
  }],
  ['forceOpponentsCreaturesToAttack', {
    type: 'effectProgram',
    program: [
      {
        op: 'mark',
        mark: 'mustAttackThisTurn',
        objects: { all: { controller: 'opponents', types: ['Creature'] } },
      },
    ],
  }],
  ['grantUnearthToArtifactCreaturesInGraveyard', {
    type: 'effectProgram',
    program: [
      {
        op: 'mark',
        mark: 'unearthArtifactCreatures',
        player: 'you',
        error: 'The player granting Unearth is no longer in the game.',
      },
    ],
  }, (t) => {
    t.seats[0].graveyardCards = [card('gy-golem', 'Golem', 'Artifact Creature — Golem'), card('gy-bear', 'Bear', 'Creature — Bear')]
  }],
  ['grantAladdinsLampDrawReplacement', {"type":"effectProgram","program":[{"op":"mark","mark":"aladdinsLampDrawReplacement","player":"you","amount":2,"error":"Aladdin’s Lamp requires a positive X value to create its draw replacement."}]}],
  ['grantAladdinsLampDrawReplacement unresolved', {"type":"effectProgram","program":[{"op":"mark","mark":"aladdinsLampDrawReplacement","player":"you","error":"Aladdin’s Lamp requires a positive X value to create its draw replacement."}]}],
  ['grantRadCountersOnSpellCastThroughNextTurn', {"type":"effectProgram","program":[{"op":"mark","mark":"radCountersOnSpellCast","player":{"seat":2}}]}],
  ['grantRadCountersOnSpellCastThroughNextTurn self', {"type":"effectProgram","program":[{"op":"mark","mark":"radCountersOnSpellCast","player":{"seat":1}}]}],
  ['addTicketCounter', {"type":"effectProgram","program":[{"op":"mark","mark":"ticketCounters","player":{"seat":1},"amount":2,"error":"The player receiving a ticket counter is no longer in the game."}]}],
  ['addTicketCounter missing seat', {"type":"effectProgram","program":[{"op":"mark","mark":"ticketCounters","player":{"seat":9},"amount":2,"error":"The player receiving a ticket counter is no longer in the game."}]}],
  ['grantConfessionDialEscape', {"type":"effectProgram","program":[{"op":"mark","mark":"confessionDialEscape","card":"gy-legend"}]}, (t) => {
    t.seats[0].graveyardCards = [card('gy-legend', 'Hero', 'Legendary Creature — Human')]
  }],
  ['grantConfessionDialEscape nonlegendary', {"type":"effectProgram","program":[{"op":"mark","mark":"confessionDialEscape","card":"gy-bear"}]}, (t) => {
    t.seats[0].graveyardCards = [card('gy-bear', 'Bear', 'Creature — Bear')]
  }],
  ['tapAllLegendaryCreatures', {
    type: 'effectProgram',
    program: [{ op: 'tap', objects: { all: { types: ['Creature'], typeLineHas: 'Legendary' } } }],
  }, (t) => {
    t.seats[0].battlefieldCards.push(card('legend', 'Hero', 'Legendary Creature — Human'),
      card('legend-land', 'Legendary Land', 'Legendary Land'))
    t.seats[1].battlefieldCards.push(card('legend-tapped', 'Tapped Hero', 'Legendary Creature — Elf', { rotation: 90 }))
  }],
  ['createSquadTokens', {"type":"effectProgram","program":[{"op":"createKeywordCopyToken","count":2,"error":"Squad requires a creature-card copy."}]}, (t) => { Object.assign(t.stack.cardSnapshot, { name: 'Squad Bear', type_line: 'Legendary Creature — Bear', power: '2', toughness: '2' }) }],
  ['createSquadTokens noncreature', {"type":"effectProgram","program":[{"op":"createKeywordCopyToken","count":2,"error":"Squad requires a creature-card copy."}]}],
  ['createOffspringToken', {
    type: 'effectProgram',
    program: [
      {
        op: 'createKeywordCopyToken',
        power: '1',
        toughness: '1',
        error: 'Offspring requires a creature-card copy.',
      },
    ],
  }, (t) => { Object.assign(t.stack.cardSnapshot, { name: 'Squad Bear', type_line: 'Legendary Creature — Bear', power: '2', toughness: '2' }) }],
  ['createEmbalmToken', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The ability controller cannot create an Embalm or Eternalize token right now."},{"op":"createKeywordCopyToken","addSubtype":"Zombie","colors":["W"],"error":"Embalm and Eternalize require a creature-card copy."}]}, (t) => { Object.assign(t.stack.cardSnapshot, { name: 'Squad Bear', type_line: 'Legendary Creature — Bear', power: '2', toughness: '2' }) }],
  ['createEmbalmToken eternalize', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The ability controller cannot create an Embalm or Eternalize token right now."},{"op":"createKeywordCopyToken","addSubtype":"Zombie","colors":["B"],"power":"4","toughness":"4","error":"Embalm and Eternalize require a creature-card copy."}]}, (t) => { Object.assign(t.stack.cardSnapshot, { name: 'Squad Bear', type_line: 'Legendary Creature — Bear', power: '2', toughness: '2' }) }],
  ['createEncoreTokens', {"type":"effectProgram","program":[{"op":"createKeywordCopyToken","encore":true,"error":"Encore requires a creature card in the graveyard."}]}, (t) => { Object.assign(t.stack.cardSnapshot, { name: 'Squad Bear', type_line: 'Legendary Creature — Bear', power: '2', toughness: '2' }) }],
  ['animateMonumentToPerfection', {
    type: 'effectProgram',
    program: [
      {
        do: 'require',
        condition: { objects: { source: true }, match: {} },
        error: 'Monument to Perfection is no longer on the battlefield.',
      },
      { op: 'mark', mark: 'monumentAnimated', objects: { source: true } },
    ],
  },
    (t) => { t.seats[0].battlefieldCards[0].name = 'Monument to Perfection' }],
  ['animateMonumentToPerfection gone', {
    type: 'effectProgram',
    program: [
      {
        do: 'require',
        condition: { objects: { source: true }, match: {} },
        error: 'Monument to Perfection is no longer on the battlefield.',
      },
      { op: 'mark', mark: 'monumentAnimated', objects: { source: true } },
    ],
  }, (t) => { t.seats[0].battlefieldCards.shift() }],
  ['scheduleCyclopeanTombMireCleanup', [{"type":"effectProgram","candidateCardIds":["forest"],"program":[{"do":"if","condition":{"compare":{"listSize":{"slot":"candidateCardIds"}},"is":"gt","to":0},"then":[{"do":"delayedTrigger","label":"Cyclopean Tomb delayed mire-counter cleanup","when":{"events":["turn-upkeep-begins"],"seat":"you"},"repeat":"always","while":{"exists":{"cardIds":{"slot":"candidateCardIds"},"types":["Land"],"counters":{"type":"mire","count":{"gte":1}}}},"program":[{"do":"chooseObjects","chooser":"you","prompt":"Choose a land to remove all mire counters from.","from":{"cardIds":{"slot":"candidateCardIds"},"types":["Land"],"counters":{"type":"mire","count":{"gte":1}}},"min":1,"max":1,"bind":"mireLand"},{"op":"mark","mark":"mireCountersRemoved","objects":{"binding":"mireLand"}}]}]}]},{"type":"effectProgram","candidateCardIds":["forest"],"program":[{"do":"if","condition":{"compare":{"listSize":{"slot":"candidateCardIds"}},"is":"gt","to":0},"then":[{"do":"delayedTrigger","label":"Cyclopean Tomb delayed mire-counter cleanup","when":{"events":["turn-upkeep-begins"],"seat":"you"},"repeat":"always","while":{"exists":{"cardIds":{"slot":"candidateCardIds"},"types":["Land"],"counters":{"type":"mire","count":{"gte":1}}}},"program":[{"do":"chooseObjects","chooser":"you","prompt":"Choose a land to remove all mire counters from.","from":{"cardIds":{"slot":"candidateCardIds"},"types":["Land"],"counters":{"type":"mire","count":{"gte":1}}},"min":1,"max":1,"bind":"mireLand"},{"op":"mark","mark":"mireCountersRemoved","objects":{"binding":"mireLand"}}]}]}]}], (t) => { t.stack.cardSnapshot.cyclopeanTombTrackedLandIds = ['forest'] }],
  ['scheduleCyclopeanTombMireCleanup none', {"type":"effectProgram","candidateCardIds":[],"program":[{"do":"if","condition":{"compare":{"listSize":{"slot":"candidateCardIds"}},"is":"gt","to":0},"then":[{"do":"delayedTrigger","label":"Cyclopean Tomb delayed mire-counter cleanup","when":{"events":["turn-upkeep-begins"],"seat":"you"},"repeat":"always","while":{"exists":{"cardIds":{"slot":"candidateCardIds"},"types":["Land"],"counters":{"type":"mire","count":{"gte":1}}}},"program":[{"do":"chooseObjects","chooser":"you","prompt":"Choose a land to remove all mire counters from.","from":{"cardIds":{"slot":"candidateCardIds"},"types":["Land"],"counters":{"type":"mire","count":{"gte":1}}},"min":1,"max":1,"bind":"mireLand"},{"op":"mark","mark":"mireCountersRemoved","objects":{"binding":"mireLand"}}]}]}]}],
  ['quicksilverFountainEndStep not all islands', { type: 'effectProgram', program: [{ op: 'mark', mark: 'removeFloodCountersIfAllIslands' }] },
    (t) => { t.seats[0].battlefieldCards[4].floodCounters = 1 }],
  ['quicksilverFountainEndStep all islands', { type: 'effectProgram', program: [{ op: 'mark', mark: 'removeFloodCountersIfAllIslands' }] }, (t) => {
    for (const seat of t.seats) {
      seat.battlefieldCards = seat.battlefieldCards.filter((entry) => !/Land/.test(entry.type_line))
    }
    t.seats[0].battlefieldCards.push(card('island-a', 'Island', 'Basic Land — Island', { floodCounters: 2 }),
      card('island-b', 'Island', 'Land — Forest Island'))
  }],
  ['moveEventCountersToSource', { type: 'effectProgram', program: [{ op: 'mark', mark: 'countersFromSnapshot', objects: { source: true },
    data: { id: 'gone', name: 'Gone', type_line: 'Creature', plusOneCounters: 2, chargeCounters: 1 } }] }],
  ['maySetLifeToSourceChargeCounters', { type: 'effectProgram', program: [{ op: 'mark', mark: 'lifeToSourceChargeCounters', player: 'you' }] }],
  ['maySetLifeToSourceChargeCounters declined', {
    type: 'effectProgram',
    program: [
      {
        do: 'may',
        chooser: 'you',
        prompt: 'Have your life total become the number of charge counters on Eternity Vessel?',
        yesLabel: 'Set life total',
        noLabel: 'Decline',
        then: [{ op: 'mark', mark: 'lifeToSourceChargeCounters', player: 'you' }],
      },
    ],
  }],
  ['sandsOfTimeUpkeep', {"type":"effectProgram","program":[{"op":"mark","mark":"sandsOfTime","player":{"seat":1},"data":{"selectedCardIds":["golem"]}}]}],
  ['millEachOpponentEqualToControllerHandSize', {
    type: 'effectProgram',
    program: [
      {
        do: 'require',
        condition: { playerExists: 'you' },
        error: 'The controller is no longer in the game.',
      },
      { op: 'mill', players: 'opponents', amount: { handSize: 'you' } },
    ],
  }],
  ['millEachOpponentEqualToControllerHandSize empty hand', {
    type: 'effectProgram',
    program: [
      {
        do: 'require',
        condition: { playerExists: 'you' },
        error: 'The controller is no longer in the game.',
      },
      { op: 'mill', players: 'opponents', amount: { handSize: 'you' } },
    ],
  },
    (t) => { t.seats[0].handCards = [] }],
  ['exileUntappedCreatures', {
    type: 'effectProgram',
    program: [{ op: 'exilePermanent', objects: { all: { types: ['Creature'], tapped: false, another: true } } }],
  }],
  ['returnEquipmentSourceToHand', {"type":"effectProgram","program":[{"op":"move","objects":{"card":"source"},"to":"hand"}]}],
  ['returnPermanentFromGraveyardUnderOwner', {"type":"effectProgram","program":[{"op":"returnPermanentFromGraveyard","card":"gy-relic","underOwner":true}]}, (t) => { t.seats[1].graveyardCards = [card('gy-relic', 'Relic', 'Artifact', { ownerSeatId: 2 })] }],
  ['millCardForMana', {"type":"effectProgram","bindings":{"milled":{"cardId":"milled","manaCost":"{1}{G}{G}{W/U}"}},"program":[{"do":"require","condition":{"playerExists":"you"},"error":"The ability controller can no longer add mana."},{"do":"if","condition":{"compare":{"boundManaSymbols":"milled","color":"W"},"is":"gt","to":0},"then":[{"op":"addMana","player":"you","color":"white","amount":{"boundManaSymbols":"milled","color":"W"}}]},{"do":"if","condition":{"compare":{"boundManaSymbols":"milled","color":"U"},"is":"gt","to":0},"then":[{"op":"addMana","player":"you","color":"blue","amount":{"boundManaSymbols":"milled","color":"U"}}]},{"do":"if","condition":{"compare":{"boundManaSymbols":"milled","color":"B"},"is":"gt","to":0},"then":[{"op":"addMana","player":"you","color":"black","amount":{"boundManaSymbols":"milled","color":"B"}}]},{"do":"if","condition":{"compare":{"boundManaSymbols":"milled","color":"R"},"is":"gt","to":0},"then":[{"op":"addMana","player":"you","color":"red","amount":{"boundManaSymbols":"milled","color":"R"}}]},{"do":"if","condition":{"compare":{"boundManaSymbols":"milled","color":"G"},"is":"gt","to":0},"then":[{"op":"addMana","player":"you","color":"green","amount":{"boundManaSymbols":"milled","color":"G"}}]}]}],
  ['millCardForMana missing seat', {"type":"effectProgram","bindings":{"milled":{"cardId":"milled","manaCost":"{G}"}},"program":[{"do":"require","condition":{"playerExists":"you"},"error":"The ability controller can no longer add mana."},{"do":"if","condition":{"compare":{"boundManaSymbols":"milled","color":"W"},"is":"gt","to":0},"then":[{"op":"addMana","player":"you","color":"white","amount":{"boundManaSymbols":"milled","color":"W"}}]},{"do":"if","condition":{"compare":{"boundManaSymbols":"milled","color":"U"},"is":"gt","to":0},"then":[{"op":"addMana","player":"you","color":"blue","amount":{"boundManaSymbols":"milled","color":"U"}}]},{"do":"if","condition":{"compare":{"boundManaSymbols":"milled","color":"B"},"is":"gt","to":0},"then":[{"op":"addMana","player":"you","color":"black","amount":{"boundManaSymbols":"milled","color":"B"}}]},{"do":"if","condition":{"compare":{"boundManaSymbols":"milled","color":"R"},"is":"gt","to":0},"then":[{"op":"addMana","player":"you","color":"red","amount":{"boundManaSymbols":"milled","color":"R"}}]},{"do":"if","condition":{"compare":{"boundManaSymbols":"milled","color":"G"},"is":"gt","to":0},"then":[{"op":"addMana","player":"you","color":"green","amount":{"boundManaSymbols":"milled","color":"G"}}]}]}, (t) => { t.seats[0].isEliminated = true }],
  ['noeticScalesUpkeep', {"type":"effectProgram","program":[{"op":"bindNumber","bind":"hand","amount":{"handSize":{"seat":1}}},{"op":"move","objects":{"all":{"controller":{"seat":1},"types":["Creature"],"powerGreaterThanBound":"hand"}},"to":"hand"}]}, (t) => {
    t.seats[0].handCards = [card('h-only', 'Only', 'Instant')]
    Object.assign(t.seats[0].battlefieldCards[1], { power: '2', toughness: '2' })
    Object.assign(t.seats[0].battlefieldCards[2], { power: '1', toughness: '1' })
  }],
  ['returnSourceFromGraveyardToHand', {"type":"effectProgram","program":[{"op":"mark","mark":"graveyardCardToHand","card":"gy-source"}]}, (t) => { t.seats[0].graveyardCards = [card('gy-source', 'Returning', 'Artifact')] }],
  ['returnSourceFromGraveyardToHand missing', {"type":"effectProgram","program":[{"op":"mark","mark":"graveyardCardToHand","card":"gy-source"}]}],
  ['removeKeywordsFromOpponentsPermanents', {"type":"effectProgram","program":[{"op":"modify","objects":{"all":{"controller":"opponents"}},"duration":"untilEndOfTurn","removeKeywords":["Flying","Reach"]}]}],
  ['veilstoneAmuletProtection', {"type":"effectProgram","program":[{"op":"modify","objects":{"all":{"controller":"you","types":["Creature"]}},"duration":"untilEndOfTurn","addKeywords":["Hexproof"]}]}],
  ['detachPermanent', {"type":"effectProgram","program":[{"op":"mark","mark":"detached","objects":{"card":"equipment"}}]}, (t) => {
    t.seats[0].battlefieldCards.push(card('equipment', 'Sword', 'Artifact — Equipment', { attachedToCardId: 'bear',
      attachedPowerBonus: 2 }))
  }],
  ['detachPermanent opponent', {"type":"effectProgram","program":[{"op":"mark","mark":"detached","objects":{"card":"opp-aura"}}]}, (t) => {
    t.seats[1].battlefieldCards.push(card('opp-aura', 'Aura', 'Enchantment — Aura', { attachedToCardId: 'elf' }))
  }],
  ['scheduleDrawAtNextUpkeep', {"type":"effectProgram","program":[{"do":"delayedTrigger","label":"{source}'s delayed draw","when":{"events":["turn-upkeep-begins"],"seat":"you"},"program":[{"op":"draw","players":"you","amount":1}]}]}],
  ['scheduleDrawAtNextTurnUpkeep', {"type":"effectProgram","program":[{"do":"delayedTrigger","label":"{source}'s delayed draw","when":{"events":["turn-upkeep-begins"]},"program":[{"op":"draw","players":"you","amount":1}]}]}],
  ['returnRandomCreatureFromGraveyard', {
    type: 'effectProgram',
    program: [
      {
        op: 'mark',
        mark: 'randomGraveyardCreatureToHand',
        player: 'you',
        error: 'The land ability controller is no longer in the game.',
      },
    ],
  }, (t) => {
    t.seats[0].graveyardCards = [card('gy-bear', 'Bear', 'Creature — Bear'), card('gy-bolt', 'Bolt', 'Instant')]
  }],
  ['returnRandomLinkedExileToHand gone', {
    type: 'effectProgram',
    program: [
      {
        do: 'require',
        condition: { objects: { card: 'nothing' }, match: {} },
        error: 'The source artifact is no longer on the battlefield.',
      },
      { op: 'mark', mark: 'randomLinkedExileToHand', objects: { card: 'nothing' } },
    ],
  }],
  ['rollComponentPouch gone', {"type":"effectProgram","program":[{"do":"require","condition":{"objects":{"card":"nothing"},"match":{}},"error":"Component Pouch is no longer on the battlefield."},{"op":"mark","mark":"componentPouchRoll","objects":{"card":"nothing"}}]}],
  ['tapOtherArtifactsAndFreezeUntilSourceUntaps', { type: 'effectProgram', program: [{ op: 'mark', mark: 'freezeOtherArtifacts' }] }],
  ['phaseInPermanentGroup', {"type":"effectProgram","program":[{"op":"mark","mark":"phaseInGroup","player":{"seat":1},"data":{"groupId":"group"}}]}, (t) => {
    t.seats[0].phasedOutPermanentGroups = [{ id: 'group', cards: [
      { controllerSeatId: 2, battlefieldIndex: 0, card: card('phased-b', 'Phased B', 'Artifact', { ownerSeatId: 2 }) },
      { controllerSeatId: 1, battlefieldIndex: 1, card: card('phased-a', 'Phased A', 'Artifact') },
    ] }]
  }],
  ['grantHasteAndHasteBlockingRestriction', {"type":"effectProgram","program":[{"do":"forEach","cardIds":["bear"],"bind":"hasty","body":[{"do":"if","condition":{"objects":{"binding":"hasty"},"match":{"types":["Creature"]}},"then":[{"op":"mark","mark":"hasteBlockingRestriction","objects":{"binding":"hasty"}},{"op":"modify","objects":{"binding":"hasty"},"duration":"untilEndOfTurn","addKeywords":["Haste"]}]}]}]}],
  ['grantHasteAndHasteBlockingRestriction noncreature', {"type":"effectProgram","program":[{"do":"forEach","cardIds":["forest"],"bind":"hasty","body":[{"do":"if","condition":{"objects":{"binding":"hasty"},"match":{"types":["Creature"]}},"then":[{"op":"mark","mark":"hasteBlockingRestriction","objects":{"binding":"hasty"}},{"op":"modify","objects":{"binding":"hasty"},"duration":"untilEndOfTurn","addKeywords":["Haste"]}]}]}]}],
  ['runeswordCombatEffect', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"bear"},"match":{"types":["Creature"]}},"then":[{"op":"mark","mark":"runeswordEffect","objects":{"card":"bear"}},{"op":"modify","objects":{"card":"bear"},"duration":"untilEndOfTurn","power":2,"toughness":0},{"do":"delayedTrigger","label":"Runesword delayed sacrifice trigger","expires":"endOfTurn","when":{"events":["leaves-battlefield"],"card":{"cardId":"bear"}},"program":[{"op":"sacrifice","objects":{"source":true}}]}]}]}],
  ['fortifyLand', {"type":"effectProgram","program":[{"op":"mark","mark":"fortified","objects":{"card":"forest"},"value":"indestructible"}]}, (t) => { t.seats[0].battlefieldCards[0].type_line = 'Artifact — Fortification' }],
  ['fortifyLand not a fortification', {"type":"effectProgram","program":[{"op":"mark","mark":"fortified","objects":{"card":"forest"}}]}],
  ['transformIncubatorSource', {
    type: 'effectProgram',
    program: [{ op: 'mark', mark: 'incubatorTransformed', objects: { source: true } }],
  }, (t) => {
    Object.assign(t.seats[0].battlefieldCards[0], { name: 'Incubator', isToken: true, type_line: 'Token Artifact — Incubator' })
  }],
  ['transformIncubatorSource not incubator', {
    type: 'effectProgram',
    program: [{ op: 'mark', mark: 'incubatorTransformed', objects: { source: true } }],
  }],
  ['transformSourceToEverflame', {"type":"effectProgram","program":[{"op":"mark","mark":"irencragTransformed","objects":{"source":true}}]}, (t) => {
    t.seats[0].battlefieldCards[0].name = 'The Irencrag'
    t.seats[0].battlefieldCards[0].oracle_text = '{T}: Add {C}.\nWhenever a legendary creature you control enters, you may have The Irencrag become a legendary Equipment artifact named Everflame, Heroes\' Legacy. If you do, it gains equip {3} and "Equipped creature gets +3/+3" and loses all other abilities.'
  }],
  ['transformSourceToEverflame declined', {"type":"effectProgram","program":[]}, (t) => {
    t.seats[0].battlefieldCards[0].name = 'The Irencrag'
    t.seats[0].battlefieldCards[0].oracle_text = '{T}: Add {C}.\nWhenever a legendary creature you control enters, you may have The Irencrag become a legendary Equipment artifact named Everflame, Heroes\' Legacy. If you do, it gains equip {3} and "Equipped creature gets +3/+3" and loses all other abilities.'
  }],
  ['animateSourceAsGlintHawkUntilEndOfTurn', {"type":"effectProgram","program":[{"op":"animate","objects":{"source":true},"power":2,"toughness":2,"subtype":"Bird","allowNonland":true,"addKeywords":["Flying"]},{"op":"modify","effect":{"targetCardId":"sourceCard","sourceCardId":"sourceCard","duration":"untilEndOfTurn","layer":"color","operation":{"type":"setColors","colors":["white"]}}}]}],
  ['animateSourceAsJadeIdolUntilEndOfTurn', {
    type: 'effectProgram',
    program: [
      {
        op: 'animate',
        objects: { source: true },
        power: 4,
        toughness: 4,
        subtype: 'Spirit',
        allowNonland: true,
      },
    ],
  }],
  ['eyeOfJaceThreshold', {"type":"effectProgram","program":[{"do":"if","condition":{"all":[{"compare":{"graveyardSize":"you"},"is":"gte","to":7},{"objects":{"source":true},"match":{}}]},"then":[{"op":"sacrifice","objects":{"source":true}},{"do":"forEach","players":"opponents","bind":"opponent","body":[{"op":"dealDamage","amount":2,"targetSeatId":{"binding":"opponent"}}]},{"op":"gainLife","players":"you","amount":2}]}]}, (t) => {
    t.seats[0].graveyardCards = [1, 2, 3, 4, 5, 6, 7].map((index) => card(`gy-${index}`, 'Old', 'Instant'))
  }],
  ['eyeOfJaceThreshold below', {"type":"effectProgram","program":[{"do":"if","condition":{"all":[{"compare":{"graveyardSize":"you"},"is":"gte","to":7},{"objects":{"source":true},"match":{}}]},"then":[{"op":"sacrifice","objects":{"source":true}},{"do":"forEach","players":"opponents","bind":"opponent","body":[{"op":"dealDamage","amount":2,"targetSeatId":{"binding":"opponent"}}]},{"op":"gainLife","players":"you","amount":2}]}]}],
  ['bountyDeathReward', {"type":"effectProgram","program":[{"do":"forEach","players":{"set":"all","seatedOnly":true,"where":{"excludeSeat":1}},"bind":"rewarded","body":[{"op":"draw","players":{"binding":"rewarded"},"amount":1},{"op":"gainLife","players":{"binding":"rewarded"},"amount":2}]}]}],
  ['wardPayment', {"type":"effectProgram","program":[{"op":"mark","mark":"wardPaymentRequested","data":{"targetStackObjectId":"spell-1","payerSeatId":2,"amount":2}}]}, (t) => { t.below.push({ id: 'spell-1', kind: 'spell', controllerSeatId: 2, instructions: [], targets: [] }) }],
  ['wardPayment missing', {"type":"effectProgram","program":[{"op":"mark","mark":"wardPaymentRequested","data":{"targetStackObjectId":"spell-1","payerSeatId":2,"amount":2}}]}],
  ['returnLinkedExiledCardsToHandThenDraw', {
    type: 'effectProgram',
    program: [
      {
        op: 'mark',
        mark: 'linkedExileToHand',
        player: 'you',
        error: 'The controller of Bottled Cloister is no longer in the game.',
      },
      { op: 'draw', players: 'you', amount: 1 },
    ],
  }, (t) => {
    t.seats[0].exileCards = [card('cloister-1', 'Mine', 'Instant', { exiledWithCardId: 'source', faceDown: true }),
      card('cloister-2', 'Theirs', 'Instant', { ownerSeatId: 2, exiledWithCardId: 'source', faceDown: true })]
  }],
  ['createJunkIfTargetSharesProducedMana', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"bear"},"match":{"colorAmong":["green"]}},"then":[{"op":"createTokens","amount":1,"token":{"name":"Junk","typeLine":"Token Artifact — Junk","colors":[],"keywords":[],"oracleText":"{T}, Sacrifice this artifact: Exile the top card of your library. You may play that card this turn. Activate only as a sorcery."}}]}]}],
  ['createJunkIfTargetSharesProducedMana no match', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"bear"},"match":{"colorAmong":["red"]}},"then":[{"op":"createTokens","amount":1,"token":{"name":"Junk","typeLine":"Token Artifact — Junk","colors":[],"keywords":[],"oracleText":"{T}, Sacrifice this artifact: Exile the top card of your library. You may play that card this turn. Activate only as a sorcery."}}]}]}],
  ['exileDyingCreatureWithSource', {"type":"effectProgram","program":[{"op":"mark","mark":"exiledWithSource","card":"gy-dead"}]}, (t) => { t.seats[1].graveyardCards = [card('gy-dead', 'Dead', 'Creature — Elf', { ownerSeatId: 2 })] }],
  ['colfenorsUrnMayExileDyingCreature token', {"type":"effectProgram","program":[{"do":"if","condition":{"cardIn":{"card":"gy-dead","zone":"graveyard","where":{"token":false}}},"then":[{"do":"may","chooser":"you","prompt":"You may exile the creature card with this artifact.","yesLabel":"Exile it","noLabel":"Decline","then":[{"op":"mark","mark":"exiledWithSource","card":"gy-dead"}]}]}]}, (t) => { t.seats[1].graveyardCards = [card('gy-dead', 'Dead', 'Token Creature — Elf', { ownerSeatId: 2, isToken: true })] }],
  ['removeSuspendCounter last', {"type":"effectProgram","program":[{"op":"mark","mark":"suspendCounterRemoved","card":"suspended"}]}, (t) => {
    t.seats[0].exileCards = [card('suspended', 'Waiting', 'Sorcery', { suspendInExile: true, timeCounters: 1,
      suspendControllerSeatId: 1 })]
  }],
  ['removeSuspendCounter', {"type":"effectProgram","program":[{"op":"mark","mark":"suspendCounterRemoved","card":"suspended"}]}, (t) => {
    t.seats[0].exileCards = [card('suspended', 'Waiting', 'Sorcery', { suspendInExile: true, timeCounters: 3,
      suspendControllerSeatId: 1 })]
  }],
  ['swordOfTheAgesDamage', {"type":"effectProgram","targetSeatId":2,"bindings":{"swordCreatures":[{"cardId":"gy-golem","amount":3}]},"program":[{"op":"dealDamage","amount":{"boundAmount":"swordCreatures"},"targetCardId":{"slot":"targetCardId"},"targetSeatId":{"slot":"targetSeatId"}},{"op":"mark","mark":"graveyardCardsExiled","cardIdsFrom":"swordCreatures"}]}, (t) => {
      t.seats[0].battlefieldCards.shift()
      t.seats[0].graveyardCards = [card('source', 'Sword', 'Artifact'), card('gy-golem', 'Golem', 'Artifact Creature — Golem')]
    }],
  ['tapPermanentsByFadeCounters', {"type":"effectProgram","program":[{"op":"mark","mark":"tapByFadeCounters","player":{"seat":1},"data":{"selectedCardIds":["bear","forest","golem","plains"]}}]},
    (t) => { t.seats[0].battlefieldCards[0].fadeCounters = 2 }],
  ['moveAttachedAura', {"type":"effectProgram","program":[{"op":"mark","mark":"auraMoved","objects":{"card":"aura","where":{"typeLineHas":"Aura","canEnchant":"golem","not":{"attachedTo":{"cardIds":["golem"]}}}},"data":{"targetCardId":"golem"}}]}, (t) => {
    t.seats[0].battlefieldCards.push(card('aura', 'Aura', 'Enchantment — Aura', { attachedToCardId: 'bear',
      oracle_text: 'Enchant creature' }))
  }],
  ['moveAttachedAura cannot enchant', {"type":"effectProgram","program":[{"op":"mark","mark":"auraMoved","objects":{"card":"aura","where":{"typeLineHas":"Aura","canEnchant":"golem","not":{"attachedTo":{"cardIds":["golem"]}}}},"data":{"targetCardId":"golem"}}]}, (t) => {
    t.seats[0].battlefieldCards.push(card('aura', 'Aura', 'Enchantment — Aura', { attachedToCardId: 'bear',
      oracle_text: 'Enchant creature an opponent controls' }))
  }],
  ['addAimCounterToAttachedHankyu', {"type":"effectProgram","program":[{"op":"mark","mark":"counterAddedQuietly","objects":{"grantingEquipment":{"name":"Hankyu"}},"value":"aim"}]}, (t) => {
    t.seats[0].battlefieldCards.push(card('equipment', 'Hankyu', 'Artifact — Equipment', { attachedToCardId: 'source', ...{} }))
  }],
  ['returnAttachedEquipmentToOwnerHand', {"type":"effectProgram","program":[{"op":"move","objects":{"grantingEquipment":{"name":"Trusty Boomerang"}},"to":"hand"}]}, (t) => {
    t.seats[0].battlefieldCards.push(card('equipment', 'Trusty Boomerang', 'Artifact — Equipment', { attachedToCardId: 'source', ...{} }))
  }],
  ['addBaitCounterToAttachedFishingPole', {"type":"effectProgram","program":[{"op":"addCounters","objects":{"grantingEquipment":{"name":"Fishing Pole","attachedFirst":true}},"counterType":"bait","amount":1,"reportRemaining":true}]}, (t) => {
    t.seats[0].battlefieldCards.push(card('equipment', 'Fishing Pole', 'Artifact — Equipment', { attachedToCardId: 'source', ...{} }))
  }],
  ['removeBaitCounterAndCreateFish', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"source":true},"match":{"counters":{"type":"bait","count":{"gte":1}}}},"then":[{"op":"removeCounters","objects":{"source":true},"counterType":"bait","amount":1,"reportRemaining":true},{"op":"createTokens","amount":1,"token":{"name":"Fish","typeLine":"Token Creature — Fish","power":1,"toughness":1,"colors":["U"],"keywords":[]}}]}]}, (t) => { t.seats[0].battlefieldCards[0].baitCounters = 2 }],
  ['removeBaitCounterAndCreateFish none', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"source":true},"match":{"counters":{"type":"bait","count":{"gte":1}}}},"then":[{"op":"removeCounters","objects":{"source":true},"counterType":"bait","amount":1,"reportRemaining":true},{"op":"createTokens","amount":1,"token":{"name":"Fish","typeLine":"Token Creature — Fish","power":1,"toughness":1,"colors":["U"],"keywords":[]}}]}]}],
  ['solveCase', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"source"},"match":{"caseSolved":false}},"then":[{"op":"mark","mark":"caseSolved","objects":{"card":"source"}},{"op":"gainLife","players":{"seat":1},"amount":2}]}]}],
  ['solveCase already solved', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"source"},"match":{"caseSolved":false}},"then":[{"op":"mark","mark":"caseSolved","objects":{"card":"source"}},{"op":"gainLife","players":{"seat":1},"amount":2}]}]}, (t) => { t.seats[0].battlefieldCards[0].isCaseSolved = true }],
  ['exileDiscardedCardWithSource', {
    type: 'effectProgram',
    program: [{ op: 'mark', mark: 'discardExiledWithSource', card: 'gy-discard', data: { seatId: 2 } }],
  },
    (t) => { t.seats[1].graveyardCards = [card('gy-discard', 'Discarded', 'Instant', { ownerSeatId: 2 })] }],
  ['cyclopeanTombPlaceMireCounter', {
    type: 'effectProgram',
    program: [{ op: 'mark', mark: 'mireCounterPlaced', objects: { card: 'forest' } }],
  }],
  ['cyclopeanTombPlaceMireCounter swamp', { type: 'effectProgram', program: [{ op: 'mark', mark: 'mireCounterPlaced', objects: { card: 'swamp' } }] },
    (t) => { t.seats[0].battlefieldCards.push(card('swamp', 'Swamp', 'Basic Land — Swamp')) }],
  ['grantExiledCardsPlayPermission', {"type":"effectProgram","program":[{"op":"mark","mark":"linkedExilePlayPermission"}]}, (t) => {
    t.seats[0].exileCards = [card('linked-mine', 'Mine', 'Instant', { exiledWithCardId: 'source' }),
      card('linked-theirs', 'Theirs', 'Instant', { ownerSeatId: 2, exiledWithCardId: 'source' })]
  }],
  ['grantExiledCardsPlayPermission wrong source', {"type":"effectProgram","program":[{"op":"mark","mark":"linkedExilePlayPermission"}]}],
  ['returnSourceFromGraveyardWithFinality', { type: 'effectProgram', program: [{ op: 'mark', mark: 'sourceReturnsWithFinality' }] }, (t) => {
    t.seats[0].battlefieldCards.shift()
    t.seats[0].graveyardCards = [card('source', 'Returning', 'Creature — Spirit')]
  }],
  ['sorrowPathTappedTrigger', {"type":"effectProgram","program":[{"do":"forEach","players":"you","bind":"controller","body":[{"op":"dealDamage","amount":2,"targetSeatId":{"binding":"controller"}}]},{"do":"forEach","objects":{"all":{"controller":"you","types":["Creature"]}},"bind":"creature","body":[{"op":"dealDamage","amount":2,"targetCardId":{"binding":"creature"}}]}]}],
  ['cosmosElixirEndStep gain', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The controller of Cosmos Elixir is no longer in the game."},{"do":"if","condition":{"compare":{"lifeTotal":"you"},"is":"gt","to":{"startingLifeTotal":"you"}},"then":[{"op":"draw","players":"you","amount":1}],"else":[{"op":"gainLife","players":"you","amount":2}]}]}],
  ['cosmosElixirEndStep draw', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The controller of Cosmos Elixir is no longer in the game."},{"do":"if","condition":{"compare":{"lifeTotal":"you"},"is":"gt","to":{"startingLifeTotal":"you"}},"then":[{"op":"draw","players":"you","amount":1}],"else":[{"op":"gainLife","players":"you","amount":2}]}]}, (t) => { t.seats[0].lifeTotal = 45 }],
  ['luxArtilleryEndStep below', {"type":"effectProgram","program":[{"do":"if","condition":{"compare":{"totalCounters":{"controller":"you","anyOf":[{"typeLineHas":"Artifact"},{"typeLineHas":"Creature"}]}},"is":"gte","to":30},"then":[{"do":"forEach","players":"opponents","bind":"opponent","body":[{"op":"dealDamage","amount":10,"targetSeatId":{"binding":"opponent"}}]}]}]}],
  ['luxArtilleryEndStep', {"type":"effectProgram","program":[{"do":"if","condition":{"compare":{"totalCounters":{"controller":"you","anyOf":[{"typeLineHas":"Artifact"},{"typeLineHas":"Creature"}]}},"is":"gte","to":30},"then":[{"do":"forEach","players":"opponents","bind":"opponent","body":[{"op":"dealDamage","amount":10,"targetSeatId":{"binding":"opponent"}}]}]}]}, (t) => { t.seats[0].battlefieldCards[1].plusOneCounters = 30 }],
  ['createMyriadTokens', {"type":"effectProgram","program":[{"op":"createKeywordCopyToken","myriadDefendingSeatId":2,"error":"Myriad requires a creature attacking an opponent who is still in the game."}]}, (t) => { Object.assign(t.stack.cardSnapshot, { name: 'Myriad Bear', type_line: 'Legendary Creature — Bear', power: '2', toughness: '2' }) }],
  ['createMyriadTokens self', {"type":"effectProgram","program":[{"op":"createKeywordCopyToken","myriadDefendingSeatId":1,"error":"Myriad requires a creature attacking an opponent who is still in the game."}]}, (t) => { Object.assign(t.stack.cardSnapshot, { name: 'Myriad Bear', type_line: 'Legendary Creature — Bear', power: '2', toughness: '2' }) }],
  ['putTargetGraveyardCardsOnBottom', {"type":"effectProgram","program":[{"op":"mark","mark":"graveyardCardsToLibraryBottom","player":"you","data":{"cardIds":["gy-a","gy-b"]}}]}, (t) => { t.seats[0].graveyardCards = [card('gy-a', 'A', 'Instant'), card('gy-b', 'B', 'Sorcery'), card('gy-c', 'C', 'Instant')] }],
  ['moveShieldCounterToTarget', {
    type: 'effectProgram',
    program: [
      {
        op: 'mark',
        mark: 'shieldCounterFromSource',
        objects: { card: 'bear', where: { types: ['Creature'] } },
      },
    ],
  },
    (t) => { t.seats[0].battlefieldCards[0].shieldCounters = 1 }],
  ['tapAndPreventUntapWhileSourceTapped', {"type":"effectProgram","program":[{"op":"mark","mark":"tappedWhileSourceTapped","objects":{"card":"attacker"},"data":{"sourceCardId":"golem"}}]}, (t) => {
    t.seats[1].battlefieldCards.push(card('attacker', 'Attacker', 'Creature — Ogre', { ownerSeatId: 2 }))
    t.turnState.attackers = [{ cardId: 'attacker', defenderSeatId: 1 }]
  }],
  ['addPowerPerResolutionCount', [{ type: 'effectProgram', program: [{ op: 'mark', mark: 'powerPerResolution', objects: { card: 'bear', where: { types: ['Creature'] } } }] },
    { type: 'effectProgram', program: [{ op: 'mark', mark: 'powerPerResolution', objects: { card: 'bear', where: { types: ['Creature'] } } }] }]],
  ['modifyTargetPowerToughnessByHandSize', {"type":"effectProgram","program":[{"do":"if","condition":{"compare":{"handSize":"you"},"is":"gt","to":0},"then":[{"do":"if","condition":{"objects":{"attachedToSource":true},"match":{"types":["Creature"]}},"then":[{"op":"modify","objects":{"attachedToSource":true},"duration":"untilEndOfTurn","power":{"handSize":"you"},"toughness":{"handSize":"you"}}],"else":[{"do":"chooseObjects","chooser":"you","from":{"controller":"you","name":"Vecna","types":["Creature"]},"min":1,"max":1,"bind":"vecna","prompt":"Choose a creature named Vecna."},{"op":"modify","objects":{"binding":"vecna"},"duration":"untilEndOfTurn","power":{"handSize":"you"},"toughness":{"handSize":"you"}}]}]}]}, (t) => { t.seats[0].battlefieldCards[0].attachedToCardId = 'bear' }],
  ['moonringMirrorUpkeepChoice yes', {
    type: 'effectProgram',
    program: [
      {
        do: 'may',
        chooser: 'you',
        prompt: 'Exile all cards from your hand face down with Moonring Mirror, and put the other cards exiled with it into your hand?',
        yesLabel: 'Exile hand',
        noLabel: 'Decline',
        then: [
          {
            op: 'mark',
            mark: 'moonringMirrorSwap',
            player: 'you',
            error: 'The controller is no longer in the game.',
          },
        ],
      },
    ],
  }, (t) => {
    t.seats[0].exileCards = [card('moon-prior', 'Prior', 'Instant', { exiledWithCardId: 'source', faceDown: true })]
  }, 'yes'],
  ['moonringMirrorUpkeepChoice no', {
    type: 'effectProgram',
    program: [
      {
        do: 'may',
        chooser: 'you',
        prompt: 'Exile all cards from your hand face down with Moonring Mirror, and put the other cards exiled with it into your hand?',
        yesLabel: 'Exile hand',
        noLabel: 'Decline',
        then: [
          {
            op: 'mark',
            mark: 'moonringMirrorSwap',
            player: 'you',
            error: 'The controller is no longer in the game.',
          },
        ],
      },
    ],
  }, (t) => {
    t.seats[0].exileCards = [card('moon-prior', 'Prior', 'Instant', { exiledWithCardId: 'source', faceDown: true })]
  }, 'no'],
  ['urzasTomeDrawThenDiscardChoice discard', {
    type: 'effectProgram',
    program: [
      { op: 'draw', players: 'you', amount: 1 },
      {
        do: 'chooseOption',
        chooser: 'you',
        bind: 'tomeCard',
        prompt: 'Discard a card from your hand, or exile a historic card from your graveyard.',
        from: {
          cards: {
            player: 'you',
            zones: [
              { zone: 'hand', label: 'Discard' },
              {
                zone: 'graveyard',
                where: {
                  anyOf: [{ typeLineHas: 'Artifact' }, { typeLineHas: 'Legendary' }, { typeLineHas: 'Saga' }],
                },
                label: 'Exile',
              },
            ],
          },
        },
      },
      { op: 'mark', mark: 'discardOrExileHistoric', cardFrom: 'tomeCard' },
    ],
  }, undefined, 'h2'],
  ['urzasTomeDrawThenDiscardChoice exile historic', {
    type: 'effectProgram',
    program: [
      { op: 'draw', players: 'you', amount: 1 },
      {
        do: 'chooseOption',
        chooser: 'you',
        bind: 'tomeCard',
        prompt: 'Discard a card from your hand, or exile a historic card from your graveyard.',
        from: {
          cards: {
            player: 'you',
            zones: [
              { zone: 'hand', label: 'Discard' },
              {
                zone: 'graveyard',
                where: {
                  anyOf: [{ typeLineHas: 'Artifact' }, { typeLineHas: 'Legendary' }, { typeLineHas: 'Saga' }],
                },
                label: 'Exile',
              },
            ],
          },
        },
      },
      { op: 'mark', mark: 'discardOrExileHistoric', cardFrom: 'tomeCard' },
    ],
  },
    (t) => { t.seats[0].graveyardCards = [card('gy-relic', 'Relic', 'Legendary Artifact'), card('gy-bolt', 'Bolt', 'Instant')] },
    'gy-relic'],
  ['kimoyoBeadsEndStepChoice AV', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"bead","prompt":"Choose a Kimoyo Bead mode that hasn’t been chosen.","from":{"values":[{"value":"AV Bead","label":"AV Bead"},{"value":"Communication Bead","label":"Communication Bead"},{"value":"Prime Bead","label":"Prime Bead"}],"excludeRecordedOnSource":"kimoyoBeadsChosenModes"}},{"do":"if","condition":{"chosen":"bead","value":"AV Bead"},"then":[{"op":"mark","mark":"kimoyoModeChosen","objects":{"source":true},"value":"AV Bead"},{"op":"draw","players":"you","amount":1}]},{"do":"if","condition":{"chosen":"bead","value":"Communication Bead"},"then":[{"op":"mark","mark":"kimoyoModeChosen","objects":{"source":true},"value":"Communication Bead"},{"op":"createTokens","amount":2,"token":{"name":"Soldier","typeLine":"Token Creature — Soldier","colors":["W"],"power":1,"toughness":1,"keywords":[],"oracleText":""}}]},{"do":"if","condition":{"chosen":"bead","value":"Prime Bead"},"then":[{"op":"mark","mark":"kimoyoModeChosen","objects":{"source":true},"value":"Prime Bead"},{"op":"gainLife","players":"you","amount":3},{"op":"mark","mark":"kimoyoPrimeBlink","objects":{"source":true}}]}]}, (t) => { t.seats[0].battlefieldCards[0].name = 'Kimoyo Beads' }, 'AV Bead'],
  ['kimoyoBeadsEndStepChoice Communication', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"bead","prompt":"Choose a Kimoyo Bead mode that hasn’t been chosen.","from":{"values":[{"value":"AV Bead","label":"AV Bead"},{"value":"Communication Bead","label":"Communication Bead"},{"value":"Prime Bead","label":"Prime Bead"}],"excludeRecordedOnSource":"kimoyoBeadsChosenModes"}},{"do":"if","condition":{"chosen":"bead","value":"AV Bead"},"then":[{"op":"mark","mark":"kimoyoModeChosen","objects":{"source":true},"value":"AV Bead"},{"op":"draw","players":"you","amount":1}]},{"do":"if","condition":{"chosen":"bead","value":"Communication Bead"},"then":[{"op":"mark","mark":"kimoyoModeChosen","objects":{"source":true},"value":"Communication Bead"},{"op":"createTokens","amount":2,"token":{"name":"Soldier","typeLine":"Token Creature — Soldier","colors":["W"],"power":1,"toughness":1,"keywords":[],"oracleText":""}}]},{"do":"if","condition":{"chosen":"bead","value":"Prime Bead"},"then":[{"op":"mark","mark":"kimoyoModeChosen","objects":{"source":true},"value":"Prime Bead"},{"op":"gainLife","players":"you","amount":3},{"op":"mark","mark":"kimoyoPrimeBlink","objects":{"source":true}}]}]}, (t) => { t.seats[0].battlefieldCards[0].name = 'Kimoyo Beads' }, 'Communication Bead'],
  ['pendantProsperityEntryChoice', {
    type: 'effectProgram',
    program: [
      {
        do: 'choosePlayer',
        chooser: 'you',
        prompt: 'Choose an opponent to control Pendant of Prosperity.',
        from: { set: 'opponents', seatedOnly: true },
        bind: 'pendantOpponent',
      },
      { op: 'giveControl', objects: { source: true }, to: { binding: 'pendantOpponent' } },
    ],
  }, undefined, { seatId: 3 }],
  ['requiemMonolithGrantAndDamageChoice', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"elf"},"match":{"types":["Creature"]}},"then":[{"op":"mark","mark":"requiemMonolithDamageTrigger","objects":{"card":"elf"}},{"do":"may","chooser":{"controllerOf":{"card":"elf"}},"prompt":"Have Requiem Monolith deal 1 damage to your creature?","yesLabel":"Deal 1 damage","noLabel":"Decline","then":[{"op":"dealDamage","targetCardId":"elf","amount":1}]}]}]}, null, 'yes'],
  ['liarsPendulumChoice no target', {"type":"effectProgram","program":[]}],
  ['scryingGlassChoice no target', {"type":"effectProgram","program":[]}],
  ['wandOfIthRevealRandomCardChoice pay', {"type":"effectProgram","program":[{"op":"bindRandomHandCard","player":{"seat":2},"bind":"revealed"},{"do":"if","condition":{"bound":"revealed"},"then":[{"do":"if","condition":{"cardIn":{"cardFrom":"revealed","zone":"hand","where":{"types":["Land"]}}},"then":[{"op":"bindNumber","bind":"lifeCost","amount":1}],"else":[{"op":"bindNumber","bind":"lifeCost","amount":{"boundCardManaValue":"revealed"}}]},{"do":"if","condition":{"compare":{"lifeTotal":{"seat":2}},"is":"gte","to":{"boundNumber":"lifeCost"}},"then":[{"do":"chooseOption","chooser":{"seat":2},"bind":"wandChoice","number":{"boundNumber":"lifeCost"},"prompt":"A card was revealed at random. Pay {n} life or discard it.","from":{"values":[{"value":"pay","label":"Pay {n} life"},{"value":"discard","label":"Discard the revealed card"}]}}]},{"do":"if","condition":{"chosen":"wandChoice","value":"pay"},"then":[{"op":"mark","mark":"lifePaid","player":{"seat":2},"amount":{"boundNumber":"lifeCost"},"value":"Wand of Ith"}],"else":[{"op":"mark","mark":"revealedCardDiscarded","cardFrom":"revealed"}]}]}]}, (t) => { t.seats[1].handCards[0].cmc = 2 }, 'pay'],
  ['wandOfIthRevealRandomCardChoice discard', {"type":"effectProgram","program":[{"op":"bindRandomHandCard","player":{"seat":2},"bind":"revealed"},{"do":"if","condition":{"bound":"revealed"},"then":[{"do":"if","condition":{"cardIn":{"cardFrom":"revealed","zone":"hand","where":{"types":["Land"]}}},"then":[{"op":"bindNumber","bind":"lifeCost","amount":1}],"else":[{"op":"bindNumber","bind":"lifeCost","amount":{"boundCardManaValue":"revealed"}}]},{"do":"if","condition":{"compare":{"lifeTotal":{"seat":2}},"is":"gte","to":{"boundNumber":"lifeCost"}},"then":[{"do":"chooseOption","chooser":{"seat":2},"bind":"wandChoice","number":{"boundNumber":"lifeCost"},"prompt":"A card was revealed at random. Pay {n} life or discard it.","from":{"values":[{"value":"pay","label":"Pay {n} life"},{"value":"discard","label":"Discard the revealed card"}]}}]},{"do":"if","condition":{"chosen":"wandChoice","value":"pay"},"then":[{"op":"mark","mark":"lifePaid","player":{"seat":2},"amount":{"boundNumber":"lifeCost"},"value":"Wand of Ith"}],"else":[{"op":"mark","mark":"revealedCardDiscarded","cardFrom":"revealed"}]}]}]}, (t) => { t.seats[1].handCards[0].cmc = 2 }, 'discard'],
  ['mayAnimateLand yes', {"type":"effectProgram","program":[{"do":"may","chooser":"you","prompt":"Have this land become a 0/0 Elemental creature until end of turn?","yesLabel":"Animate","noLabel":"Decline","then":[{"op":"animate","objects":{"card":"forest"},"power":0,"toughness":0,"subtype":"Elemental"}]}]}, null, 'yes'],
  ['mayAnimateLand no', {"type":"effectProgram","program":[{"do":"may","chooser":"you","prompt":"Have this land become a 0/0 Elemental creature until end of turn?","yesLabel":"Animate","noLabel":"Decline","then":[{"op":"animate","objects":{"card":"forest"},"power":0,"toughness":0,"subtype":"Elemental"}]}]}, null, 'no'],
  ['reverseTurnOrder', [{type: 'effectProgram', program: [{op: 'mark', mark: 'turnOrderReversed'}]}, {type: 'effectProgram', program: [{op: 'mark', mark: 'turnOrderReversed'}]}, {type: 'effectProgram', program: [{op: 'mark', mark: 'turnOrderReversed'}]}]],
  ['quicksilverFountainUpkeep choose land', {
    type: 'effectProgram',
    program: [
      {
        do: 'chooseObjects',
        chooser: 'you',
        prompt: 'Choose a land that isn’t an Island to put a flood counter on.',
        from: { types: ['Land'], not: { subtype: 'Island' } },
        min: 1,
        max: 1,
        bind: 'floodLand',
      },
      { op: 'mark', mark: 'floodCounter', objects: { binding: 'floodLand' } },
    ],
  }, undefined, { cardIds: ['plains'] }],
  ['maySetLifeToSourceChargeCounters prompt yes', {
    type: 'effectProgram',
    program: [
      {
        do: 'may',
        chooser: 'you',
        prompt: 'Have your life total become the number of charge counters on Eternity Vessel?',
        yesLabel: 'Set life total',
        noLabel: 'Decline',
        then: [{ op: 'mark', mark: 'lifeToSourceChargeCounters', player: 'you' }],
      },
    ],
  },
    undefined, 'yes'],
  ['maySetLifeToSourceChargeCounters prompt no', {
    type: 'effectProgram',
    program: [
      {
        do: 'may',
        chooser: 'you',
        prompt: 'Have your life total become the number of charge counters on Eternity Vessel?',
        yesLabel: 'Set life total',
        noLabel: 'Decline',
        then: [{ op: 'mark', mark: 'lifeToSourceChargeCounters', player: 'you' }],
      },
    ],
  },
    undefined, 'no'],
  ['sandsOfTimeUpkeep choose', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":{"seat":1},"prompt":"Choose which artifacts, creatures, and lands to untap.","from":{"controller":{"seat":1},"anyOf":[{"types":["Artifact"]},{"types":["Creature"]},{"types":["Land"]}]},"min":0,"max":100,"bind":"sandsUntap"},{"op":"mark","mark":"sandsOfTime","player":{"seat":1},"cardsFrom":"sandsUntap"}]}, undefined, { cardIds: ['golem', 'forest'] }],
  ['tapPermanentsByFadeCounters choose', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"source":true},"match":{}},"then":[{"do":"chooseObjects","chooser":{"seat":1},"prompt":"Choose untapped artifacts, creatures, or lands to tap, one for each fade counter.","from":{"controller":{"seat":1},"tapped":false,"anyOf":[{"types":["Artifact"]},{"types":["Creature"]},{"types":["Land"]}]},"count":{"counters":"fade","of":{"lookup":"battlefield"}},"bind":"tangleTaps"},{"op":"mark","mark":"tapByFadeCounters","player":{"seat":1},"cardsFrom":"tangleTaps"}]}]},
    (t) => { t.seats[0].battlefieldCards[0].fadeCounters = 2 }, { cardIds: ['bear', 'forest'] }],
  ['tapOrUntapTargetCreature choose untap', {
    type: 'effectProgram',
    program: [
      {
        do: 'if',
        condition: { objects: { card: 'golem', where: { types: ['Creature'] } }, match: {} },
        then: [
          {
            do: 'chooseOption',
            chooser: 'you',
            prompt: 'Tap or untap the targeted creature?',
            bind: 'tapChoice',
            from: {
              values: [
                { value: 'tap', label: 'Tap it' },
                { value: 'untap', label: 'Untap it' },
                { value: 'decline', label: 'Decline' },
              ],
            },
          },
          {
            do: 'if',
            condition: { chosen: 'tapChoice', value: 'tap' },
            then: [{ op: 'tap', objects: { card: 'golem', where: { types: ['Creature'] } } }],
          },
          {
            do: 'if',
            condition: { chosen: 'tapChoice', value: 'untap' },
            then: [{ op: 'untap', objects: { card: 'golem', where: { types: ['Creature'] } } }],
          },
        ],
      },
    ],
  }, undefined, 'untap'],
  ['tapOrUntapTargetCreature choose tap', {
    type: 'effectProgram',
    program: [
      {
        do: 'if',
        condition: { objects: { card: 'bear', where: { types: ['Creature'] } }, match: {} },
        then: [
          {
            do: 'chooseOption',
            chooser: 'you',
            prompt: 'Tap or untap the targeted creature?',
            bind: 'tapChoice',
            from: {
              values: [
                { value: 'tap', label: 'Tap it' },
                { value: 'untap', label: 'Untap it' },
                { value: 'decline', label: 'Decline' },
              ],
            },
          },
          {
            do: 'if',
            condition: { chosen: 'tapChoice', value: 'tap' },
            then: [{ op: 'tap', objects: { card: 'bear', where: { types: ['Creature'] } } }],
          },
          {
            do: 'if',
            condition: { chosen: 'tapChoice', value: 'untap' },
            then: [{ op: 'untap', objects: { card: 'bear', where: { types: ['Creature'] } } }],
          },
        ],
      },
    ],
  }, undefined, 'tap'],
  ['sacrificeSourceThenTargetUnblockable choose', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"source":true},"match":{"controller":"you"}},"then":[{"op":"sacrifice","objects":{"source":true}},{"do":"chooseObjects","chooser":"you","prompt":"Choose a creature you control that can’t be blocked this turn.","from":{"controller":"you","types":["Creature"]},"min":1,"max":1,"bind":"smokeTarget"},{"op":"modify","objects":{"binding":"smokeTarget"},"addKeywords":["Can't be blocked"],"duration":"untilEndOfTurn"}]}]}, null, { cardIds: ['bear'] }],
  ['attachSourceToCreatureChoice choose', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","prompt":"Choose a creature to attach this Equipment to.","from":{"allOf":[{"types":["Creature"]},{"controller":"you"}]},"min":1,"max":1,"bind":"attachTo"},{"do":"if","condition":{"bound":"attachTo"},"then":[{"op":"attach","equipment":{"source":true,"where":{"controller":"you","typeLineHas":"Equipment"}},"to":{"binding":"attachTo"}}]}]}, (t) => {
    Object.assign(t.seats[0].battlefieldCards[0], { type_line: 'Artifact — Equipment' })
  }, { cardIds: ['golem'] }],
  ['chooseTargetKeywordToGrant choose', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"bear"},"match":{"types":["Creature"]}},"then":[{"do":"chooseOption","chooser":"you","prompt":"Choose a keyword for the creature to gain.","bind":"keyword","from":{"values":[{"value":"Deathtouch","label":"Deathtouch"},{"value":"Trample","label":"Trample"}]}},{"do":"if","condition":{"chosen":"keyword","value":"Deathtouch"},"then":[{"op":"modify","effect":{"targetCardId":"bear","duration":"untilEndOfTurn","layer":"ability","operation":{"type":"addKeywords","keywords":["Deathtouch"]}}}]},{"do":"if","condition":{"chosen":"keyword","value":"Trample"},"then":[{"op":"modify","effect":{"targetCardId":"bear","duration":"untilEndOfTurn","layer":"ability","operation":{"type":"addKeywords","keywords":["Trample"]}}}]}]}]}, undefined, 'Trample'],
  ['chooseTargetKeywordToRemove choose', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"elf"},"match":{"types":["Creature"]}},"then":[{"do":"chooseOption","chooser":"you","prompt":"Choose a keyword for the creature to lose.","bind":"keyword","from":{"values":[{"value":"Flying","label":"Flying"},{"value":"Reach","label":"Reach"}]}},{"do":"if","condition":{"chosen":"keyword","value":"Flying"},"then":[{"op":"modify","effect":{"targetCardId":"elf","duration":"untilEndOfTurn","layer":"ability","operation":{"type":"removeKeyword","keyword":"Flying"}}}]},{"do":"if","condition":{"chosen":"keyword","value":"Reach"},"then":[{"op":"modify","effect":{"targetCardId":"elf","duration":"untilEndOfTurn","layer":"ability","operation":{"type":"removeKeyword","keyword":"Reach"}}}]}]}]}, undefined, 'Reach'],
  ['chooseBasicLandTypeForTarget', {"type":"effectProgram","program":[{"do":"if","condition":{"targetExists":{"cardId":"forest","requireLand":true,"requireController":true}},"then":[{"do":"chooseOption","chooser":"you","prompt":"Choose a basic land type.","bind":"landType","from":{"values":[{"value":"Plains","label":"Plains"},{"value":"Island","label":"Island"},{"value":"Swamp","label":"Swamp"},{"value":"Mountain","label":"Mountain"},{"value":"Forest","label":"Forest"}]}},{"do":"if","condition":{"chosen":"landType","value":"Plains"},"then":[{"op":"modify","effect":{"targetCardId":"forest","duration":"untilEndOfTurn","layer":"type","operation":{"type":"setBasicLandSubtype","subtype":"Plains"}}}]},{"do":"if","condition":{"chosen":"landType","value":"Island"},"then":[{"op":"modify","effect":{"targetCardId":"forest","duration":"untilEndOfTurn","layer":"type","operation":{"type":"setBasicLandSubtype","subtype":"Island"}}}]},{"do":"if","condition":{"chosen":"landType","value":"Swamp"},"then":[{"op":"modify","effect":{"targetCardId":"forest","duration":"untilEndOfTurn","layer":"type","operation":{"type":"setBasicLandSubtype","subtype":"Swamp"}}}]},{"do":"if","condition":{"chosen":"landType","value":"Mountain"},"then":[{"op":"modify","effect":{"targetCardId":"forest","duration":"untilEndOfTurn","layer":"type","operation":{"type":"setBasicLandSubtype","subtype":"Mountain"}}}]},{"do":"if","condition":{"chosen":"landType","value":"Forest"},"then":[{"op":"modify","effect":{"targetCardId":"forest","duration":"untilEndOfTurn","layer":"type","operation":{"type":"setBasicLandSubtype","subtype":"Forest"}}}]}]}]}, (t) => {
    activated(t)
    t.stack.targets = [{ cardId: 'forest', requireLand: true, requireController: true }]
  }, 'Island'],
  ['chooseColorForTarget', {"type":"effectProgram","program":[{"do":"if","condition":{"targetExists":{"cardId":"bear","requirePermanent":true}},"then":[{"do":"chooseOption","chooser":"you","prompt":"Choose a color.","bind":"color","from":{"values":[{"value":"white","label":"White"},{"value":"blue","label":"Blue"},{"value":"black","label":"Black"},{"value":"red","label":"Red"},{"value":"green","label":"Green"}]}},{"do":"if","condition":{"chosen":"color","value":"white"},"then":[{"op":"modify","effect":{"targetCardId":"bear","sourceCardId":"sourceCard","duration":"untilEndOfTurn","layer":"color","operation":{"type":"setColors","colors":["white"]}}}]},{"do":"if","condition":{"chosen":"color","value":"blue"},"then":[{"op":"modify","effect":{"targetCardId":"bear","sourceCardId":"sourceCard","duration":"untilEndOfTurn","layer":"color","operation":{"type":"setColors","colors":["blue"]}}}]},{"do":"if","condition":{"chosen":"color","value":"black"},"then":[{"op":"modify","effect":{"targetCardId":"bear","sourceCardId":"sourceCard","duration":"untilEndOfTurn","layer":"color","operation":{"type":"setColors","colors":["black"]}}}]},{"do":"if","condition":{"chosen":"color","value":"red"},"then":[{"op":"modify","effect":{"targetCardId":"bear","sourceCardId":"sourceCard","duration":"untilEndOfTurn","layer":"color","operation":{"type":"setColors","colors":["red"]}}}]},{"do":"if","condition":{"chosen":"color","value":"green"},"then":[{"op":"modify","effect":{"targetCardId":"bear","sourceCardId":"sourceCard","duration":"untilEndOfTurn","layer":"color","operation":{"type":"setColors","colors":["green"]}}}]}]}]}, activated, 'blue'],
  ['chooseMostLifePlayerForUnblockable', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"bear"},"match":{"types":["Creature"]}},"then":[{"do":"choosePlayer","chooser":"you","prompt":"Choose a player with the most life.","bind":"mostLife","from":{"set":"all","seatedOnly":true,"where":{"mostLife":true}}},{"do":"if","condition":{"bound":"mostLife"},"then":[{"op":"mark","mark":"cantBeBlockedBySeat","objects":{"card":"bear"},"player":{"binding":"mostLife"}}]}]}]}, activated, { seatId: 2 }],
  ['chooseBasicLandTypeForControllerLands', {
    type: 'effectProgram',
    program: [
      {
        do: 'chooseOption',
        chooser: 'you',
        prompt: 'Choose a basic land type for lands you control.',
        bind: 'landType',
        from: {
          values: [
            { value: 'Plains', label: 'Plains' },
            { value: 'Island', label: 'Island' },
            { value: 'Swamp', label: 'Swamp' },
            { value: 'Mountain', label: 'Mountain' },
            { value: 'Forest', label: 'Forest' },
          ],
        },
      },
      {
        do: 'if',
        condition: { chosen: 'landType', value: 'Plains' },
        then: [{ op: 'mark', mark: 'controllerLandsBasicType', player: 'you', value: 'Plains' }],
      },
      {
        do: 'if',
        condition: { chosen: 'landType', value: 'Island' },
        then: [{ op: 'mark', mark: 'controllerLandsBasicType', player: 'you', value: 'Island' }],
      },
      {
        do: 'if',
        condition: { chosen: 'landType', value: 'Swamp' },
        then: [{ op: 'mark', mark: 'controllerLandsBasicType', player: 'you', value: 'Swamp' }],
      },
      {
        do: 'if',
        condition: { chosen: 'landType', value: 'Mountain' },
        then: [{ op: 'mark', mark: 'controllerLandsBasicType', player: 'you', value: 'Mountain' }],
      },
      {
        do: 'if',
        condition: { chosen: 'landType', value: 'Forest' },
        then: [{ op: 'mark', mark: 'controllerLandsBasicType', player: 'you', value: 'Forest' }],
      },
    ],
  }, activated, 'Swamp'],
  ['optionalDrawThenDiscard no', {
    type: 'effectProgram',
    program: [
      {
        do: 'may',
        chooser: { seat: 1 },
        prompt: 'Draw a card, then discard a card?',
        yesLabel: 'Draw',
        noLabel: 'Decline',
        then: [{ op: 'draw', players: { seat: 1 }, amount: 1 }, { op: 'discard', player: { seat: 1 }, count: 1 }],
      },
    ],
  }, undefined, 'no'],
  ['maySacrificeSourceThenDraw yes', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"source":true},"match":{"controller":"you"}},"then":[{"do":"may","chooser":"you","prompt":"Sacrifice it and draw 2 cards?","yesLabel":"Sacrifice","noLabel":"Decline","then":[{"op":"sacrifice","objects":{"source":true}},{"do":"if","condition":{"not":{"objects":{"source":true},"match":{}}},"then":[{"op":"draw","players":"you","amount":2}]}]}]}]}, null, 'yes'],
  ['maySacrificeSourceThenDraw no', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"source":true},"match":{"controller":"you"}},"then":[{"do":"may","chooser":"you","prompt":"Sacrifice it and draw 2 cards?","yesLabel":"Sacrifice","noLabel":"Decline","then":[{"op":"sacrifice","objects":{"source":true}},{"do":"if","condition":{"not":{"objects":{"source":true},"match":{}}},"then":[{"op":"draw","players":"you","amount":2}]}]}]}]}, null, 'no'],
  ['optionalLifePaymentThenDraw yes', {"type":"effectProgram","program":[{"do":"if","condition":{"all":[{"playerExists":{"seat":1}},{"compare":2,"is":"gte","to":1},{"compare":{"lifeTotal":{"seat":1}},"is":"gte","to":2}]},"then":[{"do":"may","chooser":{"seat":1},"prompt":"Pay life equal to its power to draw that many cards?","yesLabel":"Pay life","noLabel":"Decline","then":[{"op":"mark","mark":"lifePaid","player":{"seat":1},"amount":2},{"op":"draw","players":{"seat":1},"amount":2}]}]}]}, null, 'yes'],
  ['optionalAddMana yes', {"type":"effectProgram","program":[{"do":"may","chooser":{"seat":1},"prompt":"Add the mana?","yesLabel":"Add mana","noLabel":"Decline","then":[{"op":"addMana","player":{"seat":1},"color":"green","amount":2}]}]}, null, 'yes'],
  ['optionalAddMana no', {"type":"effectProgram","program":[{"do":"may","chooser":{"seat":1},"prompt":"Add the mana?","yesLabel":"Add mana","noLabel":"Decline","then":[{"op":"addMana","player":{"seat":1},"color":"green","amount":2}]}]}, null, 'no'],
  ['chooseCounterAndAdd', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","prompt":"Choose a kind of counter on the permanent to add one more of.","bind":"counterType","from":{"counterTypesOn":{"card":"source"}}},{"op":"addCounters","objects":{"card":"source"},"counterTypeFrom":"counterType","amount":1}]}, null, 'soul'],
  ['chooseInstantSorceryGraveyardForJumpStart', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","prompt":"Choose an instant or sorcery card in your graveyard to gain jump-start.","bind":"jumpCard","from":{"cards":{"player":"you","zones":[{"zone":"graveyard","where":{"anyOf":[{"typeLineHas":"Instant"},{"typeLineHas":"Sorcery"}]}}]}}},{"op":"mark","mark":"jumpStart","cardFrom":"jumpCard","value":"instantOrSorcery"}]}, (t) => {
    t.seats[0].graveyardCards = [card('gy-bolt', 'Bolt', 'Instant'), card('gy-wrath', 'Wrath', 'Sorcery'), card('gy-bear', 'Bear', 'Creature — Bear')]
  }, 'gy-wrath'],
  ['optionalEnergyPayment cannot pay', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The player who may pay is no longer in the game."},{"do":"if","condition":{"compare":{"energy":"you"},"is":"gte","to":2},"then":[{"do":"may","chooser":"you","prompt":"Pay 2 energy?","yesLabel":"Pay energy","noLabel":"Decline","then":[{"op":"mark","mark":"energyPaid","player":"you","amount":2},{"do":"chooseOption","chooser":"you","prompt":"Choose an instant or sorcery card in your graveyard to gain jump-start.","bind":"jumpCard","from":{"cards":{"player":"you","zones":[{"zone":"graveyard","where":{"anyOf":[{"typeLineHas":"Instant"},{"typeLineHas":"Sorcery"}]}}]}}},{"op":"mark","mark":"jumpStart","cardFrom":"jumpCard","value":"instantOrSorcery"}]}]}]}],
  ['optionalSacrificeTokenForCounter', {
    type: 'effectProgram',
    program: [
      {
        do: 'chooseObjects',
        chooser: 'you',
        prompt: 'Choose a token to sacrifice, or decline.',
        from: { controller: 'you', token: true },
        min: 0,
        max: 1,
        bind: 'sacrificedToken',
      },
      {
        do: 'if',
        condition: { all: [{ bound: 'sacrificedToken' }, { objects: { source: true }, match: { controller: 'you' } }] },
        then: [
          { op: 'sacrifice', objects: { binding: 'sacrificedToken' } },
          { op: 'addCounters', objects: { source: true }, counterType: 'charge', amount: 1 },
        ],
      },
    ],
  },
    (t) => { t.seats[0].battlefieldCards.push(card('clue', 'Clue', 'Token Artifact — Clue', { isToken: true })) },
    { cardIds: ['clue'] }],
  ['mayAnimateSourceAsAngelTomb no', {"type":"effectProgram","program":[{"do":"may","chooser":"you","prompt":"Have Angel’s Tomb become a 3/3 white Angel artifact creature with flying?","yesLabel":"Animate","noLabel":"Decline","then":[{"op":"animate","objects":{"source":true},"power":3,"toughness":3,"subtype":"Angel","allowNonland":true,"addKeywords":["Flying"]},{"op":"modify","effect":{"targetCardId":"sourceCard","sourceCardId":"sourceCard","duration":"untilEndOfTurn","layer":"color","operation":{"type":"setColors","colors":["white"]}}}]}]}, null, 'no'],
  ['optionalControlChangeUntilEndOfTurn', {"type":"effectProgram","program":[{"do":"if","condition":{"all":[{"objects":{"attachedToSource":true},"match":{}},{"playerExists":{"seat":2}},{"not":{"objects":{"attachedToSource":true},"match":{"controller":{"seat":2}}}}]},"then":[{"do":"may","chooser":"you","prompt":"Have the equipped creature change control until end of turn?","yesLabel":"Change control","noLabel":"Decline","then":[{"op":"mark","mark":"controlChangedUntilEndOfTurn","objects":{"attachedToSource":true},"player":{"seat":2}}]}]}]}, (t) => { t.seats[0].battlefieldCards[0].attachedToCardId = 'bear' }, 'yes'],
  ['maySacrificeSourceThenReturnCreatureFromGraveyard', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"source":true},"match":{"controller":"you"}},"then":[{"do":"may","chooser":"you","prompt":"Sacrifice The Falcon to return a creature card from your graveyard?","yesLabel":"Sacrifice","noLabel":"Decline","then":[{"op":"sacrifice","objects":{"source":true}},{"do":"if","condition":{"not":{"objects":{"source":true},"match":{}}},"then":[{"do":"chooseOption","chooser":"you","prompt":"Choose a creature card in your graveyard to return to the battlefield.","bind":"falconCard","from":{"cards":{"player":"you","zones":[{"zone":"graveyard","where":{"types":["Creature"],"token":false}}]}}},{"op":"mark","mark":"graveyardCreatureReturned","cardFrom":"falconCard"}]}]}]}]}, (t) => { t.seats[0].graveyardCards = [card('gy-bear', 'Bear', 'Creature — Bear')] }, 'yes'],
  ['mayAnimateFantasticar yes', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"source":true},"match":{}},"then":[{"do":"may","chooser":"you","prompt":"Have The Fantasticar become a 4/4 artifact creature until end of turn?","yesLabel":"Animate","noLabel":"Decline","then":[{"op":"modify","effect":{"targetCardId":"sourceCard","sourceCardId":"sourceCard","duration":"untilEndOfTurn","layer":"type","operation":{"type":"setTypeLine","typeLine":"Artifact Creature — Vehicle"}}},{"op":"modify","effect":{"targetCardId":"sourceCard","sourceCardId":"sourceCard","duration":"untilEndOfTurn","layer":"powerToughnessSet","operation":{"type":"setPowerToughness","power":4,"toughness":4}}}]}]}]}, undefined, 'yes'],
  ['maySacrificeFantasticarForConstructs yes', {
    type: 'effectProgram',
    program: [
      {
        do: 'may',
        chooser: 'you',
        prompt: 'Sacrifice The Fantasticar to create four 4/4 Construct tokens with flying and haste?',
        yesLabel: 'Sacrifice',
        noLabel: 'Decline',
        then: [
          { op: 'sacrifice', objects: { source: true } },
          {
            do: 'if',
            condition: { not: { objects: { source: true }, match: {} } },
            then: [
              {
                op: 'createTokens',
                amount: 4,
                spec: {
                  type: 'createTokens',
                  tokenName: 'Construct',
                  count: 4,
                  tokenDefinition: {
                    typeLine: 'Token Artifact Creature — Construct',
                    colors: [],
                    power: 4,
                    toughness: 4,
                    keywords: ['Flying', 'Haste'],
                    oracleText: '',
                  },
                },
              },
            ],
          },
        ],
      },
    ],
  }, undefined, 'yes'],
  ['maySacrificeFantasticarForConstructs no', {
    type: 'effectProgram',
    program: [
      {
        do: 'may',
        chooser: 'you',
        prompt: 'Sacrifice The Fantasticar to create four 4/4 Construct tokens with flying and haste?',
        yesLabel: 'Sacrifice',
        noLabel: 'Decline',
        then: [
          { op: 'sacrifice', objects: { source: true } },
          {
            do: 'if',
            condition: { not: { objects: { source: true }, match: {} } },
            then: [
              {
                op: 'createTokens',
                amount: 4,
                spec: {
                  type: 'createTokens',
                  tokenName: 'Construct',
                  count: 4,
                  tokenDefinition: {
                    typeLine: 'Token Artifact Creature — Construct',
                    colors: [],
                    power: 4,
                    toughness: 4,
                    keywords: ['Flying', 'Haste'],
                    oracleText: '',
                  },
                },
              },
            ],
          },
        ],
      },
    ],
  }, undefined, 'no'],
  ['junkyoBellUpkeepChoice accepted', {"type":"effectProgram","program":[{"op":"modify","objects":{"card":"bear","where":{"controller":"you","types":["Creature"]}},"power":{"count":{"controller":"you","types":["Creature"]}},"toughness":{"count":{"controller":"you","types":["Creature"]}},"duration":"untilEndOfTurn"},{"op":"mark","mark":"sacrificeAtNextEndStep","objects":{"card":"bear","where":{"controller":"you","types":["Creature"]}}}]}],
  ['tabernacleUpkeepChoice pay', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"bear"},"match":{"types":["Creature"]}},"then":[{"do":"payCost","payer":"you","mana":{"generic":1},"prompt":"Pay {1} or destroy Bear.","payLabel":"Pay {1}","declineLabel":"Destroy this creature","then":[],"else":[{"op":"destroy","objects":{"card":"bear"},"creaturesOnly":true}]}]}]}, (t) => { t.seats[0].manaCounters.colorless = 1 }, 'yes'],
  ['tabernacleUpkeepChoice destroy', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"bear"},"match":{"types":["Creature"]}},"then":[{"do":"payCost","payer":"you","mana":{"generic":1},"prompt":"Pay {1} or destroy Bear.","payLabel":"Pay {1}","declineLabel":"Destroy this creature","then":[],"else":[{"op":"destroy","objects":{"card":"bear"},"creaturesOnly":true}]}]}]}, null, 'no'],
  ['protectionColorChoice red', {"targetCardId":"bear","targetFilter":"controller","type":"effectProgram","clause":"protectionColorChoice","targets":[{"cardId":"targetCard","requireController":true,"requireCreature":true}],"program":[{"do":"if","condition":{"objects":{"card":{"slot":"targetCardId"},"where":{"types":["Creature"],"controller":"you"}},"match":{}},"then":[{"do":"chooseOption","chooser":"you","prompt":"Choose a color for protection.","bind":"color","from":{"values":[{"value":"white","label":"White"},{"value":"blue","label":"Blue"},{"value":"black","label":"Black"},{"value":"red","label":"Red"},{"value":"green","label":"Green"}]}},{"do":"if","condition":{"chosen":"color","value":"white"},"then":[{"op":"modify","effect":{"targetCardId":{"slot":"targetCardId"},"duration":"untilEndOfTurn","layer":"ability","operation":{"type":"addKeyword","keyword":"protection from white"}}}]},{"do":"if","condition":{"chosen":"color","value":"blue"},"then":[{"op":"modify","effect":{"targetCardId":{"slot":"targetCardId"},"duration":"untilEndOfTurn","layer":"ability","operation":{"type":"addKeyword","keyword":"protection from blue"}}}]},{"do":"if","condition":{"chosen":"color","value":"black"},"then":[{"op":"modify","effect":{"targetCardId":{"slot":"targetCardId"},"duration":"untilEndOfTurn","layer":"ability","operation":{"type":"addKeyword","keyword":"protection from black"}}}]},{"do":"if","condition":{"chosen":"color","value":"red"},"then":[{"op":"modify","effect":{"targetCardId":{"slot":"targetCardId"},"duration":"untilEndOfTurn","layer":"ability","operation":{"type":"addKeyword","keyword":"protection from red"}}}]},{"do":"if","condition":{"chosen":"color","value":"green"},"then":[{"op":"modify","effect":{"targetCardId":{"slot":"targetCardId"},"duration":"untilEndOfTurn","layer":"ability","operation":{"type":"addKeyword","keyword":"protection from green"}}}]}]}]}, undefined, 'red'],
  ['protectionColorChoice opponent creature', {"targetCardId":"elf","targetFilter":"controller","type":"effectProgram","clause":"protectionColorChoice","targets":[{"cardId":"targetCard","requireController":true,"requireCreature":true}],"program":[{"do":"if","condition":{"objects":{"card":{"slot":"targetCardId"},"where":{"types":["Creature"],"controller":"you"}},"match":{}},"then":[{"do":"chooseOption","chooser":"you","prompt":"Choose a color for protection.","bind":"color","from":{"values":[{"value":"white","label":"White"},{"value":"blue","label":"Blue"},{"value":"black","label":"Black"},{"value":"red","label":"Red"},{"value":"green","label":"Green"}]}},{"do":"if","condition":{"chosen":"color","value":"white"},"then":[{"op":"modify","effect":{"targetCardId":{"slot":"targetCardId"},"duration":"untilEndOfTurn","layer":"ability","operation":{"type":"addKeyword","keyword":"protection from white"}}}]},{"do":"if","condition":{"chosen":"color","value":"blue"},"then":[{"op":"modify","effect":{"targetCardId":{"slot":"targetCardId"},"duration":"untilEndOfTurn","layer":"ability","operation":{"type":"addKeyword","keyword":"protection from blue"}}}]},{"do":"if","condition":{"chosen":"color","value":"black"},"then":[{"op":"modify","effect":{"targetCardId":{"slot":"targetCardId"},"duration":"untilEndOfTurn","layer":"ability","operation":{"type":"addKeyword","keyword":"protection from black"}}}]},{"do":"if","condition":{"chosen":"color","value":"red"},"then":[{"op":"modify","effect":{"targetCardId":{"slot":"targetCardId"},"duration":"untilEndOfTurn","layer":"ability","operation":{"type":"addKeyword","keyword":"protection from red"}}}]},{"do":"if","condition":{"chosen":"color","value":"green"},"then":[{"op":"modify","effect":{"targetCardId":{"slot":"targetCardId"},"duration":"untilEndOfTurn","layer":"ability","operation":{"type":"addKeyword","keyword":"protection from green"}}}]}]}]}, undefined, 'red'],
  ['fabricateChoice counters', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"fabricate","prompt":"Fabricate 2: choose one.","from":{"values":[{"value":"counters","label":"Put 2 +1/+1 counters on it"},{"value":"tokens","label":"Create 2 Servos"}]}},{"do":"if","condition":{"chosen":"fabricate","value":"counters"},"then":[{"op":"addCounters","objects":{"card":"source","where":{"types":["Creature"]}},"counterType":"+1/+1","amount":2}]},{"do":"if","condition":{"chosen":"fabricate","value":"tokens"},"then":[{"op":"createTokens","amount":2,"spec":{"type":"createTokens","tokenName":"Servo","count":2}}]}]}, null, 'counters'],
  ['fabricateChoice tokens', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"fabricate","prompt":"Fabricate 2: choose one.","from":{"values":[{"value":"counters","label":"Put 2 +1/+1 counters on it"},{"value":"tokens","label":"Create 2 Servos"}]}},{"do":"if","condition":{"chosen":"fabricate","value":"counters"},"then":[{"op":"addCounters","objects":{"card":"source","where":{"types":["Creature"]}},"counterType":"+1/+1","amount":2}]},{"do":"if","condition":{"chosen":"fabricate","value":"tokens"},"then":[{"op":"createTokens","amount":2,"spec":{"type":"createTokens","tokenName":"Servo","count":2}}]}]}, (t) => {
    t.stack.cardSnapshot.tokens = [{ name: 'Servo', type_line: 'Token Artifact Creature — Servo', power: '1', toughness: '1',
      colors: [], keywords: [], scryfall_uri: 'manual:Servo token' }]
  }, 'tokens'],
  ['unleashChoice yes', { type: 'effectProgram', targetCardId: 'bear', program: [{ do: 'may', chooser: 'you',   prompt: 'You may put a +1/+1 counter on this creature. If it has a +1/+1 counter, it cannot block.',   yesLabel: 'Add a +1/+1 counter', noLabel: 'Decline',   then: [{ op: 'addCounters', objects: { card: { slot: 'targetCardId' }, where: { types: ['Creature'] } },     counterType: '+1/+1', amount: 1 }] }] }, null, 'yes'],
  ['unleashChoice no', { type: 'effectProgram', targetCardId: 'bear', program: [{ do: 'may', chooser: 'you',   prompt: 'You may put a +1/+1 counter on this creature. If it has a +1/+1 counter, it cannot block.',   yesLabel: 'Add a +1/+1 counter', noLabel: 'Decline',   then: [{ op: 'addCounters', objects: { card: { slot: 'targetCardId' }, where: { types: ['Creature'] } },     counterType: '+1/+1', amount: 1 }] }] }, null, 'no'],
  ['extortChoice white', {"type":"effectProgram","program":[{"do":"payCost","payer":"you","mana":{"hybrid":[["white","black"]]},"prompt":"Extort: you may pay {W/B}.","payLabel":"Pay","declineLabel":"Decline","then":[{"do":"require","condition":{"playerExists":"you"},"error":"The ability controller can no longer gain life."},{"do":"require","condition":{"compare":{"times":[{"countPlayers":"opponents"},1]},"is":"lte","to":10000},"error":"The life gain amount exceeds the supported limit."},{"op":"loseLife","players":"opponents","amount":1,"error":"An opponent cannot lose that much life."},{"op":"gainLife","players":"you","amount":{"times":[{"countPlayers":"opponents"},1]}}]}]}, (t) => { t.seats[0].manaCounters.white = 1 }, 'white'],
  ['extortChoice black', {"type":"effectProgram","program":[{"do":"payCost","payer":"you","mana":{"hybrid":[["white","black"]]},"prompt":"Extort: you may pay {W/B}.","payLabel":"Pay","declineLabel":"Decline","then":[{"do":"require","condition":{"playerExists":"you"},"error":"The ability controller can no longer gain life."},{"do":"require","condition":{"compare":{"times":[{"countPlayers":"opponents"},1]},"is":"lte","to":10000},"error":"The life gain amount exceeds the supported limit."},{"op":"loseLife","players":"opponents","amount":1,"error":"An opponent cannot lose that much life."},{"op":"gainLife","players":"you","amount":{"times":[{"countPlayers":"opponents"},1]}}]}]}, (t) => { t.seats[0].manaCounters.black = 1 }, 'black'],
  ['extortChoice decline', {"type":"effectProgram","program":[{"do":"payCost","payer":"you","mana":{"hybrid":[["white","black"]]},"prompt":"Extort: you may pay {W/B}.","payLabel":"Pay","declineLabel":"Decline","then":[{"do":"require","condition":{"playerExists":"you"},"error":"The ability controller can no longer gain life."},{"do":"require","condition":{"compare":{"times":[{"countPlayers":"opponents"},1]},"is":"lte","to":10000},"error":"The life gain amount exceeds the supported limit."},{"op":"loseLife","players":"opponents","amount":1,"error":"An opponent cannot lose that much life."},{"op":"gainLife","players":"you","amount":{"times":[{"countPlayers":"opponents"},1]}}]}]}, (t) => { t.seats[0].manaCounters.white = 1 }, 'decline'],
  ['extortChoice cannot pay', {"type":"effectProgram","program":[{"do":"payCost","payer":"you","mana":{"hybrid":[["white","black"]]},"prompt":"Extort: you may pay {W/B}.","payLabel":"Pay","declineLabel":"Decline","then":[{"do":"require","condition":{"playerExists":"you"},"error":"The ability controller can no longer gain life."},{"do":"require","condition":{"compare":{"times":[{"countPlayers":"opponents"},1]},"is":"lte","to":10000},"error":"The life gain amount exceeds the supported limit."},{"op":"loseLife","players":"opponents","amount":1,"error":"An opponent cannot lose that much life."},{"op":"gainLife","players":"you","amount":{"times":[{"countPlayers":"opponents"},1]}}]}]}, null, 'decline'],
  ['echoChoice pay', { type: 'effectProgram', program: [   { op: 'mark', mark: 'echoResolved', objects: { source: true } },   { do: 'payCost', payer: 'you', mana: { generic: 1 }, prompt: 'Pay the Echo cost of Test Source, or sacrifice it.',     payLabel: 'Pay Echo', declineLabel: 'Sacrifice', then: [],     else: [{ op: 'sacrifice', objects: { source: true } }] }, ] }, (t) => { t.stack.cardSnapshot.keywordCosts = { Echo: { generic: 1 } }; t.seats[0].manaCounters.colorless = 1; t.seats[0].battlefieldCards.find((c) => c.id === 'source').echoDue = true }, 'yes'],
  ['echoChoice sacrifice', { type: 'effectProgram', program: [   { op: 'mark', mark: 'echoResolved', objects: { source: true } },   { do: 'payCost', payer: 'you', mana: { generic: 1 }, prompt: 'Pay the Echo cost of Test Source, or sacrifice it.',     payLabel: 'Pay Echo', declineLabel: 'Sacrifice', then: [],     else: [{ op: 'sacrifice', objects: { source: true } }] }, ] }, (t) => { t.stack.cardSnapshot.keywordCosts = { Echo: { generic: 1 } }; t.seats[0].manaCounters.colorless = 1; t.seats[0].battlefieldCards.find((c) => c.id === 'source').echoDue = true }, 'no'],
  ['echoChoice missing cost', { type: 'effectProgram', program: [{ do: 'fail', error: 'Test Source needs a structured Echo cost.' }] }],
  ['graftChoice move', { type: 'effectProgram', targetCardId: 'bear', program: [{ do: 'if', condition: { all: [   { objects: { source: true }, match: { counters: { type: '+1/+1', count: { gte: 1 } } } },   { objects: { card: { slot: 'targetCardId' } }, match: { types: ['Creature'] } }, ] }, then: [{ do: 'may', chooser: 'you',   prompt: 'You may move a +1/+1 counter from this creature onto the entering creature.',   yesLabel: 'Move a +1/+1 counter', noLabel: 'Decline',   then: [     { op: 'removeCounters', objects: { source: true }, counterType: '+1/+1', amount: 1 },     { op: 'addCounters', objects: { card: { slot: 'targetCardId' }, where: { types: ['Creature'] } },       counterType: '+1/+1', amount: 1 },   ] }] }] }, (t) => { t.seats[0].battlefieldCards.find((c) => c.id === 'source').plusOneCounters = 2 }, 'yes'],
  ['graftChoice decline', { type: 'effectProgram', targetCardId: 'bear', program: [{ do: 'if', condition: { all: [   { objects: { source: true }, match: { counters: { type: '+1/+1', count: { gte: 1 } } } },   { objects: { card: { slot: 'targetCardId' } }, match: { types: ['Creature'] } }, ] }, then: [{ do: 'may', chooser: 'you',   prompt: 'You may move a +1/+1 counter from this creature onto the entering creature.',   yesLabel: 'Move a +1/+1 counter', noLabel: 'Decline',   then: [     { op: 'removeCounters', objects: { source: true }, counterType: '+1/+1', amount: 1 },     { op: 'addCounters', objects: { card: { slot: 'targetCardId' }, where: { types: ['Creature'] } },       counterType: '+1/+1', amount: 1 },   ] }] }] }, (t) => { t.seats[0].battlefieldCards.find((c) => c.id === 'source').plusOneCounters = 2 }, 'no'],
  ['graftChoice no counters', { type: 'effectProgram', targetCardId: 'bear', program: [{ do: 'if', condition: { all: [   { objects: { source: true }, match: { counters: { type: '+1/+1', count: { gte: 1 } } } },   { objects: { card: { slot: 'targetCardId' } }, match: { types: ['Creature'] } }, ] }, then: [{ do: 'may', chooser: 'you',   prompt: 'You may move a +1/+1 counter from this creature onto the entering creature.',   yesLabel: 'Move a +1/+1 counter', noLabel: 'Decline',   then: [     { op: 'removeCounters', objects: { source: true }, counterType: '+1/+1', amount: 1 },     { op: 'addCounters', objects: { card: { slot: 'targetCardId' }, where: { types: ['Creature'] } },       counterType: '+1/+1', amount: 1 },   ] }] }] }],
  ['annihilatorChoice 1', {"type":"effectProgram","program":[{"do":"if","condition":{"playerExists":{"seat":2}},"then":[{"do":"chooseObjects","chooser":{"seat":2},"from":{"controller":{"seat":2}},"min":1,"max":1,"bind":"annihilated","prompt":"Annihilator 1: choose 1 permanent to sacrifice."},{"op":"sacrifice","objects":{"binding":"annihilated"}}]}]}, null, { cardIds: ['elf'] }],
  ['annihilatorChoice all', {"type":"effectProgram","program":[{"do":"if","condition":{"playerExists":{"seat":2}},"then":[{"do":"chooseObjects","chooser":{"seat":2},"from":{"controller":{"seat":2}},"min":3,"max":3,"bind":"annihilated","prompt":"Annihilator 3: choose 3 permanents to sacrifice."},{"op":"sacrifice","objects":{"binding":"annihilated"}}]}]}],
  ['exploitChoice sacrifice', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","from":{"controller":"you","types":["Creature"],"another":true},"min":0,"max":1,"bind":"exploited","prompt":"Exploit: you may sacrifice another creature you control."},{"do":"if","condition":{"bound":"exploited"},"then":[{"op":"sacrifice","objects":{"binding":"exploited"}},{"op":"draw","players":{"seat":1},"amount":1}]}]}, null, { cardIds: ['bear'] }],
  ['exploitChoice decline', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","from":{"controller":"you","types":["Creature"],"another":true},"min":0,"max":1,"bind":"exploited","prompt":"Exploit: you may sacrifice another creature you control."},{"do":"if","condition":{"bound":"exploited"},"then":[{"op":"sacrifice","objects":{"binding":"exploited"}},{"op":"draw","players":{"seat":1},"amount":1}]}]}, null, { cardIds: [] }],
  ['populateChoice', {
    type: 'effectProgram',
    program: [
      {
        do: 'chooseObjects',
        chooser: 'you',
        from: { controller: 'you', token: true },
        min: 1,
        max: 1,
        bind: 'populated',
        prompt: 'Populate: choose a token you control to copy.',
      },
      {
        do: 'if',
        condition: { bound: 'populated' },
        then: [{ op: 'mark', mark: 'populated', objects: { binding: 'populated' } }],
      },
    ],
  }, (t) => { t.seats[0].battlefieldCards.push(card('tok1', 'Soldier', 'Token Creature — Soldier', { isToken: true }), card('tok2', 'Spirit', 'Token Creature — Spirit', { isToken: true })) }, { cardIds: ['tok2'] }],
  ['populateChoice no tokens', {
    type: 'effectProgram',
    program: [
      {
        do: 'chooseObjects',
        chooser: 'you',
        from: { controller: 'you', token: true },
        min: 1,
        max: 1,
        bind: 'populated',
        prompt: 'Populate: choose a token you control to copy.',
      },
      {
        do: 'if',
        condition: { bound: 'populated' },
        then: [{ op: 'mark', mark: 'populated', objects: { binding: 'populated' } }],
      },
    ],
  }],
  ['soulshiftChoice', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"soulshift","prompt":"Soulshift 2: choose a Spirit card with mana value 2 or less to return to your hand.","from":{"cards":{"player":"you","zones":[{"zone":"graveyard","where":{"subtype":"Spirit","manaValueAtMost":2}}]}}},{"op":"mark","mark":"returnedToHand","cardFrom":"soulshift"}]}, (t) => { t.seats[0].graveyardCards.push(card('sp1', 'Spirit One', 'Creature — Spirit', { cmc: 2 }), card('sp2', 'Spirit Two', 'Creature — Spirit', { cmc: 1 }), card('sp3', 'Big Spirit', 'Creature — Spirit', { cmc: 5 })) }, 'sp2'],
  ['soulshiftChoice none', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"soulshift","prompt":"Soulshift 2: choose a Spirit card with mana value 2 or less to return to your hand.","from":{"cards":{"player":"you","zones":[{"zone":"graveyard","where":{"subtype":"Spirit","manaValueAtMost":2}}]}}},{"op":"mark","mark":"returnedToHand","cardFrom":"soulshift"}]}],
  ['eventManaColorChoice', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":{"seat":1},"bind":"eventMana","prompt":"Choose one of the mana types produced by that land.","from":{"values":[{"value":"white","label":"White"},{"value":"blue","label":"Blue"}]}},{"do":"if","condition":{"chosen":"eventMana","value":"white"},"then":[{"op":"addMana","player":{"seat":1},"color":"white","amount":1}]},{"do":"if","condition":{"chosen":"eventMana","value":"blue"},"then":[{"op":"addMana","player":{"seat":1},"color":"blue","amount":1}]}]}, undefined, 'blue'],
  ['cumulativeUpkeepChoice pay mana', {"type":"effectProgram","program":[{"op":"mark","mark":"ageCounterAdded","objects":{"source":true}},{"do":"payCost","payer":"you","mana":{"generic":1},"times":{"counters":"age","of":{"lookup":"battlefield"}},"prompt":"Pay the Cumulative upkeep cost for each age counter, or sacrifice this permanent.","payLabel":"Pay","declineLabel":"Sacrifice it","then":[],"else":[{"op":"sacrifice","objects":{"source":true}}]}]}, (t) => { const perm = t.seats[0].battlefieldCards.find((c) => c.id === 'source'); perm.keywordCosts = { 'Cumulative upkeep': { generic: 1 } }; perm.ageCounters = 1; t.seats[0].manaCounters.colorless = 2 }, 'yes'],
  ['cumulativeUpkeepChoice sacrifice', {"type":"effectProgram","program":[{"op":"mark","mark":"ageCounterAdded","objects":{"source":true}},{"do":"payCost","payer":"you","mana":{"generic":1},"times":{"counters":"age","of":{"lookup":"battlefield"}},"prompt":"Pay the Cumulative upkeep cost for each age counter, or sacrifice this permanent.","payLabel":"Pay","declineLabel":"Sacrifice it","then":[],"else":[{"op":"sacrifice","objects":{"source":true}}]}]}, (t) => { const perm = t.seats[0].battlefieldCards.find((c) => c.id === 'source'); perm.keywordCosts = { 'Cumulative upkeep': { generic: 1 } }; perm.ageCounters = 1; t.seats[0].manaCounters.colorless = 2 }, 'no'],
  ['cumulativeUpkeepChoice pay life', {"type":"effectProgram","program":[{"op":"mark","mark":"ageCounterAdded","objects":{"source":true}},{"do":"if","condition":{"compare":{"lifeTotal":"you"},"is":"gte","to":{"times":[2,{"counters":"age","of":{"lookup":"battlefield"}}]}},"then":[{"do":"chooseOption","chooser":"you","bind":"upkeep","prompt":"Pay {n} life for Cumulative upkeep, or sacrifice this permanent.","number":{"times":[2,{"counters":"age","of":{"lookup":"battlefield"}}]},"from":{"values":[{"value":"pay","label":"Pay {n} life"},{"value":"sacrifice","label":"Sacrifice it"}]}}],"else":[{"do":"chooseOption","chooser":"you","bind":"upkeep","prompt":"Pay {n} life for Cumulative upkeep, or sacrifice this permanent.","number":{"times":[2,{"counters":"age","of":{"lookup":"battlefield"}}]},"from":{"values":[{"value":"sacrifice","label":"Sacrifice it"}]}}]},{"do":"if","condition":{"chosen":"upkeep","value":"pay"},"then":[{"op":"mark","mark":"lifePaid","player":"you","amount":{"times":[2,{"counters":"age","of":{"lookup":"battlefield"}}]}}],"else":[{"op":"sacrifice","objects":{"source":true}}]}]}, (t) => { t.seats[0].battlefieldCards.find((c) => c.id === 'source').keywordCosts = { 'Cumulative upkeep': { life: 2 } } }, 'yes'],
  ['cumulativeUpkeepChoice no cost', {"type":"effectProgram","program":[{"do":"fail","error":"Test Source needs a structured Cumulative upkeep cost."}]}],
  ['hauntChoice', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","from":{"controller":"you","types":["Creature"],"excludeCard":"ghost"},"min":1,"max":1,"bind":"haunted","prompt":"Haunt: choose a creature you control to haunt."},{"do":"if","condition":{"bound":"haunted"},"then":[{"op":"mark","mark":"haunting","card":"ghost","cardsFrom":"haunted"}]}]}, (t) => { t.seats[0].graveyardCards.push(card('ghost', 'Ghost', 'Creature — Spirit')) }, { cardIds: ['bear'] }],
  ['hauntChoice preset target', {"type":"effectProgram","program":[{"op":"mark","mark":"haunting","card":"ghost","data":{"selectedCardIds":["bear"]}}]}, (t) => { t.seats[0].graveyardCards.push(card('ghost', 'Ghost', 'Creature — Spirit')) }],
  ['scrabblingClawsChooseFromTargetGraveyard', {"type":"effectProgram","program":[{"do":"if","condition":{"playerExists":{"seat":2}},"then":[{"do":"chooseOption","chooser":{"seat":2},"bind":"exiledCard","prompt":"Choose a card in your graveyard to exile.","from":{"cards":{"player":{"seat":2},"zones":[{"zone":"graveyard"}]}}},{"op":"mark","mark":"exiledFromGraveyard","cardFrom":"exiledCard"}]}]}, (t) => { t.seats[1].graveyardCards = [card('g1', 'Old One', 'Sorcery', { ownerSeatId: 2 }), card('g2', 'Old Two', 'Instant', { ownerSeatId: 2 })] }, 'g2'],
  ['scrabblingClawsChooseFromTargetGraveyard empty', {"type":"effectProgram","program":[{"do":"if","condition":{"playerExists":{"seat":2}},"then":[{"do":"chooseOption","chooser":{"seat":2},"bind":"exiledCard","prompt":"Choose a card in your graveyard to exile.","from":{"cards":{"player":{"seat":2},"zones":[{"zone":"graveyard"}]}}},{"op":"mark","mark":"exiledFromGraveyard","cardFrom":"exiledCard"}]}]}],
  ['championChoice', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","bind":"championed","min":1,"max":1,"from":{"controller":"you","types":["Creature"],"creatureType":"Bear","excludeCard":"source"},"prompt":"Champion a Bear: choose another Bear you control to exile."},{"do":"if","condition":{"bound":"championed"},"then":[{"op":"move","objects":{"binding":"championed"},"to":"exile","creature":true},{"op":"mark","mark":"championExiled","card":"source","cardsFrom":"championed"}],"else":[{"op":"sacrifice","objects":{"card":"source"}}]}]}, (t) => { t.seats[0].battlefieldCards.push(card('bear2', 'Bear Two', 'Creature — Bear')) }, { cardIds: ['bear2'] }],
  ['championChoice none', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","bind":"championed","min":1,"max":1,"from":{"controller":"you","types":["Creature"],"creatureType":"Dragon","excludeCard":"source"},"prompt":"Champion a Dragon: choose another Dragon you control to exile."},{"do":"if","condition":{"bound":"championed"},"then":[{"op":"move","objects":{"binding":"championed"},"to":"exile","creature":true},{"op":"mark","mark":"championExiled","card":"source","cardsFrom":"championed"}],"else":[{"op":"sacrifice","objects":{"card":"source"}}]}]}],
  ['championChoice preset', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"bear"},"match":{"controller":"you","types":["Creature"],"creatureType":"Bear","excludeCard":"source"}},"then":[{"op":"move","objects":{"card":"bear"},"to":"exile","creature":true},{"op":"mark","mark":"championExiled","card":"source","data":{"selectedCardIds":["bear"]}}],"else":[{"op":"sacrifice","objects":{"card":"source"}}]}]}],
  ['hideawayChoice', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"hidden","prompt":"Hideaway 3: choose a card to exile face down.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":3}]}}},{"op":"mark","mark":"hiddenAway","amount":3,"cardFrom":"hidden"}]}, (t) => { t.seats[0].mainDeck = [card('d1', 'One', 'Sorcery'), card('d2', 'Two', 'Instant'), card('d3', 'Three', 'Sorcery'), card('d4', 'Four', 'Instant')] }, 'd3'],
  ['cipherChoice encode', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","from":{"controller":"you","types":["Creature"]},"min":0,"max":1,"bind":"encoded","prompt":"Cipher: you may encode this spell on a creature you control."},{"do":"if","condition":{"bound":"encoded"},"then":[{"op":"mark","mark":"cipherEncoded","objects":{"binding":"encoded"}}]}]}, null, { cardIds: ['bear'] }],
  ['cipherChoice decline', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","from":{"controller":"you","types":["Creature"]},"min":0,"max":1,"bind":"encoded","prompt":"Cipher: you may encode this spell on a creature you control."},{"do":"if","condition":{"bound":"encoded"},"then":[{"op":"mark","mark":"cipherEncoded","objects":{"binding":"encoded"}}]}]}, null, { cardIds: [] }],
  ['soulbondChoice pair', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"bear"},"match":{"types":["Creature"],"paired":false}},"then":[{"do":"chooseObjects","chooser":"you","from":{"controller":"you","types":["Creature"],"paired":false,"excludeCard":"bear"},"min":0,"max":1,"bind":"partner","prompt":"Soulbond: you may pair this creature with an unpaired creature you control."},{"do":"if","condition":{"bound":"partner"},"then":[{"op":"mark","mark":"soulbondPaired","objects":{"binding":"partner"},"card":"bear"}]}]}]}, null, { cardIds: ['golem'] }],
  ['soulbondChoice decline', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"bear"},"match":{"types":["Creature"],"paired":false}},"then":[{"do":"chooseObjects","chooser":"you","from":{"controller":"you","types":["Creature"],"paired":false,"excludeCard":"bear"},"min":0,"max":1,"bind":"partner","prompt":"Soulbond: you may pair this creature with an unpaired creature you control."},{"do":"if","condition":{"bound":"partner"},"then":[{"op":"mark","mark":"soulbondPaired","objects":{"binding":"partner"},"card":"bear"}]}]}]}, null, { cardIds: [] }],
  ['soulbondChoice already paired', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"bear"},"match":{"types":["Creature"],"paired":false}},"then":[{"do":"chooseObjects","chooser":"you","from":{"controller":"you","types":["Creature"],"paired":false,"excludeCard":"bear"},"min":0,"max":1,"bind":"partner","prompt":"Soulbond: you may pair this creature with an unpaired creature you control."},{"do":"if","condition":{"bound":"partner"},"then":[{"op":"mark","mark":"soulbondPaired","objects":{"binding":"partner"},"card":"bear"}]}]}]}, (t) => { t.seats[0].battlefieldCards.find((c) => c.id === 'bear').pairedCardId = 'golem' }],
  ['rainbowValeControlChoice', {"type":"effectProgram","program":[{"do":"choosePlayer","chooser":"you","from":{"set":"opponents","seatedOnly":true},"bind":"recipient","prompt":"Choose an opponent to gain control of Rainbow Vale."},{"do":"if","condition":{"bound":"recipient"},"then":[{"op":"mark","mark":"landControlGiven","player":{"binding":"recipient"},"card":"forest"}]}]}, undefined, { seatId: 3 }],
  ['exileOneCardFromTargetPlayersGraveyard', {"type":"effectProgram","program":[{"do":"if","condition":{"playerExists":{"seat":2}},"then":[{"do":"chooseOption","chooser":{"seat":2},"bind":"exiledCard","prompt":"Choose a card in your graveyard to exile.","from":{"cards":{"player":{"seat":2},"zones":[{"zone":"graveyard","where":{"token":false}}]}}},{"op":"mark","mark":"exiledFromGraveyard","cardFrom":"exiledCard"}]}]}, (t) => { t.stack.kind = 'activatedAbility'; t.seats[1].graveyardCards = [card('g1', 'Old One', 'Sorcery', { ownerSeatId: 2 }), card('g2', 'Old Two', 'Instant', { ownerSeatId: 2 })] }, 'g1'],
  ['targetOwnerChoosesLibraryPosition bottom', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"elf"},"match":{"anyTypes":["Artifact","Battle","Creature","Enchantment","Planeswalker"],"not":{"types":["Land"]}}},"then":[{"do":"chooseOption","chooser":{"ownerOf":{"card":"elf"}},"bind":"libraryPosition","prompt":"Choose whether the target permanent goes on top or bottom of your library.","from":{"values":[{"value":"top","label":"Top"},{"value":"bottom","label":"Bottom"}]}},{"do":"if","condition":{"chosen":"libraryPosition","value":"top"},"then":[{"op":"move","objects":{"card":"elf","where":{"anyTypes":["Artifact","Battle","Creature","Enchantment","Planeswalker"],"not":{"types":["Land"]}}},"to":"library","libraryPosition":"top"}],"else":[{"op":"move","objects":{"card":"elf","where":{"anyTypes":["Artifact","Battle","Creature","Enchantment","Planeswalker"],"not":{"types":["Land"]}}},"to":"library","libraryPosition":"bottom"}]}]}]}, undefined, 'bottom'],
  ['targetOwnerChoosesLibraryPosition land', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"opp-forest"},"match":{"anyTypes":["Artifact","Battle","Creature","Enchantment","Planeswalker"],"not":{"types":["Land"]}}},"then":[{"do":"chooseOption","chooser":{"ownerOf":{"card":"opp-forest"}},"bind":"libraryPosition","prompt":"Choose whether the target permanent goes on top or bottom of your library.","from":{"values":[{"value":"top","label":"Top"},{"value":"bottom","label":"Bottom"}]}},{"do":"if","condition":{"chosen":"libraryPosition","value":"top"},"then":[{"op":"move","objects":{"card":"opp-forest","where":{"anyTypes":["Artifact","Battle","Creature","Enchantment","Planeswalker"],"not":{"types":["Land"]}}},"to":"library","libraryPosition":"top"}],"else":[{"op":"move","objects":{"card":"opp-forest","where":{"anyTypes":["Artifact","Battle","Creature","Enchantment","Planeswalker"],"not":{"types":["Land"]}}},"to":"library","libraryPosition":"bottom"}]}]}]}],
  ['divinersLockboxChoice match', {
    type: 'effectProgram',
    program: [
      {
        do: 'chooseName',
        chooser: 'you',
        nameKind: 'cardName',
        bind: 'lockboxName',
        prompt: 'Diviner\'s Lockbox: choose a card name.',
      },
      {
        do: 'if',
        condition: { libraryTopNamed: { player: 'you', nameFrom: 'lockboxName' } },
        then: [{ op: 'sacrifice', objects: { source: true } }, { op: 'draw', players: 'you', amount: 3 }],
      },
    ],
  }, activated, 'Deck Card 5'],
  ['divinersLockboxChoice miss', {
    type: 'effectProgram',
    program: [
      {
        do: 'chooseName',
        chooser: 'you',
        nameKind: 'cardName',
        bind: 'lockboxName',
        prompt: 'Diviner\'s Lockbox: choose a card name.',
      },
      {
        do: 'if',
        condition: { libraryTopNamed: { player: 'you', nameFrom: 'lockboxName' } },
        then: [{ op: 'sacrifice', objects: { source: true } }, { op: 'draw', players: 'you', amount: 3 }],
      },
    ],
  }, activated, 'Nothing Here'],
  ['cyclopeanTombMireCleanupChoice', { type: 'effectProgram', program: [{ do: 'chooseObjects', chooser: 'you', prompt: 'Choose a land to remove all mire counters from.', from: { cardIds: ['forest','forest2'], types: ['Land'], counters: { type: 'mire', count: { gte: 1 } } }, min: 1, max: 1, bind: 'mireLand' }, { op: 'mark', mark: 'mireCountersRemoved', objects: { binding: 'mireLand' } }] }, (t) => { for (const id of ['forest', 'forest2']) t.seats[0].battlefieldCards.find((c) => c.id === id).counters = { mire: 1 } }, { cardIds: ['forest2'] }],
  ['cyclopeanTombMireCleanupChoice none', { type: 'effectProgram', program: [{ do: 'chooseObjects', chooser: 'you', prompt: 'Choose a land to remove all mire counters from.', from: { cardIds: ['forest'], types: ['Land'], counters: { type: 'mire', count: { gte: 1 } } }, min: 1, max: 1, bind: 'mireLand' }, { op: 'mark', mark: 'mireCountersRemoved', objects: { binding: 'mireLand' } }] }],
  ['moveCounterChoice', {"type":"effectProgram","targetCardId":"bear","secondTargetCardId":"golem","program":[{"do":"chooseOption","chooser":"you","bind":"movedCounter","prompt":"Choose which counter to move.","from":{"counterTypesOn":{"card":{"slot":"targetCardId"}}}},{"do":"if","condition":{"all":[{"bound":"movedCounter"},{"objects":{"card":{"slot":"secondTargetCardId"}},"match":{"excludeCard":{"slot":"targetCardId"}}}]},"then":[{"op":"removeCounters","objects":{"card":{"slot":"targetCardId"}},"counterTypeFrom":"movedCounter","amount":1},{"op":"addCounters","objects":{"card":{"slot":"secondTargetCardId"}},"counterTypeFrom":"movedCounter","amount":1}]}]}, (t) => { const bear = t.seats[0].battlefieldCards.find((c) => c.id === 'bear'); bear.plusOneCounters = 2; bear.chargeCounters = 1 }, '+1/+1'],
  ['moveCounterChoice decline', {"type":"effectProgram","targetCardId":"bear","secondTargetCardId":"golem","program":[{"do":"chooseOption","chooser":"you","bind":"movedCounter","prompt":"Choose which counter to move.","from":{"counterTypesOn":{"card":{"slot":"targetCardId"}},"decline":"Decline"}},{"do":"if","condition":{"all":[{"bound":"movedCounter"},{"objects":{"card":{"slot":"secondTargetCardId"}},"match":{"excludeCard":{"slot":"targetCardId"}}}]},"then":[{"op":"removeCounters","objects":{"card":{"slot":"targetCardId"}},"counterTypeFrom":"movedCounter","amount":1},{"op":"addCounters","objects":{"card":{"slot":"secondTargetCardId"}},"counterTypeFrom":"movedCounter","amount":1}]}]}, (t) => { const bear = t.seats[0].battlefieldCards.find((c) => c.id === 'bear'); bear.plusOneCounters = 2; bear.chargeCounters = 1 }, 'decline'],
  ['mayReturnPermanentSharingType', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"bear"},"match":{"controller":"you"}},"then":[{"do":"chooseOption","chooser":"you","bind":"curioReturn","prompt":"You may return another permanent you control that shares a type with it to its owner’s hand.","from":{"cards":{"player":"you","zones":[{"zone":"battlefield","where":{"sharesCardTypeWith":"bear"}}],"decline":"Decline"}}},{"do":"if","condition":{"bound":"curioReturn"},"then":[{"op":"move","objects":{"binding":"curioReturn"},"to":"hand"}]}]}]}, undefined, 'golem'],
  ['mayReturnPermanentSharingType decline', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"bear"},"match":{"controller":"you"}},"then":[{"do":"chooseOption","chooser":"you","bind":"curioReturn","prompt":"You may return another permanent you control that shares a type with it to its owner’s hand.","from":{"cards":{"player":"you","zones":[{"zone":"battlefield","where":{"sharesCardTypeWith":"bear"}}],"decline":"Decline"}}},{"do":"if","condition":{"bound":"curioReturn"},"then":[{"op":"move","objects":{"binding":"curioReturn"},"to":"hand"}]}]}]}, undefined, 'decline'],
  ['empowerJace create', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The ability controller cannot empower a Jace token right now."},{"do":"if","condition":{"exists":{"controller":"you","token":true,"types":["Planeswalker"],"subtype":"Jace"}},"then":[{"do":"chooseObjects","chooser":"you","from":{"controller":"you","token":true,"types":["Planeswalker"],"subtype":"Jace"},"min":1,"max":1,"bind":"jace","prompt":"Choose a Jace token to put 2 loyalty on."},{"op":"mark","mark":"jaceLoyalty","objects":{"binding":"jace"},"amount":2}],"else":[{"op":"createTokens","amount":1,"token":{"name":"Jace","typeLine":"Token Planeswalker — Jace","loyalty":"0","colors":["U"],"keywords":[],"oracleText":"−1: Surveil 1.\n−3: Draw a card."}},{"op":"mark","mark":"jaceLoyalty","objects":{"all":{"controller":"you","token":true,"types":["Planeswalker"],"subtype":"Jace"}},"amount":2,"value":"set"}]}]}, activated],
  ['empowerJace one token', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The ability controller cannot empower a Jace token right now."},{"do":"if","condition":{"exists":{"controller":"you","token":true,"types":["Planeswalker"],"subtype":"Jace"}},"then":[{"do":"chooseObjects","chooser":"you","from":{"controller":"you","token":true,"types":["Planeswalker"],"subtype":"Jace"},"min":1,"max":1,"bind":"jace","prompt":"Choose a Jace token to put 2 loyalty on."},{"op":"mark","mark":"jaceLoyalty","objects":{"binding":"jace"},"amount":2}],"else":[{"op":"createTokens","amount":1,"token":{"name":"Jace","typeLine":"Token Planeswalker — Jace","loyalty":"0","colors":["U"],"keywords":[],"oracleText":"−1: Surveil 1.\n−3: Draw a card."}},{"op":"mark","mark":"jaceLoyalty","objects":{"all":{"controller":"you","token":true,"types":["Planeswalker"],"subtype":"Jace"}},"amount":2,"value":"set"}]}]}, (t) => { t.seats[0].battlefieldCards.push(card('jace1', 'Jace', 'Token Planeswalker — Jace', { isToken: true, loyalty: '0', numberCounter: 1 })) }],
  ['empowerJace choose', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The ability controller cannot empower a Jace token right now."},{"do":"if","condition":{"exists":{"controller":"you","token":true,"types":["Planeswalker"],"subtype":"Jace"}},"then":[{"do":"chooseObjects","chooser":"you","from":{"controller":"you","token":true,"types":["Planeswalker"],"subtype":"Jace"},"min":1,"max":1,"bind":"jace","prompt":"Choose a Jace token to put 2 loyalty on."},{"op":"mark","mark":"jaceLoyalty","objects":{"binding":"jace"},"amount":2}],"else":[{"op":"createTokens","amount":1,"token":{"name":"Jace","typeLine":"Token Planeswalker — Jace","loyalty":"0","colors":["U"],"keywords":[],"oracleText":"−1: Surveil 1.\n−3: Draw a card."}},{"op":"mark","mark":"jaceLoyalty","objects":{"all":{"controller":"you","token":true,"types":["Planeswalker"],"subtype":"Jace"}},"amount":2,"value":"set"}]}]}, (t) => { t.stack.kind = 'activatedAbility'; t.seats[0].battlefieldCards.push(card('jace1', 'Jace', 'Token Planeswalker — Jace', { isToken: true, loyalty: '0', numberCounter: 1 }), card('jace2', 'Jace', 'Token Planeswalker — Jace', { isToken: true, loyalty: '0', numberCounter: 4 })) }, { cardIds: ['jace2'] }],
  ['temptTheRing', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The player tempted by the Ring is no longer in the game."},{"op":"mark","mark":"ringTempted","player":"you"},{"do":"chooseObjects","chooser":"you","from":{"controller":"you","types":["Creature"]},"min":1,"max":1,"bind":"ringBearer","prompt":"Choose your Ring-bearer."},{"do":"if","condition":{"bound":"ringBearer"},"then":[{"op":"mark","mark":"ringBearerChosen","player":"you","cardsFrom":"ringBearer"}]}]}, null, { cardIds: ['golem'] }],
  ['temptTheRing no creatures', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The player tempted by the Ring is no longer in the game."},{"op":"mark","mark":"ringTempted","player":"you"},{"do":"chooseObjects","chooser":"you","from":{"controller":"you","types":["Creature"]},"min":1,"max":1,"bind":"ringBearer","prompt":"Choose your Ring-bearer."},{"do":"if","condition":{"bound":"ringBearer"},"then":[{"op":"mark","mark":"ringBearerChosen","player":"you","cardsFrom":"ringBearer"}]}]}, (t) => { t.seats[0].battlefieldCards = t.seats[0].battlefieldCards.filter((c) => !/Creature/.test(c.type_line)) }],
  ['chooseCreaturesToSave', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","from":{"types":["Creature"]},"min":0,"max":2,"bind":"saved","prompt":"Choose up to two creatures to save."},{"op":"destroy","objects":{"all":{"types":["Creature"],"notBound":"saved"}},"creaturesOnly":true}]}, activated, { cardIds: ['bear', 'elf'] }],
  ['gainControlCreatureChoice', {"type":"effectProgram","program":[{"do":"if","condition":{"all":[{"playerExists":{"seat":2}},{"playerExists":"you"}]},"then":[{"do":"chooseObjects","chooser":"you","from":{"controller":{"seat":2},"types":["Creature"]},"min":1,"max":1,"bind":"stolen","prompt":"Choose a creature that player controls to gain control of."},{"do":"if","condition":{"objects":{"binding":"stolen"},"match":{}},"then":[{"op":"gainControlUntilEndOfTurn","objects":{"binding":"stolen"}},{"op":"tap","objects":{"binding":"stolen"}},{"op":"mark","mark":"joinedAttack","objects":{"binding":"stolen"},"player":{"seat":2}}]}]}]}, (t) => { t.seats[1].battlefieldCards.push(card('opp-bear', 'Opposing Bear', 'Creature — Bear', { ownerSeatId: 2 })) }, { cardIds: ['opp-bear'] }],
  ['gainControlCreatureChoice preset', {"type":"effectProgram","program":[{"do":"if","condition":{"all":[{"playerExists":{"seat":2}},{"playerExists":"you"}]},"then":[{"do":"if","condition":{"objects":{"card":"elf","where":{"controller":{"seat":2},"types":["Creature"]}},"match":{}},"then":[{"op":"gainControlUntilEndOfTurn","objects":{"card":"elf","where":{"controller":{"seat":2},"types":["Creature"]}}},{"op":"tap","objects":{"card":"elf"}},{"op":"mark","mark":"joinedAttack","objects":{"card":"elf"},"player":{"seat":2}}]}]}]}],
  ['untapUpToTwoLands', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","from":{"types":["Land"],"targetable":true},"min":0,"max":2,"bind":"untapped","prompt":"Choose up to two lands to untap."},{"op":"untap","objects":{"binding":"untapped"}}]}, (t) => { t.stack.kind = 'activatedAbility'; for (const c of t.seats[0].battlefieldCards) if (/Land/.test(c.type_line)) c.rotation = 90; const opp = t.seats[1].battlefieldCards.find((c) => c.id === 'opp-forest'); opp.rotation = 90; opp.keywords = ['Hexproof'] }, { cardIds: ['forest', 'plains'] }],
  ['fertileThicket yes', {"type":"effectProgram","program":[{"do":"may","chooser":"you","prompt":"You may look at the top 3 cards of your library.","yesLabel":"Look at the top 3 cards","noLabel":"Decline","then":[{"op":"inspectLibrary","player":"you","mode":"fertileThicket","count":3}]}]}, null, 'yes'],
  ['fertileThicket no', {"type":"effectProgram","program":[{"do":"may","chooser":"you","prompt":"You may look at the top 3 cards of your library.","yesLabel":"Look at the top 3 cards","noLabel":"Decline","then":[{"op":"inspectLibrary","player":"you","mode":"fertileThicket","count":3}]}]}, null, 'no'],
  ['fertileThicket planar atlas', {"type":"effectProgram","program":[{"do":"may","chooser":"you","prompt":"You may look at the top 4 cards of your library.","yesLabel":"Look at the top 4 cards","noLabel":"Decline","then":[{"op":"inspectLibrary","player":"you","mode":"planarAtlas","count":4}]}]}, null, 'yes'],
  ['biblioplexChoice hand', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top card of the library.","bind":"top","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1}]}}},{"do":"if","condition":{"bound":"top"},"then":[{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"anyTypes":["Instant","Sorcery"]}}},"then":[{"do":"chooseOption","chooser":"you","bind":"biblioplex","prompt":"Choose what to do with the top card of your library.","from":{"values":[{"value":"hand","label":"Put it into your hand"},{"value":"graveyard","label":"Put it into your graveyard"},{"value":"leave","label":"Leave it on top"}]}}],"else":[{"do":"chooseOption","chooser":"you","bind":"biblioplex","prompt":"Choose what to do with the top card of your library.","from":{"values":[{"value":"graveyard","label":"Put it into your graveyard"},{"value":"leave","label":"Leave it on top"}]}}]},{"do":"if","condition":{"chosen":"biblioplex","value":"hand"},"then":[{"op":"mark","mark":"libraryTopMoved","player":"you","cardFrom":"top","value":"hand"}]},{"do":"if","condition":{"chosen":"biblioplex","value":"graveyard"},"then":[{"op":"mark","mark":"libraryTopMoved","player":"you","cardFrom":"top","value":"graveyard"}]}]}]}, activated, 'hand'],
  ['biblioplexChoice graveyard', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top card of the library.","bind":"top","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1}]}}},{"do":"if","condition":{"bound":"top"},"then":[{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"anyTypes":["Instant","Sorcery"]}}},"then":[{"do":"chooseOption","chooser":"you","bind":"biblioplex","prompt":"Choose what to do with the top card of your library.","from":{"values":[{"value":"hand","label":"Put it into your hand"},{"value":"graveyard","label":"Put it into your graveyard"},{"value":"leave","label":"Leave it on top"}]}}],"else":[{"do":"chooseOption","chooser":"you","bind":"biblioplex","prompt":"Choose what to do with the top card of your library.","from":{"values":[{"value":"graveyard","label":"Put it into your graveyard"},{"value":"leave","label":"Leave it on top"}]}}]},{"do":"if","condition":{"chosen":"biblioplex","value":"hand"},"then":[{"op":"mark","mark":"libraryTopMoved","player":"you","cardFrom":"top","value":"hand"}]},{"do":"if","condition":{"chosen":"biblioplex","value":"graveyard"},"then":[{"op":"mark","mark":"libraryTopMoved","player":"you","cardFrom":"top","value":"graveyard"}]}]}]}, activated, 'graveyard'],
  ['biblioplexChoice leave', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top card of the library.","bind":"top","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1}]}}},{"do":"if","condition":{"bound":"top"},"then":[{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"anyTypes":["Instant","Sorcery"]}}},"then":[{"do":"chooseOption","chooser":"you","bind":"biblioplex","prompt":"Choose what to do with the top card of your library.","from":{"values":[{"value":"hand","label":"Put it into your hand"},{"value":"graveyard","label":"Put it into your graveyard"},{"value":"leave","label":"Leave it on top"}]}}],"else":[{"do":"chooseOption","chooser":"you","bind":"biblioplex","prompt":"Choose what to do with the top card of your library.","from":{"values":[{"value":"graveyard","label":"Put it into your graveyard"},{"value":"leave","label":"Leave it on top"}]}}]},{"do":"if","condition":{"chosen":"biblioplex","value":"hand"},"then":[{"op":"mark","mark":"libraryTopMoved","player":"you","cardFrom":"top","value":"hand"}]},{"do":"if","condition":{"chosen":"biblioplex","value":"graveyard"},"then":[{"op":"mark","mark":"libraryTopMoved","player":"you","cardFrom":"top","value":"graveyard"}]}]}]}, activated, 'leave'],
  ['topCardPermanentToBattlefieldElseHand battlefield', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The controller library for this Vehicle trigger is unavailable."},{"do":"if","condition":{"compare":{"librarySize":"you"},"is":"gte","to":1},"then":[{"do":"chooseObjects","chooser":"you","prompt":"The top card of your library.","min":0,"max":1,"all":true,"bind":"topCard","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1}]}}},{"do":"if","condition":{"compare":{"boundCards":"topCard","where":{"anyTypes":["Artifact","Battle","Creature","Enchantment","Land","Planeswalker"]}},"is":"gte","to":1},"then":[{"do":"chooseOption","chooser":"you","bind":"topCardZone","prompt":"Put the top card onto the battlefield or into your hand?","from":{"values":[{"value":"battlefield","label":"Put it onto the battlefield"},{"value":"hand","label":"Put it into your hand"}]}},{"do":"if","condition":{"chosen":"topCardZone","value":"battlefield"},"then":[{"op":"mark","mark":"libraryTopMoved","player":"you","cardFrom":"topCard","value":"battlefield"}],"else":[{"op":"mark","mark":"libraryTopMoved","player":"you","cardFrom":"topCard","value":"hand"}]}],"else":[{"op":"mark","mark":"libraryTopMoved","player":"you","cardFrom":"topCard","value":"hand"}]}]}]}, (t) => { t.stack.kind = 'activatedAbility'; t.seats[0].mainDeck.push(card('top-art', 'Top Artifact', 'Artifact')) }, 'battlefield'],
  ['topCardPermanentToBattlefieldElseHand hand', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The controller library for this Vehicle trigger is unavailable."},{"do":"if","condition":{"compare":{"librarySize":"you"},"is":"gte","to":1},"then":[{"do":"chooseObjects","chooser":"you","prompt":"The top card of your library.","min":0,"max":1,"all":true,"bind":"topCard","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1}]}}},{"do":"if","condition":{"compare":{"boundCards":"topCard","where":{"anyTypes":["Artifact","Battle","Creature","Enchantment","Land","Planeswalker"]}},"is":"gte","to":1},"then":[{"do":"chooseOption","chooser":"you","bind":"topCardZone","prompt":"Put the top card onto the battlefield or into your hand?","from":{"values":[{"value":"battlefield","label":"Put it onto the battlefield"},{"value":"hand","label":"Put it into your hand"}]}},{"do":"if","condition":{"chosen":"topCardZone","value":"battlefield"},"then":[{"op":"mark","mark":"libraryTopMoved","player":"you","cardFrom":"topCard","value":"battlefield"}],"else":[{"op":"mark","mark":"libraryTopMoved","player":"you","cardFrom":"topCard","value":"hand"}]}],"else":[{"op":"mark","mark":"libraryTopMoved","player":"you","cardFrom":"topCard","value":"hand"}]}]}]}, (t) => { t.stack.kind = 'activatedAbility'; t.seats[0].mainDeck.push(card('top-art', 'Top Artifact', 'Artifact')) }, 'hand'],
  ['topCardPermanentToBattlefieldElseHand nonpermanent', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The controller library for this Vehicle trigger is unavailable."},{"do":"if","condition":{"compare":{"librarySize":"you"},"is":"gte","to":1},"then":[{"do":"chooseObjects","chooser":"you","prompt":"The top card of your library.","min":0,"max":1,"all":true,"bind":"topCard","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1}]}}},{"do":"if","condition":{"compare":{"boundCards":"topCard","where":{"anyTypes":["Artifact","Battle","Creature","Enchantment","Land","Planeswalker"]}},"is":"gte","to":1},"then":[{"do":"chooseOption","chooser":"you","bind":"topCardZone","prompt":"Put the top card onto the battlefield or into your hand?","from":{"values":[{"value":"battlefield","label":"Put it onto the battlefield"},{"value":"hand","label":"Put it into your hand"}]}},{"do":"if","condition":{"chosen":"topCardZone","value":"battlefield"},"then":[{"op":"mark","mark":"libraryTopMoved","player":"you","cardFrom":"topCard","value":"battlefield"}],"else":[{"op":"mark","mark":"libraryTopMoved","player":"you","cardFrom":"topCard","value":"hand"}]}],"else":[{"op":"mark","mark":"libraryTopMoved","player":"you","cardFrom":"topCard","value":"hand"}]}]}]}, activated],
  ['doubleManaPool', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The player with the Doubling Cube ability is no longer in the game."},{"op":"mark","mark":"manaPoolDoubled","player":"you"}]}, (t) => { Object.assign(t.seats[0].manaCounters, { blue: 2, colorless: 3 }); t.seats[0].snowManaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 } }],
  ['moveAllCountersFromSource', {"type":"effectProgram","program":[{"op":"moveCounters","from":{"source":true},"to":{"card":"bear","where":{"types":["Creature"]}}}]}, (t) => { const src = t.seats[0].battlefieldCards.find((c) => c.id === 'source'); src.plusOneCounters = 2; src.chargeCounters = 1 }],
  ['addPowerDifferenceCounters', {"type":"effectProgram","program":[{"do":"if","condition":{"all":[{"objects":{"card":"bear"},"match":{"types":["Creature"]}},{"objects":{"card":"elf"},"match":{"types":["Creature"]}},{"compare":{"minus":[{"powerOf":{"card":"elf"}},{"powerOf":{"card":"bear"}}]},"is":"gt","to":0}]},"then":[{"op":"addCounters","objects":{"card":"bear"},"counterType":"+1/+1","amount":{"atLeast":0,"of":{"minus":[{"powerOf":{"card":"elf"}},{"powerOf":{"card":"bear"}}]}}}]}]}, (t) => { t.seats[1].battlefieldCards.find((c) => c.id === 'elf').power = '5'; Object.assign(t.seats[0].battlefieldCards.find((c) => c.id === 'bear'), { power: '2', toughness: '2' }) }],
  ['shuffleHandAndGraveyardDrawSeven', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":1}},"error":"The player cannot shuffle their hand and graveyard into their library."},{"op":"mark","mark":"handAndGraveyardIntoLibrary","player":{"seat":1}},{"op":"shuffle","players":{"seat":1}},{"op":"draw","players":{"seat":1},"amount":{"if":{"compare":{"librarySize":{"seat":1}},"is":"lt","to":7},"then":{"librarySize":{"seat":1}},"else":7}}]}, (t) => { t.seats[0].graveyardCards.push(card('gy1', 'Old', 'Sorcery')) }],
  ['memoryJar', {
    type: 'effectProgram',
    program: [
      {
        do: 'forEach',
        players: 'all',
        bind: 'jarPlayer',
        body: [
          { op: 'mark', mark: 'memoryJarExiled', player: { binding: 'jarPlayer' } },
          { op: 'draw', players: { binding: 'jarPlayer' }, amount: 7 },
        ],
      },
    ],
  }],
  ['exileHandFaceDownLinkedToSource', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The controller of Bottled Cloister is no longer in the game."},{"op":"mark","mark":"handExiledFaceDownWithSource","player":"you"}]}],
  ['lookAtRandomCardInHand', { type: 'effectProgram', program: [{ op: 'mark', mark: 'randomHandCardLooked', player: { seat: 2 } }] }, (t) => { t.seats[1].handCards = t.seats[1].handCards.slice(0, 1) }],
  ['exileTargetGraveyardCards pit', {"type":"effectProgram","program":[{"op":"mark","mark":"targetedGraveyardCardsExiled","player":"you"}]}, (t) => { t.seats[1].graveyardCards = [card('g1', 'Old One', 'Sorcery', { ownerSeatId: 2 }), card('g2', 'Old Two', 'Instant', { ownerSeatId: 2 })]; t.stack.targets = [{ cardId: 'g1', zone: 'graveyard' }, { cardId: 'g2', zone: 'graveyard' }] }],
  ['exileTargetGraveyardCards hearse', {"type":"effectProgram","program":[{"op":"mark","mark":"targetedGraveyardCardsExiled","player":"you","value":"linked"}]}, (t) => { t.seats[1].graveyardCards = [card('g1', 'Old One', 'Sorcery', { ownerSeatId: 2 }), card('g2', 'Old Two', 'Instant', { ownerSeatId: 2 })]; t.stack.targets = [{ cardId: 'g1', zone: 'graveyard' }, { cardId: 'g2', zone: 'graveyard' }] }],
  ['shuffleTargetGraveyardIntoLibraryThenDraw', {"type":"effectProgram","program":[{"do":"require","condition":{"all":[{"playerExists":{"seat":2}},{"playerExists":"you"}]},"error":"The targeted player or Cranial Archive controller is unavailable."},{"op":"mark","mark":"graveyardShuffledIntoLibrary","player":{"seat":2}},{"op":"draw","players":"you","amount":1}]}, (t) => { t.seats[1].graveyardCards = [card('g1', 'Old One', 'Sorcery', { ownerSeatId: 2 })] }],
  ['exileTargetGraveyardCardAndCounterCreature', {"type":"effectProgram","program":[{"op":"mark","mark":"exiledWithSource","card":"g1"}]}, (t) => { t.seats[1].graveyardCards = [card('g1', 'Old Bear', 'Creature — Bear', { ownerSeatId: 2 })] }],
  ['returnLinkedCreatureWithFinality', {"type":"effectProgram","program":[{"op":"mark","mark":"linkedCreatureReturnedWithFinality","card":"x1"}]}, (t) => { t.seats[1].exileCards = [card('x1', 'Exiled Bear', 'Creature — Bear', { ownerSeatId: 2, exiledWithCardId: 'source' }), card('x2', 'Exiled Elf', 'Creature — Elf', { ownerSeatId: 2, exiledWithCardId: 'source' }), card('x3', 'Exiled Rock', 'Artifact', { ownerSeatId: 2, exiledWithCardId: 'source' })] }],
  ['colfenorsUrnReturnLinkedCards', {"type":"effectProgram","program":[{"do":"if","condition":{"all":[{"objects":{"source":true},"match":{}},{"compare":{"linkedExileCount":true},"is":"gte","to":3}]},"then":[{"op":"sacrifice","objects":{"source":true}},{"op":"mark","mark":"linkedExileReturnedToBattlefield"}]}]}, (t) => { t.seats[1].exileCards = [card('x1', 'Exiled Bear', 'Creature — Bear', { ownerSeatId: 2, exiledWithCardId: 'source' }), card('x2', 'Exiled Elf', 'Creature — Elf', { ownerSeatId: 2, exiledWithCardId: 'source' }), card('x3', 'Exiled Rock', 'Artifact', { ownerSeatId: 2, exiledWithCardId: 'source' })] }],
  ['optionalCounterRemovalAndGainLife yes', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"source"},"match":{"counters":{"type":"charge","count":{"gte":1}}}},"then":[{"do":"may","chooser":"you","prompt":"You may remove a charge counter to gain 1 life.","yesLabel":"Remove the counter","noLabel":"Decline","then":[{"op":"removeCounters","objects":{"card":"source"},"counterType":"charge","amount":1,"reportRemaining":true},{"op":"gainLife","players":"you","amount":1}]}]}]}, (t) => { t.seats[0].battlefieldCards.find((c) => c.id === 'source').chargeCounters = 2 }, 'yes'],
  ['optionalCounterRemovalAndGainLife no', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"source"},"match":{"counters":{"type":"charge","count":{"gte":1}}}},"then":[{"do":"may","chooser":"you","prompt":"You may remove a charge counter to gain 1 life.","yesLabel":"Remove the counter","noLabel":"Decline","then":[{"op":"removeCounters","objects":{"card":"source"},"counterType":"charge","amount":1,"reportRemaining":true},{"op":"gainLife","players":"you","amount":1}]}]}]}, (t) => { t.seats[0].battlefieldCards.find((c) => c.id === 'source').chargeCounters = 2 }, 'no'],
  ['exileCreaturesWithPowerAtLeastUntilSourceLeaves', {
    type: 'effectProgram',
    program: [{ op: 'mark', mark: 'powerfulCreaturesExiledWithSource', player: 'you', amount: 5 }],
  }, (t) => { t.seats[1].battlefieldCards.find((c) => c.id === 'elf').power = '6'; t.seats[0].battlefieldCards.find((c) => c.id === 'bear').power = '5' }],
  ['returnBattlefieldCardsPutIntoGraveyardThisTurnTapped', {
    type: 'effectProgram',
    program: [{ op: 'mark', mark: 'graveyardArrivalsReturnedTapped', player: 'you' }],
  }, (t) => { t.seats[0].graveyardCards.push(card('dead-bear', 'Dead Bear', 'Creature — Bear')); t.turnState.cardsPutIntoGraveyardFromBattlefieldThisTurn = ['dead-bear'] }],
  ['provokeChoice', {"type":"effectProgram","attackerCardId":"bear","defendingSeatId":2,"targetCardId":"elf","targets":[{"cardId":"targetCard","requireCreature":true,"requireControllerSeatId":"defendingSeatId"}],"program":[{"do":"if","condition":{"all":[{"objects":{"card":{"slot":"targetCardId"}},"match":{"controller":{"seat":{"slot":"defendingSeatId"}}}},{"objects":{"card":{"slot":"attackerCardId"}},"match":{"attacking":true}}]},"then":[{"op":"mark","mark":"provoked","objects":{"card":{"slot":"targetCardId"}},"data":{"attacker":{"slot":"attackerCardId"},"defendingSeatId":{"slot":"defendingSeatId"}}}]}]}, (t) => { t.turnState.attackers = [{ cardId: 'bear', defenderSeatId: 2 }] }],
  ['provokeChoice no attack', {"type":"effectProgram","attackerCardId":"bear","defendingSeatId":2,"targetCardId":"elf","targets":[{"cardId":"targetCard","requireCreature":true,"requireControllerSeatId":"defendingSeatId"}],"program":[{"do":"if","condition":{"all":[{"objects":{"card":{"slot":"targetCardId"}},"match":{"controller":{"seat":{"slot":"defendingSeatId"}}}},{"objects":{"card":{"slot":"attackerCardId"}},"match":{"attacking":true}}]},"then":[{"op":"mark","mark":"provoked","objects":{"card":{"slot":"targetCardId"}},"data":{"attacker":{"slot":"attackerCardId"},"defendingSeatId":{"slot":"defendingSeatId"}}}]}]}],
  ['larvalScoutlanderEntryChoice decline', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"scoutland","prompt":"You may sacrifice a land or Lander.","from":{"cards":{"player":"you","zones":[{"zone":"battlefield","where":{"another":true,"anyOf":[{"types":["Land"]},{"typeLineHas":"Lander"}]}}],"decline":"Do not sacrifice"}}},{"do":"if","condition":{"bound":"scoutland"},"then":[{"op":"sacrifice","objects":{"binding":"scoutland"}},{"op":"searchLibrary","player":"you","spec":{"type":"searchLibraryForCard","searchKind":"basic-land","searchValue":"Basic","searchLabel":"basic land","searchCount":2,"keyword":"Larval Scoutlander","destination":"battlefieldTapped"}}]}]}, undefined, 'decline'],
  ['larvalScoutlanderEntryChoice sacrifice', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"scoutland","prompt":"You may sacrifice a land or Lander.","from":{"cards":{"player":"you","zones":[{"zone":"battlefield","where":{"another":true,"anyOf":[{"types":["Land"]},{"typeLineHas":"Lander"}]}}],"decline":"Do not sacrifice"}}},{"do":"if","condition":{"bound":"scoutland"},"then":[{"op":"sacrifice","objects":{"binding":"scoutland"}},{"op":"searchLibrary","player":"you","spec":{"type":"searchLibraryForCard","searchKind":"basic-land","searchValue":"Basic","searchLabel":"basic land","searchCount":2,"keyword":"Larval Scoutlander","destination":"battlefieldTapped"}}]}]}, undefined, 'forest'],
  ['resolveAppleOfEden', { type: 'effectProgram', program: [{ op: 'mark', mark: 'handExiledForAppleOfEden', player: { seat: 2 } }] }],
  ['redirectTargetSpellToPlayer', {"type":"effectProgram","program":[{"do":"if","condition":{"legalTarget":{"stackObjectId":"spell-1","requireSinglePlayerTargetingController":true}},"then":[{"do":"choosePlayer","chooser":"you","from":{"set":"opponents","seatedOnly":true,"where":{"targetableBySpell":"spell-1"}},"bind":"newTarget","prompt":"Choose the new player target for the spell."},{"do":"if","condition":{"bound":"newTarget"},"then":[{"op":"mark","mark":"spellRedirectedToPlayer","player":{"binding":"newTarget"},"data":{"spellId":"spell-1"}}]}]}]}, (t) => { t.stack.kind = 'activatedAbility'; t.below.push({ id: 'spell-1', kind: 'spell', controllerSeatId: 2, ownerSeatId: 2, sourceCardId: 'shock', label: 'Shock', targets: [{ seatId: 1 }], instructions: [{"targetSeatId":1,"amount":2,"type":"effectProgram","clause":"dealDamage","targets":[{"seatId":"targetSeat"}],"program":[{"op":"dealDamage","amount":2,"targetSeatId":{"slot":"targetSeatId"}}]}], cardSnapshot: card('shock', 'Shock', 'Instant', { ownerSeatId: 2 }) }) }, { seatId: 3 }],
  ['returnCreatureOrPlaneswalkerFromGraveyardToHandChoice', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":{"seat":1},"bind":"returned","prompt":"Choose a card in your graveyard to return to your hand.","from":{"cards":{"player":{"seat":1},"zones":[{"zone":"graveyard","where":{"token":false,"anyOf":[{"types":["Creature"]},{"types":["Planeswalker"]}]}}]}}},{"op":"mark","mark":"returnedToHand","cardFrom":"returned"}]}, (t) => { t.seats[0].graveyardCards.push(card('gy-elf', 'Old Elf', 'Creature — Elf'), card('gy-pw', 'Old Walker', 'Legendary Planeswalker — Test'), card('gy-spell', 'Old Spell', 'Sorcery'), card('gy-goblin', 'Old Goblin', 'Creature — Goblin')) }, 'gy-pw'],
  ['returnCreatureOrPlaneswalkerFromGraveyardToHandChoice subtype', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":{"seat":1},"bind":"returned","prompt":"Choose a card in your graveyard to return to your hand.","from":{"cards":{"player":{"seat":1},"zones":[{"zone":"graveyard","where":{"token":false,"anyOf":[{"types":["Creature"]},{"types":["Planeswalker"]}],"allOf":[{"types":["Creature"]},{"creatureType":"Goblin"}]}}]}}},{"op":"mark","mark":"returnedToHand","cardFrom":"returned"}]}, (t) => { t.seats[0].graveyardCards.push(card('gy-elf', 'Old Elf', 'Creature — Elf'), card('gy-pw', 'Old Walker', 'Legendary Planeswalker — Test'), card('gy-spell', 'Old Spell', 'Sorcery'), card('gy-goblin', 'Old Goblin', 'Creature — Goblin')) }, 'gy-goblin'],
  ['returnLinkedExileChoice', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"farmReturn","prompt":"Choose a creature card to return to the battlefield.","from":{"cards":{"zones":[{"zone":"exile","where":{"exiledWithSource":true,"token":false,"types":["Creature"]}}]}}},{"do":"if","condition":{"bound":"farmReturn"},"then":[{"op":"mark","mark":"linkedExileSettled","player":"you","data":{"sourceCardId":"source"},"cardFrom":"farmReturn"}],"else":[{"op":"mark","mark":"linkedExileSettled","player":"you","data":{"sourceCardId":"source"}}]}]}, (t) => { t.seats[1].exileCards = [card('x1', 'Exiled Bear', 'Creature — Bear', { ownerSeatId: 2, exiledWithCardId: 'source' }), card('x2', 'Exiled Elf', 'Creature — Elf', { ownerSeatId: 2, exiledWithCardId: 'source' }), card('x3', 'Exiled Rock', 'Artifact', { ownerSeatId: 2, exiledWithCardId: 'source' })] }, 'x2'],
  ['resolvePyxisOfPandemonium', {"type":"effectProgram","program":[{"op":"mark","mark":"pyxisCardsReturned","player":"you"}]}, (t) => { t.seats[1].exileCards = [card('x1', 'Exiled Bear', 'Creature — Bear', { ownerSeatId: 2, exiledWithCardId: 'source', faceDown: true }), card('x2', 'Exiled Spell', 'Sorcery', { ownerSeatId: 2, exiledWithCardId: 'source', faceDown: true })] }],
  ['cursedRecordingCast below seven', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"source":true},"match":{}},"then":[{"op":"addCounters","objects":{"source":true},"counterType":"time","amount":1},{"do":"if","condition":{"objects":{"source":true},"match":{"counters":{"type":"time","count":{"gte":7}}}},"then":[{"op":"removeCounters","objects":{"source":true},"counterType":"time","amount":{"counters":"time","of":{"lookup":"battlefield"}}},{"do":"forEach","players":"you","bind":"cursed","body":[{"op":"dealDamage","amount":20,"targetSeatId":{"binding":"cursed"}}]}]}]}]}, (t) => { t.seats[0].battlefieldCards.find((c) => c.id === 'source').timeCounters = 2 }],
  ['cursedRecordingCast seventh', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"source":true},"match":{}},"then":[{"op":"addCounters","objects":{"source":true},"counterType":"time","amount":1},{"do":"if","condition":{"objects":{"source":true},"match":{"counters":{"type":"time","count":{"gte":7}}}},"then":[{"op":"removeCounters","objects":{"source":true},"counterType":"time","amount":{"counters":"time","of":{"lookup":"battlefield"}}},{"do":"forEach","players":"you","bind":"cursed","body":[{"op":"dealDamage","amount":20,"targetSeatId":{"binding":"cursed"}}]}]}]}]}, (t) => { t.seats[0].battlefieldCards.find((c) => c.id === 'source').timeCounters = 6 }],
  ['searchNamedCardFromLibraryOrGraveyard graveyard', {"type":"effectProgram","program":[{"do":"if","condition":{"fact":"librarySearchProhibited"},"then":[{"do":"chooseOption","chooser":"you","bind":"namedCard","prompt":"You may search for Deck Card 3 and put it into your hand.","from":{"cards":{"player":"you","zones":[{"zone":"graveyard","labelSuffix":"(graveyard)","where":{"nameInOtherZones":"Deck Card 3","token":false}}],"decline":"Decline"}}}],"else":[{"do":"chooseOption","chooser":"you","bind":"namedCard","prompt":"You may search for Deck Card 3 and put it into your hand.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":500,"labelSuffix":"(library)","where":{"nameInOtherZones":"Deck Card 3"}},{"zone":"graveyard","labelSuffix":"(graveyard)","where":{"nameInOtherZones":"Deck Card 3","token":false}}],"decline":"Decline"}}}]},{"do":"if","condition":{"bound":"namedCard"},"then":[{"op":"mark","mark":"namedCardFoundToHand","player":"you","cardFrom":"namedCard"}]}]}, (t) => { t.seats[0].graveyardCards.push(card('gy-named', 'Deck Card 3', 'Instant')) }, 'gy-named'],
  ['searchNamedCardFromLibraryOrGraveyard decline', {"type":"effectProgram","program":[{"do":"if","condition":{"fact":"librarySearchProhibited"},"then":[{"do":"chooseOption","chooser":"you","bind":"namedCard","prompt":"You may search for Deck Card 3 and put it into your hand.","from":{"cards":{"player":"you","zones":[{"zone":"graveyard","labelSuffix":"(graveyard)","where":{"nameInOtherZones":"Deck Card 3","token":false}}],"decline":"Decline"}}}],"else":[{"do":"chooseOption","chooser":"you","bind":"namedCard","prompt":"You may search for Deck Card 3 and put it into your hand.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":500,"labelSuffix":"(library)","where":{"nameInOtherZones":"Deck Card 3"}},{"zone":"graveyard","labelSuffix":"(graveyard)","where":{"nameInOtherZones":"Deck Card 3","token":false}}],"decline":"Decline"}}}]},{"do":"if","condition":{"bound":"namedCard"},"then":[{"op":"mark","mark":"namedCardFoundToHand","player":"you","cardFrom":"namedCard"}]}]}, (t) => { t.seats[0].graveyardCards.push(card('gy-named', 'Deck Card 3', 'Instant')) }, 'decline'],
  ['searchNamedCardFromLibraryOrGraveyard none', {"type":"effectProgram","program":[{"do":"if","condition":{"fact":"librarySearchProhibited"},"then":[{"do":"chooseOption","chooser":"you","bind":"namedCard","prompt":"You may search for Nothing and put it into your hand.","from":{"cards":{"player":"you","zones":[{"zone":"graveyard","labelSuffix":"(graveyard)","where":{"nameInOtherZones":"Nothing","token":false}}],"decline":"Decline"}}}],"else":[{"do":"chooseOption","chooser":"you","bind":"namedCard","prompt":"You may search for Nothing and put it into your hand.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":500,"labelSuffix":"(library)","where":{"nameInOtherZones":"Nothing"}},{"zone":"graveyard","labelSuffix":"(graveyard)","where":{"nameInOtherZones":"Nothing","token":false}}],"decline":"Decline"}}}]},{"do":"if","condition":{"bound":"namedCard"},"then":[{"op":"mark","mark":"namedCardFoundToHand","player":"you","cardFrom":"namedCard"}]}]}],
  ['lookAtTopCardsForCreatureSharingType take', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":{"seat":1},"bind":"sharedType","prompt":"You may reveal a creature card that shares a creature type.","from":{"cards":{"player":{"seat":1},"zones":[{"zone":"library","top":3,"where":{"types":["Creature"],"sharesCreatureTypeWithTypeLine":"Creature — Elf"}}],"decline":"Decline"}}},{"do":"if","condition":{"bound":"sharedType"},"then":[{"op":"mark","mark":"topCardsSharingTypeSettled","player":{"seat":1},"data":{"count":3,"destination":"hand","shuffleRemainder":false},"cardFrom":"sharedType"}],"else":[{"op":"mark","mark":"topCardsSharingTypeSettled","player":{"seat":1},"data":{"count":3,"destination":"hand","shuffleRemainder":false}}]}]}, (t) => { t.seats[0].mainDeck.push(card('top-elf', 'Top Elf', 'Creature — Elf Warrior')) }, 'top-elf'],
  ['lookAtTopCardsForCreatureSharingType decline', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":{"seat":1},"bind":"sharedType","prompt":"You may reveal a creature card that shares a creature type.","from":{"cards":{"player":{"seat":1},"zones":[{"zone":"library","top":3,"where":{"types":["Creature"],"sharesCreatureTypeWithTypeLine":"Creature — Elf"}}],"decline":"Decline"}}},{"do":"if","condition":{"bound":"sharedType"},"then":[{"op":"mark","mark":"topCardsSharingTypeSettled","player":{"seat":1},"data":{"count":3,"destination":"hand","shuffleRemainder":false},"cardFrom":"sharedType"}],"else":[{"op":"mark","mark":"topCardsSharingTypeSettled","player":{"seat":1},"data":{"count":3,"destination":"hand","shuffleRemainder":false}}]}]}, (t) => { t.seats[0].mainDeck.push(card('top-elf', 'Top Elf', 'Creature — Elf Warrior')) }, 'decline'],
  ['lookAtTopCardsForCreatureSharingType none', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":{"seat":1},"bind":"sharedType","prompt":"You may reveal a creature card that shares a creature type.","from":{"cards":{"player":{"seat":1},"zones":[{"zone":"library","top":3,"where":{"types":["Creature"],"sharesCreatureTypeWithTypeLine":"Creature — Elf"}}],"decline":"Decline"}}},{"do":"if","condition":{"bound":"sharedType"},"then":[{"op":"mark","mark":"topCardsSharingTypeSettled","player":{"seat":1},"data":{"count":3,"destination":"hand","shuffleRemainder":false},"cardFrom":"sharedType"}],"else":[{"op":"mark","mark":"topCardsSharingTypeSettled","player":{"seat":1},"data":{"count":3,"destination":"hand","shuffleRemainder":false}}]}]}],
  ['thoughtDissectorMill artifact', {"type":"effectProgram","program":[{"op":"mark","mark":"thoughtDissectorRevealed","player":{"seat":2},"amount":3}]}, (t) => { t.seats[1].mainDeck.push(card('opp-rock', 'Rock', 'Artifact', { ownerSeatId: 2 }), card('opp-spell', 'Spell', 'Sorcery', { ownerSeatId: 2 })) }],
  ['thoughtDissectorMill none', {"type":"effectProgram","program":[{"op":"mark","mark":"thoughtDissectorRevealed","player":{"seat":2},"amount":2}]}],
  ['discardEachOpponent empty hands', {
    type: 'effectProgram',
    program: [
      {
        do: 'forEach',
        players: { set: 'opponents', seatedOnly: true },
        bind: 'discarder',
        body: [
          {
            do: 'if',
            condition: { compare: { handSize: { binding: 'discarder' } }, is: 'eq', to: 0 },
            then: [{ op: 'loseLife', players: { binding: 'discarder' }, amount: 3 }],
          },
          { op: 'discard', player: { binding: 'discarder' }, count: 1 },
        ],
      },
    ],
  }, (t) => { t.seats[1].handCards = []; t.seats[2].handCards = [] }],
  ['discardHand', {"type":"effectProgram","program":[{"op":"discardHand","player":"you"}]}],
  ['exileDyingCreatureThenCreateZombie do', {"type":"effectProgram","program":[{"do":"if","condition":{"cardIn":{"card":"dead-elf","zone":"graveyard","where":{"token":false,"typeLineHas":"Creature"}}},"then":[{"op":"mark","mark":"graveyardCreatureExiled","card":"dead-elf"},{"op":"createTokens","amount":1,"token":{"name":"Zombie","typeLine":"Token Creature — Zombie","power":2,"toughness":2,"colors":["B"],"keywords":[]}}]}]}, (t) => { t.seats[1].graveyardCards = [card('dead-elf', 'Dead Elf', 'Creature — Elf', { ownerSeatId: 2 })] }],
  ['exileDyingCreatureThenCreateZombie declined', {"type":"effectProgram","program":[]}, (t) => { t.seats[1].graveyardCards = [card('dead-elf', 'Dead Elf', 'Creature — Elf', { ownerSeatId: 2 })] }],
  ['shuffleSourceAndGraveyardIntoOwnersLibraries', {"type":"effectProgram","program":[{"do":"require","condition":{"all":[{"playerExists":"you"},{"objects":{"source":true},"match":{}}]},"error":"The artifact or its controller is no longer available to shuffle."},{"op":"move","objects":{"source":true},"to":"library"},{"op":"mark","mark":"graveyardIntoOwnersLibrariesShuffled","player":"you","data":{"alsoShuffleSourceOwner":true}}]}, (t) => { t.seats[0].graveyardCards.push(card('gy-own', 'Own', 'Sorcery'), card('gy-theirs', 'Theirs', 'Instant', { ownerSeatId: 2 })) }],
  ['millAndCreateNecronWarriors creatures', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The Necron Monolith controller is no longer in the game."},{"op":"mill","players":"you","amount":3,"bind":"milled"},{"do":"if","condition":{"compare":{"boundCards":"milled","where":{"types":["Creature"]}},"is":"gt","to":0},"then":[{"op":"createTokens","amount":{"boundCards":"milled","where":{"types":["Creature"]}},"spec":{"type":"createTokens","tokenName":"Necron Warrior","count":1,"tokenDefinition":{"typeLine":"Token Artifact Creature — Necron Warrior","power":2,"toughness":2,"colors":[],"keywords":[],"oracleText":"This token is an artifact creature."}}}]}]}, (t) => { t.seats[0].mainDeck.push(card('top-rock', 'Rock', 'Artifact'), card('top-bear', 'Bear', 'Creature — Bear'), card('top-elf', 'Elf', 'Creature — Elf')) }],
  ['millAndCreateNecronWarriors none', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The Necron Monolith controller is no longer in the game."},{"op":"mill","players":"you","amount":3,"bind":"milled"},{"do":"if","condition":{"compare":{"boundCards":"milled","where":{"types":["Creature"]}},"is":"gt","to":0},"then":[{"op":"createTokens","amount":{"boundCards":"milled","where":{"types":["Creature"]}},"spec":{"type":"createTokens","tokenName":"Necron Warrior","count":1,"tokenDefinition":{"typeLine":"Token Artifact Creature — Necron Warrior","power":2,"toughness":2,"colors":[],"keywords":[],"oracleText":"This token is an artifact creature."}}}]}]}],
  ['possessedPortalEachPlayerChoice discard', {"type":"effectProgram","program":[{"do":"forEach","players":{"set":"all","seatedOnly":true,"turnOrder":true},"bind":"portalPlayer","body":[{"do":"chooseOption","chooser":{"binding":"portalPlayer"},"bind":"portalCard","prompt":"Sacrifice a permanent or discard a card.","from":{"cards":{"player":{"binding":"portalPlayer"},"zones":[{"zone":"hand","label":"Discard"},{"zone":"battlefield","label":"Sacrifice"}]}}},{"do":"if","condition":{"bound":"portalCard"},"then":[{"op":"mark","mark":"discardedOrSacrificed","cardFrom":"portalCard"}]}]}]}, undefined, 'h2'],
  ['possessedPortalEachPlayerChoice sacrifice', {"type":"effectProgram","program":[{"do":"forEach","players":{"set":"all","seatedOnly":true,"turnOrder":true},"bind":"portalPlayer","body":[{"do":"chooseOption","chooser":{"binding":"portalPlayer"},"bind":"portalCard","prompt":"Sacrifice a permanent or discard a card.","from":{"cards":{"player":{"binding":"portalPlayer"},"zones":[{"zone":"hand","label":"Discard"},{"zone":"battlefield","label":"Sacrifice"}]}}},{"do":"if","condition":{"bound":"portalCard"},"then":[{"op":"mark","mark":"discardedOrSacrificed","cardFrom":"portalCard"}]}]}]}, undefined, 'source'],
  ['possessedPortalEachPlayerChoice alone discard', {"type":"effectProgram","program":[{"do":"forEach","players":{"set":"all","seatedOnly":true,"turnOrder":true},"bind":"portalPlayer","body":[{"do":"chooseOption","chooser":{"binding":"portalPlayer"},"bind":"portalCard","prompt":"Sacrifice a permanent or discard a card.","from":{"cards":{"player":{"binding":"portalPlayer"},"zones":[{"zone":"hand","label":"Discard"},{"zone":"battlefield","label":"Sacrifice"}]}}},{"do":"if","condition":{"bound":"portalCard"},"then":[{"op":"mark","mark":"discardedOrSacrificed","cardFrom":"portalCard"}]}]}]}, (t) => { for (const seat of t.seats.slice(1)) { seat.handCards = []; seat.battlefieldCards = [] } }, 'h1'],
  ['possessedPortalEachPlayerChoice alone sacrifice', {"type":"effectProgram","program":[{"do":"forEach","players":{"set":"all","seatedOnly":true,"turnOrder":true},"bind":"portalPlayer","body":[{"do":"chooseOption","chooser":{"binding":"portalPlayer"},"bind":"portalCard","prompt":"Sacrifice a permanent or discard a card.","from":{"cards":{"player":{"binding":"portalPlayer"},"zones":[{"zone":"hand","label":"Discard"},{"zone":"battlefield","label":"Sacrifice"}]}}},{"do":"if","condition":{"bound":"portalCard"},"then":[{"op":"mark","mark":"discardedOrSacrificed","cardFrom":"portalCard"}]}]}]}, (t) => { for (const seat of t.seats.slice(1)) { seat.handCards = []; seat.battlefieldCards = [] } }, 'source'],
  // With 20 cards in hand the result is 0 or less whatever the roll.
  ['deckOfManyThingsRoll discard hand', {"type":"effectProgram","program":[{"do":"if","condition":{"playerExists":"you"},"then":[{"op":"rollDie","sides":20,"bind":"die","modifier":{"handSize":"you"}},{"op":"bindNumber","bind":"roll","amount":{"minus":[{"boundNumber":"die"},{"handSize":"you"}]}},{"do":"if","condition":{"compare":{"boundNumber":"roll"},"is":"lte","to":0},"then":[{"op":"mark","mark":"handDiscardedToOwners","player":"you"}]},{"do":"if","condition":{"all":[{"compare":{"boundNumber":"roll"},"is":"gte","to":1},{"compare":{"boundNumber":"roll"},"is":"lte","to":9}]},"then":[{"op":"bindRandomHandCard","player":"you","zone":"graveyard","bind":"deckReturned"},{"do":"if","condition":{"bound":"deckReturned"},"then":[{"op":"mark","mark":"returnedToHand","cardFrom":"deckReturned"}]}]},{"do":"if","condition":{"all":[{"compare":{"boundNumber":"roll"},"is":"gte","to":10},{"compare":{"boundNumber":"roll"},"is":"lte","to":19}]},"then":[{"op":"draw","players":"you","amount":2}]},{"do":"if","condition":{"compare":{"boundNumber":"roll"},"is":"gte","to":20},"then":[{"do":"chooseOption","chooser":"you","bind":"deckCreature","prompt":"Put a creature card from any graveyard onto the battlefield under your control.","from":{"cards":{"zones":[{"zone":"graveyard","where":{"types":["Creature"],"enterableFromGraveyard":true}}]}}},{"do":"if","condition":{"bound":"deckCreature"},"then":[{"op":"mark","mark":"graveyardCreatureStolenOwnerLosesOnDeath","cardFrom":"deckCreature"}]}]}]}]}, (t) => { for (let i = 0; i < 20; i += 1) t.seats[0].handCards.push(card('dh-' + i, 'Hand ' + i, 'Sorcery')) }],
  ['urzasSylexChooseSixLands few lands', {"type":"effectProgram","program":[{"do":"forEach","players":{"set":"all","turnOrder":true},"bind":"sylexPlayer","body":[{"do":"chooseObjects","chooser":{"binding":"sylexPlayer"},"count":6,"append":true,"bind":"keptLands","prompt":"Choose six lands you control to keep.","from":{"controller":{"binding":"sylexPlayer"},"types":["Land"]}}]},{"op":"destroy","objects":{"all":{"notBound":["keptLands"]}}}]}, (t) => { t.seats[0].battlefieldCards.push(card('sl-1', 'Plains', 'Basic Land — Plains'), card('sl-2', 'Island', 'Basic Land — Island')) }],
  ['urzasSylexChooseSixLands no lands', {"type":"effectProgram","program":[{"do":"forEach","players":{"set":"all","turnOrder":true},"bind":"sylexPlayer","body":[{"do":"chooseObjects","chooser":{"binding":"sylexPlayer"},"count":6,"append":true,"bind":"keptLands","prompt":"Choose six lands you control to keep.","from":{"controller":{"binding":"sylexPlayer"},"types":["Land"]}}]},{"op":"destroy","objects":{"all":{"notBound":["keptLands"]}}}]}],
  ['frayingLineUpkeepChoice pay', {"type":"effectProgram","program":[{"do":"if","condition":{"canPayGenericMana":{"player":{"seat":1},"amount":2}},"then":[{"do":"payCost","payer":{"seat":1},"mana":{"generic":2},"prompt":"Pay {2} to put a rope counter on a creature you control? Otherwise Fraying Line and every creature without a rope counter are exiled.","then":[{"do":"chooseObjects","chooser":{"seat":1},"bind":"roped","min":1,"max":1,"prompt":"Choose a creature you control to receive a rope counter.","from":{"controller":{"seat":1},"types":["Creature"]}},{"op":"addCounters","objects":{"binding":"roped"},"counterType":"rope","amount":1,"reportRemaining":true}],"else":[{"op":"exilePermanent","objects":{"source":true}},{"op":"exilePermanent","objects":{"all":{"types":["Creature"],"counters":{"type":"rope","count":{"eq":0}}}}},{"op":"mark","mark":"allCountersOfTypeRemoved","objects":{"all":{"counters":{"type":"rope","count":{"gte":1}}}},"data":{"counterType":"rope"}}]}],"else":[{"op":"exilePermanent","objects":{"source":true}},{"op":"exilePermanent","objects":{"all":{"types":["Creature"],"counters":{"type":"rope","count":{"eq":0}}}}},{"op":"mark","mark":"allCountersOfTypeRemoved","objects":{"all":{"counters":{"type":"rope","count":{"gte":1}}}},"data":{"counterType":"rope"}}]}]}, (t) => { t.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }; t.seats[0].battlefieldCards.find((c) => c.id === 'bear').ropeCounters = 1 }, 'yes'],
  ['frayingLineUpkeepChoice decline', {"type":"effectProgram","program":[{"do":"if","condition":{"canPayGenericMana":{"player":{"seat":1},"amount":2}},"then":[{"do":"payCost","payer":{"seat":1},"mana":{"generic":2},"prompt":"Pay {2} to put a rope counter on a creature you control? Otherwise Fraying Line and every creature without a rope counter are exiled.","then":[{"do":"chooseObjects","chooser":{"seat":1},"bind":"roped","min":1,"max":1,"prompt":"Choose a creature you control to receive a rope counter.","from":{"controller":{"seat":1},"types":["Creature"]}},{"op":"addCounters","objects":{"binding":"roped"},"counterType":"rope","amount":1,"reportRemaining":true}],"else":[{"op":"exilePermanent","objects":{"source":true}},{"op":"exilePermanent","objects":{"all":{"types":["Creature"],"counters":{"type":"rope","count":{"eq":0}}}}},{"op":"mark","mark":"allCountersOfTypeRemoved","objects":{"all":{"counters":{"type":"rope","count":{"gte":1}}}},"data":{"counterType":"rope"}}]}],"else":[{"op":"exilePermanent","objects":{"source":true}},{"op":"exilePermanent","objects":{"all":{"types":["Creature"],"counters":{"type":"rope","count":{"eq":0}}}}},{"op":"mark","mark":"allCountersOfTypeRemoved","objects":{"all":{"counters":{"type":"rope","count":{"gte":1}}}},"data":{"counterType":"rope"}}]}]}, (t) => { t.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }; t.seats[0].battlefieldCards.find((c) => c.id === 'bear').ropeCounters = 1 }, 'no'],
  ['frayingLineUpkeepChoice cannot pay', {"type":"effectProgram","program":[{"do":"if","condition":{"canPayGenericMana":{"player":{"seat":1},"amount":2}},"then":[{"do":"payCost","payer":{"seat":1},"mana":{"generic":2},"prompt":"Pay {2} to put a rope counter on a creature you control? Otherwise Fraying Line and every creature without a rope counter are exiled.","then":[{"do":"chooseObjects","chooser":{"seat":1},"bind":"roped","min":1,"max":1,"prompt":"Choose a creature you control to receive a rope counter.","from":{"controller":{"seat":1},"types":["Creature"]}},{"op":"addCounters","objects":{"binding":"roped"},"counterType":"rope","amount":1,"reportRemaining":true}],"else":[{"op":"exilePermanent","objects":{"source":true}},{"op":"exilePermanent","objects":{"all":{"types":["Creature"],"counters":{"type":"rope","count":{"eq":0}}}}},{"op":"mark","mark":"allCountersOfTypeRemoved","objects":{"all":{"counters":{"type":"rope","count":{"gte":1}}}},"data":{"counterType":"rope"}}]}],"else":[{"op":"exilePermanent","objects":{"source":true}},{"op":"exilePermanent","objects":{"all":{"types":["Creature"],"counters":{"type":"rope","count":{"eq":0}}}}},{"op":"mark","mark":"allCountersOfTypeRemoved","objects":{"all":{"counters":{"type":"rope","count":{"gte":1}}}},"data":{"counterType":"rope"}}]}]}, (t) => { t.seats[0].battlefieldCards.find((c) => c.id === 'bear').ropeCounters = 1 }],
  ['returnCommanderFromCommandZone partner', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The ability controller is no longer in the game."},{"do":"chooseOption","chooser":"you","bind":"commander","prompt":"Choose a commander card in your command zone to put into your hand.","from":{"cards":{"player":"you","zones":[{"zone":"command"}]}}},{"do":"if","condition":{"bound":"commander"},"then":[{"op":"mark","mark":"commanderToHand","cardFrom":"commander"}]}]}, (t) => { t.stack.kind = 'activatedAbility'; t.seats[0].commanderCard = card('cmdr', 'Commander', 'Legendary Creature — Elf'); t.seats[0].partnerCommanderCard = card('partner', 'Partner', 'Legendary Creature — Human') }, 'partner'],
  ['returnCommanderFromCommandZone single', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The ability controller is no longer in the game."},{"do":"chooseOption","chooser":"you","bind":"commander","prompt":"Choose a commander card in your command zone to put into your hand.","from":{"cards":{"player":"you","zones":[{"zone":"command"}]}}},{"do":"if","condition":{"bound":"commander"},"then":[{"op":"mark","mark":"commanderToHand","cardFrom":"commander"}]}]}, (t) => { t.stack.kind = 'activatedAbility'; t.seats[0].commanderCard = card('cmdr', 'Commander', 'Legendary Creature — Elf') }, 'cmdr'],
  ['returnCommanderFromCommandZone none', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The ability controller is no longer in the game."},{"do":"chooseOption","chooser":"you","bind":"commander","prompt":"Choose a commander card in your command zone to put into your hand.","from":{"cards":{"player":"you","zones":[{"zone":"command"}]}}},{"do":"if","condition":{"bound":"commander"},"then":[{"op":"mark","mark":"commanderToHand","cardFrom":"commander"}]}]}],
  ['smeltingVatSelection one', {"type":"effectProgram","bindings":{"vatArtifact":{"cardId":"gone","amount":3}},"program":[{"do":"require","condition":{"playerExists":"you"},"error":"The library is unavailable."},{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top eight cards of your library.","bind":"vatLooked","from":{"cards":{"player":"you","zones":[{"zone":"library","top":8}]}}},{"do":"chooseOption","chooser":"you","bind":"vatPick","number":{"boundAmount":"vatArtifact"},"prompt":"Choose up to two noncreature artifact cards with total mana value {n} or less.","from":{"cardPairs":{"player":"you","zones":[{"zone":"library","top":8,"where":{"types":["Artifact"],"not":{"types":["Creature"]},"enterableFromLibrary":true}}],"totalManaValueAtMost":{"boundAmount":"vatArtifact"},"label":"Put","none":"Put no cards onto the battlefield"}}},{"do":"if","condition":{"bound":"vatPick"},"then":[{"op":"mark","mark":"libraryArtifactsOntoBattlefield","cardFrom":"vatPick","cardIdsFrom":"vatLooked","dataQuantities":{"maxManaValue":{"boundAmount":"vatArtifact"}}}],"else":[{"op":"mark","mark":"libraryArtifactsOntoBattlefield","card":"none","cardIdsFrom":"vatLooked","dataQuantities":{"maxManaValue":{"boundAmount":"vatArtifact"}}}]}]}, (t) => { t.seats[0].mainDeck.push(card('vat-1', 'One Artifact', 'Artifact', { cmc: 1 }), card('vat-3', 'Three Artifact', 'Artifact', { cmc: 3 }), card('vat-c', 'Artifact Bear', 'Artifact Creature — Bear', { cmc: 0 }), card('vat-2', 'Two Artifact', 'Artifact', { cmc: 2 })) }, 'vat-2'],
  ['smeltingVatSelection none', {"type":"effectProgram","bindings":{"vatArtifact":{"cardId":"gone","amount":3}},"program":[{"do":"require","condition":{"playerExists":"you"},"error":"The library is unavailable."},{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top eight cards of your library.","bind":"vatLooked","from":{"cards":{"player":"you","zones":[{"zone":"library","top":8}]}}},{"do":"chooseOption","chooser":"you","bind":"vatPick","number":{"boundAmount":"vatArtifact"},"prompt":"Choose up to two noncreature artifact cards with total mana value {n} or less.","from":{"cardPairs":{"player":"you","zones":[{"zone":"library","top":8,"where":{"types":["Artifact"],"not":{"types":["Creature"]},"enterableFromLibrary":true}}],"totalManaValueAtMost":{"boundAmount":"vatArtifact"},"label":"Put","none":"Put no cards onto the battlefield"}}},{"do":"if","condition":{"bound":"vatPick"},"then":[{"op":"mark","mark":"libraryArtifactsOntoBattlefield","cardFrom":"vatPick","cardIdsFrom":"vatLooked","dataQuantities":{"maxManaValue":{"boundAmount":"vatArtifact"}}}],"else":[{"op":"mark","mark":"libraryArtifactsOntoBattlefield","card":"none","cardIdsFrom":"vatLooked","dataQuantities":{"maxManaValue":{"boundAmount":"vatArtifact"}}}]}]}, (t) => { t.seats[0].mainDeck.push(card('vat-1', 'One Artifact', 'Artifact', { cmc: 1 }), card('vat-3', 'Three Artifact', 'Artifact', { cmc: 3 }), card('vat-c', 'Artifact Bear', 'Artifact Creature — Bear', { cmc: 0 }), card('vat-2', 'Two Artifact', 'Artifact', { cmc: 2 })) }, 'none'],
  ['smeltingVatSelection no candidates', {"type":"effectProgram","bindings":{"vatArtifact":{"cardId":"gone","amount":3}},"program":[{"do":"require","condition":{"playerExists":"you"},"error":"The library is unavailable."},{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top eight cards of your library.","bind":"vatLooked","from":{"cards":{"player":"you","zones":[{"zone":"library","top":8}]}}},{"do":"chooseOption","chooser":"you","bind":"vatPick","number":{"boundAmount":"vatArtifact"},"prompt":"Choose up to two noncreature artifact cards with total mana value {n} or less.","from":{"cardPairs":{"player":"you","zones":[{"zone":"library","top":8,"where":{"types":["Artifact"],"not":{"types":["Creature"]},"enterableFromLibrary":true}}],"totalManaValueAtMost":{"boundAmount":"vatArtifact"},"label":"Put","none":"Put no cards onto the battlefield"}}},{"do":"if","condition":{"bound":"vatPick"},"then":[{"op":"mark","mark":"libraryArtifactsOntoBattlefield","cardFrom":"vatPick","cardIdsFrom":"vatLooked","dataQuantities":{"maxManaValue":{"boundAmount":"vatArtifact"}}}],"else":[{"op":"mark","mark":"libraryArtifactsOntoBattlefield","card":"none","cardIdsFrom":"vatLooked","dataQuantities":{"maxManaValue":{"boundAmount":"vatArtifact"}}}]}]}],
  ['destroyLandAndSearch', {"type":"effectProgram","targetCardId":"forest","program":[{"do":"forEach","players":{"playerOrController":{"card":{"slot":"targetCardId"}}},"bind":"landController","body":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"},"where":{"typeLineHas":"Land"}}},{"op":"mark","mark":"landSearchOffered","player":{"binding":"landController"},"data":{"searchKind":"basic-land","searchValue":"Basic","searchLabel":"basic land","destination":"battlefield","optionalSearch":true}}]}]}, (t) => { t.seats[0].mainDeck.push(card('ghost-plains', 'Plains', 'Basic Land — Plains')) }],
  ['destroyLandAndSearch treasure', {"type":"effectProgram","targetCardId":"forest","createTokenName":"Treasure","program":[{"do":"forEach","players":{"playerOrController":{"card":{"slot":"targetCardId"}}},"bind":"landController","body":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"},"where":{"typeLineHas":"Land"}}},{"op":"createTokens","amount":1,"spec":{"type":"createTokens","tokenName":"Treasure","count":1}},{"op":"mark","mark":"landSearchOffered","player":{"binding":"landController"},"data":{"searchKind":"basic-land","searchValue":"Basic","searchLabel":"basic land","destination":"battlefield","optionalSearch":true}}]}]}, (t) => { t.seats[0].mainDeck.push(card('ghost-plains', 'Plains', 'Basic Land — Plains')) }],
  ['destroyLandAndSearch required with followup', {"type":"effectProgram","targetCardId":"forest","program":[{"do":"forEach","players":{"playerOrController":{"card":{"slot":"targetCardId"}}},"bind":"landController","body":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"},"where":{"typeLineHas":"Land"}}},{"op":"mark","mark":"landSearchOffered","player":{"binding":"landController"},"data":{"searchKind":"basic-land","searchValue":"Basic","searchLabel":"basic land","destination":"battlefield","optionalSearch":false,"followupSearchSeatId":2}}]}]}],
  ['returnCreatureWithCounter undying', {
    type: 'effectProgram',
    program: [{ op: 'mark', mark: 'returnedWithCounter', card: 'grave-bear', data: { counterType: 'plusOne' } }],
  }, (t) => { t.seats[0].graveyardCards.push(card('grave-bear', 'Grave Bear', 'Creature — Bear', { ownerSeatId: 2 })) }],
  ['returnCreatureWithCounter persist', {
    type: 'effectProgram',
    program: [{ op: 'mark', mark: 'returnedWithCounter', card: 'grave-bear', data: { counterType: 'minusOne' } }],
  }, (t) => { t.seats[0].graveyardCards.push(card('grave-bear', 'Grave Bear', 'Creature — Bear', { ownerSeatId: 2 })) }],
  ['returnCreatureWithCounter gone', {
    type: 'effectProgram',
    program: [{ op: 'mark', mark: 'returnedWithCounter', card: 'grave-bear', data: { counterType: 'plusOne' } }],
  }],
  ['copyCreature land', {"type":"effectProgram","targetCardId":"bear","targets":[{"cardId":"targetCard","requireCreature":true}],"program":[{"op":"mark","mark":"sourceCopiesCreature","card":{"slot":"targetCardId"},"data":{"addArtifactType":true,"legendRuleException":true}}]}],
  ['copyCreature mindlink', {"type":"effectProgram","targetCardId":"bear","targets":[{"cardId":"targetCard","requireCreature":true,"requireNonlegendary":true}],"program":[{"op":"mark","mark":"sourceCopiesCreature","card":{"slot":"targetCardId"},"data":{"power":4,"toughness":3,"additionalKeywords":["Flying"],"addArtifactType":true,"addVehicleSubtype":true,"targetMustBeNonlegendary":true,"targetMustBeCrewedBySource":true}}]}, (t) => { t.seats[0].battlefieldCards.find((c) => c.id === 'source').crewedByCardIdsThisTurn = ['bear'] }],
  ['copyCreature not crewed', {"type":"effectProgram","targetCardId":"bear","targets":[{"cardId":"targetCard","requireCreature":true}],"program":[{"op":"mark","mark":"sourceCopiesCreature","card":{"slot":"targetCardId"},"data":{"targetMustBeCrewedBySource":true}}]}],
  ['putCreatureFromHandAndAttachSource put', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"source":true},"match":{"controller":"you"}},"then":[{"do":"chooseOption","chooser":"you","bind":"handCreature","prompt":"You may put a creature card from your hand onto the battlefield.","from":{"cards":{"player":"you","zones":[{"zone":"hand","where":{"types":["Creature"]}}],"decline":"Decline"}}},{"do":"if","condition":{"bound":"handCreature"},"then":[{"op":"mark","mark":"handCreaturePutOntoBattlefield","cardFrom":"handCreature","data":{}}]}]}]}, (t) => { t.seats[0].handCards.push(card('hand-bear', 'Hand Bear', 'Creature — Bear')) }, 'hand-bear'],
  ['putCreatureFromHandAndAttachSource preselected', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"source":true},"match":{"controller":"you"}},"then":[{"do":"chooseOption","chooser":"you","bind":"handCreature","prompt":"You may put a creature card from your hand onto the battlefield.","from":{"cards":{"player":"you","zones":[{"zone":"hand","where":{"types":["Creature"]}}],"decline":"Decline"}}},{"do":"if","condition":{"bound":"handCreature"},"then":[{"op":"mark","mark":"handCreaturePutOntoBattlefield","cardFrom":"handCreature","data":{}}]}]}]}, (t) => { t.seats[0].handCards.push(card('hand-bear', 'Hand Bear', 'Creature — Bear')) }, 'hand-bear'],
  ['putCreatureFromHandAndAttachSource decline', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"source":true},"match":{"controller":"you"}},"then":[{"do":"chooseOption","chooser":"you","bind":"handCreature","prompt":"You may put a creature card from your hand onto the battlefield.","from":{"cards":{"player":"you","zones":[{"zone":"hand","where":{"types":["Creature"]}}],"decline":"Decline"}}},{"do":"if","condition":{"bound":"handCreature"},"then":[{"op":"mark","mark":"handCreaturePutOntoBattlefield","cardFrom":"handCreature","data":{}}]}]}]}, (t) => { t.seats[0].handCards.push(card('hand-bear', 'Hand Bear', 'Creature — Bear')) }, 'decline'],
  ['bagOfTricks', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"Bag of Tricks’s controller library is unavailable."},{"op":"rollDie","sides":8,"bind":"roll"},{"op":"mark","mark":"revealedUntilCreatureWithManaValue","player":"you","amount":{"boundNumber":"roll"}}]}, (t) => { for (let mv = 1; mv <= 8; mv += 1) t.seats[0].mainDeck.push(card('bag-' + mv, 'Bag ' + mv, 'Creature — Beast', { cmc: mv })) }],
  ['putHandLandOntoBattlefieldTapped choose', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"handLand","prompt":"You may put a land card from your hand onto the battlefield tapped.","from":{"cards":{"player":"you","decline":"Decline","zones":[{"zone":"hand","label":"Put","where":{"typeLineHas":"Land"}}]}}},{"op":"mark","mark":"handLandPutOntoBattlefield","cardFrom":"handLand","data":{"player":"you","tapped":true}}]}, (t) => { t.seats[0].handCards.push(card('hand-forest', 'Forest', 'Basic Land — Forest'), card('hand-spell', 'Hand Spell', 'Instant')) }, 'hand-forest'],
  ['putHandLandOntoBattlefieldTapped decline', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"handLand","prompt":"You may put a land card from your hand onto the battlefield tapped.","from":{"cards":{"player":"you","decline":"Decline","zones":[{"zone":"hand","label":"Put","where":{"typeLineHas":"Land"}}]}}},{"op":"mark","mark":"handLandPutOntoBattlefield","cardFrom":"handLand","data":{"player":"you","tapped":true}}]}, (t) => { t.seats[0].handCards.push(card('hand-forest', 'Forest', 'Basic Land — Forest')) }, 'decline'],
  ['putHandLandOntoBattlefieldTapped basic only', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"handLand","prompt":"You may put a land card from your hand onto the battlefield tapped.","from":{"cards":{"player":"you","decline":"Decline","zones":[{"zone":"hand","label":"Put","where":{"allOf":[{"typeLineHas":"Land"},{"typeLineHas":"Basic"}]}}]}}},{"op":"mark","mark":"handLandPutOntoBattlefield","cardFrom":"handLand","data":{"player":"you","tapped":true,"basicLandOnly":true}}]}, (t) => { t.seats[0].handCards.push(card('hand-wastes', 'Strange Land', 'Land')) }],
  ['putHandLandOntoBattlefield no lands', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"handLand","prompt":"You may put a land card from your hand onto the battlefield.","from":{"cards":{"player":"you","decline":"Decline","zones":[{"zone":"hand","label":"Put","where":{"typeLineHas":"Land"}}]}}},{"op":"mark","mark":"handLandPutOntoBattlefield","cardFrom":"handLand","data":{"player":"you"}}]}, (t) => { t.seats[0].handCards.push(card('hand-spell', 'Hand Spell', 'Instant')) }],
  ['putHandLandOntoBattlefield other seat', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":{"seat":2},"bind":"handLand","prompt":"You may put a land card from your hand onto the battlefield.","from":{"cards":{"player":{"seat":2},"decline":"Decline","zones":[{"zone":"hand","label":"Put","where":{"typeLineHas":"Land"}}]}}},{"op":"mark","mark":"handLandPutOntoBattlefield","cardFrom":"handLand","data":{"seatId":2}}]}, (t) => { t.seats[1].handCards.push(card('hand-island', 'Island', 'Basic Land — Island')) }, 'hand-island'],
  ['putHandLandOntoBattlefield chosen', {"type":"effectProgram","program":[{"op":"mark","mark":"handLandPutOntoBattlefield","card":"hand-island","data":{"player":"you"}}]}, (t) => { t.seats[0].handCards.push(card('hand-island', 'Island', 'Basic Land — Island')) }],
  ['millBottomCard creature', {"type":"effectProgram","program":[{"op":"mark","mark":"libraryBottomMilled","player":{"seat":2}},{"do":"if","condition":{"happened":{"event":"creatureCardMilled"}},"then":[{"op":"createTokens","amount":1,"token":{"name":"Zombie","typeLine":"Token Creature — Zombie","colors":["B"],"power":2,"toughness":2,"keywords":[],"oracleText":""}}]}]}, (t) => { t.stack.targetSeatId = 2; t.seats[1].mainDeck.unshift(card('bottom-bear', 'Bottom Bear', 'Creature — Bear')) }],
  ['millBottomCard noncreature', {"type":"effectProgram","program":[{"op":"mark","mark":"libraryBottomMilled","player":{"seat":2}},{"do":"if","condition":{"happened":{"event":"creatureCardMilled"}},"then":[{"op":"createTokens","amount":1,"token":{"name":"Zombie","typeLine":"Token Creature — Zombie","colors":["B"],"power":2,"toughness":2,"keywords":[],"oracleText":""}}]}]}, (t) => { t.stack.targetSeatId = 2; t.seats[1].mainDeck.unshift(card('bottom-bolt', 'Bottom Bolt', 'Instant')) }],
  ['helmOfObedienceMill creature', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":2}},"error":"The target player library or graveyard is unavailable."},{"op":"mark","mark":"milledUntilCreatureToController","player":{"seat":2},"amount":5}]}, (t) => { t.seats[1].mainDeck.push(card('helm-bear', 'Helm Bear', 'Creature — Bear'), card('helm-bolt', 'Helm Bolt', 'Instant')) }],
  ['helmOfObedienceMill no creature', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":2}},"error":"The target player library or graveyard is unavailable."},{"op":"mark","mark":"milledUntilCreatureToController","player":{"seat":2},"amount":1}]}, (t) => { t.seats[1].mainDeck.push(card('helm-bear', 'Helm Bear', 'Creature — Bear'), card('helm-bolt', 'Helm Bolt', 'Instant')) }],
  ['helmOfObedienceMill zero', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":2}},"error":"The target player library or graveyard is unavailable."},{"do":"fail","error":"Helm of Obedience requires a positive X value."},{"op":"mark","mark":"milledUntilCreatureToController","player":{"seat":2},"amount":0}]}],
  ['rollD12CounterDoubler', {"type":"effectProgram","targetCardId":"bear","amount":3,"program":[{"op":"rollDie","sides":12,"bind":"roll"},{"do":"if","condition":{"all":[{"any":[{"compare":{"boundNumber":"roll"},"is":"eq","to":12},{"compare":{"boundNumber":"roll"},"is":"gt","to":{"slot":"amount"}}]},{"compare":{"counters":"+1/+1","of":{"lookup":"battlefield","card":{"slot":"targetCardId"}}},"is":"gt","to":0}]},"then":[{"op":"addCounters","objects":{"card":{"slot":"targetCardId"}},"counterType":"+1/+1","amount":{"counters":"+1/+1","of":{"lookup":"battlefield","card":{"slot":"targetCardId"}}}}]}]}, (t) => { t.seats[0].battlefieldCards.find((c) => c.id === 'bear').plusOneCounters = 2 }],
  ['revealUntilCreatureSharingType found', {"type":"effectProgram","program":[{"op":"mark","mark":"revealedUntilCreatureSharingTypeToHand","player":"you","data":{"typeLine":"Creature — Human Soldier"}}]}, (t) => { t.seats[0].mainDeck.push(card('lib-soldier', 'Lib Soldier', 'Creature — Soldier'), card('lib-elf', 'Lib Elf', 'Creature — Elf'), card('lib-bolt', 'Lib Bolt', 'Instant')) }],
  ['revealUntilCreatureSharingType none', {"type":"effectProgram","program":[{"op":"mark","mark":"revealedUntilCreatureSharingTypeToHand","player":"you","data":{"typeLine":"Creature — Dragon"}}]}, (t) => { t.seats[0].mainDeck.push(card('lib-elf', 'Lib Elf', 'Creature — Elf')) }],
  ['revealUntilCreatureSharingType decline', {"type":"effectProgram","program":[]}, (t) => { t.seats[0].mainDeck.push(card('lib-elf', 'Lib Elf', 'Creature — Elf')) }],
  ['revealUntilCreatureSharingType graveyard type', {"type":"effectProgram","program":[{"op":"mark","mark":"revealedUntilCreatureSharingTypeToHand","player":"you","data":{"typeLine":"Creature — Elf Warrior"}}]}, (t) => { t.seats[0].graveyardCards.push(card('dead-elf', 'Dead Elf', 'Creature — Elf Warrior')); t.seats[0].mainDeck.push(card('lib-warrior', 'Lib Warrior', 'Creature — Warrior')) }],
  ['rollD6BuffAndCheckGreatestPower', {"type":"effectProgram","targetCardId":"bear","program":[{"op":"rollDie","sides":6,"bind":"roll"},{"do":"if","condition":{"objects":{"card":{"slot":"targetCardId"}},"match":{"types":["Creature"]}},"then":[{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"duration":"untilEndOfTurn","power":{"boundNumber":"roll"},"toughness":0},{"do":"if","condition":{"compare":{"powerOf":{"card":{"slot":"targetCardId"}}},"is":"gte","to":{"greatestPower":{"types":["Creature"]}}},"then":[{"op":"draw","players":"you","amount":1}]}]}]}],
  ['rollD6BuffAndCheckGreatestPower not a creature', {"type":"effectProgram","targetCardId":"forest","program":[{"op":"rollDie","sides":6,"bind":"roll"},{"do":"if","condition":{"objects":{"card":{"slot":"targetCardId"}},"match":{"types":["Creature"]}},"then":[{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"duration":"untilEndOfTurn","power":{"boundNumber":"roll"},"toughness":0},{"do":"if","condition":{"compare":{"powerOf":{"card":{"slot":"targetCardId"}}},"is":"gte","to":{"greatestPower":{"types":["Creature"]}}},"then":[{"op":"draw","players":"you","amount":1}]}]}]}],
  ['jesterCapExile choose', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":2}},"error":"The target player library is unavailable."},{"do":"if","condition":{"not":{"fact":"librarySearchProhibited"}},"then":[{"do":"chooseObjects","chooser":"you","bind":"capCards","count":3,"prompt":"Choose 3 cards from the target player's library to exile.","from":{"cards":{"player":{"seat":2},"zones":[{"zone":"library","top":500}]}}},{"do":"forEach","entries":"capCards","bind":"capCard","body":[{"op":"mark","mark":"libraryCardExiled","cardFrom":"capCard","data":{"reason":"jester-cap"}}]}]},{"op":"shuffle","players":{"seat":2}}]}, (t) => { for (const id of ['cap-a', 'cap-b', 'cap-c', 'cap-d']) t.seats[1].mainDeck.push(card(id, 'Card ' + id, 'Instant', { ownerSeatId: 2 })) }, { cardIds: ['cap-a', 'cap-c', 'cap-d'] }],
  ['jesterCapExile empty library', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":2}},"error":"The target player library is unavailable."},{"do":"if","condition":{"not":{"fact":"librarySearchProhibited"}},"then":[{"do":"chooseObjects","chooser":"you","bind":"capCards","count":3,"prompt":"Choose 3 cards from the target player's library to exile.","from":{"cards":{"player":{"seat":2},"zones":[{"zone":"library","top":500}]}}},{"do":"forEach","entries":"capCards","bind":"capCard","body":[{"op":"mark","mark":"libraryCardExiled","cardFrom":"capCard","data":{"reason":"jester-cap"}}]}]},{"op":"shuffle","players":{"seat":2}}]}, (t) => { t.seats[1].mainDeck.length = 0 }],
  ['jesterCapExile no target', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":9}},"error":"The target player library is unavailable."},{"do":"if","condition":{"not":{"fact":"librarySearchProhibited"}},"then":[{"do":"chooseObjects","chooser":"you","bind":"capCards","count":3,"prompt":"Choose 3 cards from the target player's library to exile.","from":{"cards":{"player":{"seat":9},"zones":[{"zone":"library","top":500}]}}},{"do":"forEach","entries":"capCards","bind":"capCard","body":[{"op":"mark","mark":"libraryCardExiled","cardFrom":"capCard","data":{"reason":"jester-cap"}}]}]},{"op":"shuffle","players":{"seat":9}}]}],
  ['lodestoneBaubleSelection two', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":2}},"error":"The targeted player is no longer in the game."},{"do":"chooseObjects","chooser":"you","bind":"baubleLands","min":0,"max":4,"prompt":"Choose up to four basic land cards from that player’s graveyard and put them on top of their library in any order.","from":{"cards":{"player":{"seat":2},"zones":[{"zone":"graveyard","where":{"supertypes":["Basic"],"types":["Land"]}}]}}},{"do":"forEach","entries":"baubleLands","bind":"baubleLand","body":[{"op":"mark","mark":"graveyardCardPutOnLibraryTop","cardFrom":"baubleLand"}]},{"do":"delayedTrigger","label":"Test Source's delayed draw","when":{"events":["turn-upkeep-begins"]},"program":[{"op":"draw","players":{"seat":2},"amount":1}]}]}, (t) => { t.seats[1].graveyardCards.push(card('yard-plains', 'Plains', 'Basic Land — Plains', { ownerSeatId: 2 }), card('yard-island', 'Island', 'Basic Land — Island', { ownerSeatId: 2 }), card('yard-dual', 'Dual', 'Land — Plains Island', { ownerSeatId: 2 })) }, { cardIds: ['yard-island', 'yard-plains'] }],
  ['lodestoneBaubleSelection none chosen', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":2}},"error":"The targeted player is no longer in the game."},{"do":"chooseObjects","chooser":"you","bind":"baubleLands","min":0,"max":4,"prompt":"Choose up to four basic land cards from that player’s graveyard and put them on top of their library in any order.","from":{"cards":{"player":{"seat":2},"zones":[{"zone":"graveyard","where":{"supertypes":["Basic"],"types":["Land"]}}]}}},{"do":"forEach","entries":"baubleLands","bind":"baubleLand","body":[{"op":"mark","mark":"graveyardCardPutOnLibraryTop","cardFrom":"baubleLand"}]},{"do":"delayedTrigger","label":"Test Source's delayed draw","when":{"events":["turn-upkeep-begins"]},"program":[{"op":"draw","players":{"seat":2},"amount":1}]}]}, (t) => { t.seats[1].graveyardCards.push(card('yard-plains', 'Plains', 'Basic Land — Plains', { ownerSeatId: 2 }), card('yard-island', 'Island', 'Basic Land — Island', { ownerSeatId: 2 }), card('yard-dual', 'Dual', 'Land — Plains Island', { ownerSeatId: 2 })) }, { cardIds: [] }],
  ['lodestoneBaubleSelection no basics', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":2}},"error":"The targeted player is no longer in the game."},{"do":"chooseObjects","chooser":"you","bind":"baubleLands","min":0,"max":4,"prompt":"Choose up to four basic land cards from that player’s graveyard and put them on top of their library in any order.","from":{"cards":{"player":{"seat":2},"zones":[{"zone":"graveyard","where":{"supertypes":["Basic"],"types":["Land"]}}]}}},{"do":"forEach","entries":"baubleLands","bind":"baubleLand","body":[{"op":"mark","mark":"graveyardCardPutOnLibraryTop","cardFrom":"baubleLand"}]},{"do":"delayedTrigger","label":"Test Source's delayed draw","when":{"events":["turn-upkeep-begins"]},"program":[{"op":"draw","players":{"seat":2},"amount":1}]}]}],
  ['jesterMaskExchange search stage', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":2}},"error":"The targeted player is no longer in the game."},{"op":"bindNumber","bind":"maskCount","amount":1},{"do":"if","condition":{"not":{"fact":"librarySearchProhibited"}},"then":[{"do":"chooseObjects","chooser":"you","bind":"maskSearch","count":{"boundNumber":"maskCount"},"prompt":"Choose cards from that player's library to put into their hand.","from":{"cards":{"player":{"seat":2},"zones":[{"zone":"library","top":500}]}}},{"do":"forEach","entries":"maskSearch","bind":"maskFound","body":[{"op":"mark","mark":"libraryCardToHand","cardFrom":"maskFound"}]}]},{"op":"shuffle","players":{"seat":2}}]}, (t) => { for (const id of ['lib-a', 'lib-b', 'lib-c']) t.seats[1].mainDeck.push(card(id, 'Card ' + id, 'Instant', { ownerSeatId: 2 })) }, { cardIds: ['lib-b'] }],
  ['jesterMaskExchange empty hand', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":2}},"error":"The targeted player is no longer in the game."},{"op":"bindNumber","bind":"maskCount","amount":{"handSize":{"seat":2}}},{"do":"if","condition":{"compare":{"boundNumber":"maskCount"},"is":"gt","to":0},"then":[{"do":"chooseObjects","chooser":{"seat":2},"all":true,"prompt":"Your hand.","bind":"maskHand","from":{"cards":{"player":{"seat":2},"zones":[{"zone":"hand"}]}}},{"do":"orderObjects","chooser":{"seat":2},"objects":"maskHand","bind":"maskOrder","prompt":"Put your hand on top of your library in this order; the last card ends up on top."},{"do":"forEach","entries":"maskOrder","bind":"maskCard","body":[{"op":"mark","mark":"handCardPutOnLibraryTop","cardFrom":"maskCard"}]}]},{"do":"if","condition":{"not":{"fact":"librarySearchProhibited"}},"then":[{"do":"chooseObjects","chooser":"you","bind":"maskSearch","count":{"boundNumber":"maskCount"},"prompt":"Choose cards from that player's library to put into their hand.","from":{"cards":{"player":{"seat":2},"zones":[{"zone":"library","top":500}]}}},{"do":"forEach","entries":"maskSearch","bind":"maskFound","body":[{"op":"mark","mark":"libraryCardToHand","cardFrom":"maskFound"}]}]},{"op":"shuffle","players":{"seat":2}}]}, (t) => { t.seats[1].handCards.length = 0; for (const id of ['lib-a', 'lib-b', 'lib-c']) t.seats[1].mainDeck.push(card(id, 'Card ' + id, 'Instant', { ownerSeatId: 2 })) }],
  ['grinningTotemSearch choose', {"type":"effectProgram","program":[{"do":"require","condition":{"all":[{"playerExists":{"seat":2}},{"playerExists":"you"}]},"error":"The target player’s library is unavailable."},{"do":"if","condition":{"fact":"librarySearchProhibited"},"then":[{"op":"shuffle","players":{"seat":2}}],"else":[{"do":"if","condition":{"compare":{"librarySize":{"seat":2}},"is":"gt","to":0},"then":[{"do":"chooseOption","chooser":"you","bind":"totemCard","prompt":"Choose a card from the target player's library to exile with {source}, or decline to find one.","from":{"cards":{"player":{"seat":2},"zones":[{"zone":"library","top":500}],"decline":"Decline to find a card"}}},{"do":"if","condition":{"bound":"totemCard"},"then":[{"op":"mark","mark":"grinningTotemExiled","cardFrom":"totemCard"}]},{"op":"shuffle","players":{"seat":2}}]}]}]}, (t) => { for (const id of ['lib-a', 'lib-b', 'lib-c']) t.seats[1].mainDeck.push(card(id, 'Card ' + id, 'Instant', { ownerSeatId: 2 })) }, 'lib-b'],
  ['grinningTotemSearch decline', {"type":"effectProgram","program":[{"do":"require","condition":{"all":[{"playerExists":{"seat":2}},{"playerExists":"you"}]},"error":"The target player’s library is unavailable."},{"do":"if","condition":{"fact":"librarySearchProhibited"},"then":[{"op":"shuffle","players":{"seat":2}}],"else":[{"do":"if","condition":{"compare":{"librarySize":{"seat":2}},"is":"gt","to":0},"then":[{"do":"chooseOption","chooser":"you","bind":"totemCard","prompt":"Choose a card from the target player's library to exile with {source}, or decline to find one.","from":{"cards":{"player":{"seat":2},"zones":[{"zone":"library","top":500}],"decline":"Decline to find a card"}}},{"do":"if","condition":{"bound":"totemCard"},"then":[{"op":"mark","mark":"grinningTotemExiled","cardFrom":"totemCard"}]},{"op":"shuffle","players":{"seat":2}}]}]}]}, (t) => { for (const id of ['lib-a', 'lib-b', 'lib-c']) t.seats[1].mainDeck.push(card(id, 'Card ' + id, 'Instant', { ownerSeatId: 2 })) }, 'decline'],
  ['grinningTotemSearch empty library', {"type":"effectProgram","program":[{"do":"require","condition":{"all":[{"playerExists":{"seat":2}},{"playerExists":"you"}]},"error":"The target player’s library is unavailable."},{"do":"if","condition":{"fact":"librarySearchProhibited"},"then":[{"op":"shuffle","players":{"seat":2}}],"else":[{"do":"if","condition":{"compare":{"librarySize":{"seat":2}},"is":"gt","to":0},"then":[{"do":"chooseOption","chooser":"you","bind":"totemCard","prompt":"Choose a card from the target player's library to exile with {source}, or decline to find one.","from":{"cards":{"player":{"seat":2},"zones":[{"zone":"library","top":500}],"decline":"Decline to find a card"}}},{"do":"if","condition":{"bound":"totemCard"},"then":[{"op":"mark","mark":"grinningTotemExiled","cardFrom":"totemCard"}]},{"op":"shuffle","players":{"seat":2}}]}]}]}, (t) => { t.seats[1].mainDeck.length = 0 }],
  ['putHandCardsOnLibraryTopChoice one', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The player ordering cards on top of the library is no longer in the game."},{"do":"chooseObjects","chooser":"you","bind":"topCards","min":1,"max":1,"prompt":"Choose a card from your hand to put on top of your library.","from":{"cards":{"player":"you","zones":[{"zone":"hand"}]}}},{"do":"orderObjects","chooser":"you","objects":"topCards","bind":"topOrder","prompt":"Put these cards on top of your library in this order; the last card ends up on top."},{"do":"forEach","entries":"topOrder","bind":"topCard","body":[{"op":"mark","mark":"handCardPutOnLibraryTop","cardFrom":"topCard"}]}]}, (t) => { t.stack.kind = 'activatedAbility' }, { cardIds: ['h2'] }],
  ['putHandCardsOnLibraryTopChoice empty hand', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The player ordering cards on top of the library is no longer in the game."},{"do":"chooseObjects","chooser":"you","bind":"topCards","min":2,"max":2,"prompt":"Choose 2 cards from your hand to put on top of your library.","from":{"cards":{"player":"you","zones":[{"zone":"hand"}]}}},{"do":"orderObjects","chooser":"you","objects":"topCards","bind":"topOrder","prompt":"Put these cards on top of your library in this order; the last card ends up on top."},{"do":"forEach","entries":"topOrder","bind":"topCard","body":[{"op":"mark","mark":"handCardPutOnLibraryTop","cardFrom":"topCard"}]}]}, (t) => { t.seats[0].handCards.length = 0 }],
  ['proteusStaffReveal creature on top', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":1}},"error":"The targeted creature’s controller library is unavailable."},{"op":"bindNumber","bind":"revealedCount","amount":{"cardsUntilType":{"player":{"seat":1},"type":"Creature"}}},{"do":"chooseObjects","chooser":{"seat":1},"all":true,"prompt":"The revealed cards.","bind":"revealedRest","from":{"cards":{"player":{"seat":1},"zones":[{"zone":"library","top":{"boundNumber":"revealedCount"},"where":{"not":{"types":["Creature"]}}}]}}},{"op":"mark","mark":"revealedUntilCreatureOntoBattlefield","player":{"seat":1}},{"do":"if","condition":{"compare":{"boundCards":"revealedRest"},"is":"gte","to":2},"then":[{"do":"orderObjects","chooser":{"seat":1},"objects":"revealedRest","bind":"restOrder","prompt":"Put the revealed cards on the bottom of your library in this order; the last card ends up on the bottom."},{"do":"forEach","entries":"restOrder","bind":"restCard","body":[{"op":"mark","mark":"libraryCardToBottom","cardFrom":"restCard"}]}]}]}, (t) => { t.seats[0].mainDeck.push(card('lib-bolt', 'Lib Bolt', 'Instant'), card('lib-bear', 'Lib Bear', 'Creature — Bear')) }],
  ['proteusStaffReveal one above creature', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":1}},"error":"The targeted creature’s controller library is unavailable."},{"op":"bindNumber","bind":"revealedCount","amount":{"cardsUntilType":{"player":{"seat":1},"type":"Creature"}}},{"do":"chooseObjects","chooser":{"seat":1},"all":true,"prompt":"The revealed cards.","bind":"revealedRest","from":{"cards":{"player":{"seat":1},"zones":[{"zone":"library","top":{"boundNumber":"revealedCount"},"where":{"not":{"types":["Creature"]}}}]}}},{"op":"mark","mark":"revealedUntilCreatureOntoBattlefield","player":{"seat":1}},{"do":"if","condition":{"compare":{"boundCards":"revealedRest"},"is":"gte","to":2},"then":[{"do":"orderObjects","chooser":{"seat":1},"objects":"revealedRest","bind":"restOrder","prompt":"Put the revealed cards on the bottom of your library in this order; the last card ends up on the bottom."},{"do":"forEach","entries":"restOrder","bind":"restCard","body":[{"op":"mark","mark":"libraryCardToBottom","cardFrom":"restCard"}]}]}]}, (t) => { t.seats[0].mainDeck.push(card('lib-bear', 'Lib Bear', 'Creature — Bear'), card('lib-bolt', 'Lib Bolt', 'Instant')) }],
  ['proteusStaffReveal no creature', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":1}},"error":"The targeted creature’s controller library is unavailable."},{"op":"bindNumber","bind":"revealedCount","amount":{"cardsUntilType":{"player":{"seat":1},"type":"Creature"}}},{"do":"chooseObjects","chooser":{"seat":1},"all":true,"prompt":"The revealed cards.","bind":"revealedRest","from":{"cards":{"player":{"seat":1},"zones":[{"zone":"library","top":{"boundNumber":"revealedCount"},"where":{"not":{"types":["Creature"]}}}]}}},{"op":"mark","mark":"revealedUntilCreatureOntoBattlefield","player":{"seat":1}},{"do":"if","condition":{"compare":{"boundCards":"revealedRest"},"is":"gte","to":2},"then":[{"do":"orderObjects","chooser":{"seat":1},"objects":"revealedRest","bind":"restOrder","prompt":"Put the revealed cards on the bottom of your library in this order; the last card ends up on the bottom."},{"do":"forEach","entries":"restOrder","bind":"restCard","body":[{"op":"mark","mark":"libraryCardToBottom","cardFrom":"restCard"}]}]}]}, (t) => { t.seats[0].mainDeck.length = 0; t.seats[0].mainDeck.push(card('lib-bolt', 'Lib Bolt', 'Instant')) }],
  ['creditVoucherExchange two', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The player choosing cards for Credit Voucher is no longer in the game."},{"do":"chooseObjects","chooser":"you","bind":"voucherCards","min":0,"max":100,"prompt":"Choose any number of cards from your hand to shuffle into your library. Then draw that many cards.","from":{"cards":{"player":"you","zones":[{"zone":"hand"}]}}},{"do":"if","condition":{"bound":"voucherCards"},"then":[{"do":"forEach","entries":"voucherCards","bind":"voucherCard","body":[{"op":"mark","mark":"handCardPutOnLibraryTop","cardFrom":"voucherCard"}]},{"op":"shuffle","players":"you"},{"op":"draw","players":"you","amount":{"boundCards":"voucherCards"}}]}]}, (t) => { t.stack.kind = 'activatedAbility' }, { cardIds: ['h1', 'h3'] }],
  ['creditVoucherExchange none', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The player choosing cards for Credit Voucher is no longer in the game."},{"do":"chooseObjects","chooser":"you","bind":"voucherCards","min":0,"max":100,"prompt":"Choose any number of cards from your hand to shuffle into your library. Then draw that many cards.","from":{"cards":{"player":"you","zones":[{"zone":"hand"}]}}},{"do":"if","condition":{"bound":"voucherCards"},"then":[{"do":"forEach","entries":"voucherCards","bind":"voucherCard","body":[{"op":"mark","mark":"handCardPutOnLibraryTop","cardFrom":"voucherCard"}]},{"op":"shuffle","players":"you"},{"op":"draw","players":"you","amount":{"boundCards":"voucherCards"}}]}]}, (t) => { t.stack.kind = 'activatedAbility' }, { cardIds: [] }],
  ['creditVoucherExchange empty hand', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The player choosing cards for Credit Voucher is no longer in the game."},{"do":"chooseObjects","chooser":"you","bind":"voucherCards","min":0,"max":100,"prompt":"Choose any number of cards from your hand to shuffle into your library. Then draw that many cards.","from":{"cards":{"player":"you","zones":[{"zone":"hand"}]}}},{"do":"if","condition":{"bound":"voucherCards"},"then":[{"do":"forEach","entries":"voucherCards","bind":"voucherCard","body":[{"op":"mark","mark":"handCardPutOnLibraryTop","cardFrom":"voucherCard"}]},{"op":"shuffle","players":"you"},{"op":"draw","players":"you","amount":{"boundCards":"voucherCards"}}]}]}, (t) => { t.stack.kind = 'activatedAbility'; t.seats[0].handCards.length = 0 }],
  ['druidicSatchelReveal creature', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top card of the library.","bind":"top","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1}]}}},{"do":"if","condition":{"bound":"top"},"then":[{"op":"mark","mark":"topCardRevealed","player":"you"},{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"types":["Creature"]}}},"then":[{"op":"createTokens","amount":1,"token":{"name":"Saproling","typeLine":"Token Creature — Saproling","power":1,"toughness":1,"colors":["G"],"keywords":[],"oracleText":""}}],"else":[{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"types":["Land"]}}},"then":[{"op":"mark","mark":"libraryCardOntoBattlefield","cardFrom":"top"}],"else":[{"op":"gainLife","players":"you","amount":2}]}]}]}]}, (t) => { t.seats[0].mainDeck.length = 0; t.seats[0].mainDeck.push(card('lib-elf', 'Lib Elf', 'Creature — Elf')) }],
  ['druidicSatchelReveal land', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top card of the library.","bind":"top","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1}]}}},{"do":"if","condition":{"bound":"top"},"then":[{"op":"mark","mark":"topCardRevealed","player":"you"},{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"types":["Creature"]}}},"then":[{"op":"createTokens","amount":1,"token":{"name":"Saproling","typeLine":"Token Creature — Saproling","power":1,"toughness":1,"colors":["G"],"keywords":[],"oracleText":""}}],"else":[{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"types":["Land"]}}},"then":[{"op":"mark","mark":"libraryCardOntoBattlefield","cardFrom":"top"}],"else":[{"op":"gainLife","players":"you","amount":2}]}]}]}]}, (t) => { t.seats[0].mainDeck.length = 0; t.seats[0].mainDeck.push(card('lib-forest', 'Forest', 'Basic Land — Forest')) }],
  ['druidicSatchelReveal other', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top card of the library.","bind":"top","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1}]}}},{"do":"if","condition":{"bound":"top"},"then":[{"op":"mark","mark":"topCardRevealed","player":"you"},{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"types":["Creature"]}}},"then":[{"op":"createTokens","amount":1,"token":{"name":"Saproling","typeLine":"Token Creature — Saproling","power":1,"toughness":1,"colors":["G"],"keywords":[],"oracleText":""}}],"else":[{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"types":["Land"]}}},"then":[{"op":"mark","mark":"libraryCardOntoBattlefield","cardFrom":"top"}],"else":[{"op":"gainLife","players":"you","amount":2}]}]}]}]}, (t) => { t.seats[0].mainDeck.length = 0; t.seats[0].mainDeck.push(card('lib-bolt', 'Lib Bolt', 'Instant')) }],
  ['druidicSatchelReveal deeper library', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top card of the library.","bind":"top","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1}]}}},{"do":"if","condition":{"bound":"top"},"then":[{"op":"mark","mark":"topCardRevealed","player":"you"},{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"types":["Creature"]}}},"then":[{"op":"createTokens","amount":1,"token":{"name":"Saproling","typeLine":"Token Creature — Saproling","power":1,"toughness":1,"colors":["G"],"keywords":[],"oracleText":""}}],"else":[{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"types":["Land"]}}},"then":[{"op":"mark","mark":"libraryCardOntoBattlefield","cardFrom":"top"}],"else":[{"op":"gainLife","players":"you","amount":2}]}]}]}]}],
  ['upkeepLifeOrReturnPermanent pay', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":2}},"error":"The player resolving the upkeep choice is no longer in the game."},{"do":"if","condition":{"exists":{"controller":{"seat":2}}},"then":[{"do":"if","condition":{"compare":{"lifeTotal":{"seat":2}},"is":"gte","to":2},"then":[{"do":"chooseOption","chooser":{"seat":2},"bind":"upkeepChoice","prompt":"Pay 2 life, or return a permanent you control to its owner's hand.","from":{"cards":{"player":{"seat":2},"zones":[{"zone":"battlefield","label":"Return"}],"first":[{"value":"pay","label":"Pay 2 life"}]}}}],"else":[{"do":"chooseOption","chooser":{"seat":2},"bind":"upkeepChoice","prompt":"Pay 2 life, or return a permanent you control to its owner's hand.","from":{"cards":{"player":{"seat":2},"zones":[{"zone":"battlefield","label":"Return"}]}}}]},{"do":"if","condition":{"chosen":"upkeepChoice","value":"pay"},"then":[{"op":"loseLife","players":{"seat":2},"amount":2}],"else":[{"op":"mark","mark":"permanentReturnedToOwnersHand","cardFrom":"upkeepChoice"}]}]}]}, undefined, 'pay'],
  ['upkeepLifeOrReturnPermanent return', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":2}},"error":"The player resolving the upkeep choice is no longer in the game."},{"do":"if","condition":{"exists":{"controller":{"seat":2}}},"then":[{"do":"if","condition":{"compare":{"lifeTotal":{"seat":2}},"is":"gte","to":2},"then":[{"do":"chooseOption","chooser":{"seat":2},"bind":"upkeepChoice","prompt":"Pay 2 life, or return a permanent you control to its owner's hand.","from":{"cards":{"player":{"seat":2},"zones":[{"zone":"battlefield","label":"Return"}],"first":[{"value":"pay","label":"Pay 2 life"}]}}}],"else":[{"do":"chooseOption","chooser":{"seat":2},"bind":"upkeepChoice","prompt":"Pay 2 life, or return a permanent you control to its owner's hand.","from":{"cards":{"player":{"seat":2},"zones":[{"zone":"battlefield","label":"Return"}]}}}]},{"do":"if","condition":{"chosen":"upkeepChoice","value":"pay"},"then":[{"op":"loseLife","players":{"seat":2},"amount":2}],"else":[{"op":"mark","mark":"permanentReturnedToOwnersHand","cardFrom":"upkeepChoice"}]}]}]}, undefined, 'elf'],
  ['upkeepLifeOrReturnPermanent no permanents', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":3}},"error":"The player resolving the upkeep choice is no longer in the game."},{"do":"if","condition":{"exists":{"controller":{"seat":3}}},"then":[{"do":"if","condition":{"compare":{"lifeTotal":{"seat":3}},"is":"gte","to":2},"then":[{"do":"chooseOption","chooser":{"seat":3},"bind":"upkeepChoice","prompt":"Pay 2 life, or return a permanent you control to its owner's hand.","from":{"cards":{"player":{"seat":3},"zones":[{"zone":"battlefield","label":"Return"}],"first":[{"value":"pay","label":"Pay 2 life"}]}}}],"else":[{"do":"chooseOption","chooser":{"seat":3},"bind":"upkeepChoice","prompt":"Pay 2 life, or return a permanent you control to its owner's hand.","from":{"cards":{"player":{"seat":3},"zones":[{"zone":"battlefield","label":"Return"}]}}}]},{"do":"if","condition":{"chosen":"upkeepChoice","value":"pay"},"then":[{"op":"loseLife","players":{"seat":3},"amount":2}],"else":[{"op":"mark","mark":"permanentReturnedToOwnersHand","cardFrom":"upkeepChoice"}]}]}]}],
  ['returnGhostVacuumCreatures', { type: 'effectProgram', program: [{ op: 'mark', mark: 'linkedExiledCreaturesReturnedAsSpirits' }] }, (t) => { t.seats[1].exileCards.push(card('vac-bear', 'Vac Bear', 'Creature — Bear', { ownerSeatId: 2, exiledWithCardId: 'source' }), card('vac-bolt', 'Vac Bolt', 'Instant', { ownerSeatId: 2, exiledWithCardId: 'source' }), card('vac-plain', 'Plain', 'Creature', { ownerSeatId: 2, exiledWithCardId: 'source' })) }],
  ['returnGhostVacuumCreatures none', { type: 'effectProgram', program: [{ op: 'mark', mark: 'linkedExiledCreaturesReturnedAsSpirits' }] }],
  ['transferEquipmentUnlessSubtype move', {"type":"effectProgram","program":[{"op":"mark","mark":"equipmentToTargetControllerUnlessSourceSubtype","data":{"equipmentCardId":"golem","targetCardId":"elf","unlessSubtype":"Goblin"}}]}],
  ['transferEquipmentUnlessSubtype has subtype', {"type":"effectProgram","program":[{"op":"mark","mark":"equipmentToTargetControllerUnlessSourceSubtype","data":{"equipmentCardId":"golem","targetCardId":"elf","unlessSubtype":"Goblin"}}]}, (t) => { t.stack.cardSnapshot = { ...t.stack.cardSnapshot, type_line: 'Creature — Goblin' } }],
  ['transferEquipmentUnlessSubtype same controller', {"type":"effectProgram","program":[{"op":"mark","mark":"equipmentToTargetControllerUnlessSourceSubtype","data":{"equipmentCardId":"golem","targetCardId":"bear","unlessSubtype":"Goblin"}}]}],
  ['gateToAfterlifeSearch hand only', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The player searching for God-Pharaoh's Gift is no longer in the game."},{"do":"chooseOption","chooser":"you","bind":"gift","prompt":"Choose God-Pharaoh’s Gift from your hand, graveyard, or library.","from":{"cards":{"player":"you","zones":[{"zone":"hand","where":{"name":"God-Pharaoh's Gift"},"label":"From hand:"},{"zone":"graveyard","where":{"name":"God-Pharaoh's Gift","token":false},"label":"From graveyard:"},{"zone":"library","top":500,"where":{"name":"God-Pharaoh's Gift"},"label":"From library:"}]}}},{"op":"mark","mark":"ownCardOntoBattlefield","cardFrom":"gift"}]}, (t) => { t.stack.cardSnapshot = { ...t.stack.cardSnapshot, name: 'Gate to the Afterlife' }; t.seats[0].handCards.push(card('gift-hand', "God-Pharaoh's Gift", 'Artifact')) }],
  ['gateToAfterlifeSearch library', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The player searching for God-Pharaoh's Gift is no longer in the game."},{"do":"chooseOption","chooser":"you","bind":"gift","prompt":"Choose God-Pharaoh’s Gift from your hand, graveyard, or library.","from":{"cards":{"player":"you","zones":[{"zone":"hand","where":{"name":"God-Pharaoh's Gift"},"label":"From hand:"},{"zone":"graveyard","where":{"name":"God-Pharaoh's Gift","token":false},"label":"From graveyard:"},{"zone":"library","top":500,"where":{"name":"God-Pharaoh's Gift"},"label":"From library:"}]}}},{"op":"mark","mark":"ownCardOntoBattlefield","cardFrom":"gift"}]}, (t) => { t.stack.cardSnapshot = { ...t.stack.cardSnapshot, name: 'Gate to the Afterlife' }; t.seats[0].handCards.push(card('gift-hand', "God-Pharaoh's Gift", 'Artifact')); t.seats[0].mainDeck.unshift(card('gift-lib', "God-Pharaoh's Gift", 'Artifact')) }, 'gift-lib'],
  ['gateToAfterlifeSearch none', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The player searching for God-Pharaoh's Gift is no longer in the game."},{"do":"chooseOption","chooser":"you","bind":"gift","prompt":"Choose God-Pharaoh’s Gift from your hand, graveyard, or library.","from":{"cards":{"player":"you","zones":[{"zone":"hand","where":{"name":"God-Pharaoh's Gift"},"label":"From hand:"},{"zone":"graveyard","where":{"name":"God-Pharaoh's Gift","token":false},"label":"From graveyard:"},{"zone":"library","top":500,"where":{"name":"God-Pharaoh's Gift"},"label":"From library:"}]}}},{"op":"mark","mark":"ownCardOntoBattlefield","cardFrom":"gift"}]}],
  ['rollD10ReturnLinkedExileChoice', {"type":"effectProgram","program":[{"op":"rollDie","sides":10,"bind":"roll"},{"do":"chooseObjects","chooser":"you","bind":"bagCards","min":0,"upTo":{"boundNumber":"roll"},"number":{"boundNumber":"roll"},"prompt":"Choose up to {n} cards exiled with Bag of Devouring to return to their owners' hands.","from":{"cards":{"zones":[{"zone":"exile","where":{"token":false,"exiledWithSource":true}}]}}},{"do":"forEach","entries":"bagCards","bind":"bagCard","body":[{"op":"mark","mark":"linkedExileCardReturnedToHand","cardFrom":"bagCard"}]}]}, (t) => { t.stack.kind = 'activatedAbility'; t.seats[1].exileCards.push(card('bag-bear', 'Bag Bear', 'Creature — Bear', { ownerSeatId: 2, exiledWithCardId: 'source' })) }, { cardIds: ['bag-bear'] }],
  ['returnCommandersAndShuffleGraveyard', {
    type: 'effectProgram',
    program: [
      {
        op: 'mark',
        mark: 'commandersReturnedAndGraveyardShuffled',
        player: 'you',
        error: 'The ability controller cannot return commanders and shuffle their graveyard.',
      },
    ],
  }, (t) => { const commander = card('cmd', 'Commander', 'Legendary Creature — Elf'); t.seats[0].commanderCard = commander; t.seats[0].graveyardCards.push({ ...commander }, card('gy-bolt', 'Gy Bolt', 'Instant')) }],
  ['returnCommandersAndShuffleGraveyard command zone', {
    type: 'effectProgram',
    program: [
      {
        op: 'mark',
        mark: 'commandersReturnedAndGraveyardShuffled',
        player: 'you',
        error: 'The ability controller cannot return commanders and shuffle their graveyard.',
      },
    ],
  }, (t) => { t.seats[0].commanderCard = card('cmd', 'Commander', 'Legendary Creature — Elf'); t.seats[0].graveyardCards.push(card('gy-bolt', 'Gy Bolt', 'Instant')) }],
  ['suspendGraveyardCardWithTwoTimeCounters', {"type":"effectProgram","program":[{"op":"mark","mark":"graveyardCardSuspendedWithTwoTimeCounters","card":"gy-bolt"}]}, (t) => { t.seats[0].graveyardCards.push(card('gy-bolt', 'Gy Bolt', 'Instant')) }],
  ['suspendGraveyardCardWithTwoTimeCounters land', {"type":"effectProgram","program":[{"op":"mark","mark":"graveyardCardSuspendedWithTwoTimeCounters","card":"gy-land"}]}, (t) => { t.seats[0].graveyardCards.push(card('gy-land', 'Gy Land', 'Land')) }],
  ['exchangeControlAndDestroyAttachedAuras', {"type":"effectProgram","program":[{"op":"mark","mark":"controlExchangedAndAttachedAurasDestroyed","data":{"firstCardId":"bear","secondCardId":"elf"}}]}, (t) => { t.seats[1].battlefieldCards.push(card('aura', 'Aura', 'Enchantment — Aura', { ownerSeatId: 2, attachedToCardId: 'bear' })) }],
  ['exchangeControlAndDestroyAttachedAuras no shared type', {"type":"effectProgram","program":[{"op":"mark","mark":"controlExchangedAndAttachedAurasDestroyed","data":{"firstCardId":"forest","secondCardId":"elf"}}]}],
  ['exileCreatureAndAurasWithTawnosCoffin', {
    type: 'effectProgram',
    program: [{ op: 'mark', mark: 'creatureAndAurasExiledWithCounters', card: 'elf' }],
  }, (t) => { const elf = t.seats[1].battlefieldCards.find((c) => c.id === 'elf'); elf.plusOneCounters = 2; t.seats[0].battlefieldCards.push(card('aura', 'Aura', 'Enchantment — Aura', { attachedToCardId: 'elf' })) }],
  ['exileCreatureAndAurasWithTawnosCoffin not a creature', {
    type: 'effectProgram',
    program: [{ op: 'mark', mark: 'creatureAndAurasExiledWithCounters', card: 'forest' }],
  }],
  ['returnTawnosCoffinExiledCards', { type: 'effectProgram', program: [{ op: 'mark', mark: 'creatureAndAurasReturnedWithCounters' }] }, (t) => { t.seats[1].exileCards.push(card('coffin-elf', 'Coffin Elf', 'Creature — Elf', { ownerSeatId: 2, exiledWithCardId: 'source', tawnosCoffinCounters: { '+1/+1': 2 }, tawnosCoffinAuraCardIds: ['coffin-aura'] })); t.seats[0].exileCards.push(card('coffin-aura', 'Coffin Aura', 'Enchantment — Aura', { exiledWithCardId: 'source' })) }],
  ['returnTawnosCoffinExiledCards none', { type: 'effectProgram', program: [{ op: 'mark', mark: 'creatureAndAurasReturnedWithCounters' }] }],
  ['copyAttachedCreatureAsTarget', {
    type: 'effectProgram',
    program: [{ op: 'mark', mark: 'attachedCreatureCopiesControlledCreature', card: 'golem' }],
  }, (t) => { t.seats[0].battlefieldCards.find((c) => c.id === 'source').attachedToCardId = 'bear' }],
  ['copyAttachedCreatureAsTarget opponent creature', {
    type: 'effectProgram',
    program: [{ op: 'mark', mark: 'attachedCreatureCopiesControlledCreature', card: 'elf' }],
  }, (t) => { t.seats[0].battlefieldCards.find((c) => c.id === 'source').attachedToCardId = 'bear' }],
  ['copyAttachedCreatureFromLinkedExile', { type: 'effectProgram', program: [{ op: 'mark', mark: 'attachedCreatureCopiesLinkedExile' }] }, (t) => { t.seats[0].battlefieldCards.find((c) => c.id === 'source').attachedToCardId = 'bear'; t.seats[1].exileCards.push(card('linked-dragon', 'Linked Dragon', 'Creature — Dragon', { ownerSeatId: 2, exiledWithCardId: 'source', power: '4', toughness: '4' })) }],
  ['switchBlockAssignments', {"type":"effectProgram","program":[{"op":"mark","mark":"blockAssignmentsSwitched","data":{"firstCardId":"elf","secondCardId":"elf2"}}]}, (t) => { t.seats[1].battlefieldCards.push(card('elf2', 'Elf Two', 'Creature — Elf', { ownerSeatId: 2 })); t.turnState.attackers = [{ cardId: 'bear', defenderSeatId: 2 }, { cardId: 'golem', defenderSeatId: 2 }]; t.turnState.blockers = [{ cardId: 'elf', attackerId: 'bear' }, { cardId: 'elf2', attackerId: 'golem' }] }],
  ['grantLoyaltyAbilityExtraActivation', {
    type: 'effectProgram',
    program: [
      {
        op: 'mark',
        mark: 'loyaltyAbilityExtraActivationGranted',
        player: 'you',
        error: 'The planeswalker controller or current turn is unavailable.',
      },
    ],
  }, (t) => { t.seats[0].battlefieldCards.push(card('pw', 'Walker', 'Legendary Planeswalker — Jace')) }],
  ['unearth', {"type":"effectProgram","program":[{"op":"mark","mark":"unearthed","card":"gy-bear"}]}, (t) => { t.seats[0].graveyardCards.push(card('gy-bear', 'Gy Bear', 'Creature — Bear')) }],
  ['unearth with haste', {"type":"effectProgram","program":[{"op":"mark","mark":"unearthed","card":"gy-bear"}]}, (t) => { t.seats[0].graveyardCards.push(card('gy-bear', 'Gy Bear', 'Creature — Bear', { keywords: ['Haste'] })) }],
  ['exileUnearthed', {"type":"effectProgram","program":[{"op":"mark","mark":"unearthedExiled","card":"bear"}]}, (t) => { Object.assign(t.seats[0].battlefieldCards.find((c) => c.id === 'bear'), { unearthThisTurn: true, unearthGrantedHaste: true, keywords: ['Haste'] }) }],
  ['exileUnearthed not unearthed', {"type":"effectProgram","program":[{"op":"mark","mark":"unearthedExiled","card":"bear"}]}],
  ['ninjutsuPutCreature', {"type":"effectProgram","program":[{"op":"mark","mark":"ninjutsuCreatureEntered","card":"ninja","data":{"defenderSeatId":2,"x":10,"y":20}}]}, (t) => { t.seats[0].handCards.push(card('ninja', 'Ninja', 'Creature — Human Ninja')) }],
  ['ninjutsuPutCreature from commander', {"type":"effectProgram","program":[{"op":"mark","mark":"ninjutsuCreatureEntered","card":"cmd-ninja","data":{"defenderSeatId":2,"x":10,"y":20,"fromCommander":true}}]}, (t) => { t.seats[0].commanderCard = card('cmd-ninja', 'Commander Ninja', 'Legendary Creature — Ninja') }],
  ['coercivePortalVoteResult carnage', {"type":"effectProgram","bindings":{"vote":{"votes":[{"seatId":1,"choice":"Carnage"},{"seatId":2,"choice":"Carnage"},{"seatId":3,"choice":"Homage"}]}},"program":[{"do":"if","condition":{"compare":{"votes":{"binding":"vote","choice":"Carnage"}},"is":"gt","to":{"votes":{"binding":"vote","choice":"Homage"}}},"then":[{"op":"sacrifice","objects":{"source":true}},{"op":"destroy","objects":{"all":{"not":{"typeLineHas":"Land"}}}}],"else":[{"op":"draw","players":"you","amount":1}]}]}],
  ['coercivePortalVoteResult homage', {"type":"effectProgram","bindings":{"vote":{"votes":[{"seatId":1,"choice":"Carnage"},{"seatId":2,"choice":"Homage"}]}},"program":[{"do":"if","condition":{"compare":{"votes":{"binding":"vote","choice":"Carnage"}},"is":"gt","to":{"votes":{"binding":"vote","choice":"Homage"}}},"then":[{"op":"sacrifice","objects":{"source":true}},{"op":"destroy","objects":{"all":{"not":{"typeLineHas":"Land"}}}}],"else":[{"op":"draw","players":"you","amount":1}]}]}],
  ['imprintColorlessCardFromHand', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"imprinted","prompt":"You may exile a card from your hand (Imprint).","from":{"cards":{"player":"you","decline":"Decline","zones":[{"zone":"hand","where":{"colorless":true,"manaValueAtLeast":7},"label":"Exile"}]}}},{"op":"mark","mark":"cardImprintedFromHand","cardFrom":"imprinted"}]}, (t) => { t.seats[0].handCards.push(card('eldrazi', 'Big Eldrazi', 'Creature — Eldrazi', { cmc: 8 })) }, 'eldrazi'],
  ['imprintNonArtifactNonlandCardFromHand', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"imprinted","prompt":"You may exile a card from your hand (Imprint).","from":{"cards":{"player":"you","decline":"Decline","zones":[{"zone":"hand","where":{"not":{"anyOf":[{"typeLineHas":"Artifact"},{"typeLineHas":"Land"}]}},"label":"Exile"}]}}},{"op":"mark","mark":"cardImprintedFromHand","cardFrom":"imprinted","data":{"recordOnSource":true}}]}, (t) => { t.seats[0].handCards.push(card('bolt', 'Bolt', 'Instant', { colors: ['R'] })) }, 'bolt'],
  ['imprintCreatureCardFromHandChoice decline', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"imprinted","prompt":"You may exile a card from your hand (Imprint).","from":{"cards":{"player":"you","decline":"Decline","zones":[{"zone":"hand","where":{"typeLineHas":"Creature"},"label":"Exile"}]}}},{"op":"mark","mark":"cardImprintedFromHand","cardFrom":"imprinted","data":{"recordOnSource":true}}]}, (t) => { t.seats[0].handCards.push(card('hand-bear', 'Hand Bear', 'Creature — Bear')) }, 'decline'],
  ['imprintInstantFromHandChoice none', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"imprinted","prompt":"You may exile a card from your hand (Imprint).","from":{"cards":{"player":"you","decline":"Decline","zones":[{"zone":"hand","where":{"typeLineHas":"Instant"},"label":"Exile"}]}}},{"op":"mark","mark":"cardImprintedFromHand","cardFrom":"imprinted","data":{"recordOnSource":true}}]}, (t) => { t.seats[0].handCards = t.seats[0].handCards.filter((c) => c.type_line !== 'Instant') }],
  ['sacrificeOtherPermanentThenDrawChoice sacrifice', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"sawPick","prompt":"You may sacrifice a permanent other than the equipped creature or this Equipment.","from":{"cards":{"player":"you","decline":"Decline","zones":[{"zone":"battlefield","where":{"controller":"you","another":true,"excludeCard":"bear","flipped":false}}]}}},{"do":"if","condition":{"bound":"sawPick"},"then":[{"op":"mark","mark":"permanentSacrificed","cardFrom":"sawPick"},{"op":"draw","players":"you","amount":1}]}]}, null, 'golem'],
  ['sacrificeOtherPermanentThenDrawChoice decline', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"sawPick","prompt":"You may sacrifice a permanent other than the equipped creature or this Equipment.","from":{"cards":{"player":"you","decline":"Decline","zones":[{"zone":"battlefield","where":{"controller":"you","another":true,"excludeCard":"bear","flipped":false}}]}}},{"do":"if","condition":{"bound":"sawPick"},"then":[{"op":"mark","mark":"permanentSacrificed","cardFrom":"sawPick"},{"op":"draw","players":"you","amount":1}]}]}, null, 'decline'],
  ['searchRuneForRunedCrown library', {"type":"effectProgram","program":[{"do":"if","condition":{"all":[{"playerExists":"you"},{"objects":{"source":true},"match":{"controller":"you"}}]},"then":[{"do":"chooseOption","chooser":"you","bind":"rune","prompt":"You may search your library, hand, and/or graveyard for a Rune card to put onto the battlefield attached to Runed Crown.","from":{"cards":{"player":"you","decline":"Decline","zones":[{"zone":"library","top":500,"where":{"typeLineHas":"Rune","token":false},"label":"From library:"},{"zone":"hand","where":{"typeLineHas":"Rune","token":false},"label":"From hand:"},{"zone":"graveyard","where":{"typeLineHas":"Rune","token":false},"label":"From graveyard:"}]}}},{"do":"if","condition":{"bound":"rune"},"then":[{"op":"mark","mark":"runeAttachedToSource","cardFrom":"rune"}]}]}]}, (t) => { t.seats[0].mainDeck.unshift(card('rune', 'Rune of Flight', 'Enchantment — Aura Rune')) }, 'rune'],
  ['searchRuneForRunedCrown graveyard', {"type":"effectProgram","program":[{"do":"if","condition":{"all":[{"playerExists":"you"},{"objects":{"source":true},"match":{"controller":"you"}}]},"then":[{"do":"chooseOption","chooser":"you","bind":"rune","prompt":"You may search your library, hand, and/or graveyard for a Rune card to put onto the battlefield attached to Runed Crown.","from":{"cards":{"player":"you","decline":"Decline","zones":[{"zone":"library","top":500,"where":{"typeLineHas":"Rune","token":false},"label":"From library:"},{"zone":"hand","where":{"typeLineHas":"Rune","token":false},"label":"From hand:"},{"zone":"graveyard","where":{"typeLineHas":"Rune","token":false},"label":"From graveyard:"}]}}},{"do":"if","condition":{"bound":"rune"},"then":[{"op":"mark","mark":"runeAttachedToSource","cardFrom":"rune"}]}]}]}, (t) => { t.seats[0].graveyardCards.push(card('rune', 'Rune of Flight', 'Enchantment — Aura Rune')) }, 'rune'],
  ['searchRuneForRunedCrown decline', {"type":"effectProgram","program":[{"do":"if","condition":{"all":[{"playerExists":"you"},{"objects":{"source":true},"match":{"controller":"you"}}]},"then":[{"do":"chooseOption","chooser":"you","bind":"rune","prompt":"You may search your library, hand, and/or graveyard for a Rune card to put onto the battlefield attached to Runed Crown.","from":{"cards":{"player":"you","decline":"Decline","zones":[{"zone":"library","top":500,"where":{"typeLineHas":"Rune","token":false},"label":"From library:"},{"zone":"hand","where":{"typeLineHas":"Rune","token":false},"label":"From hand:"},{"zone":"graveyard","where":{"typeLineHas":"Rune","token":false},"label":"From graveyard:"}]}}},{"do":"if","condition":{"bound":"rune"},"then":[{"op":"mark","mark":"runeAttachedToSource","cardFrom":"rune"}]}]}]}, (t) => { t.seats[0].handCards.push(card('rune', 'Rune of Flight', 'Enchantment — Aura Rune')) }, 'decline'],
  ['addCountersToCommander creature', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"bear"},"match":{"types":["Creature"]}},"then":[{"op":"addCounters","objects":{"card":"bear"},"counterType":"+1/+1","amount":1}]},{"do":"if","condition":{"objects":{"card":"bear"},"match":{"typeLineHas":"Planeswalker"}},"then":[{"op":"mark","mark":"loyaltyCounterAdded","card":"bear"}]}]}],
  ['addCountersToCommander planeswalker', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"pw"},"match":{"types":["Creature"]}},"then":[{"op":"addCounters","objects":{"card":"pw"},"counterType":"+1/+1","amount":1}]},{"do":"if","condition":{"objects":{"card":"pw"},"match":{"typeLineHas":"Planeswalker"}},"then":[{"op":"mark","mark":"loyaltyCounterAdded","card":"pw"}]}]}, (t) => { t.seats[0].battlefieldCards.push(card('pw', 'Walker', 'Legendary Planeswalker — Jace', { loyalty: '3' })) }],
  ['untapGriffinAndBuffIfCreature creature', {"type":"effectProgram","program":[{"op":"untap","objects":{"card":"golem"}},{"do":"if","condition":{"objects":{"card":"golem"},"match":{"types":["Creature"]}},"then":[{"op":"modify","objects":{"card":"golem"},"duration":"untilEndOfTurn","power":1,"toughness":1}]}]}],
  ['untapGriffinAndBuffIfCreature land', {"type":"effectProgram","program":[{"op":"untap","objects":{"card":"forest"}},{"do":"if","condition":{"objects":{"card":"forest"},"match":{"types":["Creature"]}},"then":[{"op":"modify","objects":{"card":"forest"},"duration":"untilEndOfTurn","power":1,"toughness":1}]}]}, (t) => { t.seats[0].battlefieldCards.find((c) => c.id === 'forest').rotation = 90 }],
  ['createAttackingToken', {"type":"effectProgram","program":[{"op":"mark","mark":"attackingTokenCreated","data":{"tokenName":"Soldier","power":1,"toughness":1,"color":"white","defendingSeatId":2}}]}],
  ['modifyOtherControlledCreaturesBySourcePower', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"source":true},"match":{"controller":"you","types":["Creature"]}},"then":[{"op":"modify","objects":{"all":{"controller":"you","types":["Creature"],"another":true}},"duration":"untilEndOfTurn","power":{"powerOf":{"card":"source"}},"toughness":{"powerOf":{"card":"source"}},"addKeywords":["Trample"]}]}]}, (t) => { Object.assign(t.seats[0].battlefieldCards.find((c) => c.id === 'source'), { type_line: 'Artifact Creature — Golem', power: '3', toughness: '3' }); Object.assign(t.seats[0].battlefieldCards.find((c) => c.id === 'bear'), { power: '2', toughness: '2' }) }],
  ['modifyOtherControlledCreaturesBySourcePower no power', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"source":true},"match":{"controller":"you","types":["Creature"]}},"then":[{"op":"modify","objects":{"all":{"controller":"you","types":["Creature"],"another":true}},"duration":"untilEndOfTurn","power":{"powerOf":{"card":"source"}},"toughness":{"powerOf":{"card":"source"}},"addKeywords":["Trample"]}]}]}],
  ['exileSmallArtifactOrCreaturesWithSource', { type: 'effectProgram', program: [{ op: 'mark', mark: 'smallArtifactsAndCreaturesExiledWithSource' }] }, (t) => { t.seats[0].battlefieldCards.find((c) => c.id === 'bear').cmc = 2; t.seats[1].battlefieldCards.push(card('big', 'Big', 'Creature — Giant', { ownerSeatId: 2, cmc: 5 })) }],
  ['doubleTeam', {"type":"effectProgram","program":[{"op":"mark","mark":"doubleTeamed","card":"bear","data":{"defendingSeatId":2}}]}],
  ['doubleTeam already', {"type":"effectProgram","program":[{"op":"mark","mark":"doubleTeamed","card":"bear","data":{"defendingSeatId":2}}]}, (t) => { t.seats[0].battlefieldCards.find((c) => c.id === 'bear').doubleTeamed = true }],
  ['createMobilizeTokens', {"type":"effectProgram","program":[{"op":"mark","mark":"mobilizeTokensCreated","data":{"count":2,"defenderSeatId":2}}]}],
  ['createJobSelectHero', {"type":"effectProgram","program":[{"op":"mark","mark":"jobSelectHeroCreated","card":"job"}]}, (t) => { t.seats[0].battlefieldCards.push(card('job', 'Job Blade', 'Artifact — Equipment')) }],
  ['createNamedTokenAndAttachPermanents', {
    type: 'effectProgram',
    program: [
      {
        op: 'mark',
        mark: 'namedTokenCreatedWithAttachments',
        data: {
          tokenName: 'Golem',
          tokenDefinition: { typeLine: 'Token Artifact Creature — Golem', power: 3, toughness: 3, colors: [], keywords: [] },
          requiredPermanentNames: ['Arm', 'Leg'],
        },
      },
    ],
  }, (t) => { t.seats[0].battlefieldCards.push(card('arm', 'Arm', 'Artifact — Equipment'), card('leg', 'Leg', 'Artifact — Equipment')) }],
  ['createNamedTokenAndAttachPermanents missing', {
    type: 'effectProgram',
    program: [
      {
        op: 'mark',
        mark: 'namedTokenCreatedWithAttachments',
        data: {
          tokenName: 'Golem',
          tokenDefinition: { typeLine: 'Token Artifact Creature — Golem', power: 3, toughness: 3, colors: [], keywords: [] },
          requiredPermanentNames: ['Arm', 'Leg'],
        },
      },
    ],
  }],
  ['imprintLandFromBattlefield', {"type":"effectProgram","program":[{"op":"mark","mark":"landImprintedFromBattlefield","card":"forest"}]}],
  ['optionalTransformEquipmentIntoCreature accept', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"source"},"match":{"typeLineHas":"Equipment"}},"then":[{"do":"may","chooser":"you","prompt":"Have Dancing Sword become a 2/1 Construct artifact creature?","then":[{"op":"mark","mark":"equipmentBecameCreature","card":"source","data":{"power":2,"toughness":1,"subtype":"Construct","keywords":["Flying","Ward"],"keywordValues":{"Ward":1}}}]}]}]}, (t) => { Object.assign(t.seats[0].battlefieldCards.find((c) => c.id === 'source'), { type_line: 'Artifact — Equipment' }) }, 'yes'],
  ['optionalTransformEquipmentIntoCreature decline', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"source"},"match":{"typeLineHas":"Equipment"}},"then":[{"do":"may","chooser":"you","prompt":"Have Dancing Sword become a 2/1 Construct artifact creature?","then":[{"op":"mark","mark":"equipmentBecameCreature","card":"source","data":{"power":2,"toughness":1,"subtype":"Construct","keywords":["Flying"],"keywordValues":{}}}]}]}]}, (t) => { Object.assign(t.seats[0].battlefieldCards.find((c) => c.id === 'source'), { type_line: 'Artifact — Equipment' }) }, 'no'],
  ['optionalSacrificeCreatureThenDrawPower', {"type":"effectProgram","program":[{"do":"forEach","objects":{"card":"bear","where":{"controller":"you","types":["Creature"]}},"bind":"victim","body":[{"op":"bindNumber","bind":"power","amount":{"atLeast":0,"of":{"powerOf":{"card":"bear"}}}},{"op":"mark","mark":"permanentSacrificed","cardFrom":"victim"},{"op":"draw","players":"you","amount":{"boundNumber":"power"}}]}]}, (t) => { Object.assign(t.seats[0].battlefieldCards.find((c) => c.id === 'bear'), { power: '2', toughness: '2' }) }],
  ['optionalSacrificeCreatureThenDrawPower declined', { type: 'effectProgram', program: [] }],
  ['putAuraFromHandAttachedToCreature', {"type":"effectProgram","program":[{"op":"mark","mark":"auraFromHandAttached","card":"aura","data":{"targetCardId":"bear"}}]}, (t) => { t.seats[0].handCards.push(card('aura', 'Aura', 'Enchantment — Aura', { oracle_text: 'Enchant creature' })) }],
  ['resolveMemoryJar', {"type":"effectProgram","program":[{"op":"mark","mark":"memoryJarResolved","data":{"sourceCardId":"jar"}}]}, (t) => { t.seats[1].exileCards.push(card('jar-card', 'Jar Card', 'Instant', { ownerSeatId: 2, exiledWithCardId: 'jar', memoryJarSourceCardId: 'jar', memoryJarReturnAtNextEndStep: true, faceDown: true })) }],
  ['returnMazeExiledCard', {"type":"effectProgram","program":[{"op":"mark","mark":"mazeExiledCardReturned","card":"maze-bear"}]}, (t) => { t.seats[1].exileCards.push(card('maze-bear', 'Maze Bear', 'Creature — Bear', { ownerSeatId: 2, mystifyingMazeReturnTurnNumber: t.turnState.turnNumber })) }],
  ['returnMazeExiledCard other turn', {"type":"effectProgram","program":[{"op":"mark","mark":"mazeExiledCardReturned","card":"maze-bear"}]}, (t) => { t.seats[1].exileCards.push(card('maze-bear', 'Maze Bear', 'Creature — Bear', { ownerSeatId: 2, mystifyingMazeReturnTurnNumber: 1 })) }],
  ['exileWarpedPermanent', {"type":"effectProgram","program":[{"op":"mark","mark":"warpedPermanentExiled","card":"bear"}]}, (t) => { Object.assign(t.seats[0].battlefieldCards.find((c) => c.id === 'bear'), { warpExileTurnNumber: t.turnState.turnNumber, plusOneCounters: 1 }) }],
  ['returnEarthbentLand graveyard', {"type":"effectProgram","program":[{"op":"mark","mark":"earthbentLandReturned","card":"bent","data":{"ownerSeatId":1}}]}, (t) => { t.seats[0].graveyardCards.push(card('bent', 'Bent Land', 'Land', { earthbendReturnPending: true })) }],
  ['returnEarthbentLand exile', {"type":"effectProgram","program":[{"op":"mark","mark":"earthbentLandReturned","card":"bent","data":{"ownerSeatId":1}}]}, (t) => { t.seats[0].exileCards.push(card('bent', 'Bent Land', 'Land')) }],
  ['collectorCageConditionalHideaway', { type: 'effectProgram', program: [{ do: 'if', condition: { compare: { aggregate: { op: 'distinct', of: 'power', zones: ['battlefield'], where: { types: ['Creature'], controller: 'you' } } }, is: 'gte', to: 3 }, then: [{ op: 'grantHideawayPlay', source: 'source' }] }] }, (t) => { const cage = t.seats[0].battlefieldCards.find((c) => c.id === 'source'); cage.hideawayCardId = 'hidden'; cage.name = "Collector's Cage"; t.seats[0].exileCards.push(card('hidden', 'Hidden', 'Sorcery', { isHideawayFaceDown: true, hideawaySourceCardId: 'source' })); t.seats[0].battlefieldCards.push(card('p1', 'P1', 'Creature — A', { power: '1', toughness: '1' }), card('p2', 'P2', 'Creature — A', { power: '2', toughness: '2' }), card('p3', 'P3', 'Creature — A', { power: '3', toughness: '3' })) }, 'decline'],
  ['augmentHost', {"type":"effectProgram","targetCardId":"host","targets":[{"cardId":"targetCard","requireHost":true}],"program":[{"op":"mark","mark":"augmentedHost","card":{"slot":"targetCardId"}}]}, (t) => { t.seats[0].battlefieldCards.push(card('host', 'Host', 'Creature — Host', { power: '1', toughness: '1' })) }],
  ['augmentHost not a host', {"type":"effectProgram","targetCardId":"bear","targets":[{"cardId":"targetCard","requireHost":true}],"program":[{"op":"mark","mark":"augmentedHost","card":{"slot":"targetCardId"}}]}, (t) => { t.stack.augmentFromHand = true; t.stack.ownerSeatId = 1 }],
  ['specialize', {"type":"effectProgram","program":[{"op":"mark","mark":"specialized","card":"bear","data":{"faceIndex":1,"color":"white"}}]}, (t) => { Object.assign(t.seats[0].battlefieldCards.find((c) => c.id === 'bear'), { specializePending: true, card_faces: [{ name: 'Base', type_line: 'Creature — Bear' }, { name: 'White Face', type_line: 'Creature — Bear Cleric', power: '3', toughness: '3', colors: ['W'] }] }) }],
  ['beginCascade', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":1}},"error":"The Cascade player is no longer in the game."},{"op":"mark","mark":"cascadeBegun","player":{"seat":1},"data":{"manaValue":3}}]}, (t) => { t.seats[0].mainDeck.push(card('cas-land', 'Cas Land', 'Land'), card('cas-spell', 'Cas Spell', 'Sorcery', { cmc: 2 })) }],
  ['craftPermanent', {"type":"effectProgram","program":[{"op":"mark","mark":"crafted","card":"bear"}]}, (t) => { t.seats[0].battlefieldCards.find((c) => c.id === 'bear').card_faces = [{ name: 'A' }, { name: 'B' }] }],
  ['copyTargetTriggeredAbility', {"type":"effectProgram","targetStackObjectId":"trigger-1","program":[{"op":"copyStackObject","stackObjectId":{"slot":"targetStackObjectId"},"require":"triggeredAbility","mayChooseNewTargets":true}]}, (t) => { t.below.push({ id: 'trigger-1', kind: 'triggeredAbility', controllerSeatId: 1, ownerSeatId: 1, sourceCardId: 'golem', label: 'Golem trigger', targets: [], instructions: [{ type: 'gainLife', seatId: 'controller', amount: 1 }] }) }],
  ['copyTargetTriggeredAbility gone', {"type":"effectProgram","targetStackObjectId":"trigger-1","program":[{"op":"copyStackObject","stackObjectId":{"slot":"targetStackObjectId"},"require":"triggeredAbility","mayChooseNewTargets":true}]}],
  ['createNexusCopyFromHand choose', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"handCard","prompt":"Choose an artifact or creature card from your hand.","from":{"cards":{"player":"you","zones":[{"zone":"hand","where":{"token":false,"anyTypes":["Artifact","Creature"]}}]}}},{"op":"mark","mark":"nexusCopyCreated","cardFrom":"handCard"}]}, (t) => { t.seats[0].handCards.push(card('rock', 'Rock', 'Artifact', { cmc: 2 }), card('hand-bear', 'Hand Bear', 'Creature — Bear', { power: '2', toughness: '2' })) }, 'hand-bear'],
  ['createNexusCopyFromHand declined', {"type":"effectProgram","program":[]}, (t) => { t.seats[0].handCards.push(card('rock', 'Rock', 'Artifact', { cmc: 2 }), card('hand-bear', 'Hand Bear', 'Creature — Bear', { power: '2', toughness: '2' })) }],
  ['exileArtifactFromHandForPrototypePortal', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"handCard","prompt":"Choose an artifact card from your hand.","from":{"cards":{"player":"you","zones":[{"zone":"hand","where":{"token":false,"anyTypes":["Artifact"]}}]}}},{"op":"mark","mark":"prototypePortalImprinted","cardFrom":"handCard"}]}, (t) => { t.seats[0].battlefieldCards.find((c) => c.id === 'source').name = 'Prototype Portal'; t.seats[0].handCards.push(card('rock', 'Rock', 'Artifact', { cmc: 2 }), card('hand-bear', 'Hand Bear', 'Creature — Bear', { power: '2', toughness: '2' })); t.seats[0].handCards.push(card('rock2', 'Rock Two', 'Artifact', { cmc: 3 })) }, 'rock2'],
  ['safeHavenUpkeepChoice sacrifice', {"type":"effectProgram","program":[{"do":"if","condition":{"all":[{"playerExists":"you"},{"objects":{"source":true},"match":{"controller":"you"}}]},"then":[{"do":"may","chooser":"you","prompt":"You may sacrifice Test Source to return each card exiled with it to the battlefield.","yesLabel":"Sacrifice","noLabel":"Decline","then":[{"op":"mark","mark":"sourceSacrificedReturningLinkedExile"}]}]}]}, (t) => { t.seats[1].exileCards.push(card('saved', 'Saved', 'Creature — Human', { ownerSeatId: 2, exiledWithCardId: 'source' })) }, 'yes'],
  ['safeHavenUpkeepChoice decline', {"type":"effectProgram","program":[{"do":"if","condition":{"all":[{"playerExists":"you"},{"objects":{"source":true},"match":{"controller":"you"}}]},"then":[{"do":"may","chooser":"you","prompt":"You may sacrifice Test Source to return each card exiled with it to the battlefield.","yesLabel":"Sacrifice","noLabel":"Decline","then":[{"op":"mark","mark":"sourceSacrificedReturningLinkedExile"}]}]}]}, (t) => { t.seats[1].exileCards.push(card('saved', 'Saved', 'Creature — Human', { ownerSeatId: 2, exiledWithCardId: 'source' })) }, 'no'],
  ['exileGraveyardCardChoice plain', {"type":"effectProgram","program":[{"do":"if","condition":{"cardIn":{"card":"gy-bear","zone":"graveyard","where":{"token":false}}},"then":[{"op":"mark","mark":"graveyardCardExiledByChoice","card":"gy-bear","data":{}}]}]}, (t) => { t.seats[1].graveyardCards.push(card('gy-bear', 'Gy Bear', 'Creature — Bear', { ownerSeatId: 2 }), card('gy-bear-2', 'Gy Bear', 'Creature — Bear', { ownerSeatId: 2 })) }],
  ['exileGraveyardCardChoice same name', {"type":"effectProgram","program":[{"do":"if","condition":{"cardIn":{"card":"gy-bear","zone":"graveyard","where":{"token":false}}},"then":[{"op":"mark","mark":"graveyardCardExiledByChoice","card":"gy-bear","data":{"exileAllSameNameIfCreature":true}}]}]}, (t) => { t.seats[1].graveyardCards.push(card('gy-bear', 'Gy Bear', 'Creature — Bear', { ownerSeatId: 2 }), card('gy-bear-2', 'Gy Bear', 'Creature — Bear', { ownerSeatId: 2 })) }],
  ['exileGraveyardCardChoice imprint', {"type":"effectProgram","program":[{"do":"if","condition":{"cardIn":{"card":"gy-bear","zone":"graveyard","where":{"token":false}}},"then":[{"op":"mark","mark":"graveyardCardExiledByChoice","card":"gy-bear","data":{"exiledWithCardId":"source","fromSource":true}}]}]}, (t) => { t.seats[1].graveyardCards.push(card('gy-bear', 'Gy Bear', 'Creature — Bear', { ownerSeatId: 2 }), card('gy-bear-2', 'Gy Bear', 'Creature — Bear', { ownerSeatId: 2 })) }],
  ['exileGraveyardCardChoice linked draw', {"type":"effectProgram","program":[{"do":"if","condition":{"cardIn":{"card":"gy-bear","zone":"graveyard","where":{"token":false}}},"then":[{"do":"if","condition":{"cardIn":{"card":"gy-bear","zone":"graveyard","where":{"types":["Creature"]}}},"then":[{"op":"mark","mark":"graveyardCardExiledByChoice","card":"gy-bear","data":{"exiledWithCardId":"source","fromSource":true,"linkExiledCard":true}},{"op":"draw","players":"you","amount":1}],"else":[{"op":"mark","mark":"graveyardCardExiledByChoice","card":"gy-bear","data":{"exiledWithCardId":"source","fromSource":true,"linkExiledCard":true}}]}]}]}, (t) => { t.seats[1].graveyardCards.push(card('gy-bear', 'Gy Bear', 'Creature — Bear', { ownerSeatId: 2 }), card('gy-bear-2', 'Gy Bear', 'Creature — Bear', { ownerSeatId: 2 })) }],
  ['exileGraveyardCardChoice declined', {"type":"effectProgram","program":[]}, (t) => { t.seats[1].graveyardCards.push(card('gy-bear', 'Gy Bear', 'Creature — Bear', { ownerSeatId: 2 }), card('gy-bear-2', 'Gy Bear', 'Creature — Bear', { ownerSeatId: 2 })) }],
  ['exileGraveyardCardChoice Mimic Vat', {"type":"effectProgram","program":[{"do":"if","condition":{"cardIn":{"card":"gy-bear","zone":"graveyard","where":{"token":false}}},"then":[{"op":"moveLinkedExileToGraveyards","source":"source"},{"op":"mark","mark":"graveyardCardExiledByChoice","card":"gy-bear","data":{"exiledWithCardId":"source","imprint":true,"linkExiledCard":true}}]}]}, (t) => { t.seats[0].battlefieldCards.find((c) => c.id === 'source').name = 'Mimic Vat'; t.seats[0].exileCards.push(card('old-imprint', 'Old Imprint', 'Creature — Elf', { exiledWithCardId: 'source' })); t.seats[1].graveyardCards.push(card('gy-bear', 'Gy Bear', 'Creature — Bear', { ownerSeatId: 2 })) }],
  ['tapControlEffect tapAndLockWhileSourceTapped', {"type":"effectProgram","program":[{"op":"mark","mark":"tapControlEffectApplied","card":"bear","data":{"effect":"tapAndLockWhileSourceTapped"}}]}],
  ['tapControlEffect preventUntapNextTurn', {"type":"effectProgram","program":[{"op":"mark","mark":"tapControlEffectApplied","card":"bear","data":{"effect":"preventUntapNextTurn"}}]}],
  ['tapControlEffect cantAttackThisTurn', {"type":"effectProgram","program":[{"op":"mark","mark":"tapControlEffectApplied","card":"bear","data":{"effect":"cantAttackThisTurn"}}]}],
  ['tapControlEffect cantBlockThisTurn', {"type":"effectProgram","program":[{"op":"mark","mark":"tapControlEffectApplied","card":"bear","data":{"effect":"cantBlockThisTurn"}}]}],
  ['tapControlEffect cantAttackOrBlockThisTurn', {"type":"effectProgram","program":[{"op":"mark","mark":"tapControlEffectApplied","card":"bear","data":{"effect":"cantAttackOrBlockThisTurn"}}]}],
  ['tapControlEffect cantAttackBlockAndActivateUntilNextTurn', {"type":"effectProgram","program":[{"op":"mark","mark":"tapControlEffectApplied","card":"bear","data":{"effect":"cantAttackBlockAndActivateUntilNextTurn"}}]}],
  ['tapControlEffect disableActivatedAbilitiesThisTurn', {"type":"effectProgram","program":[{"op":"mark","mark":"tapControlEffectApplied","card":"bear","data":{"effect":"disableActivatedAbilitiesThisTurn"}}]}],
  ['tapControlEffect removeAbilitiesAndCombatWhileSourceTapped', {"type":"effectProgram","program":[{"op":"mark","mark":"tapControlEffectApplied","card":"bear","data":{"effect":"removeAbilitiesAndCombatWhileSourceTapped"}}]}],
  ['tapControlEffect grantCounterDoublingAbility', {"type":"effectProgram","program":[{"op":"mark","mark":"tapControlEffectApplied","card":"bear","data":{"effect":"grantCounterDoublingAbility"}}]}],
  ['tapControlEffect doublePlusOneCounters', {"type":"effectProgram","program":[{"op":"mark","mark":"tapControlEffectApplied","value":"source","data":{"effect":"doublePlusOneCounters"}}]}, (t) => { t.seats[0].battlefieldCards.find((c) => c.id === 'source').plusOneCounters = 2 }],
  ['tapControlEffect empires set', {"type":"effectProgram","program":[{"op":"mark","mark":"tapControlEffectApplied","card":"elf","data":{"effect":"gainControlIfEmpiresSet","requiredPermanentNames":["Scepter of Empires","Throne of Empires"]}}]}, (t) => { t.seats[0].battlefieldCards.push(card('scepter', 'Scepter of Empires', 'Artifact'), card('throne', 'Throne of Empires', 'Artifact')) }],
  ['tapControlEffect empires missing', {"type":"effectProgram","program":[{"op":"mark","mark":"tapControlEffectApplied","card":"elf","data":{"effect":"gainControlIfEmpiresSet","requiredPermanentNames":["Scepter of Empires","Throne of Empires"]}}]}, (t) => { t.seats[0].battlefieldCards.push(card('scepter', 'Scepter of Empires', 'Artifact')) }],
  ['landManaSpendEffect uncounterable', {"type":"effectProgram","program":[{"op":"mark","mark":"landManaSpendRider","data":{"effectType":"uncounterable","stackObjectId":"spell-1"}}]}, (t) => { t.below.push({ id: 'spell-1', kind: 'spell', controllerSeatId: 1, ownerSeatId: 1, sourceCardId: 'spell-bear', permanentType: 'creature', label: 'Bear spell', targets: [], instructions: [], cardSnapshot: card('spell-bear', 'Spell Bear', 'Creature — Bear') }) }],
  ['landManaSpendEffect hasteSpellCreature', {"type":"effectProgram","program":[{"op":"mark","mark":"landManaSpendRider","data":{"effectType":"hasteSpellCreature","stackObjectId":"spell-1"}}]}, (t) => { t.below.push({ id: 'spell-1', kind: 'spell', controllerSeatId: 1, ownerSeatId: 1, sourceCardId: 'spell-bear', permanentType: 'creature', label: 'Bear spell', targets: [], instructions: [], cardSnapshot: card('spell-bear', 'Spell Bear', 'Creature — Bear') }) }],
  ['landManaSpendEffect hasteSpellCreatureUntilEndOfTurn', {"type":"effectProgram","program":[{"op":"mark","mark":"landManaSpendRider","data":{"effectType":"hasteSpellCreatureUntilEndOfTurn","stackObjectId":"spell-1"}}]}, (t) => { t.below.push({ id: 'spell-1', kind: 'spell', controllerSeatId: 1, ownerSeatId: 1, sourceCardId: 'spell-bear', permanentType: 'creature', label: 'Bear spell', targets: [], instructions: [], cardSnapshot: card('spell-bear', 'Spell Bear', 'Creature — Bear') }) }],
  ['landManaSpendEffect hasteControlledCreaturesUntilEndOfTurn', {"type":"effectProgram","program":[{"op":"mark","mark":"landManaSpendRider","data":{"effectType":"hasteControlledCreaturesUntilEndOfTurn","stackObjectId":"spell-1"}}]}, (t) => { t.below.push({ id: 'spell-1', kind: 'spell', controllerSeatId: 1, ownerSeatId: 1, sourceCardId: 'spell-bear', permanentType: 'creature', label: 'Bear spell', targets: [], instructions: [], cardSnapshot: card('spell-bear', 'Spell Bear', 'Creature — Bear') }) }],
  ['landManaSpendEffect plusOneCounterOnCreature', {"type":"effectProgram","program":[{"op":"mark","mark":"landManaSpendRider","data":{"effectType":"plusOneCounterOnCreature","stackObjectId":"spell-1"}}]}, (t) => { t.below.push({ id: 'spell-1', kind: 'spell', controllerSeatId: 1, ownerSeatId: 1, sourceCardId: 'spell-bear', permanentType: 'creature', label: 'Bear spell', targets: [], instructions: [], cardSnapshot: card('spell-bear', 'Spell Bear', 'Creature — Bear') }) }],
  ['landManaSpendEffect experienceCounter', {"type":"effectProgram","program":[{"op":"mark","mark":"landManaSpendRider","data":{"effectType":"experienceCounter","stackObjectId":"spell-1"}}]}, (t) => { t.below.push({ id: 'spell-1', kind: 'spell', controllerSeatId: 1, ownerSeatId: 1, sourceCardId: 'spell-bear', permanentType: 'creature', label: 'Bear spell', targets: [], instructions: [], cardSnapshot: card('spell-bear', 'Spell Bear', 'Creature — Bear') }) }],
  ['landManaSpendEffect createDeepDishPizza', {"type":"effectProgram","program":[{"op":"mark","mark":"landManaSpendRider","data":{"effectType":"createDeepDishPizza","stackObjectId":"spell-1"}}]}, (t) => { t.below.push({ id: 'spell-1', kind: 'spell', controllerSeatId: 1, ownerSeatId: 1, sourceCardId: 'spell-bear', permanentType: 'creature', label: 'Bear spell', targets: [], instructions: [], cardSnapshot: card('spell-bear', 'Spell Bear', 'Creature — Bear') }) }],
  ['landManaSpendEffect commanderCastCounters', {"type":"effectProgram","program":[{"op":"mark","mark":"landManaSpendRider","data":{"effectType":"commanderCastCounters","stackObjectId":"spell-1","amount":2}}]}, (t) => { t.below.push({ id: 'spell-1', kind: 'spell', controllerSeatId: 1, ownerSeatId: 1, sourceCardId: 'spell-bear', permanentType: 'creature', label: 'Bear spell', targets: [], instructions: [], cardSnapshot: card('spell-bear', 'Spell Bear', 'Creature — Bear') }) }],
  ['landManaSpendEffect landCounter', {"type":"effectProgram","program":[{"op":"mark","mark":"landManaSpendRider","data":{"effectType":"landCounter","stackObjectId":"spell-1","sourceCardId":"forest"}}]}, (t) => { t.below.push({ id: 'spell-1', kind: 'spell', controllerSeatId: 1, ownerSeatId: 1, sourceCardId: 'spell-bear', permanentType: 'creature', label: 'Bear spell', targets: [], instructions: [], cardSnapshot: card('spell-bear', 'Spell Bear', 'Creature — Bear') }) }],
  ['equipCreature', {"type":"effectProgram","program":[{"do":"if","condition":{"all":[{"objects":{"source":true},"match":{"controller":"you","typeLineHas":"Equipment"}},{"objects":{"card":"bear"},"match":{"controller":"you","types":["Creature"]}}]},"then":[{"op":"mark","mark":"equipmentBonusesSet","data":{"power":2,"toughness":1}},{"op":"attach","equipment":{"source":true},"to":{"card":"bear"}}]}]}, (t) => { t.seats[0].battlefieldCards.find((c) => c.id === 'source').type_line = 'Artifact — Equipment' }],
  ['equipCreature opponent creature', {"type":"effectProgram","program":[{"do":"if","condition":{"all":[{"objects":{"source":true},"match":{"controller":"you","typeLineHas":"Equipment"}},{"objects":{"card":"elf"},"match":{"controller":"you","types":["Creature"]}}]},"then":[{"op":"mark","mark":"equipmentBonusesSet","data":{"power":0,"toughness":0}},{"op":"attach","equipment":{"source":true},"to":{"card":"elf"}}]}]}, (t) => { t.seats[0].battlefieldCards.find((c) => c.id === 'source').type_line = 'Artifact — Equipment' }],
  ['equipCreature allow opponent', {"type":"effectProgram","program":[{"do":"if","condition":{"all":[{"objects":{"source":true},"match":{"controller":"you","typeLineHas":"Equipment"}},{"objects":{"card":"elf"},"match":{"controller":"opponents","types":["Creature"]}}]},"then":[{"op":"mark","mark":"equipmentBonusesSet","data":{"power":0,"toughness":0}},{"op":"attach","equipment":{"source":true},"to":{"card":"elf"}}]}]}, (t) => { t.seats[0].battlefieldCards.find((c) => c.id === 'source').type_line = 'Artifact — Equipment' }],
  ['amass new army', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","bind":"army","min":1,"max":1,"prompt":"Choose an Army to get 2 +1/+1 counters.","from":{"controller":"you","types":["Creature"],"typeLineHas":"Army"}},{"do":"if","condition":{"bound":"army"},"then":[{"op":"mark","mark":"amassed","cardFrom":"army","data":{"amount":2,"armySubtype":"Zombie"}}],"else":[{"op":"mark","mark":"amassed","data":{"amount":2,"armySubtype":"Zombie"}}]}]}],
  ['amass one army', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","bind":"army","min":1,"max":1,"prompt":"Choose an Army to get 2 +1/+1 counters.","from":{"controller":"you","types":["Creature"],"typeLineHas":"Army"}},{"do":"if","condition":{"bound":"army"},"then":[{"op":"mark","mark":"amassed","cardFrom":"army","data":{"amount":2,"armySubtype":"Orc"}}],"else":[{"op":"mark","mark":"amassed","data":{"amount":2,"armySubtype":"Orc"}}]}]}, (t) => { t.seats[0].battlefieldCards.push(card('army', 'Orc Army', 'Token Creature — Orc Army', { isToken: true, plusOneCounters: 1 })) }],
  ['amass two armies', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","bind":"army","min":1,"max":1,"prompt":"Choose an Army to get 3 +1/+1 counters.","from":{"controller":"you","types":["Creature"],"typeLineHas":"Army"}},{"do":"if","condition":{"bound":"army"},"then":[{"op":"mark","mark":"amassed","cardFrom":"army","data":{"amount":3,"armySubtype":"Orc"}}],"else":[{"op":"mark","mark":"amassed","data":{"amount":3,"armySubtype":"Orc"}}]}]}, (t) => { t.seats[0].battlefieldCards.push(card('army', 'Orc Army', 'Token Creature — Orc Army', { isToken: true }), card('army2', 'Zombie Army', 'Token Creature — Zombie Army', { isToken: true })) }, 'army2'],
  ['leylineDowserMillAndReturnSpell take', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The Leyline Dowser controller is no longer in the game."},{"op":"mill","players":"you","amount":1,"bind":"milled"},{"do":"chooseOption","chooser":"you","bind":"dowserCard","prompt":"You may put the milled instant or sorcery card into your hand.","from":{"cards":{"player":"you","decline":"Decline","zones":[{"zone":"graveyard","where":{"bound":"milled","anyOf":[{"typeLineHas":"Instant"},{"typeLineHas":"Sorcery"}]}}]}}},{"do":"if","condition":{"bound":"dowserCard"},"then":[{"op":"mark","mark":"ownGraveyardCardReturnedToHand","cardFrom":"dowserCard"}]}]}, (t) => { t.stack.kind = 'activatedAbility'; t.seats[0].mainDeck.push(card('dowse-bolt', 'Dowse Bolt', 'Instant')) }, 'dowse-bolt'],
  ['leylineDowserMillAndReturnSpell decline', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The Leyline Dowser controller is no longer in the game."},{"op":"mill","players":"you","amount":1,"bind":"milled"},{"do":"chooseOption","chooser":"you","bind":"dowserCard","prompt":"You may put the milled instant or sorcery card into your hand.","from":{"cards":{"player":"you","decline":"Decline","zones":[{"zone":"graveyard","where":{"bound":"milled","anyOf":[{"typeLineHas":"Instant"},{"typeLineHas":"Sorcery"}]}}]}}},{"do":"if","condition":{"bound":"dowserCard"},"then":[{"op":"mark","mark":"ownGraveyardCardReturnedToHand","cardFrom":"dowserCard"}]}]}, (t) => { t.stack.kind = 'activatedAbility'; t.seats[0].mainDeck.push(card('dowse-bolt', 'Dowse Bolt', 'Instant')) }, 'decline'],
  ['leylineDowserMillAndReturnSpell land', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The Leyline Dowser controller is no longer in the game."},{"op":"mill","players":"you","amount":1,"bind":"milled"},{"do":"chooseOption","chooser":"you","bind":"dowserCard","prompt":"You may put the milled instant or sorcery card into your hand.","from":{"cards":{"player":"you","decline":"Decline","zones":[{"zone":"graveyard","where":{"bound":"milled","anyOf":[{"typeLineHas":"Instant"},{"typeLineHas":"Sorcery"}]}}]}}},{"do":"if","condition":{"bound":"dowserCard"},"then":[{"op":"mark","mark":"ownGraveyardCardReturnedToHand","cardFrom":"dowserCard"}]}]}, (t) => { t.stack.kind = 'activatedAbility'; t.seats[0].mainDeck.push(card('dowse-land', 'Dowse Land', 'Land')) }],
  ['realmbreakerTakeLandFromGraveyard', {"type":"effectProgram","program":[{"do":"if","condition":{"all":[{"playerExists":{"seat":2}},{"playerExists":"you"}]},"then":[{"do":"chooseOption","chooser":"you","bind":"realmLand","prompt":"Choose a land card from that player’s graveyard.","from":{"cards":{"player":{"seat":2},"zones":[{"zone":"graveyard","where":{"typeLineHas":"Land"}}]}}},{"op":"mark","mark":"graveyardLandTakenTapped","cardFrom":"realmLand"}]}]}, (t) => { t.stack.kind = 'activatedAbility'; t.stack.targetSeatId = 2; t.seats[1].graveyardCards.push(card('gy-land', 'Gy Land', 'Land', { ownerSeatId: 2 }), card('gy-land2', 'Gy Land Two', 'Land', { ownerSeatId: 2 })) }, 'gy-land2'],
  ['cloakTopCard', {"type":"effectProgram","program":[{"op":"mark","mark":"topCardCloaked","player":"you"}]}],
  ['cloakTopCard attach', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top card of your library.","bind":"cloaked","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1}]}}},{"op":"mark","mark":"topCardCloaked","player":"you"},{"do":"if","condition":{"bound":"cloaked"},"then":[{"op":"attach","equipment":{"source":true,"where":{"controller":"you","typeLineHas":"Equipment"}},"to":{"binding":"cloaked"}}]}]}, (t) => { t.seats[0].battlefieldCards.find((c) => c.id === 'source').type_line = 'Artifact — Equipment' }],
  ['manifestDread choose', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","bind":"dread","min":1,"max":1,"prompt":"Manifest dread: choose a card to manifest.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":2}]}}},{"do":"if","condition":{"bound":"dread"},"then":[{"op":"mark","mark":"manifestDreaded","cardFrom":"dread"}]}]}, (t) => { t.seats[0].mainDeck.push(card('lib-a', 'Lib A', 'Instant'), card('lib-b', 'Lib B', 'Creature — Bear')) }, 'lib-a'],
  ['manifestDread attach', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","bind":"dread","min":1,"max":1,"prompt":"Manifest dread: choose a card to manifest.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":2}]}}},{"do":"if","condition":{"bound":"dread"},"then":[{"op":"mark","mark":"manifestDreaded","cardFrom":"dread"},{"op":"attach","equipment":{"source":true,"where":{"controller":"you","typeLineHas":"Equipment"}},"to":{"binding":"dread"}}]}]}, (t) => { t.seats[0].battlefieldCards.find((c) => c.id === 'source').type_line = 'Artifact — Equipment'; t.seats[0].mainDeck.push(card('lib-a', 'Lib A', 'Instant'), card('lib-b', 'Lib B', 'Creature — Bear')) }, 'lib-b'],
  ['manifestDread empty library', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","bind":"dread","min":1,"max":1,"prompt":"Manifest dread: choose a card to manifest.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":2}]}}},{"do":"if","condition":{"bound":"dread"},"then":[{"op":"mark","mark":"manifestDreaded","cardFrom":"dread"}]}]}, (t) => { t.seats[0].mainDeck.length = 0 }],
  ['resolveGift card', {"type":"effectProgram","program":[{"do":"if","condition":{"playerExists":{"set":"opponents","seatedOnly":true,"where":{"seats":[2]}}},"then":[{"op":"draw","players":{"seat":2},"amount":1}],"else":[{"do":"fail","error":"The chosen Gift recipient is no longer a valid opponent."}]}]}, (t) => { t.seats[1].mainDeck.push(card('gift-draw', 'Gift Draw', 'Instant', { ownerSeatId: 2 })) }],
  ['resolveGift extra turn', {"type":"effectProgram","program":[{"do":"if","condition":{"playerExists":{"set":"opponents","seatedOnly":true,"where":{"seats":[2]}}},"then":[{"op":"extraTurn","players":{"seat":2}}],"else":[{"do":"fail","error":"The chosen Gift recipient is no longer a valid opponent."}]}]}],
  ['resolveGift token', {"type":"effectProgram","program":[{"do":"if","condition":{"playerExists":{"set":"opponents","seatedOnly":true,"where":{"seats":[2]}}},"then":[{"op":"mark","mark":"giftTokenCreated","player":{"seat":2},"data":{"tokenName":"Fish"}}],"else":[{"do":"fail","error":"The chosen Gift recipient is no longer a valid opponent."}]}]}, (t) => { t.stack.cardSnapshot = { ...t.stack.cardSnapshot, tokens: [{ name: 'Fish', type_line: 'Token Creature — Fish', scryfall_uri: 'local:fish', power: '1', toughness: '1', colors: ['U'], keywords: [] }] } }],
  ['resolveGift self', {"type":"effectProgram","program":[{"do":"if","condition":{"playerExists":{"set":"opponents","seatedOnly":true,"where":{"seats":[1]}}},"then":[{"op":"draw","players":{"seat":1},"amount":1}],"else":[{"do":"fail","error":"The chosen Gift recipient is no longer a valid opponent."}]}]}],
  ['drawRevealBuffAndLoseLifeByManaValue', {"type":"effectProgram","program":[{"do":"if","condition":{"playerExists":"you"},"then":[{"op":"draw","players":"you","amount":1,"bind":"pactDrawn"},{"do":"forEach","entries":"pactDrawn","bind":"pactCard","body":[{"op":"mark","mark":"drawnCardRevealedForPump","cardFrom":"pactCard","data":{"targetCardId":"bear"}}]}]}]}, (t) => { t.seats[0].mainDeck.push(card('pact-draw', 'Pact Draw', 'Sorcery', { cmc: 3 })) }],
  ['drawRevealBuffAndLoseLifeByManaValue land', {"type":"effectProgram","program":[{"do":"if","condition":{"playerExists":"you"},"then":[{"op":"draw","players":"you","amount":1,"bind":"pactDrawn"},{"do":"forEach","entries":"pactDrawn","bind":"pactCard","body":[{"op":"mark","mark":"drawnCardRevealedForPump","cardFrom":"pactCard","data":{"targetCardId":"bear"}}]}]}]}, (t) => { t.seats[0].mainDeck.push(card('pact-land', 'Pact Land', 'Land')) }],
  ['connive nonland', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"bear"},"match":{}},"then":[{"do":"forEach","objects":{"card":"bear"},"bind":"conniver","body":[{"do":"forEach","times":1,"bind":"conniveRound","body":[{"op":"draw","players":{"binding":"conniver"},"amount":1},{"op":"discard","player":{"binding":"conniver"},"count":1,"bind":"connived","prompt":"Connive: discard a card. If it is not a land card, the creature gets a +1/+1 counter."},{"op":"mark","mark":"conniveCounterIfNonland","cardsFrom":"connived","data":{"targetCardId":"bear"}}]}]}],"else":[{"do":"require","condition":{"playerExists":"you"},"error":"The player performing Connive is no longer in the game."},{"do":"forEach","times":1,"bind":"conniveRound","body":[{"op":"draw","players":"you","amount":1},{"op":"discard","player":"you","count":1,"bind":"connived","prompt":"Connive: discard a card. If it is not a land card, the creature gets a +1/+1 counter."},{"op":"mark","mark":"conniveCounterIfNonland","cardsFrom":"connived","data":{"targetCardId":"bear"}}]}]}]}, undefined, 'h2'],
  ['connive land', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"bear"},"match":{}},"then":[{"do":"forEach","objects":{"card":"bear"},"bind":"conniver","body":[{"do":"forEach","times":1,"bind":"conniveRound","body":[{"op":"draw","players":{"binding":"conniver"},"amount":1},{"op":"discard","player":{"binding":"conniver"},"count":1,"bind":"connived","prompt":"Connive: discard a card. If it is not a land card, the creature gets a +1/+1 counter."},{"op":"mark","mark":"conniveCounterIfNonland","cardsFrom":"connived","data":{"targetCardId":"bear"}}]}]}],"else":[{"do":"require","condition":{"playerExists":"you"},"error":"The player performing Connive is no longer in the game."},{"do":"forEach","times":1,"bind":"conniveRound","body":[{"op":"draw","players":"you","amount":1},{"op":"discard","player":"you","count":1,"bind":"connived","prompt":"Connive: discard a card. If it is not a land card, the creature gets a +1/+1 counter."},{"op":"mark","mark":"conniveCounterIfNonland","cardsFrom":"connived","data":{"targetCardId":"bear"}}]}]}]}, (t) => { t.seats[0].handCards.push(card('hand-land', 'Hand Land', 'Land')) }, 'hand-land'],
  ['connive empty hand and library', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"bear"},"match":{}},"then":[{"do":"forEach","objects":{"card":"bear"},"bind":"conniver","body":[{"do":"forEach","times":1,"bind":"conniveRound","body":[{"op":"draw","players":{"binding":"conniver"},"amount":1},{"op":"discard","player":{"binding":"conniver"},"count":1,"bind":"connived","prompt":"Connive: discard a card. If it is not a land card, the creature gets a +1/+1 counter."},{"op":"mark","mark":"conniveCounterIfNonland","cardsFrom":"connived","data":{"targetCardId":"bear"}}]}]}],"else":[{"do":"require","condition":{"playerExists":"you"},"error":"The player performing Connive is no longer in the game."},{"do":"forEach","times":1,"bind":"conniveRound","body":[{"op":"draw","players":"you","amount":1},{"op":"discard","player":"you","count":1,"bind":"connived","prompt":"Connive: discard a card. If it is not a land card, the creature gets a +1/+1 counter."},{"op":"mark","mark":"conniveCounterIfNonland","cardsFrom":"connived","data":{"targetCardId":"bear"}}]}]}]}, (t) => { t.seats[0].handCards.length = 0; t.seats[0].mainDeck.length = 0 }],
  ['eldraziMonumentUpkeepChoice creature', {"type":"effectProgram","program":[{"do":"if","condition":{"exists":{"controller":"you","types":["Creature"]}},"then":[{"do":"chooseObjects","chooser":"you","min":1,"max":1,"bind":"sacrificed","from":{"controller":"you","types":["Creature"]},"prompt":"Choose a creature to sacrifice."},{"op":"sacrifice","objects":{"binding":"sacrificed"}}],"else":[{"op":"sacrifice","objects":{"source":true}}]}]}, undefined, 'bear'],
  ['eldraziMonumentUpkeepChoice no creature', {"type":"effectProgram","program":[{"do":"if","condition":{"exists":{"controller":"you","types":["Creature"]}},"then":[{"do":"chooseObjects","chooser":"you","min":1,"max":1,"bind":"sacrificed","from":{"controller":"you","types":["Creature"]},"prompt":"Choose a creature to sacrifice."},{"op":"sacrifice","objects":{"binding":"sacrificed"}}],"else":[{"op":"sacrifice","objects":{"source":true}}]}]}, (t) => { t.seats[0].battlefieldCards = t.seats[0].battlefieldCards.filter((c) => !/Creature/.test(c.type_line)) }],
  ['vexingArcanixNameChoice match', {"type":"effectProgram","program":[{"do":"if","condition":{"playerExists":{"set":"all","seatedOnly":true,"where":{"seats":[2]}}},"then":[{"do":"chooseName","chooser":{"seat":2},"nameKind":"cardName","bind":"arcanixName","prompt":"Choose a card name for Vexing Arcanix."},{"do":"if","condition":{"compare":{"librarySize":{"seat":2}},"is":"gt","to":0},"then":[{"do":"if","condition":{"libraryTopNamed":{"player":{"seat":2},"nameFrom":"arcanixName"}},"then":[{"op":"mark","mark":"libraryTopToHand","player":{"seat":2}}],"else":[{"op":"mark","mark":"libraryTopToGraveyard","player":{"seat":2}},{"do":"forEach","players":{"seat":2},"bind":"missed","body":[{"op":"dealDamage","amount":2,"targetSeatId":{"binding":"missed"}}]}]}]}]}]}, (t) => { t.stack.kind = 'activatedAbility'; t.seats[1].mainDeck.push(card('arc-top', 'Arc Top', 'Sorcery', { ownerSeatId: 2 })) }, 'Arc Top'],
  ['vexingArcanixNameChoice miss', {"type":"effectProgram","program":[{"do":"if","condition":{"playerExists":{"set":"all","seatedOnly":true,"where":{"seats":[2]}}},"then":[{"do":"chooseName","chooser":{"seat":2},"nameKind":"cardName","bind":"arcanixName","prompt":"Choose a card name for Vexing Arcanix."},{"do":"if","condition":{"compare":{"librarySize":{"seat":2}},"is":"gt","to":0},"then":[{"do":"if","condition":{"libraryTopNamed":{"player":{"seat":2},"nameFrom":"arcanixName"}},"then":[{"op":"mark","mark":"libraryTopToHand","player":{"seat":2}}],"else":[{"op":"mark","mark":"libraryTopToGraveyard","player":{"seat":2}},{"do":"forEach","players":{"seat":2},"bind":"missed","body":[{"op":"dealDamage","amount":2,"targetSeatId":{"binding":"missed"}}]}]}]}]}]}, (t) => { t.stack.kind = 'activatedAbility'; t.seats[1].mainDeck.push(card('arc-top', 'Arc Top', 'Sorcery', { ownerSeatId: 2 })) }, 'Other Name'],
  ['cursedScrollNameChoice single card', {"type":"effectProgram","program":[{"do":"chooseName","chooser":"you","nameKind":"cardName","bind":"scrollName","prompt":"Choose a card name for Cursed Scroll."},{"op":"bindRandomHandCard","player":"you","bind":"revealed"},{"do":"if","condition":{"cardNamed":{"cardFrom":"revealed","nameFrom":"scrollName"}},"then":[{"op":"dealDamage","amount":2,"targetSeatId":2}]}]}, (t) => { t.stack.kind = 'activatedAbility'; t.seats[0].handCards = [card('only', 'Only Card', 'Instant')] }, 'Only Card'],
  ['machineGodEffigyCopyChoice', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"copied","prompt":"You may choose a creature to copy.","from":{"cards":{"decline":"Decline","zones":[{"zone":"battlefield","label":"Copy","where":{"types":["Creature"]}}]}}},{"op":"mark","mark":"effigyCopiedCreature","cardFrom":"copied"}]}, (t) => { t.stack.kind = 'spell' }, 'elf'],
  ['imposterMechCopyChoice', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"copied","prompt":"You may choose a creature to copy.","from":{"cards":{"decline":"Decline","zones":[{"zone":"battlefield","label":"Copy","where":{"types":["Creature"],"controller":"opponents"}}]}}},{"op":"mark","mark":"imposterMechCopiedCreature","cardFrom":"copied"}]}, (t) => { t.stack.kind = 'spell' }, 'elf'],
  ['cursedMirrorCopyChoice', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"copied","prompt":"You may choose a creature to copy.","from":{"cards":{"decline":"Decline","zones":[{"zone":"battlefield","label":"Copy","where":{"types":["Creature"]}}]}}},{"op":"mark","mark":"cursedMirrorCopiedCreature","cardFrom":"copied"}]}, (t) => { t.stack.kind = 'spell' }, 'bear'],
  ['cursedMirrorCopyChoice decline', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"copied","prompt":"You may choose a creature to copy.","from":{"cards":{"decline":"Decline","zones":[{"zone":"battlefield","label":"Copy","where":{"types":["Creature"]}}]}}},{"op":"mark","mark":"cursedMirrorCopiedCreature","cardFrom":"copied"}]}, (t) => { t.stack.kind = 'spell' }, 'decline'],
  ['gainControlChoice choose player', {"type":"effectProgram","program":[{"do":"if","condition":{"all":[{"objects":{"card":"bear"},"match":{"controller":"you"}},{"compare":{"countPlayers":"opponents"},"is":"gte","to":1}]},"then":[{"do":"choosePlayer","chooser":"you","bind":"recipient","from":"opponents","prompt":"Choose another player who may gain control of the permanent."},{"do":"may","chooser":{"binding":"recipient"},"yesLabel":"Accept","noLabel":"Decline","prompt":"Gain control of the permanent?","then":[{"op":"giveControl","objects":{"card":"bear"},"to":{"binding":"recipient"}}]}]}]}, null, { seatId: 2 }],
  ['chooseForcefieldAttacker', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"forcefieldAttacker","prompt":"Choose an unblocked creature attacking you.","from":{"cards":{"zones":[{"zone":"battlefield","where":{"types":["Creature"],"attackingYouUnblocked":true}}]}}},{"do":"if","condition":{"all":[{"bound":"forcefieldAttacker"},{"objects":{"source":true},"match":{}},{"playerExists":"you"}]},"then":[{"op":"addReplacement","damageSourceFrom":"forcefieldAttacker","effect":{"sourceCardId":"sourceCard","targetSeatId":"controller","eventType":"damage","duration":"untilEndOfTurn","combatDamageOnly":true,"remainingUses":1,"operation":{"type":"preventToOne"}}}]}]}, (t) => { t.stack.kind = 'activatedAbility'; t.turnState.attackers = [{ cardId: 'elf', defenderSeatId: 1 }, { cardId: 'elf2', defenderSeatId: 1 }]; t.seats[1].battlefieldCards.push(card('elf2', 'Elf Two', 'Creature — Elf', { ownerSeatId: 2 })) }, 'elf2'],
  ['opponentMayPayLife pay', {"type":"effectProgram","program":[{"do":"if","condition":{"cardIn":{"card":"sac-relic","zone":"graveyard","where":{"token":false}}},"then":[{"do":"if","condition":{"compare":{"lifeTotal":{"seat":2}},"is":"gte","to":2},"then":[{"do":"may","chooser":{"seat":2},"yesLabel":"Pay 2 life","noLabel":"Return the permanent","prompt":"Pay 2 life, or the sacrificed permanent returns.","then":[{"op":"loseLife","players":{"seat":2},"amount":2}],"else":[{"op":"returnPermanentFromGraveyard","card":"sac-relic"}]}],"else":[{"op":"returnPermanentFromGraveyard","card":"sac-relic"}]}]}]}, (t) => { t.seats[0].graveyardCards.push(card('sac-relic', 'Sac Relic', 'Artifact')) }, 'yes'],
  ['opponentMayPayLife return', {"type":"effectProgram","program":[{"do":"if","condition":{"cardIn":{"card":"sac-relic","zone":"graveyard","where":{"token":false}}},"then":[{"do":"if","condition":{"compare":{"lifeTotal":{"seat":2}},"is":"gte","to":2},"then":[{"do":"may","chooser":{"seat":2},"yesLabel":"Pay 2 life","noLabel":"Return the permanent","prompt":"Pay 2 life, or the sacrificed permanent returns.","then":[{"op":"loseLife","players":{"seat":2},"amount":2}],"else":[{"op":"returnPermanentFromGraveyard","card":"sac-relic"}]}],"else":[{"op":"returnPermanentFromGraveyard","card":"sac-relic"}]}]}]}, (t) => { t.seats[0].graveyardCards.push(card('sac-relic', 'Sac Relic', 'Artifact')) }, 'no'],
  ['opponentMayPayLife cannot pay', {"type":"effectProgram","program":[{"do":"if","condition":{"cardIn":{"card":"sac-relic","zone":"graveyard","where":{"token":false}}},"then":[{"do":"if","condition":{"compare":{"lifeTotal":{"seat":2}},"is":"gte","to":99},"then":[{"do":"may","chooser":{"seat":2},"yesLabel":"Pay 99 life","noLabel":"Return the permanent","prompt":"Pay 99 life, or the sacrificed permanent returns.","then":[{"op":"loseLife","players":{"seat":2},"amount":99}],"else":[{"op":"returnPermanentFromGraveyard","card":"sac-relic"}]}],"else":[{"op":"returnPermanentFromGraveyard","card":"sac-relic"}]}]}]}, (t) => { t.seats[0].graveyardCards.push(card('sac-relic', 'Sac Relic', 'Artifact')) }],
  ['mirrorOfFateChoice', {"type":"effectProgram","program":[{"do":"if","condition":{"playerExists":"you"},"then":[{"do":"chooseObjects","chooser":"you","bind":"fateCards","min":0,"max":7,"prompt":"Choose up to seven face-up exiled cards you own to put on top of your library.","from":{"cards":{"zones":[{"zone":"exile","where":{"owner":"you","faceUp":true}}]}}},{"op":"mark","mark":"libraryExiledForChosenExiledCards","player":"you","cardsFrom":"fateCards"}]}]}, (t) => { t.stack.kind = 'activatedAbility'; for (const extra of t.seats.slice(2)) extra.isEliminated = true; t.seats[0].exileCards.push(card('fate-a', 'Fate A', 'Instant'), card('fate-b', 'Fate B', 'Sorcery'), card('fate-hidden', 'Hidden', 'Instant', { faceDown: true })) }, { cardIds: ['fate-b'] }],
  ['purgingScytheUpkeepChoice tie', {"type":"effectProgram","program":[{"op":"bindNumber","bind":"least","amount":{"leastToughness":{"types":["Creature"]}}},{"do":"if","condition":{"exists":{"types":["Creature"]}},"then":[{"do":"chooseOption","chooser":"you","bind":"scytheTarget","prompt":"Choose a creature tied for least toughness.","from":{"cards":{"zones":[{"zone":"battlefield","where":{"types":["Creature"],"toughnessIsBound":"least"}}]}}},{"do":"if","condition":{"bound":"scytheTarget"},"then":[{"op":"dealDamage","targetCardId":{"binding":"scytheTarget"},"amount":2}]}]}]}, (t) => { t.stack.kind = 'triggeredAbility'; for (const id of ['bear', 'elf']) Object.assign(t.seats.flatMap((seat) => seat.battlefieldCards).find((c) => c.id === id), { power: '2', toughness: '2' }); for (const id of ['golem', 'construct']) Object.assign(t.seats[0].battlefieldCards.find((c) => c.id === id), { power: '5', toughness: '5' }) }, 'elf'],
  ['purgingScytheUpkeepChoice single', {"type":"effectProgram","program":[{"op":"bindNumber","bind":"least","amount":{"leastToughness":{"types":["Creature"]}}},{"do":"if","condition":{"exists":{"types":["Creature"]}},"then":[{"do":"chooseOption","chooser":"you","bind":"scytheTarget","prompt":"Choose a creature tied for least toughness.","from":{"cards":{"zones":[{"zone":"battlefield","where":{"types":["Creature"],"toughnessIsBound":"least"}}]}}},{"do":"if","condition":{"bound":"scytheTarget"},"then":[{"op":"dealDamage","targetCardId":{"binding":"scytheTarget"},"amount":2}]}]}]}, (t) => { for (const id of ['bear', 'elf']) Object.assign(t.seats.flatMap((seat) => seat.battlefieldCards).find((c) => c.id === id), { power: '2', toughness: '2' }); for (const id of ['golem', 'construct']) Object.assign(t.seats[0].battlefieldCards.find((c) => c.id === id), { power: '5', toughness: '5' }); t.seats.flatMap((seat) => seat.battlefieldCards).find((c) => c.id === 'elf').toughness = '4' }],
  ['exileCombatCreatureChoice exile', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"godsendTarget","prompt":"You may exile one of the creatures in combat with {source}.","from":{"cards":{"zones":[{"zone":"battlefield","label":"Exile","where":{"cardIds":["bear","elf"],"types":["Creature"]}}],"decline":"Decline"}}},{"do":"if","condition":{"bound":"godsendTarget"},"then":[{"op":"move","objects":{"binding":"godsendTarget"},"to":"exile","creature":true,"exiledWithCardId":"sourceCard"}]}]}, undefined, 'elf'],
  ['exileCombatCreatureChoice decline', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"godsendTarget","prompt":"You may exile one of the creatures in combat with {source}.","from":{"cards":{"zones":[{"zone":"battlefield","label":"Exile","where":{"cardIds":["bear","elf"],"types":["Creature"]}}],"decline":"Decline"}}},{"do":"if","condition":{"bound":"godsendTarget"},"then":[{"op":"move","objects":{"binding":"godsendTarget"},"to":"exile","creature":true,"exiledWithCardId":"sourceCard"}]}]}, undefined, 'decline'],
  ['damageAttachedCreatureToTargetCreatureChoice', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The equipped creature.","from":{"equippedBySource":true,"types":["Creature"]},"bind":"equipped"},{"do":"if","condition":{"bound":"equipped"},"then":[{"do":"chooseOption","chooser":"you","bind":"bowTarget","prompt":"Choose up to one opposing creature for the equipped creature to damage.","from":{"cards":{"zones":[{"zone":"battlefield","where":{"controller":"opponents","types":["Creature"],"targetable":true}}],"decline":"Decline"}}},{"do":"if","condition":{"bound":"bowTarget"},"then":[{"op":"dealDamage","sourceCardId":{"binding":"equipped"},"targetCardId":{"binding":"bowTarget"},"amount":{"attachedCreaturePower":true}}]}]}]}, (t) => { t.stack.kind = 'triggeredAbility'; const src = t.seats[0].battlefieldCards.find((c) => c.id === 'source'); src.type_line = 'Artifact — Equipment'; src.attachedToCardId = 'bear'; Object.assign(t.seats[0].battlefieldCards.find((c) => c.id === 'bear'), { power: '3', toughness: '3' }); t.seats[1].battlefieldCards.push(card('elf2', 'Elf Two', 'Creature — Elf', { ownerSeatId: 2, toughness: '5' })) }, 'elf2'],
  ['damageAttachedCreatureToTargetCreatureChoice decline', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The equipped creature.","from":{"equippedBySource":true,"types":["Creature"]},"bind":"equipped"},{"do":"if","condition":{"bound":"equipped"},"then":[{"do":"chooseOption","chooser":"you","bind":"bowTarget","prompt":"Choose up to one opposing creature for the equipped creature to damage.","from":{"cards":{"zones":[{"zone":"battlefield","where":{"controller":"opponents","types":["Creature"],"targetable":true}}],"decline":"Decline"}}},{"do":"if","condition":{"bound":"bowTarget"},"then":[{"op":"dealDamage","sourceCardId":{"binding":"equipped"},"targetCardId":{"binding":"bowTarget"},"amount":{"attachedCreaturePower":true}}]}]}]}, (t) => { t.stack.kind = 'triggeredAbility'; const src = t.seats[0].battlefieldCards.find((c) => c.id === 'source'); src.type_line = 'Artifact — Equipment'; src.attachedToCardId = 'bear'; Object.assign(t.seats[0].battlefieldCards.find((c) => c.id === 'bear'), { power: '3', toughness: '3' }); t.seats[1].battlefieldCards.push(card('elf2', 'Elf Two', 'Creature — Elf', { ownerSeatId: 2, toughness: '5' })) }, 'decline'],
  ['redirectAttacker planeswalker', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"redirect","prompt":"Choose a new player, planeswalker, or Battle for the attacker to attack, or decline.","from":{"attackRedirectsFor":{"card":"elf"}}},{"op":"mark","mark":"attackRedirected","cardFrom":"redirect","data":{"attackerId":"elf"}}]}, (t) => { t.stack.kind = 'triggeredAbility'; t.turnState.attackers = [{ cardId: 'elf', defenderSeatId: 1 }]; t.seats[0].battlefieldCards.push(card('pw', 'Walker', 'Legendary Planeswalker — Jace')) }, 'pw'],
  ['redirectAttacker decline', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"redirect","prompt":"Choose a new player, planeswalker, or Battle for the attacker to attack, or decline.","from":{"attackRedirectsFor":{"card":"elf"}}},{"op":"mark","mark":"attackRedirected","cardFrom":"redirect","data":{"attackerId":"elf"}}]}, (t) => { t.stack.kind = 'triggeredAbility'; t.turnState.attackers = [{ cardId: 'elf', defenderSeatId: 1 }]; t.seats[0].battlefieldCards.push(card('pw', 'Walker', 'Legendary Planeswalker — Jace')) }, 'decline'],
  ['forebodingSteamboatEntryChoice forced', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"source":true},"match":{}},"then":[{"do":"forEach","players":{"set":"all"},"bind":"exiler","body":[{"do":"chooseObjects","chooser":{"binding":"exiler"},"bind":"steamboatExiled","count":2,"prompt":"Exile two nontoken creatures you control (or the one you have).","from":{"controller":{"binding":"exiler"},"token":false,"typeLineHas":"Creature","lacksTypeLineHas":"Vehicle"}},{"do":"forEach","entries":"steamboatExiled","bind":"steamboatCard","body":[{"op":"mark","mark":"creatureExiledUntilSourceLeaves","cardFrom":"steamboatCard"}]}]}]}]}, (t) => { t.seats[1].battlefieldCards.push(card('elf2', 'Elf Two', 'Creature — Elf', { ownerSeatId: 2 })); t.seats[0].battlefieldCards = t.seats[0].battlefieldCards.filter((c) => c.id !== 'golem' && c.id !== 'construct') }],
  ['forebodingSteamboatAttackChoice', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"steamboatCard","prompt":"Choose a card exiled with Foreboding Steamboat to put into its owner’s graveyard.","from":{"cards":{"zones":[{"zone":"exile","where":{"exiledWithSource":true}}]}}},{"do":"if","condition":{"bound":"steamboatCard"},"then":[{"op":"mark","mark":"linkedExileCardToGraveyard","cardFrom":"steamboatCard","data":{"sourceCardId":"source"}},{"do":"require","condition":{"playerExists":"you"},"error":"The player investigating cannot create Clue tokens right now."},{"op":"createTokens","token":{"name":"Clue","typeLine":"Token Artifact — Clue","colors":[],"keywords":[],"oracleText":"{2}, Sacrifice this token: Draw a card."},"amount":1}]}]}, (t) => { t.seats[1].exileCards.push(card('linked-a', 'Linked A', 'Creature — A', { ownerSeatId: 2, exiledWithCardId: 'source' }), card('linked-b', 'Linked B', 'Creature — B', { ownerSeatId: 2, exiledWithCardId: 'source' })) }, 'linked-b'],
  ['coalitionRelicManaChoices', {"type":"effectProgram","program":[{"op":"bindNumber","bind":"charge","amount":{"counters":"charge","of":{"lookup":"battlefield"}}},{"do":"if","condition":{"compare":{"boundNumber":"charge"},"is":"gt","to":0},"then":[{"op":"mark","mark":"chargeCountersCleared","card":"source"},{"do":"forEach","times":{"boundNumber":"charge"},"bind":"pass","body":[{"do":"chooseOption","chooser":{"seat":1},"bind":"eventMana","prompt":"Choose one of the mana types produced by that land.","from":{"values":[{"value":"white","label":"White"},{"value":"blue","label":"Blue"},{"value":"black","label":"Black"},{"value":"red","label":"Red"},{"value":"green","label":"Green"}]}},{"do":"if","condition":{"chosen":"eventMana","value":"white"},"then":[{"op":"addMana","player":{"seat":1},"color":"white","amount":1}]},{"do":"if","condition":{"chosen":"eventMana","value":"blue"},"then":[{"op":"addMana","player":{"seat":1},"color":"blue","amount":1}]},{"do":"if","condition":{"chosen":"eventMana","value":"black"},"then":[{"op":"addMana","player":{"seat":1},"color":"black","amount":1}]},{"do":"if","condition":{"chosen":"eventMana","value":"red"},"then":[{"op":"addMana","player":{"seat":1},"color":"red","amount":1}]},{"do":"if","condition":{"chosen":"eventMana","value":"green"},"then":[{"op":"addMana","player":{"seat":1},"color":"green","amount":1}]}]}]}]}, undefined, 'red'],
  ['coalitionRelicManaChoices none', {"type":"effectProgram","program":[{"op":"bindNumber","bind":"charge","amount":{"counters":"charge","of":{"lookup":"battlefield"}}},{"do":"if","condition":{"compare":{"boundNumber":"charge"},"is":"gt","to":0},"then":[{"op":"mark","mark":"chargeCountersCleared","card":"source"},{"do":"forEach","times":{"boundNumber":"charge"},"bind":"pass","body":[{"do":"chooseOption","chooser":{"seat":1},"bind":"eventMana","prompt":"Choose one of the mana types produced by that land.","from":{"values":[{"value":"white","label":"White"},{"value":"blue","label":"Blue"},{"value":"black","label":"Black"},{"value":"red","label":"Red"},{"value":"green","label":"Green"}]}},{"do":"if","condition":{"chosen":"eventMana","value":"white"},"then":[{"op":"addMana","player":{"seat":1},"color":"white","amount":1}]},{"do":"if","condition":{"chosen":"eventMana","value":"blue"},"then":[{"op":"addMana","player":{"seat":1},"color":"blue","amount":1}]},{"do":"if","condition":{"chosen":"eventMana","value":"black"},"then":[{"op":"addMana","player":{"seat":1},"color":"black","amount":1}]},{"do":"if","condition":{"chosen":"eventMana","value":"red"},"then":[{"op":"addMana","player":{"seat":1},"color":"red","amount":1}]},{"do":"if","condition":{"chosen":"eventMana","value":"green"},"then":[{"op":"addMana","player":{"seat":1},"color":"green","amount":1}]}]}]}]}, (t) => { t.seats[0].battlefieldCards.find((c) => c.id === 'source').chargeCounters = 0 }],
  ['exileTopTwoChooseOnePlayPermission', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The ability controller is no longer in the game."},{"do":"chooseObjects","chooser":"you","prompt":"The top two cards of your library.","min":0,"max":100,"all":true,"bind":"deskExiled","from":{"cards":{"player":"you","zones":[{"zone":"library","top":2}]}}},{"do":"forEach","entries":"deskExiled","bind":"deskEntry","body":[{"op":"mark","mark":"libraryTopExiledToController","data":{"librarySeatId":"controller"}}]},{"do":"chooseOption","chooser":"you","bind":"deskCard","prompt":"Choose one of the exiled cards. You may play it until the end of your next turn.","from":{"cards":{"player":"you","zones":[{"zone":"exile","where":{"bound":"deskExiled"}}]}}},{"op":"mark","mark":"playableUntilEndOfNextTurn","cardFrom":"deskCard"}]}, (t) => { t.stack.kind = 'activatedAbility' }, 'deck-1-4'],
  ['exileTopTwoChooseOnePlayPermission one card', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The ability controller is no longer in the game."},{"do":"chooseObjects","chooser":"you","prompt":"The top two cards of your library.","min":0,"max":100,"all":true,"bind":"deskExiled","from":{"cards":{"player":"you","zones":[{"zone":"library","top":2}]}}},{"do":"forEach","entries":"deskExiled","bind":"deskEntry","body":[{"op":"mark","mark":"libraryTopExiledToController","data":{"librarySeatId":"controller"}}]},{"do":"chooseOption","chooser":"you","bind":"deskCard","prompt":"Choose one of the exiled cards. You may play it until the end of your next turn.","from":{"cards":{"player":"you","zones":[{"zone":"exile","where":{"bound":"deskExiled"}}]}}},{"op":"mark","mark":"playableUntilEndOfNextTurn","cardFrom":"deskCard"}]}, (t) => { t.stack.kind = 'activatedAbility'; t.seats[0].mainDeck.splice(0, t.seats[0].mainDeck.length - 1) }],
  ['landTopCardChoice snow hand', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The library for this land ability is unavailable."},{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top card of your library.","bind":"top","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1}]}}},{"do":"if","condition":{"bound":"top"},"then":[{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"typeLineHas":"Snow"}}},"then":[{"do":"chooseOption","chooser":"you","bind":"topCard","prompt":"The top card is {bound:top}. Choose what to do with it.","from":{"values":[{"value":"hand","label":"Put it into your hand"},{"value":"leave","label":"Leave it on top"}]}}]},{"do":"if","condition":{"chosen":"topCard","value":"hand"},"then":[{"op":"mark","mark":"libraryTopToHand","player":"you"}]}]}]}, (t) => { t.seats[0].mainDeck.push(card('snowy', 'Snow-Covered Forest', 'Basic Snow Land — Forest')) }, 'hand'],
  ['landTopCardChoice snow leave', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The library for this land ability is unavailable."},{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top card of your library.","bind":"top","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1}]}}},{"do":"if","condition":{"bound":"top"},"then":[{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"typeLineHas":"Snow"}}},"then":[{"do":"chooseOption","chooser":"you","bind":"topCard","prompt":"The top card is {bound:top}. Choose what to do with it.","from":{"values":[{"value":"hand","label":"Put it into your hand"},{"value":"leave","label":"Leave it on top"}]}}]},{"do":"if","condition":{"chosen":"topCard","value":"hand"},"then":[{"op":"mark","mark":"libraryTopToHand","player":"you"}]}]}]}, (t) => { t.seats[0].mainDeck.push(card('snowy', 'Snow-Covered Forest', 'Basic Snow Land — Forest')) }, 'leave'],
  ['landTopCardChoice mount bottom', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The library for this land ability is unavailable."},{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top card of your library.","bind":"top","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1}]}}},{"do":"if","condition":{"bound":"top"},"then":[{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"typeLineHas":"Mount"}}},"then":[{"do":"chooseOption","chooser":"you","bind":"topCard","prompt":"The top card is {bound:top}. Choose what to do with it.","from":{"values":[{"value":"hand","label":"Put it into your hand"},{"value":"bottom","label":"Put it on the bottom of your library"},{"value":"leave","label":"Leave it on top"}]}}],"else":[{"do":"chooseOption","chooser":"you","bind":"topCard","prompt":"The top card is {bound:top}. Choose what to do with it.","from":{"values":[{"value":"bottom","label":"Put it on the bottom of your library"},{"value":"leave","label":"Leave it on top"}]}}]},{"do":"if","condition":{"chosen":"topCard","value":"hand"},"then":[{"op":"mark","mark":"libraryTopToHand","player":"you"}]},{"do":"if","condition":{"chosen":"topCard","value":"bottom"},"then":[{"op":"mark","mark":"libraryTopToBottom","player":"you"}]}]}]}, undefined, 'bottom'],
  ['landTopCardChoice no match', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The library for this land ability is unavailable."},{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top card of your library.","bind":"top","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1}]}}},{"do":"if","condition":{"bound":"top"},"then":[{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"typeLineHas":"Snow"}}},"then":[{"do":"chooseOption","chooser":"you","bind":"topCard","prompt":"The top card is {bound:top}. Choose what to do with it.","from":{"values":[{"value":"hand","label":"Put it into your hand"},{"value":"leave","label":"Leave it on top"}]}}]},{"do":"if","condition":{"chosen":"topCard","value":"hand"},"then":[{"op":"mark","mark":"libraryTopToHand","player":"you"}]}]}]}],
  ['landTopCardChoice basic land battlefield', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The library for this land ability is unavailable."},{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top card of your library.","bind":"top","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1}]}}},{"do":"if","condition":{"bound":"top"},"then":[{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"types":["Land"],"typeLineHas":"Basic"}}},"then":[{"do":"chooseOption","chooser":"you","bind":"topCard","prompt":"The top card is {bound:top}. Choose what to do with it.","from":{"values":[{"value":"battlefieldTapped","label":"Put it onto the battlefield tapped"},{"value":"leave","label":"Leave it on top"}]}}]},{"do":"if","condition":{"chosen":"topCard","value":"battlefieldTapped"},"then":[{"op":"mark","mark":"libraryCardOntoBattlefieldTapped","cardFrom":"top"}]}]}]}, (t) => { t.seats[0].mainDeck.push(card('snowy', 'Snow-Covered Forest', 'Basic Snow Land — Forest')) }, 'battlefieldTapped'],
  ['gatheringStoneTopCardChoice hand', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top card of your library.","bind":"top","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1}]}}},{"do":"if","condition":{"bound":"top"},"then":[{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"types":["Creature"],"sourceChosenCreatureType":true}}},"then":[{"do":"chooseOption","chooser":"you","bind":"topCard","prompt":"Choose what to do with the top card of your library.","from":{"values":[{"value":"hand","label":"Put it into your hand"},{"value":"graveyard","label":"Put it into your graveyard"},{"value":"leave","label":"Leave it on top"}]}}],"else":[{"do":"chooseOption","chooser":"you","bind":"topCard","prompt":"Choose what to do with the top card of your library.","from":{"values":[{"value":"graveyard","label":"Put it into your graveyard"},{"value":"leave","label":"Leave it on top"}]}}]},{"do":"if","condition":{"chosen":"topCard","value":"hand"},"then":[{"op":"mark","mark":"libraryTopToHand","player":"you"}]},{"do":"if","condition":{"chosen":"topCard","value":"graveyard"},"then":[{"op":"mark","mark":"libraryTopToGraveyard","player":"you"}]}]}]}, (t) => { t.seats[0].mainDeck.push(card('topelf', 'Top Elf', 'Creature — Elf')); t.seats[0].battlefieldCards.find((c) => c.id === 'source').chosenCreatureType = 'Elf' }, 'hand'],
  ['gatheringStoneTopCardChoice graveyard', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top card of your library.","bind":"top","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1}]}}},{"do":"if","condition":{"bound":"top"},"then":[{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"types":["Creature"],"sourceChosenCreatureType":true}}},"then":[{"do":"chooseOption","chooser":"you","bind":"topCard","prompt":"Choose what to do with the top card of your library.","from":{"values":[{"value":"hand","label":"Put it into your hand"},{"value":"graveyard","label":"Put it into your graveyard"},{"value":"leave","label":"Leave it on top"}]}}],"else":[{"do":"chooseOption","chooser":"you","bind":"topCard","prompt":"Choose what to do with the top card of your library.","from":{"values":[{"value":"graveyard","label":"Put it into your graveyard"},{"value":"leave","label":"Leave it on top"}]}}]},{"do":"if","condition":{"chosen":"topCard","value":"hand"},"then":[{"op":"mark","mark":"libraryTopToHand","player":"you"}]},{"do":"if","condition":{"chosen":"topCard","value":"graveyard"},"then":[{"op":"mark","mark":"libraryTopToGraveyard","player":"you"}]}]}]}, (t) => { t.seats[0].mainDeck.push(card('topelf', 'Top Elf', 'Creature — Elf')); t.seats[0].battlefieldCards.find((c) => c.id === 'source').chosenCreatureType = 'Elf' }, 'graveyard'],
  ['kyrenArchiveTopCardChoice exile', {"type":"effectProgram","program":[{"do":"if","condition":{"compare":{"librarySize":"you"},"is":"gte","to":1},"then":[{"do":"may","chooser":"you","prompt":"You may exile the top card of your library face down.","yesLabel":"Exile it","noLabel":"Leave it","then":[{"op":"mark","mark":"libraryTopExiledFaceDownWithSource","player":"you"}]}]}]}, null, 'exile'],
  ['kyrenArchiveTopCardChoice leave', {"type":"effectProgram","program":[{"do":"if","condition":{"compare":{"librarySize":"you"},"is":"gte","to":1},"then":[{"do":"may","chooser":"you","prompt":"You may exile the top card of your library face down.","yesLabel":"Exile it","noLabel":"Leave it","then":[{"op":"mark","mark":"libraryTopExiledFaceDownWithSource","player":"you"}]}]}]}, null, 'leave'],
  ['landLibrarySelection graveyard rest', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The library for this land ability is unavailable."},{"op":"bindNumber","bind":"inspectCount","amount":3},{"do":"chooseObjects","chooser":"you","all":true,"bind":"inspected","prompt":"The top cards of your library.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":{"boundNumber":"inspectCount"}}]}}},{"do":"if","condition":{"bound":"inspected"},"then":[{"do":"if","condition":{"compare":{"boundCards":"inspected","where":{"types":["Creature"]}},"is":"gt","to":0},"then":[{"do":"chooseObjects","chooser":"you","bind":"librarySelected","min":0,"max":1,"prompt":"Choose a qualifying card to put into your hand, or none.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":{"boundNumber":"inspectCount"},"where":{"types":["Creature"]}}]}}},{"op":"mark","mark":"librarySelectedCardsMoved","cardsFrom":"librarySelected","data":{"destination":"hand"}},{"op":"mark","mark":"libraryInspectedRemainder","cardIdsFrom":"inspected","data":{"keep":"librarySelected","ordered":false,"remainingDestination":"graveyard"}}],"else":[{"op":"mark","mark":"libraryInspectedRemainder","cardIdsFrom":"inspected"}]}]}]}, (t) => { t.seats[0].mainDeck.push(card('lib-c', 'Lib Elf', 'Creature — Elf'), card('lib-b', 'Lib Rock', 'Artifact'), card('lib-a', 'Lib Bear', 'Creature — Bear')) }, 'lib-a'],
  ['landLibrarySelection decline graveyard', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The library for this land ability is unavailable."},{"op":"bindNumber","bind":"inspectCount","amount":3},{"do":"chooseObjects","chooser":"you","all":true,"bind":"inspected","prompt":"The top cards of your library.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":{"boundNumber":"inspectCount"}}]}}},{"do":"if","condition":{"bound":"inspected"},"then":[{"do":"if","condition":{"compare":{"boundCards":"inspected","where":{"types":["Creature"]}},"is":"gt","to":0},"then":[{"do":"chooseObjects","chooser":"you","bind":"librarySelected","min":0,"max":1,"prompt":"Choose a qualifying card to put into your hand, or none.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":{"boundNumber":"inspectCount"},"where":{"types":["Creature"]}}]}}},{"op":"mark","mark":"librarySelectedCardsMoved","cardsFrom":"librarySelected","data":{"destination":"hand"}},{"op":"mark","mark":"libraryInspectedRemainder","cardIdsFrom":"inspected","data":{"keep":"librarySelected","ordered":false,"remainingDestination":"graveyard"}}],"else":[{"op":"mark","mark":"libraryInspectedRemainder","cardIdsFrom":"inspected"}]}]}]}, (t) => { t.seats[0].mainDeck.push(card('lib-c', 'Lib Elf', 'Creature — Elf'), card('lib-b', 'Lib Rock', 'Artifact'), card('lib-a', 'Lib Bear', 'Creature — Bear')) }, 'decline'],
  ['landLibrarySelection no candidates', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The library for this land ability is unavailable."},{"op":"bindNumber","bind":"inspectCount","amount":3},{"do":"chooseObjects","chooser":"you","all":true,"bind":"inspected","prompt":"The top cards of your library.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":{"boundNumber":"inspectCount"}}]}}},{"do":"if","condition":{"bound":"inspected"},"then":[{"do":"if","condition":{"compare":{"boundCards":"inspected","where":{"subtype":"Dragon"}},"is":"gt","to":0},"then":[{"do":"chooseObjects","chooser":"you","bind":"librarySelected","min":0,"max":1,"prompt":"Choose a qualifying card to put into your hand, or none.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":{"boundNumber":"inspectCount"},"where":{"subtype":"Dragon"}}]}}},{"op":"mark","mark":"librarySelectedCardsMoved","cardsFrom":"librarySelected","data":{"destination":"hand"}},{"op":"mark","mark":"libraryInspectedRemainder","cardIdsFrom":"inspected","data":{"keep":"librarySelected","ordered":false,"remainingDestination":"graveyard"}}],"else":[{"op":"mark","mark":"libraryInspectedRemainder","cardIdsFrom":"inspected"}]}]}]}, (t) => { t.seats[0].mainDeck.push(card('lib-c', 'Lib Elf', 'Creature — Elf'), card('lib-b', 'Lib Rock', 'Artifact'), card('lib-a', 'Lib Bear', 'Creature — Bear')) }],
  ['landLibrarySelection one left', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The library for this land ability is unavailable."},{"op":"bindNumber","bind":"inspectCount","amount":2},{"do":"chooseObjects","chooser":"you","all":true,"bind":"inspected","prompt":"The top cards of your library.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":{"boundNumber":"inspectCount"}}]}}},{"do":"if","condition":{"bound":"inspected"},"then":[{"do":"if","condition":{"compare":{"boundCards":"inspected","where":{}},"is":"gt","to":0},"then":[{"do":"chooseObjects","chooser":"you","bind":"librarySelected","min":1,"max":1,"prompt":"Choose a qualifying card to put on top of your library.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":{"boundNumber":"inspectCount"},"where":{}}]}}},{"op":"mark","mark":"librarySelectedCardsMoved","cardsFrom":"librarySelected","data":{"destination":"libraryTop"}},{"do":"if","condition":{"compare":{"boundCards":"inspected","where":{"bound":"inspected","notBound":"librarySelected"}},"is":"gte","to":2},"then":[{"do":"chooseObjects","chooser":"you","all":true,"bind":"libraryRest","prompt":"The remaining cards.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":{"boundNumber":"inspectCount"},"where":{"bound":"inspected","notBound":"librarySelected"}}]}}},{"do":"orderObjects","chooser":"you","objects":"libraryRest","bind":"libraryOrder","prompt":"Order the remaining cards for the bottom of your library. The first card goes on the very bottom."},{"op":"mark","mark":"libraryInspectedRemainder","cardIdsFrom":"inspected","cardsFrom":"libraryOrder","data":{"keep":"librarySelected","ordered":true}}],"else":[{"op":"mark","mark":"libraryInspectedRemainder","cardIdsFrom":"inspected","data":{"keep":"librarySelected","ordered":false}}]}],"else":[{"op":"mark","mark":"libraryInspectedRemainder","cardIdsFrom":"inspected"}]}]}]}, (t) => { t.seats[0].mainDeck.push(card('lib-c', 'Lib Elf', 'Creature — Elf'), card('lib-b', 'Lib Rock', 'Artifact'), card('lib-a', 'Lib Bear', 'Creature — Bear')) }, 'lib-a'],
  ['lookAtTopCardsSelectToHand keep on top', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":{"seat":1},"all":true,"prompt":"The top cards of the library.","bind":"looked","from":{"cards":{"player":{"seat":1},"zones":[{"zone":"library","top":3}]}}},{"do":"if","condition":{"bound":"looked"},"then":[{"do":"chooseObjects","chooser":{"seat":1},"bind":"lookSelected","min":1,"max":1,"prompt":"Choose a card to put back on top of your library. The rest are exiled.","from":{"cards":{"player":{"seat":1},"zones":[{"zone":"library","top":3}]}}},{"op":"mark","mark":"lookAtTopCardsResolved","cardsFrom":"lookSelected","cardIdsFrom":"looked","data":{"placeSelectedOnTop":true,"exileUnselected":true,"shuffleRemainder":false}}]}]}, (t) => { t.seats[0].mainDeck.push(card('lib-c', 'Lib Elf', 'Creature — Elf'), card('lib-b', 'Lib Rock', 'Artifact'), card('lib-a', 'Lib Bear', 'Creature — Bear')) }, 'lib-b'],
  ['lookAtTopCardsSelectToHand exile rest', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top cards of the library.","bind":"looked","from":{"cards":{"player":"you","zones":[{"zone":"library","top":3}]}}},{"do":"if","condition":{"bound":"looked"},"then":[{"do":"chooseObjects","chooser":"you","bind":"lookSelected","min":1,"max":1,"prompt":"Choose a card to put into your hand.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":3}]}}},{"op":"mark","mark":"lookAtTopCardsResolved","cardsFrom":"lookSelected","cardIdsFrom":"looked","data":{"exileUnselected":true,"shuffleRemainder":false}}]}]}, (t) => { t.seats[0].mainDeck.push(card('lib-c', 'Lib Elf', 'Creature — Elf'), card('lib-b', 'Lib Rock', 'Artifact'), card('lib-a', 'Lib Bear', 'Creature — Bear')) }, 'lib-a'],
  ['lookAtTopCardsSelectToHand artifact', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top cards of the library.","bind":"looked","from":{"cards":{"player":"you","zones":[{"zone":"library","top":3}]}}},{"do":"if","condition":{"bound":"looked"},"then":[{"do":"chooseObjects","chooser":"you","bind":"lookSelected","min":0,"max":1,"prompt":"Choose a card to put into your hand, or none.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":3,"where":{"anyOf":[{"types":["Artifact"]},{"hasColor":"U"}]}}]}}},{"op":"mark","mark":"lookAtTopCardsResolved","cardsFrom":"lookSelected","cardIdsFrom":"looked","data":{"shuffleRemainder":false}}]}]}, (t) => { t.seats[0].mainDeck.push(card('lib-c', 'Lib Elf', 'Creature — Elf'), card('lib-b', 'Lib Rock', 'Artifact'), card('lib-a', 'Lib Bear', 'Creature — Bear')) }, 'lib-b'],
  ['lookAtTopCardsSelectToHand decline', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top cards of the library.","bind":"looked","from":{"cards":{"player":"you","zones":[{"zone":"library","top":2}]}}},{"do":"if","condition":{"bound":"looked"},"then":[{"do":"chooseObjects","chooser":"you","bind":"lookSelected","min":0,"max":1,"prompt":"Choose a card to put into your hand, or none.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":2}]}}},{"op":"mark","mark":"lookAtTopCardsResolved","cardsFrom":"lookSelected","cardIdsFrom":"looked","data":{"shuffleRemainder":false}}]}]}, (t) => { t.seats[0].mainDeck.push(card('lib-c', 'Lib Elf', 'Creature — Elf'), card('lib-b', 'Lib Rock', 'Artifact'), card('lib-a', 'Lib Bear', 'Creature — Bear')) }, 'decline'],
  ['landEntryPaymentChoice tap', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"entryPayment","prompt":"Tap an untapped permanent you control, or sacrifice {source}.","from":{"cards":{"player":"you","zones":[{"zone":"battlefield","where":{"tapped":false,"flipped":false},"label":"Tap"}],"decline":"Sacrifice it"}}},{"do":"if","condition":{"bound":"entryPayment"},"then":[{"op":"tap","objects":{"binding":"entryPayment"}}],"else":[{"op":"sacrifice","objects":{"source":true,"where":{"controller":"you"}}}]}]}, undefined, 'bear'],
  ['landEntryPaymentChoice nothing to tap', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"entryPayment","prompt":"Tap an untapped artifact or land you control, or sacrifice {source}.","from":{"cards":{"player":"you","zones":[{"zone":"battlefield","where":{"tapped":false,"flipped":false,"anyOf":[{"types":["Artifact"]},{"types":["Land"]}]},"label":"Tap"}],"decline":"Sacrifice it"}}},{"do":"if","condition":{"bound":"entryPayment"},"then":[{"op":"tap","objects":{"binding":"entryPayment"}}],"else":[{"op":"sacrifice","objects":{"source":true,"where":{"controller":"you"}}}]}]}, (t) => { for (const c of t.seats[0].battlefieldCards) c.rotation = 90 }],
  ['landEntryPaymentChoice pay', {"type":"effectProgram","program":[{"do":"payCost","payer":"you","mana":{"generic":1},"prompt":"Pay {1} or sacrifice {source}.","payLabel":"Pay {1}","declineLabel":"Sacrifice it","then":[],"else":[{"op":"sacrifice","objects":{"source":true,"where":{"controller":"you"}}}]}]}, (t) => { t.seats[0].manaCounters.colorless = 1 }, 'pay'],
  ['drawEachPlayerThenDiscard', {"type":"effectProgram","program":[{"op":"draw","players":{"set":"all","seatedOnly":true},"amount":1},{"do":"forEach","players":{"set":"all","seatedOnly":true},"bind":"discarder","body":[{"op":"discard","player":{"binding":"discarder"},"count":1}]}]}],
  ['discardThenUntapSource discard', {
    type: 'effectProgram',
    program: [
      { op: 'discard', player: 'you', count: 1, bind: 'discarded', optional: true },
      {
        do: 'if',
        condition: { bound: 'discarded' },
        then: [{ op: 'untap', objects: { source: true }, event: true }],
      },
    ],
  }, (t) => { t.stack.kind = 'triggeredAbility'; t.seats[0].battlefieldCards.find((c) => c.id === 'source').rotation = 90 }, 'h1'],
  ['discardThenUntapSource decline', {
    type: 'effectProgram',
    program: [
      { op: 'discard', player: 'you', count: 1, bind: 'discarded', optional: true },
      {
        do: 'if',
        condition: { bound: 'discarded' },
        then: [{ op: 'untap', objects: { source: true }, event: true }],
      },
    ],
  }, (t) => { t.stack.kind = 'triggeredAbility'; t.seats[0].battlefieldCards.find((c) => c.id === 'source').rotation = 90 }, 'decline'],
  ['candlesOfLengRevealTop draw', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"Candles of Leng cannot access its controller’s library and graveyard."},{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top card of the library.","bind":"top","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1}]}}},{"do":"if","condition":{"bound":"top"},"then":[{"op":"mark","mark":"topCardRevealed","player":"you","data":{"reason":"Candles of Leng"}},{"do":"if","condition":{"zoneHasSameName":{"player":"you","zone":"graveyard","cardFrom":"top"}},"then":[{"op":"mark","mark":"libraryTopToGraveyard","player":"you","data":{"milled":true}}],"else":[{"op":"draw","players":"you","amount":1}]}]}]}],
  ['candlesOfLengRevealTop duplicate', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"Candles of Leng cannot access its controller’s library and graveyard."},{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top card of the library.","bind":"top","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1}]}}},{"do":"if","condition":{"bound":"top"},"then":[{"op":"mark","mark":"topCardRevealed","player":"you","data":{"reason":"Candles of Leng"}},{"do":"if","condition":{"zoneHasSameName":{"player":"you","zone":"graveyard","cardFrom":"top"}},"then":[{"op":"mark","mark":"libraryTopToGraveyard","player":"you","data":{"milled":true}}],"else":[{"op":"draw","players":"you","amount":1}]}]}]}, (t) => { t.seats[0].graveyardCards.push(card('dup', t.seats[0].mainDeck.at(-1).name, 'Instant')) }],
  ['addPlusOneCounterIfGreater greater', {"type":"effectProgram","program":[{"do":"if","condition":{"all":[{"objects":{"card":"elf"},"match":{"types":["Creature"]}},{"any":[{"not":{"objects":{"card":"bear"},"match":{}}},{"objects":{"card":"bear"},"match":{"types":["Creature"]}}]},{"any":[{"compare":{"powerOf":{"card":"bear","lastKnown":2}},"is":"gt","to":{"powerOf":{"card":"elf"}}},{"compare":{"toughnessOf":{"card":"bear","lastKnown":2}},"is":"gt","to":{"toughnessOf":{"card":"elf"}}}]}]},"then":[{"op":"addCounters","objects":{"card":"elf","where":{"types":["Creature"]}},"counterType":"+1/+1","amount":1}]}]}],
  ['addPlusOneCounterIfGreater not greater', {"type":"effectProgram","program":[{"do":"if","condition":{"all":[{"objects":{"card":"bear"},"match":{"types":["Creature"]}},{"any":[{"not":{"objects":{"card":"elf"},"match":{}}},{"objects":{"card":"elf"},"match":{"types":["Creature"]}}]},{"any":[{"compare":{"powerOf":{"card":"elf","lastKnown":1}},"is":"gt","to":{"powerOf":{"card":"bear"}}},{"compare":{"toughnessOf":{"card":"elf","lastKnown":1}},"is":"gt","to":{"toughnessOf":{"card":"bear"}}}]}]},"then":[{"op":"addCounters","objects":{"card":"bear","where":{"types":["Creature"]}},"counterType":"+1/+1","amount":1}]}]}],
  ['returnMilledLandCardsToBattlefieldTapped', {"type":"effectProgram","program":[{"op":"mark","mark":"graveyardLandReturnedTapped","card":"milled-land"},{"op":"mark","mark":"graveyardLandReturnedTapped","card":"milled-spell"}]}, (t) => { t.seats[0].graveyardCards.push(card('milled-land', 'Milled Land', 'Land'), card('milled-spell', 'Milled Spell', 'Instant')) }],
  ['millUntilLandAndBuffCreature', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":2}},"error":"The defending player library or graveyard is unavailable."},{"op":"bindNumber","bind":"milled","amount":{"cardsUntilType":{"player":{"seat":2},"type":"Land"}}},{"do":"if","condition":{"compare":{"boundNumber":"milled"},"is":"gt","to":0},"then":[{"op":"mill","players":{"seat":2},"amount":{"boundNumber":"milled"}},{"do":"if","condition":{"objects":{"card":"bear"},"match":{"types":["Creature"]}},"then":[{"op":"modify","objects":{"card":"bear"},"duration":"untilEndOfTurn","power":{"boundNumber":"milled"},"toughness":0}]}]}]}, (t) => { t.seats[1].mainDeck.splice(1, 0, card('deep-land', 'Deep Land', 'Land')) }],
  ['millUntilLandAndBuffCreature no land', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":2}},"error":"The defending player library or graveyard is unavailable."},{"op":"bindNumber","bind":"milled","amount":{"cardsUntilType":{"player":{"seat":2},"type":"Land"}}},{"do":"if","condition":{"compare":{"boundNumber":"milled"},"is":"gt","to":0},"then":[{"op":"mill","players":{"seat":2},"amount":{"boundNumber":"milled"}},{"do":"if","condition":{"objects":{"card":"bear"},"match":{"types":["Creature"]}},"then":[{"op":"modify","objects":{"card":"bear"},"duration":"untilEndOfTurn","power":{"boundNumber":"milled"},"toughness":0}]}]}]}],
  ['discardRandomCard one card', {"type":"effectProgram","program":[{"op":"discard","player":"you","count":1,"random":true}]}, (t) => { t.seats[0].handCards.splice(1) }],
  ['discardRandomCard empty hand', {"type":"effectProgram","program":[{"op":"discard","player":"you","count":1,"random":true}]}, (t) => { t.seats[0].handCards = [] }],
  ['crewVehicle', {"type":"effectProgram","program":[{"op":"mark","mark":"vehicleCrewed","card":"source","data":{"crewCount":1,"crewCardIds":["bear"],"crewedByAssassin":true}}]}, (t) => { const v = t.seats[0].battlefieldCards.find((c) => c.id === 'source'); v.type_line = 'Artifact — Vehicle' }],
  ['crewVehicle second crew', {"type":"effectProgram","program":[{"op":"mark","mark":"vehicleCrewed","card":"source","data":{"crewCount":1,"crewCardIds":["bear"]}}]}, (t) => { const v = t.seats[0].battlefieldCards.find((c) => c.id === 'source'); v.type_line = 'Artifact — Vehicle'; v.isCrewedThisTurn = true; v.crewedByCardIdsThisTurn = ['bear'] }],
  ['saddleMount', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"horse"},"match":{"controller":"you","typeLineHas":"Mount"}},"then":[{"op":"mark","mark":"mountSaddled","card":"horse"}]}]}, (t) => { t.seats[0].battlefieldCards.push(card('horse', 'Horse', 'Creature — Horse Mount')) }],
  ['saddleMountTarget mount', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"horse","where":{"controller":"you","typeLineHas":"Mount"}},"match":{}},"then":[{"op":"mark","mark":"mountSaddled","card":"horse"}]}]}, (t) => { t.seats[0].battlefieldCards.push(card('horse', 'Horse', 'Creature — Horse Mount')) }],
  ['animateOrSaddleTarget vehicle', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"source","where":{"controller":"you","typeLineHas":"Mount"}},"match":{}},"then":[{"op":"mark","mark":"mountSaddled","card":"source"}],"else":[{"do":"if","condition":{"objects":{"card":"source","where":{"controller":"you","typeLineHas":"Vehicle"}},"match":{}},"then":[{"op":"animate","objects":{"card":"source"},"power":"fromTarget","toughness":"fromTarget","subtype":"Vehicle","allowNonland":true}]}]}]}, (t) => { const v = t.seats[0].battlefieldCards.find((c) => c.id === 'source'); v.type_line = 'Artifact — Vehicle'; v.power = '3'; v.toughness = '2' }],
  ['exileCrewedCreaturesUntilNextEndStep', { type: 'effectProgram', program: [{ op: 'mark', mark: 'crewedCreaturesExiledUntilEndStep' }] }, (t) => { t.seats[0].battlefieldCards.find((c) => c.id === 'source').crewedByCardIdsThisTurn = ['bear', 'golem'] }],
  ['returnExiledCrewedCreaturesTapped', {"type":"effectProgram","program":[{"op":"mark","mark":"crewedCreaturesReturnedTapped"}]}, (t) => { t.seats[0].exileCards.push(card('argosy-exiled', 'Crew Bear', 'Creature — Bear', { ownerSeatId: 1, goldenArgosyReturnAtNextEndStep: true, goldenArgosySourceCardId: 'source', goldenArgosyReturnControllerSeatId: 1 })) }],
  ['beginRipple none found', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":1}},"error":"The Ripple player is no longer in the game."},{"op":"mark","mark":"rippleBegun","player":{"seat":1},"data":{"amount":4,"cardName":"Surging Flame"}}]}],
  ['pumpkinBombsResolution', {"type":"effectProgram","program":[{"do":"require","condition":{"all":[{"objects":{"source":true},"match":{}},{"playerExists":{"seat":2}},{"not":{"objects":{"source":true},"match":{"controller":{"seat":2}}}}]},"error":"Pumpkin Bombs or its target opponent is no longer available."},{"op":"draw","players":"you","amount":3},{"op":"addCounters","objects":{"source":true},"counterType":"fuse","amount":1},{"op":"dealDamage","targetSeatId":2,"amount":{"counters":"fuse","of":{"lookup":"battlefield"}}},{"op":"giveControl","objects":{"source":true},"to":{"seat":2},"reportChange":true}]}],
  ['pumpkinBombsResolution own seat', {"type":"effectProgram","program":[{"do":"require","condition":{"all":[{"objects":{"source":true},"match":{}},{"playerExists":{"seat":1}},{"not":{"objects":{"source":true},"match":{"controller":{"seat":1}}}}]},"error":"Pumpkin Bombs or its target opponent is no longer available."},{"op":"draw","players":"you","amount":3},{"op":"addCounters","objects":{"source":true},"counterType":"fuse","amount":1},{"op":"dealDamage","targetSeatId":1,"amount":{"counters":"fuse","of":{"lookup":"battlefield"}}},{"op":"giveControl","objects":{"source":true},"to":{"seat":1},"reportChange":true}]}],
  ['revealUntilLandToBattlefieldTapped', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The library is unavailable."},{"op":"mark","mark":"revealedUntilLandEntersTapped","player":"you"}]}, (t) => { t.seats[0].mainDeck.splice(-1, 0, card('found-land', 'Found Land', 'Land')) }],
  ['revealUntilLandToBattlefieldTapped land on top', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The library is unavailable."},{"op":"mark","mark":"revealedUntilLandEntersTapped","player":"you"}]}, (t) => { t.seats[0].mainDeck.push(card('top-land', 'Top Land', 'Basic Land — Forest')) }],
  ['putTopCardsAsFaceDownCybermen', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":2}},"error":"The damaged player or Vehicle controller is no longer in the game."},{"op":"mark","mark":"topCardsEnterAsFaceDownCybermen","player":{"seat":2},"data":{"count":2}}]}],
  ['awakenLand', {"type":"effectProgram","awaken":true,"program":[{"op":"mark","mark":"landAnimatedWithCounters","card":"forest","data":{"kind":"awaken","amount":3}}]}],
  ['awakenLand not a land', {"type":"effectProgram","awaken":true,"program":[{"op":"mark","mark":"landAnimatedWithCounters","card":"bear","data":{"kind":"awaken","amount":3}}]}],
  ['earthbendLand', {"type":"effectProgram","program":[{"op":"mark","mark":"landAnimatedWithCounters","card":"forest","data":{"kind":"earthbend","amount":2}}]}],
  ['earthbendLand zero', {"type":"effectProgram","program":[{"op":"mark","mark":"landAnimatedWithCounters","card":"forest","data":{"kind":"earthbend","amount":0}}]}],
  ['auraSwap', {"type":"effectProgram","program":[{"op":"mark","mark":"auraSwapped","card":"source","data":{"handCardId":"h1"}}]}, (t) => { const a = t.seats[0].battlefieldCards.find((c) => c.id === 'source'); a.type_line = 'Enchantment — Aura'; a.attachedToCardId = 'bear'; Object.assign(t.seats[0].handCards[0], { type_line: 'Enchantment — Aura', oracle_text: 'Enchant creature' }) }],
  ['auraSwap not an aura', {"type":"effectProgram","program":[{"op":"mark","mark":"auraSwapped","card":"source","data":{"handCardId":"h1"}}]}],
  ['manaWebTapMatchingLands', {"type":"effectProgram","program":[{"do":"if","condition":{"all":[{"playerExists":{"seat":1}},{"objects":{"card":"forest"},"match":{}}]},"then":[{"op":"mark","mark":"landsTappedForManaColors","player":{"seat":1},"data":{"manaColors":["G"]}}]}]}],
  ['temporalAnchorExileBottom', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The Temporal Anchor library is unavailable."},{"op":"mark","mark":"libraryBottomExiledPlayable","player":"you","data":{"sourceCardId":"source"},"dataQuantities":{"count":2}}]}],
  ['sacrificeForestToGrantTrampleChoice sacrifice', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"attachedToSource":true},"match":{}},"then":[{"do":"chooseOption","chooser":"you","bind":"forest","prompt":"You may sacrifice a Forest to give the equipped creature trample until end of turn.","from":{"cards":{"player":"you","zones":[{"zone":"battlefield","where":{"types":["Land"],"typeLineHas":"Forest","flipped":false},"label":"Sacrifice"}],"decline":"Decline"}}},{"do":"if","condition":{"bound":"forest"},"then":[{"do":"if","condition":{"objects":{"attachedToSource":true},"match":{"types":["Creature"]}},"then":[{"op":"sacrifice","objects":{"binding":"forest"}},{"op":"modify","effect":{"targetCardId":"attachedToSource","duration":"untilEndOfTurn","layer":"ability","operation":{"type":"addKeywords","keywords":["Trample"]}}}],"else":[{"op":"sacrifice","objects":{"binding":"forest"}}]}]}]}]}, (t) => { t.stack.kind = 'triggeredAbility'; t.seats[0].battlefieldCards.find((c) => c.id === 'source').attachedToCardId = 'bear' }, 'forest'],
  ['sacrificeForestToGrantTrampleChoice decline', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"attachedToSource":true},"match":{}},"then":[{"do":"chooseOption","chooser":"you","bind":"forest","prompt":"You may sacrifice a Forest to give the equipped creature trample until end of turn.","from":{"cards":{"player":"you","zones":[{"zone":"battlefield","where":{"types":["Land"],"typeLineHas":"Forest","flipped":false},"label":"Sacrifice"}],"decline":"Decline"}}},{"do":"if","condition":{"bound":"forest"},"then":[{"do":"if","condition":{"objects":{"attachedToSource":true},"match":{"types":["Creature"]}},"then":[{"op":"sacrifice","objects":{"binding":"forest"}},{"op":"modify","effect":{"targetCardId":"attachedToSource","duration":"untilEndOfTurn","layer":"ability","operation":{"type":"addKeywords","keywords":["Trample"]}}}],"else":[{"op":"sacrifice","objects":{"binding":"forest"}}]}]}]}]}, (t) => { t.stack.kind = 'triggeredAbility'; t.seats[0].battlefieldCards.find((c) => c.id === 'source').attachedToCardId = 'bear' }, 'decline'],
  ['copyImprintedCreatureUntilEndOfTurn', { type: 'effectProgram', program: [{ op: 'mark', mark: 'imprintedCreatureCopiedUntilEndOfTurn' }] }, (t) => { t.seats[0].exileCards.push(card('imprinted', 'Imprinted Beast', 'Creature — Beast', { power: '4', toughness: '4' })); t.seats[0].battlefieldCards.find((c) => c.id === 'source').imprintedCardId = 'imprinted' }],
  ['createVecnaTokenFromExiledCards missing piece', { type: 'effectProgram', program: [{ op: 'mark', mark: 'exiledVecnaPiecesBecomeToken' }] }, (t) => { t.seats[0].exileCards.push(card('eye', 'Eye of Vecna', 'Legendary Artifact', { exiledWithCardId: 'source' })) }],
  ['getawayBarrelDeath no creature', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The library is unavailable."},{"op":"mark","mark":"topCardsRevealedRandomCreatureEnters","data":{"count":13,"reason":"Getaway Barrel"}}]}, (t) => { t.seats[0].mainDeck.splice(0, t.seats[0].mainDeck.length - 1) }],
  ['createSoulSeparatorTokens', {"type":"effectProgram","program":[{"op":"mark","mark":"soulSeparatorTokensCreated","card":"dead-beast"}]}, (t) => { t.seats[1].graveyardCards.push(card('dead-beast', 'Dead Beast', 'Creature — Beast', { ownerSeatId: 2, power: '3', toughness: '5' })) }],
  ['copyArtifact', {"type":"effectProgram","program":[{"op":"mark","mark":"sourceCopiedArtifact","card":"arti","data":{"manaValue":2}}]}, (t) => { t.seats[0].battlefieldCards.push(card('arti', 'Copied Rock', 'Artifact', { cmc: 2 })) }],
  ['copyArtifact wrong mana value', {"type":"effectProgram","program":[{"op":"mark","mark":"sourceCopiedArtifact","card":"arti","data":{"manaValue":3}}]}, (t) => { t.seats[0].battlefieldCards.push(card('arti', 'Copied Rock', 'Artifact', { cmc: 2 })) }],
  ['copyPermanentFromGraveyard', {"type":"effectProgram","program":[{"op":"mark","mark":"sourceCopiedGraveyardPermanentAsLand","card":"dead-beast"}]}, (t) => { t.seats[1].graveyardCards.push(card('dead-beast', 'Dead Beast', 'Creature — Beast', { ownerSeatId: 2, power: '3', toughness: '5' })) }],
  ['copyLand no stage ability', {"type":"effectProgram","program":[{"op":"mark","mark":"sourceCopiedLand","card":"forest"}]}],
  ['rollLuckBobbleheadDice none', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The player rolling for Luck Bobblehead is no longer in the game."},{"op":"rollDie","sides":6,"bind":"dice","count":{"count":{"controller":"you","types":["Artifact"],"subtype":"Bobblehead"}}},{"do":"if","condition":{"compare":{"diceResults":"dice","parity":"even"},"is":"gt","to":0},"then":[{"op":"createTokens","amount":{"diceResults":"dice","parity":"even"},"tapped":true,"token":{"name":"Treasure","typeLine":"Token Artifact — Treasure","colors":[],"keywords":[],"oracleText":"{T}, Sacrifice this token: Add one mana of any color."}}]},{"do":"if","condition":{"all":[{"compare":{"diceResults":"dice"},"is":"eq","to":7},{"compare":{"diceResults":"dice","equals":6},"is":"eq","to":7}]},"then":[{"op":"endGame","result":"win"}]}]}],
  ['wandOfDenialTopCard pay', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":2}},"error":"The targeted library is unavailable."},{"do":"if","condition":{"compare":{"librarySize":{"seat":2}},"is":"gte","to":1},"then":[{"op":"mark","mark":"topCardsRevealed","player":{"seat":2},"data":{"count":1,"reason":"Wand of Denial"}},{"do":"chooseObjects","chooser":"you","prompt":"The revealed card.","min":0,"max":1,"all":true,"bind":"revealedTop","from":{"cards":{"player":{"seat":2},"zones":[{"zone":"library","top":1,"where":{"lacksTypeLineHas":"Land"}}]}}},{"do":"if","condition":{"all":[{"bound":"revealedTop"},{"playerExists":"you"},{"compare":{"lifeTotal":"you"},"is":"gte","to":2}]},"then":[{"do":"may","chooser":"you","prompt":"You may pay 2 life to put the revealed card into its owner’s graveyard.","yesLabel":"Pay 2 life","noLabel":"Decline","then":[{"op":"mark","mark":"lifePaidToMillTopCard","cardFrom":"revealedTop","data":{"seatId":2,"reason":"Wand of Denial"}}]}]}]}]}, null, 'pay'],
  ['wandOfDenialTopCard decline', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":2}},"error":"The targeted library is unavailable."},{"do":"if","condition":{"compare":{"librarySize":{"seat":2}},"is":"gte","to":1},"then":[{"op":"mark","mark":"topCardsRevealed","player":{"seat":2},"data":{"count":1,"reason":"Wand of Denial"}},{"do":"chooseObjects","chooser":"you","prompt":"The revealed card.","min":0,"max":1,"all":true,"bind":"revealedTop","from":{"cards":{"player":{"seat":2},"zones":[{"zone":"library","top":1,"where":{"lacksTypeLineHas":"Land"}}]}}},{"do":"if","condition":{"all":[{"bound":"revealedTop"},{"playerExists":"you"},{"compare":{"lifeTotal":"you"},"is":"gte","to":2}]},"then":[{"do":"may","chooser":"you","prompt":"You may pay 2 life to put the revealed card into its owner’s graveyard.","yesLabel":"Pay 2 life","noLabel":"Decline","then":[{"op":"mark","mark":"lifePaidToMillTopCard","cardFrom":"revealedTop","data":{"seatId":2,"reason":"Wand of Denial"}}]}]}]}]}, null, 'decline'],
  ['wandOfDenialTopCard land', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":2}},"error":"The targeted library is unavailable."},{"do":"if","condition":{"compare":{"librarySize":{"seat":2}},"is":"gte","to":1},"then":[{"op":"mark","mark":"topCardsRevealed","player":{"seat":2},"data":{"count":1,"reason":"Wand of Denial"}},{"do":"chooseObjects","chooser":"you","prompt":"The revealed card.","min":0,"max":1,"all":true,"bind":"revealedTop","from":{"cards":{"player":{"seat":2},"zones":[{"zone":"library","top":1,"where":{"lacksTypeLineHas":"Land"}}]}}},{"do":"if","condition":{"all":[{"bound":"revealedTop"},{"playerExists":"you"},{"compare":{"lifeTotal":"you"},"is":"gte","to":2}]},"then":[{"do":"may","chooser":"you","prompt":"You may pay 2 life to put the revealed card into its owner’s graveyard.","yesLabel":"Pay 2 life","noLabel":"Decline","then":[{"op":"mark","mark":"lifePaidToMillTopCard","cardFrom":"revealedTop","data":{"seatId":2,"reason":"Wand of Denial"}}]}]}]}]}, (t) => { t.seats[1].mainDeck.push(card('top-land', 'Top Land', 'Land')) }],
  ['thranTomeSelection', {"type":"effectProgram","program":[{"do":"require","condition":{"all":[{"playerExists":"you"},{"playerExists":{"seat":2}}]},"error":"Thran Tome cannot inspect its controller’s library."},{"do":"if","condition":{"compare":{"librarySize":"you"},"is":"gte","to":1},"then":[{"op":"mark","mark":"topCardsRevealed","player":"you","data":{"count":3,"reason":"Thran Tome"}},{"do":"chooseOption","chooser":{"seat":2},"bind":"thranTomeCard","prompt":"Choose one of the revealed cards to put into its owner’s graveyard.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":3}]}}},{"op":"mark","mark":"libraryCardToOwnerGraveyard","cardFrom":"thranTomeCard","data":{"seatId":"controller","reason":"Thran Tome"}}]}]}, (t) => { t.stack.targets = [{ seatId: 2 }] }, 'deck-1-4'],
  ['vivienArkbowSelection put creature', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"Vivien’s Arkbow cannot inspect its controller’s library."},{"op":"bindNumber","bind":"x","amount":2},{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top cards of your library.","bind":"inspected","from":{"cards":{"player":"you","zones":[{"zone":"library","top":{"boundNumber":"x"}}]}}},{"do":"if","condition":{"bound":"inspected"},"then":[{"do":"chooseOption","chooser":"you","bind":"arkbowCard","number":{"boundNumber":"x"},"prompt":"You may put a creature card with mana value {n} or less onto the battlefield.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":{"boundNumber":"x"},"label":"Put","where":{"types":["Creature"],"manaValueAtMostBound":"x","enterableFromLibrary":true}}],"decline":"Decline"}}},{"op":"mark","mark":"inspectedCardEntersRestBottom","cardIdsFrom":"inspected","data":{"choice":"arkbowCard"}}]}]}, (t) => { t.seats[0].mainDeck.push(card('arkbow-elf', 'Arkbow Elf', 'Creature — Elf', { cmc: 2 })) }, 'arkbow-elf'],
  ['vivienArkbowSelection none eligible', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"Vivien’s Arkbow cannot inspect its controller’s library."},{"op":"bindNumber","bind":"x","amount":1},{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top cards of your library.","bind":"inspected","from":{"cards":{"player":"you","zones":[{"zone":"library","top":{"boundNumber":"x"}}]}}},{"do":"if","condition":{"bound":"inspected"},"then":[{"do":"chooseOption","chooser":"you","bind":"arkbowCard","number":{"boundNumber":"x"},"prompt":"You may put a creature card with mana value {n} or less onto the battlefield.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":{"boundNumber":"x"},"label":"Put","where":{"types":["Creature"],"manaValueAtMostBound":"x","enterableFromLibrary":true}}],"decline":"Decline"}}},{"op":"mark","mark":"inspectedCardEntersRestBottom","cardIdsFrom":"inspected","data":{"choice":"arkbowCard"}}]}]}],
  ['polygraphOrbEntrySelection two cards', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"Polygraph Orb cannot inspect its controller’s library."},{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top four cards of your library.","bind":"looked","from":{"cards":{"player":"you","zones":[{"zone":"library","top":4}]}}},{"do":"if","condition":{"bound":"looked"},"then":[{"do":"if","condition":{"compare":{"boundCards":"looked"},"is":"gt","to":2},"then":[{"op":"mark","mark":"topCardsLookedAt","player":"you","data":{"reason":"Polygraph Orb"},"dataQuantities":{"count":{"boundCards":"looked"}}}]},{"do":"chooseObjects","chooser":"you","count":2,"bind":"polygraphHand","prompt":"Choose two of the inspected cards to put into your hand. The rest go into your graveyard.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":4}]}}},{"op":"mark","mark":"inspectedCardsToHandRestToGraveyard","cardsFrom":"polygraphHand","cardIdsFrom":"looked"}]}]}, (t) => { t.seats[0].mainDeck.splice(0, t.seats[0].mainDeck.length - 2) }],
  ['polygraphOrbPressure discard', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"Polygraph Orb’s controller is no longer in the game."},{"do":"forEach","players":"opponents","bind":"opp","body":[{"do":"chooseOption","chooser":{"binding":"opp"},"bind":"polygraphChoice","prompt":"Choose a card in your hand to discard or a creature you control to sacrifice.","from":{"cards":{"player":{"binding":"opp"},"zones":[{"zone":"hand","label":"Discard"},{"zone":"battlefield","label":"Sacrifice","where":{"types":["Creature"]}}]}}},{"do":"if","condition":{"bound":"polygraphChoice"},"then":[{"op":"mark","mark":"chosenCardDiscardedOrSacrificed","cardFrom":"polygraphChoice"}],"else":[{"op":"mark","mark":"lifeLostWithReason","player":{"binding":"opp"},"data":{"amount":3,"reason":"Polygraph Orb"}}]}]}]}, undefined, 'h4'],
  ['polygraphOrbPressure no options', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"Polygraph Orb’s controller is no longer in the game."},{"do":"forEach","players":"opponents","bind":"opp","body":[{"do":"chooseOption","chooser":{"binding":"opp"},"bind":"polygraphChoice","prompt":"Choose a card in your hand to discard or a creature you control to sacrifice.","from":{"cards":{"player":{"binding":"opp"},"zones":[{"zone":"hand","label":"Discard"},{"zone":"battlefield","label":"Sacrifice","where":{"types":["Creature"]}}]}}},{"do":"if","condition":{"bound":"polygraphChoice"},"then":[{"op":"mark","mark":"chosenCardDiscardedOrSacrificed","cardFrom":"polygraphChoice"}],"else":[{"op":"mark","mark":"lifeLostWithReason","player":{"binding":"opp"},"data":{"amount":3,"reason":"Polygraph Orb"}}]}]}]}, (t) => { t.seats[1].handCards = []; t.seats[1].battlefieldCards = t.seats[1].battlefieldCards.filter((c) => !/Creature/.test(c.type_line)) }],
  ['palantirOpponentChoice draw', {"type":"effectProgram","program":[{"do":"if","condition":{"all":[{"playerExists":"you"},{"playerExists":{"seat":2}}]},"then":[{"do":"chooseOption","chooser":{"seat":2},"bind":"palantirChoice","prompt":"Palantír’s controller may draw a card. If you decline, they mill cards equal to their influence counters and you lose life equal to their total mana value.","from":{"values":[{"value":"draw","label":"Let them draw a card"},{"value":"decline","label":"Decline"}]}},{"do":"if","condition":{"chosen":"palantirChoice","value":"draw"},"then":[{"op":"draw","players":"you","amount":1}],"else":[{"op":"mark","mark":"influenceMillLifeLoss","player":{"seat":2}}]}]}]}, (t) => { t.stack.kind = 'triggeredAbility'; t.stack.targetSeatId = 2; t.seats[0].battlefieldCards.find((c) => c.id === 'source').counters = { influence: 2 } }, 'draw'],
  ['palantirOpponentChoice decline', {"type":"effectProgram","program":[{"do":"if","condition":{"all":[{"playerExists":"you"},{"playerExists":{"seat":2}}]},"then":[{"do":"chooseOption","chooser":{"seat":2},"bind":"palantirChoice","prompt":"Palantír’s controller may draw a card. If you decline, they mill cards equal to their influence counters and you lose life equal to their total mana value.","from":{"values":[{"value":"draw","label":"Let them draw a card"},{"value":"decline","label":"Decline"}]}},{"do":"if","condition":{"chosen":"palantirChoice","value":"draw"},"then":[{"op":"draw","players":"you","amount":1}],"else":[{"op":"mark","mark":"influenceMillLifeLoss","player":{"seat":2}}]}]}]}, (t) => { t.stack.kind = 'triggeredAbility'; t.stack.targetSeatId = 2; t.seats[0].battlefieldCards.find((c) => c.id === 'source').counters = { influence: 2 } }, 'decline'],
  ['temptingContractChoice accept', {"type":"effectProgram","program":[{"do":"forEach","players":"opponents","bind":"opp","body":[{"do":"chooseOption","chooser":{"binding":"opp"},"bind":"contract","prompt":"You may create a Treasure token. If you do, Tempting Contract’s controller creates one too.","from":{"values":[{"value":"accept","label":"Create a Treasure"},{"value":"decline","label":"Decline"}]}},{"do":"if","condition":{"chosen":"contract","value":"accept"},"then":[{"op":"createTokens","amount":1,"for":{"binding":"opp"},"token":{"name":"Treasure","typeLine":"Token Artifact — Treasure","colors":[],"keywords":[],"oracleText":"{T}, Sacrifice this token: Add one mana of any color."}},{"op":"createTokens","amount":1,"token":{"name":"Treasure","typeLine":"Token Artifact — Treasure","colors":[],"keywords":[],"oracleText":"{T}, Sacrifice this token: Add one mana of any color."}}]}]}]}, (t) => { t.stack.kind = 'triggeredAbility' }, 'accept'],
  ['temptingContractChoice decline', {"type":"effectProgram","program":[{"do":"forEach","players":"opponents","bind":"opp","body":[{"do":"chooseOption","chooser":{"binding":"opp"},"bind":"contract","prompt":"You may create a Treasure token. If you do, Tempting Contract’s controller creates one too.","from":{"values":[{"value":"accept","label":"Create a Treasure"},{"value":"decline","label":"Decline"}]}},{"do":"if","condition":{"chosen":"contract","value":"accept"},"then":[{"op":"createTokens","amount":1,"for":{"binding":"opp"},"token":{"name":"Treasure","typeLine":"Token Artifact — Treasure","colors":[],"keywords":[],"oracleText":"{T}, Sacrifice this token: Add one mana of any color."}},{"op":"createTokens","amount":1,"token":{"name":"Treasure","typeLine":"Token Artifact — Treasure","colors":[],"keywords":[],"oracleText":"{T}, Sacrifice this token: Add one mana of any color."}}]}]}]}, (t) => { t.stack.kind = 'triggeredAbility' }, 'decline'],
  ['currencyConverterDiscardChoice exile', {"type":"effectProgram","program":[{"do":"if","condition":{"cardIn":{"card":"discarded-1","zone":"graveyard","player":{"seat":1},"where":{"token":false}}},"then":[{"do":"may","chooser":"you","prompt":"You may exile the discarded card from your graveyard.","yesLabel":"Exile it","noLabel":"Decline","then":[{"op":"mark","mark":"graveyardCardExiledWithSource","card":"discarded-1","data":{"seatId":1}}]}]}]}, (t) => { t.stack.kind = 'triggeredAbility'; t.seats[0].graveyardCards.push(card('discarded-1', 'Discarded One', 'Instant')) }, 'exile'],
  ['currencyConverterDiscardChoice decline', {"type":"effectProgram","program":[{"do":"if","condition":{"cardIn":{"card":"discarded-1","zone":"graveyard","player":{"seat":1},"where":{"token":false}}},"then":[{"do":"may","chooser":"you","prompt":"You may exile the discarded card from your graveyard.","yesLabel":"Exile it","noLabel":"Decline","then":[{"op":"mark","mark":"graveyardCardExiledWithSource","card":"discarded-1","data":{"seatId":1}}]}]}]}, (t) => { t.stack.kind = 'triggeredAbility'; t.seats[0].graveyardCards.push(card('discarded-1', 'Discarded One', 'Instant')) }, 'decline'],
  ['currencyConverterReturnChoice land', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"converterCard","prompt":"Choose a card exiled with Currency Converter.","from":{"cards":{"zones":[{"zone":"exile","label":"Put","labelSuffix":"into its owner’s graveyard","where":{"exiledWithSource":true}}]}}},{"do":"if","condition":{"bound":"converterCard"},"then":[{"do":"if","condition":{"cardIn":{"cardFrom":"converterCard","zone":"exile","where":{"types":["Land"]}}},"then":[{"op":"mark","mark":"linkedExileCardToOwnerGraveyard","cardFrom":"converterCard"},{"op":"createTokens","amount":1,"token":{"name":"Treasure","typeLine":"Token Artifact — Treasure","colors":[],"keywords":[],"oracleText":"{T}, Sacrifice this token: Add one mana of any color."}}],"else":[{"op":"mark","mark":"linkedExileCardToOwnerGraveyard","cardFrom":"converterCard"},{"op":"createTokens","amount":1,"token":{"name":"Rogue","typeLine":"Token Creature — Rogue","power":2,"toughness":2,"colors":["B"],"keywords":[],"oracleText":""}}]}]}]}, (t) => { t.seats[0].exileCards.push(card('linked-land', 'Linked Land', 'Land', { exiledWithCardId: 'source' }), card('linked-spell', 'Linked Spell', 'Sorcery', { exiledWithCardId: 'source' })) }, 'linked-land'],
  ['currencyConverterReturnChoice spell', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"converterCard","prompt":"Choose a card exiled with Currency Converter.","from":{"cards":{"zones":[{"zone":"exile","label":"Put","labelSuffix":"into its owner’s graveyard","where":{"exiledWithSource":true}}]}}},{"do":"if","condition":{"bound":"converterCard"},"then":[{"do":"if","condition":{"cardIn":{"cardFrom":"converterCard","zone":"exile","where":{"types":["Land"]}}},"then":[{"op":"mark","mark":"linkedExileCardToOwnerGraveyard","cardFrom":"converterCard"},{"op":"createTokens","amount":1,"token":{"name":"Treasure","typeLine":"Token Artifact — Treasure","colors":[],"keywords":[],"oracleText":"{T}, Sacrifice this token: Add one mana of any color."}}],"else":[{"op":"mark","mark":"linkedExileCardToOwnerGraveyard","cardFrom":"converterCard"},{"op":"createTokens","amount":1,"token":{"name":"Rogue","typeLine":"Token Creature — Rogue","power":2,"toughness":2,"colors":["B"],"keywords":[],"oracleText":""}}]}]}]}, (t) => { t.seats[0].exileCards.push(card('linked-land', 'Linked Land', 'Land', { exiledWithCardId: 'source' }), card('linked-spell', 'Linked Spell', 'Sorcery', { exiledWithCardId: 'source' })) }, 'linked-spell'],
  ['treasureChestOutcome no roll', {"type":"effectProgram","program":[{"op":"bindNumber","bind":"roll","amount":{"lastDieRoll":true}},{"do":"if","condition":{"all":[{"playerExists":"you"},{"compare":{"boundNumber":"roll"},"is":"gt","to":0}]},"then":[{"do":"if","condition":{"compare":{"boundNumber":"roll"},"is":"eq","to":1},"then":[{"op":"loseLife","players":"you","amount":3}]},{"do":"if","condition":{"all":[{"compare":{"boundNumber":"roll"},"is":"gte","to":2},{"compare":{"boundNumber":"roll"},"is":"lte","to":9}]},"then":[{"op":"createTokens","amount":5,"token":{"name":"Treasure","typeLine":"Token Artifact — Treasure","colors":[],"keywords":[],"oracleText":"{T}, Sacrifice this token: Add one mana of any color."}}]},{"do":"if","condition":{"all":[{"compare":{"boundNumber":"roll"},"is":"gte","to":10},{"compare":{"boundNumber":"roll"},"is":"lte","to":19}]},"then":[{"op":"gainLife","players":"you","amount":3},{"op":"draw","players":"you","amount":3}]},{"do":"if","condition":{"compare":{"boundNumber":"roll"},"is":"eq","to":20},"then":[{"do":"chooseOption","chooser":"you","bind":"chestCard","prompt":"Search your library for a card.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":500}]}}},{"do":"if","condition":{"bound":"chestCard"},"then":[{"do":"if","condition":{"cardIn":{"cardFrom":"chestCard","zone":"library","where":{"types":["Artifact"]}}},"then":[{"do":"chooseOption","chooser":"you","bind":"chestDestination","prompt":"Put the artifact onto the battlefield or into your hand.","from":{"values":[{"value":"battlefield","label":"Put it onto the battlefield"},{"value":"hand","label":"Put it into your hand"}]}}]},{"op":"mark","mark":"searchedCardToHandOrBattlefield","cardFrom":"chestCard","data":{"destination":"chestDestination"}}],"else":[{"op":"shuffle","players":"you"}]}]}]}]}],
  ['treasureChestOutcome roll 1', {"type":"effectProgram","program":[{"op":"bindNumber","bind":"roll","amount":{"lastDieRoll":true}},{"do":"if","condition":{"all":[{"playerExists":"you"},{"compare":{"boundNumber":"roll"},"is":"gt","to":0}]},"then":[{"do":"if","condition":{"compare":{"boundNumber":"roll"},"is":"eq","to":1},"then":[{"op":"loseLife","players":"you","amount":3}]},{"do":"if","condition":{"all":[{"compare":{"boundNumber":"roll"},"is":"gte","to":2},{"compare":{"boundNumber":"roll"},"is":"lte","to":9}]},"then":[{"op":"createTokens","amount":5,"token":{"name":"Treasure","typeLine":"Token Artifact — Treasure","colors":[],"keywords":[],"oracleText":"{T}, Sacrifice this token: Add one mana of any color."}}]},{"do":"if","condition":{"all":[{"compare":{"boundNumber":"roll"},"is":"gte","to":10},{"compare":{"boundNumber":"roll"},"is":"lte","to":19}]},"then":[{"op":"gainLife","players":"you","amount":3},{"op":"draw","players":"you","amount":3}]},{"do":"if","condition":{"compare":{"boundNumber":"roll"},"is":"eq","to":20},"then":[{"do":"chooseOption","chooser":"you","bind":"chestCard","prompt":"Search your library for a card.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":500}]}}},{"do":"if","condition":{"bound":"chestCard"},"then":[{"do":"if","condition":{"cardIn":{"cardFrom":"chestCard","zone":"library","where":{"types":["Artifact"]}}},"then":[{"do":"chooseOption","chooser":"you","bind":"chestDestination","prompt":"Put the artifact onto the battlefield or into your hand.","from":{"values":[{"value":"battlefield","label":"Put it onto the battlefield"},{"value":"hand","label":"Put it into your hand"}]}}]},{"op":"mark","mark":"searchedCardToHandOrBattlefield","cardFrom":"chestCard","data":{"destination":"chestDestination"}}],"else":[{"op":"shuffle","players":"you"}]}]}]}]}, (t) => { t.stack.kind = 'activatedAbility'; t.stack.pendingResolutionEvents = [{ type: 'dice-rolled', result: 1 }] }],
  ['treasureChestOutcome roll 5', {"type":"effectProgram","program":[{"op":"bindNumber","bind":"roll","amount":{"lastDieRoll":true}},{"do":"if","condition":{"all":[{"playerExists":"you"},{"compare":{"boundNumber":"roll"},"is":"gt","to":0}]},"then":[{"do":"if","condition":{"compare":{"boundNumber":"roll"},"is":"eq","to":1},"then":[{"op":"loseLife","players":"you","amount":3}]},{"do":"if","condition":{"all":[{"compare":{"boundNumber":"roll"},"is":"gte","to":2},{"compare":{"boundNumber":"roll"},"is":"lte","to":9}]},"then":[{"op":"createTokens","amount":5,"token":{"name":"Treasure","typeLine":"Token Artifact — Treasure","colors":[],"keywords":[],"oracleText":"{T}, Sacrifice this token: Add one mana of any color."}}]},{"do":"if","condition":{"all":[{"compare":{"boundNumber":"roll"},"is":"gte","to":10},{"compare":{"boundNumber":"roll"},"is":"lte","to":19}]},"then":[{"op":"gainLife","players":"you","amount":3},{"op":"draw","players":"you","amount":3}]},{"do":"if","condition":{"compare":{"boundNumber":"roll"},"is":"eq","to":20},"then":[{"do":"chooseOption","chooser":"you","bind":"chestCard","prompt":"Search your library for a card.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":500}]}}},{"do":"if","condition":{"bound":"chestCard"},"then":[{"do":"if","condition":{"cardIn":{"cardFrom":"chestCard","zone":"library","where":{"types":["Artifact"]}}},"then":[{"do":"chooseOption","chooser":"you","bind":"chestDestination","prompt":"Put the artifact onto the battlefield or into your hand.","from":{"values":[{"value":"battlefield","label":"Put it onto the battlefield"},{"value":"hand","label":"Put it into your hand"}]}}]},{"op":"mark","mark":"searchedCardToHandOrBattlefield","cardFrom":"chestCard","data":{"destination":"chestDestination"}}],"else":[{"op":"shuffle","players":"you"}]}]}]}]}, (t) => { t.stack.kind = 'activatedAbility'; t.stack.pendingResolutionEvents = [{ type: 'dice-rolled', result: 5 }] }],
  ['treasureChestOutcome roll 15', {"type":"effectProgram","program":[{"op":"bindNumber","bind":"roll","amount":{"lastDieRoll":true}},{"do":"if","condition":{"all":[{"playerExists":"you"},{"compare":{"boundNumber":"roll"},"is":"gt","to":0}]},"then":[{"do":"if","condition":{"compare":{"boundNumber":"roll"},"is":"eq","to":1},"then":[{"op":"loseLife","players":"you","amount":3}]},{"do":"if","condition":{"all":[{"compare":{"boundNumber":"roll"},"is":"gte","to":2},{"compare":{"boundNumber":"roll"},"is":"lte","to":9}]},"then":[{"op":"createTokens","amount":5,"token":{"name":"Treasure","typeLine":"Token Artifact — Treasure","colors":[],"keywords":[],"oracleText":"{T}, Sacrifice this token: Add one mana of any color."}}]},{"do":"if","condition":{"all":[{"compare":{"boundNumber":"roll"},"is":"gte","to":10},{"compare":{"boundNumber":"roll"},"is":"lte","to":19}]},"then":[{"op":"gainLife","players":"you","amount":3},{"op":"draw","players":"you","amount":3}]},{"do":"if","condition":{"compare":{"boundNumber":"roll"},"is":"eq","to":20},"then":[{"do":"chooseOption","chooser":"you","bind":"chestCard","prompt":"Search your library for a card.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":500}]}}},{"do":"if","condition":{"bound":"chestCard"},"then":[{"do":"if","condition":{"cardIn":{"cardFrom":"chestCard","zone":"library","where":{"types":["Artifact"]}}},"then":[{"do":"chooseOption","chooser":"you","bind":"chestDestination","prompt":"Put the artifact onto the battlefield or into your hand.","from":{"values":[{"value":"battlefield","label":"Put it onto the battlefield"},{"value":"hand","label":"Put it into your hand"}]}}]},{"op":"mark","mark":"searchedCardToHandOrBattlefield","cardFrom":"chestCard","data":{"destination":"chestDestination"}}],"else":[{"op":"shuffle","players":"you"}]}]}]}]}, (t) => { t.stack.kind = 'activatedAbility'; t.stack.pendingResolutionEvents = [{ type: 'dice-rolled', result: 15 }] }],
  ['treasureChestOutcome roll 20', {"type":"effectProgram","program":[{"op":"bindNumber","bind":"roll","amount":{"lastDieRoll":true}},{"do":"if","condition":{"all":[{"playerExists":"you"},{"compare":{"boundNumber":"roll"},"is":"gt","to":0}]},"then":[{"do":"if","condition":{"compare":{"boundNumber":"roll"},"is":"eq","to":1},"then":[{"op":"loseLife","players":"you","amount":3}]},{"do":"if","condition":{"all":[{"compare":{"boundNumber":"roll"},"is":"gte","to":2},{"compare":{"boundNumber":"roll"},"is":"lte","to":9}]},"then":[{"op":"createTokens","amount":5,"token":{"name":"Treasure","typeLine":"Token Artifact — Treasure","colors":[],"keywords":[],"oracleText":"{T}, Sacrifice this token: Add one mana of any color."}}]},{"do":"if","condition":{"all":[{"compare":{"boundNumber":"roll"},"is":"gte","to":10},{"compare":{"boundNumber":"roll"},"is":"lte","to":19}]},"then":[{"op":"gainLife","players":"you","amount":3},{"op":"draw","players":"you","amount":3}]},{"do":"if","condition":{"compare":{"boundNumber":"roll"},"is":"eq","to":20},"then":[{"do":"chooseOption","chooser":"you","bind":"chestCard","prompt":"Search your library for a card.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":500}]}}},{"do":"if","condition":{"bound":"chestCard"},"then":[{"do":"if","condition":{"cardIn":{"cardFrom":"chestCard","zone":"library","where":{"types":["Artifact"]}}},"then":[{"do":"chooseOption","chooser":"you","bind":"chestDestination","prompt":"Put the artifact onto the battlefield or into your hand.","from":{"values":[{"value":"battlefield","label":"Put it onto the battlefield"},{"value":"hand","label":"Put it into your hand"}]}}]},{"op":"mark","mark":"searchedCardToHandOrBattlefield","cardFrom":"chestCard","data":{"destination":"chestDestination"}}],"else":[{"op":"shuffle","players":"you"}]}]}]}]}, (t) => { t.stack.kind = 'activatedAbility'; t.stack.pendingResolutionEvents = [{ type: 'dice-rolled', result: 20 }] }, 'deck-1-3'],
  ['doorsOfDurinReveal put', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The library is unavailable."},{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top card of the library.","bind":"top","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1}]}}},{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"types":["Creature"]}}},"then":[{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"types":["Creature"],"enterableFromLibrary":true}}},"then":[{"do":"chooseOption","chooser":"you","bind":"durinChoice","prompt":"You may put the top creature card onto the battlefield tapped and attacking.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1,"where":{"types":["Creature"]}}],"decline":"Decline"}}},{"do":"if","condition":{"bound":"durinChoice"},"then":[{"op":"mark","mark":"topCreatureEntersTappedAttacking","cardFrom":"durinChoice"}]}],"else":[{"op":"mark","mark":"topCardsRevealed","player":"you","data":{"count":1,"reason":"Doors of Durin"}}]}]}]}, (t) => { t.stack.kind = 'triggeredAbility'; t.turnState.attackers = [{ cardId: 'source', defenderSeatId: 2 }]; t.seats[0].mainDeck.push(card('durin-dwarf', 'Durin Dwarf', 'Creature — Dwarf Warrior')) }, 'durin-dwarf'],
  ['doorsOfDurinReveal decline', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The library is unavailable."},{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top card of the library.","bind":"top","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1}]}}},{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"types":["Creature"]}}},"then":[{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"types":["Creature"],"enterableFromLibrary":true}}},"then":[{"do":"chooseOption","chooser":"you","bind":"durinChoice","prompt":"You may put the top creature card onto the battlefield tapped and attacking.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1,"where":{"types":["Creature"]}}],"decline":"Decline"}}},{"do":"if","condition":{"bound":"durinChoice"},"then":[{"op":"mark","mark":"topCreatureEntersTappedAttacking","cardFrom":"durinChoice"}]}],"else":[{"op":"mark","mark":"topCardsRevealed","player":"you","data":{"count":1,"reason":"Doors of Durin"}}]}]}]}, (t) => { t.stack.kind = 'triggeredAbility'; t.turnState.attackers = [{ cardId: 'source', defenderSeatId: 2 }]; t.seats[0].mainDeck.push(card('durin-dwarf', 'Durin Dwarf', 'Creature — Dwarf Warrior')) }, 'decline'],
  ['doorsOfDurinReveal not a creature', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The library is unavailable."},{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top card of the library.","bind":"top","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1}]}}},{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"types":["Creature"]}}},"then":[{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"types":["Creature"],"enterableFromLibrary":true}}},"then":[{"do":"chooseOption","chooser":"you","bind":"durinChoice","prompt":"You may put the top creature card onto the battlefield tapped and attacking.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1,"where":{"types":["Creature"]}}],"decline":"Decline"}}},{"do":"if","condition":{"bound":"durinChoice"},"then":[{"op":"mark","mark":"topCreatureEntersTappedAttacking","cardFrom":"durinChoice"}]}],"else":[{"op":"mark","mark":"topCardsRevealed","player":"you","data":{"count":1,"reason":"Doors of Durin"}}]}]}]}],
  ['replicatingRingTransform', {"type":"effectProgram","program":[{"op":"bindNumber","bind":"night","amount":{"counters":"night","of":{"lookup":"battlefield"}}},{"do":"if","condition":{"compare":{"boundNumber":"night"},"is":"gte","to":8},"then":[{"op":"mark","mark":"sourceCountersRemovedReported","data":{"counterType":"night"},"dataQuantities":{"amount":{"boundNumber":"night"}}},{"op":"createTokens","amount":8,"spec":{"type":"createTokens","tokenName":"Replicated Ring","count":8,"tapped":false,"tokenDefinition":{"typeLine":"Token Artifact — Replicated Ring","colors":[],"keywords":[],"oracleText":"{T}: Add one mana of any color."}}}]}]}, (t) => { t.seats[0].battlefieldCards.find((c) => c.id === 'source').counters = { night: 8 } }],
  ['replicatingRingTransform too few', {"type":"effectProgram","program":[{"op":"bindNumber","bind":"night","amount":{"counters":"night","of":{"lookup":"battlefield"}}},{"do":"if","condition":{"compare":{"boundNumber":"night"},"is":"gte","to":8},"then":[{"op":"mark","mark":"sourceCountersRemovedReported","data":{"counterType":"night"},"dataQuantities":{"amount":{"boundNumber":"night"}}},{"op":"createTokens","amount":8,"spec":{"type":"createTokens","tokenName":"Replicated Ring","count":8,"tapped":false,"tokenDefinition":{"typeLine":"Token Artifact — Replicated Ring","colors":[],"keywords":[],"oracleText":"{T}: Add one mana of any color."}}}]}]}],
  ['strixhavenStadiumCombatPoint', {"type":"effectProgram","program":[{"op":"mark","mark":"pointCounterAddedLoseAtTen","data":{"seatId":2}}]}],
  ['strixhavenStadiumCombatPoint tenth', {"type":"effectProgram","program":[{"op":"mark","mark":"pointCounterAddedLoseAtTen","data":{"seatId":2}}]}, (t) => { t.seats[0].battlefieldCards.find((c) => c.id === 'source').counters = { point: 9 } }],
  ['ventifactBottleMana', {"type":"effectProgram","program":[{"op":"bindNumber","bind":"charge","amount":{"counters":"charge","of":{"lookup":"battlefield"}}},{"do":"if","condition":{"all":[{"playerExists":"you"},{"compare":{"boundNumber":"charge"},"is":"gt","to":0}]},"then":[{"op":"addMana","player":"you","color":"colorless","amount":{"boundNumber":"charge"}},{"op":"mark","mark":"sourceCountersRemovedReported","data":{"counterType":"charge","tap":true},"dataQuantities":{"amount":{"boundNumber":"charge"}}}]}]}],
  ['teferisPuzzleBoxExchange', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":2}},"error":"The draw-step player is no longer in the game."},{"do":"if","condition":{"compare":{"handSize":{"seat":2}},"is":"gte","to":1},"then":[{"do":"chooseObjects","chooser":{"seat":2},"bind":"puzzleHand","min":0,"max":100,"all":true,"prompt":"Your hand.","from":{"cards":{"player":{"seat":2},"zones":[{"zone":"hand"}]}}},{"do":"orderObjects","chooser":{"seat":2},"objects":"puzzleHand","bind":"puzzleOrder","prompt":"Choose the order of every card in your hand, from bottom of your library to top."},{"op":"mark","mark":"handPutOnLibraryBottomInOrder","cardsFrom":"puzzleOrder","data":{"seatId":2}},{"op":"draw","players":{"seat":2},"amount":{"boundCards":"puzzleHand"}}]}]}, (t) => { t.stack.kind = 'triggeredAbility' }],
  ['teferisPuzzleBoxExchange empty hand', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":2}},"error":"The draw-step player is no longer in the game."},{"do":"if","condition":{"compare":{"handSize":{"seat":2}},"is":"gte","to":1},"then":[{"do":"chooseObjects","chooser":{"seat":2},"bind":"puzzleHand","min":0,"max":100,"all":true,"prompt":"Your hand.","from":{"cards":{"player":{"seat":2},"zones":[{"zone":"hand"}]}}},{"do":"orderObjects","chooser":{"seat":2},"objects":"puzzleHand","bind":"puzzleOrder","prompt":"Choose the order of every card in your hand, from bottom of your library to top."},{"op":"mark","mark":"handPutOnLibraryBottomInOrder","cardsFrom":"puzzleOrder","data":{"seatId":2}},{"op":"draw","players":{"seat":2},"amount":{"boundCards":"puzzleHand"}}]}]}, (t) => { t.stack.kind = 'triggeredAbility'; t.seats[1].handCards = [] }],
  ['lavabrinkFloodgatesUpkeepChoice add', {"type":"effectProgram","program":[{"do":"if","condition":{"all":[{"objects":{"source":true},"match":{}},{"playerExists":{"seat":1}}]},"then":[{"do":"if","condition":{"compare":{"counters":"doom","of":{"lookup":"battlefield"}},"is":"gt","to":0},"then":[{"do":"chooseOption","chooser":{"seat":1},"bind":"doomChoice","prompt":"You may put a doom counter on Lavabrink Floodgates or remove one. If it has three or more afterward, it is sacrificed.","from":{"values":[{"value":"add","label":"Add a doom counter"},{"value":"remove","label":"Remove a doom counter"},{"value":"decline","label":"Decline"}]}}],"else":[{"do":"chooseOption","chooser":{"seat":1},"bind":"doomChoice","prompt":"You may put a doom counter on Lavabrink Floodgates or remove one. If it has three or more afterward, it is sacrificed.","from":{"values":[{"value":"add","label":"Add a doom counter"},{"value":"decline","label":"Decline"}]}}]},{"do":"if","condition":{"chosen":"doomChoice","value":"add"},"then":[{"op":"mark","mark":"sourceCounterStepped","data":{"counterType":"doom","delta":1}}]},{"do":"if","condition":{"chosen":"doomChoice","value":"remove"},"then":[{"op":"mark","mark":"sourceCounterStepped","data":{"counterType":"doom","delta":-1}}]},{"do":"if","condition":{"compare":{"counters":"doom","of":{"lookup":"battlefield"}},"is":"gte","to":3},"then":[{"op":"sacrifice","objects":{"source":true}},{"do":"forEach","objects":{"all":{"types":["Creature"]}},"bind":"creature","body":[{"op":"dealDamage","amount":6,"targetCardId":{"binding":"creature"}}]}]}]}]}, (t) => { t.stack.kind = 'triggeredAbility'; t.seats[0].battlefieldCards.find((c) => c.id === 'source').counters = { doom: 1 } }, 'add'],
  ['lavabrinkFloodgatesUpkeepChoice explode', {"type":"effectProgram","program":[{"do":"if","condition":{"all":[{"objects":{"source":true},"match":{}},{"playerExists":{"seat":1}}]},"then":[{"do":"if","condition":{"compare":{"counters":"doom","of":{"lookup":"battlefield"}},"is":"gt","to":0},"then":[{"do":"chooseOption","chooser":{"seat":1},"bind":"doomChoice","prompt":"You may put a doom counter on Lavabrink Floodgates or remove one. If it has three or more afterward, it is sacrificed.","from":{"values":[{"value":"add","label":"Add a doom counter"},{"value":"remove","label":"Remove a doom counter"},{"value":"decline","label":"Decline"}]}}],"else":[{"do":"chooseOption","chooser":{"seat":1},"bind":"doomChoice","prompt":"You may put a doom counter on Lavabrink Floodgates or remove one. If it has three or more afterward, it is sacrificed.","from":{"values":[{"value":"add","label":"Add a doom counter"},{"value":"decline","label":"Decline"}]}}]},{"do":"if","condition":{"chosen":"doomChoice","value":"add"},"then":[{"op":"mark","mark":"sourceCounterStepped","data":{"counterType":"doom","delta":1}}]},{"do":"if","condition":{"chosen":"doomChoice","value":"remove"},"then":[{"op":"mark","mark":"sourceCounterStepped","data":{"counterType":"doom","delta":-1}}]},{"do":"if","condition":{"compare":{"counters":"doom","of":{"lookup":"battlefield"}},"is":"gte","to":3},"then":[{"op":"sacrifice","objects":{"source":true}},{"do":"forEach","objects":{"all":{"types":["Creature"]}},"bind":"creature","body":[{"op":"dealDamage","amount":6,"targetCardId":{"binding":"creature"}}]}]}]}]}, (t) => { t.stack.kind = 'triggeredAbility'; t.seats[0].battlefieldCards.find((c) => c.id === 'source').counters = { doom: 2 } }, 'add'],
  ['lavabrinkFloodgatesUpkeepChoice remove', {"type":"effectProgram","program":[{"do":"if","condition":{"all":[{"objects":{"source":true},"match":{}},{"playerExists":{"seat":1}}]},"then":[{"do":"if","condition":{"compare":{"counters":"doom","of":{"lookup":"battlefield"}},"is":"gt","to":0},"then":[{"do":"chooseOption","chooser":{"seat":1},"bind":"doomChoice","prompt":"You may put a doom counter on Lavabrink Floodgates or remove one. If it has three or more afterward, it is sacrificed.","from":{"values":[{"value":"add","label":"Add a doom counter"},{"value":"remove","label":"Remove a doom counter"},{"value":"decline","label":"Decline"}]}}],"else":[{"do":"chooseOption","chooser":{"seat":1},"bind":"doomChoice","prompt":"You may put a doom counter on Lavabrink Floodgates or remove one. If it has three or more afterward, it is sacrificed.","from":{"values":[{"value":"add","label":"Add a doom counter"},{"value":"decline","label":"Decline"}]}}]},{"do":"if","condition":{"chosen":"doomChoice","value":"add"},"then":[{"op":"mark","mark":"sourceCounterStepped","data":{"counterType":"doom","delta":1}}]},{"do":"if","condition":{"chosen":"doomChoice","value":"remove"},"then":[{"op":"mark","mark":"sourceCounterStepped","data":{"counterType":"doom","delta":-1}}]},{"do":"if","condition":{"compare":{"counters":"doom","of":{"lookup":"battlefield"}},"is":"gte","to":3},"then":[{"op":"sacrifice","objects":{"source":true}},{"do":"forEach","objects":{"all":{"types":["Creature"]}},"bind":"creature","body":[{"op":"dealDamage","amount":6,"targetCardId":{"binding":"creature"}}]}]}]}]}, (t) => { t.stack.kind = 'triggeredAbility'; t.seats[0].battlefieldCards.find((c) => c.id === 'source').counters = { doom: 1 } }, 'remove'],
  ['learn lesson', {"type":"effectProgram","program":[{"do":"if","condition":{"compare":{"handSize":{"seat":1}},"is":"gt","to":0},"then":[{"do":"chooseOption","chooser":{"seat":1},"bind":"learnChoice","prompt":"You may discard a card to draw a card, or reveal a Lesson you own from outside the game and put it into your hand.","from":{"cards":{"player":{"seat":1},"zones":[{"zone":"sideboard","label":"Reveal","where":{"token":false,"typeLineHas":"Lesson"}}],"first":[{"value":"discard-draw","label":"Discard a card and draw a card"}],"decline":"Decline"}}}],"else":[{"do":"chooseOption","chooser":{"seat":1},"bind":"learnChoice","prompt":"You may discard a card to draw a card, or reveal a Lesson you own from outside the game and put it into your hand.","from":{"cards":{"player":{"seat":1},"zones":[{"zone":"sideboard","label":"Reveal","where":{"token":false,"typeLineHas":"Lesson"}}],"decline":"Decline"}}}]},{"do":"if","condition":{"chosen":"learnChoice","value":"discard-draw"},"then":[{"op":"discard","player":{"seat":1},"count":1},{"op":"draw","players":{"seat":1},"amount":1}],"else":[{"do":"if","condition":{"bound":"learnChoice"},"then":[{"op":"mark","mark":"lessonFromSideboardToHand","cardFrom":"learnChoice"}]}]}]}, (t) => { t.stack.kind = 'triggeredAbility'; t.seats[0].sideboard = [card('lesson-1', 'Test Lesson', 'Sorcery — Lesson', { ownerSeatId: 1 })] }, 'lesson-1'],
  ['learn decline', {"type":"effectProgram","program":[{"do":"if","condition":{"compare":{"handSize":{"seat":1}},"is":"gt","to":0},"then":[{"do":"chooseOption","chooser":{"seat":1},"bind":"learnChoice","prompt":"You may discard a card to draw a card, or reveal a Lesson you own from outside the game and put it into your hand.","from":{"cards":{"player":{"seat":1},"zones":[{"zone":"sideboard","label":"Reveal","where":{"token":false,"typeLineHas":"Lesson"}}],"first":[{"value":"discard-draw","label":"Discard a card and draw a card"}],"decline":"Decline"}}}],"else":[{"do":"chooseOption","chooser":{"seat":1},"bind":"learnChoice","prompt":"You may discard a card to draw a card, or reveal a Lesson you own from outside the game and put it into your hand.","from":{"cards":{"player":{"seat":1},"zones":[{"zone":"sideboard","label":"Reveal","where":{"token":false,"typeLineHas":"Lesson"}}],"decline":"Decline"}}}]},{"do":"if","condition":{"chosen":"learnChoice","value":"discard-draw"},"then":[{"op":"discard","player":{"seat":1},"count":1},{"op":"draw","players":{"seat":1},"amount":1}],"else":[{"do":"if","condition":{"bound":"learnChoice"},"then":[{"op":"mark","mark":"lessonFromSideboardToHand","cardFrom":"learnChoice"}]}]}]}, (t) => { t.stack.kind = 'triggeredAbility'; t.seats[0].sideboard = [card('lesson-1', 'Test Lesson', 'Sorcery — Lesson', { ownerSeatId: 1 })] }, 'decline'],
  ['learn nothing to do', {"type":"effectProgram","program":[{"do":"if","condition":{"compare":{"handSize":{"seat":1}},"is":"gt","to":0},"then":[{"do":"chooseOption","chooser":{"seat":1},"bind":"learnChoice","prompt":"You may discard a card to draw a card, or reveal a Lesson you own from outside the game and put it into your hand.","from":{"cards":{"player":{"seat":1},"zones":[{"zone":"sideboard","label":"Reveal","where":{"token":false,"typeLineHas":"Lesson"}}],"first":[{"value":"discard-draw","label":"Discard a card and draw a card"}],"decline":"Decline"}}}],"else":[{"do":"chooseOption","chooser":{"seat":1},"bind":"learnChoice","prompt":"You may discard a card to draw a card, or reveal a Lesson you own from outside the game and put it into your hand.","from":{"cards":{"player":{"seat":1},"zones":[{"zone":"sideboard","label":"Reveal","where":{"token":false,"typeLineHas":"Lesson"}}],"decline":"Decline"}}}]},{"do":"if","condition":{"chosen":"learnChoice","value":"discard-draw"},"then":[{"op":"discard","player":{"seat":1},"count":1},{"op":"draw","players":{"seat":1},"amount":1}],"else":[{"do":"if","condition":{"bound":"learnChoice"},"then":[{"op":"mark","mark":"lessonFromSideboardToHand","cardFrom":"learnChoice"}]}]}]}, (t) => { t.seats[0].handCards = [] }],
  ['timeTravel preset actions', {"type":"effectProgram","program":[{"op":"mark","mark":"timeCounterStepped","card":"source","data":{"action":"add"}},{"op":"mark","mark":"timeCounterStepped","card":"suspended","data":{"action":"remove"}}]}, (t) => { t.seats[0].battlefieldCards.find((c) => c.id === 'source').timeCounters = 2; t.seats[0].exileCards.push(card('suspended', 'Suspended', 'Sorcery', { ownerSeatId: 1, suspendInExile: true, timeCounters: 1 })) }],
  ['timeTravel nothing', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The player taking the time travel action is no longer in the game."},{"do":"chooseObjects","chooser":"you","all":true,"prompt":"Your cards with time counters.","bind":"timeCards","from":{"cards":{"zones":[{"zone":"battlefield","where":{"controller":"you","counters":{"type":"time","count":{"gte":1}}}},{"zone":"exile","where":{"owner":"you","suspended":true,"counters":{"type":"time","count":{"gte":1}}}}]}}},{"do":"forEach","entries":"timeCards","bind":"timeCard","body":[{"do":"chooseOption","chooser":"you","bind":"timeChoice","prompt":"Time travel: add or remove a time counter.","from":{"values":[{"value":"add","label":"Add a time counter"},{"value":"remove","label":"Remove a time counter"},{"value":"leave","label":"Leave it"}]}},{"do":"if","condition":{"chosen":"timeChoice","value":"add"},"then":[{"op":"mark","mark":"timeCounterStepped","cardFrom":"timeCard","data":{"action":"add"}}]},{"do":"if","condition":{"chosen":"timeChoice","value":"remove"},"then":[{"op":"mark","mark":"timeCounterStepped","cardFrom":"timeCard","data":{"action":"remove"}}]}]}]}],
  ['temporalApertureRevealTop', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"Temporal Aperture cannot access its controller’s library."},{"op":"shuffle","players":"you"},{"op":"mark","mark":"topCardRevealedCastableThisTurn","player":"you"}]}],
  ['temporalApertureRevealTop empty library', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"Temporal Aperture cannot access its controller’s library."},{"op":"shuffle","players":"you"},{"op":"mark","mark":"topCardRevealedCastableThisTurn","player":"you"}]}, (t) => { t.seats[0].mainDeck = [] }],
  ['returnAllCreatureCardsFromGraveyardsAsBlackZombies', { type: 'effectProgram', program: [{ op: 'mark', mark: 'graveyardCreaturesReturnAsBlackZombies' }] }, (t) => { t.seats[1].graveyardCards.push(card('dead-elf', 'Dead Elf', 'Creature — Elf', { ownerSeatId: 2, power: '1', toughness: '1', colors: ['G'] })); t.seats[0].graveyardCards.push(card('dead-rock', 'Dead Rock', 'Artifact', { ownerSeatId: 1, cmc: 2 }), card('dead-bear', 'Dead Bear', 'Creature — Bear', { ownerSeatId: 1, cmc: 2, power: '2', toughness: '2' })) }],
  ['returnNonlandPermanentsWithManaValue', {"type":"effectProgram","program":[{"op":"mark","mark":"graveyardPermanentsWithManaValueReturn","amount":2}]}, (t) => { t.seats[1].graveyardCards.push(card('dead-elf', 'Dead Elf', 'Creature — Elf', { ownerSeatId: 2, power: '1', toughness: '1', colors: ['G'] })); t.seats[0].graveyardCards.push(card('dead-rock', 'Dead Rock', 'Artifact', { ownerSeatId: 1, cmc: 2 }), card('dead-bear', 'Dead Bear', 'Creature — Bear', { ownerSeatId: 1, cmc: 2, power: '2', toughness: '2' })) }],
  ['gateToTheAetherRevealTop put', {"type":"effectProgram","program":[{"do":"if","condition":{"all":[{"playerExists":{"seat":1}},{"compare":{"librarySize":{"seat":1}},"is":"gte","to":1}]},"then":[{"op":"mark","mark":"topCardsRevealed","player":{"seat":1},"data":{"count":1,"reason":"Gate to the Aether"}},{"do":"chooseOption","chooser":{"seat":1},"bind":"gateChoice","prompt":"You may put the revealed card onto the battlefield.","from":{"cards":{"player":{"seat":1},"decline":"Decline","zones":[{"zone":"library","top":1,"label":"Put onto the battlefield:","where":{"anyTypes":["Artifact","Creature","Enchantment","Land"]}}]}}},{"do":"if","condition":{"bound":"gateChoice"},"then":[{"op":"mark","mark":"libraryTopPermanentEntersForOwner","cardFrom":"gateChoice","data":{"seatId":1}}]}]}]}, (t) => { t.stack.kind = 'triggeredAbility'; t.seats[0].mainDeck.push(card('gate-rock', 'Gate Rock', 'Artifact', { ownerSeatId: 1 })) }, 'gate-rock'],
  ['gateToTheAetherRevealTop decline', {"type":"effectProgram","program":[{"do":"if","condition":{"all":[{"playerExists":{"seat":1}},{"compare":{"librarySize":{"seat":1}},"is":"gte","to":1}]},"then":[{"op":"mark","mark":"topCardsRevealed","player":{"seat":1},"data":{"count":1,"reason":"Gate to the Aether"}},{"do":"chooseOption","chooser":{"seat":1},"bind":"gateChoice","prompt":"You may put the revealed card onto the battlefield.","from":{"cards":{"player":{"seat":1},"decline":"Decline","zones":[{"zone":"library","top":1,"label":"Put onto the battlefield:","where":{"anyTypes":["Artifact","Creature","Enchantment","Land"]}}]}}},{"do":"if","condition":{"bound":"gateChoice"},"then":[{"op":"mark","mark":"libraryTopPermanentEntersForOwner","cardFrom":"gateChoice","data":{"seatId":1}}]}]}]}, (t) => { t.stack.kind = 'triggeredAbility'; t.seats[0].mainDeck.push(card('gate-rock', 'Gate Rock', 'Artifact', { ownerSeatId: 1 })) }, 'decline'],
  ['gateToTheAetherRevealTop not a permanent', {"type":"effectProgram","program":[{"do":"if","condition":{"all":[{"playerExists":{"seat":1}},{"compare":{"librarySize":{"seat":1}},"is":"gte","to":1}]},"then":[{"op":"mark","mark":"topCardsRevealed","player":{"seat":1},"data":{"count":1,"reason":"Gate to the Aether"}},{"do":"chooseOption","chooser":{"seat":1},"bind":"gateChoice","prompt":"You may put the revealed card onto the battlefield.","from":{"cards":{"player":{"seat":1},"decline":"Decline","zones":[{"zone":"library","top":1,"label":"Put onto the battlefield:","where":{"anyTypes":["Artifact","Creature","Enchantment","Land"]}}]}}},{"do":"if","condition":{"bound":"gateChoice"},"then":[{"op":"mark","mark":"libraryTopPermanentEntersForOwner","cardFrom":"gateChoice","data":{"seatId":1}}]}]}]}],
  ['lookAtTopCardsForCardTypeChoice take', {"seatId":"controller","amount":5,"cardType":"Artifact","type":"effectProgram","clause":"lookAtTopCardsForCardTypeChoice","program":[{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top cards of the library.","bind":"looked","from":{"cards":{"player":"you","zones":[{"zone":"library","top":5}]}}},{"do":"if","condition":{"bound":"looked"},"then":[{"do":"chooseObjects","chooser":"you","bind":"lookSelected","min":0,"max":1,"prompt":"You may reveal a artifact card from among them and put it into your hand.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":5,"where":{"typeLineHas":"Artifact"}}]}}},{"op":"mark","mark":"lookAtTopCardsResolved","cardsFrom":"lookSelected","cardIdsFrom":"looked"}]}]}, (t) => { t.stack.kind = 'triggeredAbility'; t.seats[0].mainDeck.push(card('look-land', 'Look Land', 'Land'), card('look-rock', 'Look Rock', 'Artifact')) }, 'look-rock'],
  ['lookAtTopCardsForCardTypeChoice decline', {"seatId":"controller","amount":2,"cardType":"Artifact","type":"effectProgram","clause":"lookAtTopCardsForCardTypeChoice","program":[{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top cards of the library.","bind":"looked","from":{"cards":{"player":"you","zones":[{"zone":"library","top":2}]}}},{"do":"if","condition":{"bound":"looked"},"then":[{"do":"chooseObjects","chooser":"you","bind":"lookSelected","min":0,"max":1,"prompt":"You may reveal a artifact card from among them and put it into your hand.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":2,"where":{"typeLineHas":"Artifact"}}]}}},{"op":"mark","mark":"lookAtTopCardsResolved","cardsFrom":"lookSelected","cardIdsFrom":"looked"}]}]}, (t) => { t.stack.kind = 'triggeredAbility'; t.seats[0].mainDeck.push(card('look-land', 'Look Land', 'Land'), card('look-rock', 'Look Rock', 'Artifact')) }, 'decline'],
  ['lookAtTopCardsForCardTypeChoice none draws', {"seatId":"controller","amount":1,"cardType":"Land","drawIfNoSelection":true,"type":"effectProgram","clause":"lookAtTopCardsForCardTypeChoice","program":[{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top cards of the library.","bind":"looked","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1}]}}},{"do":"if","condition":{"bound":"looked"},"then":[{"do":"chooseObjects","chooser":"you","bind":"lookSelected","min":0,"max":1,"prompt":"You may reveal a land card from among them and put it into your hand.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1,"where":{"typeLineHas":"Land"}}]}}},{"op":"mark","mark":"lookAtTopCardsResolved","cardsFrom":"lookSelected","cardIdsFrom":"looked"},{"do":"if","condition":{"bound":"lookSelected"},"then":[],"else":[{"do":"if","condition":{"compare":{"librarySize":"you"},"is":"gt","to":0},"then":[{"op":"draw","players":"you","amount":1}]}]}]}]}],
  ['ventureIntoDungeon start', {"type":"effectProgram","program":[{"do":"venture"}]}, (t) => { t.stack.kind = 'activatedAbility'; t.seats[0].battlefieldCards.push(card('lost-mine', 'Lost Mine of Phandelver', 'Dungeon', { oracle_text: 'Cave Entrance — You take the initiative. (Leads to: Goblin Lair, Storeroom)\nGoblin Lair — Create a 1/1 red Goblin creature token.\nStoreroom — Scry 1.' })) }],
  ['ventureIntoDungeon branch', {"type":"effectProgram","program":[{"do":"venture"}]}, (t) => { t.stack.kind = 'activatedAbility'; const d = card('lost-mine', 'Lost Mine of Phandelver', 'Dungeon', { oracle_text: 'Cave Entrance — You take the initiative. (Leads to: Goblin Lair, Storeroom)\nGoblin Lair — Create a 1/1 red Goblin creature token.\nStoreroom — Scry 1.' }); d.dungeonRoom = 0; d.dungeonCompleted = false; t.seats[0].battlefieldCards.push(d) }, '2'],
  ['ventureIntoDungeon no dungeon', {"type":"effectProgram","program":[{"do":"venture"}]}, (t) => { t.stack.kind = 'activatedAbility' }],
  ['resolveCoinOfFateChoice missing cards', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"Coin of Fate needs a controller to choose the opponent."},{"do":"require","condition":{"compare":{"linkedExileCount":{"typeLineHas":"Creature"}},"is":"eq","to":2},"error":"Coin of Fate must still have its two exiled creature cards."},{"do":"if","condition":{"compare":{"countPlayers":"opponents"},"is":"gte","to":1},"then":[{"do":"choosePlayer","chooser":"you","from":"opponents","bind":"coinOpponent","prompt":"Choose an opponent to choose a Coin of Fate card."},{"do":"chooseOption","chooser":{"binding":"coinOpponent"},"bind":"coinCard","prompt":"Choose a creature card to put into its owner’s library. The other returns to the battlefield.","from":{"cards":{"zones":[{"zone":"exile","where":{"exiledWithSource":true,"token":false,"typeLineHas":"Creature"}}]}}},{"op":"mark","mark":"coinOfFateResolved","cardFrom":"coinCard","data":{"sourceCardId":"sourceCard"}}]}]}, (t) => { t.stack.kind = 'activatedAbility' }],
  ['assemblyHallRevealCreature no creature', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"hallCreature","prompt":"Reveal a creature card from your hand.","from":{"cards":{"player":"you","zones":[{"zone":"hand","label":"Reveal","where":{"types":["Creature"]}}]}}},{"do":"if","condition":{"bound":"hallCreature"},"then":[{"op":"mark","mark":"handCardRevealed","cardFrom":"hallCreature","data":{"reason":"Assembly Hall"}},{"op":"searchLibrary","player":"you","nameFrom":"hallCreature","spec":{"type":"searchLibraryForCard","searchKind":"name","keyword":"Assembly Hall","destination":"hand","reveal":true}}]}]}],
  ['optionalEnergyXPayment pay', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The player who may pay is no longer in the game."},{"do":"chooseOption","chooser":"you","bind":"x","prompt":"You may pay one or more energy counters. Choose how many to pay.","from":{"numbers":{"max":{"energy":"you"},"label":"Pay {n} energy","decline":"Decline"}}},{"do":"if","condition":{"bound":"x"},"then":[{"op":"mark","mark":"xPaid","player":"you","data":{"kind":"energy"},"dataQuantities":{"amount":{"boundNumber":"x"}}},{"do":"if","condition":{"compare":{"stackX":{"max":999}},"is":"gte","to":1},"then":[{"op":"createTokens","amount":1,"token":{"name":"Aetherborn","typeLine":"Token Creature — Aetherborn","colors":["B"],"power":{"stackX":{"max":999}},"toughness":{"stackX":{"max":999}},"keywords":[],"oracleText":""}}]}]}]}, (t) => { t.stack.kind = 'activatedAbility'; t.seats[0].energyCounters = 3 }, '2'],
  ['optionalEnergyXPayment decline', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The player who may pay is no longer in the game."},{"do":"chooseOption","chooser":"you","bind":"x","prompt":"You may pay one or more energy counters. Choose how many to pay.","from":{"numbers":{"max":{"energy":"you"},"label":"Pay {n} energy","decline":"Decline"}}},{"do":"if","condition":{"bound":"x"},"then":[{"op":"mark","mark":"xPaid","player":"you","data":{"kind":"energy"},"dataQuantities":{"amount":{"boundNumber":"x"}}},{"do":"if","condition":{"compare":{"stackX":{"max":999}},"is":"gte","to":1},"then":[{"op":"createTokens","amount":1,"token":{"name":"Aetherborn","typeLine":"Token Creature — Aetherborn","colors":["B"],"power":{"stackX":{"max":999}},"toughness":{"stackX":{"max":999}},"keywords":[],"oracleText":""}}]}]}]}, (t) => { t.stack.kind = 'activatedAbility'; t.seats[0].energyCounters = 3 }, 'decline'],
  ['optionalManaXPayment pay', {"type":"effectProgram","amount":3,"program":[{"do":"require","condition":{"playerExists":"you"},"error":"The player who may pay is no longer in the game."},{"do":"chooseOption","chooser":"you","bind":"x","prompt":"You may pay {X}. Choose X.","from":{"numbers":{"max":{"payableGenericMana":{"player":"you","max":{"slot":"amount"}}},"label":"Pay {n} generic mana","decline":"Decline"}}},{"do":"if","condition":{"bound":"x"},"then":[{"op":"mark","mark":"xPaid","player":"you","data":{"kind":"mana"},"dataQuantities":{"amount":{"boundNumber":"x"}}},{"op":"draw","players":"you","amount":{"boundNumber":"x"}}]}]}, (t) => { t.stack.kind = 'triggeredAbility'; t.seats[0].manaCounters.colorless = 2 }, '2'],
  ['forethoughtAmuletUpkeepChoice pay', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The Forethought Amulet controller is no longer in the game."},{"do":"payCost","payer":"you","prompt":"{source}: you may pay {3}.","mana":{"generic":3},"then":[],"else":[{"op":"sacrifice","objects":{"source":true}}]}]}, (t) => { t.stack.kind = 'triggeredAbility'; t.seats[0].manaCounters.colorless = 3 }, 'pay'],
  ['bisonWhistleTopCard graveyard', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"Bison Whistle's library is unavailable."},{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top card of your library.","bind":"top","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1}]}}},{"do":"if","condition":{"bound":"top"},"then":[{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"subtype":"Bison","anyTypes":["Artifact","Battle","Creature","Enchantment","Land","Planeswalker"]}}},"then":[{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"types":["Creature"]}}},"then":[{"do":"chooseOption","chooser":"you","bind":"whistleChoice","prompt":"Choose what to do with the top card of your library.","from":{"values":[{"value":"put-bison-onto-battlefield","label":"Put it onto the battlefield"},{"value":"reveal-creature-into-hand","label":"Reveal it and put it into your hand"},{"value":"leave-card-on-library","label":"Leave it on top"}]}}],"else":[{"do":"chooseOption","chooser":"you","bind":"whistleChoice","prompt":"Choose what to do with the top card of your library.","from":{"values":[{"value":"put-bison-onto-battlefield","label":"Put it onto the battlefield"},{"value":"put-card-into-graveyard","label":"Put it into your graveyard"},{"value":"leave-card-on-library","label":"Leave it on top"}]}}]}],"else":[{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"types":["Creature"]}}},"then":[{"do":"chooseOption","chooser":"you","bind":"whistleChoice","prompt":"Choose what to do with the top card of your library.","from":{"values":[{"value":"reveal-creature-into-hand","label":"Reveal it and put it into your hand"},{"value":"leave-card-on-library","label":"Leave it on top"}]}}],"else":[{"do":"chooseOption","chooser":"you","bind":"whistleChoice","prompt":"Choose what to do with the top card of your library.","from":{"values":[{"value":"put-card-into-graveyard","label":"Put it into your graveyard"},{"value":"leave-card-on-library","label":"Leave it on top"}]}}]}]},{"do":"if","condition":{"chosen":"whistleChoice","value":"put-bison-onto-battlefield"},"then":[{"op":"mark","mark":"bisonWhistleTopMoved","player":"you","cardFrom":"top","value":"battlefield"}]},{"do":"if","condition":{"chosen":"whistleChoice","value":"reveal-creature-into-hand"},"then":[{"op":"mark","mark":"bisonWhistleTopMoved","player":"you","cardFrom":"top","value":"hand"}]},{"do":"if","condition":{"chosen":"whistleChoice","value":"put-card-into-graveyard"},"then":[{"op":"mark","mark":"bisonWhistleTopMoved","player":"you","cardFrom":"top","value":"graveyard"}]}]}]}, (t) => { t.stack.kind = 'activatedAbility' }, 'put-card-into-graveyard'],
  ['bisonWhistleTopCard bison', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"Bison Whistle's library is unavailable."},{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top card of your library.","bind":"top","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1}]}}},{"do":"if","condition":{"bound":"top"},"then":[{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"subtype":"Bison","anyTypes":["Artifact","Battle","Creature","Enchantment","Land","Planeswalker"]}}},"then":[{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"types":["Creature"]}}},"then":[{"do":"chooseOption","chooser":"you","bind":"whistleChoice","prompt":"Choose what to do with the top card of your library.","from":{"values":[{"value":"put-bison-onto-battlefield","label":"Put it onto the battlefield"},{"value":"reveal-creature-into-hand","label":"Reveal it and put it into your hand"},{"value":"leave-card-on-library","label":"Leave it on top"}]}}],"else":[{"do":"chooseOption","chooser":"you","bind":"whistleChoice","prompt":"Choose what to do with the top card of your library.","from":{"values":[{"value":"put-bison-onto-battlefield","label":"Put it onto the battlefield"},{"value":"put-card-into-graveyard","label":"Put it into your graveyard"},{"value":"leave-card-on-library","label":"Leave it on top"}]}}]}],"else":[{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"types":["Creature"]}}},"then":[{"do":"chooseOption","chooser":"you","bind":"whistleChoice","prompt":"Choose what to do with the top card of your library.","from":{"values":[{"value":"reveal-creature-into-hand","label":"Reveal it and put it into your hand"},{"value":"leave-card-on-library","label":"Leave it on top"}]}}],"else":[{"do":"chooseOption","chooser":"you","bind":"whistleChoice","prompt":"Choose what to do with the top card of your library.","from":{"values":[{"value":"put-card-into-graveyard","label":"Put it into your graveyard"},{"value":"leave-card-on-library","label":"Leave it on top"}]}}]}]},{"do":"if","condition":{"chosen":"whistleChoice","value":"put-bison-onto-battlefield"},"then":[{"op":"mark","mark":"bisonWhistleTopMoved","player":"you","cardFrom":"top","value":"battlefield"}]},{"do":"if","condition":{"chosen":"whistleChoice","value":"reveal-creature-into-hand"},"then":[{"op":"mark","mark":"bisonWhistleTopMoved","player":"you","cardFrom":"top","value":"hand"}]},{"do":"if","condition":{"chosen":"whistleChoice","value":"put-card-into-graveyard"},"then":[{"op":"mark","mark":"bisonWhistleTopMoved","player":"you","cardFrom":"top","value":"graveyard"}]}]}]}, (t) => { t.stack.kind = 'activatedAbility'; t.seats[0].mainDeck.push(card('top-bison', 'Top Bison', 'Creature — Bison')) }, 'put-bison-onto-battlefield'],
  ['dampingEngineChoice pay', {"type":"effectProgram","program":[{"do":"if","condition":{"playerExists":{"set":"all","seatedOnly":true,"where":{"seats":[1],"morePermanentsThanEachOpponent":true}}},"then":[{"do":"if","condition":{"canPayGenericMana":{"player":{"seat":1},"amount":2}},"then":[{"do":"chooseOption","chooser":{"seat":1},"bind":"dampingChoice","prompt":"Pay {2} or sacrifice a permanent.","from":{"values":[{"value":"pay-two","label":"Pay {2}"},{"value":"sacrifice","label":"Sacrifice a permanent"}]}},{"do":"if","condition":{"chosen":"dampingChoice","value":"pay-two"},"then":[{"op":"payMana","player":{"seat":1},"mana":{"generic":2},"error":"You do not have enough mana to pay {2}."}],"else":[{"do":"chooseObjects","chooser":{"seat":1},"from":{"controller":{"seat":1}},"min":1,"max":1,"bind":"sacrificed1","prompt":"Choose 1 permanent to sacrifice."},{"op":"sacrifice","objects":{"binding":"sacrificed1"}}]}],"else":[{"do":"chooseObjects","chooser":{"seat":1},"from":{"controller":{"seat":1}},"min":1,"max":1,"bind":"sacrificed1","prompt":"Choose 1 permanent to sacrifice."},{"op":"sacrifice","objects":{"binding":"sacrificed1"}}]}]}]}, (t) => { t.stack.kind = 'triggeredAbility'; t.stack.controllerSeatId = 2; for (const s of t.seats) s.resumeToken ??= 'seat-' + s.id; t.seats[0].manaCounters.colorless = 2 }, 'pay-two'],
  ['dampingEngineChoice not most', {"type":"effectProgram","program":[{"do":"if","condition":{"playerExists":{"set":"all","seatedOnly":true,"where":{"seats":[2],"morePermanentsThanEachOpponent":true}}},"then":[{"do":"if","condition":{"canPayGenericMana":{"player":{"seat":2},"amount":2}},"then":[{"do":"chooseOption","chooser":{"seat":2},"bind":"dampingChoice","prompt":"Pay {2} or sacrifice a permanent.","from":{"values":[{"value":"pay-two","label":"Pay {2}"},{"value":"sacrifice","label":"Sacrifice a permanent"}]}},{"do":"if","condition":{"chosen":"dampingChoice","value":"pay-two"},"then":[{"op":"payMana","player":{"seat":2},"mana":{"generic":2},"error":"You do not have enough mana to pay {2}."}],"else":[{"do":"chooseObjects","chooser":{"seat":2},"from":{"controller":{"seat":2}},"min":1,"max":1,"bind":"sacrificed1","prompt":"Choose 1 permanent to sacrifice."},{"op":"sacrifice","objects":{"binding":"sacrificed1"}}]}],"else":[{"do":"chooseObjects","chooser":{"seat":2},"from":{"controller":{"seat":2}},"min":1,"max":1,"bind":"sacrificed1","prompt":"Choose 1 permanent to sacrifice."},{"op":"sacrifice","objects":{"binding":"sacrificed1"}}]}]}]}, (t) => { t.stack.kind = 'triggeredAbility'; for (const s of t.seats) s.resumeToken ??= 'seat-' + s.id }],
  ['chooseOneMode untargeted', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"mode","prompt":"Choose one.","from":{"values":[{"value":"gain","label":"Gain 2 life"},{"value":"untap","label":"Untap target land"}]}},{"do":"if","condition":{"chosen":"mode","value":"gain"},"then":[{"op":"gainLife","players":{"seat":1},"amount":2}]},{"do":"if","condition":{"chosen":"mode","value":"untap"},"then":[{"do":"chooseTarget","chooser":"you","bind":"modeTarget","prompt":"Choose a target: Untap target land.","target":{"requireLand":true}},{"op":"untap","objects":{"binding":"modeTarget"}}]}]}, (t) => { t.stack.kind = 'activatedAbility' }, 'gain'],
  ['chooseOneMode targeted', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"mode","prompt":"Choose one.","from":{"values":[{"value":"gain","label":"Gain 2 life"},{"value":"untap","label":"Untap target land"}]}},{"do":"if","condition":{"chosen":"mode","value":"gain"},"then":[{"op":"gainLife","players":{"seat":1},"amount":2}]},{"do":"if","condition":{"chosen":"mode","value":"untap"},"then":[{"do":"chooseTarget","chooser":"you","bind":"modeTarget","prompt":"Choose a target: Untap target land.","target":{"requireLand":true}},{"op":"untap","objects":{"binding":"modeTarget"}}]}]}, (t) => { t.stack.kind = 'activatedAbility' }, 'untap'],
  ['chooseMightstoneWeakstoneMode draw', {"type":"effectProgram","program":[{"do":"if","condition":{"targetExists":{"requirePermanent":true,"requireCreature":true}},"then":[{"do":"chooseOption","chooser":"you","bind":"stoneMode","prompt":"Choose one mode for the entry ability.","from":{"values":[{"value":"draw-two","label":"Draw two cards"},{"value":"shrink-creature","label":"Target creature gets -5/-5"}]}}],"else":[{"do":"chooseOption","chooser":"you","bind":"stoneMode","prompt":"Choose one mode for the entry ability.","from":{"values":[{"value":"draw-two","label":"Draw two cards"}]}}]},{"do":"if","condition":{"chosen":"stoneMode","value":"draw-two"},"then":[{"op":"draw","players":"you","amount":2}]},{"do":"if","condition":{"chosen":"stoneMode","value":"shrink-creature"},"then":[{"do":"chooseTarget","chooser":"you","bind":"stoneTarget","prompt":"Choose a creature to get -5/-5.","target":{"requirePermanent":true,"requireCreature":true}},{"op":"modify","objects":{"binding":"stoneTarget"},"power":-5,"toughness":-5}]}]}, (t) => { t.stack.kind = 'triggeredAbility' }, 'draw-two'],
  ['castFromHandByManaValue nothing castable', {"type":"effectProgram","program":[{"op":"bindNumber","bind":"x","amount":0},{"do":"chooseObjects","chooser":"you","all":true,"bind":"handSpells","prompt":"Choose the cards that can be cast.","from":{"cards":{"player":"you","zones":[{"zone":"hand","where":{"not":{"types":["Land"]},"manaValueAtMost":999,"anyTypes":["Instant","Sorcery"],"manaValueIsBound":"x"}}]}}},{"do":"offerCast","chooser":"you","bind":"castSpells","cardsFrom":"handSpells","cast":{"free":true,"excludeNoManaCost":true},"prompt":"You may cast a spell from your hand without paying its mana cost."}]}, (t) => { t.stack.kind = 'triggeredAbility'; for (const c of t.seats[0].handCards) c.cmc = 5 }],
  ['searchAndCastRedOrWhiteInstant none found', {"type":"effectProgram","program":[{"do":"if","condition":{"playerExists":"you"},"then":[{"do":"chooseObjects","chooser":"you","prompt":"The red or white instant cards in your library.","min":0,"max":100,"all":true,"bind":"castableCards","from":{"cards":{"player":"you","zones":[{"zone":"library","top":500,"where":{"typeLineHas":"Instant","manaValueAtMost":4,"anyOf":[{"hasColor":"R"},{"hasColor":"W"}]}}]}}},{"do":"offerCast","chooser":"you","cardsFrom":"castableCards","cast":{"free":true},"bind":"castSpells","prompt":"You may cast a red or white instant from your library without paying its mana cost."},{"op":"shuffle","players":"you"}]}]}, (t) => { t.stack.kind = 'activatedAbility' }],
  ['castInstantSorceryFromGraveyard nothing castable', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","prompt":"The instant and sorcery cards in that graveyard.","min":0,"max":100,"all":true,"bind":"castableCards","from":{"cards":{"player":"you","zones":[{"zone":"graveyard","where":{"token":false,"anyTypes":["Instant","Sorcery"],"manaValueAtMost":2}}]}}},{"do":"offerCast","chooser":"you","prompt":"You may cast an instant or sorcery from your graveyard without paying its mana cost.","cardsFrom":"castableCards","cast":{"free":true,"exileOnResolve":true},"bind":"castSpells"}]}, (t) => { t.stack.kind = 'triggeredAbility' }],
  ['castInstantSorceryFromGraveyard declined', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","prompt":"The instant and sorcery cards in that graveyard.","min":0,"max":100,"all":true,"bind":"castableCards","from":{"cards":{"player":"you","zones":[{"zone":"graveyard","where":{"token":false,"anyTypes":["Instant","Sorcery"],"manaValueAtMost":2}}]}}},{"do":"offerCast","chooser":"you","prompt":"You may cast an instant or sorcery from your graveyard without paying its mana cost.","cardsFrom":"castableCards","cast":{"free":true,"exileOnResolve":true},"bind":"castSpells"}]}, (t) => { t.stack.kind = 'triggeredAbility'; t.seats[0].graveyardCards.push({ id: 'gy-opt', name: 'Opt', type_line: 'Instant', mana_cost: '{U}', cmc: 1, oracle_text: 'Scry 1. Draw a card.', ownerSeatId: 1 }) }, 'decline'],
  ['castInstantSorceryFromTargetPlayerGraveyard nothing castable', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","prompt":"The instant and sorcery cards in that graveyard.","min":0,"max":100,"all":true,"bind":"castableCards","from":{"cards":{"player":{"seat":2},"zones":[{"zone":"graveyard","where":{"token":false,"anyTypes":["Instant","Sorcery"]}}]}}},{"do":"offerCast","chooser":"you","prompt":"You may cast an instant or sorcery from that graveyard without paying its mana cost.","cardsFrom":"castableCards","cast":{"free":true,"exileOnResolve":true},"bind":"castSpells"}]}, (t) => { t.stack.kind = 'triggeredAbility' }],
  ['castExiledSpellCopy missing card', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The exiled card.","bind":"exiledSpell","from":{"cards":{"zones":[{"zone":"exile","where":{"cardIds":["missing"],"token":false,"anyTypes":["Instant","Sorcery"]}}]}}},{"do":"if","condition":{"bound":"exiledSpell"},"then":[{"do":"offerCast","chooser":"you","bind":"castSpells","cardsFrom":"exiledSpell","cast":{"copy":true,"free":true},"prompt":"You may cast a copy of the exiled card without paying its mana cost."}]}]}, (t) => { t.stack.kind = 'triggeredAbility' }],
  ['conduitOfWorldsCardChoice no target', {"type":"effectProgram","program":[{"do":"if","condition":{"compare":{"watcher":"spellsCastThisTurn"},"is":"eq","to":0},"then":[{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The targeted card.","bind":"conduitCard","from":{"cards":{"player":"you","zones":[{"zone":"graveyard","where":{"cardIds":["nothing"],"token":false,"not":{"types":["Land"]}}}]}}},{"do":"if","condition":{"bound":"conduitCard"},"then":[{"do":"offerCast","chooser":"you","bind":"castSpells","cardsFrom":"conduitCard","prompt":"You may cast the targeted card from your graveyard."},{"do":"if","condition":{"bound":"castSpells"},"then":[{"op":"mark","mark":"castNoMoreSpellsThisTurn","player":"you"}]}]}]}]}, (t) => { t.stack.kind = 'activatedAbility' }],
  ['twinningGlassCastChoice nothing cast', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The cards with the name of a spell cast this turn.","bind":"twins","from":{"cards":{"player":"you","zones":[{"zone":"hand","where":{"token":false,"nameCastThisTurn":true}}]}}},{"do":"if","condition":{"bound":"twins"},"then":[{"do":"offerCast","chooser":"you","bind":"castSpells","cardsFrom":"twins","cast":{"free":true},"prompt":"You may cast a spell with the same name as a spell cast this turn without paying its mana cost."}]}]}, (t) => { t.stack.kind = 'activatedAbility' }],
  ['cipherCopyChoice missing card', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","prompt":"The encoded card.","min":1,"max":1,"all":true,"bind":"encoded","from":{"listed":[{"id":"missing","seatId":1,"name":"Card"}]}},{"do":"offerCast","chooser":"you","cardsFrom":"encoded","cast":{"copy":true,"free":true},"bind":"castSpells","prompt":"You may cast a copy of the encoded card without paying its mana cost."}]}, (t) => { t.stack.kind = 'triggeredAbility' }],
  ['reboundChoice not due', {"type":"effectProgram","program":[{"do":"if","condition":{"cardIn":{"card":"missing","zone":"exile"}},"then":[{"op":"mark","mark":"reboundEnded","card":"missing"},{"do":"chooseObjects","chooser":"you","prompt":"The exiled card.","from":{"cards":{"zones":[{"zone":"exile","where":{"cardIds":["missing"]}}]}},"min":0,"max":1,"all":true,"bind":"exiledCard"},{"do":"offerCast","chooser":"you","prompt":"You may cast this card from exile without paying its mana cost.","cardsFrom":"exiledCard","cast":{"free":true},"bind":"castSpells"}]}]}, (t) => { t.stack.kind = 'triggeredAbility' }],
  ['paradigmCastChoice not tracked', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The Paradigm card.","bind":"paradigm","from":{"cards":{"zones":[{"zone":"exile","where":{"cardIds":["missing"]}}]}}},{"do":"offerCast","chooser":"you","bind":"castSpells","cardsFrom":"paradigm","cast":{"copy":true,"free":true},"prompt":"You may cast a copy of the Paradigm card without paying its mana cost."}]}, (t) => { t.stack.kind = 'triggeredAbility' }],
  ['castSuspendedCard not suspended', {"type":"effectProgram","program":[{"do":"if","condition":{"cardIn":{"card":"missing","zone":"exile"}},"then":[{"op":"mark","mark":"suspendEnded","card":"missing"},{"do":"chooseObjects","chooser":"you","prompt":"The exiled card.","from":{"cards":{"zones":[{"zone":"exile","where":{"cardIds":["missing"]}}]}},"min":0,"max":1,"all":true,"bind":"exiledCard"},{"do":"offerCast","chooser":"you","prompt":"You may cast the suspended card without paying its mana cost.","cardsFrom":"exiledCard","cast":{"free":true,"haste":true},"bind":"castSpells"}]}]}, (t) => { t.stack.kind = 'triggeredAbility' }],
  ['castLinkedExileSpells nothing exiled', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","all":true,"bind":"linkedSpells","prompt":"Choose the cards that can be cast.","from":{"cards":{"zones":[{"zone":"exile","where":{"exiledWithSource":true,"not":{"types":["Land"]}}}]}}},{"do":"offerCast","chooser":"you","bind":"castSpells","cardsFrom":"linkedSpells","cast":{"free":true},"repeat":true,"prompt":"You may cast spells from among the cards exiled with this without paying their mana costs."}]}, (t) => { t.stack.kind = 'activatedAbility' }],
  ['exileTopUntilNonlandAndMayCast lands only', {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":{"seat":1}},"error":"The controller’s library is unavailable."},{"op":"exileTopUntil","library":{"seat":1},"until":"nonland","exileOthers":true,"bind":"exiledCard"},{"do":"offerCast","chooser":{"seat":1},"bind":"castSpells","cardsFrom":"exiledCard","cast":{"free":true},"prompt":"You may cast the exiled card without paying its mana cost."}]}, (t) => { t.stack.kind = 'activatedAbility'; t.seats[0].mainDeck = [{ id: 'deck-land', name: 'Forest', type_line: 'Basic Land — Forest', ownerSeatId: 1 }] }],
  ['chaosWandExileUntilInstantSorcery no spell', {"type":"effectProgram","program":[{"do":"if","condition":{"all":[{"playerExists":{"seat":2}},{"playerExists":"you"}]},"then":[{"op":"exileTopUntil","library":{"seat":2},"until":"instantOrSorcery","exileTo":"you","bind":"exiledCard"},{"do":"offerCast","chooser":"you","bind":"castSpells","cardsFrom":"exiledCard","cast":{"free":true},"prompt":"You may cast the exiled card without paying its mana cost."},{"do":"if","condition":{"all":[{"bound":"exiledCard"},{"not":{"bound":"castSpells"}}]},"then":[{"op":"mark","mark":"exiledCardToLibraryBottom","cardFrom":"exiledCard"}]}]}]}, (t) => { t.stack.kind = 'activatedAbility'; t.seats[1].mainDeck = [{ id: 'deck-bear', name: 'Bear', type_line: 'Creature — Bear', ownerSeatId: 2 }] }],
  ['lookTopCardsForFreeCast nothing castable', {"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","prompt":"The cards you look at.","min":0,"max":100,"all":true,"bind":"looked","from":{"cards":{"player":"you","zones":[{"zone":"library","top":2}]}}},{"op":"bindNumber","bind":"maxManaValue","amount":0},{"do":"chooseObjects","chooser":"you","prompt":"The spells you may cast.","min":0,"max":100,"all":true,"bind":"castable","from":{"cards":{"player":"you","zones":[{"zone":"library","top":2,"where":{"lacksTypeLineHas":"Land","manaValueAtMostBound":"maxManaValue"}}]}}},{"do":"offerCast","chooser":"you","cardsFrom":"castable","cast":{"free":true},"bind":"castSpells","prompt":"You may cast one of these spells without paying its mana cost."},{"op":"mark","mark":"lookedAtCardsToBottom","player":"you","cardsFrom":"looked"}]}, (t) => { t.stack.kind = 'activatedAbility' }],
  ['omenMachineDrawStep land', {"type":"effectProgram","program":[{"op":"exileFromLibrary","player":{"seat":1},"bind":"exiledCard","reason":"omenMachine"},{"do":"if","condition":{"bound":"exiledCard"},"then":[{"op":"mark","mark":"exiledLandOntoBattlefield","cardFrom":"exiledCard"},{"do":"offerCast","chooser":{"seat":1},"bind":"castSpells","cardsFrom":"exiledCard","cast":{"free":true},"mustCast":true,"prompt":"Cast the exiled card without paying its mana cost."}]}]}, (t) => { t.stack.kind = 'triggeredAbility'; t.seats[0].mainDeck.push({ id: 'omen-land', name: 'Forest', type_line: 'Basic Land — Forest', ownerSeatId: 1 }) }],
  ['expertLevelSafeChoice no opponent', {"type":"effectProgram","program":[{"do":"chooseOption","chooser":"you","bind":"mine","prompt":"Secretly choose 1, 2, or 3.","from":{"values":[{"value":"1","label":"1"},{"value":"2","label":"2"},{"value":"3","label":"3"}]}},{"do":"chooseOption","chooser":{"seat":9},"bind":"theirs","prompt":"Secretly choose 1, 2, or 3.","from":{"values":[{"value":"1","label":"1"},{"value":"2","label":"2"},{"value":"3","label":"3"}]}},{"do":"if","condition":{"any":[{"all":[{"chosen":"mine","value":"1"},{"chosen":"theirs","value":"1"}]},{"all":[{"chosen":"mine","value":"2"},{"chosen":"theirs","value":"2"}]},{"all":[{"chosen":"mine","value":"3"},{"chosen":"theirs","value":"3"}]}]},"then":[{"op":"sacrifice","objects":{"source":true}},{"op":"returnLinkedExileToHand","source":"source","all":true}],"else":[{"op":"exileFromLibrary","player":"you","linkToSource":true,"faceDown":true}]}]}, (t) => { t.stack.kind = 'activatedAbility' }],
  ['exileTopCardForPermanentOrFish empty library', {"type":"effectProgram","program":[{"do":"if","condition":{"all":[{"playerExists":"you"},{"compare":{"librarySize":{"seat":2}},"is":"gte","to":1}]},"then":[{"op":"exileFromLibrary","player":{"seat":2},"bind":"exiled"},{"do":"if","condition":{"compare":{"boundCards":"exiled","where":{"anyTypes":["Artifact","Battle","Creature","Enchantment","Land","Planeswalker"]}},"is":"gte","to":1},"then":[{"do":"may","chooser":"you","prompt":"Put the exiled card onto the battlefield under your control?","yesLabel":"Put it onto the battlefield","noLabel":"Create a Fish instead","then":[{"op":"mark","mark":"exiledCardOntoBattlefieldUnderYourControl","cardFrom":"exiled"}],"else":[{"op":"createTokens","amount":1,"token":{"name":"Fish","typeLine":"Token Creature — Fish","power":1,"toughness":1,"colors":["U"],"keywords":[]}}]}],"else":[{"op":"createTokens","amount":1,"token":{"name":"Fish","typeLine":"Token Creature — Fish","power":1,"toughness":1,"colors":["U"],"keywords":[]}}]}]}]}, (t) => { t.stack.kind = 'triggeredAbility'; t.seats[1].mainDeck = [] }],
  ['edenSacrificeThenReturnPermanent kept', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"source":true},"match":{}},"then":[{"do":"may","chooser":"you","prompt":"Sacrifice this land?","yesLabel":"Sacrifice it","noLabel":"Keep it","then":[{"do":"delayedTrigger","when":{"events":["permanent-sacrificed"],"card":"source"},"label":"Return another target permanent card from your graveyard to your hand.","targetKind":"graveyardCard","targets":[{"cardId":"targetCard","zone":"graveyard","requireLandGraveyardFilter":"permanent","excludeSourceCard":true}],"program":[{"op":"moveGraveyardCard","card":{"slot":"targetCardId"},"to":"hand"}]},{"op":"sacrifice","objects":{"source":true}}]}]}]}, (t) => { t.stack.kind = 'activatedAbility' }, 'no'],
  ['sculptingSteelCopyChoice declined', {"type":"effectProgram","entersAsCopyChoice":true,"program":[{"do":"chooseObjects","chooser":"you","from":{"types":["Artifact"]},"min":0,"max":1,"bind":"copied","prompt":"You may have it enter as a copy of an artifact."},{"do":"if","condition":{"bound":"copied"},"then":[{"op":"mark","mark":"resolvingSpellEntersAsCopy","cardFrom":"copied"}]}]}, (t) => { t.stack.kind = 'spell' }, 'decline'],
  ['tabernacleUpkeepChoice not a creature', {"type":"effectProgram","program":[{"do":"if","condition":{"objects":{"card":"missing"},"match":{"types":["Creature"]}},"then":[{"do":"payCost","payer":"you","mana":{"generic":1},"prompt":"Pay {1} or destroy Bear.","payLabel":"Pay {1}","declineLabel":"Destroy this creature","then":[],"else":[{"op":"destroy","objects":{"card":"missing"},"creaturesOnly":true}]}]}]}],
  ['life sequence', [{"amount":1,"type":"effectProgram","clause":"loseLifeEachOpponent","program":[{"op":"loseLife","players":"opponents","amount":1,"error":"An opponent cannot lose that much life."}]},{"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The artifact controller can no longer gain life."},{"op":"gainLife","players":"you","amount":{"watcher":"lifeLostThisTurn"},"limit":999}]},{"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The land ability controller can no longer gain life."},{"op":"gainLife","players":"you","amount":{"times":[{"count":{"controller":"you","types":["Creature"]}},1]},"limit":10000}]}]],
]

// A small seeded generator, so shuffles are identical in both engines.
function seededRandom(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6D2B79F5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

export function runScenario(engine, scenario) {
  const original = Math.random
  Math.random = seededRandom(12345)
  try {
    return runScenarioUnseeded(engine, scenario)
  } finally {
    Math.random = original
  }
}

function runScenarioUnseeded(engine, [name, instructions, setup, answer]) {
  const { seats, turnState } = createTable()
  const selectedInstructions = instructions
  const stackObject = {
    id: 'stack-1',
    kind: 'triggeredAbility',
    controllerSeatId: 1,
    sourceCardId: 'source',
    label: name,
    targets: [],
    instructions: structuredClone(Array.isArray(selectedInstructions)
      ? selectedInstructions : [selectedInstructions]),
    cardSnapshot: card('source', 'Test Source', 'Artifact', { chargeCounters: 2 }),
  }
  // `below` lists stack objects under the resolving one.
  const below = []
  setup?.({ seats, turnState, stack: stackObject, below })
  turnState.stack = [...below, stackObject]
  const initial = structuredClone({ seats, turnState: { ...turnState, stack: [] } })
  const results = []
  const events = []
  let result = engine.resolveTopOfStack(seats, turnState)
  results.push({ ok: result.ok, error: result.error ?? null })
  events.push(...(result.events ?? []))
  if (answer?.cardIds?.length > 0
    && turnState.pendingKeywordChoice?.decision?.type === 'castOffer') {
    const pending = turnState.pendingKeywordChoice
    const cardId = answer.cardIds[0]
    const option = pending.decision.options.find((entry) => entry.id === cardId)
    result = option ? engine.castSpell(seats, turnState, pending.chooserSeatId, cardId,
      option.spellCard?.rulesSpell ?? { instructions: [] }, {}, [], { sourceZone: 'effect' })
      : { ok: false, error: 'The differential answer was not offered.' }
    results.push({ cast: result.ok, error: result.error ?? null })
    events.push(...(result.events ?? []))
    if (result.ok && turnState.stack.length > 0 && !turnState.pendingKeywordChoice) {
      result = engine.resolveTopOfStack(seats, turnState)
      results.push({ ok: result.ok, error: result.error ?? null })
      events.push(...(result.events ?? []))
    }
  } else if (answer?.cardIds?.length > 0 && turnState.pendingExileSpellCast) {
    const pending = turnState.pendingExileSpellCast
    const cardId = answer.cardIds[0]
    const card = seats.flatMap((seat) => seat.graveyardCards ?? []).find((entry) => entry.id === cardId)
    result = card ? engine.castSpell(seats, turnState, pending.controllerSeatId, cardId,
      getCardSpellDefinition(card) ?? { instructions: [] }, {}, [], { sourceZone: pending.sourceZone })
      : { ok: false, error: 'The differential card is no longer in the graveyard.' }
    delete turnState.pendingExileSpellCast
    results.push({ cast: result.ok, error: result.error ?? null })
    events.push(...(result.events ?? []))
    if (result.ok && turnState.stack.length > 0 && !turnState.pendingKeywordChoice) {
      result = engine.resolveTopOfStack(seats, turnState)
      results.push({ ok: result.ok, error: result.error ?? null })
      events.push(...(result.events ?? []))
    }
  } else if (answer && turnState.pendingKeywordChoice) {
    const kind = turnState.pendingKeywordChoice.kind
    const legacyAnswers = {
      'optional-life-gain': ['accept', 'decline'],
      'optional-draw-cards': ['draw', 'decline'],
      'optional-counter-placement': ['place', 'decline'],
      'moonring-mirror-upkeep': ['do', 'decline'],
      'requiem-monolith-damage-choice': ['damage', 'decline'],
      'land-animation': ['animate', 'decline'],
      'eternity-vessel-life': ['set-life', 'decline'],
      'optional-draw-discard': ['draw', 'decline'],
      'sacrifice-source-draw': ['sacrifice', 'decline'],
      'optional-life-payment-then-draw': ['accept', 'decline'],
      'optional-scry': ['accept', 'decline'],
      'optional-mana-addition': ['accept', 'decline'],
      'angel-tomb-animation': ['animate', 'decline'],
      'falcon-sacrifice-source': ['sacrifice', 'decline'],
      'optional-control-change': ['gain', 'decline'],
      'fantasticar-animation': ['use', 'decline'],
      'fantasticar-sacrifice': ['use', 'decline'],
      'tabernacle-upkeep': ['pay', 'destroy'],
      unleash: ['accept', 'decline'],
      echo: ['pay', 'sacrifice'],
      graft: ['move', 'decline'],
      modular: ['put', 'decline'],
      'cumulative-upkeep': ['pay', 'sacrifice'],
      'fertile-thicket': ['inspect', 'decline'],
      'optional-counter-removal-and-gain-life': ['accept', 'decline'],
      'dancing-sword-transform': ['accept', 'decline'],
      'safe-haven': ['sacrifice', 'decline'],
      'opponent-pay-life-or-return-sacrificed-permanent': ['pay', 'decline'],
    }[kind]
    // A card answer is { cardIds: [...] }; legacy card choices took one id or 'decline'.
    const choice = typeof answer === 'object' && Number.isSafeInteger(answer.seatId)
      ? { seatId: answer.seatId }
      : typeof answer === 'object' && ['annihilator', 'land-save-creatures', 'untap-up-to-two-lands', 'jester-cap-search', 'lodestone-bauble', 'jester-mask-search', 'put-hand-cards-on-library-top', 'credit-voucher-exchange', 'bag-devouring-return', 'mirror-of-fate-exile-cards'].includes(kind)
      ? { cardIds: answer.cardIds }
      : typeof answer === 'object' && ['sands-of-time', 'tangle-wire-taps'].includes(kind)
      ? { selectedCardIds: answer.cardIds }
      : typeof answer === 'object'
      ? kind === 'effect-decision' ? { values: answer.cardIds } : { value: answer.cardIds[0] ?? 'decline' }
      : turnState.pendingKeywordChoice.decision?.type === 'payCost' && ['yes', 'no'].includes(answer)
      ? { value: answer === 'yes' ? 'pay' : 'decline' }
      // A pay-or-sacrifice option choice (life costs).
      : turnState.pendingKeywordChoice.decision?.options?.some((option) => option.value === 'sacrifice')
        && ['yes', 'no'].includes(answer)
      ? { value: answer === 'yes' ? 'pay' : 'sacrifice' }
      // Smelting Vat's legacy selection finished with 'done'.
      : kind === 'smelting-vat-artifacts' && answer === 'none' ? { value: 'done' }
      : { value: legacyAnswers ? legacyAnswers[answer === 'yes' ? 0 : 1] : answer }
    result = engine.resolvePendingKeywordChoice(seats, turnState, turnState.pendingKeywordChoice.chooserSeatId,
      choice)
    results.push({ choice: result.ok, error: result.error ?? null })
    events.push(...(result.events ?? []))
    if (turnState.stack.length > 0 && !turnState.pendingKeywordChoice) {
      result = engine.resolveTopOfStack(seats, turnState)
      results.push({ ok: result.ok, error: result.error ?? null })
      events.push(...(result.events ?? []))
    }
  }
  const { pendingKeywordChoice, ...restTurnState } = turnState
  return {
    results: results.filter((entry) => entry.error || entry.ok === false),
    pendingChoice: pendingKeywordChoice ? true : null,
    seats,
    turnState: restTurnState,
    events: events.filter((event) => event.type !== 'stack-object-resolved'),
    initial,
  }
}

// Random identifiers (token ids) are replaced by their order of appearance.
export function normalizeIds(value) {
  const ids = new Map()
  return JSON.parse(JSON.stringify(value).replace(
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
    (id) => {
      if (!ids.has(id)) ids.set(id, `uuid-${ids.size + 1}`)
      return ids.get(id)
    },
  ))
}

// Card-specific turnState fields the engine no longer writes (they became
// delayed triggers or watchers): the baseline may still create them.
const RETIRED_TURN_STATE_FIELDS = new Set(['runeswordLeaveTriggers', 'removalDelayedDestroyTriggers'])
// Turn watchers added after the baseline (W1: the life each player gained
// this turn): the baseline never writes them. The snapshot still records them.
const ENTRY_ORIGIN_EVENT_FIELDS = new Set(['enteredFromZone', 'enteredFromSeatId', 'castOriginZone', 'castOriginSeatId'])
const LOOK_BACK_EVENT_FIELDS = new Set(['leftBattlefield', 'oracleText', 'cardSnapshot', 'seatId', 'name',
  'typeLine', 'keywords',
  // LB2: the Auras and Equipment it had, and where a state-based Aura went.
  'attachedAuraCardIds', 'attachedEquipmentCardIds', 'destination'])
const NEW_TURN_STATE_FIELDS = new Set(['lifeGainedBySeatThisTurn',
  // LL1: the life each player lost this turn.
  'lifeLostBySeatThisTurn',
  // QN5: last known information of permanents that left the battlefield.
  'lastKnownInformation',
  // TW1: this turn's entries, deaths, sacrifices, draws, discards and counters (engine/turn-history.mjs).
  'turnHistory',
  // Graveyard arrival watchers added after the baseline.
  'graveyardAnyTrackingTurnNumber',
  'cardsPutIntoGraveyardThisTurn',
  // A4F: players dealt noncombat damage this turn (rules-state.mjs).
  'noncombatDamagedSeatsThisTurn',
  // A6I: dice rolled per seat this turn (rules-stack.mjs / combat-rules.mjs).
  'diceRolledThisTurnBySeatId',
  // F3: per-source damage dealt this turn (rules-state.mjs).
  'sourceDamageTrackingTurnNumber',
  'damageDealtBySourceThisTurn',
  'damageDealtBySourceToSeatThisTurn'])

// The cap only bounds output. It is high because intentional (masked)
// differences count toward it: a low cap let masked paths hide unexpected ones.
export function differences(left, right, path = '$', found = []) {
  if (found.length >= 1000 || JSON.stringify(left) === JSON.stringify(right)) return found
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object'
    || Array.isArray(left) !== Array.isArray(right)) {
    found.push({ path, baseline: JSON.stringify(left), candidate: JSON.stringify(right) })
    return found
  }
  const keys = new Set([...Object.keys(left), ...Object.keys(right)])
  for (const key of keys) {
    if (path === '$.turnState' && RETIRED_TURN_STATE_FIELDS.has(key) && right[key] === undefined) continue
    if (path === '$.turnState' && NEW_TURN_STATE_FIELDS.has(key) && left[key] === undefined) continue
    // Fix (D3): noncombat damage that was dealt is reported as 'damage-dealt'.
    // The baseline left the replacement event's 'damage' type on it, so "is
    // dealt damage" and "deals damage" triggers missed noncombat damage.
    if (key === 'type' && /^\$\.events\[\d+\]$/.test(path) && left.type === 'damage' && right.type === 'damage-dealt') continue
    // DT1: a permanent dealt damage records the turn (filter dealtDamageThisTurn).
    if (key === 'damagedTurnNumber' && left[key] === undefined && Number.isSafeInteger(right[key])) continue
    // A6F: a permanent dealt noncombat damage records the turn, and a source records whether it has dealt damage yet.
    if (key === 'noncombatDamagedTurnNumber' && left[key] === undefined && Number.isSafeInteger(right[key])) continue
    if (key === 'hasDealtDamage' && left[key] === undefined && right[key] === true) continue
    // RV38: grantLinkedExilePlayPermission scopes maxCasts per trigger/activation via castGroup.
    if (key === 'castGroup' && left[key] === undefined && typeof right[key] === 'string') continue
    // RV44S (400.7, 406.3): an exiled card notes which object exiled it and who may look at it face down.
    if (['exiledWithLink', 'exileViewerSeatId'].includes(key) && left[key] === undefined && right[key] !== undefined) continue
    // GT3: a lethal-damage death says where the card went, so this watcher
    // now records it too (it missed those): entries may be added, never dropped.
    if (path === '$.turnState' && key === 'cardsPutIntoGraveyardFromBattlefieldThisTurn' && Array.isArray(right[key])
      && (left[key] ?? []).every((id) => right[key].includes(id))) continue
    // GT2: a card counts how often it left the battlefield (granted triggers belong to one object).
    if (key === 'battlefieldExits' && left[key] === undefined && Number.isSafeInteger(right[key])) continue
    // Pre-round-37 (CR 613.7d): permanents record monotonic entry timestamps from nextEffectTimestamp.
    if (key === 'battlefieldTimestamp' && left[key] === undefined && Number.isSafeInteger(right[key])) continue
    if (path === '$.turnState' && key === 'nextEffectTimestamp' && Number.isSafeInteger(right[key])) continue
    if (key === 'timestamp' && (left[key] === undefined || Number.isSafeInteger(left[key])) && Number.isSafeInteger(right[key])) continue
    // LB1: leave-the-battlefield events carry look-back fields (the card as it
    // last existed, its Oracle text and controller), added where the baseline had none.
    if (LOOK_BACK_EVENT_FIELDS.has(key) && left[key] === undefined && right[key] !== undefined
      && /\.events\[\d+\]$|\.pendingResolutionEvents\[\d+\]$/.test(path)) continue
    // R1B: entering events say where the permanent came from (and a spell's
    // cast origin, R1A), added where the baseline had none.
    if (ENTRY_ORIGIN_EVENT_FIELDS.has(key) && left[key] === undefined && right[key] !== undefined
      && /\.events\[\d+\]$|\.pendingResolutionEvents\[\d+\]$/.test(path)) continue
    differences(left[key], right[key], Array.isArray(left) ? `${path}[${key}]` : `${path}.${key}`, found)
  }
  return found
}

// Every leaf that differs between two JSON values, as { path: value }.
// Removed leaves are recorded as { $removed: true }.
function collectChanges(before, after, path, changes) {
  if (JSON.stringify(before) === JSON.stringify(after)) return
  if (!after || !before || typeof after !== 'object' || typeof before !== 'object'
    || Array.isArray(after) !== Array.isArray(before)) {
    changes[path] = after === undefined ? { $removed: true } : after
    return
  }
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    collectChanges(before[key], after[key], Array.isArray(after) ? `${path}[${key}]` : `${path}.${key}`, changes)
  }
}

// A compact, deterministic record of what a scenario did: errors, whether a
// choice is still pending, the events, and the state changes relative to
// the scenario's starting table.
export function snapshotScenario(engine, scenario) {
  const result = normalizeIds(runScenario(engine, scenario))
  const changes = {}
  collectChanges(result.initial.seats, result.seats, '$.seats', changes)
  collectChanges(result.initial.turnState, result.turnState, '$.turnState', changes)
  return { results: result.results, pendingChoice: result.pendingChoice, events: result.events, changes }
}
