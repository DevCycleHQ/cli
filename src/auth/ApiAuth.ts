import 'reflect-metadata'
import jsYaml from 'js-yaml'
import fs from '../utils/fileSystem'
import { plainToClass } from 'class-transformer'
import { validateSync } from 'class-validator'
import {
    AuthConfig,
    readPersonalAccessToken,
    readSsoTokens,
    storeAccessToken,
} from './config'
import { reportValidationErrors } from '../utils/reportValidationErrors'
import { AUTH_URL } from '../api/common'
import { TokenCache } from './TokenCache'
import { getOrgIdFromToken, getTokenExpiry, shouldRefreshToken } from './utils'
import { CLI_CLIENT_ID } from './SSOAuth'
import { LEGACY_STORAGE_ENV_VAR } from './keychain'
import Writer from '../ui/writer'
import axios from 'axios'

type SupportedFlags = {
    'client-id'?: string
    'client-secret'?: string
}

export class ApiAuth {
    private tokenCache: TokenCache
    refreshInProgress = false

    constructor(
        private authPath: string,
        cacheDir: string,
        private writer: Writer,
    ) {
        this.tokenCache = new TokenCache(cacheDir)
    }

    public async getToken(
        flags: SupportedFlags,
        orgId?: string,
    ): Promise<string> {
        const clientId =
            flags['client-id'] ||
            process.env.DEVCYCLE_CLIENT_ID ||
            process.env.DVC_CLIENT_ID
        const clientSecret =
            flags['client-secret'] ||
            process.env.DEVCYCLE_CLIENT_SECRET ||
            process.env.DVC_CLIENT_SECRET

        if (clientId && clientSecret) {
            return this.fetchClientToken(clientId, clientSecret)
        }

        if (this.authPath && fs.existsSync(this.authPath)) {
            return this.getTokenFromAuthFile(orgId)
        }

        return ''
    }

    public async getPersonalToken(): Promise<string> {
        if (this.authPath && fs.existsSync(this.authPath)) {
            return this.getPersonalTokenFromAuthFile()
        }

        return ''
    }

    private loadAuthFile(): AuthConfig {
        const rawConfig = jsYaml.load(fs.readFileSync(this.authPath))
        const config = plainToClass(AuthConfig, rawConfig)
        const errors = validateSync(config)
        reportValidationErrors(errors)
        return config
    }

    private async getTokenFromAuthFile(orgId?: string): Promise<string> {
        const config = this.loadAuthFile()

        if (config.sso) {
            const { hasOrg, accessToken, readRefreshToken } =
                await readSsoTokens(
                    config.sso,
                    orgId,
                    this.warnKeychainReadFailed,
                )

            if (
                orgId &&
                !hasOrg &&
                (!accessToken || orgId !== getOrgIdFromToken(accessToken))
            ) {
                return ''
            }

            if (
                accessToken &&
                !this.refreshInProgress &&
                shouldRefreshToken(accessToken)
            ) {
                const refreshToken = await readRefreshToken()
                if (refreshToken) return this.refreshClientToken(refreshToken)
            }

            return accessToken || ''
        } else if (config.clientCredentials) {
            const { client_id, client_secret } = config.clientCredentials
            return this.fetchClientToken(client_id, client_secret)
        }

        return ''
    }

    private async getPersonalTokenFromAuthFile(): Promise<string> {
        const config = this.loadAuthFile()
        if (!config.sso) return ''

        const personalAccessToken = await readPersonalAccessToken(
            config.sso,
            this.warnKeychainReadFailed,
        )
        if (personalAccessToken) {
            const tokenExpiry = getTokenExpiry(personalAccessToken)
            if (tokenExpiry && tokenExpiry > Date.now()) {
                return personalAccessToken
            }
        }

        return ''
    }

    private warnKeychainReadFailed = (error: Error): void => {
        this.writer.warningMessage(
            `Could not read your DevCycle tokens from the OS keychain: ${error.message}\n` +
                'Unlock the keychain or allow access, then try again, or run "dvc login sso". ' +
                `To use plaintext storage, set ${LEGACY_STORAGE_ENV_VAR}=1.`,
        )
    }

    private async fetchClientToken(
        client_id: string,
        client_secret: string,
    ): Promise<string> {
        const cachedToken = this.tokenCache.get(client_id, client_secret)
        if (cachedToken) {
            return cachedToken
        }

        const url = new URL('/oauth/token', AUTH_URL)

        try {
            const response = await axios.post(url.href, {
                grant_type: 'client_credentials',
                client_id,
                client_secret,
                audience: 'https://api.devcycle.com/',
            })

            const accessToken = response.data.access_token
            this.tokenCache.set(client_id, client_secret, accessToken)
            return accessToken
        } catch {
            throw new Error(
                'Failed to authenticate with the DevCycle API. Check your credentials.',
            )
        }
    }

    private warnKeychainWriteFailed = (error: Error): void => {
        this.writer.warningMessage(
            `Could not save the refreshed DevCycle token to the OS keychain: ${error.message}\n` +
                `The CLI saved it in plaintext at ${this.authPath}.`,
        )
    }

    private async refreshClientToken(refresh_token: string): Promise<string> {
        this.refreshInProgress = true
        const url = new URL('/oauth/token', AUTH_URL)

        try {
            const response = await axios.post(url.href, {
                client_id: CLI_CLIENT_ID,
                grant_type: 'refresh_token',
                refresh_token,
                audience: 'https://api.devcycle.com/',
            })

            const accessToken = response.data.access_token
            const refreshToken = response.data.refresh_token
            await storeAccessToken(
                { accessToken, refreshToken },
                this.authPath,
                { onKeychainWriteError: this.warnKeychainWriteFailed },
            )
            return accessToken
        } catch (e) {
            let msg = 'Failed to refresh DevCycle API token.'
            if (e instanceof Error) {
                msg += ` ${e.message}`
            }
            this.writer.warningMessage(msg)
            return ''
        } finally {
            this.refreshInProgress = false
        }
    }
}
