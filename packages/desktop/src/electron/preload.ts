import { contextBridge, webUtils } from "electron";
import "@postpin-io/plugin-electron/preload";
import "../ipc/preload/PostPinDesktop";

// The page only sees File objects of dropped files; their paths come from here
contextBridge.exposeInMainWorld("postpinFiles", {
	pathOf: (file: File) => webUtils.getPathForFile(file),
});
