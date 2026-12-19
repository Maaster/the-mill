// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mountApp } from '../src/app-shell.ts'
import { bindBoardstateExportButton } from '../src/features/boardstate-export.ts'

describe('Boardstate export UI (#381)', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>'
    mountApp()
  })

  it('renders the Export boardstate button in the Table drawer and downloads the snapshot on click', async () => {
    const button = document.querySelector<HTMLButtonElement>('#export-boardstate')
    expect(button).not.toBeNull()
    expect(button?.textContent).toContain('Export boardstate')

    const clickedDownloads: Array<{ href: string; download: string }> = []
    const origCreateElement = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string, options?: ElementCreationOptions) => {
      const el = origCreateElement(tagName, options)
      if (tagName.toLowerCase() === 'a') {
        vi.spyOn(el as HTMLAnchorElement, 'click').mockImplementation(() => {
          clickedDownloads.push({
            href: (el as HTMLAnchorElement).href,
            download: (el as HTMLAnchorElement).download,
          })
        })
      }
      return el
    })

    const createObjectURL = vi.fn(() => 'blob:mock-boardstate')
    const revokeObjectURL = vi.fn()
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ format: 'the-mill-boardstate-export' }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'X-Boardstate-Filename': 'mtg-boardstate-t3-2026-12-17T14-00-00-000Z.json',
      },
    }))
    const showTableNotice = vi.fn()

    bindBoardstateExportButton({
      button: button!,
      frontendVersion: '0.23.0',
      isConnected: () => true,
      showTableNotice,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      urlRef: { createObjectURL, revokeObjectURL },
    })

    button!.click()
    await vi.waitFor(() => {
      expect(showTableNotice).toHaveBeenCalledTimes(1)
    })

    expect(fetchImpl).toHaveBeenCalledWith(
      '/api/boardstate/export?frontendVersion=0.23.0',
      expect.objectContaining({ method: 'GET', cache: 'no-store' }),
    )
    expect(createObjectURL).toHaveBeenCalledTimes(1)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-boardstate')
    expect(clickedDownloads).toEqual([
      {
        href: 'blob:mock-boardstate',
        download: 'mtg-boardstate-t3-2026-12-17T14-00-00-000Z.json',
      },
    ])
    expect(showTableNotice).toHaveBeenCalledWith(
      'Exported boardstate (mtg-boardstate-t3-2026-12-17T14-00-00-000Z.json).',
      'success',
    )
    expect(button!.disabled).toBe(false)
    expect(button!.textContent).toBe('Export boardstate')
  })

  it('shows an error notice when disconnected or when the export endpoint fails', async () => {
    const button = document.querySelector<HTMLButtonElement>('#export-boardstate')!
    const showTableNotice = vi.fn()
    let connected = false
    const fetchImpl = vi.fn(async () => new Response('Server error', { status: 500 }))

    bindBoardstateExportButton({
      button,
      frontendVersion: '0.23.0',
      isConnected: () => connected,
      showTableNotice,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      urlRef: { createObjectURL: vi.fn(), revokeObjectURL: vi.fn() },
    })

    button.click()
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(showTableNotice).toHaveBeenCalledWith(
      'Connect to the table server before exporting the boardstate.',
      'error',
    )

    connected = true
    button.click()
    await vi.waitFor(() => {
      expect(showTableNotice).toHaveBeenCalledTimes(2)
    })
    expect(showTableNotice).toHaveBeenLastCalledWith('Export failed (HTTP 500).', 'error')
    expect(button.disabled).toBe(false)
    expect(button.textContent).toBe('Export boardstate')
  })
})
