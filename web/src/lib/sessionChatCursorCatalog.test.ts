import { describe, expect, it } from 'vitest'
import {
    buildSessionCursorPickerState,
    resolveSessionCursorModelChange,
    resolveSessionCursorParameterEdit,
    resolveSessionCursorVariantSelectValue
} from '@/lib/sessionChatCursorModel'

describe('in-session cursor catalog with CLI skus', () => {
    const sessionWires = [
        { modelId: 'gpt-5.5[context=272k,reasoning=medium,fast=false]', name: 'gpt-5.5' }
    ]
    const cliSkus = [
        { modelId: 'gpt-5.5-high-fast', name: 'GPT-5.5 High Fast' },
        { modelId: 'gpt-5.5-low', name: 'GPT-5.5 1M Low' },
        { modelId: 'gpt-5.5-medium', name: 'GPT-5.5 1M' }
    ]

    it('keeps every advertised context choice when CLI skus also exist', () => {
        const standard = sessionWires[0].modelId
        const wider = standard.replace('272k', '1m')
        const picker = buildSessionCursorPickerState({
            sessionModels: [...sessionWires, { modelId: wider }],
            cliModelSkus: cliSkus,
            sessionModel: standard,
            sessionCurrentModelId: standard
        })
        expect(picker.effortOptions.map(row => row.value)).toEqual([standard, wider])
        expect(resolveSessionCursorModelChange(picker, 'parameter', wider)).toBe(wider)
        expect(resolveSessionCursorParameterEdit(picker, wider)).toEqual({
            expectedModelId: 'gpt-5.5',
            variant: { expectedWireId: standard, targetWireId: wider }
        })
        expect(resolveSessionCursorModelChange(picker, 'parameter', cliSkus[0].modelId)).toBeNull()
    })

    it('switches an inactive family using its writable bare ID rather than a metadata-only variant', () => {
        const writable = 'composer-2.5'
        const metadataOnly = `${writable}[fast=true]`
        const current = 'grok[effort=medium]'
        const another = 'grok[effort=high]'
        const picker = buildSessionCursorPickerState({
            sessionModels: [current, metadataOnly, writable, another].map(modelId => ({ modelId })),
            selectableModelIds: [current, another, writable],
            sessionModel: current,
            sessionCurrentModelId: current
        })
        expect(picker.catalog.wireToBase.has(metadataOnly)).toBe(false)
        expect(resolveSessionCursorModelChange(picker, 'model', writable)).toBe(writable)
        expect(resolveSessionCursorModelChange(picker, 'model', metadataOnly)).toBeNull()
    })

    it('uses a confirmed separate Fast value even without any CLI SKUs', () => {
        const modelId = 'composer-2.5'
        const picker = buildSessionCursorPickerState({
            sessionModels: [{ modelId }],
            activeModelParameters: { modelId, fast: 'false' },
            sessionModel: modelId,
            sessionCurrentModelId: modelId
        })
        expect(picker.wireId).toBe('composer-2.5[fast=false]')
        expect(picker.effortOptions.map(row => row.value)).toEqual([
            'composer-2.5[fast=false]', 'composer-2.5[fast=true]'
        ])
        expect(resolveSessionCursorModelChange(picker, 'model', modelId)).toBeNull()
        expect(resolveSessionCursorModelChange(picker, 'parameter', 'composer-2.5[fast=true]'))
            .toBe('composer-2.5[fast=true]')
    })

    it.each([1, 2])('prefers separate controls over %i same-family metadata wires', (rowCount) => {
        const modelId = 'grok-4.7'
        const metadataWires = [`${modelId}[context=128k,reasoning=high]`, `${modelId}[context=256k,reasoning=high]`]
            .slice(0, rowCount)
        const picker = buildSessionCursorPickerState({
            sessionModels: [modelId, ...metadataWires, 'other[fast=false]', 'other[fast=true]'].map(modelId => ({ modelId })),
            activeModelParameters: {
                modelId, fast: 'false', effort: { currentValue: 'medium', choices: ['medium', 'high'] }
            },
            sessionModel: modelId,
            sessionCurrentModelId: metadataWires[0]
        })
        expect(picker.wireId).toBe(`${modelId}[effort=medium,fast=false]`)
        expect(picker.effortOptions.map(row => row.value)).toEqual([
            `${modelId}[effort=medium,fast=false]`, `${modelId}[effort=high,fast=false]`, `${modelId}[effort=medium,fast=true]`
        ])
        expect(resolveSessionCursorParameterEdit(picker, `${modelId}[effort=medium,fast=true]`))
            .toEqual({ expectedModelId: modelId, key: 'fast', value: 'true' })
        for (const metadataWire of metadataWires) {
            expect(picker.catalog.wireToBase.has(metadataWire)).toBe(false)
        }
        expect(picker.catalog.wireToBase.has('other[fast=true]')).toBe(true)
    })

    it('uses the unique equivalent advertised wire for selection and the guarded edit', () => {
        const confirmed = 'grok[fast=false,thought_level=xhigh,context=1m]'
        const advertised = 'grok[context=1m,reasoning_effort=extra-high,fast=false]'
        const target = 'grok[context=1m,reasoning_effort=high,fast=false]'
        const picker = buildSessionCursorPickerState({
            sessionModels: [advertised, target, 'grok[context=272k,effort=xhigh,fast=false]']
                .map(modelId => ({ modelId })),
            sessionModel: confirmed,
            sessionCurrentModelId: confirmed
        })
        expect(picker.wireId).toBe(advertised)
        expect(resolveSessionCursorVariantSelectValue(confirmed, picker.effortOptions)).toBe(advertised)
        expect(resolveSessionCursorParameterEdit(picker, target)).toEqual({
            expectedModelId: 'grok',
            variant: { expectedWireId: advertised, targetWireId: target }
        })
    })

    it('resolves reordered live readback for a saved bare model before editing a variant', () => {
        const advertised = 'grok[reasoning_effort=medium,fast=false]'
        const target = 'grok[reasoning_effort=high,fast=false]'
        const live = 'grok[fast=false,reasoning=medium]'
        const picker = buildSessionCursorPickerState({
            sessionModels: [advertised, target].map(modelId => ({ modelId })),
            selectableModelIds: [advertised, target],
            sessionModel: 'grok',
            sessionCurrentModelId: live
        })
        expect(picker.wireId).toBe(advertised)
        expect(resolveSessionCursorVariantSelectValue(picker.wireId, picker.effortOptions)).toBe(advertised)
        expect(resolveSessionCursorParameterEdit(picker, target)).toEqual({
            expectedModelId: 'grok',
            variant: { expectedWireId: advertised, targetWireId: target }
        })
    })

    it('uses compatible full readback for a saved partial wire after resume', () => {
        const saved = 'composer-2.5[fast=true]'
        const active = 'composer-2.5[effort=medium,fast=true]'
        const target = 'composer-2.5[effort=high,fast=true]'
        const picker = buildSessionCursorPickerState({
            sessionModels: [active, target].map(modelId => ({ modelId })),
            selectableModelIds: [active, target],
            sessionModel: saved,
            sessionCurrentModelId: 'composer-2.5[fast=true,reasoning=medium]'
        })
        expect(picker.wireId).toBe(active)
        expect(resolveSessionCursorParameterEdit(picker, target)).toEqual({
            expectedModelId: 'composer-2.5',
            variant: { expectedWireId: active, targetWireId: target }
        })
    })

    it('uses confirmed live variant instead of an advertised but stale saved variant', () => {
        const saved = 'composer-2.5[effort=medium,fast=false]'
        const active = 'composer-2.5[effort=medium,fast=true]'
        const target = 'composer-2.5[effort=high,fast=true]'
        const variants = [saved, active, target]
        const picker = buildSessionCursorPickerState({
            sessionModels: variants.map(modelId => ({ modelId })),
            selectableModelIds: variants,
            sessionModel: saved,
            sessionCurrentModelId: 'composer-2.5[fast=true,reasoning=medium]'
        })
        expect(picker.wireId).toBe(active)
        expect(resolveSessionCursorParameterEdit(picker, target)).toEqual({
            expectedModelId: 'composer-2.5',
            variant: { expectedWireId: active, targetWireId: target }
        })
    })

    it('does not use live readback from another family as a variant edit guard', () => {
        const saved = 'composer-2.5[fast=true]'
        const target = 'composer-2.5[effort=high,fast=true]'
        const live = 'other[effort=medium,fast=true]'
        const picker = buildSessionCursorPickerState({
            sessionModels: [live, target].map(modelId => ({ modelId })),
            selectableModelIds: [live, target],
            sessionModel: saved,
            sessionCurrentModelId: live
        })
        expect(picker.wireId).toBe(saved)
        expect(resolveSessionCursorParameterEdit(picker, target)).toEqual({
            expectedModelId: 'composer-2.5',
            variant: { expectedWireId: saved, targetWireId: target }
        })
    })

    it('does not guess a selected row when multiple variants are equivalent', () => {
        const confirmed = 'grok[reasoning=xhigh,fast=false]'
        const picker = buildSessionCursorPickerState({
            sessionModels: ['grok[effort=xhigh,fast=false]', 'grok[fast=false,reasoning_effort=extra-high]']
                .map(modelId => ({ modelId })),
            sessionModel: confirmed,
            sessionCurrentModelId: confirmed
        })
        expect(picker.wireId).toBe(confirmed)
        expect(resolveSessionCursorVariantSelectValue(confirmed, picker.effortOptions)).toBeNull()
    })

    it.each(['composer-2.5', 'composer-2.5[fast=true]'])(
        'does not override explicit Auto with a concrete live model %s',
        (live) => {
            const modelId = 'composer-2.5'
            const picker = buildSessionCursorPickerState({
                sessionModels: [{ modelId }, { modelId: live }],
                activeModelParameters: { modelId, fast: 'true' },
                sessionModel: 'auto',
                sessionCurrentModelId: live
            })
            expect(picker.wireId).toBe('auto')
            expect(picker.effortOptions).toEqual([])
        }
    )

    it('keeps live Grok effort choices and changes only the selected dimension', () => {
        const modelId = 'grok-4.6'
        const picker = buildSessionCursorPickerState({
            sessionModels: [{ modelId }],
            cliModelSkus: [{ modelId: 'cursor-grok-4.6-high' }],
            activeModelParameters: { modelId, fast: 'false', effort: { currentValue: 'medium', choices: ['medium', 'high'] } },
            sessionModel: modelId,
            sessionCurrentModelId: modelId
        })
        expect(picker.wireId).toBe('grok-4.6[effort=medium,fast=false]')
        expect(resolveSessionCursorModelChange(picker, 'parameter', 'grok-4.6[effort=high,fast=false]'))
            .toBe('grok-4.6[effort=high]')
        expect(resolveSessionCursorModelChange(picker, 'parameter', 'grok-4.6[effort=medium,fast=true]'))
            .toBe('grok-4.6[fast=true]')
        expect(resolveSessionCursorModelChange(picker, 'parameter', 'grok-4.6[effort=high,fast=true]')).toBeNull()
        expect(resolveSessionCursorModelChange(picker, 'parameter', 'cursor-grok-4.6-high')).toBeNull()
    })

    it('keeps newer confirmed settings and edits one advertised setting against the active base', () => {
        const modelId = 'grok-4.6'
        const picker = buildSessionCursorPickerState({
            sessionModels: [{ modelId }],
            activeModelParameters: {
                modelId,
                fast: 'false',
                effort: { currentValue: 'medium', choices: ['medium', 'high'] },
                thinking: { currentValue: 'false', choices: ['false', 'true'] },
                context: { currentValue: '64k', choices: ['64k', '128k'] }
            },
            sessionModel: 'grok-4.6[reasoning=high,fast=true,thinking=true,context=128k]',
            sessionCurrentModelId: modelId
        })
        expect(picker.wireId).toBe('grok-4.6[effort=high,fast=true,thinking=true,context=128k]')
        const thinking = picker.wireId!.replace('thinking=true', 'thinking=false')
        const context = picker.wireId!.replace('context=128k', 'context=64k')
        expect(picker.effortOptions.map(option => option.value)).toEqual(expect.arrayContaining([thinking, context]))
        expect(resolveSessionCursorModelChange(picker, 'parameter', thinking)).toBe('grok-4.6[thinking=false]')
        expect(resolveSessionCursorParameterEdit(picker, thinking))
            .toEqual({ expectedModelId: modelId, key: 'thinking', value: 'false' })
        expect(resolveSessionCursorParameterEdit(picker, context))
            .toEqual({ expectedModelId: modelId, key: 'context', value: '64k' })
    })

    it('does not highlight a nearby SKU when its speed or effort differs from the confirmed wire', () => {
        const options = ['gpt-5.5-fast', 'gpt-5.5-high-fast', 'gpt-5.5-medium'].map(value => ({ value }))
        expect(resolveSessionCursorVariantSelectValue('gpt-5.5[reasoning=high,fast=false]', options)).toBeNull()
        expect(resolveSessionCursorVariantSelectValue('gpt-5.5[reasoning=low,fast=true]', options)).toBeNull()
        expect(resolveSessionCursorVariantSelectValue('gpt-5.5[context=1m]', options)).toBeNull()
        expect(resolveSessionCursorVariantSelectValue('gpt-5.5[reasoning=high,fast=true]', options))
            .toBe('gpt-5.5-high-fast')
    })

    it('highlights the confirmed reasoning_effort on Grok and leaves an incomplete SKU catalog unselected', () => {
        const wire = 'grok-4.7[context=256k,reasoning_effort=high,fast=true]'
        const partial = [{ value: 'grok-4.7-fast' }, { value: 'grok-4.7-low-fast' }]
        expect(resolveSessionCursorVariantSelectValue(wire, partial)).toBeNull()
        expect(resolveSessionCursorVariantSelectValue('grok-4.7[unknown_effort=high,fast=true]', partial)).toBeNull()
        const high = { value: 'grok-4.7-high-fast' }
        expect(resolveSessionCursorVariantSelectValue(wire, [...partial, high])).toBe(high.value)
    })

})
