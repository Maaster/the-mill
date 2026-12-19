// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { createPromptDialog } from '../src/ui/prompt-dialog.ts'
import { chooseTargetGroupAsync, type TargetGroupChoice } from '../src/features/target-group-prompt.ts'

describe('HTML prompt dialog (src/ui/prompt-dialog.ts)', () => {
  it('resolves confirm dialogs for Yes, No, and Cancel', async () => {
    document.body.innerHTML = ''
    const dialog = createPromptDialog(document)

    const p1 = dialog.confirm('Play land', 'Pay 2 life to enter untapped?')
    expect(dialog.isOpen).toBe(true)
    document.querySelector<HTMLButtonElement>('[data-testid="prompt-confirm"]')!.click()
    expect(await p1).toBe(true)
    expect(dialog.isOpen).toBe(false)

    const p2 = dialog.confirm('Play land', 'Pay 2 life?')
    document.querySelector<HTMLButtonElement>('[data-testid="prompt-decline"]')!.click()
    expect(await p2).toBe(false)

    const p3 = dialog.confirm('Play land', 'Pay 2 life?')
    document.querySelector<HTMLButtonElement>('[data-testid="prompt-cancel"]')!.click()
    expect(await p3).toBe(false)
  })

  it('resolves chooseOne with option index, noneLabel (-1), and cancel (null)', async () => {
    document.body.innerHTML = ''
    const dialog = createPromptDialog(document)

    const p1 = dialog.chooseOne('Cast MDFC', 'Choose a face', ['Magik — {1}{B}{R}', 'Darkchild — {3}{B}{R}'])
    const btns = document.querySelectorAll<HTMLButtonElement>('[data-testid="prompt-option"]')
    expect(btns).toHaveLength(2)
    btns[1].click()
    expect(await p1).toBe(1)

    const p2 = dialog.chooseOne('Target', 'Optional target', ['Bear'], { noneLabel: 'No target' })
    document.querySelector<HTMLButtonElement>('[data-testid="prompt-option-none"]')!.click()
    expect(await p2).toBe(-1)

    const p3 = dialog.chooseOne('Target', 'Required target', ['Bear'])
    document.querySelector<HTMLButtonElement>('[data-testid="prompt-cancel"]')!.click()
    expect(await p3).toBeNull()
  })

  it('enforces min/max bounds in chooseMany', async () => {
    document.body.innerHTML = ''
    const dialog = createPromptDialog(document)

    const p = dialog.chooseMany('Common Goal', 'Choose 1 to 2 creatures', ['Bear', 'Elf', 'Spider'], { min: 1, max: 2 })
    const submit = document.querySelector<HTMLButtonElement>('[data-testid="prompt-confirm"]')!
    const boxes = [...document.querySelectorAll<HTMLInputElement>('[data-testid="prompt-dialog"] input[type="checkbox"]')]
    expect(submit.disabled).toBe(true)

    boxes[0].checked = true
    boxes[0].dispatchEvent(new Event('change'))
    expect(submit.disabled).toBe(false)

    // Checking 3 exceeds max=2 -> disabled
    boxes[1].checked = true
    boxes[2].checked = true
    boxes[2].dispatchEvent(new Event('change'))
    expect(submit.disabled).toBe(true)

    // Unchecking 3rd -> 2 selected -> enabled
    boxes[2].checked = false
    boxes[2].dispatchEvent(new Event('change'))
    expect(submit.disabled).toBe(false)

    submit.click()
    expect(await p).toEqual([0, 1])
  })

  it('validates shares >= 1 and exact sum in divide', async () => {
    document.body.innerHTML = ''
    const dialog = createPromptDialog(document)

    const p = dialog.divide('Forked Bolt', 'Divide 2 damage', ['Bear — Bob', 'Bob'], 2)
    const submit = document.querySelector<HTMLButtonElement>('[data-testid="prompt-confirm"]')!
    const inputs = [...document.querySelectorAll<HTMLInputElement>('[data-testid="prompt-dialog"] input[type="number"]')]
    expect(inputs.map((i) => i.value)).toEqual(['1', '1'])
    expect(submit.disabled).toBe(false)

    // 0 share -> invalid
    inputs[0].value = '0'
    inputs[0].dispatchEvent(new Event('input'))
    expect(submit.disabled).toBe(true)

    // Sum too high -> invalid
    inputs[0].value = '2'
    inputs[0].dispatchEvent(new Event('input'))
    expect(submit.disabled).toBe(true)

    // Valid split 1 + 1
    inputs[0].value = '1'
    inputs[0].dispatchEvent(new Event('input'))
    expect(submit.disabled).toBe(false)
    submit.click()
    expect(await p).toEqual([1, 1])
  })

  it('drives chooseTargetGroupAsync through chooseMany and divide', async () => {
    document.body.innerHTML = ''
    const dialog = createPromptDialog(document)
    const choice: TargetGroupChoice = {
      index: 0,
      total: 1,
      min: 1,
      max: 2,
      listKey: 'cardIds',
      divideAmount: 3,
      candidates: [
        { name: 'Grizzly Bears', seatId: 2, value: { cardId: 'b1' } },
        { name: 'Bob', seatId: 2, value: { seatId: 2 } },
      ],
    }

    const promise = chooseTargetGroupAsync(choice, 'Arc Lightning', (id) => `Seat ${id}`, dialog)
    const boxes = [...document.querySelectorAll<HTMLInputElement>('[data-testid="prompt-dialog"] input[type="checkbox"]')]
    boxes[0].checked = true
    boxes[1].checked = true
    boxes[1].dispatchEvent(new Event('change'))
    document.querySelector<HTMLButtonElement>('[data-testid="prompt-confirm"]')!.click()

    // Wait a microtask for divide dialog to open
    await Promise.resolve()
    const numInputs = [...document.querySelectorAll<HTMLInputElement>('[data-testid="prompt-dialog"] input[type="number"]')]
    expect(numInputs).toHaveLength(2)
    expect(numInputs.map((i) => i.value)).toEqual(['2', '1'])
    document.querySelector<HTMLButtonElement>('[data-testid="prompt-confirm"]')!.click()

    expect(await promise).toEqual({
      cardIds: ['b1'],
      seatIds: [2],
      divisions: [2, 1],
    })
  })
})
