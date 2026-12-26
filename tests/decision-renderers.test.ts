// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import {
  createChoiceButton,
  createEffectDecisionControls,
  PENDING_KEYWORD_CHOICE_RENDERERS,
} from '../src/features/decision-renderers.ts'
import { analyzeSpellCostFlags } from '../src/features/spell-cast-costs.ts'
import { populateSpellCastCostControls } from '../src/features/spell-cast-cost-controls.ts'

describe('effect decision renderers', () => {
  it('submits yes or no for optional effects', () => {
    const chosen: unknown[] = []
    const [yes, no] = createEffectDecisionControls({
      type: 'yesNo', chooserSeatId: 1, prompt: 'You may gain 3 life.', yesLabel: 'Gain 3 life', noLabel: 'Decline',
    }, (selection) => chosen.push(selection), false)
    expect([yes.textContent, no.textContent]).toEqual(['Gain 3 life', 'Decline'])
    yes.click()
    no.click()
    expect(chosen).toEqual([{ value: 'yes' }, { value: 'no' }])
  })

  it('submits a single object directly and several objects after confirming', () => {
    const options = [
      { id: 'a', name: 'Bear', seatId: 1 },
      { id: 'b', name: 'Golem', seatId: 1 },
      { id: 'c', name: 'Elf', seatId: 2 },
    ]
    const single: unknown[] = []
    const singleButtons = createEffectDecisionControls({
      type: 'chooseObjects', chooserSeatId: 1, prompt: 'Choose one.', min: 1, max: 1, options,
    }, (selection) => single.push(selection), false)
    singleButtons[1].click()
    expect(single).toEqual([{ value: 'b' }])

    const multiple: unknown[] = []
    const controls = createEffectDecisionControls({
      type: 'chooseObjects', chooserSeatId: 1, prompt: 'Choose two.', min: 2, max: 2, options,
    }, (selection) => multiple.push(selection), false) as HTMLButtonElement[]
    const confirm = controls.at(-1)!
    expect(confirm.disabled).toBe(true)
    controls[0].click()
    controls[2].click()
    controls[1].click() // a third selection is ignored at the maximum
    expect(controls[1].getAttribute('aria-pressed')).toBe('false')
    expect(confirm.disabled).toBe(false)
    confirm.click()
    expect(multiple).toEqual([{ values: ['a', 'c'] }])
  })

  it('disables every control while a choice is being applied', () => {
    const controls = createEffectDecisionControls({
      type: 'chooseMode', chooserSeatId: 1, prompt: 'Choose one.', min: 1, max: 1,
      options: [{ value: '0', label: 'Draw' }, { value: '1', label: 'Gain life' }],
    }, () => {}, true) as HTMLButtonElement[]
    expect(controls.map((control) => control.disabled)).toEqual([true, true])
  })
})

describe('more effect decision renderers', () => {
  it('offers players, with an optional "nobody"', () => {
    const chosen: unknown[] = []
    const controls = createEffectDecisionControls({ type: 'choosePlayer', chooserSeatId: 1, prompt: 'p',
      optional: true, options: [{ seatId: 2, name: 'Alex' }, { seatId: 3, name: 'Sam' }] },
    (selection) => chosen.push(selection), false)
    expect(controls.map((control) => control.textContent)).toEqual(['Alex', 'Sam', 'Choose nobody'])
    ;(controls[1] as HTMLButtonElement).click()
    ;(controls[2] as HTMLButtonElement).click()
    expect(chosen).toEqual([{ value: '3' }, { value: 'none' }])
  })

  it('orders every card before confirming', () => {
    const chosen: unknown[] = []
    const controls = createEffectDecisionControls({ type: 'orderObjects', chooserSeatId: 1, prompt: 'p',
      options: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }] }, (selection) => chosen.push(selection),
    false) as HTMLButtonElement[]
    const confirm = controls.at(-1)!
    controls[1].click()
    expect(confirm.disabled).toBe(true)
    controls[0].click()
    confirm.click()
    expect(chosen).toEqual([{ values: ['b', 'a'] }])
  })

  it('divides a total and confirms only when it adds up', () => {
    const chosen: unknown[] = []
    const controls = createEffectDecisionControls({ type: 'distribute', chooserSeatId: 1, prompt: 'p', total: 4,
      minEach: 1, options: [{ value: 'card:a', label: 'A' }, { value: 'seat:2', label: 'Alex' }] },
    (selection) => chosen.push(selection), false)
    const inputs = controls.map((control) => control.querySelector('input')).filter(Boolean) as HTMLInputElement[]
    const confirm = controls.at(-1) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    inputs[0].value = '3'
    inputs[0].dispatchEvent(new Event('input'))
    expect(confirm.disabled).toBe(false)
    confirm.click()
    expect(chosen).toEqual([{ distribution: { 'card:a': 3, 'seat:2': 1 } }])
  })

  it('disables paying when the cost cannot be paid', () => {
    const [pay, decline] = createEffectDecisionControls({ type: 'payCost', chooserSeatId: 1, prompt: 'p',
      mana: { generic: 2 }, canPay: false, payLabel: 'Pay {2}', declineLabel: 'Decline' }, () => {}, false) as
      HTMLButtonElement[]
    expect([pay.disabled, decline.disabled]).toEqual([true, false])
  })

  it('offers one button per way to pay a hybrid cost', () => {
    const chosen: unknown[] = []
    const buttons = createEffectDecisionControls({ type: 'payCost', chooserSeatId: 1, prompt: 'p',
      mana: { hybrid: [['white', 'black']] }, canPay: true, payLabel: 'Pay', declineLabel: 'Decline',
      ways: [{ value: 'white', label: 'Pay {W}' }, { value: 'black', label: 'Pay {B}' }] },
    (selection) => chosen.push(selection), false) as HTMLButtonElement[]
    expect(buttons.map((button) => button.textContent)).toEqual(['Pay {W}', 'Pay {B}', 'Decline'])
    buttons[1].click()
    expect(chosen).toEqual([{ value: 'black' }])
  })

  it('submits a chosen number and option', () => {
    const chosen: unknown[] = []
    const [input, confirm] = createEffectDecisionControls({ type: 'chooseNumber', chooserSeatId: 1, prompt: 'p',
      min: 0, max: 5 }, (selection) => chosen.push(selection), false) as [HTMLInputElement, HTMLButtonElement]
    input.value = '4'
    confirm.click()
    const [green] = createEffectDecisionControls({ type: 'chooseOption', chooserSeatId: 1, prompt: 'p',
      options: [{ value: 'G', label: 'Green' }] }, (selection) => chosen.push(selection), false) as HTMLButtonElement[]
    green.click()
    expect(chosen).toEqual([{ value: '4' }, { value: 'G' }])
  })

  it('names a suggested card or any typed name', () => {
    const chosen: unknown[] = []
    const [wrapper] = createEffectDecisionControls({ type: 'chooseName', chooserSeatId: 1,
      prompt: 'p', nameKind: 'cardName', excludeLandNames: true, suggestions: ['Lightning Bolt'] },
    (selection) => chosen.push(selection), false) as [HTMLDivElement]
    const buttons = Array.from(wrapper.querySelectorAll('button'))
    const suggestion = buttons.find((b) => b.textContent === 'Lightning Bolt')!
    const confirm = buttons.find((b) => b.textContent === 'Choose this name')!
    const input = wrapper.querySelector('input')!
    suggestion.click()
    confirm.click()
    input.value = '  Counterspell '
    confirm.click()
    expect(chosen).toEqual([{ value: 'Lightning Bolt' }, { value: 'Counterspell' }])
  })

  it('queries /api/cards/search?query= and enforces creature and artifact cardNameFilters', async () => {
    vi.useFakeTimers()
    const fetchSpy = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        cards: [
          { name: 'Grizzly Bears', type_line: 'Creature — Bear', imageUrl: '/bear.jpg' },
          { name: 'Sol Ring', type_line: 'Artifact', imageUrl: '/ring.jpg' },
          { name: 'Lightning Bolt', type_line: 'Instant', imageUrl: '/bolt.jpg' },
        ],
      }),
    }))
    vi.stubGlobal('fetch', fetchSpy)
    try {
      const chosen: unknown[] = []
      const [creaturePicker] = createEffectDecisionControls({
        type: 'chooseName',
        chooserSeatId: 1,
        prompt: 'Choose a creature card name.',
        nameKind: 'cardName',
        excludeLandNames: false,
        cardNameFilter: 'creature',
        suggestions: [],
      }, (selection) => chosen.push(selection), false) as [HTMLDivElement]
      const input = creaturePicker.querySelector('input')!
      input.value = 'ri'
      input.dispatchEvent(new Event('input'))
      await vi.advanceTimersByTimeAsync(200)
      expect(fetchSpy).toHaveBeenCalledWith('/api/cards/search?query=ri')
      const resultButtons = Array.from(creaturePicker.querySelectorAll<HTMLButtonElement>('.card-name-search-results button'))
      expect(resultButtons.map((b) => b.textContent?.trim())).toEqual(['Grizzly Bears'])
      resultButtons[0].click()
      expect(chosen).toEqual([{ value: 'Grizzly Bears' }])

      const [artifactPicker] = createEffectDecisionControls({
        type: 'chooseName',
        chooserSeatId: 1,
        prompt: 'Choose an artifact card name.',
        nameKind: 'cardName',
        excludeLandNames: false,
        cardNameFilter: 'artifact',
        suggestions: [],
      }, () => {}, false) as [HTMLDivElement]
      const artInput = artifactPicker.querySelector('input')!
      artInput.value = 'so'
      artInput.dispatchEvent(new Event('input'))
      await vi.advanceTimersByTimeAsync(200)
      const artButtons = Array.from(artifactPicker.querySelectorAll('.card-name-search-results button'))
      expect(artButtons.map((b) => b.textContent?.trim())).toEqual(['Sol Ring'])
    } finally {
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  })

  it('exposes Fist of Suns for Commander zone casts and includes face-down creatures in Emerge selector', () => {
    const seat: any = {
      id: 1,
      occupied: true,
      isMine: true,
      canFistOfSunsAlternativeCost: true,
      battlefieldCards: [
        { id: 'fd-1', name: 'Face-down creature', type_line: 'Creature', isFlipped: true, rotation: 0 },
      ],
      handCards: [],
      graveyardCards: [],
      exileCards: [],
    }
    const turnState: any = { turnNumber: 1, rulesEnabled: true, activeSeatId: 1, prioritySeatId: 1 }
    const commanderCard: any = {
      id: 'cmd-1',
      name: 'Progenitus',
      type_line: 'Legendary Creature — Hydra Avatar',
      rulesSpell: { speed: 'sorcery' },
    }
    const cmdFlags = analyzeSpellCostFlags(commanderCard, 'commander', seat, turnState)
    expect(cmdFlags.hasFistOfSunsAlternativeCost).toBe(true)

    const emergeCard: any = {
      id: 'edf-1',
      name: 'Elder Deep-Fiend',
      type_line: 'Creature — Eldrazi Octopus',
      rulesSpell: { speed: 'instant', emergeCost: { generic: 5, blue: 2 } },
    }
    const emergeFlags = analyzeSpellCostFlags(emergeCard, 'hand', seat, turnState)
    const optionsContainer = document.createElement('div')
    const controls = populateSpellCastCostControls(
      {
        shell: { optionsContainer } as any,
        getSeats: () => [seat],
        getTurnState: () => turnState,
        ownedSeat: () => seat,
        getSeatDisplayName: () => 'Seat 1',
        getActiveCastSourceZone: () => 'hand',
        setCostPartList: () => {},
        getCostPartList: () => [],
      } as any,
      emergeCard,
      'hand',
      undefined,
      emergeFlags,
    )
    const emergeValues = Array.from(controls.emergeCreature?.options ?? []).map((o) => o.value)
    expect(emergeValues).toContain('fd-1')
  })

  it('creates choice buttons and registers the effect-decision renderer', () => {
    const chosen: unknown[] = []
    const valueBtn = createChoiceButton({ label: 'Draw', value: 'draw' }, (selection) => chosen.push(selection), false)
    const seatBtn = createChoiceButton({ label: 'Seat 2', value: '', seatId: 2 }, (selection) => chosen.push(selection), true)
    valueBtn.click()
    seatBtn.click()
    expect(chosen).toEqual([{ value: 'draw' }])
    expect(seatBtn.disabled).toBe(true)
    expect(Object.keys(PENDING_KEYWORD_CHOICE_RENDERERS)).toEqual(['effect-decision'])
  })
})
