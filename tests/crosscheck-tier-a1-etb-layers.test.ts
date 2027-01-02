import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  getBattlefieldTriggeredAbilities,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  getLandManaAbilityOptions,
  getLandManaOptions,
} from '../server/rules-characteristics.mjs'
import {
  activateLandAbility,
  castSpell,
  playBasicLand,
  resolvePendingKeywordChoice,
  tapBasicLandForMana,
} from '../server/rules-engine.mjs'
import { passPriority } from '../server/combat-rules.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { getSupportedLandRulesMetadata } from '../server/view/land-ability-view.mjs'
import { castOfferTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { addSeat } from './support/table-helpers'

const NAMES = [
  'Alpine Moon',
  'Arcbound Ravager',
  'Arcbound Worker',
  'Arsenal Thresher',
  'Azorius Guildgate',
  'Bioessence Hydra',
  'Blackcleave Cliffs',
  'Blightbeetle',
  'Blind Obedience',
  'Blood Moon',
  'Blood Sun',
  'Boon of Safety',
  'Breeding Pool',
  'Cackling Counterpart',
  'Caged Sun',
  'Cast Through Time',
  'Cavern of Souls',
  'Chromatic Lantern',
  'Clockwork Beetle',
  'Cloudblazer',
  'Cloudshift',
  'Command Tower',
  'Conversion',
  'Copperline Gorge',
  'Corpsejack Menace',
  'Curse of the Pierced Heart',
  'Dakmor Salvage',
  'Dark Depths',
  'Darksteel Mutation',
  'Diregraf Ghoul',
  'Divine Intervention',
  'Divination',
  'Dress Down',
  'Dune Chanter',
  'Echoing Deeps',
  'Eerie Ultimatum',
  'Ever After',
  'Forest',
  'Gather Specimens',
  'Gemstone Mine',
  'Ghalta, Stampede Tyrant',
  'Giada, Font of Hope',
  'Glorious Anthem',
  'Golgari Guildgate',
  'Grizzly Bears',
  'Growth Spiral',
  'Harbinger of the Seas',
  'Heliod, Sun-Crowned',
  'Hill Giant',
  'Humility',
  'Imprisoned in the Moon',
  'Invasion of Amonkhet // Lazotep Convert',
  'Island',
  'Jace Beleren',
  'Jade Orb of Dragonkind',
  'Kalonian Hydra',
  'Living Death',
  'Lotus Field',
  'Lotus Vale',
  'Lynde, Cheerful Tormentor',
  'Madblind Mountain',
  'Magus of the Moon',
  'March of the Machines',
  'Metallic Mimic',
  'Mindclaw Shaman',
  'Mirrormade',
  'Mountain',
  'Murder',
  'Mycosynth Lattice',
  'Mystic Compass',
  'Mythos of Illuna',
  'Naturalize',
  'Old Gnawbone',
  'Ornithopter',
  'Otterball Antics',
  'Phantasmal Terrain',
  'Phyrexian Metamorph',
  'Plains',
  'Protean Hydra',
  'Purphoros, God of the Forge',
  'Rhythm of the Wild',
  'Rustvale Bridge',
  'See the Truth',
  'Shilgengar, Sire of Famine',
  'Silent Clearing',
  'Sol Ring',
  'Solemnity',
  'Spreading Seas',
  'Steam Vents',
  'Swamp',
  "Teferi's Time Twist",
  'Temple of Epiphany',
  'Temple of the Dragon Queen',
  'Thief of Blood',
  'Triskelion',
  'Unclaimed Territory',
  'Universal Automaton',
  'Urborg, Tomb of Yawgmoth',
  "Urza's Mine",
  "Urza's Saga",
  'Vesuva',
  'Voice of All',
  "Volrath's Shapeshifter",
  'Vorinclex, Monstrous Raider',
  'Walking Ballista',
  'Watery Grave',
  'White Knight',
  'Xenagos, God of Revels',
  'Zabaz, the Glimmerwasp',
  'Zhur-Taa Goblin',
]

describe('External Issue Cross-Check — Tier A Package A1 (CR 614.12, Layer 4/6 ETB Suppression & Simultaneous Entry)', () => {
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    expect(NAMES.filter((name) => !cards.get(name))).toEqual([])
  })

  let nextCastSeq = 1
  const makeGame = (seatCount = 2) => {
    const g = castOfferTable(cards) as any
    while (g.seats.length < seatCount) addSeat(g, cards)
    g.castNew = (name: string, targets: any = {}, choices: any = {}, seatId = 1) => {
      const id = `${name}-c${nextCastSeq++}`
      const card = g.put(seatId, name, id, 'handCards')
      refreshBattlefieldRuleEffects(g.seats, g.state)
      return castSpell(g.seats, g.state, seatId, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, choices)
    }
    return g
  }

  const clearInspections = (g: any) => {
    for (const seat of g.seats) {
      if (seat.pendingInspection) {
        const count = seat.pendingInspectionCount ?? 1
        const done: any = resolveInspection(
          seat,
          Array.from({ length: count }, () => 'top'),
          Array.from({ length: count }, (_, idx) => idx),
        )
        expect(done.ok, done.error).toBe(true)
        delete g.state.pendingInspectionSeatId
      }
    }
  }

  const drain = (g: any, answers: any[] = []) => {
    const q = [...answers]
    clearInspections(g)
    for (let guard = 0; guard < 80 && (g.state.stack.length || g.state.pendingKeywordChoice); guard += 1) {
      clearInspections(g)
      if (!g.state.pendingKeywordChoice) {
        refreshBattlefieldRuleEffects(g.seats, g.state)
        const r = g.resolve()
        expect(r.ok, r.error).toBe(true)
        clearInspections(g)
        continue
      }
      const ch = g.state.pendingKeywordChoice
      const dec = ch.decision ?? {}
      if (dec.type === 'castOffer' && q.length === 0) break
      const opts = dec.options ?? ch.options ?? []
      const next = q.shift()
      const first = opts[0]?.value ?? opts[0]?.id
      let payload: any
      if (next && typeof next === 'object' && !Array.isArray(next)) payload = next
      else if (Array.isArray(next)) payload = { values: next, cardIds: next, value: next[0] }
      else if (dec.type === 'chooseObjects' && next !== undefined) payload = { values: [next], cardIds: [next], value: next }
      else if (next === undefined && dec.type === 'orderObjects') {
        const all = opts.map((o: any) => o.value ?? o.id)
        payload = { values: all, cardIds: all }
      } else {
        const val = next ?? first ?? 'yes'
        payload = { value: val, ...(dec.type === 'chooseNumber' ? { number: Number(val) } : {}) }
      }
      const r = resolvePendingKeywordChoice(g.seats, g.state, ch.chooserSeatId, payload, getBattlefieldTriggeredAbilities)
      expect(r.ok, r.error).toBe(true)
    }
  }

  const passBoth = (g: any) => {
    g.state.prioritySeatId = g.state.activeSeatId
    g.state.passedPrioritySeatIds = []
    for (const seat of g.seats) {
      const p = passPriority(g.seats, g.state, seat.id, getBattlefieldTriggeredAbilities)
      expect(p.ok, p.error).toBe(true)
      Object.assign(g.state, p.turnState ?? {})
    }
  }

  const chars = (g: any, id: string) => {
    const found = findBattlefieldCard(g.seats, id)
    expect(found).toBeTruthy()
    refreshBattlefieldRuleEffects(g.seats, g.state)
    return deriveCardCharacteristics(found!.card, g.state.continuousEffects ?? [], g.seats, g.state)
  }

  it('suppresses nonbasic land ETB tapped/shock/choice/copy/counters under Blood Moon, Harbinger, Magus, Blood Sun & Alpine Moon, and fires Dark Depths CR 603.8 when Moon leaves', () => {
    // Baseline negative control without Blood Moon: Steam Vents requires pay-life choice and enters tapped when declined
    const ctrl = makeGame()
    const svCtrl = ctrl.put(1, 'Steam Vents', 'svCtrl', 'handCards')
    expect(playBasicLand(ctrl.seats, ctrl.state, 1, svCtrl.id, {}).ok).toBe(false)
    expect(playBasicLand(ctrl.seats, ctrl.state, 1, svCtrl.id, { payLifeForUntapped: false }).entersTapped).toBe(true)

    // Under Blood Moon: shocklands, taplands, fastlands, Cavern of Souls, Vesuva, Lotus Field, and Dark Depths lose ETB replacements
    const g = makeGame()
    g.put(2, 'Blood Moon', 'bm')
    refreshBattlefieldRuleEffects(g.seats, g.state)

    const sv = g.put(1, 'Steam Vents', 'sv', 'handCards')
    expect(getSupportedLandRulesMetadata(sv, g.state, 'hand', g.seats).landEntryChoice).toBeUndefined()
    const playSv = playBasicLand(g.seats, g.state, 1, sv.id, {})
    expect(playSv.ok).toBe(true)
    expect(g.find('sv').rotation).toBe(0)
    expect(g.seats[0].lifeTotal).toBe(20)

    for (const [id, name] of [
      ['cav', 'Cavern of Souls'],
      ['ves', 'Vesuva'],
      ['lf', 'Lotus Field'],
      ['cg', 'Copperline Gorge'],
      ['bc', 'Blackcleave Cliffs'],
      ['ds', 'Dakmor Salvage'],
      ['gg', 'Golgari Guildgate'],
      ['te', 'Temple of Epiphany'],
    ] as const) {
      g.state.landPlaysThisTurn = 0
      g.state.landPlayUsedThisTurn = false
      if (id === 'ves' || id === 'cg' || id === 'bc') {
        g.put(1, 'Forest', `f_${id}_1`)
        g.put(1, 'Forest', `f_${id}_2`)
        g.put(1, 'Forest', `f_${id}_3`)
      }
      const card = g.put(1, name, id, 'handCards')
      const res = playBasicLand(g.seats, g.state, 1, card.id, {})
      expect(res.ok, `${name}: ${res.error}`).toBe(true)
      expect(g.find(id).rotation).toBe(0)
    }
    expect(g.find('cav').chosenCreatureType).toBeUndefined()
    expect(g.find('ves').name).toBe('Vesuva')

    // Dark Depths enters with 0 ice counters under Blood Moon, then creates Marit Lage via CR 603.8 when Blood Moon is destroyed
    g.state.landPlaysThisTurn = 0
    g.state.landPlayUsedThisTurn = false
    const dd = g.put(1, 'Dark Depths', 'dd', 'handCards')
    expect(playBasicLand(g.seats, g.state, 1, dd.id, {}).ok).toBe(true)
    expect(getCounterAmount(g.find('dd'), 'ice')).toBe(0)
    expect(g.cast('Naturalize', { targetCardId: 'bm' }).ok).toBe(true)
    drain(g)
    expect(g.find('dd')).toBeUndefined()
    expect(g.seats[0].battlefieldCards.some((c: any) => c.name === 'Marit Lage')).toBe(true)

    // Harbinger of the Seas + Growth Spiral effect-based land entry
    const gHarb = makeGame()
    gHarb.put(2, 'Harbinger of the Seas', 'harb')
    refreshBattlefieldRuleEffects(gHarb.seats, gHarb.state)
    gHarb.put(1, 'Island', 'lib1', 'mainDeck')
    gHarb.put(1, 'Watery Grave', 'wg', 'handCards')
    expect(gHarb.cast('Growth Spiral').ok).toBe(true)
    drain(gHarb, ['wg'])
    expect(gHarb.find('wg').rotation).toBe(0)

    // Blood Sun & Alpine Moon
    const gSun = makeGame()
    gSun.put(2, 'Blood Sun', 'bs')
    refreshBattlefieldRuleEffects(gSun.seats, gSun.state)
    const rb = gSun.put(1, 'Rustvale Bridge', 'rb', 'handCards')
    expect(playBasicLand(gSun.seats, gSun.state, 1, rb.id, {}).entersTapped).toBe(false)
    gSun.state.landPlaysThisTurn = 0
    gSun.state.landPlayUsedThisTurn = false
    const gm = gSun.put(1, 'Gemstone Mine', 'gm', 'handCards')
    expect(playBasicLand(gSun.seats, gSun.state, 1, gm.id, {}).ok).toBe(true)
    expect(getCounterAmount(gSun.find('gm'), 'mining')).toBe(0)
    gSun.state.landPlaysThisTurn = 0
    gSun.state.landPlayUsedThisTurn = false
    const ut = gSun.put(1, 'Unclaimed Territory', 'ut', 'handCards')
    expect(playBasicLand(gSun.seats, gSun.state, 1, ut.id, {}).ok).toBe(true)

    const gAlp = makeGame()
    const alp = gAlp.put(2, 'Alpine Moon', 'alp')
    alp.chosenCardName = 'Azorius Guildgate'
    refreshBattlefieldRuleEffects(gAlp.seats, gAlp.state)
    const ag = gAlp.put(1, 'Azorius Guildgate', 'ag', 'handCards')
    expect(playBasicLand(gAlp.seats, gAlp.state, 1, ag.id, {}).entersTapped).toBe(false)
  })

  it("handles Urza's Saga + Blood Moon/Mystic Compass, Echoing Deeps copying Urza's Saga, Spreading Seas vs Imprisoned in the Moon, and Chromatic Lantern vs Dune Chanter", () => {
    const g = makeGame()
    g.put(1, 'Island', 'draw1', 'mainDeck')
    g.put(1, 'Sol Ring', 'sr')
    const saga = g.put(1, "Urza's Saga", 'saga')
    saga.loreCounters = 2
    saga.sagaGrantedLandAbilities = ['mana', 'construct']
    g.put(2, 'Blood Moon', 'bm')
    refreshBattlefieldRuleEffects(g.seats, g.state)

    expect(chars(g, 'saga').typeLine).toBe('Enchantment Land — Saga Mountain')
    expect(getLandManaOptions(saga, g.seats, g.state)).toEqual(expect.arrayContaining(['red', 'colorless']))
    expect(tapBasicLandForMana(g.seats, g.state, 1, 'saga', 'colorless').ok).toBe(true)
    saga.rotation = 0
    expect(activateLandAbility(g.seats, g.state, 1, 'saga', 0).ok).toBe(true)
    drain(g)
    expect(g.seats[0].battlefieldCards.some((c: any) => c.name === 'Construct')).toBe(true)

    // Advancing draw -> precombatMain must not add a 3rd lore counter while chapter abilities are removed
    g.state.step = 'draw'
    passBoth(g)
    expect(g.state.step).toBe('precombatMain')
    expect(g.find('saga')?.loreCounters).toBe(2)

    // Echoing Deeps played from hand copying Urza's Saga in graveyard enters with 1 lore counter and triggers Chapter I
    const gEd = makeGame()
    const sagaGy = gEd.put(1, "Urza's Saga", 'sagaGy', 'graveyardCards')
    const deeps = gEd.put(1, 'Echoing Deeps', 'deeps', 'handCards')
    expect(playBasicLand(gEd.seats, gEd.state, 1, deeps.id, { copyLandCardId: sagaGy.id }).ok).toBe(true)
    expect(gEd.find('deeps').loreCounters).toBe(1)

    // Spreading Seas removes Urza's & Mine subtypes (CR 305.7), whereas Imprisoned in the Moon keeps Land subtypes (CR 205.1a)
    const gSub = makeGame()
    gSub.put(1, 'Island', 'ssDraw', 'mainDeck')
    gSub.put(1, "Urza's Mine", 'mine1')
    gSub.put(1, "Urza's Mine", 'mine2')
    gSub.put(1, 'Grizzly Bears', 'bear')
    expect(gSub.castNew('Spreading Seas', { targetCardId: 'mine1' }).ok).toBe(true)
    drain(gSub)
    expect(gSub.castNew('Imprisoned in the Moon', { targetCardId: 'mine2' }).ok).toBe(true)
    drain(gSub)
    expect(gSub.castNew('Imprisoned in the Moon', { targetCardId: 'bear' }).ok).toBe(true)
    drain(gSub)
    expect(chars(gSub, 'mine1').typeLine).toBe('Land — Island')
    expect(chars(gSub, 'mine2').typeLine).toBe("Land — Urza's Mine")
    expect(chars(gSub, 'bear').typeLine).toBe('Land')

    // Chromatic Lantern Layer-6 mana grant survives Magus of the Moon & Conversion, while Dune Chanter loses its grant under Darksteel Mutation
    const gCl = makeGame()
    gCl.put(1, 'Command Tower', 'ct')
    gCl.put(1, 'Madblind Mountain', 'mad')
    gCl.put(1, 'Chromatic Lantern', 'cl')
    gCl.put(2, 'Magus of the Moon', 'magus')
    gCl.put(2, 'Conversion', 'conv')
    refreshBattlefieldRuleEffects(gCl.seats, gCl.state)
    expect(tapBasicLandForMana(gCl.seats, gCl.state, 1, 'ct', 'blue').ok).toBe(true)
    expect(tapBasicLandForMana(gCl.seats, gCl.state, 1, 'mad', 'blue').ok).toBe(true)

    const gDc = makeGame()
    gDc.put(1, 'Forest', 'f1')
    gDc.put(1, 'Dune Chanter', 'dc')
    refreshBattlefieldRuleEffects(gDc.seats, gDc.state)
    expect(tapBasicLandForMana(gDc.seats, gDc.state, 1, 'f1', 'blue').ok).toBe(true)
    gDc.find('f1').rotation = 0
    expect(gDc.cast('Darksteel Mutation', { targetCardId: 'dc' }).ok).toBe(true)
    drain(gDc)
    expect(tapBasicLandForMana(gDc.seats, gDc.state, 1, 'f1', 'blue').ok).toBe(false)
  })

  it('enforces mandatory sacrifice on Lotus Vale, chosen color on Temple of the Dragon Queen, and free Swamp vs pain mana on Silent Clearing + Urborg', () => {
    const gLv = makeGame()
    gLv.put(1, 'Forest', 'f1')
    gLv.put(1, 'Forest', 'f2')
    gLv.put(1, 'Forest', 'f3')
    const lv = gLv.put(1, 'Lotus Vale', 'lv', 'handCards')
    expect(playBasicLand(gLv.seats, gLv.state, 1, lv.id, { sacrificeLandCardIds: [] }).ok).toBe(false)
    expect(playBasicLand(gLv.seats, gLv.state, 1, lv.id, { sacrificeLandCardIds: ['f1', 'f2'] }).ok).toBe(true)
    expect(gLv.find('lv')).toBeTruthy()

    const gTd = makeGame()
    const tdq = gTd.put(1, 'Temple of the Dragon Queen', 'tdq', 'handCards')
    expect(playBasicLand(gTd.seats, gTd.state, 1, tdq.id, { revealCardId: null, chosenManaColor: 'red' }).ok).toBe(true)
    gTd.find('tdq').rotation = 0
    expect(getLandManaOptions(gTd.find('tdq'), gTd.seats, gTd.state)).toEqual(['red'])
    expect(tapBasicLandForMana(gTd.seats, gTd.state, 1, 'tdq', 'blue').ok).toBe(false)
    expect(tapBasicLandForMana(gTd.seats, gTd.state, 1, 'tdq', 'red').ok).toBe(true)

    const gSc = makeGame()
    gSc.put(1, 'Silent Clearing', 'sc')
    refreshBattlefieldRuleEffects(gSc.seats, gSc.state)
    expect(tapBasicLandForMana(gSc.seats, gSc.state, 1, 'sc', 'black').ok).toBe(true)
    expect(gSc.seats[0].lifeTotal).toBe(19)
    gSc.find('sc').rotation = 0
    gSc.put(2, 'Urborg, Tomb of Yawgmoth', 'urb')
    refreshBattlefieldRuleEffects(gSc.seats, gSc.state)
    const opts = getLandManaAbilityOptions(gSc.find('sc'), gSc.seats, gSc.state)
    expect(opts).toHaveLength(3)
    expect(tapBasicLandForMana(gSc.seats, gSc.state, 1, 'sc', 'black', 2).ok).toBe(true)
    expect(gSc.seats[0].lifeTotal).toBe(19)
  })

  it('evaluates entering creatures under Dress Down, Humility, Blind Obedience + Gods, Giada + Metallic Mimics, Caged Sun, and Volrath Shapeshifter', () => {
    // Zabaz & Arcbound Ravager Modular on cast & token copy; suppressed under Dress Down & Humility
    const gMod = makeGame()
    expect(gMod.cast('Zabaz, the Glimmerwasp').ok).toBe(true)
    drain(gMod)
    expect(gMod.cast('Arcbound Ravager').ok).toBe(true)
    drain(gMod)
    performStateBasedActions(gMod.seats, gMod.state)
    const rav = gMod.seats[0].battlefieldCards.find((c: any) => c.name === 'Arcbound Ravager')
    expect(getCounterAmount(gMod.seats[0].battlefieldCards.find((c: any) => c.name === 'Zabaz, the Glimmerwasp'), '+1/+1')).toBe(1)
    expect(getCounterAmount(rav, '+1/+1')).toBe(1)
    expect(gMod.cast('Cackling Counterpart', { targetCardId: rav.id }).ok).toBe(true)
    drain(gMod)
    const ravCopy = gMod.seats[0].battlefieldCards.find((c: any) => c.name === 'Arcbound Ravager' && c.isToken)
    expect(getCounterAmount(ravCopy, '+1/+1')).toBe(1)

    const gDd = makeGame()
    gDd.put(2, 'Dress Down', 'dd')
    refreshBattlefieldRuleEffects(gDd.seats, gDd.state)
    expect(gDd.cast('Walking Ballista', {}, { xValue: 2 }).ok).toBe(true)
    drain(gDd)
    expect(gDd.cast('Arcbound Worker').ok).toBe(true)
    drain(gDd)
    performStateBasedActions(gDd.seats, gDd.state)
    expect(gDd.seats[0].battlefieldCards.some((c: any) => c.name === 'Walking Ballista')).toBe(false)
    expect(gDd.seats[0].battlefieldCards.some((c: any) => c.name === 'Arcbound Worker')).toBe(false)

    const gHum = makeGame()
    gHum.put(2, 'Humility', 'hum')
    refreshBattlefieldRuleEffects(gHum.seats, gHum.state)
    expect(gHum.cast('Diregraf Ghoul').ok).toBe(true)
    drain(gHum)
    expect(gHum.seats[0].battlefieldCards.find((c: any) => c.name === 'Diregraf Ghoul').rotation).toBe(0)

    // Theros Gods under Blind Obedience: untapped when devotion < threshold, tapped when devotion >= threshold
    const gGod = makeGame()
    gGod.put(2, 'Blind Obedience', 'bo')
    refreshBattlefieldRuleEffects(gGod.seats, gGod.state)
    expect(gGod.cast('Heliod, Sun-Crowned').ok).toBe(true)
    drain(gGod)
    expect(gGod.cast('Purphoros, God of the Forge').ok).toBe(true)
    drain(gGod)
    expect(gGod.cast('Xenagos, God of Revels').ok).toBe(true)
    drain(gGod)
    expect(gGod.seats[0].battlefieldCards.find((c: any) => c.name === 'Heliod, Sun-Crowned').rotation).toBe(0)
    expect(gGod.seats[0].battlefieldCards.find((c: any) => c.name === 'Purphoros, God of the Forge').rotation).toBe(0)
    expect(gGod.seats[0].battlefieldCards.find((c: any) => c.name === 'Xenagos, God of Revels').rotation).toBe(0)

    const gGodHigh = makeGame()
    gGodHigh.put(2, 'Blind Obedience', 'bo')
    gGodHigh.put(1, 'White Knight', 'wk1')
    gGodHigh.put(1, 'White Knight', 'wk2')
    refreshBattlefieldRuleEffects(gGodHigh.seats, gGodHigh.state)
    expect(gGodHigh.cast('Heliod, Sun-Crowned').ok).toBe(true)
    drain(gGodHigh)
    expect(gGodHigh.seats[0].battlefieldCards.find((c: any) => c.name === 'Heliod, Sun-Crowned').rotation).toBe(90)

    // Giada + Metallic Mimic (cast & blink), two Metallic Mimics, Caged Sun + Metamorph, Volrath's Shapeshifter + Triskelion
    const gMimic = makeGame()
    gMimic.put(1, 'Giada, Font of Hope', 'giada')
    refreshBattlefieldRuleEffects(gMimic.seats, gMimic.state)
    expect(gMimic.cast('Metallic Mimic').ok).toBe(true)
    drain(gMimic, ['Angel'])
    const mimic1 = gMimic.seats[0].battlefieldCards.find((c: any) => c.name === 'Metallic Mimic')
    expect(getCounterAmount(mimic1, '+1/+1')).toBe(1)
    expect(gMimic.cast('Cloudshift', { targetCardId: mimic1.id }).ok).toBe(true)
    drain(gMimic, ['Angel'])
    expect(getCounterAmount(gMimic.find(mimic1.id), '+1/+1')).toBe(1)

    const g2M = makeGame()
    expect(g2M.castNew('Metallic Mimic').ok).toBe(true)
    drain(g2M, ['Human'])
    expect(g2M.castNew('Metallic Mimic').ok).toBe(true)
    drain(g2M, ['Human'])
    const mimics = g2M.seats[0].battlefieldCards.filter((c: any) => c.name === 'Metallic Mimic')
    expect(mimics.map((m: any) => getCounterAmount(m, '+1/+1'))).toEqual([0, 1])

    const gSun = makeGame()
    gSun.put(1, 'Hill Giant', 'hg')
    expect(gSun.cast('Caged Sun').ok).toBe(true)
    drain(gSun, ['R'])
    expect([chars(gSun, 'hg').power, chars(gSun, 'hg').toughness]).toEqual([4, 4])
    const sunId = gSun.seats[0].battlefieldCards.find((c: any) => c.name === 'Caged Sun').id
    expect(gSun.cast('Phyrexian Metamorph').ok).toBe(true)
    drain(gSun, [sunId, 'R'])
    expect([chars(gSun, 'hg').power, chars(gSun, 'hg').toughness]).toEqual([5, 5])

    const gVs = makeGame()
    gVs.put(1, 'Triskelion', 'trisk', 'graveyardCards')
    expect(gVs.cast("Volrath's Shapeshifter").ok).toBe(true)
    drain(gVs)
    const vs = gVs.seats[0].battlefieldCards.find((c: any) => String(c.id).startsWith("Volrath's Shapeshifter"))
    expect(getCounterAmount(vs, '+1/+1')).toBe(3)
  })

  it('isolates simultaneously entering permanents (Ever After, Eerie Ultimatum, Living Death, Shilgengar + Thief of Blood, Ghalta + Arsenal Thresher)', () => {
    // Ever After: Corpsejack Menace + Kalonian Hydra -> 4 counters (vs 8 when Corpsejack is already in play)
    const gEa = makeGame()
    const cj = gEa.put(1, 'Corpsejack Menace', 'cj', 'graveyardCards')
    const kh = gEa.put(1, 'Kalonian Hydra', 'kh', 'graveyardCards')
    expect(gEa.cast('Ever After', { targetCardIds: [cj.id, kh.id] }).ok).toBe(true)
    drain(gEa)
    expect(getCounterAmount(gEa.find('kh'), '+1/+1')).toBe(4)

    // Eerie Ultimatum: Solemnity + Clockwork Beetle -> 2 counters
    const gEu = makeGame()
    gEu.put(1, 'Solemnity', 'sol', 'graveyardCards')
    gEu.put(1, 'Clockwork Beetle', 'cb', 'graveyardCards')
    expect(gEu.cast('Eerie Ultimatum').ok).toBe(true)
    drain(gEu, [['sol', 'cb']])
    performStateBasedActions(gEu.seats, gEu.state)
    expect(getCounterAmount(gEu.find('cb'), '+1/+1')).toBe(2)

    // Living Death: opponent's Blightbeetle & Vorinclex + Seat 1's Clockwork Beetle -> 2 counters
    const gLd = makeGame()
    gLd.put(2, 'Blightbeetle', 'bb', 'graveyardCards')
    gLd.put(2, 'Vorinclex, Monstrous Raider', 'vor', 'graveyardCards')
    gLd.put(1, 'Clockwork Beetle', 'cbLd', 'graveyardCards')
    expect(gLd.cast('Living Death').ok).toBe(true)
    drain(gLd)
    performStateBasedActions(gLd.seats, gLd.state)
    expect(getCounterAmount(gLd.find('cbLd'), '+1/+1')).toBe(2)

    // Shilgengar + Thief of Blood: co-reanimated creature keeps its finality counter, while Thief of Blood triggers Protean Hydra & Divine Intervention
    const gShil = makeGame()
    gShil.put(1, 'Shilgengar, Sire of Famine', 'shil')
    const existing = gShil.put(1, 'Grizzly Bears', 'existingBear')
    existing.plusOneCounters = 3
    gShil.put(1, 'Thief of Blood', 'tob', 'graveyardCards')
    gShil.put(1, 'Grizzly Bears', 'gyBear', 'graveyardCards')
    gShil.seats[0].bloodTokens = 0
    for (let i = 0; i < 6; i += 1) {
      gShil.seats[0].battlefieldCards.push({
        id: `blood_${i}`,
        name: 'Blood',
        type_line: 'Token Artifact — Blood',
        isToken: true,
        ownerSeatId: 1,
        rotation: 0,
      })
    }
    const sacIds = ['blood_0', 'blood_1', 'blood_2', 'blood_3', 'blood_4', 'blood_5']
    const shilRes = activateLandAbility(
      gShil.seats, gShil.state, 1, 'shil', 1, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, ['black', 'black', 'black'], undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      [{ cardIds: sacIds }],
    )
    expect(shilRes.ok, shilRes.error).toBe(true)
    drain(gShil)
    expect(getCounterAmount(gShil.find('gyBear'), 'finality')).toBe(1)
    expect(getCounterAmount(gShil.find('tob'), 'finality')).toBe(1)
    expect(getCounterAmount(gShil.find('tob'), '+1/+1')).toBe(3)

    // Thief of Blood triggers Protean Hydra end-step counters and Divine Intervention game draw
    const gPh = makeGame()
    gPh.put(2, 'Glorious Anthem', 'ant')
    const ph = gPh.put(2, 'Protean Hydra', 'ph')
    ph.plusOneCounters = 3
    refreshBattlefieldRuleEffects(gPh.seats, gPh.state)
    expect(gPh.cast('Thief of Blood').ok).toBe(true)
    drain(gPh)
    gPh.state.step = 'postcombatMain'
    passBoth(gPh)
    drain(gPh)
    expect(getCounterAmount(gPh.find('ph'), '+1/+1')).toBe(6)

    const gDi = makeGame()
    const di = gDi.put(1, 'Divine Intervention', 'di')
    di.interventionCounters = 2
    expect(gDi.cast('Thief of Blood').ok).toBe(true)
    drain(gDi)
    expect(gDi.state.gameOver).toBe(true)
    expect(gDi.state.gameDrawn).toBe(true)

    // Ghalta, Stampede Tyrant + two Arsenal Threshers + Ornithopter + Sol Ring in hand -> 3 counters on each Arsenal Thresher
    const gAt = makeGame()
    gAt.put(1, 'Arsenal Thresher', 'atA', 'handCards')
    gAt.put(1, 'Arsenal Thresher', 'atB', 'handCards')
    gAt.put(1, 'Ornithopter', 'orn1', 'handCards')
    gAt.put(1, 'Sol Ring', 'sr1', 'handCards')
    expect(gAt.cast('Ghalta, Stampede Tyrant').ok).toBe(true)
    drain(gAt, [['atA', 'atB', 'orn1'], ['sr1', 'atB', 'orn1'], ['sr1', 'atA', 'orn1']])
    expect(getCounterAmount(gAt.find('atA'), '+1/+1')).toBe(3)
    expect(getCounterAmount(gAt.find('atB'), '+1/+1')).toBe(3)
  })

  it('covers Bioessence Hydra, Lattice + Solemnity, Battle defenseCounters, Riot + Solemnity, Shield destroy, Blink under Mutation, Mirrormade Curse, Mindclaw Shaman, Gather Specimens, Jade Orb, and Teferi Time Twist', () => {
    // Bioessence Hydra triggers on Planeswalker starting loyalty; Mycosynth Lattice + Solemnity prevents Planeswalker loyalty
    const gBio = makeGame()
    gBio.put(1, 'Bioessence Hydra', 'bio')
    refreshBattlefieldRuleEffects(gBio.seats, gBio.state)
    expect(gBio.cast('Jace Beleren').ok).toBe(true)
    drain(gBio)
    expect(getCounterAmount(gBio.find('bio'), '+1/+1')).toBe(3)

    const gLat = makeGame()
    gLat.put(1, 'Mycosynth Lattice', 'lat')
    gLat.put(1, 'Solemnity', 'sol')
    refreshBattlefieldRuleEffects(gLat.seats, gLat.state)
    expect(gLat.cast('Jace Beleren').ok).toBe(true)
    drain(gLat)
    performStateBasedActions(gLat.seats, gLat.state)
    expect(gLat.seats[0].battlefieldCards.some((c: any) => c.name === 'Jace Beleren')).toBe(false)

    // Battle and Mythos of Illuna token copy seed defenseCounters = 4
    const gBat = makeGame()
    for (let i = 0; i < 10; i += 1) {
      gBat.put(1, 'Forest', `d1_${i}`, 'mainDeck')
      gBat.put(2, 'Forest', `d2_${i}`, 'mainDeck')
    }
    gBat.put(2, 'Forest', 'h2_1', 'handCards')
    gBat.put(2, 'Forest', 'h2_2', 'handCards')
    expect(gBat.cast('Invasion of Amonkhet // Lazotep Convert').ok).toBe(true)
    drain(gBat)
    const bat = gBat.seats[0].battlefieldCards.find((c: any) => c.name.startsWith('Invasion of Amonkhet'))
    expect(getCounterAmount(bat, 'defense')).toBe(4)
    expect(gBat.cast('Mythos of Illuna', { targetCardId: bat.id }).ok).toBe(true)
    drain(gBat)
    const batCopy = gBat.seats[0].battlefieldCards.find((c: any) => c.isToken && c.name.startsWith('Invasion of Amonkhet'))
    expect(getCounterAmount(batCopy, 'defense')).toBe(4)

    // Riot under Solemnity (cast and Rhythm of the Wild granted) skips counter prompt and grants Haste
    const gRiot = makeGame()
    gRiot.put(2, 'Solemnity', 'sol')
    gRiot.put(1, 'Rhythm of the Wild', 'rotw')
    refreshBattlefieldRuleEffects(gRiot.seats, gRiot.state)
    expect(gRiot.cast('Zhur-Taa Goblin').ok).toBe(true)
    expect(gRiot.state.pendingKeywordChoice).toBeNull()
    drain(gRiot)
    const zhur = gRiot.seats[0].battlefieldCards.find((c: any) => c.name === 'Zhur-Taa Goblin')
    expect(getCounterAmount(zhur, '+1/+1')).toBe(0)
    expect(chars(gRiot, zhur.id).keywords).toContain('Haste')

    // Shield counter replaces effect-based creature destruction (Boon of Safety + Murder) even under Dress Down
    const gSh = makeGame()
    gSh.put(1, 'Grizzly Bears', 'bear')
    expect(gSh.cast('Boon of Safety', { targetCardId: 'bear' }).ok).toBe(true)
    drain(gSh)
    gSh.put(2, 'Dress Down', 'dd')
    refreshBattlefieldRuleEffects(gSh.seats, gSh.state)
    expect(gSh.cast('Murder', { targetCardId: 'bear' }).ok).toBe(true)
    drain(gSh)
    expect(gSh.find('bear')).toBeTruthy()
    expect(getCounterAmount(gSh.find('bear'), 'shield')).toBe(0)

    // Blinking Cloudblazer under Darksteel Mutation fires the returned object's ETB trigger
    const gBl = makeGame()
    gBl.put(1, 'Forest', 'b1', 'mainDeck')
    gBl.put(1, 'Forest', 'b2', 'mainDeck')
    gBl.put(1, 'Cloudblazer', 'cb')
    expect(gBl.cast('Darksteel Mutation', { targetCardId: 'cb' }).ok).toBe(true)
    drain(gBl)
    expect(gBl.cast('Cloudshift', { targetCardId: 'cb' }).ok).toBe(true)
    drain(gBl)
    expect(gBl.seats[0].handCards).toHaveLength(2)
    expect(gBl.seats[0].lifeTotal).toBe(22)

    // Mirrormade copying Curse of the Pierced Heart prompts for player when cast and survives Lynde end-step return
    const gMm = makeGame()
    gMm.put(1, 'Lynde, Cheerful Tormentor', 'lynde')
    const curse = gMm.put(1, 'Curse of the Pierced Heart', 'curse')
    curse.attachedToSeatId = 2
    expect(gMm.cast('Mirrormade').ok).toBe(true)
    drain(gMm, ['curse', { seatId: 2, value: 2 }])
    const mm = gMm.seats[0].battlefieldCards.find((c: any) => String(c.id).startsWith('Mirrormade'))
    expect(mm.attachedToSeatId).toBe(2)
    expect(gMm.cast('Naturalize', { targetCardId: mm.id }).ok).toBe(true)
    drain(gMm)
    gMm.state.step = 'postcombatMain'
    passBoth(gMm)
    drain(gMm, ['curse'])
    expect(gMm.find(mm.id)?.attachedToSeatId).toBe(1)

    // Mindclaw Shaman casting opponent's See the Truth, Otterball Antics, and Divination under Cast Through Time
    const gMc = makeGame()
    gMc.put(1, 'Cast Through Time', 'ctt')
    for (let i = 0; i < 5; i += 1) gMc.put(1, 'Island', `mc_${i}`, 'mainDeck')
    const stt = gMc.put(2, 'See the Truth', 'stt', 'handCards')
    const oba = gMc.put(2, 'Otterball Antics', 'oba', 'handCards')
    const div = gMc.put(2, 'Divination', 'div', 'handCards')
    expect(gMc.castNew('Mindclaw Shaman').ok).toBe(true)
    drain(gMc, [{ seatId: 2, value: 2 }])
    gMc.castOffer(stt.id)
    drain(gMc)
    expect(gMc.seats[0].handCards).toHaveLength(3)
    expect(gMc.castNew('Mindclaw Shaman').ok).toBe(true)
    drain(gMc, [{ seatId: 2, value: 2 }])
    gMc.castOffer(oba.id)
    drain(gMc)
    const otter = gMc.seats[0].battlefieldCards.find((c: any) => c.name === 'Otter')
    expect(getCounterAmount(otter, '+1/+1')).toBe(1)
    expect(gMc.castNew('Mindclaw Shaman').ok).toBe(true)
    drain(gMc, [{ seatId: 2, value: 2 }])
    gMc.castOffer(div.id)
    drain(gMc)
    expect(gMc.seats[1].graveyardCards.some((c: any) => c.id === 'div')).toBe(true)
    expect(gMc.seats[1].exileCards.some((c: any) => c.id === 'div')).toBe(false)

    // Gather Specimens routes Voice of All entry choice to Seat 2
    const gGs = makeGame()
    gGs.state.prioritySeatId = 2
    expect(castSpell(gGs.seats, gGs.state, 2, gGs.put(2, 'Gather Specimens', 'gs', 'handCards').id, getCardSpellDefinition(cards.get('Gather Specimens')), {}, getBattlefieldTriggeredAbilities).ok).toBe(true)
    drain(gGs)
    gGs.state.prioritySeatId = 1
    expect(gGs.cast('Voice of All').ok).toBe(true)
    refreshBattlefieldRuleEffects(gGs.seats, gGs.state)
    gGs.resolve()
    expect(gGs.state.pendingKeywordChoice?.chooserSeatId).toBe(2)

    // Jade Orb of Dragonkind stacks across two orbs and recognizes Changeling Dragons
    const gJo = makeGame()
    gJo.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 5, colorless: 0 }
    gJo.seats[0].restrictedManaCounters = {}
    gJo.seats[0].landManaProvenance = []
    gJo.put(1, 'Jade Orb of Dragonkind', 'jo1')
    gJo.put(1, 'Jade Orb of Dragonkind', 'jo2')
    expect(activateLandAbility(gJo.seats, gJo.state, 1, 'jo1', 0).ok).toBe(true)
    expect(activateLandAbility(gJo.seats, gJo.state, 1, 'jo2', 0).ok).toBe(true)
    expect(gJo.castNew('Old Gnawbone').ok).toBe(true)
    drain(gJo)
    expect(getCounterAmount(gJo.seats[0].battlefieldCards.find((c: any) => c.name === 'Old Gnawbone'), '+1/+1')).toBe(2)

    gJo.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    gJo.seats[0].restrictedManaCounters = {}
    gJo.seats[0].landManaProvenance = []
    gJo.put(1, 'Jade Orb of Dragonkind', 'jo3')
    expect(activateLandAbility(gJo.seats, gJo.state, 1, 'jo3', 0).ok).toBe(true)
    expect(gJo.castNew('Universal Automaton').ok).toBe(true)
    drain(gJo)
    const ua = gJo.seats[0].battlefieldCards.find((c: any) => c.name === 'Universal Automaton')
    expect(getCounterAmount(ua, '+1/+1')).toBe(1)
    expect(chars(gJo, ua.id).keywords).toContain('Hexproof')

    // Teferi's Time Twist checks creature status as the exiled card returns (CR 614.12)
    const gTt = makeGame()
    gTt.put(1, 'Sol Ring', 'srTt')
    expect(gTt.cast("Teferi's Time Twist", { targetCardId: 'srTt' }).ok).toBe(true)
    drain(gTt)
    gTt.put(1, 'March of the Machines', 'motm')
    refreshBattlefieldRuleEffects(gTt.seats, gTt.state)
    gTt.state.step = 'postcombatMain'
    passBoth(gTt)
    drain(gTt)
    expect(getCounterAmount(gTt.find('srTt'), '+1/+1')).toBe(1)
  })
})
