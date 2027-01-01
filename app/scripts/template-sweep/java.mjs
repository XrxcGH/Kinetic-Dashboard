// Finds constants in a Java constants file by NAME, through its nested classes, for template-sweep.mjs and its settings
// lists. A path is relative to the file's top class: 'Mechanisms.Lift.MAX_IN'.
//   readConstant(source, path)        the initializer's text, as written (throws when there is no such constant)
//   setConstant(source, path, expr)   the source with only that initializer replaced
//   listConstants(source, rootClass)  [{ path, type, value, annotation }] for every field with an initializer
// shortcut: one declarator per statement (`int a = 1, b = 2;` is not split); teach parse() commas if a template needs it.

/** The source with comments and the insides of string and character literals blanked, at the same length. */
function mask(source) {
  return source.replace(
    /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"""[\s\S]*?(?<!\\)"""|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g,
    (m) => {
      const blank = (s) => s.replace(/[^\n]/g, ' ');
      return m[0] === '/' ? blank(m) : m[0] + blank(m.slice(1, -1)) + m[0];
    },
  );
}

function closing(code, open) {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === '{') depth++;
    else if (code[i] === '}' && --depth === 0) return i;
  }
  throw new Error('Unbalanced braces in the Java source.');
}

/** Every field with an initializer, as { path: 'Root.Nested.NAME', type, start, end, annotation }. */
function parse(source) {
  const code = mask(source);
  const fields = [];
  const walk = (from, to, scope) => {
    let begin = from;
    let depth = 0;
    let eq = -1;
    for (let i = from; i < to; i++) {
      const c = code[i];
      if (c === '(' || c === '[') depth++;
      else if (c === ')' || c === ']') depth--;
      else if (c === '=' && depth === 0 && eq < 0 && code[i + 1] !== '=') eq = i;
      else if (c === '{') {
        const end = closing(code, i);
        if (depth === 0 && eq < 0) {
          const type = /(?<![\w.@])(?:class|interface|enum|record)\s+(\w+)/.exec(code.slice(begin, i));
          if (type) walk(i + 1, end, [...scope, type[1]]);
          begin = end + 1;
        }
        i = end; // a method, a nested type, or an array or anonymous class inside an initializer
      } else if (c === ';' && depth === 0) {
        if (eq >= 0) field(begin, eq, i, scope);
        begin = i + 1;
        eq = -1;
      }
    }
  };
  const field = (begin, eq, semi, scope) => {
    let header = code.slice(begin, eq);
    let annotation = '';
    // Annotations come off the header (their parentheses are matched by count), and their source text is kept.
    for (let at = header.search(/@/); at >= 0; at = header.search(/@/)) {
      let end = at + /^@[\w.]+\s*/.exec(header.slice(at))[0].length;
      if (header[end] === '(') {
        let depth = 0;
        do {
          if (header[end] === '(') depth++;
          else if (header[end] === ')') depth--;
          end++;
        } while (depth > 0);
      }
      annotation += (annotation ? '\n' : '') + source.slice(begin + at, begin + end).trim();
      header = header.slice(0, at) + ' '.repeat(end - at) + header.slice(end);
    }
    const m = /^(.*?)\s*\b(\w+)((?:\s*\[\s*\])*)\s*$/s.exec(header);
    if (!m) return;
    const type = m[1].replace(/^(?:\s|\b(?:public|protected|private|static|final|volatile|transient)\b)+/, '').trim() + m[3].trim();
    let start = eq + 1;
    while (/\s/.test(source[start])) start++;
    let end = semi;
    while (/\s/.test(source[end - 1])) end--;
    fields.push({ path: [...scope, m[2]].join('.'), type, start, end, annotation });
  };
  walk(0, code.length, []);
  return fields;
}

function find(source, path) {
  const all = parse(source);
  const root = all[0]?.path.split('.')[0];
  const found = all.find((f) => f.path === `${root}.${path}`);
  if (!found) throw new Error(`There is no constant ${path}.`);
  return found;
}

export function readConstant(source, path) {
  const f = find(source, path);
  return source.slice(f.start, f.end);
}

export function setConstant(source, path, expr) {
  const f = find(source, path);
  return source.slice(0, f.start) + expr + source.slice(f.end);
}

export function listConstants(source, rootClass) {
  return parse(source)
    .filter((f) => f.path.startsWith(`${rootClass}.`))
    .map((f) => ({ path: f.path.slice(rootClass.length + 1), type: f.type, value: source.slice(f.start, f.end), annotation: f.annotation }));
}
