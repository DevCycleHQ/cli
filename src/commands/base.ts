import 'reflect-metadata'

import { Command, Flags } from '@oclif/core'
import path from 'path'
import {
    RepoConfigFromFile,
    SavedOrganization,
    UserConfigFromFile,
} from '../types'
import { ClassConstructor, plainToClass } from 'class-transformer'
import {
    reportZodValidationErrors,
    validateParams,
} from '../utils/reportValidationErrors'
import { ConfigManager } from '../utils/configManager'
import { ApiAuth } from '../auth/ApiAuth'
import { fetchProjects } from '../api/projects'
import type { Project } from '../api/schemas'
import { promptForProject } from '../ui/promptForProject'
import inquirer from 'inquirer'
import Writer from '../ui/writer'
import { errorMap, setDVCReferrer } from '../api/apiClient'
import { Prompt, handleCustomPrompts } from '../ui/prompts'
import { filterPrompts, mergeFlagsAndAnswers } from '../utils/prompts'
import z, { ZodObject, ZodTypeAny, ZodError } from 'zod'
import { getTokenExpiry } from '../auth/utils'
import SSOAuth from '../auth/SSOAuth'
import {
    AuthConfig,
    declineKeychainMigration,
    hasPlaintextTokens,
    migrateTokensToKeychain,
    readAuthFile,
} from '../auth/config'
import {
    canUseKeychainInteractively,
    isLegacyAuthStorageForced,
} from '../auth/keychain'
import TableOutput from '../ui/tableOutput'

export default abstract class Base extends Command {
    static hidden = true
    static flags = {
        'config-path': Flags.string({
            description:
                'Override the default location to look for the user.yml file',
            helpGroup: 'Global',
        }),
        'auth-path': Flags.string({
            description:
                'Override the default location to look for an auth.yml file',
            helpGroup: 'Global',
        }),
        'repo-config-path': Flags.string({
            description:
                'Override the default location to look for the repo config.yml file',
            helpGroup: 'Global',
        }),
        'client-id': Flags.string({
            description: 'Client ID to use for DevCycle API Authorization',
            helpGroup: 'Global',
        }),
        'client-secret': Flags.string({
            description: 'Client Secret to use for DevCycle API Authorization',
            helpGroup: 'Global',
        }),
        project: Flags.string({
            description: 'Project key to use for the DevCycle API requests',
            helpGroup: 'Global',
        }),
        'no-api': Flags.boolean({
            description:
                'Disable API-based enhancements for commands where authorization is optional. Suppresses ' +
                'warnings about missing credentials.',
            helpGroup: 'Global',
        }),
        headless: Flags.boolean({
            description:
                'Disable all interactive flows and format output for easy parsing.',
            helpGroup: 'Global',
        }),
        caller: Flags.string({
            description: 'The integration that is calling the CLI.',
            helpGroup: 'Global',
            options: [
                'github.pr_insights',
                'github.code_usages',
                'gitlab.pr_insights',
                'gitlab.code_usages',
                'bitbucket.pr_insights',
                'bitbucket.code_usages',
                'cli',
                'vscode_extension',
            ],
            hidden: true,
        }),
        'no-browser-auth': Flags.boolean({
            description: 'Disable automatic opening of a browser window',
            default: false,
            helpGroup: 'Global',
            hidden: true,
        }),
    }

    authToken = ''
    personalAccessToken = ''
    projectKey = ''
    orgId = ''
    organization: SavedOrganization | undefined = undefined
    authPath = path.join(this.config.configDir, 'auth.yml')
    configPath = path.join(this.config.configDir, 'user.yml')
    repoConfigPath = '.devcycle/config.yml'
    noApi = false
    caller = 'cli'

    // Override to true in commands that must be authorized in order to function
    authRequired = false
    // Override to true in commands that have "enhanced" functionality enabled by API access
    authSuggested = false
    // Override to true in commands that must be authorized by a user in order to function
    userAuthRequired = false

    userConfig: UserConfigFromFile | null
    repoConfig: RepoConfigFromFile | null
    writer: Writer = new Writer()
    tableOutput: TableOutput = new TableOutput()
    protected configManager: ConfigManager

    async init(): Promise<void> {
        const { flags } = await this.parse(this.constructor as typeof Base)
        this.writer.headless = flags.headless

        if (flags['auth-path']) {
            this.authPath = flags['auth-path']
        }

        if (flags['config-path']) {
            this.configPath = flags['config-path']
        }

        if (flags['repo-config-path']) {
            this.repoConfigPath = flags['repo-config-path']
        }

        if (flags['no-api']) {
            this.noApi = flags['no-api']
        }

        if (flags['caller']) {
            this.caller = flags['caller']
        }

        // Initialize config manager with the paths from flags
        this.configManager = new ConfigManager(
            this.configPath,
            this.repoConfigPath,
            this.writer,
            false, // Not silent for CLI
        )

        this.userConfig = this.configManager.loadUserConfig()
        this.repoConfig = this.configManager.loadRepoConfig()
        this.projectKey =
            flags['project'] ||
            process.env.DEVCYCLE_PROJECT_KEY ||
            process.env.DVC_PROJECT_KEY ||
            this.repoConfig?.project ||
            this.userConfig?.project ||
            ''
        this.organization = this.repoConfig?.org || this.userConfig?.org
        this.orgId = flags['org'] || this.organization?.id
        await this.authorizeApi()
        setDVCReferrer(this.id, this.config.version, this.caller)
    }

    async catch(error: unknown) {
        if (error instanceof Error) {
            if (error instanceof ZodError) {
                this.reportZodValidationErrors(error)
            } else {
                this.writer.showError(error.message)
            }
            Object.assign(error, { skipOclifErrorHandling: 1 })
            throw error
        }
    }

    private async authorizeApi(): Promise<void> {
        const { flags } = await this.parse(this.constructor as typeof Base)
        const noBrowser = flags['no-browser-auth']
        const auth = new ApiAuth(
            this.authPath,
            this.config.cacheDir,
            this.writer,
        )
        await this.offerKeychainMigration(flags.headless)
        this.authToken = await auth.getToken(flags, this.orgId)
        this.personalAccessToken = await auth.getPersonalToken()

        if (!this.personalAccessToken && this.userAuthRequired) {
            const ssoAuth = new SSOAuth(this.writer, this.authPath)
            const tokens = await ssoAuth.getAccessToken(noBrowser)
            this.personalAccessToken = tokens.personalAccessToken
        }

        if (!this.hasToken()) {
            if (this.authRequired) {
                throw new Error(
                    'Authorization is required to use this command.\n' +
                        'Please login using "dvc login sso" ' +
                        'or pass credentials using the --client-id and --client-secret flags.',
                )
            } else if (this.authSuggested && !flags['no-api']) {
                this.writer.warningMessage(
                    'This command has limited functionality without Authorization.' +
                        'Use the "--no-api" flag to suppress this warning',
                )
            }
            return
        } else if (this.authRequired && this.isAuthExpired()) {
            throw new Error(
                'Authorization token has expired.\n' +
                    'Please login using "dvc login again" ',
            )
        }
    }

    /**
     * Asks once to move plaintext SSO tokens from the auth file to the OS
     * keychain. The CLI does not ask again after the user declines.
     */
    private async offerKeychainMigration(headless: boolean): Promise<void> {
        // A login replaces the tokens and a logout deletes them
        const isLoginOrLogout =
            this.id === 'logout' || Boolean(this.id?.startsWith('login'))
        if (
            isLoginOrLogout ||
            isLegacyAuthStorageForced() ||
            !canUseKeychainInteractively(headless)
        ) {
            return
        }

        let config: AuthConfig | null
        try {
            config = readAuthFile(this.authPath)
        } catch {
            return
        }
        const sso = config?.sso
        if (!sso || sso.keychainMigrationDeclined || !hasPlaintextTokens(sso)) {
            return
        }

        this.writer.infoMessage(
            `Your DevCycle tokens are stored in plaintext at ${this.authPath}.`,
        )
        this.writer.infoMessage(
            'The CLI can move them to the OS keychain, which is more secure. The OS can ask you to allow access.',
        )
        const { migrate } = await inquirer.prompt<{ migrate: boolean }>([
            {
                type: 'confirm',
                name: 'migrate',
                message: 'Move the tokens to the keychain now?',
                default: true,
            },
        ])

        if (!migrate) {
            declineKeychainMigration(this.authPath)
            this.writer.infoMessage(
                'The CLI will not ask again. To move the tokens later, run "dvc logout", then "dvc login sso".',
            )
            return
        }

        const result = await migrateTokensToKeychain(this.authPath)
        if (result.status === 'error') {
            this.writer.warningMessage(
                `Could not move all tokens to the OS keychain: ${result.error.message}\n` +
                    'The remaining tokens stay in plaintext and the CLI will not ask again. ' +
                    'To try again, unlock the keychain, then run "dvc logout" and "dvc login sso".',
            )
            return
        }
        this.writer.successMessage(
            'Moved your DevCycle tokens to the OS keychain.',
        )
    }

    updateUserConfig(
        changes: Partial<UserConfigFromFile>,
    ): UserConfigFromFile | null {
        return this.configManager.updateUserConfig(changes)
    }

    updateRepoConfig(
        changes: Partial<RepoConfigFromFile>,
    ): RepoConfigFromFile | null {
        return this.configManager.updateRepoConfig(changes)
    }

    isAuthExpired() {
        const tokenExpiry = getTokenExpiry(this.authToken)
        return !tokenExpiry || tokenExpiry < Date.now()
    }

    async requireProject(
        projectFlag?: string,
        headless?: boolean,
    ): Promise<Project> {
        const projects = await fetchProjects(this.authToken)

        const findProjectByKey = (key: string) => {
            const project = projects.find((proj: Project) => proj.key === key)
            if (!project) {
                throw new Error(
                    `Project details could not be retrieved for configured project: ${key}`,
                )
            }
            this.projectKey = key
            return project
        }

        if (this.projectKey !== '') {
            return findProjectByKey(this.projectKey)
        }

        if (headless && !projectFlag) {
            throw new Error('In headless mode, project flag is required.')
        } else if (projectFlag) {
            return findProjectByKey(projectFlag)
        } else {
            const project = await promptForProject(projects)
            this.projectKey = project.key
            const { shouldSave } = await inquirer.prompt([
                {
                    name: 'shouldSave',
                    message:
                        'Do you want to use this project for all future commands?',
                    type: 'confirm',
                },
            ])
            if (shouldSave) {
                await this.updateUserConfig({ project: this.projectKey })
            }
        }

        return findProjectByKey(this.projectKey)
    }

    hasToken(): boolean {
        return this.authToken !== ''
    }

    public async populateParameters<ResourceType>(
        paramClass: ClassConstructor<ResourceType>,
        prompts: Prompt[],
        flags: Record<string, unknown> = {},
        isUpdate = false,
    ): Promise<ResourceType> {
        if (flags.headless) {
            const params = plainToClass(paramClass, flags)
            validateParams(params, {
                whitelist: true,
                skipMissingProperties: isUpdate,
            })
            return params
        }

        const filteredPrompts = filterPrompts(prompts, flags)
        const answers =
            await this.populateParametersWithInquirer(filteredPrompts)

        const params = plainToClass(
            paramClass,
            mergeFlagsAndAnswers(flags, answers),
        )
        validateParams(params, {
            whitelist: true,
            skipMissingProperties: isUpdate,
        })
        return params
    }

    public async populateParametersWithZod<
        ResourceType extends Record<string, ZodTypeAny>,
    >(
        schema: ZodObject<ResourceType>,
        prompts: Prompt[],
        flags: Record<string, unknown>,
    ): Promise<z.infer<typeof schema>> {
        let input = flags
        if (!flags.headless) {
            input = await this.populateParametersWithFlags(prompts, flags)
        }
        const parse = schema.parse(input, { errorMap })
        return parse
    }
    public async populateParametersWithFlags(
        prompts: Prompt[],
        flags: Record<string, unknown>,
    ) {
        const filteredPrompts = filterPrompts(prompts, flags)
        const answers =
            await this.populateParametersWithInquirer(filteredPrompts)
        return mergeFlagsAndAnswers(flags, answers)
    }

    protected async populateParametersWithInquirer(prompts: Prompt[]) {
        if (!prompts.length) return {}
        return handleCustomPrompts(prompts, this.authToken, this.projectKey)
    }

    protected reportZodValidationErrors(error: ZodError): void {
        reportZodValidationErrors(error, this.writer)
    }
}
