import { test } from '@japa/runner'
import { defaultAccountFrom } from '#app/auth/services/default-account'

const PASSPHRASE = 'a-very-strong-passphrase'

test.group('defaultAccountFrom', () => {
  test('reads the account, the email trimmed and lowercased', ({ assert }) => {
    assert.deepEqual(
      defaultAccountFrom({
        DEFAULT_ACCOUNT_EMAIL: ' Admin@Example.com ',
        DEFAULT_ACCOUNT_PASSWORD: PASSPHRASE,
        DEFAULT_ACCOUNT_NAME: ' Admin ',
      }),
      { email: 'admin@example.com', password: PASSPHRASE, fullName: 'Admin' },
    )
  })

  test('keeps the spaces of a password that is not blank', ({ assert }) => {
    const password = `  ${PASSPHRASE}  `
    assert.equal(
      defaultAccountFrom({
        DEFAULT_ACCOUNT_EMAIL: 'admin@example.com',
        DEFAULT_ACCOUNT_PASSWORD: password,
      })?.password,
      password,
    )
  })

  test('is null when the email or the password is missing or blank', ({ assert }) => {
    assert.isNull(defaultAccountFrom({}))
    assert.isNull(defaultAccountFrom({ DEFAULT_ACCOUNT_PASSWORD: PASSPHRASE }))
    assert.isNull(
      defaultAccountFrom({ DEFAULT_ACCOUNT_EMAIL: '   ', DEFAULT_ACCOUNT_PASSWORD: PASSPHRASE }),
    )
    assert.isNull(
      defaultAccountFrom({
        DEFAULT_ACCOUNT_EMAIL: 'admin@example.com',
        DEFAULT_ACCOUNT_PASSWORD: ' '.repeat(16),
      }),
    )
  })

  test('a blank name reads as no name', ({ assert }) => {
    assert.isNull(
      defaultAccountFrom({
        DEFAULT_ACCOUNT_EMAIL: 'admin@example.com',
        DEFAULT_ACCOUNT_PASSWORD: PASSPHRASE,
        DEFAULT_ACCOUNT_NAME: '   ',
      })?.fullName,
    )
  })
})
