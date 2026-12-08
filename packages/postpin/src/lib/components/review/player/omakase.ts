/** The part of an rxjs Observable used here, so rxjs needn't be a dependency of its own */
interface Subscribable<T> {
	subscribe(observer: {
		next: (value: T) => void;
		error: (error: unknown) => void;
		complete: () => void;
	}): { unsubscribe(): void };
}

/**
 * Omakase Player's calls return observables that only run once subscribed: this runs one and
 * resolves with its first value, or when it completes without one.
 */
export function completion<T>(observable: Subscribable<T>): Promise<T | undefined> {
	return new Promise((resolve, reject) => {
		let done = false;
		const subscription = observable.subscribe({
			next: (value) => {
				if (done) return;
				done = true;
				resolve(value);
				// the subscription may not be assigned yet when the first value comes synchronously
				queueMicrotask(() => subscription.unsubscribe());
			},
			error: reject,
			complete: () => resolve(undefined),
		});
	});
}
