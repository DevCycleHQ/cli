import { expect, vi } from 'vitest'

const fake = vi.hoisted(() => ({
    entries: new Map<string, Uint8Array>(),
    failing: false,
    hanging: false,
}))

vi.mock('@napi-rs/keyring', () => ({
    AsyncEntry: class {
        readonly key: string
        constructor(service: string, account: string) {
            this.key = `${service}/${account}`
        }
        async guard() {
            if (fake.hanging) await new Promise(() => undefined)
            if (fake.failing) throw new Error('Platform failure')
        }
        async setSecret(secret: Uint8Array) {
            await this.guard()
            fake.entries.set(this.key, secret)
        }
        async getSecret() {
            await this.guard()
            const secret = fake.entries.get(this.key)
            return secret ? Array.from(secret) : null
        }
        async deleteCredential() {
            await this.guard()
            return fake.entries.delete(this.key)
        }
    },
}))

import {
    deleteSecretFromKeychain,
    readSecretFromKeychain,
    storeSecretInKeychain,
} from './keychain'

beforeEach(() => {
    fake.entries.clear()
    fake.failing = false
    fake.hanging = false
})

afterEach(() => {
    vi.useRealTimers()
})

describe('keychain', () => {
    it('stores, reads and deletes a secret under the devcycle-cli service', async () => {
        await expect(storeSecretInKeychain('acct', 'tök€n')).resolves.toEqual({
            status: 'stored',
        })
        expect([...fake.entries.keys()]).toEqual(['devcycle-cli/acct'])
        await expect(readSecretFromKeychain('acct')).resolves.toEqual({
            status: 'found',
            secret: 'tök€n',
        })
        await expect(deleteSecretFromKeychain('acct')).resolves.toEqual({
            status: 'deleted',
        })
        await expect(readSecretFromKeychain('acct')).resolves.toEqual({
            status: 'missing',
        })
        await expect(deleteSecretFromKeychain('acct')).resolves.toEqual({
            status: 'missing',
        })
    })

    it('returns keychain errors and does not throw them', async () => {
        fake.failing = true
        const failure = {
            status: 'error',
            error: new Error('Platform failure'),
        }
        await expect(storeSecretInKeychain('acct', 'tok')).resolves.toEqual(
            failure,
        )
        await expect(readSecretFromKeychain('acct')).resolves.toEqual(failure)
        await expect(deleteSecretFromKeychain('acct')).resolves.toEqual(failure)
    })

    it('stops after 30s when the keychain does not respond', async () => {
        vi.useFakeTimers()
        fake.hanging = true

        const pending = readSecretFromKeychain('acct')
        await vi.advanceTimersByTimeAsync(30_000)
        const result = await pending

        expect(result.status === 'error' && result.error.message).toMatch(
            /^Timed out after 30s waiting for the OS keychain/,
        )
    })
})
