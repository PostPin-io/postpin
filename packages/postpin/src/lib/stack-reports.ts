import { version } from "$app/env";
import { clientReporter } from "@postpin-io/shared/logic/stack-report";

const key = "postpin:disable-stack-reports";
let disabled = false;
let send: ReturnType<typeof clientReporter> | undefined;

export function reportsOn() {
	try {
		return !disabled && localStorage.getItem(key) === null;
	} catch {
		return false;
	}
}

export function setReportsOn(enabled: boolean) {
	disabled = !enabled;
	try {
		if (enabled) localStorage.removeItem(key);
		else localStorage.setItem(key, "1");
		return true;
	} catch {
		return false;
	}
}

export function reportWebError(error: unknown) {
	if (!reportsOn()) return;
	send ??= clientReporter("web", version, location.origin, globalThis.fetch);
	send(error);
}
