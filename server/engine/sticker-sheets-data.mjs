// Static data: all 48 Commander-legal Unfinity sticker sheets (CR 123).
// Extracted from server/engine/stickers.mjs to keep logic files under the size cap (#409).

// Compact helpers to build structured ability specs for ability stickers.
const kw = (keywords, extra = {}) => ({ keywords, ...extra })
const act = (ability) => ({ activated: [ability] })
const trig = (ability) => ({ triggered: [ability] })
const stat = (rule, extra = {}) => ({ statics: [rule], ...extra })

// All 48 Commander-legal Unfinity sticker sheets.
// Each sheet has:
// - 3 name stickers (0 {TK})
// - 2 ability stickers (2-5 {TK})
// - 2 power/toughness stickers (2-6 {TK})
// - 3 art stickers (0 {TK})
export const RAW_SHEETS = [
  {
    name: 'Ancestral Hot Dog Minotaur',
    names: ['Ancestral', 'Hot Dog', 'Minotaur'],
    abilities: [
      { cost: 2, text: 'Afflict 2', ...kw(['Afflict'], { keywordValues: { Afflict: 2 } }) },
      { cost: 3, text: 'Flying', ...kw(['Flying']) },
    ],
    pt: [{ cost: 2, power: 1, toughness: 4 }, { cost: 5, power: 8, toughness: 6 }],
    arts: ['Hot Dog Stand', 'Minotaur Horns', 'Ancestral Scroll'],
  },
  {
    name: 'Carnival Elephant Meteor',
    names: ['Carnival', 'Elephant', 'Meteor'],
    abilities: [
      {
        cost: 2,
        text: 'Sacrifice this permanent: Draw two cards.',
        ...act({
          kind: 'ruleSequence',
          sacrificeSource: true,
          label: 'Sacrifice this permanent: Draw two cards.',
          instructions: [{ type: 'effectProgram', program: [{ op: 'draw', players: 'you', amount: 2 }] }],
        }),
      },
      {
        cost: 3,
        text: 'Whenever this creature attacks, proliferate.',
        ...trig({
          eventType: 'creatures-attacked',
          filterSourceAttacked: true,
          label: 'Whenever this creature attacks, proliferate.',
          instructions: [{ type: 'effectProgram', program: [{ op: 'proliferate', chooser: 'you' }] }],
        }),
      },
    ],
    pt: [{ cost: 2, power: 4, toughness: 1 }, { cost: 5, power: 8, toughness: 7 }],
    arts: ['Carnival Tent', 'Balloon Elephant', 'Flaming Meteor'],
  },
  {
    name: 'Contortionist Otter Storm',
    names: ['Contortionist', 'Otter', 'Storm'],
    abilities: [
      {
        cost: 2,
        text: '{T}: Target creature gains haste until end of turn.',
        ...act({
          kind: 'ruleSequence',
          tapCost: true,
          label: '{T}: Target creature gains haste until end of turn.',
          targetKind: 'creature',
          instructions: [{
            type: 'effectProgram',
            targets: [{ cardId: 'targetCard', requireCreature: true }],
            targetCardId: 'targetCard',
            program: [{ op: 'grantKeywords', objects: { card: { slot: 'targetCardId' } }, keywords: ['Haste'], duration: 'untilEndOfTurn' }],
          }],
        }),
      },
      { cost: 4, text: 'Deathtouch, lifelink', ...kw(['Deathtouch', 'Lifelink']) },
    ],
    pt: [{ cost: 2, power: 5, toughness: 1 }, { cost: 3, power: 3, toughness: 5 }],
    arts: ['Acrobat Hoop', 'Space Otter', 'Lightning Cloud'],
  },
  {
    name: 'Cool Fluffy Loxodon',
    names: ['Cool', 'Fluffy', 'Loxodon'],
    abilities: [
      {
        cost: 2,
        text: 'When this permanent leaves the battlefield, draw a card.',
        ...trig({
          eventType: 'permanent-left-battlefield',
          filterSourceCardId: 'sourceCard',
          label: 'When this permanent leaves the battlefield, draw a card.',
          instructions: [{ type: 'effectProgram', program: [{ op: 'draw', players: 'you', amount: 1 }] }],
        }),
      },
      {
        cost: 5,
        text: 'Whenever a creature enters under your control, this permanent becomes a 13/13 Eldrazi creature in addition to its other types until end of turn.',
        ...trig({
          eventType: 'permanent-entered',
          filterCreature: true,
          filterController: 'controller',
          label: 'Whenever a creature enters under your control, this permanent becomes a 13/13 Eldrazi creature in addition to its other types until end of turn.',
          instructions: [{
            type: 'effectProgram',
            program: [{ op: 'animate', objects: { source: true }, allowNonland: true, power: 13, toughness: 13, subtypes: ['Eldrazi'], keepTypes: true, duration: 'untilEndOfTurn' }],
          }],
        }),
      },
    ],
    pt: [{ cost: 2, power: 4, toughness: 2 }, { cost: 4, power: 5, toughness: 6 }],
    arts: ['Sunglasses', 'Fluffy Cloud', 'Loxodon Plush'],
  },
  {
    name: 'Cursed Firebreathing Yogurt',
    names: ['Cursed', 'Firebreathing', 'Yogurt'],
    abilities: [
      { cost: 2, text: 'Prowess, prowess', ...kw(['Prowess', 'Prowess']) },
      {
        cost: 5,
        text: '{2}, {T}: This permanent deals 2 damage to any target.',
        ...act({
          kind: 'ruleSequence',
          manaCost: { generic: 2 },
          tapCost: true,
          targetKind: 'anyTarget',
          label: '{2}, {T}: This permanent deals 2 damage to any target.',
          instructions: [{
            type: 'effectProgram',
            targets: [{ cardId: 'targetCard', seatId: 'targetSeat', allowAnyTarget: true }],
            targetCardId: 'targetCard',
            targetSeatId: 'targetSeat',
            program: [{ op: 'dealDamage', amount: 2, target: { slot: 'anyTarget' }, source: { source: true } }],
          }],
        }),
      },
    ],
    pt: [{ cost: 2, power: 4, toughness: 2 }, { cost: 4, power: 4, toughness: 8 }],
    arts: ['Cursed Skull', 'Fire Breath', 'Yogurt Cup'],
  },
  {
    name: 'Deep-Fried Plague Myr',
    names: ['Deep-Fried', 'Plague', 'Myr'],
    abilities: [
      {
        cost: 2,
        text: 'Whenever this creature attacks, scry 1.',
        ...trig({
          eventType: 'creatures-attacked',
          filterSourceAttacked: true,
          label: 'Whenever this creature attacks, scry 1.',
          instructions: [{ type: 'effectProgram', program: [{ op: 'inspectLibrary', player: 'you', mode: 'scry', count: 1 }] }],
        }),
      },
      {
        cost: 3,
        text: 'Whenever this permanent leaves the battlefield, you may destroy target artifact or enchantment.',
        ...trig({
          eventType: 'permanent-left-battlefield',
          filterSourceCardId: 'sourceCard',
          targetKind: 'artifactOrEnchantment',
          label: 'Whenever this permanent leaves the battlefield, you may destroy target artifact or enchantment.',
          instructions: [{
            type: 'effectProgram',
            targets: [{ cardId: 'targetCard', requireArtifactOrEnchantment: true, minTargets: 0, maxTargets: 1 }],
            targetCardId: 'targetCard',
            program: [{ op: 'destroy', objects: { card: { slot: 'targetCardId' } } }],
          }],
        }),
      },
    ],
    pt: [{ cost: 3, power: 4, toughness: 5 }, { cost: 4, power: 8, toughness: 4 }],
    arts: ['Corn Dog', 'Plague Mask', 'Myr Head'],
  },
  {
    name: 'Demonic Tourist Laser',
    names: ['Demonic', 'Tourist', 'Laser'],
    abilities: [
      {
        cost: 2,
        text: 'Outlast {1}',
        ...act({
          kind: 'ruleSequence',
          manaCost: { generic: 1 },
          tapCost: true,
          sorceryOnly: true,
          label: 'Outlast {1}',
          instructions: [{ type: 'effectProgram', program: [{ op: 'addCounters', objects: { source: true }, counterType: '+1/+1', amount: 1 }] }],
        }),
      },
      {
        cost: 3,
        text: 'When this permanent dies, you get seven {TK}.',
        ...trig({
          eventType: 'creature-died',
          filterSourceCardId: 'sourceCard',
          label: 'When this permanent dies, you get seven {TK}.',
          instructions: [{ type: 'effectProgram', program: [{ op: 'addTickets', players: 'you', amount: 7 }] }],
        }),
      },
    ],
    pt: [{ cost: 2, power: 1, toughness: 4 }, { cost: 5, power: 9, toughness: 6 }],
    arts: ['Demon Horns', 'Tourist Camera', 'Laser Beam'],
  },
  {
    name: 'Eldrazi Guacamole Tightrope',
    names: ['Eldrazi', 'Guacamole', 'Tightrope'],
    abilities: [
      { cost: 2, text: 'Haste', ...kw(['Haste']) },
      {
        cost: 5,
        text: 'You may cast this card from your graveyard by paying 2 life in addition to paying its other costs.',
        graveyardCast: { additionalLifeCost: 2 },
      },
    ],
    pt: [{ cost: 2, power: 1, toughness: 4 }, { cost: 3, power: 5, toughness: 3 }],
    arts: ['Eldrazi Tentacle', 'Avocado Bowl', 'Tightrope'],
  },
  {
    name: 'Elemental Time Flamingo',
    names: ['Elemental', 'Time', 'Flamingo'],
    abilities: [
      {
        cost: 2,
        text: 'Exile this permanent: You may cast target nonland card from your graveyard this turn.',
        ...act({
          kind: 'ruleSequence',
          exileSource: true,
          label: 'Exile this permanent: You may cast target nonland card from your graveyard this turn.',
          instructions: [{
            type: 'effectProgram',
            targets: [{ cardId: 'targetCard', zone: 'graveyard', owner: 'you', requireNonland: true }],
            targetCardId: 'targetCard',
            program: [{ op: 'grantPlayPermission', cards: { card: { slot: 'targetCardId' } }, duration: 'untilEndOfTurn', mode: 'castOnly' }],
          }],
        }),
      },
      {
        cost: 4,
        text: 'Whenever a creature you control dies, each opponent loses 1 life and you gain 1 life.',
        ...trig({
          eventType: 'creature-died',
          filterController: 'controller',
          label: 'Whenever a creature you control dies, each opponent loses 1 life and you gain 1 life.',
          instructions: [{ type: 'effectProgram', program: [{ op: 'loseLife', players: 'opponents', amount: 1 }, { op: 'gainLife', players: 'you', amount: 1 }] }],
        }),
      },
    ],
    pt: [{ cost: 2, power: 1, toughness: 5 }, { cost: 3, power: 5, toughness: 4 }],
    arts: ['Flame Orb', 'Hourglass', 'Pink Flamingo'],
  },
  {
    name: 'Eternal Acrobat Toast',
    names: ['Eternal', 'Acrobat', 'Toast'],
    abilities: [
      {
        cost: 2,
        text: "Whenever this creature deals combat damage to a player, exile target creature you control, then return it to the battlefield under its owner's control.",
        ...trig({
          eventType: 'damage-dealt',
          filterSourceCardId: 'sourceCard',
          filterCombatDamage: true,
          filterPlayerDamage: true,
          label: "Whenever this creature deals combat damage to a player, exile target creature you control, then return it to the battlefield under its owner's control.",
          instructions: [{
            type: 'effectProgram',
            targets: [{ cardId: 'targetCard', requireCreature: true, controller: 'you' }],
            targetCardId: 'targetCard',
            program: [{ op: 'blink', objects: { card: { slot: 'targetCardId' } } }],
          }],
        }),
      },
      {
        cost: 3,
        text: '{T}: Untap another target permanent.',
        ...act({
          kind: 'ruleSequence',
          tapCost: true,
          label: '{T}: Untap another target permanent.',
          instructions: [{
            type: 'effectProgram',
            targets: [{ cardId: 'targetCard', requirePermanent: true, excludeSource: true }],
            targetCardId: 'targetCard',
            program: [{ op: 'untap', objects: { card: { slot: 'targetCardId' } } }],
          }],
        }),
      },
    ],
    pt: [{ cost: 3, power: 4, toughness: 4 }, { cost: 5, power: 7, toughness: 8 }],
    arts: ['Lazotep Mask', 'Trapeze', 'Buttered Toast'],
  },
  {
    name: 'Familiar Beeble Mascot',
    names: ['Familiar', 'Beeble', 'Mascot'],
    abilities: [
      {
        cost: 2,
        text: 'Whenever this creature attacks, untap target permanent.',
        ...trig({
          eventType: 'creatures-attacked',
          filterSourceAttacked: true,
          label: 'Whenever this creature attacks, untap target permanent.',
          instructions: [{
            type: 'effectProgram',
            targets: [{ cardId: 'targetCard', requirePermanent: true }],
            targetCardId: 'targetCard',
            program: [{ op: 'untap', objects: { card: { slot: 'targetCardId' } } }],
          }],
        }),
      },
      {
        cost: 4,
        text: 'Whenever a creature enters under your control, creatures you control get +1/+1 until end of turn.',
        ...trig({
          eventType: 'permanent-entered',
          filterCreature: true,
          filterController: 'controller',
          label: 'Whenever a creature enters under your control, creatures you control get +1/+1 until end of turn.',
          instructions: [{
            type: 'effectProgram',
            program: [{ op: 'modifyPT', objects: { types: ['Creature'], controller: 'you' }, power: 1, toughness: 1, duration: 'untilEndOfTurn' }],
          }],
        }),
      },
    ],
    pt: [{ cost: 2, power: 2, toughness: 3 }, { cost: 3, power: 5, toughness: 3 }],
    arts: ['Black Cat', 'Beeble', 'Foam Finger'],
  },
  {
    name: 'Geek Lotus Warrior',
    names: ['Geek', 'Lotus', 'Warrior'],
    abilities: [
      {
        cost: 2,
        text: '{2}: This creature gets +2/+0 until end of turn.',
        ...act({
          kind: 'ruleSequence',
          manaCost: { generic: 2 },
          label: '{2}: This creature gets +2/+0 until end of turn.',
          instructions: [{ type: 'effectProgram', program: [{ op: 'modifyPT', objects: { source: true }, power: 2, toughness: 0, duration: 'untilEndOfTurn' }] }],
        }),
      },
      {
        cost: 4,
        text: 'Whenever a creature enters under your control, this permanent deals 2 damage to target player.',
        ...trig({
          eventType: 'permanent-entered',
          filterCreature: true,
          filterController: 'controller',
          label: 'Whenever a creature enters under your control, this permanent deals 2 damage to target player.',
          instructions: [{
            type: 'effectProgram',
            targets: [{ seatId: 'targetSeat', requirePlayer: true }],
            targetSeatId: 'targetSeat',
            program: [{ op: 'dealDamage', amount: 2, target: { slot: 'targetSeatId' }, source: { source: true } }],
          }],
        }),
      },
    ],
    pt: [{ cost: 2, power: 4, toughness: 1 }, { cost: 3, power: 3, toughness: 6 }],
    arts: ['Nerd Glasses', 'Black Lotus', 'Battle Axe'],
  },
  {
    name: 'Giant Mana Cake',
    names: ['Giant', 'Mana', 'Cake'],
    abilities: [
      {
        cost: 2,
        text: 'When this permanent leaves the battlefield, create two Food tokens.',
        ...trig({
          eventType: 'permanent-left-battlefield',
          filterSourceCardId: 'sourceCard',
          label: 'When this permanent leaves the battlefield, create two Food tokens.',
          instructions: [{
            type: 'effectProgram',
            program: [{ op: 'createTokens', amount: 2, token: { name: 'Food', typeLine: 'Token Artifact — Food', colors: [], keywords: [], oracleText: '{2}, {T}, Sacrifice this artifact: You gain 3 life.' } }],
          }],
        }),
      },
      {
        cost: 4,
        text: 'When this permanent dies, destroy target nonland permanent.',
        ...trig({
          eventType: 'creature-died',
          filterSourceCardId: 'sourceCard',
          label: 'When this permanent dies, destroy target nonland permanent.',
          instructions: [{
            type: 'effectProgram',
            targets: [{ cardId: 'targetCard', requirePermanent: true, requireNonlandPermanent: true }],
            targetCardId: 'targetCard',
            program: [{ op: 'destroy', objects: { card: { slot: 'targetCardId' } } }],
          }],
        }),
      },
    ],
    pt: [{ cost: 2, power: 3, toughness: 3 }, { cost: 3, power: 6, toughness: 2 }],
    arts: ['Giant Boot', 'Mana Orb', 'Birthday Cake'],
  },
  {
    name: 'Goblin Coward Parade',
    names: ['Goblin', 'Coward', 'Parade'],
    abilities: [
      { cost: 2, text: 'Mentor', ...kw(['Mentor']) },
      {
        cost: 3,
        text: 'When this permanent leaves the battlefield, you may destroy target creature with power 4 or greater.',
        ...trig({
          eventType: 'permanent-left-battlefield',
          filterSourceCardId: 'sourceCard',
          label: 'When this permanent leaves the battlefield, you may destroy target creature with power 4 or greater.',
          instructions: [{
            type: 'effectProgram',
            targets: [{ cardId: 'targetCard', requireCreature: true, minPower: 4, minTargets: 0, maxTargets: 1 }],
            targetCardId: 'targetCard',
            program: [{ op: 'destroy', objects: { card: { slot: 'targetCardId' } } }],
          }],
        }),
      },
    ],
    pt: [{ cost: 2, power: 2, toughness: 3 }, { cost: 4, power: 8, toughness: 4 }],
    arts: ['Goblin Ear', 'White Flag', 'Parade Float'],
  },
  {
    name: 'Happy Dead Squirrel',
    names: ['Happy', 'Dead', 'Squirrel'],
    abilities: [
      {
        cost: 2,
        text: '{T}: Add {C}{C}. Spend this mana only to cast noncreature spells.',
        ...act({
          kind: 'ruleSequence',
          tapCost: true,
          isManaAbility: true,
          label: '{T}: Add {C}{C}. Spend this mana only to cast noncreature spells.',
          instructions: [{ type: 'effectProgram', program: [{ op: 'addMana', mana: { colorless: 2 }, restrict: 'noncreatureSpell' }] }],
        }),
      },
      { cost: 3, text: 'Infect', ...kw(['Infect']) },
    ],
    pt: [{ cost: 2, power: 3, toughness: 2 }, { cost: 4, power: 4, toughness: 7 }],
    arts: ['Smiley Face', 'Gravestone', 'Squirrel Tail'],
  },
  {
    name: 'Jetpack Death Seltzer',
    names: ['Jetpack', 'Death', 'Seltzer'],
    abilities: [
      { cost: 2, text: 'Trample', ...kw(['Trample']) },
      {
        cost: 3,
        text: '{3}: Monstrosity 3.',
        ...act({
          kind: 'ruleSequence',
          manaCost: { generic: 3 },
          label: '{3}: Monstrosity 3.',
          instructions: [{ type: 'effectProgram', program: [{ op: 'monstrosity', amount: 3 }] }],
        }),
      },
    ],
    pt: [{ cost: 3, power: 2, toughness: 7 }, { cost: 4, power: 6, toughness: 5 }],
    arts: ['Jetpack', 'Skull Crossbones', 'Seltzer Bottle'],
  },
  {
    name: 'Misunderstood Trapeze Elf',
    names: ['Misunderstood', 'Trapeze', 'Elf'],
    abilities: [
      {
        cost: 2,
        text: "Whenever you cast a spell, this creature gets +X/+X until end of turn, where X is the amount of generic mana in that spell's mana cost.",
        ...trig({
          eventType: 'spell-cast',
          filterController: 'controller',
          label: "Whenever you cast a spell, this creature gets +X/+X until end of turn, where X is the amount of generic mana in that spell's mana cost.",
          instructions: [{
            type: 'effectProgram',
            program: [{ op: 'modifyPT', objects: { source: true }, power: { eventSpellGenericMana: true }, toughness: { eventSpellGenericMana: true }, duration: 'untilEndOfTurn' }],
          }],
        }),
      },
      { cost: 3, text: 'Hexproof', ...kw(['Hexproof']) },
    ],
    pt: [{ cost: 2, power: 4, toughness: 2 }, { cost: 4, power: 6, toughness: 6 }],
    arts: ['Question Mark', 'Trapeze Bar', 'Elf Ears'],
  },
  {
    name: 'Mystic Doom Sandwich',
    names: ['Mystic', 'Doom', 'Sandwich'],
    abilities: [
      { cost: 2, text: 'Lifelink', ...kw(['Lifelink']) },
      {
        cost: 3,
        text: 'This creature must be blocked if able. Whenever this creature becomes blocked, it gets +1/+1 until end of turn for each creature blocking it.',
        mustBeBlocked: true,
        ...trig({
          eventType: 'creature-blocked',
          filterSourceCardId: 'sourceCard',
          label: 'Whenever this creature becomes blocked, it gets +1/+1 until end of turn for each creature blocking it.',
          instructions: [{
            type: 'effectProgram',
            program: [{ op: 'modifyPT', objects: { source: true }, power: { eventBlockerCount: true }, toughness: { eventBlockerCount: true }, duration: 'untilEndOfTurn' }],
          }],
        }),
      },
    ],
    pt: [{ cost: 2, power: 1, toughness: 4 }, { cost: 5, power: 6, toughness: 8 }],
    arts: ['Crystal Ball', 'Doom Cloud', 'Sub Sandwich'],
  },
  {
    name: 'Narrow-Minded Baloney Fireworks',
    names: ['Narrow-Minded', 'Baloney', 'Fireworks'],
    abilities: [
      {
        cost: 2,
        text: 'Whenever this creature attacks, you gain 2 life.',
        ...trig({
          eventType: 'creatures-attacked',
          filterSourceAttacked: true,
          label: 'Whenever this creature attacks, you gain 2 life.',
          instructions: [{ type: 'effectProgram', program: [{ op: 'gainLife', players: 'you', amount: 2 }] }],
        }),
      },
      { cost: 3, text: 'Vigilance, reach', ...kw(['Vigilance', 'Reach']) },
    ],
    pt: [{ cost: 2, power: 2, toughness: 4 }, { cost: 5, power: 7, toughness: 7 }],
    arts: ['Blinders', 'Baloney Slice', 'Firework Rocket'],
  },
  {
    name: 'Night Brushwagg Ringmaster',
    names: ['Night', 'Brushwagg', 'Ringmaster'],
    abilities: [
      { cost: 2, text: 'Menace', ...kw(['Menace']) },
      { cost: 3, text: 'Persist', ...kw(['Persist']) },
    ],
    pt: [{ cost: 2, power: 2, toughness: 3 }, { cost: 6, power: 10, toughness: 10 }],
    arts: ['Crescent Moon', 'Brushwagg', 'Top Hat'],
  },
  {
    name: 'Notorious Sliver War',
    names: ['Notorious', 'Sliver', 'War'],
    abilities: [
      {
        cost: 2,
        text: '{5}: Creatures you control get +1/+1 until end of turn.',
        ...act({
          kind: 'ruleSequence',
          manaCost: { generic: 5 },
          label: '{5}: Creatures you control get +1/+1 until end of turn.',
          instructions: [{ type: 'effectProgram', program: [{ op: 'modifyPT', objects: { types: ['Creature'], controller: 'you' }, power: 1, toughness: 1, duration: 'untilEndOfTurn' }] }],
        }),
      },
      { cost: 3, text: 'Protection from creatures with two or more creature types', ...kw(['Protection from creatures with two or more creature types']) },
    ],
    pt: [{ cost: 2, power: 3, toughness: 3 }, { cost: 5, power: 9, toughness: 6 }],
    arts: ['Wanted Poster', 'Sliver Claw', 'Crossed Swords'],
  },
  {
    name: 'Phyrexian Midway Bamboozle',
    names: ['Phyrexian', 'Midway', 'Bamboozle'],
    abilities: [
      {
        cost: 2,
        text: 'Whenever this creature attacks, you get {TK}.',
        ...trig({
          eventType: 'creatures-attacked',
          filterSourceAttacked: true,
          label: 'Whenever this creature attacks, you get {TK}.',
          instructions: [{ type: 'effectProgram', program: [{ op: 'addTickets', players: 'you', amount: 1 }] }],
        }),
      },
      { cost: 3, text: 'Undying', ...kw(['Undying']) },
    ],
    pt: [{ cost: 2, power: 4, toughness: 2 }, { cost: 5, power: 6, toughness: 9 }],
    arts: ['Phyrexian Symbol', 'Midway Arch', 'Shell Game'],
  },
  {
    name: 'Playable Delusionary Hydra',
    names: ['Playable', 'Delusionary', 'Hydra'],
    abilities: [
      {
        cost: 2,
        text: '{T}: Draw a card, then discard a card.',
        ...act({
          kind: 'ruleSequence',
          tapCost: true,
          label: '{T}: Draw a card, then discard a card.',
          instructions: [{ type: 'effectProgram', program: [{ op: 'draw', players: 'you', amount: 1 }, { op: 'discard', player: 'you', count: 1 }] }],
        }),
      },
      {
        cost: 4,
        text: 'Whenever this creature attacks, you gain 3 life and draw a card.',
        ...trig({
          eventType: 'creatures-attacked',
          filterSourceAttacked: true,
          label: 'Whenever this creature attacks, you gain 3 life and draw a card.',
          instructions: [{ type: 'effectProgram', program: [{ op: 'gainLife', players: 'you', amount: 3 }, { op: 'draw', players: 'you', amount: 1 }] }],
        }),
      },
    ],
    pt: [{ cost: 2, power: 1, toughness: 5 }, { cost: 3, power: 4, toughness: 4 }],
    arts: ['Game Controller', 'Spiral Eyes', 'Hydra Heads'],
  },
  {
    name: 'Primal Elder Kitty',
    names: ['Primal', 'Elder', 'Kitty'],
    abilities: [
      {
        cost: 2,
        text: '{1}: This creature gets +1/-1 until end of turn.',
        ...act({
          kind: 'ruleSequence',
          manaCost: { generic: 1 },
          label: '{1}: This creature gets +1/-1 until end of turn.',
          instructions: [{ type: 'effectProgram', program: [{ op: 'modifyPT', objects: { source: true }, power: 1, toughness: -1, duration: 'untilEndOfTurn' }] }],
        }),
      },
      {
        cost: 3,
        text: "When this creature dies, you may put X +1/+1 counters on target creature, where X is this creature's power.",
        ...trig({
          eventType: 'creature-died',
          filterSourceCardId: 'sourceCard',
          label: "When this creature dies, you may put X +1/+1 counters on target creature, where X is this creature's power.",
          instructions: [{
            type: 'effectProgram',
            targets: [{ cardId: 'targetCard', requireCreature: true, minTargets: 0, maxTargets: 1 }],
            targetCardId: 'targetCard',
            program: [{ op: 'addCounters', objects: { card: { slot: 'targetCardId' } }, counterType: '+1/+1', amount: { powerOf: { source: true } } }],
          }],
        }),
      },
    ],
    pt: [{ cost: 2, power: 5, toughness: 1 }, { cost: 4, power: 4, toughness: 7 }],
    arts: ['Paw Print', 'Beard', 'Yarn Ball'],
  },
  {
    name: 'Sassy Gremlin Blood',
    names: ['Sassy', 'Gremlin', 'Blood'],
    abilities: [
      {
        cost: 2,
        text: 'Whenever this creature attacks, create a Treasure token.',
        ...trig({
          eventType: 'creatures-attacked',
          filterSourceAttacked: true,
          label: 'Whenever this creature attacks, create a Treasure token.',
          instructions: [{ type: 'effectProgram', program: [{ op: 'createTokens', amount: 1, token: { builtToken: 'Treasure' } }] }],
        }),
      },
      {
        cost: 5,
        text: '{3}: Target creature gains flying until end of turn.',
        ...act({
          kind: 'ruleSequence',
          manaCost: { generic: 3 },
          label: '{3}: Target creature gains flying until end of turn.',
          instructions: [{
            type: 'effectProgram',
            targets: [{ cardId: 'targetCard', requireCreature: true }],
            targetCardId: 'targetCard',
            program: [{ op: 'grantKeywords', objects: { card: { slot: 'targetCardId' } }, keywords: ['Flying'], duration: 'untilEndOfTurn' }],
          }],
        }),
      },
    ],
    pt: [{ cost: 2, power: 3, toughness: 2 }, { cost: 6, power: 10, toughness: 10 }],
    arts: ['Lipstick Kiss', 'Gremlin', 'Blood Drop'],
  },
  {
    name: 'Slimy Burrito Illusion',
    names: ['Slimy', 'Burrito', 'Illusion'],
    abilities: [
      { cost: 2, text: 'Bushido 2', ...kw(['Bushido'], { keywordValues: { Bushido: 2 } }) },
      { cost: 3, text: 'Double strike', ...kw(['Double strike']) },
    ],
    pt: [{ cost: 2, power: 2, toughness: 4 }, { cost: 4, power: 5, toughness: 6 }],
    arts: ['Slime Splat', 'Burrito', 'Mirage'],
  },
  {
    name: 'Snazzy Aether Homunculus',
    names: ['Snazzy', 'Aether', 'Homunculus'],
    abilities: [
      {
        cost: 2,
        text: '{1}: Target creature gains all creature types until end of turn.',
        ...act({
          kind: 'ruleSequence',
          manaCost: { generic: 1 },
          label: '{1}: Target creature gains all creature types until end of turn.',
          instructions: [{
            type: 'effectProgram',
            targets: [{ cardId: 'targetCard', requireCreature: true }],
            targetCardId: 'targetCard',
            program: [{ op: 'grantChangeling', objects: { card: { slot: 'targetCardId' } }, duration: 'untilEndOfTurn' }],
          }],
        }),
      },
      {
        cost: 3,
        text: 'Magecraft — Whenever you cast or copy an instant or sorcery spell, draw a card.',
        ...trig({
          eventType: 'spell-cast',
          filterController: 'controller',
          filterSpellTypes: ['Instant', 'Sorcery'],
          includeSpellCopies: true,
          label: 'Magecraft — Whenever you cast or copy an instant or sorcery spell, draw a card.',
          instructions: [{ type: 'effectProgram', program: [{ op: 'draw', players: 'you', amount: 1 }] }],
        }),
      },
    ],
    pt: [{ cost: 2, power: 2, toughness: 4 }, { cost: 5, power: 8, toughness: 7 }],
    arts: ['Bowtie', 'Aether Swirl', 'One-Eyed Homunculus'],
  },
  {
    name: 'Space Fungus Snickerdoodle',
    names: ['Space', 'Fungus', 'Snickerdoodle'],
    abilities: [
      { cost: 2, text: 'Skulk', ...kw(['Skulk']) },
      { cost: 3, text: 'Battle cry', ...kw(['Battle cry']) },
    ],
    pt: [{ cost: 2, power: 3, toughness: 2 }, { cost: 5, power: 6, toughness: 8 }],
    arts: ['Saturn Planet', 'Mushroom', 'Cookie'],
  },
  {
    name: 'Spooky Clown Mox',
    names: ['Spooky', 'Clown', 'Mox'],
    abilities: [
      { cost: 2, text: 'Vigilance', ...kw(['Vigilance']) },
      {
        cost: 4,
        text: '{1}, {T}: Tap target creature.',
        ...act({
          kind: 'ruleSequence',
          manaCost: { generic: 1 },
          tapCost: true,
          label: '{1}, {T}: Tap target creature.',
          instructions: [{
            type: 'effectProgram',
            targets: [{ cardId: 'targetCard', requireCreature: true }],
            targetCardId: 'targetCard',
            program: [{ op: 'tap', objects: { card: { slot: 'targetCardId' } } }],
          }],
        }),
      },
    ],
    pt: [{ cost: 2, power: 1, toughness: 5 }, { cost: 3, power: 5, toughness: 4 }],
    arts: ['Ghost', 'Clown Nose', 'Mox Gem'],
  },
  {
    name: 'Squid Fire Knight',
    names: ['Squid', 'Fire', 'Knight'],
    abilities: [
      {
        cost: 2,
        text: '{T}: The next time target player would roll one or more dice this turn, instead they roll that many dice plus one, then you choose one of those rolls to ignore.',
        ...act({
          kind: 'ruleSequence',
          tapCost: true,
          label: '{T}: Next dice roll this turn rolls an extra die and ignores one.',
          instructions: [{
            type: 'effectProgram',
            targets: [{ seatId: 'targetSeat', requirePlayer: true }],
            targetSeatId: 'targetSeat',
            program: [{ op: 'mark', mark: 'extraDieIgnoreOneNextRoll', player: { slot: 'targetSeatId' } }],
          }],
        }),
      },
      { cost: 3, text: 'Protection from odd mana values', ...kw(['Protection from odd mana values']) },
    ],
    pt: [{ cost: 2, power: 4, toughness: 1 }, { cost: 4, power: 6, toughness: 6 }],
    arts: ['Space Squid', 'Campfire', 'Knight Helmet'],
  },
  {
    name: 'Squishy Sphinx Ninja',
    names: ['Squishy', 'Sphinx', 'Ninja'],
    abilities: [
      { cost: 2, text: 'Ward {2}', ...kw(['Ward'], { keywordCosts: { Ward: { generic: 2 } } }) },
      { cost: 4, text: 'Provoke', ...kw(['Provoke']) },
    ],
    pt: [{ cost: 3, power: 5, toughness: 3 }, { cost: 5, power: 7, toughness: 7 }],
    arts: ['Stress Ball', 'Sphinx', 'Shuriken'],
  },
  {
    name: 'Sticky Kavu Daredevil',
    names: ['Sticky', 'Kavu', 'Daredevil'],
    abilities: [
      {
        cost: 2,
        text: "Whenever this permanent dies, you may return target creature to its owner's hand.",
        ...trig({
          eventType: 'creature-died',
          filterSourceCardId: 'sourceCard',
          label: "Whenever this permanent dies, you may return target creature to its owner's hand.",
          instructions: [{
            type: 'effectProgram',
            targets: [{ cardId: 'targetCard', requireCreature: true, minTargets: 0, maxTargets: 1 }],
            targetCardId: 'targetCard',
            program: [{ op: 'move', objects: { card: { slot: 'targetCardId' } }, to: 'hand' }],
          }],
        }),
      },
      {
        cost: 4,
        text: 'Whenever this creature attacks, creatures you control get +1/+1 until end of turn.',
        ...trig({
          eventType: 'creatures-attacked',
          filterSourceAttacked: true,
          label: 'Whenever this creature attacks, creatures you control get +1/+1 until end of turn.',
          instructions: [{
            type: 'effectProgram',
            program: [{ op: 'modifyPT', objects: { types: ['Creature'], controller: 'you' }, power: 1, toughness: 1, duration: 'untilEndOfTurn' }],
          }],
        }),
      },
    ],
    pt: [{ cost: 2, power: 3, toughness: 3 }, { cost: 3, power: 2, toughness: 6 }],
    arts: ['Cotton Candy', 'Kavu', 'Stunt Helmet'],
  },
  {
    name: 'Trained Blessed Mind',
    names: ['Trained', 'Blessed', 'Mind'],
    abilities: [
      {
        cost: 2,
        text: '{T}: Exile target card from a graveyard.',
        ...act({
          kind: 'ruleSequence',
          tapCost: true,
          label: '{T}: Exile target card from a graveyard.',
          instructions: [{
            type: 'effectProgram',
            targets: [{ cardId: 'targetCard', zone: 'graveyard' }],
            targetCardId: 'targetCard',
            program: [{ op: 'exile', objects: { card: { slot: 'targetCardId' } } }],
          }],
        }),
      },
      {
        cost: 3,
        text: 'Threshold — As long as seven or more cards are in your graveyard, this creature gets +4/+0 and has trample.',
        thresholdBoost: { power: 4, toughness: 0, keywords: ['Trample'] },
      },
    ],
    pt: [{ cost: 2, power: 4, toughness: 2 }, { cost: 5, power: 6, toughness: 9 }],
    arts: ['Whistle', 'Halo', 'Glowing Brain'],
  },
  {
    name: 'Trendy Circus Pirate',
    names: ['Trendy', 'Circus', 'Pirate'],
    abilities: [
      { cost: 2, text: 'Deathtouch', ...kw(['Deathtouch']) },
      {
        cost: 5,
        text: 'Whenever this creature deals combat damage to a player, create that many 1/1 green Squirrel creature tokens.',
        ...trig({
          eventType: 'damage-dealt',
          filterSourceCardId: 'sourceCard',
          filterCombatDamage: true,
          filterPlayerDamage: true,
          label: 'Whenever this creature deals combat damage to a player, create that many 1/1 green Squirrel creature tokens.',
          instructions: [{
            type: 'effectProgram',
            program: [{ op: 'createTokens', amount: { eventAmount: true }, token: { name: 'Squirrel', typeLine: 'Token Creature — Squirrel', power: 1, toughness: 1, colors: ['G'], keywords: [] } }],
          }],
        }),
      },
    ],
    pt: [{ cost: 2, power: 5, toughness: 1 }, { cost: 3, power: 3, toughness: 6 }],
    arts: ['Star Glasses', 'Big Top', 'Pirate Hat'],
  },
  {
    name: 'Unassuming Gelatinous Serpent',
    names: ['Unassuming', 'Gelatinous', 'Serpent'],
    abilities: [
      {
        cost: 2,
        text: 'When this permanent dies, return target noncreature, nonland card from your graveyard to your hand.',
        ...trig({
          eventType: 'creature-died',
          filterSourceCardId: 'sourceCard',
          label: 'When this permanent dies, return target noncreature, nonland card from your graveyard to your hand.',
          instructions: [{
            type: 'effectProgram',
            targets: [{ cardId: 'targetCard', zone: 'graveyard', owner: 'you', requireNoncreature: true, requireNonland: true }],
            targetCardId: 'targetCard',
            program: [{ op: 'move', objects: { card: { slot: 'targetCardId' } }, to: 'hand' }],
          }],
        }),
      },
      {
        cost: 4,
        text: 'Whenever this creature deals combat damage to a player, that player mills twice that many cards.',
        ...trig({
          eventType: 'damage-dealt',
          filterSourceCardId: 'sourceCard',
          filterCombatDamage: true,
          filterPlayerDamage: true,
          label: 'Whenever this creature deals combat damage to a player, that player mills twice that many cards.',
          instructions: [{
            type: 'effectProgram',
            program: [{ op: 'mill', players: 'eventTargetPlayer', amount: { times: [{ eventAmount: true }, 2] } }],
          }],
        }),
      },
    ],
    pt: [{ cost: 2, power: 2, toughness: 3 }, { cost: 3, power: 7, toughness: 2 }],
    arts: ['Disguise Glasses', 'Gelatin Cube', 'Sea Serpent'],
  },
  {
    name: 'Unglued Pea-Brained Dinosaur',
    names: ['Unglued', 'Pea-Brained', 'Dinosaur'],
    abilities: [
      {
        cost: 2,
        text: '{T}: Add {2}. Spend this mana only to cast creature spells.',
        ...act({
          kind: 'ruleSequence',
          tapCost: true,
          isManaAbility: true,
          label: '{T}: Add {2}. Spend this mana only to cast creature spells.',
          instructions: [{ type: 'effectProgram', program: [{ op: 'addMana', mana: { colorless: 2 }, restrict: 'creatureSpell' }] }],
        }),
      },
      {
        cost: 4,
        text: 'At the beginning of combat on your turn, target noncreature artifact you control becomes a 4/4 artifact creature with flying until end of turn.',
        ...trig({
          eventType: 'combat-begins',
          filterActivePlayer: 'controller',
          label: 'At the beginning of combat on your turn, target noncreature artifact you control becomes a 4/4 artifact creature with flying until end of turn.',
          instructions: [{
            type: 'effectProgram',
            targets: [{ cardId: 'targetCard', requireArtifact: true, requireNoncreature: true, controller: 'you' }],
            targetCardId: 'targetCard',
            program: [{ op: 'animate', objects: { card: { slot: 'targetCardId' } }, allowNonland: true, power: 4, toughness: 4, addKeywords: ['Flying'], duration: 'untilEndOfTurn' }],
          }],
        }),
      },
    ],
    pt: [{ cost: 2, power: 2, toughness: 4 }, { cost: 5, power: 8, toughness: 6 }],
    arts: ['Glue Bottle', 'Pea Pod', 'T-Rex'],
  },
  {
    name: 'Unhinged Beast Hunt',
    names: ['Unhinged', 'Beast', 'Hunt'],
    abilities: [
      {
        cost: 2,
        text: '{T}: You gain 1 life.',
        ...act({
          kind: 'ruleSequence',
          tapCost: true,
          label: '{T}: You gain 1 life.',
          instructions: [{ type: 'effectProgram', program: [{ op: 'gainLife', players: 'you', amount: 1 }] }],
        }),
      },
      {
        cost: 4,
        text: 'Whenever this creature attacks, tap each creature an opponent controls with the same power and/or same toughness as this creature.',
        ...trig({
          eventType: 'creatures-attacked',
          filterSourceAttacked: true,
          label: 'Whenever this creature attacks, tap each creature an opponent controls with the same power and/or same toughness as this creature.',
          instructions: [{
            type: 'effectProgram',
            program: [{ op: 'tap', objects: { types: ['Creature'], controller: 'opponents', samePowerOrToughnessAsSource: true } }],
          }],
        }),
      },
    ],
    pt: [{ cost: 2, power: 4, toughness: 1 }, { cost: 3, power: 2, toughness: 6 }],
    arts: ['Broken Hinge', 'Beast Fang', 'Binoculars'],
  },
  {
    name: 'Unique Charmed Pants',
    names: ['Unique', 'Charmed', 'Pants'],
    abilities: [
      {
        cost: 2,
        text: '{T}: Add one mana of any color.',
        ...act({
          kind: 'ruleSequence',
          tapCost: true,
          isManaAbility: true,
          manaChoice: 'color',
          label: '{T}: Add one mana of any color.',
          instructions: [{ type: 'effectProgram', mana: { seatId: 'controller', color: 'white', amount: 1 }, program: [{ op: 'addMana', fromMana: true }] }],
        }),
      },
      {
        cost: 3,
        text: "Whenever this creature attacks, if it's not a Brushwagg, it gets +X/+0 until end of turn, where X is the number of supertypes, card types, and subtypes it has.",
        ...trig({
          eventType: 'creatures-attacked',
          filterSourceAttacked: true,
          label: "Whenever this creature attacks, if it's not a Brushwagg, it gets +X/+0 until end of turn, where X is the number of supertypes, card types, and subtypes it has.",
          instructions: [{
            type: 'effectProgram',
            program: [{
              do: 'if',
              condition: { not: { matches: { source: true }, filter: { subtype: 'Brushwagg' } } },
              then: [{ op: 'modifyPT', objects: { source: true }, power: { sourceTypeLineWordCount: true }, toughness: 0, duration: 'untilEndOfTurn' }],
            }],
          }],
        }),
      },
    ],
    pt: [{ cost: 2, power: 5, toughness: 1 }, { cost: 4, power: 4, toughness: 8 }],
    arts: ['Snowflake', 'Lucky Clover', 'Fancy Pants'],
  },
  {
    name: 'Unsanctioned Ancient Juggler',
    names: ['Unsanctioned', 'Ancient', 'Juggler'],
    abilities: [
      {
        cost: 2,
        text: 'Whenever this creature attacks, bolster 1.',
        ...trig({
          eventType: 'creatures-attacked',
          filterSourceAttacked: true,
          label: 'Whenever this creature attacks, bolster 1.',
          instructions: [{ type: 'effectProgram', program: [{ op: 'bolster', amount: 1 }] }],
        }),
      },
      { cost: 4, text: 'Indestructible', ...kw(['Indestructible']) },
    ],
    pt: [{ cost: 2, power: 3, toughness: 2 }, { cost: 3, power: 5, toughness: 4 }],
    arts: ['Warning Sign', 'Fossil', 'Juggling Pins'],
  },
  {
    name: 'Unstable Robot Dragon',
    names: ['Unstable', 'Robot', 'Dragon'],
    abilities: [
      {
        cost: 2,
        text: "{1}: Switch this creature's power and toughness until end of turn.",
        ...act({
          kind: 'ruleSequence',
          manaCost: { generic: 1 },
          label: "{1}: Switch this creature's power and toughness until end of turn.",
          instructions: [{ type: 'effectProgram', program: [{ op: 'switchPT', objects: { source: true }, duration: 'untilEndOfTurn' }] }],
        }),
      },
      {
        cost: 4,
        text: 'Whenever this creature attacks, it gets +5/+5 until end of turn.',
        ...trig({
          eventType: 'creatures-attacked',
          filterSourceAttacked: true,
          label: 'Whenever this creature attacks, it gets +5/+5 until end of turn.',
          instructions: [{ type: 'effectProgram', program: [{ op: 'modifyPT', objects: { source: true }, power: 5, toughness: 5, duration: 'untilEndOfTurn' }] }],
        }),
      },
    ],
    pt: [{ cost: 2, power: 3, toughness: 2 }, { cost: 3, power: 2, toughness: 7 }],
    arts: ['Beaker', 'Robot Head', 'Dragon Wing'],
  },
  {
    name: "Urza's Dark Cannonball",
    names: ["Urza's", 'Dark', 'Cannonball'],
    abilities: [
      { cost: 2, text: 'Exalted, exalted', ...kw(['Exalted', 'Exalted']) },
      { cost: 3, text: 'Shadow', ...kw(['Shadow']) },
    ],
    pt: [{ cost: 2, power: 1, toughness: 5 }, { cost: 4, power: 7, toughness: 4 }],
    arts: ['Urza Shades', 'Eclipse', 'Cannonball'],
  },
  {
    name: 'Vampire Champion Fury',
    names: ['Vampire', 'Champion', 'Fury'],
    abilities: [
      {
        cost: 2,
        text: 'Hellbent — This creature gets +3/+3 as long as you have no cards in hand.',
        hellbentBoost: { power: 3, toughness: 3 },
      },
      {
        cost: 4,
        text: '{2}, Sacrifice this creature: It deals X damage divided as you choose among any number of target creatures, where X is its power.',
        ...act({
          kind: 'ruleSequence',
          manaCost: { generic: 2 },
          sacrificeSource: true,
          label: '{2}, Sacrifice this creature: It deals X damage divided among target creatures, where X is its power.',
          instructions: [{
            type: 'effectProgram',
            targets: [{ cardId: 'targetCard', requireCreature: true, minTargets: 1, maxTargets: 10, divideDamage: true }],
            targetCardId: 'targetCard',
            program: [{ op: 'dealDamage', amount: { powerOf: { source: true } }, target: { slot: 'targetCardId' }, source: { source: true }, divided: true }],
          }],
        }),
      },
    ],
    pt: [{ cost: 2, power: 1, toughness: 5 }, { cost: 3, power: 6, toughness: 3 }],
    arts: ['Vampire Fangs', 'Trophy Cup', 'Angry Fist'],
  },
  {
    name: 'Weird Angel Flame',
    names: ['Weird', 'Angel', 'Flame'],
    abilities: [
      {
        cost: 2,
        text: 'Heroic — Whenever you cast a spell that targets this permanent, put two +1/+1 counters on it.',
        ...trig({
          eventType: 'spell-cast',
          filterController: 'controller',
          filterTargetsSource: true,
          label: 'Heroic — Whenever you cast a spell that targets this permanent, put two +1/+1 counters on it.',
          instructions: [{ type: 'effectProgram', program: [{ op: 'addCounters', objects: { source: true }, counterType: '+1/+1', amount: 2 }] }],
        }),
      },
      { cost: 3, text: 'Protection from even mana values', ...kw(['Protection from even mana values']) },
    ],
    pt: [{ cost: 2, power: 2, toughness: 3 }, { cost: 5, power: 7, toughness: 8 }],
    arts: ['Izzet Weird', 'Angel Halo', 'Blue Flame'],
  },
  {
    name: 'Werewolf Lightning Mage',
    names: ['Werewolf', 'Lightning', 'Mage'],
    abilities: [
      {
        cost: 2,
        text: 'Landfall — Whenever a land enters under your control, put a +1/+1 counter on this permanent.',
        ...trig({
          eventType: 'permanent-entered',
          filterLand: true,
          filterController: 'controller',
          label: 'Landfall — Whenever a land enters under your control, put a +1/+1 counter on this permanent.',
          instructions: [{ type: 'effectProgram', program: [{ op: 'addCounters', objects: { source: true }, counterType: '+1/+1', amount: 1 }] }],
        }),
      },
      {
        cost: 4,
        text: 'Whenever a creature blocks this creature, that creature gets -4/-4 until end of turn.',
        ...trig({
          eventType: 'creature-blocked',
          filterSourceCardId: 'sourceCard',
          label: 'Whenever a creature blocks this creature, that creature gets -4/-4 until end of turn.',
          instructions: [{
            type: 'effectProgram',
            program: [{ op: 'modifyPT', objects: { eventBlockers: true }, power: -4, toughness: -4, duration: 'untilEndOfTurn' }],
          }],
        }),
      },
    ],
    pt: [{ cost: 2, power: 4, toughness: 1 }, { cost: 3, power: 3, toughness: 5 }],
    arts: ['Full Moon', 'Lightning Bolt', 'Wizard Hat'],
  },
  {
    name: 'Wild Ogre Bupkis',
    names: ['Wild', 'Ogre', 'Bupkis'],
    abilities: [
      {
        cost: 2,
        text: 'Whenever this creature attacks, put a +1/+1 counter on it.',
        ...trig({
          eventType: 'creatures-attacked',
          filterSourceAttacked: true,
          label: 'Whenever this creature attacks, put a +1/+1 counter on it.',
          instructions: [{ type: 'effectProgram', program: [{ op: 'addCounters', objects: { source: true }, counterType: '+1/+1', amount: 1 }] }],
        }),
      },
      {
        cost: 3,
        text: 'Metalcraft — This permanent has protection from noncreature permanents as long as you control three or more artifacts.',
        metalcraftKeywords: ['Protection from noncreature permanents'],
      },
    ],
    pt: [{ cost: 2, power: 5, toughness: 1 }, { cost: 4, power: 7, toughness: 4 }],
    arts: ['Paw Scratch', 'Ogre Club', 'Empty Box'],
  },
  {
    name: 'Wrinkly Monkey Shenanigans',
    names: ['Wrinkly', 'Monkey', 'Shenanigans'],
    abilities: [
      {
        cost: 2,
        text: "{1}: Target creature can't block this creature this turn.",
        ...act({
          kind: 'ruleSequence',
          manaCost: { generic: 1 },
          label: "{1}: Target creature can't block this creature this turn.",
          instructions: [{
            type: 'effectProgram',
            targets: [{ cardId: 'targetCard', requireCreature: true }],
            targetCardId: 'targetCard',
            program: [{ op: 'mark', mark: 'cantBlockSourceThisTurn', objects: { card: { slot: 'targetCardId' } } }],
          }],
        }),
      },
      {
        cost: 4,
        text: 'Morbid — At the beginning of each end step, if a creature died this turn and this permanent is a creature, put a -1/-1 counter on this permanent and draw a card.',
        ...trig({
          eventType: 'end-step-begins',
          label: 'Morbid — At the beginning of each end step, if a creature died this turn and this permanent is a creature, put a -1/-1 counter on this permanent and draw a card.',
          instructions: [{
            type: 'effectProgram',
            program: [{
              do: 'if',
              condition: { all: [{ creatureDiedThisTurn: true }, { matches: { source: true }, filter: { types: ['Creature'] } }] },
              then: [
                { op: 'addCounters', objects: { source: true }, counterType: '-1/-1', amount: 1 },
                { op: 'draw', players: 'you', amount: 1 },
              ],
            }],
          }],
        }),
      },
    ],
    pt: [{ cost: 2, power: 2, toughness: 4 }, { cost: 3, power: 7, toughness: 2 }],
    arts: ['Prune', 'Space Monkey', 'Banana Peel'],
  },
  {
    name: 'Yawgmoth Merfolk Soul',
    names: ['Yawgmoth', 'Merfolk', 'Soul'],
    abilities: [
      {
        cost: 2,
        text: 'When this permanent leaves the battlefield, target player discards a card.',
        ...trig({
          eventType: 'permanent-left-battlefield',
          filterSourceCardId: 'sourceCard',
          label: 'When this permanent leaves the battlefield, target player discards a card.',
          instructions: [{
            type: 'effectProgram',
            targets: [{ seatId: 'targetSeat', requirePlayer: true }],
            targetSeatId: 'targetSeat',
            program: [{ op: 'discard', player: { slot: 'targetSeatId' }, count: 1 }],
          }],
        }),
      },
      {
        cost: 5,
        text: 'When this permanent leaves the battlefield, create five 1/1 white Clown Robot artifact creature tokens.',
        ...trig({
          eventType: 'permanent-left-battlefield',
          filterSourceCardId: 'sourceCard',
          label: 'When this permanent leaves the battlefield, create five 1/1 white Clown Robot artifact creature tokens.',
          instructions: [{
            type: 'effectProgram',
            program: [{ op: 'createTokens', amount: 5, token: { name: 'Clown Robot', typeLine: 'Token Artifact Creature — Clown Robot', power: 1, toughness: 1, colors: ['W'], keywords: [] } }],
          }],
        }),
      },
    ],
    pt: [{ cost: 2, power: 3, toughness: 3 }, { cost: 4, power: 6, toughness: 5 }],
    arts: ['Yawgmoth Mask', 'Trident', 'Glowing Soul'],
  },
  {
    name: 'Zombie Cheese Magician',
    names: ['Zombie', 'Cheese', 'Magician'],
    abilities: [
      { cost: 2, text: 'First strike', ...kw(['First strike']) },
      {
        cost: 4,
        text: 'Whenever this creature deals combat damage to a player, draw that many cards.',
        ...trig({
          eventType: 'damage-dealt',
          filterSourceCardId: 'sourceCard',
          filterCombatDamage: true,
          filterPlayerDamage: true,
          label: 'Whenever this creature deals combat damage to a player, draw that many cards.',
          instructions: [{ type: 'effectProgram', program: [{ op: 'draw', players: 'you', amount: { eventAmount: true } }] }],
        }),
      },
    ],
    pt: [{ cost: 2, power: 3, toughness: 3 }, { cost: 3, power: 6, toughness: 2 }],
    arts: ['Zombie Hand', 'Cheese Wedge', 'Magic Wand'],
  },
]
