import { Type } from 'class-transformer'
import {
    IsBoolean,
    IsOptional,
    IsString,
    ValidateNested,
} from 'class-validator'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import jsYaml from 'js-yaml'
import { getOrgIdFromToken } from './utils'
import {
    deleteSecretFromKeychain,
    isLegacyAuthStorageForced,
    readSecretFromKeychain,
    storeSecretInKeychain,
} from './keychain'

export class ClientCredentialsAuthConfig {
    @IsString()
    client_id: string

    @IsString()
    client_secret: string
}

export type OrgTokens = {
    accessToken?: string
    refreshToken?: string
}

/**
 * Each token is in the file as plaintext, or in the OS keychain under the
 * account `<keychainId>/<token path>`. If both locations have a token, the
 * plaintext token wins: a keychain write always removes the plaintext token,
 * so a plaintext token is the newer one.
 */
export class SSOAuthConfig {
    @IsString()
    @IsOptional()
    accessToken?: string

    @IsString()
    @IsOptional()
    refreshToken?: string

    @IsString()
    @IsOptional()
    personalAccessToken?: string

    @IsOptional()
    orgs?: Record<string, OrgTokens>

    @IsString()
    @IsOptional()
    keychainId?: string

    @IsBoolean()
    @IsOptional()
    keychainMigrationDeclined?: boolean
}

export class AuthConfig {
    @IsOptional()
    @ValidateNested()
    @Type(() => ClientCredentialsAuthConfig)
    clientCredentials?: ClientCredentialsAuthConfig

    @IsOptional()
    @ValidateNested()
    @Type(() => SSOAuthConfig)
    sso?: SSOAuthConfig
}

export type TokenSet = {
    accessToken: string
    refreshToken?: string
    personalAccessToken?: string
}

export type TokenStorage = 'keychain' | 'plaintext' | 'none'

type TokenField = 'accessToken' | 'refreshToken' | 'personalAccessToken'
type OrgTokenField = 'accessToken' | 'refreshToken'

// One slot for each token in the SSO config. A slot knows how to get, set and
// clear the plaintext value, and the name of its keychain account.
type TokenSlot = {
    name: string
    get: () => string | undefined
    set: (value: string | undefined) => void
}

const topLevelSlot = (sso: SSOAuthConfig, field: TokenField): TokenSlot => ({
    name: field,
    get: () => sso[field] || undefined,
    set: (value) => {
        if (value === undefined) delete sso[field]
        else sso[field] = value
    },
})

const orgSlot = (
    sso: SSOAuthConfig,
    orgId: string,
    field: OrgTokenField,
): TokenSlot => ({
    name: `orgs.${orgId}.${field}`,
    get: () => sso.orgs?.[orgId]?.[field] || undefined,
    set: (value) => {
        sso.orgs = sso.orgs || {}
        const org = (sso.orgs[orgId] = sso.orgs[orgId] || {})
        if (value === undefined) delete org[field]
        else org[field] = value
    },
})

const allSlots = (sso: SSOAuthConfig): TokenSlot[] => [
    topLevelSlot(sso, 'accessToken'),
    topLevelSlot(sso, 'refreshToken'),
    topLevelSlot(sso, 'personalAccessToken'),
    ...Object.keys(sso.orgs || {}).flatMap((orgId) => [
        orgSlot(sso, orgId, 'accessToken'),
        orgSlot(sso, orgId, 'refreshToken'),
    ]),
]

const keychainAccount = (keychainId: string, slot: TokenSlot) =>
    `${keychainId}/${slot.name}`

let keychainReadWarningShown = false

const readSlot = async (
    sso: SSOAuthConfig,
    slot: TokenSlot,
    onKeychainError?: (error: Error) => void,
): Promise<string | undefined> => {
    const plaintext = slot.get()
    if (plaintext) return plaintext
    if (!sso.keychainId || isLegacyAuthStorageForced()) return undefined

    const result = await readSecretFromKeychain(
        keychainAccount(sso.keychainId, slot),
    )
    if (result.status === 'found') return result.secret
    if (result.status === 'error' && !keychainReadWarningShown) {
        keychainReadWarningShown = true
        onKeychainError?.(result.error)
    }
    return undefined
}

/**
 * Writes the token to the keychain and removes the plaintext copy. If the
 * keychain write fails, the token stays in plaintext.
 */
const writeSlot = async (
    sso: SSOAuthConfig,
    slot: TokenSlot,
    value: string,
    useKeychain: boolean,
): Promise<Error | undefined> => {
    if (useKeychain) {
        sso.keychainId = sso.keychainId || crypto.randomUUID()
        const result = await storeSecretInKeychain(
            keychainAccount(sso.keychainId, slot),
            value,
        )
        if (result.status === 'stored') {
            slot.set(undefined)
            return undefined
        }
        slot.set(value)
        return result.error
    }
    slot.set(value)
    return undefined
}

export const readAuthFile = (authPath: string): AuthConfig | null => {
    // Use file descriptor to safely read existing config
    try {
        const fd = fs.openSync(authPath, 'r')
        try {
            const data = fs.readFileSync(fd, 'utf8')
            return (jsYaml.load(data) as AuthConfig) || null
        } finally {
            fs.closeSync(fd)
        }
    } catch (error: unknown) {
        if (
            error instanceof Error &&
            (error as NodeJS.ErrnoException).code === 'ENOENT'
        ) {
            return null
        }
        throw error
    }
}

export const writeAuthFile = (authPath: string, config: AuthConfig): void => {
    const configDir = path.dirname(authPath)
    if (!fs.existsSync(configDir)) {
        fs.mkdirSync(configDir, { recursive: true })
    }

    // Use file descriptor to safely write config
    // Note: 0o600 permissions work on Unix-like systems (macOS, Linux)
    // On Windows, Node.js will approximate these permissions
    const fd = fs.openSync(authPath, 'w', 0o600)
    try {
        fs.writeFileSync(fd, jsYaml.dump(config))
        fs.fsyncSync(fd) // Ensure data is flushed to disk
    } finally {
        fs.closeSync(fd)
    }
}

export type StoreAccessTokenOptions = {
    /**
     * True when a person can answer an OS keychain dialog. If false, the CLI
     * uses the keychain only when the auth file already uses it.
     */
    interactive?: boolean
    onKeychainWriteError?: (error: Error) => void
}

export async function storeAccessToken(
    tokens: TokenSet,
    authPath: string,
    options: StoreAccessTokenOptions = {},
): Promise<void> {
    const config: AuthConfig = readAuthFile(authPath) || new AuthConfig()
    const sso = (config.sso = config.sso || new SSOAuthConfig())
    sso.orgs = sso.orgs || {}

    const useKeychain =
        !isLegacyAuthStorageForced() &&
        (Boolean(options.interactive) || Boolean(sso.keychainId))

    const writes: [TokenSlot, string | undefined][] = [
        [topLevelSlot(sso, 'accessToken'), tokens.accessToken],
        [topLevelSlot(sso, 'refreshToken'), tokens.refreshToken],
        [topLevelSlot(sso, 'personalAccessToken'), tokens.personalAccessToken],
    ]
    const orgId = getOrgIdFromToken(tokens.accessToken)
    if (orgId) {
        sso.orgs[orgId] = sso.orgs[orgId] || {}
        writes.push(
            [orgSlot(sso, orgId, 'accessToken'), tokens.accessToken],
            [orgSlot(sso, orgId, 'refreshToken'), tokens.refreshToken],
        )
    }

    let writeError: Error | undefined
    for (const [slot, value] of writes) {
        if (!value) continue
        const error = await writeSlot(sso, slot, value, useKeychain)
        writeError = writeError || error
    }
    if (writeError) options.onKeychainWriteError?.(writeError)

    writeAuthFile(authPath, config)
}

/**
 * Returns the access token for the org, or the top-level access token if
 * `orgId` is not given or the org has no tokens. The refresh token is read
 * only on request, because each keychain read can show an OS dialog.
 */
export const readSsoTokens = async (
    sso: SSOAuthConfig,
    orgId: string | undefined,
    onKeychainError?: (error: Error) => void,
): Promise<{
    hasOrg: boolean
    accessToken: string | undefined
    readRefreshToken: () => Promise<string | undefined>
}> => {
    const hasOrg = Boolean(orgId && sso.orgs?.[orgId])
    const slotFor = (field: OrgTokenField) =>
        hasOrg && orgId ? orgSlot(sso, orgId, field) : topLevelSlot(sso, field)
    return {
        hasOrg,
        accessToken: await readSlot(
            sso,
            slotFor('accessToken'),
            onKeychainError,
        ),
        readRefreshToken: () =>
            readSlot(sso, slotFor('refreshToken'), onKeychainError),
    }
}

export const readPersonalAccessToken = (
    sso: SSOAuthConfig,
    onKeychainError?: (error: Error) => void,
): Promise<string | undefined> =>
    readSlot(sso, topLevelSlot(sso, 'personalAccessToken'), onKeychainError)

export const hasPlaintextTokens = (sso: SSOAuthConfig): boolean =>
    allSlots(sso).some((slot) => Boolean(slot.get()))

export const getTokenStorage = (
    sso: SSOAuthConfig | undefined,
): TokenStorage => {
    if (!sso) return 'none'
    if (hasPlaintextTokens(sso)) return 'plaintext'
    if (sso.keychainId && !isLegacyAuthStorageForced()) return 'keychain'
    return 'none'
}

export type MigrationResult =
    | { status: 'migrated' }
    | { status: 'error'; error: Error }

/**
 * Moves all plaintext SSO tokens in the auth file to the keychain. Tokens that
 * the CLI cannot write to the keychain stay in plaintext.
 */
export const migrateTokensToKeychain = async (
    authPath: string,
): Promise<MigrationResult> => {
    const config = readAuthFile(authPath)
    const sso = config?.sso
    if (!config || !sso) return { status: 'migrated' }

    let writeError: Error | undefined
    for (const slot of allSlots(sso)) {
        const value = slot.get()
        if (!value) continue
        const error = await writeSlot(sso, slot, value, true)
        writeError = writeError || error
    }
    if (writeError) sso.keychainMigrationDeclined = true
    writeAuthFile(authPath, config)
    return writeError
        ? { status: 'error', error: writeError }
        : { status: 'migrated' }
}

export const declineKeychainMigration = (authPath: string): void => {
    const config = readAuthFile(authPath)
    if (!config?.sso) return
    config.sso.keychainMigrationDeclined = true
    writeAuthFile(authPath, config)
}

/**
 * Deletes the auth file and the keychain entries that it refers to.
 */
export const deleteStoredTokens = async (authPath: string): Promise<void> => {
    const config = readAuthFile(authPath)
    const sso = config?.sso
    if (sso?.keychainId) {
        const keychainId = sso.keychainId
        await Promise.all(
            allSlots(sso).map((slot) =>
                deleteSecretFromKeychain(keychainAccount(keychainId, slot)),
            ),
        )
    }
    if (fs.existsSync(authPath)) {
        fs.rmSync(authPath)
    }
}
