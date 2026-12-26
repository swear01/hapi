import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { I18nProvider } from '@/lib/i18n-context'
import { encodeBase64 } from '@/lib/utils'
import FilePage from './file'

const readSessionFileMock = vi.hoisted(() => vi.fn())

vi.mock('@tanstack/react-router', () => ({
    useParams: () => ({ sessionId: 'session-1' }),
    useSearch: () => ({ path: encodeBase64('docs/report.pdf'), staged: undefined })
}))

vi.mock('@/lib/app-context', () => ({
    useAppContext: () => ({
        api: {
            getGitDiffFile: async () => ({ success: true, stdout: 'Binary files a/docs/report.pdf and b/docs/report.pdf differ' }),
            readSessionFile: readSessionFileMock
        }
    })
}))

vi.mock('@/hooks/useAppGoBack', () => ({ useAppGoBack: () => vi.fn() }))

vi.mock('@/lib/shiki', () => ({
    langAlias: {},
    useShikiHighlighter: (content: string) => content
}))

function renderPage() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    return render(
        <QueryClientProvider client={queryClient}>
            <I18nProvider>
                <FilePage />
            </I18nProvider>
        </QueryClientProvider>
    )
}

describe('FilePage PDF preview', () => {
    beforeEach(() => {
        window.localStorage.clear()
    })

    afterEach(() => {
        Reflect.deleteProperty(navigator, 'pdfViewerEnabled')
    })

    it('shows a PDF in the browser viewer even when the file has a diff', async () => {
        readSessionFileMock.mockResolvedValue({ success: true, content: btoa('%PDF-1.7\n\0\xff') })
        renderPage()

        const frame = await screen.findByTitle('report.pdf')
        expect(frame.tagName).toBe('IFRAME')
        const href = screen.getByRole('link', { name: 'Open in new window' }).getAttribute('href')
        expect(href).toMatch(/^blob:/)
        expect(frame).toHaveAttribute('src', `${href}#navpanes=0`)
    })

    it('offers only the link when the browser has no inline PDF viewer', async () => {
        Object.defineProperty(navigator, 'pdfViewerEnabled', { configurable: true, value: false })
        readSessionFileMock.mockResolvedValue({ success: true, content: btoa('%PDF-1.7\n\0\xff') })
        renderPage()

        await screen.findByRole('link', { name: 'Open in new window' })
        expect(document.querySelector('iframe')).toBeNull()
    })

    it('does not open other content as a PDF', async () => {
        readSessionFileMock.mockResolvedValue({ success: true, content: btoa('<script>alert(1)</script>') })
        renderPage()

        await waitFor(() => {
            expect(screen.getByText('<script>alert(1)</script>')).toBeInTheDocument()
        })
        expect(document.querySelector('iframe')).toBeNull()
    })
})
