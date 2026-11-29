import { describe, expect, it, vi } from 'vitest';
import type { AcpSdkBackend } from '@/agent/backends/acp';
import {
    applyCursorAcpModel,
    applyCursorAcpParameterEdit,
    applyCursorAcpVariantEdit,
    applyCursorAcpMode,
    isCursorAutoReviewMode,
    resolveCursorAcpWireId,
    resolveCursorModeAfterPlanApproval,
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
    it('keeps explicit variant wire ids from the user request', () => {
        expect(
            wireIdForCursorSessionState(
                'composer-2.5[fast=false]',
                'composer-2.5[fast=true]'
            )
        ).toBe('composer-2.5[fast=false]');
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

    it.each([
        { reply: 'confirmed', applied: true, expected: 'context=64k,reasoning=high,fast=true' },
        { reply: 'contradicted', applied: false, expected: 'context=64k,reasoning=high,fast=false' },
        { reply: 'empty', applied: true, expected: 'context=64k,reasoning=high,fast=true' },
        { reply: 'wire-only', applied: true, expected: 'context=64k,reasoning=high,fast=true' },
        { reply: 'wire-context-changed', applied: false, expected: 'context=128k,reasoning=high,fast=true' },
        { reply: 'mixed', applied: true, expected: 'context=64k,fast=true,effort=high' },
        { reply: 'model-only', applied: false, expected: 'context=64k,reasoning=high,fast=false' },
    ])('applies only the advertised speed on the current model (reply=$reply)', async ({ reply, applied, expected }) => {
        const base = 'composer-2.5';
        const current = `${base}[context=64k,reasoning=high,fast=false]`;
        const setConfigOption = vi.fn(async (
            _session: string, _id: string, _value: string, _assumeValueOnEmpty: boolean, validateBeforeSend: () => void
        ) => {
            validateBeforeSend();
            if (reply === 'empty') return undefined;
            if (reply === 'model-only') return { currentModelId: base };
            if (reply === 'wire-only') return { currentModelId: `${base}[fast=true]` };
            if (reply === 'wire-context-changed') return { currentModelId: `${base}[context=128k,fast=true]` };
            if (reply === 'mixed') return {
                currentModelId: `${base}[context=64k,reasoning_effort=low,fast=false]`,
                options: [
                    { id: 'fast', currentValue: 'true', options: [] },
                    { id: 'thought_level', currentValue: 'high', options: [] }
                ]
            };
            return { options: [{ id: 'fast', currentValue: reply === 'confirmed' ? 'true' : 'false', options: [] }] };
        });
        const backend = mockModelBackend({
            setConfigOption,
            getSessionModelsMetadata: vi.fn(() => ({
                availableModels: [{ modelId: base }], currentModelId: current
            })),
            getConfigOptionByCategory: vi.fn((_sessionId: string, category: string) => {
                if (category === 'model') return { id: 'model', currentValue: base, options: [{ value: base }] };
                if (category === 'fast') return {
                    id: 'fast', currentValue: 'false', options: [{ value: 'false' }, { value: 'true' }]
                };
                return undefined;
            })
        });

        const result = await applyCursorAcpParameterEdit(backend, 's1', { expectedModelId: base, key: 'fast', value: 'true' });
        const actual = `${base}[${expected}]`;
        expect(result.applied).toBe(applied);
        expect(result.resolvedWireId ?? result.partiallyAppliedWireId).toBe(actual);
        expect(setConfigOption.mock.calls).toEqual([['s1', 'fast', 'true', true, expect.any(Function)]]);
        expect(backend.pinSessionModelWireId).toHaveBeenCalledWith('s1', actual);
    });

    it.each([false, true])('changes a live effort setting without selecting the model again (context changed=%s)', async (contextChanged) => {
        const base = 'grok-4.6';
        const options = [
            { id: 'model', currentValue: base, options: [{ value: base }] },
            { id: 'context', currentValue: '272k', options: [{ value: '272k' }, { value: '1m' }] },
            { id: 'fast', currentValue: 'false', options: [{ value: 'false' }, { value: 'true' }] },
            { id: 'thought_level', currentValue: 'medium', options: [{ value: 'medium' }, { value: 'high' }] }
        ];
        const setConfigOption = vi.fn(async (
            _session: string, id: string, value: string, _assumeValueOnEmpty: boolean, validateBeforeSend: () => void
        ) => {
            validateBeforeSend();
            options.find(option => option.id === id)!.currentValue = value;
            if (contextChanged) options[1].currentValue = '1m';
            return { options };
        });
        const backend = mockModelBackend({
            setConfigOption,
            getSessionModelsMetadata: () => undefined,
            getConfigOptionByCategory: (_session: string, id: string) => options.find(option => option.id === id)
        });

        const result = await applyCursorAcpParameterEdit(backend, 's1', { expectedModelId: base, key: 'effort', value: 'high' });
        const reported = `${base}[context=${contextChanged ? '1m' : '272k'},fast=false,effort=high]`;
        expect(setConfigOption.mock.calls).toEqual([['s1', 'thought_level', 'high', true, expect.any(Function)]]);
        expect(result.applied).toBe(!contextChanged);
        expect(result.resolvedWireId ?? result.partiallyAppliedWireId).toBe(reported);
    });

    it.each(['grok-4.6', 'composer-2.5'])('rejects stale parameter edits with cached model %s', async (currentValue) => {
        const setConfigOption = vi.fn();
        const backend = mockModelBackend({
            setConfigOption,
            getSessionModelsMetadata: () => ({ currentModelId: 'composer-2.5', availableModels: [] }),
            getConfigOptionByCategory: () => ({ id: 'model', currentValue, options: [] })
        });
        await expect(applyCursorAcpParameterEdit(backend, 's1', {
            expectedModelId: 'grok-4.6', key: 'effort', value: 'high'
        })).rejects.toThrow('Cursor model changed');
        expect(setConfigOption).not.toHaveBeenCalled();
    });

    it.each([false, true])('guards complete variant edits against a competing speed change (%s)', async (stale) => {
        const base = 'grok-4.7';
        const expectedWireId = `${base}[reasoning_effort=medium,fast=false]`;
        const targetWireId = `${base}[reasoning_effort=high,fast=false]`;
        const currentWire = stale ? `${base}[reasoning_effort=medium,fast=true]` : expectedWireId;
        const setConfigOption = vi.fn(async () => ({ currentModelId: targetWireId }));
        const backend = mockModelBackend({
            setConfigOption,
            getSessionModelsMetadata: () => ({ currentModelId: currentWire, availableModels: [] }),
            getConfigOptionByCategory: () => ({
                id: 'model',
                currentValue: expectedWireId,
                options: [expectedWireId, targetWireId, currentWire].map(value => ({ value }))
            })
        });
        const apply = applyCursorAcpVariantEdit(backend, 's', {
            expectedModelId: base,
            variant: { expectedWireId, targetWireId }
        });
        if (stale) {
            await expect(apply).rejects.toThrow('Cursor model or parameters changed');
            expect(setConfigOption).not.toHaveBeenCalled();
        } else {
            await expect(apply).resolves.toEqual({ applied: true, resolvedWireId: targetWireId });
            expect(setConfigOption).toHaveBeenCalledExactlyOnceWith('s', 'model', targetWireId, false, expect.any(Function));
        }
    });

    it('rejects an advertised target when the cached model option reports a different family', async () => {
        const base = 'grok-4.7';
        const expectedWireId = `${base}[effort=medium,fast=false]`;
        const targetWireId = `${base}[effort=high,fast=false]`;
        const setConfigOption = vi.fn();
        const backend = mockModelBackend({
            setConfigOption,
            getSessionModelsMetadata: () => ({ currentModelId: expectedWireId, availableModels: [] }),
            getConfigOptionByCategory: () => ({
                id: 'model', currentValue: 'gpt-5.5', options: [{ value: 'gpt-5.5' }, { value: targetWireId }]
            })
        });
        await expect(applyCursorAcpVariantEdit(backend, 's', {
            expectedModelId: base, variant: { expectedWireId, targetWireId }
        })).rejects.toThrow('Cursor model or parameters changed before the variant edit');
        expect(setConfigOption).not.toHaveBeenCalled();
    });

    it('saves an advertised variant and restores older equivalent effort aliases', async () => {
        const expectedWireId = 'grok-4.7[reasoning_effort=medium,fast=false]';
        const targetWireId = 'grok-4.7[reasoning_effort=extra-high,fast=false]';
        const reportedWireId = 'grok-4.7[fast=false,thought_level=xhigh]';
        const setConfigOption = vi.fn().mockResolvedValueOnce({ currentModelId: reportedWireId });
        const options = [expectedWireId, targetWireId].map(value => ({ value }));
        const backend = mockModelBackend({
            setConfigOption,
            getSessionModelsMetadata: () => ({ currentModelId: expectedWireId, availableModels: [] }),
            getConfigOptionByCategory: () => ({ id: 'model', options, currentValue: expectedWireId })
        });

        const edited = await applyCursorAcpVariantEdit(backend, 's', {
            expectedModelId: 'grok-4.7', variant: { expectedWireId, targetWireId }
        });
        expect(edited).toEqual({ applied: true, resolvedWireId: targetWireId });
        expect(backend.pinSessionModelWireId).toHaveBeenCalledWith('s', targetWireId);
        for (const saved of [edited.resolvedWireId, reportedWireId]) {
            await expect(applyCursorAcpModel(backend, 's', saved)).resolves.toMatchObject({
                applied: true, resolvedWireId: targetWireId
            });
            expect(setConfigOption).toHaveBeenLastCalledWith('s', 'model', targetWireId);
        }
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
        expect(setConfigOption).toHaveBeenNthCalledWith(2, 's1', 'fast', 'false', true);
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
        expect(setConfigOption).toHaveBeenNthCalledWith(2, 's1', 'fast', 'true', true);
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
        expect(setConfigOption).toHaveBeenNthCalledWith(2, 's1', 'fast', 'false', true);
        expect(setConfigOption).toHaveBeenNthCalledWith(3, 's1', 'effort', 'low', true);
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
            resolvedWireId: 'gpt-5.5[effort=extra-high]'
        });
        expect(backend.setConfigOption).toHaveBeenNthCalledWith(1, 's1', 'model', 'gpt-5.5');
        expect(backend.setConfigOption).toHaveBeenNthCalledWith(2, 's1', 'reasoning', 'extra-high', true);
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
        expect(setConfigOption).toHaveBeenNthCalledWith(2, 's1', 'effort', 'xhigh', true);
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
            resolvedWireId: 'gemini-3.8-flash[effort=high]'
        });
        expect(setConfigOption).toHaveBeenNthCalledWith(2, 's1', 'reasoning_effort', 'high', true);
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
        expect(setConfigOption).toHaveBeenNthCalledWith(2, 's1', 'effort', 'high', true);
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
        expect(setConfigOption).toHaveBeenNthCalledWith(2, 's1', 'effort', 'xhigh', true);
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
