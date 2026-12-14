// Lists of words the way the owner's language joins them ("a, b and c"), with `Intl.ListFormat`
// and the app's locale.
import * as React from 'react'

import { useLocale } from '@/lib/locale'

export function useListFormat(): (items: readonly string[]) => string {
  const { locale } = useLocale()
  return React.useMemo(() => {
    const format = new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' })
    return (items) => format.format(items)
  }, [locale])
}
