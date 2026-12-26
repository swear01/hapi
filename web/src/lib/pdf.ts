const PDF_MIME_TYPE = 'application/pdf'

const PDF_SIGNATURE = '%PDF-'

export function isPdfFileName(fileName: string): boolean {
    return /\.pdf$/i.test(fileName)
}

/**
 * The file name and declared MIME type are not trusted: only content with a PDF
 * signature gets the `application/pdf` type that lets a browser viewer open it.
 */
export async function asPdfBlob(blob: Blob): Promise<Blob | null> {
    const header = await blob.slice(0, PDF_SIGNATURE.length).text()
    return header === PDF_SIGNATURE ? blob.slice(0, blob.size, PDF_MIME_TYPE) : null
}

export function base64ToPdfBlob(base64Content: string): Blob | null {
    // 8 base64 characters hold the first 6 bytes, enough for the signature.
    if (!atob(base64Content.slice(0, 8)).startsWith(PDF_SIGNATURE)) return null
    const bytes = Uint8Array.from(atob(base64Content), (char) => char.charCodeAt(0))
    return new Blob([bytes], { type: PDF_MIME_TYPE })
}
