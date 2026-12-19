// Authored card definitions: w shard 4 (12 cards).
export default [
  {
    name: "Writ of Passage",
    oracleText: "Enchant creature\nWhenever enchanted creature attacks, if its power is 2 or less, it can't be blocked this turn.\nForecast — {1}{U}, Reveal this card from your hand: Target creature with power 2 or less can't be blocked this turn. (Activate only during your upkeep and only once each turn.)",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":0,"blue":1},"enchant":{"where":{"types":["Creature"]}}},"abilities":[{"kind":"triggered","trigger":"attachedCreatureAttacks","eventCondition":{"bindings":{"attacker":"eventCard"},"condition":{"compare":{"powerOf":{"card":{"binding":"attacker"}}},"is":"lte","to":2}},"effect":[{"type":"effectProgram","label":"Whenever enchanted creature attacks, if its power is 2 or less, it can't be blocked this turn.","bindings":{"attacker":"eventCard"},"program":[{"do":"if","condition":{"compare":{"powerOf":{"card":{"binding":"attacker"}}},"is":"lte","to":2},"then":[{"op":"modify","objects":{"binding":"attacker"},"addKeywords":["Can't be blocked"],"duration":"untilEndOfTurn"}]}]}]},{"kind":"forecast","cost":{"manaCost":{"generic":1,"blue":1}},"targets":[{"cardId":"targetCard","requireCreature":true,"where":{"statCompare":{"stat":"power","compare":"lte","to":2}}}],"effect":[{"type":"effectProgram","label":"Target creature with power 2 or less can't be blocked this turn.","targets":[{"cardId":"targetCard","requireCreature":true,"where":{"statCompare":{"stat":"power","compare":"lte","to":2}}}],"targetCardId":"targetCard","program":[{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"addKeywords":["Can't be blocked"],"duration":"untilEndOfTurn"}]}]}]},
  },
  {
    name: "Write into Being",
    oracleText: "Look at the top two cards of your library. Manifest one of those cards, then put the other on the top or bottom of your library. (To manifest a card, put it onto the battlefield face down as a 2/2 creature. Turn it face up any time for its mana cost if it's a creature card.)",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":2,"blue":1},"effect":[{"type":"effectProgram","label":"Look at the top two cards of your library. Manifest one of those cards, then put the other on the top or bottom of your library.","program":[{"do":"chooseObjects","chooser":"you","all":true,"bind":"looked","prompt":"The top two cards of your library.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":2}]}}},{"do":"if","condition":{"bound":"looked"},"then":[{"do":"chooseObjects","chooser":"you","min":1,"max":1,"bind":"chosen","prompt":"Choose a card to manifest.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":2,"where":{"bound":"looked"}}]}}},{"do":"chooseOption","chooser":"you","bind":"restPos","prompt":"Put the other card on top or bottom of your library?","from":{"values":[{"value":"top","label":"Top of library"},{"value":"bottom","label":"Bottom of library"}]}},{"do":"if","condition":{"chosen":"restPos","value":"top"},"then":[{"op":"digResolve","player":"you","looked":"looked","chosen":"chosen","to":"manifest","rest":"libraryTop"}],"else":[{"op":"digResolve","player":"you","looked":"looked","chosen":"chosen","to":"manifest","rest":"libraryBottom"}]}]}]}]}]},
  },
  {
    name: "Wrong Turn",
    oracleText: "Target opponent gains control of target creature. (If an attacking or blocking creature changes controllers, it's removed from combat.)",
    spellAbility: {"manaCost":{"generic":2,"blue":1},"targets":[{"seatId":"targetSeat","requirePlayer":true,"requireOpponent":true},{"cardId":"secondTargetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"Target opponent gains control of target creature. (If an attacking or blocking creature changes controllers, it's removed from combat.)","targets":[{"seatId":"targetSeat","requirePlayer":true,"requireOpponent":true},{"cardId":"secondTargetCard","requireCreature":true}],"targetSeatId":"targetSeat","secondTargetCardId":"secondTargetCard","requireAllTargets":true,"program":[{"op":"giveControl","objects":{"card":{"slot":"secondTargetCardId"}},"to":{"seat":{"slot":"targetSeatId"}}}]}]},
  },
  {
    name: "Wu Spy",
    oracleText: "When this creature enters, look at the top two cards of target player's library. Put one of them into their graveyard.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"blue":1}},"abilities":[{"kind":"triggered","trigger":"selfEnters","targets":[{"seatId":"targetSeat","requirePlayer":true}],"effect":[{"type":"effectProgram","label":"Look at the top two cards of target player's library. Put one of them into their graveyard.","targets":[{"seatId":"targetSeat","requirePlayer":true}],"targetSeatId":"targetSeat","program":[{"do":"chooseObjects","chooser":"you","all":true,"bind":"spyLooked","prompt":"The top two cards of target player's library.","from":{"cards":{"player":{"seat":{"slot":"targetSeatId"}},"zones":[{"zone":"library","top":2}]}}},{"do":"if","condition":{"bound":"spyLooked"},"then":[{"do":"chooseObjects","chooser":"you","min":1,"max":1,"bind":"spyGrave","prompt":"Put one of them into their graveyard.","from":{"cards":{"player":{"seat":{"slot":"targetSeatId"}},"zones":[{"zone":"library","top":2,"where":{"bound":"spyLooked"}}]}}},{"op":"digResolve","player":{"seat":{"slot":"targetSeatId"}},"looked":"spyLooked","chosen":"spyGrave","to":"graveyard","rest":"libraryTop"}]}]}]}]},
  },
  {
    name: "Wulfgar of Icewind Dale",
    oracleText: "Melee (Whenever this creature attacks, it gets +1/+1 until end of turn for each opponent you attacked this combat.)\nIf a creature you control attacking causes a triggered ability of a permanent you control to trigger, that ability triggers an additional time.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"red":1,"green":1}},"abilities":[{"kind":"static","additionalTriggers":{"cause":{"event":"attacks","where":{"types":["Creature"],"controller":"you"}}}}]},
  },
  {
    name: "Wumpus Aberration",
    oracleText: "Devoid (This card has no color.)\nWhen you cast this spell, if {C} wasn't spent to cast it, target opponent may put a creature card from their hand onto the battlefield.\nTrample",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"green":1}},"abilities":[{"kind":"triggered","trigger":"selfCast","eventCondition":{"bindings":{"castCard":"eventCard"},"condition":{"compare":{"manaSpent":"colorless","card":{"binding":"castCard"}},"is":"eq","to":0}},"targets":[{"seatId":"targetSeat","requirePlayer":true,"requireOpponent":true}],"effect":[{"type":"effectProgram","label":"When you cast this spell, if {C} wasn't spent to cast it, target opponent may put a creature card from their hand onto the battlefield.","targets":[{"seatId":"targetSeat","requirePlayer":true,"requireOpponent":true}],"targetSeatId":"targetSeat","program":[{"do":"if","condition":{"compare":{"manaSpent":"colorless"},"is":"eq","to":0},"then":[{"op":"bindPlayer","player":{"seat":{"slot":"targetSeatId"}},"bind":"opponent"},{"do":"chooseOption","chooser":{"binding":"opponent"},"bind":"putCard","prompt":"Wumpus Aberration: you may put a creature card from your hand onto the battlefield.","from":{"cards":{"player":{"binding":"opponent"},"zones":[{"zone":"hand","where":{"types":["Creature"]},"label":"Put","labelSuffix":"onto the battlefield"}],"decline":"Decline"}}},{"do":"if","condition":{"bound":"putCard"},"then":[{"op":"putHandPermanent","player":{"binding":"opponent"},"cardFrom":"putCard"}]}]}]}]}]},
  },
  {
    name: "Wurmquake",
    oracleText: "Corrupted — Create an X/X green Phyrexian Wurm creature token with trample and toxic 1, where X is the amount of mana spent to cast this spell. Then for each opponent with three or more poison counters, you create another one of those tokens.\nFlashback {8}{G}{G} (You may cast this card from your graveyard for its flashback cost. Then exile it.)",
    spellAbility: {"manaCost":{"generic":4,"green":2},"flashbackCost":{"generic":8,"green":2},"effect":[{"type":"effectProgram","label":"Create an X/X Phyrexian Wurm with trample and toxic 1, X = mana spent, plus one for each opponent with three or more poison counters.","program":[{"op":"createTokens","amount":{"sum":[1,{"opponentsWhere":{"compare":{"poison":"you"},"is":"gte","to":3}}]},"token":{"name":"Phyrexian Wurm","typeLine":"Token Creature — Phyrexian Wurm","power":{"manaSpent":"total"},"toughness":{"manaSpent":"total"},"colors":["G"],"keywords":["Trample","Toxic"],"keywordValues":{"Toxic":1}}}]}]},
  },
  {
    name: "Wurmskin Forger",
    oracleText: "When this creature enters, distribute three +1/+1 counters among one, two, or three target creatures.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":5,"green":2}},"abilities":[{"kind":"triggered","trigger":"selfEnters","targets":[{"cardId":"targetCard","requireCreature":true,"minTargets":1,"maxTargets":3,"divideAmount":3}],"effect":[{"type":"effectProgram","label":"When this creature enters, distribute three +1/+1 counters among one, two, or three target creatures.","targets":[{"cardId":"targetCard","requireCreature":true,"minTargets":1,"maxTargets":3,"divideAmount":3}],"targetCardId":"targetCard","program":[{"op":"addCounters","objects":{"card":{"slot":"targetCardId"}},"counterType":"+1/+1","amount":{"slot":"dividedAmount","else":3}}]}]}]},
  },
  {
    name: "Wurmweaver Coil",
    oracleText: "Enchant green creature\nEnchanted creature gets +6/+6.\n{G}{G}{G}, Sacrifice this Aura: Create a 6/6 green Wurm creature token.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":4,"green":2},"enchant":{"where":{"types":["Creature"],"hasColor":"G"}}},"abilities":[{"kind":"static","affected":"attached","power":6,"toughness":6},{"kind":"activated","cost":{"manaCost":{"generic":0,"green":3},"sacrificeSelf":true},"effect":[{"type":"effectProgram","label":"Create a 6/6 green Wurm creature token.","program":[{"op":"createTokens","amount":1,"token":{"name":"Wurm","typeLine":"Token Creature — Wurm","power":6,"toughness":6,"colors":["G"],"keywords":[],"oracleText":""}}]}]}]},
  },
  {
    name: "Wyleth, Soul of Steel",
    oracleText: "Trample\nWhenever Wyleth attacks, draw a card for each Aura and Equipment attached to it.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"red":1,"white":1}},"abilities":[{"kind":"triggered","trigger":"selfAttacks","effect":[{"type":"effectProgram","label":"Draw a card for each Aura and Equipment attached to Wyleth.","program":[{"op":"draw","players":"you","amount":{"count":{"attachedToSource":true,"anyOf":[{"subtype":"Aura"},{"subtype":"Equipment"}]}}}]}]}]},
  },
  {
    name: "Wyll, Blade of Frontiers",
    oracleText: "If you would roll one or more dice, instead roll that many dice plus one and ignore the lowest roll.\nWhenever you roll one or more dice, put a +1/+1 counter on Wyll.\nChoose a Background (You can have a Background as a second commander.)",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"red":1}},"abilities":[{"kind":"static","affectedPlayers":"you","playerEffect":{"rollsExtraDice":1}},{"kind":"triggered","trigger":"youRollDice","effect":[{"type":"effectProgram","label":"Whenever you roll one or more dice, put a +1/+1 counter on Wyll.","program":[{"op":"addCounters","objects":{"source":true},"counterType":"+1/+1","amount":1}]}]}]},
  },
  {
    name: "Wyll's Reversal",
    oracleText: "Choose target spell or ability with one or more targets. Roll a d20 and add the greatest power among creatures you control.\n1—14 | You may choose new targets for that spell or ability.\n15+ | You may choose new targets for that spell or ability. Then copy it. You may choose new targets for the copy.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":2,"red":1},"targets":[{"stackObjectId":"targetStackObjectId","zone":"stack","requireStackKinds":["spell","activatedAbility","triggeredAbility"],"requireHasTargets":true}],"effect":[{"type":"effectProgram","label":"Choose target spell or ability with one or more targets. Roll d20 + greatest power; redirect, and on 15+ copy and redirect.","targets":[{"stackObjectId":"targetStackObjectId","zone":"stack","requireStackKinds":["spell","activatedAbility","triggeredAbility"],"requireHasTargets":true}],"targetStackObjectId":"targetStackObject","program":[{"op":"p64eWyllsReversal"}]}]}]},
  },
  {
    name: "Water Gun Balloon Game",
    oracleText: "As this artifact enters, each player puts a pop! counter on \"0.\"\nWhenever a player casts a spell, move that player's pop! counter up one.\nWhenever a player's pop! counter hits \"5,\" that player creates a 5/5 pink Giant Teddy Bear creature token and resets all pop! counters to \"0.\"",
    face: {"permanentSpell":{"permanentType":"artifact","manaCost":{"generic":2}},"abilities":[{"kind":"triggered","trigger":"anyPlayerCastsAnySpell","effect":[{"type":"effectProgram","label":"Move that player's pop! counter up one. When it hits 5, that player creates a 5/5 pink Giant Teddy Bear creature token and resets all pop! counters to 0.","program":[{"op":"waterGunBalloonCast"}]}]}]},
  },
  {
    name: "Well Done",
    oracleText: "Well Done deals 5 damage to target creature. If that creature is rare or mythic rare, Well Done deals 3 damage to that creature's controller.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":2,"red":2},"targets":[{"cardId":"targetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"Well Done deals 5 damage to target creature. If that creature is rare or mythic rare, Well Done deals 3 damage to that creature's controller.","targets":[{"cardId":"targetCard","requireCreature":true}],"targetCardId":"targetCard","program":[{"op":"dealDamage","amount":5,"objects":{"card":{"slot":"targetCardId"}}},{"do":"if","condition":{"objects":{"card":{"slot":"targetCardId"}},"match":{"rarities":["rare","mythic"]}},"then":[{"do":"forEach","players":{"playerOrController":{"card":{"slot":"targetCardId"}}},"bind":"wdCtrl","body":[{"op":"dealDamage","amount":3,"targetSeatId":{"binding":"wdCtrl"}}]}]}]}]}]},
  },
  {
    name: "When Fluffy Bunnies Attack",
    oracleText: "Target creature gets -X/-X until end of turn, where X is the number of times the letter of your choice appears in that creature's name.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":3,"black":1},"targets":[{"cardId":"targetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"Target creature gets -X/-X until end of turn, where X is the number of times the letter of your choice appears in that creature's name.","targets":[{"cardId":"targetCard","requireCreature":true}],"targetCardId":"targetCard","program":[{"do":"chooseOption","chooser":"you","bind":"wfbaLetter","prompt":"Choose a letter.","from":{"values":[{"value":"A","label":"A"},{"value":"B","label":"B"},{"value":"C","label":"C"},{"value":"D","label":"D"},{"value":"E","label":"E"},{"value":"F","label":"F"},{"value":"G","label":"G"},{"value":"H","label":"H"},{"value":"I","label":"I"},{"value":"J","label":"J"},{"value":"K","label":"K"},{"value":"L","label":"L"},{"value":"M","label":"M"},{"value":"N","label":"N"},{"value":"O","label":"O"},{"value":"P","label":"P"},{"value":"Q","label":"Q"},{"value":"R","label":"R"},{"value":"S","label":"S"},{"value":"T","label":"T"},{"value":"U","label":"U"},{"value":"V","label":"V"},{"value":"W","label":"W"},{"value":"X","label":"X"},{"value":"Y","label":"Y"},{"value":"Z","label":"Z"}]}},{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"power":{"letterOccurrencesInName":{"objects":{"card":{"slot":"targetCardId"}},"boundLetter":"wfbaLetter","negate":true}},"toughness":{"letterOccurrencesInName":{"objects":{"card":{"slot":"targetCardId"}},"boundLetter":"wfbaLetter","negate":true}},"duration":"untilEndOfTurn"}]}]}]},
  },
  {
    name: "Wordmail",
    oracleText: "Enchant creature\nEnchanted creature gets +1/+1 for each word in its name.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":0,"white":1},"enchant":"creature"},"abilities":[{"kind":"static","affected":"attached","power":{"wordsInNameOf":{"attachedToSource":true}},"toughness":{"wordsInNameOf":{"attachedToSource":true}}}]},
  },
]
