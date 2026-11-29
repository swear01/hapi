import { execFile } from 'node:child_process'
import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { z } from 'zod'
import type { AgentQuotaAccount, AgentQuotaBucket } from '@hapi/protocol/apiTypes'
import { getAgentAvailability } from './agentAvailability'
import { windowsSystemTool } from '@/utils/windowsSystemTools'

const dashboard = 'https://api2.cursor.sh/aiserver.v1.DashboardService'
const execFileAsync = promisify(execFile)
const storedLoginSchema = z.object({
    accessToken: z.string().trim().optional(),
    storedIn: z.string().optional()
})
// The quota RPC allows 20 seconds. Leave 5 seconds for Cursor HTTPS and 3 for RPC overhead.
const LINUX_KEYRING_UNLOCK_TIMEOUT_MS = 12_000
const missingSecretTool = Symbol('missing secret-tool')
type LinuxKeyringLogin = string | typeof missingSecretTool | null
let linuxLogin: { path: string; modified: number; token: Promise<LinuxKeyringLogin> } | undefined
const timestampSchema = z.union([z.string(), z.number()]).optional().catch(undefined)
const planInfoSchema = z.object({
    isMerged: z.boolean().optional(),
    planInfo: z.object({
        includedUsagePeriod: z.string().optional(),
        includedUsageResetsAt: timestampSchema,
    }).optional(),
})
const usageSchema = z.object({
    billingCycleEnd: timestampSchema,
    isMerged: z.boolean().optional(),
    planUsage: z.object({
        isMerged: z.boolean().optional(),
        totalPercentUsed: z.number().nonnegative().optional(),
        autoPercentUsed: z.number().nonnegative().optional(),
        apiPercentUsed: z.number().nonnegative().optional(),
        includedSpend: z.number().nonnegative().optional(),
        limit: z.number().positive().optional().catch(undefined),
    }).optional(),
})

function resetTime(value: string | number | undefined): number | null {
    const milliseconds = Number(value)
    const timestamp = Number.isNaN(milliseconds) && typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)
        ? Date.parse(value)
        : milliseconds
    return Number.isSafeInteger(timestamp) && timestamp > 0 && timestamp <= 8.64e15 ? timestamp : null
}

export function cursorQuotaBuckets(response: unknown, planResponse?: unknown): AgentQuotaBucket[] {
    const { billingCycleEnd, isMerged, planUsage } = usageSchema.parse(response)
    if (!planUsage) return []
    const metadata = planInfoSchema.safeParse(planResponse).data
    const period = metadata?.planInfo?.includedUsagePeriod?.toUpperCase()
    const weekly = period === 'WEEKLY' || period === 'INCLUDED_USAGE_PERIOD_WEEKLY'
    const monthly = period === 'MONTHLY' || period === 'INCLUDED_USAGE_PERIOD_MONTHLY'
    const merged = planUsage.isMerged ?? isMerged ?? metadata?.isMerged
    const unified = weekly || (merged ?? (planUsage.autoPercentUsed !== undefined
        && planUsage.autoPercentUsed === planUsage.totalPercentUsed && planUsage.apiPercentUsed === undefined))
    const billingReset = resetTime(billingCycleEnd)
    const includedReset = resetTime(metadata?.planInfo?.includedUsageResetsAt)
        ?? (monthly || (!weekly && !unified) ? billingReset : null)
    const total = planUsage.totalPercentUsed ?? (unified ? planUsage.autoPercentUsed : undefined) ?? (planUsage.limit
        ? 100 * (planUsage.includedSpend ?? 0) / planUsage.limit : undefined)
    const buckets: AgentQuotaBucket[] = []
    for (const [id, label, percent, resetsAt] of [
        ['included', 'Included plan usage', total, includedReset],
        ['auto', 'Auto', unified ? undefined : planUsage.autoPercentUsed, billingReset],
        ['api', 'API', unified ? undefined : planUsage.apiPercentUsed, billingReset],
    ] as const) {
        if (percent === undefined) continue
        const usedPercent = Math.min(100, percent)
        buckets.push({ id, label, usedPercent, remainingPercent: 100 - usedPercent, resetsAt })
    }
    return buckets
}

async function readLinuxKeyringLogin(env: NodeJS.ProcessEnv, timeoutMs: number): Promise<LinuxKeyringLogin> {
    try {
        const { stdout } = await execFileAsync('secret-tool', [
            'search', '--unlock', 'service', 'cursor-credentials', 'account', 'cursor-user'
        ], { env, timeout: timeoutMs, maxBuffer: 32_768 })
        const secret = /^secret = (.*)$/m.exec(stdout)?.[1].trim()
        if (!secret) return null
        const credential = storedLoginSchema.safeParse(JSON.parse(secret))
        return credential.data?.accessToken || null
    } catch (error) {
        if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return missingSecretTool
        return null
    }
}

async function readWindowsDpapiLogin(config: string, env: NodeJS.ProcessEnv, timeoutMs: number): Promise<string | null> {
    try {
        const blob = z.object({ version: z.literal(1), dpapi: z.string().min(1) })
            .parse(JSON.parse(await readFile(join(config, 'auth.dpapi'), 'utf8')))
        const command = [
            "$ErrorActionPreference = 'Stop'",
            'Add-Type -AssemblyName System.Security',
            '$encrypted = [Convert]::FromBase64String([Console]::In.ReadToEnd())',
            '$plain = [Security.Cryptography.ProtectedData]::Unprotect($encrypted, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)',
            '[Console]::Out.Write([Convert]::ToBase64String($plain))'
        ].join('; ')
        const result = execFileAsync(windowsSystemTool('powershell', env), [
            '-NoProfile', '-NonInteractive', '-Command', command
        ], { env, timeout: timeoutMs, maxBuffer: 32_768, windowsHide: true })
        result.child.stdin?.on('error', () => {})
        result.child.stdin?.end(blob.dpapi)
        const { stdout } = await result
        const credential = storedLoginSchema.parse(JSON.parse(Buffer.from(stdout.trim(), 'base64').toString('utf8')))
        return credential.accessToken || null
    } catch {
        return null
    }
}

async function readLogin(env: NodeJS.ProcessEnv, timeoutMs: number, refresh: boolean): Promise<LinuxKeyringLogin | undefined> {
    if (env.CURSOR_AUTH_TOKEN?.trim()) return env.CURSOR_AUTH_TOKEN.trim()
    const home = env.HOME || env.USERPROFILE || homedir()
    if (process.platform === 'darwin') {
        try {
            const result = await execFileAsync('/usr/bin/security', [
                'find-generic-password', '-s', 'cursor-access-token', '-a', 'cursor-user', '-w',
            ], { timeout: timeoutMs, maxBuffer: 32_768 })
            if (result.stdout.trim()) return result.stdout.trim()
        } catch { /* Cursor also supports file-backed login. */ }
    }
    const config = process.platform === 'darwin' ? join(home, '.cursor')
        : process.platform === 'win32' ? join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'Cursor')
        : join(env.XDG_CONFIG_HOME || join(home, '.config'), 'cursor')
    try {
        const authPath = join(config, 'auth.json')
        const { accessToken, storedIn } = storedLoginSchema.parse(JSON.parse(await readFile(authPath, 'utf8')))
        if (accessToken) return accessToken
        if (process.platform === 'linux' && storedIn === 'os-secret-store') {
            const modified = (await stat(authPath)).mtimeMs
            if (refresh) {
                linuxLogin = { path: authPath, modified, token: readLinuxKeyringLogin(env, LINUX_KEYRING_UNLOCK_TIMEOUT_MS) }
            }
            // An explicit refresh may prompt the runner user to unlock the keyring.
            return linuxLogin?.path === authPath && linuxLogin.modified === modified ? await linuxLogin.token : null
        }
        if (process.platform === 'win32' && storedIn === 'os-secret-store') {
            return await readWindowsDpapiLogin(config, env, timeoutMs)
        }
        return undefined
    } catch { return undefined }
}

export async function probeCursorQuota(env: NodeJS.ProcessEnv, timeoutMs: number, refresh = false): Promise<AgentQuotaAccount> {
    const { available } = getAgentAvailability('cursor', env)
    const account: AgentQuotaAccount = { agent: 'cursor', available, status: 'unavailable', updatedAt: Date.now(), buckets: [] }
    if (!available) return account
    if ([env.CURSOR_API_ENDPOINT, env.CURSOR_API_BASE_URL].some(value => value && value.replace(/\/$/, '') !== 'https://api2.cursor.sh')
        || (env.CURSOR_API_KEY && !env.CURSOR_AUTH_TOKEN)) {
        return { ...account, status: 'custom_provider' }
    }
    const token = await readLogin(env, timeoutMs, refresh)
    if (token === missingSecretTool) return { ...account, note: 'Install secret-tool on the runner and make it available on PATH.' }
    if (token === null) return { ...account, note: process.platform === 'linux'
        ? (refresh
            ? 'Unlock the Cursor keyring on the runner, then refresh quotas.'
            : 'Cursor uses the runner’s Linux keyring.')
        : 'Cursor’s Windows credential store is unavailable to this runner.' }
    if (!token) return { ...account, status: 'unauthenticated' }
    try {
        const signal = AbortSignal.timeout(timeoutMs)
        const request = (method: 'GetCurrentPeriodUsage' | 'GetPlanInfo') => fetch(`${dashboard}/${method}`, {
            method: 'POST', redirect: 'error', signal,
            headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'connect-protocol-version': '1' },
            body: '{}',
        })
        const plan = request('GetPlanInfo').then(res => res.ok ? res.json() : undefined).catch(() => undefined)
        const res = await request('GetCurrentPeriodUsage')
        if (res.status === 401) {
            const cached = linuxLogin
            if (cached && await cached.token === token && linuxLogin === cached) linuxLogin = undefined
            return { ...account, status: 'unauthenticated', note: 'Sign in to Cursor on the runner, then refresh quotas.' }
        }
        if (!res.ok) return { ...account, status: 'error', note: `Cursor usage service returned HTTP ${res.status}.` }
        const buckets = cursorQuotaBuckets(await res.json(), await plan)
        return buckets.length ? { ...account, status: 'ok', buckets }
            : { ...account, note: 'Cursor did not report included quota for this plan.' }
    } catch {
        return { ...account, status: 'error', note: 'Could not read quota from the Cursor usage service.' }
    }
}
