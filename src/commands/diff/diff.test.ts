import { test } from '@oclif/test'
import { expect, vi } from 'vitest'
import { AUTH_URL, BASE_URL } from '../../api/common'

process.env = {}

describe('diff', () => {
    test.stdout()
        .command([
            'diff',
            '--file',
            './test-utils/fixtures/diff/e2e',
            '--no-api',
        ])
        .it('runs against a test file', (ctx) => {
            expect(ctx.stdout).toMatchSnapshot()
        })

    test.stdout()
        .command([
            'diff',
            '--file',
            './test-utils/fixtures/diff/added-removed-files',
            '--exclude',
            'dist/*',
            '--no-api',
        ])
        .it('applies --exclude to added and removed files', (ctx) => {
            expect(ctx.stdout).toContain('from-src')
            expect(ctx.stdout).not.toContain('added-in-dist')
            expect(ctx.stdout).not.toContain('removed-from-dist')
        })

    test.stdout()
        .command([
            'diff',
            '--file',
            './test-utils/fixtures/diff/e2e',
            '--match-pattern',
            'js=checkVariable\\(\\w*,\\s*([^,)]*)',
            '--no-api',
        ])
        .it('runs against a test file with a custom matcher', (ctx) => {
            expect(ctx.stdout).toMatchSnapshot()
        })

    test.stdout()
        .command([
            'diff',
            '--file',
            './test-utils/fixtures/diff/e2e',
            '--repo-config-path',
            './test-utils/fixtures/configs/customMatcherConfig.yml',
            '--no-api',
        ])
        .it(
            'runs against a test file with a custom matcher specified in a config file',
            (ctx) => {
                expect(ctx.stdout).toMatchSnapshot()
            },
        )

    test.stdout()
        .command([
            'diff',
            '--file',
            'test-utils/fixtures/diff/custom-pattern',
            '--match-pattern',
            'jsx=useDVCVariable\\(\\s*([^,)]*)\\s*,\\s*(?:[^),]*|{[^}]*})\\)',
            '--var-alias',
            'ALIASED_VARIABLE=my-variable',
            '--no-api',
        ])
        .it('identifies an aliased variable with a custom matcher', (ctx) => {
            expect(ctx.stdout).toMatchSnapshot()
        })

    test.stdout()
        .command([
            'diff',
            '--file',
            'test-utils/fixtures/diff/custom-pattern-value',
            '--match-pattern',
            'jsx=useDVCVariableValue\\(\\s*([^,)]*)\\s*,\\s*(?:[^),]*|{[^}]*})\\)',
            '--var-alias',
            'ALIASED_VARIABLE_VALUE=my-variable',
            '--no-api',
        ])
        .it(
            'identifies an aliased variable value with a custom matcher',
            (ctx) => {
                expect(ctx.stdout).toMatchSnapshot()
            },
        )

    let stderrSpy: ReturnType<typeof vi.spyOn> | undefined
    let consoleErrorSpy: ReturnType<typeof vi.spyOn> | undefined
    test.nock(AUTH_URL, (api) => {
        api.post('/oauth/token', {
            grant_type: 'client_credentials',
            client_id: 'client',
            client_secret: 'secret',
            audience: 'https://api.devcycle.com/',
        }).reply(403, {
            message: 'Failed auth',
        })
    })
        .do(() => {
            stderrSpy = vi.spyOn(process.stderr, 'write' as any)
            consoleErrorSpy = vi.spyOn(console, 'error')
        })
        .stdout()
        .stderr()
        .command([
            'diff',
            '--file',
            './test-utils/fixtures/diff/e2e',
            '--client-id',
            'client',
            '--client-secret',
            'secret',
            '--project',
            'project',
        ])
        .catch((error) => null)
        .it('runs with failed api authorization', () => {
            const stderrCalls = (stderrSpy?.mock.calls || []).flat().join('')
            const consoleErrCalls = (consoleErrorSpy?.mock.calls || [])
                .flat()
                .join(' ')
            const combined = `${stderrCalls}${consoleErrCalls}`
            expect(combined).toContain(
                'Failed to authenticate with the DevCycle API. Check your credentials.',
            )
            stderrSpy?.mockRestore()
            consoleErrorSpy?.mockRestore()
        })

    test.stdout()
        .command([
            'diff',
            '--file',
            './test-utils/fixtures/diff/e2e',
            '--no-api',
            '--pr-link',
            'https://example.com',
        ])
        .it('runs against a test file and linkifies the output', (ctx) => {
            expect(ctx.stdout).toMatchSnapshot()
        })

    test.stdout()
        .command([
            'diff',
            '--file',
            './test-utils/fixtures/diff/e2e',
            '--no-api',
            '--pr-link',
            'https://bitbucket.org/devcyclehq/test-code-refs-pipes/pull-requests/7',
        ])
        .it(
            'runs against a test file and linkifies the output for a bitbucket PR',
            (ctx) => {
                expect(ctx.stdout).toMatchSnapshot()
            },
        )

    test.stdout()
        .command([
            'diff',
            '--file',
            './test-utils/fixtures/diff/e2e',
            '--no-api',
            '--pr-link',
            'https://gitlab.com/devcycle/devcycle-usages-ci-cd/-/merge_requests/6',
        ])
        .it(
            'runs against a test file and linkifies the output for a gitlab MR',
            (ctx) => {
                expect(ctx.stdout).toMatchSnapshot()
            },
        )

    test.nock(AUTH_URL, (api) => {
        api.post('/oauth/token', {
            grant_type: 'client_credentials',
            client_id: 'client',
            client_secret: 'secret',
            audience: 'https://api.devcycle.com/',
        }).reply(200, {
            access_token: 'token',
        })
    })
        .nock(BASE_URL, { reqheaders: { authorization: 'token' } }, (api) => {
            api.get(/v1\/projects\/project\/variables\/.*/)
                .times(4)
                .reply(200, (uri) => {
                    const parts = uri.split('/')
                    const key = parts[parts.length - 1]
                    if (key.includes('no-exists')) {
                        return null
                    }

                    return {
                        key,
                        type: 'String',
                    }
                })
        })
        .stdout()
        .command([
            'diff',
            '--file',
            'test-utils/fixtures/diff/apiEnrichment/enrichment',
            '--client-id',
            'client',
            '--client-secret',
            'secret',
            '--project',
            'project',
        ])
        .it('enriches output with API data', (ctx) => {
            expect(ctx.stdout).toMatchSnapshot()
        })

    test.nock(AUTH_URL, (api) => {
        api.post('/oauth/token', {
            grant_type: 'client_credentials',
            client_id: 'client',
            client_secret: 'secret',
            audience: 'https://api.devcycle.com/',
        }).reply(200, {
            access_token: 'token',
        })
    })
        .nock(BASE_URL, { reqheaders: { authorization: 'token' } }, (api) => {
            api.get(/v1\/projects\/project\/variables\/.*/)
                .times(4)
                .reply(200, (uri) => {
                    const parts = uri.split('/')
                    const key = parts[parts.length - 1]
                    if (key.includes('no-exists')) {
                        return null
                    }

                    return {
                        key,
                        type: 'String',
                    }
                })
        })
        .stdout()
        .command([
            'diff',
            '--file',
            'test-utils/fixtures/diff/apiEnrichment/enrichment',
            '--client-id',
            'client',
            '--client-secret',
            'secret',
            '--project',
            'project',
            '--caller',
            'github.pr_insights',
        ])
        .it(
            'enriches output with API data when caller is github.pr_insights without outputting API Errors',
            (ctx) => {
                expect(ctx.stdout).toMatchSnapshot()
            },
        )

    test.stdout()
        .command([
            'diff',
            '--file',
            'test-utils/fixtures/diff/aliases/aliased',
            '--no-api',
        ])
        .it('identifies unknown variables and warns about them', (ctx) => {
            expect(ctx.stdout).toMatchSnapshot()
        })

    test.stdout()
        .command([
            'diff',
            '--file',
            'test-utils/fixtures/diff/aliases/aliased',
            '--no-api',
            '--var-alias',
            'SOME_ADDITION=some-addition',
            'VARIABLES.SOME_REMOVAL=some-removal',
        ])
        .it('identifies aliased variables', (ctx) => {
            expect(ctx.stdout).toMatchSnapshot()
        })

    test.stdout()
        .command([
            'diff',
            '--file',
            'test-utils/fixtures/diff/aliases/aliased',
            '--no-api',
            '--repo-config-path',
            './test-utils/fixtures/configs/variableAliasConfig.yml',
        ])
        .it('identifies aliased variables specified in config file', (ctx) => {
            expect(ctx.stdout).toMatchSnapshot()
        })

    test.stdout()
        .command([
            'diff',
            '--file',
            'test-utils/fixtures/diff/readme-examples',
            '--no-api',
            '--repo-config-path',
            './test-utils/fixtures/configs/readmeExamplesConfig.yml',
        ])
        .it(
            'correctly matches using custom patterns from README examples',
            (ctx) => {
                expect(ctx.stdout).toMatchSnapshot()
            },
        )
    test.stdout()
        .command([
            'diff',
            '--file',
            'test-utils/fixtures/diff/optional-accessor',
            '--no-api',
            '--format',
            'markdown',
        ])
        .it('formats the output as markdown', (ctx) => {
            expect(ctx.stdout).toMatchSnapshot()
        })

    test.stdout()
        .command([
            'diff',
            '--file',
            'test-utils/fixtures/diff/optional-accessor',
            '--no-api',
            '--format',
            'markdown-no-html',
        ])
        .it('formats the output as markdown without html', (ctx) => {
            expect(ctx.stdout).toMatchSnapshot()
        })

    test.stdout()
        .command([
            'diff',
            '--file',
            'test-utils/fixtures/diff/optional-accessor',
            '--no-api',
            '--show-regex',
        ])
        .it('outputs the regex patterns used for matching', (ctx) => {
            expect(ctx.stdout).to.contain('Pattern for nodejs parser')
            expect(ctx.stdout).to.contain('Pattern for react parser')
            expect(ctx.stdout).to.contain('Pattern for javascript parser')
        })

    test.stdout()
        .command([
            'diff',
            '--file',
            'test-utils/fixtures/diff/no-change',
            '--no-api',
        ])
        .it(
            'returns "No DevCycle Variables Changed" when there are no changes',
            (ctx) => {
                expect(ctx.stdout).toMatchSnapshot()
            },
        )
})
