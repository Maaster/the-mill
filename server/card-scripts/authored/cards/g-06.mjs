// Authored card definitions: g shard 6 (1 cards).
export default [
  {
    name: "Gysahl Greens",
    oracleText: "Create a 2/2 green Bird creature token with \"Whenever a land you control enters, this token gets +1/+0 until end of turn.\"\nFlashback {6}{G} (You may cast this card from your graveyard for its flashback cost. Then exile it.)",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":1,"green":1},"effect":[{"type":"effectProgram","label":"Create a 2/2 green Bird creature token with landfall +1/+0 until end of turn.","program":[{"op":"createTokens","amount":1,"token":{"name":"Bird","typeLine":"Creature — Bird","power":2,"toughness":2,"colors":["G"],"keywords":[],"oracleText":"Whenever a land you control enters, this token gets +1/+0 until end of turn."}}]}],"flashbackCost":{"generic":6,"green":1}}]},
  },
  {
    name: "Gerrymandering",
    oracleText: "Exile all lands. Give each player a number of those cards chosen at random equal to the number of those cards the player controlled. Each player returns those cards to the battlefield under their control.",
    face: {"abilities":[{"kind":"spell","manaCost":{"generic":2,"green":1},"effect":[{"type":"effectProgram","label":"Exile all lands, redistribute the same count at random to each player, and return them to the battlefield.","program":[{"op":"gerrymanderLands"}]}]}]},
  },
  {
    name: "Giant Fan",
    oracleText: "{2}, {T}: Move a counter from one permanent onto another. If the second permanent refers to any kind of counter, the moved counter becomes one of those counters. Otherwise, it becomes a +1/+1 counter.",
    face: {"permanentSpell":{"permanentType":"artifact","manaCost":{"generic":4}},"abilities":[{"kind":"activated","cost":{"manaCost":{"generic":2},"tap":true},"effect":[{"type":"effectProgram","label":"Move a counter from one permanent onto another, converting it to a counter the second permanent refers to or +1/+1.","program":[{"op":"giantFanMoveCounter"}]}]}]},
  },
  {
    name: "GO TO JAIL",
    oracleText: "When this enchantment enters, exile target creature an opponent controls until this enchantment leaves the battlefield.\nAt the beginning of the upkeep of the exiled card's owner, that player rolls two six-sided dice. If they roll doubles, sacrifice this enchantment.",
    face: {"permanentSpell":{"permanentType":"enchantment","manaCost":{"generic":0,"white":1}},"abilities":[{"kind":"triggered","trigger":"selfEnters","targets":[{"cardId":"targetCard","requireCreature":true,"requireOpponent":true}],"effect":[{"type":"effectProgram","label":"Exile target creature an opponent controls until this enchantment leaves the battlefield.","targets":[{"cardId":"targetCard","requireCreature":true,"requireOpponent":true}],"targetCardId":"targetCard","program":[{"op":"exileUntilSourceLeaves","card":{"slot":"targetCardId"}}]}]},{"kind":"triggered","trigger":"eachUpkeep","effect":[{"type":"effectProgram","label":"At the beginning of the exiled card's owner's upkeep, that player rolls two six-sided dice; on doubles, sacrifice GO TO JAIL.","bindings":{"upkeepPlayer":"eventPlayer"},"program":[{"op":"goToJailUpkeep","player":{"binding":"upkeepPlayer"}}]}]}]},
  },
  {
    name: "Goblin Bowling Team",
    oracleText: "If this creature would deal damage to a permanent or player, it deals that much damage plus the result of a six-sided die roll to that permanent or player instead.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"red":1}},"abilities":[{"kind":"replacement","eventType":"damage","condition":{"sourceIsSelf":true,"recipient":{"players":"any","permanents":true}},"modification":{"type":"modifyAmountByD6Roll"}}]},
  },
  {
    name: "Gray Merchant of Alphabet",
    oracleText: "When this creature enters, choose a letter. For each creature you control that has the chosen letter in its name, you gain 1 life and each opponent loses 1 life.",
    face: {"permanentSpell":{"permanentType":"creature","manaCost":{"generic":3,"black":2}},"abilities":[{"kind":"triggered","trigger":"selfEnters","effect":[{"type":"effectProgram","label":"Choose a letter. For each creature you control that has the chosen letter in its name, you gain 1 life and each opponent loses 1 life.","program":[{"do":"chooseOption","chooser":"you","prompt":"Gray Merchant of Alphabet: Choose a letter.","bind":"gmaLetter","from":{"values":[{"value":"A","label":"A"},{"value":"B","label":"B"},{"value":"C","label":"C"},{"value":"D","label":"D"},{"value":"E","label":"E"},{"value":"F","label":"F"},{"value":"G","label":"G"},{"value":"H","label":"H"},{"value":"I","label":"I"},{"value":"J","label":"J"},{"value":"K","label":"K"},{"value":"L","label":"L"},{"value":"M","label":"M"},{"value":"N","label":"N"},{"value":"O","label":"O"},{"value":"P","label":"P"},{"value":"Q","label":"Q"},{"value":"R","label":"R"},{"value":"S","label":"S"},{"value":"T","label":"T"},{"value":"U","label":"U"},{"value":"V","label":"V"},{"value":"W","label":"W"},{"value":"X","label":"X"},{"value":"Y","label":"Y"},{"value":"Z","label":"Z"}]}},{"op":"gainLife","players":"you","amount":{"count":{"types":["Creature"],"controller":"you","nameLetterMatch":{"boundLetter":"gmaLetter","contains":true}}}},{"op":"loseLife","players":"opponents","amount":{"count":{"types":["Creature"],"controller":"you","nameLetterMatch":{"boundLetter":"gmaLetter","contains":true}}}}]}]}]},
  },
]
