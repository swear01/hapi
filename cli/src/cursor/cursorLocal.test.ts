import { expect, it, vi } from 'vitest';
import { spawnWithTerminalGuard } from '@/utils/spawnWithTerminalGuard';
import { cursorLocal } from './cursorLocal';

vi.mock('@/utils/spawnWithTerminalGuard', () => ({ spawnWithTerminalGuard: vi.fn() }));

const partialOpusModelId = 'claude-opus-4-8[thinking=true,effort=high,fast=false]';

it.each([
    { model: 'default', flags: [] },
    { model: 'default[]', flags: [] },
    { model: 'auto', flags: ['--model', 'auto'] },
    { model: 'composer-2.5', flags: ['--model', 'composer-2.5'] },
    { model: 'grok-4.6[fast=false]', flags: ['--model', 'grok-4.6'] },
    { model: 'grok-4.6[effort=high,fast=false]', flags: ['--model', 'grok-4.6[effort=high,fast=false]'] },
    { model: 'composer-2.5[fast=true]', flags: ['--model', 'composer-2.5[fast=true]'] },
    {
        model: partialOpusModelId,
        partialModelId: partialOpusModelId,
        flags: ['--model', 'claude-opus-4-8']
    },
    {
        partialModelId: partialOpusModelId,
        model: 'claude-opus-4-8[thinking=true,context=300k,effort=high,fast=false]',
        flags: ['--model', 'claude-opus-4-8[thinking=true,context=300k,effort=high,fast=false]']
    }
])('resumes local Cursor with the persisted $model semantics', async ({ model, partialModelId, flags }) => {
    await cursorLocal({
        abort: new AbortController().signal,
        chatId: 'cursor-thread',
        path: '/tmp/project',
        model,
        partialModelId
    });

    expect(spawnWithTerminalGuard).toHaveBeenLastCalledWith(expect.objectContaining({
        args: ['--resume', 'cursor-thread', ...flags]
    }));
});
