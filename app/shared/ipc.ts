/**
 * IPC contract between the renderer (React UI) and the Electron main process.
 * The preload script exposes a generic bridge: window.kineticNative = { invoke(channel, ...args), on(channel, cb) }.
 * src/lib/ipc.ts wraps it in the typed `native` object.  electron/ipc/*.ts implement every channel.
 * Keep method names == channel names (e.g. native.git.branches(dir) -> channel "git.branches").
 *
 * This file only gathers the parts in ./ipc/: the channels and events are in api.ts, their types beside it.
 */

export type { FrameMode, WindowKeyAction } from './titlebar';
export type { DsSide } from './windowFit';

export * from './ipc/api.ts';
export * from './ipc/pageStorage.ts';
export * from './ipc/project.ts';
export * from './ipc/usb.ts';
export * from './ipc/source.ts';
export * from './ipc/window.ts';
export * from './ipc/update.ts';
export * from './ipc/userFiles.ts';
export * from './ipc/stats.ts';
export * from './ipc/tuningServers.ts';
export * from './ipc/cad.ts';
export * from './ipc/template.ts';
export * from './ipc/recorderVideo.ts';
export * from './ipc/simulator.ts';
