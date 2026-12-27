import { describe, expect, it } from 'vitest'

import { readLanding } from './landing'

describe('readLanding', () => {
  it('leaves an ordinary page as it is', () => {
    expect(readLanding('/projects/7?tab=code#top')).toEqual({ path: '/projects/7?tab=code#top' })
  })

  it('takes the reason of a refusal out of the address', () => {
    expect(readLanding('/projects/7?tab=code&auth_error=cancelled#top')).toEqual({
      path: '/projects/7?tab=code#top',
      error: 'cancelled',
    })
    expect(readLanding('/?auth_error=something-new')).toEqual({ path: '/', error: 'failed' })
  })
})
