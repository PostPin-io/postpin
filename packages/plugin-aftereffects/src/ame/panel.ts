import { uxp } from "@postpin-io/plugin-uxp/host";
import { receive } from "./channel";
import { encode, type MediaEncoder } from "./encode";

export function startEncoderPanel(app: MediaEncoder) {
	const root = document.getElementById("app")!;
	const title = document.createElement("h3");
	title.textContent = "PostPin · After Effects";
	const message = document.createElement("p");
	message.textContent = "Keep this panel open to receive additional renders from After Effects.";
	root.appendChild(title);
	root.appendChild(message);
	let visible = false;
	let polling = false;
	async function listen() {
		if (polling) return;
		polling = true;
		try {
			while (visible) {
				try {
					await receive(async (request, progress) => {
						message.textContent = `Opening ${request.filename}…`;
						const output = await encode(app, request, (percent) => {
							message.textContent = `${request.filename} · ${Math.round(percent)}%`;
							progress(percent);
						});
						message.textContent = `Rendered to ${output}`;
						return output;
					});
				} catch (err) {
					message.textContent = (err as Error).message || "Couldn't receive the render.";
				}
				await new Promise((resolve) => setTimeout(resolve, 1000));
			}
		} finally {
			polling = false;
		}
	}
	uxp.entrypoints.setup({
		panels: {
			"postpin.panel": {
				show() {
					visible = true;
					void listen();
				},
				hide() {
					visible = false;
				},
			},
		},
	});
}
