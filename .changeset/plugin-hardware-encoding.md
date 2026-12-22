---
"@postpin-io/plugin-core": minor
"@postpin-io/plugin-electron": minor
"@postpin-io/plugin-uxp": minor
"@postpin-io/desktop": minor
"@postpin-io/resolve-plugin": minor
"@postpin-io/premiere-plugin": minor
"@postpin-io/aftereffects-plugin": minor
"@postpin-io/shared": patch
"@postpin-io/worker": patch
---

The plugins and PostPin Desktop now test for hardware acceleration when encoding H.264 review versions locally. If hardware encoding fails, they retry on the CPU. Info shows the preferred encoder and how the last upload in this session was encoded, including when the server took over.
