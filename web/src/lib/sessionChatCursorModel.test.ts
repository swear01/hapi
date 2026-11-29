import { describe, expect, it } from 'vitest'
import {
    buildSessionCursorPickerState,
    resolveSessionCursorBaseSelectValue,
    resolveSessionCursorModelChange
} from '@/lib/sessionChatCursorModel'

const sessionModels = [
    { modelId: 'composer-2.5[fast=true]', name: 'Composer 2.5' },
    { modelId: 'composer-2.5[fast=false]', name: 'Composer 2.5' }
] as const

describe('resolveSessionCursorModelChange', () => {
    it.each([false, true])('keeps Auto label without a restart warning (native=%s)', (nativeAuto) => {
        const picker = buildSessionCursorPickerState({
            sessionModels: [{ modelId: nativeAuto ? 'auto' : 'default' }, ...sessionModels],
            sessionModel: 'composer-2.5[fast=true]',
            sessionCurrentModelId: 'composer-2.5[fast=true]'
        })
        expect(picker.modelOptions.find(option => option.value === 'auto')?.label)
            .toBe('Auto')
    })

    it('still supports an optional Auto restart label for callers that need it', () => {
        const picker = buildSessionCursorPickerState({
            sessionModels: [{ modelId: 'default' }, ...sessionModels],
            sessionModel: 'composer-2.5[fast=true]',
            sessionCurrentModelId: 'composer-2.5[fast=true]',
            autoRestartLabel: 'Auto (switching back requires restart)'
        })
        expect(picker.modelOptions.find(option => option.value === 'auto')?.label)
            .toBe('Auto (switching back requires restart)')
    })

    const picker = buildSessionCursorPickerState({
        sessionModels,
        sessionModel: 'composer-2.5[fast=true]',
        sessionCurrentModelId: 'composer-2.5[fast=true]'
    })

    it('keeps the current variant when reselecting a model or its selected parameter', () => {
        expect(resolveSessionCursorModelChange(picker, 'model', 'composer-2.5')).toBeNull()
        expect(resolveSessionCursorModelChange(picker, 'parameter', 'composer-2.5[fast=true]')).toBeNull()
    })

    it('uses a single advertised variant for an explicit model choice', () => {
        const fromAuto = buildSessionCursorPickerState({
            sessionModels, sessionModel: 'auto', sessionCurrentModelId: null
        })
        expect(resolveSessionCursorModelChange(fromAuto, 'model', 'composer-2.5')).toBe('composer-2.5[fast=true]')
        expect(resolveSessionCursorBaseSelectValue(fromAuto)).toBe('auto')
    })

    it('rejects parameters from a different family even when they are still in the catalog', () => {
        const other = 'other[fast=false]'
        const multi = buildSessionCursorPickerState({
            sessionModels: [...sessionModels, { modelId: other }],
            sessionModel: 'composer-2.5[fast=false]', sessionCurrentModelId: null
        })
        expect(resolveSessionCursorModelChange(multi, 'parameter', other)).toBeNull()
        expect(resolveSessionCursorModelChange(multi, 'model', 'other')).toBe(other)
        expect(resolveSessionCursorModelChange(multi, 'model', 'absent')).toBeNull()
    })

    it('accepts Auto and offered parameters but ignores stale selections', () => {
        expect(resolveSessionCursorModelChange(picker, 'model', 'auto')).toBe('auto')
        expect(resolveSessionCursorModelChange(picker, 'parameter', 'composer-2.5[fast=false]')).toBe('composer-2.5[fast=false]')
        expect(resolveSessionCursorModelChange(picker, 'parameter', 'absent[fast=true]')).toBeNull()
    })

    it.each(['default', 'default[]'])('offers an Auto retry when the session explicitly reports %s', (model) => {
        for (const models of [sessionModels, [{ modelId: 'single-model' }]]) {
            const reported = buildSessionCursorPickerState({
                sessionModels: models, sessionModel: model,
                sessionCurrentModelId: 'auto', accountDefaultLabel: 'Account default'
            })
            expect(resolveSessionCursorBaseSelectValue(reported)).toBe(model)
            expect(reported.modelOptions).toContainEqual({ value: model, label: 'Account default' })
            expect(resolveSessionCursorModelChange(reported, 'model', 'auto')).toBe('auto')
            expect(resolveSessionCursorModelChange(reported, 'model', model)).toBeNull()
        }
    })

    it('keeps explicitly selected Auto when only the catalog reports a default alias', () => {
        const auto = buildSessionCursorPickerState({
            sessionModels, sessionModel: 'auto', sessionCurrentModelId: 'default[]'
        })
        expect(resolveSessionCursorBaseSelectValue(auto)).toBe('auto')
        expect(auto.modelOptions.some(option => option.value === 'default[]')).toBe(false)
        expect(resolveSessionCursorModelChange(auto, 'model', 'auto')).toBeNull()
    })

    it('offers CLI Auto when an unset session reports an account default', () => {
        const picker = buildSessionCursorPickerState({
            sessionModels, sessionModel: null, sessionCurrentModelId: 'default[]'
        })
        expect(resolveSessionCursorBaseSelectValue(picker)).toBe('default[]')
        expect(resolveSessionCursorModelChange(picker, 'model', 'auto')).toBe('auto')
    })

    it('highlights Default when session has no model even if local base is auto', () => {
        const defaultPicker = buildSessionCursorPickerState({
            sessionModels,
            sessionModel: null,
            sessionCurrentModelId: null
        })
        expect(resolveSessionCursorBaseSelectValue(defaultPicker)).toBe('auto')
    })

    // Cursor ACP without parameterizedModelPicker returns one wire per base = flat picker.
    // The picker row for 'Default' is value='auto', so the resolver must yield 'auto' when
    // session.model is null, otherwise HappyComposer's `selectedModelBase === option.value`
    // check fails for every row and the dropdown looks empty.
    it('highlights Default in flat-mode picker when session is on ACP default[]', () => {
        const flatPicker = buildSessionCursorPickerState({
            sessionModels: [
                { modelId: 'composer-2.5[fast=true]', name: 'composer-2.5' },
                { modelId: 'gpt-5.5[context=272k,reasoning=medium,fast=false]', name: 'gpt-5.5' }
            ],
            sessionModel: null,
            sessionCurrentModelId: null
        })
        expect(flatPicker.mode).toBe('flat')
        expect(resolveSessionCursorBaseSelectValue(flatPicker)).toBe('auto')
    })

    it('highlights the active wire id in flat-mode picker when session has an explicit model', () => {
        const flatPicker = buildSessionCursorPickerState({
            sessionModels: [
                { modelId: 'composer-2.5[fast=true]', name: 'composer-2.5' },
                { modelId: 'gpt-5.5[context=272k,reasoning=medium,fast=false]', name: 'gpt-5.5' }
            ],
            sessionModel: 'gpt-5.5[context=272k,reasoning=medium,fast=false]',
            sessionCurrentModelId: 'gpt-5.5[context=272k,reasoning=medium,fast=false]'
        })
        expect(flatPicker.mode).toBe('flat')
        expect(resolveSessionCursorBaseSelectValue(flatPicker))
            .toBe('gpt-5.5[context=272k,reasoning=medium,fast=false]')
    })

    it('highlights bare ACP bases in flat mode (#1129)', () => {
        const flatPicker = buildSessionCursorPickerState({
            sessionModels: [
                { modelId: 'composer-2.5', name: 'composer-2.5' },
                { modelId: 'gpt-5.5', name: 'gpt-5.5' }
            ],
            sessionModel: 'composer-2.5',
            sessionCurrentModelId: 'composer-2.5'
        })
        expect(flatPicker.mode).toBe('flat')
        expect(flatPicker.modelOptions.some((row) => row.value === 'composer-2.5')).toBe(true)
        expect(resolveSessionCursorBaseSelectValue(flatPicker)).toBe('composer-2.5')
    })
})

describe('CLI sku variants in session picker', () => {
    it('rejects cache-only CLI SKUs for a wire-only base', () => {
        const picker = buildSessionCursorPickerState({
            sessionModels: [{ modelId: 'gpt-5.5[context=272k,reasoning=medium,fast=false]' }],
            cliModelSkus: [
                { modelId: 'gpt-5.5-high-fast', name: 'GPT-5.5 High Fast' },
                { modelId: 'gpt-5.5-low', name: 'GPT-5.5 1M Low' }
            ],
            sessionModel: 'gpt-5.5[context=272k,reasoning=medium,fast=false]',
            sessionCurrentModelId: 'gpt-5.5[context=272k,reasoning=medium,fast=false]'
        })
        expect(resolveSessionCursorModelChange(picker, 'parameter', 'gpt-5.5-high-fast')).toBeNull()
    })
})
