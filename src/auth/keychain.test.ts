import { expect, vi } from 'vitest'

const fake = vi.hoisted(() => ({
    entries: new Map<string, string>(),
    failing: false,
}))

vi.mock('just-secrets', () => {
    const guard = () => {
        if (fake.failing) throw new Error('Keychain operation failed')
    }
    return {
        secrets: {
            async get(service: string, name: string) {
                guard()
                return fake.entries.get(`${service}/${name}`) ?? null
            },
            async set(service: string, name: string, value: string) {
                guard()
                fake.entries.set(`${service}/${name}`, value)
            },
            async delete(service: string, name: string) {
                guard()
                return fake.entries.delete(`${service}/${name}`)
            },
        },
    }
})

import {
    deleteSecretFromKeychain,
    readSecretFromKeychain,
    storeSecretInKeychain,
} from './keychain'

beforeEach(() => {
    fake.entries.clear()
    fake.failing = false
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
            error: new Error('Keychain operation failed'),
        }
        await expect(storeSecretInKeychain('acct', 'tok')).resolves.toEqual(
            failure,
        )
        await expect(readSecretFromKeychain('acct')).resolves.toEqual(failure)
        await expect(deleteSecretFromKeychain('acct')).resolves.toEqual(failure)
    })
})
