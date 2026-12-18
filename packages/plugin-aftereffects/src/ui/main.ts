import { startUi } from "@postpin-io/plugin-uxp/ui/main.ts";
import { version } from "../../package.json";

void startUi({ product: "PostPin for After Effects", version });
