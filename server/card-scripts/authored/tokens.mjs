// Authored definitions of tokens: tokens whose card definitions give them text
// of their own that the frozen token definitions don't cover. Each is matched
// by name and Oracle text (generated/merge.mjs adds them to the stored tokens).

const SACRIFICE_DRAW = [{ type: 'effectProgram', label: 'Draw cards.',
  program: [{ op: 'draw', players: 'you', amount: 1 }] }]

const loyaltyAbility = (loyaltyCost, instructions) => ({ kind: 'ruleSequence', sacrificeSource: false, manaCost: {},
  loyaltyCost, sorcerySpeed: true, instructions })

export const AUTHORED_TOKEN_DEFINITIONS = [
  { name: 'Blood', oracleText: '{1}, {T}, Discard a card, Sacrifice this artifact: Draw a card.',
    activatedAbilities: [{ kind: 'ruleSequence', manaCost: { generic: 1 }, tapCost: true, discardCostCount: 1,
      sacrificeSource: true, instructions: SACRIFICE_DRAW }] },
  { name: 'Clue', oracleText: '{2}, Sacrifice this artifact: Draw a card.',
    activatedAbilities: [{ kind: 'ruleSequence', manaCost: { generic: 2 }, tapCost: false, sacrificeSource: true,
      instructions: SACRIFICE_DRAW }] },
  { name: 'Food', oracleText: '{2}, {T}, Sacrifice this artifact: You gain 3 life.',
    activatedAbilities: [{ kind: 'ruleSequence', manaCost: { generic: 2 }, tapCost: true, sacrificeSource: true,
      instructions: [{ type: 'effectProgram', label: 'Gain life.', program: [
        { do: 'require', condition: { playerExists: 'you' }, error: 'The target player cannot gain life right now.' },
        { op: 'gainLife', players: 'you', amount: 3 },
      ] }] }] },
  { name: 'Replicated Ring', oracleText: '{T}: Add one mana of any color.',
    activatedAbilities: [{ kind: 'ruleSequence', manaCost: { generic: 0 }, tapCost: true, sacrificeSource: false,
      manaAbility: true, manaChoice: 'color', instructions: [{ type: 'effectProgram',
        mana: { seatId: 'controller', color: 'white', amount: 1 }, program: [{ op: 'addMana', fromMana: true }] }] }] },
  { name: 'Jace', oracleText: '−1: Surveil 1.\n−3: Draw a card.',
    activatedAbilities: [
      loyaltyAbility(-1, [{ type: 'effectProgram', seatId: 'controller', count: 1,
        program: [{ op: 'inspectLibrary', player: 'you', mode: 'surveil', count: 1 }] }]),
      loyaltyAbility(-3, SACRIFICE_DRAW),
    ] },
  { name: 'Human Knight',
    oracleText: 'This token gets +2/+2 as long as an artifact entered the battlefield under your control this turn.',
    rule: { continuousEffects: [{ targetSelector: 'sourcePermanent', layer: 'powerToughnessModify',
      when: { fact: 'artifactEnteredThisTurn' },
      operation: { type: 'modifyPowerToughness', power: 2, toughness: 2 } }] } },
  // TX1: the Lander token (rule 111.10, the predefined tokens), as Wayfarer's Bauble's ability.
  { name: 'Lander',
    oracleText: '{2}, {T}, Sacrifice this token: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.',
    activatedAbilities: [{ kind: 'ruleSequence', label: 'Search for basic land',
      manaCost: { generic: 2 }, tapCost: true, sacrificeSource: true,
      instructions: [{ seatId: 'controller', searchKind: 'basic-land', searchValue: 'Basic',
        searchLabel: 'basic land', keyword: 'land ability', destination: 'battlefieldTapped',
        sourceCardId: 'sourceCard', type: 'effectProgram', clause: 'searchLibraryForCard',
        program: [{ op: 'searchLibrary', fromInstruction: true }] }] }] },
  // TX1: the Pest token of Strixhaven and later sets ("When this token dies, you gain 1 life.").
  { name: 'Pest', oracleText: 'When this token dies, you gain 1 life.',
    rule: { triggeredAbilities: [{ eventType: 'creature-died', filterCardId: 'sourceCard', triggerFromGraveyard: true,
      instructions: [{ type: 'effectProgram', bindings: { triggeredCardController: 'eventCard' },
        label: 'When this token dies, you gain 1 life.',
        program: [{ op: 'gainLife', players: { binding: 'triggeredCardController' }, amount: 1 }] }] }] } },
  // LT2: the Devil token ("When this token dies, it deals 1 damage to any target."): the token, as it last
  // existed, deals the damage (Balduvian Berserker's dies trigger).
  { name: 'Devil', oracleText: 'When this token dies, it deals 1 damage to any target.',
    rule: { triggeredAbilities: [{ eventType: 'creature-died', filterCardId: 'sourceCard', triggerFromGraveyard: true,
      targetKind: 'anyDamageTarget', instructions: [{ type: 'effectProgram',
        label: 'When this token dies, it deals 1 damage to any target.',
        targets: [{ cardId: 'targetCard', seatId: 'targetSeat', requirePermanent: true, requireAnyDamageTarget: true }],
        targetCardId: 'targetCard', targetSeatId: 'targetSeat',
        program: [{ op: 'dealDamage', amount: 1, targetCardId: { slot: 'targetCardId' }, targetSeatId: { slot: 'targetSeatId' } }] }] }] } },
  // LT6: the Wizard token of Final Fantasy ("Whenever you cast a noncreature spell, this token deals 1 damage to
  // each opponent."), as Kessig Flamebreather's trigger.
  { name: 'Wizard', oracleText: 'Whenever you cast a noncreature spell, this token deals 1 damage to each opponent.',
    rule: { triggeredAbilities: [{ eventType: 'spell-cast', filterEventController: 'controller', filterEventNoncreatureSpell: true,
      instructions: [{ type: 'effectProgram', label: 'Whenever you cast a noncreature spell, this token deals 1 damage to each opponent.',
        program: [{ do: 'forEach', players: 'opponents', bind: 'damageRecipient',
          body: [{ op: 'dealDamage', amount: 1, targetSeatId: { binding: 'damageRecipient' } }] }] }] }] } },
  // TX1: the Mercenary token of Outlaws of Thunder Junction.
  { name: 'Mercenary',
    oracleText: '{T}: Target creature you control gets +1/+0 until end of turn. Activate only as a sorcery.',
    activatedAbilities: [{ kind: 'ruleSequence', sacrificeSource: false, tapCost: true, sorcerySpeed: true,
      instructions: [{ type: 'effectProgram', label: 'Target creature you control gets +1/+0 until end of turn.',
        targets: [{ cardId: 'targetCard', requireCreature: true, requireController: true }], targetCardId: 'targetCard',
        program: [{ op: 'modify', objects: { card: { slot: 'targetCardId' } }, power: 1, duration: 'untilEndOfTurn' }] }] }] },
  // Crewing uses the `crewPowerBonus` the token is created with.
  { name: 'Pilot', oracleText: 'This token saddles Mounts and crews Vehicles as though its power were 2 greater.',
    rule: { saddlePowerBonus: 2 } },
  // KT3: the Bird token of Final Fantasy ("Whenever a land you control enters, this token gets +1/+0 until end of
  // turn."), as Plated Geopede's landfall trigger.
  { name: 'Bird', oracleText: 'Whenever a land you control enters, this token gets +1/+0 until end of turn.',
    rule: { triggeredAbilities: [{ eventType: 'permanent-entered', filterSeatId: 'controller', filterTypeLineIncludes: 'Land',
      instructions: [{ type: 'effectProgram', label: 'Whenever a land you control enters, this token gets +1/+0 until end of turn.',
        program: [{ op: 'modify', objects: { source: true }, power: 1, duration: 'untilEndOfTurn' }] }] }] } },
  // KT3: the Heartwood token ("{T}: Add {R} or {G}."), a mana ability as Troll-Horn Cameo's.
  { name: 'Heartwood', oracleText: '{T}: Add {R} or {G}.',
    activatedAbilities: [{ kind: 'ruleSequence', manaCost: { generic: 0 }, tapCost: true, sacrificeSource: false,
      manaAbility: true, manaChoice: 'colors', manaChoiceColors: ['red', 'green'], instructions: [{ type: 'effectProgram',
        mana: { seatId: 'controller', color: 'red', amount: 1 }, program: [{ op: 'addMana', fromMana: true }] }] }] },
  // KT3: the Gold token ("Sacrifice this token: Add one mana of any color."), the Treasure's ability without {T}.
  { name: 'Gold', oracleText: 'Sacrifice this token: Add one mana of any color.',
    activatedAbilities: [{ kind: 'ruleSequence', manaCost: { generic: 0 }, tapCost: false, sacrificeSource: true,
      manaAbility: true, manaChoice: 'color', instructions: [{ type: 'effectProgram',
        mana: { seatId: 'controller', color: 'white', amount: 1 }, program: [{ op: 'addMana', fromMana: true }] }] }] },
  // W2D: tokens written in the face-abilities form (`abilities`, validated and compiled
  // by generated/merge.mjs). Each ability matches the native card definition for that text.
  ...W2D_TOKENS(),
]

// W2D tokens. The keywords a token has are on its token definition (convert/tokens.mjs);
// these are the rest of its text.
function W2D_TOKENS() {
  const ANY_TARGET = [{ cardId: 'targetCard', seatId: 'targetSeat', requirePermanent: true, requireAnyDamageTarget: true }]
  const triggered = (trigger, label, program, extra = {}) => ({ kind: 'triggered', trigger, ...extra,
    effect: [{ type: 'effectProgram', label, ...(extra.targets ? targetSlots(extra.targets) : {}), program }] })
  const targetSlots = (targets) => ({ targets, ...(targets[0].cardId ? { targetCardId: targets[0].cardId } : {}),
    ...(targets[0].seatId ? { targetSeatId: targets[0].seatId } : {}) })
  const damageTarget = (amount) => [{ op: 'dealDamage', amount, targetCardId: { slot: 'targetCardId' }, targetSeatId: { slot: 'targetSeatId' } }]
  const createToken = (amount, token) => [{ op: 'createTokens', amount, token }]
  const blockOnlyFlying = 'This token can block only creatures with flying.'
  // "This token can block only creatures with flying" (CB1, as Air Bladder's grant).
  const blockOnlyFlyingStatic = { kind: 'static', affected: 'self', cantBlockAttackers: { types: ['Creature'], lacksKeyword: 'Flying' } }
  const mustAttack = { kind: 'static', affected: 'self', mustAttack: true }
  return [
    // Desculpting Blast, Station Monitor (Drone); Ominous Roost (Bird); Into the Fae Court (Faerie); Cloudseeder (Cloud Sprite).
    ...['Drone', 'Bird', 'Faerie', 'Cloud Sprite'].map((name) => ({ name, oracleText: blockOnlyFlying, abilities: [blockOnlyFlyingStatic] })),
    // Alien Invasion's Alien and The Sentry's The Void ("attacks each combat if able", as Akoum Firebird).
    { name: 'Alien', oracleText: 'This token attacks each combat if able.', abilities: [mustAttack] },
    { name: 'The Void', oracleText: 'The Void attacks each combat if able.', abilities: [mustAttack] },
    // Pestbrood Sloth, Send in the Pest (as Moonrise Cleric's attack trigger).
    { name: 'Pest', oracleText: 'Whenever this token attacks, you gain 1 life.',
      abilities: [triggered('selfAttacks', 'Whenever this token attacks, you gain 1 life.', [{ op: 'gainLife', players: 'you', amount: 1 }])] },
    // Wolf's Quarry (as Mintstrosity's dies trigger).
    { name: 'Boar', oracleText: 'When this token dies, create a Food token.',
      abilities: [triggered('selfDies', 'When this token dies, create a Food token.', createToken(1, { name: 'Food',
        typeLine: 'Token Artifact — Food', colors: [], keywords: [], oracleText: '{2}, {T}, Sacrifice this token: You gain 3 life.' }))] },
    // Mole Man, Moloid Master; Return of the Mole Man.
    { name: 'Moloid', oracleText: 'Whenever this token attacks, you may mill a card.',
      abilities: [triggered('selfAttacks', 'Whenever this token attacks, you may mill a card.', [{ do: 'may', chooser: 'you',
        prompt: 'Moloid: mill a card?', yesLabel: 'Mill', noLabel: 'Decline', then: [{ op: 'mill', players: 'you', amount: 1 }] }])] },
    // Falcon, Winged Wonder (as Appendage Amalgam's attack trigger).
    { name: 'Redwing', oracleText: 'Whenever Redwing attacks, surveil 1.',
      abilities: [triggered('selfAttacks', 'Whenever Redwing attacks, surveil 1.', [{ op: 'inspectLibrary', player: 'you', mode: 'surveil', count: 1 }])] },
    // Ka-Zar of the Savage Land.
    { name: 'Zabu', oracleText: 'Landfall — Whenever a land you control enters, put a +1/+1 counter on Zabu.',
      abilities: [triggered('landfall', 'Landfall — Whenever a land you control enters, put a +1/+1 counter on Zabu.',
        [{ op: 'addCounters', objects: { source: true }, counterType: '+1/+1', amount: 1 }])] },
    // Sparkspitter (as Ball Lightning's end step trigger).
    { name: 'Spark Elemental', oracleText: 'At the beginning of the end step, sacrifice this token.',
      abilities: [triggered('eachEndStep', 'At the beginning of the end step, sacrifice this token.', [{ op: 'sacrifice', objects: { source: true } }])] },
    // Goldmeadow Lookout (as Akroan Mastiff).
    { name: 'Goldmeadow Harrier', oracleText: '{W}, {T}: Tap target creature.',
      abilities: [{ kind: 'activated', cost: { tap: true, manaCost: { generic: 0, white: 1 } }, targets: [{ cardId: 'targetCard', requireCreature: true }],
        effect: [{ type: 'effectProgram', label: 'Tap target creature.', ...targetSlots([{ cardId: 'targetCard', requireCreature: true }]),
          program: [{ op: 'tap', objects: { card: { slot: 'targetCardId' } } }] }] }] },
    // Drudge Spell (as Drudge Skeletons).
    { name: 'Skeleton', oracleText: '{B}: Regenerate this token.',
      abilities: [{ kind: 'activated', cost: { manaCost: { generic: 0, black: 1 } },
        effect: [{ type: 'effectProgram', label: 'Regenerate this token.', program: [{ op: 'regenerate', objects: { source: true } }] }] }] },
    // Skirk Ridge Exhumer (as Festering Goblin).
    { name: 'Festering Goblin', oracleText: 'When this token dies, target creature gets -1/-1 until end of turn.',
      abilities: [triggered('selfDies', 'When this token dies, target creature gets -1/-1 until end of turn.',
        [{ op: 'modify', objects: { card: { slot: 'targetCardId' } }, power: -1, toughness: -1, duration: 'untilEndOfTurn' }],
        { targets: [{ cardId: 'targetCard', requireCreature: true }] })] },
    // Triskelavus (as Goblin Bombardment's damage, with the token itself as the cost).
    { name: 'Triskelavite', oracleText: 'Sacrifice this token: This token deals 1 damage to any target.',
      abilities: [{ kind: 'activated', cost: { sacrificeSelf: true }, targets: ANY_TARGET,
        effect: [{ type: 'effectProgram', label: 'This token deals 1 damage to any target.', ...targetSlots(ANY_TARGET), program: damageTarget(1) }] }] },
    // Mitotic Slime.
    { name: 'Ooze', oracleText: 'When this token dies, create two 1/1 green Ooze creature tokens.',
      abilities: [triggered('selfDies', 'When this token dies, create two 1/1 green Ooze creature tokens.',
        createToken(2, { name: 'Ooze', typeLine: 'Creature — Ooze', power: 1, toughness: 1, colors: ['G'], keywords: [] }))] },
    // Reef Worm: the Fish makes a Whale, the Whale a Kraken.
    { name: 'Fish', oracleText: 'When this token dies, create a 6/6 blue Whale creature token with "When this token dies, create a 9/9 blue Kraken creature token."',
      abilities: [triggered('selfDies', 'When this token dies, create a 6/6 blue Whale creature token.', createToken(1, { name: 'Whale',
        typeLine: 'Creature — Whale', power: 6, toughness: 6, colors: ['U'], keywords: [],
        oracleText: 'When this token dies, create a 9/9 blue Kraken creature token.' }))] },
    { name: 'Whale', oracleText: 'When this token dies, create a 9/9 blue Kraken creature token.',
      abilities: [triggered('selfDies', 'When this token dies, create a 9/9 blue Kraken creature token.',
        createToken(1, { name: 'Kraken', typeLine: 'Creature — Kraken', power: 9, toughness: 9, colors: ['U'], keywords: [] }))] },
    // Nesting Dragon: the Dragon Egg makes a 2/2 Dragon with flying and firebreathing.
    { name: 'Dragon Egg', oracleText: 'When this token dies, create a 2/2 red Dragon creature token with flying and "{R}: This token gets +1/+0 until end of turn."',
      abilities: [triggered('selfDies', 'When this token dies, create a 2/2 red Dragon creature token with flying.', createToken(1, { name: 'Dragon',
        typeLine: 'Creature — Dragon', power: 2, toughness: 2, colors: ['R'], keywords: ['Flying'],
        oracleText: '{R}: This token gets +1/+0 until end of turn.' }))] },
    { name: 'Dragon', oracleText: '{R}: This token gets +1/+0 until end of turn.',
      abilities: [{ kind: 'activated', cost: { manaCost: { generic: 0, red: 1 } }, effect: [{ type: 'effectProgram',
        label: 'This token gets +1/+0 until end of turn.', program: [{ op: 'modify', objects: { source: true }, power: 1, duration: 'untilEndOfTurn' }] }] }] },
    // Relic Robber: the Goblin Construct can't block (a keyword) and pings its controller (as Fledgling Djinn).
    { name: 'Goblin Construct', oracleText: 'At the beginning of your upkeep, this token deals 1 damage to you.',
      abilities: [triggered('yourUpkeep', 'At the beginning of your upkeep, this token deals 1 damage to you.', [{ do: 'forEach', players: 'you',
        bind: 'damageRecipient', body: [{ op: 'dealDamage', amount: 1, targetSeatId: { binding: 'damageRecipient' } }] }])] },
    // Pink Horror's Blue Horror (as Guttersnipe's cast trigger, with any target).
    { name: 'Blue Horror', oracleText: 'Whenever you cast an instant or sorcery spell, this token deals 1 damage to any target.',
      abilities: [triggered('youCastInstantOrSorcery', 'Whenever you cast an instant or sorcery spell, this token deals 1 damage to any target.',
        damageTarget(1), { targets: ANY_TARGET })] },
    // Gwaihir's Bird (as Aerial Guide's, without "another").
    { name: 'Bird', oracleText: 'Whenever this token attacks, target attacking creature gains flying until end of turn.',
      abilities: [triggered('selfAttacks', 'Whenever this token attacks, target attacking creature gains flying until end of turn.',
        [{ op: 'modify', objects: { card: { slot: 'targetCardId' } }, addKeywords: ['Flying'], duration: 'untilEndOfTurn' }],
        { targets: [{ cardId: 'targetCard', requireCreature: true, requireAttacking: true }] })] },
    // Wildfire Awakener's Elemental.
    { name: 'Elemental', oracleText: 'Whenever this token becomes tapped, it deals 1 damage to target player.',
      abilities: [triggered('selfBecomesTapped', 'Whenever this token becomes tapped, it deals 1 damage to target player.',
        [{ op: 'dealDamage', amount: 1, targetSeatId: { slot: 'targetSeatId' } }], { targets: [{ seatId: 'targetSeat', requirePlayer: true }] })] },
    // Weapons Manufacturing's Munitions.
    { name: 'Munitions', permanentType: 'artifact', oracleText: 'When this token leaves the battlefield, it deals 2 damage to any target.',
      abilities: [triggered('selfLeavesBattlefield', 'When this token leaves the battlefield, it deals 2 damage to any target.',
        damageTarget(2), { targets: ANY_TARGET })] },
    ...W2E_TOKENS({ triggered, targetSlots }),
    ...K1_TOKENS({ triggered, targetSlots, ANY_TARGET }),
    ...P6_2F_TOKENS({ triggered, targetSlots }),
    ...P6_4C_TOKENS({ triggered, targetSlots }),
    ...P6_5C_TOKENS({ triggered, targetSlots }),
    ...MBC_TOKENS({ triggered }),
    ...TRK_TOKENS(),
  ]
}

// W2E tokens: one ability each, written as the card with the same text converts.
function W2E_TOKENS({ triggered, targetSlots }) {
  const NONCREATURE_SPELL = [{ stackObjectId: 'targetStackObjectId', zone: 'stack', requireNoncreatureSpell: true }]
  const ATTACKING_NONFLYER = [{ cardId: 'targetCard', requireCreature: true, requireAttacking: true, requireNonFlying: true }]
  const soundTheCalls = { graveyardCount: { players: 'all', where: { name: 'Sound the Call' } } }
  return [
    // Sound the Call's Wolf: +1/+1 for each card named Sound the Call in each graveyard (as Adelbert Steiner's count).
    { name: 'Wolf', oracleText: 'This token gets +1/+1 for each card named Sound the Call in each graveyard.',
      abilities: [{ kind: 'static', affected: 'self', power: soundTheCalls, toughness: soundTheCalls }] },
    // Kwia Vigorbloom's Lotus (as Black Lotus).
    { name: 'Lotus', permanentType: 'artifact', oracleText: '{T}, Sacrifice this token: Add three mana of any one color.',
      abilities: [{ kind: 'activated', cost: { tap: true, sacrificeSelf: true },
        mana: { colors: ['white', 'blue', 'black', 'red', 'green'], amount: 3 } }] },
    // Mage's Attendant's Wizard (Spell Pierce's "unless its controller pays", with {1}).
    { name: 'Wizard', oracleText: '{1}, Sacrifice this token: Counter target noncreature spell unless its controller pays {1}.',
      abilities: [{ kind: 'activated', cost: { manaCost: { generic: 1 }, sacrificeSelf: true }, targets: NONCREATURE_SPELL,
        effect: [{ type: 'effectProgram', label: 'Counter target noncreature spell unless its controller pays {1}.',
          targets: NONCREATURE_SPELL, targetStackObjectId: 'targetStackObject', program: [{ do: 'payCost',
            payer: { controllerOfStackObject: { slot: 'targetStackObjectId' } }, mana: { generic: 1 },
            prompt: 'Pay {1} to keep your spell from being countered?', payLabel: 'Pay {1}',
            declineLabel: "Don't pay", then: [], else: [{ op: 'counter', stackObject: { slot: 'targetStackObjectId' } }] }] }] }] },
    // White Tiger's The Tiger God (as Battlefront Krushok).
    { name: 'The Tiger God', oracleText: "The Tiger God can't be blocked by more than one creature.",
      abilities: [{ kind: 'static', affected: 'self', blockerRestrictions: { maxBlockers: 1 } }] },
    // Toby's Beast (as Bonded Horncrest).
    { name: 'Beast', oracleText: "This token can't attack or block alone.",
      abilities: [{ kind: 'static', affected: 'self', keywords: ["Can't attack alone", "Can't block alone"] }] },
    // Goblin Kaboomist's Land Mine (Marjhan's target, with the token as the cost).
    { name: 'Land Mine', permanentType: 'artifact',
      oracleText: '{R}, Sacrifice this token: This token deals 2 damage to target attacking creature without flying.',
      abilities: [{ kind: 'activated', cost: { manaCost: { generic: 0, red: 1 }, sacrificeSelf: true }, targets: ATTACKING_NONFLYER,
        effect: [{ type: 'effectProgram', label: 'This token deals 2 damage to target attacking creature without flying.',
          ...targetSlots(ATTACKING_NONFLYER), program: [{ op: 'dealDamage', amount: 2, targetCardId: { slot: 'targetCardId' } }] }] }] },
    // ED9: Vehicle tokens: crew N (702.122), read from the text facts as on a Vehicle card.
    { name: 'Vehicle', oracleText: 'Crew 1', textFacts: { crew: { amount: 1 } } },
    { name: 'Zeppelin', oracleText: 'Crew 3', textFacts: { crew: { amount: 3 } } },
    // LT8 (round 29, lead): Pia Nalaar's Nalaar Aetherjet (crew 2; flying is on the token's description).
    { name: 'Nalaar Aetherjet', oracleText: 'Crew 2', textFacts: { crew: { amount: 2 } } },
    // LT8: Goblin Spymaster's Goblin (as Goblin Rabblemaster's "attack each combat if able", for all your creatures).
    { name: 'Goblin', oracleText: 'Creatures you control attack each combat if able.',
      abilities: [{ kind: 'static', affected: { types: ['Creature'], controller: 'you' }, mustAttack: true }] },
    // LT8: Ginger, Queen of Sweets' Gingerbrute (as the card Gingerbrute; haste is on the token's description).
    { name: 'Gingerbrute', permanentType: 'artifact',
      oracleText: "{1}: This token can't be blocked this turn except by creatures with haste.\n{2}, {T}, Sacrifice this token: You gain 3 life.",
      abilities: [
        { kind: 'activated', cost: { manaCost: { generic: 1 } }, effect: [{ type: 'effectProgram',
          label: "This token can't be blocked this turn except by creatures with haste.", program: [{ op: 'modify', objects: { source: true },
            blockerRestrictions: { blockerFilter: { types: ['Creature'], lacksKeyword: 'Haste' } }, duration: 'untilEndOfTurn' }] }] },
        { kind: 'activated', cost: { tap: true, sacrificeSelf: true, manaCost: { generic: 2 } }, effect: [{ type: 'effectProgram',
          label: 'You gain 3 life.', program: [{ op: 'gainLife', players: 'you', amount: 3 }] }] }] },
    // LT8: Consuming Blob's Ooze (as Consuming Blob).
    (() => {
      const types = { aggregate: { op: 'distinct', of: 'cardTypes', zones: ['graveyard'], players: 'you' } }
      return { name: 'Ooze',
        oracleText: "This token's power is equal to the number of card types among cards in your graveyard and its toughness is equal to that number plus 1.",
        abilities: [{ kind: 'static', affected: 'self', cdaPower: types, cdaToughness: { sum: [1, types] } }] }
    })(),
    // ED9: Equipment tokens (as Bat'leth's equip and bonus; Icingdeath's attack trigger as Fiend Binder's target).
    { name: 'Axe', permanentType: 'artifact', oracleText: 'Equipped creature gets +1/+0.\nEquip {2}',
      abilities: [{ kind: 'static', affected: 'attached', power: 1 }, { kind: 'equip', cost: { manaCost: { generic: 2 } } }] },
    { name: 'Sturdy Shield', permanentType: 'artifact', oracleText: 'Equipped creature gets +1/+2.\nEquip {2}',
      abilities: [{ kind: 'static', affected: 'attached', power: 1, toughness: 2 }, { kind: 'equip', cost: { manaCost: { generic: 2 } } }] },
    { name: 'Icingdeath, Frost Tongue', permanentType: 'artifact',
      oracleText: 'Equipped creature gets +2/+0.\nWhenever equipped creature attacks, tap target creature defending player controls.\nEquip {2}',
      abilities: [{ kind: 'static', affected: 'attached', power: 2 },
        { kind: 'triggered', trigger: 'attachedCreatureAttacks',
          targets: [{ cardId: 'targetCard', requireCreature: true, requireControllerSeatId: 'defendingSeatId' }],
          effect: [{ type: 'effectProgram', label: 'Whenever equipped creature attacks, tap target creature defending player controls.',
            targets: [{ cardId: 'targetCard', requireCreature: true, requireControllerSeatId: 'defendingSeatId' }],
            targetCardId: 'targetCard', defendingSeatId: 'eventDefenderSeat',
            program: [{ op: 'tap', objects: { card: { slot: 'targetCardId' } } }] }] },
        { kind: 'equip', cost: { manaCost: { generic: 2 } } }] },
    // ED8: the Role tokens (303.7), Auras whose text is their Role's (convert/roles.mjs).
    ...ROLE_TOKENS(),
    // ED7: characteristic-defining power and toughness (layer 7a), on 0/0 tokens.
    ...[
      ['Elemental', 'the number of creatures you control.', { count: { types: ['Creature'], controller: 'you' } }],
      ['Spirit Cleric', 'the number of Spirits you control.', { count: { subtype: 'Spirit', controller: 'you' } }],
      ['Avatar', 'your life total.', { lifeTotal: 'you' }],
      ['Elephant', "the number of creature cards in its controller's graveyard.",
        { graveyardCount: { players: 'you', where: { types: ['Creature'] } } }],
    ].map(([name, measure, quantity]) => ({ name, oracleText: `This token's power and toughness are each equal to ${measure}`,
      abilities: [{ kind: 'static', affected: 'self', cdaPower: quantity, cdaToughness: quantity }] })),
    // Vrondiss's Dragon Spirit (Horned Cheetah's "deals damage" trigger).
    { name: 'Dragon Spirit', oracleText: 'When this token deals damage, sacrifice it.',
      abilities: [{ kind: 'triggered', trigger: 'damageDealt', damage: { oncePerBatch: true, conditions: { sourceIsSelf: true } },
        effect: [{ type: 'effectProgram', label: 'When this token deals damage, sacrifice it.', program: [{ op: 'sacrifice', objects: { source: true } }] }] }] },
  ]
}

// ED8: the Roles. "Enchanted creature has ..." triggers are granted to the
// creature (`grantedToAttached`, controlled by its controller); the Wicked Role's
// own trigger is the Aura's.
function ROLE_TOKENS() {
  const plusOne = { kind: 'static', affected: 'attached', power: 1, toughness: 1 }
  const role = (name, oracleText, abilities) => ({ name: `${name} Role`, permanentType: 'enchantment', oracleText, abilities })
  const enchanted = (rest) => `Enchant creature\n${rest}`
  return [
    role('Cursed', enchanted('Enchanted creature has base power and toughness 1/1.'),
      [{ kind: 'static', affected: 'attached', basePower: 1, baseToughness: 1 }]),
    role('Monster', enchanted('Enchanted creature gets +1/+1 and has trample.'),
      [{ ...plusOne, keywords: ['Trample'] }]),
    role('Royal', enchanted('Enchanted creature gets +1/+1 and has ward {1}. (Whenever this creature becomes the target of a spell or ability an opponent controls, counter it unless that player pays {1}.)'),
      [plusOne, { kind: 'static', affected: 'attached', ward: 1 }]),
    role('Sorcerer', enchanted('Enchanted creature gets +1/+1 and has "Whenever this creature attacks, scry 1."'),
      [plusOne, { kind: 'triggered', trigger: 'attachedCreatureAttacks', grantedToAttached: true,
        effect: [{ type: 'effectProgram', label: 'Whenever this creature attacks, scry 1.',
          program: [{ op: 'inspectLibrary', player: 'you', mode: 'scry', count: 1 }] }] }]),
    role('Virtuous', enchanted('Enchanted creature gets +1/+1 for each enchantment you control.'),
      [{ kind: 'static', affected: 'attached', power: { count: { types: ['Enchantment'], controller: 'you' } },
        toughness: { count: { types: ['Enchantment'], controller: 'you' } } }]),
    role('Wicked', enchanted('Enchanted creature gets +1/+1.\nWhen this Aura is put into a graveyard from the battlefield, each opponent loses 1 life.'),
      [plusOne, { kind: 'triggered', trigger: 'selfPutIntoGraveyard',
        effect: [{ type: 'effectProgram', label: 'When this Aura is put into a graveyard from the battlefield, each opponent loses 1 life.',
          program: [{ op: 'loseLife', players: 'opponents', amount: 1 }] }] }]),
    role('Young Hero', enchanted('Enchanted creature has "Whenever this creature attacks, if its toughness is 3 or less, put a +1/+1 counter on it."'),
      [{ kind: 'triggered', trigger: 'attachedCreatureAttacks', grantedToAttached: true,
        condition: { objects: { attachedToSource: true }, match: { toughness: { lte: 3 } } },
        effect: [{ type: 'effectProgram', label: 'Whenever this creature attacks, if its toughness is 3 or less, put a +1/+1 counter on it.',
          program: [{ op: 'addCounters', objects: { attachedToSource: true }, counterType: '+1/+1', amount: 1 }] }] }]),
  ]
}

// K1 (round 38): authored tokens with rules text of their own.
function K1_TOKENS({ triggered, targetSlots, ANY_TARGET }) {
  const nonSpirit = { types: ['Creature'], not: { subtype: 'Spirit' } }
  const landsYouControl = { count: { types: ['Land'], controller: 'you' } }
  const questCounters = { totalCountersOf: { type: 'quest', among: { controller: 'you' } } }
  return [
    // K1A: Lost in the Spirit World, Foggy Swamp Spirit Keeper, Baboon Spirit, Hei Bai, Forest Guardian.
    { name: 'Spirit', oracleText: "This token can't block or be blocked by non-Spirit creatures.",
      abilities: [
        { kind: 'static', affected: 'self', cantBlockAttackers: nonSpirit },
        { kind: 'static', affected: 'self', blockerRestrictions: { blockerFilter: nonSpirit } },
      ] },
    // K1A: Tatsunari, Toad Rider's Keimi.
    { name: 'Keimi', oracleText: 'Whenever you cast an enchantment spell, each opponent loses 1 life and you gain 1 life.',
      abilities: [triggered('youCastEnchantmentSpell', 'Whenever you cast an enchantment spell, each opponent loses 1 life and you gain 1 life.',
        [{ op: 'loseLife', players: 'opponents', amount: 1 }, { op: 'gainLife', players: 'you', amount: 1 }])] },
    // K1A: Mesmerizing Benthid's Illusion.
    { name: 'Illusion', oracleText: "Whenever this token blocks a creature, that creature doesn't untap during its controller's next untap step.",
      abilities: [{ kind: 'triggered', trigger: 'blockTrigger', block: { kind: 'selfBlocks' }, effect: [{ type: 'effectProgram',
        bindings: { blockedAttacker: 'eventTargetCard' },
        label: "Whenever this token blocks a creature, that creature doesn't untap during its controller's next untap step.",
        program: [{ op: 'preventUntap', objects: { binding: 'blockedAttacker' } }] }] }] },
    // K1A: Setzer, Wandering Gambler's The Blackjack (flying is on the token's description).
    { name: 'The Blackjack', oracleText: 'Crew 2', textFacts: { crew: { amount: 2 } } },
    // K1A: Bonny Pall, Clearcutter's Beau.
    { name: 'Beau', oracleText: "Beau's power and toughness are each equal to the number of lands you control.",
      abilities: [{ kind: 'static', affected: 'self', cdaPower: landsYouControl, cdaToughness: landsYouControl }] },
    // K1A: Moira Brown, Guide Author's Wasteland Survival Guide.
    { name: 'Wasteland Survival Guide', permanentType: 'artifact',
      oracleText: 'Equipped creature gets +1/+1 for each quest counter among permanents you control.\nEquip {1}',
      abilities: [
        { kind: 'static', affected: 'attached', power: questCounters, toughness: questCounters },
        { kind: 'equip', cost: { manaCost: { generic: 1 } } },
      ] },
    // K1B: Niko Aris's Shard.
    { name: 'Shard', permanentType: 'enchantment',
      oracleText: '{2}, Sacrifice this token: Scry 1, then draw a card.',
      abilities: [{ kind: 'activated', cost: { manaCost: { generic: 2 }, sacrificeSelf: true },
        effect: [{ type: 'effectProgram', label: 'Scry 1, then draw a card.',
          program: [{ op: 'inspectLibrary', player: 'you', mode: 'scry', count: 1 }, { op: 'draw', players: 'you', amount: 1 }] }] }] },
    // K1B: Commodore Guff's Wizard.
    { name: 'Wizard', oracleText: '{T}: Add {R}. Spend this mana only to cast a planeswalker spell.',
      abilities: [{ kind: 'activated', cost: { tap: true }, mana: { colors: ['red'], amount: 1, spellRestriction: 'planeswalker' } }] },
    // K1B: Freyalise, Llanowar's Fury's Elf Druid.
    { name: 'Elf Druid', oracleText: '{T}: Add {G}.',
      abilities: [{ kind: 'activated', cost: { tap: true }, mana: { colors: ['green'], amount: 1 } }] },
    // K1B: Tezzeret the Schemer's Etherium Cell.
    { name: 'Etherium Cell', permanentType: 'artifact',
      oracleText: '{T}, Sacrifice this token: Add one mana of any color.',
      abilities: [{ kind: 'activated', cost: { tap: true, sacrificeSelf: true },
        mana: { colors: ['white', 'blue', 'black', 'red', 'green'], amount: 1 } }] },
    // K1B: Ashiok, Nightmare Muse's Nightmare.
    (() => {
      const exileTopTwo = [{ do: 'forEach', players: 'opponents', bind: 'exileOpp', body: [
        { op: 'exileFromLibrary', player: { binding: 'exileOpp' }, amount: 2 }] }]
      const text = 'Whenever this token attacks or blocks, each opponent exiles the top two cards of their library.'
      return { name: 'Nightmare', oracleText: text,
        abilities: [triggered('selfAttacks', text, exileTopTwo), triggered('selfBlocks', text, exileTopTwo)] }
    })(),
    // K1B: Pursued Whale's Pirate ("This token can't block" is in the token spec keywords).
    { name: 'Pirate', oracleText: 'Creatures you control attack each combat if able.',
      abilities: [{ kind: 'static', affected: { types: ['Creature'], controller: 'you' }, mustAttack: true }] },
    // K1B: Rekindling Phoenix's Elemental.
    { name: 'Elemental',
      oracleText: 'At the beginning of your upkeep, sacrifice this token and return target card named Rekindling Phoenix from your graveyard to the battlefield. It gains haste until end of turn.',
      abilities: [triggered('yourUpkeep',
        'At the beginning of your upkeep, sacrifice this token and return target card named Rekindling Phoenix from your graveyard to the battlefield. It gains haste until end of turn.',
        [
          { op: 'sacrifice', objects: { source: true } },
          { op: 'moveGraveyardCard', card: { slot: 'targetCardId' }, to: 'battlefield' },
          { op: 'modify', objects: { card: { slot: 'targetCardId' } }, addKeywords: ['Haste'], duration: 'untilEndOfTurn' },
        ],
        { targets: [{ cardId: 'targetCard', zone: 'graveyard', requireOwner: true, where: { name: 'Rekindling Phoenix' } }] })] },
    // K1B: Mutable Explorer's Mutavault token.
    { name: 'Mutavault',
      oracleText: "{T}: Add {C}.\n{1}: This token becomes a 2/2 creature with all creature types until end of turn. It's still a land.",
      abilities: [
        { kind: 'activated', cost: { tap: true }, mana: { colors: ['colorless'], amount: 1 } },
        { kind: 'activated', cost: { manaCost: { generic: 1 } }, effect: [{ type: 'effectProgram',
          label: "This token becomes a 2/2 creature with all creature types until end of turn. It's still a land.",
          program: [{ op: 'modify', objects: { source: true }, addCardTypes: ['Creature'], basePower: 2, baseToughness: 2,
            allCreatureTypes: true, duration: 'untilEndOfTurn' }] }] },
      ] },
    // K1B: Deathpact Angel's Cleric.
    { name: 'Cleric',
      oracleText: '{3}{W}{B}{B}, {T}, Sacrifice this token: Return a card named Deathpact Angel from your graveyard to the battlefield.',
      abilities: [{ kind: 'activated', cost: { manaCost: { generic: 3, white: 1, black: 2 }, tap: true, sacrificeSelf: true },
        effect: [{ type: 'effectProgram', label: 'Return a card named Deathpact Angel from your graveyard to the battlefield.',
          program: [
            { do: 'chooseOption', chooser: 'you', bind: 'chosenAngel',
              prompt: 'Choose a card named Deathpact Angel from your graveyard to return to the battlefield.',
              from: { cards: { player: 'you', zones: [{ zone: 'graveyard', where: { name: 'Deathpact Angel' }, label: 'Return', labelSuffix: 'to the battlefield' }] } } },
            { do: 'if', condition: { bound: 'chosenAngel' }, then: [{ op: 'moveChosenGraveyardCard', cardFrom: 'chosenAngel', to: 'battlefield' }] },
          ] }] }] },
    // K1C: Wrenn and Seven's Treefolk (Reach is in the token spec keywords).
    { name: 'Treefolk', oracleText: "This token's power and toughness are each equal to the number of lands you control.",
      abilities: [{ kind: 'static', affected: 'self', cdaPower: landsYouControl, cdaToughness: landsYouControl }] },
    // K1C: Vraska, Swarm's Eminence's Assassin (Deathtouch is in the token spec keywords).
    { name: 'Assassin', oracleText: 'Whenever this token deals damage to a planeswalker, destroy that planeswalker.',
      abilities: [{ kind: 'triggered', trigger: 'damageDealt',
        damage: { conditions: { sourceIsSelf: true, recipient: { permanents: { types: ['Planeswalker'] } } } },
        effect: [{ type: 'effectProgram', bindings: { damagedPw: 'eventTargetCard' },
          label: 'Whenever this token deals damage to a planeswalker, destroy that planeswalker.',
          program: [{ op: 'destroy', objects: { binding: 'damagedPw' } }] }] }] },
    // K1C: Garruk, Cursed Huntsman's Wolf.
    { name: 'Wolf', oracleText: 'When this token dies, put a loyalty counter on each Garruk you control.',
      abilities: [triggered('selfDies', 'When this token dies, put a loyalty counter on each Garruk you control.',
        [{ op: 'addCounters', objects: { all: { subtype: 'Garruk', controller: 'you' } }, counterType: 'loyalty', amount: 1 }])] },
    // K1C: Jace, Cunning Castaway's Illusion.
    { name: 'Illusion', oracleText: 'When this token becomes the target of a spell, sacrifice it.',
      rule: { triggeredAbilities: [{ eventType: 'spell-targeted', filterTargetIsSource: true,
        instructions: [{ type: 'effectProgram', label: 'When this token becomes the target of a spell, sacrifice it.',
          program: [{ op: 'sacrifice', objects: { source: true } }] }] }] } },
    // K1C: Nahiri, the Lithomancer's Stoneforged Blade (Indestructible is in the token spec keywords).
    { name: 'Stoneforged Blade', permanentType: 'artifact',
      oracleText: 'Equipped creature gets +5/+5 and has double strike.\nEquip {0}',
      abilities: [
        { kind: 'static', affected: 'attached', power: 5, toughness: 5, keywords: ['Double Strike'] },
        { kind: 'equip', cost: { manaCost: { generic: 0 } } },
      ] },
    // K1C: Ajani, Strength of the Pride & Ajani Resolute's Ajani's Pridemate.
    { name: "Ajani's Pridemate", oracleText: 'Whenever you gain life, put a +1/+1 counter on this token.',
      abilities: [triggered('youGainLife', 'Whenever you gain life, put a +1/+1 counter on this token.',
        [{ op: 'addCounters', objects: { source: true }, counterType: '+1/+1', amount: 1 }])] },
    // K1C: Doomed Artisan's Sculpture.
    (() => {
      const sculptures = { count: { subtype: 'Sculpture', controller: 'you' } }
      return { name: 'Sculpture', oracleText: "This token's power and toughness are each equal to the number of Sculptures you control.",
        abilities: [{ kind: 'static', affected: 'self', cdaPower: sculptures, cdaToughness: sculptures }] }
    })(),
    // K1C: Rite of Belzenlok's Demon (Flying and Trample are in the token spec keywords).
    { name: 'Demon', oracleText: "At the beginning of your upkeep, sacrifice another creature. If you can't, this token deals 6 damage to you.",
      abilities: [triggered('yourUpkeep', "At the beginning of your upkeep, sacrifice another creature. If you can't, this token deals 6 damage to you.",
        [
          { do: 'chooseObjects', chooser: 'you', min: 1, max: 1, bind: 'sacCreature',
            prompt: 'Sacrifice another creature.',
            from: { types: ['Creature'], controller: 'you', another: true, canBeSacrificed: true } },
          { do: 'if', condition: { bound: 'sacCreature' },
            then: [{ op: 'sacrifice', objects: { binding: 'sacCreature' } }],
            else: [{ do: 'forEach', players: 'you', bind: 'damageRecipient',
              body: [{ op: 'dealDamage', amount: 6, targetSeatId: { binding: 'damageRecipient' } }] }] },
        ])] },
    // K1C: Wake the Dragon's Dragon (Flying and Menace are in the token spec keywords).
    { name: 'Dragon', oracleText: 'Whenever this token deals combat damage to a player, gain control of target artifact that player controls.',
      abilities: [{ kind: 'triggered', trigger: 'damageDealt',
        damage: { combat: true, conditions: { sourceIsSelf: true, recipient: { players: 'any' } } },
        targets: [{ cardId: 'targetCard', requirePermanent: true, requireArtifact: true, requireControllerSeatId: 'defendingSeatId' }],
        effect: [{ type: 'effectProgram', label: 'Whenever this token deals combat damage to a player, gain control of target artifact that player controls.',
          targets: [{ cardId: 'targetCard', requirePermanent: true, requireArtifact: true, requireControllerSeatId: 'defendingSeatId' }],
          targetCardId: 'targetCard', defendingSeatId: 'eventTargetSeat',
          program: [{ op: 'giveControl', objects: { card: { slot: 'targetCardId' } }, to: 'you' }] }] }] },
    // K1D: Seize the Storm's Elemental (Trample is in the token spec keywords).
    (() => {
      const stormSize = { sum: [
        { graveyardCount: { players: 'you', where: { anyTypes: ['Instant', 'Sorcery'] } } },
        { aggregate: { op: 'count', zones: ['exile'], players: 'you', where: { hasKeyword: 'Flashback' } } },
      ] }
      return { name: 'Elemental',
        oracleText: "This token's power and toughness are each equal to the number of instant and sorcery cards in your graveyard plus the number of cards with flashback you own in exile.",
        abilities: [{ kind: 'static', affected: 'self', cdaPower: stormSize, cdaToughness: stormSize }] }
    })(),
    // K1D: Toggo, Goblin Weaponsmith's Rock.
    { name: 'Rock', permanentType: 'artifact',
      oracleText: 'Equipped creature has "{1}, {T}, Sacrifice Rock: This creature deals 2 damage to any target."\nEquip {1}',
      abilities: [
        { kind: 'static', affected: 'attached', grantAbilities: [{
          kind: 'activated', cost: { manaCost: { generic: 1 }, tap: true },
          costParts: [{ sacrifice: { count: 1, filter: { name: 'Rock', attachedTo: { isSource: true } } } }],
          targets: ANY_TARGET,
          effect: [{ type: 'effectProgram', label: 'This creature deals 2 damage to any target.', ...targetSlots(ANY_TARGET),
            program: [{ op: 'dealDamage', amount: 2, targetCardId: { slot: 'targetCardId' }, targetSeatId: { slot: 'targetSeatId' } }] }],
        }] },
        { kind: 'equip', cost: { manaCost: { generic: 1 } } },
      ] },
    // K1D: Daxos the Returned's Spirit.
    { name: 'Spirit',
      oracleText: "This creature's power and toughness are each equal to the number of experience counters you have.",
      abilities: [{ kind: 'static', affected: 'self', cdaPower: { experience: 'you' }, cdaToughness: { experience: 'you' } }] },
    // K1D: Vraska the Unseen's Assassin.
    { name: 'Assassin', oracleText: 'Whenever this token deals combat damage to a player, that player loses the game.',
      abilities: [{ kind: 'triggered', trigger: 'damageDealt',
        damage: { combat: true, conditions: { sourceIsSelf: true, recipient: { players: 'any' } } },
        effect: [{ type: 'effectProgram', bindings: { damagedPlayer: 'eventTargetPlayer' },
          label: 'Whenever this token deals combat damage to a player, that player loses the game.',
          program: [{ op: 'endGame', result: 'lose', player: { binding: 'damagedPlayer' } }] }] }] },
    // K1D: Sengir Nosferatu's Bat (Flying is in the token spec keywords).
    { name: 'Bat',
      oracleText: "{1}{B}, Sacrifice this token: Return an exiled card named Sengir Nosferatu to the battlefield under its owner's control.",
      abilities: [{ kind: 'activated', cost: { manaCost: { generic: 1, black: 1 }, sacrificeSelf: true },
        effect: [{ type: 'effectProgram', label: "Return an exiled card named Sengir Nosferatu to the battlefield under its owner's control.",
          program: [
            { do: 'forEach', players: 'all', bind: 'p', body: [{
              do: 'chooseObjects', chooser: 'you', all: true, append: true, bind: 'exiledNosferatu',
              prompt: 'Exiled cards named Sengir Nosferatu.',
              from: { cards: { player: { binding: 'p' }, zones: [{ zone: 'exile', where: { name: 'Sengir Nosferatu' } }] } },
            }] },
            { do: 'if', condition: { bound: 'exiledNosferatu' },
              then: [{ op: 'returnExiledToBattlefield', cardFrom: 'exiledNosferatu', under: 'owner' }] },
          ] }] }] },
    // K1D: Kibo, Uktabi Prince's Banana.
    { name: 'Banana',
      oracleText: '{T}, Sacrifice this token: Add {R} or {G}. You gain 2 life.',
      activatedAbilities: [{ kind: 'ruleSequence', manaCost: { generic: 0 }, tapCost: true, sacrificeSource: true,
        manaAbility: true, manaChoice: 'colors', manaChoiceColors: ['red', 'green'],
        instructions: [{ type: 'effectProgram', mana: { seatId: 'controller', color: 'red', amount: 1 },
          program: [{ op: 'addMana', fromMana: true }, { op: 'gainLife', players: 'you', amount: 2 }] }] }] },
    // K1D: Svella, Ice Shaper's Icy Manalith.
    { name: 'Icy Manalith', permanentType: 'artifact', oracleText: '{T}: Add one mana of any color.',
      abilities: [{ kind: 'activated', cost: { tap: true }, mana: { colors: ['white', 'blue', 'black', 'red', 'green'], amount: 1 } }] },
    // K1D: The Rani's Mark of the Rani.
    { name: 'Mark of the Rani', permanentType: 'enchantment',
      oracleText: 'Enchant creature\nEnchanted creature gets +2/+2 and is goaded.',
      abilities: [{ kind: 'static', affected: 'attached', power: 2, toughness: 2, goaded: true }] },
    // K1D: Roxanne, Starfall Savant's Meteorite.
    { name: 'Meteorite', permanentType: 'artifact',
      oracleText: 'When this token enters, it deals 2 damage to any target.\n{T}: Add one mana of any color.',
      abilities: [
        triggered('selfEnters', 'When this token enters, it deals 2 damage to any target.',
          [{ op: 'dealDamage', amount: 2, targetCardId: { slot: 'targetCardId' }, targetSeatId: { slot: 'targetSeatId' } }],
          { targets: ANY_TARGET }),
        { kind: 'activated', cost: { tap: true }, mana: { colors: ['white', 'blue', 'black', 'red', 'green'], amount: 1 } },
      ] },
    // K1D: Teferi, Temporal Pilgrim's Spirit (Vigilance is in the token spec keywords).
    { name: 'Spirit', oracleText: 'Whenever you draw a card, put a +1/+1 counter on this token.',
      abilities: [triggered('youDrawCard', 'Whenever you draw a card, put a +1/+1 counter on this token.',
        [{ op: 'addCounters', objects: { source: true }, counterType: '+1/+1', amount: 1 }])] },
    // K1D: Smoke Spirits' Aid's Smoke Blessing.
    { name: 'Smoke Blessing', permanentType: 'enchantment',
      oracleText: 'Enchant creature\nWhen enchanted creature dies, it deals 1 damage to its controller and you create a Treasure token.',
      abilities: [{ kind: 'triggered', trigger: 'permanentLeaves', leaves: { destination: 'graveyard', attachedBy: 'aura' },
        effect: [{ type: 'effectProgram', bindings: { dyingCreature: 'eventCard', dyingController: 'eventPlayer' },
          label: 'When enchanted creature dies, it deals 1 damage to its controller and you create a Treasure token.',
          program: [
            { op: 'dealDamage', amount: 1, sourceCardId: { binding: 'dyingCreature' }, targetSeatId: { binding: 'dyingController' } },
            { op: 'createTokens', amount: 1, token: { name: 'Treasure', typeLine: 'Token Artifact — Treasure', colors: [], keywords: [],
              oracleText: '{T}, Sacrifice this token: Add one mana of any color.' } },
          ] }] }] },
    // K1E: Preston Garvey, Minuteman's Settlement Aura token.
    { name: 'Settlement', permanentType: 'enchantment',
      oracleText: 'Enchant land\nEnchanted land has "{T}: Add one mana of any color."',
      abilities: [{ kind: 'static', affected: 'attached',
        grantAbilities: [{ kind: 'activated', cost: { tap: true }, mana: { colors: ['white', 'blue', 'black', 'red', 'green'], amount: 1 } }] }] },
    // K1E: Tarmogoyf Nest's Tarmogoyf predefined card token.
    (() => {
      const graveyardTypes = { aggregate: { op: 'distinct', of: 'cardTypes', zones: ['graveyard'], players: 'all' } }
      return { name: 'Tarmogoyf',
        oracleText: "Tarmogoyf's power is equal to the number of card types among cards in all graveyards and its toughness is equal to that number plus 1.",
        abilities: [{ kind: 'static', affected: 'self', cdaPower: graveyardTypes, cdaToughness: { sum: [1, graveyardTypes] } }] }
    })(),
    // K1E: Ral and the Implicit Maze's Spellgorger Weird predefined card token.
    { name: 'Spellgorger Weird',
      oracleText: 'Whenever you cast a noncreature spell, put a +1/+1 counter on Spellgorger Weird.',
      abilities: [triggered('youCastNoncreatureSpell', 'Whenever you cast a noncreature spell, put a +1/+1 counter on Spellgorger Weird.',
        [{ op: 'addCounters', objects: { source: true }, counterType: '+1/+1', amount: 1 }])] },
    // K1E: Estrid, the Masked's Mask Aura token.
    { name: 'Mask', permanentType: 'enchantment',
      oracleText: 'Enchant permanent\nUmbra armor',
      abilities: [{ kind: 'static', affected: 'self', keywords: ['Umbra armor'] }] },
  ]
}

// P6.2F: authored tokens with custom rules text for Phase 6.2.
function P6_2F_TOKENS({ triggered }) {
  const TREASURE = { name: 'Treasure', typeLine: 'Token Artifact — Treasure', colors: [], keywords: [],
    oracleText: '{T}, Sacrifice this token: Add one mana of any color.' }
  const forestsYouControl = { count: { subtype: 'Forest', controller: 'you' } }
  const slimeOnCreator = { creatorCounters: 'slime' }
  const artifactsOrCreatures = { count: { anyOf: [{ types: ['Artifact'] }, { types: ['Creature'] }], controller: 'you' } }
  const AGE = { counters: 'age', of: { lookup: 'battlefield' } }
  return [
    // Blink: Alien Angel (First strike, vigilance on token spec).
    { name: 'Alien Angel',
      oracleText: "Whenever an opponent casts a creature spell, this token isn't a creature until end of turn.",
      abilities: [triggered('spellCast', "Whenever an opponent casts a creature spell, this token isn't a creature until end of turn.",
        [{ op: 'modify', objects: { source: true }, removeCardTypes: ['Creature'], duration: 'untilEndOfTurn' }],
        { cast: { caster: 'opponent', where: { types: ['Creature'] } } })] },
    // Careful Cultivation & Jugan Defends the Temple: Human Monk.
    { name: 'Human Monk',
      oracleText: '{T}: Add {G}.',
      abilities: [{ kind: 'activated', cost: { tap: true }, mana: { colors: ['green'], amount: 1 } }] },
    // Extus // Awaken the Blood Avatar: Avatar (Haste on token spec).
    { name: 'Avatar',
      oracleText: 'Whenever this token attacks, it deals 3 damage to each opponent.',
      abilities: [triggered('selfAttacks', 'Whenever this token attacks, it deals 3 damage to each opponent.',
        [{ do: 'forEach', players: 'opponents', bind: 'opp', body: [{ op: 'dealDamage', amount: 3, targetSeatId: { binding: 'opp' } }] }])] },
    // Fable of the Mirror-Breaker: Goblin Shaman.
    { name: 'Goblin Shaman',
      oracleText: 'Whenever this token attacks, create a Treasure token.',
      abilities: [triggered('selfAttacks', 'Whenever this token attacks, create a Treasure token.',
        [{ op: 'createTokens', amount: 1, token: TREASURE }])] },
    // Fugitive of the Judoon: Human with ward {2}.
    { name: 'Human',
      oracleText: 'Ward {2}',
      abilities: [{ kind: 'static', affected: 'self', ward: 2 }] },
    // Gutter Grime: Ooze whose P/T equal slime counters on the Gutter Grime that created it.
    { name: 'Ooze',
      oracleText: "This token's power and toughness are each equal to the number of slime counters on Gutter Grime.",
      abilities: [{ kind: 'static', affected: 'self', cdaPower: slimeOnCreator, cdaToughness: slimeOnCreator }] },
    // Invasion of Kylem // Valor's Reach Tag Team: Warrior.
    { name: 'Warrior',
      oracleText: 'Whenever this token and at least one other creature token attack, put a +1/+1 counter on this token.',
      abilities: [triggered('selfAttacks', 'Whenever this token and at least one other creature token attack, put a +1/+1 counter on this token.',
        [{ op: 'addCounters', objects: { source: true }, counterType: '+1/+1', amount: 1 }],
        { triggerCondition: { compare: { count: { types: ['Creature'], token: true, attacking: true, another: true } }, is: 'gte', to: 1 } })] },
    // Judith, Carnage Connoisseur: Imp.
    { name: 'Imp',
      oracleText: 'When this token dies, it deals 2 damage to each opponent.',
      abilities: [triggered('selfDies', 'When this token dies, it deals 2 damage to each opponent.',
        [{ do: 'forEach', players: 'opponents', bind: 'opp', body: [{ op: 'dealDamage', amount: 2, targetSeatId: { binding: 'opp' } }] }])] },
    // Kalonian Twingrove: Treefolk Warrior.
    { name: 'Treefolk Warrior',
      oracleText: "This token's power and toughness are each equal to the number of Forests you control.",
      abilities: [{ kind: 'static', affected: 'self', cdaPower: forestsYouControl, cdaToughness: forestsYouControl }] },
    // Mabel, Heir to Cragflame: Cragflame Equipment token.
    { name: 'Cragflame', permanentType: 'artifact',
      oracleText: 'Equipped creature gets +1/+1 and has vigilance, trample, and haste.\nEquip {2}',
      abilities: [
        { kind: 'static', affected: 'attached', power: 1, toughness: 1, keywords: ['Vigilance', 'Trample', 'Haste'] },
        { kind: 'equip', cost: { manaCost: { generic: 2 } } },
      ] },
    // Minn, Wily Illusionist: Illusion.
    { name: 'Illusion',
      oracleText: 'This token gets +1/+0 for each other Illusion you control.',
      abilities: [{ kind: 'static', affected: 'self', power: { count: { subtype: 'Illusion', controller: 'you', another: true } } }] },
    // Ozox, the Clattering King: Jumblebones.
    { name: 'Jumblebones',
      oracleText: "Jumblebones can't block.\nWhen Jumblebones leaves the battlefield, return target card named Ozox, the Clattering King from your graveyard to your hand.",
      abilities: [
        { kind: 'static', affected: 'self', keywords: ["Can't block"] },
        triggered('selfLeavesBattlefield', 'When Jumblebones leaves the battlefield, return target card named Ozox, the Clattering King from your graveyard to your hand.',
          [{ op: 'moveGraveyardCard', card: { slot: 'targetCardId' }, to: 'hand' }],
          { targets: [{ cardId: 'targetCard', zone: 'graveyard', requireOwner: true, where: { name: 'Ozox, the Clattering King' } }] }),
      ] },
    // Rite of the Raging Storm: Lightning Rager (Trample, haste on token spec).
    { name: 'Lightning Rager',
      oracleText: 'At the beginning of the end step, sacrifice this token.',
      abilities: [triggered('eachEndStep', 'At the beginning of the end step, sacrifice this token.',
        [{ op: 'sacrifice', objects: { source: true } }])] },
    // Splintering Wind: Splinter (Flying on token spec).
    { name: 'Splinter',
      oracleText: 'Cumulative upkeep {G}\nWhen this token leaves the battlefield, it deals 1 damage to you and each creature you control.',
      abilities: [
        triggered('yourUpkeep', 'Cumulative upkeep {G}', [
          { op: 'mark', mark: 'ageCounterAdded', objects: { source: true } },
          { do: 'payCost', payer: 'you', mana: { green: 1 }, times: AGE,
            prompt: 'Pay the Cumulative upkeep cost for each age counter, or sacrifice this permanent.',
            payLabel: 'Pay', declineLabel: 'Sacrifice it',
            then: [{ op: 'mark', mark: 'cumulativeUpkeepPaid', objects: { source: true } }],
            else: [{ op: 'mark', mark: 'cumulativeUpkeepNotPaid', objects: { source: true } }, { op: 'sacrifice', objects: { source: true } }] },
        ], { cumulativeUpkeep: true }),
        triggered('selfLeavesBattlefield', 'When this token leaves the battlefield, it deals 1 damage to you and each creature you control.', [
          { do: 'forEach', players: 'you', bind: 'selfPlayer', body: [{ op: 'dealDamage', amount: 1, targetSeatId: { binding: 'selfPlayer' } }] },
          { do: 'forEach', objects: { all: { types: ['Creature'], controller: 'you' } }, bind: 'myCreature', body: [
            { op: 'dealDamage', amount: 1, targetCardId: { binding: 'myCreature' } }] },
        ]),
      ] },
    // The Eleventh Hour: Human ("Doctor spells you cast cost {1} less to cast.").
    { name: 'Human',
      oracleText: 'Doctor spells you cast cost {1} less to cast.',
      abilities: [{ kind: 'static', spellCostReduction: { spellType: 'any', spellFilter: { subtype: 'Doctor' }, generic: 1 } }] },
    // The Girl in the Fireplace: Human Noble (Vanishing 3 on token spec) & Horse.
    { name: 'Human Noble',
      oracleText: 'Prevent all damage that would be dealt to this token.',
      abilities: [{ kind: 'replacement', eventType: 'damage', condition: { recipientIsSelf: true }, modification: { type: 'prevent' } }] },
    { name: 'Horse',
      oracleText: 'Doctors you control have horsemanship.',
      abilities: [{ kind: 'static', affected: { subtype: 'Doctor', controller: 'you' }, keywords: ['Horsemanship'] }] },
    // There and Back Again: Smaug (Flying, haste on token spec).
    { name: 'Smaug',
      oracleText: 'When Smaug dies, create fourteen Treasure tokens.',
      abilities: [triggered('selfDies', 'When Smaug dies, create fourteen Treasure tokens.',
        [{ op: 'createTokens', amount: 14, token: TREASURE }])] },
    // Thousand Moons Smithy // Barracks of the Thousand: Gnome Soldier.
    { name: 'Gnome Soldier',
      oracleText: "This token's power and toughness are each equal to the number of artifacts and/or creatures you control.",
      abilities: [{ kind: 'static', affected: 'self', cdaPower: artifactsOrCreatures, cdaToughness: artifactsOrCreatures }] },
    // Timothar, Baron of Bats: Bat (Flying on token spec).
    { name: 'Bat',
      oracleText: 'When this token deals combat damage to a player, sacrifice it and return the exiled card to the battlefield tapped.',
      abilities: [triggered('selfCombatDamagesPlayer',
        'When this token deals combat damage to a player, sacrifice it and return the exiled card to the battlefield tapped.', [
          { op: 'sacrifice', objects: { source: true } },
          { op: 'returnLinkedExile', source: 'source', under: 'owner', tapped: true, tokenLinked: true },
        ])] },
  ]
}

// P6.4C: authored tokens with custom rules text for Phase 6.4 (sole owner: P6.4C).
function P6_4C_TOKENS({ triggered }) {
  const twiceHand = { times: [2, { handSize: 'you' }] }
  return [
    // Kaito, Dancing Shadow: Drone (Deathtouch is in the token spec keywords).
    { name: 'Drone',
      oracleText: 'When this token leaves the battlefield, each opponent loses 2 life and you gain 2 life.',
      abilities: [triggered('selfLeavesBattlefield',
        'When this token leaves the battlefield, each opponent loses 2 life and you gain 2 life.', [
          { op: 'loseLife', players: 'opponents', amount: 2 },
          { op: 'gainLife', players: 'you', amount: 2 },
        ])] },
    // Mordenkainen: Dog Illusion (CDA power/toughness = 2 * hand size).
    { name: 'Dog Illusion',
      oracleText: "This token's power and toughness are each equal to twice the number of cards in your hand.",
      abilities: [{ kind: 'static', affected: 'self', cdaPower: twiceHand, cdaToughness: twiceHand }] },
    // Master of the Hunt: Wolves of the Hunt.
    { name: 'Wolves of the Hunt',
      oracleText: 'Bands with other creatures named Wolves of the Hunt',
      rule: { continuousEffects: [{ targetSelector: 'sourcePermanent', layer: 'ability',
        operation: { type: 'addKeyword', keyword: 'Bands with other creatures named Wolves of the Hunt' } }] } },
    // Tamiyo, Compleated Sage: Tamiyo's Notebook.
    { name: "Tamiyo's Notebook", permanentType: 'artifact',
      oracleText: 'Spells you cast cost {2} less to cast.\n{T}: Draw a card.',
      abilities: [
        { kind: 'static', spellCostReduction: { spellType: 'any', generic: 2 } },
        { kind: 'activated', cost: { tap: true }, effect: [{ type: 'effectProgram', label: 'Draw a card.',
          program: [{ op: 'draw', players: 'you', amount: 1 }] }] },
      ] },
    // Volo, Itinerant Scholar: Volo's Journal (Hexproof is in the token spec keywords).
    { name: "Volo's Journal", permanentType: 'artifact',
      oracleText: "Whenever you cast a creature spell, note one of its creature types that hasn't been noted for Volo's Journal.",
      abilities: [{ kind: 'triggered', trigger: 'youCastCreatureSpell',
        effect: [{ type: 'effectProgram', label: "Whenever you cast a creature spell, note one of its creature types that hasn't been noted for Volo's Journal.",
          eventCardSnapshot: 'eventCardSnapshot',
          program: [{ op: 'noteCreatureTypeOnPermanent', objects: { source: true }, typesFromEventSpell: true }] }] }] },
    // Tetravus: Tetravite (Flying is in the token spec keywords).
    { name: 'Tetravite',
      oracleText: "This token can't be enchanted.",
      abilities: [{ kind: 'static', affected: 'self', cantBeEnchantedByOtherAuras: true }] },
  ]
}

// P6.5C: authored tokens with custom rules text for Phase 6.5 (sole owner: P6.5C).
function P6_5C_TOKENS({ triggered, targetSlots }) {
  const otherRats = { count: { subtype: 'Rat', controller: 'you', another: true } }
  const phoenixTarget = [{ cardId: 'targetCard', zone: 'graveyard', requireOwner: true, where: { subtype: 'Phoenix' } }]
  const landTarget = [{ cardId: 'targetCard', requirePermanent: true, requireLand: true }]
  return [
    // Blacksmith's Talent: Sword Equipment token.
    { name: 'Sword', permanentType: 'artifact',
      oracleText: 'Equipped creature gets +1/+1.\nEquip {2}',
      abilities: [
        { kind: 'static', affected: 'attached', power: 1, toughness: 1 },
        { kind: 'equip', cost: { manaCost: { generic: 2 } } },
      ] },
    // Everquill Phoenix: Feather artifact token.
    { name: 'Feather', permanentType: 'artifact',
      oracleText: '{1}, Sacrifice this token: Return target Phoenix card from your graveyard to the battlefield tapped.',
      abilities: [{ kind: 'activated', cost: { manaCost: { generic: 1 }, sacrificeSelf: true }, targets: phoenixTarget,
        effect: [{ type: 'effectProgram', label: 'Return target Phoenix card from your graveyard to the battlefield tapped.',
          ...targetSlots(phoenixTarget),
          program: [{ op: 'returnFromGraveyardToBattlefield', card: { slot: 'targetCardId' }, kind: 'tapped' }] }] }] },
    // Vren, the Relentless: Rat token (+1/+1 for each other Rat you control).
    { name: 'Rat',
      oracleText: 'This token gets +1/+1 for each other Rat you control.',
      abilities: [{ kind: 'static', affected: 'self', power: otherRats, toughness: otherRats }] },
    // Exotic Pets: Fish token ("This token can't be blocked.").
    { name: 'Fish',
      oracleText: "This token can't be blocked.",
      abilities: [{ kind: 'static', affected: 'self', keywords: ["Can't be blocked"] }] },
    // The Coming of Galactus: Galactus (Flying, trample are in the token spec keywords).
    { name: 'Galactus',
      oracleText: 'Whenever Galactus attacks, destroy target land.',
      abilities: [triggered('selfAttacks', 'Whenever Galactus attacks, destroy target land.',
        [{ op: 'destroy', objects: { card: { slot: 'targetCardId' } } }],
        { targets: landTarget })] },
  ]
}

// MBC: authored named/custom tokens for Mystery Booster Commander.
function MBC_TOKENS({ triggered }) {
  return [
    // Arzakon (-3): Black Lotus artifact token.
    { name: 'Black Lotus', permanentType: 'artifact',
      oracleText: '{T}, Sacrifice this token: Add three mana of any one color.',
      abilities: [{ kind: 'activated', cost: { tap: true, sacrificeSelf: true },
        mana: { colors: ['white', 'blue', 'black', 'red', 'green'], amount: 3 } }] },
    // Feroz, Ulgrotha's Warden (-7): Feroz's Ban artifact token.
    { name: "Feroz's Ban", permanentType: 'artifact',
      oracleText: 'Creature spells cost {2} more to cast.',
      abilities: [{ kind: 'static', spellCostIncrease: { spellType: 'creature', scope: 'all', generic: 2 } }] },
    // Greensleeves (+2): Giant Badger creature token.
    { name: 'Giant Badger',
      oracleText: 'Whenever this token blocks, it gets +2/+2 until end of turn.',
      abilities: [triggered('selfBlocks', 'Whenever this token blocks, it gets +2/+2 until end of turn.',
        [{ op: 'modify', objects: { source: true }, power: 2, toughness: 2, duration: 'untilEndOfTurn' }])] },
    // Thomil, the Destroyer (-5): Lord of the Pit creature token (Flying, trample in token spec keywords).
    { name: 'Lord of the Pit',
      oracleText: "Flying, trample\nAt the beginning of your upkeep, sacrifice another creature. If you can't, this token deals 7 damage to you.",
      abilities: [triggered('yourUpkeep', "At the beginning of your upkeep, sacrifice another creature. If you can't, this token deals 7 damage to you.", [
        { do: 'chooseObjects', chooser: 'you', bind: 'lordSac', min: 1, max: 1, prompt: 'Lord of the Pit: sacrifice another creature.',
          from: { types: ['Creature'], another: true, controller: 'you', canBeSacrificed: true } },
        { op: 'sacrifice', objects: { binding: 'lordSac' }, bind: 'lordRemembered' },
        { do: 'if', condition: { compare: { boundCards: 'lordRemembered' }, is: 'lt', to: 1 },
          then: [{ do: 'forEach', players: 'you', bind: 'lordYou', body: [{ op: 'dealDamage', amount: 7, targetSeatId: { binding: 'lordYou' } }] }] },
      ])] },
    // Selenia, the Cursed Heart: Selenia's Curse Aura Curse token.
    { name: "Selenia's Curse", permanentType: 'enchantment',
      oracleText: 'Enchant player\nIf enchanted player would lose life, they lose twice that much life instead.',
      abilities: [{ kind: 'static', affected: 'self', enchantedPlayerLifeLossDouble: true }] },
    // Zagorka, Mother of Sanctum: Sanctum land token.
    { name: 'Sanctum',
      oracleText: '{T}: Add one mana of any color.',
      abilities: [{ kind: 'activated', cost: { tap: true },
        mana: { colors: ['white', 'blue', 'black', 'red', 'green'], amount: 1 } }] },
    // Worzel, the Protector (0): 1/1 white Cat creature token with "{T}: Put a loyalty counter on each planeswalker you control."
    { name: 'Cat',
      oracleText: '{T}: Put a loyalty counter on each planeswalker you control.',
      abilities: [{ kind: 'activated', cost: { tap: true },
        effect: [{ type: 'effectProgram', label: 'Put a loyalty counter on each planeswalker you control.',
          program: [{ op: 'addCounters', objects: { all: { types: ['Planeswalker'], controller: 'you' } }, counterType: 'loyalty', amount: 1 }] }] }] },
    // Balefang the Unslayable: Baneslayer Angel keyword-only token (oracleText kept for withOwnProtections).
    { name: 'Baneslayer Angel',
      oracleText: 'Flying, first strike, lifelink, protection from Demons and from Dragons',
      abilities: [] },
    // Nivea, Beloved Battlemage: Akroma, Angel of Wrath keyword-only token (oracleText kept for withOwnProtections).
    { name: 'Akroma, Angel of Wrath',
      oracleText: 'Flying, first strike, vigilance, trample, haste, protection from black and from red',
      abilities: [] },
  ]
}

// TRK / TRC: Star Trek tokens with rules text and keyword-only tokens.
function TRK_TOKENS() {
  return [
    // The City on the Edge of Forever: 0/1 white Human creature token.
    { name: 'Human',
      oracleText: "Permanents can't phase in.",
      abilities: [{ kind: 'static', affected: 'self', permanentsCantPhaseIn: true }] },
    // Gwyndala, the Progeny: Neuroflux Heirloom Equipment token.
    { name: 'Neuroflux Heirloom', permanentType: 'artifact',
      oracleText: 'Equipped creature gets +1/+1.\nEquip {2}',
      abilities: [
        { kind: 'static', affected: 'attached', power: 1, toughness: 1 },
        { kind: 'equip', cost: { manaCost: { generic: 2 } } },
      ] },
    // Anomaly / Genesis Effect / etc.: New Planet land token.
    { name: 'New Planet',
      oracleText: '{T}: Add one mana of any color.',
      abilities: [{ kind: 'activated', cost: { tap: true },
        mana: { colors: ['white', 'blue', 'black', 'red', 'green'], amount: 1 } }] },
    // Koloth, Tribble Hunter & Tribble Cluster: 1/1 white Tribble token.
    { name: 'Tribble',
      oracleText: "This token can't block.",
      abilities: [{ kind: 'static', affected: 'self', keywords: ["Can't block"] }] },
    // Cleveland Booker, Empath: 2/2 green and red Worm token.
    { name: 'Worm',
      oracleText: "This token can't block.",
      abilities: [{ kind: 'static', affected: 'self', keywords: ["Can't block"] }] },
    // Keyword-only / reminder-only TRK/TRC tokens (keywords come from the token spec).
    { name: 'Copy',
      oracleText: "(This token can be used to represent a token that's a copy of a permanent.)",
      abilities: [] },
    { name: 'Faerie', oracleText: 'Flying', abilities: [] },
    { name: 'Klingon Warrior', oracleText: 'Haste', abilities: [] },
    { name: 'Murf', oracleText: 'Indestructible', abilities: [] },
    { name: 'Spacecraft Illusion', oracleText: 'Flying', abilities: [] },
  ]
}
