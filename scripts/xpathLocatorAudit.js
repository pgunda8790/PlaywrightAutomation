'use strict';
/**
 * Static audit of XPath-based .locator(...) calls under pages/, utils/, tests/.
 * Produces a suggested Playwright-native locator for each one (best-effort,
 * confidence-scored) without touching any source file. Review the report,
 * then decide which suggestions to apply.
 *
 * Usage: node scripts/xpathLocatorAudit.js
 * Output: docs/xpath-locator-audit-report.md, docs/xpath-locator-audit-report.json
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const TARGET_DIRS = ['pages', 'utils', 'tests'];
const OUT_MD = path.join(ROOT, 'docs', 'xpath-locator-audit-report.md');
const OUT_JSON = path.join(ROOT, 'docs', 'xpath-locator-audit-report.json');

const CONF_RANK = { High: 3, Medium: 2, Low: 1 };
const weaker = (a, b) => (CONF_RANK[a] <= CONF_RANK[b] ? a : b);

// ---------------------------------------------------------------------------
// File walking
// ---------------------------------------------------------------------------
function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.isFile() && full.endsWith('.ts')) out.push(full);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Extract every `<base>.locator(<string literal>)` call from a source file,
// handling multi-line template literals (the string is scanned char-by-char
// for the matching quote, not with a single-line regex).
// ---------------------------------------------------------------------------
function extractLocatorCalls(source) {
  const calls = [];
  const callRe = /([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\.locator\(/g;
  let m;
  while ((m = callRe.exec(source))) {
    const base = m[1];
    let i = callRe.lastIndex;
    while (i < source.length && /\s/.test(source[i])) i++;
    const quote = source[i];
    if (quote !== "'" && quote !== '"' && quote !== '`') continue;
    let j = i + 1;
    let raw = '';
    while (j < source.length && source[j] !== quote) {
      if (source[j] === '\\') {
        raw += source[j] + (source[j + 1] || '');
        j += 2;
        continue;
      }
      raw += source[j];
      j++;
    }
    const lineNum = source.slice(0, m.index).split('\n').length;
    const lineStart = source.lastIndexOf('\n', m.index) + 1;
    const prefix = source.slice(lineStart, m.index);
    const propMatch = prefix.match(/(?:this\.(\w+)|(?:const|let|var)\s+(\w+)|(\w+))\s*=\s*$/);
    const property = propMatch ? propMatch[1] || propMatch[2] || propMatch[3] : null;
    calls.push({ base, property, raw, line: lineNum });
  }
  return calls;
}

function isXPath(raw) {
  return /^\(?\.?\/\//.test(raw.trim());
}

// ---------------------------------------------------------------------------
// Dynamic value handling: `${...}` interpolations are pulled out into a
// vars[] list and referenced back as %%Vn%% tokens so the xpath text stays
// regex-friendly; JS-literal builders below re-inline the real expression.
// ---------------------------------------------------------------------------
function extractInterpolations(str) {
  const vars = [];
  const replaced = str.replace(/\$\{([^}]+)\}/g, (_, expr) => {
    const token = `%%V${vars.length}%%`;
    vars.push(expr.trim());
    return token;
  });
  return { replaced, vars };
}

function valueToJsLiteral(value, vars) {
  if (!/%%V\d+%%/.test(value)) return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  const body = value.replace(/%%V(\d+)%%/g, (_, n) => '${' + vars[Number(n)] + '}');
  return '`' + body.replace(/`/g, '\\`') + '`';
}

function attrSelectorToJs(tagPart, attr, op, value, vars) {
  const full = `${tagPart || ''}[${attr}${op}"${value}"]`;
  if (!/%%V\d+%%/.test(full)) return `'${full.replace(/'/g, "\\'")}'`;
  const body = full.replace(/%%V(\d+)%%/g, (_, n) => '${' + vars[Number(n)] + '}');
  return '`' + body.replace(/`/g, '\\`') + '`';
}

// Raw xpath fallback fragments can contain the original xpath's own quote
// characters (') plus leftover %%Vn%% placeholders — always wrap them in a
// backtick template so neither collides with the JS string delimiter.
function xpathFragmentToJs(fragment, vars) {
  const body = fragment.replace(/%%V(\d+)%%/g, (_, n) => '${' + vars[Number(n)] + '}').replace(/`/g, '\\`');
  return '`xpath=' + body + '`';
}

function escapeRegexLiteral(value) {
  return value.replace(/%%V\d+%%/g, 'X').replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}

const TAG_ROLE = { button: 'button', a: 'link', h1: 'heading', h2: 'heading', h3: 'heading', h4: 'heading', summary: 'button' };

// ---------------------------------------------------------------------------
// Leaf rules: match a single xpath *step* (no `//`, no named axis) and
// produce { expr, cssable, css, confidence, notes }.
//   expr    -> full JS expression string, e.g. base.getByText('X')
//   cssable -> true if `css` is a plain CSS selector string usable for
//              further combinator chaining by the axis-splitting logic
// ---------------------------------------------------------------------------
function attrRegex(attr) {
  const a = attr.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
  return new RegExp(
    `^(?:([\\w-]+)|\\*)\\[(?:contains\\(@${a}\\s*,\\s*(['"])([^'"]*)\\2\\)|@${a}\\s*=\\s*(['"])([^'"]*)\\4)\\]$`
  );
}

const GETBY_ATTR_RULES = [
  { attr: 'placeholder', fn: 'getByPlaceholder' },
  { attr: 'aria-label', fn: 'getByLabel' },
  { attr: 'title', fn: 'getByTitle' },
  { attr: 'alt', fn: 'getByAltText' },
];

const TEXT_EXACT_RE = /^(?:([\w-]+)|\*)\[(?:normalize-space\(\)|normalize-space\(text\(\)\)|text\(\))\s*=\s*(['"])([^'"]*)\2\]$/;
const TEXT_CONTAINS_RE = /^(?:([\w-]+)|\*)\[contains\((?:normalize-space\(\)|normalize-space\(text\(\)\)|text\(\)|\.)\s*,\s*(['"])([^'"]*)\2\)\]$/;
const STARTS_WITH_RE = /^(?:([\w-]+)|\*)\[starts-with\(normalize-space\(\)\s*,\s*(['"])([^'"]*)\2\)\]$/;
const ROLE_ONLY_RE = /^(?:([\w-]+)|\*)\[@role\s*=\s*(['"])([^'"]*)\2\]$/;
const GENERIC_ATTR_RE = /^(?:([\w-]+)|\*)\[(?:contains\(@([\w-]+)\s*,\s*(['"])([^'"]*)\3\)|@([\w-]+)\s*=\s*(['"])([^'"]*)\6)\]$/;

function matchLeaf(step, base, vars) {
  const s = step.trim();

  for (const { attr, fn } of GETBY_ATTR_RULES) {
    const re = attrRegex(attr);
    const m = s.match(re);
    if (m) {
      const value = m[3] !== undefined ? m[3] : m[5];
      const isContains = m[3] !== undefined;
      const opts = isContains ? '' : ', { exact: true }';
      return {
        expr: `${base}.${fn}(${valueToJsLiteral(value, vars)}${opts})`,
        cssable: false,
        confidence: 'High',
        notes: [],
      };
    }
  }

  let m = s.match(TEXT_EXACT_RE);
  if (m) {
    const tag = m[1];
    const value = m[3];
    const role = TAG_ROLE[(tag || '').toLowerCase()];
    return role
      ? { expr: `${base}.getByRole('${role}', { name: ${valueToJsLiteral(value, vars)}, exact: true })`, cssable: false, confidence: 'High', notes: [] }
      : { expr: `${base}.getByText(${valueToJsLiteral(value, vars)}, { exact: true })`, cssable: false, confidence: 'High', notes: [] };
  }

  m = s.match(TEXT_CONTAINS_RE);
  if (m) {
    const tag = m[1];
    const value = m[3];
    const role = TAG_ROLE[(tag || '').toLowerCase()];
    return role
      ? { expr: `${base}.getByRole('${role}', { name: ${valueToJsLiteral(value, vars)} })`, cssable: false, confidence: 'Medium', notes: ['substring match, verify no other element also matches'] }
      : { expr: `${base}.getByText(${valueToJsLiteral(value, vars)})`, cssable: false, confidence: 'Medium', notes: ['substring match, verify no other element also matches'] };
  }

  m = s.match(STARTS_WITH_RE);
  if (m) {
    const value = m[3];
    return {
      expr: `${base}.getByText(new RegExp('^' + ${JSON.stringify(escapeRegexLiteral(value))}))`,
      cssable: false,
      confidence: 'Medium',
      notes: ['starts-with() converted to a ^-anchored regex; re-check against the real accessible name/text'],
    };
  }

  m = s.match(ROLE_ONLY_RE);
  if (m) {
    return { expr: `${base}.getByRole('${m[3]}')`, cssable: false, confidence: 'High', notes: ['no accessible name in original xpath, add { name: ... } if this role appears more than once'] };
  }

  m = s.match(GENERIC_ATTR_RE);
  if (m) {
    const tag = m[1] || '';
    const attr = m[2] || m[5];
    const value = m[4] !== undefined ? m[4] : m[7];
    const isContains = m[4] !== undefined;
    const op = isContains ? '*=' : '=';
    const selector = attrSelectorToJs(tag, attr, op, value, vars);
    return {
      expr: `${base}.locator(${selector})`,
      cssable: true,
      css: `${tag}[${attr}${op}"${value}"]`,
      confidence: 'Medium',
      notes: [`attribute selector on @${attr}; a getByRole(...) with an accessible name would be more resilient if this element exposes one`],
    };
  }

  return {
    expr: `${base}.locator(${xpathFragmentToJs('//' + s, vars)})`,
    cssable: false,
    confidence: 'Low',
    notes: ['no heuristic rule matched this predicate — manual review needed'],
  };
}

// id gets its own quick-path (kept separate from GENERIC_ATTR_RE's messy branch above)
function matchLeafFixed(step, base, vars) {
  const s = step.trim();
  const idRe = attrRegex('id');
  const idM = s.match(idRe);
  if (idM && idM[5] !== undefined) {
    const tag = idM[1] || '';
    return { expr: `${base}.locator('${tag}#${idM[5]}')`, cssable: true, css: `${tag}#${idM[5]}`, confidence: 'High', notes: [] };
  }
  return matchLeaf(step, base, vars);
}

// ---------------------------------------------------------------------------
// Row-pattern special case: //tr[@role='row'][.//td[...]][.//td[...]]...(trailing)
// Very common in this codebase for "find the row containing these cell values".
// ---------------------------------------------------------------------------
const ROW_RE = /^tr\[@role\s*=\s*(['"])row\1\]((?:\[\.\/\/td\[[^\]]*\]\])+)(.*)$/;
const CELL_RE = /\[\.\/\/td\[([^\]]*)\]\]/g;

function tryRowPattern(core, base, vars) {
  const m = core.match(ROW_RE);
  if (!m) return null;
  const cellsBlock = m[2];
  const remainder = m[3];
  const filters = [];
  let cm;
  CELL_RE.lastIndex = 0;
  while ((cm = CELL_RE.exec(cellsBlock))) {
    const pred = cm[1];
    const textM = pred.match(/(?:normalize-space\(\)|normalize-space\(text\(\)\)|text\(\))\s*=\s*(['"])([^'"]*)\1/);
    if (textM) filters.push(textM[2]);
  }
  let expr = `${base}.getByRole('row')`;
  for (const f of filters) expr += `.filter({ hasText: ${valueToJsLiteral(f, vars)} })`;

  let confidence = 'Medium';
  const notes = ['tr[@role=row] + cell predicates converted to chained .filter({ hasText }) calls; verify row uniqueness'];

  const linkM = remainder.match(/^\/\/a\[starts-with\(normalize-space\(\)\s*,\s*(['"])([^'"]*)\1\)\]$/);
  const spanM = remainder.match(/^\/th\/\/span\[starts-with\(normalize-space\(\)\s*,\s*(['"])([^'"]*)\1\)\]$/);
  if (linkM) {
    expr += `.getByRole('link', { name: new RegExp('^' + ${JSON.stringify(escapeRegexLiteral(linkM[2]))}) })`;
  } else if (spanM) {
    expr += `.getByText(new RegExp('^' + ${JSON.stringify(escapeRegexLiteral(spanM[2]))}))`;
    notes.push('originally scoped under <th>; getByText here searches the whole row — re-scope with .locator("th") first if that matters');
  } else if (remainder) {
    expr += `.locator(${xpathFragmentToJs(remainder, vars)})`;
    confidence = 'Low';
    notes.push('trailing xpath fragment after the row match was not recognized, kept as-is');
  }
  return { expr, cssable: false, confidence, notes };
}

// ---------------------------------------------------------------------------
// Recursively convert a full (already index-stripped) xpath core: splits on
// the first `//` (plain descendant) or named axis, converts the anchor with
// matchLeafFixed / tryRowPattern, then combines with the remainder.
// ---------------------------------------------------------------------------
const AXES = ['ancestor', 'following-sibling', 'preceding-sibling', 'parent', 'child'];

function findSplit(s) {
  let best = null;
  const descIdx = s.indexOf('//', 1);
  if (descIdx > -1) best = { idx: descIdx, len: 2, axis: null };
  for (const axis of AXES) {
    const token = `/${axis}::`;
    const idx = s.indexOf(token);
    if (idx > -1 && (!best || idx < best.idx)) best = { idx, len: token.length, axis };
  }
  return best;
}

function convertCore(core, base, vars) {
  const rowResult = tryRowPattern(core, base, vars);
  if (rowResult) return rowResult;

  const split = findSplit(core);
  if (!split) return matchLeafFixed(core, base, vars);

  const step1 = core.slice(0, split.idx);
  const rest = core.slice(split.idx + split.len);
  const anchor = tryRowPattern(step1, base, vars) || matchLeafFixed(step1, base, vars);

  if (split.axis === null) {
    // plain `//` descendant — chain the two locators directly when the
    // remainder is itself a simple recognizable step.
    const restSplit = findSplit(rest);
    if (!restSplit) {
      const tail = matchLeafFixed(rest, anchor.expr, vars);
      return { expr: tail.expr, cssable: false, confidence: weaker(anchor.confidence, tail.confidence), notes: [...anchor.notes, ...tail.notes] };
    }
    const tail = convertCore(rest, anchor.expr, vars);
    return { expr: tail.expr, cssable: false, confidence: weaker(anchor.confidence, tail.confidence), notes: [...anchor.notes, ...tail.notes] };
  }

  const notes = [...anchor.notes, `'${split.axis}' axis has no direct Playwright/CSS equivalent — kept as a relative xpath fragment chained off the converted anchor`];
  const expr = `${anchor.expr}.locator(${xpathFragmentToJs(`${split.axis}::${rest}`, vars)})`;
  return { expr, cssable: false, confidence: weaker(anchor.confidence, 'Medium'), notes };
}

function stripIndexWrapper(xpath) {
  const m = xpath.match(/^\(([\s\S]+)\)\s*\[\s*(\d+|last\(\))\s*\]$/);
  if (!m) return { core: xpath, indexSuffix: '' };
  const idx = m[2];
  const suffix = idx === 'last()' ? '.last()' : idx === '1' ? '.first()' : `.nth(${parseInt(idx, 10) - 1})`;
  return { core: m[1], indexSuffix: suffix };
}

function detectBugs(raw) {
  const bugs = [];
  if (/conatins\(/.test(raw)) bugs.push("⚠ 'conatins(' is not a valid XPath function (typo for 'contains') — this locator likely never matches.");
  const tagM = raw.match(/\/\/([A-Za-z][\w-]*)\[/);
  if (tagM && /^[A-Z]/.test(tagM[1])) bugs.push(`⚠ tag name '${tagM[1]}' is capitalized; HTML tag names are lowercase — verify this locator actually matches.`);
  return bugs;
}

function suggest(raw) {
  const bugs = detectBugs(raw);
  const trimmed = raw.trim().replace(/^\(\s*(\/\/)/, '($1'); // normalize stray leading space before "(//"
  const { replaced, vars } = extractInterpolations(trimmed);
  const { core, indexSuffix } = stripIndexWrapper(replaced);
  const strippedCore = core.replace(/^\/\//, '').replace(/^\.\/\//, '');
  const base = '__BASE__';
  let result;
  try {
    result = convertCore(strippedCore, base, vars);
  } catch (e) {
    result = { expr: `${base}.locator(${xpathFragmentToJs(core, vars)})`, confidence: 'Low', notes: [`converter error: ${e.message}`] };
  }
  const expr = result.expr + indexSuffix;
  const notes = [...bugs, ...result.notes];
  const confidence = bugs.length ? weaker(result.confidence, 'Medium') : result.confidence;
  return { expr, confidence, notes };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
function main() {
  const files = TARGET_DIRS.flatMap((d) => {
    const full = path.join(ROOT, d);
    return fs.existsSync(full) ? walk(full) : [];
  });

  const records = [];
  for (const file of files) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    const source = fs.readFileSync(file, 'utf8');
    for (const call of extractLocatorCalls(source)) {
      if (!isXPath(call.raw)) continue;
      const { expr, confidence, notes } = suggest(call.raw);
      const suggestedExpr = expr.replace(/__BASE__/g, call.base);
      records.push({
        file: rel,
        line: call.line,
        property: call.property,
        base: call.base,
        originalXPath: call.raw.trim(),
        suggestedLocator: suggestedExpr,
        confidence,
        notes,
      });
    }
  }

  const byConfidence = { High: 0, Medium: 0, Low: 0 };
  for (const r of records) byConfidence[r.confidence]++;

  console.log(`Scanned ${files.length} files under ${TARGET_DIRS.join(', ')}`);
  console.log(`Found ${records.length} XPath-based .locator(...) calls`);
  console.log(`  High confidence:   ${byConfidence.High}`);
  console.log(`  Medium confidence: ${byConfidence.Medium}`);
  console.log(`  Low confidence:    ${byConfidence.Low}`);

  const byFile = new Map();
  for (const r of records) {
    if (!byFile.has(r.file)) byFile.set(r.file, []);
    byFile.get(r.file).push(r);
  }

  const esc = (s) => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
  const code = (s) => '`` ' + esc(s) + ' ``';

  let md = '# XPath Locator Audit Report\n\n';
  md += `Generated ${new Date().toISOString()}\n\n`;
  md += `${records.length} XPath-based locators found across ${byFile.size} files. `;
  md += `High: ${byConfidence.High}, Medium: ${byConfidence.Medium}, Low: ${byConfidence.Low}.\n\n`;
  md += 'This is a static, heuristic suggestion pass — nothing in the source tree was modified. ';
  md += 'Review each row (especially Medium/Low confidence) before applying it.\n\n';

  for (const [file, rows] of [...byFile.entries()].sort()) {
    md += `## ${file}\n\n`;
    md += '| Line | Property | Original XPath | Suggested Locator | Confidence | Notes |\n';
    md += '|---|---|---|---|---|---|\n';
    for (const r of rows.sort((a, b) => a.line - b.line)) {
      md += `| ${r.line} | ${r.property || ''} | ${code(r.originalXPath)} | ${code(r.suggestedLocator)} | ${r.confidence} | ${esc(r.notes.join('; '))} |\n`;
    }
    md += '\n';
  }

  fs.mkdirSync(path.dirname(OUT_MD), { recursive: true });
  fs.writeFileSync(OUT_MD, md, 'utf8');
  fs.writeFileSync(OUT_JSON, JSON.stringify(records, null, 2), 'utf8');
  console.log(`\nReport written to:\n  ${path.relative(ROOT, OUT_MD)}\n  ${path.relative(ROOT, OUT_JSON)}`);
}

main();
