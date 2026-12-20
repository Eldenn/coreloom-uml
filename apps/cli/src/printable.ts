/**
 * A text the API sent (someone's requirement, a server message) as one safe line for a terminal:
 * control and format characters (C0, C1, bidirectional and zero-width ones) and the line and
 * paragraph separators become spaces, so that
 * none can move the cursor, colour the output or reorder what is shown.
 */
export function printable(text: string): string {
  return text.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ')
}
