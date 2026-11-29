import { describe, expect, it, vi } from 'vitest';
import type { AcpSdkBackend } from '@/agent/backends/acp';
import {
    applyCursorAcpModel,
    applyCursorAcpMode,
    isCursorAutoReviewMode,
    resolveCursorAcpWireId,
    resolveCursorModeAfterPlanApproval,
    setCursorModelOption,
    toCursorAcpMode,
    wireIdForCursorSessionState
} from './cursorModeConfig';

function mockModelBackend(overrides: Record<string, unknown> = {}): AcpSdkBackend {
    return {
        pinSessionModelWireId: vi.fn(),
        ...overrides
    } as unknown as AcpSdkBackend;
}

describe('toCursorAcpMode', () => {
    it('maps HAPI cursor modes to Cursor ACP modes', () => {
        expect(toCursorAcpMode('default')).toBe('agent');
        expect(toCursorAcpMode('yolo')).toBe('agent');
        expect(toCursorAcpMode('autoReview')).toBe('agent');
        expect(toCursorAcpMode('plan')).toBe('plan');
        expect(toCursorAcpMode('ask')).toBe('ask');
        expect(toCursorAcpMode('debug')).toBe('debug');
        expect(isCursorAutoReviewMode('autoReview')).toBe(true);
        expect(isCursorAutoReviewMode('yolo')).toBe(false);
        expect(toCursorAcpMode(undefined)).toBe('agent');
    });
});

describe('resolveCursorModeAfterPlanApproval', () => {
    it('leaves plan/ask for default so Yes can execute the task', () => {
        expect(resolveCursorModeAfterPlanApproval('plan')).toBe('default');
        expect(resolveCursorModeAfterPlanApproval('ask')).toBe('default');
        expect(resolveCursorModeAfterPlanApproval(undefined)).toBe('default');
    });

    it('preserves executable modes (yolo, default, debug, autoReview)', () => {
        expect(resolveCursorModeAfterPlanApproval('yolo')).toBe('yolo');
        expect(resolveCursorModeAfterPlanApproval('default')).toBe('default');
        expect(resolveCursorModeAfterPlanApproval('debug')).toBe('debug');
        expect(resolveCursorModeAfterPlanApproval('autoReview')).toBe('autoReview');
    });
});

describe('applyCursorAcpMode', () => {
    it('prefers set_config_option for mode changes', async () => {
        const setConfigOption = vi.fn(async () => {});
        const setMode = vi.fn(async () => {});
        const backend = {
            setConfigOption,
            setMode,
            getConfigOptionByCategory: vi.fn(() => ({
                id: 'mode-opt',
                options: [{ value: 'debug' }, { value: 'plan' }, { value: 'agent' }]
            }))
        } as unknown as AcpSdkBackend;

        await applyCursorAcpMode(backend, 'session-1', 'debug');

        expect(setConfigOption).toHaveBeenCalledWith('session-1', 'mode-opt', 'debug');
        expect(setMode).not.toHaveBeenCalled();
    });

    it('maps default permission mode to agent when ACP exposes agent only', async () => {
        const setConfigOption = vi.fn(async () => {});
        const backend = {
            setConfigOption,
            setMode: vi.fn(),
            getConfigOptionByCategory: vi.fn(() => ({
                id: 'mode-opt',
                options: [{ value: 'agent' }, { value: 'plan' }, { value: 'debug' }]
            }))
        } as unknown as AcpSdkBackend;

        await applyCursorAcpMode(backend, 'session-1', 'default');

        expect(setConfigOption).toHaveBeenCalledWith('session-1', 'mode-opt', 'agent');
    });

    it('falls back to setMode when config option is unavailable', async () => {
        const setMode = vi.fn(async () => {});
        const backend = { setMode } as unknown as AcpSdkBackend;

        await applyCursorAcpMode(backend, 'session-1', 'plan');

        expect(setMode).toHaveBeenCalledWith('session-1', 'plan');
    });

    it('falls back to setMode when set_config_option throws', async () => {
        const setConfigOption = vi.fn(async () => {
            throw new Error('rejected');
        });
        const setMode = vi.fn(async () => {});
        const backend = {
            setConfigOption,
            setMode,
            getConfigOptionByCategory: vi.fn(() => ({
                id: 'mode-opt',
                options: [{ value: 'ask' }]
            }))
        } as unknown as AcpSdkBackend;

        await applyCursorAcpMode(backend, 'session-1', 'ask');

        expect(setMode).toHaveBeenCalledWith('session-1', 'ask');
    });

    it('swallows setMode errors', async () => {
        const setMode = vi.fn(async () => {
            throw new Error('method not found');
        });
        const backend = { setMode } as unknown as AcpSdkBackend;

        await expect(applyCursorAcpMode(backend, 'session-1', 'ask')).resolves.toBeUndefined();
    });
});

describe('wireIdForCursorSessionState', () => {
    it('keeps the wire actually selected if it contradicts the request', () => {
        expect(
            wireIdForCursorSessionState(
                'composer-2.5[fast=false]',
                'composer-2.5[fast=true]'
            )
        ).toBe('composer-2.5[fast=true]');
    });

    it('stores the confirmed full wire when a bracketed request supplies only some parameters', () => {
        const requested = 'claude-opus-4-8[fast=false]';
        const confirmed = 'claude-opus-4-8[thinking=true,context=300k,reasoning=high,fast=false]';
        expect(wireIdForCursorSessionState(requested, confirmed)).toBe(confirmed);
        expect(wireIdForCursorSessionState(
            'claude-opus-4-8[fast=false,effort=high,context=300k,thinking=true]', confirmed
        )).toBe('claude-opus-4-8[fast=false,effort=high,context=300k,thinking=true]');
    });

    it('stores remapped catalog ids when a legacy wire base was upgraded', () => {
        expect(
            wireIdForCursorSessionState(
                'grok-4.5[fast=false]',
                'cursor-grok-4.5-medium'
            )
        ).toBe('cursor-grok-4.5-medium');
    });

    it('keeps spawn-safe bare/SKU requests instead of re-persisting ACP wires (#1430)', () => {
        expect(
            wireIdForCursorSessionState('composer-2.5', 'composer-2.5[fast=true]')
        ).toBe('composer-2.5');
        expect(
            wireIdForCursorSessionState('gpt-5.3-codex', 'gpt-5.3-codex[reasoning=medium,fast=false]')
        ).toBe('gpt-5.3-codex');
    });

    it('prefers spawn-safe bare/SKU resolved ids over bracketed requests (#1428)', () => {
        expect(
            wireIdForCursorSessionState('gpt-5.3-codex[fast=false]', 'gpt-5.3-codex')
        ).toBe('gpt-5.3-codex');
    });
});

describe('applyCursorAcpModel', () => {
    const metadata = {
        availableModels: [{ modelId: 'composer-2.5[fast=true]', name: 'composer-2.5' }],
        currentModelId: 'composer-2.5[fast=true]'
    };

    it('returns not applied when model id is empty', async () => {
        const setConfigOption = vi.fn();
        const backend = mockModelBackend({
            setConfigOption,
            getSessionModelsMetadata: vi.fn(() => metadata),
            getConfigOptionByCategory: vi.fn(() => ({ id: 'model-opt' }))
        });
        await expect(applyCursorAcpModel(backend, 's1', null)).resolves.toEqual({ applied: false });
        expect(setConfigOption).not.toHaveBeenCalled();
    });

    it('uses session/set_config_option for ACP wire ids (Zed-style)', async () => {
        const setConfigOption = vi.fn(async () => {});
        const setModel = vi.fn(async () => {});
        const backend = mockModelBackend({
            setConfigOption,
            setModel,
            getSessionModelsMetadata: vi.fn(() => metadata),
            getConfigOptionByCategory: vi.fn(() => ({ id: 'model-opt' }))
        });

        await expect(
            applyCursorAcpModel(backend, 's1', 'composer-2.5[fast=true]')
        ).resolves.toEqual({
            applied: true,
            resolvedWireId: 'composer-2.5[fast=true]',
            requestedWireId: 'composer-2.5[fast=true]'
        });
        expect(setConfigOption).toHaveBeenCalledWith('s1', 'model-opt', 'composer-2.5[fast=true]');
        expect(backend.pinSessionModelWireId).toHaveBeenCalledWith('s1', 'composer-2.5[fast=true]');
        expect(setModel).not.toHaveBeenCalled();
    });

    it('rejects ids not present in ACP configOptions', async () => {
        const setConfigOption = vi.fn();
        const backend = mockModelBackend({
            setConfigOption,
            getSessionModelsMetadata: vi.fn(() => metadata),
            getConfigOptionByCategory: vi.fn(() => ({ id: 'model-opt' }))
        });

        await expect(
            applyCursorAcpModel(backend, 's1', 'claude-opus-4-8[effort=high]')
        ).resolves.toEqual({ applied: false });
        expect(setConfigOption).not.toHaveBeenCalled();
    });

    it('prefers compatible option wires over bare metadata bases (#1430)', async () => {
        const setConfigOption = vi.fn(async () => {});
        const backend = mockModelBackend({
            setConfigOption,
            getSessionModelsMetadata: vi.fn(() => ({
                availableModels: [{ modelId: 'claude-opus-4-8' }],
                currentModelId: 'claude-opus-4-8'
            })),
            getConfigOptionByCategory: vi.fn(() => ({
                id: 'model-opt',
                options: [
                    { value: 'claude-opus-4-8[thinking=true,context=300k,effort=low,fast=false]' },
                    { value: 'claude-opus-4-8[thinking=true,context=300k,effort=high,fast=false]' },
                ]
            }))
        });

        await expect(
            applyCursorAcpModel(backend, 's1', 'claude-opus-4-8[effort=high]')
        ).resolves.toEqual({
            applied: true,
            resolvedWireId: 'claude-opus-4-8[thinking=true,context=300k,effort=high,fast=false]',
            requestedWireId: 'claude-opus-4-8[effort=high]'
        });
        expect(setConfigOption).toHaveBeenCalledWith(
            's1',
            'model-opt',
            'claude-opus-4-8[thinking=true,context=300k,effort=high,fast=false]'
        );
    });

    it('resolves spawn wire id via config option list when metadata lists one variant', async () => {
        const setConfigOption = vi.fn(async () => {});
        const backend = mockModelBackend({
            setConfigOption,
            setModel: vi.fn(),
            getSessionModelsMetadata: vi.fn(() => metadata),
            getConfigOptionByCategory: vi.fn(() => ({
                id: 'model-opt',
                options: [
                    { value: 'composer-2.5[fast=true]' },
                    { value: 'composer-2.5[fast=false]' }
                ]
            }))
        });

        await expect(
            applyCursorAcpModel(backend, 's1', 'composer-2.5[fast=false]')
        ).resolves.toEqual({
            applied: true,
            resolvedWireId: 'composer-2.5[fast=false]',
            requestedWireId: 'composer-2.5[fast=false]'
        });
        expect(setConfigOption).toHaveBeenCalledWith('s1', 'model-opt', 'composer-2.5[fast=false]');
    });

    const separateOptions = () => [
        { id: 'model', currentValue: 'agent-model', options: [{ value: 'agent-model' }] },
        { id: 'thinking', currentValue: 'true', options: [{ value: 'true' }, { value: 'false' }] },
        { id: 'context', currentValue: '300k', options: [{ value: '300k' }, { value: '1m' }] },
        { id: 'effort', currentValue: 'low', options: [{ value: 'low' }, { value: 'high' }] },
        { id: 'fast', currentValue: 'true', options: [{ value: 'true' }, { value: 'false' }] }
    ];

    it.each(['unchanged', 'reset', 'omitted'] as const)('confirms explicit model settings after a later reply (%s)', async (readback) => {
        const options = separateOptions();
        const setConfigOption = vi.fn(async (_session: string, id: string, value: string) => {
            options.find(option => option.id === id)!.currentValue = value;
            if (readback === 'reset' && id === 'effort') options.find(option => option.id === 'context')!.currentValue = '300k';
            if (readback === 'omitted' && id === 'effort') return { options: options.filter(option => option.id !== 'context') };
            return { options };
        });
        const backend = mockModelBackend({
            setConfigOption,
            getSessionModelsMetadata: () => undefined,
            getSessionConfigOptions: () => options,
            getConfigOptionByCategory: (_session: string, id: string) => options.find(option => option.id === id)
        });
        const requested = 'agent-model[thinking=false,context=1m,fast=false,effort=high]';
        const result = await applyCursorAcpModel(backend, 's', requested);
        expect(setConfigOption.mock.calls.map(([, id, value]) => [id, value])).toEqual([
            ['model', 'agent-model'], ['thinking', 'false'], ['context', '1m'], ['fast', 'false'], ['effort', 'high']
        ]);
        if (readback !== 'unchanged') {
            const actual = readback === 'reset'
                ? 'agent-model[thinking=false,context=300k,fast=false,effort=high]'
                : 'agent-model[thinking=false,fast=false,effort=high]';
            expect(result).toEqual({ applied: false, partiallyAppliedWireId: actual,
                ...(readback === 'omitted' ? { incompleteReadback: true } : {}) });
            expect(backend.pinSessionModelWireId).toHaveBeenCalledWith('s', actual);
        } else {
            expect(result).toEqual({ applied: true, requestedWireId: requested, resolvedWireId: requested });
        }
    });

    it('keeps fresh thinking readback when the following speed write has a legacy empty ACK', async () => {
        const base = 'agent-model';
        const requested = `${base}[thinking=true,fast=false]`;
        const options = separateOptions().filter(option => option.id !== 'thinking');
        const setConfigOption = vi.fn()
            .mockResolvedValueOnce({ currentModelId: `${base}[thinking=true,fast=true]` })
            .mockResolvedValueOnce(undefined);
        const backend = mockModelBackend({
            setConfigOption,
            getSessionModelsMetadata: () => ({ availableModels: [], currentModelId: `${base}[thinking=false,fast=true]` }),
            getSessionConfigOptions: () => options,
            getConfigOptionByCategory: (_session: string, id: string) => options.find(option => option.id === id)
        });

        await expect(applyCursorAcpModel(backend, 's', requested, {
            restoreStoredModel: true,
            requireStoredParameters: true
        })).resolves.toEqual({ applied: true, resolvedWireId: requested, requestedWireId: requested });
        expect(setConfigOption.mock.calls).toEqual([['s', 'model', base], ['s', 'fast', 'false']]);
    });

    it('rejects strict replay when a fresh options list drops a previously written value', async () => {
        const options = separateOptions();
        const setConfigOption = vi.fn(async (_session: string, id: string, value: string) => {
            options.find(option => option.id === id)!.currentValue = value;
            return { options: id === 'effort' ? options.filter(option => option.id !== 'context') : options };
        });
        const backend = mockModelBackend({
            setConfigOption,
            getSessionModelsMetadata: () => undefined,
            getSessionConfigOptions: () => options,
            getConfigOptionByCategory: (_session: string, id: string) => options.find(option => option.id === id)
        });

        await expect(applyCursorAcpModel(backend, 's', 'agent-model[context=1m,effort=high]', {
            restoreStoredModel: true,
            requireStoredParameters: true
        })).resolves.toEqual({
            applied: false, partiallyAppliedWireId: 'agent-model[thinking=true,fast=true,effort=high]', incompleteReadback: true
        });
        expect(setConfigOption.mock.calls.map(([, id, value]) => [id, value])).toEqual([
            ['model', 'agent-model'], ['context', '1m'], ['effort', 'high']
        ]);
    });

    it.each(['wire', 'config'] as const)('uses same-base wire readback with %s parameter confirmation', async (readback) => {
        const options = separateOptions();
        const setConfigOption = vi.fn()
            .mockResolvedValueOnce({ currentModelId: 'agent-model[fast=true,reasoning=low]' })
            .mockResolvedValueOnce({ currentModelId: 'agent-model[fast=false,reasoning=low]' })
            .mockResolvedValueOnce({
                currentModelId: 'agent-model[fast=false,reasoning=high]',
                ...readback === 'config' && {
                    options: [{ ...options[3], currentValue: 'low' }]
                }
            });
        const backend = mockModelBackend({
            setConfigOption,
            getSessionModelsMetadata: () => undefined,
            getSessionConfigOptions: () => options,
            getConfigOptionByCategory: (_session: string, id: string) => options.find(option => option.id === id)
        });
        const requested = 'agent-model[fast=false,effort=high]';
        expect(await applyCursorAcpModel(backend, 's', requested)).toEqual(readback === 'config'
            ? { applied: false, partiallyAppliedWireId: 'agent-model[fast=false,effort=low]' }
            : { applied: true, requestedWireId: requested, resolvedWireId: 'agent-model[fast=false,reasoning=high]' });
        expect(setConfigOption.mock.calls).toEqual([
            ['s', 'model', 'agent-model'], ['s', 'fast', 'false'], ['s', 'effort', 'high']
        ]);
    });

    it.each(['context=2m', 'effort=unsupported'])('keeps reported settings when explicit dimension %s is unavailable', async (param) => {
        const options = separateOptions();
        const setConfigOption = vi.fn(async () => ({ options }));
        const backend = mockModelBackend({
            setConfigOption,
            getSessionModelsMetadata: () => undefined,
            getSessionConfigOptions: () => options,
            getConfigOptionByCategory: (_session: string, id: string) => options.find(option => option.id === id)
        });
        expect(await applyCursorAcpModel(backend, 's', `agent-model[${param}]`)).toEqual({
            applied: false, partiallyAppliedWireId: 'agent-model[thinking=true,context=300k,fast=true,effort=low]'
        });
        expect(setConfigOption.mock.calls).toEqual([['s', 'model', 'agent-model']]);
    });

    it.each([undefined, 'restricted', 'standard'])('checks an opaque stored field without writing it (%s)', async (quota) => {
        const base = 'agent-model';
        const requested = `${base}[fast=false,quota=standard]`;
        const reported = `${base}[fast=false${quota ? `,quota=${quota}` : ''}]`;
        const options = separateOptions();
        const setConfigOption = vi.fn(async (_session: string, _key: string, _value: string) => ({ currentModelId: reported }));
        const backend = mockModelBackend({
            setConfigOption,
            getSessionModelsMetadata: () => undefined,
            getSessionConfigOptions: () => options,
            getConfigOptionByCategory: (_session: string, id: string) => options.find(option => option.id === id)
        });

        const result = await applyCursorAcpModel(backend, 's', requested, {
            restoreStoredModel: true,
            requireStoredParameters: true
        });

        expect(result).toEqual(quota === 'standard'
            ? { applied: true, resolvedWireId: requested, requestedWireId: requested }
            : { applied: false, partiallyAppliedWireId: reported, ...(quota ? {} : { incompleteReadback: true }) });
        expect(backend.pinSessionModelWireId).toHaveBeenCalledExactlyOnceWith('s', reported);
        expect(setConfigOption.mock.calls.map((call) => call.slice(1))).toEqual([
            ['model', base], ['fast', 'false']
        ]);
    });

    it.each([
        ['agent-model[fast=false,quota=standard]', true],
        ['agent-model[quota=standard,fast=false]', true],
        ['agent-model[thinking=true,quota=standard,fast=false]', false]
    ] as const)('uses an empty strict restore ACK only for an equivalent advertised wire (%s)', async (target, equivalent) => {
        const requested = 'agent-model[fast=false,quota=standard]';
        const model = { id: 'model', options: [{ value: target }] };
        const setConfigOption = vi.fn(async () => undefined);
        const backend = mockModelBackend({
            getSessionModelsMetadata: () => undefined,
            getConfigOptionByCategory: () => model,
            setConfigOption
        });

        await expect(applyCursorAcpModel(backend, 's', requested, {
            restoreStoredModel: true,
            requireStoredParameters: true
        })).resolves.toEqual(equivalent
            ? { applied: true, resolvedWireId: target, requestedWireId: requested }
            : { applied: false });
        if (equivalent) expect(backend.pinSessionModelWireId).toHaveBeenCalledExactlyOnceWith('s', target);
        else expect(backend.pinSessionModelWireId).not.toHaveBeenCalled();
        expect(setConfigOption).toHaveBeenCalledExactlyOnceWith('s', 'model', target);
    });

    it.each([false, true])('does not use pre-write opaque settings to confirm strict replay (empty ACK: %s)', async (empty) => {
        const base = 'agent-model';
        const options = separateOptions();
        const setConfigOption = vi.fn()
            .mockResolvedValueOnce({ currentModelId: base })
            .mockResolvedValueOnce(empty ? undefined : { currentModelId: `${base}[fast=false]` });
        const backend = mockModelBackend({
            setConfigOption,
            getSessionModelsMetadata: () => ({
                availableModels: [{ modelId: base }], currentModelId: `${base}[fast=true,quota=standard]`
            }),
            getSessionConfigOptions: () => options,
            getConfigOptionByCategory: (_session: string, id: string) => options.find(option => option.id === id)
        });

        await expect(applyCursorAcpModel(backend, 's', `${base}[fast=false,quota=standard]`, {
            restoreStoredModel: true,
            requireStoredParameters: true
        })).resolves.toEqual({
            applied: false, partiallyAppliedWireId: `${base}[fast=false]`, incompleteReadback: true
        });
        expect(setConfigOption.mock.calls).toEqual([['s', 'model', base], ['s', 'fast', 'false']]);
    });

    it('preserves opaque settings freshly reported during replay across a later empty ACK', async () => {
        const base = 'agent-model';
        const requested = `${base}[fast=false,quota=standard]`;
        const options = separateOptions();
        const setConfigOption = vi.fn()
            .mockResolvedValueOnce({ currentModelId: `${base}[fast=true,quota=standard]` })
            .mockResolvedValueOnce(undefined);
        const backend = mockModelBackend({
            setConfigOption,
            getSessionModelsMetadata: () => ({
                availableModels: [{ modelId: base }], currentModelId: `${base}[fast=true,quota=restricted]`
            }),
            getSessionConfigOptions: () => options,
            getConfigOptionByCategory: (_session: string, id: string) => options.find(option => option.id === id)
        });

        await expect(applyCursorAcpModel(backend, 's', requested, {
            restoreStoredModel: true,
            requireStoredParameters: true
        })).resolves.toEqual({ applied: true, resolvedWireId: requested, requestedWireId: requested });
        expect(setConfigOption.mock.calls).toEqual([['s', 'model', base], ['s', 'fast', 'false']]);
    });

    it('rejects an unknown model dimension before changing the base', async () => {
        const setConfigOption = vi.fn();
        const backend = mockModelBackend({
            setConfigOption,
            getSessionModelsMetadata: () => undefined,
            getConfigOptionByCategory: () => separateOptions()[0]
        });
        expect(await applyCursorAcpModel(backend, 's', 'agent-model[mode=yolo]')).toEqual({ applied: false });
        expect(setConfigOption).not.toHaveBeenCalled();
    });

    it('keeps the reported whole wire when Cursor confirms a different variant', async () => {
        const selected = 'agent-model[fast=true]';
        const requested = 'agent-model[fast=false]';
        const model = { id: 'model', options: [{ value: selected }, { value: requested }] };
        const backend = mockModelBackend({
            getSessionModelsMetadata: () => undefined,
            getConfigOptionByCategory: () => model,
            setConfigOption: async () => ({ options: [{ ...model, currentValue: selected }] })
        });
        expect(await applyCursorAcpModel(backend, 's', requested)).toEqual({
            applied: false, partiallyAppliedWireId: selected
        });
        expect(backend.pinSessionModelWireId).toHaveBeenCalledWith('s', selected);
    });

    it('uses fresh separate values when a whole-model reply repeats the requested wire', async () => {
        const requested = 'composer-2.5[fast=false]';
        const active = 'composer-2.5[fast=true]';
        const model = { id: 'model', options: [{ value: requested }, { value: active }] };
        const backend = mockModelBackend({
            getSessionModelsMetadata: () => undefined,
            getConfigOptionByCategory: () => model,
            setConfigOption: async () => ({
                currentModelId: requested,
                options: [{ ...model, currentValue: requested }, { id: 'fast', currentValue: 'true' }]
            })
        });

        await expect(applyCursorAcpModel(backend, 's', requested)).resolves.toEqual({
            applied: false, partiallyAppliedWireId: active
        });
        expect(backend.pinSessionModelWireId).toHaveBeenCalledWith('s', active);
    });

    it.each([false, true])('does not publish unconfirmed Auto during a concrete model change (%s)', async (autoInMetadata) => {
        const requested = 'composer-2.5[fast=true]';
        const model = { id: 'model', options: [{ value: requested }, { value: 'auto' }] };
        const backend = mockModelBackend({
            setConfigOption: async () => ({
                currentModelId: autoInMetadata ? 'auto' : requested,
                options: [{ ...model, currentValue: autoInMetadata ? requested : 'auto' }]
            }),
            getSessionModelsMetadata: () => undefined,
            getConfigOptionByCategory: () => model
        });

        await expect(applyCursorAcpModel(backend, 's', requested)).resolves.toEqual({
            applied: false, partiallyAppliedWireId: requested
        });
        expect(backend.pinSessionModelWireId).toHaveBeenCalledWith('s', requested);
    });

    it.each([['auto', 'default[]'], ['default[]', 'auto']])(
        'does not confirm live Auto when metadata %s conflicts with config %s',
        async (metadata, configured) => {
            const option = { id: 'model-opt', options: [{ value: 'auto' }, { value: 'default[]' }] };
            const backend = mockModelBackend({
                setConfigOption: vi.fn().mockResolvedValue({
                    currentModelId: metadata,
                    options: [{ ...option, currentValue: configured }]
                })
            });
            expect(await setCursorModelOption(backend, 's', option, 'auto', { requireReadback: true }))
                .toEqual({ wireId: 'default[]', conflicted: true });
        }
    );

    it.each([
        ['composer-2.5[fast=false]', 'composer-2.5[fast=true]'],
        ['composer-2.5[fast=true]', 'composer-2.5[fast=false]']
    ])('withholds a concrete choice when metadata %s conflicts with the written option %s', async (metadata, configured) => {
        const requested = 'composer-2.5[fast=false]';
        const option = { id: 'model-opt', options: [{ value: requested }] };
        const backend = mockModelBackend({
            getSessionModelsMetadata: () => undefined,
            getConfigOptionByCategory: () => option,
            setConfigOption: vi.fn().mockResolvedValue({
                currentModelId: metadata,
                options: [{ ...option, currentValue: configured }]
            })
        });
        expect(await applyCursorAcpModel(backend, 's', requested)).toEqual({
            applied: false, partiallyAppliedWireId: configured
        });
        expect(backend.pinSessionModelWireId).toHaveBeenCalledExactlyOnceWith('s', configured);
    });

    it.each([
        ['composer-2.5', 'composer-2.5[fast=false]', 'composer-2.5[fast=false]'],
        ['composer-2.5[fast=false]', 'composer-2.5', 'composer-2.5[fast=false]'],
        ['composer-2.5[fast=false,reasoning=high]', 'composer-2.5[fast=false]', 'composer-2.5[fast=false,reasoning=high]'],
        ['composer-2.5[reasoning=high,fast=false]', 'composer-2.5[fast=false,effort=high]', 'composer-2.5[fast=false,effort=high]']
    ])('reconciles compatible same-base fields (%s, %s)', async (metadata, configured, richerWire) => {
        const requested = 'composer-2.5[fast=false]';
        const option = { id: 'model-opt', options: [{ value: requested }] };
        const backend = mockModelBackend({
            getSessionModelsMetadata: () => undefined,
            getConfigOptionByCategory: () => option,
            setConfigOption: vi.fn().mockResolvedValue({
                currentModelId: metadata,
                options: [{ ...option, currentValue: configured }]
            })
        });
        expect(await applyCursorAcpModel(backend, 's', requested)).toEqual({
            applied: true, requestedWireId: requested, resolvedWireId: richerWire
        });
        expect(backend.pinSessionModelWireId).toHaveBeenCalledExactlyOnceWith('s', richerWire);
    });

    it('accepts reordered whole-wire parameters and pins the reported wire', async () => {
        const requested = 'agent-model[effort=high,fast=false]';
        const received = 'agent-model[fast=false,effort=high]';
        const option = { id: 'model-opt', options: [{ value: requested }] };
        const backend = mockModelBackend({
            getSessionModelsMetadata: () => undefined,
            getConfigOptionByCategory: () => option,
            setConfigOption: vi.fn().mockResolvedValue({ currentModelId: received })
        });
        expect(await applyCursorAcpModel(backend, 's', requested)).toEqual({
            applied: true, requestedWireId: requested, resolvedWireId: received
        });
        expect(backend.pinSessionModelWireId).toHaveBeenCalledWith('s', received);
    });

    it('prefers fresh same-base config wire over bare model metadata', async () => {
        const requested = 'composer-2.5[fast=false]';
        const option = { id: 'model-opt', options: [{ value: requested }] };
        const backend = mockModelBackend({
            getSessionModelsMetadata: () => undefined,
            getConfigOptionByCategory: () => option,
            setConfigOption: async () => ({
                currentModelId: 'composer-2.5',
                options: [{ ...option, currentValue: requested }]
            })
        });
        expect(await applyCursorAcpModel(backend, 's', requested)).toEqual({
            applied: true, requestedWireId: requested, resolvedWireId: requested
        });
        expect(backend.pinSessionModelWireId).toHaveBeenCalledWith('s', requested);
    });

    it.each(['true', 'false'])('checks previously confirmed thinking on the next reply (%s)', async (thinking) => {
        const options = separateOptions().filter(option => option.id !== 'thinking');
        const setConfigOption = vi.fn()
            .mockResolvedValueOnce({ currentModelId: 'agent-model[thinking=true,fast=true]' })
            .mockResolvedValueOnce({ currentModelId: `agent-model[thinking=${thinking},fast=false]` });
        const backend = mockModelBackend({
            setConfigOption,
            getSessionModelsMetadata: () => undefined,
            getConfigOptionByCategory: (_session: string, id: string) => options.find(option => option.id === id)
        });
        const requested = 'agent-model[thinking=true,fast=false]';
        expect(await applyCursorAcpModel(backend, 's', requested)).toEqual(thinking === 'true'
            ? { applied: true, requestedWireId: requested, resolvedWireId: requested }
            : { applied: false, partiallyAppliedWireId: 'agent-model[thinking=false,fast=false]' });
        expect(setConfigOption.mock.calls).toEqual([
            ['s', 'model', 'agent-model'], ['s', 'fast', 'false']
        ]);
    });

    it.each(['model', 'fast'])('preserves unrelated wire parameters if the base changes at %s', async (changedAt) => {
        const options = separateOptions();
        const setConfigOption = vi.fn(async (_session: string, id: string) => id === changedAt
            ? {
                currentModelId: 'other-model[fast=true,context=1m,quota=standard]',
                options: [{ ...options[4], currentValue: 'false' }]
            }
            : { currentModelId: 'agent-model' });
        const backend = mockModelBackend({
            setConfigOption,
            getSessionModelsMetadata: () => undefined,
            getConfigOptionByCategory: (_session: string, id: string) => options.find(option => option.id === id)
        });
        const actual = 'other-model[context=1m,fast=false,quota=standard]';
        expect(await applyCursorAcpModel(backend, 's', 'agent-model[fast=false]')).toEqual({
            applied: false, partiallyAppliedWireId: actual
        });
        expect(backend.pinSessionModelWireId).toHaveBeenCalledWith('s', actual);
    });

    it.each(['default[]', undefined])('requires fresh confirmation before applying parameters (%s)', async (currentModelId) => {
        const options = separateOptions();
        const setConfigOption = vi.fn(async () => ({
            currentModelId,
            options: options.filter(option => option.id !== 'model')
        }));
        const backend = mockModelBackend({
            setConfigOption,
            getSessionModelsMetadata: () => undefined,
            getConfigOptionByCategory: (_session: string, id: string) => options.find(option => option.id === id)
        });
        expect(await applyCursorAcpModel(backend, 's', 'agent-model[fast=false]')).toEqual(currentModelId
            ? { applied: false, partiallyAppliedWireId: currentModelId }
            : { applied: false });
        expect(setConfigOption).toHaveBeenCalledExactlyOnceWith('s', 'model', 'agent-model');
    });

    it('applies parameterized Cursor Composer fast=false for base CLI sku requests', async () => {
        const setConfigOption = vi.fn(async () => {});
        const backend = mockModelBackend({
            setConfigOption,
            getSessionModelsMetadata: vi.fn(() => ({
                availableModels: [{ modelId: 'composer-2.5', name: 'Composer 2.5' }],
                currentModelId: 'composer-2.5'
            })),
            getConfigOptionByCategory: vi.fn((_sessionId: string, category: string) => {
                if (category === 'model') {
                    return {
                        id: 'model',
                        category: 'model',
                        currentValue: 'composer-2.5',
                        options: [{ value: 'composer-2.5', name: 'Composer 2.5' }]
                    };
                }
                if (category === 'fast') {
                    return {
                        id: 'fast',
                        category: 'fast',
                        currentValue: 'true',
                        options: [{ value: 'false', name: 'Off' }, { value: 'true', name: 'Fast' }]
                    };
                }
                return undefined;
            })
        });

        await expect(applyCursorAcpModel(backend, 's1', 'composer-2.5')).resolves.toEqual({
            applied: true,
            resolvedWireId: 'composer-2.5[fast=false]',
            requestedWireId: 'composer-2.5'
        });
        expect(setConfigOption).toHaveBeenNthCalledWith(1, 's1', 'model', 'composer-2.5');
        expect(setConfigOption).toHaveBeenNthCalledWith(2, 's1', 'fast', 'false');
        expect(backend.pinSessionModelWireId).toHaveBeenCalledWith('s1', 'composer-2.5[fast=false]');
    });

    it('applies parameterized Cursor Composer fast=true for -fast CLI sku requests', async () => {
        const setConfigOption = vi.fn(async () => {});
        const backend = mockModelBackend({
            setConfigOption,
            getSessionModelsMetadata: vi.fn(() => ({
                availableModels: [{ modelId: 'composer-2.5', name: 'Composer 2.5' }],
                currentModelId: 'composer-2.5'
            })),
            getConfigOptionByCategory: vi.fn((_sessionId: string, category: string) => {
                if (category === 'model') {
                    return { id: 'model', category: 'model', options: [{ value: 'composer-2.5' }] };
                }
                if (category === 'fast') {
                    return { id: 'fast', category: 'fast', options: [{ value: 'false' }, { value: 'true' }] };
                }
                return undefined;
            })
        });

        await expect(applyCursorAcpModel(backend, 's1', 'composer-2.5-fast')).resolves.toMatchObject({
            applied: true,
            resolvedWireId: 'composer-2.5[fast=true]',
            requestedWireId: 'composer-2.5-fast'
        });
        expect(setConfigOption).toHaveBeenNthCalledWith(1, 's1', 'model', 'composer-2.5');
        expect(setConfigOption).toHaveBeenNthCalledWith(2, 's1', 'fast', 'true');
    });

    it('applies the requested effort over config options for variant sku requests (#1818)', async () => {
        const setConfigOption = vi.fn(async () => {});
        const backend = mockModelBackend({
            setConfigOption,
            getSessionModelsMetadata: vi.fn(() => ({
                availableModels: [{ modelId: 'claude-opus-4-8', name: 'Claude Opus 4.8' }],
                currentModelId: 'claude-opus-4-8'
            })),
            getConfigOptionByCategory: vi.fn((_sessionId: string, category: string) => {
                if (category === 'model') {
                    return { id: 'model', category: 'model', options: [{ value: 'claude-opus-4-8' }] };
                }
                if (category === 'fast') {
                    return { id: 'fast', category: 'fast', options: [{ value: 'false' }, { value: 'true' }] };
                }
                return undefined;
            }),
            getSessionConfigOptions: vi.fn(() => [
                { id: 'model', category: 'model', options: [{ value: 'claude-opus-4-8' }] },
                {
                    id: 'effort',
                    category: 'thought_level',
                    currentValue: 'high',
                    options: [{ value: 'low' }, { value: 'medium' }, { value: 'high' }, { value: 'xhigh' }]
                },
                { id: 'fast', category: 'model_config', options: [{ value: 'false' }, { value: 'true' }] }
            ])
        });

        await expect(applyCursorAcpModel(backend, 's1', 'claude-opus-4-8-low')).resolves.toMatchObject({
            applied: true,
            resolvedWireId: 'claude-opus-4-8[fast=false,effort=low]',
            requestedWireId: 'claude-opus-4-8-low'
        });
        expect(setConfigOption).toHaveBeenNthCalledWith(1, 's1', 'model', 'claude-opus-4-8');
        expect(setConfigOption).toHaveBeenNthCalledWith(2, 's1', 'fast', 'false');
        expect(setConfigOption).toHaveBeenNthCalledWith(3, 's1', 'effort', 'low');
    });

    it('skips parameter axes the selected model does not expose (#1818)', async () => {
        let selected = 'grok-4.6';
        const fastOption = { id: 'fast', category: 'fast', options: [{ value: 'false' }, { value: 'true' }] };
        const modelOption = { id: 'model', category: 'model', options: [{ value: 'gemini-3-flash' }] };
        const setConfigOption = vi.fn(async (_sessionId: string, id: string, value: string) => {
            if (id === 'model') {
                selected = value;
            }
        });
        // Cursor drops fast/thought_level for a model that supports neither.
        const activeOptions = () => (selected === 'gemini-3-flash' ? [modelOption] : [modelOption, fastOption]);
        const backend = mockModelBackend({
            setConfigOption,
            getSessionModelsMetadata: vi.fn(() => ({
                availableModels: [{ modelId: 'gemini-3-flash' }],
                currentModelId: 'gemini-3-flash'
            })),
            getConfigOptionByCategory: vi.fn((_sessionId: string, category: string) =>
                activeOptions().find((option) => option.category === category)
            ),
            getSessionConfigOptions: vi.fn(() => activeOptions())
        });

        await expect(applyCursorAcpModel(backend, 's1', 'gemini-3-flash')).resolves.toMatchObject({
            applied: true,
            resolvedWireId: 'gemini-3-flash'
        });
        expect(setConfigOption).toHaveBeenCalledTimes(1);
        expect(setConfigOption).toHaveBeenCalledWith('s1', 'model', 'gemini-3-flash');
    });

    it('maps aliased effort values onto the per-model option id (#1818)', async () => {
        const modelOption = { id: 'model', category: 'model', options: [{ value: 'gpt-5.5' }] };
        const backend = mockModelBackend({
            setConfigOption: vi.fn(async () => {}),
            getSessionModelsMetadata: vi.fn(() => ({
                availableModels: [{ modelId: 'gpt-5.5' }],
                currentModelId: 'gpt-5.5'
            })),
            getConfigOptionByCategory: vi.fn((_sessionId: string, category: string) => {
                if (category === 'model') {
                    return modelOption;
                }
                // gpt-5.5 spells the top effort `extra-high` on the `reasoning` id.
                if (category === 'reasoning') {
                    return {
                        id: 'reasoning',
                        category: 'thought_level',
                        currentValue: 'medium',
                        options: [{ value: 'none' }, { value: 'low' }, { value: 'medium' }, { value: 'high' }, { value: 'extra-high' }]
                    };
                }
                return undefined;
            }),
            getSessionConfigOptions: vi.fn(() => [modelOption, { id: 'reasoning', category: 'thought_level', options: [{ value: 'extra-high' }] }])
        });

        await expect(applyCursorAcpModel(backend, 's1', 'gpt-5.5-xhigh')).resolves.toMatchObject({
            applied: true,
            resolvedWireId: 'gpt-5.5[reasoning=extra-high]'
        });
        expect(backend.setConfigOption).toHaveBeenNthCalledWith(1, 's1', 'model', 'gpt-5.5');
        expect(backend.setConfigOption).toHaveBeenNthCalledWith(2, 's1', 'reasoning', 'extra-high');
    });

    it('leaves Claude thinking untouched while switching effort (#1818)', async () => {
        const setConfigOption = vi.fn(async () => {});
        const options = [
            { id: 'model', category: 'model', options: [{ value: 'claude-opus-4-8' }] },
            { id: 'thinking', category: 'thought_level', currentValue: 'true', options: [{ value: 'false' }, { value: 'true' }] },
            { id: 'effort', category: 'thought_level', currentValue: 'high', options: [{ value: 'low' }, { value: 'high' }, { value: 'xhigh' }] }
        ];
        const backend = mockModelBackend({
            setConfigOption,
            getSessionModelsMetadata: vi.fn(() => ({ availableModels: [{ modelId: 'claude-opus-4-8' }], currentModelId: 'claude-opus-4-8' })),
            getConfigOptionByCategory: vi.fn((_sessionId: string, category: string) => {
                if (category === 'model') {
                    return options[0];
                }
                // Both `thinking` and `effort` are thought_level: category lookup must not
                // pick the toggle when the requested axis is effort.
                return category === 'effort' ? options[2] : undefined;
            }),
            getSessionConfigOptions: vi.fn(() => options)
        });

        await expect(applyCursorAcpModel(backend, 's1', 'claude-opus-4-8-xhigh')).resolves.toMatchObject({
            applied: true,
            resolvedWireId: 'claude-opus-4-8[effort=xhigh]'
        });
        expect(setConfigOption).toHaveBeenCalledTimes(2);
        expect(setConfigOption).toHaveBeenNthCalledWith(2, 's1', 'effort', 'xhigh');
    });

    it('applies effort on gemini models through the reasoning_effort option id (#1818)', async () => {
        const options = [
            { id: 'model', category: 'model', options: [{ value: 'gemini-3.8-flash' }] },
            { id: 'reasoning_effort', category: 'thought_level', currentValue: 'high', options: [{ value: 'low' }, { value: 'medium' }, { value: 'high' }] }
        ];
        const setConfigOption = vi.fn(async () => {});
        const backend = mockModelBackend({
            setConfigOption,
            getSessionModelsMetadata: vi.fn(() => ({ availableModels: [{ modelId: 'gemini-3.8-flash' }], currentModelId: 'gemini-3.8-flash' })),
            getConfigOptionByCategory: vi.fn((_sessionId: string, category: string) =>
                category === 'model' ? options[0] : undefined
            ),
            getSessionConfigOptions: vi.fn(() => options)
        });

        await expect(applyCursorAcpModel(backend, 's1', 'gemini-3.8-flash-high')).resolves.toMatchObject({
            applied: true,
            resolvedWireId: 'gemini-3.8-flash[reasoning_effort=high]'
        });
        expect(setConfigOption).toHaveBeenNthCalledWith(2, 's1', 'reasoning_effort', 'high');
    });

    it('resolves the advertised base for a legacy cursor- prefixed sku (#1818)', async () => {
        const setConfigOption = vi.fn(async () => {});
        const options = [
            { id: 'model', category: 'model', options: [{ value: 'grok-4.6' }] },
            { id: 'effort', category: 'thought_level', currentValue: 'high', options: [{ value: 'low' }, { value: 'high' }] }
        ];
        const backend = mockModelBackend({
            setConfigOption,
            getSessionModelsMetadata: vi.fn(() => ({ availableModels: [{ modelId: 'grok-4.6' }], currentModelId: 'grok-4.6' })),
            getConfigOptionByCategory: vi.fn((_sessionId: string, category: string) =>
                category === 'model' ? options[0] : undefined
            ),
            getSessionConfigOptions: vi.fn(() => options)
        });

        await expect(applyCursorAcpModel(backend, 's1', 'cursor-grok-4.6-high')).resolves.toMatchObject({
            applied: true,
            resolvedWireId: 'grok-4.6[effort=high]',
            requestedWireId: 'cursor-grok-4.6-high'
        });
        // The `cursor-` family prefix must map onto the advertised `grok-4.6` base.
        expect(setConfigOption).toHaveBeenNthCalledWith(1, 's1', 'model', 'grok-4.6');
        expect(setConfigOption).toHaveBeenNthCalledWith(2, 's1', 'effort', 'high');
    });

    it('reads the new model effort option after the base switch (#1818)', async () => {
        // Cursor renames the effort axis across families: gpt-5.5 uses `reasoning`,
        // claude-opus-4-8 uses `effort`. The apply path must resolve against the
        // options advertised for the model it just selected, not the previous ones.
        let selected = 'gpt-5.5';
        const modelOption = { id: 'model', category: 'model', options: [{ value: 'gpt-5.5' }, { value: 'claude-opus-4-8' }] };
        const gptOptions = [modelOption, { id: 'reasoning', category: 'thought_level', currentValue: 'medium', options: [{ value: 'low' }, { value: 'medium' }, { value: 'high' }] }];
        const claudeOptions = [modelOption, { id: 'effort', category: 'thought_level', currentValue: 'high', options: [{ value: 'low' }, { value: 'high' }, { value: 'xhigh' }] }];
        const activeOptions = () => (selected === 'gpt-5.5' ? gptOptions : claudeOptions);
        const setConfigOption = vi.fn(async (_sessionId: string, id: string, value: string) => {
            if (id === 'model') {
                selected = value;
            }
        });
        const backend = mockModelBackend({
            setConfigOption,
            getSessionModelsMetadata: vi.fn(() => ({
                availableModels: [{ modelId: 'claude-opus-4-8' }],
                currentModelId: 'claude-opus-4-8'
            })),
            getConfigOptionByCategory: vi.fn((_sessionId: string, category: string) =>
                activeOptions().find((option) => option.category === category)
            ),
            getSessionConfigOptions: vi.fn(() => activeOptions())
        });

        await expect(applyCursorAcpModel(backend, 's1', 'claude-opus-4-8-xhigh')).resolves.toMatchObject({
            applied: true,
            resolvedWireId: 'claude-opus-4-8[effort=xhigh]'
        });
        expect(setConfigOption).toHaveBeenNthCalledWith(1, 's1', 'model', 'claude-opus-4-8');
        expect(setConfigOption).toHaveBeenNthCalledWith(2, 's1', 'effort', 'xhigh');
        expect(setConfigOption).not.toHaveBeenCalledWith('s1', 'reasoning', expect.anything());
    });

    it('does not fall back to base-only model apply when parameterized fast update fails', async () => {
        const setConfigOption = vi.fn()
            .mockResolvedValueOnce(undefined)
            .mockRejectedValueOnce(new Error('fast update failed'));
        const backend = mockModelBackend({
            setConfigOption,
            getSessionModelsMetadata: vi.fn(() => ({
                availableModels: [{ modelId: 'composer-2.5', name: 'Composer 2.5' }],
                currentModelId: 'composer-2.5'
            })),
            getConfigOptionByCategory: vi.fn((_sessionId: string, category: string) => {
                if (category === 'model') {
                    return {
                        id: 'model',
                        category: 'model',
                        options: [{ value: 'composer-2.5', name: 'Composer 2.5' }]
                    };
                }
                if (category === 'fast') {
                    return {
                        id: 'fast',
                        category: 'fast',
                        options: [{ value: 'false', name: 'Off' }, { value: 'true', name: 'Fast' }]
                    };
                }
                return undefined;
            })
        });

        await expect(applyCursorAcpModel(backend, 's1', 'composer-2.5')).resolves.toEqual({
            applied: false,
            partiallyAppliedWireId: 'composer-2.5'
        });
        expect(setConfigOption).toHaveBeenCalledTimes(2);
        expect(backend.pinSessionModelWireId).toHaveBeenCalledWith('s1', 'composer-2.5');
    });

    it('retries set_config_option once before failing apply', async () => {
        const setConfigOption = vi.fn()
            .mockRejectedValueOnce(new Error('transient'))
            .mockResolvedValueOnce(undefined);
        const setModel = vi.fn(async () => {
            throw new Error('should not reach set_model');
        });
        const backend = mockModelBackend({
            setConfigOption,
            setModel,
            getSessionModelsMetadata: vi.fn(() => metadata),
            getConfigOptionByCategory: vi.fn(() => ({ id: 'model-opt' }))
        });

        await expect(
            applyCursorAcpModel(backend, 's1', 'composer-2.5[fast=true]')
        ).resolves.toEqual({
            applied: true,
            resolvedWireId: 'composer-2.5[fast=true]',
            requestedWireId: 'composer-2.5[fast=true]'
        });
        expect(setConfigOption).toHaveBeenCalledTimes(2);
        expect(setModel).not.toHaveBeenCalled();
    });

    it('returns not applied when set_config_option is unavailable', async () => {
        const setModel = vi.fn(async () => {});
        const backend = mockModelBackend({
            setModel,
            getSessionModelsMetadata: vi.fn(() => metadata),
            getConfigOptionByCategory: vi.fn(() => undefined)
        });

        await expect(
            applyCursorAcpModel(backend, 's1', 'composer-2.5[fast=true]')
        ).resolves.toEqual({ applied: false });
        expect(setModel).not.toHaveBeenCalled();
    });
});

describe('resolveCursorAcpWireId', () => {
    const available = [
        { modelId: 'composer-2.5[fast=true]' },
        { modelId: 'composer-2.5[fast=false]' }
    ];

    it('returns exact wire id matches', () => {
        expect(resolveCursorAcpWireId('composer-2.5[fast=false]', available)).toBe(
            'composer-2.5[fast=false]'
        );
    });

    it('maps base-only CLI sku requests onto the sole ACP wire for that base', () => {
        expect(resolveCursorAcpWireId('composer-2.5', [{ modelId: 'composer-2.5[fast=true]' }])).toBe(
            'composer-2.5[fast=true]'
        );
    });

    it('maps legacy Cursor CLI fast aliases onto matching ACP wire ids', () => {
        expect(resolveCursorAcpWireId('composer-2.5-fast', available)).toBe(
            'composer-2.5[fast=true]'
        );
    });

    it('maps partial hub wires onto the nearest full ACP config option wire (#1428)', () => {
        expect(resolveCursorAcpWireId('claude-opus-4-8[effort=high]', [
            { modelId: 'claude-opus-4-8[thinking=true,context=300k,effort=low,fast=false]' },
            { modelId: 'claude-opus-4-8[thinking=true,context=300k,effort=high,fast=false]' }
        ])).toBe('claude-opus-4-8[thinking=true,context=300k,effort=high,fast=false]');
    });
});
