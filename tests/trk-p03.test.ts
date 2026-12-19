import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { declareBlocker } from '../server/combat-rules.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { playBasicLand } from '../server/rules-engine.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { finishBlocks } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

const P03_NAMES = [
  'Elim Garak, Simple Tailor',
  'Emergency Holographic Crew',
  'Ensign Harry Kim, Operations',
  'Ensign Pavel Chekov',
  'Erica Ortegas, Plucky Pilot',
  'Excalbian Gamemaster',
  'Extraction Integrant',
  'Ezri Dax, Newly Joined',
  'Federation Probe',
  'Fleet Captain Christopher Pike',
  'Fugitive Listener',
  'Gabriel Lorca, Mirror Menace',
  'Gagh Slinger',
  'Geordi La Forge, Innovator',
  'Georgiou, Terran Emperor',
  'Ghost of Illyria',
  'Giant Space Amoeba',
  'Gnarling Targ',
  'Gowron, Eager for Battle',
  'Grand Nagus Zek',
  'Gray and Adira, Forever Joined',
  'Grilka, Widowed Warrior',
  'Guinan, Ancient Advisor',
  'Gul Dukat, Colonial Prefect',
  'Gwyndala, the Progeny',
  'Hemmer, Fixing What Is Broken',
  'Holo-Engineer',
  'Hologram Janeway',
  'Hologram Stalker',
]

const SUPPORT_NAMES = [
  'Grizzly Bears',
  'Hill Giant',
  'Craw Wurm',
  'Ornithopter',
  'Isamaru, Hound of Konda',
  'Lumen-Class Frigate',
  'Reassembling Skeleton',
  'Storied Veteran',
  'Sol Ring',
  'Bonesplitter',
  'Shock',
  'Boros Charm',
  'Disenchant',
  'Raise the Alarm',
  'Reanimate',
  'Plains',
  'Island',
  'Swamp',
  'Mountain',
  'Forest',
]

let cards: Map<string, any>
beforeAll(async () => {
  cards = await loadCommanderCardMap([...P03_NAMES, ...SUPPORT_NAMES])
}, 30_000)

function putInZone(
  game: any,
  seatId: number,
  zoneName: 'handCards' | 'graveyardCards' | 'mainDeck' | 'exileCards',
  cardName: string,
  id: string,
) {
  const seat = game.seats[seatId - 1]
  const card = { ...structuredClone(cards.get(cardName)), id, ownerSeatId: seatId }
  seat[zoneName].push(card)
  if (zoneName === 'handCards') seat.handCount = seat.handCards.length
  if (zoneName === 'graveyardCards') seat.graveyardCount = seat.graveyardCards.length
  if (zoneName === 'mainDeck') seat.deckCount = seat.mainDeck.length
  if (zoneName === 'exileCards') seat.exileCount = seat.exileCards.length
  return card
}

function derived(game: any, card: any) {
  refreshBattlefieldRuleEffects(game.seats, game.state)
  return deriveCardCharacteristics(card, game.state.continuousEffects ?? [], game.seats, game.state)
}

function advanceFullTurn(game: any) {
  const active = game.state.activeSeatId
  game.step('endStep', active)
  game.step('cleanup', active)
}

function putToken(game: any, seatId: number, spec: Record<string, any>) {
  const seat = game.seats[seatId - 1]
  const token = {
    isToken: true,
    ownerSeatId: seatId,
    enteredTurnNumber: game.state.turnNumber ?? 1,
    rotation: 0,
    counters: {},
    keywords: [],
    colors: [],
    ...spec,
  }
  seat.battlefieldCards.push(token)
  seat.battlefieldCount = seat.battlefieldCards.length
  return token
}

describe('TRK / TRC Stage B Package P03 (29 creatures)', () => {
  it('1. Elim Garak, Simple Tailor: menace; drains opponents for 2 when you face a dilemma, not when an opponent faces one', () => {
    const game = familyTable(cards) as any
    const garak = game.put(1, 'Elim Garak, Simple Tailor', 'garak')
    expect(derived(game, garak).keywords).toContain('Menace')

    // You cast modal Boros Charm (mode 0: deal 4 to player 2 -> wait, pick mode 1: permanents gain indestructible so life is solely from Garak)
    const before1 = game.seats[0].lifeTotal
    const before2 = game.seats[1].lifeTotal
    game.run('Boros Charm', {}, { modeIndexes: [1] })
    expect(game.seats[0].lifeTotal).toBe(before1 + 2)
    expect(game.seats[1].lifeTotal).toBe(before2 - 2)

    // Opponent facing a dilemma does NOT trigger your Garak
    const oppCast = game.cast('Boros Charm', {}, { modeIndexes: [1] }, 2)
    expect(oppCast.ok, oppCast.error).toBe(true)
    game.trigger(oppCast.events ?? [])
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(before1 + 2)
    expect(game.seats[1].lifeTotal).toBe(before2 - 2)
  })

  it('2. Emergency Holographic Crew: modal ETB returns target Spacecraft from your graveyard or surveils 2', () => {
    const game = familyTable(cards) as any
    const ship = putInZone(game, 1, 'graveyardCards', 'Lumen-Class Frigate', 'gy-ship')
    putInZone(game, 1, 'graveyardCards', 'Grizzly Bears', 'gy-bear')

    // Mode 0: return Spacecraft from your graveyard to hand
    game.run('Emergency Holographic Crew', {}, {}, ['0', ship.id])
    expect(game.zone(1, 'handCards')).toContain(ship.id)
    expect(game.zone(1, 'graveyardCards')).toContain('gy-bear')

    // Mode 1: surveil 2 (with another Spacecraft in graveyard so both modes are legal -> explicit mode 1 choice)
    putInZone(game, 1, 'graveyardCards', 'Lumen-Class Frigate', 'gy-ship-2')
    putInZone(game, 1, 'mainDeck', 'Plains', 'lib-bottom')
    putInZone(game, 1, 'mainDeck', 'Island', 'lib-top')
    game.mana()
    const cast2 = game.castRaw(1, 'Emergency Holographic Crew', 'ehc-2')
    expect(cast2.ok, cast2.error).toBe(true)
    game.trigger(cast2.events ?? [])
    // Resolve creature onto battlefield -> modal ETB choice
    game.resolve()
    expect(game.choice()).toBeTruthy()
    game.answer(1, { value: '1' })
    game.resolve()
    expect(game.seats[0].pendingInspection).toBeTruthy()
    const surv = resolveInspection(game.seats[0], ['graveyard', 'top'], [0, 1]) as any
    expect(surv.ok, surv.error).toBe(true)
    delete game.state.pendingInspectionSeatId
    expect(game.zone(1, 'graveyardCards')).toContain('lib-top')
    expect(game.zone(1, 'mainDeck')).toContain('lib-bottom')
  })

  it('3. Ensign Harry Kim, Operations: intervening-if greater power ETB counter, and {2} + remove two +1/+1 counters draws a card', () => {
    const game = familyTable(cards) as any
    const kim = game.put(1, 'Ensign Harry Kim, Operations', 'kim') // 1/2
    putInZone(game, 1, 'mainDeck', 'Plains', 'lib-1')

    // Smaller/equal power (0/2 Ornithopter) does NOT trigger
    game.enter('Ornithopter', 'thop', 1)
    expect(game.state.stack).toHaveLength(0)

    // Opponent's bigger creature does NOT trigger
    game.enter('Hill Giant', 'opp-giant', 2)
    expect(game.state.stack).toHaveLength(0)

    // Greater power (2/2 Grizzly Bears > 1) triggers and puts a +1/+1 counter -> Kim becomes 2/3
    game.enter('Grizzly Bears', 'bear-1', 1)
    expect(game.state.stack).toHaveLength(1)
    game.drain()
    expect(kim.plusOneCounters).toBe(1)

    // Intervening-if negative check: another 2/2 Grizzly Bears does NOT trigger now that Kim has power 2
    game.enter('Grizzly Bears', 'bear-2', 1)
    expect(game.state.stack).toHaveLength(0)

    // Intervening-if resolution re-check: 3/3 Hill Giant triggers (3 > 2), then Kim gets buffed to 4/5 before resolution -> fails on resolution
    game.enter('Hill Giant', 'giant-1', 1)
    expect(game.state.stack).toHaveLength(1)
    kim.plusOneCounters = 3 // now power 4 > 3
    game.drain()
    expect(kim.plusOneCounters).toBe(3)

    // Activated ability: {2}, remove two +1/+1 counters from among creatures you control -> draw a card
    const bear = game.find('bear-1')
    bear.plusOneCounters = 1
    kim.plusOneCounters = 1
    const handBefore = game.seats[0].handCards.length
    game.act(kim.id, { index: 0, costPayments: [{ cardIds: [kim.id, bear.id] }] })
    expect(kim.plusOneCounters ?? 0).toBe(0)
    expect(bear.plusOneCounters ?? 0).toBe(0)
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)

    // Negative check: activating with fewer than two +1/+1 counters fails
    const fail = game.activate(kim.id, { index: 0 })
    expect(fail.ok).toBe(false)
  })

  it('4. Ensign Pavel Chekov: exiles top X per differently named land, chooses a land per opponent, and grants play for as long as exiled', () => {
    const game = familyTable(cards) as any
    // 2 differently named lands (two Plains + one Island = 2)
    game.put(1, 'Plains', 'p1')
    game.put(1, 'Plains', 'p2')
    game.put(1, 'Island', 'i1')

    putInZone(game, 2, 'mainDeck', 'Swamp', 'opp-deep')
    putInZone(game, 2, 'mainDeck', 'Mountain', 'opp-land-1')
    putInZone(game, 2, 'mainDeck', 'Forest', 'opp-land-2')

    // Cast Chekov -> exiles top 2 of opponent's library (opp-land-2, opp-land-1), prompts to choose 1 land -> choose opp-land-1
    game.run('Ensign Pavel Chekov', {}, {}, [['opp-land-1']])
    expect(game.zone(2, 'exileCards')).toContain('opp-land-2')
    expect(game.zone(2, 'exileCards')).toContain('opp-land-1')
    expect(game.zone(2, 'mainDeck')).toContain('opp-deep')

    // Unchosen land has NO play permission; chosen land DOES have play permission for seat 1 (duration 'game')
    const unchosenLand = game.seats[1].exileCards.find((c: any) => c.id === 'opp-land-2')
    const exiledLand = game.seats[1].exileCards.find((c: any) => c.id === 'opp-land-1')
    expect(unchosenLand.landImpulsePermission).toBeUndefined()
    expect(exiledLand.landImpulsePermission?.controllerSeatId).toBe(1)
    expect(exiledLand.landImpulsePermission?.duration).toBe('game')

    // Play the exiled opponent's land on a later turn ("for as long as they remain exiled")
    game.state.turnNumber += 2
    game.state.activeSeatId = 1
    game.state.step = 'precombatMain'
    const unchosenFail = playBasicLand(game.seats, game.state, 1, 'opp-land-2', { sourceZone: 'landImpulse' }) as any
    expect(unchosenFail.ok).toBe(false)
    const played = playBasicLand(game.seats, game.state, 1, 'opp-land-1', { sourceZone: 'landImpulse' }) as any
    expect(played.ok, played.error).toBe(true)
    expect(game.seatOf('opp-land-1')).toBe(1)
  })

  it('5. Erica Ortegas, Plucky Pilot: haste; when tapped may put a land from hand onto battlefield and bounces a land at next end step', () => {
    const game = familyTable(cards) as any
    const erica = game.put(1, 'Erica Ortegas, Plucky Pilot', 'erica')
    expect(derived(game, erica).keywords).toContain('Haste')
    const existingLand = game.put(1, 'Plains', 'p1')
    putInZone(game, 1, 'handCards', 'Mountain', 'hand-mtn')

    // Attacking taps Erica -> triggers -> choose Mountain from hand
    game.attack(erica.id)
    game.drain(['hand-mtn'])
    expect(game.seatOf('hand-mtn')).toBe(1)

    // At next end step, delayed trigger bounces a land you control (choose existingLand)
    game.step('postcombatMain', 1)
    game.drain([[existingLand.id]])
    expect(game.zone(1, 'handCards')).toContain(existingLand.id)

    // Declining to put a land does NOT create the delayed bounce trigger
    erica.rotation = 0
    putInZone(game, 1, 'handCards', 'Forest', 'hand-for')
    game.trigger([{ type: 'permanent-became-tapped', cardId: erica.id, seatId: 1 }])
    game.drain(['decline'])
    expect(game.zone(1, 'handCards')).toContain('hand-for')
    game.step('postcombatMain', 1)
    expect(game.state.stack).toHaveLength(0)
    expect(game.seatOf('hand-mtn')).toBe(1)
  })

  it('6. Excalbian Gamemaster: creates X 1/1 red Officer tokens on ETB and puts +1/+1 counter when it or another creature you control dies', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Plains', 'p1')
    game.put(1, 'Plains', 'p2')
    game.put(1, 'Island', 'i1')
    game.put(1, 'Mountain', 'm1')
    const ally = game.put(1, 'Grizzly Bears', 'ally')
    const opp = game.put(2, 'Grizzly Bears', 'opp-bear')

    // 3 differently named lands -> 3 Officer tokens
    game.run('Excalbian Gamemaster')
    const officers = game.tokens(1, 'Officer')
    expect(officers).toHaveLength(3)
    expect(Number(officers[0].power)).toBe(1)
    expect(Number(officers[0].toughness)).toBe(1)
    expect(officers[0].colors).toEqual(['R'])

    // Opponent's creature dying does NOT trigger
    game.kill(opp.id)
    expect(game.state.stack).toHaveLength(0)

    // Another creature you control dying triggers -> +1/+1 counter on ally
    game.kill(officers[0].id)
    expect(game.state.stack).toHaveLength(1)
    game.drain([ally.id])
    expect(ally.plusOneCounters).toBe(1)

    // Excalbian Gamemaster itself dying also triggers -> +1/+1 counter on ally
    const gamemaster = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Excalbian Gamemaster')
    game.kill(gamemaster.id)
    expect(game.state.stack).toHaveLength(1)
    game.drain([ally.id])
    expect(ally.plusOneCounters).toBe(2)
  })

  it('7. Extraction Integrant: artifact creatures you control have menace and give blocking creatures -1/-1 until end of turn', () => {
    const game = familyTable(cards) as any
    const integrant = game.put(1, 'Extraction Integrant', 'integrant')
    const thopter = game.put(1, 'Ornithopter', 'thop')
    const nonArtifact = game.put(1, 'Grizzly Bears', 'bear')
    const blocker = game.put(2, 'Hill Giant', 'blocker') // 3/3

    expect(derived(game, integrant).keywords).toContain('Menace')
    expect(derived(game, thopter).keywords).toContain('Menace')
    expect(derived(game, nonArtifact).keywords).not.toContain('Menace')

    // Attack with Extraction Integrant; opponent blocks with Hill Giant + Grizzly Bears (Menace requires 2 blockers!)
    const blocker2 = game.put(2, 'Grizzly Bears', 'blocker2')
    game.attack(integrant.id)
    const b1 = declareBlocker(game.seats, game.state, 2, blocker.id, integrant.id) as any
    expect(b1.ok, b1.error).toBe(true)
    const b2 = declareBlocker(game.seats, game.state, 2, blocker2.id, integrant.id) as any
    expect(b2.ok, b2.error).toBe(true)
    finishBlocks(game)
    game.drain()

    // Both blockers got -1/-1 until end of turn
    expect(derived(game, blocker).power).toBe(2)
    expect(derived(game, blocker).toughness).toBe(2)
    expect(derived(game, blocker2).power).toBe(1)
    expect(derived(game, blocker2).toughness).toBe(1)
  })

  it('8. Ezri Dax, Newly Joined: flash; may enter as copy of creature card put into YOUR graveyard from battlefield this turn, named Ezri Dax, Newly Joined, legendary Trill', () => {
    const game = familyTable(cards) as any
    const myDead = game.put(1, 'Hill Giant', 'my-giant')
    const oppDead = game.put(2, 'Craw Wurm', 'opp-wurm')
    putInZone(game, 1, 'graveyardCards', 'Grizzly Bears', 'my-not-from-bf')

    // Kill both creatures this turn
    game.kill(myDead.id)
    game.kill(oppDead.id)

    // Cast Ezri Dax -> only my-giant is offered (NOT opp-wurm, NOT my-not-from-bf)
    const castRes = game.cast('Ezri Dax, Newly Joined')
    expect(castRes.ok, castRes.error).toBe(true)
    game.trigger(castRes.events ?? [])
    game.resolve()
    const offered = game.offered()
    expect(offered).toContain(myDead.id)
    expect(offered).not.toContain(oppDead.id)
    expect(offered).not.toContain('my-not-from-bf')

    game.drain([myDead.id])
    const ezri = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Ezri Dax, Newly Joined')
    expect(ezri).toBeDefined()
    const ch = derived(game, ezri)
    expect(ch.power).toBe(3)
    expect(ch.toughness).toBe(3)
    expect(ch.typeLine).toContain('Legendary')
    expect(ch.typeLine).toContain('Giant')
    expect(ch.typeLine).toContain('Trill')

    // RV42: Entering without being cast (Reanimate from graveyard) still offers the copy choice!
    game.kill(ezri.id)
    putInZone(game, 1, 'graveyardCards', 'Ezri Dax, Newly Joined', 'ezri-gy')
    game.run('Reanimate', { targetCardId: 'ezri-gy' }, {}, [myDead.id])
    const ezri2 = game.find('ezri-gy')
    expect(ezri2).toBeDefined()
    expect(ezri2.name).toBe('Ezri Dax, Newly Joined')
    expect(derived(game, ezri2).power).toBe(3)
  })

  it('9. Federation Probe: flying; modal ETB gives target creature +1/+1 until EOT or surveils 1', () => {
    const game = familyTable(cards) as any
    const bear = game.put(1, 'Grizzly Bears', 'bear')

    // Mode 0: +1/+1 until end of turn
    game.run('Federation Probe', {}, {}, ['0', bear.id])
    const probe = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Federation Probe')
    expect(derived(game, probe).keywords).toContain('Flying')
    expect(derived(game, bear).power).toBe(3)
    expect(derived(game, bear).toughness).toBe(3)

    // Mode 1: Surveil 1
    putInZone(game, 1, 'mainDeck', 'Mountain', 'lib-1')
    game.mana()
    const cast2 = game.castRaw(1, 'Federation Probe', 'probe-2')
    expect(cast2.ok, cast2.error).toBe(true)
    game.trigger(cast2.events ?? [])
    game.resolve()
    game.answer(1, { value: '1' })
    game.resolve()
    expect(game.seats[0].pendingInspection).toBeTruthy()
    const surv = resolveInspection(game.seats[0], ['graveyard'], [0]) as any
    expect(surv.ok, surv.error).toBe(true)
    delete game.state.pendingInspectionSeatId
    expect(game.zone(1, 'graveyardCards')).toContain('lib-1')
  })

  it('10. Fleet Captain Christopher Pike: Yes untaps two other target creatures, No taps two other target creatures', () => {
    const game = familyTable(cards) as any
    const pike = game.put(1, 'Fleet Captain Christopher Pike', 'pike')
    const c1 = game.put(1, 'Grizzly Bears', 'c1')
    const c2 = game.put(2, 'Hill Giant', 'c2')
    c1.rotation = 90
    c2.rotation = 90

    // Cannot target itself
    const selfFail = game.activate(pike.id, { index: 0, targetCardIds: [pike.id, c1.id] })
    expect(selfFail.ok).toBe(false)

    // Cannot activate with only 1 target
    const oneFail = game.activate(pike.id, { index: 0, targetCardIds: [c1.id] })
    expect(oneFail.ok).toBe(false)

    // Yes ({1}, {T}): untap two other target creatures
    game.act(pike.id, { index: 0, targetCardIds: [c1.id, c2.id] })
    expect(c1.rotation).toBe(0)
    expect(c2.rotation).toBe(0)
    expect(pike.rotation).toBe(90)

    // No ({2}, {T}): tap two other target creatures (also test CR 608.2b: one becomes illegal before resolution, other still taps)
    pike.rotation = 0
    const actNo = game.activate(pike.id, { index: 1, targetCardIds: [c1.id, c2.id] })
    expect(actNo.ok, actNo.error).toBe(true)
    game.kill(c1.id)
    game.drain()
    expect(c2.rotation).toBe(90)
  })

  it('11. Fugitive Listener: ETB causes each opponent to discard a card', () => {
    const game = familyTable(cards) as any
    putInZone(game, 1, 'handCards', 'Plains', 'p1-hand')
    putInZone(game, 2, 'handCards', 'Swamp', 'p2-hand')

    game.run('Fugitive Listener', {}, {}, ['p2-hand'])
    expect(game.zone(1, 'handCards')).toContain('p1-hand')
    expect(game.zone(2, 'graveyardCards')).toContain('p2-hand')
  })

  it('12. Gabriel Lorca, Mirror Menace: menace; triggers from graveyard when you face a dilemma and may pay {B} to return to hand', () => {
    const game = familyTable(cards) as any
    const lorca = putInZone(game, 1, 'graveyardCards', 'Gabriel Lorca, Mirror Menace', 'lorca-gy')

    // Facing a dilemma while Lorca is in your graveyard -> pay {B} -> returns to hand
    game.run('Boros Charm', {}, { modeIndexes: [1] }, ['pay'])
    expect(game.zone(1, 'handCards')).toContain(lorca.id)
    expect(game.zone(1, 'graveyardCards')).not.toContain(lorca.id)

    // Negative check: while Lorca is on the battlefield, facing a dilemma does NOT trigger it
    const lorcaBf = game.put(1, 'Gabriel Lorca, Mirror Menace', 'lorca-bf')
    expect(derived(game, lorcaBf).keywords).toContain('Menace')
    const cast2 = game.cast('Boros Charm', {}, { modeIndexes: [1] })
    expect(cast2.ok, cast2.error).toBe(true)
    game.trigger(cast2.events ?? [])
    expect(game.stacked(lorcaBf.id)).toBe(0)
    game.drain()

    // Declining to pay {B} leaves Lorca in the graveyard
    const lorca2 = putInZone(game, 1, 'graveyardCards', 'Gabriel Lorca, Mirror Menace', 'lorca-gy2')
    game.run('Boros Charm', {}, { modeIndexes: [1] }, ['decline'])
    expect(game.zone(1, 'graveyardCards')).toContain(lorca2.id)
  })

  it('13. Gagh Slinger: Klingon and Warrior spells cost {1} less (not {2} for both), and deals 1 to each opponent when another enters', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Gagh Slinger', 'slinger')
    const oppLifeBefore = game.seats[1].lifeTotal

    // Klingon Warrior spell (Gowron {2}{B}{R}) costs {1}{B}{R} (only {1} less, NOT {2} less)
    for (const k of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[k] = 0
    game.seats[0].manaCounters.black = 1
    game.seats[0].manaCounters.red = 1
    // Only {B}{R} (2 mana) is NOT enough for {2}{B}{R} reduced by {1} -> needs {1}{B}{R}
    const failShort = game.castRaw(1, 'Gowron, Eager for Battle', 'gowron-short')
    expect(failShort.ok).toBe(false)

    game.seats[0].manaCounters.colorless = 1
    const okGowron = game.castRaw(1, 'Gowron, Eager for Battle', 'gowron-ok')
    expect(okGowron.ok, okGowron.error).toBe(true)
    game.trigger(okGowron.events ?? [])
    game.drain()
    expect(game.seats[1].lifeTotal).toBe(oppLifeBefore - 1)

    // Non-Klingon Warrior (Reassembling Skeleton {1}{B}) costs {B} and triggers Gagh Slinger for 1 damage
    for (const k of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[k] = 0
    game.seats[0].manaCounters.black = 1
    const okSkel = game.castRaw(1, 'Reassembling Skeleton', 'skel-ok')
    expect(okSkel.ok, okSkel.error).toBe(true)
    game.trigger(okSkel.events ?? [])
    game.drain()
    expect(game.seats[1].lifeTotal).toBe(oppLifeBefore - 2)

    // Non-Klingon non-Warrior (Grizzly Bears) does NOT trigger Gagh Slinger
    game.enter('Grizzly Bears', 'bear-1', 1)
    expect(game.state.stack).toHaveLength(0)
  })

  it('14. Geordi La Forge, Innovator: unblockable only while you control a Spacecraft, and draws on combat damage to a player', () => {
    const game = familyTable(cards) as any
    const geordi = game.put(1, 'Geordi La Forge, Innovator', 'geordi')
    putInZone(game, 1, 'mainDeck', 'Island', 'lib-1')

    expect(derived(game, geordi).keywords).not.toContain("Can't be blocked")

    const ship = game.put(1, 'Lumen-Class Frigate', 'ship')
    expect(derived(game, geordi).keywords).toContain("Can't be blocked")
    expect(ship).toBeDefined()

    // Deals combat damage to player -> draws a card
    const handBefore = game.seats[0].handCards.length
    game.attack(geordi.id)
    game.dealCombatDamage()
    game.drain()
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)
  })

  it('15. Georgiou, Terran Emperor: prevents losing for 0 or less life; end step loses 3, draws 1, and creates ten 1/1 red Officers if life <= 0', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Georgiou, Terran Emperor', 'georgiou')
    putInZone(game, 1, 'mainDeck', 'Swamp', 'lib-1')
    putInZone(game, 1, 'mainDeck', 'Swamp', 'lib-2')

    // At 5 life -> loses 3 (to 2), draws 1, does NOT create tokens
    game.seats[0].lifeTotal = 5
    game.step('postcombatMain', 1)
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(2)
    expect(game.tokens(1, 'Officer')).toHaveLength(0)

    // At 2 life -> loses 3 (to -1), does NOT lose game, draws 1, creates 10 1/1 red Officer tokens
    game.step('postcombatMain', 1)
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(-1)
    performStateBasedActions(game.seats, game.state)
    expect(game.seats[0].isEliminated).toBeFalsy()
    expect(game.tokens(1, 'Officer')).toHaveLength(10)

    // Negative check: once Georgiou leaves, 0 or less life eliminates seat 1 on SBA
    game.kill('georgiou')
    performStateBasedActions(game.seats, game.state)
    expect(game.seats[0].isEliminated).toBe(true)
  })

  it('16. Ghost of Illyria: flying; ETB exiles up to one other target nonland permanent you control and returns it at next end step', () => {
    const game = familyTable(cards) as any
    const ring = game.put(1, 'Sol Ring', 'my-ring')
    const land = game.put(1, 'Plains', 'my-land')
    expect(land).toBeDefined()

    // Exile nonland artifact (Sol Ring), returns at next end step
    game.run('Ghost of Illyria', {}, {}, [ring.id])
    const ghost = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Ghost of Illyria')
    expect(derived(game, ghost).keywords).toContain('Flying')
    expect(game.zone(1, 'exileCards')).toContain(ring.id)

    game.step('postcombatMain', 1)
    game.drain()
    expect(game.seatOf(ring.id)).toBe(1)

    // Land cannot be targeted: casting with only a land lets you choose 0 targets ("up to one")
    game.state.step = 'precombatMain'
    game.mana()
    const cast2 = game.castRaw(1, 'Ghost of Illyria', 'ghost-2')
    expect(cast2.ok, cast2.error).toBe(true)
    game.trigger(cast2.events ?? [])
    game.drain([[]])
    expect(game.seatOf(land.id)).toBe(1)
  })

  it('17. Giant Space Amoeba: flying; attacks gives target defending creature -3/-0 until EOT and creates a token copy of itself', () => {
    const game = familyTable(cards) as any
    const amoeba = game.put(1, 'Giant Space Amoeba', 'amoeba')
    const oppGiant = game.put(2, 'Hill Giant', 'opp-giant') // 3/3
    expect(derived(game, amoeba).keywords).toContain('Flying')

    game.attack(amoeba.id)
    game.drain([oppGiant.id])
    expect(derived(game, oppGiant).power).toBe(0)
    expect(derived(game, oppGiant).toughness).toBe(3)
    const copies = game.tokens(1, 'Giant Space Amoeba')
    expect(copies).toHaveLength(1)
    expect(derived(game, copies[0]).power).toBe(3)
    expect(derived(game, copies[0]).keywords).toContain('Flying')
  })

  it('18. Gnarling Targ: trample; whenever you attack, Klingons and Warriors you control get +2/+0 and trample until EOT (once per creature)', () => {
    const game = familyTable(cards) as any
    const targ = game.put(1, 'Gnarling Targ', 'targ') // Boar 4/5
    const klingonWarrior = game.put(1, 'Gagh Slinger', 'kw') // Klingon Warrior 3/2
    const warrior = game.put(1, 'Reassembling Skeleton', 'w') // Skeleton Warrior 1/1
    const klingon = game.put(1, 'Storied Veteran', 'k') // Klingon Advisor
    const bear = game.put(1, 'Grizzly Bears', 'bear') // Bear 2/2
    expect(derived(game, targ).keywords).toContain('Trample')

    game.attack(targ.id)
    game.drain()

    // Klingon Warrior gets +2/+0 ONCE (5/2, NOT 7/2!) and Trample
    expect(derived(game, klingonWarrior).power).toBe(5)
    expect(derived(game, klingonWarrior).toughness).toBe(2)
    expect(derived(game, klingonWarrior).keywords).toContain('Trample')
    // Pure Warrior and pure Klingon also buffed
    expect(derived(game, warrior).power).toBe(3)
    expect(derived(game, warrior).keywords).toContain('Trample')
    expect(derived(game, klingon).keywords).toContain('Trample')
    // Non-Klingon non-Warrior (Bear, Targ) NOT buffed
    expect(derived(game, bear).power).toBe(2)
    expect(derived(game, bear).keywords).not.toContain('Trample')
    expect(derived(game, targ).power).toBe(4)
  })

  it('19. Gowron, Eager for Battle: +1/+1 counter when another creature dies; sac another creature for trample, plus draw & lose 1 life if Klingon', () => {
    const game = familyTable(cards) as any
    const gowron = game.put(1, 'Gowron, Eager for Battle', 'gowron')
    const bear = game.put(1, 'Grizzly Bears', 'bear')
    const klingon = game.put(1, 'Storied Veteran', 'klingon')
    putInZone(game, 1, 'mainDeck', 'Swamp', 'lib-1')

    // Sacrifice non-Klingon: trample + dies trigger (+1/+1 counter), NO draw or life loss
    const lifeBefore = game.seats[0].lifeTotal
    const handBefore = game.seats[0].handCards.length
    game.act(gowron.id, { index: 0, costPayments: [{ cardIds: [bear.id] }] })
    expect(derived(game, gowron).keywords).toContain('Trample')
    expect(gowron.plusOneCounters).toBe(1)
    expect(game.seats[0].lifeTotal).toBe(lifeBefore)
    expect(game.seats[0].handCards.length).toBe(handBefore)

    // Sacrifice a Klingon: trample + dies trigger (+1/+1 counter) + draw 1 & lose 1 life
    game.act(gowron.id, { index: 0, costPayments: [{ cardIds: [klingon.id] }] })
    expect(gowron.plusOneCounters).toBe(2)
    expect(game.seats[0].lifeTotal).toBe(lifeBefore - 1)
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)

    // Negative check: cannot sacrifice Gowron itself
    const selfFail = game.activate(gowron.id, { index: 0, costPayments: [{ cardIds: [gowron.id] }] })
    expect(selfFail.ok).toBe(false)
  })

  it('20. Grand Nagus Zek: +1/+1 per Treasure you control; creates a Treasure when another creature dies, only once each turn', () => {
    const game = familyTable(cards) as any
    const zek = game.put(1, 'Grand Nagus Zek', 'zek') // 1/1
    const b1 = game.put(2, 'Grizzly Bears', 'b1')
    const b2 = game.put(2, 'Grizzly Bears', 'b2')

    expect(derived(game, zek).power).toBe(1)
    expect(derived(game, zek).toughness).toBe(1)

    // First death this turn -> creates 1 Treasure -> Zek becomes 2/2
    game.kill(b1.id)
    game.drain()
    expect(game.tokens(1, 'Treasure')).toHaveLength(1)
    expect(derived(game, zek).power).toBe(2)
    expect(derived(game, zek).toughness).toBe(2)

    // Second death this turn -> does NOT trigger (once each turn)
    game.kill(b2.id)
    expect(game.state.stack).toHaveLength(0)
    expect(game.tokens(1, 'Treasure')).toHaveLength(1)
  })

  it('21. Gray and Adira, Forever Joined: intervening-if noncreature spell cast this turn creates nonlegendary hasty copy sacrificed at next end step', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Gray and Adira, Forever Joined', 'ga')
    const isamaru = game.put(1, 'Isamaru, Hound of Konda', 'isamaru') // Legendary 2/2

    // Without casting a noncreature spell this turn -> does NOT trigger at beginning of combat
    game.step('precombatMain', 1)
    expect(game.state.stack).toHaveLength(0)

    // Cast a noncreature spell (Shock targeting opponent), then advance to beginning of combat
    game.state.step = 'precombatMain'
    game.run('Shock', { targetSeatId: 2 })
    game.step('precombatMain', 1)
    expect(game.state.stack).toHaveLength(1)
    game.drain([isamaru.id])

    const copy = game.tokens(1, 'Isamaru, Hound of Konda')[0]
    expect(copy).toBeDefined()
    const ch = derived(game, copy)
    expect(ch.typeLine).not.toContain('Legendary')
    expect(ch.keywords).toContain('Haste')

    // Sacrificed at the beginning of the next end step
    game.step('postcombatMain', 1)
    game.drain()
    expect(game.find(copy.id)).toBeUndefined()
  })

  it('22. Grilka, Widowed Warrior: threatens opponent creature with trample, haste, and combat-damage tapped Treasure trigger until EOT', () => {
    const game = familyTable(cards) as any
    const oppGiant = game.put(2, 'Hill Giant', 'opp-giant') // 3/3
    oppGiant.rotation = 90

    game.run('Grilka, Widowed Warrior', {}, {}, [oppGiant.id])
    expect(game.seatOf(oppGiant.id)).toBe(1)
    expect(oppGiant.rotation).toBe(0)
    const ch = derived(game, oppGiant)
    expect(ch.keywords).toContain('Trample')
    expect(ch.keywords).toContain('Haste')

    // Attack with stolen Hill Giant -> deals 3 combat damage -> creates 3 tapped Treasure tokens
    game.attack(oppGiant.id)
    game.dealCombatDamage()
    game.drain()
    const treasures = game.tokens(1, 'Treasure')
    expect(treasures).toHaveLength(3)
    expect(treasures.every((t: any) => t.rotation === 90)).toBe(true)

    // Control returns at end of turn
    advanceFullTurn(game)
    expect(game.seatOf(oppGiant.id)).toBe(2)
  })

  it('23. Guinan, Ancient Advisor: puts +1/+1 counter on each creature that entered this turn; draws if 2+ counters were put this way', () => {
    const game = familyTable(cards) as any
    const guinan = game.put(1, 'Guinan, Ancient Advisor', 'guinan')
    guinan.enteredTurnNumber = 0 // entered earlier turn
    const oldBear = game.put(1, 'Grizzly Bears', 'old-bear')
    oldBear.enteredTurnNumber = 0
    const newBear1 = game.put(1, 'Grizzly Bears', 'new-bear-1')
    newBear1.enteredTurnNumber = game.state.turnNumber
    putInZone(game, 1, 'mainDeck', 'Plains', 'lib-1')
    putInZone(game, 1, 'mainDeck', 'Plains', 'lib-2')

    // Only 1 creature entered this turn -> puts 1 counter on newBear1, does NOT draw
    const hand0 = game.seats[0].handCards.length
    game.act(guinan.id, { index: 0 })
    expect(newBear1.plusOneCounters).toBe(1)
    expect(oldBear.plusOneCounters ?? 0).toBe(0)
    expect(game.seats[0].handCards.length).toBe(hand0)

    // With 2 creatures that entered this turn -> puts 2 counters total -> draws a card
    guinan.rotation = 0
    const newBear2 = game.put(1, 'Grizzly Bears', 'new-bear-2')
    newBear2.enteredTurnNumber = game.state.turnNumber
    game.act(guinan.id, { index: 0 })
    expect(newBear1.plusOneCounters).toBe(2)
    expect(newBear2.plusOneCounters).toBe(1)
    expect(game.seats[0].handCards.length).toBe(hand0 + 1)
  })

  it('24. Gul Dukat, Colonial Prefect: menace; at each end step each opponent loses life equal to life lost this turn and you gain life equal to total lost', () => {
    const game = familyTable(cards) as any
    const dukat = game.put(1, 'Gul Dukat, Colonial Prefect', 'dukat')
    expect(derived(game, dukat).keywords).toContain('Menace')

    // Opponent takes 2 damage from Shock this turn
    const life1Before = game.seats[0].lifeTotal
    const life2Before = game.seats[1].lifeTotal
    game.run('Shock', { targetSeatId: 2 })
    expect(game.seats[1].lifeTotal).toBe(life2Before - 2)

    // At end step, opponent loses another 2 life and you gain 2 life
    game.step('postcombatMain', 1)
    game.drain()
    expect(game.seats[1].lifeTotal).toBe(life2Before - 4)
    expect(game.seats[0].lifeTotal).toBe(life1Before + 2)

    // On opponent's turn when opponent lost 0 life -> neither life total changes
    advanceFullTurn(game)
    const life1Mid = game.seats[0].lifeTotal
    const life2Mid = game.seats[1].lifeTotal
    game.step('postcombatMain', 2)
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(life1Mid)
    expect(game.seats[1].lifeTotal).toBe(life2Mid)
  })

  it('25. Gwyndala, the Progeny: ETB creates Neuroflux Heirloom attached to her; {2} makes Equipment tokens copy target Equipment until EOT', () => {
    const game = familyTable(cards) as any
    const splitter = game.put(1, 'Bonesplitter', 'splitter') // Equipped creature gets +2/+0

    game.run('Gwyndala, the Progeny')
    const gwyndala = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Gwyndala, the Progeny')
    const heirloom = game.tokens(1, 'Neuroflux Heirloom')[0]
    expect(heirloom).toBeDefined()
    expect(heirloom.attachedToCardId).toBe(gwyndala.id)
    // Equipped with Neuroflux Heirloom (+1/+1) -> Gwyndala is 2/2
    expect(derived(game, gwyndala).power).toBe(2)
    expect(derived(game, gwyndala).toughness).toBe(2)

    // {2}: Each Equipment token you control becomes a copy of Bonesplitter (+2/+0) until EOT -> Gwyndala becomes 3/1
    game.act(gwyndala.id, { index: 0, targetCardId: splitter.id })
    expect(heirloom.name).toBe('Bonesplitter')
    expect(derived(game, gwyndala).power).toBe(3)
    expect(derived(game, gwyndala).toughness).toBe(1)

    // Reverts at end of turn -> back to Neuroflux Heirloom (+1/+1) -> 2/2
    advanceFullTurn(game)
    expect(heirloom.name).toBe('Neuroflux Heirloom')
    expect(derived(game, gwyndala).power).toBe(2)
    expect(derived(game, gwyndala).toughness).toBe(2)
  })

  it('26. Hemmer, Fixing What Is Broken: Spacecraft you control have hexproof during your turn; loots when Hemmer becomes tapped', () => {
    const game = familyTable(cards) as any
    const hemmer = game.put(1, 'Hemmer, Fixing What Is Broken', 'hemmer')
    const ship = game.put(1, 'Lumen-Class Frigate', 'ship')
    putInZone(game, 1, 'mainDeck', 'Island', 'lib-1')
    putInZone(game, 1, 'handCards', 'Plains', 'hand-1')

    // During your turn: ship has hexproof; opponent cannot Disenchant it
    game.state.activeSeatId = 1
    expect(derived(game, ship).keywords).toContain('Hexproof')
    const blocked = game.cast('Disenchant', { targetCardId: ship.id }, {}, 2)
    expect(blocked.ok).toBe(false)

    // During opponent's turn: ship does NOT have hexproof; opponent can Disenchant it
    game.state.activeSeatId = 2
    expect(derived(game, ship).keywords).not.toContain('Hexproof')
    const allowed = game.cast('Disenchant', { targetCardId: ship.id }, {}, 2)
    expect(allowed.ok, allowed.error).toBe(true)
    game.drain()

    // When Hemmer becomes tapped -> draw 1, then discard 1
    game.state.activeSeatId = 1
    game.attack(hemmer.id)
    game.drain(['hand-1'])
    expect(game.zone(1, 'handCards')).toContain('lib-1')
    expect(game.zone(1, 'graveyardCards')).toContain('hand-1')
  })

  it('27. Holo-Engineer: ETB creates 3/3 colorless Illusion artifact creature token; replaces ALL tokens created under your control with 3/3 Illusions', () => {
    const game = familyTable(cards) as any
    game.run('Holo-Engineer')
    const illusions1 = game.tokens(1, 'Illusion')
    expect(illusions1).toHaveLength(1)
    expect(illusions1[0].power).toBe('3')
    expect(illusions1[0].toughness).toBe('3')
    expect(illusions1[0].type_line).toContain('Artifact Creature')
    expect(illusions1[0].colors).toEqual([])

    // Casting Raise the Alarm (normally two 1/1 white Soldiers) creates two 3/3 colorless Illusion artifact creatures instead
    game.run('Raise the Alarm')
    expect(game.tokens(1, 'Soldier')).toHaveLength(0)
    expect(game.tokens(1, 'Illusion')).toHaveLength(3)

    // Opponent creating tokens is NOT affected
    const oppCast = game.cast('Raise the Alarm', {}, {}, 2)
    expect(oppCast.ok, oppCast.error).toBe(true)
    game.trigger(oppCast.events ?? [])
    game.drain()
    expect(game.tokens(2, 'Soldier')).toHaveLength(2)
    expect(game.tokens(2, 'Illusion')).toHaveLength(0)
  })

  it('28. Hologram Janeway: triggers when you attack while creatures you control have total power 8+, and does not re-check on resolution', () => {
    const game = familyTable(cards) as any
    const janeway = game.put(1, 'Hologram Janeway', 'janeway') // 3/3
    const bear = game.put(1, 'Grizzly Bears', 'bear') // 2/2 -> total 5 < 8

    // Total power 5 < 8 -> does NOT trigger
    game.attack(janeway.id)
    expect(game.state.stack).toHaveLength(0)

    // Add Hill Giant (3/3) -> total power 8 >= 8 -> triggers even if only Janeway attacks!
    const giant = game.put(1, 'Hill Giant', 'giant')
    janeway.rotation = 0
    game.attack(janeway.id)
    expect(game.state.stack).toHaveLength(1)
    // "while ..." is NOT an intervening-if: killing Hill Giant before resolution does NOT prevent resolution!
    game.kill(giant.id)
    game.drain([bear.id])
    expect(bear.plusOneCounters).toBe(1)
  })

  it('29. Hologram Stalker: ETB returns target permanent card from your graveyard to hand; creates 3/3 Illusion when a card leaves your graveyard (once per turn)', () => {
    const game = familyTable(cards) as any
    const gyBear = putInZone(game, 1, 'graveyardCards', 'Grizzly Bears', 'gy-bear')
    const gyShock = putInZone(game, 1, 'graveyardCards', 'Shock', 'gy-shock')
    putInZone(game, 1, 'graveyardCards', 'Hill Giant', 'gy-giant')

    // Cast Hologram Stalker -> ETB returns gy-bear (cannot target nonpermanent gy-shock) -> triggers leaves-graveyard -> 3/3 Illusion
    game.run('Hologram Stalker', {}, {}, [gyBear.id])
    expect(game.zone(1, 'handCards')).toContain(gyBear.id)
    expect(game.zone(1, 'graveyardCards')).toContain(gyShock.id)
    const illusions = game.tokens(1, 'Illusion')
    expect(illusions).toHaveLength(1)
    expect(Number(illusions[0].power)).toBe(3)
    expect(Number(illusions[0].toughness)).toBe(3)
    expect(illusions[0].type_line).toContain('Artifact Creature')

    // Second card leaving your graveyard the same turn does NOT trigger (once each turn)
    game.run('Reanimate', { targetCardId: 'gy-giant' })
    expect(game.tokens(1, 'Illusion')).toHaveLength(1)

    // Next turn, a card leaving your graveyard triggers again
    advanceFullTurn(game)
    advanceFullTurn(game)
    game.state.step = 'precombatMain'
    const gyBear2 = putInZone(game, 1, 'graveyardCards', 'Grizzly Bears', 'gy-bear-2')
    game.mana()
    const re2 = game.castRaw(1, 'Reanimate', 'reanimate-2', { targetCardId: gyBear2.id })
    expect(re2.ok, re2.error).toBe(true)
    game.trigger(re2.events ?? [])
    game.drain()
    expect(game.tokens(1, 'Illusion')).toHaveLength(2)
  })

  it('Sanity check: all 29 P03 card definitions loaded from stored definitions', () => {
    for (const name of P03_NAMES) {
      const card = cards.get(name)
      expect(card, `missing catalog card ${name}`).toBeDefined()
      const def = getCardSpellDefinition(card)
      expect(def, `missing spell definition for ${name}`).toBeTruthy()
    }
  })
})
