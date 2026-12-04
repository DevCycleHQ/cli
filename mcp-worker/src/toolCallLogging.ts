import {
    categorizeError,
    extractMeaningfulErrorMessage,
} from '../../src/mcp/utils/errorHandling'

/**
 * One structured log line per MCP tool call, for usage and error analytics.
 *
 * Deliberately carries no customer data: no user, org or project identifiers,
 * no tool arguments, no result payloads and no raw error messages (those can
 * echo feature keys or other customer input). Only the tool name, outcome,
 * duration, a categorized error type and the shape of the result.
 */
export type ToolCallLog = {
    event: 'mcp_tool_call'
    tool: string
    outcome: 'success' | 'error'
    durationMs: number
    errorType?: string
    emptyResult?: boolean
    resultCount?: number
}

/**
 * Describe the shape of a tool result without including any of its content.
 * A result is "empty" when there is nothing useful in it: null/undefined, an
 * empty string, an empty array, or an object with no keys or whose only
 * array fields are all empty (e.g. `{ features: [] }`).
 */
export function describeResult(
    result: unknown,
): Pick<ToolCallLog, 'emptyResult' | 'resultCount'> {
    if (result === null || result === undefined || result === '') {
        return { emptyResult: true }
    }
    if (Array.isArray(result)) {
        return { emptyResult: result.length === 0, resultCount: result.length }
    }
    if (typeof result === 'object') {
        // Unwrap the `{ result, dashboardLink }` envelope from executeWithDashboardLink
        if ('dashboardLink' in result && 'result' in result) {
            return describeResult(result.result)
        }
        const values = Object.values(result as Record<string, unknown>)
        if (values.length === 0) return { emptyResult: true }
        const arrays = values.filter(Array.isArray)
        if (arrays.length === 1) {
            const count = arrays[0].length
            return { emptyResult: count === 0, resultCount: count }
        }
        return { emptyResult: false }
    }
    return { emptyResult: false }
}

type ToolCallOutcome = { result: unknown } | { error: unknown }

export function buildToolCallLog(
    tool: string,
    durationMs: number,
    outcome: ToolCallOutcome,
): ToolCallLog {
    const base = { event: 'mcp_tool_call' as const, tool, durationMs }
    if ('error' in outcome) {
        return {
            ...base,
            outcome: 'error',
            errorType: categorizeError(
                extractMeaningfulErrorMessage(outcome.error),
            ),
        }
    }
    return { ...base, outcome: 'success', ...describeResult(outcome.result) }
}

export function logToolCall(
    tool: string,
    startMs: number,
    outcome: ToolCallOutcome,
): void {
    console.log(
        JSON.stringify(buildToolCallLog(tool, Date.now() - startMs, outcome)),
    )
}
