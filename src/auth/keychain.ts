import type { AsyncEntry } from '@napi-rs/keyring'

export const KEYCHAIN_SERVICE_NAME = 'devcycle-cli'
export const LEGACY_STORAGE_ENV_VAR = 'DEVCYCLE_USE_LEGACY_AUTH_STORAGE'
const TIMEOUT_MS = 30_000

export const isLegacyAuthStorageForced = (
    env: NodeJS.ProcessEnv = process.env,
): boolean => {
    const value = env[LEGACY_STORAGE_ENV_VAR]
    return value != null && value !== ''
}

/**
 * The CLI writes new keychain entries only when a person can answer an OS
 * access dialog. Without a person, the dialog can block the process.
 */
export const canUseKeychainInteractively = (headless: boolean): boolean =>
    !headless &&
    Boolean(process.stdin.isTTY) &&
    Boolean(process.stdout.isTTY) &&
    !process.env.CI

// napi-rs cannot cancel a native call that is in progress (for example, a call
// that waits for an OS access dialog). A timer releases the caller, and the
// native call continues in the background.
const withEntry = async <T>(
    account: string,
    operation: (entry: AsyncEntry, signal: AbortSignal) => Promise<T>,
): Promise<T> => {
    const controller = new AbortController()
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
            controller.abort()
            reject(
                new Error(
                    `Timed out after ${TIMEOUT_MS / 1000}s waiting for the OS keychain. ` +
                        'The keychain can be waiting for you to answer a system dialog.',
                ),
            )
        }, TIMEOUT_MS)
        timer.unref()
    })
    // The import is lazy, so a missing native binary cannot stop the CLI from loading
    const run = async () => {
        const { AsyncEntry } = await import('@napi-rs/keyring')
        return operation(
            new AsyncEntry(KEYCHAIN_SERVICE_NAME, account),
            controller.signal,
        )
    }
    try {
        return await Promise.race([run(), timeout])
    } finally {
        clearTimeout(timer)
    }
}

const toError = (error: unknown): Error =>
    error instanceof Error ? error : new Error(String(error))

export type KeychainReadResult =
    | { status: 'found'; secret: string }
    | { status: 'missing' }
    | { status: 'error'; error: Error }

export type KeychainWriteResult =
    | { status: 'stored' }
    | { status: 'error'; error: Error }

export type KeychainDeleteResult =
    | { status: 'deleted' }
    | { status: 'missing' }
    | { status: 'error'; error: Error }

// Secrets are stored as UTF-8 bytes, not as passwords. On Windows, a password
// is stored as UTF-16, which halves the 2560-byte limit of Credential Manager.
// A DevCycle JWT can be longer than 1280 characters.
export const readSecretFromKeychain = async (
    account: string,
): Promise<KeychainReadResult> => {
    try {
        const bytes = await withEntry(account, (entry, signal) =>
            entry.getSecret(signal),
        )
        if (!bytes || bytes.length === 0) return { status: 'missing' }
        return {
            status: 'found',
            secret: Buffer.from(bytes).toString('utf8'),
        }
    } catch (error) {
        return { status: 'error', error: toError(error) }
    }
}

export const storeSecretInKeychain = async (
    account: string,
    secret: string,
): Promise<KeychainWriteResult> => {
    try {
        await withEntry(account, (entry, signal) =>
            entry.setSecret(Buffer.from(secret, 'utf8'), signal),
        )
        return { status: 'stored' }
    } catch (error) {
        return { status: 'error', error: toError(error) }
    }
}

export const deleteSecretFromKeychain = async (
    account: string,
): Promise<KeychainDeleteResult> => {
    try {
        const deleted = await withEntry(account, (entry, signal) =>
            entry.deleteCredential(signal),
        )
        return deleted ? { status: 'deleted' } : { status: 'missing' }
    } catch (error) {
        return { status: 'error', error: toError(error) }
    }
}
