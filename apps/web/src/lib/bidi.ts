const EMBEDDINGS = new Set(['\u202A', '\u202B', '\u202D', '\u202E']) // LRE, RLE, LRO, RLO
const ISOLATES = new Set(['\u2066', '\u2067', '\u2068']) // LRI, RLI, FSI
const PDF = '\u202C'
const PDI = '\u2069'
const FSI = '\u2068'

/**
 * The text with its direction controls balanced, following the Unicode bidi algorithm's pairing:
 * a PDF closes the innermost embedding unless an isolate sits in between; a PDI closes the
 * innermost isolate and every embedding opened inside it. Other characters are kept as they are.
 */
function balanceBidi(text: string): string {
  const open: ('embedding' | 'isolate')[] = []
  let out = ''
  for (const char of text) {
    if (EMBEDDINGS.has(char)) open.push('embedding')
    else if (ISOLATES.has(char)) open.push('isolate')
    else if (char === PDF) {
      if (open.at(-1) !== 'embedding') continue
      open.pop()
    } else if (char === PDI) {
      const at = open.lastIndexOf('isolate')
      if (at === -1) continue
      open.length = at
    }
    out += char
  }
  for (const kind of open.reverse()) out += kind === 'isolate' ? PDI : PDF
  return out
}

/** The text balanced and wrapped in first-strong isolates, for a name inside a sentence. */
function isolateBidi(text: string): string {
  return `${FSI}${balanceBidi(text)}${PDI}`
}

export { balanceBidi, isolateBidi }
