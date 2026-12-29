/**
 * The entry a record has itself.  Names from files are any text: `record['constructor']` and `record['__proto__']` give
 * what every JavaScript object has, not a missing entry, so every lookup by such a name goes through this.
 */
export const own = <T>(record: Readonly<Record<string, T>> | null | undefined, name: string): T | undefined => (record && Object.hasOwn(record, name) ? record[name] : undefined);

/** An empty record whose keys are names from files: also "__proto__" is an ordinary key. */
export const nameMap = <T>(): Record<string, T> => Object.create(null) as Record<string, T>;