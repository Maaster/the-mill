// Authored card definitions: f shard 3 (178 cards).
export default [
  {
    name: "Flame Burst",
    oracleText: "Flame Burst deals X damage to any target, where X is 2 plus the number of cards named Flame Burst in all graveyards.",
    spellAbility: {"manaCost":{"generic":1,"red":1},"targets":[{"cardId":"targetCard","seatId":"targetSeat","requirePermanent":true,"requireAnyDamageTarget":true}],"effect":[{"type":"effectProgram","label":"Flame Burst deals X damage to any target, where X is 2 plus the number of cards named Flame Burst in all graveyards.","targets":[{"cardId":"targetCard","seatId":"targetSeat","requirePermanent":true,"requireAnyDamageTarget":true}],"targetCardId":"targetCard","targetSeatId":"targetSeat","program":[{"op":"dealDamage","amount":{"sum":[2,{"graveyardCount":{"players":"all","where":{"name":"Flame Burst"}}}]},"targetCardId":{"slot":"targetCardId"},"targetSeatId":{"slot":"targetSeatId"}}]}]},
  },
  {
    name: "Flame Channeler // Embodiment of Flame",
    oracleText: "When a spell you control deals damage, transform this creature.\n//\nWhenever a spell you control deals damage, put a flame counter on this creature.\n{1}, Remove a flame counter from this creature: Exile the top card of your library. You may play that card this turn.",
    faces: [{"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"red":1}},"abilities":[{"kind":"triggered","trigger":"damageDealt","damage":{"oncePerBatch":true,"conditions":{"sourceIsSpell":true,"sourceFilter":{"controller":"you"}}},"effect":[{"type":"effectProgram","label":"When a spell you control deals damage, transform this creature.","program":[{"op":"transform","objects":{"source":true}}]}]}]},{"permanentSpell":{"permanentType":"creature","manaCost":{"generic":0}},"abilities":[{"kind":"triggered","trigger":"damageDealt","damage":{"oncePerBatch":true,"conditions":{"sourceIsSpell":true,"sourceFilter":{"controller":"you"}}},"effect":[{"type":"effectProgram","label":"Whenever a spell you control deals damage, put a flame counter on this creature.","program":[{"op":"addCounters","objects":{"source":true},"counterType":"flame","amount":1}]}]},{"kind":"activated","cost":{"manaCost":{"generic":1},"removeCounter":{"counterType":"flame","amount":1}},"effect":[{"type":"effectProgram","label":"{1}, Remove a flame counter from this creature: Exile the top card of your library. You may play that card this turn.","program":[{"op":"exileTopForPlay","library":"you","permission":"play","duration":"endOfCurrentTurn"}]}]}]}],
  },
  {
    name: "Flame Discharge",
    oracleText: "Flame Discharge deals X damage to target creature or planeswalker. If you controlled a modified creature as you cast this spell, it deals X plus 2 damage instead. (Equipment, Auras you control, and counters are modifications.)",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":0,"red":1},"variableManaCost":true,"castCheck":{"types":["Creature"],"modified":true},"targets":[{"cardId":"targetCard","requirePermanent":true,"requireCreatureOrPlaneswalker":true}],"effect":[{"type":"effectProgram","label":"Flame Discharge deals X damage to target creature or planeswalker. If you controlled a modified creature as you cast this spell, it deals X plus 2 damage instead. (Equipment, Auras you control, and co","targets":[{"cardId":"targetCard","requirePermanent":true,"requireCreatureOrPlaneswalker":true}],"targetCardId":"targetCard","program":[{"do":"if","condition":{"fact":"castCheckMet"},"then":[{"op":"dealDamage","amount":{"sum":[{"stackX":{"max":999}},2]},"targetCardId":{"slot":"targetCardId"}}],"else":[{"op":"dealDamage","amount":{"stackX":{"max":999}},"targetCardId":{"slot":"targetCardId"}}]}]}]}]},
  },
  {
    name: "Flame Fusillade",
    oracleText: "Until end of turn, permanents you control gain \"{T}: This permanent deals 1 damage to any target.\"",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":3,"red":1},"effect":[{"type":"effectProgram","label":"Permanents you control gain \"{T}: This permanent deals 1 damage to any target.\"","program":[{"op":"grantActivated","objects":{"all":{"controller":"you"}},"abilities":[{"kind":"activated","cost":{"tap":true},"targets":[{"cardId":"targetCard","seatId":"targetSeat","requirePermanent":true,"requireAnyDamageTarget":true}],"effect":[{"type":"effectProgram","label":"This permanent deals 1 damage to any target.","targets":[{"cardId":"targetCard","seatId":"targetSeat","requirePermanent":true,"requireAnyDamageTarget":true}],"targetCardId":"targetCard","targetSeatId":"targetSeat","program":[{"op":"dealDamage","amount":1,"targetCardId":{"slot":"targetCardId"},"targetSeatId":{"slot":"targetSeatId"}}]}]}]}]}]}]},
  },
  {
    name: "Flame of Anor",
    oracleText: "Choose one. If you control a Wizard as you cast this spell, you may choose two instead.\n• Target player draws two cards.\n• Destroy target artifact.\n• Flame of Anor deals 5 damage to target creature.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":1,"blue":1,"red":1},"modes":[{"label":"Target player draws two cards.","targets":[{"seatId":"targetSeat","requirePlayer":true}],"effect":[{"type":"effectProgram","label":"Target player draws two cards.","targets":[{"seatId":"targetSeat","requirePlayer":true}],"targetSeatId":"targetSeat","program":[{"op":"draw","players":{"seat":{"slot":"targetSeatId"}},"amount":2}]}]},{"label":"Destroy target artifact.","targets":[{"cardId":"targetCard","requirePermanent":true,"requireArtifact":true}],"effect":[{"type":"effectProgram","label":"Destroy target artifact.","targets":[{"cardId":"targetCard","requirePermanent":true,"requireArtifact":true}],"targetCardId":"targetCard","program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"}}}]}]},{"label":"Flame of Anor deals 5 damage to target creature.","targets":[{"cardId":"targetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"Flame of Anor deals 5 damage to target creature.","targets":[{"cardId":"targetCard","requireCreature":true}],"targetCardId":"targetCard","program":[{"op":"dealDamage","amount":5,"targetCardId":{"slot":"targetCardId"}}]}]}],"modeCount":{"min":1,"max":1,"moreIf":{"condition":{"exists":{"controller":"you","subtype":"Wizard"}},"max":2}},"effect":[]}]},
  },
  {
    name: "Flame On!",
    oracleText: "Put X +1/+1 counters on target creature, where X is the number of noncreature, nonland cards in your graveyard. It gains flying until end of turn.\nRebound (If you cast this spell from your hand, exile it as it resolves. At the beginning of your next upkeep, you may cast this card from exile without paying its mana cost.)",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":4,"red":1},"rebound":true,"targets":[{"cardId":"targetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"Put X +1/+1 counters on target creature, where X is the number of noncreature, nonland cards in your graveyard. It gains flying until end of turn.","targets":[{"cardId":"targetCard","requireCreature":true}],"targetCardId":"targetCard","program":[{"op":"addCounters","objects":{"card":{"slot":"targetCardId"}},"counterType":"+1/+1","amount":{"graveyardCount":{"players":"you","where":{"not":{"anyTypes":["Creature","Land"]}}}}},{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"addKeywords":["Flying"],"duration":"untilEndOfTurn"}]}]}]},
  },
  {
    name: "Flame Spill",
    oracleText: "Flame Spill deals 4 damage to target creature. Excess damage is dealt to that creature's controller instead.",
    spellAbility: {"manaCost":{"generic":2,"red":1},"targets":[{"cardId":"targetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"Flame Spill deals 4 damage to target creature. Excess damage is dealt to that creature's controller instead.","targets":[{"cardId":"targetCard","requireCreature":true}],"targetCardId":"targetCard","program":[{"do":"choosePlayer","chooser":"you","prompt":"The target's controller","from":{"playerOrController":{"card":{"slot":"targetCardId"}}},"bind":"targetController"},{"op":"dealDamage","amount":4,"targetCardId":{"slot":"targetCardId"},"bindExcess":"excessDamage"},{"do":"forEach","players":{"binding":"targetController"},"bind":"damageRecipient","body":[{"op":"dealDamage","amount":{"boundNumber":"excessDamage"},"targetSeatId":{"binding":"damageRecipient"}}]}]}]},
  },
  {
    name: "Flame Sweep",
    oracleText: "Flame Sweep deals 2 damage to each creature except for creatures you control with flying.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":2,"red":1},"effect":[{"type":"effectProgram","label":"Flame Sweep deals 2 damage to each creature except for creatures you control with flying.","program":[{"op":"dealDamage","amount":2,"objects":{"all":{"types":["Creature"],"not":{"controller":"you","hasKeyword":"Flying"}}}}]}]}]},
  },
  {
    name: "Flame Wave",
    oracleText: "Flame Wave deals 4 damage to target player or planeswalker and each creature that player or that planeswalker's controller controls.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":3,"red":4},"targets":[{"cardId":"targetCard","seatId":"targetSeat","requirePermanent":true,"requirePlaneswalker":true}],"effect":[{"type":"effectProgram","label":"Flame Wave deals 4 damage to target player or planeswalker and each creature that player or that planeswalker's controller controls.","targets":[{"cardId":"targetCard","seatId":"targetSeat","requirePermanent":true,"requirePlaneswalker":true}],"targetCardId":"targetCard","targetSeatId":"targetSeat","program":[{"op":"dealDamage","amount":4,"targetCardId":{"slot":"targetCardId"},"targetSeatId":{"slot":"targetSeatId"}},{"do":"forEach","players":{"playerOrController":{"seat":{"slot":"targetSeatId"}}},"bind":"victim","body":[{"op":"dealDamage","amount":4,"objects":{"all":{"types":["Creature"],"controller":{"binding":"victim"}}}}]},{"do":"forEach","players":{"playerOrController":{"card":{"slot":"targetCardId"}}},"bind":"victim","body":[{"op":"dealDamage","amount":4,"objects":{"all":{"types":["Creature"],"controller":{"binding":"victim"}}}}]}]}]}]},
  },
  {
    name: "Flame-Kin War Scout",
    oracleText: "When another creature enters, sacrifice this creature. If you do, this creature deals 4 damage to that creature.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"red":1}},"abilities":[{"kind":"triggered","trigger":"anotherCreatureEntersAnyController","effect":[{"type":"effectProgram","label":"When another creature enters, sacrifice this creature. If you do, this creature deals 4 damage to that creature.","bindings":{"enteredCreature":"eventCard"},"program":[{"op":"sacrifice","objects":{"source":true},"bind":"sacrificed"},{"do":"if","condition":{"compare":{"boundCards":"sacrificed"},"is":"gte","to":1},"then":[{"do":"forEach","objects":{"binding":"enteredCreature"},"bind":"victim","body":[{"op":"dealDamage","amount":4,"targetCardId":{"binding":"victim"}}]}]}]}]}]},
  },
  {
    name: "Flame-Wreathed Phoenix",
    oracleText: "Flying\nTribute 2 (As this creature enters, an opponent of your choice may put two +1/+1 counters on it.)\nWhen this creature enters, if tribute wasn't paid, it gains haste and \"When this creature dies, return it to its owner's hand.\"",
    permanentSpell: {"speed":"sorcery","permanentType":"creature","manaCost":{"generic":2,"red":2},"instructions":[],"tribute":2},
    triggeredAbilities: [{"eventType":"tribute-not-paid","filterCardId":"sourceCard","instructions":[{"type":"effectProgram","label":"When this creature enters, if tribute wasn't paid, it gains haste and \"When this creature dies, return it to its owner's hand.\"","program":[{"op":"modify","objects":{"source":true},"addKeywords":["Haste"],"duration":"permanent"},{"op":"grantTriggers","objects":{"source":true},"duration":"permanent","triggers":[{"kind":"triggered","trigger":"selfDies","effect":[{"type":"effectProgram","label":"When this creature dies, return it to its owner's hand.","program":[{"op":"moveGraveyardCard","source":true,"to":"hand"}]}]}]}]}]}],
  },
  {
    name: "Flameblade Angel",
    oracleText: "Flying\nWhenever a source an opponent controls deals damage to you or a permanent you control, you may have this creature deal 1 damage to that source's controller.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":4,"red":2}},"abilities":[{"kind":"triggered","trigger":"damageDealt","damage":{"conditions":{"sourceFilter":{"controller":"opponents"},"recipient":{"players":"you","permanents":{"controller":"you"}}}},"effect":[{"type":"effectProgram","label":"You may have this creature deal 1 damage to that source's controller.","bindings":{"sourceCtrl":"eventSourceController"},"program":[{"do":"may","chooser":"you","prompt":"Flameblade Angel: deal 1 damage to that source's controller?","yesLabel":"Do it","noLabel":"Decline","then":[{"op":"dealDamage","amount":1,"targetSeatId":{"binding":"sourceCtrl"}}]}]}]}]},
  },
  {
    name: "Flameblast Dragon",
    oracleText: "Flying\nWhenever this creature attacks, you may pay {X}{R}. If you do, it deals X damage to any target.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":4,"red":2}},"abilities":[{"kind":"triggered","trigger":"selfAttacks","targets":[{"cardId":"targetCard","seatId":"targetSeat","requirePermanent":true,"requireAnyDamageTarget":true}],"effect":[{"type":"effectProgram","label":"Whenever this creature attacks, you may pay {X}{R}. If you do, it deals X damage to any target.","targets":[{"cardId":"targetCard","seatId":"targetSeat","requirePermanent":true,"requireAnyDamageTarget":true}],"targetCardId":"targetCard","targetSeatId":"targetSeat","program":[{"do":"chooseNumber","chooser":"you","prompt":"Choose X for {X}{R}.","min":0,"max":99,"bind":"flameX"},{"op":"payManaPlusX","payer":"you","mana":{"red":1},"plusGeneric":{"boundNumber":"flameX"},"prompt":"Pay {X}{R}?","bind":"flamePaid"},{"do":"if","condition":{"compare":{"boundNumber":"flamePaid"},"is":"eq","to":1},"then":[{"op":"dealDamage","amount":{"boundNumber":"flameX"},"targetCardId":{"slot":"targetCardId"},"targetSeatId":{"slot":"targetSeatId"}}]}]}]}]},
  },
  {
    name: "Flamebraider",
    oracleText: "{T}: Add two mana in any combination of colors. Spend this mana only to cast Elemental spells or activate abilities of Elemental sources.",
    permanentSpell: {"speed":"sorcery","permanentType":"creature","manaCost":{"generic":1,"red":1},"instructions":[]},
    activatedAbilities: [{"kind":"ruleSequence","manaCost":{"generic":0},"tapCost":true,"sacrificeSource":false,"manaAbility":true,"manaChoice":"anyColorPair","manaRestriction":"chosen-type:elemental","instructions":[{"type":"effectProgram","mana":{"seatId":"controller","color":"white","amount":1,"spellRestriction":"chosen-type:elemental"},"program":[{"op":"addMana","fromMana":true}]},{"type":"effectProgram","mana":{"seatId":"controller","color":"white","amount":1,"spellRestriction":"chosen-type:elemental"},"program":[{"op":"addMana","fromMana":true}]}]}],
  },
  {
    name: "Flamebreak",
    oracleText: "Flamebreak deals 3 damage to each creature without flying and each player. Creatures dealt damage this way can't be regenerated this turn.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":0,"red":3},"effect":[{"type":"effectProgram","label":"Flamebreak deals 3 damage to each creature without flying and each player. Creatures dealt damage this way can't be regenerated this turn.","program":[{"do":"forEach","objects":{"all":{"types":["Creature"],"lacksKeyword":"Flying"}},"bind":"flamebreakCreature","body":[{"op":"dealDamage","amount":3,"targetCardId":{"binding":"flamebreakCreature"},"bind":"flamebreakHit"},{"op":"modify","objects":{"binding":"flamebreakHit"},"addKeywords":["Can't be regenerated"],"duration":"untilEndOfTurn"}]},{"do":"forEach","players":"all","bind":"flamebreakPlayer","body":[{"op":"dealDamage","amount":3,"targetSeatId":{"binding":"flamebreakPlayer"}}]}]}]}]},
  },
  {
    name: "Flamehold Grappler",
    oracleText: "First strike\nWhen this creature enters, copy the next spell you cast this turn when you cast it. You may choose new targets for the copy. (A copy of a permanent spell becomes a token.)",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":0,"blue":1,"red":1,"white":1}},"abilities":[{"kind":"triggered","trigger":"selfEnters","effect":[{"type":"effectProgram","label":"When this creature enters, copy the next spell you cast this turn when you cast it. You may choose new targets for the copy.","program":[{"op":"grantNextSpellCopy","anySpell":true}]}]}]},
  },
  {
    name: "Flamekin Bladewhirl",
    oracleText: "As an additional cost to cast this spell, reveal an Elemental card from your hand or pay {3}.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"red":1},"additionalCostChoices":[[{"reveal":{"filter":{"creatureType":"Elemental"},"count":1}}],[{"mana":{"generic":3}}]]},"abilities":[]},
  },
  {
    name: "Flamekin Herald",
    oracleText: "Commander spells you cast have cascade. (Whenever you cast a commander, exile cards from the top of your library until you exile a nonland card with lesser mana value. You may cast it without paying its mana cost. Put the exiled cards on the bottom in a random order.)",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"red":1}},"abilities":[{"kind":"static","affectedPlayers":"you","playerEffect":{"grantSpellKeywords":{"spells":{"commander":true},"keywords":["Cascade"]}}}]},
  },
  {
    name: "Flamerush Rider",
    oracleText: "Whenever this creature attacks, create a token that's a copy of another target attacking creature and that's tapped and attacking. Exile the token at end of combat.\nDash {2}{R}{R} (You may cast this spell for its dash cost. If you do, it gains haste, and it's returned from the battlefield to its owner's hand at the beginning of the next end step.)",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":4,"red":1},"dash":{"generic":2,"red":2}},"catalogKeywords":["Dash"],"abilities":[{"kind":"triggered","trigger":"selfAttacks","targets":[{"cardId":"targetCard","requireCreature":true,"requirePermanent":true,"requireAttacking":true,"excludeSourceCard":true}],"effect":[{"type":"effectProgram","label":"Whenever this creature attacks, create a token that's a copy of another target attacking creature and that's tapped and attacking. Exile the token at end of combat.","targets":[{"cardId":"targetCard","requireCreature":true,"requirePermanent":true,"requireAttacking":true,"excludeSourceCard":true}],"targetCardId":"targetCard","program":[{"op":"createTokenCopy","of":"creature","objects":{"card":{"slot":"targetCardId"}},"tapped":true,"bind":"copy"},{"op":"enterAttacking","cardsFrom":"copy"},{"do":"delayedTrigger","when":{"events":["end-of-combat-step"],"card":{"binding":"copy"}},"label":"At end of combat: exile the token","expires":"endOfTurn","program":[{"op":"exilePermanent","objects":{"binding":"copy"}}]}]}]}]},
  },
  {
    name: "Flames of the Blood Hand",
    oracleText: "Flames of the Blood Hand deals 4 damage to target player or planeswalker. The damage can't be prevented. If that player or that planeswalker's controller would gain life this turn, that player gains no life instead.",
    spellAbility: {"manaCost":{"generic":2,"red":1},"targets":[{"cardId":"targetCard","seatId":"targetSeat","requirePermanent":true,"requirePlaneswalker":true}],"effect":[{"type":"effectProgram","label":"Flames of the Blood Hand deals 4 unpreventable damage to target player or planeswalker. That player (or the planeswalker's controller) gains no life this turn.","targets":[{"cardId":"targetCard","seatId":"targetSeat","requirePermanent":true,"requirePlaneswalker":true}],"targetCardId":"targetCard","targetSeatId":"targetSeat","program":[{"op":"dealDamage","amount":4,"targetCardId":{"slot":"targetCardId"},"targetSeatId":{"slot":"targetSeatId"},"cantBePrevented":true},{"op":"restrictPlayers","players":{"playerOrController":{"card":{"slot":"targetCardId"},"seat":{"slot":"targetSeatId"}}},"restriction":"cantGainLife"}]}]},
  },
  {
    name: "Flames of the Raze-Boar",
    oracleText: "Flames of the Raze-Boar deals 4 damage to target creature an opponent controls. Then Flames of the Raze-Boar deals 2 damage to each other creature that player controls if you control a creature with power 4 or greater.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":5,"red":1},"targets":[{"cardId":"targetCard","requireCreature":true,"requireOpponentControlled":true}],"effect":[{"type":"effectProgram","label":"Flames of the Raze-Boar deals 4 damage to target creature an opponent controls. Then Flames of the Raze-Boar deals 2 damage to each other creature that player controls if you control a creature with p","targets":[{"cardId":"targetCard","requireCreature":true,"requireOpponentControlled":true}],"targetCardId":"targetCard","program":[{"do":"choosePlayer","chooser":"you","prompt":"The target creature's controller.","from":{"playerOrController":{"card":{"slot":"targetCardId"}}},"bind":"targetController"},{"op":"dealDamage","amount":4,"targetCardId":{"slot":"targetCardId"}},{"do":"if","condition":{"exists":{"types":["Creature"],"controller":"you","power":{"gte":4}}},"then":[{"op":"dealDamage","amount":2,"objects":{"all":{"types":["Creature"],"controller":{"binding":"targetController"},"excludeCard":{"slot":"targetCardId"}}}}]}]}]}]},
  },
  {
    name: "Flamescroll Celebrant // Revel in Silence",
    oracleText: "Whenever an opponent activates an ability that isn't a mana ability, this creature deals 1 damage to that player.\n{1}{R}: This creature gets +2/+0 until end of turn.\n//\nYour opponents can't cast spells or activate planeswalkers' loyalty abilities this turn.\nExile Revel in Silence.",
    faces: [{"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"red":1}},"abilities":[{"kind":"triggered","trigger":"abilityActivated","activated":{"activator":"opponent","kind":"nonMana"},"effect":[{"type":"effectProgram","label":"Whenever an opponent activates an ability that isn't a mana ability, this creature deals 1 damage to that player.","bindings":{"celebrantOpp":"eventPlayer"},"program":[{"op":"dealDamage","amount":1,"targetSeatId":{"binding":"celebrantOpp"}}]}]},{"kind":"activated","cost":{"manaCost":{"generic":1,"red":1}},"effect":[{"type":"effectProgram","label":"{1}{R}: This creature gets +2/+0 until end of turn.","program":[{"op":"modify","objects":{"source":true},"power":2,"toughness":0,"duration":"untilEndOfTurn"}]}]}]},{"abilities":[{"kind":"spell","manaCost":{"generic":0,"white":2},"effect":[{"type":"effectProgram","label":"Your opponents can't cast spells or activate planeswalkers' loyalty abilities this turn.\nExile Revel in Silence.","program":[{"op":"restrictPlayers","players":"opponents","restriction":"cantCastSpells"},{"op":"restrictPlayers","players":"opponents","restriction":"cantActivateLoyaltyAbilities"},{"op":"moveResolvingSpell","to":"exile"}]}]}]}],
  },
  {
    name: "Flameshadow Conjuring",
    oracleText: "Whenever a nontoken creature you control enters, you may pay {R}. If you do, create a token that's a copy of that creature. That token gains haste. Exile it at the beginning of the next end step.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":3,"red":1}},"abilities":[{"kind":"triggered","trigger":"permanentEnters","enters":{"where":{"types":["Creature"],"controller":"you","token":false}},"effect":[{"type":"effectProgram","label":"You may pay {R}. If you do, create a token that's a copy of that creature. That token gains haste. Exile it at the beginning of the next end step.","bindings":{"enteredCreature":"eventCard"},"program":[{"do":"payCost","payer":"you","mana":{"red":1},"prompt":"Flameshadow Conjuring: pay {R} to create a token copy?","payLabel":"Pay {R}","declineLabel":"Decline","else":[],"then":[{"op":"createTokenCopy","of":"creature","objects":{"binding":"enteredCreature"},"exileAtNextEndStep":true,"lastKnown":true,"bind":"copyToken"},{"do":"if","condition":{"bound":"copyToken"},"then":[{"op":"modify","objects":{"binding":"copyToken"},"addKeywords":["Haste"],"duration":"permanent"}]}]}]}]}]},
  },
  {
    name: "Flameshot",
    oracleText: "You may discard a Mountain card rather than pay this spell's mana cost.\nFlameshot deals 3 damage divided as you choose among one, two, or three target creatures.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":3,"red":1},"alternativeCosts":[{"id":"flameshot","parts":[{"discard":{"filter":{"subtype":"Mountain"},"count":1}}]}],"targets":[{"cardId":"targetCard","requireCreature":true,"minTargets":1,"maxTargets":3,"divideAmount":3}],"effect":[{"type":"effectProgram","label":"Flameshot deals 3 damage divided as you choose among one, two, or three target creatures.","targets":[{"cardId":"targetCard","requireCreature":true,"minTargets":1,"maxTargets":3,"divideAmount":3}],"targetCardId":"targetCard","program":[{"op":"dealDamage","amount":{"slot":"dividedAmount","else":0},"targetCardId":{"slot":"targetCardId"}}]}]}]},
  },
  {
    name: "Flameskull",
    oracleText: "Flying\nThis creature can't block.\nRejuvenation — When this creature dies, exile it. If you do, exile the top card of your library. Until the end of your next turn, you may play one of those cards. (If you cast Flameskull this way, you can't play the other card, and vice versa.)",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"red":2}},"abilities":[{"kind":"static","affected":"self","keywords":["Can't block"]},{"kind":"triggered","trigger":"selfDies","effect":[{"type":"effectProgram","label":"Rejuvenation — When this creature dies, exile it. If you do, exile the top card of your library. Until the end of your next turn, you may play one of those cards.","program":[{"op":"exileGraveyardCard","source":true,"bind":"self"},{"do":"if","condition":{"bound":"self"},"then":[{"op":"grantPlayPermission","cardsFrom":"self","permission":"play","duration":"endOfNextTurn","oneAmong":true},{"op":"exileTopForPlay","library":"you","permission":"play","amount":1,"duration":"endOfNextTurn","oneAmong":true}]}]}]}]},
  },
  {
    name: "Flamestick Courier",
    oracleText: "You may choose not to untap this creature during your untap step.\n{2}{R}, {T}: Target Goblin creature gets +2/+2 and has haste for as long as this creature remains tapped.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"red":1},"mayChooseNotToUntap":true},"abilities":[{"kind":"activated","cost":{"manaCost":{"generic":2,"red":1},"tap":true},"targets":[{"cardId":"targetCard","requireCreature":true,"where":{"subtype":"Goblin"}}],"effect":[{"type":"effectProgram","label":"Target Goblin creature gets +2/+2 and has haste for as long as this creature remains tapped.","targets":[{"cardId":"targetCard","requireCreature":true,"where":{"subtype":"Goblin"}}],"targetCardId":"targetCard","program":[{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"power":2,"toughness":2,"addKeywords":["Haste"],"duration":"whileSourceTapped"}]}]}]},
  },
  {
    name: "Flametongue Yearling",
    oracleText: "Multikicker {2} (You may pay an additional {2} any number of times as you cast this spell.)\nThis creature enters with a +1/+1 counter on it for each time it was kicked.\nWhen this creature enters, it deals damage equal to its power to target creature.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":0,"red":2},"multikicker":true,"entryCounters":[{"counterType":"+1/+1","count":{"timesKicked":true}}]},"abilities":[{"kind":"triggered","trigger":"selfEnters","targets":[{"cardId":"targetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"It deals damage equal to its power to target creature.","targets":[{"cardId":"targetCard","requireCreature":true}],"targetCardId":"targetCard","program":[{"op":"dealDamage","amount":{"powerOfSource":{"lookup":"battlefieldOrSnapshot"}},"targetCardId":{"slot":"targetCardId"}}]}]}]},
  },
  {
    name: "Flamewar, Brash Veteran // Flamewar, Streetwise Operative",
    oracleText: "More Than Meets the Eye {B}{R} (You may cast this card converted for {B}{R}.)\nSacrifice another artifact: Put a +1/+1 counter on Flamewar and convert it. Activate only as a sorcery.\n{1}, Discard your hand: Put all exiled cards you own with intel counters on them into your hand.\n//\nLiving metal (During your turn, this Vehicle is also a creature.)\nMenace, deathtouch\nWhenever Flamewar deals combat damage to a player, exile that many cards from the top of your library face down. Put an intel counter on each of them. Convert Flamewar.",
    faces: [{"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"black":1,"red":1},"moreThanMeetsTheEye":{"black":1,"red":1}},"catalogKeywords":["More Than Meets the Eye"],"abilities":[{"kind":"activated","cost":{},"sorcerySpeed":true,"costParts":[{"sacrifice":{"filter":{"types":["Artifact"],"controller":"you","another":true},"count":1}}],"effect":[{"type":"effectProgram","label":"Sacrifice another artifact: Put a +1/+1 counter on Flamewar and convert it. Activate only as a sorcery.","program":[{"op":"addCounters","objects":{"source":true},"counterType":"+1/+1","amount":1},{"op":"transform","objects":{"source":true}}]}]},{"kind":"activated","cost":{"manaCost":{"generic":1}},"costParts":[{"discard":{"all":true}}],"effect":[{"type":"effectProgram","label":"{1}, Discard your hand: Put all exiled cards you own with intel counters on them into your hand.","program":[{"op":"moveAllCards","players":"you","zones":["exile"],"where":{"owner":"you","counters":{"type":"intel","count":{"gte":1}}},"to":"hand"}]}]}]},{"permanentSpell":{"permanentType":"artifact","manaCost":{"generic":0}},"catalogKeywords":["Living metal","Menace","Deathtouch"],"abilities":[{"kind":"triggered","trigger":"selfCombatDamagesPlayer","effect":[{"type":"effectProgram","label":"Whenever Flamewar deals combat damage to a player, exile that many cards from the top of your library face down. Put an intel counter on each of them. Convert Flamewar.","amount":"eventDamageAmount","program":[{"op":"exileFromLibrary","player":"you","amount":{"slot":"amount","else":0},"faceDown":true,"counter":"intel"},{"op":"transform","objects":{"source":true}}]}]}]}],
  },
  {
    name: "Flaming Fist Officer",
    oracleText: "Whenever another creature you control leaves the battlefield, put a +1/+1 counter on this creature.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"white":1}},"abilities":[{"kind":"triggered","trigger":"permanentLeaves","leaves":{"destination":"any","where":{"controller":"you","types":["Creature"],"another":true}},"effect":[{"type":"effectProgram","label":"Put a +1/+1 counter on this creature.","program":[{"op":"addCounters","objects":{"source":true},"counterType":"+1/+1","amount":1}]}]}]},
  },
  {
    name: "Flaming Gambit",
    oracleText: "Flaming Gambit deals X damage to target player or planeswalker. That player or that planeswalker's controller may choose a creature they control and have Flaming Gambit deal that damage to it instead.\nFlashback {X}{R}{R} (You may cast this card from your graveyard for its flashback cost. Then exile it.)",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":0,"red":1},"variableManaCost":true,"flashbackCost":{"generic":0,"red":2},"targets":[{"cardId":"targetCard","seatId":"targetSeat","requirePermanent":true,"requirePlaneswalker":true}],"effect":[{"type":"effectProgram","label":"Flaming Gambit deals X damage to target player or planeswalker. That player or that planeswalker's controller may choose a creature they control and have Flaming Gambit deal that damage to it instead.","targets":[{"cardId":"targetCard","seatId":"targetSeat","requirePermanent":true,"requirePlaneswalker":true}],"targetCardId":"targetCard","targetSeatId":"targetSeat","program":[{"op":"bindPlayer","player":{"playerOrController":{"card":{"slot":"targetCardId"},"seat":{"slot":"targetSeatId"}}},"bind":"victim"},{"do":"chooseObjects","chooser":{"binding":"victim"},"bind":"redirect","min":0,"max":1,"prompt":"You may choose a creature you control to take the Flaming Gambit damage instead.","from":{"types":["Creature"],"controller":{"binding":"victim"}}},{"do":"if","condition":{"bound":"redirect"},"then":[{"op":"dealDamage","amount":{"stackX":{"max":999}},"targetCardId":{"binding":"redirect"}}],"else":[{"op":"dealDamage","amount":{"stackX":{"max":999}},"targetCardId":{"slot":"targetCardId"},"targetSeatId":{"slot":"targetSeatId"}}]}]}]}]},
  },
  {
    name: "Flaming Tyrannosaurus",
    oracleText: "Menace\nParadox — Whenever you cast a spell from anywhere other than your hand, this creature deals 3 damage to any target. Then put a +1/+1 counter on this creature.\nWhen this creature dies, it deals damage equal to its power to each opponent.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":5,"red":2}},"abilities":[{"kind":"triggered","trigger":"spellCast","cast":{"caster":"you","origin":"notHand"},"targets":[{"cardId":"targetCard","seatId":"targetSeat","requirePermanent":true,"requireAnyDamageTarget":true}],"effect":[{"type":"effectProgram","label":"This creature deals 3 damage to any target. Then put a +1/+1 counter on this creature.","targets":[{"cardId":"targetCard","seatId":"targetSeat","requirePermanent":true,"requireAnyDamageTarget":true}],"targetCardId":"targetCard","targetSeatId":"targetSeat","program":[{"op":"dealDamage","amount":3,"targetCardId":{"slot":"targetCardId"},"targetSeatId":{"slot":"targetSeatId"}},{"op":"addCounters","objects":{"source":true},"counterType":"+1/+1","amount":1}]}]},{"kind":"triggered","trigger":"selfDies","effect":[{"type":"effectProgram","label":"It deals damage equal to its power to each opponent.","program":[{"do":"forEach","players":"opponents","bind":"opp","body":[{"op":"dealDamage","amount":{"powerOfSource":{"lookup":"battlefieldOrSnapshot"}},"targetSeatId":{"binding":"opp"}}]}]}]}]},
  },
  {
    name: "Flare of Cultivation",
    oracleText: "You may sacrifice a nontoken green creature rather than pay this spell's mana cost.\nSearch your library for up to two basic land cards, reveal those cards, put one onto the battlefield tapped and the other into your hand, then shuffle.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":1,"green":2},"alternativeCosts":[{"parts":[{"sacrifice":{"filter":{"types":["Creature"],"hasColor":"G","token":false},"count":1}}]}],"effect":[{"type":"effectProgram","label":"Search your library for up to two basic land cards, reveal those cards, put one onto the battlefield tapped and the other into your hand, then shuffle.","program":[{"op":"searchLibrary","player":"you","spec":{"keyword":"Flare of Cultivation","searchKind":"basic-land","searchValue":"Basic","searchLabel":"basic land card","searchCount":2,"destination":"battlefieldTapped","searchDestinations":["battlefieldTapped","hand"],"reveal":true}}]}]}]},
  },
  {
    name: "Flare of Denial",
    oracleText: "You may sacrifice a nontoken blue creature rather than pay this spell's mana cost.\nCounter target spell.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":1,"blue":2},"alternativeCosts":[{"parts":[{"sacrifice":{"filter":{"controller":"you","types":["Creature"],"token":false,"hasColor":"U"},"count":1}}]}],"targets":[{"stackObjectId":"targetStackObjectId","zone":"stack"}],"effect":[{"type":"effectProgram","label":"Counter target spell.","targets":[{"stackObjectId":"targetStackObjectId","zone":"stack"}],"targetStackObjectId":"targetStackObject","program":[{"op":"counter","stackObject":{"slot":"targetStackObjectId"}}]}]}]},
  },
  {
    name: "Flare of Duplication",
    oracleText: "You may sacrifice a nontoken red creature rather than pay this spell's mana cost.\nCopy target instant or sorcery spell. You may choose new targets for the copy.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":1,"red":2},"alternativeCosts":[{"id":"flare","parts":[{"sacrifice":{"filter":{"types":["Creature"],"hasColor":"R","token":false},"count":1}}]}],"targets":[{"stackObjectId":"targetStackObjectId","zone":"stack","requireAnySpellType":["Instant","Sorcery"]}],"effect":[{"type":"effectProgram","label":"Copy target instant or sorcery spell. You may choose new targets for the copy.","targets":[{"stackObjectId":"targetStackObjectId","zone":"stack","requireAnySpellType":["Instant","Sorcery"]}],"targetStackObjectId":"targetStackObject","program":[{"op":"copySpell","stackObjectId":{"slot":"targetStackObjectId"},"count":1,"chooseNewTargets":true}]}]}]},
  },
  {
    name: "Flare of Faith",
    oracleText: "Target creature gets +2/+2 until end of turn. If it's a Human, instead it gets +3/+3 and gains indestructible until end of turn.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":1,"white":1},"targets":[{"cardId":"targetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"Target creature gets +2/+2 until end of turn. If it's a Human, instead it gets +3/+3 and gains indestructible until end of turn.","targets":[{"cardId":"targetCard","requireCreature":true}],"targetCardId":"targetCard","program":[{"do":"if","condition":{"objects":{"card":{"slot":"targetCardId"}},"match":{"creatureType":"Human"}},"then":[{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"power":3,"toughness":3,"addKeywords":["Indestructible"],"duration":"untilEndOfTurn"}],"else":[{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"power":2,"toughness":2,"duration":"untilEndOfTurn"}]}]}]}]},
  },
  {
    name: "Flare of Fortitude",
    oracleText: "You may sacrifice a nontoken white creature rather than pay this spell's mana cost.\nUntil end of turn, your life total can't change, and permanents you control gain hexproof and indestructible.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":2,"white":2},"alternativeCosts":[{"parts":[{"sacrifice":{"filter":{"types":["Creature"],"hasColor":"W","token":false},"count":1}}]}],"effect":[{"type":"effectProgram","label":"Until end of turn, your life total can't change, and permanents you control gain hexproof and indestructible.","program":[{"op":"restrictPlayers","players":"you","restriction":"lifeTotalCantChange"},{"op":"modify","objects":{"all":{"controller":"you"}},"addKeywords":["Hexproof","Indestructible"],"duration":"untilEndOfTurn"}]}]}]},
  },
  {
    name: "Flare of Malice",
    oracleText: "You may sacrifice a nontoken black creature rather than pay this spell's mana cost.\nEach opponent sacrifices a creature or planeswalker with the greatest mana value among creatures and planeswalkers they control.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":2,"black":2},"alternativeCosts":[{"parts":[{"sacrifice":{"filter":{"types":["Creature"],"hasColor":"B","token":false},"count":1}}]}],"effect":[{"type":"effectProgram","label":"Each opponent sacrifices a creature or planeswalker with the greatest mana value among creatures and planeswalkers they control.","program":[{"do":"forEach","players":"opponents","bind":"victim","body":[{"do":"chooseObjects","chooser":{"binding":"victim"},"prompt":"Choose a creature or planeswalker you control with the greatest mana value.","from":{"anyTypes":["Creature","Planeswalker"],"controller":{"binding":"victim"},"canBeSacrificed":true,"greatestManaValueAmong":{"anyTypes":["Creature","Planeswalker"],"controller":{"binding":"victim"}}},"count":1,"bind":"sacrificed"},{"op":"sacrifice","objects":{"all":{"bound":"sacrificed"}}}]}]}]}]},
  },
  {
    name: "Flaring Cinder",
    oracleText: "When this creature enters and whenever you cast a spell with mana value 4 or greater, you may discard a card. If you do, draw a card.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1},"hybridMana":[{"options":["blue","red"]},{"options":["blue","red"]}]},"abilities":[{"kind":"triggered","trigger":"selfEnters","effect":[{"type":"effectProgram","label":"You may discard a card. If you do, draw a card.","program":[{"op":"discard","player":"you","count":1,"optional":true,"prompt":"Flaring Cinder: you may discard a card. If you do, draw a card.","bind":"discarded"},{"do":"if","condition":{"bound":"discarded"},"then":[{"op":"draw","players":"you","amount":1}]}]}]},{"kind":"triggered","trigger":"youCastSpellManaValue4OrMore","effect":[{"type":"effectProgram","label":"You may discard a card. If you do, draw a card.","program":[{"op":"discard","player":"you","count":1,"optional":true,"prompt":"Flaring Cinder: you may discard a card. If you do, draw a card.","bind":"discarded"},{"do":"if","condition":{"bound":"discarded"},"then":[{"op":"draw","players":"you","amount":1}]}]}]}]},
  },
  {
    name: "Flaring Flame-Kin",
    oracleText: "As long as this creature is enchanted, it gets +2/+2, has trample, and has \"{R}: This creature gets +1/+0 until end of turn.\"",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"red":1}},"abilities":[{"kind":"static","affected":"self","condition":{"objects":{"source":true},"match":{"enchanted":true}},"power":2,"toughness":2,"keywords":["Trample"],"grantAbilities":[{"kind":"activated","cost":{"manaCost":{"generic":0,"red":1}},"effect":[{"type":"effectProgram","label":"This creature gets +1/+0 until end of turn.","program":[{"op":"modify","objects":{"source":true},"power":1,"duration":"untilEndOfTurn"}]}]}]}]},
  },
  {
    name: "Flaring Pain",
    oracleText: "Damage can't be prevented this turn.\nFlashback {R} (You may cast this card from your graveyard for its flashback cost. Then exile it.)",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":1,"red":1},"flashbackCost":{"generic":0,"red":1},"effect":[{"type":"effectProgram","label":"Damage can't be prevented this turn.","program":[{"op":"damageCantBePreventedThisTurn"}]}]}]},
  },
  {
    name: "Flash",
    oracleText: "You may put a creature card from your hand onto the battlefield. If you do, sacrifice it unless you pay its mana cost reduced by {2}.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":1,"blue":1},"effect":[{"type":"effectProgram","label":"You may put a creature card from your hand onto the battlefield. If you do, sacrifice it unless you pay its mana cost reduced by {2}.","program":[{"do":"chooseOption","chooser":"you","bind":"handCard","prompt":"You may put a creature card from your hand onto the battlefield.","from":{"cards":{"player":"you","zones":[{"zone":"hand","where":{"types":["Creature"]},"label":"Put","labelSuffix":"onto the battlefield"}],"decline":"Decline"}}},{"do":"if","condition":{"bound":"handCard"},"then":[{"op":"putHandPermanent","player":"you","cardFrom":"handCard","bind":"flashedCreature"},{"do":"payCost","payer":"you","manaCostOf":{"binding":"flashedCreature"},"reduceGeneric":2,"prompt":"Pay its mana cost reduced by {2}, or sacrifice it.","payLabel":"Pay mana cost reduced by {2}","declineLabel":"Sacrifice it","then":[],"else":[{"op":"sacrifice","objects":{"binding":"flashedCreature"}}]}]}]}]}]},
  },
  {
    name: "Flash Conscription",
    oracleText: "Untap target creature and gain control of it until end of turn. That creature gains haste until end of turn. If {W} was spent to cast this spell, the creature gains \"Whenever this creature deals combat damage, you gain that much life\" until end of turn.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":5,"red":1},"targets":[{"cardId":"targetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"Untap target creature and gain control of it until end of turn. That creature gains haste until end of turn. If {W} was spent to cast this spell, the creature gains \"Whenever this creature deals comba","targets":[{"cardId":"targetCard","requireCreature":true}],"targetCardId":"targetCard","program":[{"op":"untap","objects":{"card":{"slot":"targetCardId"}}},{"op":"gainControlUntilEndOfTurn","objects":{"card":{"slot":"targetCardId"}}},{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"addKeywords":["Haste"],"duration":"untilEndOfTurn"},{"do":"if","condition":{"compare":{"manaSpent":"white"},"is":"gte","to":1},"then":[{"op":"grantTriggers","objects":{"card":{"slot":"targetCardId"}},"duration":"untilEndOfTurn","triggers":[{"kind":"triggered","trigger":"damageDealt","damage":{"combat":true,"oncePerBatch":true,"conditions":{"sourceIsSelf":true}},"effect":[{"type":"effectProgram","label":"Whenever this creature deals combat damage, you gain that much life.","amount":"eventDamageAmount","program":[{"op":"gainLife","players":"you","amount":{"slot":"amount","else":0}}]}]}]}]}]}]}]},
  },
  {
    name: "Flash Foliage",
    oracleText: "Cast this spell only during combat after blockers are declared.\nCreate a 1/1 green Saproling creature token that's blocking target creature attacking you.\nDraw a card.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":2,"green":1},"castCondition":{"duringStep":"afterBlockers"},"targets":[{"cardId":"targetCard","requireCreature":true,"where":{"attackingYou":true}}],"effect":[{"type":"effectProgram","label":"Create a 1/1 green Saproling creature token that's blocking target creature attacking you. Draw a card.","targets":[{"cardId":"targetCard","requireCreature":true,"where":{"attackingYou":true}}],"targetCardId":"targetCard","program":[{"op":"createTokens","amount":1,"token":{"name":"Saproling","typeLine":"Token Creature — Saproling","power":1,"toughness":1,"colors":["G"],"keywords":[]},"bind":"foliageSaproling"},{"op":"enterBlocking","cardsFrom":"foliageSaproling","attackerCard":{"slot":"targetCardId"}},{"op":"draw","players":"you","amount":1}]}]}]},
  },
  {
    name: "Flash of Defiance",
    oracleText: "Green creatures and white creatures can't block this turn.\nFlashback—{1}{R}, Pay 3 life. (You may cast this card from your graveyard for its flashback cost. Then exile it.)",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":1,"red":1},"effect":[{"type":"effectProgram","label":"Green creatures and white creatures can't block this turn.","program":[{"op":"modify","objects":{"all":{"types":["Creature"],"anyOf":[{"hasColor":"G"},{"hasColor":"W"}]}},"addKeywords":["Can't block"],"duration":"untilEndOfTurn"}]}],"flashbackCost":{"generic":1,"red":1},"flashbackCostParts":[{"payLife":3}]}]},
  },
  {
    name: "Flash of Insight",
    oracleText: "Look at the top X cards of your library. Put one of them into your hand and the rest on the bottom of your library in any order.\nFlashback—{1}{U}, Exile X blue cards from your graveyard. (You may cast this card from your graveyard for its flashback cost, then exile it. You can't exile Flash of Insight to pay for its own flashback cost.)",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":1,"blue":1},"variableManaCost":true,"flashbackCost":{"generic":1,"blue":1},"flashbackCostParts":[{"exileFromGraveyard":{"filter":{"hasColor":"U"},"count":"X"}}],"effect":[{"type":"effectProgram","label":"Look at the top X cards of your library. Put one of them into your hand and the rest on the bottom of your library in any order.","program":[{"do":"if","condition":{"compare":{"stackX":{"max":999}},"is":"gt","to":0},"then":[{"do":"chooseObjects","chooser":"you","all":true,"bind":"digLooked","prompt":"Look at the top X cards of your library.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":{"stackX":{"max":999}}}]}}},{"do":"if","condition":{"bound":"digLooked"},"then":[{"do":"chooseObjects","chooser":"you","bind":"digChosen","prompt":"Choose 1 card to put into your hand.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":{"stackX":{"max":999}},"where":{"bound":"digLooked"}}]}},"min":1,"max":1},{"do":"chooseObjects","chooser":"you","all":true,"bind":"digRest","prompt":"The remaining cards.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":{"stackX":{"max":999}},"where":{"bound":"digLooked","notBound":"digChosen"}}]}}},{"do":"orderObjects","chooser":"you","objects":"digRest","bind":"digOrder","prompt":"Order the remaining cards for the bottom of your library."},{"op":"digResolve","player":"you","looked":"digLooked","chosen":"digChosen","order":"digOrder","to":"hand","rest":"libraryBottom"}]}]}]}]}]},
  },
  {
    name: "Flash Photography",
    oracleText: "You may cast this spell as though it had flash if it targets a permanent you control.\nCreate a token that's a copy of target permanent.\nFlashback {4}{U}{U}",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":2,"blue":2},"flashbackCost":{"generic":4,"blue":2},"flashIfTargets":{"controller":"you"},"targets":[{"cardId":"targetCard","requirePermanent":true}],"effect":[{"type":"effectProgram","label":"Create a token that's a copy of target permanent.","targets":[{"cardId":"targetCard","requirePermanent":true}],"targetCardId":"targetCard","program":[{"op":"createTokenCopy","of":"any","objects":{"card":{"slot":"targetCardId"}},"targetController":"any"}]}]}]},
  },
  {
    name: "Flash Thompson, Spider-Fan",
    oracleText: "Flash\nWhen Flash Thompson enters, choose one or both —\n• Heckle — Tap target creature.\n• Hero Worship — Untap target creature.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"white":1}},"abilities":[{"kind":"triggered","trigger":"selfEnters","effect":[],"modeCount":{"min":1,"max":2},"modes":[{"label":"Heckle — Tap target creature.","targets":[{"cardId":"targetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"Tap target creature.","targets":[{"cardId":"targetCard","requireCreature":true}],"targetCardId":"targetCard","program":[{"op":"tap","objects":{"card":{"slot":"targetCardId"}}}]}]},{"label":"Hero Worship — Untap target creature.","targets":[{"cardId":"secondTargetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"Untap target creature.","targets":[{"cardId":"secondTargetCard","requireCreature":true}],"secondTargetCardId":"secondTargetCard","program":[{"op":"untap","objects":{"card":{"slot":"secondTargetCardId"}}}]}]}]}]},
  },
  {
    name: "Flatline",
    oracleText: "Creatures your opponents control have base power and toughness 0/1 until end of turn.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":2,"blue":1},"effect":[{"type":"effectProgram","label":"Creatures your opponents control have base power and toughness 0/1 until end of turn.","program":[{"op":"modify","objects":{"all":{"types":["Creature"],"controller":"opponents"}},"basePower":0,"baseToughness":1,"duration":"untilEndOfTurn"}]}]}]},
  },
  {
    name: "Flawless Forgery",
    oracleText: "Casualty 3 (As you cast this spell, you may sacrifice a creature with power 3 or greater. When you do, copy this spell and you may choose a new target for the copy.)\nExile target instant or sorcery card from an opponent's graveyard. Copy that card. You may cast the copy without paying its mana cost.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":3,"blue":2},"casualty":3,"targets":[{"cardId":"targetCard","zone":"graveyard","requireOpponent":true,"where":{"anyOf":[{"types":["Instant"]},{"types":["Sorcery"]}]}}],"effect":[{"type":"effectProgram","label":"Exile target instant or sorcery card from an opponent's graveyard. Copy that card. You may cast the copy without paying its mana cost.","targets":[{"cardId":"targetCard","zone":"graveyard","requireOpponent":true,"where":{"anyOf":[{"types":["Instant"]},{"types":["Sorcery"]}]}}],"targetCardId":"targetCard","program":[{"op":"exileGraveyardCard","card":{"slot":"targetCardId"},"bind":"chosen"},{"do":"offerCast","chooser":"you","cardsFrom":"chosen","cast":{"copy":true,"free":true},"maxCount":1,"bind":"played","prompt":"You may cast the copy without paying its mana cost."}]}]}]},
  },
  {
    name: "Flawless Maneuver",
    oracleText: "If you control a commander, you may cast this spell without paying its mana cost.\nCreatures you control gain indestructible until end of turn.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":2,"white":1},"alternativeCosts":[{"parts":[{"mana":{"generic":0}}],"condition":{"exists":{"commander":true,"controller":"you"}}}],"effect":[{"type":"effectProgram","label":"Creatures you control gain indestructible until end of turn.","program":[{"op":"modify","objects":{"all":{"types":["Creature"],"controller":"you"}},"addKeywords":["Indestructible"],"duration":"untilEndOfTurn"}]}]}]},
  },
  {
    name: "Flaxen Intruder // Welcome Home",
    oracleText: "Whenever this creature deals combat damage to a player, you may sacrifice it. When you do, destroy target artifact or enchantment.\n//\nCreate three 2/2 green Bear creature tokens. (Then exile this card. You may cast the creature later from exile.)",
    faces: [{"permanentSpell":{"permanentType":"creature","manaCost":{"generic":0,"green":1}},"abilities":[{"kind":"triggered","trigger":"selfCombatDamagesPlayer","effect":[{"type":"effectProgram","label":"You may sacrifice this creature. When you do, destroy target artifact or enchantment.","program":[{"do":"may","chooser":"you","prompt":"Sacrifice Flaxen Intruder?","yesLabel":"Do it","noLabel":"Decline","then":[{"op":"sacrifice","objects":{"source":true},"bind":"sacrificedSelf"},{"do":"if","condition":{"bound":"sacrificedSelf"},"then":[{"do":"reflexiveTrigger","label":"When you do, destroy target artifact or enchantment.","targetKind":"permanent","targets":[{"cardId":"targetCard","requireArtifactOrEnchantment":true}],"program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"}}}]}]}]}]}]}]},{"abilities":[{"kind":"spell","manaCost":{"generic":5,"green":2},"effect":[{"type":"effectProgram","label":"Create three 2/2 green Bear creature tokens.","program":[{"op":"createTokens","amount":3,"token":{"name":"Bear","typeLine":"Creature — Bear","power":2,"toughness":2,"colors":["G"],"keywords":[]}}]}]}]}],
  },
  {
    name: "Flay",
    oracleText: "Target player discards a card at random. Then that player discards another card at random unless they pay {1}.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":3,"black":1},"targets":[{"seatId":"targetSeat","requirePlayer":true}],"effect":[{"type":"effectProgram","label":"Target player discards a card at random. Then that player discards another card at random unless they pay {1}.","targets":[{"seatId":"targetSeat","requirePlayer":true}],"targetSeatId":"targetSeat","program":[{"op":"discard","player":{"seat":{"slot":"targetSeatId"}},"count":1,"random":true},{"do":"payCost","payer":{"seat":{"slot":"targetSeatId"}},"mana":{"generic":1},"prompt":"Flay: pay {1} to avoid discarding another card at random?","payLabel":"Pay {1}","declineLabel":"Discard at random","then":[],"else":[{"op":"discard","player":{"seat":{"slot":"targetSeatId"}},"count":1,"random":true}]}]}]}]},
  },
  {
    name: "Flay Essence",
    oracleText: "Exile target creature or planeswalker. You gain life equal to the number of counters on it.",
    spellAbility: {"manaCost":{"generic":1,"black":2},"targets":[{"cardId":"targetCard","requirePermanent":true,"requireCreatureOrPlaneswalker":true}],"effect":[{"type":"effectProgram","label":"Exile target creature or planeswalker. You gain life equal to the number of counters on it.","targets":[{"cardId":"targetCard","requirePermanent":true,"requireCreatureOrPlaneswalker":true}],"targetCardId":"targetCard","program":[{"op":"bindNumber","bind":"counterCount","amount":{"countersOf":{"card":{"slot":"targetCardId"},"counters":"all"}}},{"op":"exilePermanent","objects":{"card":{"slot":"targetCardId"}}},{"op":"gainLife","players":"you","amount":{"boundNumber":"counterCount"}}]}]},
  },
  {
    name: "Flayed Nim",
    oracleText: "Whenever this creature deals combat damage to a creature, that creature's controller loses that much life.\n{2}{B}: Regenerate this creature.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"black":1}},"abilities":[{"kind":"triggered","trigger":"selfCombatDamagesCreature","effect":[{"type":"effectProgram","label":"That creature's controller loses that much life.","bindings":{"damagedCreature":"eventTargetCard","dealt":"eventDamageValue"},"program":[{"op":"bindPlayer","player":{"controllerOfBound":"damagedCreature"},"bind":"damagedCtrl"},{"op":"loseLife","players":{"binding":"damagedCtrl"},"amount":{"boundNumber":"dealt"}}]}]},{"kind":"activated","cost":{"manaCost":{"generic":2,"black":1}},"effect":[{"type":"effectProgram","label":"Regenerate this creature.","program":[{"op":"regenerate","objects":{"source":true}}]}]}]},
  },
  {
    name: "Flayer of Loyalties",
    oracleText: "When you cast this spell, gain control of target creature until end of turn. Untap that creature. Until end of turn, it has base power and toughness 10/10 and gains trample, annihilator 2, and haste.\nAnnihilator 2 (Whenever this creature attacks, defending player sacrifices two permanents of their choice.)\nTrample",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":8,"colorless":2}},"abilities":[{"kind":"triggered","trigger":"selfCast","targets":[{"cardId":"targetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"Gain control of target creature until end of turn, untap it, and give it base 10/10, trample, haste and annihilator 2 until end of turn.","targets":[{"cardId":"targetCard","requireCreature":true}],"targetCardId":"targetCard","program":[{"op":"gainControlUntilEndOfTurn","objects":{"card":{"slot":"targetCardId"}}},{"op":"untap","objects":{"card":{"slot":"targetCardId"}}},{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"basePower":10,"baseToughness":10,"addKeywords":["Trample","Haste"],"duration":"untilEndOfTurn"},{"op":"grantTriggers","objects":{"card":{"slot":"targetCardId"}},"duration":"untilEndOfTurn","triggers":[{"kind":"triggered","trigger":"selfAttacks","effect":[{"type":"effectProgram","bindings":{"defendingPlayer":"eventDefendingPlayer"},"label":"Annihilator 2: defending player sacrifices two permanents.","program":[{"do":"forEach","players":{"binding":"defendingPlayer"},"bind":"defender","body":[{"do":"chooseObjects","chooser":{"binding":"defender"},"bind":"sacrificed","min":2,"max":2,"prompt":"Annihilator 2: choose two permanents to sacrifice.","from":{"controller":{"binding":"defender"},"canBeSacrificed":true}},{"op":"sacrifice","objects":{"binding":"sacrificed"}}]}]}]}]}]}]}]},
  },
  {
    name: "Flayer of the Hatebound",
    oracleText: "Undying (When this creature dies, if it had no +1/+1 counters on it, return it to the battlefield under its owner's control with a +1/+1 counter on it.)\nWhenever this creature or another creature enters from your graveyard, that creature deals damage equal to its power to any target.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":5,"red":1}},"abilities":[{"kind":"triggered","trigger":"permanentEnters","enters":{"where":{"types":["Creature"]},"from":"yourGraveyard"},"targets":[{"cardId":"targetCard","seatId":"targetSeat","requirePermanent":true,"requireAnyDamageTarget":true}],"effect":[{"type":"effectProgram","label":"Whenever this creature or another creature enters from your graveyard, that creature deals damage equal to its power to any target.","targets":[{"cardId":"targetCard","seatId":"targetSeat","requirePermanent":true,"requireAnyDamageTarget":true}],"targetCardId":"targetCard","targetSeatId":"targetSeat","bindings":{"entered":"eventCard"},"program":[{"op":"dealDamage","amount":{"powerOf":{"card":{"binding":"entered"}}},"sourceCardId":{"binding":"entered"},"targetCardId":{"slot":"targetCardId"},"targetSeatId":{"slot":"targetSeatId"}}]}]}]},
  },
  {
    name: "Flaying Tendrils",
    oracleText: "Devoid (This card has no color.)\nAll creatures get -2/-2 until end of turn. If a creature would die this turn, exile it instead.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":1,"black":2},"catalogKeywords":["Devoid"],"effect":[{"type":"effectProgram","label":"All creatures get -2/-2 until end of turn. If a creature would die this turn, exile it instead.","program":[{"op":"modify","objects":{"all":{"types":["Creature"]}},"power":-2,"toughness":-2,"duration":"untilEndOfTurn"},{"op":"addReplacement","effect":{"sourceCardId":"sourceCard","controllerSeatId":"controller","eventType":"dies","duration":"untilEndOfTurn","condition":{"dying":{"types":["Creature"]}},"operation":{"type":"moveInstead","to":"exile"}}}]}]}]},
  },
  {
    name: "Fledgling Dragon",
    oracleText: "Flying\nThreshold — As long as there are seven or more cards in your graveyard, this creature gets +3/+3 and has \"{R}: This creature gets +1/+0 until end of turn.\"",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"red":2}},"abilities":[{"kind":"static","affected":"self","power":3,"toughness":3,"condition":{"compare":{"graveyardSize":"you"},"is":"gte","to":7}},{"kind":"static","affected":"self","condition":{"compare":{"graveyardSize":"you"},"is":"gte","to":7},"grantAbilities":[{"kind":"activated","cost":{"manaCost":{"generic":0,"red":1}},"effect":[{"type":"effectProgram","label":"This creature gets +1/+0 until end of turn.","program":[{"op":"modify","objects":{"source":true},"power":1,"duration":"untilEndOfTurn"}]}]}]}]},
  },
  {
    name: "Fledgling Osprey",
    oracleText: "This creature has flying as long as it's enchanted.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":0,"blue":1}},"abilities":[{"kind":"static","affected":"self","keywords":["Flying"],"condition":{"objects":{"source":true},"match":{"enchanted":true}}}]},
  },
  {
    name: "Fleecemane Lion",
    oracleText: "{3}{G}{W}: Monstrosity 1. (If this creature isn't monstrous, put a +1/+1 counter on it and it becomes monstrous.)\nAs long as this creature is monstrous, it has hexproof and indestructible.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"green":1,"white":1}},"abilities":[{"kind":"activated","cost":{"manaCost":{"generic":3,"green":1,"white":1}},"effect":[{"type":"effectProgram","label":"Monstrosity 1.","program":[{"do":"if","condition":{"objects":{"source":true},"match":{"monstrous":false}},"then":[{"op":"designate","objects":{"source":true},"designation":"monstrous","eventX":1},{"op":"addCounters","objects":{"source":true},"counterType":"+1/+1","amount":1}]}]}]},{"kind":"static","affected":"self","condition":{"objects":{"source":true},"match":{"monstrous":true}},"keywords":["Hexproof","Indestructible"]}]},
  },
  {
    name: "Fleet Captain Christopher Pike",
    oracleText: "Yes — {1}, {T}: Untap two other target creatures.\nNo — {2}, {T}: Tap two other target creatures.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"blue":1}},"abilities":[{"kind":"activated","cost":{"manaCost":{"generic":1},"tap":true},"targets":[{"cardId":"targetCard","requireCreature":true,"excludeSourceCard":true,"minTargets":2,"maxTargets":2}],"effect":[{"type":"effectProgram","label":"Untap two other target creatures.","targets":[{"cardId":"targetCard","requireCreature":true,"excludeSourceCard":true,"minTargets":2,"maxTargets":2}],"targetCardId":"targetCard","dropIllegalTargets":true,"program":[{"op":"untap","objects":{"card":{"slot":"targetCardId"}}}]}]},{"kind":"activated","cost":{"manaCost":{"generic":2},"tap":true},"targets":[{"cardId":"targetCard","requireCreature":true,"excludeSourceCard":true,"minTargets":2,"maxTargets":2}],"effect":[{"type":"effectProgram","label":"Tap two other target creatures.","targets":[{"cardId":"targetCard","requireCreature":true,"excludeSourceCard":true,"minTargets":2,"maxTargets":2}],"targetCardId":"targetCard","dropIllegalTargets":true,"program":[{"op":"tap","objects":{"card":{"slot":"targetCardId"}}}]}]}]},
  },
  {
    name: "Fleet Swallower",
    oracleText: "Whenever this creature attacks, target player mills half their library, rounded up.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":5,"blue":2}},"abilities":[{"kind":"triggered","trigger":"selfAttacks","targets":[{"seatId":"targetSeat","requirePlayer":true}],"effect":[{"type":"effectProgram","targets":[{"seatId":"targetSeat","requirePlayer":true}],"targetSeatId":"targetSeat","label":"Whenever this creature attacks, target player mills half their library, rounded up.","program":[{"op":"mill","players":{"seat":{"slot":"targetSeatId"}},"amount":{"half":{"librarySize":"subject"},"round":"up"}}]}]}]},
  },
  {
    name: "Fleeting Flight",
    oracleText: "Put a +1/+1 counter on target creature. It gains flying until end of turn. Prevent all combat damage that would be dealt to it this turn.",
    spellAbility: {"manaCost":{"generic":0,"white":1},"targets":[{"cardId":"targetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"Put a +1/+1 counter on target creature. It gains flying until end of turn. Prevent all combat damage that would be dealt to it this turn.","targets":[{"cardId":"targetCard","requireCreature":true}],"targetCardId":"targetCard","program":[{"op":"addCounters","objects":{"card":{"slot":"targetCardId"}},"counterType":"+1/+1","amount":1},{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"addKeywords":["Flying"],"duration":"untilEndOfTurn"},{"op":"preventAllDamage","objects":{"card":{"slot":"targetCardId"}},"dealtTo":true,"combatOnly":true}]}]},
  },
  {
    name: "Fleeting Reflection",
    oracleText: "Target creature you control gains hexproof until end of turn. Untap that creature. Until end of turn, it becomes a copy of up to one other target creature.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":1,"blue":1},"targets":[{"cardId":"targetCard","requireCreature":true,"requireController":true},{"cardId":"secondTargetCard","requireCreature":true,"requireDifferentTarget":true,"minTargets":0,"maxTargets":1}],"effect":[{"type":"effectProgram","label":"Target creature you control gains hexproof until end of turn. Untap that creature.","targets":[{"cardId":"targetCard","requireCreature":true,"requireController":true},{"cardId":"secondTargetCard","requireCreature":true,"requireDifferentTarget":true,"minTargets":0,"maxTargets":1}],"targetCardId":"targetCard","program":[{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"addKeywords":["Hexproof"],"duration":"untilEndOfTurn"},{"op":"untap","objects":{"card":{"slot":"targetCardId"}}}]},{"type":"effectProgram","label":"Until end of turn, it becomes a copy of up to one other target creature.","targetCardId":"targetCard","secondTargetCardId":"secondTargetCard","requireAllTargets":true,"program":[{"op":"becomeCopy","card":{"slot":"secondTargetCardId"},"objects":{"card":{"slot":"targetCardId"}},"duration":"untilEndOfTurn"}]}]}]},
  },
  {
    name: "Flensing Raptor",
    oracleText: "Flying\nToxic 1 (Players dealt combat damage by this creature also get a poison counter.)\nWhen this creature enters, another target creature you control with toxic gets +1/+1 and gains flying until end of turn.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"white":1}},"abilities":[{"kind":"triggered","trigger":"selfEnters","targets":[{"cardId":"targetCard","requireCreature":true,"requireController":true,"where":{"hasKeyword":"Toxic","another":true}}],"effect":[{"type":"effectProgram","label":"When this creature enters, another target creature you control with toxic gets +1/+1 and gains flying until end of turn.","targets":[{"cardId":"targetCard","requireCreature":true,"requireController":true,"where":{"hasKeyword":"Toxic","another":true}}],"targetCardId":"targetCard","program":[{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"power":1,"toughness":1,"addKeywords":["Flying"],"duration":"untilEndOfTurn"}]}]}]},
  },
  {
    name: "Flesh // Blood",
    oracleText: "Exile target creature card from a graveyard. Put X +1/+1 counters on target creature, where X is the power of the card you exiled.\nFuse (You may cast one or both halves of this card from your hand.)\n//\nTarget creature you control deals damage equal to its power to any target.\nFuse (You may cast one or both halves of this card from your hand.)",
    faces: [{"abilities":[{"kind":"spell","manaCost":{"generic":3,"black":1,"green":1},"fuse":true,"targets":[{"cardId":"targetCard","zone":"graveyard","requireCreature":true},{"cardId":"secondTargetCard","requirePermanent":true,"requireCreature":true}],"effect":[{"type":"effectProgram","label":"Exile target creature card from a graveyard. Put X +1/+1 counters on target creature, where X is the power of the card you exiled.","targets":[{"cardId":"targetCard","zone":"graveyard","requireCreature":true},{"cardId":"secondTargetCard","requirePermanent":true,"requireCreature":true}],"targetCardId":"targetCard","secondTargetCardId":"secondTargetCard","dropIllegalTargets":true,"program":[{"op":"exileGraveyardCard","card":{"slot":"targetCardId"},"bind":"fleshExiled"},{"do":"if","condition":{"bound":"fleshExiled"},"then":[{"op":"addCounters","objects":{"card":{"slot":"secondTargetCardId"}},"counterType":"+1/+1","amount":{"boundCards":"fleshExiled","aggregate":"sumPower"}}]}]}]}]},{"abilities":[{"kind":"spell","manaCost":{"generic":0,"red":1,"green":1},"targets":[{"cardId":"targetCard","requirePermanent":true,"requireCreature":true,"requireController":true,"targetGroup":true},{"cardId":"secondTargetCard","seatId":"targetSeat","requirePermanent":true,"requireAnyDamageTarget":true}],"effect":[{"type":"effectProgram","label":"Target creature you control deals damage equal to its power to any target.","targets":[{"cardId":"targetCard","requirePermanent":true,"requireCreature":true,"requireController":true,"targetGroup":true},{"cardId":"secondTargetCard","seatId":"targetSeat","requirePermanent":true,"requireAnyDamageTarget":true}],"targetCardId":"targetCard","secondTargetCardId":"secondTargetCard","targetSeatId":"targetSeat","requireAllTargets":true,"program":[{"op":"dealDamage","amount":{"powerOf":{"card":{"slot":"targetCardId"}}},"targetCardId":{"slot":"secondTargetCardId"},"targetSeatId":{"slot":"targetSeatId"},"sourceCardId":{"slot":"targetCardId"}}]}]}]}],
  },
  {
    name: "Flesh Duplicate",
    oracleText: "You may have this creature enter as a copy of any creature on the battlefield, except it has vanishing 3 if that creature doesn't have vanishing. (A permanent with vanishing 3 enters with three time counters on it. At the beginning of your upkeep, remove a time counter from it. When the last is removed, sacrifice it.)",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":0,"blue":2},"entersAsCopy":{"from":{"types":["Creature"]},"prompt":"You may have Flesh Duplicate enter as a copy of any creature on the battlefield.","exceptions":{"vanishingIfLacks":3}}},"abilities":[]},
  },
  {
    name: "Flesh Reaver",
    oracleText: "Whenever this creature deals damage to a creature or opponent, this creature deals that much damage to you.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"black":1}},"abilities":[{"kind":"triggered","trigger":"damageDealt","damage":{"conditions":{"sourceIsSelf":true,"recipient":{"players":"opponents","permanents":{"types":["Creature"]}}}},"effect":[{"type":"effectProgram","label":"This creature deals that much damage to you.","bindings":{"dealt":"eventDamageValue"},"program":[{"do":"forEach","players":"you","bind":"self","body":[{"op":"dealDamage","amount":{"boundNumber":"dealt"},"targetSeatId":{"binding":"self"}}]}]}]}]},
  },
  {
    name: "Fleshless Gladiator",
    oracleText: "Corrupted — {2}{B}: Return this card from your graveyard to the battlefield tapped. You lose 1 life. Activate only if an opponent has three or more poison counters.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"black":1}},"abilities":[{"kind":"activated","cost":{"manaCost":{"generic":2,"black":1}},"activationZone":"graveyard","restriction":{"condition":{"playerExists":{"set":"opponents","where":{"poisonCounters":{"gte":3}}}}},"effect":[{"type":"effectProgram","label":"Corrupted — {2}{B}: Return this card from your graveyard to the battlefield tapped. You lose 1 life. Activate only if an opponent has three or more poison counters.","program":[{"op":"returnFromGraveyardToBattlefield","source":true,"kind":"tapped"},{"op":"loseLife","players":"you","amount":1}]}]}]},
  },
  {
    name: "Flexible Waterbender",
    oracleText: "Vigilance\nWaterbend {3}: This creature has base power and toughness 5/2 until end of turn. (While paying a waterbend cost, you can tap your artifacts and creatures to help. Each one pays for {1}.)",
    permanentSpell: {"speed":"sorcery","permanentType":"creature","manaCost":{"generic":3,"blue":1},"instructions":[]},
    activatedAbilities: [{"kind":"ruleSequence","manaCost":{"generic":3},"waterbendManaDiscount":3,"sacrificeSource":false,"additionalPermanentCost":{"action":"tap","filter":"artifactOrCreature","count":"waterbend"},"allowSourceAdditionalCost":true,"tapCost":false,"instructions":[{"type":"effectProgram","label":"This creature has base power and toughness 5/2 until end of turn.","program":[{"op":"modify","objects":{"source":true},"basePower":5,"baseToughness":2,"duration":"untilEndOfTurn"}]}]}],
  },
  {
    name: "Flickerform",
    oracleText: "Enchant creature\n{2}{W}{W}: Exile enchanted creature and all Auras attached to it. At the beginning of the next end step, return that card to the battlefield under its owner's control. If you do, return the other cards exiled this way to the battlefield under their owners' control attached to that creature.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":1,"white":1},"enchant":"creature"},"abilities":[{"kind":"activated","cost":{"manaCost":{"generic":2,"white":2}},"effect":[{"type":"effectProgram","label":"Exile enchanted creature and all Auras attached to it. At the beginning of the next end step, return that card to the battlefield under its owner's control. If you do, return the other cards exiled th","program":[{"do":"chooseObjects","chooser":"you","all":true,"bind":"host","prompt":"Enchanted creature.","from":{"types":["Creature"],"equippedBySource":true}},{"do":"if","condition":{"bound":"host"},"then":[{"do":"chooseObjects","chooser":"you","all":true,"bind":"auras","prompt":"Auras attached to enchanted creature.","from":{"subtype":"Aura","attachedTo":{"bound":"host"}}},{"op":"move","objects":{"binding":"host"},"to":"exile","bind":"exiledHost"},{"op":"move","objects":{"binding":"auras"},"to":"exile","bind":"exiledAuras"},{"do":"delayedTrigger","label":"Return the exiled creature and Auras attached to it to the battlefield under their owners' control.","when":{"events":["turn-end-step-begins"]},"program":[{"op":"returnExiledToBattlefield","cardFrom":"exiledHost","under":"owner"},{"do":"if","condition":{"exists":{"bound":"exiledHost"}},"then":[{"do":"forEach","entries":"exiledAuras","bind":"oneAura","body":[{"op":"returnExiledToBattlefield","cardFrom":"oneAura","under":"owner","attachTo":{"binding":"exiledHost"}}]}]}]}]}]}]}]},
  },
  {
    name: "Flickering Hound",
    oracleText: "Whenever you cast a creature spell, exile up to one other target creature you control, then return that card to the battlefield under its owner's control.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"white":1}},"abilities":[{"kind":"triggered","trigger":"youCastCreatureSpell","targets":[{"cardId":"targetCard","requireCreature":true,"requireController":true,"excludeSourceCard":true,"minTargets":0,"maxTargets":1}],"effect":[{"type":"effectProgram","label":"Exile up to one other target creature you control, then return that card to the battlefield under its owner's control.","targets":[{"cardId":"targetCard","requireCreature":true,"requireController":true,"excludeSourceCard":true,"minTargets":0,"maxTargets":1}],"targetCardId":"targetCard","program":[{"op":"blink","objects":{"card":{"slot":"targetCardId"}},"underOwner":true}]}]}]},
  },
  {
    name: "Flickering Spirit",
    oracleText: "Flying\n{3}{W}: Exile this creature, then return it to the battlefield under its owner's control.",
    permanentSpell: {"speed":"sorcery","permanentType":"creature","manaCost":{"generic":3,"white":1},"instructions":[]},
    activatedAbilities: [{"kind":"ruleSequence","sacrificeSource":false,"manaCost":{"generic":3,"white":1},"tapCost":false,"instructions":[{"type":"effectProgram","label":"Exile this creature, then return it to the battlefield under its owner's control.","program":[{"op":"blink","objects":{"source":true},"underOwner":true}]}]}],
  },
  {
    name: "Flickering Ward",
    oracleText: "Enchant creature\nAs this Aura enters, choose a color.\nEnchanted creature has protection from the chosen color. This effect doesn't remove this Aura.\n{W}: Return this Aura to its owner's hand.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"white":1},"enchant":"creature","entryChoice":"color"},"abilities":[{"kind":"static","affected":{"equippedBySource":true},"fromSourceChoice":"protection"},{"kind":"activated","cost":{"manaCost":{"white":1}},"effect":[{"type":"effectProgram","label":"Return this Aura to its owner's hand.","program":[{"op":"move","objects":{"source":true},"to":"hand","creature":false}]}]}]},
  },
  {
    name: "Fling",
    oracleText: "As an additional cost to cast this spell, sacrifice a creature.\nFling deals damage equal to the sacrificed creature's power to any target.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":1,"red":1},"additionalCosts":[{"sacrifice":{"filter":{"types":["Creature"]},"count":1}}],"targets":[{"cardId":"targetCard","seatId":"targetSeat","requirePermanent":true,"requireAnyDamageTarget":true}],"effect":[{"type":"effectProgram","label":"Fling deals damage equal to the sacrificed creature's power to any target.","targets":[{"cardId":"targetCard","seatId":"targetSeat","requirePermanent":true,"requireAnyDamageTarget":true}],"targetCardId":"targetCard","targetSeatId":"targetSeat","program":[{"op":"dealDamage","amount":{"atLeast":0,"of":{"sacrificed":"power"}},"targetCardId":{"slot":"targetCardId"},"targetSeatId":{"slot":"targetSeatId"}}]}]}]},
  },
  {
    name: "Flip the Switch",
    oracleText: "Counter target spell unless its controller pays {4}. Create a 2/2 black Zombie creature token with decayed. (It can't block. When it attacks, sacrifice it at end of combat.)",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":2,"blue":1},"targets":[{"stackObjectId":"targetStackObjectId","zone":"stack"}],"effect":[{"type":"effectProgram","label":"Counter target spell unless its controller pays {4}. Create a 2/2 black Zombie creature token with decayed.","targets":[{"stackObjectId":"targetStackObjectId","zone":"stack"}],"targetStackObjectId":"targetStackObject","program":[{"do":"payCost","payer":{"controllerOfStackObject":{"slot":"targetStackObjectId"}},"mana":{"generic":4},"prompt":"Pay {4} to prevent your spell from being countered?","payLabel":"Pay {4}","declineLabel":"Don't pay","then":[],"else":[{"op":"counter","stackObject":{"slot":"targetStackObjectId"}}]},{"op":"createTokens","amount":1,"token":{"name":"Zombie","typeLine":"Creature — Zombie","colors":["B"],"power":2,"toughness":2,"keywords":["Decayed"]}}]}]}]},
  },
  {
    name: "Flitterstep Eidolon",
    oracleText: "Bestow {5}{U} (If you cast this card for its bestow cost, it's an Aura spell with enchant creature. It becomes a creature again if it's not attached.)\nThis creature can't be blocked.\nEnchanted creature gets +1/+1 and can't be blocked.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"blue":1},"bestow":{"generic":5,"blue":1}},"abilities":[{"kind":"static","affected":"self","keywords":["Can't be blocked"]},{"kind":"static","affected":"attached","power":1,"toughness":1,"keywords":["Can't be blocked"]}]},
  },
  {
    name: "Flitterwing Nuisance",
    oracleText: "Flying\nThis creature enters with a -1/-1 counter on it.\n{2}{U}, Remove a counter from this creature: Whenever a creature you control deals combat damage to a player or planeswalker this turn, draw a card.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":0,"blue":1},"entryCounters":[{"counterType":"-1/-1","amount":1}]},"abilities":[{"kind":"activated","cost":{"manaCost":{"generic":2,"blue":1},"removeCounter":{"counterType":"any","amount":1}},"effect":[{"type":"effectProgram","label":"Whenever a creature you control deals combat damage to a player or planeswalker this turn, draw a card.","program":[{"do":"delayedTrigger","label":"Whenever a creature you control deals combat damage to a player this turn, draw a card.","when":{"events":["damage-dealt"],"combat":true,"toPlayer":true,"source":{"types":["Creature"],"controller":"you"}},"repeat":"always","expires":"endOfTurn","program":[{"op":"draw","players":"you","amount":1}]},{"do":"delayedTrigger","label":"Whenever a creature you control deals combat damage to a planeswalker this turn, draw a card.","when":{"events":["damage-dealt"],"combat":true,"to":{"types":["Planeswalker"]},"source":{"types":["Creature"],"controller":"you"}},"repeat":"always","expires":"endOfTurn","program":[{"op":"draw","players":"you","amount":1}]}]}]}]},
  },
  {
    name: "Flitting Guerrilla",
    oracleText: "Flying\nWhen this creature dies, each player mills two cards. Then you may exile this card. When you do, put target creature or battle card from your graveyard on top of your library. (To mill two cards, a player puts the top two cards of their library into their graveyard.)",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"black":1}},"abilities":[{"kind":"triggered","trigger":"selfDies","effect":[{"type":"effectProgram","label":"When this creature dies, each player mills two cards. Then you may exile this card. When you do, put target creature or battle card from your graveyard on top of your library.","program":[{"op":"mill","players":"all","amount":2},{"do":"may","chooser":"you","prompt":"Exile Flitting Guerrilla?","yesLabel":"Exile it","noLabel":"Decline","then":[{"op":"exileGraveyardCard","source":true,"bind":"exiledGuerrilla"},{"do":"if","condition":{"compare":{"boundCards":"exiledGuerrilla"},"is":"gte","to":1},"then":[{"do":"reflexiveTrigger","label":"When you do, put target creature or battle card from your graveyard on top of your library.","targetKind":"graveyardCard","targets":[{"cardId":"targetCard","zone":"graveyard","requireController":true,"where":{"anyOf":[{"types":["Creature"]},{"types":["Battle"]}]}}],"program":[{"op":"moveGraveyardCard","card":{"slot":"targetCardId"},"to":"libraryTop"}]}]}]}]}]}]},
  },
  {
    name: "Flitwing, Lyev Detective",
    oracleText: "Flying\nIf you would create one or more tokens, you may create that many Clue tokens instead. (They're artifacts with \"{2}, Sacrifice this token: Draw a card.\")",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"blue":1}},"abilities":[{"kind":"replacement","eventType":"token-creation","affects":"controller","modification":{"type":"replaceTokenChoice","optional":true,"tokens":[{"name":"Clue","typeLine":"Token Artifact — Clue","colors":[],"keywords":[],"oracleText":"{2}, Sacrifice this token: Draw a card."}]}}]},
  },
  {
    name: "Floating Shield",
    oracleText: "Enchant creature\nAs this Aura enters, choose a color.\nEnchanted creature has protection from the chosen color. This effect doesn't remove this Aura.\nSacrifice this Aura: Target creature gains protection from the chosen color until end of turn.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":2,"white":1},"enchant":"creature","entryChoice":"color"},"abilities":[{"kind":"static","affected":{"equippedBySource":true},"fromSourceChoice":"protection"},{"kind":"activated","cost":{"sacrificeSelf":true},"targets":[{"cardId":"targetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"Target creature gains protection from the chosen color until end of turn.","targets":[{"cardId":"targetCard","requireCreature":true}],"targetCardId":"targetCard","program":[{"do":"if","condition":{"sourceChose":"white"},"then":[{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"addKeywords":["Protection from white"],"duration":"untilEndOfTurn"}]},{"do":"if","condition":{"sourceChose":"blue"},"then":[{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"addKeywords":["Protection from blue"],"duration":"untilEndOfTurn"}]},{"do":"if","condition":{"sourceChose":"black"},"then":[{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"addKeywords":["Protection from black"],"duration":"untilEndOfTurn"}]},{"do":"if","condition":{"sourceChose":"red"},"then":[{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"addKeywords":["Protection from red"],"duration":"untilEndOfTurn"}]},{"do":"if","condition":{"sourceChose":"green"},"then":[{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"addKeywords":["Protection from green"],"duration":"untilEndOfTurn"}]}]}]}]},
  },
  {
    name: "Floating-Dream Zubera",
    oracleText: "When this creature dies, draw a card for each Zubera that died this turn.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"blue":1}},"abilities":[{"kind":"triggered","trigger":"selfDies","effect":[{"type":"effectProgram","label":"When this creature dies, draw a card for each Zubera that died this turn.","program":[{"op":"draw","players":"you","amount":{"thisTurn":{"event":"putIntoGraveyardFromBattlefield","where":{"subtype":"Zubera"}}}}]}]}]},
  },
  {
    name: "Flock Impostor",
    oracleText: "Changeling (This card is every creature type.)\nFlash\nFlying\nWhen this creature enters, return up to one other target creature you control to its owner's hand.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"white":1}},"abilities":[{"kind":"triggered","trigger":"selfEnters","targets":[{"cardId":"targetCard","requireCreature":true,"requireController":true,"excludeSourceCard":true,"minTargets":0,"maxTargets":1}],"effect":[{"type":"effectProgram","label":"Return up to one other target creature you control to its owner's hand.","targets":[{"cardId":"targetCard","requireCreature":true,"requireController":true,"excludeSourceCard":true,"minTargets":0,"maxTargets":1}],"targetCardId":"targetCard","program":[{"op":"move","objects":{"card":{"slot":"targetCardId"}},"to":"hand"}]}]}]},
  },
  {
    name: "Flock of Rabid Sheep",
    oracleText: "Flip X coins. For each flip you win, create a 2/2 green Sheep creature token named Rabid Sheep.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":0,"green":2},"variableManaCost":true,"effect":[{"type":"effectProgram","label":"Flip X coins. For each flip you win, create a 2/2 green Sheep creature token named Rabid Sheep.","program":[{"op":"bindNumber","bind":"sheepFlips","amount":0},{"op":"bindNumber","bind":"sheepWins","amount":0},{"do":"repeat","max":100,"while":{"compare":{"boundNumber":"sheepFlips"},"is":"lt","to":{"stackX":{"max":100}}},"body":[{"op":"bindNumber","bind":"sheepFlips","amount":{"sum":[{"boundNumber":"sheepFlips"},1]}},{"op":"flipCoin","bind":"sheepFlip"},{"do":"if","condition":{"chosen":"sheepFlip","value":"won"},"then":[{"op":"bindNumber","bind":"sheepWins","amount":{"sum":[{"boundNumber":"sheepWins"},1]}}]}]},{"do":"if","condition":{"compare":{"boundNumber":"sheepWins"},"is":"gte","to":1},"then":[{"op":"createTokens","amount":{"boundNumber":"sheepWins"},"token":{"name":"Rabid Sheep","typeLine":"Token Creature — Sheep","power":2,"toughness":2,"colors":["G"],"keywords":[]}}]}]}]}]},
  },
  {
    name: "Flockchaser Phantom",
    oracleText: "Convoke (Your creatures can help cast this spell. Each creature you tap while casting this spell pays for {1} or one mana of that creature's color.)\nFlying, vigilance\nWhenever this creature attacks, the next spell you cast this turn has convoke.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":4,"white":1,"blue":1}},"abilities":[{"kind":"triggered","trigger":"selfAttacks","effect":[{"type":"effectProgram","label":"The next spell you cast this turn has convoke.","program":[{"op":"grantSpellKeywords","players":"you","spells":{},"keywords":["Convoke"],"next":true}]}]}]},
  },
  {
    name: "Flood of Tears",
    oracleText: "Return all nonland permanents to their owners' hands. If you return four or more nontoken permanents you control this way, you may put a permanent card from your hand onto the battlefield.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":4,"blue":2},"effect":[{"type":"effectProgram","label":"Return all nonland permanents to their owners' hands. If you return four or more nontoken permanents you control this way, you may put a permanent card from your hand onto the battlefield.","program":[{"op":"move","objects":{"all":{"not":{"types":["Land"]}}},"to":"hand","creature":false,"bind":"returned"},{"do":"if","condition":{"compare":{"boundCards":"returned","player":"you","where":{"token":false}},"is":"gte","to":4},"then":[{"do":"chooseOption","chooser":"you","bind":"handCard","prompt":"You may put a permanent card from your hand onto the battlefield.","from":{"cards":{"player":"you","zones":[{"zone":"hand","where":{"anyTypes":["Artifact","Battle","Creature","Enchantment","Land","Planeswalker"]},"label":"Put","labelSuffix":"onto the battlefield"}],"decline":"Decline"}}},{"do":"if","condition":{"bound":"handCard"},"then":[{"op":"putHandPermanent","player":"you","cardFrom":"handCard"}]}]}]}]}]},
  },
  {
    name: "Flood the Engine",
    oracleText: "Enchant creature or Vehicle\nWhen this Aura enters, tap enchanted permanent.\nEnchanted permanent loses all abilities and doesn't untap during its controller's untap step.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":2,"blue":1},"enchant":{"where":{"anyOf":[{"types":["Creature"]},{"subtype":"Vehicle"}]}}},"abilities":[{"kind":"triggered","trigger":"selfEnters","effect":[{"type":"effectProgram","label":"Tap enchanted permanent.","program":[{"op":"tap","objects":{"attachedToSource":true}}]}]},{"kind":"static","affected":"attached","loseAllAbilities":true},{"kind":"static","affected":"attached","doesNotUntap":true}]},
  },
  {
    name: "Floodchaser",
    oracleText: "This creature enters with six +1/+1 counters on it.\nThis creature can't attack unless defending player controls an Island.\n{U}, Remove a +1/+1 counter from this creature: Target land becomes an Island until end of turn.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":5,"blue":1},"entryCounters":[{"counterType":"+1/+1","amount":6}]},"abilities":[{"kind":"static","affected":"self","cantAttackUnlessDefenderControls":{"subtype":"Island"}},{"kind":"activated","cost":{"manaCost":{"generic":0,"blue":1},"removeCounter":{"counterType":"+1/+1","amount":1}},"targets":[{"cardId":"targetCard","requireLand":true}],"effect":[{"type":"effectProgram","label":"Target land becomes an Island until end of turn.","targets":[{"cardId":"targetCard","requireLand":true}],"targetCardId":"targetCard","program":[{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"setBasicLandSubtype":"Island","duration":"untilEndOfTurn"}]}]}]},
  },
  {
    name: "Flooded Shoreline",
    oracleText: "{U}{U}, Return two Islands you control to their owner's hand: Return target creature to its owner's hand.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":0,"blue":2}},"abilities":[{"kind":"activated","cost":{"manaCost":{"generic":0,"blue":2}},"costParts":[{"returnToHand":{"filter":{"subtype":"Island","controller":"you"},"count":2}}],"targets":[{"cardId":"targetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"Return target creature to its owner's hand.","targets":[{"cardId":"targetCard","requireCreature":true}],"targetCardId":"targetCard","program":[{"op":"move","objects":{"card":{"slot":"targetCardId"}},"to":"hand","creature":true}]}]}]},
  },
  {
    name: "Flooded Woodlands",
    oracleText: "Green creatures can't attack unless their controller sacrifices a land of their choice for each green creature they control that's attacking. (This cost is paid as attackers are declared.)",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":2,"blue":1,"black":1}},"abilities":[{"kind":"static","affected":{"types":["Creature"],"hasColor":"G"},"attackCost":{"sacrifice":{"types":["Land"]}}}]},
  },
  {
    name: "Floodgate",
    oracleText: "Defender\nWhen this creature has flying, sacrifice it.\nWhen this creature leaves the battlefield, it deals damage to each nonblue creature without flying equal to half the number of Islands you control, rounded down.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"blue":1}},"abilities":[{"kind":"triggered","trigger":"stateCheck","condition":{"objects":{"source":true},"match":{"hasKeyword":"Flying"}},"effect":[{"type":"effectProgram","label":"Sacrifice this creature.","program":[{"op":"sacrifice","objects":{"source":true}}]}]},{"kind":"triggered","trigger":"selfLeavesBattlefield","effect":[{"type":"effectProgram","label":"It deals damage to each nonblue creature without flying equal to half the number of Islands you control, rounded down.","program":[{"op":"dealDamage","amount":{"half":{"count":{"subtype":"Island","controller":"you"}},"round":"down"},"objects":{"all":{"types":["Creature"],"not":{"hasColor":"U"},"lacksKeyword":"Flying"}}}]}]}]},
  },
  {
    name: "Floodpits Drowner",
    oracleText: "Flash\nVigilance\nWhen this creature enters, tap target creature an opponent controls and put a stun counter on it.\n{1}{U}, {T}: Shuffle this creature and target creature with a stun counter on it into their owners' libraries.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"blue":1}},"abilities":[{"kind":"triggered","trigger":"selfEnters","targets":[{"cardId":"targetCard","requireCreature":true,"requireOpponentControlled":true}],"effect":[{"type":"effectProgram","label":"Tap target creature an opponent controls and put a stun counter on it.","targets":[{"cardId":"targetCard","requireCreature":true,"requireOpponentControlled":true}],"targetCardId":"targetCard","program":[{"op":"tap","objects":{"card":{"slot":"targetCardId"}}},{"op":"addCounters","objects":{"card":{"slot":"targetCardId"}},"counterType":"stun","amount":1}]}]},{"kind":"activated","cost":{"manaCost":{"generic":1,"blue":1},"tap":true},"targets":[{"cardId":"targetCard","requireCreature":true,"where":{"counters":{"type":"stun","count":{"gte":1}}}}],"effect":[{"type":"effectProgram","label":"Shuffle this creature and target creature with a stun counter on it into their owners' libraries.","targets":[{"cardId":"targetCard","requireCreature":true,"where":{"counters":{"type":"stun","count":{"gte":1}}}}],"targetCardId":"targetCard","program":[{"op":"move","objects":{"source":true},"to":"library","libraryPosition":"top","shuffleAfter":true},{"op":"move","objects":{"card":{"slot":"targetCardId"}},"to":"library","libraryPosition":"top","shuffleAfter":true}]}]}]},
  },
  {
    name: "Floodtide Serpent",
    oracleText: "This creature can't attack unless you return an enchantment you control to its owner's hand. (This cost is paid as attackers are declared.)",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":4,"blue":1}},"abilities":[{"kind":"static","affected":"self","attackCostReturnEnchantment":true}]},
  },
  {
    name: "Floral Spuzzem",
    oracleText: "Whenever this creature attacks and isn't blocked, you may destroy target artifact defending player controls. If you do, this creature assigns no combat damage this turn.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"green":1}},"abilities":[{"kind":"triggered","trigger":"selfUnblocked","targets":[{"cardId":"targetCard","requirePermanent":true,"requireArtifact":true,"requireControllerSeatId":"defendingSeatId"}],"effect":[{"type":"effectProgram","label":"Whenever this creature attacks and isn't blocked, you may destroy target artifact defending player controls. If you do, this creature assigns no combat damage this turn.","targets":[{"cardId":"targetCard","requirePermanent":true,"requireArtifact":true,"requireControllerSeatId":"defendingSeatId"}],"targetCardId":"targetCard","defendingSeatId":"eventDefenderSeat","program":[{"do":"may","chooser":"you","prompt":"Destroy the target artifact?","yesLabel":"Destroy","noLabel":"Decline","then":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"}},"bind":"destroyedArtifact"},{"do":"if","condition":{"compare":{"boundCards":"destroyedArtifact"},"is":"gte","to":1},"then":[{"op":"modify","objects":{"source":true},"addKeywords":["Assigns no combat damage"],"duration":"untilEndOfTurn"}]}]}]}]}]},
  },
  {
    name: "Florian, Voldaren Scion",
    oracleText: "First strike\nAt the beginning of each of your postcombat main phases, look at the top X cards of your library, where X is the total amount of life your opponents lost this turn. Exile one of those cards and put the rest on the bottom of your library in a random order. You may play the exiled card this turn.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"black":1,"red":1}},"abilities":[{"kind":"triggered","trigger":"yourPostcombatMain","effect":[{"type":"effectProgram","label":"Look at the top X cards of your library, where X is the total amount of life your opponents lost this turn. Exile one of those cards and put the rest on the bottom of your library in a random order. Y","program":[{"do":"if","condition":{"compare":{"watcher":"lifeLostThisTurn","players":"opponents"},"is":"gt","to":0},"then":[{"do":"chooseObjects","chooser":"you","all":true,"bind":"florianLooked","prompt":"Top X cards of your library.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":{"watcher":"lifeLostThisTurn","players":"opponents"}}]}}},{"do":"if","condition":{"bound":"florianLooked"},"then":[{"do":"chooseObjects","chooser":"you","min":1,"max":1,"bind":"florianExiled","prompt":"Exile one of those cards.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":{"watcher":"lifeLostThisTurn","players":"opponents"},"where":{"bound":"florianLooked"}}]}}},{"op":"digResolve","player":"you","looked":"florianLooked","chosen":"florianExiled","to":"exile","rest":"libraryBottomRandom"},{"op":"grantPlayPermission","cardsFrom":"florianExiled","permission":"play","duration":"endOfCurrentTurn"}]}]}]}]}]},
  },
  {
    name: "Flotsam // Jetsam",
    oracleText: "Mill three cards. Investigate. (Create a Clue token. It's an artifact with \"{2}, Sacrifice this token: Draw a card.\")\n//\nEach opponent mills three cards, then you may cast a spell from each opponent's graveyard without paying its mana cost. If a spell cast this way would be put into a graveyard, exile it instead.",
    faces: [{"abilities":[{"kind":"spell","manaCost":{"generic":1},"hybridMana":[{"options":["green","blue"]}],"effect":[{"type":"effectProgram","label":"Mill three cards. Investigate. (Create a Clue token. It's an artifact with \"{2}, Sacrifice this token: Draw a card.\")","program":[{"op":"mill","players":"you","amount":3},{"op":"createTokens","amount":1,"token":{"name":"Clue","typeLine":"Artifact — Clue","colors":[],"keywords":[],"oracleText":"{2}, Sacrifice this token: Draw a card."}}]}]}]},{"abilities":[{"kind":"spell","manaCost":{"generic":4},"hybridMana":[{"options":["blue","black"]},{"options":["blue","black"]}],"effect":[{"type":"effectProgram","label":"Each opponent mills three cards, then you may cast a spell from each opponent's graveyard without paying its mana cost. If a spell cast this way would be put into a graveyard, exile it instead.","program":[{"op":"mill","players":"opponents","amount":3},{"do":"forEach","players":"opponents","bind":"jetsamOpp","body":[{"op":"bindCards","player":{"binding":"jetsamOpp"},"zone":"graveyard","where":{"not":{"types":["Land"]}},"bind":"jetsamPool"},{"do":"offerCast","chooser":"you","cardsFrom":"jetsamPool","cast":{"free":true,"exileOnResolve":true},"maxCount":1,"bind":"jetsamCast","prompt":"You may cast a spell from that opponent's graveyard without paying its mana cost."}]}]}]}]}],
  },
  {
    name: "Flourishing Bloom-Kin",
    oracleText: "This creature gets +1/+1 for each Forest you control.\nDisguise {4}{G}\nWhen this creature is turned face up, search your library for up to two Forest cards and reveal them. Put one of them onto the battlefield tapped and the other into your hand, then shuffle.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"green":1},"disguise":{"generic":4,"green":1}},"abilities":[{"kind":"static","affected":"self","power":{"count":{"subtype":"Forest","controller":"you"}},"toughness":{"count":{"subtype":"Forest","controller":"you"}}},{"kind":"triggered","trigger":"selfTurnedFaceUp","effect":[{"type":"effectProgram","label":"When this creature is turned face up, search your library for up to two Forest cards and reveal them. Put one of them onto the battlefield tapped and the other into your hand, then shuffle.","program":[{"op":"searchLibrary","player":"you","spec":{"keyword":"Flourishing Bloom-Kin","searchKind":"filter","searchValue":"{\"subtype\":\"Forest\"}","searchLabel":"Forest","searchCount":2,"destination":"battlefieldTapped","searchDestinations":["battlefieldTapped","hand"],"reveal":true}}]}]}]},
  },
  {
    name: "Flourishing Defenses",
    oracleText: "Whenever a -1/-1 counter is put on a creature, you may create a 1/1 green Elf Warrior creature token.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":4,"green":1}},"abilities":[{"kind":"triggered","trigger":"youPutCounters","putCounters":{"by":"anyone","on":"permanent","where":{"types":["Creature"]},"counterType":"-1/-1"},"effect":[{"type":"effectProgram","label":"Whenever a -1/-1 counter is put on a creature, you may create a 1/1 green Elf Warrior creature token.","amount":"eventDamageAmount","program":[{"op":"bindNumber","bind":"left","amount":{"slot":"amount","else":0}},{"do":"repeat","max":50,"while":{"compare":{"boundNumber":"left"},"is":"gt","to":0},"body":[{"op":"bindNumber","bind":"left","amount":{"minus":[{"boundNumber":"left"},1]}},{"do":"may","chooser":"you","prompt":"Create a 1/1 green Elf Warrior creature token?","yesLabel":"Do it","noLabel":"Decline","then":[{"op":"createTokens","amount":1,"token":{"name":"Elf Warrior","typeLine":"Token Creature — Elf Warrior","power":1,"toughness":1,"colors":["G"],"keywords":[]}}]}]}]}]}]},
  },
  {
    name: "Flourishing Fox",
    oracleText: "Whenever you cycle another card, put a +1/+1 counter on this creature.\nCycling {1} ({1}, Discard this card: Draw a card.)",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":0,"white":1}},"abilities":[{"kind":"triggered","trigger":"youCycleCard","effect":[{"type":"effectProgram","label":"Put a +1/+1 counter on this creature.","program":[{"op":"addCounters","objects":{"source":true},"counterType":"+1/+1","amount":1}]}]}]},
  },
  {
    name: "Flourishing Grapple",
    oracleText: "Target creature or planeswalker an opponent controls that's red or white loses all abilities until end of turn. Target creature you control deals damage equal to its power to that permanent.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":0,"green":1},"targets":[{"cardId":"targetCard","requirePermanent":true,"requireCreatureOrPlaneswalker":true,"requireOpponentControlled":true,"where":{"anyOf":[{"hasColor":"R"},{"hasColor":"W"}]}},{"cardId":"secondTargetCard","requireCreature":true,"requireController":true}],"effect":[{"type":"effectProgram","label":"Target creature or planeswalker an opponent controls that's red or white loses all abilities until end of turn. Target creature you control deals damage equal to its power to that permanent.","targets":[{"cardId":"targetCard","requirePermanent":true,"requireCreatureOrPlaneswalker":true,"requireOpponentControlled":true,"where":{"anyOf":[{"hasColor":"R"},{"hasColor":"W"}]}},{"cardId":"secondTargetCard","requireCreature":true,"requireController":true}],"targetCardId":"targetCard","secondTargetCardId":"secondTargetCard","dropIllegalTargets":true,"program":[{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"loseAllAbilities":true,"duration":"untilEndOfTurn"},{"op":"dealDamage","amount":{"powerOf":{"card":{"slot":"secondTargetCardId"}}},"sourceCardId":{"slot":"secondTargetCardId"},"targetCardId":{"slot":"targetCardId"}}]}]}]},
  },
  {
    name: "Flourishing Strike",
    oracleText: "Choose one —\n• Flourishing Strike deals 5 damage to target creature with flying.\n• Target creature gets +3/+3 until end of turn.\nEntwine {2}{G} (Choose both if you pay the entwine cost.)",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":1,"green":1},"entwineCost":{"generic":2,"green":1},"effect":[],"modes":[{"label":"Flourishing Strike deals 5 damage to target creature with flying.","targets":[{"cardId":"targetCard","requirePermanent":true,"requireCreature":true,"requireKeyword":"Flying"}],"effect":[{"type":"effectProgram","label":"Flourishing Strike deals 5 damage to target creature with flying.","targets":[{"cardId":"targetCard","requirePermanent":true,"requireCreature":true,"requireKeyword":"Flying"}],"targetCardId":"targetCard","program":[{"op":"dealDamage","amount":5,"targetCardId":{"slot":"targetCardId"}}]}]},{"label":"Target creature gets +3/+3 until end of turn.","targets":[{"cardId":"targetCard","requirePermanent":true,"requireCreature":true}],"effect":[{"type":"effectProgram","label":"Target creature gets +3/+3 until end of turn.","targets":[{"cardId":"targetCard","requirePermanent":true,"requireCreature":true}],"targetCardId":"targetCard","program":[{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"power":3,"toughness":3,"duration":"untilEndOfTurn"}]}]}]}]},
  },
  {
    name: "Flow State",
    oracleText: "Look at the top three cards of your library. Put one of them into your hand and the rest on the bottom of your library in any order. If there is an instant card and a sorcery card in your graveyard, instead put two of them into your hand and the rest on the bottom of your library in any order.",
    spellAbility: {"manaCost":{"generic":1,"blue":1},"effect":[{"type":"effectProgram","label":"Look at the top three cards. Put one into your hand (two if an instant and a sorcery card are in your graveyard) and the rest on the bottom in any order.","program":[{"do":"chooseObjects","chooser":"you","all":true,"bind":"flowLooked","prompt":"The top three cards of your library.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":3}]}}},{"do":"if","condition":{"bound":"flowLooked"},"then":[{"do":"if","condition":{"all":[{"compare":{"graveyardCount":{"players":"you","where":{"types":["Instant"]}}},"is":"gte","to":1},{"compare":{"graveyardCount":{"players":"you","where":{"types":["Sorcery"]}}},"is":"gte","to":1}]},"then":[{"do":"chooseObjects","chooser":"you","bind":"flowChosen","min":2,"max":2,"prompt":"Choose two cards to put into your hand.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":3,"where":{"bound":"flowLooked"}}]}}},{"do":"chooseObjects","chooser":"you","all":true,"bind":"flowRest","prompt":"The remaining cards.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":3,"where":{"bound":"flowLooked","notBound":"flowChosen"}}]}}},{"do":"orderObjects","chooser":"you","objects":"flowRest","bind":"flowOrder","prompt":"Order the remaining cards for the bottom of your library. The first card goes on the very bottom."},{"op":"digResolve","player":"you","looked":"flowLooked","chosen":"flowChosen","order":"flowOrder","to":"hand","rest":"libraryBottom"}],"else":[{"do":"chooseObjects","chooser":"you","bind":"flowChosen","min":1,"max":1,"prompt":"Choose one card to put into your hand.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":3,"where":{"bound":"flowLooked"}}]}}},{"do":"chooseObjects","chooser":"you","all":true,"bind":"flowRest","prompt":"The remaining cards.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":3,"where":{"bound":"flowLooked","notBound":"flowChosen"}}]}}},{"do":"orderObjects","chooser":"you","objects":"flowRest","bind":"flowOrder","prompt":"Order the remaining cards for the bottom of your library. The first card goes on the very bottom."},{"op":"digResolve","player":"you","looked":"flowLooked","chosen":"flowChosen","order":"flowOrder","to":"hand","rest":"libraryBottom"}]}]}]}]},
  },
  {
    name: "Flowerfoot Swordmaster",
    oracleText: "Offspring {2} (You may pay an additional {2} as you cast this spell. If you do, when this creature enters, create a 1/1 token copy of it.)\nValiant — Whenever this creature becomes the target of a spell or ability you control for the first time each turn, Mice you control get +1/+0 until end of turn.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":0,"white":1},"offspring":{"generic":2}},"abilities":[{"kind":"triggered","trigger":"youControlSpellOrAbilityTargetsSelf","oncePerTurn":true,"effect":[{"type":"effectProgram","label":"Mice you control get +1/+0 until end of turn.","program":[{"op":"modify","objects":{"all":{"subtype":"Mouse","controller":"you"}},"power":1,"toughness":0,"duration":"untilEndOfTurn"}]}]}]},
  },
  {
    name: "Flowering Lumberknot",
    oracleText: "This creature can't attack or block unless it's paired with a creature with soulbond.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"green":1}},"abilities":[{"kind":"static","affected":"self","condition":{"compare":{"count":{"inSourcePair":true,"hasKeyword":"Soulbond","another":true}},"is":"lte","to":0},"cantAttack":true},{"kind":"static","affected":"self","condition":{"compare":{"count":{"inSourcePair":true,"hasKeyword":"Soulbond","another":true}},"is":"lte","to":0},"keywords":["Can't block"]}]},
  },
  {
    name: "Flowering of the White Tree",
    oracleText: "Legendary creatures you control get +2/+1 and have ward {1}.\nNonlegendary creatures you control get +1/+1.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":0,"white":2}},"abilities":[{"kind":"static","affected":{"types":["Creature"],"controller":"you","supertypes":["Legendary"]},"power":2,"toughness":1,"ward":1},{"kind":"static","affected":{"types":["Creature"],"controller":"you","not":{"supertypes":["Legendary"]}},"power":1,"toughness":1}]},
  },
  {
    name: "Flowstone Flood",
    oracleText: "Buyback—Pay 3 life, Discard a card at random. (You may pay 3 life and discard a card at random in addition to any other costs as you cast this spell. If you do, put this card into your hand as it resolves.)\nDestroy target land.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":3,"red":1},"targets":[{"cardId":"targetCard","requirePermanent":true,"where":{"types":["Land"]}}],"optionalCosts":[{"id":"buyback","parts":[{"payLife":3},{"discard":{"count":1,"random":true}}]}],"effect":[{"type":"effectProgram","label":"Destroy target land.","targets":[{"cardId":"targetCard","requirePermanent":true,"where":{"types":["Land"]}}],"targetCardId":"targetCard","program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"}}},{"do":"if","condition":{"costPaid":"buyback"},"then":[{"op":"moveResolvingSpell","to":"hand"}]}]}]}]},
  },
  {
    name: "Flowstone Salamander",
    oracleText: "{R}: This creature deals 1 damage to target creature blocking it.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"red":2}},"abilities":[{"kind":"activated","cost":{"manaCost":{"generic":0,"red":1}},"targets":[{"cardId":"targetCard","requirePermanent":true,"requireCreature":true,"where":{"types":["Creature"],"blockingSource":true}}],"effect":[{"type":"effectProgram","label":"This creature deals 1 damage to target creature blocking it.","targets":[{"cardId":"targetCard","requirePermanent":true,"requireCreature":true,"where":{"types":["Creature"],"blockingSource":true}}],"targetCardId":"targetCard","program":[{"op":"dealDamage","amount":1,"targetCardId":{"slot":"targetCardId"}}]}]}]},
  },
  {
    name: "Flowstone Sculpture",
    oracleText: "{2}, Discard a card: Put a +1/+1 counter on this creature or this creature gains flying, first strike, or trample. (This effect lasts indefinitely.)",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":6}},"abilities":[{"kind":"activated","cost":{"manaCost":{"generic":2},"discardCostCount":1},"effect":[{"type":"effectProgram","label":"Put a +1/+1 counter on this creature or this creature gains flying, first strike, or trample.","program":[{"do":"chooseOption","chooser":"you","bind":"sculptureChoice","prompt":"Flowstone Sculpture: choose a +1/+1 counter or a keyword (indefinitely).","from":{"values":[{"value":"counter","label":"Put a +1/+1 counter on this creature"},{"value":"flying","label":"Gains flying indefinitely"},{"value":"firstStrike","label":"Gains first strike indefinitely"},{"value":"trample","label":"Gains trample indefinitely"}]}},{"do":"if","condition":{"chosen":"sculptureChoice","value":"counter"},"then":[{"op":"addCounters","objects":{"source":true},"counterType":"+1/+1","amount":1}]},{"do":"if","condition":{"chosen":"sculptureChoice","value":"flying"},"then":[{"op":"modify","objects":{"source":true},"addKeywords":["Flying"],"duration":"permanent"}]},{"do":"if","condition":{"chosen":"sculptureChoice","value":"firstStrike"},"then":[{"op":"modify","objects":{"source":true},"addKeywords":["First strike"],"duration":"permanent"}]},{"do":"if","condition":{"chosen":"sculptureChoice","value":"trample"},"then":[{"op":"modify","objects":{"source":true},"addKeywords":["Trample"],"duration":"permanent"}]}]}]}]},
  },
  {
    name: "Flubs, the Fool",
    oracleText: "You may play an additional land on each of your turns.\nWhenever you play a land or cast a spell, draw a card if you have no cards in hand. Otherwise, discard a card.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"green":1,"blue":1,"red":1}},"abilities":[{"kind":"static","affectedPlayers":"you","playerEffect":{"additionalLandPlays":1}},{"kind":"triggered","trigger":"landPlayed","played":{"player":"you"},"effect":[{"type":"effectProgram","label":"Draw a card if you have no cards in hand. Otherwise, discard a card.","program":[{"do":"if","condition":{"compare":{"handSize":"you"},"is":"eq","to":0},"then":[{"op":"draw","players":"you","amount":1}],"else":[{"op":"discard","player":"you","count":1}]}]}]},{"kind":"triggered","trigger":"spellCast","cast":{"caster":"you"},"effect":[{"type":"effectProgram","label":"Draw a card if you have no cards in hand. Otherwise, discard a card.","program":[{"do":"if","condition":{"compare":{"handSize":"you"},"is":"eq","to":0},"then":[{"op":"draw","players":"you","amount":1}],"else":[{"op":"discard","player":"you","count":1}]}]}]}]},
  },
  {
    name: "Flummoxed Cyclops",
    oracleText: "Reach\nWhenever two or more creatures your opponents control attack, this creature can't block this combat.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"red":1}},"abilities":[{"kind":"triggered","trigger":"attackersDeclared","attacking":{"player":"opponent","atLeast":2},"effect":[{"type":"effectProgram","label":"This creature can't block this combat.","program":[{"op":"modify","objects":{"source":true},"addKeywords":["Can't block"],"duration":"untilEndOfCombat"}]}]}]},
  },
  {
    name: "Flumph",
    oracleText: "Defender, flying\nWhenever this creature is dealt damage, you and target opponent each draw a card.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"white":1}},"abilities":[{"kind":"triggered","trigger":"selfIsDamaged","targets":[{"seatId":"targetSeat","requirePlayer":true,"requireOpponent":true}],"effect":[{"type":"effectProgram","label":"You and target opponent each draw a card.","targets":[{"seatId":"targetSeat","requirePlayer":true,"requireOpponent":true}],"targetSeatId":"targetSeat","program":[{"op":"draw","players":"you","amount":1},{"op":"draw","players":{"seat":{"slot":"targetSeatId"}},"amount":1}]}]}]},
  },
  {
    name: "Flunk",
    oracleText: "Target creature gets -X/-X until end of turn, where X is 7 minus the number of cards in that creature's controller's hand.",
    spellAbility: {"manaCost":{"generic":1,"black":1},"targets":[{"cardId":"targetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"Target creature gets -X/-X until end of turn, where X is 7 minus the number of cards in that creature's controller's hand.","targets":[{"cardId":"targetCard","requireCreature":true}],"targetCardId":"targetCard","program":[{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"power":{"minus":[{"handSize":{"controllerOf":{"card":{"slot":"targetCardId"}}}},7]},"toughness":{"minus":[{"handSize":{"controllerOf":{"card":{"slot":"targetCardId"}}}},7]},"duration":"untilEndOfTurn"}]}]},
  },
  {
    name: "Flux",
    oracleText: "Each player discards any number of cards, then draws that many cards.\nDraw a card.",
    spellAbility: {"manaCost":{"generic":2,"blue":1},"effect":[{"type":"effectProgram","label":"Each player discards any number of cards, then draws that many cards. Draw a card.","program":[{"op":"discard","players":"all","count":100,"optional":true,"bind":"remembered"},{"do":"forEach","players":"all","bind":"repeatPlayer","body":[{"op":"draw","players":{"binding":"repeatPlayer"},"amount":{"boundCards":"remembered","player":{"binding":"repeatPlayer"}}}]},{"op":"draw","players":"you","amount":1}]}]},
  },
  {
    name: "Fly",
    oracleText: "Enchant creature\nEnchanted creature has flying and \"Whenever this creature deals combat damage to a player, venture into the dungeon.\" (Enter the first room or advance to the next room.)",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"blue":1},"enchant":"creature"},"abilities":[{"kind":"static","affected":"attached","keywords":["Flying"]},{"kind":"triggered","trigger":"attachedCreatureCombatDamagesPlayer","grantedToAttached":true,"effect":[{"type":"effectProgram","label":"Whenever this creature deals combat damage to a player, venture into the dungeon.","program":[{"do":"venture"}]}]}]},
  },
  {
    name: "Flycatcher Giraffid",
    oracleText: "This creature enters with your choice of a reach counter or a vigilance counter on it.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":4,"green":1},"entryCounterChoice":{"choices":[["reach"],["vigilance"]]}},"abilities":[]},
  },
  {
    name: "Flying Crane Technique",
    oracleText: "Untap all creatures you control. They gain flying and double strike until end of turn.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":3,"blue":1,"red":1,"white":1},"effect":[{"type":"effectProgram","label":"Untap all creatures you control. They gain flying and double strike until end of turn.","program":[{"op":"untap","objects":{"all":{"types":["Creature"],"controller":"you"}}},{"op":"modify","objects":{"all":{"types":["Creature"],"controller":"you"}},"addKeywords":["Flying","Double Strike"],"duration":"untilEndOfTurn"}]}]}]},
  },
  {
    name: "Flying Drone",
    oracleText: "Flying, vigilance\n{1}{U}, {T}: Draw a card, then discard a card. This ability costs {1}{U} less to activate if another creature with flying entered the battlefield under your control this turn.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"blue":1}},"abilities":[{"kind":"activated","cost":{"manaCost":{"generic":1,"blue":1},"tap":true,"reductions":[{"amount":1,"mana":{"generic":1,"blue":1},"condition":{"compare":{"thisTurn":{"event":"entered","players":"you","where":{"types":["Creature"],"hasKeyword":"Flying","another":true}}},"is":"gte","to":1}}]},"effect":[{"type":"effectProgram","label":"Draw a card, then discard a card. This ability costs {1}{U} less to activate if another creature with flying entered the battlefield under your control this turn.","program":[{"op":"draw","players":"you","amount":1},{"op":"discard","player":"you","count":1}]}]}]},
  },
  {
    name: "Foam Weapons Kiosk",
    oracleText: "Visit — Put a +1/+1 counter on target creature you control. That creature gains vigilance until end of turn.",
    face: {"permanentSpell":{"permanentType":"artifact","manaCost":{"generic":0}},"abilities":[{"kind":"triggered","trigger":"selfVisited","targets":[{"cardId":"targetCard","requireCreature":true,"requireController":true}],"effect":[{"type":"effectProgram","label":"Visit — Put a +1/+1 counter on target creature you control. That creature gains vigilance until end of turn.","targets":[{"cardId":"targetCard","requireCreature":true,"requireController":true}],"targetCardId":"targetCard","program":[{"op":"addCounters","objects":{"card":{"slot":"targetCardId"}},"counterType":"+1/+1","amount":1},{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"addKeywords":["Vigilance"],"duration":"untilEndOfTurn"}]}]}]},
  },
  {
    name: "Focus Fire",
    oracleText: "Focus Fire deals X damage to target attacking or blocking creature, where X is 2 plus the number of creatures and/or Spacecraft you control.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":0,"white":1},"targets":[{"cardId":"targetCard","requireCreature":true,"requireAttackingOrBlocking":true}],"effect":[{"type":"effectProgram","label":"Focus Fire deals X damage to target attacking or blocking creature, where X is 2 plus the number of creatures and/or Spacecraft you control.","targets":[{"cardId":"targetCard","requireCreature":true,"requireAttackingOrBlocking":true}],"targetCardId":"targetCard","program":[{"op":"dealDamage","amount":{"sum":[2,{"count":{"controller":"you","anyOf":[{"types":["Creature"]},{"subtype":"Spacecraft"}]}}]},"targetCardId":{"slot":"targetCardId"}}]}]}]},
  },
  {
    name: "Focus the Mind",
    oracleText: "This spell costs {2} less to cast if you've cast another spell this turn.\nDraw three cards, then discard a card.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":4,"blue":1},"costReductions":[{"amount":2,"condition":{"compare":{"spellsCastThisTurn":{"players":"you"}},"is":"gte","to":1}}],"effect":[{"type":"effectProgram","label":"Draw three cards, then discard a card.","program":[{"op":"draw","players":"you","amount":3},{"op":"discard","player":"you","count":1}]}]}]},
  },
  {
    name: "Foe-liage",
    oracleText: "Whenever a land enters during your turn, put a +1/+1 counter on this creature.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"green":1}},"abilities":[{"kind":"triggered","trigger":"permanentEnters","enters":{"where":{"types":["Land"]}},"triggerCondition":{"fact":"yourTurn"},"effect":[{"type":"effectProgram","label":"Whenever a land enters during your turn, put a +1/+1 counter on this creature.","program":[{"op":"addCounters","objects":{"source":true},"counterType":"+1/+1","amount":1}]}]}]},
  },
  {
    name: "Foe-Razer Regent",
    oracleText: "Flying\nWhen this creature enters, you may have it fight target creature you don't control.\nWhenever a creature you control fights, put two +1/+1 counters on it at the beginning of the next end step.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":5,"green":2}},"abilities":[{"kind":"triggered","trigger":"selfEnters","targets":[{"cardId":"targetCard","requireCreature":true,"requireOpponentControlled":true}],"effect":[{"type":"effectProgram","label":"When this creature enters, you may have it fight target creature you don't control.","targets":[{"cardId":"targetCard","requireCreature":true,"requireOpponentControlled":true}],"targetCardId":"targetCard","sourceCardId":"sourceCard","program":[{"do":"may","chooser":"you","prompt":"Have Foe-Razer Regent fight that creature?","yesLabel":"Do it","noLabel":"Decline","then":[{"op":"fight","first":{"slot":"sourceCardId"},"second":{"slot":"targetCardId"}}]}]}]},{"kind":"triggered","trigger":"creatureYouControlFights","effect":[{"type":"effectProgram","label":"Whenever a creature you control fights, put two +1/+1 counters on it at the beginning of the next end step.","bindings":{"fighter":"eventCard"},"program":[{"do":"delayedTrigger","label":"Put two +1/+1 counters on that creature.","when":{"events":["turn-end-step-begins"]},"program":[{"op":"addCounters","objects":{"binding":"fighter"},"counterType":"+1/+1","amount":2}]}]}]}]},
  },
  {
    name: "Fog Bank",
    oracleText: "Defender (This creature can't attack.)\nFlying\nPrevent all combat damage that would be dealt to and dealt by this creature.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"blue":1}},"abilities":[{"kind":"replacement","eventType":"damage","condition":{"combatDamage":true,"recipientIsSelf":true},"modification":{"type":"prevent"}},{"kind":"replacement","eventType":"damage","condition":{"combatDamage":true,"sourceIsSelf":true},"modification":{"type":"prevent"}}]},
  },
  {
    name: "Fog Elemental",
    oracleText: "Flying (This creature can't be blocked except by creatures with flying or reach.)\nWhen this creature attacks or blocks, sacrifice it at end of combat.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"blue":1}},"abilities":[{"kind":"triggered","trigger":"selfAttacksOrBlocks","effect":[{"type":"effectProgram","label":"Sacrifice this creature at end of combat.","program":[{"do":"delayedTrigger","when":{"events":["end-of-combat-step"],"card":"source"},"label":"At end of combat: sacrifice this creature.","expires":"endOfTurn","program":[{"op":"sacrifice","objects":{"source":true}}]}]}]}]},
  },
  {
    name: "Fog of War",
    oracleText: "You gain 1 life for each creature on the battlefield. Prevent all combat damage that would be dealt this turn by creatures with power 3 or less.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":2,"green":1},"effect":[{"type":"effectProgram","label":"You gain 1 life for each creature on the battlefield. Prevent all combat damage that would be dealt this turn by creatures with power 3 or less.","program":[{"op":"gainLife","players":"you","amount":{"count":{"types":["Creature"]}}},{"op":"preventDamageThisTurn","combatOnly":true,"sources":{"creatures":true,"where":{"power":{"lte":3}}}}]}]}]},
  },
  {
    name: "Fog on the Barrow-Downs",
    oracleText: "Enchant creature\nEnchanted creature is a Spirit and can't attack or block. (It loses all other creature types.)",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":2,"white":1},"enchant":"creature"},"abilities":[{"kind":"static","affected":"attached","removeCreatureTypes":true,"addSubtypes":["Spirit"],"cantAttack":true,"keywords":["Can't block"]}]},
  },
  {
    name: "Fog Patch",
    oracleText: "Cast this spell only during the declare blockers step.\nAttacking creatures become blocked. (This spell works on creatures that can't be blocked.)",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":1,"green":1},"castCondition":{"duringStep":"declareBlockers"},"effect":[{"type":"effectProgram","label":"Attacking creatures become blocked.","program":[{"op":"becomeBlocked","objects":{"all":{"types":["Creature"],"attacking":true}}}]}]}]},
  },
  {
    name: "Foggy Swamp Hunters",
    oracleText: "As long as you've drawn two or more cards this turn, this creature has lifelink and menace. (It can't be blocked except by two or more creatures.)",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"black":1}},"abilities":[{"kind":"static","affected":"self","condition":{"compare":{"cardsDrawnThisTurn":"you"},"is":"gte","to":2},"keywords":["Lifelink","Menace"]}]},
  },
  {
    name: "Foggy Swamp Spirit Keeper",
    oracleText: "Lifelink\nWhenever you draw your second card each turn, create a 1/1 colorless Spirit creature token with \"This token can't block or be blocked by non-Spirit creatures.\"",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"blue":1,"black":1}},"abilities":[{"kind":"triggered","trigger":"youDrawSecondCardEachTurn","effect":[{"type":"effectProgram","label":"Whenever you draw your second card each turn, create a 1/1 colorless Spirit creature token.","program":[{"op":"createTokens","amount":1,"token":{"name":"Spirit","typeLine":"Creature — Spirit","power":1,"toughness":1,"colors":[],"keywords":[],"oracleText":"This token can't block or be blocked by non-Spirit creatures."}}]}]}]},
  },
  {
    name: "Foggy Swamp Vinebender",
    oracleText: "This creature can't be blocked by creatures with power 2 or less.\nWaterbend {5}: Put a +1/+1 counter on this creature. Activate only during your turn. (While paying a waterbend cost, you can tap your artifacts and creatures to help. Each one pays for {1}.)",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"green":1}},"abilities":[{"kind":"static","affected":"self","blockerRestrictions":{"powerAtMost":2}},{"kind":"activated","cost":{},"costParts":[{"waterbend":{"count":5}}],"restriction":{"condition":{"fact":"yourTurn"}},"effect":[{"type":"effectProgram","label":"Put a +1/+1 counter on this creature.","program":[{"op":"addCounters","objects":{"source":true},"counterType":"+1/+1","amount":1}]}]}]},
  },
  {
    name: "Foggy Swamp Visions",
    oracleText: "As an additional cost to cast this spell, waterbend {X}. (While paying a waterbend cost, you can tap your artifacts and creatures to help. Each one pays for {1}.)\nExile X target creature cards from graveyards. For each creature card exiled this way, create a token that's a copy of it. At the beginning of your next end step, sacrifice those tokens.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":1,"black":2},"variableManaCost":true,"variableManaCostMultiplier":0,"additionalCosts":[{"waterbend":{"count":"X"}}],"targets":[{"cardId":"targetCard","zone":"graveyard","minTargets":0,"maxTargets":20,"xTargets":"exactly","where":{"types":["Creature"]}}],"effect":[{"type":"effectProgram","label":"Exile X target creature cards from graveyards. For each creature card exiled this way, create a token that's a copy of it. At the beginning of your next end step, sacrifice those tokens.","targets":[{"cardId":"targetCard","zone":"graveyard","minTargets":0,"maxTargets":20,"xTargets":"exactly","where":{"types":["Creature"]}}],"targetCardId":"targetCard","targetCardIds":"targetCards","program":[{"op":"moveAllCards","players":"all","zones":["graveyard"],"where":{"cardIds":{"slot":"targetCardIds"},"types":["Creature"]},"to":"exile","bind":"exiled"},{"do":"forEach","entries":"exiled","bind":"one","body":[{"op":"createTokenCopy","of":"creature","objects":{"binding":"one"},"lastKnown":true,"bind":"tok"},{"do":"delayedTrigger","when":{"events":["turn-end-step-begins"],"seat":"you"},"label":"At the beginning of your next end step, sacrifice those tokens.","program":[{"op":"sacrifice","objects":{"binding":"tok"}}]}]}]}]}]},
  },
  {
    name: "Foil",
    oracleText: "You may discard an Island card and another card rather than pay this spell's mana cost.\nCounter target spell.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":2,"blue":2},"alternativeCosts":[{"parts":[{"discard":{"filter":{"subtype":"Island"},"count":1}},{"discard":{"count":1}}]}],"targets":[{"stackObjectId":"targetStackObjectId","zone":"stack"}],"effect":[{"type":"effectProgram","label":"Counter target spell.","targets":[{"stackObjectId":"targetStackObjectId","zone":"stack"}],"targetStackObjectId":"targetStackObject","program":[{"op":"counter","stackObject":{"slot":"targetStackObjectId"}}]}]}]},
  },
  {
    name: "Fold into Aether",
    oracleText: "Counter target spell. If that spell is countered this way, its controller may put a creature card from their hand onto the battlefield.",
    spellAbility: {"manaCost":{"generic":2,"blue":2},"targets":[{"stackObjectId":"targetStackObjectId","zone":"stack"}],"effect":[{"type":"effectProgram","label":"Counter target spell. If that spell is countered this way, its controller may put a creature card from their hand onto the battlefield.","targets":[{"stackObjectId":"targetStackObjectId","zone":"stack"}],"targetStackObjectId":"targetStackObject","program":[{"do":"choosePlayer","chooser":"you","prompt":"The spell's controller","from":{"controllerOfStackObject":{"slot":"targetStackObjectId"}},"bind":"spellController"},{"op":"counter","stackObject":{"slot":"targetStackObjectId"},"bind":"countered"},{"do":"if","condition":{"bound":"countered"},"then":[{"do":"chooseOption","chooser":{"binding":"spellController"},"bind":"handCreature","prompt":"You may put a creature card from your hand onto the battlefield.","from":{"cards":{"player":{"binding":"spellController"},"zones":[{"zone":"hand","where":{"types":["Creature"]},"label":"Put","labelSuffix":"onto the battlefield"}],"decline":"Decline"}}},{"do":"if","condition":{"bound":"handCreature"},"then":[{"op":"putHandPermanent","player":{"binding":"spellController"},"cardFrom":"handCreature"}]}]}]}]},
  },
  {
    name: "Folio of Fancies",
    oracleText: "Players have no maximum hand size.\n{X}{X}, {T}: Each player draws X cards.\n{2}{U}, {T}: Each opponent mills cards equal to the number of cards in their hand.",
    activatedAbilities: [{"kind":"ruleSequence","sacrificeSource":false,"manaCost":{"generic":0},"manaCostX":true,"manaCostXMultiplier":2,"tapCost":true,"instructions":[{"type":"effectProgram","program":[{"op":"draw","players":"all","amount":{"stackX":{"max":1000000}}}]}]},{"kind":"ruleSequence","sacrificeSource":false,"manaCost":{"generic":2,"blue":1},"tapCost":true,"instructions":[{"type":"effectProgram","program":[{"op":"mill","players":"opponents","amount":{"handSize":"subject"}}]}]}],
  },
  {
    name: "Folk Hero",
    oracleText: "Commander creatures you own have \"Whenever you cast a spell that shares a creature type with this creature, draw a card. This ability triggers only once each turn.\"",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":1,"white":1}},"abilities":[{"kind":"static","affected":{"commander":true,"types":["Creature"],"owner":"you"},"grantAbilities":[{"kind":"triggered","trigger":"spellCast","oncePerTurn":true,"cast":{"caster":"you","where":{"sharesCreatureTypeWithSource":true}},"effect":[{"type":"effectProgram","label":"Whenever you cast a spell that shares a creature type with this creature, draw a card. This ability triggers only once each turn.","program":[{"op":"draw","players":"you","amount":1}]}]}]}]},
  },
  {
    name: "Follow the Lumarets",
    oracleText: "Infusion — Look at the top four cards of your library. You may reveal a creature or land card from among them and put it into your hand. If you gained life this turn, you may instead reveal two creature and/or land cards from among them and put them into your hand. Put the rest on the bottom of your library in a random order.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":1,"green":1},"effect":[{"type":"effectProgram","label":"Infusion — Look at the top four cards of your library. You may reveal a creature or land card from among them and put it into your hand. If you gained life this turn, you may instead reveal two creatu","program":[{"do":"chooseObjects","chooser":"you","all":true,"bind":"digLooked","prompt":"The top cards of your library.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":4}]}}},{"do":"if","condition":{"compare":{"watcher":"lifeGainedThisTurn","player":"you"},"is":"gte","to":1},"then":[{"do":"chooseObjects","chooser":"you","bind":"picked","min":0,"max":2,"prompt":"Choose up to two creature and/or land cards to reveal and put into your hand.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":4,"where":{"bound":"digLooked","anyTypes":["Creature","Land"]}}]}}}],"else":[{"do":"chooseObjects","chooser":"you","bind":"picked","min":0,"max":1,"prompt":"Choose a creature or land card to reveal and put into your hand.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":4,"where":{"bound":"digLooked","anyTypes":["Creature","Land"]}}]}}}]},{"op":"digResolve","player":"you","looked":"digLooked","chosen":"picked","to":"hand","rest":"libraryBottomRandom","revealChosen":true}]}]}]},
  },
  {
    name: "Followed Footsteps",
    oracleText: "Enchant creature\nAt the beginning of your upkeep, create a token that's a copy of enchanted creature.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":3,"blue":2},"enchant":"creature"},"abilities":[{"kind":"triggered","trigger":"yourUpkeep","effect":[{"type":"effectProgram","label":"Create a token that's a copy of enchanted creature.","program":[{"op":"createTokenCopy","of":"creature","objects":{"attachedToSource":true},"targetController":"any"}]}]}]},
  },
  {
    name: "Font of Agonies",
    oracleText: "Whenever you pay life, put that many blood counters on this enchantment.\n{1}{B}, Remove four blood counters from this enchantment: Destroy target creature.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":0,"black":1}},"abilities":[{"kind":"triggered","trigger":"youPayLife","effect":[{"type":"effectProgram","label":"Put that many blood counters on this enchantment.","bindings":{"lifePaid":"eventLifePaid"},"program":[{"op":"addCounters","objects":{"source":true},"counterType":"blood","amount":{"boundNumber":"lifePaid"}}]}]},{"kind":"activated","cost":{"manaCost":{"generic":1,"black":1},"removeCounter":{"counterType":"blood","amount":4}},"targets":[{"cardId":"targetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"Destroy target creature.","targets":[{"cardId":"targetCard","requireCreature":true}],"targetCardId":"targetCard","program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"}}}]}]}]},
  },
  {
    name: "Font of Magic",
    oracleText: "Instant and sorcery spells you cast cost {1} less to cast for each time you've cast a commander from the command zone this game.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":3,"blue":1}},"abilities":[{"kind":"static","spellCostReduction":{"spellType":"instantOrSorcery","genericCount":{"commanderCasts":"you"}}}]},
  },
  {
    name: "Font of Progress",
    oracleText: "This artifact enters with two oil counters on it.\n{3}, {T}: Target player mills X cards, where X is the number of oil counters on this artifact.",
    entryCounters: [{"counterType":"oil","amount":2}],
    activatedAbilities: [{"kind":"ruleSequence","sacrificeSource":false,"manaCost":{"generic":3},"tapCost":true,"targetKind":"player","instructions":[{"type":"effectProgram","targets":[{"seatId":"targetSeat"}],"targetSeatId":"targetSeat","program":[{"op":"mill","players":{"seat":{"slot":"targetSeatId"}},"amount":{"counters":"oil","of":{"lookup":"battlefieldOrSnapshot"}},"eventCardOrder":"bottomFirst"}]}]}],
  },
  {
    name: "Food Chain",
    oracleText: "Exile a creature you control: Add X mana of any one color, where X is 1 plus the exiled creature's mana value. Spend this mana only to cast creature spells.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":2,"green":1}},"abilities":[{"kind":"activated","cost":{},"costParts":[{"exilePermanent":{"filter":{"types":["Creature"]},"count":1}}],"mana":{"colors":["white","blue","black","red","green"],"amount":{"quantity":{"sum":[1,{"paidCostTotal":{"kind":"exilePermanent","stat":"manaValue"}}]}},"spellRestriction":"creature-spell"}}]},
  },
  {
    name: "Food Fight",
    oracleText: "Artifacts you control have \"{2}, Sacrifice this artifact: It deals damage to any target equal to 1 plus the number of permanents named Food Fight you control.\"",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":1,"red":1}},"abilities":[{"kind":"static","affected":{"types":["Artifact"],"controller":"you"},"grantAbilities":[{"kind":"activated","cost":{"manaCost":{"generic":2},"sacrificeSelf":true},"targets":[{"cardId":"targetCard","seatId":"targetSeat","requirePermanent":true,"requireAnyDamageTarget":true}],"effect":[{"type":"effectProgram","label":"It deals damage to any target equal to 1 plus the number of permanents named Food Fight you control.","targets":[{"cardId":"targetCard","seatId":"targetSeat","requirePermanent":true,"requireAnyDamageTarget":true}],"targetCardId":"targetCard","targetSeatId":"targetSeat","program":[{"op":"dealDamage","amount":{"sum":[1,{"count":{"name":"Food Fight","controller":"you"}}]},"targetCardId":{"slot":"targetCardId"},"targetSeatId":{"slot":"targetSeatId"}}]}]}]}]},
  },
  {
    name: "Foolish Fate",
    oracleText: "Destroy target creature.\nInfusion — If you gained life this turn, that creature's controller loses 3 life.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":2,"black":1},"targets":[{"cardId":"targetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"Destroy target creature. If you gained life this turn, that creature's controller loses 3 life.","targets":[{"cardId":"targetCard","requireCreature":true}],"targetCardId":"targetCard","program":[{"op":"bindPermanents","objects":{"card":{"slot":"targetCardId"}},"bind":"doomed"},{"op":"destroy","objects":{"card":{"slot":"targetCardId"}},"creaturesOnly":true},{"do":"if","condition":{"compare":{"watcher":"lifeGainedThisTurn","player":"you"},"is":"gt","to":0},"then":[{"op":"loseLife","players":{"controllerOfBound":"doomed"},"amount":3}]}]}]}]},
  },
  {
    name: "Foot Ninjas",
    oracleText: "Sneak {3}{W/B} (You may cast this spell for {3}{W/B} if you also return an unblocked attacker you control to hand during the declare blockers step. It enters tapped and attacking.)\nWhen this creature enters, you gain 3 life.",
    face: {"catalogKeywords":["Sneak"],"permanentSpell":{"permanentType":"creature","manaCost":{"generic":4},"hybridMana":[{"options":["white","black"]},{"options":["white","black"]}],"sneak":{"generic":3,"hybrid":[["white","black"]]}},"abilities":[{"kind":"triggered","trigger":"selfEnters","effect":[{"type":"effectProgram","label":"When this creature enters, you gain 3 life.","program":[{"op":"gainLife","players":"you","amount":3}]}]}]},
  },
  {
    name: "Footbottom Feast",
    oracleText: "Put any number of target creature cards from your graveyard on top of your library.\nDraw a card.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":2,"black":1},"targets":[{"cardId":"targetCard","zone":"graveyard","requireCreature":true,"requireController":true,"minTargets":0,"maxTargets":100}],"effect":[{"type":"effectProgram","label":"Put any number of target creature cards from your graveyard on top of your library.","targets":[{"cardId":"targetCard","zone":"graveyard","requireCreature":true,"requireController":true,"minTargets":0,"maxTargets":100}],"targetCardId":"targetCard","program":[{"op":"moveGraveyardCard","card":{"slot":"targetCardId"},"to":"libraryTop"}]},{"type":"effectProgram","label":"Draw a card.","program":[{"op":"draw","players":"you","amount":1}]}]}]},
  },
  {
    name: "Footsteps of the Goryo",
    oracleText: "Return target creature card from your graveyard to the battlefield. Sacrifice that creature at the beginning of the next end step.",
    spellAbility: {"manaCost":{"generic":2,"black":1},"targets":[{"cardId":"targetCard","zone":"graveyard","requireCreature":true,"requireController":true}],"effect":[{"type":"effectProgram","label":"Return target creature card from your graveyard to the battlefield. Sacrifice that creature at the beginning of the next end step.","targets":[{"cardId":"targetCard","zone":"graveyard","requireCreature":true,"requireController":true}],"targetCardId":"targetCard","program":[{"op":"moveGraveyardCard","card":{"slot":"targetCardId"},"to":"battlefield","bind":"returned"},{"op":"scheduleAtEndStep","objects":{"binding":"returned"},"action":"sacrifice"}]}]},
  },
  {
    name: "For the Ancestors",
    oracleText: "Choose a creature type. Look at the top six cards of your library. You may reveal any number of cards of the chosen type from among them and put the revealed cards into your hand. Put the rest on the bottom of your library in a random order.\nFlashback {3}{G} (You may cast this card from your graveyard for its flashback cost. Then exile it.)",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":2,"green":1},"flashbackCost":{"generic":3,"green":1},"effect":[{"type":"effectProgram","label":"Choose a creature type. Look at the top six cards of your library. You may reveal any number of cards of the chosen type from among them and put the revealed cards into your hand. Put the re","program":[{"do":"chooseName","chooser":"you","nameKind":"creatureType","bind":"chosenType","prompt":"Choose a creature type."},{"op":"mark","mark":"topCardsRevealed","player":"you","data":{"count":6,"reason":"Dig"}},{"do":"chooseObjects","chooser":"you","all":true,"bind":"digLooked","prompt":"The top cards of your library.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":6}]}}},{"do":"if","condition":{"bound":"digLooked"},"then":[{"do":"chooseObjects","chooser":"you","bind":"digChosen","prompt":"Choose any number of cards of the chosen type to put into your hand.","min":0,"max":100,"from":{"cards":{"player":"you","zones":[{"zone":"library","top":6,"where":{"creatureTypeFrom":"chosenType","bound":"digLooked"}}]}}},{"op":"digResolve","player":"you","looked":"digLooked","chosen":"digChosen","to":"hand","rest":"libraryBottomRandom","revealChosen":true}]}]}]}]},
  },
  {
    name: "For the Common Good",
    oracleText: "Create X tokens that are copies of target token you control. Then tokens you control gain indestructible until your next turn. You gain 1 life for each token you control.",
    spellAbility: {"manaCost":{"generic":0,"green":1},"variableManaCost":true,"variableManaCostMultiplier":2,"targets":[{"cardId":"targetCard","requirePermanent":true,"requireController":true,"where":{"token":true}}],"effect":[{"type":"effectProgram","label":"Create X tokens that are copies of target token you control. Then tokens you control gain indestructible until your next turn. You gain 1 life for each token you control.","targets":[{"cardId":"targetCard","requirePermanent":true,"requireController":true,"where":{"token":true}}],"targetCardId":"targetCard","program":[{"op":"createTokenCopy","of":"any","card":{"slot":"targetCardId"},"count":{"stackX":{"max":999}}},{"op":"modify","objects":{"all":{"token":true,"controller":"you"}},"addKeywords":["Indestructible"],"duration":"untilControllerNextTurn"},{"op":"gainLife","players":"you","amount":{"count":{"token":true,"controller":"you"}}}]}]},
  },
  {
    name: "For the Family",
    oracleText: "Target creature gets +2/+2 until end of turn. If you control four or more creatures, that creature gets +4/+4 until end of turn instead.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":0,"green":1},"targets":[{"cardId":"targetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"Target creature gets +2/+2 until end of turn. If you control four or more creatures, that creature gets +4/+4 until end of turn instead.","targets":[{"cardId":"targetCard","requireCreature":true}],"targetCardId":"targetCard","program":[{"do":"if","condition":{"compare":{"count":{"types":["Creature"],"controller":"you"}},"is":"gte","to":4},"then":[{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"power":4,"toughness":4,"duration":"untilEndOfTurn"}],"else":[{"op":"modify","objects":{"card":{"slot":"targetCardId"}},"power":2,"toughness":2,"duration":"untilEndOfTurn"}]}]}]}]},
  },
  {
    name: "Foraging Wickermaw",
    oracleText: "When this creature enters, surveil 1. (Look at the top card of your library. You may put it into your graveyard.)\n{1}: Add one mana of any color. This creature becomes that color until end of turn. Activate only once each turn.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2}},"abilities":[{"kind":"triggered","trigger":"selfEnters","effect":[{"type":"effectProgram","label":"When this creature enters, surveil 1. (Look at the top card of your library. You may put it into your graveyard.)","program":[{"op":"inspectLibrary","player":"you","mode":"surveil","count":1}]}]},{"kind":"activated","cost":{"manaCost":{"generic":1}},"oncePerTurn":true,"mana":{"colors":["colorless"],"amount":0},"effect":[{"type":"effectProgram","label":"{1}: Add one mana of any color. This creature becomes that color until end of turn. Activate only once each turn.","program":[{"do":"chooseOption","chooser":"you","bind":"wickermawColor","prompt":"Choose the color of mana to add.","from":{"values":[{"value":"W","label":"{W}"},{"value":"U","label":"{U}"},{"value":"B","label":"{B}"},{"value":"R","label":"{R}"},{"value":"G","label":"{G}"}]}},{"do":"if","condition":{"chosen":"wickermawColor","value":"W"},"then":[{"op":"addMana","color":"white","amount":1},{"op":"modify","objects":{"source":true},"setColors":["W"],"duration":"untilEndOfTurn"}]},{"do":"if","condition":{"chosen":"wickermawColor","value":"U"},"then":[{"op":"addMana","color":"blue","amount":1},{"op":"modify","objects":{"source":true},"setColors":["U"],"duration":"untilEndOfTurn"}]},{"do":"if","condition":{"chosen":"wickermawColor","value":"B"},"then":[{"op":"addMana","color":"black","amount":1},{"op":"modify","objects":{"source":true},"setColors":["B"],"duration":"untilEndOfTurn"}]},{"do":"if","condition":{"chosen":"wickermawColor","value":"R"},"then":[{"op":"addMana","color":"red","amount":1},{"op":"modify","objects":{"source":true},"setColors":["R"],"duration":"untilEndOfTurn"}]},{"do":"if","condition":{"chosen":"wickermawColor","value":"G"},"then":[{"op":"addMana","color":"green","amount":1},{"op":"modify","objects":{"source":true},"setColors":["G"],"duration":"untilEndOfTurn"}]}]}]}]},
  },
  {
    name: "Foray of Orcs",
    oracleText: "Amass Orcs 2. When you do, Foray of Orcs deals X damage to target creature an opponent controls, where X is the amassed Army's power. (To amass Orcs 2, put two +1/+1 counters on an Army you control. It's also an Orc. If you don't control an Army, create a 0/0 black Orc Army creature token first.)",
    spellAbility: {"manaCost":{"generic":3,"red":1},"effect":[{"type":"effectProgram","label":"Amass Orcs 2. When you do, Foray of Orcs deals X damage to target creature an opponent controls, where X is the amassed Army's power.","program":[{"do":"chooseObjects","chooser":"you","bind":"army","min":1,"max":1,"prompt":"Choose an Army to get two +1/+1 counters.","from":{"controller":"you","types":["Creature"],"typeLineHas":"Army"}},{"do":"if","condition":{"bound":"army"},"then":[{"op":"mark","mark":"amassed","cardFrom":"army","data":{"amount":2,"armySubtype":"Orc"}}],"else":[{"op":"mark","mark":"amassed","data":{"amount":2,"armySubtype":"Orc"}}]},{"op":"bindNumber","bind":"amassedPower","amount":{"powerOf":{"card":{"binding":"amassedArmy"}}}},{"do":"reflexiveTrigger","label":"When you do, Foray of Orcs deals X damage to target creature an opponent controls, where X is the amassed Army's power.","targetKind":"creature","targets":[{"cardId":"targetCard","requireCreature":true,"requireOpponentControlled":true}],"program":[{"op":"dealDamage","amount":{"boundNumber":"amassedPower"},"targetCardId":{"slot":"targetCardId"}}]}]}]},
  },
  {
    name: "Forbid",
    oracleText: "Buyback—Discard two cards. (You may discard two cards in addition to any other costs as you cast this spell. If you do, put this card into your hand as it resolves.)\nCounter target spell.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":1,"blue":2},"targets":[{"stackObjectId":"targetStackObjectId","zone":"stack"}],"effect":[{"type":"effectProgram","label":"Counter target spell.","targets":[{"stackObjectId":"targetStackObjectId","zone":"stack"}],"targetStackObjectId":"targetStackObject","program":[{"op":"counter","stackObject":{"slot":"targetStackObjectId"}},{"do":"if","condition":{"costPaid":"buyback"},"then":[{"op":"moveResolvingSpell","to":"hand"}]}]}],"optionalCosts":[{"id":"buyback","parts":[{"discard":{"count":2}}]}]}]},
  },
  {
    name: "Forbidden Crypt",
    oracleText: "If you would draw a card, return a card from your graveyard to your hand instead. If you can't, you lose the game.\nIf a card would be put into your graveyard from anywhere, exile that card instead.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":3,"black":2}},"abilities":[{"kind":"replacement","eventType":"draw","affects":"controller","modification":{"type":"insteadProgram","label":"Return a card from your graveyard to your hand instead. If you can't, you lose the game.","program":[{"op":"p65aForbiddenCryptDrawReplacement"}]}},{"kind":"replacement","eventType":"graveyard-entry","condition":{"entering":{"owner":"you","token":false}},"modification":{"type":"moveInstead","to":"exile"}}]},
  },
  {
    name: "Forbidden Ritual",
    oracleText: "Sacrifice a nontoken permanent. If you do, target opponent loses 2 life unless that player sacrifices a permanent of their choice or discards a card. You may repeat this process any number of times.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":2,"black":2},"targets":[{"seatId":"targetSeat","requirePlayer":true,"requireOpponent":true}],"effect":[{"type":"effectProgram","label":"Sacrifice a nontoken permanent. If you do, target opponent loses 2 life unless that player sacrifices a permanent of their choice or discards a card. You may repeat this process any number of times.","targets":[{"seatId":"targetSeat","requirePlayer":true,"requireOpponent":true}],"targetSeatId":"targetSeat","program":[{"op":"bindNumber","bind":"ritualAgain","amount":1},{"do":"repeat","max":100,"while":{"compare":{"boundNumber":"ritualAgain"},"is":"eq","to":1},"body":[{"op":"bindNumber","bind":"ritualAgain","amount":0},{"do":"chooseObjects","chooser":"you","bind":"ritualSacrifice","min":1,"max":1,"prompt":"Forbidden Ritual: sacrifice a nontoken permanent.","from":{"controller":"you","token":false,"canBeSacrificed":true}},{"do":"if","condition":{"bound":"ritualSacrifice"},"then":[{"op":"sacrifice","objects":{"binding":"ritualSacrifice"}},{"do":"chooseOption","chooser":{"seat":{"slot":"targetSeatId"}},"bind":"punishment","prompt":"Forbidden Ritual: discard a card, sacrifice a permanent, or lose 2 life.","from":{"values":[{"value":"discard","label":"Discard a card"},{"value":"sacrifice","label":"Sacrifice a permanent"},{"value":"life","label":"Lose 2 life"}]}},{"do":"if","condition":{"chosen":"punishment","value":"discard"},"then":[{"do":"if","condition":{"compare":{"handSize":{"seat":{"slot":"targetSeatId"}}},"is":"gte","to":1},"then":[{"op":"discard","player":{"seat":{"slot":"targetSeatId"}},"count":1}],"else":[{"op":"loseLife","players":{"seat":{"slot":"targetSeatId"}},"amount":2}]}],"else":[{"do":"if","condition":{"chosen":"punishment","value":"sacrifice"},"then":[{"do":"chooseObjects","chooser":{"seat":{"slot":"targetSeatId"}},"bind":"punishSacrifice","min":1,"max":1,"prompt":"Forbidden Ritual: sacrifice a permanent.","from":{"controller":{"seat":{"slot":"targetSeatId"}},"canBeSacrificed":true}},{"do":"if","condition":{"bound":"punishSacrifice"},"then":[{"op":"sacrifice","objects":{"binding":"punishSacrifice"}}],"else":[{"op":"loseLife","players":{"seat":{"slot":"targetSeatId"}},"amount":2}]}],"else":[{"op":"loseLife","players":{"seat":{"slot":"targetSeatId"}},"amount":2}]}]},{"do":"may","chooser":"you","prompt":"Forbidden Ritual: repeat this process?","yesLabel":"Repeat","noLabel":"Stop","then":[{"op":"bindNumber","bind":"ritualAgain","amount":1}]}]}]}]}]}]},
  },
  {
    name: "Forbidding Spirit",
    oracleText: "When this creature enters, until your next turn, creatures can't attack you or planeswalkers you control unless their controller pays {2} for each of those creatures.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"white":2}},"abilities":[{"kind":"triggered","trigger":"selfEnters","effect":[{"type":"effectProgram","label":"When this creature enters, until your next turn, creatures can't attack you or planeswalkers you control unless their controller pays {2} for each of those creatures.","program":[{"op":"restrictPlayers","players":"you","restriction":"attackTax","amount":2,"planeswalkers":true,"duration":"untilYourNextTurn"}]}]}]},
  },
  {
    name: "Force Away",
    oracleText: "Return target creature to its owner's hand.\nFerocious — If you control a creature with power 4 or greater, you may draw a card. If you do, discard a card.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":1,"blue":1},"targets":[{"cardId":"targetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"Return target creature to its owner's hand. Ferocious — If you control a creature with power 4 or greater, you may draw a card. If you do, discard a card.","targets":[{"cardId":"targetCard","requireCreature":true}],"targetCardId":"targetCard","program":[{"op":"move","objects":{"card":{"slot":"targetCardId"}},"to":"hand"},{"do":"if","condition":{"exists":{"types":["Creature"],"controller":"you","power":{"gte":4}}},"then":[{"do":"may","chooser":"you","prompt":"Ferocious — Draw a card? If you do, discard a card.","yesLabel":"Do it","noLabel":"Decline","then":[{"op":"draw","players":"you","amount":1},{"op":"discard","players":"you","count":1}]}]}]}]}]},
  },
  {
    name: "Force Bubble",
    oracleText: "If damage would be dealt to you, put that many depletion counters on this enchantment instead.\nWhen there are four or more depletion counters on this enchantment, sacrifice it.\nAt the beginning of each end step, remove all depletion counters from this enchantment.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":2,"white":2}},"abilities":[{"kind":"replacement","eventType":"damage","condition":{"recipient":{"players":"you"}},"modification":{"type":"insteadThen","label":"Put that many depletion counters on Force Bubble instead.","program":[{"op":"addCounters","objects":{"source":true},"counterType":"depletion","amount":{"boundNumber":"prevented"}}]}},{"kind":"triggered","trigger":"stateCondition","triggerCondition":{"compare":{"counters":"depletion","of":{"lookup":"battlefieldOrSnapshot"}},"is":"gte","to":4},"effect":[{"type":"effectProgram","label":"When there are four or more depletion counters on this enchantment, sacrifice it.","program":[{"op":"sacrifice","objects":{"source":true}}]}]},{"kind":"triggered","trigger":"eachEndStep","effect":[{"type":"effectProgram","label":"At the beginning of each end step, remove all depletion counters from this enchantment.","program":[{"op":"removeCounters","objects":{"source":true},"counterType":"depletion","amount":{"counters":"depletion","of":{"lookup":"battlefieldOrSnapshot"}}}]}]}]},
  },
  {
    name: "Force of Despair",
    oracleText: "If it's not your turn, you may exile a black card from your hand rather than pay this spell's mana cost.\nDestroy all creatures that entered this turn.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":1,"black":2},"alternativeCosts":[{"id":"force","parts":[{"exileFromHand":{"filter":{"hasColor":"B"},"count":1}}],"condition":{"not":{"fact":"yourTurn"}}}],"effect":[{"type":"effectProgram","label":"Destroy all creatures that entered this turn.","program":[{"op":"destroy","objects":{"all":{"types":["Creature"],"enteredThisTurn":true}}}]}]}]},
  },
  {
    name: "Force of Nature",
    oracleText: "Trample (This creature can deal excess combat damage to the player or planeswalker it's attacking.)\nAt the beginning of your upkeep, this creature deals 8 damage to you unless you pay {G}{G}{G}{G}.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"green":4}},"abilities":[{"kind":"triggered","trigger":"yourUpkeep","effect":[{"type":"effectProgram","label":"This creature deals 8 damage to you unless you pay {G}{G}{G}{G}.","program":[{"do":"payCost","payer":"you","mana":{"green":4},"prompt":"Force of Nature: pay {G}{G}{G}{G}?","payLabel":"Pay {G}{G}{G}{G}","declineLabel":"Take 8 damage","then":[],"else":[{"do":"forEach","players":"you","bind":"selfPlayer","body":[{"op":"dealDamage","amount":8,"targetSeatId":{"binding":"selfPlayer"}}]}]}]}]}]},
  },
  {
    name: "Force of Negation",
    oracleText: "If it's not your turn, you may exile a blue card from your hand rather than pay this spell's mana cost.\nCounter target noncreature spell. If that spell is countered this way, exile it instead of putting it into its owner's graveyard.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":1,"blue":2},"alternativeCosts":[{"parts":[{"exileFromHand":{"filter":{"hasColor":"U"},"count":1}}],"condition":{"not":{"fact":"yourTurn"}}}],"targets":[{"stackObjectId":"targetStackObjectId","zone":"stack","requireNoncreatureSpell":true}],"effect":[{"type":"effectProgram","label":"Counter target noncreature spell. If that spell is countered this way, exile it instead of putting it into its owner's graveyard.","targets":[{"stackObjectId":"targetStackObjectId","zone":"stack","requireNoncreatureSpell":true}],"targetStackObjectId":"targetStackObject","program":[{"op":"counter","stackObject":{"slot":"targetStackObjectId"},"destination":"exile"}]}]}]},
  },
  {
    name: "Force of Rage",
    oracleText: "If it's not your turn, you may exile a red card from your hand rather than pay this spell's mana cost.\nCreate two 3/1 red Elemental creature tokens with trample and haste. Sacrifice those tokens at the beginning of your next upkeep.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":1,"red":2},"alternativeCosts":[{"parts":[{"exileFromHand":{"filter":{"hasColor":"R","another":true},"count":1}}],"condition":{"not":{"fact":"yourTurn"}}}],"effect":[{"type":"effectProgram","label":"Create two 3/1 red Elemental creature tokens with trample and haste. Sacrifice those tokens at the beginning of your next upkeep.","program":[{"op":"createTokens","amount":2,"bind":"elementals","token":{"name":"Elemental","typeLine":"Token Creature — Elemental","power":3,"toughness":1,"colors":["R"],"keywords":["Trample","Haste"]}},{"do":"delayedTrigger","when":{"events":["turn-upkeep-begins"],"seat":"you"},"label":"Sacrifice those tokens.","program":[{"op":"sacrifice","objects":{"binding":"elementals"}}]}]}]}]},
  },
  {
    name: "Force of Vigor",
    oracleText: "If it's not your turn, you may exile a green card from your hand rather than pay this spell's mana cost.\nDestroy up to two target artifacts and/or enchantments.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":2,"green":2},"alternativeCosts":[{"id":"force","parts":[{"exileFromHand":{"filter":{"hasColor":"G"},"count":1}}],"condition":{"not":{"fact":"yourTurn"}}}],"targets":[{"cardId":"targetCard","requirePermanent":true,"requireArtifactOrEnchantment":true,"minTargets":0,"maxTargets":2}],"effect":[{"type":"effectProgram","label":"Destroy up to two target artifacts and/or enchantments.","targets":[{"cardId":"targetCard","requirePermanent":true,"requireArtifactOrEnchantment":true,"minTargets":0,"maxTargets":2}],"targetCardId":"targetCard","program":[{"op":"destroy","objects":{"card":{"slot":"targetCardId"}}}]}]}]},
  },
  {
    name: "Force of Virtue",
    oracleText: "If it's not your turn, you may exile a white card from your hand rather than pay this spell's mana cost.\nFlash\nCreatures you control get +1/+1.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":2,"white":2},"alternativeCosts":[{"parts":[{"exileFromHand":{"filter":{"hasColor":"W","another":true},"count":1}}],"condition":{"not":{"fact":"yourTurn"}}}]},"abilities":[{"kind":"static","affected":"creaturesYouControl","power":1,"toughness":1}]},
  },
  {
    name: "Force of Will",
    oracleText: "You may pay 1 life and exile a blue card from your hand rather than pay this spell's mana cost.\nCounter target spell.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":3,"blue":2},"alternativeCosts":[{"id":"forceOfWill","parts":[{"payLife":1},{"exileFromHand":{"filter":{"hasColor":"U"},"count":1}}]}],"targets":[{"stackObjectId":"targetStackObjectId","zone":"stack"}],"effect":[{"type":"effectProgram","label":"Counter target spell.","targets":[{"stackObjectId":"targetStackObjectId","zone":"stack"}],"targetStackObjectId":"targetStackObject","program":[{"op":"counter","stackObject":{"slot":"targetStackObjectId"}}]}]}]},
  },
  {
    name: "Forced March",
    oracleText: "Destroy all creatures with mana value X or less.",
    spellAbility: {"manaCost":{"generic":0,"black":3},"variableManaCost":true,"effect":[{"type":"effectProgram","label":"Destroy all creatures with mana value X or less.","program":[{"op":"bindNumber","bind":"comparedX","amount":{"stackX":{"max":999}}},{"op":"destroy","objects":{"all":{"types":["Creature"],"statBound":{"stat":"manaValue","compare":"lte","binding":"comparedX"}}},"creaturesOnly":true}]}]},
  },
  {
    name: "Forcemage Advocate",
    oracleText: "{T}: Return target card from an opponent's graveyard to their hand. Put a +1/+1 counter on target creature.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":1,"green":1}},"abilities":[{"kind":"activated","cost":{"tap":true},"targets":[{"cardId":"targetCard","zone":"graveyard","requireOpponent":true,"targetGroup":true},{"cardId":"secondTargetCard","requireCreature":true,"targetGroup":true}],"effect":[{"type":"effectProgram","label":"Return target card from an opponent's graveyard to their hand. Put a +1/+1 counter on target creature.","targets":[{"cardId":"targetCard","zone":"graveyard","requireOpponent":true,"targetGroup":true},{"cardId":"secondTargetCard","requireCreature":true,"targetGroup":true}],"targetCardId":"targetCard","secondTargetCardId":"secondTargetCard","program":[{"do":"if","condition":{"filled":"targetCardId"},"then":[{"op":"returnGraveyardCardToHand","card":{"slot":"targetCardId"}}]},{"do":"if","condition":{"filled":"secondTargetCardId"},"then":[{"op":"addCounters","objects":{"card":{"slot":"secondTargetCardId"}},"counterType":"+1/+1","amount":1}]}]}]}]},
  },
  {
    name: "Foreboding Fruit",
    oracleText: "Target player draws two cards and loses 2 life.\nAdamant — If at least three black mana was spent to cast this spell, create a Food token. (It's an artifact with \"{2}, {T}, Sacrifice this token: You gain 3 life.\")",
    spellAbility: {"manaCost":{"generic":2,"black":1},"targets":[{"seatId":"targetSeat","requirePlayer":true}],"effect":[{"type":"effectProgram","label":"Target player draws two cards and loses 2 life. Adamant — If at least three black mana was spent to cast this spell, create a Food token.","targets":[{"seatId":"targetSeat","requirePlayer":true}],"targetSeatId":"targetSeat","program":[{"op":"draw","players":{"seat":{"slot":"targetSeatId"}},"amount":2},{"op":"loseLife","players":{"seat":{"slot":"targetSeatId"}},"amount":2},{"do":"if","condition":{"compare":{"manaSpent":"black"},"is":"gte","to":3},"then":[{"op":"createTokens","amount":1,"token":{"name":"Food","typeLine":"Token Artifact — Food","colors":[],"keywords":[],"oracleText":"{2}, {T}, Sacrifice this token: You gain 3 life."}}]}]}]},
  },
  {
    name: "Foreboding Statue // Forsaken Thresher",
    oracleText: "{T}: Add one mana of any color. Put an omen counter on this creature.\nAt the beginning of your end step, if there are three or more omen counters on this creature, untap it, then transform it.\n//\nAt the beginning of your first main phase, add one mana of any color.",
    faces: [{"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3}},"abilities":[{"kind":"activated","cost":{"tap":true},"mana":{"colors":["white","blue","black","red","green"],"amount":1},"effect":[{"type":"effectProgram","label":"Put an omen counter on this creature.","program":[{"op":"addCounters","objects":{"source":true},"counterType":"omen","amount":1}]}]},{"kind":"triggered","trigger":"yourEndStep","condition":{"compare":{"counters":"omen","of":{"lookup":"battlefieldOrSnapshot"}},"is":"gte","to":3},"effect":[{"type":"effectProgram","label":"At the beginning of your end step, if there are three or more omen counters on this creature, untap it, then transform it.","program":[{"op":"untap","objects":{"source":true}},{"op":"transform","objects":{"source":true}}]}]}]},{"permanentSpell":{"permanentType":"creature","manaCost":{"generic":0}},"abilities":[{"kind":"triggered","trigger":"yourPrecombatMain","effect":[{"type":"effectProgram","label":"At the beginning of your first main phase, add one mana of any color.","program":[{"do":"chooseOption","chooser":"you","from":"color","bind":"thresherColor","prompt":"Choose a color of mana to add."},{"op":"addMana","player":"you","colorFrom":"thresherColor","amount":1}]}]}]}],
  },
  {
    name: "Forensic Gadgeteer",
    oracleText: "Whenever you cast an artifact spell, investigate. (Create a Clue token. It's an artifact with \"{2}, Sacrifice this token: Draw a card.\")\nActivated abilities of artifacts you control cost {1} less to activate. This effect can't reduce the mana in that cost to less than one mana.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"blue":1}},"abilities":[{"kind":"triggered","trigger":"spellCast","cast":{"caster":"you","where":{"types":["Artifact"]}},"effect":[{"type":"effectProgram","label":"Whenever you cast an artifact spell, investigate. (Create a Clue token. It's an artifact with \"{2}, Sacrifice this token: Draw a card.\")","program":[{"op":"createTokens","amount":1,"token":{"name":"Clue","typeLine":"Token Artifact — Clue","colors":[],"keywords":[],"oracleText":"{2}, Sacrifice this token: Draw a card."}}]}]},{"kind":"static","affected":"self","activationCostReduction":{"abilityType":"artifact","controllerOnly":true,"generic":1,"minimumTotalMana":1}}]},
  },
  {
    name: "Forensic Researcher",
    oracleText: "{T}: Untap another target permanent you control.\n{T}, Collect evidence 3: Tap target creature you don't control. (To collect evidence 3, exile cards with total mana value 3 or greater from your graveyard.)",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"blue":1}},"abilities":[{"kind":"activated","cost":{"tap":true},"targets":[{"cardId":"targetCard","requirePermanent":true,"requireController":true,"excludeSourceCard":true}],"effect":[{"type":"effectProgram","label":"Untap another target permanent you control.","targets":[{"cardId":"targetCard","requirePermanent":true,"requireController":true,"excludeSourceCard":true}],"targetCardId":"targetCard","program":[{"op":"untap","objects":{"card":{"slot":"targetCardId"}}}]}]},{"kind":"activated","cost":{"tap":true},"costParts":[{"exileFromGraveyard":{"filter":{},"anyNumber":true,"totalAtLeast":{"stat":"manaValue","amount":3}}}],"targets":[{"cardId":"targetCard","requireCreature":true,"requireOpponentControlled":true}],"effect":[{"type":"effectProgram","label":"Tap target creature you don't control.","targets":[{"cardId":"targetCard","requireCreature":true,"requireOpponentControlled":true}],"targetCardId":"targetCard","program":[{"op":"tap","objects":{"card":{"slot":"targetCardId"}}}]}]}]},
  },
  {
    name: "Forerunner of the Empire",
    oracleText: "When this creature enters, you may search your library for a Dinosaur card, reveal it, then shuffle and put that card on top.\nWhenever a Dinosaur you control enters, you may have this creature deal 1 damage to each creature.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"red":1}},"abilities":[{"kind":"triggered","trigger":"selfEnters","effect":[{"type":"effectProgram","label":"You may search your library for a Dinosaur card, reveal it, then shuffle and put that card on top.","program":[{"do":"may","chooser":"you","prompt":"Search your library for a Dinosaur card, reveal it, then shuffle and put that card on top?","yesLabel":"Do it","noLabel":"Decline","then":[{"op":"searchLibrary","player":"you","spec":{"keyword":"Forerunner of the Empire","searchKind":"filter","searchValue":"{\"subtype\":\"Dinosaur\"}","searchLabel":"Dinosaur card","searchCount":1,"destination":"libraryTop","reveal":true}}]}]}]},{"kind":"triggered","trigger":"permanentEnters","enters":{"where":{"subtype":"Dinosaur","controller":"you"}},"effect":[{"type":"effectProgram","label":"You may have this creature deal 1 damage to each creature.","program":[{"do":"may","chooser":"you","prompt":"Have Forerunner of the Empire deal 1 damage to each creature?","yesLabel":"Do it","noLabel":"Decline","then":[{"op":"dealDamage","amount":1,"objects":{"all":{"types":["Creature"]}}}]}]}]}]},
  },
  {
    name: "Foreshadow",
    oracleText: "Choose a card name, then target opponent mills a card. If a card with the chosen name was milled this way, you draw a card.\nDraw a card at the beginning of the next turn's upkeep.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":1,"blue":1},"targets":[{"seatId":"targetSeat","requirePlayer":true,"requireOpponent":true}],"effect":[{"type":"effectProgram","label":"Choose a card name, then target opponent mills a card. If a card with the chosen name was milled this way, you draw a card. Draw a card at the beginning of the next turn's upkeep.","targets":[{"seatId":"targetSeat","requirePlayer":true,"requireOpponent":true}],"targetSeatId":"targetSeat","program":[{"do":"chooseName","chooser":"you","nameKind":"cardName","bind":"chosenName","prompt":"Choose a card name."},{"op":"mill","players":{"seat":{"slot":"targetSeatId"}},"amount":1,"bind":"milled"},{"do":"if","condition":{"compare":{"boundCards":"milled","where":{"nameFrom":"chosenName"}},"is":"gte","to":1},"then":[{"op":"draw","players":"you","amount":1}]},{"do":"delayedTrigger","when":{"events":["turn-upkeep-begins"]},"label":"Draw a card at the beginning of the next turn's upkeep.","program":[{"op":"draw","players":"you","amount":1}]}]}]}]},
  },
  {
    name: "Foresight",
    oracleText: "Search your library for three cards, exile them, then shuffle.\nDraw a card at the beginning of the next turn's upkeep.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":1,"blue":1},"effect":[{"type":"effectProgram","label":"Search your library for three cards, exile them, then shuffle. Draw a card at the beginning of the next turn's upkeep.","program":[{"op":"searchLibrary","player":"you","spec":{"keyword":"Foresight","searchKind":"any-card","searchValue":"any","searchLabel":"card","searchCount":3,"destination":"exileLinked"}},{"do":"delayedTrigger","when":{"events":["turn-upkeep-begins"]},"label":"Draw a card at the beginning of the next turn's upkeep.","program":[{"op":"draw","players":"you","amount":1}]}]}]}]},
  },
  {
    name: "Forethought Amulet",
    oracleText: "At the beginning of your upkeep, sacrifice this artifact unless you pay {3}.\nIf an instant or sorcery source would deal 3 or more damage to you, it deals 2 damage to you instead.",
    capsInstantSorceryDamageToControllerAtTwo: true,
  },
  {
    name: "Forever Young",
    oracleText: "Put any number of target creature cards from your graveyard on top of your library.\nDraw a card.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":1,"black":1},"targets":[{"cardId":"targetCard","zone":"graveyard","requireCreature":true,"requireController":true,"minTargets":0,"maxTargets":100}],"effect":[{"type":"effectProgram","label":"Put any number of target creature cards from your graveyard on top of your library.","targets":[{"cardId":"targetCard","zone":"graveyard","requireCreature":true,"requireController":true,"minTargets":0,"maxTargets":100}],"targetCardId":"targetCard","program":[{"op":"moveGraveyardCard","card":{"slot":"targetCardId"},"to":"libraryTop"}]},{"type":"effectProgram","label":"Draw a card.","program":[{"op":"draw","players":"you","amount":1}]}]}]},
  },
  {
    name: "Forge Anew",
    oracleText: "When this enchantment enters, return target Equipment card from your graveyard to the battlefield.\nDuring your turn, you may activate equip abilities any time you could cast an instant.\nYou may pay {0} rather than pay the equip cost of the first equip ability you activate during each of your turns.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":2,"white":1}},"abilities":[{"kind":"triggered","trigger":"selfEnters","targets":[{"cardId":"targetCard","zone":"graveyard","requireOwner":true,"where":{"subtype":"Equipment"}}],"effect":[{"type":"effectProgram","label":"When this enchantment enters, return target Equipment card from your graveyard to the battlefield.","targets":[{"cardId":"targetCard","zone":"graveyard","requireOwner":true,"where":{"subtype":"Equipment"}}],"targetCardId":"targetCard","program":[{"op":"moveGraveyardCard","card":{"slot":"targetCardId"},"to":"battlefield"}]}]},{"kind":"static","affected":"self","equipAsInstant":{"duringYourTurn":true}},{"kind":"static","affected":"self","firstEquipFree":{"duringYourTurn":true}}]},
  },
  {
    name: "Forge Armor",
    oracleText: "As an additional cost to cast this spell, sacrifice an artifact.\nPut X +1/+1 counters on target creature, where X is the sacrificed artifact's mana value.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":4,"red":1},"targets":[{"cardId":"targetCard","requireCreature":true}],"effect":[{"type":"effectProgram","label":"Put X +1/+1 counters on target creature, where X is the sacrificed artifact's mana value.","targets":[{"cardId":"targetCard","requireCreature":true}],"targetCardId":"targetCard","program":[{"op":"addCounters","objects":{"card":{"slot":"targetCardId"}},"counterType":"+1/+1","amount":{"sacrificed":"manaValue"}}]}],"additionalCosts":[{"sacrifice":{"filter":{"types":["Artifact"]},"count":1}}]}]},
  },
  {
    name: "Forge Boss",
    oracleText: "Whenever you sacrifice one or more other creatures, this creature deals 2 damage to each opponent. This ability triggers only once each turn.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":2,"black":1,"red":1}},"abilities":[{"kind":"triggered","trigger":"permanentSacrificed","sacrificed":{"where":{"types":["Creature"],"controller":"you","another":true}},"oncePerTurn":true,"effect":[{"type":"effectProgram","label":"This creature deals 2 damage to each opponent.","program":[{"do":"forEach","players":"opponents","bind":"opp","body":[{"op":"dealDamage","amount":2,"targetSeatId":{"binding":"opp"}}]}]}]}]},
  },
]
