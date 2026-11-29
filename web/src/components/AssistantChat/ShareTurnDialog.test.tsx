import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import html2canvas from 'html2canvas-pro'
import type { ApiClient } from '@/api/client'
import { HappyChatProvider } from '@/components/AssistantChat/context'
import { MAX_MARKDOWN_IMAGE_BYTES } from '@/lib/markdown-file-assets'
import { I18nProvider } from '@/lib/i18n-context'
import { ShareTurnDialog, inlineBlobImageSources } from './ShareTurnDialog'

vi.mock('html2canvas-pro', () => ({
    default: vi.fn(async () => {
        const canvas = document.createElement('canvas')
        Object.defineProperty(canvas, 'toBlob', {
            value: (callback: BlobCallback) => callback(new Blob(['png'], { type: 'image/png' })),
        })
        return canvas
    }),
}))

const renderMermaid = vi.hoisted(() => vi.fn())
vi.mock('mermaid', () => ({
    default: {
        initialize: vi.fn(),
        setParseErrorHandler: vi.fn(),
        parse: vi.fn(async () => ({ diagramType: 'flowchart-v2' })),
        render: renderMermaid,
    },
}))

const snapshots = [{
    html: `
        <div data-hapi-message-role="assistant">
            <div data-hapi-generated-media-id="generated-1" data-hapi-generated-media-file-name="fixture.zip">
                <button type="button" data-hapi-generated-media-download="true">Prepare download</button>
            </div>
        </div>
    `,
    text: 'Prepare download',
    role: 'assistant' as const,
}]

function renderDialog(getGeneratedMediaBlob: (imageId: string) => Promise<Blob>, isOpen = true) {
    return render(
        <I18nProvider>
            <ShareTurnDialog
                isOpen={isOpen}
                title="Generated file fixture"
                metadataItems={[]}
                sourceSnapshots={snapshots}
                getGeneratedMediaBlob={getGeneratedMediaBlob}
                onClose={vi.fn()}
            />
        </I18nProvider>
    )
}

afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})

it('waits for the live Mermaid diagram before preparing the shared PNG', async () => {
    let resolveDiagram!: (result: { svg: string }) => void
    renderMermaid.mockReturnValueOnce(new Promise((resolve) => { resolveDiagram = resolve }))
    const text = '```mermaid\ngraph TD\nA --> B\n```\n\n' + 'long prompt '.repeat(500)
    render(
        <I18nProvider>
            <ShareTurnDialog
                isOpen
                title="Delayed diagram"
                metadataItems={[]}
                sourceSnapshots={[{
                    html: '<div data-hapi-message-role="user"><div data-hapi-user-prompt-preview="true">Prompt preview</div></div>',
                    text,
                }]}
                onClose={vi.fn()}
            />
        </I18nProvider>
    )

    await waitFor(() => expect(renderMermaid).toHaveBeenCalled(), { timeout: 5000 })
    expect(document.querySelector('[data-mermaid-pending]')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Download' })).toBeDisabled()
    expect(document.querySelector('iframe')).toBeNull()

    await act(async () => {
        resolveDiagram({ svg: '<svg data-test-diagram="true" viewBox="0 0 20 20"></svg>' })
    })
    await waitFor(() => {
        expect(vi.mocked(html2canvas).mock.calls[0]?.[0].querySelector('[data-test-diagram]')).toBeTruthy()
        expect(screen.getByRole('button', { name: 'Download' })).toBeEnabled()
    }, { timeout: 8000 })
}, 20_000)

it('includes workspace images read asynchronously in the shared PNG', async () => {
    vi.mocked(html2canvas).mockClear()
    let resolveImage!: (result: { success: true; content: string }) => void
    const readSessionFile = vi.fn(() => new Promise((resolve) => { resolveImage = resolve }))
    const text = '![Workspace chart](images/chart.png)\n\n' + 'long prompt '.repeat(500)
    render(
        <I18nProvider>
            <HappyChatProvider value={{
                api: { readSessionFile } as unknown as ApiClient,
                sessionId: 'session-1',
                metadata: { path: '/workspace', host: 'local' },
                terminalToolDisplayMode: 'compact',
                showSessionSummaryInChat: false,
                disabled: false,
                onRefresh: () => {},
                isSyncingTail: false,
                hasMoreMessages: false,
                isLoadingMoreMessages: false,
                loadOlderMessagesPreservingScroll: async () => 'loaded',
            }}>
                <ShareTurnDialog
                    isOpen
                    title="Delayed workspace image"
                    metadataItems={[]}
                    sourceSnapshots={[{
                        html: '<div data-hapi-message-role="user"><div data-hapi-user-prompt-preview="true">Prompt preview</div></div>',
                        text,
                    }]}
                    onClose={vi.fn()}
                />
            </HappyChatProvider>
        </I18nProvider>
    )

    await waitFor(() => {
        expect(readSessionFile).toHaveBeenCalledWith('session-1', 'images/chart.png', MAX_MARKDOWN_IMAGE_BYTES)
    }, { timeout: 5000 })
    expect(document.querySelector('[data-hapi-markdown-image-loading]')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Download' })).toBeDisabled()
    expect(document.querySelector('iframe')).toBeNull()

    await act(async () => {
        resolveImage({ success: true, content: 'iVBORw0KGgo=' })
    })
    await waitFor(() => {
        const exportImage = document.querySelector('iframe')?.contentDocument?.querySelector('img')
        if (exportImage) fireEvent.load(exportImage)

        const capture = vi.mocked(html2canvas).mock.calls[0]?.[0]
        expect(capture?.querySelector('img[alt="Workspace chart"]')?.getAttribute('src')).toBe('data:image/png;base64,iVBORw0KGgo=')
    }, { timeout: 8000 })
}, 20_000)

it('renders full collapsed prompts with the same code block and directive structure as expanded prompts', async () => {
    const text = '$plan\n\n' + '```typescript\nconst answer = 42\n```\n\n' + '[Project site](https://example.com/docs)\n\n' + 'long prompt '.repeat(500)
    render(
        <I18nProvider>
            <ShareTurnDialog
                isOpen
                title="Collapsed prompt"
                metadataItems={[]}
                sourceSnapshots={[{
                    html: '<div data-hapi-message-role="user"><div data-hapi-user-prompt-preview="true">Prompt preview</div></div>',
                    text,
                }]}
                onClose={vi.fn()}
            />
        </I18nProvider>
    )

    const dialog = await screen.findByRole('dialog')
    await waitFor(() => {
        const prompt = dialog.querySelector('[data-hapi-user-prompt-preview="true"]')
        expect(prompt?.querySelector('pre [data-code-cell]')).toHaveTextContent('const answer = 42')
        expect(prompt?.querySelector('[aria-label="$plan"]')).toBeInTheDocument()
        expect(prompt?.querySelector('[href]')).toBeNull()
        expect(prompt?.textContent).toContain('Project site')
        expect(prompt?.textContent).toContain('long prompt '.repeat(499))
    }, { timeout: 5000 })
}, 15_000)

describe('ShareTurnDialog generated-file lifecycle', () => {
    it('ignores a generated-file response after the preview closes', async () => {
        let resolveBlob: ((blob: Blob) => void) | undefined
        const getGeneratedMediaBlob = vi.fn(() => new Promise<Blob>((resolve) => {
            resolveBlob = resolve
        }))
        const createObjectUrl = vi.spyOn(URL, 'createObjectURL')
        const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, 'click')
        const view = renderDialog(getGeneratedMediaBlob)

        fireEvent.click(await screen.findByRole('button', { name: 'Prepare download' }))
        await waitFor(() => expect(getGeneratedMediaBlob).toHaveBeenCalledWith('generated-1'))

        view.rerender(
            <I18nProvider>
                <ShareTurnDialog
                    isOpen={false}
                    title="Generated file fixture"
                    metadataItems={[]}
                    sourceSnapshots={snapshots}
                    getGeneratedMediaBlob={getGeneratedMediaBlob}
                    onClose={vi.fn()}
                />
            </I18nProvider>
        )

        await act(async () => {
            resolveBlob?.(new Blob(['file'], { type: 'application/zip' }))
            await Promise.resolve()
            await Promise.resolve()
        })

        expect(createObjectUrl).not.toHaveBeenCalled()
        expect(anchorClick).not.toHaveBeenCalled()
    })
})
describe('inlineBlobImageSources', () => {
    it('replaces blob sources with data URLs and reuses duplicate conversions', async () => {
        const root = document.createElement('div')
        root.innerHTML = `
            <img src="blob:http://localhost/generated-image" srcset="blob:http://localhost/generated-image 1x" alt="First generated image">
            <img src="blob:http://localhost/generated-image" alt="Second generated image">
            <img src="data:image/png;base64,existing" alt="Existing data image">
        `
        const fetchMock = vi.fn(async () => new Response(new Blob(['image'], { type: 'image/png' })))
        vi.stubGlobal('fetch', fetchMock)
        vi.stubGlobal('FileReader', class {
            result: string | ArrayBuffer | null = null
            onload: ((this: FileReader, event: ProgressEvent<FileReader>) => void) | null = null
            onerror: ((this: FileReader, event: ProgressEvent<FileReader>) => void) | null = null

            readAsDataURL() {
                this.result = 'data:image/png;base64,aW1hZ2U='
                this.onload?.call(this as unknown as FileReader, new ProgressEvent('load'))
            }
        })

        await inlineBlobImageSources(root)

        const images = Array.from(root.querySelectorAll('img'))
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(images[0].src).toBe('data:image/png;base64,aW1hZ2U=')
        expect(images[0].hasAttribute('srcset')).toBe(false)
        expect(images[1].src).toBe('data:image/png;base64,aW1hZ2U=')
        expect(images[2].src).toBe('data:image/png;base64,existing')
    })

    it('keeps the original blob source when inlining fails', async () => {
        const root = document.createElement('div')
        root.innerHTML = '<img src="blob:http://localhost/generated-image" alt="Generated image">'
        vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })))

        await inlineBlobImageSources(root)

        expect(root.querySelector('img')?.src).toBe('blob:http://localhost/generated-image')
    })
})
