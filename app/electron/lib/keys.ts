// Named API keys for the main process (FRC plan prerequisite P14; FRC-SPEC §3.13 and FR14, SCOUTING-SPEC F11):
// The Blue Alliance, FRC Events, Nexus, and FTC Events keys (with a username where the source uses Basic auth), kept
// with Electron's safeStorage in <userData>/keys.json.  A key never reaches the renderer: there is no IPC getter, ever
// (the IPC contract in shared/ipc.ts returns only a KeyStatus), the renderer bundle never imports this module, and
// nothing here touches localStorage.  `read` is for the main process's own clients (net/polite.ts credentials).
//
// When safeStorage cannot encrypt on this computer (some Linux desktops), a key is kept for this session only and never
// written; its status says so (encrypted: false), and Settings shows that sentence.
//
// Node-only (no electron import), so `node --test` can load it: the main process passes Electron's safeStorage, whose
// methods match KeyCrypto.
import fsp from 'node:fs/promises';
import type { StatsEventsKeyStatus } from '../../shared/ipc.ts';
import { writeAtomic } from './atomicWrite.ts';

/** The keys Kinetic stores.  A step that adds a source adds its name here. */
export const KEY_NAMES = ['ftcEvents', 'tba', 'frcEvents', 'nexus'] as const;
export type KeyName = (typeof KEY_NAMES)[number];

/** What the renderer may learn about a key: whether one is stored, its username, and how (never the key). */
export type KeyStatus = StatsEventsKeyStatus;

/** Electron's safeStorage (the parts used here). */
export interface KeyCrypto {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

/** A stored key as the main process's clients read it. */
export interface StoredKey {
  user?: string;
  secret: string;
}

export const KEYS_FORMAT = 'kinetic.keys/1';
/** Longest key or username accepted (the sources' keys are far shorter). */
export const MAX_KEY_LENGTH = 512;

interface KeysFile {
  format: string;
  /** name -> base64 of safeStorage.encryptString(JSON.stringify({user, secret})) */
  keys: Record<string, string>;
}

const isKeyName = (name: unknown): name is KeyName => typeof name === 'string' && (KEY_NAMES as readonly string[]).includes(name);

export class KeyStore {
  readonly #file: string;
  readonly #crypto: KeyCrypto;
  /** Session-only keys (encryption unavailable), never written. */
  readonly #session = new Map<KeyName, StoredKey>();
  /** Writes run one after another. */
  #queue: Promise<unknown> = Promise.resolve();

  constructor(opts: { file: string; crypto: KeyCrypto }) {
    this.#file = opts.file;
    this.#crypto = opts.crypto;
  }

  #encrypted(): boolean {
    try {
      return this.#crypto.isEncryptionAvailable();
    } catch {
      return false;
    }
  }

  async #load(): Promise<KeysFile> {
    let text: string;
    try {
      text = await fsp.readFile(this.#file, 'utf8');
    } catch {
      return { format: KEYS_FORMAT, keys: {} };
    }
    try {
      const v = JSON.parse(text) as Partial<KeysFile>;
      if (v && v.format === KEYS_FORMAT && v.keys && typeof v.keys === 'object' && !Array.isArray(v.keys)) {
        const keys: Record<string, string> = {};
        for (const [k, b] of Object.entries(v.keys)) if (isKeyName(k) && typeof b === 'string') keys[k] = b;
        return { format: KEYS_FORMAT, keys };
      }
    } catch {
      /* a damaged file reads as no keys; the next set rewrites it */
    }
    return { format: KEYS_FORMAT, keys: {} };
  }

  #decrypt(blob: string): StoredKey | null {
    try {
      const v = JSON.parse(this.#crypto.decryptString(Buffer.from(blob, 'base64'))) as Partial<StoredKey>;
      if (typeof v.secret !== 'string' || !v.secret) return null;
      return typeof v.user === 'string' && v.user ? { user: v.user, secret: v.secret } : { secret: v.secret };
    } catch {
      return null; // encrypted on another computer or by another user account: as if none were stored
    }
  }

  #write<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.#queue.then(fn, fn);
    this.#queue = p.catch(() => undefined);
    return p;
  }

  /** The key for the main process's own clients, or null.  Never send it to the renderer. */
  async read(name: KeyName): Promise<StoredKey | null> {
    if (!isKeyName(name)) throw new Error(`Unknown key name "${String(name)}".`);
    const s = this.#session.get(name);
    if (s) return { ...s };
    if (!this.#encrypted()) return null;
    const blob = (await this.#load()).keys[name];
    return blob ? this.#decrypt(blob) : null;
  }

  /** Whether a key is stored and its username; never the key itself. */
  async status(name: KeyName): Promise<KeyStatus> {
    const k = await this.read(name);
    const encrypted = !this.#session.has(name) && this.#encrypted();
    return k ? { stored: true, ...(k.user ? { user: k.user } : {}), encrypted } : { stored: false, encrypted };
  }

  /** Stores the user's own key (and username), encrypted, or for this session only when encryption is unavailable. */
  set(name: KeyName, secret: string, user?: string): Promise<KeyStatus> {
    if (!isKeyName(name)) return Promise.reject(new Error(`Unknown key name "${String(name)}".`));
    const key = typeof secret === 'string' ? secret.trim() : '';
    const who = typeof user === 'string' ? user.trim() : '';
    if (!key) return Promise.reject(new Error('Type the key first.'));
    if (key.length > MAX_KEY_LENGTH || who.length > MAX_KEY_LENGTH) return Promise.reject(new Error('That key is too long to be a real key.'));
    if (/[\r\n]/.test(key) || /[\r\n]/.test(who)) return Promise.reject(new Error('A key is one line of text.'));
    const entry: StoredKey = who ? { user: who, secret: key } : { secret: key };
    return this.#write(async () => {
      if (!this.#encrypted()) {
        this.#session.set(name, entry);
        return this.status(name);
      }
      this.#session.delete(name);
      const data = await this.#load();
      data.keys[name] = this.#crypto.encryptString(JSON.stringify(entry)).toString('base64');
      await writeAtomic(this.#file, `${JSON.stringify(data, null, 2)}\n`);
      return this.status(name);
    });
  }

  /** Deletes the stored key and username (and a session-only one). */
  remove(name: KeyName): Promise<KeyStatus> {
    if (!isKeyName(name)) return Promise.reject(new Error(`Unknown key name "${String(name)}".`));
    return this.#write(async () => {
      this.#session.delete(name);
      const data = await this.#load();
      if (name in data.keys) {
        delete data.keys[name];
        await writeAtomic(this.#file, `${JSON.stringify(data, null, 2)}\n`);
      }
      return this.status(name);
    });
  }
}
