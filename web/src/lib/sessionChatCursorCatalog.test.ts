import { describe, expect, it } from 'vitest'
import {
    buildSessionCursorPickerState,
    resolveSessionCursorModelChange,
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
        expect(resolveSessionCursorModelChange(picker, 'parameter', cliSkus[0].modelId)).toBeNull()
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

    it('does not override explicit Auto with a separate Fast option for a concrete model', () => {
        const modelId = 'composer-2.5'
        const picker = buildSessionCursorPickerState({
            sessionModels: [{ modelId }],
            activeModelParameters: { modelId, fast: 'true' },
            sessionModel: 'auto',
            sessionCurrentModelId: modelId
        })
        expect(picker.wireId).toBe('auto')
        expect(picker.effortOptions).toEqual([])
    })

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
