// Authored card definitions: c shard 3 (178 cards).
export default [
  {
    name: "Chandra's Flame Wave",
    oracleText: "Chandra's Flame Wave deals 2 damage to target player and each creature that player controls. Search your library and/or graveyard for a card named Chandra, Flame's Fury, reveal it, and put it into your hand. If you search your library this way, shuffle.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":3,"red":2},"targets":[{"seatId":"targetSeat","requirePlayer":true}],"effect":[{"type":"effectProgram","label":"Chandra's Flame Wave deals 2 damage to target player and each creature that player controls. Search your library and/or graveyard for a card named Chandra, Flame's Fury, reveal it, and put it into you","targets":[{"seatId":"targetSeat","requirePlayer":true}],"targetSeatId":"targetSeat","program":[{"op":"dealDamage","amount":2,"targetSeatId":{"slot":"targetSeatId"}},{"do":"forEach","objects":{"all":{"types":["Creature"],"controller":{"seat":{"slot":"targetSeatId"}}}},"bind":"waveCreature","body":[{"op":"dealDamage","amount":2,"targetCardId":{"binding":"waveCreature"}}]},{"do":"chooseObjects","chooser":"you","from":{"cards":{"player":"you","zones":[{"zone":"graveyard","where":{"name":"Chandra, Flame's Fury"}}]}},"min":0,"max":1,"bind":"namedGraveyardCard","prompt":"You may put a card named Chandra, Flame's Fury from your graveyard into your hand. Choose none to search your library instead."},{"do":"if","condition":{"bound":"namedGraveyardCard"},"then":[{"do":"forEach","entries":"namedGraveyardCard","bind":"namedGraveyardEntry","body":[{"op":"moveChosenGraveyardCard","cardFrom":"namedGraveyardEntry","to":"hand"}]},{"do":"may","chooser":"you","prompt":"Also search your library (you find nothing more, then shuffle it)?","yesLabel":"Search and shuffle","noLabel":"Don't search","then":[{"op":"shuffle","players":"you"}]}],"else":[{"op":"searchLibrary","player":"you","spec":{"keyword":"Chandra's Flame Wave","searchKind":"name","searchValue":"Chandra, Flame's Fury","searchLabel":"Chandra, Flame's Fury","searchCount":1,"destination":"hand","reveal":true}}]}]}]}]},
  },
  {
    name: "Chandra's Fury",
    oracleText: "Chandra's Fury deals 4 damage to target player or planeswalker and 1 damage to each creature that player or that planeswalker's controller controls.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":4,"red":1},"targets":[{"cardId":"targetCard","seatId":"targetSeat","requirePermanent":true,"requirePlaneswalker":true}],"effect":[{"type":"effectProgram","label":"Chandra's Fury deals 4 damage to target player or planeswalker and 1 damage to each creature that player or that planeswalker's controller controls.","targets":[{"cardId":"targetCard","seatId":"targetSeat","requirePermanent":true,"requirePlaneswalker":true}],"targetCardId":"targetCard","targetSeatId":"targetSeat","program":[{"do":"if","condition":{"filled":"targetSeatId"},"then":[{"op":"bindPlayer","player":{"seat":{"slot":"targetSeatId"}},"bind":"victim"}],"else":[{"op":"bindPlayer","player":{"controllerOf":{"card":{"slot":"targetCardId"}}},"bind":"victim"}]},{"op":"dealDamage","amount":4,"targetCardId":{"slot":"targetCardId"},"targetSeatId":{"slot":"targetSeatId"}},{"do":"if","condition":{"bound":"victim"},"then":[{"do":"forEach","objects":{"all":{"types":["Creature"],"controller":{"binding":"victim"}}},"bind":"victimCreature","body":[{"op":"dealDamage","amount":1,"targetCardId":{"binding":"victimCreature"}}]}]}]}]}]},
  },
  {
    name: "Chandra's Ignition",
    oracleText: "Target creature you control deals damage equal to its power to each other creature and each opponent.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":3,"red":2},"targets":[{"cardId":"targetCard","requireCreature":true,"requireController":true}],"effect":[{"type":"effectProgram","label":"Target creature you control deals damage equal to its power to each other creature and each opponent.","targets":[{"cardId":"targetCard","requireCreature":true,"requireController":true}],"targetCardId":"targetCard","program":[{"op":"bindNumber","bind":"ignitionPower","amount":{"powerOf":{"card":{"slot":"targetCardId"}}}},{"op":"dealDamage","sourceCardId":{"slot":"targetCardId"},"amount":{"boundNumber":"ignitionPower"},"objects":{"all":{"types":["Creature"],"excludeCard":{"slot":"targetCardId"}}}},{"do":"forEach","players":"opponents","bind":"opp","body":[{"op":"dealDamage","sourceCardId":{"slot":"targetCardId"},"amount":{"boundNumber":"ignitionPower"},"targetSeatId":{"binding":"opp"}}]}]}]}]},
  },
  {
    name: "Chandra's Incinerator",
    oracleText: "This spell costs {X} less to cast, where X is the total amount of noncombat damage dealt to your opponents this turn.\nTrample\nWhenever a source you control deals noncombat damage to an opponent, this creature deals that much damage to target creature or planeswalker that player controls.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":5,"red":1},"costReductions":[{"amount":{"noncombatDamageDealtToOpponentsThisTurn":true}}]},"abilities":[{"kind":"triggered","trigger":"damageDealt","damage":{"conditions":{"sourceFilter":{"controller":"you"},"noncombatOnly":true,"recipient":{"players":"opponents"}}},"targets":[{"cardId":"targetCard","requirePermanent":true,"requireCreatureOrPlaneswalker":true,"requireControllerSeatId":"defendingSeatId"}],"effect":[{"type":"effectProgram","label":"Whenever a source you control deals noncombat damage to an opponent, this creature deals that much damage to target creature or planeswalker that player controls.","amount":"eventDamageAmount","targets":[{"cardId":"targetCard","requirePermanent":true,"requireCreatureOrPlaneswalker":true,"requireControllerSeatId":"defendingSeatId"}],"targetCardId":"targetCard","defendingSeatId":"eventTargetSeat","program":[{"op":"dealDamage","amount":{"slot":"amount"},"targetCardId":{"slot":"targetCardId"}}]}]}]},
  },
  {
    name: "Chandra's Outburst",
    oracleText: "Chandra's Outburst deals 4 damage to target player or planeswalker.\nSearch your library and/or graveyard for a card named Chandra, Bold Pyromancer, reveal it, and put it into your hand. If you search your library this way, shuffle.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":3,"red":2},"targets":[{"cardId":"targetCard","seatId":"targetSeat","requirePermanent":true,"requirePlaneswalker":true}],"effect":[{"type":"effectProgram","label":"Chandra's Outburst deals 4 damage to target player or planeswalker.\nSearch your library and/or graveyard for a card named Chandra, Bold Pyromancer, reveal it, and put it into your hand. If you search ","targets":[{"cardId":"targetCard","seatId":"targetSeat","requirePermanent":true,"requirePlaneswalker":true}],"targetCardId":"targetCard","targetSeatId":"targetSeat","program":[{"op":"dealDamage","amount":4,"targetCardId":{"slot":"targetCardId"},"targetSeatId":{"slot":"targetSeatId"}},{"do":"chooseObjects","chooser":"you","from":{"cards":{"player":"you","zones":[{"zone":"graveyard","where":{"name":"Chandra, Bold Pyromancer"}}]}},"min":0,"max":1,"bind":"namedGraveyardCard","prompt":"You may put a card named Chandra, Bold Pyromancer from your graveyard into your hand. Choose none to search your library instead."},{"do":"if","condition":{"bound":"namedGraveyardCard"},"then":[{"do":"forEach","entries":"namedGraveyardCard","bind":"namedGraveyardEntry","body":[{"op":"moveChosenGraveyardCard","cardFrom":"namedGraveyardEntry","to":"hand"}]},{"do":"may","chooser":"you","prompt":"Also search your library (you find nothing more, then shuffle it)?","yesLabel":"Search and shuffle","noLabel":"Don't search","then":[{"op":"shuffle","players":"you"}]}],"else":[{"op":"searchLibrary","player":"you","spec":{"keyword":"Chandra's Outburst","searchKind":"name","searchValue":"Chandra, Bold Pyromancer","searchLabel":"Chandra, Bold Pyromancer","searchCount":1,"destination":"hand","optionalSearch":true,"reveal":true}}]}]}]}]},
  },
  {
    name: "Chandra's Phoenix",
    oracleText: "Flying\nHaste (This creature can attack and {T} as soon as it comes under your control.)\nWhenever an opponent is dealt damage by a red instant or sorcery spell you control or by a red planeswalker you control, return this card from your graveyard to your hand.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"red":2}},"abilities":[{"kind":"triggered","trigger":"damageDealt","zone":"graveyard","damage":{"conditions":{"sourceFilter":{"anyOf":[{"types":["Instant"],"controller":"you","hasColor":"R"},{"types":["Sorcery"],"controller":"you","hasColor":"R"},{"types":["Planeswalker"],"controller":"you","hasColor":"R"}]},"recipient":{"players":"opponents"}}},"effect":[{"type":"effectProgram","label":"Whenever an opponent is dealt damage by a red instant or sorcery spell you control or by a red planeswalker you control, return this card from your graveyard to your hand.","program":[{"op":"mark","mark":"graveyardCardToHand","value":"source"}]}]}]},
  },
  {
    name: "Chandra's Pyreling",
    oracleText: "Whenever a source you control deals noncombat damage to an opponent, this creature gets +1/+0 and gains double strike until end of turn. (It deals both first-strike and regular combat damage.)",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"red":1}},"abilities":[{"kind":"triggered","trigger":"damageDealt","damage":{"conditions":{"sourceFilter":{"controller":"you"},"recipient":{"players":"opponents"},"noncombatOnly":true}},"effect":[{"type":"effectProgram","label":"This creature gets +1/+0 and gains double strike until end of turn.","program":[{"op":"modify","objects":{"source":true},"power":1,"addKeywords":["Double Strike"],"duration":"untilEndOfTurn"}]}]}]},
  },
  {
    name: "Chandra's Revolution",
    oracleText: "Chandra's Revolution deals 4 damage to target creature. Tap target land. That land doesn't untap during its controller's next untap step.",
    spellAbility: {"manaCost":{"generic":3,"red":1},"targets":[{"cardId":"targetCard","requireCreature":true},{"cardId":"secondTargetCard","requirePermanent":true,"requireLand":true}],"effect":[{"type":"effectProgram","label":"Chandra's Revolution deals 4 damage to target creature. Tap target land. That land doesn't untap during its controller's next untap step.","targets":[{"cardId":"targetCard","requireCreature":true},{"cardId":"secondTargetCard","requirePermanent":true,"requireLand":true}],"targetCardId":"targetCard","secondTargetCardId":"secondTargetCard","dropIllegalTargets":true,"program":[{"op":"dealDamage","amount":4,"targetCardId":{"slot":"targetCardId"}},{"op":"tap","objects":{"card":{"slot":"secondTargetCardId"}}},{"op":"preventUntap","objects":{"card":{"slot":"secondTargetCardId"}}}]}]},
  },
  {
    name: "Chandra's Spitfire",
    oracleText: "Flying\nWhenever an opponent is dealt noncombat damage, this creature gets +3/+0 until end of turn.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"red":1}},"abilities":[{"kind":"triggered","trigger":"damageDealt","damage":{"conditions":{"recipient":{"players":"opponents"},"noncombatOnly":true}},"effect":[{"type":"effectProgram","label":"This creature gets +3/+0 until end of turn.","program":[{"op":"modify","objects":{"source":true},"power":3,"toughness":0,"duration":"untilEndOfTurn"}]}]}]},
  },
  {
    name: "Chandra's Triumph",
    oracleText: "Chandra's Triumph deals 3 damage to target creature or planeswalker an opponent controls. Chandra's Triumph deals 5 damage instead if you control a Chandra planeswalker.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":1,"red":1},"targets":[{"cardId":"targetCard","requirePermanent":true,"requireCreatureOrPlaneswalker":true,"requireOpponentControlled":true}],"effect":[{"type":"effectProgram","label":"Chandra's Triumph deals 3 damage to target creature or planeswalker an opponent controls, or 5 damage instead if you control a Chandra planeswalker.","targets":[{"cardId":"targetCard","requirePermanent":true,"requireCreatureOrPlaneswalker":true,"requireOpponentControlled":true}],"targetCardId":"targetCard","program":[{"do":"if","condition":{"exists":{"controller":"you","types":["Planeswalker"],"subtype":"Chandra"}},"then":[{"op":"dealDamage","amount":5,"targetCardId":{"slot":"targetCardId"}}],"else":[{"op":"dealDamage","amount":3,"targetCardId":{"slot":"targetCardId"}}]}]}]}]},
  },
  {
    name: "Change of Fortune",
    oracleText: "Discard your hand, then draw a card for each card you've discarded this turn.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":3,"red":1},"effect":[{"type":"effectProgram","label":"Discard your hand, then draw a card for each card you've discarded this turn.","program":[{"op":"discardHand","player":"you"},{"op":"draw","players":"you","amount":{"thisTurn":{"event":"discarded","players":"you"}}}]}]}]},
  },
  {
    name: "Change of Heart",
    oracleText: "Buyback {3} (You may pay an additional {3} as you cast this spell. If you do, put this card into your hand as it resolves.)\nTarget creature can't attack this turn.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":0,"white":1},"buybackCost":{"generic":3},"targets":[{"cardId":"targetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"Target creature can't attack this turn.","targets":[{"cardId":"targetCard","requireCreature":true}],"targetCardId":"targetCard","program":[{"op":"mark","mark":"tapControlEffectApplied","card":{"slot":"targetCardId"},"data":{"effect":"cantAttackThisTurn"}}]}]}]},
  },
  {
    name: "Change of Plans",
    oracleText: "Each of X target creatures you control connive. You may have any number of them phase out. (To have a creature connive, draw a card, then discard a card. If you discarded a nonland card, put a +1/+1 counter on that creature. Treat phased-out permanents and anything attached to them as though they don't exist until their controller's next turn.)",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":1,"blue":1},"variableManaCost":true,"targets":[{"cardId":"targetCard","requirePermanent":true,"requireCreature":true,"requireController":true,"minTargets":0,"maxTargets":99,"maxTargetsCount":{"stackX":{"max":999}},"exactTargetsCount":true}],"effect":[{"type":"effectProgram","label":"Each of X target creatures you control connive. You may have any number of them phase out.","targets":[{"cardId":"targetCard","requirePermanent":true,"requireCreature":true,"requireController":true,"minTargets":0,"maxTargets":99,"maxTargetsCount":{"stackX":{"max":999}},"exactTargetsCount":true}],"targetCardIds":"targetCards","program":[{"op":"p64eChangeOfPlans"}]}]}]},
  },
  {
    name: "Changeling Berserker",
    oracleText: "Changeling (This card is every creature type.)\nHaste\nChampion a creature (When this enters, sacrifice it unless you exile another creature you control. When this leaves the battlefield, that card returns to the battlefield.)",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"red":1}},"abilities":[{"kind":"champion","label":"creature","filter":{"types":["Creature"],"controller":"you","another":true}}]},
  },
  {
    name: "Changeling Hero",
    oracleText: "Changeling (This card is every creature type.)\nChampion a creature (When this enters, sacrifice it unless you exile another creature you control. When this leaves the battlefield, that card returns to the battlefield.)\nLifelink (Damage dealt by this creature also causes you to gain that much life.)",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":4,"white":1}},"abilities":[{"kind":"champion","label":"Creature","filter":{"types":["Creature"],"controller":"you","another":true}}]},
  },
  {
    name: "Changeling Titan",
    oracleText: "Changeling (This card is every creature type.)\nChampion a creature (When this enters, sacrifice it unless you exile another creature you control. When this leaves the battlefield, that card returns to the battlefield.)",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":4,"green":1}},"abilities":[{"kind":"champion","label":"Creature","filter":{"types":["Creature"],"controller":"you","another":true}}]},
  },
  {
    name: "Changing Loyalty",
    oracleText: "Flash\nReplicate {2} (When you cast this spell, copy it for each time you paid its replicate cost. You may choose new targets for the copies. Copies become tokens.)\nEnchant creature\nWhen enchanted creature dies, return it to the battlefield under your control.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":1,"black":1},"enchant":"creature"},"abilities":[{"kind":"triggered","trigger":"permanentLeaves","leaves":{"destination":"graveyard","attachedBy":"aura"},"effect":[{"type":"effectProgram","bindings":{"triggeredCard":"eventCard"},"label":"When enchanted creature dies, return it to the battlefield under your control.","program":[{"op":"returnCreatureFromGraveyard","cardFrom":"triggeredCard"}]}]}]},
  },
  {
    name: "Chani, Blade of Sietch Tabr",
    oracleText: "Double strike\nYou may play an additional land on each of your turns.\nLandfall — Whenever a land you control enters, put a +1/+1 counter on target creature. If that land is a Desert, that creature gains vigilance, hexproof, and haste until end of turn.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"red":1,"green":1}},"abilities":[{"kind":"static","affectedPlayers":"you","playerEffect":{"additionalLandPlays":1}},{"kind":"triggered","trigger":"permanentEnters","enters":{"where":{"types":["Land"],"controller":"you"}},"targets":[{"cardId":"targetCard","requireCreature":true,"requirePermanent":true}],"effect":[{"type":"effectProgram","label":"Landfall — Whenever a land you control enters, put a +1/+1 counter on target creature. If that land is a Desert, that creature gains vigilance, hexproof, and haste until end of turn.","targets":[{"cardId":"targetCard","requireCreature":true,"requirePermanent":true}],"targetCardId":"targetCard","bindings":{"enteredLand":"eventCard"},"program":[{"op":"addCounters","objects":{"card":{"slot":"targetCardId"}},"counterType":"+1/+1","amount":1},{"do":"if","condition":{"objects":{"binding":"enteredLand"},"match":{"subtype":"Desert"}},"then":[{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"addKeywords":["Vigilance","Hexproof","Haste"],"duration":"untilEndOfTurn"}]}]}]}]},
  },
  {
    name: "Channel",
    oracleText: "Until end of turn, any time you could activate a mana ability, you may pay 1 life. If you do, add {C}.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":0,"green":2},"effect":[{"type":"effectProgram","label":"Until end of turn, any time you could activate a mana ability, you may pay 1 life. If you do, add {C}.","program":[{"op":"restrictPlayers","players":"you","restriction":"payLifeForColorlessMana"}]}]}]},
  },
  {
    name: "Channel Harm",
    oracleText: "Prevent all damage that would be dealt to you and permanents you control this turn by sources you don't control. If damage is prevented this way, you may have Channel Harm deal that much damage to target creature.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":5,"white":1},"targets":[{"cardId":"targetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"Prevent all damage that would be dealt to you and permanents you control this turn by sources you don't control. If damage is prevented this way, you may have Channel Harm deal that much damage to tar","targets":[{"cardId":"targetCard","requireCreature":true}],"targetCardId":"targetCard","program":[{"op":"addDamageReplacement","condition":{"source":{"controller":"opponents"},"recipient":{"players":"you","permanents":{"controller":"you"}}},"saveTarget":true,"modification":{"type":"preventThen","label":"You may have Channel Harm deal that much damage to target creature.","program":[{"do":"forEach","objects":{"binding":"savedTarget"},"bind":"tCard","body":[{"do":"may","chooser":"you","prompt":"Have Channel Harm deal that much damage to the target creature?","yesLabel":"Do it","noLabel":"Decline","then":[{"op":"dealDamage","targetCardId":{"binding":"tCard"},"amount":{"boundNumber":"prevented"}}]}]}]}}]}]}]},
  },
  {
    name: "Channeled Force",
    oracleText: "As an additional cost to cast this spell, discard X cards.\nTarget player draws X cards. Channeled Force deals X damage to up to one target creature or planeswalker.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":2,"blue":1,"red":1},"variableManaCost":true,"variableManaCostMultiplier":0,"additionalCosts":[{"discard":{"count":"X"}}],"targets":[{"seatId":"targetSeat","requirePlayer":true},{"cardId":"secondTargetCard","requirePermanent":true,"requireCreatureOrPlaneswalker":true,"minTargets":0,"maxTargets":1}],"effect":[{"type":"effectProgram","label":"Target player draws X cards.","targets":[{"seatId":"targetSeat","requirePlayer":true},{"cardId":"secondTargetCard","requirePermanent":true,"requireCreatureOrPlaneswalker":true,"minTargets":0,"maxTargets":1}],"targetSeatId":"targetSeat","program":[{"op":"draw","players":{"seat":{"slot":"targetSeatId"}},"amount":{"stackX":{"max":999}}}]},{"type":"effectProgram","label":"Channeled Force deals X damage to up to one target creature or planeswalker.","targetCardId":"secondTargetCard","program":[{"op":"dealDamage","amount":{"stackX":{"max":999}},"targetCardId":{"slot":"targetCardId"}}]}]}]},
  },
  {
    name: "Chant of Vitu-Ghazi",
    oracleText: "Convoke (Your creatures can help cast this spell. Each creature you tap while casting this spell pays for {1} or one mana of that creature's color.)\nPrevent all damage that would be dealt by creatures this turn. You gain life equal to the damage prevented this way.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":6,"white":2},"effect":[{"type":"effectProgram","label":"Prevent all damage that would be dealt by creatures this turn. You gain life equal to the damage prevented this way.","program":[{"op":"addDamageReplacement","condition":{"source":{"types":["Creature"]}},"modification":{"type":"preventThen","label":"Gain life equal to the damage prevented.","program":[{"op":"gainLife","players":"you","amount":{"boundNumber":"prevented"}}]}}]}]}]},
  },
  {
    name: "Chaos Channeler",
    oracleText: "Wild Magic Surge — Whenever this creature attacks, roll a d20.\n1—9 | Exile the top card of your library. You may play it this turn.\n10—19 | Exile the top two cards of your library. You may play them this turn.\n20 | Exile the top three cards of your library. You may play them this turn.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"red":2}},"abilities":[{"kind":"triggered","trigger":"selfAttacks","effect":[{"type":"effectProgram","label":"Wild Magic Surge — Whenever this creature attacks, roll a d20 and exile top cards of your library to play this turn.","program":[{"op":"rollDie","sides":20,"bind":"surgeRoll"},{"op":"exileFromLibrary","player":"you","amount":{"if":{"compare":{"boundNumber":"surgeRoll"},"is":"eq","to":20},"then":3,"else":{"if":{"compare":{"boundNumber":"surgeRoll"},"is":"gte","to":10},"then":2,"else":1}},"bind":"surgeExiled","bindAll":true},{"do":"if","condition":{"bound":"surgeExiled"},"then":[{"op":"grantPlayPermission","cardsFrom":"surgeExiled","permission":"play","duration":"endOfCurrentTurn"}]}]}]}]},
  },
  {
    name: "Chaos Defiler",
    oracleText: "Trample\nBattle Cannon — When this creature enters or dies, for each opponent, choose a nonland permanent that player controls. Destroy one of them chosen at random.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"black":1,"red":1}},"abilities":[{"kind":"triggered","trigger":"selfEnters","effect":[{"type":"effectProgram","label":"For each opponent, choose a nonland permanent that player controls. Destroy one of them chosen at random.","program":[{"op":"p65dChaosDefiler"}]}]},{"kind":"triggered","trigger":"selfDies","effect":[{"type":"effectProgram","label":"For each opponent, choose a nonland permanent that player controls. Destroy one of them chosen at random.","program":[{"op":"p65dChaosDefiler"}]}]}]},
  },
  {
    name: "Chaos Dragon",
    oracleText: "Flying, haste\nThis creature attacks each combat if able.\nAt the beginning of combat on your turn, each player rolls a d20. If one or more opponents had the highest result, this creature can't attack those players or planeswalkers they control this combat.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"red":2}},"abilities":[{"kind":"static","affected":"self","mustAttack":true},{"kind":"triggered","trigger":"yourBeginCombat","effect":[{"type":"effectProgram","label":"Each player rolls a d20. Chaos Dragon can't attack highest-rolling opponents or planeswalkers they control this combat.","program":[{"op":"p64dChaosDragonRoll"}]}]}]},
  },
  {
    name: "Chaos Harlequin",
    oracleText: "{R}: Exile the top card of your library. If that card is a land card, this creature gets -4/-0 until end of turn. Otherwise, this creature gets +2/+0 until end of turn.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"red":2}},"abilities":[{"kind":"activated","cost":{"manaCost":{"generic":0,"red":1}},"effect":[{"type":"effectProgram","label":"Exile the top card of your library. If that card is a land card, this creature gets -4/-0 until end of turn. Otherwise, this creature gets +2/+0 until end of turn.","program":[{"op":"exileFromLibrary","player":"you","amount":1,"bind":"harlequinExile"},{"do":"if","condition":{"cardAnywhere":{"binding":"harlequinExile"},"match":{"types":["Land"]}},"then":[{"op":"modify","objects":{"source":true},"power":-4,"duration":"untilEndOfTurn"}],"else":[{"op":"modify","objects":{"source":true},"power":2,"duration":"untilEndOfTurn"}]}]}]}]},
  },
  {
    name: "Chaos Lord",
    oracleText: "First strike\nAt the beginning of your upkeep, target opponent gains control of this creature if the number of permanents is even.\nThis creature can attack as though it had haste unless it entered this turn.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":4,"red":3}},"abilities":[{"kind":"triggered","trigger":"yourUpkeep","targets":[{"seatId":"targetSeat","requirePlayer":true,"requireOpponent":true}],"effect":[{"type":"effectProgram","label":"At the beginning of your upkeep, target opponent gains control of this creature if the number of permanents is even.","targets":[{"seatId":"targetSeat","requirePlayer":true,"requireOpponent":true}],"targetSeatId":"targetSeat","program":[{"op":"bindPlayer","player":{"seat":{"slot":"targetSeatId"}},"bind":"newController"},{"do":"if","condition":{"compare":{"count":{}},"is":"eq","to":{"times":[2,{"divide":{"count":{}},"by":2,"round":"down"}]}},"then":[{"op":"giveControl","objects":{"source":true},"to":{"binding":"newController"}}]}]}]},{"kind":"static","affected":"self","keywords":["Haste"],"condition":{"objects":{"source":true},"match":{"enteredThisTurn":false}}}]},
  },
  {
    name: "Chaos Moon",
    oracleText: "At the beginning of each upkeep, count the number of permanents. If the number is odd, until end of turn, red creatures get +1/+1 and whenever a player taps a Mountain for mana, that player adds an additional {R}. If the number is even, until end of turn, red creatures get -1/-1 and if a player taps a Mountain for mana, that Mountain produces colorless mana instead of any other type.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":3,"red":1}},"abilities":[{"kind":"triggered","trigger":"eachUpkeep","effect":[{"type":"effectProgram","label":"Count permanents; apply odd (+1/+1, extra {R}) or even (-1/-1, Mountains produce {C}) until end of turn.","program":[{"op":"p64eChaosMoon"}]}]}]},
  },
  {
    name: "Chaos Mutation",
    oracleText: "Exile any number of target creatures controlled by different players. For each creature exiled this way, its controller reveals cards from the top of their library until they reveal a creature card, puts that card onto the battlefield, then puts the rest on the bottom of their library in a random order.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":3,"blue":1,"red":1},"targets":[{"cardId":"targetCard","requireCreature":true,"minTargets":0,"maxTargets":99,"onePerController":true,"differentControllers":true}],"effect":[{"type":"effectProgram","label":"Exile any number of target creatures controlled by different players and reveal replacement creatures.","targets":[{"cardId":"targetCard","requireCreature":true,"minTargets":0,"maxTargets":99,"onePerController":true,"differentControllers":true}],"targetCardIds":"targetCards","dropIllegalTargets":true,"program":[{"op":"chaosMutationResolve","targetCardIds":{"slot":"targetCardIds"}}]}]}]},
  },
  {
    name: "Chaos Spewer",
    oracleText: "When this creature enters, you may pay {2}. If you don't, blight 2. (To blight 2, put two -1/-1 counters on a creature you control.)",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2},"hybridMana":[{"options":["black","red"]}]},"abilities":[{"kind":"triggered","trigger":"selfEnters","effect":[{"type":"effectProgram","label":"When this creature enters, you may pay {2}. If you don't, blight 2. (To blight 2, put two -1/-1 counters on a creature you control.)","program":[{"do":"payCost","payer":"you","mana":{"generic":2},"prompt":"Chaos Spewer: pay {2}? If you don't, blight 2.","payLabel":"Pay {2}","declineLabel":"Blight 2","then":[],"else":[{"do":"chooseObjects","chooser":"you","min":1,"max":1,"bind":"blighted","prompt":"Choose a creature you control to put two -1/-1 counters on.","from":{"types":["Creature"],"controller":"you"}},{"op":"addCounters","objects":{"binding":"blighted"},"counterType":"-1/-1","amount":2}]}]}]}]},
  },
  {
    name: "Chaos Warp",
    oracleText: "The owner of target permanent shuffles it into their library, then reveals the top card of their library. If it's a permanent card, they put it onto the battlefield.",
    spellAbility: {"manaCost":{"generic":2,"red":1},"targets":[{"cardId":"targetCard","requirePermanent":true}],"effect":[{"type":"effectProgram","label":"The owner of target permanent shuffles it into their library, then reveals the top card of their library. If it's a permanent card, they put it onto the battlefield.","targets":[{"cardId":"targetCard","requirePermanent":true}],"targetCardId":"targetCard","program":[{"op":"bindPlayer","player":{"ownerOf":{"card":{"slot":"targetCardId"}}},"bind":"warpOwner"},{"op":"move","objects":{"card":{"slot":"targetCardId"}},"to":"library","creature":false,"libraryPosition":"top","shuffleAfter":true},{"op":"mark","mark":"topCardsRevealed","player":{"binding":"warpOwner"},"data":{"count":1,"reason":"Dig"}},{"do":"chooseObjects","chooser":"you","all":true,"bind":"digLooked","prompt":"The top card of the library.","from":{"cards":{"player":{"binding":"warpOwner"},"zones":[{"zone":"library","top":1}]}}},{"do":"chooseObjects","chooser":"you","all":true,"bind":"digChosen","prompt":"A permanent card.","from":{"cards":{"player":{"binding":"warpOwner"},"zones":[{"zone":"library","top":1,"where":{"anyOf":[{"types":["Artifact"]},{"types":["Creature"]},{"types":["Enchantment"]},{"types":["Land"]},{"types":["Planeswalker"]},{"types":["Battle"]}],"bound":"digLooked"}}]}}},{"do":"if","condition":{"bound":"digChosen"},"then":[{"op":"digResolve","player":{"binding":"warpOwner"},"looked":"digLooked","chosen":"digChosen","to":"battlefield","rest":"libraryTop"}]}]}]},
  },
  {
    name: "Chaoslace",
    oracleText: "Target spell or permanent becomes red. (Its mana symbols remain unchanged.)",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":0,"red":1},"targets":[{"cardId":"targetCard","stackObjectId":"targetStackObjectId","requirePermanent":true,"orSpell":{}}],"effect":[{"type":"effectProgram","label":"Target spell or permanent becomes red.","targets":[{"cardId":"targetCard","stackObjectId":"targetStackObjectId","requirePermanent":true,"orSpell":{}}],"targetCardId":"targetCard","targetStackObjectId":"targetStackObject","program":[{"op":"setStackSpellColors","stackObject":{"slot":"targetStackObjectId","unchosen":"none"},"colors":["R"]},{"op":"modify","objects":{"card":{"slot":"targetCardId","unchosen":"none"}},"setColors":["R"],"duration":"permanent"}]}]}]},
  },
  {
    name: "Chaosphere",
    oracleText: "Creatures with flying can block only creatures with flying.\nCreatures without flying have reach. (They can block creatures with flying.)",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":2,"red":1}},"abilities":[{"kind":"static","affected":{"types":["Creature"],"hasKeyword":"Flying"},"cantBlockAttackers":{"types":["Creature"],"lacksKeyword":"Flying"}},{"kind":"static","affected":{"types":["Creature"],"lacksKeyword":"Flying"},"keywords":["Reach"]}]},
  },
  {
    name: "Chaotic Aether",
    oracleText: "When you encounter Chaotic Aether, each blank roll of the planar die is a {CHAOS} roll until a player planeswalks away from a plane. (Then planeswalk away from this phenomenon.)",
    face: {"abilities":[{"kind":"triggered","trigger":"planeswalkedTo","effect":[{"type":"effectProgram","label":"Each blank roll of the planar die is a {CHAOS} roll until a player planeswalks away from a plane.","program":[{"op":"setPlanarRule","rule":"chaoticAetherBlankIsChaos"}]}]}]},
  },
  {
    name: "Chaotic Backlash",
    oracleText: "Chaotic Backlash deals damage to target player equal to twice the number of white and/or blue permanents they control.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":4,"red":1},"targets":[{"seatId":"targetSeat","requirePlayer":true}],"effect":[{"type":"effectProgram","label":"Chaotic Backlash deals damage to target player equal to twice the number of white and/or blue permanents they control.","targets":[{"seatId":"targetSeat","requirePlayer":true}],"targetSeatId":"targetSeat","program":[{"op":"dealDamage","amount":{"times":[2,{"count":{"controller":{"seat":{"slot":"targetSeatId"}},"anyOf":[{"hasColor":"W"},{"hasColor":"U"}]}}]},"targetSeatId":{"slot":"targetSeatId"}}]}]}]},
  },
  {
    name: "Chaotic Goo",
    oracleText: "This creature enters with three +1/+1 counters on it.\nAt the beginning of your upkeep, you may flip a coin. If you win the flip, put a +1/+1 counter on this creature. If you lose the flip, remove a +1/+1 counter from this creature.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"red":2},"entryCounters":[{"counterType":"+1/+1","amount":3}]},"abilities":[{"kind":"triggered","trigger":"yourUpkeep","effect":[{"type":"effectProgram","label":"You may flip a coin. If you win the flip, put a +1/+1 counter on this creature. If you lose the flip, remove a +1/+1 counter from this creature.","program":[{"do":"may","chooser":"you","prompt":"Chaotic Goo: Flip a coin?","yesLabel":"Do it","noLabel":"Decline","then":[{"op":"flipCoin","bind":"gooFlip"},{"do":"if","condition":{"chosen":"gooFlip","value":"won"},"then":[{"op":"addCounters","objects":{"source":true},"counterType":"+1/+1","amount":1}],"else":[{"op":"removeCounters","objects":{"source":true},"counterType":"+1/+1","amount":1}]}]}]}]}]},
  },
  {
    name: "Chaotic Strike",
    oracleText: "Cast this spell only during combat after blockers are declared.\nFlip a coin. If you win the flip, target creature gets +1/+1 until end of turn.\nDraw a card.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":1,"red":1},"targets":[{"cardId":"targetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"Flip a coin. If you win the flip, target creature gets +1/+1 until end of turn. Draw a card.","targets":[{"cardId":"targetCard","requireCreature":true}],"targetCardId":"targetCard","program":[{"op":"flipCoin","bind":"flip"},{"do":"if","condition":{"chosen":"flip","value":"won"},"then":[{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"power":1,"toughness":1,"duration":"untilEndOfTurn"}]},{"op":"draw","players":"you","amount":1}]}],"castCondition":{"duringStep":["declareBlockers","firstStrikeDamage","combatDamage","endOfCombat"]}}]},
  },
  {
    name: "Chaotic Transformation",
    oracleText: "Exile up to one target artifact, up to one target creature, up to one target enchantment, up to one target planeswalker, and/or up to one target land. For each permanent exiled this way, its controller reveals cards from the top of their library until they reveal a card that shares a card type with it, puts that card onto the battlefield, then shuffles.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":5,"red":1},"targets":[{"cardId":"targetCard","requirePermanent":true,"requireArtifact":true,"minTargets":0,"maxTargets":1,"targetGroup":true},{"cardId":"secondTargetCard","requirePermanent":true,"requireCreature":true,"minTargets":0,"maxTargets":1,"targetGroup":true},{"cardId":"thirdTargetCard","requirePermanent":true,"requireEnchantment":true,"minTargets":0,"maxTargets":1,"targetGroup":true},{"cardId":"fourthTargetCard","requirePermanent":true,"requirePlaneswalker":true,"minTargets":0,"maxTargets":1,"targetGroup":true},{"cardId":"fifthTargetCard","requirePermanent":true,"requireLand":true,"minTargets":0,"maxTargets":1,"targetGroup":true}],"effect":[{"type":"effectProgram","label":"Exile up to one target artifact, up to one target creature, up to one target enchantment, up to one target planeswalker, and/or up to one target land. For each permanent exiled this way, its controlle","targets":[{"cardId":"targetCard","requirePermanent":true,"requireArtifact":true,"minTargets":0,"maxTargets":1,"targetGroup":true},{"cardId":"secondTargetCard","requirePermanent":true,"requireCreature":true,"minTargets":0,"maxTargets":1,"targetGroup":true},{"cardId":"thirdTargetCard","requirePermanent":true,"requireEnchantment":true,"minTargets":0,"maxTargets":1,"targetGroup":true},{"cardId":"fourthTargetCard","requirePermanent":true,"requirePlaneswalker":true,"minTargets":0,"maxTargets":1,"targetGroup":true},{"cardId":"fifthTargetCard","requirePermanent":true,"requireLand":true,"minTargets":0,"maxTargets":1,"targetGroup":true}],"targetCardId":"targetCard","secondTargetCardId":"secondTargetCard","thirdTargetCardId":"thirdTargetCard","fourthTargetCardId":"fourthTargetCard","fifthTargetCardId":"fifthTargetCard","dropIllegalTargets":true,"program":[{"op":"p65bChaoticTransformation"}]}]}]},
  },
  {
    name: "Chaplain of Alms // Chapel Shieldgeist",
    oracleText: "First strike\nWard {1} (Whenever this creature becomes the target of a spell or ability an opponent controls, counter it unless that player pays {1}.)\nDisturb {3}{W} (You may cast this card from your graveyard transformed for its disturb cost.)\n//\nFlying, first strike\nEach creature you control has ward {1}. (Whenever it becomes the target of a spell or ability an opponent controls, counter it unless that player pays {1}.)\nIf Chapel Shieldgeist would be put into a graveyard from anywhere, exile it instead.",
    faces: [{"permanentSpell":{"permanentType":"creature","manaCost":{"generic":0,"white":1},"disturb":{"generic":3,"white":1}},"catalogKeywords":["First strike","Ward"],"abilities":[]},{"permanentSpell":{"permanentType":"creature","manaCost":{"generic":0}},"catalogKeywords":["Flying","First strike"],"abilities":[{"kind":"static","affected":{"types":["Creature"],"controller":"you"},"ward":1},{"kind":"replacement","eventType":"graveyard-entry","condition":{"enteringIsSelf":true},"modification":{"type":"moveInstead","to":"exile"},"selfReplacement":true}]}],
  },
  {
    name: "Char-Rumbler",
    oracleText: "Double strike\n{R}: This creature gets +1/+0 until end of turn.",
    permanentSpell: {"speed":"sorcery","permanentType":"creature","manaCost":{"generic":2,"red":2},"instructions":[]},
    activatedAbilities: [{"kind":"ruleSequence","sacrificeSource":false,"manaCost":{"generic":0,"red":1},"tapCost":false,"instructions":[{"type":"effectProgram","label":"This creature gets +1/+0 until end of turn.","program":[{"op":"modify","objects":{"source":true},"power":1,"duration":"untilEndOfTurn"}]}]}],
  },
  {
    name: "Charforger",
    oracleText: "When this creature enters, create a 1/1 red Phyrexian Goblin creature token.\nWhenever another creature or artifact you control is put into a graveyard from the battlefield, put an oil counter on this creature.\nRemove three oil counters from this creature: Exile the top card of your library. You may play that card this turn.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"black":1,"red":1}},"abilities":[{"kind":"triggered","trigger":"selfEnters","effect":[{"type":"effectProgram","label":"When this creature enters, create a 1/1 red Phyrexian Goblin creature token.","program":[{"op":"createTokens","amount":1,"token":{"name":"Phyrexian Goblin","typeLine":"Creature — Phyrexian Goblin","power":1,"toughness":1,"colors":["R"],"keywords":[]}}]}]},{"kind":"triggered","trigger":"permanentLeaves","leaves":{"destination":"graveyard","where":{"anyOf":[{"types":["Creature"]},{"types":["Artifact"]}],"controller":"you","another":true}},"effect":[{"type":"effectProgram","label":"Whenever another creature or artifact you control is put into a graveyard from the battlefield, put an oil counter on this creature.","program":[{"op":"addCounters","objects":{"source":true},"counterType":"oil","amount":1}]}]},{"kind":"activated","cost":{"removeCounter":{"counterType":"oil","amount":3}},"effect":[{"type":"effectProgram","label":"Exile the top card of your library. You may play that card this turn.","program":[{"op":"exileTopForPlay","library":"you","permission":"play","duration":"endOfCurrentTurn","forController":true}]}]}]},
  },
  {
    name: "Charge Across the Araba",
    oracleText: "Sweep — Return any number of Plains you control to their owner's hand. Creatures you control get +1/+1 until end of turn for each Plains returned this way.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":4,"white":1},"effect":[{"type":"effectProgram","label":"Return any number of Plains you control to their owner's hand. Creatures you control get +1/+1 until end of turn for each Plains returned this way.","program":[{"do":"chooseObjects","chooser":"you","bind":"sweptPlains","min":0,"max":100,"prompt":"Return any number of Plains you control to their owner's hand.","from":{"subtype":"Plains","controller":"you"}},{"op":"move","objects":{"binding":"sweptPlains"},"to":"hand","bind":"returnedPlains"},{"op":"modify","objects":{"all":{"types":["Creature"],"controller":"you"}},"power":{"boundCards":"returnedPlains"},"toughness":{"boundCards":"returnedPlains"},"duration":"untilEndOfTurn"}]}]}]},
  },
  {
    name: "Charge of the Forever-Beast",
    oracleText: "As an additional cost to cast this spell, reveal a creature card from your hand.\nCharge of the Forever-Beast deals damage to target creature or planeswalker equal to the revealed card's power.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":2,"green":1},"additionalCosts":[{"reveal":{"filter":{"types":["Creature"]},"count":1}}],"targets":[{"cardId":"targetCard","requirePermanent":true,"where":{"anyOf":[{"types":["Creature"]},{"types":["Planeswalker"]}]}}],"effect":[{"type":"effectProgram","label":"Charge of the Forever-Beast deals damage to target creature or planeswalker equal to the revealed card's power.","targets":[{"cardId":"targetCard","requirePermanent":true,"where":{"anyOf":[{"types":["Creature"]},{"types":["Planeswalker"]}]}}],"targetCardId":"targetCard","program":[{"op":"dealDamage","amount":{"paidCostTotal":{"kind":"reveal","stat":"power"}},"targetCardId":{"slot":"targetCardId"}}]}]}]},
  },
  {
    name: "Charge of the Mites",
    oracleText: "Choose one —\n• Charge of the Mites deals damage equal to the number of creatures you control to target creature or planeswalker.\n• Create two 1/1 colorless Phyrexian Mite artifact creature tokens with toxic 1 and \"This token can't block.\" (Players dealt combat damage by them also get a poison counter.)",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":2,"white":1},"effect":[],"modes":[{"label":"Charge of the Mites deals damage equal to the number of creatures you control to target creature or planeswalker.","targets":[{"cardId":"targetCard","requirePermanent":true,"where":{"anyTypes":["Creature","Planeswalker"]}}],"effect":[{"type":"effectProgram","label":"Charge of the Mites deals damage equal to the number of creatures you control to target creature or planeswalker.","targets":[{"cardId":"targetCard","requirePermanent":true,"where":{"anyTypes":["Creature","Planeswalker"]}}],"targetCardId":"targetCard","program":[{"op":"dealDamage","amount":{"count":{"types":["Creature"],"controller":"you"}},"targetCardId":{"slot":"targetCardId"}}]}]},{"label":"Create two 1/1 colorless Phyrexian Mite artifact creature tokens with toxic 1 and \"This token can't block.\"","effect":[{"type":"effectProgram","label":"Create two 1/1 colorless Phyrexian Mite artifact creature tokens with toxic 1 and \"This token can't block.\"","program":[{"op":"createTokens","amount":2,"token":{"name":"Phyrexian Mite","typeLine":"Artifact Creature — Phyrexian Mite","power":1,"toughness":1,"colors":[],"keywords":["Toxic","Can't block"],"keywordValues":{"Toxic":1}}}]}]}]}]},
  },
  {
    name: "Charging Cinderhorn",
    oracleText: "Haste\nAt the beginning of each player's end step, if no creatures attacked this turn, put a fury counter on this creature. Then this creature deals damage equal to the number of fury counters on it to that player.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"red":1}},"abilities":[{"kind":"triggered","trigger":"eachEndStep","condition":{"fact":"noCreatureAttackedThisTurn"},"effect":[{"type":"effectProgram","bindings":{"endingPlayer":"eventPlayer"},"label":"If no creatures attacked this turn, put a fury counter on this creature, then it deals damage equal to its fury counters to that player.","program":[{"op":"addCounters","objects":{"source":true},"counterType":"fury","amount":1},{"do":"forEach","players":{"binding":"endingPlayer"},"bind":"damaged","body":[{"op":"dealDamage","amount":{"counters":"fury","of":{"lookup":"battlefieldOrSnapshot"}},"targetSeatId":{"binding":"damaged"}}]}]}]}]},
  },
  {
    name: "Charging Hooligan",
    oracleText: "Whenever this creature attacks, it gets +1/+0 until end of turn for each attacking creature. If a Rat is attacking, this creature gains trample until end of turn.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"red":1}},"abilities":[{"kind":"triggered","trigger":"selfAttacks","effect":[{"type":"effectProgram","label":"This creature gets +1/+0 until end of turn for each attacking creature. If a Rat is attacking, this creature gains trample until end of turn.","program":[{"op":"modify","objects":{"source":true},"power":{"count":{"types":["Creature"],"attacking":true}},"duration":"untilEndOfTurn"},{"do":"if","condition":{"exists":{"subtype":"Rat","attacking":true}},"then":[{"op":"modify","objects":{"source":true},"addKeywords":["Trample"],"duration":"untilEndOfTurn"}]}]}]}]},
  },
  {
    name: "Charging Tuskodon",
    oracleText: "Trample\nIf this creature would deal combat damage to a player, it deals double that damage to that player instead.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"red":2}},"abilities":[{"kind":"replacement","eventType":"damage","condition":{"sourceIsSelf":true,"combatDamage":true,"toPlayer":true},"modification":{"type":"multiplyAmount","amount":2}}]},
  },
  {
    name: "Charging War Boar",
    oracleText: "Haste (This creature can attack and {T} as soon as it comes under your control.)\nAs long as you control a Domri planeswalker, this creature gets +1/+1 and has trample. (It can deal excess damage to the player or planeswalker it's attacking.)",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"red":1,"green":1}},"abilities":[{"kind":"static","affected":"self","condition":{"exists":{"types":["Planeswalker"],"subtype":"Domri","controller":"you"}},"power":1,"toughness":1,"keywords":["Trample"]}]},
  },
  {
    name: "Charisma",
    oracleText: "Enchant creature\nWhenever enchanted creature deals damage to a creature, gain control of the other creature for as long as this Aura remains on the battlefield.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"blue":3},"enchant":"creature"},"abilities":[{"kind":"triggered","trigger":"attachedCreatureDamagesCreature","effect":[{"type":"effectProgram","label":"Whenever enchanted creature deals damage to a creature, gain control of the other creature for as long as this Aura remains on the battlefield.","bindings":{"damaged":"eventTargetCard"},"program":[{"op":"gainControlWhileSource","whileSourceOnBattlefield":true,"objects":{"binding":"damaged"}}]}]}]},
  },
  {
    name: "Charismatic Conqueror",
    oracleText: "Vigilance\nWhenever an artifact or creature an opponent controls enters untapped, they may tap that permanent. If they don't, you create a 1/1 white Vampire creature token with lifelink.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"white":1}},"abilities":[{"kind":"triggered","trigger":"permanentEnters","enters":{"where":{"anyTypes":["Artifact","Creature"],"controller":"opponents","tapped":false}},"effect":[{"type":"effectProgram","label":"Whenever an artifact or creature an opponent controls enters untapped, they may tap that permanent. If they don't, you create a 1/1 white Vampire creature token with lifelink.","bindings":{"entered":"eventCard","theirs":"eventPlayer"},"program":[{"do":"may","chooser":{"binding":"theirs"},"prompt":"Charismatic Conqueror: tap that permanent?","yesLabel":"Tap it","noLabel":"Don't tap it","then":[{"op":"tap","objects":{"binding":"entered"}}],"else":[{"op":"createTokens","amount":1,"token":{"name":"Vampire","typeLine":"Token Creature — Vampire","colors":["W"],"power":1,"toughness":1,"keywords":["Lifelink"]}}]}]}]}]},
  },
  {
    name: "Charitable Levy",
    oracleText: "Noncreature spells cost {1} more to cast.\nWhenever a player casts a noncreature spell, put a collection counter on this enchantment. Then if there are three or more collection counters on it, sacrifice it. If you do, draw a card, then you may search your library for a Plains card, put it onto the battlefield tapped, then shuffle.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":1,"white":1}},"abilities":[{"kind":"static","spellCostIncrease":{"spellType":"noncreature","generic":1,"scope":"all"}},{"kind":"triggered","trigger":"spellCast","cast":{"caster":"any","where":{"not":{"types":["Creature"]}}},"effect":[{"type":"effectProgram","label":"Whenever a player casts a noncreature spell, put a collection counter on this enchantment. Then if there are three or more collection counters on it, sacrifice it. If you do, draw a card, then you may","program":[{"op":"addCounters","objects":{"source":true},"counterType":"collection","amount":1},{"do":"if","condition":{"compare":{"counters":"collection","of":{"lookup":"battlefieldOrSnapshot"}},"is":"gte","to":3},"then":[{"op":"sacrifice","objects":{"source":true},"bind":"levied"},{"do":"if","condition":{"compare":{"boundCards":"levied"},"is":"gte","to":1},"then":[{"op":"draw","players":"you","amount":1},{"do":"may","chooser":"you","prompt":"Search your library for a Plains card?","yesLabel":"Do it","noLabel":"Decline","then":[{"op":"searchLibrary","player":"you","spec":{"keyword":"Charitable Levy","searchKind":"filter","searchValue":"{\"subtype\":\"Plains\"}","searchLabel":"Plains card","searchCount":1,"destination":"battlefieldTapped"}}]}]}]}]}]}]},
  },
  {
    name: "Charm Peddler",
    oracleText: "{W}, {T}, Discard a card: The next time a source of your choice would deal damage to target creature this turn, prevent that damage.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":0,"white":1}},"abilities":[{"kind":"activated","cost":{"manaCost":{"generic":0,"white":1},"tap":true,"discardCostCount":1},"targets":[{"cardId":"targetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"The next time a source of your choice would deal damage to target creature this turn, prevent that damage.","targets":[{"cardId":"targetCard","requireCreature":true}],"targetCardId":"targetCard","program":[{"do":"chooseOption","chooser":"you","bind":"chosenSource","prompt":"Choose a source of damage.","from":{"damageSources":true}},{"op":"addDamageReplacement","sourceFrom":"chosenSource","toObject":{"card":{"slot":"targetCardId"}},"once":true,"modification":{"type":"prevent"}}]}]}]},
  },
  {
    name: "Charmbreaker Devils",
    oracleText: "At the beginning of your upkeep, return an instant or sorcery card at random from your graveyard to your hand.\nWhenever you cast an instant or sorcery spell, this creature gets +4/+0 until end of turn.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":5,"red":1}},"abilities":[{"kind":"triggered","trigger":"yourUpkeep","effect":[{"type":"effectProgram","label":"Return an instant or sorcery card at random from your graveyard to your hand.","program":[{"do":"chooseObjects","chooser":"you","random":true,"min":1,"max":1,"bind":"randomSpell","prompt":"An instant or sorcery card at random from your graveyard.","from":{"cards":{"player":"you","zones":[{"zone":"graveyard","where":{"anyTypes":["Instant","Sorcery"]}}]}}},{"do":"forEach","entries":"randomSpell","bind":"returnedSpell","body":[{"op":"moveChosenGraveyardCard","cardFrom":"returnedSpell","to":"hand"}]}]}]},{"kind":"triggered","trigger":"youCastInstantOrSorcery","effect":[{"type":"effectProgram","label":"This creature gets +4/+0 until end of turn.","program":[{"op":"modify","objects":{"source":true},"power":4,"toughness":0,"duration":"untilEndOfTurn"}]}]}]},
  },
  {
    name: "Charmed Clothier",
    oracleText: "Flying\nWhen this creature enters, create a Royal Role token attached to another target creature you control. (If you control another Role on it, put that one into the graveyard. Enchanted creature gets +1/+1 and has ward {1}.)",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":4,"white":1}},"abilities":[{"kind":"triggered","trigger":"selfEnters","targets":[{"cardId":"targetCard","requireCreature":true,"requireController":true,"excludeSourceCard":true}],"effect":[{"type":"effectProgram","label":"Create a Royal Role token attached to another target creature you control.","targets":[{"cardId":"targetCard","requireCreature":true,"requireController":true,"excludeSourceCard":true}],"targetCardId":"targetCard","program":[{"op":"createTokens","amount":1,"bind":"createdRole","token":{"name":"Royal Role","typeLine":"Token Enchantment — Aura Role","colors":[],"keywords":[],"oracleText":"Enchant creature\nEnchanted creature gets +1/+1 and has ward {1}. (Whenever this creature becomes the target of a spell or ability an opponent controls, counter it unless that player pays {1}.)"}},{"op":"attach","equipment":{"binding":"createdRole"},"to":{"card":{"slot":"targetCardId"}}}]}]}]},
  },
  {
    name: "Charmed Griffin",
    oracleText: "Flying\nWhen this creature enters, each other player may put an artifact or enchantment card onto the battlefield from their hand.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"white":1}},"abilities":[{"kind":"triggered","trigger":"selfEnters","effect":[{"type":"effectProgram","label":"When this creature enters, each other player may put an artifact or enchantment card onto the battlefield from their hand.","program":[{"do":"forEach","players":"opponents","bind":"other","body":[{"do":"chooseOption","chooser":{"binding":"other"},"bind":"griffinCard","prompt":"Charmed Griffin: you may put an artifact or enchantment card from your hand onto the battlefield.","from":{"cards":{"player":{"binding":"other"},"zones":[{"zone":"hand","where":{"anyTypes":["Artifact","Enchantment"]},"label":"Put","labelSuffix":"onto the battlefield"}],"decline":"Decline"}}},{"do":"if","condition":{"bound":"griffinCard"},"then":[{"op":"putHandPermanent","player":{"binding":"other"},"cardFrom":"griffinCard"}]}]}]}]}]},
  },
  {
    name: "Charmed Stray",
    oracleText: "Lifelink\nWhen this creature enters, put a +1/+1 counter on each other creature you control named Charmed Stray.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":0,"white":1}},"abilities":[{"kind":"triggered","trigger":"selfEnters","effect":[{"type":"effectProgram","label":"Put a +1/+1 counter on each other creature you control named Charmed Stray.","program":[{"op":"addCounters","objects":{"all":{"types":["Creature"],"controller":"you","another":true,"name":"Charmed Stray"}},"counterType":"+1/+1","amount":1}]}]}]},
  },
  {
    name: "Charming Scoundrel",
    oracleText: "Haste\nWhen this creature enters, choose one —\n• Discard a card, then draw a card.\n• Create a Treasure token.\n• Create a Wicked Role token attached to target creature you control.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"red":1}},"abilities":[{"kind":"triggered","trigger":"selfEnters","modes":[{"label":"Discard a card, then draw a card.","effect":[{"type":"effectProgram","label":"Discard a card, then draw a card.","program":[{"op":"discard","player":"you","count":1},{"op":"draw","players":"you","amount":1}]}]},{"label":"Create a Treasure token.","effect":[{"type":"effectProgram","label":"Create a Treasure token.","program":[{"op":"createTokens","amount":1,"token":{"name":"Treasure","typeLine":"Token Artifact — Treasure","colors":[],"keywords":[],"oracleText":"{T}, Sacrifice this token: Add one mana of any color."}}]}]},{"label":"Create a Wicked Role token attached to target creature you control.","targets":[{"cardId":"targetCard","requireCreature":true,"requireController":true}],"effect":[{"type":"effectProgram","label":"Create a Wicked Role token attached to target creature you control.","targets":[{"cardId":"targetCard","requireCreature":true,"requireController":true}],"targetCardId":"targetCard","program":[{"op":"createTokens","amount":1,"token":{"name":"Wicked Role","typeLine":"Token Enchantment — Aura Role","colors":[],"keywords":[],"oracleText":"Enchant creature\nEnchanted creature gets +1/+1.\nWhen this Aura is put into a graveyard from the battlefield, each opponent loses 1 life."},"bind":"createdRole"},{"op":"attach","equipment":{"binding":"createdRole"},"to":{"card":{"slot":"targetCardId"}}}]}]}],"effect":[]}]},
  },
  {
    name: "Charnel Serenade",
    oracleText: "Surveil 3, then return a creature card from your graveyard to the battlefield with a finality counter on it. Exile Charnel Serenade with three time counters on it.\nSuspend 3—{2}{B} (Rather than cast this card from your hand, you may pay {2}{B} and exile it with three time counters on it. At the beginning of your upkeep, remove a time counter. When the last is removed, you may cast it without paying its mana cost.)",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":4,"black":2},"catalogKeywords":["Suspend"],"effect":[{"type":"effectProgram","label":"Surveil 3, then return a creature card from your graveyard to the battlefield with a finality counter on it. Exile Charnel Serenade with three time counters on it.","program":[{"op":"inspectLibrary","player":"you","mode":"surveil","count":3}]},{"type":"effectProgram","program":[{"do":"chooseObjects","chooser":"you","prompt":"Choose a creature card in your graveyard to return with a finality counter.","from":{"cards":{"player":"you","zones":[{"zone":"graveyard","where":{"types":["Creature"],"enterableFromGraveyard":true}}]}},"count":1,"bind":"returned"},{"do":"if","condition":{"bound":"returned"},"then":[{"op":"returnCreatureFromGraveyard","cardFrom":"returned","finality":true}]},{"op":"moveResolvingSpell","to":"exile","timeCounters":3}]}]}]},
  },
  {
    name: "Charnel Troll",
    oracleText: "Trample\nAt the beginning of your upkeep, exile a creature card from your graveyard. If you do, put a +1/+1 counter on this creature. Otherwise, sacrifice it.\n{B}{G}, Discard a creature card: Put a +1/+1 counter on this creature.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"black":1,"green":1}},"abilities":[{"kind":"triggered","trigger":"yourUpkeep","effect":[{"type":"effectProgram","label":"Exile a creature card from your graveyard. If you do, put a +1/+1 counter on this creature. Otherwise, sacrifice it.","program":[{"do":"chooseObjects","chooser":"you","min":1,"max":1,"bind":"chosenCreature","prompt":"Charnel Troll: Exile a creature card from your graveyard.","from":{"cards":{"player":"you","zones":[{"zone":"graveyard","where":{"types":["Creature"]}}]}}},{"do":"if","condition":{"bound":"chosenCreature"},"then":[{"do":"forEach","entries":"chosenCreature","bind":"gyEntry","body":[{"op":"exileGraveyardCard","cardFrom":"gyEntry","bind":"exiledCreature"}]},{"do":"if","condition":{"bound":"exiledCreature"},"then":[{"op":"addCounters","objects":{"source":true},"counterType":"+1/+1","amount":1}],"else":[{"op":"sacrifice","objects":{"source":true}}]}],"else":[{"op":"sacrifice","objects":{"source":true}}]}]}]},{"kind":"activated","cost":{"manaCost":{"generic":0,"black":1,"green":1}},"costParts":[{"discard":{"filter":{"types":["Creature"]},"count":1}}],"effect":[{"type":"effectProgram","label":"Put a +1/+1 counter on this creature.","program":[{"op":"addCounters","objects":{"source":true},"counterType":"+1/+1","amount":1}]}]}]},
  },
  {
    name: "Charred Foyer // Warped Space",
    oracleText: "At the beginning of your upkeep, exile the top card of your library. You may play it this turn.\n(You may cast either half. That door unlocks on the battlefield. As a sorcery, you may pay the mana cost of a locked door to unlock it.)\n//\nOnce each turn, you may pay {0} rather than pay the mana cost for a spell you cast from exile.\n(You may cast either half. That door unlocks on the battlefield. As a sorcery, you may pay the mana cost of a locked door to unlock it.)",
    faces: [{"abilities":[{"kind":"triggered","trigger":"yourUpkeep","effect":[{"type":"effectProgram","label":"At the beginning of your upkeep, exile the top card of your library. You may play it this turn.","program":[{"op":"exileTopForPlay","library":"you","permission":"play","amount":1,"duration":"endOfCurrentTurn"}]}]}]},{"abilities":[{"kind":"static","affectedPlayers":"you","playerEffect":{"castWithoutPayingManaCost":{"cards":{},"fromZones":["exile"],"oncePerTurn":true}}}]}],
  },
  {
    name: "Charred Graverobber",
    oracleText: "When this creature enters, return target outlaw card from your graveyard to your hand.\nEscape—{3}{B}{B}, Exile four other cards from your graveyard. (You may cast this card from your graveyard for its escape cost.)\nThis creature escapes with a +1/+1 counter on it.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"black":1},"entryCounters":[{"counterType":"+1/+1","amount":1,"ifCastFrom":"escape"}],"escape":{"generic":3,"black":2},"escapeExileCount":4},"abilities":[{"kind":"triggered","trigger":"selfEnters","targets":[{"cardId":"targetCard","zone":"graveyard","requireController":true,"where":{"anyOf":[{"creatureType":"Assassin"},{"creatureType":"Mercenary"},{"creatureType":"Pirate"},{"creatureType":"Rogue"},{"creatureType":"Warlock"}]}}],"effect":[{"type":"effectProgram","label":"Return target outlaw card from your graveyard to your hand.","targets":[{"cardId":"targetCard","zone":"graveyard","requireController":true,"where":{"anyOf":[{"creatureType":"Assassin"},{"creatureType":"Mercenary"},{"creatureType":"Pirate"},{"creatureType":"Rogue"},{"creatureType":"Warlock"}]}}],"targetCardId":"targetCard","program":[{"op":"moveGraveyardCard","card":{"slot":"targetCardId"},"to":"hand"}]}]}]},
  },
  {
    name: "Chart a Course",
    oracleText: "Draw two cards. Then discard a card unless you attacked this turn.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":1,"blue":1},"effect":[{"type":"effectProgram","label":"Draw two cards. Then discard a card unless you attacked this turn.","program":[{"op":"draw","players":"you","amount":2},{"do":"if","condition":{"not":{"fact":"attackedThisTurn"}},"then":[{"op":"discard","player":"you","count":1}]}]}]}]},
  },
  {
    name: "Chatterfang, Squirrel General",
    oracleText: "Forestwalk (This creature can't be blocked as long as defending player controls a Forest.)\nIf one or more tokens would be created under your control, those tokens plus that many 1/1 green Squirrel creature tokens are created instead.\n{B}, Sacrifice X Squirrels: Target creature gets +X/-X until end of turn.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"green":1}},"abilities":[{"kind":"replacement","eventType":"token-creation","affects":"controller","modification":{"type":"addBonusToken","token":{"name":"Squirrel","typeLine":"Token Creature — Squirrel","power":1,"toughness":1,"colors":["G"],"keywords":[]},"amount":"createdCount"}},{"kind":"activated","cost":{"manaCost":{"generic":0,"black":1},"manaX":true,"xMultiplier":0},"costParts":[{"sacrifice":{"filter":{"subtype":"Squirrel"},"count":"X"}}],"targets":[{"cardId":"targetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"Target creature gets +X/-X until end of turn.","targets":[{"cardId":"targetCard","requireCreature":true}],"targetCardId":"targetCard","program":[{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"power":{"stackX":{"max":999}},"toughness":{"times":[-1,{"stackX":{"max":999}}]},"duration":"untilEndOfTurn"}]}]}]},
  },
  {
    name: "Check for Traps",
    oracleText: "Target opponent reveals their hand. You choose a nonland card from it. Exile that card. If an instant card or a card with flash is exiled this way, they lose 1 life. Otherwise, you lose 1 life.",
    spellAbility: {"manaCost":{"generic":1,"black":1},"targets":[{"seatId":"targetSeat","requirePlayer":true,"requireOpponent":true}],"effect":[{"type":"effectProgram","label":"Target opponent reveals their hand. You choose a nonland card from it. Exile that card. If an instant card or a card with flash is exiled this way, they lose 1 life. Otherwise, you lose 1 life.","targets":[{"seatId":"targetSeat","requirePlayer":true,"requireOpponent":true}],"targetSeatId":"targetSeat","program":[{"op":"mark","mark":"handRevealed","player":{"seat":{"slot":"targetSeatId"}}},{"do":"chooseObjects","chooser":"you","min":1,"max":1,"bind":"exiled","prompt":"Choose a nonland card to exile.","from":{"cards":{"player":{"seat":{"slot":"targetSeatId"}},"zones":[{"zone":"hand","where":{"not":{"types":["Land"]}}}]}}},{"op":"moveAllCards","players":{"seat":{"slot":"targetSeatId"}},"zones":["hand"],"where":{"bound":"exiled"},"to":"exile"},{"do":"if","condition":{"compare":{"boundCards":"exiled","where":{"anyOf":[{"types":["Instant"]},{"hasKeyword":"Flash"}]}},"is":"gt","to":0},"then":[{"op":"loseLife","players":{"seat":{"slot":"targetSeatId"}},"amount":1}],"else":[{"op":"loseLife","players":"you","amount":1}]}]}]},
  },
  {
    name: "Cheering Crowd",
    oracleText: "At the beginning of each player's first main phase, that player may put a +1/+1 counter on this creature. If they do, they add {C} for each counter on it.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1},"hybridMana":[{"options":["red","green"]}]},"abilities":[{"kind":"triggered","trigger":"eachPrecombatMain","effect":[{"type":"effectProgram","bindings":{"mainPlayer":"eventPlayer"},"label":"At the beginning of each player's first main phase, that player may put a +1/+1 counter on this creature. If they do, they add {C} for each counter on it.","program":[{"do":"forEach","players":{"binding":"mainPlayer"},"bind":"player","body":[{"do":"may","chooser":{"binding":"player"},"prompt":"Cheering Crowd: put a +1/+1 counter on it and add {C} for each counter on it?","yesLabel":"Do it","noLabel":"Decline","then":[{"op":"addCounters","objects":{"source":true},"counterType":"+1/+1","amount":1},{"op":"addMana","player":{"binding":"player"},"color":"colorless","amount":{"counters":"+1/+1","of":{"lookup":"battlefieldOrSnapshot"}}}]}]}]}]}]},
  },
  {
    name: "Cheering Fanatic",
    oracleText: "Whenever this creature attacks, choose a card name. Spells with the chosen name cost {1} less to cast this turn.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"red":1}},"abilities":[{"kind":"triggered","trigger":"selfAttacks","effect":[{"type":"effectProgram","label":"Whenever this creature attacks, choose a card name. Spells with the chosen name cost {1} less to cast this turn.","program":[{"do":"chooseName","chooser":"you","nameKind":"cardName","bind":"chosenName","prompt":"Choose a card name."},{"op":"changeSpellCosts","players":"all","change":"reduce","amount":1,"spells":{"nameFrom":"chosenName"}}]}]}]},
  },
  {
    name: "Chef's Kiss",
    oracleText: "Gain control of target spell that targets only a single permanent or player. Copy it, then reselect the targets at random for the spell and the copy. The new targets can't be you or a permanent you control.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":1,"red":2},"targets":[{"stackObjectId":"targetStackObjectId","zone":"stack","requireStackKinds":["spell"],"requireSingleTarget":true,"requireSinglePermanentOrPlayerTarget":true}],"effect":[{"type":"effectProgram","label":"Gain control of target spell targeting a single permanent or player, copy it, and reselect targets at random excluding you and permanents you control.","targets":[{"stackObjectId":"targetStackObjectId","zone":"stack","requireStackKinds":["spell"],"requireSingleTarget":true,"requireSinglePermanentOrPlayerTarget":true}],"targetStackObjectId":"targetStackObject","program":[{"op":"p65aChefsKiss","stackObject":{"slot":"targetStackObjectId"}}]}]}]},
  },
  {
    name: "Chekov and McCoy",
    oracleText: "Whenever you put one or more +1/+1 counters on Chekov and McCoy, you may draw that many cards. Do this only once each turn.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"green":1,"blue":1}},"abilities":[{"kind":"triggered","trigger":"youPutCounters","putCounters":{"by":"you","on":"permanent","where":{"isSource":true},"counterType":"+1/+1","together":true},"effect":[{"type":"effectProgram","amount":"eventDamageAmount","label":"Whenever you put one or more +1/+1 counters on Chekov and McCoy, you may draw that many cards. Do this only once each turn.","program":[{"do":"may","chooser":"you","oncePerTurn":true,"prompt":"Chekov and McCoy: draw cards equal to the number of +1/+1 counters put on it?","yesLabel":"Draw","noLabel":"Decline","then":[{"op":"draw","players":"you","amount":{"slot":"amount","else":0}}]}]}]}]},
  },
  {
    name: "Chemister's Trick",
    oracleText: "Target creature you don't control gets -2/-0 until end of turn and attacks this turn if able.\nOverload {3}{U}{R} (You may cast this spell for its overload cost. If you do, change \"target\" in its text to \"each.\")",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":0,"blue":1,"red":1},"overloadCost":{"generic":3,"blue":1,"red":1},"catalogKeywords":["Overload"],"targets":[{"cardId":"targetCard","requireCreature":true,"requireOpponentControlled":true}],"effect":[{"type":"effectProgram","label":"Target creature you don't control gets -2/-0 until end of turn and attacks this turn if able.","targets":[{"cardId":"targetCard","requireCreature":true,"requireOpponentControlled":true}],"targetCardId":"targetCard","program":[{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"power":-2,"duration":"untilEndOfTurn"},{"op":"combatRequirement","objects":{"card":{"slot":"targetCardId"}},"requirement":"mustAttack","duration":"untilEndOfTurn"}]}]}]},
  },
  {
    name: "Cherished Hatchling",
    oracleText: "When this creature dies, you may cast Dinosaur spells this turn as though they had flash, and whenever you cast a Dinosaur spell this turn, it gains \"When this creature enters, you may have it fight another target creature.\"",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"green":1}},"abilities":[{"kind":"triggered","trigger":"selfDies","effect":[{"type":"effectProgram","label":"Grant flash and ETB fight trigger to Dinosaur spells you cast this turn.","program":[{"op":"p64aCherishedHatchling"}]}]}]},
  },
  {
    name: "Chevill, Bane of Monsters",
    oracleText: "Deathtouch\nAt the beginning of your upkeep, if your opponents control no permanents with bounty counters on them, put a bounty counter on target creature or planeswalker an opponent controls.\nWhenever a permanent an opponent controls with a bounty counter on it dies, you gain 3 life and draw a card.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"black":1,"green":1}},"abilities":[{"kind":"triggered","trigger":"yourUpkeep","condition":{"not":{"exists":{"controller":"opponents","counters":{"type":"bounty","count":{"gte":1}}}}},"targets":[{"cardId":"targetCard","requirePermanent":true,"requireCreatureOrPlaneswalker":true,"requireOpponentControlled":true}],"effect":[{"type":"effectProgram","label":"At the beginning of your upkeep, if your opponents control no permanents with bounty counters on them, put a bounty counter on target creature or planeswalker an opponent controls.","targets":[{"cardId":"targetCard","requirePermanent":true,"requireCreatureOrPlaneswalker":true,"requireOpponentControlled":true}],"targetCardId":"targetCard","program":[{"op":"addCounters","objects":{"card":{"slot":"targetCardId"}},"counterType":"bounty","amount":1}]}]},{"kind":"triggered","trigger":"permanentLeaves","leaves":{"destination":"graveyard","where":{"controller":"opponents","counters":{"type":"bounty","count":{"gte":1}}}},"effect":[{"type":"effectProgram","label":"Whenever a permanent an opponent controls with a bounty counter on it dies, you gain 3 life and draw a card.","program":[{"op":"gainLife","players":"you","amount":3},{"op":"draw","players":"you","amount":1}]}]}]},
  },
  {
    name: "Chicken Egg",
    oracleText: "At the beginning of your upkeep, roll a six-sided die. If you roll a 6, sacrifice this creature and create a 4/4 red Giant Bird creature token.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"red":1}},"abilities":[{"kind":"triggered","trigger":"yourUpkeep","effect":[{"type":"effectProgram","label":"Roll a six-sided die. If you roll a 6, sacrifice this creature and create a 4/4 red Giant Bird creature token.","program":[{"op":"rollDie","sides":6,"bind":"eggRoll"},{"do":"if","condition":{"compare":{"boundNumber":"eggRoll"},"is":"eq","to":6},"then":[{"op":"sacrifice","objects":{"source":true}},{"op":"createTokens","amount":1,"token":{"name":"Giant Bird","typeLine":"Token Creature — Giant Bird","power":4,"toughness":4,"colors":["R"],"keywords":[]}}]}]}]}]},
  },
  {
    name: "Chicken Troupe",
    oracleText: "Ward {2} (Whenever this creature becomes the target of a spell or ability an opponent controls, counter it unless that player pays {2}.)\nWhen Chicken Troupe enters, you get {TK}, then you may put a sticker on a nonland permanent you own.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"green":1}},"abilities":[{"kind":"triggered","trigger":"selfEnters","effect":[{"type":"effectProgram","label":"You get 1 {TK}, then you may put a sticker on a nonland permanent you own.","program":[{"op":"addTickets","players":"you","amount":1},{"op":"putSticker","chooseFrom":{"zone":"battlefield","nonland":true},"kind":"any","optional":true}]}]}]},
  },
  {
    name: "Chief Engineer",
    oracleText: "Artifact spells you cast have convoke. (Your creatures can help cast those spells. Each creature you tap while casting an artifact spell pays for {1} or one mana of that creature's color.)",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"blue":1}},"abilities":[{"kind":"static","affectedPlayers":"you","playerEffect":{"grantSpellKeywords":{"spells":{"types":["Artifact"]},"keywords":["Convoke"]}}}]},
  },
  {
    name: "Chief Kyle, Transporter Tech",
    oracleText: "Landfall — Whenever a land you control enters, exile up to one other target creature you control. Return that card to the battlefield under its owner's control at the beginning of the next end step.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"white":1,"blue":1}},"abilities":[{"kind":"triggered","trigger":"landfall","targets":[{"cardId":"targetCard","requirePermanent":true,"requireCreature":true,"requireController":true,"excludeSourceCard":true,"minTargets":0,"maxTargets":1}],"effect":[{"type":"effectProgram","label":"Landfall — Whenever a land you control enters, exile up to one other target creature you control. Return that card to the battlefield under its owner's control at the beginning of the next end step.","targets":[{"cardId":"targetCard","requirePermanent":true,"requireCreature":true,"requireController":true,"excludeSourceCard":true,"minTargets":0,"maxTargets":1}],"targetCardId":"targetCard","program":[{"do":"if","condition":{"filled":"targetCardId"},"then":[{"op":"move","objects":{"card":{"slot":"targetCardId"}},"to":"exile","creature":true,"untilNextEndStep":true}]}]}]}]},
  },
  {
    name: "Chief Magistrate of Mercadia",
    oracleText: "When Chief Magistrate of Mercadia enters, you become the monarch.\nAt the beginning of your upkeep, create a 2/1 red Goblin creature token with haste. Then if you're the monarch, for each creature token you control, create a token that's a copy of it.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":4,"red":1,"white":1}},"abilities":[{"kind":"triggered","trigger":"selfEnters","effect":[{"type":"effectProgram","label":"When Chief Magistrate of Mercadia enters, you become the monarch.","program":[{"op":"playerDesignation","player":"you","designation":"monarch"}]}]},{"kind":"triggered","trigger":"yourUpkeep","effect":[{"type":"effectProgram","label":"At the beginning of your upkeep, create a 2/1 red Goblin creature token with haste. Then if you're the monarch, for each creature token you control, create a token that's a copy of it.","program":[{"op":"createTokens","amount":1,"token":{"name":"Goblin","typeLine":"Token Creature — Goblin","power":2,"toughness":1,"colors":["R"],"keywords":["Haste"]}},{"do":"if","condition":{"fact":"isMonarch"},"then":[{"do":"forEach","objects":{"all":{"types":["Creature"],"token":true,"controller":"you"}},"bind":"magistrateToken","body":[{"op":"createTokenCopy","of":"creature","objects":{"binding":"magistrateToken"}}]}]}]}]}]},
  },
  {
    name: "Chief Miles O'Brien",
    oracleText: "Seek out — Whenever you draw your second card each turn, double the number of each kind of counter on target artifact or creature you control.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"blue":1}},"abilities":[{"kind":"triggered","trigger":"youDrawSecondCardEachTurn","targets":[{"cardId":"targetCard","requirePermanent":true,"requireController":true,"where":{"anyTypes":["Artifact","Creature"]}}],"effect":[{"type":"effectProgram","label":"Seek out — Whenever you draw your second card each turn, double the number of each kind of counter on target artifact or creature you control.","targets":[{"cardId":"targetCard","requirePermanent":true,"requireController":true,"where":{"anyTypes":["Artifact","Creature"]}}],"targetCardId":"targetCard","program":[{"op":"doubleCounters","objects":{"card":{"slot":"targetCardId"}}}]}]}]},
  },
  {
    name: "Chief Montgomery Scott",
    oracleText: "Strange new worlds — {6}, {T}: You may put a creature or Spacecraft card from your hand onto the battlefield. It enters with X additional +1/+1 counters on it if it's a creature and X additional charge counters on it if it's a Spacecraft, where X is the number of differently named lands you control.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"green":1,"blue":1}},"abilities":[{"kind":"activated","cost":{"manaCost":{"generic":6},"tap":true},"effect":[{"type":"effectProgram","label":"Put a creature or Spacecraft card from your hand onto the battlefield with X counters.","program":[{"do":"chooseOption","chooser":"you","bind":"scottCard","prompt":"You may put a creature or Spacecraft card from your hand onto the battlefield.","from":{"cards":{"player":"you","zones":[{"zone":"hand","where":{"anyOf":[{"types":["Creature"]},{"subtype":"Spacecraft"}]},"label":"Put","labelSuffix":"onto the battlefield"}],"decline":"Decline"}}},{"do":"if","condition":{"bound":"scottCard"},"then":[{"op":"putHandPermanent","player":"you","cardFrom":"scottCard","extraCounters":[{"counterType":"+1/+1","count":{"distinctNames":{"types":["Land"],"controller":"you"}},"if":{"types":["Creature"]}},{"counterType":"charge","count":{"distinctNames":{"types":["Land"],"controller":"you"}},"if":{"subtype":"Spacecraft"}}]}]}]}]}]},
  },
  {
    name: "Chief of the Wilds",
    oracleText: "Menace\nWhenever another Wolf you control enters, put two +1/+1 counters on Chief of the Wilds.\nIf a triggered ability of another Wolf or battle you control triggers, that ability triggers an additional time.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"black":1,"green":1}},"abilities":[{"kind":"triggered","trigger":"permanentEnters","enters":{"where":{"creatureType":"Wolf","another":true,"controller":"you"}},"effect":[{"type":"effectProgram","label":"Put two +1/+1 counters on Chief of the Wilds.","program":[{"op":"addCounters","objects":{"source":true},"counterType":"+1/+1","amount":2}]}]},{"kind":"static","additionalTriggers":{"source":{"anyOf":[{"creatureType":"Wolf","another":true},{"types":["Battle"]}]}}}]},
  },
  {
    name: "Chief Warg's Company",
    oracleText: "Trample\nThis creature can't attack unless you control two or more other Wolves.\nAt the beginning of your upkeep, create a 2/2 green Wolf creature token.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"black":1,"green":1}},"abilities":[{"kind":"static","affected":"self","cantAttack":true,"condition":{"compare":{"count":{"subtype":"Wolf","controller":"you","another":true}},"is":"lt","to":2}},{"kind":"triggered","trigger":"yourUpkeep","effect":[{"type":"effectProgram","label":"Create a 2/2 green Wolf creature token.","program":[{"op":"createTokens","amount":1,"token":{"name":"Wolf","typeLine":"Creature — Wolf","colors":["G"],"power":2,"toughness":2,"keywords":[]}}]}]}]},
  },
  {
    name: "Children of Korlis",
    oracleText: "Sacrifice this creature: You gain life equal to the life you've lost this turn. (Damage causes loss of life.)",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":0,"white":1}},"abilities":[{"kind":"activated","cost":{"sacrificeSelf":true},"effect":[{"type":"effectProgram","label":"You gain life equal to the life you've lost this turn.","program":[{"op":"gainLife","players":"you","amount":{"watcher":"lifeLostThisTurn","player":"you"}}]}]}]},
  },
  {
    name: "Chill",
    oracleText: "Red spells cost {2} more to cast.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":1,"blue":1}},"abilities":[{"kind":"static","spellCostIncrease":{"spellType":"any","color":"red","generic":2,"scope":"all"}}]},
  },
  {
    name: "Chill Haunting",
    oracleText: "As an additional cost to cast this spell, exile X creature cards from your graveyard.\nTarget creature gets -X/-X until end of turn.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":1,"black":1},"variableManaCost":true,"variableManaCostMultiplier":0,"additionalCosts":[{"exileFromGraveyard":{"filter":{"types":["Creature"]},"count":"X"}}],"targets":[{"cardId":"targetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"Target creature gets -X/-X until end of turn.","targets":[{"cardId":"targetCard","requireCreature":true}],"targetCardId":"targetCard","program":[{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"power":{"minus":[0,{"stackX":{"max":999}}]},"toughness":{"minus":[0,{"stackX":{"max":999}}]},"duration":"untilEndOfTurn"}]}]}]},
  },
  {
    name: "Chill to the Bone",
    oracleText: "Destroy target nonsnow creature.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":3,"black":1},"targets":[{"cardId":"targetCard","requireCreature":true,"where":{"not":{"supertypes":["Snow"]}}}],"effect":[{"type":"effectProgram","label":"Destroy target nonsnow creature.","targets":[{"cardId":"targetCard","requireCreature":true,"where":{"not":{"supertypes":["Snow"]}}}],"targetCardId":"targetCard","program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"}}}]}]}]},
  },
  {
    name: "Chillerpillar",
    oracleText: "{4}{S}{S}: Monstrosity 2. (If this creature isn't monstrous, put two +1/+1 counters on it and it becomes monstrous. {S} can be paid with one mana from a snow source.)\nAs long as this creature is monstrous, it has flying.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"blue":1}},"abilities":[{"kind":"activated","cost":{"manaCost":{"generic":4,"snow":2}},"effect":[{"type":"effectProgram","label":"Monstrosity 2.","program":[{"do":"if","condition":{"objects":{"source":true},"match":{"monstrous":false}},"then":[{"op":"designate","objects":{"source":true},"designation":"monstrous","eventX":2},{"op":"addCounters","objects":{"source":true},"counterType":"+1/+1","amount":2}]}]}]},{"kind":"static","affected":"self","condition":{"objects":{"source":true},"match":{"monstrous":true}},"keywords":["Flying"]}]},
  },
  {
    name: "Chimeric Egg",
    oracleText: "Whenever an opponent casts a nonartifact spell, put a charge counter on this artifact.\nRemove three charge counters from this artifact: This artifact becomes a 6/6 Construct artifact creature with trample until end of turn.",
    activatedAbilities: [{"kind":"ruleSequence","sacrificeSource":false,"removeCounterCost":{"counterType":"charge","amount":3},"instructions":[{"type":"effectProgram","program":[{"op":"animate","objects":{"source":true},"power":6,"toughness":6,"subtype":"Construct","replaceSubtypes":true,"allowNonland":true,"addKeywords":["Trample"],"duration":"untilEndOfTurn"}]}]}],
    triggeredAbilities: [{"eventType":"spell-cast","filterEventController":"opponent","filterEventNotArtifact":true,"instructions":[{"type":"effectProgram","program":[{"op":"addCounters","objects":{"source":true},"counterType":"charge","amount":1}]}]}],
  },
  {
    name: "Chimney Imp",
    oracleText: "Flying\nWhen this creature dies, target opponent puts a card from their hand on top of their library.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":4,"black":1}},"abilities":[{"kind":"triggered","trigger":"selfDies","targets":[{"seatId":"targetSeat","requirePlayer":true,"requireOpponent":true}],"effect":[{"type":"effectProgram","label":"Target opponent puts a card from their hand on top of their library.","targets":[{"seatId":"targetSeat","requirePlayer":true,"requireOpponent":true}],"targetSeatId":"targetSeat","program":[{"do":"chooseObjects","chooser":{"seat":{"slot":"targetSeatId"}},"min":1,"max":1,"bind":"topCard","prompt":"Choose a card from your hand to put on top of your library.","from":{"cards":{"player":{"seat":{"slot":"targetSeatId"}},"zones":[{"zone":"hand"}]}}},{"do":"if","condition":{"bound":"topCard"},"then":[{"op":"moveHandCards","cards":"topCard","to":"libraryTop"}]}]}]}]},
  },
  {
    name: "Chipper Chopper",
    oracleText: "Flying\nWhen this creature enters, you may sacrifice another artifact. If you do, put two +1/+1 counters on this creature and it assembles a Contraption. (Put the top card of your Contraption deck face up onto one of your sprockets.)",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"blue":1}},"abilities":[{"kind":"triggered","trigger":"selfEnters","effect":[{"type":"effectProgram","label":"You may sacrifice another artifact. If you do, put two +1/+1 counters on this creature and assemble a Contraption.","program":[{"do":"chooseObjects","chooser":"you","min":0,"max":1,"bind":"sacArt","prompt":"Sacrifice another artifact?","from":{"types":["Artifact"],"controller":"you","another":true}},{"do":"if","condition":{"bound":"sacArt"},"then":[{"op":"sacrifice","objects":{"binding":"sacArt"}},{"op":"addCounters","objects":{"source":true},"counterType":"+1/+1","amount":2},{"op":"assembleContraption"}]}]}]}]},
  },
  {
    name: "Chira, All In",
    oracleText: "Whenever you discard one or more cards at random, select one or more targets at random, choose one or more modes at random, flip one or more coins, or roll one or more dice, put a +1/+1 counter on Chira and create a tapped Treasure token.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"red":1}},"abilities":[{"kind":"triggered","trigger":"randomAction","randomAction":{"player":"you"},"effect":[{"type":"effectProgram","label":"Whenever you discard one or more cards at random, select one or more targets at random, choose one or more modes at random, flip one or more coins, or roll one or more dice, put a +1/+1 counter on Chi","program":[{"op":"addCounters","objects":{"source":true},"counterType":"+1/+1","amount":1},{"op":"createTokens","amount":1,"tapped":true,"token":{"name":"Treasure","typeLine":"Token Artifact — Treasure","colors":[],"keywords":[],"oracleText":"{T}, Sacrifice this token: Add one mana of any color."}}]}]}]},
  },
  {
    name: "Chisei, Heart of Oceans",
    oracleText: "Flying\nAt the beginning of your upkeep, sacrifice Chisei unless you remove a counter from a permanent you control.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"blue":2}},"abilities":[{"kind":"triggered","trigger":"yourUpkeep","effect":[{"type":"effectProgram","label":"At the beginning of your upkeep, sacrifice Chisei unless you remove a counter from a permanent you control.","program":[{"do":"chooseObjects","chooser":"you","bind":"counterHolder","min":0,"max":1,"prompt":"Chisei: choose a permanent you control to remove a counter from, or none to sacrifice Chisei.","from":{"controller":"you","hasCounters":true}},{"do":"if","condition":{"bound":"counterHolder"},"then":[{"do":"chooseOption","chooser":"you","bind":"removedCounterType","prompt":"Choose a kind of counter to remove.","from":{"counterTypesOn":{"binding":"counterHolder"}}},{"op":"removeCounters","objects":{"binding":"counterHolder"},"counterTypeFrom":"removedCounterType","amount":1}],"else":[{"op":"sacrifice","objects":{"source":true}}]}]}]}]},
  },
  {
    name: "Chiss-Goria, Forge Tyrant",
    oracleText: "Affinity for artifacts (This spell costs {1} less to cast for each artifact you control.)\nFlying, haste\nWhenever Chiss-Goria attacks, exile the top five cards of your library. You may cast an artifact spell from among them this turn. If you do, it has affinity for artifacts.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":6,"red":3},"affinityFor":"artifacts"},"abilities":[{"kind":"triggered","trigger":"selfAttacks","effect":[{"type":"effectProgram","label":"Whenever Chiss-Goria attacks, exile the top five cards of your library. You may cast an artifact spell from among them this turn. If you do, it has affinity for artifacts.","program":[{"op":"exileTopForPlay","library":"you","amount":5,"permission":"castNonland","duration":"endOfCurrentTurn","cardFilter":{"types":["Artifact"]},"grantAffinityFor":"artifacts","maxCasts":1}]}]}]},
  },
  {
    name: "Chittering Doom",
    oracleText: "Whenever you roll a 4 or higher on a die, create a 1/1 green Squirrel creature token.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":3,"green":1}},"abilities":[{"kind":"triggered","trigger":"youRollDieAtLeast","effect":[{"type":"effectProgram","label":"Whenever you roll a 4 or higher on a die, create a 1/1 green Squirrel creature token.","program":[{"op":"createTokens","amount":1,"token":{"name":"Squirrel","typeLine":"Token Creature — Squirrel","power":1,"toughness":1,"colors":["G"],"keywords":[]}}]}]}]},
  },
  {
    name: "Chittering Harvester",
    oracleText: "Mutate {4}{B} (If you cast this spell for its mutate cost, put it over or under target non-Human creature you own. They mutate into the creature on top plus all abilities from under it.)\nWhenever this creature mutates, each opponent sacrifices a creature of their choice.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":5,"black":1}},"abilities":[{"kind":"triggered","trigger":"selfMutates","effect":[{"type":"effectProgram","label":"Each opponent sacrifices a creature of their choice.","program":[{"do":"forEach","players":"opponents","bind":"sacrificer","body":[{"do":"chooseObjects","chooser":{"binding":"sacrificer"},"bind":"given","min":1,"max":1,"prompt":"Choose a creature to sacrifice.","from":{"types":["Creature"],"controller":{"binding":"sacrificer"},"canBeSacrificed":true}},{"op":"sacrifice","objects":{"binding":"given"}}]}]}]}]},
  },
  {
    name: "Chittering Host",
    oracleText: "Haste\nMenace (This creature can't be blocked except by two or more creatures.)\nWhen this creature enters, other creatures you control get +1/+0 and gain menace until end of turn.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{}},"abilities":[{"kind":"triggered","trigger":"selfEnters","effect":[{"type":"effectProgram","label":"When this creature enters, other creatures you control get +1/+0 and gain menace until end of turn.","program":[{"op":"modify","objects":{"all":{"types":["Creature"],"controller":"you","another":true}},"power":1,"addKeywords":["Menace"],"duration":"untilEndOfTurn"}]}]}]},
  },
  {
    name: "Chittering Rats",
    oracleText: "When this creature enters, target opponent puts a card from their hand on top of their library.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"black":2}},"abilities":[{"kind":"triggered","trigger":"selfEnters","targets":[{"seatId":"targetSeat","requirePlayer":true,"requireOpponent":true}],"effect":[{"type":"effectProgram","label":"Target opponent puts a card from their hand on top of their library.","targets":[{"seatId":"targetSeat","requirePlayer":true,"requireOpponent":true}],"targetSeatId":"targetSeat","program":[{"do":"chooseObjects","chooser":{"seat":{"slot":"targetSeatId"}},"min":1,"max":1,"bind":"topCard","prompt":"Choose a card from your hand to put on top of your library.","from":{"cards":{"player":{"seat":{"slot":"targetSeatId"}},"zones":[{"zone":"hand"}]}}},{"do":"if","condition":{"bound":"topCard"},"then":[{"op":"moveHandCards","cards":"topCard","to":"libraryTop"}]}]}]}]},
  },
  {
    name: "Chittering Skitterling",
    oracleText: "Corrupted — Sacrifice an artifact or creature: Draw a card. Activate only if an opponent has three or more poison counters and only once each turn.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"black":1}},"abilities":[{"kind":"activated","cost":{},"costParts":[{"sacrifice":{"filter":{"anyTypes":["Artifact","Creature"]},"count":1}}],"restriction":{"perTurn":1,"condition":{"playerExists":{"set":"opponents","where":{"poisonCounters":{"gte":3}}}}},"effect":[{"type":"effectProgram","label":"Corrupted — Draw a card.","program":[{"op":"draw","players":"you","amount":1}]}]}]},
  },
  {
    name: "Chittering Witch",
    oracleText: "When this creature enters, create a number of 1/1 black Rat creature tokens equal to the number of opponents you have.\n{1}{B}, Sacrifice a creature: Target creature gets -2/-2 until end of turn.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"black":1}},"abilities":[{"kind":"triggered","trigger":"selfEnters","effect":[{"type":"effectProgram","label":"Create a number of 1/1 black Rat creature tokens equal to the number of opponents you have.","program":[{"op":"createTokens","amount":{"countPlayers":"opponents"},"token":{"name":"Rat","typeLine":"Creature — Rat","power":1,"toughness":1,"colors":["B"],"keywords":[]}}]}]},{"kind":"activated","cost":{"manaCost":{"generic":1,"black":1}},"additionalPermanentCost":{"action":"sacrifice","filter":"creature","count":1},"targets":[{"cardId":"targetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"Target creature gets -2/-2 until end of turn.","targets":[{"cardId":"targetCard","requireCreature":true}],"targetCardId":"targetCard","program":[{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"power":-2,"toughness":-2,"duration":"untilEndOfTurn"}]}]}]},
  },
  {
    name: "Chitterspitter",
    oracleText: "At the beginning of your upkeep, you may sacrifice a token. If you do, put an acorn counter on this artifact.\nSquirrels you control get +1/+1 for each acorn counter on this artifact.\n{G}, {T}: Create a 1/1 green Squirrel creature token.",
    activatedAbilities: [{"kind":"ruleSequence","manaCost":{"green":1},"tapCost":true,"sacrificeSource":false,"instructions":[{"type":"effectProgram","program":[{"op":"createTokens","amount":1,"token":{"name":"Squirrel","typeLine":"Token Creature — Squirrel","power":1,"toughness":1,"colors":["G"],"keywords":[],"oracleText":""}}]}]}],
  },
  {
    name: "Chlorophant",
    oracleText: "At the beginning of your upkeep, you may put a +1/+1 counter on this creature.\nThreshold — As long as there are seven or more cards in your graveyard, this creature has \"At the beginning of your upkeep, you may put another +1/+1 counter on this creature.\"",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":0,"green":3}},"abilities":[{"kind":"triggered","trigger":"yourUpkeep","effect":[{"type":"effectProgram","label":"You may put a +1/+1 counter on this creature.","program":[{"do":"may","chooser":"you","prompt":"Chlorophant: put a +1/+1 counter on this creature?","yesLabel":"Do it","noLabel":"Decline","then":[{"op":"addCounters","objects":{"source":true},"counterType":"+1/+1","amount":1}]}]}]},{"kind":"static","affected":"self","condition":{"compare":{"graveyardSize":"you"},"is":"gte","to":7},"grantAbilities":[{"kind":"triggered","trigger":"yourUpkeep","effect":[{"type":"effectProgram","label":"You may put another +1/+1 counter on this creature.","program":[{"do":"may","chooser":"you","prompt":"Chlorophant (Threshold): put another +1/+1 counter on this creature?","yesLabel":"Do it","noLabel":"Decline","then":[{"op":"addCounters","objects":{"source":true},"counterType":"+1/+1","amount":1}]}]}]}]}]},
  },
  {
    name: "Cho-Arrim Alchemist",
    oracleText: "{1}{W}{W}, {T}, Discard a card: The next time a source of your choice would deal damage to you this turn, prevent that damage. You gain life equal to the damage prevented this way.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":0,"white":1}},"abilities":[{"kind":"activated","cost":{"manaCost":{"generic":1,"white":2},"tap":true,"discardCostCount":1},"effect":[{"type":"effectProgram","label":"The next time a source of your choice would deal damage to you this turn, prevent that damage. You gain life equal to the damage prevented this way.","program":[{"do":"chooseOption","chooser":"you","bind":"chosenSource","prompt":"Choose a source of damage.","from":{"damageSources":true}},{"op":"addDamageReplacement","condition":{"recipient":{"players":"you"}},"once":true,"sourceFrom":"chosenSource","modification":{"type":"preventThen","label":"You gain life equal to the damage prevented this way.","program":[{"op":"gainLife","players":"you","amount":{"boundNumber":"prevented"}}]}}]}]}]},
  },
  {
    name: "Cho-Arrim Legate",
    oracleText: "If an opponent controls a Swamp and you control a Plains, you may cast this spell without paying its mana cost.\nProtection from black",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"white":1},"alternativeCosts":[{"id":"choArrimLegate","parts":[{"mana":{"generic":0}}],"condition":{"all":[{"exists":{"subtype":"Swamp","controller":"opponents"}},{"exists":{"subtype":"Plains","controller":"you"}}]}}]},"abilities":[]},
  },
  {
    name: "Cho-Manno's Blessing",
    oracleText: "Flash\nEnchant creature\nAs this Aura enters, choose a color.\nEnchanted creature has protection from the chosen color. This effect doesn't remove this Aura.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"white":2},"enchant":"creature","entryChoice":"color"},"abilities":[{"kind":"static","affected":{"equippedBySource":true},"fromSourceChoice":"protection"}]},
  },
  {
    name: "Choco-Comet",
    oracleText: "Choco-Comet deals X damage to any target.\nCreate a 2/2 green Bird creature token with \"Whenever a land you control enters, this token gets +1/+0 until end of turn.\"",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":0,"red":2},"variableManaCost":true,"targets":[{"cardId":"targetCard","seatId":"targetSeat","requirePermanent":true,"requireAnyDamageTarget":true}],"effect":[{"type":"effectProgram","label":"Choco-Comet deals X damage to any target. Create a 2/2 green Bird creature token.","targets":[{"cardId":"targetCard","seatId":"targetSeat","requirePermanent":true,"requireAnyDamageTarget":true}],"targetCardId":"targetCard","targetSeatId":"targetSeat","program":[{"op":"dealDamage","amount":{"stackX":{"max":999}},"targetCardId":{"slot":"targetCardId"},"targetSeatId":{"slot":"targetSeatId"}},{"op":"createTokens","amount":1,"token":{"name":"Bird","typeLine":"Creature — Bird","colors":["G"],"power":2,"toughness":2,"keywords":[],"oracleText":"Whenever a land you control enters, this token gets +1/+0 until end of turn."}}]}]}]},
  },
  {
    name: "Choco, Seeker of Paradise",
    oracleText: "Whenever one or more Birds you control attack, look at that many cards from the top of your library. You may put one of them into your hand. Then put any number of land cards from among them onto the battlefield tapped and the rest into your graveyard.\nLandfall — Whenever a land you control enters, Choco gets +1/+0 until end of turn.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"green":1,"white":1,"blue":1}},"abilities":[{"kind":"triggered","trigger":"oneOrMoreBirdsYouControlAttack","effect":[{"type":"effectProgram","label":"Look at that many top cards; may put 1 into hand, any number of lands tapped, rest to graveyard.","bindings":{"birdCount":"eventP64dAttackerBatchCount"},"program":[{"op":"p64dChocoDig","amountBinding":"birdCount"}]}]},{"kind":"triggered","trigger":"landfall","effect":[{"type":"effectProgram","label":"Choco gets +1/+0 until end of turn.","program":[{"op":"modify","objects":{"source":true},"power":1,"toughness":0,"duration":"untilEndOfTurn"}]}]}]},
  },
  {
    name: "Chocobo Kick",
    oracleText: "Kicker—Return a land you control to its owner's hand. (You may return a land you control to its owner's hand in addition to any other costs as you cast this spell.)\nTarget creature you control deals damage equal to its power to target creature an opponent controls. If this spell was kicked, the creature you control deals twice that much damage instead.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":1,"green":1},"optionalCosts":[{"id":"kicker","parts":[{"returnToHand":{"filter":{"types":["Land"]},"count":1}}]}],"targets":[{"cardId":"targetCard","requireCreature":true,"requireController":true},{"cardId":"secondTargetCard","requireCreature":true,"requireOpponentControlled":true}],"effect":[{"type":"effectProgram","label":"Target creature you control deals damage equal to its power to target creature an opponent controls. If this spell was kicked, the creature you control deals twice that much damage instead.","targets":[{"cardId":"targetCard","requireCreature":true,"requireController":true},{"cardId":"secondTargetCard","requireCreature":true,"requireOpponentControlled":true}],"targetCardId":"targetCard","secondTargetCardId":"secondTargetCard","requireAllTargets":true,"program":[{"do":"if","condition":{"costPaid":"kicker"},"then":[{"op":"dealDamage","amount":{"times":[{"powerOf":{"card":{"slot":"targetCardId"}}},2]},"sourceCardId":{"slot":"targetCardId"},"targetCardId":{"slot":"secondTargetCardId"}}],"else":[{"op":"dealDamage","amount":{"powerOf":{"card":{"slot":"targetCardId"}}},"sourceCardId":{"slot":"targetCardId"},"targetCardId":{"slot":"secondTargetCardId"}}]}]}]}]},
  },
  {
    name: "Chocobo Knights",
    oracleText: "Whenever you attack, creatures you control with counters on them gain double strike until end of turn.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"white":1}},"abilities":[{"kind":"triggered","trigger":"youDeclareAttackers","effect":[{"type":"effectProgram","label":"Creatures you control with counters on them gain double strike until end of turn.","program":[{"op":"modify","objects":{"all":{"types":["Creature"],"controller":"you","hasCounters":true}},"addKeywords":["Double Strike"],"duration":"untilEndOfTurn"}]}]}]},
  },
  {
    name: "Chocobo Racetrack",
    oracleText: "Landfall — Whenever a land you control enters, create a 2/2 green Bird creature token with \"Whenever a land you control enters, this token gets +1/+0 until end of turn.\"",
    triggeredAbilities: [{"eventType":"permanent-entered","filterEventController":"controller","filterEventCardType":"Land","instructions":[{"type":"effectProgram","tokenName":"Bird","count":1,"tokenDefinition":{"typeLine":"Token Creature — Bird","colors":["G"],"power":2,"toughness":2,"keywords":[],"oracleText":"Whenever a land you control enters, this token gets +1/+0 until end of turn."},"program":[{"op":"createTokens","fromInstruction":true,"amount":{"slot":"count"}}]}]}],
  },
  {
    name: "Choice of Damnations",
    oracleText: "Target opponent chooses a number. You may have that player lose that much life. If you don't, that player sacrifices all but that many permanents of their choice.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":5,"black":1},"targets":[{"seatId":"targetSeat","requirePlayer":true,"requireOpponent":true}],"effect":[{"type":"effectProgram","label":"Target opponent chooses a number. You may have that player lose that much life. If you don't, that player sacrifices all but that many permanents of their choice.","targets":[{"seatId":"targetSeat","requirePlayer":true,"requireOpponent":true}],"targetSeatId":"targetSeat","program":[{"do":"choosePlayer","chooser":"you","prompt":"Target opponent","from":{"playerOrController":{"seat":{"slot":"targetSeatId"}}},"bind":"opponent"},{"do":"chooseNumber","chooser":{"binding":"opponent"},"prompt":"Choose a number.","min":0,"max":999,"bind":"chosen"},{"do":"may","chooser":"you","prompt":"Have that player lose {n} life?","number":{"boundNumber":"chosen"},"yesLabel":"Lose the life","noLabel":"They sacrifice permanents","then":[{"op":"loseLife","players":{"binding":"opponent"},"amount":{"boundNumber":"chosen"}}],"else":[{"do":"chooseObjects","chooser":{"binding":"opponent"},"bind":"kept","count":{"boundNumber":"chosen"},"prompt":"Choose {n} permanents to keep; sacrifice the rest.","number":{"boundNumber":"chosen"},"from":{"controller":{"binding":"opponent"}}},{"op":"sacrifice","objects":{"all":{"controller":{"binding":"opponent"},"notBound":"kept"}}}]}]}]}]},
  },
  {
    name: "Choking Miasma",
    oracleText: "Kicker {G} (You may pay an additional {G} as you cast this spell.)\nIf this spell was kicked, put a +1/+1 counter on a creature you control.\nAll creatures get -2/-2 until end of turn.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":1,"black":2},"optionalCosts":[{"id":"kicker","parts":[{"mana":{"generic":0,"green":1}}]}],"effect":[{"type":"effectProgram","label":"If this spell was kicked, put a +1/+1 counter on a creature you control. All creatures get -2/-2 until end of turn.","program":[{"do":"if","condition":{"costPaid":"kicker"},"then":[{"do":"chooseObjects","chooser":"you","min":1,"max":1,"bind":"miasmaCreature","prompt":"Put a +1/+1 counter on a creature you control.","from":{"types":["Creature"],"controller":"you"}},{"do":"if","condition":{"bound":"miasmaCreature"},"then":[{"op":"addCounters","objects":{"binding":"miasmaCreature"},"counterType":"+1/+1","amount":1}]}]},{"op":"modify","objects":{"all":{"types":["Creature"]}},"power":-2,"toughness":-2,"duration":"untilEndOfTurn"}]}]}]},
  },
  {
    name: "Choking Sands",
    oracleText: "Destroy target non-Swamp land. If that land was nonbasic, Choking Sands deals 2 damage to the land's controller.",
    spellAbility: {"manaCost":{"generic":1,"black":2},"targets":[{"cardId":"targetCard","requirePermanent":true,"where":{"types":["Land"],"lacksSubtype":"Swamp"}}],"effect":[{"type":"effectProgram","label":"Destroy target non-Swamp land. If that land was nonbasic, Choking Sands deals 2 damage to the land's controller.","targets":[{"cardId":"targetCard","requirePermanent":true,"where":{"types":["Land"],"lacksSubtype":"Swamp"}}],"targetCardId":"targetCard","program":[{"do":"choosePlayer","chooser":"you","prompt":"The land's controller","from":{"playerOrController":{"card":{"slot":"targetCardId"}}},"bind":"targetController"},{"do":"if","condition":{"objects":{"card":{"slot":"targetCardId"}},"match":{"not":{"supertypes":["Basic"]}}},"then":[{"op":"bindNumber","bind":"nonbasic","amount":1}],"else":[{"op":"bindNumber","bind":"nonbasic","amount":0}]},{"op":"destroy","objects":{"card":{"slot":"targetCardId"}}},{"do":"if","condition":{"compare":{"boundNumber":"nonbasic"},"is":"gte","to":1},"then":[{"do":"forEach","players":{"binding":"targetController"},"bind":"damageRecipient","body":[{"op":"dealDamage","amount":2,"targetSeatId":{"binding":"damageRecipient"}}]}]}]}]},
  },
  {
    name: "Choking Tethers",
    oracleText: "Tap up to four target creatures.\nCycling {1}{U} ({1}{U}, Discard this card: Draw a card.)\nWhen you cycle this card, you may tap target creature.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":3,"blue":1},"catalogKeywords":["Cycling"],"targets":[{"cardId":"targetCard","requireCreature":true,"minTargets":0,"maxTargets":4}],"effect":[{"type":"effectProgram","label":"Tap up to four target creatures.","targets":[{"cardId":"targetCard","requireCreature":true,"minTargets":0,"maxTargets":4}],"targetCardIds":"targetCards","dropIllegalTargets":true,"program":[{"op":"tap","objects":{"all":{"cardIds":{"slot":"targetCardIds"}}}}]}]},{"kind":"triggered","trigger":"selfCycled","targets":[{"cardId":"targetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"You may tap target creature.","targets":[{"cardId":"targetCard","requireCreature":true}],"targetCardId":"targetCard","program":[{"do":"may","chooser":"you","prompt":"Tap target creature?","yesLabel":"Do it","noLabel":"Decline","then":[{"op":"tap","objects":{"card":{"slot":"targetCardId"}}}]}]}]}]},
  },
  {
    name: "Choking Vines",
    oracleText: "Cast this spell only during the declare blockers step.\nX target attacking creatures become blocked. Choking Vines deals 1 damage to each of those creatures. (This spell works on creatures that can't be blocked.)",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":0,"green":1},"castCondition":{"duringStep":"declareBlockers"},"targets":[{"cardId":"targetCard","xTargets":"exactly","requireCreature":true,"requireAttacking":true}],"effect":[{"type":"effectProgram","label":"X target attacking creatures become blocked. Choking Vines deals 1 damage to each of those creatures.","targets":[{"cardId":"targetCard","xTargets":"exactly","requireCreature":true,"requireAttacking":true}],"targetCardId":"targetCard","bindings":{"targetCardIds":"targetCards"},"program":[{"op":"becomeBlocked","objects":{"all":{"cardIds":{"slot":"targetCardIds"}}}},{"op":"dealDamage","objects":{"all":{"cardIds":{"slot":"targetCardIds"}}},"amount":1}]}]}]},
  },
  {
    name: "Chomping Kavu",
    oracleText: "Backup 1 (When this creature enters, put a +1/+1 counter on target creature. If that's another creature, it gains the following ability until end of turn.)\nThis creature can't be blocked by creatures with power 2 or less.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"green":1}},"abilities":[{"kind":"triggered","trigger":"selfEnters","targets":[{"cardId":"targetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"Backup 1 (When this creature enters, put a +1/+1 counter on target creature. If that's another creature, it gains the following ability until end of turn.)","targets":[{"cardId":"targetCard","requireCreature":true}],"targetCardId":"targetCard","program":[{"op":"addCounters","objects":{"card":{"slot":"targetCardId"}},"counterType":"+1/+1","amount":1},{"do":"if","condition":{"objects":{"card":{"slot":"targetCardId"}},"match":{"another":true}},"then":[{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"blockerRestrictions":{"powerAtMost":2},"duration":"untilEndOfTurn"}]}]}]},{"kind":"static","affected":"self","blockerRestrictions":{"powerAtMost":2}}]},
  },
  {
    name: "Chong and Lily, Nomads",
    oracleText: "Whenever one or more Bards you control attack, choose one —\n• Put a lore counter on each of any number of target Sagas you control.\n• Creatures you control get +1/+0 until end of turn for each lore counter among Sagas you control.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"red":1}},"abilities":[{"kind":"triggered","trigger":"attackersDeclared","attacking":{"player":"you","where":{"types":["Creature"],"subtype":"Bard"}},"effect":[],"modes":[{"label":"Put a lore counter on each of any number of target Sagas you control.","targets":[{"cardId":"targetCard","requirePermanent":true,"requireController":true,"where":{"subtype":"Saga"},"minTargets":0,"maxTargets":99}],"effect":[{"type":"effectProgram","label":"Put a lore counter on each of any number of target Sagas you control.","targets":[{"cardId":"targetCard","requirePermanent":true,"requireController":true,"where":{"subtype":"Saga"},"minTargets":0,"maxTargets":99}],"targetCardId":"targetCard","program":[{"op":"addCounters","objects":{"card":{"slot":"targetCardId"}},"counterType":"lore","amount":1}]}]},{"label":"Creatures you control get +1/+0 until end of turn for each lore counter among Sagas you control.","effect":[{"type":"effectProgram","label":"Creatures you control get +1/+0 until end of turn for each lore counter among Sagas you control.","program":[{"op":"modify","objects":{"all":{"types":["Creature"],"controller":"you"}},"power":{"totalCountersOf":{"type":"lore","among":{"controller":"you","subtype":"Saga"}}},"toughness":0,"duration":"untilEndOfTurn"}]}]}]}]},
  },
  {
    name: "Choose Your Weapon",
    oracleText: "Choose one —\n• Two-Weapon Fighting — Double target creature's power and toughness until end of turn.\n• Archery — This spell deals 5 damage to target creature with flying.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":2,"green":1},"effect":[],"modes":[{"label":"Two-Weapon Fighting — Double target creature's power and toughness until end of turn.","targets":[{"cardId":"targetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"Double target creature's power and toughness until end of turn.","targets":[{"cardId":"targetCard","requireCreature":true}],"targetCardId":"targetCard","program":[{"op":"bindNumber","bind":"weaponPower","amount":{"powerOf":{"card":{"slot":"targetCardId"}}}},{"op":"bindNumber","bind":"weaponToughness","amount":{"toughnessOf":{"card":{"slot":"targetCardId"}}}},{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"power":{"boundNumber":"weaponPower"},"toughness":{"boundNumber":"weaponToughness"},"duration":"untilEndOfTurn"}]}]},{"label":"Archery — This spell deals 5 damage to target creature with flying.","targets":[{"cardId":"targetCard","requireCreature":true,"where":{"hasKeyword":"Flying"}}],"effect":[{"type":"effectProgram","label":"This spell deals 5 damage to target creature with flying.","targets":[{"cardId":"targetCard","requireCreature":true,"where":{"hasKeyword":"Flying"}}],"targetCardId":"targetCard","program":[{"op":"dealDamage","amount":5,"targetCardId":{"slot":"targetCardId"}}]}]}]}]},
  },
  {
    name: "Chorale of the Void",
    oracleText: "Enchant creature you control\nWhenever enchanted creature attacks, put target creature card from defending player's graveyard onto the battlefield under your control tapped and attacking.\nVoid — At the beginning of your end step, sacrifice this Aura unless a nonland permanent left the battlefield this turn or a spell was warped this turn.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":3,"black":1},"enchant":"creatureYouControl"},"abilities":[{"kind":"triggered","trigger":"attachedCreatureAttacks","targets":[{"cardId":"targetCard","zone":"graveyard","requireCreature":true,"requireGraveyardOwnerSeatId":"defendingSeatId"}],"effect":[{"type":"effectProgram","label":"Whenever enchanted creature attacks, put target creature card from defending player's graveyard onto the battlefield under your control tapped and attacking.","targets":[{"cardId":"targetCard","zone":"graveyard","requireCreature":true,"requireGraveyardOwnerSeatId":"defendingSeatId"}],"targetCardId":"targetCard","defendingSeatId":"eventDefenderSeat","program":[{"op":"returnCreatureFromGraveyard","card":{"slot":"targetCardId"},"tapped":true,"bind":"returned"},{"op":"enterAttacking","cardsFrom":"returned"}]}]},{"kind":"triggered","trigger":"yourEndStep","effect":[{"type":"effectProgram","label":"Void — At the beginning of your end step, sacrifice this Aura unless a nonland permanent left the battlefield this turn or a spell was warped this turn.","program":[{"do":"if","condition":{"not":{"fact":"voidThisTurn"}},"then":[{"op":"sacrifice","objects":{"source":true}}]}]}]}]},
  },
  {
    name: "Chord of Calling",
    oracleText: "Convoke (Your creatures can help cast this spell. Each creature you tap while casting this spell pays for {1} or one mana of that creature's color.)\nSearch your library for a creature card with mana value X or less, put it onto the battlefield, then shuffle.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":0,"green":3},"variableManaCost":true,"effect":[{"type":"effectProgram","label":"Search your library for a creature card with mana value X or less, put it onto the battlefield, then shuffle.","program":[{"op":"searchLibrary","player":"you","spec":{"keyword":"Chord of Calling","searchKind":"filter","searchValue":"{\"types\":[\"Creature\"],\"statCompare\":{\"stat\":\"manaValue\",\"compare\":\"lte\",\"to\":{\"stackX\":{\"max\":999}}}}","searchLabel":"creature card with mana value X or less","searchCount":1,"destination":"battlefield"}}]}]}]},
  },
  {
    name: "Choreographed Sparks",
    oracleText: "This spell can't be copied.\nChoose one or both —\n• Copy target instant or sorcery spell you control. You may choose new targets for the copy.\n• Copy target creature spell you control. The copy gains haste and \"At the beginning of the end step, sacrifice this token.\"",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":0,"red":2},"cantBeCopied":true,"modeCount":{"min":1,"max":2},"effect":[],"modes":[{"label":"Copy target instant or sorcery spell you control. You may choose new targets for the copy.","targets":[{"stackObjectId":"targetStackObjectId","zone":"stack","where":{"anyTypes":["Instant","Sorcery"],"controller":"you"}}],"effect":[{"type":"effectProgram","label":"Copy target instant or sorcery spell you control. You may choose new targets for the copy.","targets":[{"stackObjectId":"targetStackObjectId","zone":"stack","where":{"anyTypes":["Instant","Sorcery"],"controller":"you"}}],"targetStackObjectId":"targetStackObject","program":[{"op":"copyStackObject","stackObjectId":{"slot":"targetStackObjectId"},"require":"instantOrSorcery","mayChooseNewTargets":true}]}]},{"label":"Copy target creature spell you control. The copy gains haste and \"At the beginning of the end step, sacrifice this token.\"","targets":[{"stackObjectId":"targetStackObjectId","zone":"stack","where":{"types":["Creature"],"controller":"you"}}],"effect":[{"type":"effectProgram","label":"Copy target creature spell you control. The copy gains haste and \"At the beginning of the end step, sacrifice this token.\"","targets":[{"stackObjectId":"targetStackObjectId","zone":"stack","where":{"types":["Creature"],"controller":"you"}}],"targetStackObjectId":"targetStackObject","program":[{"op":"copyStackObject","stackObjectId":{"slot":"targetStackObjectId"},"require":"creatureSpell","grantHaste":true,"sacrificeAtEndStep":true}]}]}]}]},
  },
  {
    name: "Chorus of the Conclave",
    oracleText: "Forestwalk (This creature can't be blocked as long as defending player controls a Forest.)\nAs an additional cost to cast creature spells, you may pay any amount of mana. If you do, that creature enters with that many additional +1/+1 counters on it.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":4,"green":2,"white":2}},"abilities":[{"kind":"static","affected":"self","creatureSpellsAdditionalXManaForCounters":true}]},
  },
  {
    name: "Christine Chapel, Combat Medic",
    oracleText: "Strange new worlds — When Christine Chapel enters, you gain life equal to the number of differently named lands you control.\nWhenever you gain life, put two +1/+1 counters on Christine Chapel.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"green":1}},"abilities":[{"kind":"triggered","trigger":"selfEnters","effect":[{"type":"effectProgram","label":"When Christine Chapel enters, you gain life equal to the number of differently named lands you control.","program":[{"op":"gainLife","players":"you","amount":{"distinctNames":{"types":["Land"],"controller":"you"}}}]}]},{"kind":"triggered","trigger":"youGainLife","effect":[{"type":"effectProgram","label":"Whenever you gain life, put two +1/+1 counters on Christine Chapel.","program":[{"op":"addCounters","objects":{"source":true},"counterType":"+1/+1","amount":2}]}]}]},
  },
  {
    name: "Chromanticore",
    oracleText: "Bestow {2}{W}{U}{B}{R}{G} (If you cast this card for its bestow cost, it's an Aura spell with enchant creature. It becomes a creature again if it's not attached.)\nFlying, first strike, vigilance, trample, lifelink\nEnchanted creature gets +4/+4 and has flying, first strike, vigilance, trample, and lifelink.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":0,"white":1,"blue":1,"black":1,"red":1,"green":1},"bestow":{"generic":2,"white":1,"blue":1,"black":1,"red":1,"green":1}},"abilities":[{"kind":"static","affected":"attached","power":4,"toughness":4,"keywords":["Flying","First Strike","Vigilance","Trample","Lifelink"]}]},
  },
  {
    name: "Chromatic Armor",
    oracleText: "Enchant creature\nAs this Aura enters, choose a color.\nThis Aura enters with a sleight counter on it.\nPrevent all damage that would be dealt to enchanted creature by sources of the last chosen color.\n{X}: Put a sleight counter on this Aura and choose a color. X is the number of sleight counters on this Aura.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":1,"white":1,"blue":1},"enchant":"creature","entryChoice":"color","entryCounters":[{"counterType":"sleight","amount":1}]},"abilities":[{"kind":"static","affected":"self","chromaticArmorDamagePrevention":true},{"kind":"activated","cost":{"genericPerSleightCounter":true},"effect":[{"type":"effectProgram","label":"Put a sleight counter on Chromatic Armor and choose a color.","program":[{"op":"p65aChromaticArmorActivate"}]}]}]},
  },
  {
    name: "Chrome Courier",
    oracleText: "Flying\nWhen this creature enters, reveal the top two cards of your library. Put one of them into your hand and the other into your graveyard. If you put an artifact card into your hand this way, you gain 3 life.",
    permanentSpell: {"speed":"sorcery","permanentType":"creature","manaCost":{"generic":1,"white":1,"blue":1},"instructions":[]},
    triggeredAbilities: [{"eventType":"permanent-entered","filterCardId":"sourceCard","instructions":[{"type":"effectProgram","label":"When Chrome Courier enters, reveal the top two cards of your library. Put one of them into your hand and the other into your graveyard. If you put an artifact card into your hand this way, you gain 3 ","program":[{"op":"mark","mark":"topCardsRevealed","player":"you","data":{"count":2,"reason":"Dig"}},{"do":"chooseObjects","chooser":"you","all":true,"bind":"digLooked","prompt":"The top cards of your library.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":2}]}}},{"do":"if","condition":{"bound":"digLooked"},"then":[{"do":"chooseObjects","chooser":"you","bind":"remembered","prompt":"Choose 1 card to put into your hand.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":2,"where":{"bound":"digLooked"}}]}},"min":1,"max":1},{"op":"digResolve","player":"you","looked":"digLooked","chosen":"remembered","to":"hand","rest":"graveyard"}]},{"do":"if","condition":{"compare":{"boundCards":"remembered","where":{"types":["Artifact"]}},"is":"gte","to":1},"then":[{"op":"gainLife","players":"you","amount":3}]}]}]}],
  },
  {
    name: "Chrome Dome",
    oracleText: "Other artifact creatures you control get +1/+0.\n{5}: Create a token that's a copy of another target artifact you control. That token gains haste. Sacrifice it at the beginning of the next end step.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2}},"abilities":[{"kind":"static","affected":{"types":["Artifact","Creature"],"controller":"you","another":true},"power":1},{"kind":"activated","cost":{"manaCost":{"generic":5}},"targets":[{"cardId":"targetCard","requirePermanent":true,"requireArtifact":true,"requireController":true,"excludeSourceCard":true}],"effect":[{"type":"effectProgram","label":"Create a token that's a copy of another target artifact you control. That token gains haste. Sacrifice it at the beginning of the next end step.","targets":[{"cardId":"targetCard","requirePermanent":true,"requireArtifact":true,"requireController":true,"excludeSourceCard":true}],"targetCardId":"targetCard","program":[{"op":"createTokenCopy","of":"any","objects":{"card":{"slot":"targetCardId"}},"addKeywords":["Haste"],"sacrificeAtNextEndStep":true}]}]}]},
  },
  {
    name: "Chrome Host Seedshark",
    oracleText: "Flying\nWhenever you cast a noncreature spell, incubate X, where X is that spell's mana value. (Create an Incubator token with X +1/+1 counters on it and \"{2}: Transform this token.\" It transforms into a 0/0 Phyrexian artifact creature.)",
    permanentSpell: {"speed":"sorcery","permanentType":"creature","manaCost":{"generic":2,"blue":1},"instructions":[]},
    triggeredAbilities: [{"eventType":"spell-cast","filterEventController":"controller","filterSpellType":"noncreature","instructions":[{"type":"effectProgram","stackObjectId":"eventStackObject","label":"Whenever you cast a noncreature spell, incubate X, where X is that spell's mana value.","program":[{"op":"createTokens","amount":1,"token":{"name":"Incubator","typeLine":"Token Artifact — Incubator","colors":[],"keywords":[],"oracleText":"{2}: Transform this artifact. It transforms into a 0/0 Phyrexian artifact creature.","plusOneCounters":{"manaValueOfStackObject":{"slot":"stackObjectId"}}}}]}]}],
  },
  {
    name: "Chrome Replicator",
    oracleText: "When this creature enters, if you control two or more nonland, nontoken permanents with the same name as one another, create a 4/4 colorless Construct artifact creature token.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":5}},"abilities":[{"kind":"triggered","trigger":"selfEnters","condition":{"sameNamePermanents":{"min":2,"nonland":true,"nontoken":true}},"effect":[{"type":"effectProgram","label":"If you control two or more nonland, nontoken permanents with the same name as one another, create a 4/4 colorless Construct artifact creature token.","program":[{"do":"if","condition":{"sameNamePermanents":{"min":2,"nonland":true,"nontoken":true}},"then":[{"op":"createTokens","token":{"name":"Construct","typeLine":"Token Artifact Creature — Construct","power":4,"toughness":4,"colors":[],"keywords":[]},"amount":1}]}]}]}]},
  },
  {
    name: "Chromescale Drake",
    oracleText: "Affinity for artifacts (This spell costs {1} less to cast for each artifact you control.)\nFlying\nWhen this creature enters, reveal the top three cards of your library. Put all artifact cards revealed this way into your hand and the rest into your graveyard.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":6,"blue":3},"affinityFor":"artifacts"},"abilities":[{"kind":"triggered","trigger":"selfEnters","effect":[{"type":"effectProgram","label":"Reveal the top three cards of your library. Put all artifact cards revealed this way into your hand and the rest into your graveyard.","program":[{"op":"mark","mark":"topCardsRevealed","player":"you","data":{"count":3,"reason":"Chromescale Drake"}},{"do":"chooseObjects","chooser":"you","all":true,"bind":"looked","prompt":"Reveal the top three cards of your library.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":3}]}}},{"do":"if","condition":{"bound":"looked"},"then":[{"do":"chooseObjects","chooser":"you","all":true,"bind":"artifacts","prompt":"Artifact cards revealed this way.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":3,"where":{"types":["Artifact"],"bound":"looked"}}]}}},{"op":"digResolve","player":"you","looked":"looked","chosen":"artifacts","to":"hand","rest":"graveyard","revealChosen":true}]}]}]}]},
  },
  {
    name: "Chromeshell Crab",
    oracleText: "Morph {4}{U} (You may cast this card face down as a 2/2 creature for {3}. Turn it face up any time for its morph cost.)\nWhen this creature is turned face up, you may exchange control of target creature you control and target creature an opponent controls.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":4,"blue":1},"morph":{"generic":4,"blue":1}},"abilities":[{"kind":"triggered","trigger":"selfTurnedFaceUp","targets":[{"cardId":"targetCard","requireCreature":true,"requireController":true},{"cardId":"secondTargetCard","requireCreature":true,"requireOpponentControlled":true}],"effect":[{"type":"effectProgram","label":"When this creature is turned face up, you may exchange control of target creature you control and target creature an opponent controls.","targets":[{"cardId":"targetCard","requireCreature":true,"requireController":true},{"cardId":"secondTargetCard","requireCreature":true,"requireOpponentControlled":true}],"targetCardId":"targetCard","secondTargetCardId":"secondTargetCard","requireAllTargets":true,"program":[{"do":"may","chooser":"you","prompt":"Exchange control of the two target creatures?","yesLabel":"Do it","noLabel":"Decline","then":[{"op":"exchangeControl","objects":{"card":{"slot":"targetCardId"}},"with":{"card":{"slot":"secondTargetCardId"}}}]}]}]}]},
  },
  {
    name: "Chromium, the Mutable",
    oracleText: "Flash\nThis spell can't be countered.\nFlying\nDiscard a card: Until end of turn, Chromium becomes a Human with base power and toughness 1/1, loses all abilities, and gains hexproof. It can't be blocked this turn.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":4,"white":1,"blue":1,"black":1},"cantBeCountered":true},"abilities":[{"kind":"activated","cost":{},"costParts":[{"discard":{"count":1}}],"effect":[{"type":"effectProgram","label":"Until end of turn, Chromium becomes a Human with base power and toughness 1/1, loses all abilities, and gains hexproof. It can't be blocked this turn.","program":[{"op":"modify","objects":{"source":true},"loseCreatureTypes":true,"loseAllAbilities":true,"basePower":1,"baseToughness":1,"duration":"untilEndOfTurn"},{"op":"modify","objects":{"source":true},"addSubtypes":["Human"],"addKeywords":["Hexproof","Can't be blocked"],"duration":"untilEndOfTurn"}]}]}]},
  },
  {
    name: "Chronatog",
    oracleText: "{0}: This creature gets +3/+3 until end of turn. You skip your next turn. Activate only once each turn.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"blue":1}},"abilities":[{"kind":"activated","cost":{"manaCost":{"generic":0}},"oncePerTurn":true,"effect":[{"type":"effectProgram","label":"This creature gets +3/+3 until end of turn. You skip your next turn.","program":[{"op":"modify","objects":{"source":true},"power":3,"toughness":3,"duration":"untilEndOfTurn"},{"op":"turnStructure","change":"skipNextTurn"}]}]}]},
  },
  {
    name: "Chronic Flooding",
    oracleText: "Enchant land\nWhenever enchanted land becomes tapped, its controller mills three cards.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":1,"blue":1},"enchant":"land"},"abilities":[{"kind":"triggered","trigger":"attachedCreatureBecomesTapped","effect":[{"type":"effectProgram","label":"Its controller mills three cards.","bindings":{"tappedController":"eventPlayer"},"program":[{"op":"mill","players":{"binding":"tappedController"},"amount":3}]}]}]},
  },
  {
    name: "Chronicler of Heroes",
    oracleText: "When this creature enters, draw a card if you control a creature with a +1/+1 counter on it.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"green":1,"white":1}},"abilities":[{"kind":"triggered","trigger":"selfEnters","effect":[{"type":"effectProgram","label":"Draw a card if you control a creature with a +1/+1 counter on it.","program":[{"do":"if","condition":{"exists":{"types":["Creature"],"controller":"you","withCounter":"+1/+1"}},"then":[{"op":"draw","players":"you","amount":1}]}]}]}]},
  },
  {
    name: "Chronomantic Escape",
    oracleText: "Until your next turn, creatures can't attack you. Exile Chronomantic Escape with three time counters on it.\nSuspend 3—{2}{W} (Rather than cast this card from your hand, you may pay {2}{W} and exile it with three time counters on it. At the beginning of your upkeep, remove a time counter. When the last is removed, you may cast it without paying its mana cost.)",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":4,"white":2},"catalogKeywords":["Suspend"],"effect":[{"type":"effectProgram","label":"Until your next turn, creatures can't attack you. Exile Chronomantic Escape with three time counters on it.","program":[{"op":"restrictPlayers","players":"all","restriction":"cantAttackSeat","targetPlayer":"you","duration":"untilYourNextTurn"},{"op":"moveResolvingSpell","to":"exile","timeCounters":3}]}]}]},
  },
  {
    name: "Chronosavant",
    oracleText: "{1}{W}: Return this card from your graveyard to the battlefield tapped. You skip your next turn.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":5,"white":1}},"abilities":[{"kind":"activated","cost":{"manaCost":{"generic":1,"white":1}},"activationZone":"graveyard","effect":[{"type":"effectProgram","label":"Return this card from your graveyard to the battlefield tapped. You skip your next turn.","program":[{"op":"returnPermanentFromGraveyard","source":true,"tapped":true},{"op":"turnStructure","change":"skipNextTurn"}]}]}]},
  },
  {
    name: "Chronostutter",
    oracleText: "Put target creature into its owner's library second from the top.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":5,"blue":1},"targets":[{"cardId":"targetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"Put target creature into its owner's library second from the top.","targets":[{"cardId":"targetCard","requireCreature":true}],"targetCardId":"targetCard","program":[{"op":"move","objects":{"card":{"slot":"targetCardId"}},"to":"library","creature":true,"libraryPosition":"secondFromTop"}]}]}]},
  },
  {
    name: "Chronozoa",
    oracleText: "Flying\nVanishing 3 (This creature enters with three time counters on it. At the beginning of your upkeep, remove a time counter from it. When the last is removed, sacrifice it.)\nWhen this creature dies, if it had no time counters on it, create two tokens that are copies of it.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"blue":1}},"abilities":[{"kind":"triggered","trigger":"selfDiesWithoutTimeCounters","effect":[{"type":"effectProgram","label":"When this creature dies, if it had no time counters on it, create two tokens that are copies of it.","program":[{"op":"createTokenCopy","of":"creature","fromSource":true,"lastKnown":true,"count":2}]}]}]},
  },
  {
    name: "Chthonian Nightmare",
    oracleText: "When this enchantment enters, you get {E}{E}{E} (three energy counters).\nPay X {E}, Sacrifice a creature, Return this enchantment to its owner's hand: Return target creature card with mana value X from your graveyard to the battlefield. Activate only as a sorcery.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":1,"black":1}},"abilities":[{"kind":"triggered","trigger":"selfEnters","effect":[{"type":"effectProgram","label":"When this enchantment enters, you get {E}{E}{E} (three energy counters).","program":[{"op":"addEnergy","players":"you","amount":3}]}]},{"kind":"activated","cost":{"energyX":true,"returnSourceToHand":true},"sorcerySpeed":true,"costParts":[{"sacrifice":{"filter":{"types":["Creature"]},"count":1}}],"targets":[{"cardId":"targetCard","zone":"graveyard","requireCreature":true,"requireController":true,"where":{"statCompare":{"stat":"manaValue","compare":"eq","to":{"stackX":{"max":999}}}}}],"effect":[{"type":"effectProgram","label":"Return target creature card with mana value X from your graveyard to the battlefield. Activate only as a sorcery.","targets":[{"cardId":"targetCard","zone":"graveyard","requireCreature":true,"requireController":true,"where":{"statCompare":{"stat":"manaValue","compare":"eq","to":{"stackX":{"max":999}}}}}],"targetCardId":"targetCard","program":[{"op":"returnCreatureFromGraveyard","card":{"slot":"targetCardId"}}]}]}]},
  },
  {
    name: "Churning Eddy",
    oracleText: "Return target creature and target land to their owners' hands.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":3,"blue":1},"targets":[{"cardId":"targetCard","requirePermanent":true,"requireCreature":true},{"cardId":"secondTargetCard","requirePermanent":true,"requireLand":true}],"effect":[{"type":"effectProgram","label":"Return target creature and target land to their owners' hands.","targets":[{"cardId":"targetCard","requirePermanent":true,"requireCreature":true},{"cardId":"secondTargetCard","requirePermanent":true,"requireLand":true}],"targetCardId":"targetCard","secondTargetCardId":"secondTargetCard","dropIllegalTargets":true,"program":[{"op":"move","objects":{"card":{"slot":"targetCardId"}},"to":"hand","creature":true},{"op":"move","objects":{"card":{"slot":"secondTargetCardId"}},"to":"hand"}]}]}]},
  },
  {
    name: "Churning Reservoir",
    oracleText: "At the beginning of your upkeep, put an oil counter on another target nontoken artifact or creature you control.\n{2}, {T}: Create a 1/1 red Phyrexian Goblin creature token. Activate only if an oil counter was removed from a permanent you controlled this turn or a permanent with an oil counter on it was put into a graveyard this turn.",
    activatedAbilities: [{"kind":"ruleSequence","sacrificeSource":false,"manaCost":{"generic":2},"tapCost":true,"activationCondition":{"type":"oilCounterChangedThisTurn"},"instructions":[{"type":"effectProgram","program":[{"op":"createTokens","amount":1,"token":{"name":"Phyrexian Goblin","typeLine":"Token Creature — Phyrexian Goblin","power":1,"toughness":1,"colors":["R"],"keywords":[],"oracleText":""}}]}]}],
    triggeredAbilities: [{"eventType":"upkeep-begins","filterEventController":"controller","targetKind":"permanent","targetFilter":"artifactOrCreature","targetController":"controller","filterNontokenCard":true,"label":"Churning Reservoir oil counter","instructions":[{"type":"effectProgram","targets":[{"cardId":"targetCard","requirePermanent":true,"requireController":true,"requireNonToken":true,"excludeSourceCard":true,"requireArtifactOrCreature":true}],"targetCardId":"targetCard","program":[{"op":"addCounters","objects":{"card":{"slot":"targetCardId"}},"counterType":"oil","amount":1}]}]}],
  },
  {
    name: "Cid, Timeless Artificer",
    oracleText: "Artifact creatures and Heroes you control get +1/+1 for each Artificer you control and each Artificer card in your graveyard.\nA deck can have any number of cards named Cid, Timeless Artificer.\nCycling {W}{U} ({W}{U}, Discard this card: Draw a card.)",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"white":1,"blue":1}},"abilities":[{"kind":"static","affected":{"anyOf":[{"types":["Artifact","Creature"]},{"types":["Creature"],"subtype":"Hero"}],"controller":"you"},"power":{"sum":[{"count":{"creatureType":"Artificer","controller":"you"}},{"graveyardCount":{"players":"you","where":{"creatureType":"Artificer"}}}]},"toughness":{"sum":[{"count":{"creatureType":"Artificer","controller":"you"}},{"graveyardCount":{"players":"you","where":{"creatureType":"Artificer"}}}]}}]},
  },
  {
    name: "Cinder Cloud",
    oracleText: "Destroy target creature. If a white creature dies this way, Cinder Cloud deals damage to that creature's controller equal to the creature's power.",
    spellAbility: {"manaCost":{"generic":3,"red":2},"targets":[{"cardId":"targetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"Destroy target creature. If a white creature dies this way, Cinder Cloud deals damage to that creature's controller equal to the creature's power.","targets":[{"cardId":"targetCard","requireCreature":true}],"targetCardId":"targetCard","program":[{"do":"choosePlayer","chooser":"you","prompt":"The target's controller","from":{"playerOrController":{"card":{"slot":"targetCardId"}}},"bind":"targetController"},{"op":"destroy","objects":{"card":{"slot":"targetCardId"}},"bind":"destroyed"},{"do":"if","condition":{"compare":{"boundCards":"destroyed","where":{"types":["Creature"],"hasColor":"W"}},"is":"gte","to":1},"then":[{"do":"forEach","players":{"binding":"targetController"},"bind":"damageRecipient","body":[{"op":"dealDamage","amount":{"powerOf":{"card":{"binding":"destroyed"}}},"targetSeatId":{"binding":"damageRecipient"}}]}]}]}]},
  },
  {
    name: "Cinder Crawler",
    oracleText: "{R}: This creature gets +1/+0 until end of turn. Activate only if this creature is blocked.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"red":1}},"abilities":[{"kind":"activated","cost":{"manaCost":{"generic":0,"red":1}},"restriction":{"condition":{"exists":{"types":["Creature"],"isSource":true,"attackerBlocked":true}}},"effect":[{"type":"effectProgram","label":"This creature gets +1/+0 until end of turn.","program":[{"op":"modify","objects":{"source":true},"power":1,"duration":"untilEndOfTurn"}]}]}]},
  },
  {
    name: "Cinder Seer",
    oracleText: "{2}{R}, {T}: Reveal any number of red cards in your hand. This creature deals X damage to any target, where X is the number of cards revealed this way.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"red":1}},"abilities":[{"kind":"activated","cost":{"manaCost":{"generic":2,"red":1},"tap":true},"targets":[{"cardId":"targetCard","seatId":"targetSeat","requirePermanent":true,"requireAnyDamageTarget":true}],"effect":[{"type":"effectProgram","label":"Reveal any number of red cards in your hand. This creature deals X damage to any target, where X is the number of cards revealed this way.","targets":[{"cardId":"targetCard","seatId":"targetSeat","requirePermanent":true,"requireAnyDamageTarget":true}],"targetCardId":"targetCard","targetSeatId":"targetSeat","program":[{"do":"chooseObjects","chooser":"you","min":0,"max":100,"bind":"revealedRed","prompt":"Reveal any number of red cards in your hand.","from":{"cards":{"player":"you","zones":[{"zone":"hand","where":{"hasColor":"R"}}]}}},{"do":"if","condition":{"bound":"revealedRed"},"then":[{"do":"forEach","entries":"revealedRed","bind":"revealedCard","body":[{"op":"mark","mark":"handCardRevealed","cardFrom":"revealedCard","data":{"reason":"Cinder Seer"}}]},{"op":"dealDamage","amount":{"boundCards":"revealedRed"},"targetCardId":{"slot":"targetCardId"},"targetSeatId":{"slot":"targetSeatId"}}]}]}]}]},
  },
  {
    name: "Cinder Strike",
    oracleText: "As an additional cost to cast this spell, you may blight 1. (You may put a -1/-1 counter on a creature you control.)\nCinder Strike deals 2 damage to target creature. It deals 4 damage to that creature instead if this spell's additional cost was paid.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":0,"red":1},"optionalCosts":[{"id":"blight","parts":[{"putCounter":{"filter":{"types":["Creature"],"controller":"you"},"count":1,"counterType":"-1/-1"}}]}],"targets":[{"cardId":"targetCard","requirePermanent":true,"requireCreature":true}],"effect":[{"type":"effectProgram","label":"Cinder Strike deals 2 damage to target creature. It deals 4 damage to that creature instead if this spell's additional cost was paid.","targets":[{"cardId":"targetCard","requirePermanent":true,"requireCreature":true}],"targetCardId":"targetCard","program":[{"do":"if","condition":{"costPaid":"blight"},"then":[{"op":"dealDamage","amount":4,"targetCardId":{"slot":"targetCardId"}}],"else":[{"op":"dealDamage","amount":2,"targetCardId":{"slot":"targetCardId"}}]}]}]}]},
  },
  {
    name: "Cinder Wall",
    oracleText: "Defender\nWhen this creature blocks, destroy it at end of combat.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":0,"red":1}},"abilities":[{"kind":"triggered","trigger":"selfBlocks","effect":[{"type":"effectProgram","label":"Destroy this creature at end of combat.","program":[{"do":"delayedTrigger","when":{"events":["end-of-combat-step"]},"label":"At end of combat, destroy this creature.","expires":"endOfTurn","program":[{"op":"destroy","objects":{"source":true}}]}]}]}]},
  },
  {
    name: "Cinderclasm",
    oracleText: "Kicker {R} (You may pay an additional {R} as you cast this spell.)\nCinderclasm deals 1 damage to each creature. If it was kicked, it deals 2 damage to each creature instead.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":1,"red":1},"optionalCosts":[{"id":"kicker","parts":[{"mana":{"generic":0,"red":1}}]}],"effect":[{"type":"effectProgram","label":"Cinderclasm deals 1 damage to each creature. If it was kicked, it deals 2 damage to each creature instead.","program":[{"do":"if","condition":{"costPaid":"kicker"},"then":[{"op":"dealDamage","amount":2,"objects":{"all":{"types":["Creature"]}}}],"else":[{"op":"dealDamage","amount":1,"objects":{"all":{"types":["Creature"]}}}]}]}]}]},
  },
  {
    name: "Cinderhaze Wretch",
    oracleText: "{T}: Target player discards a card. Activate only during your turn.\nPut a -1/-1 counter on this creature: Untap this creature.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":4,"black":1}},"abilities":[{"kind":"activated","cost":{"tap":true},"restriction":{"condition":{"fact":"yourTurn"}},"targets":[{"seatId":"targetSeat","requirePlayer":true}],"effect":[{"type":"effectProgram","label":"Target player discards a card.","targets":[{"seatId":"targetSeat","requirePlayer":true}],"targetSeatId":"targetSeat","program":[{"op":"discard","player":{"seat":{"slot":"targetSeatId"}},"count":1}]}]},{"kind":"activated","cost":{"addCounter":{"counterType":"-1/-1","amount":1}},"effect":[{"type":"effectProgram","label":"Untap this creature.","program":[{"op":"untap","objects":{"source":true}}]}]}]},
  },
  {
    name: "Cinderheart Giant",
    oracleText: "Trample\nWhen this creature dies, it deals 7 damage to a creature an opponent controls chosen at random.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":5,"red":2}},"abilities":[{"kind":"triggered","trigger":"selfDies","effect":[{"type":"effectProgram","label":"When this creature dies, it deals 7 damage to a creature an opponent controls chosen at random.","program":[{"do":"chooseObjects","chooser":"you","random":true,"count":1,"bind":"victim","prompt":"A creature an opponent controls is chosen at random.","from":{"types":["Creature"],"controller":"opponents"}},{"do":"forEach","objects":{"binding":"victim"},"bind":"struck","body":[{"op":"dealDamage","amount":7,"targetCardId":{"binding":"struck"}}]}]}]}]},
  },
  {
    name: "Cindering Cutthroat",
    oracleText: "This creature enters with a +1/+1 counter on it if an opponent lost life this turn.\n{1}{B/R}: This creature gains menace until end of turn. (It can't be blocked except by two or more creatures.)",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2},"hybridMana":[{"options":["black","red"]}],"entryCounters":[{"counterType":"+1/+1","count":{"if":{"compare":{"watcher":"lifeLostThisTurn","players":"opponents"},"is":"gt","to":0},"then":1,"else":0}}]},"abilities":[{"kind":"activated","cost":{"manaCost":{"generic":1},"hybridMana":[["black","red"]]},"effect":[{"type":"effectProgram","label":"This creature gains menace until end of turn.","program":[{"op":"modify","objects":{"source":true},"addKeywords":["Menace"],"duration":"untilEndOfTurn"}]}]}]},
  },
  {
    name: "Cinderslash Ravager",
    oracleText: "This spell costs {1} less to cast for each permanent you control with oil counters on it.\nVigilance\nWhen this creature enters, it deals 1 damage to each creature your opponents control.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":4,"red":1,"green":1},"costReductions":[{"amount":{"count":{"controller":"you","withCounter":"oil"}}}]},"abilities":[{"kind":"triggered","trigger":"selfEnters","effect":[{"type":"effectProgram","label":"When this creature enters, it deals 1 damage to each creature your opponents control.","program":[{"op":"dealDamage","amount":1,"objects":{"all":{"types":["Creature"],"controller":"opponents"}}}]}]}]},
  },
  {
    name: "Cindervines",
    oracleText: "Whenever an opponent casts a noncreature spell, this enchantment deals 1 damage to that player.\n{1}, Sacrifice this enchantment: Destroy target artifact or enchantment. This enchantment deals 2 damage to that permanent's controller.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":0,"red":1,"green":1}},"abilities":[{"kind":"triggered","trigger":"opponentCastsNoncreatureSpell","effect":[{"type":"effectProgram","label":"This enchantment deals 1 damage to that player.","bindings":{"caster":"eventPlayer"},"program":[{"op":"dealDamage","amount":1,"targetSeatId":{"binding":"caster"}}]}]},{"kind":"activated","cost":{"manaCost":{"generic":1},"sacrificeSelf":true},"targets":[{"cardId":"targetCard","requirePermanent":true,"requireArtifactOrEnchantment":true}],"effect":[{"type":"effectProgram","label":"Destroy target artifact or enchantment. This enchantment deals 2 damage to that permanent's controller.","targets":[{"cardId":"targetCard","requirePermanent":true,"requireArtifactOrEnchantment":true}],"targetCardId":"targetCard","program":[{"op":"bindPlayer","player":{"controllerOf":{"card":{"slot":"targetCardId"}}},"bind":"targetController"},{"op":"destroy","objects":{"card":{"slot":"targetCardId"}}},{"do":"if","condition":{"bound":"targetController"},"then":[{"op":"dealDamage","amount":2,"targetSeatId":{"binding":"targetController"}}]}]}]}]},
  },
  {
    name: "Circle of Affliction",
    oracleText: "As this enchantment enters, choose a color.\nWhenever a source of the chosen color deals damage to you, you may pay {1}. If you do, target player loses 1 life and you gain 1 life.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":1,"black":1},"entryChoice":"color"},"abilities":[{"kind":"triggered","trigger":"damageDealt","damage":{"conditions":{"sourceFilter":{"sourceChosenColor":true},"recipient":{"players":"you"}}},"targets":[{"seatId":"targetSeat","requirePlayer":true}],"effect":[{"type":"effectProgram","label":"You may pay {1}. If you do, target player loses 1 life and you gain 1 life.","targets":[{"seatId":"targetSeat","requirePlayer":true}],"targetSeatId":"targetSeat","program":[{"do":"payCost","payer":"you","mana":{"generic":1},"prompt":"Pay {1}?","payLabel":"Pay {1}","then":[{"op":"loseLife","players":{"seat":{"slot":"targetSeatId"}},"amount":1},{"op":"gainLife","players":"you","amount":1}]}]}]}]},
  },
  {
    name: "Circle of Confinement",
    oracleText: "When this enchantment enters, exile target creature an opponent controls with mana value 3 or less until this enchantment leaves the battlefield.\nWhenever an opponent casts a Vampire spell with the same name as a card exiled with this enchantment, you gain 2 life.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":1,"white":1}},"abilities":[{"kind":"triggered","trigger":"selfEnters","targets":[{"cardId":"targetCard","requireCreature":true,"where":{"controller":"opponents","manaValueAtMost":3}}],"effect":[{"type":"effectProgram","label":"When this enchantment enters, exile target creature an opponent controls with mana value 3 or less until this enchantment leaves the battlefield.","targets":[{"cardId":"targetCard","requireCreature":true,"where":{"controller":"opponents","manaValueAtMost":3}}],"targetCardId":"targetCard","program":[{"op":"exileUntilSourceLeaves","card":{"slot":"targetCardId"}}]}]},{"kind":"triggered","trigger":"spellCast","cast":{"caster":"opponent","where":{"subtype":"Vampire"}},"eventCondition":{"bindings":{"castSpell":"eventSpell"},"condition":{"compare":{"exileCount":{"owners":"all","where":{"exiledWithSource":true,"nameFrom":"castSpell"}}},"is":"gte","to":1}},"effect":[{"type":"effectProgram","label":"Whenever an opponent casts a Vampire spell with the same name as a card exiled with this enchantment, you gain 2 life.","program":[{"op":"gainLife","players":"you","amount":2}]}]}]},
  },
  {
    name: "Circle of Despair",
    oracleText: "{1}, Sacrifice a creature: The next time a source of your choice would deal damage to any target this turn, prevent that damage.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":1,"white":1,"black":1}},"abilities":[{"kind":"activated","cost":{"manaCost":{"generic":1}},"additionalPermanentCost":{"action":"sacrifice","filter":"creature","count":1},"targets":[{"cardId":"targetCard","seatId":"targetSeat","requirePermanent":true,"requireAnyDamageTarget":true}],"effect":[{"type":"effectProgram","label":"The next time a source of your choice would deal damage to any target this turn, prevent that damage.","targets":[{"cardId":"targetCard","seatId":"targetSeat","requirePermanent":true,"requireAnyDamageTarget":true}],"targetCardId":"targetCard","targetSeatId":"targetSeat","program":[{"do":"chooseOption","chooser":"you","bind":"chosenSource","prompt":"Choose a source of damage.","from":{"damageSources":true}},{"op":"addDamageReplacement","sourceFrom":"chosenSource","chosenTarget":true,"once":true,"modification":{"type":"prevent"}}]}]}]},
  },
  {
    name: "Circle of Elders",
    oracleText: "Vigilance\nFormidable — {T}: Add {C}{C}{C}. Activate only if creatures you control have total power 8 or greater.",
    permanentSpell: {"speed":"sorcery","permanentType":"creature","manaCost":{"generic":2,"green":2},"instructions":[]},
    activatedAbilities: [{"kind":"ruleSequence","manaCost":{"generic":0},"tapCost":true,"sacrificeSource":false,"manaAbility":true,"instructions":[{"type":"effectProgram","mana":{"seatId":"controller","color":"colorless","amount":3},"program":[{"op":"addMana","fromMana":true}]}],"activationRestriction":{"condition":{"compare":{"totalPower":{"types":["Creature"],"controller":"you"}},"is":"gte","to":8}}}],
  },
  {
    name: "Circle of Flame",
    oracleText: "Whenever a creature without flying attacks you or a planeswalker you control, this enchantment deals 1 damage to that creature.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":1,"red":1}},"abilities":[{"kind":"triggered","trigger":"permanentAttacks","attacks":{"where":{"types":["Creature"],"lacksKeyword":"Flying"},"defender":"youOrYourPlaneswalker"},"effect":[{"type":"effectProgram","label":"This enchantment deals 1 damage to that creature.","bindings":{"attacker":"eventCard"},"program":[{"op":"dealDamage","amount":1,"targetCardId":{"binding":"attacker"}}]}]}]},
  },
  {
    name: "Circle of Power",
    oracleText: "You draw two cards and you lose 2 life. Create a 0/1 black Wizard creature token with \"Whenever you cast a noncreature spell, this token deals 1 damage to each opponent.\"\nWizards you control get +1/+0 and gain lifelink until end of turn.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":3,"black":1},"effect":[{"type":"effectProgram","label":"You draw two cards and you lose 2 life. Create a 0/1 black Wizard creature token. Wizards you control get +1/+0 and gain lifelink until end of turn.","program":[{"op":"draw","players":"you","amount":2},{"op":"loseLife","players":"you","amount":2},{"op":"createTokens","amount":1,"token":{"name":"Wizard","typeLine":"Creature — Wizard","power":0,"toughness":1,"colors":["B"],"keywords":[],"oracleText":"Whenever you cast a noncreature spell, this token deals 1 damage to each opponent."}},{"op":"modify","objects":{"all":{"subtype":"Wizard","controller":"you"}},"power":1,"addKeywords":["Lifelink"],"duration":"untilEndOfTurn"}]}]}]},
  },
  {
    name: "Circle of Protection: Artifacts",
    oracleText: "{2}: The next time an artifact source of your choice would deal damage to you this turn, prevent that damage.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":1,"white":1}},"abilities":[{"kind":"activated","cost":{"manaCost":{"generic":2}},"effect":[{"type":"effectProgram","label":"{2}: The next time an artifact source of your choice would deal damage to you this turn, prevent that damage.","program":[{"do":"chooseOption","chooser":"you","bind":"chosenSource","prompt":"Choose an artifact source of damage.","from":{"damageSources":true,"where":{"types":["Artifact"]}}},{"op":"addDamageReplacement","condition":{"recipient":{"players":"you"}},"modification":{"type":"prevent"},"once":true,"sourceFrom":"chosenSource"}]}]}]},
  },
  {
    name: "Circle of Protection: Black",
    oracleText: "{1}: The next time a black source of your choice would deal damage to you this turn, prevent that damage.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":1,"white":1}},"abilities":[{"kind":"activated","cost":{"manaCost":{"generic":1}},"effect":[{"type":"effectProgram","label":"{1}: The next time a black source of your choice would deal damage to you this turn, prevent that damage.","program":[{"do":"chooseOption","chooser":"you","bind":"chosenSource","prompt":"Choose a black source of damage.","from":{"damageSources":true,"where":{"hasColor":"B"}}},{"op":"addDamageReplacement","condition":{"recipient":{"players":"you"}},"modification":{"type":"prevent"},"once":true,"sourceFrom":"chosenSource"}]}]}]},
  },
  {
    name: "Circle of Protection: Blue",
    oracleText: "{1}: The next time a blue source of your choice would deal damage to you this turn, prevent that damage.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":1,"white":1}},"abilities":[{"kind":"activated","cost":{"manaCost":{"generic":1}},"effect":[{"type":"effectProgram","label":"{1}: The next time a blue source of your choice would deal damage to you this turn, prevent that damage.","program":[{"do":"chooseOption","chooser":"you","bind":"chosenSource","prompt":"Choose a blue source of damage.","from":{"damageSources":true,"where":{"hasColor":"U"}}},{"op":"addDamageReplacement","condition":{"recipient":{"players":"you"}},"modification":{"type":"prevent"},"once":true,"sourceFrom":"chosenSource"}]}]}]},
  },
  {
    name: "Circle of Protection: Green",
    oracleText: "{1}: The next time a green source of your choice would deal damage to you this turn, prevent that damage.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":1,"white":1}},"abilities":[{"kind":"activated","cost":{"manaCost":{"generic":1}},"effect":[{"type":"effectProgram","label":"{1}: The next time a green source of your choice would deal damage to you this turn, prevent that damage.","program":[{"do":"chooseOption","chooser":"you","bind":"chosenSource","prompt":"Choose a green source of damage.","from":{"damageSources":true,"where":{"hasColor":"G"}}},{"op":"addDamageReplacement","condition":{"recipient":{"players":"you"}},"modification":{"type":"prevent"},"once":true,"sourceFrom":"chosenSource"}]}]}]},
  },
  {
    name: "Circle of Protection: Red",
    oracleText: "{1}: The next time a red source of your choice would deal damage to you this turn, prevent that damage.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":1,"white":1}},"abilities":[{"kind":"activated","cost":{"manaCost":{"generic":1}},"effect":[{"type":"effectProgram","label":"The next time a red source of your choice would deal damage to you this turn, prevent that damage.","program":[{"do":"chooseOption","chooser":"you","bind":"chosenSource","prompt":"Choose a red source of damage.","from":{"damageSources":true,"where":{"hasColor":"R"}}},{"op":"addDamageReplacement","condition":{"recipient":{"players":"you"}},"modification":{"type":"prevent"},"once":true,"sourceFrom":"chosenSource"}]}]}]},
  },
  {
    name: "Circle of Protection: Shadow",
    oracleText: "{1}: The next time a creature of your choice with shadow would deal damage to you this turn, prevent that damage.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":1,"white":1}},"abilities":[{"kind":"activated","cost":{"manaCost":{"generic":1}},"effect":[{"type":"effectProgram","label":"The next time a creature of your choice with shadow would deal damage to you this turn, prevent that damage.","program":[{"do":"chooseOption","chooser":"you","bind":"chosenSource","prompt":"Choose a source of damage.","from":{"damageSources":true,"where":{"types":["Creature"],"hasKeyword":"Shadow"}}},{"op":"addDamageReplacement","condition":{"recipient":{"players":"you"}},"modification":{"type":"prevent"},"once":true,"sourceFrom":"chosenSource"}]}]}]},
  },
  {
    name: "Circle of Protection: White",
    oracleText: "{1}: The next time a white source of your choice would deal damage to you this turn, prevent that damage.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":1,"white":1}},"abilities":[{"kind":"activated","cost":{"manaCost":{"generic":1}},"effect":[{"type":"effectProgram","label":"{1}: The next time a white source of your choice would deal damage to you this turn, prevent that damage.","program":[{"do":"chooseOption","chooser":"you","bind":"chosenSource","prompt":"Choose a white source of damage.","from":{"damageSources":true,"where":{"hasColor":"W"}}},{"op":"addDamageReplacement","condition":{"recipient":{"players":"you"}},"modification":{"type":"prevent"},"once":true,"sourceFrom":"chosenSource"}]}]}]},
  },
  {
    name: "Circle of Solace",
    oracleText: "As this enchantment enters, choose a creature type.\n{1}{W}: The next time a creature of the chosen type would deal damage to you this turn, prevent that damage.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":3,"white":1},"entryChoice":"creatureType"},"abilities":[{"kind":"activated","cost":{"manaCost":{"generic":1,"white":1}},"effect":[{"type":"effectProgram","label":"The next time a creature of the chosen type would deal damage to you this turn, prevent that damage.","program":[{"op":"addDamageReplacement","condition":{"recipient":{"players":"you"},"source":{"types":["Creature"],"sourceChosenCreatureType":true}},"modification":{"type":"prevent"},"once":true}]}]}]},
  },
  {
    name: "Circle of the Moon Druid",
    oracleText: "Bear Form — During your turn, this creature is a Bear with base power and toughness 4/2. (It loses all other creature types.)",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"green":1}},"abilities":[{"kind":"static","affected":"self","condition":{"fact":"yourTurn"},"basePower":4,"baseToughness":2,"removeCreatureTypes":true,"addSubtypes":["Bear"]}]},
  },
  {
    name: "Circling Vultures",
    oracleText: "Flying\nYou may discard this card any time you could cast an instant.\nAt the beginning of your upkeep, sacrifice this creature unless you exile the top creature card of your graveyard.",
    face: {"catalogKeywords":["Flying"],"permanentSpell":{"permanentType":"creature","manaCost":{"generic":0,"black":1},"circlingVulturesDiscardSpecialAction":true},"abilities":[{"kind":"triggered","trigger":"yourUpkeep","effect":[{"type":"effectProgram","label":"Sacrifice this creature unless you exile the top creature card of your graveyard.","program":[{"op":"circlingVulturesExileTopCreature"}]}]}]},
  },
  {
    name: "Circu, Dimir Lobotomist",
    oracleText: "Whenever you cast a blue spell, exile the top card of target player's library.\nWhenever you cast a black spell, exile the top card of target player's library.\nYour opponents can't cast spells with the same name as a card exiled with Circu.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"blue":1,"black":1}},"abilities":[{"kind":"triggered","trigger":"spellCast","cast":{"caster":"you","where":{"hasColor":"U"}},"targets":[{"seatId":"targetSeat","requirePlayer":true}],"effect":[{"type":"effectProgram","label":"Exile the top card of target player's library.","targets":[{"seatId":"targetSeat","requirePlayer":true}],"targetSeatId":"targetSeat","program":[{"op":"exileFromLibrary","player":{"seat":{"slot":"targetSeatId"}},"amount":1,"linkToSource":true}]}]},{"kind":"triggered","trigger":"spellCast","cast":{"caster":"you","where":{"hasColor":"B"}},"targets":[{"seatId":"targetSeat","requirePlayer":true}],"effect":[{"type":"effectProgram","label":"Exile the top card of target player's library.","targets":[{"seatId":"targetSeat","requirePlayer":true}],"targetSeatId":"targetSeat","program":[{"op":"exileFromLibrary","player":{"seat":{"slot":"targetSeatId"}},"amount":1,"linkToSource":true}]}]},{"kind":"static","affected":"self","opponentsCantCastLinkedExiledNames":true}]},
  },
  {
    name: "Circuitous Route",
    oracleText: "Search your library for up to two basic land cards and/or Gate cards, put them onto the battlefield tapped, then shuffle.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":3,"green":1},"effect":[{"type":"effectProgram","label":"Search your library for up to two basic land cards and/or Gate cards, put them onto the battlefield tapped, then shuffle.","program":[{"op":"searchLibrary","player":"you","spec":{"keyword":"Circuitous Route","searchKind":"filter","searchValue":"{\"anyOf\":[{\"types\":[\"Land\"],\"supertypes\":[\"Basic\"]},{\"subtype\":\"Gate\"}]}","searchLabel":"basic land or Gate card","searchCount":2,"destination":"battlefieldTapped"}}]}]}]},
  },
  {
    name: "Circuits Act",
    oracleText: "Roll three six-sided dice. For each different result, create a 1/1 white Clown Robot artifact creature token.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":2,"red":1},"effect":[{"type":"effectProgram","label":"Roll three six-sided dice. For each different result, create a 1/1 white Clown Robot artifact creature token.","program":[{"op":"rollDie","sides":6,"count":3,"bind":"circuitRolls"},{"op":"createTokens","amount":{"sum":[{"if":{"compare":{"diceResults":"circuitRolls","equals":1},"is":"gte","to":1},"then":1,"else":0},{"if":{"compare":{"diceResults":"circuitRolls","equals":2},"is":"gte","to":1},"then":1,"else":0},{"if":{"compare":{"diceResults":"circuitRolls","equals":3},"is":"gte","to":1},"then":1,"else":0},{"if":{"compare":{"diceResults":"circuitRolls","equals":4},"is":"gte","to":1},"then":1,"else":0},{"if":{"compare":{"diceResults":"circuitRolls","equals":5},"is":"gte","to":1},"then":1,"else":0},{"if":{"compare":{"diceResults":"circuitRolls","equals":6},"is":"gte","to":1},"then":1,"else":0}]},"token":{"name":"Clown Robot","typeLine":"Artifact Creature — Clown Robot","power":1,"toughness":1,"colors":["W"],"keywords":[]}}]}]}]},
  },
  {
    name: "Círdan the Shipwright",
    oracleText: "Vigilance\nSecret council — Whenever Círdan enters or attacks, each player secretly votes for a player, then those votes are revealed. Each player draws a card for each vote they received. Each player who received no votes may put a permanent card from their hand onto the battlefield.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"green":1,"blue":1}},"abilities":[{"kind":"triggered","trigger":"selfEnters","effect":[{"type":"effectProgram","label":"Secret council — Whenever Círdan enters or attacks, each player secretly votes for a player, then those votes are revealed. Each player draws a card for each vote they received. Each player who receiv","program":[{"do":"forEach","players":{"set":"all","seatedOnly":true,"turnOrder":true},"bind":"voter","body":[{"do":"choosePlayer","chooser":{"binding":"voter"},"prompt":"Secret council: vote for a player.","from":"all","bind":"votedPlayer"},{"op":"appendBinding","from":"votedPlayer","into":"playerVotes"},{"op":"recordVote","from":"playerVotes","player":{"binding":"voter"},"into":"cast"}]},{"op":"mark","mark":"votesFinished","data":{"binding":"cast"}},{"op":"countVotes","votes":"playerVotes","kind":"players","bind":"counted"},{"do":"forEach","entries":"counted","bind":"received","body":[{"op":"draw","players":{"binding":"received"},"amount":{"boundAmount":"received"}}]},{"do":"forEach","players":{"set":"all","seatedOnly":true,"turnOrder":true,"where":{"notInBinding":"counted"}},"bind":"unvoted","body":[{"do":"chooseOption","chooser":{"binding":"unvoted"},"bind":"cirdanCard","prompt":"You may put a permanent card from your hand onto the battlefield.","from":{"cards":{"player":{"binding":"unvoted"},"zones":[{"zone":"hand","where":{"allOf":[{"not":{"types":["Instant"]}},{"not":{"types":["Sorcery"]}}]},"label":"Put","labelSuffix":"onto the battlefield"}],"decline":"Decline"}}},{"do":"if","condition":{"bound":"cirdanCard"},"then":[{"op":"putHandPermanent","player":{"binding":"unvoted"},"cardFrom":"cirdanCard"}]}]}]}]},{"kind":"triggered","trigger":"selfAttacks","effect":[{"type":"effectProgram","label":"Secret council — Whenever Círdan enters or attacks, each player secretly votes for a player, then those votes are revealed. Each player draws a card for each vote they received. Each player who receiv","program":[{"do":"forEach","players":{"set":"all","seatedOnly":true,"turnOrder":true},"bind":"voter","body":[{"do":"choosePlayer","chooser":{"binding":"voter"},"prompt":"Secret council: vote for a player.","from":"all","bind":"votedPlayer"},{"op":"appendBinding","from":"votedPlayer","into":"playerVotes"},{"op":"recordVote","from":"playerVotes","player":{"binding":"voter"},"into":"cast"}]},{"op":"mark","mark":"votesFinished","data":{"binding":"cast"}},{"op":"countVotes","votes":"playerVotes","kind":"players","bind":"counted"},{"do":"forEach","entries":"counted","bind":"received","body":[{"op":"draw","players":{"binding":"received"},"amount":{"boundAmount":"received"}}]},{"do":"forEach","players":{"set":"all","seatedOnly":true,"turnOrder":true,"where":{"notInBinding":"counted"}},"bind":"unvoted","body":[{"do":"chooseOption","chooser":{"binding":"unvoted"},"bind":"cirdanCard","prompt":"You may put a permanent card from your hand onto the battlefield.","from":{"cards":{"player":{"binding":"unvoted"},"zones":[{"zone":"hand","where":{"allOf":[{"not":{"types":["Instant"]}},{"not":{"types":["Sorcery"]}}]},"label":"Put","labelSuffix":"onto the battlefield"}],"decline":"Decline"}}},{"do":"if","condition":{"bound":"cirdanCard"},"then":[{"op":"putHandPermanent","player":{"binding":"unvoted"},"cardFrom":"cirdanCard"}]}]}]}]}]},
  },
  {
    name: "Citadel of Pain",
    oracleText: "At the beginning of each player's end step, this enchantment deals X damage to that player, where X is the number of untapped lands they control.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":2,"red":1}},"abilities":[{"kind":"triggered","trigger":"eachEndStep","effect":[{"type":"effectProgram","bindings":{"endingPlayer":"eventPlayer"},"label":"At the beginning of each player's end step, Citadel of Pain deals X damage to that player, where X is the number of untapped lands they control.","program":[{"do":"forEach","players":{"binding":"endingPlayer"},"bind":"damaged","body":[{"op":"dealDamage","amount":{"count":{"types":["Land"],"tapped":false,"controller":{"binding":"damaged"}}},"targetSeatId":{"binding":"damaged"}}]}]}]}]},
  },
  {
    name: "Citadel Siege",
    oracleText: "As this enchantment enters, choose Khans or Dragons.\n• Khans — At the beginning of combat on your turn, put two +1/+1 counters on target creature you control.\n• Dragons — At the beginning of combat on each opponent's turn, tap target creature that player controls.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":2,"white":2},"entryChoice":{"options":["Khans","Dragons"]}},"abilities":[{"kind":"triggered","trigger":"yourBeginCombat","condition":{"sourceChose":"Khans"},"targets":[{"cardId":"targetCard","requireCreature":true,"requireController":true}],"effect":[{"type":"effectProgram","label":"Put two +1/+1 counters on target creature you control.","targets":[{"cardId":"targetCard","requireCreature":true,"requireController":true}],"targetCardId":"targetCard","program":[{"op":"addCounters","objects":{"card":{"slot":"targetCardId"}},"counterType":"+1/+1","amount":2}]}]},{"kind":"triggered","trigger":"eachBeginCombat","condition":{"all":[{"sourceChose":"Dragons"},{"not":{"fact":"yourTurn"}}]},"targets":[{"cardId":"targetCard","requireCreature":true,"requireOpponentControlled":true,"where":{"controller":"active"}}],"effect":[{"type":"effectProgram","label":"Tap target creature that player controls.","targets":[{"cardId":"targetCard","requireCreature":true,"requireOpponentControlled":true,"where":{"controller":"active"}}],"targetCardId":"targetCard","program":[{"op":"tap","objects":{"card":{"slot":"targetCardId"}}}]}]}]},
  },
  {
    name: "Citanul Stalwart",
    oracleText: "{T}, Tap an untapped artifact or creature you control: Add one mana of any color.",
    permanentSpell: {"speed":"sorcery","permanentType":"creature","manaCost":{"green":1},"instructions":[]},
    activatedAbilities: [{"kind":"ruleSequence","manaCost":{"generic":0},"tapCost":true,"sacrificeSource":false,"manaAbility":true,"manaChoice":"color","costParts":[{"tapUntapped":{"filter":{"anyTypes":["Artifact","Creature"],"controller":"you"},"count":1}}],"instructions":[{"type":"effectProgram","mana":{"seatId":"controller","color":"white","amount":1},"program":[{"op":"addMana","fromMana":true}]}]}],
  },
  {
    name: "City in a Bottle",
    oracleText: "Whenever one or more other nontoken permanents with a name originally printed in the Arabian Nights expansion are on the battlefield, their controllers sacrifice them.\nPlayers can't cast spells or play lands with a name originally printed in the Arabian Nights expansion.",
    permanentSpell: {"speed":"sorcery","permanentType":"artifact","manaCost":{"generic":2},"instructions":[]},
    cityInABottle: true,
    prohibitsArabianNightsSpellsAndLandPlays: true,
    triggeredAbilities: [{"eventType":"state-check","interveningIf":{"exists":{"another":true,"token":false,"printedInArabianNights":true}},"instructions":[{"type":"effectProgram","label":"Whenever one or more other nontoken permanents with a name originally printed in the Arabian Nights expansion are on the battlefield, their controllers sacrifice them.","program":[{"op":"sacrifice","objects":{"all":{"another":true,"token":false,"printedInArabianNights":true}}}]}]}],
  },
  {
    name: "City of Death",
    oracleText: "(As this Saga enters and after your draw step, add a lore counter. Sacrifice after VI.)\nI — Create a Treasure token.\nII, III, IV, V, VI — Create a token that's a copy of target non-Saga token you control.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":2,"green":1}},"abilities":[{"kind":"chapter","chapters":[1],"effect":[{"type":"effectProgram","label":"Create a Treasure token.","program":[{"op":"createTokens","amount":1,"token":{"name":"Treasure","typeLine":"Token Artifact — Treasure","colors":[],"keywords":[],"oracleText":"{T}, Sacrifice this token: Add one mana of any color."}}]}]},{"kind":"chapter","chapters":[2,3,4,5,6],"targets":[{"cardId":"targetCard","requirePermanent":true,"where":{"token":true,"controller":"you","not":{"subtype":"Saga"}}}],"effect":[{"type":"effectProgram","label":"Create a token that's a copy of target non-Saga token you control.","targets":[{"cardId":"targetCard","requirePermanent":true,"where":{"token":true,"controller":"you","not":{"subtype":"Saga"}}}],"targetCardId":"targetCard","program":[{"op":"createTokenCopy","of":"any","card":{"slot":"targetCardId"},"targetController":"any"}]}]}]},
  },
  {
    name: "City of Solitude",
    oracleText: "Players can cast spells and activate abilities only during their own turns.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":2,"green":1}},"abilities":[{"kind":"static","affectedPlayers":"nonActive","playerEffect":{"cantCast":{}}},{"kind":"static","affectedPlayers":"nonActive","playerEffect":{"cantActivate":{}}}]},
  },
  {
    name: "City of the Daleks",
    oracleText: "Whenever you attack, target opponent loses X life, where X is the number of artifacts you control.\nWhenever chaos ensues, for each opponent, you create a 3/3 black Dalek artifact creature token with menace that attacks that opponent this turn if able. Those tokens gain haste. Sacrifice them at the beginning of the next end step.",
    face: {"abilities":[{"kind":"triggered","trigger":"attackersDeclared","attacking":{"player":"you"},"targets":[{"seatId":"targetSeat","requireOpponent":true}],"effect":[{"type":"effectProgram","label":"Target opponent loses X life, where X is the number of artifacts you control.","targets":[{"seatId":"targetSeat","requireOpponent":true}],"targetSeatId":"targetSeat","program":[{"op":"loseLife","players":{"seat":{"slot":"targetSeatId"}},"amount":{"count":{"types":["Artifact"],"controller":"you"}}}]}]},{"kind":"triggered","trigger":"chaosEnsues","effect":[{"type":"effectProgram","label":"For each opponent, create a 3/3 black Dalek token with menace and haste that attacks that opponent this turn if able. Sacrifice them at next end step.","program":[{"do":"forEach","players":"opponents","bind":"dalekOpp","body":[{"op":"createTokens","amount":1,"token":{"name":"Dalek","typeLine":"Token Artifact Creature — Dalek","power":3,"toughness":3,"colors":["B"],"keywords":["Menace"]},"hasteUntilEndOfTurn":true,"sacrificeAtNextEndStep":true,"bind":"dalekToken"},{"op":"combatRequirement","objects":{"binding":"dalekToken"},"requirement":"mustAttackPlayer","player":{"binding":"dalekOpp"}}]}]}]}]},
  },
  {
    name: "City on Fire",
    oracleText: "Convoke (Your creatures can help cast this spell. Each creature you tap while casting this spell pays for {1} or one mana of that creature's color.)\nIf a source you control would deal damage to a permanent or player, it deals triple that damage instead.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":5,"red":3}},"abilities":[{"kind":"replacement","eventType":"damage","condition":{"source":{"controller":"you"},"recipient":{"players":"any","permanents":true}},"modification":{"type":"multiplyAmount","amount":3}}]},
  },
]
