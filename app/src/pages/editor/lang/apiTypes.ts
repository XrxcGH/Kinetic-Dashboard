// The shape of an entry in the Code Editor's API dictionary (ftcApi.ts), and the short builders its tables use.
export type ApiTypeKind = 'class' | 'interface' | 'enum' | 'annotation';
export type ApiMemberKind = 'method' | 'field' | 'enumConstant';

export interface ApiMember {
  name: string;
  kind: ApiMemberKind;
  /** Display signature without modifiers: "setPower(double power): void", "telemetry: Telemetry", "BRAKE". */
  signature: string;
  /** Type the member yields, for chaining ("void" for none). */
  returns: string;
  doc: string;
  static?: boolean;
}

export interface ApiType {
  /** Simple name, dotted for nested types: "DcMotor", "DcMotor.RunMode". */
  name: string;
  package: string;
  kind: ApiTypeKind;
  doc: string;
  /** Supertypes whose members are inherited (by dictionary name). */
  extends?: string[];
  members: ApiMember[];
}

// ---- builders (keep the tables below short) ----

/** A method: "static name(params): Returns". */
export function m(sig: string, doc: string): ApiMember {
  let s = sig.trim();
  const isStatic = s.startsWith('static ');
  if (isStatic) s = s.slice(7);
  const name = s.slice(0, s.indexOf('('));
  const close = s.lastIndexOf('):');
  const returns = close >= 0 ? s.slice(close + 2).trim() : 'void';
  return { name, kind: 'method', signature: s, returns, doc, ...(isStatic ? { static: true } : {}) };
}

/** A field: "static name: Type". */
export function f(sig: string, doc: string): ApiMember {
  let s = sig.trim();
  const isStatic = s.startsWith('static ');
  if (isStatic) s = s.slice(7);
  const colon = s.indexOf(':');
  const name = s.slice(0, colon).trim();
  return { name, kind: 'field', signature: s, returns: s.slice(colon + 1).trim(), doc, ...(isStatic ? { static: true } : {}) };
}

/** Enum constants of `owner`, each "NAME: doc". */
export function e(owner: string, consts: [string, string][]): ApiMember[] {
  return consts.map(([name, doc]) => ({ name, kind: 'enumConstant', signature: name, returns: owner, doc, static: true }));
}
