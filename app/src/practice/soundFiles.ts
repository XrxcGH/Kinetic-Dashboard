// "Use my own sound" for a practice match cue (practice-real plan, decision 2): the team picks a sound file, Kinetic
// copies it into the app's data folder (`<userData>/practice-sounds/<slot>-<stamp>.<ext>`), and the app setting
// `practice.sounds` remembers the copy for this laptop.  Through the desktop app's existing file bridge (dialog.openFile,
// fs.readBinary, fs.writeBinary, fs.trash, and app.info for the folder); no new IPC.
//
//   Checks     Known sound types only (soundCues.ts SOUND_FILE_EXTENSIONS), at most 5 MB, and the file must decode as
//              audio before it is copied.
//   Replace    A new copy gets a new name; the old copy goes to the trash (never a permanent delete).
//   Browser    A plain browser has no app data folder: own sounds are not offered there (`customSoundsSupported`), and
//              Kinetic's sounds play as usual.
import { isElectron, ipcErrorText, native } from '../lib/ipc';
import { baseName, joinPath } from '../lib/paths';
import { SOUND_FILE_EXTENSIONS, SOUND_FILE_MAX_BYTES, soundCopyName, type SoundSlot } from './soundCues';
import { decodeSound, getSoundSettings, prepareSounds, setCustomSoundReader, setSoundSettings } from './tones';

/** Own sound files work here (the desktop app). */
export const customSoundsSupported = isElectron;

if (isElectron) setCustomSoundReader((file) => native.fs.readBinary(file));

/** The folder the copies live in. */
async function soundsDir(): Promise<string> {
  const info = await native.app.info();
  return joinPath(info.userDataDir, 'practice-sounds');
}

async function trashQuietly(file: string | undefined): Promise<void> {
  if (!file) return;
  try {
    if (await native.fs.exists(file)) await native.fs.trash(file);
  } catch {
    /* An old copy left behind is harmless: the setting no longer points to it. */
  }
}

export type PickResult = { ok: true; name: string } | { ok: false; error: string } | null;

/**
 * Lets the team pick a sound for `slot` (call it from the click: it also gets audio ready to check the file).  Returns
 * null when cancelled, the file's name when saved, or an error to show.
 */
export async function pickCustomSound(slot: SoundSlot): Promise<PickResult> {
  if (!isElectron) return { ok: false, error: 'Your own sound files work in the desktop app.' };
  prepareSounds(true);
  try {
    const picked = await native.dialog.openFile('Choose a sound', [{ name: 'Sound files', extensions: [...SOUND_FILE_EXTENSIONS] }]);
    if (!picked) return null;
    const name = baseName(picked);
    const copyName = soundCopyName(slot, name, Date.now());
    if (!copyName) return { ok: false, error: `${name} is not a sound file Kinetic can play. Use MP3, WAV, OGG, M4A, AAC, FLAC, or WebM.` };
    const st = await native.fs.stat(picked);
    if (!st || st.dir) return { ok: false, error: `${name} could not be read.` };
    if (st.size > SOUND_FILE_MAX_BYTES) return { ok: false, error: `${name} is larger than 5 MB. Use a short clip of a few seconds.` };
    const bytes = await native.fs.readBinary(picked);
    if (!(await decodeSound(bytes))) return { ok: false, error: `${name} could not be played as a sound.` };
    const file = joinPath(await soundsDir(), copyName);
    await native.fs.writeBinary(file, bytes);
    const before = getSoundSettings().custom[slot]?.file;
    await setSoundSettings({ custom: { ...getSoundSettings().custom, [slot]: { file, name } } });
    if (before && before !== file) await trashQuietly(before);
    return { ok: true, name };
  } catch (e) {
    return { ok: false, error: `The sound could not be saved (${ipcErrorText(e)}).` };
  }
}

/** Goes back to Kinetic's sound for `slot`; the copy goes to the trash. */
export async function removeCustomSound(slot: SoundSlot): Promise<void> {
  const custom = { ...getSoundSettings().custom };
  const before = custom[slot]?.file;
  delete custom[slot];
  await setSoundSettings({ custom });
  if (isElectron) await trashQuietly(before);
}
