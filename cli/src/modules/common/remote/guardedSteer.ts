import type { ApiSessionClient } from '@/api/apiSession';
import type { MessageQueue2, QueueReservation } from '@/utils/MessageQueue2';

export function guardedSteerMessageId(payload: unknown): string | null {
    const id = (payload as { messageId?: unknown } | null)?.messageId;
    return typeof id === 'string' && id.length > 0 ? id : null;
}

type GuardedSteerClient = Pick<ApiSessionClient, 'requestSteerDeliveryState' | 'restoreUnsentSteer' | 'emitSteerIndeterminate'>;

/** Settle a proven unsent steer. Only an acknowledged restore re-admits the reservation. */
export function restoreGuardedSteer<T>(
    client: GuardedSteerClient, queue: MessageQueue2<T>, reservation: QueueReservation<T>, canRequeue: () => boolean
): Promise<boolean> {
    return queue.waitForGuardedSteerClaim(async () => {
        const { localId, hubMessageId } = reservation.item;
        if (!localId || !hubMessageId) return false;
        const restored = await client.restoreUnsentSteer(localId, hubMessageId);
        if (restored === true && !queue.isClosed() && canRequeue() && reservation.state === 'dispatching') {
            return queue.restoreReservation(reservation);
        }
        if (restored === null) {
            if (queue.markReservationIndeterminate(reservation)) {
                client.emitSteerIndeterminate([localId], hubMessageId);
            }
        } else {
            queue.discardReservation(reservation);
        }
        return false;
    });
}

/** A non-null refusal ends admission before a native request can be sent. */
export function claimGuardedSteer<T>(
    client: GuardedSteerClient, queue: MessageQueue2<T>, reservation: QueueReservation<T>, canRequeue: () => boolean
): Promise<string | null> {
    return queue.waitForGuardedSteerClaim(async () => {
        const { localId, hubMessageId } = reservation.item;
        if (!localId || !hubMessageId) {
            if (!queue.isClosed() && canRequeue()) queue.restoreReservation(reservation);
            else queue.discardReservation(reservation);
            return 'Message could not be bound to its Hub row';
        }
        const claimed = await client.requestSteerDeliveryState([localId], 'dispatching', hubMessageId);
        if (claimed === true) return null;
        if (claimed === false) {
            queue.discardReservation(reservation);
            return 'Hub declined the steer claim';
        }
        const restored = await restoreGuardedSteer(client, queue, reservation, canRequeue);
        return restored ? 'Follow-up returned to the queue' : 'Steer claim could not be confirmed';
    });
}
