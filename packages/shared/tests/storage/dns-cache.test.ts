import { describe, expect, it, vi } from "vitest";
import type { LookupAddress } from "node:dns";
import { createCachedLookup } from "../../src/storage/dns-cache.ts";

const V4 = { address: "151.115.130.210", family: 4 } as const;
const V6 = { address: "2001:bc8::1", family: 6 } as const;

function setup(answers: (LookupAddress[] | NodeJS.ErrnoException)[]) {
	let time = 0;
	const resolve = vi.fn((_host: string, _opts: { all: true }, cb: (...a: never[]) => void) => {
		const answer = answers.shift()!;
		if (answer instanceof Error) (cb as (e: Error, a: []) => void)(answer, []);
		else (cb as (e: null, a: LookupAddress[]) => void)(null, answer);
	});
	const lookup = createCachedLookup(resolve, () => time);
	const call = (options: Parameters<typeof lookup>[1] = {}) =>
		new Promise<{ err: NodeJS.ErrnoException | null; address: unknown; family?: number }>((res) =>
			lookup("s3.fr-par.scw.cloud", options, (err, address, family) =>
				res({ err, address, family }),
			),
		);
	return { resolve, call, advance: (ms: number) => (time += ms) };
}

const eaiAgain = () => Object.assign(new Error("getaddrinfo EAI_AGAIN"), { code: "EAI_AGAIN" });

describe("createCachedLookup", () => {
	it("asks once per minute", async () => {
		const { resolve, call, advance } = setup([[V4], [V4]]);
		expect(await call()).toEqual({ err: null, address: V4.address, family: 4 });
		advance(59_000);
		await call();
		expect(resolve).toHaveBeenCalledTimes(1);
		advance(2_000);
		await call();
		expect(resolve).toHaveBeenCalledTimes(2);
	});

	it("asks once for connections opened together", async () => {
		const { resolve, call } = setup([[V4]]);
		await Promise.all([call(), call(), call()]);
		expect(resolve).toHaveBeenCalledTimes(1);
	});

	it("keeps the last addresses while the resolver doesn't answer", async () => {
		const { call, advance } = setup([[V4], eaiAgain()]);
		await call();
		advance(10 * 60_000);
		expect(await call()).toEqual({ err: null, address: V4.address, family: 4 });
	});

	it("fails without addresses from before", async () => {
		const { call } = setup([eaiAgain()]);
		expect((await call()).err?.code).toBe("EAI_AGAIN");
	});

	it("doesn't keep a failure", async () => {
		const { call } = setup([eaiAgain(), [V4]]);
		await call();
		expect((await call()).address).toBe(V4.address);
	});

	it("gives up on old addresses after an hour", async () => {
		const { call, advance } = setup([[V4], eaiAgain()]);
		await call();
		advance(61 * 60_000);
		expect((await call()).err?.code).toBe("EAI_AGAIN");
	});

	it("answers by family and with all addresses", async () => {
		const { call } = setup([[V6, V4]]);
		expect(await call({ family: 4 })).toEqual({ err: null, address: V4.address, family: 4 });
		expect((await call({ all: true })).address).toEqual([V6, V4]);
		expect((await call({ all: true, family: 6 })).address).toEqual([V6]);
	});
});
