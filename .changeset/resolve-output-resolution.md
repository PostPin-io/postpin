---
"@postpin-io/plugin-core": patch
"@postpin-io/plugin-electron": patch
"@postpin-io/desktop": patch
"@postpin-io/resolve-plugin": patch
"@postpin-io/premiere-plugin": patch
"@postpin-io/aftereffects-plugin": patch
---

In DaVinci Resolve, Render & Upload rendered a timeline at its timeline resolution even when Output Scaling gives it a separate output resolution, so a scope picture laid out in a 16:9 container arrived without the container. It now renders at the output resolution, like the Deliver page. When Output Scaling stretches the timeline into an output resolution of another shape, the Range section warns that the picture renders distorted and names the setting to check.

Closing the plugin in Resolve while it was rendering could leave it hanging as not responding until it was force quit. It now closes right away.

The PostPin logo at the top of the plugin is gone. Open in Browser stays on the globe button and in the account menu.
