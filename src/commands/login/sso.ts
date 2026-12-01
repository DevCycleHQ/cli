import 'reflect-metadata'

import SSOAuth from '../../auth/SSOAuth'
import AuthCommand from '../authCommand'

export default class LoginSSO extends AuthCommand {
    static hidden = false
    static description =
        'Log in through the DevCycle Universal Login. This will open a browser window. ' +
        'The CLI stores the tokens in the OS keychain (macOS Keychain, Windows Credential Manager ' +
        'or Linux Secret Service) when it is available. To store the tokens in plaintext in ' +
        'auth.yml, set DEVCYCLE_USE_LEGACY_AUTH_STORAGE=1.'
    static examples = []

    public async run(): Promise<void> {
        const { flags } = await this.parse(LoginSSO)
        const noBrowser = flags['no-browser-auth']

        const ssoAuth = new SSOAuth(this.writer, this.authPath)
        const tokens = await ssoAuth.getAccessToken(noBrowser)
        this.authToken = tokens.accessToken
        this.personalAccessToken = tokens.personalAccessToken
        await this.setOrganizationAndProject()
    }
}
