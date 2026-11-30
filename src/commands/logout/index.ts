import Base from '../base'
import { deleteStoredTokens } from '../../auth/config'

export default class Logout extends Base {
    static hidden = false
    static description =
        'Discards any auth configuration that has been stored in the auth configuration file and the OS keychain.'
    static examples = []

    public async run(): Promise<void> {
        await deleteStoredTokens(this.authPath)
        this.writer.showTogglebotSleep()
    }
}
