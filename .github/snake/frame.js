// The parts the pictures share: reading my contributions page and the grid Platane/snk draws, the
// checks that the two line up, the counts, and the labels, fonts and glossy chips. Not run on its
// own: graph.js (the glossy graph the snake eats) and activity.js use it. Until 5 Nov 2026 it also
// framed snk's own snake picture; that picture is gone from the profile, and the snake lives in the
// glossy graph now.
//
// It refuses rather than guess. The page has to match snk's grid cell for cell, and every value read
// is checked against the dates, so a bad read refuses instead of drawing.
//
// The page is read with patterns, not an HTML parser: Node has none built in, and a package in a
// profile workflow is a supply-chain risk for a picture. Each tag's attributes are read in any
// order.
'use strict';

const USER = process.env.GITHUB_USER || 'chanellebingham';
const PITCH = 16;  // snk puts day (col, row) at x = 2 + 16 * col, y = 2 + 16 * row; row 0 is Sunday
const OFF = 2;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const THEMES = {
  light: { label: '#6B0F45', chipTop: '#FFF0F7', chipBottom: '#FFC9E3', edge: '#F2C14E', num: '#E0218A', text: '#6B0F45', gloss: 0.9 },
  dark: { label: '#F9C3DD', chipTop: '#4A1F3E', chipBottom: '#2A1726', edge: '#F2C14E', num: '#FF8FCF', text: '#FBE9F2', gloss: 0.22 },
};

// ---------- reading ----------
// One tag's attributes, whatever order they come in.
const attrs = (tag) => Object.fromEntries([...tag.matchAll(/([\w:-]+)="([^"]*)"/g)].map(([, k, v]) => [k, v]));
const hasClass = (a, name) => (a.class || '').split(/\s+/).includes(name);

function parsePage(html) {
  const cells = [];
  for (const [tag] of html.matchAll(/<td\b[^>]*>/g)) {
    const a = attrs(tag);
    const id = (a.id || '').match(/^contribution-day-component-(\d)-(\d+)$/);
    if (!id || !/^\d{4}-\d\d-\d\d$/.test(a['data-date'] || '') || !/^\d$/.test(a['data-level'] || '')) continue;
    cells.push({ date: a['data-date'], row: +id[1], col: +id[2], lvl: +a['data-level'] });
  }
  // Month cells are in the table head (the body's day names share their class). Every month cell
  // moves the column on by its colspan (1 if it has none), named or not.
  const head = (html.match(/<thead\b[\s\S]*?<\/thead>/) || [''])[0];
  const months = [];
  let at = 0;
  for (const [, tag, inner] of head.matchAll(/(<td\b[^>]*>)([\s\S]*?)<\/td>/g)) {
    const a = attrs(tag);
    if (!hasClass(a, 'ContributionCalendar-label')) continue;
    const name = (inner.match(/<span\b[^>]*\baria-hidden="true"[^>]*>([^<]*)</) || [])[1];
    if (name && name.trim()) months.push({ col: at, name: name.trim() });
    at += a.colspan ? +a.colspan : 1;
  }
  // The month cells can cover fewer weeks than the grid has. From 27 Dec 2026 the first week (28 Dec 2025) was the
  // only December week left, and GitHub dropped its month cell: 53 columns, spans adding to 52, so every label read
  // one column early and checkPage refused to draw. The spans are right, the missing cell is at the start, so line
  // the month cells up with the END of the grid. checkPage still checks every label against its dates.
  const weeks = cells.length ? Math.max(...cells.map((c) => c.col)) + 1 : 0;
  const lead = weeks - at;
  if (lead > 0) for (const m of months) m.col += lead;
  const t = html.match(/([\d,]+)\s+contributions?\s+in the last year/);
  return { cells, months, total: t ? +t[1].replace(/,/g, '') : null };
}

function parseSnake(svg) {
  const m = svg.match(/^<svg viewBox="(-?[\d.]+) (-?[\d.]+) ([\d.]+) ([\d.]+)" width="([\d.]+)" height="([\d.]+)"/);
  // A lit square carries its own class (c0, c1, ...), which names its keyframes: when it's eaten.
  const cells = [...svg.matchAll(/<rect class="c(?: (c[0-9a-z]+))?" x="(-?\d+)" y="(-?\d+)"/g)]
    .map(([, cls, x, y]) => ({ lit: Boolean(cls), cls, col: (+x - OFF) / PITCH, row: (+y - OFF) / PITCH }));
  return { viewBox: m ? m.slice(1, 5).map(Number) : null, cells };
}

// What the page alone has to get right: enough days, a total, months, every day in the square
// its date says (week = column, Sunday = row 0), and each month label on its month's first week.
function checkPage(page) {
  const p = [];
  if (page.cells.length < 300) p.push(`only ${page.cells.length} days on the contributions page`);
  if (page.total == null) p.push('no "contributions in the last year" total on the page');
  if (!page.months.length) p.push('no month labels on the page');
  const bad = page.cells.filter((c) => Number.isNaN(Date.parse(c.date)));
  if (bad.length) p.push(`days with a date that isn't a date: ${bad.slice(0, 3).map((c) => c.date).join(' ')}`);
  else if (page.cells.length) {
    const c0 = page.cells.reduce((a, c) => (c.col < a.col || (c.col === a.col && c.row < a.row) ? c : a));
    const sunday0 = Date.parse(c0.date) - (c0.col * 7 + c0.row) * 864e5;
    if (new Date(sunday0).getUTCDay() !== 0) p.push(`row 0 isn't Sunday (the first week starts on ${new Date(sunday0).toISOString().slice(0, 10)})`);
    const wrong = page.cells.filter((c) => c.row > 6 || new Date(sunday0 + (c.col * 7 + c.row) * 864e5).toISOString().slice(0, 10) !== c.date);
    if (wrong.length) p.push(`days in the wrong square: ${wrong.slice(0, 3).map((c) => `${c.date}@${c.col},${c.row}`).join(' ')}`);
    const seen = new Set(page.cells.map((c) => `${c.col},${c.row}`));
    if (seen.size !== page.cells.length) p.push('two days in the same square');
    // Every day from the first to the last, none missing: a partial read would be drawn with holes.
    const dates = page.cells.map((c) => c.date).sort();
    const span = Math.round((Date.parse(dates[dates.length - 1]) - Date.parse(dates[0])) / 864e5) + 1;
    if (span !== new Set(dates).size) p.push(`days missing: ${new Set(dates).size} days found between ${dates[0]} and ${dates[dates.length - 1]}, which span ${span}`);
    const odd = page.cells.filter((c) => !(c.lvl >= 0 && c.lvl <= 4));   // GitHub's five levels, 0 to 4
    if (odd.length) p.push(`days with a level outside 0-4: ${odd.slice(0, 3).map((c) => `${c.date}=${c.lvl}`).join(' ')}`);
  }
  // Each month label must sit on the FIRST week that starts in that month. (Only "a week in that
  // month" let a label shifted by one week through, since most months span four or five.)
  const firstOf = new Map();
  for (const c of page.cells) if (!firstOf.has(c.col) || c.row < firstOf.get(c.col).row) firstOf.set(c.col, c);
  const monthOf = (col) => (firstOf.has(col) ? MON[+firstOf.get(col).date.slice(5, 7) - 1] : 'nothing');
  for (const m of page.months) {
    const got = monthOf(m.col);
    if (got !== m.name) p.push(`month label ${m.name} sits on column ${m.col}, which starts in ${got}`);
    else if (m.col > 0 && monthOf(m.col - 1) === m.name) p.push(`month label ${m.name} sits on column ${m.col}, but ${m.name} starts a column earlier`);
  }
  return p;
}

// snk's grid matching the page's cell for cell (the page's own checks are checkPage's). Returns the
// problems; empty means the snake can go on the graph.
function checkGrid(page, snake) {
  const p = [];
  if (!snake.viewBox) p.push('the snake picture does not open with the viewBox and size I expect');
  const key = (c) => `${c.col},${c.row}`;
  const missing = (a, b) => [...a].filter((k) => !b.has(k));
  const pageAll = new Set(page.cells.map(key));
  const snakeAll = new Set(snake.cells.map(key));
  const pageLit = new Set(page.cells.filter((c) => c.lvl > 0).map(key));
  const snakeLit = new Set(snake.cells.filter((c) => c.lit).map(key));
  // snk reads the grid a little before this script does, so a contribution made in between can
  // light one more day. A difference in the newest week is let through; anything older means the
  // two grids don't line up. Any shift by a day changes which days exist at all, and that fails.
  const dateOf = new Map(page.cells.map((c) => [key(c), c.date]));
  const newest = page.cells.reduce((a, c) => (c.date > a ? c.date : a), '');
  const weekAgo = new Date(Date.parse(newest) - 6 * 864e5).toISOString().slice(0, 10);
  const old = (list) => list.filter((k) => !(dateOf.get(k) >= weekAgo));
  const sets = [
    ['days on the page but not in the snake', missing(pageAll, snakeAll)],
    ['days in the snake but not on the page', missing(snakeAll, pageAll)],
    ['active days on the page but empty in the snake', old(missing(pageLit, snakeLit))],
    ['active days in the snake but empty on the page', old(missing(snakeLit, pageLit))],
  ];
  for (const [what, list] of sets) if (list.length) p.push(`${what}: ${list.slice(0, 5).join(' ')}`);
  return p;
}

// ---------- counts ----------
// The counts cover the same year as the graph above them, from its first day. Search reads that
// date in UTC and the page may use her own timezone, so the window's edge can differ by some hours.
// "-user:" leaves out pull requests on repos under her own account.
const queries = (since) => ({
  prs: `author:${USER} is:pr -user:${USER} created:>=${since}`,
  merged: `author:${USER} is:pr -user:${USER} merged:>=${since}`,
});

// How long GitHub asks us to wait, in seconds, if this answer is a rate limit; null if it isn't one.
// GitHub's secondary limit can come as a bare 403 whose body says so; its docs say wait a minute.
function rateLimitWait(r, body = '', now = Date.now()) {
  if (r.status !== 403 && r.status !== 429) return null;
  const after = Number(r.headers.get('retry-after'));
  if (after > 0) return after;
  if (r.headers.get('x-ratelimit-remaining') === '0') {
    const reset = Number(r.headers.get('x-ratelimit-reset'));
    return reset ? Math.max(1, Math.ceil(reset - now / 1000)) : 60;
  }
  if (r.status === 429 || /rate limit/i.test(body)) return 60;
  return null;
}

// The time one run may spend WAITING on rate limits, shared by every search. Each request also
// has its own time limit (REQUEST_S). Neither bounds the run on its own; the workflow's graph step
// timeout does. graph.js writes the graph before it asks for the counts, so a step that runs out of
// time during the searches still leaves a fresh graph (without the chips).
const newBudget = (seconds = 75) => ({ left: seconds });
const REQUEST_S = 20;
const realSleep = (s) => new Promise((ok) => setTimeout(ok, s * 1000));
const get = (url, headers) => fetch(url, { headers, signal: AbortSignal.timeout(REQUEST_S * 1000) });

async function searchPage(q, perPage, page, token, { sleep = realSleep, budget = newBudget() } = {}) {
  // Oldest first, so a pull request opened between two page reads can't push one across a page.
  const url = `https://api.github.com/search/issues?q=${encodeURIComponent(q)}&sort=created&order=asc&per_page=${perPage}&page=${page}`;
  const ask = (auth) => get(url, { Accept: 'application/vnd.github+json', 'User-Agent': `${USER}-profile-snake`, ...(auth ? { Authorization: `Bearer ${auth}` } : {}) });
  // The workflow's own token is meant for this repo; if search refuses it outright, carry on without
  // one, for the retries too.
  let auth = token;
  let r = await ask(auth);
  if (auth && (r.status === 401 || r.status === 422)) { auth = null; r = await ask(auth); }
  // One retry of each kind, counted separately: a rate-limit wait doesn't use up the incomplete retry.
  let waited = false, reasked = false;
  for (;;) {
    if (r.ok) {
      const j = await r.json();
      if (!j.incomplete_results) return j;
      if (reasked) throw new Error(`search "${q}" came back incomplete twice`);
      reasked = true;
      r = await ask(auth);   // GitHub's search timed out on its side; once more usually clears it
      continue;
    }
    const body = await r.text().catch(() => '');
    const wait = rateLimitWait(r, body);
    if (wait != null && !waited && wait <= budget.left) { waited = true; budget.left -= wait; await sleep(wait); r = await ask(auth); continue; }
    const why = wait != null ? `a rate limit (it asked for ${wait} s; ${budget.left} s of waiting left)` : r.status === 403 ? 'refused, not a rate limit' : 'an error';
    throw new Error(`search "${q}" answered ${r.status}: ${why}`);
  }
}

async function count(q, token, opts) {
  return (await searchPage(q, 1, 1, token, opts)).total_count;
}

async function projects(q, token, opts) {
  const seen = new Set();
  for (let page = 1; page <= 10; page++) {
    const j = await searchPage(q, 100, page, token, opts);
    if (j.total_count > 1000) throw new Error(`search "${q}" has ${j.total_count} results; it only lists 1000, so the project count would be short`);
    for (const it of j.items) seen.add(it.repository_url);
    if (page * 100 >= j.total_count) return { total: j.total_count, repos: seen.size };
  }
  throw new Error(`search "${q}" didn't finish in 10 pages`);
}

// ---------- drawing ----------
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const num = (n) => Number(n).toLocaleString('en-US');  // 1,234, the way GitHub writes it

// Advance widths (em) of the characters the chips use, read from the shipped fredoka-latin.woff2
// (its hmtx table over unitsPerEm), so a chip's text can be measured before it's drawn.
const WIDTH = { 0: 0.572, 1: 0.383, 2: 0.577, 3: 0.572, 4: 0.549, 5: 0.501, 6: 0.526, 7: 0.533, 8: 0.547, 9: 0.526, ' ': 0.241, ',': 0.224, I: 0.232, L: 0.565, M: 0.814, a: 0.563, b: 0.563, c: 0.505, d: 0.565, e: 0.537, g: 0.552, h: 0.554, i: 0.242, j: 0.236, l: 0.301, m: 0.803, n: 0.563, o: 0.559, p: 0.552, q: 0.551, r: 0.423, s: 0.458, t: 0.411, u: 0.56, v: 0.564, y: 0.559, '’': 0.199 };
const measure = (s, px) => [...s].reduce((a, c) => a + (WIDTH[c] ?? 0.8), 0) * px;  // unknown characters count wide

// The labels for the graph, with or without the snake:
// months (a label one column from the next is left out, so the two never run into each other)
// and Mon/Wed/Fri on rows 1, 3 and 5. The caller says where a column and a row sit.
function labels(page, { monthX, monthY, dayX, dayY }) {
  const months = page.months
    .filter((m, i, a) => !a[i + 1] || a[i + 1].col - m.col >= 2)
    .map((m) => `<text class="lb" x="${monthX(m.col)}" y="${monthY}">${esc(m.name)}</text>`).join('');
  const days = [[1, 'Mon'], [3, 'Wed'], [5, 'Fri']]
    .map(([r, d]) => `<text class="lb" x="${dayX}" y="${dayY(r)}" text-anchor="end">${d}</text>`).join('');
  return months + days;
}

// The embedded Fredoka and the three text styles both pictures use; only the two big sizes differ.
const styles = (T, fontB64, { n, t }) => `<style>@font-face{font-family:'Fred';src:url(data:font/woff2;base64,${fontB64}) format('woff2');font-weight:600}`
  + `.lb{font:600 10px 'Fred',-apple-system,'Segoe UI',sans-serif;fill:${T.label}}`
  + `.n{font:600 ${n}px 'Fred',-apple-system,'Segoe UI',sans-serif;fill:${T.num}}`
  + `.t{font:600 ${t}px 'Fred',-apple-system,'Segoe UI',sans-serif;fill:${T.text}}</style>`;

// Font sizes for one chip: the usual 20 / 11.5 px, shrunk together if the line wouldn't fit.
function chipSizes(n, label, room) {
  const at = (k) => measure(n, 20 * k) + 7 * k + measure(label, 11.5 * k);
  const k = Math.min(1, room / at(1));
  return { n: +(20 * k).toFixed(2), t: +(11.5 * k).toFixed(2), dx: +(7 * k).toFixed(2), width: at(k) };
}

// The two gradients the chips use, for a picture's <defs>.
const chipDefs = (T) => `<linearGradient id="chip" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${T.chipTop}"/><stop offset="1" stop-color="${T.chipBottom}"/></linearGradient>`
  + `<linearGradient id="gloss" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFFFFF" stop-opacity="${T.gloss}"/><stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/></linearGradient>`;

const CHIP_H = 46;

// Three glossy chips in a row, `width` wide between them, the first at (x, y): the year's
// contributions, the projects I've sent pull requests to, and how many were merged. Needs chipDefs()
// and the .n/.t styles in the picture.
function chipRow(stats, T, { x, y, width }) {
  const gap = 18, cw = (width - 2 * gap) / 3, ch = CHIP_H;
  return [
    [stats.total, 'contributions in the last year'],
    [stats.prRepos, 'projects I’ve sent pull requests to'],
    [stats.merged, 'pull requests merged'],
  ].map(([n, label], i) => {
    const cx = x + i * (cw + gap);
    const s = chipSizes(num(n), label, cw - ch);  // half a chip-height of room at each rounded end
    return `<g transform="translate(${cx.toFixed(1)} ${y})">`
      + `<rect width="${cw.toFixed(1)}" height="${ch}" rx="${ch / 2}" fill="url(#chip)" stroke="${T.edge}" stroke-width="1.5"/>`
      + `<rect x="10" y="3" width="${(cw - 20).toFixed(1)}" height="${ch / 2 - 3}" rx="${ch / 4}" fill="url(#gloss)"/>`
      + `<text x="${(cw / 2).toFixed(1)}" y="30" text-anchor="middle"><tspan class="n" style="font-size:${s.n}px">${num(n)}</tspan><tspan class="t" style="font-size:${s.t}px" dx="${s.dx}">${esc(label)}</tspan></text>`
      + '</g>';
  }).join('');
}

// ---------- reading the page, and the counts ----------
async function readPage() {
  const r = await get(`https://github.com/users/${USER}/contributions`, { 'User-Agent': `${USER}-profile-snake` });
  if (!r.ok) throw new Error(`the contributions page answered ${r.status}`);
  return parsePage(await r.text());
}

// The three counts for the chips, over the same year as the graph, from its first day. The two
// searches one after the other, to stay clear of GitHub's limit on bursts.
async function readStats(page, token, opts = { budget: newBudget() }) {
  if (!page.cells.length) throw new Error('no days on the contributions page');
  const since = page.cells.reduce((a, c) => (c.date < a ? c.date : a), page.cells[0].date);
  const q = queries(since);
  const prs = await projects(q.prs, token, opts);
  const merged = await count(q.merged, token, opts);
  return { total: page.total, prRepos: prs.repos, merged, prs: prs.total, since };
}

// GitHub's annotation format wants %, CR and LF escaped, in that order.
const annotate = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');

module.exports = { parsePage, parseSnake, checkPage, checkGrid, chipRow, chipDefs, CHIP_H, annotate, chipSizes, rateLimitWait, searchPage, queries, newBudget, readPage, readStats, get, esc, num, measure, labels, styles, THEMES, USER, MON, PITCH };
