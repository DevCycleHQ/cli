import { execSync } from 'node:child_process'
import parse from 'parse-diff'

export const executeDiff = (diffCommand: string): parse.File[] => {
    const result = execSync(`git diff ${diffCommand}`, {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        maxBuffer: Infinity,
    })
    return parse(result)
}
