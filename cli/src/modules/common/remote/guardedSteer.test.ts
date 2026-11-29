import { describe, expect, it, vi } from 'vitest';
import { MessageQueue2 } from '@/utils/MessageQueue2';
import { claimGuardedSteer } from './guardedSteer';

function fixture() {
    const queue = new MessageQueue2<string>(mode => mode);
    queue.push('First', 'mode-a', 'first', 'hub-first');
    queue.push('Second', 'mode-b', 'second', 'hub-second');
    const reservation = queue.takeByLocalId('first')!;
    expect(queue.beginReservationDispatch(reservation)).toBe(true);
    const client = {
        requestSteerDeliveryState: vi.fn(async (): Promise<boolean | null> => null),
        restoreUnsentSteer: vi.fn(async (): Promise<boolean | null> => true),
        emitSteerIndeterminate: vi.fn()
    };
    return { client, queue, reservation };
}

describe('guarded steer admission', () => {
    it.each([true, false, null])('preserves the queue until a lost claim resolves: %s', async restored => {
        const { client, queue, reservation } = fixture();
        const repair = Promise.withResolvers<boolean | null>();
        client.restoreUnsentSteer.mockReturnValueOnce(repair.promise);
        const claim = claimGuardedSteer(client, queue, reservation, () => true);
        const next = vi.fn();
        const batch = queue.waitForMessagesAndGetAsString().then(next);
        await vi.waitFor(() => expect(client.restoreUnsentSteer)
            .toHaveBeenCalledExactlyOnceWith('first', 'hub-first'));
        expect(next).not.toHaveBeenCalled();

        repair.resolve(restored);
        expect(await claim).toEqual(expect.any(String));
        await batch;
        expect(next).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
            message: restored ? 'First' : 'Second'
        }));
        expect(client.requestSteerDeliveryState).toHaveBeenCalledExactlyOnceWith(['first'], 'dispatching', 'hub-first');

        if (restored === null) {
            expect(client.emitSteerIndeterminate).toHaveBeenCalledExactlyOnceWith(['first'], 'hub-first');
            expect(queue.cancelByLocalId('first')).toBe(true);
        } else {
            expect(client.emitSteerIndeterminate).not.toHaveBeenCalled();
        }
    });

    it('cannot reserve replacement content for a stale or unbound RPC', async () => {
        const { queue, reservation } = fixture();
        queue.discardReservation(reservation);
        queue.push('Replacement', 'mode-a', 'first', 'hub-replacement');

        expect(queue.takeByLocalId('first', { hubMessageId: 'hub-first' })).toBeNull();
        expect(queue.takeByLocalId('first', { hubMessageId: null })).toBeNull();
        expect(queue.takeByLocalId('first', { hubMessageId: 'hub-replacement' })?.item.message).toBe('Replacement');
    });

    it('releases a denied reservation without changing either Hub row', async () => {
        const { client, queue, reservation } = fixture();
        client.requestSteerDeliveryState.mockResolvedValueOnce(false);
        expect(await claimGuardedSteer(client, queue, reservation, () => true)).toBe('Hub declined the steer claim');
        expect(client.restoreUnsentSteer).not.toHaveBeenCalled();
        expect(client.emitSteerIndeterminate).not.toHaveBeenCalled();
        expect(queue.cancelByLocalId('first')).toBe(false);
        expect(queue.peekByLocalId('second')?.hubMessageId).toBe('hub-second');
    });
});
