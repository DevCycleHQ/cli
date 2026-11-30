import 'reflect-metadata'
import fs from 'fs'
import os from 'os'
import path from 'path'
import jsYaml from 'js-yaml'
import { expect, vi } from 'vitest'

const fakeKeychain = vi.hoisted(() => ({
    entries: new Map<string, string>(),
    failWrites: false,
    failReads: false,
}))

vi.mock('./keychain', async (importOriginal) => {
    const actual = await importOriginal<typeof import('./keychain')>()
    const failure = () => ({
        status: 'error' as const,
        error: new Error('keychain locked'),
    })
    return {
        ...actual,
        readSecretFromKeychain: async (account: string) => {
            if (fakeKeychain.failReads) return failure()
            const secret = fakeKeychain.entries.get(account)
            return secret
                ? { status: 'found' as const, secret }
                : { status: 'missing' as const }
        },
        storeSecretInKeychain: async (account: string, secret: string) => {
            if (fakeKeychain.failWrites) return failure()
            fakeKeychain.entries.set(account, secret)
            return { status: 'stored' as const }
        },
        deleteSecretFromKeychain: async (account: string) =>
            fakeKeychain.entries.delete(account)
                ? { status: 'deleted' as const }
                : { status: 'missing' as const },
    }
})

import {
    AuthConfig,
    deleteStoredTokens,
    getTokenStorage,
    migrateTokensToKeychain,
    readAuthFile,
    readPersonalAccessToken,
    readSsoTokens,
    storeAccessToken,
} from './config'
import { LEGACY_STORAGE_ENV_VAR } from './keychain'

// A JWT with org_id "org_U9F8YMaTChTEndWw" that does not expire
const orgToken =
    'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCIsImtpZCI6IlhpTzk1Xzllbk53Z1NNSkZRSXZNUiJ9.eyJodHRwczovL2RldmN5Y2xlLmNvbS9lbWFpbCI6InRlc3RAdGFwbHl0aWNzLmNvbSIsImh0dHBzOi8vZGV2Y3ljbGUuY29tL2lzR2VuZXJpY0RvbWFpbiI6ZmFsc2UsImh0dHBzOi8vZGV2Y3ljbGUuY29tL2FsbG93T3JnRGlzY292ZXJ5Ijp0cnVlLCJpc3MiOiJodHRwczovL2F1dGguZGV2Y3ljbGUuY29tLyIsInN1YiI6Imdvb2dsZS1vYXV0aDJ8MTExNTU5MDA2NTYzMzMzMzM0MjE0IiwiYXVkIjoiaHR0cHM6Ly9hcGkuZGV2Y3ljbGUuY29tLyIsImlhdCI6MTY4Nzk2NjU0MiwiZXhwIjo5OTk5OTk5OTk5LCJhenAiOiJFdjlKMERHeFIzS2hyS2Fad1k2amxjY21qbDdKR0tFWCIsIm9yZ19pZCI6Im9yZ19VOUY4WU1hVENoVEVuZFd3IiwicGVybWlzc2lvbnMiOlsiY3JlYXRlOnJlc291cmNlcyIsImRlbGV0ZTpyZXNvdXJjZXMiLCJyZWFkOmN1cnJlbnRfb3JnYW5pemF0aW9uIiwicmVhZDpyZXNvdXJjZXMiLCJyZWFkOnVzZXJzIiwidXBkYXRlOnJlc291cmNlcyJdfQ==.signature'
const orgId = 'org_U9F8YMaTChTEndWw'

let authPath: string
const originalLegacyEnv = process.env[LEGACY_STORAGE_ENV_VAR]

const requireSso = (sso: AuthConfig['sso']) => {
    if (!sso) throw new Error('Expected an sso section in the auth file')
    return sso
}

const readYaml = () =>
    jsYaml.load(fs.readFileSync(authPath, 'utf8')) as AuthConfig

beforeEach(() => {
    fakeKeychain.entries.clear()
    fakeKeychain.failWrites = false
    fakeKeychain.failReads = false
    delete process.env[LEGACY_STORAGE_ENV_VAR]
    authPath = path.join(
        fs.mkdtempSync(path.join(os.tmpdir(), 'dvc-auth-')),
        'auth.yml',
    )
})

afterEach(() => {
    fs.rmSync(path.dirname(authPath), { recursive: true, force: true })
    if (originalLegacyEnv === undefined) {
        delete process.env[LEGACY_STORAGE_ENV_VAR]
    } else {
        process.env[LEGACY_STORAGE_ENV_VAR] = originalLegacyEnv
    }
})

describe('storeAccessToken', () => {
    it('stores tokens in the keychain for an interactive login', async () => {
        await storeAccessToken(
            {
                accessToken: orgToken,
                refreshToken: 'refresh',
                personalAccessToken: orgToken,
            },
            authPath,
            { interactive: true },
        )

        const { sso } = readYaml()
        expect(sso?.keychainId).toEqual(expect.any(String))
        expect(sso?.accessToken).toBeUndefined()
        expect(sso?.refreshToken).toBeUndefined()
        expect(sso?.personalAccessToken).toBeUndefined()
        expect(sso?.orgs).toEqual({ [orgId]: {} })
        expect([...fakeKeychain.entries.keys()].sort()).toEqual(
            [
                'accessToken',
                'personalAccessToken',
                'refreshToken',
                `orgs.${orgId}.accessToken`,
                `orgs.${orgId}.refreshToken`,
            ]
                .map((name) => `${sso?.keychainId}/${name}`)
                .sort(),
        )
        expect(getTokenStorage(sso)).toBe('keychain')

        const tokens = await readSsoTokens(requireSso(sso), orgId)
        expect(tokens.hasOrg).toBe(true)
        expect(tokens.accessToken).toBe(orgToken)
        await expect(tokens.readRefreshToken()).resolves.toBe('refresh')
        await expect(readPersonalAccessToken(requireSso(sso))).resolves.toBe(
            orgToken,
        )
    })

    it('stores tokens in plaintext for a non-interactive login', async () => {
        await storeAccessToken(
            { accessToken: 'access', refreshToken: 'refresh' },
            authPath,
        )

        const { sso } = readYaml()
        expect(sso?.keychainId).toBeUndefined()
        expect(sso?.accessToken).toBe('access')
        expect(sso?.refreshToken).toBe('refresh')
        expect(fakeKeychain.entries.size).toBe(0)
        expect(getTokenStorage(sso)).toBe('plaintext')
    })

    it('keeps a refreshed token in the keychain when the file already uses it', async () => {
        await storeAccessToken({ accessToken: 'first' }, authPath, {
            interactive: true,
        })
        await storeAccessToken({ accessToken: 'second' }, authPath)

        const { sso } = readYaml()
        expect(sso?.accessToken).toBeUndefined()
        expect(fakeKeychain.entries.get(`${sso?.keychainId}/accessToken`)).toBe(
            'second',
        )
    })

    it('stores tokens in plaintext when legacy storage is forced', async () => {
        process.env[LEGACY_STORAGE_ENV_VAR] = '1'
        await storeAccessToken({ accessToken: 'access' }, authPath, {
            interactive: true,
        })

        expect(readYaml().sso?.accessToken).toBe('access')
        expect(fakeKeychain.entries.size).toBe(0)
    })

    it('falls back to plaintext when a keychain write fails', async () => {
        fakeKeychain.failWrites = true
        const onKeychainWriteError = vi.fn()
        await storeAccessToken({ accessToken: 'access' }, authPath, {
            interactive: true,
            onKeychainWriteError,
        })

        expect(readYaml().sso?.accessToken).toBe('access')
        expect(onKeychainWriteError).toHaveBeenCalledWith(
            new Error('keychain locked'),
        )
    })
})

describe('readSsoTokens', () => {
    it('prefers a plaintext token over the keychain token', async () => {
        fakeKeychain.entries.set('kc-id/accessToken', 'from-keychain')
        const tokens = await readSsoTokens(
            { keychainId: 'kc-id', accessToken: 'from-file' },
            undefined,
        )
        expect(tokens.accessToken).toBe('from-file')
    })

    it('ignores the keychain when legacy storage is forced', async () => {
        process.env[LEGACY_STORAGE_ENV_VAR] = '1'
        fakeKeychain.entries.set('kc-id/accessToken', 'from-keychain')
        const tokens = await readSsoTokens({ keychainId: 'kc-id' }, undefined)
        expect(tokens.accessToken).toBeUndefined()
    })

    it('returns no token when the keychain cannot be read', async () => {
        fakeKeychain.failReads = true
        const tokens = await readSsoTokens({ keychainId: 'kc-id' }, undefined)
        expect(tokens.accessToken).toBeUndefined()
    })
})

describe('migrateTokensToKeychain', () => {
    it('moves all plaintext tokens, including org tokens, to the keychain', async () => {
        fs.writeFileSync(
            authPath,
            jsYaml.dump({
                sso: {
                    accessToken: 'access',
                    refreshToken: 'refresh',
                    personalAccessToken: 'personal',
                    orgs: {
                        [orgId]: {
                            accessToken: 'org-access',
                            refreshToken: 'org-refresh',
                        },
                    },
                },
            }),
        )

        await expect(migrateTokensToKeychain(authPath)).resolves.toEqual({
            status: 'migrated',
        })

        const { sso } = readYaml()
        expect(sso).toEqual({
            keychainId: expect.any(String),
            orgs: { [orgId]: {} },
        })
        const tokens = await readSsoTokens(requireSso(sso), orgId)
        expect(tokens.accessToken).toBe('org-access')
        await expect(tokens.readRefreshToken()).resolves.toBe('org-refresh')
        await expect(readPersonalAccessToken(requireSso(sso))).resolves.toBe(
            'personal',
        )
    })

    it('keeps tokens in plaintext and stops asking when the keychain fails', async () => {
        fs.writeFileSync(
            authPath,
            jsYaml.dump({ sso: { accessToken: 'access' } }),
        )
        fakeKeychain.failWrites = true

        const result = await migrateTokensToKeychain(authPath)

        expect(result.status).toBe('error')
        expect(readYaml().sso).toMatchObject({
            accessToken: 'access',
            keychainMigrationDeclined: true,
        })
    })
})

describe('deleteStoredTokens', () => {
    it('deletes the keychain entries and the auth file', async () => {
        await storeAccessToken(
            { accessToken: orgToken, refreshToken: 'refresh' },
            authPath,
            { interactive: true },
        )
        expect(fakeKeychain.entries.size).toBeGreaterThan(0)

        await deleteStoredTokens(authPath)

        expect(fakeKeychain.entries.size).toBe(0)
        expect(fs.existsSync(authPath)).toBe(false)
        expect(readAuthFile(authPath)).toBeNull()
    })
})
