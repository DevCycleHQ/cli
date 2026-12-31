import { execSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { executeDiff } from './diff'

describe('executeDiff', () => {
    const originalCwd = process.cwd()
    let repo: string

    const git = (command: string) =>
        execSync(
            `git -c user.name=test -c user.email=test@example.com -c commit.gpgsign=false ${command}`,
            { cwd: repo, stdio: 'ignore' },
        )

    beforeEach(() => {
        repo = fs.mkdtempSync(path.join(os.tmpdir(), 'dvc-diff-'))
        git('init')
        fs.writeFileSync(path.join(repo, 'app.js'), 'one\n')
        git('add app.js')
        git('commit -m initial')
        fs.writeFileSync(path.join(repo, 'app.js'), 'two\n')
        process.chdir(repo)
    })

    afterEach(() => {
        process.chdir(originalCwd)
        fs.rmSync(repo, { recursive: true, force: true })
    })

    it('leaves an existing diff.txt in the working directory alone', () => {
        fs.writeFileSync('diff.txt', 'my notes\n')

        const files = executeDiff('HEAD')

        expect(files.map((file) => file.to)).to.deep.equal(['app.js'])
        expect(fs.existsSync('diff.txt')).to.equal(true)
        expect(fs.readFileSync('diff.txt', 'utf8')).to.equal('my notes\n')
    })
})
