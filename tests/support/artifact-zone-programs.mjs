// Effect programs of artifacts whose behavior was an `artifactZoneAction`
// sub-action (phase 4, Workstream D), for tests that run them directly; `artifactZoneProgram` returns a fresh effectProgram
// instruction. A program that reads a target names it with a slot, and
// FIELDS holds the instruction's placeholder for that slot (trigger queuing
// and casting fill it; a caller can pass the value directly).

const FIELDS = {
  jestersImprint: { targets: [{ seatId: 'targetSeat', requirePlayer: true }], targetSeatId: 'targetSeat' },
}

const PROGRAMS = {
  // Jester's Scepter: exile the top five cards of target player's library face
  // down and record their names on the Scepter.
  jestersImprint: [{ op: 'exileTopAndRecordNames', player: { seat: { slot: 'targetSeatId' } }, amount: 5,
    recordNamesOnSource: 'jestersScepterImprintedNames' }],
  // Memory Vessel: each player exiles the top seven cards of their library and
  // may play them until your next turn; they can't play cards from their hand
  // until then.
  memoryVessel: [{ do: 'forEach', players: { set: 'all', seatedOnly: true }, bind: 'vesselPlayer', body: [
    { op: 'exileFromLibrary', player: { binding: 'vesselPlayer' }, amount: 7,
      linkToSource: true, reason: 'artifact-zone-action' },
    { op: 'grantLinkedExilePlayPermission', source: 'source', all: true,
      player: { binding: 'vesselPlayer' }, holder: { binding: 'vesselPlayer' },
      duration: 'beginningOfNextTurn', expiresAtTurnSeat: 'you',
      recordCardPermission: { field: 'memoryVesselPermission', controller: 'owner',
        duration: 'untilNextTurn', currentTurn: true } },
    { op: 'restrictCastingFromHandUntilSeatTurn', player: { binding: 'vesselPlayer' },
      expiresAtSeat: 'you', source: 'source' },
  ] }],
  theStasisCoffin: [{ op: 'protectPlayerFromEverything', player: 'you' }],
  timesifter: [{ op: 'resolveTimesifter' }],
  riverSongsDiaryCast: [
    {
      op: 'grantLinkedExilePlayPermission',
      source: 'source',
      random: true,
      free: true,
      duration: 'endOfCurrentTurn',
    },
  ],
  knowledgePoolImprint: [
    {
      do: 'forEach',
      players: { set: 'all', seatedOnly: true },
      bind: 'poolPlayer',
      body: [
        {
          op: 'exileFromLibrary',
          player: { binding: 'poolPlayer' },
          amount: 3,
          linkToSource: true,
          reason: 'artifact-zone-action',
        },
      ],
    },
  ],
  wondrousCrucible: [
    { op: 'mill', players: 'you', amount: 2 },
    { op: 'copyRandomNonlandFromGraveyard', player: 'you' },
  ],
  lightningCoilsTokens: [
    {
      op: 'spendSourceCountersForTokens',
      counterType: 'charge',
      minimum: 5,
      spec: {
        tokenName: 'Elemental',
        tokenDefinition: {
          typeLine: 'Token Creature — Elemental',
          power: 3,
          toughness: 1,
          colors: ['R'],
          keywords: ['Haste'],
          delayedExileAtNextEndStep: true,
        },
      },
    },
  ],
  wandOfWonder: [
    { op: 'rollDie', sides: 20, bind: 'wandOfWonderRoll' },
    {
      do: 'forEach',
      players: 'opponents',
      bind: 'wandOfWonderOpponent',
      body: [
        {
          op: 'exileTopUntil',
          library: { binding: 'wandOfWonderOpponent' },
          until: 'instantOrSorcery',
          bind: 'wandOfWonderExiled',
          append: true,
          shuffleAfter: true,
        },
      ],
    },
    {
      do: 'if',
      condition: { compare: { boundNumber: 'wandOfWonderRoll' }, is: 'eq', to: 20 },
      then: [
        {
          do: 'offerCast',
          chooser: 'you',
          bind: 'wandOfWonderCasts',
          prompt: 'You may cast one or more of the exiled instant or sorcery cards without paying their mana costs.',
          cardsFrom: 'wandOfWonderExiled',
          cast: { free: true },
          repeat: true,
          maxCount: 3,
        },
      ],
      else: [
        {
          do: 'if',
          condition: { compare: { boundNumber: 'wandOfWonderRoll' }, is: 'gte', to: 10 },
          then: [
            {
              do: 'offerCast',
              chooser: 'you',
              bind: 'wandOfWonderCasts',
              prompt: 'You may cast one or more of the exiled instant or sorcery cards without paying their mana costs.',
              cardsFrom: 'wandOfWonderExiled',
              cast: { free: true },
              repeat: true,
              maxCount: 2,
            },
          ],
          else: [
            {
              do: 'offerCast',
              chooser: 'you',
              bind: 'wandOfWonderCasts',
              prompt: 'You may cast one or more of the exiled instant or sorcery cards without paying their mana costs.',
              cardsFrom: 'wandOfWonderExiled',
              cast: { free: true },
              repeat: true,
              maxCount: 1,
            },
          ],
        },
      ],
    },
  ],
}

export function hasArtifactZoneProgram(action) {
  return Object.hasOwn(PROGRAMS, action)
}

// `slots`: values for the program's target slots, for callers that run the
// instruction directly (undefined values keep the placeholder).
export function artifactZoneProgram(action, slots = {}) {
  if (!hasArtifactZoneProgram(action)) throw new Error(`No artifact zone program for ${action}.`)
  const filled = Object.fromEntries(Object.entries(slots).filter(([, value]) => value !== undefined))
  return { type: 'effectProgram', ...FIELDS[action], ...filled, program: structuredClone(PROGRAMS[action]) }
}
