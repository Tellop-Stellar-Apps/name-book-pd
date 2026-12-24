import path from 'node:path';

const SECRET_ASSIGNMENT =
  /(?:^|[^A-Za-z0-9_])([A-Za-z0-9_]{0,63}(?:SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL|_KEY|KEY_|APIKEY|AUTH)[0-9_]{0,16})\s*([:=])\s*/giu;
const WRITTEN_VALUE = /^[^\s"'`,;]{12,}/u;
const SOURCE_CODE_EXTENSIONS =
  /[^/]\.(?:js|jsx|mjs|cjs|ts|tsx|mts|cts|vue|svelte|astro|py|rb|go|rs|java|kt|kts|scala|swift|php|cs|dart|c|cc|cpp|cxx|h|hpp|m|mm|lua|groovy)$/iu;
const CALL_SHAPE =
  /^(?:await\s+|new\s+)?[A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*)*(?:\((?:[^()]|\([^()]*\))*\)(?:$|[\s.?;,)\]}!]|\(|\[)|\(\s*$)/u;
const BARE_NAME = /^[A-Za-z_$][\w$]*$/u;
const CODE_FREE_VALUE = /^[A-Za-z0-9_+/=-]+$/u;
const WORDS_JOINED = /^[a-z]+(?:[_-][a-z]+)+$/u;
const SIGN_IN_WORD =
  /secret|pass|pwd|token|cred|auth|sign|jwt|private|api|access|session|master|crypt|cipher|hmac|salt|parola|sifre|gizli/iu;
const PLACEHOLDER_VALUE =
  /^(?:process\.env|import\.meta|\$\{|\$\(|<|your[-_]?|xxx+|placeholder|changeme|example|replace[-_]?me|todo|null|undefined|true|false)/i;
const SIGN_IN_HEADER = /\bAuthorization\s*:\s*(?:Basic|Bearer|token)\s+\S{8,}/i;
const STELLAR_SEED_SHAPE = /\bS[A-D][A-Z2-7]{54}\b/;

function isLookupKeyName(name, value) {
  if (!WORDS_JOINED.test(value) || SIGN_IN_WORD.test(value) || /key/iu.test(value)) return false;
  if (!value.split(/[_-]/u).every((word) => /[aeiouy]/u.test(word))) return false;
  return !SIGN_IN_WORD.test(name);
}

function declaredAsCode(line, nameStart) {
  return /(?:^|[^A-Za-z0-9_$])(?:const|let|var)\s+$/u.test(line.slice(0, nameStart));
}

function quoted(text, quote) {
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === '\\') {
      index += 1;
      continue;
    }
    if (text[index] === quote) return text.slice(0, index);
  }
  return text;
}

function writtenSecretValues(line, file) {
  const values = [];
  const code = SOURCE_CODE_EXTENSIONS.test(path.posix.basename(file));
  for (const match of line.matchAll(SECRET_ASSIGNMENT)) {
    const name = match[1];
    const nameStart = match.index + match[0].indexOf(name);
    let rest = line.slice(match.index + match[0].length);
    if (match[2] === '=' && /^[=>]/u.test(rest)) continue;
    if (match[2] === ':' && rest.startsWith(':')) continue;
    if (match[2] === ':' && rest.startsWith('=')) rest = rest.slice(1).trimStart();
    const opening = rest[0];
    if (opening === '"' || opening === "'" || opening === '`') {
      const held = quoted(rest.slice(1), opening);
      if (opening === '`' && held.includes('${')) continue;
      if ((code || declaredAsCode(line, nameStart)) && isLookupKeyName(name, held)) continue;
      const value = WRITTEN_VALUE.exec(held)?.[0];
      if (value !== undefined) values.push(value);
      continue;
    }
    if (CALL_SHAPE.test(rest) || (!code && declaredAsCode(line, nameStart))) continue;
    const value = WRITTEN_VALUE.exec(rest)?.[0];
    if (value === undefined) continue;
    if (code && (BARE_NAME.test(value) || !CODE_FREE_VALUE.test(value))) continue;
    values.push(value);
  }
  return values;
}

export function signInLines(text, file = 'note.md') {
  const found = [];
  for (const [index, line] of text.split('\n').entries()) {
    const valued = writtenSecretValues(line, file).some((value) => !PLACEHOLDER_VALUE.test(value));
    if (valued || SIGN_IN_HEADER.test(line) || STELLAR_SEED_SHAPE.test(line)) found.push(`line ${index + 1}`);
  }
  return found;
}

const value = 'q'.repeat(20);
const token = ['to', 'ken'].join('');
const auth = ['au', 'th'].join('');
const authorization = ['Author', 'ization'].join('');
const feeKey = ['FEE', 'KEY'].join('_');
const lookupName = ['monthly', 'fee', 'kurus'].join('_');

export const SAVE_CHECK_CASES = Object.freeze([
  { file: 'note.md', text: `const ${token}: '${value}';`, refused: true },
  { file: 'note.md', text: `${auth} = ${value}`, refused: true },
  { file: 'note.md', text: `${authorization}: Bearer ${value}`, refused: true },
  { file: 'note.md', text: `S${'A'.repeat(55)}`, refused: true },
  { file: 'note.md', text: `${token}Address: '${value}'`, refused: false },
  { file: 'note.md', text: `${token}: '<value>'`, refused: false },
  { file: 'note.md', text: `    let ${token} = "${value}";`, refused: true },
  { file: 'note.md', text: `use soroban_sdk::{${token}::${'Token'}Client, Env};`, refused: false },
  { file: 'note.md', text: `    let ${token} = ${token}::Client::new(&e, &money_contract);`, refused: false },
  { file: 'note.md', text: `${token}: ${value}`, refused: true },
  { file: 'src/lib.rs', text: `${token}: ${value}`, refused: false },
  { file: 'note.md', text: `G${'A'.repeat(55)} C${'A'.repeat(55)} S${'E'.repeat(55)}`, refused: false },
  { file: 'note.md', text: `const ${feeKey} = '${lookupName}';`, refused: false },
  { file: 'app/fees.js', text: `export const ${feeKey} = '${lookupName}';`, refused: false },
  { file: 'note.md', text: `${feeKey}: '${lookupName}'`, refused: true },
  { file: 'app/fees.js', text: `const ${['API', 'KEY'].join('_')} = '${lookupName}';`, refused: true },
  { file: 'app/fees.js', text: `const ${feeKey} = '${['monthly', 'key', 'kurus'].join('_')}';`, refused: true },
  { file: 'app/fees.js', text: `const ${feeKey} = '${['monthly', 'api', 'fee'].join('_')}';`, refused: true },
  { file: 'app/fees.js', text: `const ${feeKey} = '${['bcdf', 'ghjk', 'lmnp'].join('_')}';`, refused: true },
  { file: 'app/fees.js', text: `const ${feeKey} = '${['monthly', 'fee', 'kurus'].join('-')}';`, refused: false },
  { file: 'note.md', text: `${token}: '${['your', 'value', 'goes', 'here'].join('-')}'`, refused: false },
  { file: 'note.md', text: `${token} => ${value}`, refused: false },
  { file: 'note.md', text: `${token} == ${value}`, refused: false },
  { file: 'note.md', text: `${token} := ${value}`, refused: true },
  { file: 'note.md', text: `${token} = readValue(${value})`, refused: false },
  { file: 'note.md', text: `${token} = \`\${prefix}${value}\``, refused: false },
  { file: 'note.md', text: `${token} = \`${value}\${suffix}\``, refused: false },
  { file: 'note.md', text: `${token} = ${['a', 'b+c', 'd', 'e', 'f', 'g'].join('.')}`, refused: true },
  { file: 'app/fees.js', text: `${token} = ${['a', 'b+c', 'd', 'e', 'f', 'g'].join('.')}`, refused: false },
  { file: 'app/fees.js', text: `${token} = ${value}`, refused: false },
  { file: 'app/fees.js', text: `${token} = ${'Q'.repeat(19)}+`, refused: true },
].map((entry) => Object.freeze(entry)));
