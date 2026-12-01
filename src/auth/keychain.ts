export const KEYCHAIN_SERVICE_NAME = 'devcycle-cli'
export const LEGACY_STORAGE_ENV_VAR = 'DEVCYCLE_USE_LEGACY_AUTH_STORAGE'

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

const toError = (error: unknown): Error =>
    error instanceof Error ? error : new Error(String(error))

// just-secrets calls the tools that come with the OS (`security` on macOS,
// `secret-tool` on Linux, PowerShell on Windows), so the CLI ships no native
// code. The import is lazy: just-secrets is an ES module, and a Node.js
// version that cannot require() it gets an error result, not a crash.
const loadSecrets = async () => (await import('just-secrets')).secrets

export const readSecretFromKeychain = async (
    account: string,
): Promise<KeychainReadResult> => {
    try {
        const secrets = await loadSecrets()
        const secret = await secrets.get(KEYCHAIN_SERVICE_NAME, account)
        return secret === null
            ? { status: 'missing' }
            : { status: 'found', secret }
    } catch (error) {
        return { status: 'error', error: toError(error) }
    }
}

export const storeSecretInKeychain = async (
    account: string,
    secret: string,
): Promise<KeychainWriteResult> => {
    try {
        const secrets = await loadSecrets()
        await secrets.set(KEYCHAIN_SERVICE_NAME, account, secret)
        return { status: 'stored' }
    } catch (error) {
        return { status: 'error', error: toError(error) }
    }
}

export const deleteSecretFromKeychain = async (
    account: string,
): Promise<KeychainDeleteResult> => {
    try {
        const secrets = await loadSecrets()
        const deleted = await secrets.delete(KEYCHAIN_SERVICE_NAME, account)
        return deleted ? { status: 'deleted' } : { status: 'missing' }
    } catch (error) {
        return { status: 'error', error: toError(error) }
    }
}
