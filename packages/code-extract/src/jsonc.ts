/**
 * JSON with comments and trailing commas, as tsconfig files are written; null when it is not
 * that. One pass over the text, no regular expression that could rescan it.
 */
export function parseJsonc(text: string): unknown {
  let out = ''
  let index = 0
  while (index < text.length) {
    const char = text[index] as string
    const next = text[index + 1]
    if (char === '"') {
      let end = index + 1
      while (end < text.length && text[end] !== '"') end += text[end] === '\\' ? 2 : 1
      out += text.slice(index, end + 1)
      index = end + 1
    } else if (char === '/' && next === '/') {
      while (index < text.length && text[index] !== '\n') index += 1
    } else if (char === '/' && next === '*') {
      const end = text.indexOf('*/', index + 2)
      index = end === -1 ? text.length : end + 2
    } else if (char === ',') {
      let ahead = index + 1
      while (ahead < text.length && /\s/.test(text[ahead] as string)) ahead += 1
      if (text[ahead] !== '}' && text[ahead] !== ']') out += char
      index += 1
    } else {
      out += char
      index += 1
    }
  }
  try {
    return JSON.parse(out) as unknown
  } catch {
    return null
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function field(value: unknown, key: string): unknown {
  return isRecord(value) ? value[key] : undefined
}
