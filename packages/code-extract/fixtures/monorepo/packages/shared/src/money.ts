/** Amounts are kept in cents: a library that needs no framework. */
export function cents(amount: number): number {
  return Math.round(amount * 100)
}
