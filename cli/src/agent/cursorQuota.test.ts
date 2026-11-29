import { afterEach, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cursorQuotaBuckets, probeCursorQuota } from './cursorQuota'
import * as availability from './agentAvailability'
import * as systemTools from '@/utils/windowsSystemTools'

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

function mockDashboard(usage: () => Response, plan: () => Response = () => Response.json({})) {
    const usageRequest = vi.fn((_url: string, _options: RequestInit) => usage())
    const planRequest = vi.fn((_url: string, _options: RequestInit) => plan())
    vi.stubGlobal('fetch', async (url: string, options: RequestInit) =>
        url.endsWith('/GetPlanInfo') ? planRequest(url, options) : usageRequest(url, options))
    return { usageRequest, planRequest }
}

it('keeps an explicitly unused pool and omits pools that were not reported', () => {
    expect(cursorQuotaBuckets({ billingCycleEnd: '1795800000000', planUsage: { autoPercentUsed: 0, includedSpend: 3, limit: 4 } }))
        .toEqual([
            { id: 'included', label: 'Included plan usage', usedPercent: 75, remainingPercent: 25, resetsAt: 1795800000000 },
            { id: 'auto', label: 'Auto', usedPercent: 0, remainingPercent: 100, resetsAt: 1795800000000 },
        ])
    expect(cursorQuotaBuckets({ planUsage: {} })).toEqual([])
})

it('omits the duplicate Auto pool only when reported usage has the unified shape', () => {
    const planUsage = { totalPercentUsed: 12, autoPercentUsed: 12 }
    expect(cursorQuotaBuckets({ planUsage }).map(bucket => bucket.id)).toEqual(['included'])
    expect(cursorQuotaBuckets({ planUsage: { ...planUsage, apiPercentUsed: 0 } }).map(bucket => bucket.id))
        .toEqual(['included', 'auto', 'api'])
})

it('uses the weekly included reset and ignores legacy pool counters for a merged plan', () => {
    const usage = {
        billingCycleEnd: '1795800000000',
        planUsage: { isMerged: true, totalPercentUsed: 64, autoPercentUsed: 64, apiPercentUsed: 0 }
    }
    const planInfo = { includedUsagePeriod: 'INCLUDED_USAGE_PERIOD_WEEKLY' }
    const included = { id: 'included', label: 'Included plan usage', usedPercent: 64, remainingPercent: 36 }
    expect(cursorQuotaBuckets(usage, { planInfo: { ...planInfo, includedUsageResetsAt: '1794900000000' } }))
        .toEqual([{ ...included, resetsAt: 1794900000000 }])
    expect(cursorQuotaBuckets(usage, { planInfo: { ...planInfo, includedUsageResetsAt: new Date(1794900000000).toISOString() } }))
        .toEqual([{ ...included, resetsAt: 1794900000000 }])
    expect(cursorQuotaBuckets(usage, { planInfo })).toEqual([{ ...included, resetsAt: null }])
    expect(cursorQuotaBuckets(usage)).toEqual([{ ...included, resetsAt: null }])
    expect(cursorQuotaBuckets({ ...usage, planUsage: { ...usage.planUsage, isMerged: false } }, { planInfo }))
        .toEqual([{ ...included, resetsAt: null }])
    expect(cursorQuotaBuckets(usage, { planInfo: { includedUsagePeriod: 'MONTHLY' } }))
        .toEqual([{ ...included, resetsAt: 1795800000000 }])
})

it('shows zero usage when a positive included allowance is reported without usage values', () => {
    expect(cursorQuotaBuckets({ planUsage: { limit: 20 } })).toEqual([
        { id: 'included', label: 'Included plan usage', usedPercent: 0, remainingPercent: 100, resetsAt: null }
    ])
})

it.skipIf(process.platform !== 'linux')('uses the configured Linux store and reports when it is unavailable', async () => {
    vi.spyOn(availability, 'getAgentAvailability').mockReturnValue({ agent: 'cursor', available: true })
    const { usageRequest: fetcher } = mockDashboard(() => Response.json({ planUsage: { totalPercentUsed: 18 } }))
    const root = await mkdtemp(join(tmpdir(), 'hapi-cursor-quota-'))
    try {
        const config = join(root, 'cursor')
        await mkdir(config)
        const auth = join(config, 'auth.json')
        const env = { XDG_CONFIG_HOME: root, PATH: root }
        await writeFile(auth, JSON.stringify({ accessToken: 'file-test-login' }))
        expect((await probeCursorQuota(env, 500)).status).toBe('ok')
        expect(fetcher.mock.calls[0][1].headers).toMatchObject({ authorization: 'Bearer file-test-login' })

        await writeFile(auth, JSON.stringify({ storedIn: 'os-secret-store' }))
        expect(await probeCursorQuota(env, 500, true)).toMatchObject({ status: 'unavailable', note: expect.stringContaining('secret-tool') })
        await writeFile(join(root, 'secret-tool'), '#!/bin/sh\nexit 1\n', { mode: 0o700 })
        expect(await probeCursorQuota(env, 500, true)).toMatchObject({ status: 'unavailable', note: expect.stringContaining('Unlock the Cursor keyring') })
        expect(fetcher).toHaveBeenCalledTimes(1)

        await writeFile(join(root, 'secret-tool'), [
            '#!/bin/sh',
            '[ "$#" = 6 ] && [ "$1" = search ] && [ "$2" = --unlock ] || exit 1',
            '/bin/sleep 0.7',
            'printf \'%s\\n\' \'secret = {"accessToken":"keyring-test-login"}\'',
        ].join('\n'), { mode: 0o700 })
        expect((await probeCursorQuota(env, 500)).status).toBe('unavailable')
        expect(fetcher).toHaveBeenCalledTimes(1)
        const quota = await probeCursorQuota(env, 500, true)
        expect(quota.status).toBe('ok')
        expect(fetcher.mock.calls[1][1].headers).toMatchObject({ authorization: 'Bearer keyring-test-login' })
        expect(JSON.stringify(quota)).not.toContain('keyring-test-login')
        expect((await probeCursorQuota(env, 500)).status).toBe('ok')
        expect(fetcher.mock.calls[2][1].headers).toMatchObject({ authorization: 'Bearer keyring-test-login' })
    } finally {
        await rm(root, { recursive: true, force: true })
    }
})

it.skipIf(process.platform === 'win32')('reads a Windows DPAPI login through the current-user system tool', async () => {
    vi.spyOn(availability, 'getAgentAvailability').mockReturnValue({ agent: 'cursor', available: true })
    const { usageRequest: fetcher } = mockDashboard(() => Response.json({ planUsage: { totalPercentUsed: 18 } }))
    const root = await mkdtemp(join(tmpdir(), 'hapi-cursor-windows-quota-'))
    const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!
    try {
        const config = join(root, 'Cursor')
        await mkdir(config)
        Object.defineProperty(process, 'platform', { value: 'win32' })
        const env = { APPDATA: root }
        const auth = join(config, 'auth.json')
        await writeFile(auth, JSON.stringify({ accessToken: 'windows-file-login' }))
        expect((await probeCursorQuota(env, 500)).status).toBe('ok')
        expect(fetcher.mock.calls[0][1].headers).toMatchObject({ authorization: 'Bearer windows-file-login' })
        await writeFile(auth, JSON.stringify({ storedIn: 'os-secret-store' }))
        expect(await probeCursorQuota(env, 500)).toMatchObject({ status: 'unavailable', note: expect.stringContaining('Windows') })
        const powerShell = join(root, 'mock-powershell')
        const clear = Buffer.from(JSON.stringify({ accessToken: 'windows-dpapi-login' })).toString('base64')
        await writeFile(powerShell, [
            '#!/bin/sh', 'IFS= read -r encrypted || :', '[ "$encrypted" = c3ludGhldGlj ] || exit 1',
            `printf '%s' '${clear}'`,
        ].join('\n'), { mode: 0o700 })
        vi.spyOn(systemTools, 'windowsSystemTool').mockReturnValue(powerShell)
        await writeFile(join(config, 'auth.dpapi'), JSON.stringify({ version: 1, dpapi: 'c3ludGhldGlj' }))
        const quota = await probeCursorQuota(env, 500)
        expect(quota.status).toBe('ok')
        expect(fetcher.mock.calls[1][1].headers).toMatchObject({ authorization: 'Bearer windows-dpapi-login' })
        expect(JSON.stringify(quota)).not.toContain('windows-dpapi-login')
    } finally {
        Object.defineProperty(process, 'platform', originalPlatform)
        await rm(root, { recursive: true, force: true })
    }
})

it('queries the fixed first-party service and keeps authentication out of returned records', async () => {
    vi.spyOn(availability, 'getAgentAvailability').mockReturnValue({ agent: 'cursor', available: true })
    const { usageRequest: fetcher, planRequest } = mockDashboard(
        () => Response.json({ billingCycleEnd: '1795800000000', planUsage: { totalPercentUsed: 18 } }),
        () => Response.json({ planInfo: { includedUsagePeriod: 'WEEKLY', includedUsageResetsAt: '1794900000000' } })
    )
    const quota = await probeCursorQuota({ CURSOR_AUTH_TOKEN: 'example-login' }, 500)
    expect(fetcher).toHaveBeenCalledWith('https://api2.cursor.sh/aiserver.v1.DashboardService/GetCurrentPeriodUsage',
        expect.objectContaining({ redirect: 'error', method: 'POST' }))
    expect(planRequest).toHaveBeenCalledWith('https://api2.cursor.sh/aiserver.v1.DashboardService/GetPlanInfo',
        expect.objectContaining({ redirect: 'error', method: 'POST' }))
    expect(quota.status).toBe('ok')
    expect(quota.buckets[0]).toMatchObject({ remainingPercent: 82, resetsAt: 1794900000000 })
    expect(JSON.stringify(quota)).not.toContain('example-login')
    await probeCursorQuota({ CURSOR_AUTH_TOKEN: 'example-login', CURSOR_API_ENDPOINT: 'https://example.invalid' }, 500)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(planRequest).toHaveBeenCalledTimes(1)
})

it('keeps missing quota and failed login distinct from an unused plan', async () => {
    vi.spyOn(availability, 'getAgentAvailability').mockReturnValue({ agent: 'cursor', available: true })
    const usage = vi.fn().mockReturnValueOnce(Response.json({ planUsage: { limit: 0 } }))
        .mockReturnValueOnce(new Response(null, { status: 401 }))
    mockDashboard(usage, () => new Response(null, { status: 503 }))
    const env = { CURSOR_AUTH_TOKEN: 'example-login' }
    expect(await probeCursorQuota(env, 500)).toMatchObject({ status: 'unavailable', buckets: [] })
    expect(await probeCursorQuota(env, 500)).toMatchObject({
        status: 'unauthenticated', buckets: [], note: expect.stringContaining('Sign in to Cursor on the runner')
    })
})
