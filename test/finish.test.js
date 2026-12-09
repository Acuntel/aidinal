'use strict';
// The finish every surface shares (spec, "The look"): Georgia for names and headings, Segoe UI for text, Consolas
// only for numbers (selectors marked num, count or meter) and for the terminal (xterm's fontFamily option); mint
// #c2efd0 for working and orange #ff8a1f for needs you. The mocks and logo studies are references, not surfaces.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const W = require('../lib/water.js');

const ROOT = path.join(__dirname, '..');
const REFERENCES = new Set(['voice-orb-mock.html', 'water-terminal-mock.html', 'orb-terminal-mock.html', 'logo-mocks.html', 'logo-orb.html']);
// Surfaces another package brings to the finish. Take a line out when that package is done (P16 brought hub.html).
const PENDING = Object.freeze({});
const FAMILIES = new Set(['georgia', 'segoe ui', 'consolas']);
const GENERIC = new Set(['serif', 'sans-serif', 'monospace', 'system-ui', 'inherit', 'initial', 'unset']);
const NUMBERS = /\.(num|count|meter)\b/;
// Consolas sets numbers only when every selector in the rule's list is marked; commas inside :is() and the like stay.
const numbersOnly = selector => selector.split(/,(?![^()]*\))/).every(s => NUMBERS.test(s));
const MINT = '#c2efd0', ORANGE = '#ff8a1f';
const STATES = [[/\.working\b/, MINT], [/\.(done|waiting|needs|question)\b/, ORANGE]];
const COLOR_PROPS = /^(color|background|background-color|border|border-color|border-top-color|border-bottom-color|outline|outline-color|box-shadow|text-shadow|fill|stroke|caret-color|accent-color)$/;

const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const rootHtml = () => fs.readdirSync(ROOT).filter(f => f.endsWith('.html')).sort();
const webCss = () => (fs.existsSync(path.join(ROOT, 'web')) ? fs.readdirSync(path.join(ROOT, 'web')).filter(f => f.endsWith('.css')).map(f => 'web/' + f) : []);
const surfaces = () => [...rootHtml().filter(f => !REFERENCES.has(f) && !PENDING[f]), ...webCss()];

// ---------- a small CSS reader: rules with their declarations, @media and @supports opened, @keyframes skipped ----------
function closing(css, open) {
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}' && --depth === 0) return i;
  }
  return css.length;
}
function declarations(body) {
  return body.split(';').map(d => d.trim()).filter(Boolean).map(d => {
    const at = d.indexOf(':');
    return at < 0 ? null : [d.slice(0, at).trim().toLowerCase(), d.slice(at + 1).trim()];
  }).filter(Boolean);
}
function rulesOf(css) {
  const out = [], text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf('{', i);
    if (open < 0) break;
    const selector = text.slice(i, open).trim(), end = closing(text, open), body = text.slice(open + 1, end);
    if (/^@(media|supports)/.test(selector)) out.push(...rulesOf(body));
    else if (!selector.startsWith('@')) out.push({ selector, decls: declarations(body) });
    i = end + 1;
  }
  return out;
}
// The rules in a style sheet's text, or in a page's <style> blocks and style attributes.
function cssIn(text, isPage) {
  if (!isPage) return rulesOf(text);
  const blocks = [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]);
  const inline = [...text.matchAll(/\sstyle="([^"]*)"/g)].map(m => ({ selector: '[style]', decls: declarations(m[1]) }));
  return [...blocks.flatMap(rulesOf), ...inline];
}
const isPage = file => !file.endsWith('.css');
function cssOf(file) {
  const text = read(file);
  return { rules: cssIn(text, isPage(file)), text };
}

// ---------- fonts ----------
const split = list => list.replace(/!important/g, '').split(',').map(f => f.trim().replace(/^['"]|['"]$/g, '').toLowerCase()).filter(Boolean);
function familiesOf(prop, value) {
  if (prop === 'font-family') return split(value);
  if (prop !== 'font') return [];
  const m = value.match(/(?:^|\s)[\d.]+(?:px|em|rem|%|pt|ex|ch|vw|vh)(?:\/[\w.%-]+)?\s+(.+)$/);
  return m ? split(m[1]) : [];
}
function scriptFonts(text) {
  const found = [];
  for (const m of text.matchAll(/fontFamily\s*[:=]\s*(['"`])(.*?)\1/g)) {
    const before = text.slice(Math.max(0, m.index - 240), m.index);
    found.push({ where: /new Terminal\(\{[^}]*$/.test(before) ? 'xterm option' : 'script', families: split(m[2]) });
  }
  for (const m of text.matchAll(/\.font\s*=\s*(['"`])(.*?)\1/g)) found.push({ where: 'script', families: familiesOf('font', m[2]) });
  return found;
}
function fontsIn(text, page) {
  const css = cssIn(text, page).flatMap(r => r.decls.map(([p, v]) => ({ where: r.selector, families: familiesOf(p, v) })));
  return [...css, ...(page ? scriptFonts(text) : [])].filter(f => f.families.length);
}
const fontsOf = file => fontsIn(read(file), isPage(file));
// What breaks the finish in one page or style sheet, given its text; name only labels the problems.
function fontProblemsIn(name, text, page) {
  const out = [];
  for (const f of fontsIn(text, page)) {
    const odd = f.families.filter(n => !FAMILIES.has(n) && !GENERIC.has(n));
    if (odd.length) out.push(`${name} ${f.where}: ${odd.join(', ')}`);
    if (f.families.includes('consolas') && f.where !== 'xterm option' && !numbersOnly(f.where)) out.push(`${name} ${f.where}: Consolas outside numbers`);
  }
  return out;
}
const fontProblems = file => fontProblemsIn(file, read(file), isPage(file));

// ---------- state colours ----------
const rgbOf = c => {
  const hex = c.match(/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
  if (hex) { const h = hex[1].length === 3 ? hex[1].replace(/./g, x => x + x) : hex[1].slice(0, 6); return [0, 2, 4].map(n => parseInt(h.slice(n, n + 2), 16)).join(','); }
  const rgb = c.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  return rgb ? rgb.slice(1, 4).join(',') : null;
};
function customProps(rules) {
  return Object.fromEntries(rules.flatMap(r => r.decls.filter(([p]) => p.startsWith('--')).map(([p, v]) => [p, v])));
}
function colorsIn(value, props) {
  const resolved = value.replace(/var\((--[\w-]+)[^)]*\)/g, (all, name) => props[name] || all);
  return resolved.match(/#[0-9a-f]{3,8}\b|rgba?\([^)]*\)|var\(--[\w-]+[^)]*\)/gi) || [];
}
function stateProblems(file) {
  const { rules } = cssOf(file), props = customProps(rules), out = [];
  for (const r of rules) {
    const want = (STATES.find(([re]) => re.test(r.selector)) || [])[1];
    if (!want) continue;
    for (const [p, v] of r.decls) {
      if (!COLOR_PROPS.test(p)) continue;
      for (const c of colorsIn(v, props)) if (rgbOf(c) !== rgbOf(want)) out.push(`${file} ${r.selector} { ${p}: ${v} } should use ${want}`);
    }
  }
  return out;
}

test('every font on every surface is Georgia, Segoe UI or Consolas, with Consolas only for numbers and the terminal', () => {
  const list = surfaces();
  assert.ok(list.includes('orb.html') && list.includes('app.html'), 'the orb and the picker are surfaces');
  const counted = list.reduce((n, f) => n + fontsOf(f).length, 0);
  assert.ok(counted > 20, 'the reader found the fonts (' + counted + ')');
  assert.deepEqual(list.flatMap(fontProblems), []);
});

test('the terminal is the one place Consolas sets words, through xterm\'s fontFamily option', () => {
  const xterm = scriptFonts(read('orb.html')).filter(f => f.where === 'xterm option');
  assert.equal(xterm.length, 1);
  assert.deepEqual(xterm[0].families, ['consolas', 'monospace']);
});

test('the state colours are exactly mint #c2efd0 for working and orange #ff8a1f for needs you', () => {
  assert.equal(W.GLOW.working, MINT);
  assert.equal(W.GLOW.needs, ORANGE);
  assert.deepEqual(surfaces().flatMap(stateProblems), []);
  for (const file of ['orb.html', 'app.html', 'hub.html']) {
    const { rules } = cssOf(file);
    const stated = rules.filter(r => STATES.some(([re]) => re.test(r.selector)));
    assert.ok(stated.length > 0, file + ' shows its states in words too');
    for (const r of stated) assert.doesNotMatch(r.decls.map(d => d[1]).join(';'), /var\(--c\b/, 'the model colour is only the glass');
  }
});

test('the reader catches what the finish rules out', () => {
  assert.deepEqual(familiesOf('font', '600 12.5px/1.25 "Segoe UI",sans-serif'), ['segoe ui', 'sans-serif']);
  assert.deepEqual(familiesOf('font', 'inherit'), []);
  assert.deepEqual(rulesOf('@media (x) { .a { font:10px Consolas } } @keyframes k { to { opacity:1 } } .b{color:red}').map(r => r.selector), ['.a', '.b']);
  const sample = path.join(ROOT, 'test', 'fixtures', 'water');
  assert.ok(fs.existsSync(sample));
  const sheet ='.num, .tag small { font:10.5px/1.3 Consolas,monospace } .label { font-family:Consolas } ' +
    '.count, .meter { font:11px Consolas,monospace } :is(.num, .count) b { font-family:Consolas } .mono { font-family:"IBM Plex Mono",Consolas }';
  assert.deepEqual(fontProblemsIn('sheet.css', sheet, false), [
    'sheet.css .num, .tag small: Consolas outside numbers',
    'sheet.css .label: Consolas outside numbers',
    'sheet.css .mono: ibm plex mono',
    'sheet.css .mono: Consolas outside numbers'
  ], 'a selector list counts as numbers only when every selector in it is marked');
  const page = '<style>.num { font-family:Consolas }</style><p style="font:12px Consolas">x</p>' +
    "<script>pen.font = '12px Consolas'; term = new Terminal({ fontFamily: 'Consolas, monospace' })</script>";
  assert.deepEqual(fontProblemsIn('page.html', page, true), ['page.html [style]: Consolas outside numbers', 'page.html script: Consolas outside numbers']);
  assert.deepEqual(colorsIn('0 0 8px var(--o)', { '--o': '#ff8a1f' }), ['#ff8a1f']);
  assert.equal(rgbOf('rgba(194, 239, 208, .5)'), rgbOf(MINT));
  assert.equal(scriptFonts("term = new Terminal({ fontSize: 11, fontFamily: 'Consolas, monospace' })")[0].where, 'xterm option');
});

test('the main orb left the pending list: hub.html is a surface and meets the finish, and a pending surface must still miss it', () => {
  assert.equal(PENDING['hub.html'], undefined);
  assert.ok(surfaces().includes('hub.html'), 'the main orb is checked like every other surface');
  assert.deepEqual([...fontProblems('hub.html'), ...stateProblems('hub.html')], []);
  const hub = read('hub.html');
  assert.ok(fontsOf('hub.html').some(f => f.families.includes('georgia')), 'its heading is in Georgia');
  assert.doesNotMatch(hub, /id="(list|lines)"/, 'no list of orbs and no lines to them (spec: the main orb holds Needs you and the chat)');
  assert.match(hub, /src="\/x\/water\.js"/, 'its glass is Brady\'s water');
  for (const file of Object.keys(PENDING)) {
    assert.ok(fs.existsSync(path.join(ROOT, file)), file + ' is still in the repo');
    const problems = [...fontProblems(file), ...stateProblems(file)];
    assert.ok(problems.length > 0, file + ' meets the finish now; take it off the pending list in test/finish.test.js');
  }
  for (const file of REFERENCES) assert.ok(!surfaces().includes(file));
});
