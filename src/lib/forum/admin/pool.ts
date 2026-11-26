/** Independent admin writes sent at once (what management writes are held to). */
export const WRITES_IN_FLIGHT = 4;

/**
 * Runs `work` over `items`, at most `limit` at a time, starting them in order. After a failure
 * no item starts any more; the call waits for those already started (nothing is still being
 * written once it returns), then rejects with the first failure.
 */
export async function pool<T>(
	items: readonly T[],
	limit: number,
	work: (item: T) => Promise<void>
): Promise<void> {
	let next = 0;
	let failure: { error: unknown } | null = null;
	const lane = async () => {
		while (!failure && next < items.length) {
			const item = items[next++];
			try {
				await work(item);
			} catch (error) {
				failure ??= { error };
			}
		}
	};
	await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
	if (failure) throw (failure as { error: unknown }).error;
}
