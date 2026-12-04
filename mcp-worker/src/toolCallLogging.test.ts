import { describe, expect, it, vi, afterEach } from 'vitest'
import {
    buildToolCallLog,
    describeResult,
    logToolCall,
} from './toolCallLogging'

describe('describeResult', () => {
    it('treats null, undefined and empty string as empty', () => {
        expect(describeResult(null)).toEqual({ emptyResult: true })
        expect(describeResult(undefined)).toEqual({ emptyResult: true })
        expect(describeResult('')).toEqual({ emptyResult: true })
    })

    it('counts arrays', () => {
        expect(describeResult([])).toEqual({
            emptyResult: true,
            resultCount: 0,
        })
        expect(describeResult([1, 2, 3])).toEqual({
            emptyResult: false,
            resultCount: 3,
        })
    })

    it('counts the single array field of a wrapper object', () => {
        expect(describeResult({ features: [] })).toEqual({
            emptyResult: true,
            resultCount: 0,
        })
        expect(
            describeResult({ result: [{ key: 'a' }], dashboardLink: 'x' }),
        ).toEqual({ emptyResult: false, resultCount: 1 })
    })

    it('treats an empty object as empty and other objects as non-empty', () => {
        expect(describeResult({})).toEqual({ emptyResult: true })
        expect(describeResult({ key: 'my-feature' })).toEqual({
            emptyResult: false,
        })
    })
})

describe('buildToolCallLog', () => {
    it('logs a successful call without any result content', () => {
        const log = buildToolCallLog('list_features', 12.6, {
            result: [{ key: 'secret-feature-key', _id: 'abc' }],
        })
        expect(log).toEqual({
            event: 'mcp_tool_call',
            tool: 'list_features',
            outcome: 'success',
            durationMs: 13,
            emptyResult: false,
            resultCount: 1,
        })
        expect(JSON.stringify(log)).not.toContain('secret-feature-key')
    })

    it('logs only the categorized error type, not the message', () => {
        const log = buildToolCallLog('get_feature', 5, {
            error: new Error('Feature secret-feature-key not found (404)'),
        })
        expect(log).toEqual({
            event: 'mcp_tool_call',
            tool: 'get_feature',
            outcome: 'error',
            durationMs: 5,
            errorType: 'RESOURCE_NOT_FOUND',
        })
        expect(JSON.stringify(log)).not.toContain('secret-feature-key')
    })
})

describe('logToolCall', () => {
    afterEach(() => vi.restoreAllMocks())

    it('writes a single JSON line', () => {
        const spy = vi.spyOn(console, 'log').mockImplementation(() => {})
        logToolCall(buildToolCallLog('list_projects', 1, { result: [] }))
        expect(spy).toHaveBeenCalledTimes(1)
        expect(JSON.parse(spy.mock.calls[0][0] as string)).toMatchObject({
            event: 'mcp_tool_call',
            tool: 'list_projects',
            emptyResult: true,
        })
    })
})
