// The text of a file the owner picks, read here in the browser: the API only ever gets text. A
// PDF is read with `unpdf`, loaded only when one is picked, on the main thread (no worker and no
// `eval`, which the app's Content-Security-Policy forbids).

/** A PDF holds far more bytes than text: past this it is not even opened. */
const PDF_MAX_BYTES = 50_000_000

export type DocumentProblem = 'tooLong' | 'notText' | 'pdfUnreadable'

const isPdf = (file: File) =>
  file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')

/** The text of a PDF; `null` when it cannot be opened. */
async function pdfText(file: File): Promise<string | null> {
  try {
    const { extractText, getDocumentProxy } = await import('unpdf')
    const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()))
    const { text } = await extractText(pdf, { mergePages: true })
    return text
  } catch {
    return null
  }
}

/**
 * The text of one text file or PDF, at most `maxLength` characters, or why it cannot be read:
 * too long, not text, or a PDF with no text in it.
 */
export async function readDocumentText(
  file: File,
  maxLength: number,
): Promise<{ text: string } | { problem: DocumentProblem }> {
  let text: string
  if (isPdf(file)) {
    if (file.size > PDF_MAX_BYTES) return { problem: 'tooLong' }
    const read = await pdfText(file)
    // A scanned PDF opens but holds pictures of pages, no text.
    if (read === null || read.trim() === '') return { problem: 'pdfUnreadable' }
    text = read
  } else {
    // Read only when it can fit: a character is at most four bytes.
    if (file.size > maxLength * 4) return { problem: 'tooLong' }
    text = await file.text()
    if (text.includes('\u0000') || text.trim() === '') return { problem: 'notText' }
  }
  if (text.length > maxLength) return { problem: 'tooLong' }
  return { text }
}
