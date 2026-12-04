import { describe, expect, it } from 'vitest'
import { buildToolCallLog, describeResult } from './toolCallLogging'

describe('describeResult', () => {
    it.each([
        [null, { emptyResult: true }],
        [{}, { emptyResult: true }],
        [[], { emptyResult: true, resultCount: 0 }],
        [[1, 2], { emptyResult: false, resultCount: 2 }],
        [{ features: [] }, { emptyResult: true, resultCount: 0 }],
        [{ key: 'a' }, { emptyResult: false }],
        [
            {
                result: { availableProjects: [], message: 'x' },
                dashboardLink: 'y',
            },
            { emptyResult: true, resultCount: 0 },
        ],
    ])('%j -> %j', (result, expected) => {
        expect(describeResult(result)).toEqual(expected)
    })
})

describe('buildToolCallLog', () => {
    it('never includes result content or error messages', () => {
        const success = buildToolCallLog('list_features', 12, {
            result: [{ key: 'secret-key' }],
        })
        const failure = buildToolCallLog('get_feature', 5, {
            error: new Error('Feature secret-key not found (404)'),
        })

        expect(success).toEqual({
            event: 'mcp_tool_call',
            tool: 'list_features',
            outcome: 'success',
            durationMs: 12,
            emptyResult: false,
            resultCount: 1,
        })
        expect(failure).toEqual({
            event: 'mcp_tool_call',
            tool: 'get_feature',
            outcome: 'error',
            durationMs: 5,
            errorType: 'RESOURCE_NOT_FOUND',
        })
        expect(JSON.stringify([success, failure])).not.toContain('secret-key')
    })
})
