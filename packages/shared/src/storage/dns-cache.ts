import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import type { LookupFunction } from "node:net";

/** An answer is used this long before the next connection asks again */
const FRESH_MS = 60_000;
/** When asking again fails, the last answer is used up to this long after it came */
const STALE_MS = 60 * 60_000;

type Resolve = (
	hostname: string,
	options: { all: true },
	callback: (err: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void,
) => void;

/**
 * A `lookup` for the S3 client's sockets. Node asks the resolver for every new connection and
 * caches nothing, so a resolver that doesn't answer for a few seconds (EAI_AGAIN) failed uploads
 * that were halfway through. This keeps the addresses for a minute, asks once for all
 * connections opened meanwhile, and keeps using the last addresses while the resolver is away.
 */
export function createCachedLookup(resolve: Resolve = dnsLookup, now = Date.now): LookupFunction {
	const cache = new Map<string, { addresses: LookupAddress[]; at: number }>();
	const pending = new Map<string, Promise<LookupAddress[]>>();

	function ask(hostname: string) {
		let promise = pending.get(hostname);
		if (!promise) {
			promise = new Promise<LookupAddress[]>((res, rej) =>
				resolve(hostname, { all: true }, (err, addresses) => {
					if (!err) {
						cache.set(hostname, { addresses, at: now() });
						return res(addresses);
					}
					const last = cache.get(hostname);
					if (last && now() - last.at < STALE_MS) return res(last.addresses);
					rej(err);
				}),
			);
			pending.set(hostname, promise);
			const done = () => pending.delete(hostname);
			promise.then(done, done);
		}
		return promise;
	}

	return (hostname, options, callback) => {
		const cached = cache.get(hostname);
		const addresses =
			cached && now() - cached.at < FRESH_MS ? Promise.resolve(cached.addresses) : ask(hostname);
		const family =
			options.family === "IPv4" ? 4 : options.family === "IPv6" ? 6 : options.family || 0;
		// the callback runs outside the promise, so an exception in it isn't taken for a failed lookup
		addresses.then(
			(all) => {
				const matching = family ? all.filter((a) => a.family === family) : all;
				const first = matching[0];
				if (!first) {
					const err: NodeJS.ErrnoException = new Error(`getaddrinfo ENOTFOUND ${hostname}`);
					Object.assign(err, { code: "ENOTFOUND", syscall: "getaddrinfo", hostname });
					return process.nextTick(callback, err, "", 0);
				}
				if (options.all) process.nextTick(callback, null, matching);
				else process.nextTick(callback, null, first.address, first.family);
			},
			(err: NodeJS.ErrnoException) => process.nextTick(callback, err, "", 0),
		);
	};
}

export const cachedLookup = createCachedLookup();
