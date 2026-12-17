// SPDX-License-Identifier: AGPL-3.0-only
// Acknowledged requests wait in FIFO order. Expiration never starts an economy action.
type Waiter = {
	resolve: (release: (() => void) | undefined) => void;
	timer: ReturnType<typeof setTimeout>;
};
export class OpeningQueue {
	private active = false;
	private readonly pending: Waiter[] = [];

	acquire(maxQueued = 32, waitMs = 120_000): Promise<(() => void) | undefined> {
		if (!Number.isSafeInteger(maxQueued) || maxQueued < 0 || !Number.isSafeInteger(waitMs) || waitMs < 1)
			throw Error('Invalid opening queue settings');
		if (!this.active) {
			this.active = true;
			return Promise.resolve(this.releaseHandle());
		}
		if (this.pending.length >= maxQueued) return Promise.resolve(undefined);
		return new Promise((resolve) => {
			const timer = setTimeout(() => {
				const index = this.pending.findIndex((w) => w.timer === timer);
				if (index >= 0) {
					this.pending.splice(index, 1);
					resolve(undefined);
				}
			}, waitMs);
			this.pending.push({ resolve, timer });
		});
	}

	private releaseHandle(): () => void {
		let released = false;
		return () => {
			if (released) return;
			released = true;
			const next = this.pending.shift();
			if (!next) {
				this.active = false;
				return;
			}
			clearTimeout(next.timer);
			next.resolve(this.releaseHandle());
		};
	}
}
