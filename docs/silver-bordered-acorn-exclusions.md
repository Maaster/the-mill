# Silver-Bordered & Acorn Non-Feasible Card Inventory (#386, #401, #402)

All digitally feasible Silver-bordered, Acorn, and Promo cards are authored in alphabetical shards under `server/card-scripts/authored/cards/`.

The **404** cards below are intentionally excluded as **non-feasible** in a digital tabletop rules engine (dexterity, Gotcha! speech/gesture triggers, real-world apparel/person/phone/table-touching gags, art-inspection/print-layout/watermark/border/flavor metadata absent from `data/cards.sqlite`, fractional P/T/mana/damage, or unmodeled bespoke Un-mechanics).

## Breakdown by Set

- HHO: 21
- J17: 1
- PCEL: 2
- PF25: 1
- PF26: 2
- PMIC: 1
- PTG: 1
- SLD: 1
- UGL: 53
- ULST: 25
- UND: 30
- UNF: 97
- UNH: 113
- UST: 56

## Excluded Cards

| Card | Set | Category | Reason |
| --- | --- | --- | --- |
| _____ | UNH | remediation-402-triage | Requires renaming a card to an arbitrary card name from any zone at any time. |
| 1996 World Champion | PCEL | remediation-402-triage | Non-legal 1-of-1 Celebration trophy card requiring an activated ability to be activated from inside an unsearched hidden library plus a static CDA targeting an opponent. |
| "Brims" Barone, Midway Mobster | UNF | art-inspection-and-apparel | Checks card art for hats and whether the player is physically wearing a hat. |
| "Rumors of My Death . . ." | UST | remediation-402-triage | Requires card watermark metadata (League of Dastardly Doom), which is not stored in data/cards.sqlite or modeled by the engine. |
| A Real Handful | UNF | physical-touching | Counts physical hands touching the card on the table. |
| Abstract Iguanart | UND | art-inspection | Tracks the first letter of each cast spell's real-world artist credit. |
| Acornelia, Fashionable Filcher | ULST | remediation-402-triage | Requires artwork-content metadata ('with a squirrel in its art'), absent from data/cards.sqlite. |
| Aesthetic Consultation | UNH | art-inspection | Depends on card artist metadata not present in the catalog or rules engine. |
| Alexander Clamilton | ULST | remediation-402-triage | Requires printed card layout line count ('number of lines of rules text of the revealed card'), not modeled in engine. |
| All-You-Can-Eat Buffet | PF25 | remediation-402-triage | Requires treating the top card of your library simultaneously as a Food token that can be tapped and sacrificed as a token/artifact, which is not modeled by the engine. |
| Amped Up | UNF | real-world-environment | Counts physical electrical sockets in a wall or floor visible from your seat. |
| Ambiguity | UNH | remediation-402-triage | Requires semantic meta-inspection of arbitrary uncast spells ('plays a spell that counters a spell' or 'plays a spell that comes into play with counters') before resolution. |
| Animate Graveyard | UNF | remediation-402-triage | Bespoke Un-mechanic: enchanting and animating a graveyard zone with the text boxes of all creature cards in it. |
| Animate Library | ULST | remediation-402-triage | Bespoke Un-mechanic: enchanting and animating a library zone as an artifact creature. |
| Animate Object | UNF | physical-object | Requires choosing a physical inanimate object from outside the game and placing stickers on it. |
| Art Appreciation | UNF | outside-person | Requires asking a person outside the game to rate a permanent's art from 1 to 5. |
| Artful Looter | UNH | art-inspection | Depends on card artist metadata not present in the catalog or rules engine. |
| Ashnod's Coupon | UGL | physical-action | Requires target player to physically get you a real-world drink. |
| Ass Whuppin' | UNH | other-physical-game | Targets a permanent in another physical game visible from your seat. |
| Assembled Ensemble | UNF | art-inspection | Triggers whenever you cast a spell with an artifact creature in its art. |
| Assquatch | UNH | remediation-402-triage | Requires fractional power/toughness (3.5/3.5) and fractional static bonus (+1½/+1½). |
| Astroquarium | UNF | art-inspection | Checks whether physical art stickers completely cover the cracks in the card's artwork. |
| Atinlay Igpay | UNH | speech-trigger | Requires speaking exclusively in Pig Latin in real life; sacrifices when you speak a non-Pig-Latin word. |
| Autograph Book | UNF | physical-card-attribute | Enters with a page counter for each real-world person who has physically signed the card. |
| Avatar of Me | UNH | real-world-attribute | Depends on the player's real-world age, height in feet, American shoe size, and eye color. |
| B.F.M. (Big Furry Monster) | UGL | physical-double-card | Two-card physical double-wide card with split type line, stats, mana cost, and Oracle text across two separate physical cards sharing one name. |
| B-I-N-G-O | UND | art-inspection | Depends on the scrambled 3x3 bingo number grid printed only inside the card's artwork illustration, absent from Oracle text and data/cards.sqlite. |
| Bad Ass | UNH | remediation-402-triage | Requires fractional power/toughness (3.5/1). |
| Bag Check | UNF | outside-person | Requires asking a person outside the game if a spell looks dangerous. |
| Bar Entry | UNF | art-inspection-physical | Requires physically aligning card tops and checking head height in the art. |
| Better Than One | UST | outside-person | Requires a real-world person outside the game to join as your teammate. |
| Blacker Lotus | UGL | physical-destruction | Requires physically tearing the card into pieces and removing the pieces from the game. |
| Blue Ribbon | UNF | outside-person | Requires asking a real-world person outside the game which creature you control is most deserving of a blue ribbon. |
| Blufferfish | UNF | real-world-social | Requires an opponent to tell a real-world personal statement about themselves. |
| Blurry Beeble | UST | apparel | Depends on whether the defending player is physically wearing glasses. |
| Bog Humbugs | HHO | physical-action | Requires physically humming notes of a festive song. |
| Boomstacker | UND | dexterity | Requires physically stacking dice vertically on top of the card and sacrificing it when the physical stack falls. |
| Booster Tutor | UND | unopened-booster | Requires opening a physical sealed Magic booster pack. |
| Border Guardian | UST | remediation-402-triage | Requires card border_color metadata (silver/black/white borders), which is not stored in data/cards.sqlite or modeled by the engine. |
| Bosom Buddy | UNH | remediation-402-triage | Requires fractional half-life gain (½) and counting words in a cast spell's name. |
| Bronze Calendar | UGL | speech | Requires speaking in a voice other than your normal voice and sacrifices when you speak in your normal voice. |
| Brushstroke Paintermage | UNH | art-inspection | Manipulates card artist metadata not present in the catalog or rules engine. |
| Bureaucracy | UGL | physical-action | Requires performing a growing queue of real-world physical and verbal actions while seated. |
| Bursting Beebles | UNH | art-inspection | Depends on card artist metadata not present in the catalog or rules engine. |
| Cardboard Carapace | UGL | outside-game-collection | Scales with unlimited physical copies of Cardboard Carapace brought with you outside the game. |
| Cardpecker | UNH | gotcha-speech-gesture | Gotcha! trigger requires observing an opponent physically touching the table with their hand. |
| Carnival Barker | UNF | outside-person | Requires lauding a creature to people outside the game and counting applause. |
| Carnivorous Death-Parrot | UND | speech | Requires verbally reciting the card's flavor text each upkeep. |
| Censorship | UGL | speech | Requires monitoring real-world spoken speech for a chosen forbidden word. |
| Chaos Confetti | UGL | dexterity | Requires physically tearing the card into pieces and throwing them from five feet to see which permanents they touch. |
| Chaos Wrap | HHO | physical-action | Requires physically wrapping a card inside multiple card sleeves and removing sleeves as a replacement effect. |
| Charm School | UGL | dexterity | Requires balancing the physical card on your head. |
| Cheap Ass | UNH | remediation-402-triage | Requires fractional power/toughness (1/3.5) and fractional mana cost reduction ({½}). |
| Cheatyface | UNH | physical-dexterity | Requires physically sneaking a card onto the table without the opponent noticing. |
| Cheer | HHO | remediation-402-triage | Requires a real-world social/physical action cost (Evoke—Celebrate an opponent), which cannot be modeled or verified by the engine. |
| Chivalrous Chevalier | UST | remediation-402-triage | Requires a real-world social action ('unless you compliment an opponent'), which cannot be modeled or verified by the engine. |
| Circle of Protection: Art | UNH | art-inspection | Depends on card artist metadata not present in the catalog or rules engine. |
| City of Ass | UNH | remediation-402-triage | Produces fractional one and one-half mana. |
| Claire D'Loon, Joy Sculptor | UNF | remediation-402-triage | Bespoke Un-mechanic: tokens persisting as cards in non-battlefield zones for the rest of the game. |
| Clam Session | UGL | speech | Requires singing at least six words of a non-repeating real-world song each upkeep. |
| Clay Pigeon | UGL | dexterity | Requires physically throwing the card two feet in the air and catching it with one hand. |
| Clocknapper | UST | remediation-402-triage | Stealing an individual phase from target player during their next turn so it occurs as though it is your turn is a bespoke Un-mechanic not modeled by the turn-structure engine. |
| Collector Protector | UNH | real-world-property | Requires permanently giving an opponent a real-world card you own from outside the game. |
| Common Courtesy | UND | speech | Requires players to verbally ask permission while casting spells. |
| Cover the Spot | UNF | dexterity | Requires physically dropping three cards from one foot to cover the Attraction. |
| Cramped Bunker | ULST | dexterity | Requires physically moving cards on the table to touch this enchantment and no others. |
| Creature Guy | UNH | gotcha-speech-gesture | Gotcha! trigger requires observing an opponent saying "creature" or "guy". |
| Curse of the Fire Penguin // Curse of the Fire Penguin Creature | UNH | remediation-402-triage | Bespoke 'consumes and confuses' Aura overlay mechanic replacing enchanted creature's text box with the upside-down half and returning the Aura on death. |
| D00-DL, Caricaturist | UNF | physical-drawing-art | Requires physically drawing a creature token in 15 seconds and inspecting the drawn art. |
| Dart Throw | UNF | dexterity | Requires physically throwing a card from three feet onto the playing area. |
| Deadhead | UGL | physical-action | Activation condition depends on whether an opponent is physically touching their hand of cards. |
| Deal Damage | UNH | gotcha-speech-gesture | Gotcha! trigger requires observing an opponent saying "deal" or "damage". |
| Decorated Knight // Present Arms | HHO | remediation-402-triage | Requires exchanging your library with a separate external deck outside the game and drawing from your original deck outside the game, which is not modeled by the engine. |
| Defective Detective | UST | outside-person | Requires a real-world person outside the game to look at an opponent's hand and choose a card. |
| Devil K. Nevil | UNF | dexterity | Requires physically jumping/flicking the card over other creature cards. |
| Discord, Lord of Disharmony | SLD | remediation-402-triage | Requires choosing a random nonland Magic card name from all of Magic and casting a conjured copy of that spell from outside the game, recursively copying the trigger when cast. |
| Do-It-Yourself Seraph | ULST | remediation-402-triage | Bespoke Un-mechanic: gaining the full text boxes of all artifact cards exiled with this creature. |
| Don't Try This at Home | UNF | art-inspection | Checks whether cards have "hot things" like fire or explosions in their art. |
| Double Cross | UGL | remediation-402-triage | Requires a cross-game delayed trigger firing at the first upkeep of the next game with the chosen player. |
| Double Deal | UGL | remediation-402-triage | Requires a cross-game delayed trigger firing at the first upkeep of the next game with the chosen player. |
| Double Dip | UGL | remediation-402-triage | Requires a cross-game delayed trigger firing at the first upkeep of the next game with the chosen player. |
| Double Play | UGL | remediation-402-triage | Requires a cross-game delayed trigger firing at the first upkeep of the next game with the chosen player. |
| Double Take | UGL | remediation-402-triage | Requires a cross-game delayed trigger firing at the first upkeep of the next game with the chosen player. |
| Drawn Together | UNH | art-inspection | Depends on card artist metadata not present in the catalog or rules engine. |
| Druid of the Sacred Beaker | UST | remediation-402-triage | Requires card watermark metadata (Crossbreed Labs), which is not stored in data/cards.sqlite or modeled by the engine. |
| Dumb Ass | UNH | remediation-402-triage | Requires fractional power/toughness (3.5/2). |
| Eggnogger's 'Stache | HHO | physical-food | Requires physically refilling a mug with a festive drink and checking whether you have a real-world drink 'stache. |
| Elvish House Party | UNH | real-world-attribute | Power and toughness depend on real-world wall-clock time (current hour in the 12-hour system). |
| Emcee | UND | speech | Requires physically standing up and announcing each entering creature in a deep, booming voice. |
| Entirely Normal Armchair | UND | physical-stealth | Requires physically hiding the card on the tabletop so opponents don't visually spot it. |
| Erase (Not the Urza's Legacy One) | UNH | art-inspection | Alternative cost depends on card artist metadata not present in the catalog or rules engine. |
| Evil Presents | HHO | remediation-402-triage | Requires a creature to attack its own controller, which violates core MTG combat rules and is not modeled by the combat engine. |
| Exit Through the Grift Shop | UNF | outside-game-players | Involves yelling to players in other physical Un-games who can hear you. |
| Extremely Slow Zombie | UST | remediation-402-triage | Requires the Un-mechanic Last strike (a third combat damage step after regular combat damage), which is not modeled by the combat engine. |
| Eye to Eye | UNH | physical-action | Requires a real-world staring contest with the opponent. |
| Face to Face | UNH | other-physical-game | Requires playing a best two-out-of-three physical Rock, Paper, Scissors match. |
| Far Out | UNF | remediation-402-triage | Global static override allowing one or more modes to be chosen on all modal spells and abilities you control is not modeled in engine. |
| Farewell to Arms | UNH | physical-action | Requires an opponent to physically keep one hand behind their back. |
| Fascist Art Director | UNH | art-inspection | Grants protection from an artist, metadata not present in the catalog or rules engine. |
| Fat Ass | UNH | physical-action | Requires physically eating food in real life during the game. |
| Feldon's Candy Cane | HHO | physical-food | Requires physically eating candy/food to sacrifice Food tokens. |
| First Come, First Served | UNH | art-inspection | Depends on physical collector number metadata not present in the catalog or rules engine. |
| Five-Finger Discount | UST | remediation-402-triage | Requires putting an opponent's permanent into your hand (violating CR 400.3 zone ownership) and tracking any-color mana spending for the next time you cast that card. |
| Flaccify | UNH | remediation-402-triage | Requires fractional mana payment ({3}{½}). |
| Flavor Judge | ULST | outside-person | Requires asking a person outside the game whether the story of an effect makes sense. |
| Focused Funambulist | UNF | outside-person | Requires asking a person outside the game whether an art sticker placement looks balanced. |
| Form of the Approach of the Second Sun | UNF | dexterity | Requires physically balancing library cards on top of your head. |
| Fraction Jackson | UNH | remediation-402-triage | Requires fractional power/toughness (1/1.5) and targeting cards with a '½' printed on them. |
| Framed! | UNH | art-inspection | Depends on card artist metadata not present in the catalog or rules engine. |
| Frankie Peanuts | UND | speech | Requires asking an arbitrary real-world yes-or-no question and binding the opponent to abide by their verbal answer. |
| Frazzled Editor | UNH | art-inspection | Protection from wordy depends on physical printed rules-text line count. |
| Get a Life | UGL | remediation-402-triage | Requires multiplayer team/teammate life-total exchange rules not modeled in the engine. |
| Get Your Head in the Game | UNF | dexterity | Requires physically holding/balancing the card against your head. |
| Ghazbán Ogress | UGL | real-world-meta | Depends on how many real-world Magic games each player has won earlier that day outside the current game. |
| Gifts Given | HHO | remediation-402-triage | Requires putting cards searched from target opponent's library into your hand (violating CR 400.3; digResolve places cards into the library owner's hand). |
| Gimme Five | UST | physical-action | Requires physically high-fiving real-world people within thirty seconds. |
| Gleemax | UNH | remediation-402-triage | Global static override ('You choose all targets for all spells and abilities') is not modeled in engine. |
| Gluetius Maximus | UNH | physical-action | Requires keeping a chosen finger physically touching the card. |
| Goblin Cruciverbalist | UNF | remediation-402-triage | Anagram word-spelling from permanent name initials and game-wide spelled-word tracking are not modeled in engine. |
| Goblin Bookie | UGL | remediation-402-triage | Bespoke Un-mechanic: interrupting any arbitrary spell or ability mid-resolution after seeing a die roll or coin flip result to reflip/reroll it ('Activate only any time it makes sense'). |
| Goblin Girder Gang | UNF | art-inspection | Targets creatures/players without a hat (art inspection and player apparel). |
| Goblin Haberdasher | UND | art-inspection | Checks whether other creatures are wearing hats in their printed card artwork. |
| Goblin Mime | UNH | speech-trigger | Sacrifices when you physically speak in real life. |
| Goblin S.W.A.T. Team | UND | physical-action | Requires saying the card name aloud and an opponent physically swatting the table within five seconds. |
| Goblin Sleigh Ride | HHO | dexterity | Requires physically sliding cards across the table to touch other cards. |
| Gobsmacked | UNF | outside-person | Tracks physical line of sight from your seat to a person outside the game. |
| Grand Marshal Macie | UNF | remediation-402-triage | Bespoke Un-mechanic: choosing an arbitrary 'until end of turn' or 'this turn' effect and suspending its expiration while tapped. |
| Granny's Payback | UNH | real-world-attribute | Depends on the player's real-world age. |
| Graphic Violence | UNH | art-inspection | Depends on card artist metadata not present in the catalog or rules engine. |
| Graveyard Busybody | ULST | remediation-402-triage | Requires flavor_text column absent from data/cards.sqlite, plus 'all graveyards are also your graveyards' static. |
| Greater Morphling | UNH | remediation-402-triage | Requires unmodeled expansion-symbol and artist-change activated abilities plus unsupported legacy keywords (banding, provoke, rampage). |
| Greatest Show in the Multiverse | UNF | art-inspection | Requires exiling five instant/sorcery cards with the same real-world artist from outside the game (artist metadata absent from catalog). |
| Grusilda, Monster Masher | ULST | remediation-402-triage | Bespoke Un-mechanic: combining two creature cards from graveyards into a single merged creature. |
| Guess Your Fate | UNF | outside-person | Requires giving a one-word clue to a person outside the game to guess a card name. |
| Gus | UGL | real-world-meta | Counts historical real-world Magic games lost to an opponent since last winning against them. |
| Haberthrasher | UNF | remediation-402-triage | Art inspection: checks whether creatures have hats in their artwork (absent from catalog). |
| Hammerfest Boomtacular | UST | remediation-402-triage | Requires card watermark metadata (Goblin Explosioneers), which is not stored in data/cards.sqlite or modeled by the engine. |
| Handcuffs | UGL | physical-action | Requires a chosen player's real-world hands to stay physically touching each other. |
| Handy Dandy Clone Machine | UST | physical-action | Requires each Homunculus token to be physically represented by a unique human hand and two fingers at all times. |
| Hangman | UST | remediation-402-triage | Requires secretly validating a free-text 6-to-8-letter English word and an interactive letter-by-letter Hangman word-guessing UI. |
| Hardy of Myra's Marvels | UNF | remediation-402-triage | Requires flavor_text line count absent from data/cards.sqlite. |
| Hat Trick | UNF | art-inspection-and-apparel | Checks card art for hats and whether the player is physically wearing a hat. |
| Hazmat Suit (Used) | UST | physical-touch | Requires detecting when a player's physical skin or fingernail touches the card. |
| Head to Head | UNH | other-physical-game | Requires playing a free-form natural-language Seven Questions guessing game with an opponent. |
| Heroes of Bloomburrow | HHO | remediation-402-triage | Requires the informal silver-bordered 'animal' creature grouping and dynamically choosing any keyword on an animal creature on the battlefield to grant continuously to animals you control. |
| Hoisted Hireling | UND | physical-action | Requires physically holding the card in the air above the battlefield. |
| Hot Fix | UST | dexterity | Requires a ten-second physical dexterity rearrangement of your library without touching cards at the end. |
| Hurloon Wrangler | UGL | apparel | Denimwalk depends on whether the defending player is wearing real-world denim clothing. |
| I'm Rubber, You're Glue | UGL | speech | Requires speaking only in rhyming sentences and reciting a spoken rhyme to activate. |
| Icing Manipulator | UNF | remediation-402-triage | Bespoke Un-mechanic: +1/+1 counters on creatures you control simultaneously being Food artifact tokens on the battlefield. |
| Ignacio of Myra's Marvels | UNF | art-inspection | Checks whether spells have chosen objects (armor, blood, book, etc.) in their art. |
| Impounding Lot-Bot | UNF | remediation-402-triage | Physical/vocal action ('say "INCARCERATE!" in a robot voice') is not modeled in engine. |
| In Residence | PF26 | remediation-402-triage | Requires real-world verbal introductions ('using an introduction you haven't used this game'), which cannot be verified or modeled by the engine. |
| Ineffable Blessing | ULST | remediation-402-triage | Catalog variant requires border_color ('white-bordered or silver-bordered'), absent from data/cards.sqlite. |
| Infernal Spawn of Infernal Spawn of Evil | UNH | remediation-402-triage | Requires activating a special action from your library while searching your library. |
| Infernius Spawnington III, Esq. | ULST | remediation-402-triage | Cost reduction per card revealed this turn is not tracked in engine, and ETB requires a physical/vocal action ('say "I'm here."'). |
| Infinity Elemental | ULST | remediation-402-triage | Infinite power (∞) is not modeled in integer-stats engine. |
| It Came from Planet Glurg | UNF | remediation-402-triage | Bespoke Un-mechanic: entering as a combined copy of X different creatures on the battlefield. |
| It That Gets Left Hanging | UST | outside-person | Requires asking a real-world person outside the game for a physical high-five. |
| Jalum Grifter | UGL | remediation-402-triage | Requires face-down three-card-monte shuffling of permanents on the battlefield with hidden identity. |
| Jermane, Pride of the Circus | UNF | art-inspection | Requires inspecting creature art/anatomy to determine if it has four or more legs. |
| Jester's Sombrero | UGL | remediation-402-triage | Engine's chooseOutsideGame only lets the sideboard owner choose (not the ability controller), and match-level sideboard removal across games is not modeled. |
| Juggletron | UNF | art-inspection | Inspects physical art sticker placement not touching Juggletron, items, or frame. |
| Just Desserts | UST | remediation-402-triage | Requires dealing fractional/irrational damage (π), whereas the engine only supports integer damage. |
| Keeper of the Sacred Word | UNH | speech-trigger | Triggers when an opponent physically speaks a chosen word aloud. |
| Kill! Destroy! | UNH | gotcha-speech-gesture | Gotcha! trigger requires observing an opponent saying "kill" or "destroy". |
| Killer Cosplay | UNF | outside-game-catalog | Requires choosing any creature card name in Magic with an identical mana cost and becoming a full copy of that arbitrary card. |
| Kindslaver | UST | outside-person | Requires a real-world person outside the game to physically take over and control target player during their next turn. |
| Knife and Death | UNF | dexterity | Requires physically throwing ten cards from three feet onto the playing area. |
| Knight of the Hokey Pokey | UND | physical-action | Requires physically performing the Hokey Pokey dance to activate. |
| Knight of the Kitchen Sink | UST | remediation-402-triage | Requires card border_color metadata (protection from black borders), which is not stored in data/cards.sqlite or modeled by the engine. |
| Knight of the Widget | UST | remediation-402-triage | Requires card watermark metadata (Order of the Widget), which is not stored in data/cards.sqlite or modeled by the engine. |
| Ladies' Knight | UNH | real-world-apparel | Depends on whether players are physically wearing items of women's clothing. |
| Land Aid '04 | UNH | speech-trigger | Requires physically singing a song while searching and shuffling your library. |
| Landfill | UGL | dexterity | Requires physically dropping exiled land cards from a height of one foot onto the playing area. |
| Last-Minute Chopping | HHO | remediation-402-triage | Requires an opponent putting a card they own from outside the game into your hand (violating CR 400.3 zone ownership). |
| Laughing Hyena | UNH | gotcha-speech-gesture | Gotcha! trigger requires observing an opponent physically laughing. |
| Letter Bomb | UNH | physical-card-attribute | Requires physically signing the card and deals fractional (19½) damage. |
| Lexivore | UGL | physical-card-layout | Counts the number of printed physical lines of text in each permanent's text box. |
| Little Girl | UNH | remediation-402-triage | Requires fractional half-white mana cost ({HW}) and fractional power/toughness (0.5/0.5). |
| Look at Me, I'm R&D | UND | meta-rules-rewriting | Rewrites every printed numeral across the full text of all permanents, spells, and cards in every zone. |
| Look at Me, I'm the DCI | UGL | remediation-402-triage | Requires match-wide banning persisting across games in a match and removing cards from sideboards and all zones. |
| Loose Lips | UNH | speech-trigger | Requires an opponent to physically speak a chosen sentence aloud. |
| Magic Word | UND | speech | Requires whispering a chosen word aloud to activate. |
| Magical Hacker | UNH | remediation-402-triage | Requires dynamically replacing all '+' and '-' symbols in a target spell or permanent's rules text. |
| Man of Measure | UNH | real-world-attribute | Depends on comparing players' physical heights. |
| Mana Flair | UNH | art-inspection | Depends on card artist metadata not present in the catalog or rules engine. |
| Mary O'Kill | UST | remediation-402-triage | Requires switching a card in hand with a creature on the battlefield while transferring tapped, attacking, blocking, enchanted, equipped, targeted state, and all counters directly onto the switched creature. |
| Masterful Ninja | ULST | remediation-402-triage | Bespoke Un-mechanic: card existing simultaneously on the battlefield and in your hand. |
| Meet and Greet "Sisay" | UNF | remediation-402-triage | Requires flavor_text line count absent from data/cards.sqlite and expansion-symbol comparison. |
| Mesa Chicken | UGL | physical-action | Requires physically standing up, flapping your arms, and clucking like a chicken. |
| Mishra's Toy Workshop | HHO | remediation-402-triage | Requires restricting mana to 'spells and abilities that put tokens onto the battlefield' (unmodeled mana restriction) plus physical toys. |
| Miss Demeanor | UGL | speech | Requires verbally complimenting each opponent on their gameplay each upkeep. |
| Mistakes Were Made | UNF | real-world-environment | Counts physical fire extinguishers visible from your seat. |
| Mobile Clone | UNF | physical-device | Requires taking a photo with a physical mobile device and placing the device on the battlefield. |
| Modular Monstrosity | UST | remediation-402-triage | Requires a real-time 5-second timer, cross-game daily keyword memory ('today'), and validating against every keyword ever printed on a creature card. |
| Moniker Mage | UNH | speech-trigger | Requires speaking your or an opponent's real-world middle name. |
| Mons's Goblin Waiters | UNH | remediation-402-triage | Produces fractional half-red mana ({HR}). |
| More or Less | UST | remediation-402-triage | Requires arbitrary text-changing by adding or subtracting 1 from any number or number word on target spell or permanent until end of turn, which is not modeled by the engine. |
| Mother of Goons | UNH | speech-trigger | Requires verbally insulting each dying opponent creature. |
| Mouth to Mouth | UNH | physical-action | Requires a real-world breath-holding contest with an opponent. |
| Mox Lotus | UNH | remediation-402-triage | Infinite mana ({∞}) is not modeled in engine. |
| My First Tome | UNH | speech | Requires verbally reciting the flavor text (metadata absent from catalog) of a card in hand for an opponent to guess. |
| Name Dropping | UNH | gotcha-speech-gesture | Gotcha! trigger requires observing an opponent saying a word from a graveyard card name. |
| Naughty // Nice | HHO | remediation-402-triage | Both halves require putting a searched card from one player's library into another player's hand (violating CR 400.3 zone ownership). |
| Nearby Planet | UNF | remediation-402-triage | Bespoke Un-keyword 'Rangeling' (all-zones characteristic-defining ability granting every basic and nonbasic land type in library/hand/graveyard/battlefield) is not modeled in engine. |
| Necro-Impotence | UNH | remediation-402-triage | Requires fractional half-life payment (Pay ½ life). |
| Now You See Me . . . | UNF | real-world-environment | Counts physical mirrors on walls visible from your seat. |
| Number Crunch | UNH | gotcha-speech-gesture | Gotcha! trigger requires observing an opponent saying a number. |
| Octo Opus | UNF | remediation-402-triage | Physical folding of a token in half with fractional P/T halving (1/2, 1/4, etc.) is not modeled in engine. |
| Ol' Buzzbark | UST | dexterity | Requires physically dropping dice from height X inches onto the battlefield to see which cards they touch. |
| Old Fogey | ULST | remediation-402-triage | Unhinged joke type line 'Summon — Dinosaur' is not a Creature in engine, and catalog keywords do not represent 'snow-covered plainswalk' or 'bands with other Dinosaurs'. |
| Old-Fashioned Vampire | UST | real-world-environment | Depends on whether it is physically dark outdoors in the real world. |
| Omniclown Colossus // Pie-roclasm | UNF | remediation-402-triage | Irrational π damage on Pie-roclasm is not modeled in integer-damage engine. |
| Opening Ceremony | UNF | unopened-booster | Requires opening a sealed physical Magic booster pack. |
| Orcish Paratroopers | UNH | dexterity | Requires physically flipping the card from a height of at least one foot. |
| Our Market Research Shows That Players Like Really Long Card Names So We Made this Card to Have the Absolute Longest Card Name Ever Elemental | UNH | art-inspection | Art rampage requires visually counting the number of creatures depicted in the blocking creature's artwork. |
| Over My Dead Bodies | ULST | remediation-402-triage | Bespoke Un-mechanic: creature cards in graveyards attacking, blocking, and dealing undeathtouch damage. |
| Ow | UGL | speech | Requires players to verbally say "Ow" whenever dealt damage by a creature. |
| Park Map | UNF | remediation-402-triage | Requires artwork comparison ('doesn't have the same art as a permanent you control'), absent from data/cards.sqlite. |
| Park Re-Entry | UNF | art-inspection | Checks whether creature cards in your graveyard have a hat in their art. |
| Party Crasher | UST | remediation-402-triage | Requires attacking with a creature during an opponent's combat phase, which violates core MTG combat rules and is not modeled by the combat engine. |
| Persecute Artist | UNH | art-inspection | Depends on card artist metadata not present in the catalog or rules engine. |
| Phoebe, Head of S.N.E.A.K. | ULST | remediation-402-triage | Requires flavor_text and watermark columns absent from data/cards.sqlite, plus permanent text-box theft. |
| Phone a Friend | UNF | phone-outside-person | Requires making a real-world phone call to someone outside the game. |
| Photo Op | UNF | social-media | Requires posting a real-world photo of yourself to social media with #GuessThatMagicCard. |
| Phyrexian Librarian | UNH | dexterity | Requires physically balancing exiled cards on your body. |
| Pie-Eating Contest | UNF | remediation-402-triage | Physical action ('take a bite of food' as part of gobble X) is not modeled in engine. |
| Pietra, Crafter of Clowns | UNF | outside-person | Requires telling a joke to someone outside the game and checking if they laugh. |
| Pippa, Duchess of Dice | ULST | remediation-402-triage | Bespoke Un-mechanic: physical die becoming a creature token whose result can be rerolled at any time, plus rerolling any in-flight die. |
| Plate Spinning | UNF | dexterity | Requires physically balancing a card on one of your fingertips. |
| Plot Armor | UNF | remediation-402-triage | Requires flavor_text column absent from data/cards.sqlite. |
| Pointy Finger of Doom | UNH | dexterity | Requires physically spinning the card in the middle of the table and destroying the closest permanent the finger points to. |
| Prismatic Wardrobe | UGL | apparel | Depends on the colors of real-world clothing worn by a permanent's controller. |
| Psychic Network | UGL | physical-action | Requires holding the top card of each player's library against their forehead so opponents see it. |
| Punctuate | UNH | remediation-402-triage | Requires counting punctuation marks in target creature's text box and dealing fractional half-damage. |
| Pygmy Giant | UNH | remediation-402-triage | Requires extracting an arbitrary number from the sacrificed creature's text box. |
| Question Elemental? | UNH | speech-trigger | Triggers whenever you physically speak a sentence that is not a question. |
| Questionable Cuisine | UNF | real-world-environment | Counts physical trash cans visible from your seat. |
| R&D's Secret Lair | UNH | remediation-402-triage | Requires playing cards as printed and ignoring all Oracle errata. |
| Rat in the Hat | UNF | art-inspection | Checks whether a creature card in your graveyard has a hat in its art. |
| Red-Hot Hottie | UNH | speech-trigger | Requires screaming "Aaah!" at the top of your lungs each end step. |
| Remodel | UNH | art-inspection | Alternative cost depends on card artist metadata not present in the catalog or rules engine. |
| Richard Garfield, Ph.D. | UNH | remediation-402-triage | Requires Mental Magic: playing any card as any other card in Magic with the same mana cost. |
| Rings a Bell | UND | speech | Requires speaking a chosen word aloud and opponents ringing or imitating a bell within five seconds. |
| Rock Star | UNF | outside-person | Requires asking a person outside the game which card is most like a rock band. |
| Rocket-Powered Turbo Slug | UNH | remediation-402-triage | Requires Super haste: putting from hand onto the battlefield tapped and attacking during declare attackers with a next-turn mana payment pact. |
| Rod of Spanking | UNH | speech | Untaps unless target player verbally says "Thank you, sir. May I have another?" |
| Rules Lawyer | J17 | remediation-402-triage | Requires disabling all CR 704 state-based actions for you and other permanents you control (0 toughness, 0 loyalty, legend rule, counter annihilation, illegal attachments), which is not modeled by the engine. |
| S.N.E.A.K. Dispatcher | UST | remediation-402-triage | Requires card watermark metadata (Agents of S.N.E.A.K.) and putting an opponent's card into your hand. |
| S.N.O.T. | UNH | remediation-402-triage | Requires sticking multiple S.N.O.T. cards together into a single creature whose P/T is the square of the count. |
| Sacrifice Play | UST | outside-person | Requires a real-world person outside the game to choose an attacking or blocking creature. |
| Sauté | UNH | remediation-402-triage | Requires fractional damage (3½ damage). |
| Save Life | UNH | gotcha-speech-gesture | Gotcha! trigger requires observing an opponent saying "save" or "life". |
| Scavenger Hunt | UNF | art-inspection | Requires searching your library in 10 seconds for a card with a chosen item in its art. |
| Seasonal Sequels | HHO | remediation-402-triage | Requires real-world creative pitching of holiday-themed sequel titles and renaming each spell copy to the pitched title. |
| Secret Base | UST | remediation-402-triage | Requires card watermark metadata and restricting mana to spells sharing a watermark with this land. |
| Selfie Preservation | UST | art-inspection | Requires inspecting a basic land card's artwork for a tree. |
| Sex Appeal | UGL | real-world-people | Counts the genders of real-world people present in the room. |
| Shellephant | UST | remediation-402-triage | Requires activating an ability from any zone (hand, graveyard, library, exile, stack) to change its ?/? base power and toughness. |
| Shoe Tree | UNH | real-world-apparel | Requires physically placing your shoes on the card as shoe counters. |
| Side Quest | UST | another-game | Requires targeting a player in another physical Un-game visible from your seat. |
| Side to Side | UNH | physical-action | Requires physically arm-wrestling an opponent. |
| Skull Saucer | UST | physical-action | Requires physically resting your head on the table and keeping it touching the table. |
| Slaying Mantis | UND | dexterity | Requires physically throwing the card from three feet away and checking which cards it touched. |
| Sly Spy | UST | art-inspection | Requires inspecting whether a creature is facing right in its artwork. |
| Smart Ass | UNH | remediation-402-triage | Requires fractional power/toughness (2.5/1). |
| Snow Mercy | HHO | remediation-402-triage | Requires the bespoke multi-step {T}, {Q}, {T}, {Q}, {T} tap/untap/tap/untap/tap activation cost (shaking the snow globe), which is not modeled by the engine. |
| Snickering Squirrel | UST | remediation-402-triage | Bespoke Un-mechanic: tapping mid-resolution to modify any player's arbitrary in-flight die roll result after seeing the roll. |
| Socketed Sprocketer | UST | remediation-402-triage | Requires installing physical die results onto the creature and uninstalling a stored result to substitute for a future die roll, which is not modeled by the engine. |
| Sole Performer | UNF | remediation-402-triage | Bespoke Un-mechanic: floating {T} tap-symbol pool resource. |
| Some Disassembly Required | HHO | remediation-402-triage | Requires dynamically distributing each individual keyword ability of the sacrificed creature among any number of other target creatures plus checking the real-world calendar month ('If it's December'). |
| Sorry | UGL | speech | Gotcha-style spoken-word mechanic tracking whether players say "sorry" aloud. |
| Souvenir T-Shirt | UNF | real-world-apparel | Rolls additional six-sided dice based on how many real-world Magic-branded clothing items you are wearing. |
| Spatula of the Ages | UGL | remediation-402-triage | Requires border_color / security_stamp ('silver-bordered or acorn') absent from data/cards.sqlite. |
| Spell Counter | UNH | gotcha-speech-gesture | Gotcha! trigger requires observing an opponent saying "spell" or "counter". |
| Spelling Bee | UNF | real-world-speech | Requires verbally spelling a word read aloud from the top card of your library. |
| Spike, Tournament Grinder | UST | remediation-402-triage | Requires checking whether a card has ever been banned or restricted in a Constructed format, which is not stored in data/cards.sqlite or modeled by the engine. |
| Spirit of the Season | UND | remediation-402-triage | Depends on the real-world calendar season; letting the controller choose a mode is an approximation. |
| Split Screen | UST | remediation-402-triage | Bespoke Un-mechanic: splitting a player's library into four simultaneous libraries. |
| Spy Eye | UST | remediation-402-triage | Requires drawing a card from an opponent's library into your hand (violating CR 400.3 zone ownership). |
| Squirrel Dealer | UST | outside-person | Requires asking a real-world person outside the game whether they like Squirrels. |
| Squirrel Farm | UGL | art-inspection | Requires physically covering a card's artist credit and having an opponent guess the illustrator. |
| Squirrel Stack | UNF | dexterity | Requires physically stacking dice on top of one another in 5 seconds. |
| Stamp of Approval | UST | physical-card-attribute | Depends on printed card watermark metadata not present in the catalog or rules engine. |
| Standard Procedure | UNF | remediation-402-triage | Bespoke Un-mechanic: transforming a card in hand into any Standard-legal instant or sorcery card with mana value 3 or less. |
| Standing Army | UNH | physical-action | Requires the player to be physically standing up. |
| Staying Power | UNH | remediation-402-triage | Requires rewriting all 'until end of turn' and 'this turn' durations across the engine so they never expire. |
| Stet, Draconic Proofreader | UND | remediation-402-triage | Requires matching the first letter of permanent/player names against an exiled card and dynamically deleting the first letter of names. |
| Stocking Tiger | HHO | unopened-booster | Requires a sealed physical Magic booster pack. |
| Stone-Cold Basilisk | UNH | physical-action | Triggers whenever an opponent physically reads the card. |
| Stop That | UNH | gotcha-speech-gesture | Gotcha! trigger requires observing an opponent audibly flicking the cards in their hand. |
| Subcontract | UST | outside-person | Requires a real-world person outside the game to look at an opponent's hand and choose a nonland card. |
| Summon the Pack | ULST | unopened-booster | Requires opening a sealed physical Magic booster pack. |
| Super Secret Tech | UNH | physical-card-attribute | Depends on whether physical cards are foil/premium printings. |
| Super-Duper Lost | UNF | real-world-environment | Counts physical doors visible from your seat. |
| Supersize | UNH | remediation-402-triage | Requires fractional power/toughness bonus (+3½/+3½). |
| Surprise Party | UNF | physical-stealth | Requires physically hiding printed tokens on the table before casting. |
| Symbol Status | UNH | remediation-402-triage | Requires counting distinct expansion symbols among permanents you control. |
| Syr Cadian, Knight Owl | ULST | remediation-402-triage | Real-world local-time sunrise-to-sunset / sunset-to-sunrise activation restrictions are not modeled in engine. |
| T.A.P.P.E.R. | UNF | art-inspection | Requires tapping a creature you control that has a hat in its art. |
| Tchotchke Elemental | UNF | remediation-402-triage | Physical-object constraint ('Use a unique item that completely fits on this creature for each knickknack counter') is not modeled in engine. |
| The Big Top | UNF | real-world-apparel | Adds mana of any color that appears on the physical top/shirt you are wearing. |
| The Grand Calcutron | ULST | remediation-402-triage | Bespoke Un-mechanic: turning each player's hand into an ordered revealed program where only the first card can be played. |
| The Superlatorium | UNF | outside-person | Requires asking a person outside the game to pick the fastest/scariest/weakest creature. |
| The Ultimate Nightmare of Wizards of the Coast® Customer Service | UGL | remediation-402-triage | Requires three independent variable mana costs ({X}{Y}{Z}) in a single spell. |
| Thopter Pie Network | HHO | physical-food | Requires physically eating food and using food to represent tokens. |
| Three-Headed Goblin | ULST | remediation-402-triage | Bespoke Un-keyword 'triple strike' (last-strike combat damage step) is not modeled in engine. |
| Ticking Mime Bomb | UNF | outside-person | Requires pantomiming to a person outside the game to pick a creature. |
| Time Machine | UNH | other-physical-game | Returns exiled cards on turn X of a future separate game played with one of your opponents. |
| Topdeck the Halls | HHO | physical-card-attribute | Depends on whether physical cards are foil/premium, promo, or have alternate frames or art. |
| Topsy Turvy | UND | meta-rules-rewriting | Reverses the fundamental phase sequence of every Magic turn (ending -> second main -> combat -> first main -> beginning). |
| Touch and Go | UNH | gotcha-speech-gesture | Gotcha! trigger requires observing an opponent physically touching their face. |
| Toy Boat | UNH | speech-trigger | Cumulative upkeep requires rapidly reciting the tongue-twister "Toy Boat" without fumbling. |
| Trapeze Artist | UNF | dexterity | Requires physically flipping the card from a height of at least one foot. |
| Trigger Happy | UNF | remediation-402-triage | Bespoke Un-mechanic: choosing an arbitrary triggered ability of target permanent and forcing it to trigger under your control. |
| Trivia Contest | UNF | real-world-trivia | Requires a timed 10-second verbal trivia challenge. |
| Truss, Chief Engineer | UNF | remediation-402-triage | Bespoke Un-mechanic: dynamically adding or subtracting X from any arbitrary number or number word on target spell or permanent. |
| Underdome | UND | remediation-402-triage | Requires an Un-cost / silver-border mana spending restriction not modeled in the engine. |
| Urza, Academy Headmaster | UST | remediation-402-triage | Requires consulting an external website (AskUrza.com) with 20 random planeswalker abilities per loyalty tier. |
| Urza's Contact Lenses | UGL | physical-action | Requires physically clapping your hands twice as an activation cost. |
| Urza's Fun House | UNF | external-website | Requires visiting AskUrza.com and uses infinite ({∞}) mana. |
| Vile Bile | UNH | physical-touch | Triggers whenever a player's skin or fingernail physically touches the card. |
| Volrath's Motion Sensor | UGL | dexterity | Requires balancing the physical card on the back of a player's hand until it falls off. |
| Wall of Fortune | UND | remediation-402-triage | Bespoke Un-mechanic: tapping an untapped Wall mid-resolution to force any player to reroll an arbitrary in-flight die roll after seeing the result. |
| Vorthos, Steward of Myth | UNF | remediation-402-triage | Requires flavor_text and artwork-content metadata absent from data/cards.sqlite, plus named-character matching. |
| Watermarket | UST | remediation-402-triage | Requires card watermark metadata and restricting mana to spells with watermarks. |
| Wet Willie of the Damned | UNH | remediation-402-triage | Requires fractional damage (2½ damage) and fractional life gain (2½ life). |
| Who // What // When // Where // Why | UNH | remediation-402-triage | 5-face split card (engine split-card architecture supports 2 faces) |
| Working Stiff | UNH | physical-action | Requires keeping your arms physically straightened without bending an elbow. |
| World-Bottling Kit | UNH | physical-card-attribute | Exiles all permanents sharing a chosen physical expansion symbol. |
| X | ULST | remediation-402-triage | Bespoke Un-mechanic: putting X into an opponent's hand while its owner activates its abilities and casts cards from that opponent's hand. |
| Yet Another Aether Vortex | ULST | remediation-402-triage | Bespoke Un-mechanic: top noninstant/nonsorcery card of a library existing simultaneously on the battlefield and in the library. |
| Yule Ooze | HHO | physical-food | Requires physically eating food as an activation cost. |
| Zombie Fanboy | UNH | art-inspection | Depends on card artist metadata not present in the catalog or rules engine. |
