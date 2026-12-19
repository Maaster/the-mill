// Authored card definitions: n shard 3 (44 cards).
export default [
  {
    name: "Nuisance Engine",
    oracleText: "{2}, {T}: Create a 0/1 colorless Pest artifact creature token.",
    activatedAbilities: [{"kind":"ruleSequence","sacrificeSource":false,"manaCost":{"generic":2},"tapCost":true,"instructions":[{"type":"effectProgram","program":[{"op":"createTokens","amount":1,"token":{"name":"Pest","typeLine":"Token Artifact Creature — Pest","power":0,"toughness":1,"colors":[],"keywords":[],"oracleText":""}}]}]}],
  },
  {
    name: "Null Chamber",
    oracleText: "As this enchantment enters, you and an opponent each choose a card name other than a basic land card name.\nSpells with the chosen names can't be cast and lands with the chosen names can't be played.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":3,"white":1},"entryProgram":{"type":"effectProgram","label":"As this enchantment enters, you and an opponent each choose a card name other than a basic land card name.","program":[{"op":"p65dNullChamberEntry"}]}},"abilities":[{"kind":"static","affected":"self","nullChamberBlockChosenNames":true}]},
  },
  {
    name: "Null Champion",
    oracleText: "Level up {3} ({3}: Put a level counter on this. Level up only as a sorcery.)\nLEVEL 1-3\n4/2\nLEVEL 4+\n7/3\n{B}: Regenerate this creature.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"black":1}},"catalogKeywords":["Level Up"],"abilities":[{"kind":"static","affected":"self","condition":{"objects":{"source":true},"match":{"counters":{"type":"level","count":{"gte":1}},"allOf":[{"counters":{"type":"level","count":{"lte":3}}}]}},"basePower":4,"baseToughness":2},{"kind":"static","affected":"self","condition":{"objects":{"source":true},"match":{"counters":{"type":"level","count":{"gte":4}}}},"basePower":7,"baseToughness":3},{"kind":"activated","cost":{"manaCost":{"generic":0,"black":1}},"restriction":{"condition":{"objects":{"source":true},"match":{"counters":{"type":"level","count":{"gte":4}}}}},"effect":[{"type":"effectProgram","label":"Regenerate this creature.","program":[{"op":"regenerate","objects":{"source":true}}]}]}]},
  },
  {
    name: "Null Profusion",
    oracleText: "Skip your draw step.\nWhenever you play a card, draw a card.\nYour maximum hand size is two.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":4,"black":2}},"abilities":[{"kind":"static","affectedPlayers":"you","playerEffect":{"skipDrawStep":true}},{"kind":"triggered","trigger":"youCastAnySpell","effect":[{"type":"effectProgram","label":"Draw a card.","program":[{"op":"draw","players":"you","amount":1}]}]},{"kind":"triggered","trigger":"landPlayed","played":{"player":"you"},"effect":[{"type":"effectProgram","label":"Draw a card.","program":[{"op":"draw","players":"you","amount":1}]}]},{"kind":"static","affectedPlayers":"you","playerEffect":{"maximumHandSize":2}}]},
  },
  {
    name: "Null Rod",
    oracleText: "Activated abilities of artifacts can't be activated.",
    prohibitsActivatedAbilitiesOfArtifacts: true,
  },
  {
    name: "Null Summoner",
    oracleText: "When this creature enters, if you cast it, target opponent reveals their hand. You choose a nonland card from it. Exile that card.\nThreshold — As long as there are seven or more cards in your graveyard, you may cast the exiled card, and mana of any type can be spent to cast that spell.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"blue":1,"black":1}},"abilities":[{"kind":"triggered","trigger":"selfEntersCast","targets":[{"seatId":"targetSeat","requirePlayer":true,"requireOpponent":true}],"effect":[{"type":"effectProgram","label":"When this creature enters, if you cast it, target opponent reveals their hand. You choose a nonland card from it. Exile that card.","targets":[{"seatId":"targetSeat","requirePlayer":true,"requireOpponent":true}],"targetSeatId":"targetSeat","program":[{"do":"chooseObjects","chooser":"you","bind":"picked","min":1,"max":1,"prompt":"Choose a nonland card from target opponent's hand to exile.","from":{"cards":{"player":{"seat":{"slot":"targetSeatId"}},"zones":[{"zone":"hand","where":{"not":{"types":["Land"]}}}]}}},{"do":"if","condition":{"bound":"picked"},"then":[{"op":"exileHandCard","cardFrom":"picked","linkToSource":true},{"op":"grantPlayPermission","cardsFrom":"picked","permission":"castNonland","duration":"whileSourceOnBattlefield","anyTypeMana":true,"condition":{"compare":{"graveyardSize":"you"},"is":"gte","to":7}}]}]}]}]},
  },
  {
    name: "Nullhide Ferox",
    oracleText: "Hexproof\nYou can't cast noncreature spells.\n{2}: This creature loses all abilities until end of turn. Any player may activate this ability.\nIf a spell or ability an opponent controls causes you to discard this card, put it onto the battlefield instead of putting it into your graveyard.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"green":2}},"abilities":[{"kind":"static","affectedPlayers":"you","playerEffect":{"cantCast":{"not":{"types":["Creature"]}}}},{"kind":"activated","cost":{"manaCost":{"generic":2}},"anyPlayer":true,"effect":[{"type":"effectProgram","label":"This creature loses all abilities until end of turn. Any player may activate this ability.","program":[{"op":"modify","objects":{"source":true},"loseAllAbilities":true,"duration":"untilEndOfTurn"}]}]},{"kind":"replacement","eventType":"graveyard-entry","condition":{"enteringIsSelf":true,"discardedByOpponent":true},"modification":{"type":"moveInstead","to":"battlefield"},"selfReplacement":true}]},
  },
  {
    name: "Nullify",
    oracleText: "Counter target creature or Aura spell.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":0,"blue":2},"targets":[{"stackObjectId":"targetStackObjectId","zone":"stack","where":{"anyOf":[{"types":["Creature"]},{"subtype":"Aura"}]}}],"effect":[{"type":"effectProgram","label":"Counter target creature or Aura spell.","targets":[{"stackObjectId":"targetStackObjectId","zone":"stack","where":{"anyOf":[{"types":["Creature"]},{"subtype":"Aura"}]}}],"targetStackObjectId":"targetStackObject","program":[{"op":"counter","stackObject":{"slot":"targetStackObjectId"}}]}]}]},
  },
  {
    name: "Nullmage Advocate",
    oracleText: "{T}: Return two target cards from an opponent's graveyard to their hand. Destroy target artifact or enchantment.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"green":1}},"abilities":[{"kind":"activated","cost":{"tap":true},"targets":[{"cardId":"targetCard","zone":"graveyard","requireOpponent":true,"minTargets":2,"maxTargets":2,"sameController":true},{"cardId":"secondTargetCard","requirePermanent":true,"where":{"anyTypes":["Artifact","Enchantment"]}}],"effect":[{"type":"effectProgram","label":"Return two target cards from an opponent's graveyard to their hand. Destroy target artifact or enchantment.","targets":[{"cardId":"targetCard","zone":"graveyard","requireOpponent":true,"minTargets":2,"maxTargets":2,"sameController":true},{"cardId":"secondTargetCard","requirePermanent":true,"where":{"anyTypes":["Artifact","Enchantment"]}}],"secondTargetCardId":"secondTargetCard","dropIllegalTargets":true,"program":[{"do":"forEach","cardIds":{"slot":"targetCardIds"},"bind":"returned","body":[{"op":"moveGraveyardCard","cardFrom":"returned","to":"hand"}]},{"op":"destroy","objects":{"card":{"slot":"secondTargetCardId"}}}]}]}]},
  },
  {
    name: "Nullstone Gargoyle",
    oracleText: "Flying\nWhenever the first noncreature spell of a turn is cast, counter that spell.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":9}},"abilities":[{"kind":"triggered","trigger":"firstNoncreatureSpellOfTurnCast","effect":[{"type":"effectProgram","label":"Counter that spell.","stackObjectId":"eventStackObject","program":[{"op":"counter","stackObject":{"slot":"stackObjectId"}}]}]}]},
  },
  {
    name: "Nulltread Gargantuan",
    oracleText: "When this creature enters, put a creature you control on top of its owner's library.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"green":1,"blue":1}},"abilities":[{"kind":"triggered","trigger":"selfEnters","effect":[{"type":"effectProgram","label":"Put a creature you control on top of its owner's library.","program":[{"do":"chooseObjects","chooser":"you","count":1,"bind":"tucked","prompt":"Choose a creature you control to put on top of its owner's library.","from":{"types":["Creature"],"controller":"you"}},{"op":"move","objects":{"binding":"tucked"},"to":"library","libraryPosition":"top"}]}]}]},
  },
  {
    name: "Numa, Joraga Chieftain",
    oracleText: "At the beginning of combat on your turn, you may pay {X}{X}. When you do, distribute X +1/+1 counters among any number of target Elves.\nPartner (You can have two commanders if both have partner.)",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"green":1}},"abilities":[{"kind":"triggered","trigger":"yourBeginCombat","effect":[{"type":"effectProgram","label":"At the beginning of combat on your turn, you may pay {X}{X}. When you do, distribute X +1/+1 counters among any number of target Elves.","program":[{"op":"p65bNumaCombatPay"}]}]}]},
  },
  {
    name: "Numbing Jellyfish",
    oracleText: "When this creature enters, roll a six-sided die. Target player mills X cards, where X is the result.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"blue":1}},"abilities":[{"kind":"triggered","trigger":"selfEnters","targets":[{"seatId":"targetSeat","requirePlayer":true}],"effect":[{"type":"effectProgram","label":"Roll a d6. Target player mills that many cards.","targets":[{"seatId":"targetSeat","requirePlayer":true}],"targetSeatId":"targetSeat","program":[{"op":"rollDie","sides":6,"bind":"nRoll"},{"op":"mill","players":{"seat":{"slot":"targetSeatId"}},"amount":{"boundNumber":"nRoll"}}]}]}]},
  },
  {
    name: "Numot, the Devastator",
    oracleText: "Flying\nWhenever Numot deals combat damage to a player, you may pay {2}{R}. If you do, destroy up to two target lands.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"blue":1,"red":1,"white":1}},"abilities":[{"kind":"triggered","trigger":"selfCombatDamagesPlayer","targets":[{"cardId":"targetCard","requirePermanent":true,"where":{"types":["Land"]},"minTargets":0,"maxTargets":2}],"effect":[{"type":"effectProgram","label":"Whenever Numot deals combat damage to a player, you may pay {2}{R}. If you do, destroy up to two target lands.","targets":[{"cardId":"targetCard","requirePermanent":true,"where":{"types":["Land"]},"minTargets":0,"maxTargets":2}],"targetCardIds":"targetCards","program":[{"do":"payCost","payer":"you","mana":{"generic":2,"red":1},"prompt":"Numot: pay {2}{R} to destroy up to two target lands?","payLabel":"Pay {2}{R}","declineLabel":"Decline","else":[],"then":[{"do":"forEach","cardIds":{"slot":"targetCardIds"},"bind":"numotLand","body":[{"op":"destroy","objects":{"binding":"numotLand"}}]}]}]}]}]},
  },
  {
    name: "Nurgle's Conscription",
    oracleText: "Put target creature card from an opponent's graveyard onto the battlefield tapped under your control, then exile that player's graveyard.",
    spellAbility: {"manaCost":{"generic":4,"black":1},"targets":[{"cardId":"targetCard","zone":"graveyard","requireCreature":true,"requireOpponentControlled":true}],"effect":[{"type":"effectProgram","label":"Put target creature card from an opponent's graveyard onto the battlefield tapped under your control, then exile that player's graveyard.","targets":[{"cardId":"targetCard","zone":"graveyard","requireCreature":true,"requireOpponentControlled":true}],"targetCardId":"targetCard","program":[{"do":"forEach","players":"opponents","bind":"graveyardPlayer","body":[{"do":"if","condition":{"cardIn":{"card":{"slot":"targetCardId"},"zone":"graveyard","player":{"binding":"graveyardPlayer"}}},"then":[{"op":"bindPlayer","player":{"binding":"graveyardPlayer"},"bind":"graveyardOwner"}]}]},{"op":"returnCreatureFromGraveyard","card":{"slot":"targetCardId"},"tapped":true},{"op":"exileGraveyard","players":{"binding":"graveyardOwner"}}]}]},
  },
  {
    name: "Nurgle's Rot",
    oracleText: "Enchant creature an opponent controls\nWhen enchanted creature dies, return this card to its owner's hand and you create a 1/3 black Demon creature token named Plaguebearer of Nurgle.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"black":1},"enchant":{"where":{"types":["Creature"],"controller":"opponents"}}},"abilities":[{"kind":"triggered","trigger":"permanentLeaves","leaves":{"destination":"graveyard","attachedBy":"aura"},"effect":[{"type":"effectProgram","label":"When enchanted creature dies, return this card to its owner's hand and you create a 1/3 black Demon creature token named Plaguebearer of Nurgle.","program":[{"op":"moveGraveyardCard","source":true,"to":"hand"},{"op":"createTokens","amount":1,"token":{"name":"Plaguebearer of Nurgle","typeLine":"Token Creature — Demon","power":1,"toughness":3,"colors":["B"],"keywords":[]}}]}]}]},
  },
  {
    name: "Nurturing Licid",
    oracleText: "{G}, {T}: This creature loses this ability and becomes an Aura enchantment with enchant creature. Attach it to target creature. You may pay {G} to end this effect.\n{G}: Regenerate enchanted creature.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"green":1}},"abilities":[{"kind":"activated","cost":{"manaCost":{"generic":0,"green":1},"tap":true},"targets":[{"cardId":"targetCard","requireCreature":true}],"restriction":{"condition":{"not":{"objects":{"source":true},"match":{"becameAura":true}}}},"effect":[{"type":"effectProgram","label":"This creature loses this ability and becomes an Aura enchantment with enchant creature. Attach it to target creature. You may pay {G} to end this effect.","targets":[{"cardId":"targetCard","requireCreature":true}],"targetCardId":"targetCard","program":[{"op":"mark","mark":"becameAura","objects":{"source":true}},{"op":"attach","equipment":{"source":true},"to":{"card":{"slot":"targetCardId"}}}]}]},{"kind":"static","affected":"self","condition":{"objects":{"source":true},"match":{"becameAura":true}},"replaceTypes":true,"addTypes":["Enchantment"],"addSubtypes":["Aura"]},{"kind":"activated","cost":{"manaCost":{"generic":0,"green":1}},"restriction":{"condition":{"objects":{"source":true},"match":{"becameAura":true}}},"effect":[{"type":"effectProgram","label":"End this effect.","program":[{"op":"mark","mark":"auraEnded","objects":{"source":true}},{"op":"mark","mark":"detached","objects":{"source":true}}]}]},{"kind":"activated","cost":{"manaCost":{"generic":0,"green":1}},"effect":[{"type":"effectProgram","label":"Regenerate enchanted creature.","program":[{"op":"regenerate","objects":{"attachedToSource":true}}]}]}]},
  },
  {
    name: "Nurturing Pixie",
    oracleText: "Flying\nWhen this creature enters, return up to one target non-Faerie, nonland permanent you control to its owner's hand. If a permanent was returned this way, put a +1/+1 counter on this creature.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":0,"white":1}},"abilities":[{"kind":"triggered","trigger":"selfEnters","targets":[{"cardId":"targetCard","requirePermanent":true,"requireController":true,"where":{"not":{"anyOf":[{"subtype":"Faerie"},{"types":["Land"]}]}},"minTargets":0,"maxTargets":1}],"effect":[{"type":"effectProgram","label":"Return up to one target non-Faerie, nonland permanent you control to its owner's hand. If a permanent was returned this way, put a +1/+1 counter on this creature.","targets":[{"cardId":"targetCard","requirePermanent":true,"requireController":true,"where":{"not":{"anyOf":[{"subtype":"Faerie"},{"types":["Land"]}]}},"minTargets":0,"maxTargets":1}],"targetCardId":"targetCard","program":[{"op":"move","objects":{"card":{"slot":"targetCardId","unchosen":"none"}},"to":"hand","bind":"returned"},{"do":"if","condition":{"bound":"returned"},"then":[{"op":"addCounters","objects":{"source":true},"counterType":"+1/+1","amount":1}]}]}]}]},
  },
  {
    name: "Nykthos Paragon",
    oracleText: "Whenever you gain life, you may put that many +1/+1 counters on each creature you control. Do this only once each turn.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":4,"white":2}},"abilities":[{"kind":"triggered","trigger":"youGainLife","effect":[{"type":"effectProgram","label":"You may put that many +1/+1 counters on each creature you control. Do this only once each turn.","bindings":{"gained":"eventLifeGained"},"program":[{"do":"may","chooser":"you","oncePerTurn":true,"prompt":"Nykthos Paragon: put that many +1/+1 counters on each creature you control?","yesLabel":"Put counters","noLabel":"Decline","then":[{"op":"addCounters","objects":{"all":{"types":["Creature"],"controller":"you"}},"counterType":"+1/+1","amount":{"boundNumber":"gained"}}]}]}]}]},
  },
  {
    name: "Nyla, Shirshu Sleuth",
    oracleText: "When Nyla enters, exile up to one target creature card from your graveyard. If you do, you lose X life and create X Clue tokens, where X is that card's mana value. (A Clue token is an artifact with \"{2}, Sacrifice this token: Draw a card.\")\nAt the beginning of your end step, if you control no Clues, return target card exiled with Nyla to its owner's hand.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":4,"black":1}},"abilities":[{"kind":"triggered","trigger":"selfEnters","targets":[{"cardId":"targetCard","zone":"graveyard","requireController":true,"requireCreature":true,"minTargets":0,"maxTargets":1,"targetGroup":true}],"effect":[{"type":"effectProgram","label":"When Nyla enters, exile up to one target creature card from your graveyard. If you do, you lose X life and create X Clue tokens, where X is that card's mana value.","targets":[{"cardId":"targetCard","zone":"graveyard","requireController":true,"requireCreature":true,"minTargets":0,"maxTargets":1,"targetGroup":true}],"targetCardId":"targetCard","program":[{"op":"exileGraveyardCard","card":{"slot":"targetCardId"},"linkToSource":true,"bind":"nylaExiled"},{"do":"if","condition":{"bound":"nylaExiled"},"then":[{"op":"bindNumber","bind":"nylaMv","amount":{"boundManaValue":"nylaExiled"}},{"op":"loseLife","players":"you","amount":{"boundNumber":"nylaMv"}},{"op":"createTokens","amount":{"boundNumber":"nylaMv"},"token":{"name":"Clue","typeLine":"Token Artifact — Clue","colors":[],"keywords":[],"oracleText":"{2}, Sacrifice this token: Draw a card."}}]}]}]},{"kind":"triggered","trigger":"yourEndStep","condition":{"not":{"exists":{"controller":"you","subtype":"Clue"}}},"targets":[{"cardId":"targetCard","zone":"exile","requireExiledWithSourceCard":true,"targetGroup":true}],"effect":[{"type":"effectProgram","label":"At the beginning of your end step, if you control no Clues, return target card exiled with Nyla to its owner's hand.","targets":[{"cardId":"targetCard","zone":"exile","requireExiledWithSourceCard":true,"targetGroup":true}],"targetCardId":"targetCard","program":[{"do":"if","condition":{"not":{"exists":{"controller":"you","subtype":"Clue"}}},"then":[{"op":"returnGraveyardOrExiledToHand","card":{"slot":"targetCardId"}}]}]}]}]},
  },
  {
    name: "Nylea, God of the Hunt",
    oracleText: "Indestructible\nAs long as your devotion to green is less than five, Nylea isn't a creature. (Each {G} in the mana costs of permanents you control counts toward your devotion to green.)\nOther creatures you control have trample.\n{3}{G}: Target creature gets +2/+2 until end of turn.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"green":1}},"abilities":[{"kind":"static","affected":"self","replaceTypes":true,"addTypes":["Enchantment"],"addSubtypes":["God"],"condition":{"compare":{"devotion":"green","player":"you"},"is":"lt","to":5}},{"kind":"static","affected":"otherCreaturesYouControl","keywords":["Trample"]},{"kind":"activated","cost":{"manaCost":{"generic":3,"green":1}},"targets":[{"cardId":"targetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"Target creature gets +2/+2 until end of turn.","targets":[{"cardId":"targetCard","requireCreature":true}],"targetCardId":"targetCard","program":[{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"power":2,"toughness":2,"duration":"untilEndOfTurn"}]}]}]},
  },
  {
    name: "Nylea, Keen-Eyed",
    oracleText: "Indestructible\nAs long as your devotion to green is less than five, Nylea isn't a creature.\nCreature spells you cast cost {1} less to cast.\n{2}{G}: Reveal the top card of your library. If it's a creature card, put it into your hand. Otherwise, you may put it into your graveyard.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"green":1}},"abilities":[{"kind":"static","affected":"self","replaceTypes":true,"addTypes":["Enchantment"],"addSubtypes":["God"],"condition":{"compare":{"devotion":"green","player":"you"},"is":"lt","to":5}},{"kind":"static","spellCostReduction":{"spellType":"creature","generic":1}},{"kind":"activated","cost":{"manaCost":{"generic":2,"green":1}},"effect":[{"type":"effectProgram","label":"Reveal the top card of your library. If it's a creature card, put it into your hand. Otherwise, you may put it into your graveyard.","program":[{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top card of your library.","bind":"top","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1}]}}},{"do":"if","condition":{"bound":"top"},"then":[{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"types":["Creature"]}}},"then":[{"op":"digResolve","player":"you","looked":"top","chosen":"top","to":"hand","rest":"libraryTop","revealChosen":true}],"else":[{"op":"digResolve","player":"you","looked":"top","chosen":"top","to":"libraryTop","rest":"libraryTop","revealChosen":true},{"do":"may","chooser":"you","prompt":"Put it into your graveyard?","yesLabel":"Put it there","noLabel":"Leave it on top","then":[{"op":"digResolve","player":"you","looked":"top","chosen":"top","to":"graveyard","rest":"libraryTop"}]}]}]}]}]}]},
  },
  {
    name: "Nylea's Colossus",
    oracleText: "Constellation — Whenever this creature or another enchantment you control enters, double target creature's power and toughness until end of turn.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":6,"green":1}},"abilities":[{"kind":"triggered","trigger":"enchantmentYouControlEnters","targets":[{"cardId":"targetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"Double target creature's power and toughness until end of turn.","targets":[{"cardId":"targetCard","requireCreature":true}],"targetCardId":"targetCard","program":[{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"power":{"powerOf":{"card":{"slot":"targetCardId"}}},"toughness":{"toughnessOf":{"card":{"slot":"targetCardId"}}},"duration":"untilEndOfTurn"}]}]}]},
  },
  {
    name: "Nylea's Disciple",
    oracleText: "When this creature enters, you gain life equal to your devotion to green. (Each {G} in the mana costs of permanents you control counts toward your devotion to green.)",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"green":2}},"abilities":[{"kind":"triggered","trigger":"selfEnters","effect":[{"type":"effectProgram","label":"You gain life equal to your devotion to green.","program":[{"op":"gainLife","players":"you","amount":{"devotion":"green","player":"you"}}]}]}]},
  },
  {
    name: "Nylea's Emissary",
    oracleText: "Bestow {5}{G} (If you cast this card for its bestow cost, it's an Aura spell with enchant creature. It becomes a creature again if it's not attached.)\nTrample\nEnchanted creature gets +3/+3 and has trample.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"green":1},"bestow":{"generic":5,"green":1}},"abilities":[{"kind":"static","affected":"attached","power":3,"toughness":3,"keywords":["Trample"]}]},
  },
  {
    name: "Nylea's Huntmaster",
    oracleText: "When this creature enters, target creature you control gets +X/+0 until end of turn, where X is your devotion to green. (Each {G} in the mana costs of permanents you control counts toward your devotion to green.)",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"green":1}},"abilities":[{"kind":"triggered","trigger":"selfEnters","targets":[{"cardId":"targetCard","requireCreature":true,"requireController":true}],"effect":[{"type":"effectProgram","label":"Target creature you control gets +X/+0 until end of turn, where X is your devotion to green.","targets":[{"cardId":"targetCard","requireCreature":true,"requireController":true}],"targetCardId":"targetCard","program":[{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"power":{"devotion":"green","player":"you"},"toughness":0,"duration":"untilEndOfTurn"}]}]}]},
  },
  {
    name: "Nylea's Intervention",
    oracleText: "Choose one —\n• Search your library for up to X land cards, reveal them, put them into your hand, then shuffle.\n• Nylea's Intervention deals twice X damage to each creature with flying.",
    spellAbility: {"manaCost":{"generic":0,"green":2},"variableManaCost":true,"modes":[{"label":"Search your library for up to X land cards, reveal them, put them into your hand, then shuffle.","effect":[{"type":"effectProgram","label":"Search your library for up to X land cards, reveal them, put them into your hand, then shuffle.","program":[{"op":"searchLibrary","player":"you","count":{"stackX":{"max":999}},"spec":{"keyword":"Nylea's Intervention","searchKind":"card-type","searchValue":"Land","searchLabel":"land card","searchCount":1,"destination":"hand","reveal":true}}]}]},{"label":"Nylea's Intervention deals twice X damage to each creature with flying.","effect":[{"type":"effectProgram","label":"Nylea's Intervention deals twice X damage to each creature with flying.","program":[{"do":"forEach","objects":{"all":{"types":["Creature"],"hasKeyword":"Flying"}},"bind":"flier","body":[{"op":"dealDamage","amount":{"times":[{"stackX":{"max":999}},2]},"targetCardId":{"binding":"flier"}}]}]}]}],"effect":[]},
  },
  {
    name: "Nylea's Presence",
    oracleText: "Enchant land\nWhen this Aura enters, draw a card.\nEnchanted land is every basic land type in addition to its other types.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":1,"green":1},"enchant":"land"},"abilities":[{"kind":"triggered","trigger":"selfEnters","effect":[{"type":"effectProgram","label":"When this Aura enters, draw a card.","program":[{"op":"draw","players":"you","amount":1}]}]},{"kind":"static","affected":"attached","addSubtypes":["Plains","Island","Swamp","Mountain","Forest"]}]},
  },
  {
    name: "Nymris, Oona's Trickster",
    oracleText: "Flash\nFlying\nWhenever you cast your first spell during each opponent's turn, look at the top two cards of your library. Put one of those cards into your hand and the other into your graveyard.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"blue":1,"black":1}},"abilities":[{"kind":"triggered","trigger":"spellCast","cast":{"caster":"you","first":true},"triggerCondition":{"not":{"fact":"yourTurn"}},"effect":[{"type":"effectProgram","label":"Look at the top two cards of your library. Put one of those cards into your hand and the other into your graveyard.","program":[{"do":"chooseObjects","chooser":"you","all":true,"bind":"digLooked","prompt":"The top two cards of your library.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":2}]}}},{"do":"if","condition":{"bound":"digLooked"},"then":[{"do":"chooseObjects","chooser":"you","bind":"digChosen","min":1,"max":1,"prompt":"Choose one card to put into your hand (the other goes into your graveyard).","from":{"cards":{"player":"you","zones":[{"zone":"library","top":2,"where":{"bound":"digLooked"}}]}}},{"op":"digResolve","player":"you","looked":"digLooked","chosen":"digChosen","to":"hand","rest":"graveyard"}]}]}]}]},
  },
  {
    name: "Nyota Uhura, Communications",
    oracleText: "Hailing Frequencies — As Nyota Uhura enters, choose a number between 0 and 10.\nOpen a Channel — Whenever an opponent casts a spell with mana value equal to the chosen number, you draw a card.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"blue":1},"entryProgram":{"type":"effectProgram","label":"Hailing Frequencies — As Nyota Uhura enters, choose a number between 0 and 10.","program":[{"do":"chooseNumber","chooser":"you","bind":"entryNumber","min":0,"max":10,"prompt":"Choose a number between 0 and 10 for Nyota Uhura."},{"op":"recordEntryChoice","field":"chosenNumber","from":"entryNumber"}]}},"abilities":[{"kind":"triggered","trigger":"spellCast","cast":{"caster":"opponent","where":{"statCompare":{"stat":"manaValue","compare":"eq","to":{"sourceChosenNumber":true}}}},"effect":[{"type":"effectProgram","label":"Open a Channel — Whenever an opponent casts a spell with mana value equal to the chosen number, you draw a card.","program":[{"op":"draw","players":"you","amount":1}]}]}]},
  },
  {
    name: "Nyssa of Traken",
    oracleText: "You have no maximum hand size.\nSonic Booster — Whenever Nyssa of Traken attacks, sacrifice any number of artifacts. When you sacrifice one or more artifacts this way, tap up to that many target creatures and draw that many cards.\nDoctor's companion (You can have two commanders if the other is the Doctor.)",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"blue":1}},"abilities":[{"kind":"static","affectedPlayers":"you","playerEffect":{"noMaximumHandSize":true}},{"kind":"triggered","trigger":"selfAttacks","effect":[{"type":"effectProgram","label":"Sacrifice any number of artifacts. When you do, tap up to that many target creatures and draw that many cards.","program":[{"op":"p65cCountedSacrificeReflexive","mode":"nyssa"}]}]}]},
  },
  {
    name: "Nyx",
    oracleText: "Nontoken creatures are enchantments in addition to their other types.\nConstellation — Whenever an enchantment you control enters, you gain 1 life.\nWhenever chaos ensues, choose a color. Add an amount of mana of that color equal to your devotion to that color.",
    face: {"abilities":[{"kind":"static","affected":{"types":["Creature"],"token":false},"addTypes":["Enchantment"]},{"kind":"triggered","trigger":"enchantmentYouControlEnters","effect":[{"type":"effectProgram","label":"You gain 1 life.","program":[{"op":"gainLife","players":"you","amount":1}]}]},{"kind":"triggered","trigger":"chaosEnsues","effect":[{"type":"effectProgram","label":"Choose a color. Add an amount of mana of that color equal to your devotion to that color.","program":[{"do":"chooseOption","chooser":"you","bind":"nyxColor","prompt":"Choose a color for your devotion mana.","from":{"values":[{"value":"white","label":"White"},{"value":"blue","label":"Blue"},{"value":"black","label":"Black"},{"value":"red","label":"Red"},{"value":"green","label":"Green"}]}},{"do":"if","condition":{"chosen":"nyxColor","value":"white"},"then":[{"op":"addMana","player":"you","color":"white","amount":{"devotion":"white","player":"you"}}]},{"do":"if","condition":{"chosen":"nyxColor","value":"blue"},"then":[{"op":"addMana","player":"you","color":"blue","amount":{"devotion":"blue","player":"you"}}]},{"do":"if","condition":{"chosen":"nyxColor","value":"black"},"then":[{"op":"addMana","player":"you","color":"black","amount":{"devotion":"black","player":"you"}}]},{"do":"if","condition":{"chosen":"nyxColor","value":"red"},"then":[{"op":"addMana","player":"you","color":"red","amount":{"devotion":"red","player":"you"}}]},{"do":"if","condition":{"chosen":"nyxColor","value":"green"},"then":[{"op":"addMana","player":"you","color":"green","amount":{"devotion":"green","player":"you"}}]}]}]}]},
  },
  {
    name: "Nyx Herald",
    oracleText: "At the beginning of combat on your turn, target enchanted creature or enchantment creature you control gets +1/+1 and gains trample until end of turn.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"green":1}},"abilities":[{"kind":"triggered","trigger":"yourBeginCombat","targets":[{"cardId":"targetCard","requireCreature":true,"requireController":true,"where":{"anyOf":[{"enchanted":true},{"types":["Enchantment"]}]}}],"effect":[{"type":"effectProgram","label":"At the beginning of combat on your turn, target enchanted creature or enchantment creature you control gets +1/+1 and gains trample until end of turn.","targets":[{"cardId":"targetCard","requireCreature":true,"requireController":true,"where":{"anyOf":[{"enchanted":true},{"types":["Enchantment"]}]}}],"targetCardId":"targetCard","program":[{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"power":1,"toughness":1,"addKeywords":["Trample"],"duration":"untilEndOfTurn"}]}]}]},
  },
  {
    name: "Nyx Infusion",
    oracleText: "Enchant creature\nEnchanted creature gets +2/+2 as long as it's an enchantment. Otherwise, it gets -2/-2.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":2,"black":1},"enchant":"creature"},"abilities":[{"kind":"static","affected":"attached","condition":{"objects":{"attachedToSource":true},"match":{"types":["Creature","Enchantment"]}},"power":2,"toughness":2},{"kind":"static","affected":"attached","condition":{"not":{"objects":{"attachedToSource":true},"match":{"types":["Creature","Enchantment"]}}},"power":-2,"toughness":-2}]},
  },
  {
    name: "Nyxathid",
    oracleText: "As this creature enters, choose an opponent.\nThis creature gets -1/-1 for each card in the chosen player's hand.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"black":2},"entryChoice":"opponent"},"abilities":[{"kind":"static","affected":"self","power":{"times":[-1,{"handSize":{"chosenPlayer":true}}]},"toughness":{"times":[-1,{"handSize":{"chosenPlayer":true}}]}}]},
  },
  {
    name: "Nyxbloom Ancient",
    oracleText: "Trample\nIf you tap a permanent for mana, it produces three times as much of that mana instead.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":4,"green":3}},"abilities":[{"kind":"static","affected":"self","tapPermanentManaTriple":true}]},
  },
  {
    name: "Nyxborn Behemoth",
    oracleText: "This spell costs {X} less to cast, where X is the total mana value of noncreature enchantments you control.\nTrample\n{1}{G}, Sacrifice another enchantment: This creature gains indestructible until end of turn.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":10,"green":2},"costReductions":[{"amount":{"aggregate":{"op":"total","of":"manaValue","zones":["battlefield"],"where":{"types":["Enchantment"],"not":{"types":["Creature"]},"controller":"you"}}}}]},"abilities":[{"kind":"activated","cost":{"manaCost":{"generic":1,"green":1}},"costParts":[{"sacrifice":{"filter":{"types":["Enchantment"],"another":true},"count":1}}],"effect":[{"type":"effectProgram","label":"This creature gains indestructible until end of turn.","program":[{"op":"modify","objects":{"source":true},"addKeywords":["Indestructible"],"duration":"untilEndOfTurn"}]}]}]},
  },
  {
    name: "Nyxborn Eidolon",
    oracleText: "Bestow {4}{B} (If you cast this card for its bestow cost, it's an Aura spell with enchant creature. It becomes a creature again if it's not attached.)\nEnchanted creature gets +2/+1.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"black":1},"bestow":{"generic":4,"black":1}},"abilities":[{"kind":"static","affected":"attached","power":2,"toughness":1}]},
  },
  {
    name: "Nyxborn Hydra",
    oracleText: "Bestow {X}{G}{G} (If you cast this card for its bestow cost, it's an Aura spell with enchant creature. It becomes a creature again if it's not attached.)\nReach, trample\nThis permanent enters with X +1/+1 counters on it.\nEnchanted creature gets +1/+1 for each +1/+1 counter on this Aura and has reach and trample.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":0,"green":1},"variableManaCost":true,"bestow":{"generic":0,"green":2},"bestowX":true,"entryCounterFromX":{"counterType":"+1/+1"}},"abilities":[{"kind":"static","affected":"attached","power":{"counters":"+1/+1","of":{"lookup":"battlefield"}},"toughness":{"counters":"+1/+1","of":{"lookup":"battlefield"}},"keywords":["Reach","Trample"]}]},
  },
  {
    name: "Nyxborn Rollicker",
    oracleText: "Bestow {1}{R} (If you cast this card for its bestow cost, it's an Aura spell with enchant creature. It becomes a creature again if it's not attached.)\nEnchanted creature gets +1/+1.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":0,"red":1},"bestow":{"generic":1,"red":1}},"abilities":[{"kind":"static","affected":"attached","power":1,"toughness":1}]},
  },
  {
    name: "Nyxborn Shieldmate",
    oracleText: "Bestow {2}{W} (If you cast this card for its bestow cost, it's an Aura spell with enchant creature. It becomes a creature again if it's not attached.)\nEnchanted creature gets +1/+2.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":0,"white":1},"bestow":{"generic":2,"white":1}},"abilities":[{"kind":"static","affected":"attached","power":1,"toughness":2}]},
  },
  {
    name: "Nyxborn Triton",
    oracleText: "Bestow {4}{U} (If you cast this card for its bestow cost, it's an Aura spell with enchant creature. It becomes a creature again if it's not attached.)\nEnchanted creature gets +2/+3.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"blue":1},"bestow":{"generic":4,"blue":1}},"abilities":[{"kind":"static","affected":"attached","power":2,"toughness":3}]},
  },
  {
    name: "Nyxborn Unicorn",
    oracleText: "Bestow {3}{W} (If you cast this card for its bestow cost, it's an Aura spell with enchant creature. It becomes a creature again if it's not attached.)\nMentor (Whenever this creature attacks, put a +1/+1 counter on target attacking creature with lesser power.)\nEnchanted creature gets +2/+2 and has mentor.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"white":1},"bestow":{"generic":3,"white":1}},"abilities":[{"kind":"static","affected":"attached","power":2,"toughness":2,"keywords":["Mentor"]}]},
  },
  {
    name: "Nyxborn Wolf",
    oracleText: "Bestow {4}{G} (If you cast this card for its bestow cost, it's an Aura spell with enchant creature. It becomes a creature again if it's not attached.)\nEnchanted creature gets +3/+1.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"green":1},"bestow":{"generic":4,"green":1}},"abilities":[{"kind":"static","affected":"attached","power":3,"toughness":1}]},
  },
  {
    name: "Nocturno of Myra's Marvels",
    oracleText: "As Nocturno of Myra's Marvels enters, choose a word with five or more letters.\nWhenever you cast a spell with the chosen word in its rules text, you draw a card and you lose 2 life.\nPartner (You can have two commanders if both have partner.)",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"black":2},"entryChoice":"word5Plus"},"catalogKeywords":["Partner"],"abilities":[{"kind":"triggered","trigger":"spellCast","cast":{"caster":"you","where":{"containsSourceChosenWord":"textBox"}},"effect":[{"type":"effectProgram","label":"Draw a card and lose 2 life.","program":[{"op":"draw","players":"you","amount":1},{"op":"loseLife","players":"you","amount":2}]}]}]},
  },
  {
    name: "Now I Know My ABC's",
    oracleText: "At the beginning of your upkeep, if you control permanents with names that include all twenty-six letters of the English alphabet, you win the game.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":1,"blue":2}},"abilities":[{"kind":"triggered","trigger":"yourUpkeep","condition":{"fact":"controlsAllAlphabetLetters"},"effect":[{"type":"effectProgram","label":"If you control permanents with names that include all twenty-six letters of the English alphabet, you win the game.","program":[{"do":"if","condition":{"fact":"controlsAllAlphabetLetters"},"then":[{"op":"endGame","result":"win","player":"you"}]}]}]}]},
  },
]
