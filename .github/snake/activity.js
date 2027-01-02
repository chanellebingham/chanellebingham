// Draws my activity overview, the cross GitHub draws on my profile with commits, pull requests,
// issues and code review on its arms, as a glinting picture in my colours (light and dark). Then one
// small card per organisation in ORGS, with that organisation's own cross and counts; the README links
// each card to my pull requests there. Everything sits on the night glass with the pink-to-blue rim
// (frame.js glassDefs(), the profile's v2 look, 2 Jan 2027). Runs in the Snake workflow.
//
//   node .github/snake/activity.js <dist dir> [<last good dir>]
//   env: GITHUB_TOKEN, GITHUB_USER, GITHUB_REPOSITORY,
//        LAST_OK ("true" when the workflow's checkout of the output branch into <last good dir> worked)
//
// The big cross uses the percentages GitHub itself puts on my contributions page, so it says what
// GitHub's own cross says. The cards use GitHub's API (contributionsCollection, the last year, the
// same window), added up per organisation. The two halves are drawn on their own: if one goes wrong,
// its last good pictures are put back into dist, the other half still updates, and the step fails so
// the run goes red. The snake and the graph never wait on this.
'use strict';
const fs = require('fs');
const path = require('path');
const { get, esc, num, measure, glassDefs, glassPanel, INSET, rand, stars, glint, twinkleCss, delays, THEMES, USER } = require('./frame.js');
const escAttr = (s) => esc(s).replace(/"/g, '&quot;');   // for text inside an attribute

const REPO = process.env.GITHUB_REPOSITORY || `${USER}/${USER}`;
const KINDS = [   // GitHub's names on the page, my arm for each, and its colour (the v2 palette)
  { key: 'Code review', arm: 'up', colour: '#9D5CFF' },
  { key: 'Issues', arm: 'right', colour: '#3A6BFF' },
  { key: 'Pull requests', arm: 'down', colour: '#FF2E9A' },
  { key: 'Commits', arm: 'left', colour: '#1FD1FF' },
];
const DIR = { up: [0, -1], right: [1, 0], down: [0, 1], left: [-1, 0] };

// The organisations with a card, in the README's order. The cards are drawn by login; one with no
// contributions in the window still gets a card, with zeros. Every other card's rim runs blue to pink
// instead of pink to blue, so the rows shimmer both ways (like the merged-into buttons).
const ORGS = [
  { login: 'WesternFriend', name: 'Western Friend' },
  { login: 'gohugoio', name: 'Hugo' },
  { login: 'jupyterlab', name: 'JupyterLab' },
  { login: 'quarto-dev', name: 'Quarto' },
  { login: 'mui', name: 'MUI' },
  { login: 'home-assistant', name: 'Home Assistant' },
  // mozmeao is Mozilla's marketing engineering, where springfield lives: its counts go on the Mozilla
  // card (the shape stays mozilla's own page; GitHub has no page for the two together).
  { login: 'mozilla', also: ['mozmeao'], name: 'Mozilla' },
  { login: 'readthedocs', name: 'Read the Docs' },
  { login: 'carbon-design-system', name: 'Carbon' },
  { login: 'microsoft', name: 'Microsoft' },
  { login: 'pydata', name: 'PyData' },
  { login: 'wagtail', name: 'Wagtail' },
];

const OVERVIEW = ['light', 'dark'].map((theme) => ({ theme, name: `activity-${theme}.svg` }));
const cardName = (login) => `orgs/${login}.svg`;
const FILES = [...OVERVIEW.map((f) => f.name), ...ORGS.map((o) => cardName(o.login))];

// ---------- reading ----------

// GitHub's own percentages from the contributions page: data-percentages on the activity overview.
// Returns null if the page has none (the overview is off in my settings, or GitHub changed the page).
function parseOverview(html) {
  const m = html.match(/data-percentages="([^"]+)"/);
  if (!m) return null;
  let p;
  try { p = JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&')); } catch { return null; }
  for (const { key } of KINDS) if (!Number.isFinite(p[key]) || p[key] < 0 || p[key] > 100) return null;
  return Object.fromEntries(KINDS.map(({ key }) => [key, p[key]]));
}

const QUERY = `query($login: String!) { user(login: $login) { contributionsCollection {
  commitContributionsByRepository(maxRepositories: 100) { repository { owner { login } } contributions { totalCount } }
  issueContributionsByRepository(maxRepositories: 100) { repository { owner { login } } contributions { totalCount } }
  pullRequestReviewContributionsByRepository(maxRepositories: 100) { repository { owner { login } } contributions { totalCount } }
  pullRequestContributionsByRepository(maxRepositories: 100) { repository { owner { login } } contributions(first: 100) { totalCount nodes { pullRequest { merged } } } }
} } }`;

// The API's per-repository lists, added up per organisation (owner login, compared ignoring case).
// Each list stops at 100 repositories, busiest first; a full one could have left a card's
// organisation out, so it's refused rather than read as zeros.
const CARDED = new Set(ORGS.flatMap((o) => [o.login, ...(o.also || [])]).map((l) => l.toLowerCase()));
function orgTotals(collection) {
  const out = {};
  for (const k of ['commitContributionsByRepository', 'issueContributionsByRepository', 'pullRequestReviewContributionsByRepository', 'pullRequestContributionsByRepository']) {
    if (collection[k].length >= 100) throw new Error(`${k} came back with 100 repositories, its limit; a card could read short`);
  }
  const at = (login) => (out[login.toLowerCase()] ??= { commits: 0, prs: 0, merged: 0, issues: 0, reviews: 0 });
  for (const r of collection.commitContributionsByRepository) at(r.repository.owner.login).commits += r.contributions.totalCount;
  for (const r of collection.issueContributionsByRepository) at(r.repository.owner.login).issues += r.contributions.totalCount;
  for (const r of collection.pullRequestReviewContributionsByRepository) at(r.repository.owner.login).reviews += r.contributions.totalCount;
  for (const r of collection.pullRequestContributionsByRepository) {
    const o = at(r.repository.owner.login);
    o.prs += r.contributions.totalCount;
    // Only the first 100 per repository come back; more than that and a card's merged count would be
    // short. Organisations without a card aren't drawn, so they never stop the run.
    if (r.contributions.nodes.length < r.contributions.totalCount && CARDED.has(r.repository.owner.login.toLowerCase())) throw new Error(`more than ${r.contributions.nodes.length} pull requests in one repository; the merged count would be short`);
    o.merged += r.contributions.nodes.filter((n) => n.pullRequest && n.pullRequest.merged).length;
  }
  return out;
}

async function readCollection(token) {
  if (!token) throw new Error('no GITHUB_TOKEN: the organisation cards need the API');
  const r = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': `${USER}-profile-snake` },
    body: JSON.stringify({ query: QUERY, variables: { login: USER } }),
    signal: AbortSignal.timeout(20000),
  });
  if (!r.ok) throw new Error(`the API answered ${r.status}`);
  const j = await r.json();
  if (j.errors && j.errors.length) throw new Error(`the API said: ${j.errors.map((e) => e.message).join('; ')}`);
  return j.data.user.contributionsCollection;
}

// ---------- drawing ----------

const f1 = (n) => +n.toFixed(1);

// Where each arm's point sits: the biggest share reaches 90% of the arm, the rest in proportion, and
// none closer to the middle than `min`, so a 0% arm still shows a point and the shape never folds flat.
function points(pcts, cx, cy, arm, min) {
  const top = Math.max(1, ...KINDS.map(({ key }) => pcts[key]));
  return KINDS.map(({ key, arm: a }) => {
    const d = Math.max(min, (arm * 0.9 * pcts[key]) / top);
    return [f1(cx + DIR[a][0] * d), f1(cy + DIR[a][1] * d)];
  });
}

const fontFace = (fontB64) => `@font-face{font-family:'Fred';src:url(data:font/woff2;base64,${fontB64}) format('woff2');font-weight:600}`;
const font = (px) => `font:600 ${px}px 'Fred',-apple-system,'Segoe UI',sans-serif`;

// The cross's lines on the glass: the axes and rings, the bars' empty track, and the shape (pink to blue).
const NEON_PANEL = { grid: '#4B3A8F', track: '#2A1A66', shape: ['#FF5CBE', '#1FD1FF'], shapeOpacity: 0.45, dot: '#FFFFFF' };
const PANEL = { light: NEON_PANEL, dark: NEON_PANEL };

// The big cross, for one theme. `art` holds the base64 sprites: glint (the diamond) and cap (the emoji).
function overview(pcts, theme, fontB64, art) {
  const T = THEMES[theme], P = PANEL[theme];
  const W = 880, H = 320, cx = 200, cy = 162, arm = 104;
  const pts = points(pcts, cx, cy, arm, 7);
  const sr = rand(theme === 'light' ? 41 : 43);

  const axes = KINDS.map(({ arm: a }) => `<line x1="${cx}" y1="${cy}" x2="${cx + DIR[a][0] * arm}" y2="${cy + DIR[a][1] * arm}" stroke="${P.grid}" stroke-width="2" stroke-linecap="round"/>`).join('');
  const rings = [0.33, 0.66, 1].map((k) => `<path d="M${cx} ${f1(cy - arm * k)}L${f1(cx + arm * k)} ${cy}L${cx} ${f1(cy + arm * k)}L${f1(cx - arm * k)} ${cy}Z" fill="none" stroke="${P.grid}" stroke-width="1" stroke-dasharray="2 5" stroke-linecap="round"/>`).join('');
  const shape = `<path d="M${pts.map((p) => p.join(' ')).join('L')}Z" fill="url(#shape)" fill-opacity="${P.shapeOpacity}" stroke="${T.num}" stroke-width="2.5" stroke-linejoin="round"/>`;
  // As on the cards: a dot only where the share isn't 0, so a bare corner never looks like activity.
  const dots = pts.map(([x, y], i) => (pcts[KINDS[i].key] > 0 ? `<circle cx="${x}" cy="${y}" r="7" fill="${KINDS[i].colour}" stroke="${P.dot}" stroke-width="2.5"/><circle cx="${f1(x - 2)}" cy="${f1(y - 2.2)}" r="2" fill="#FFFFFF" fill-opacity=".85"/>` : '')).join('');

  // Labels at the arm ends: the share big, the name under (or beside) it.
  const lab = {
    up: [cx, cy - arm - 30, 'middle'], down: [cx, cy + arm + 22, 'middle'],
    left: [cx - arm - 16, cy - 6, 'end'], right: [cx + arm + 16, cy - 6, 'start'],
  };
  const labels = KINDS.map(({ key, arm: a }) => {
    const [x, y, anchor] = lab[a];
    return `<text x="${x}" y="${y}" text-anchor="${anchor}"><tspan class="pc">${pcts[key]}%</tspan><tspan class="kd" x="${x}" dy="15">${esc(key)}</tspan></text>`;
  }).join('');

  // The right side: what the picture is, then each kind as a glossy bar with its share.
  const rx = 430, bw = 380;
  const rows = KINDS.map(({ key, colour }, i) => {
    const y = 138 + i * 38;
    const w = f1((bw * pcts[key]) / 100);
    return `<circle cx="${rx + 7}" cy="${y - 5}" r="7" fill="${colour}"/>`
      + `<text class="kd2" x="${rx + 22}" y="${y}">${esc(key)}</text>`
      + `<text class="pc2" x="${rx + bw}" y="${y}" text-anchor="end">${pcts[key]}%</text>`
      + `<rect x="${rx}" y="${y + 7}" width="${bw}" height="9" rx="4.5" fill="${P.track}"/>`
      + (w > 0 ? `<rect x="${rx}" y="${y + 7}" width="${Math.max(9, w)}" height="9" rx="4.5" fill="${colour}"/>` : '')   // 0% draws no fill; a sliver shows as a dot
      + (w > 6 ? `<rect x="${rx + 3}" y="${y + 8.5}" width="${f1(w - 6)}" height="2.5" rx="1.25" fill="#FFFFFF" fill-opacity=".55"/>` : '');
  }).join('');
  const head = `<text class="hd" x="${rx}" y="70">What I do on GitHub</text>`
    + `<text class="sub" x="${rx}" y="94">My last year, the way GitHub counts it</text>`;
  const cap = art.cap ? `<image href="data:image/png;base64,${art.cap}" x="${rx + bw - 58}" y="30" width="58" height="58"/>` : '';

  // Glints: one beside each point, and a few about the cross (kept off the text on the right).
  // The loose ones keep clear of the four labels (a box around each), so no glint sits on a word.
  const clear = [[cx - 50, cy - arm - 52, cx + 50, cy - arm - 8], [cx - 55, cy + arm + 4, cx + 55, cy + arm + 44],
    [cx - arm - 82, cy - 28, cx - arm - 8, cy + 16], [cx + arm + 8, cy - 28, cx + arm + 82, cy + 16]];
  const loose = [];
  for (let tries = 0; loose.length < 6 && tries < 200; tries++) {
    const [x, y, s] = [f1(30 + sr() * 340), f1(34 + sr() * 262), f1(12 + sr() * 12)];
    if (!clear.some(([x0, y0, x1, y1]) => x > x0 - s / 2 && x < x1 + s / 2 && y > y0 - s / 2 && y < y1 + s / 2)) loose.push([x, y, s]);
  }
  // A glint beside each point that has something to show (like the dots, none on a 0% arm).
  const spots = art.glint ? [...pts.filter((_, i) => pcts[KINDS[i].key] > 0).map(([x, y]) => [x + 10, y - 10, 18]), ...loose] : [];
  const sparks = spots.map(([x, y, s], i) => glint(x, y, s, i)).join('');
  // Tiny stars on the glass, off the words.
  const sky = stars(theme === 'light' ? 411 : 433, [INSET + 10, INSET + 10, W - INSET - 10, H - INSET - 10], 26, T.star,
    [...clear, [rx - 10, 20, rx + bw + 10, H - 40]]);
  const panel = glassPanel(W, H, 18);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-labelledby="at" data-activity="1">`
    + `<title id="at">What I do on GitHub, my last year the way GitHub counts it: ${KINDS.map(({ key }) => `${key.toLowerCase()} ${pcts[key]}%`).join(', ')}</title>`
    + `<defs><style>${fontFace(fontB64)}`
    + `.pc{${font(19)};fill:${T.num}}.kd{${font(11)};fill:${T.label}}.kd2{${font(14)};fill:${T.text}}.pc2{${font(15)};fill:${T.num}}`
    + `.hd{${font(26)};fill:${T.num}}.sub{${font(12)};fill:${T.label}}${twinkleCss}${delays(spots.length)}</style>`
    + glassDefs(T, art.glint) + panel.clip
    + `<linearGradient id="shape" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${P.shape[0]}"/><stop offset="1" stop-color="${P.shape[1]}"/></linearGradient></defs>`
    + panel.svg
    + `<g clip-path="url(#inside)">${sky}</g>`
    + `<g>${rings}${axes}${shape}${dots}${labels}</g><g>${head}${cap}${rows}</g><g>${sparks}</g></svg>\n`;
}

// The API's counts as shares, for a card whose organisation page had no percentages. The API's
// review list came back empty for me (4 Nov) while GitHub's pages show code review, so this shape
// can lack that arm; it is only the fallback, and GitHub's own page is preferred.
function sharesFromCounts(t) {
  const total = t.commits + t.prs + t.issues + t.reviews;
  const share = { 'Code review': t.reviews, Issues: t.issues, 'Pull requests': t.prs, Commits: t.commits };
  return Object.fromEntries(KINDS.map(({ key }) => [key, total ? Math.round((100 * share[key]) / total) : 0]));
}

// One organisation's card: works on GitHub's light and dark pages alike (its own glass background).
// The shape is that organisation's own cross (pcts, from GitHub's page for it, like clicking the
// organisation on my profile); the numbers are the API's counts. `glintB64` is glint.png in base64.
// The text colours are the theme's, which clear 4.5:1 on the glass (the tests check).
function orgCard(org, t, fontB64, pcts = sharesFromCounts(t), glintB64 = null) {
  const W = 220, H = 150, cx = 52, cy = 86, arm = 34;
  const T = THEMES.dark;
  const flip = ORGS.findIndex((o) => o.login === org.login) % 2 === 1;   // every other card's rim runs the other way
  const accent = flip ? T.blue : T.rim[0];
  const any = KINDS.some(({ key }) => pcts[key] > 0);
  const pts = points(pcts, cx, cy, arm, 4);
  const axes = KINDS.map(({ arm: a }) => `<line x1="${cx}" y1="${cy}" x2="${cx + DIR[a][0] * arm}" y2="${cy + DIR[a][1] * arm}" stroke="${NEON_PANEL.grid}" stroke-width="1.5" stroke-linecap="round"/>`).join('');
  const shape = any ? `<path d="M${pts.map((p) => p.join(' ')).join('L')}Z" fill="${accent}" fill-opacity=".4" stroke="${accent}" stroke-width="2" stroke-linejoin="round"/>` : '';
  // A dot only where there is something to show: a kind at 0% stays a bare corner of the shape.
  const dots = pts.map(([x, y], i) => (pcts[KINDS[i].key] > 0 ? `<circle cx="${x}" cy="${y}" r="3.5" fill="${KINDS[i].colour}" stroke="#FFFFFF" stroke-width="1.5"/>` : '')).join('');
  // Each line fits between x 104 and the border (room 100): a long count shrinks the line, never spills.
  const line = (y, n, word, cls) => {
    const k = Math.min(1, 100 / (measure(num(n), 17) + 5 + measure(word, 11.5)));
    const sized = k < 1 ? ` style="font-size:${f1(17 * k)}px"` : '';
    return `<text x="104" y="${y}"><tspan class="${cls}"${sized}>${num(n)}</tspan><tspan class="w"${k < 1 ? ` style="font-size:${f1(11.5 * k)}px"` : ''} dx="${f1(5 * k)}">${word}</tspan></text>`;
  };
  const plural = (n, one, many) => (n === 1 ? one : many);
  const lines = line(76, t.prs, plural(t.prs, 'pull request', 'pull requests'), 'n')
    + line(100, t.merged, 'merged', 'g')
    + line(124, t.commits, plural(t.commits, 'commit', 'commits'), 'c');
  const r = rand([...org.login].reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7));
  const sparks = glintB64 ? [[W - 24, 26, 20], [f1(110 + r() * 80), f1(134 + r() * 4), 12], [f1(18 + r() * 20), f1(132 + r() * 4), 10]]
      .map(([x, y, s], i) => glint(x, y, s, i)).join('') : '';
  const sky = stars([...org.login].reduce((a, ch) => a * 37 + ch.charCodeAt(0), 11), [INSET + 8, INSET + 8, W - INSET - 8, H - INSET - 8], 9, T.star,
    [[12, 18, 190, 44], [98, 58, W - 8, 130], [cx - arm - 6, cy - arm - 6, cx + arm + 6, cy + arm + 6]]);
  const label = `${org.name}: ${num(t.prs)} ${plural(t.prs, 'pull request', 'pull requests')}, ${num(t.merged)} merged, ${num(t.commits)} ${plural(t.commits, 'commit', 'commits')} in the last year`;
  const panel = glassPanel(W, H, 20);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${escAttr(label)}" data-org-card="1">`
    + `<defs><style>${fontFace(fontB64)}.o{${font(18)};fill:#FFFFFF}.n{${font(17)};fill:${T.num}}.g{${font(17)};fill:${T.blue}}.c{${font(17)};fill:${T.label}}.w{${font(11.5)};fill:${T.text}}${twinkleCss}${delays(3)}</style>`
    + glassDefs(T, glintB64, { reverse: flip }) + panel.clip
    + '<linearGradient id="shine" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFFFFF" stop-opacity=".12"/><stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/></linearGradient>'
    + `<filter id="txt" x="-10%" y="-40%" width="120%" height="180%"><feGaussianBlur in="SourceAlpha" stdDeviation="2.5" result="b"/><feFlood flood-color="${accent}" flood-opacity=".8"/><feComposite operator="in" in2="b" result="gl"/><feMerge><feMergeNode in="gl"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>`
    + panel.svg
    + `<rect x="14" y="10" width="${W - 28}" height="18" rx="9" fill="url(#shine)"/>`
    + `<g clip-path="url(#inside)">${sky}</g>`
    + `<g filter="url(#txt)"><text class="o" x="18" y="38">${esc(org.name)}</text></g>`
    + `<g>${axes}${shape}${dots}</g><g>${lines}</g><g>${sparks}</g></svg>\n`;
}

// ---------- keeping the last good pictures ----------

const whole = (mark) => (text) => /^<svg\b/.test(text) && text.includes(mark) && /<\/svg>\s*$/.test(text);
const isOverview = whole('data-activity="1"');
const isCard = whole('data-org-card="1"');
const looksRight = (name, text) => (name.startsWith('orgs/') ? isCard(text) : isOverview(text));

function lastIsTrusted(last) {
  return Boolean(last) && fs.existsSync(last) && (process.env.LAST_OK ? process.env.LAST_OK === 'true' : fs.existsSync(path.join(last, '.git')));
}

async function keepOne(name, dist, last) {
  try {
    const to = path.join(dist, name);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    if (lastIsTrusted(last)) {
      const from = path.join(last, name);
      if (fs.existsSync(from) && looksRight(name, fs.readFileSync(from, 'utf8'))) { fs.copyFileSync(from, to); return true; }
      return false;
    }
    const r = await get(`https://raw.githubusercontent.com/${REPO}/output/${name}`, { 'User-Agent': `${USER}-profile-snake` });
    const text = r.ok ? await r.text() : '';
    if (looksRight(name, text)) { fs.writeFileSync(to, text); return true; }
  } catch { /* reported by the caller as not kept */ }
  return false;
}

// All at once, so ten fetches (when the checkout failed) take one request's time, not ten.
async function keepLastGood(dist, last, { onlyMissing = false, names = FILES } = {}) {
  const todo = names.filter((name) => {
    const at = path.join(dist, name);
    return !(onlyMissing && fs.existsSync(at) && looksRight(name, fs.readFileSync(at, 'utf8')));
  });
  const done = await Promise.all(todo.map((name) => keepOne(name, dist, last)));
  return todo.filter((_, i) => done[i]);
}

// ---------- the run ----------

// My contributions page, or one organisation's view of it (what clicking that organisation on my
// profile shows). graph.js reads the page in its own step and keeps only the parsed days, so this
// reads it again.
async function readPageHtml(org) {
  const r = await get(`https://github.com/users/${USER}/contributions${org ? `?org=${encodeURIComponent(org)}` : ''}`, { 'User-Agent': `${USER}-profile-snake` });
  if (!r.ok) throw new Error(`the contributions page${org ? ` for ${org}` : ''} answered ${r.status}`);
  return r.text();
}

// One organisation's own cross, or null if its page can't be read or has none (the card then falls
// back to the API's shares, and the run says so).
// A page that can't be READ (a throttle, a timeout) is tried once more and then fails the cards half,
// so the last good cards stay up rather than quietly losing their code-review arm. A page that reads
// but has no cross is a real answer (null), and that card falls back to the API's shares.
async function orgShares(login) {
  try { return parseOverview(await readPageHtml(login)); } catch {
    await new Promise((ok) => setTimeout(ok, PAGE_RETRY_MS));
    return parseOverview(await readPageHtml(login));
  }
}
const PAGE_RETRY_MS = Number(process.env.ACTIVITY_PAGE_RETRY_MS || 3000);   // tests set it to 0

// Two at a time, not all twelve at once: github.com throttles bursts of pages without a token.
async function inPairs(items, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += 2) out.push(...(await Promise.all(items.slice(i, i + 2).map(fn))));
  return out;
}

// The two halves, each drawn whole or not at all: the cross (from the page) and the cards (from the API).
async function drawOverview(fontB64, art) {
  // The same one retry the organisation pages get.
  let html;
  try { html = await readPageHtml(); } catch { await new Promise((ok) => setTimeout(ok, PAGE_RETRY_MS)); html = await readPageHtml(); }
  const pcts = parseOverview(html);
  if (!pcts) throw new Error('no activity overview on the contributions page (is it turned on in my settings?)');
  return { files: OVERVIEW.map(({ theme, name }) => [name, overview(pcts, theme, fontB64, art)]), said: KINDS.map(({ key }) => `${key} ${pcts[key]}%`).join(', ') };
}

// A card's counts: its organisation's, plus any it takes in (`also`).
function cardTotals(org, totals) {
  const sum = { commits: 0, prs: 0, merged: 0, issues: 0, reviews: 0 };
  for (const login of [org.login, ...(org.also || [])]) {
    const t = totals[login.toLowerCase()];
    if (t) for (const k of Object.keys(sum)) sum[k] += t[k];
  }
  return sum;
}

async function drawCards(fontB64, glintB64) {
  // The API's counts beside the organisations' own pages (those two at a time).
  const [collection, shares] = await Promise.all([readCollection(process.env.GITHUB_TOKEN), inPairs(ORGS, (o) => orgShares(o.login))]);
  const totals = orgTotals(collection);
  // GitHub's pages show activity but the API counted nothing for any card: the token can't see her
  // contributions, so every card would read 0. Refuse, and the last good cards stay up.
  const anyCount = ORGS.some((o) => { const t = cardTotals(o, totals); return t.commits + t.prs + t.issues + t.reviews > 0; });
  const anyPage = shares.some((p) => p && KINDS.some(({ key }) => p[key] > 0));
  if (anyPage && !anyCount) throw new Error('the API counted nothing for any organisation while GitHub’s pages show activity (can the token read my contributions?)');
  // An answer with no repositories in any list at all means the token saw none of my contributions
  // (a whole year with none would also read this way; the last good cards then stay up).
  const lists = ['commitContributionsByRepository', 'issueContributionsByRepository', 'pullRequestReviewContributionsByRepository', 'pullRequestContributionsByRepository'];
  if (lists.every((k) => collection[k].length === 0)) throw new Error('the API returned no contributions at all (can the token read my contributions?)');
  // A page with no cross, or one that's all 0% while the API counts something (say, all of Mozilla's
  // was in mozmeao), falls back to the API's shares, so a card with numbers never has an empty cross.
  const fellBack = [];
  const files = ORGS.map((org, i) => {
    const t = cardTotals(org, totals);
    const counted = t.commits + t.prs + t.issues + t.reviews > 0;
    const usable = shares[i] && (KINDS.some(({ key }) => shares[i][key] > 0) || !counted);
    if (!usable) fellBack.push(org.login);
    return [cardName(org.login), orgCard(org, t, fontB64, usable ? shares[i] : undefined, glintB64)];
  });
  if (fellBack.length) console.log(`::warning::no usable cross on GitHub's page for ${fellBack.join(', ')}; ${fellBack.length === 1 ? 'that card is' : 'those cards are'} shaped from the API's counts`);
  return { files, said: `${ORGS.length} organisation cards` };
}

async function main(dist = process.argv[2], last = process.argv[3]) {
  if (!dist) throw new Error('usage: node activity.js <dist dir> [<last good dir>]');
  const fontB64 = fs.readFileSync(path.join(__dirname, 'fredoka-latin.woff2')).toString('base64');
  const capFile = path.join(__dirname, 'emoji-gradcap.png');
  // Like the cap, a missing glint never stops the pictures; unlike the cap, it turns the run red (below).
  const glintFile = path.join(__dirname, 'glint.png');
  const art = {
    cap: fs.existsSync(capFile) ? fs.readFileSync(capFile).toString('base64') : null,
    glint: fs.existsSync(glintFile) ? fs.readFileSync(glintFile).toString('base64') : null,
  };
  fs.mkdirSync(path.join(dist, 'orgs'), { recursive: true });
  const halves = [
    ['the cross', OVERVIEW.map((f) => f.name), () => drawOverview(fontB64, art)],
    ['the cards', ORGS.map((o) => cardName(o.login)), () => drawCards(fontB64, art.glint)],
  ];
  // Side by side: they read different things, so neither waits on the other (or on its put-back).
  const results = await Promise.all(halves.map(async ([what, names, run]) => {
    try {
      const { files, said } = await run();
      for (const [name, svg] of files) fs.writeFileSync(path.join(dist, name), svg);   // the half is drawn whole before any of it is written
      return { said: `${what} drawn: ${said}` };
    } catch (e) {
      const kept = await keepLastGood(dist, last, { names });
      return { problem: `${what}: ${e.message} (last good put back: ${kept.length ? kept.join(', ') : 'none'})` };
    }
  }));
  for (const { said } of results) if (said) console.log(said);
  const problems = results.filter((r) => r.problem).map((r) => r.problem);
  if (!art.glint) problems.push('glint.png not found, so the pictures went up without their glints');
  if (problems.length) throw new Error(problems.join('\n'));
}

async function keepMode(dist = process.argv[3], last = process.argv[4]) {
  const kept = await keepLastGood(dist, last, { onlyMissing: true });
  console.log(`last good activity pictures put back: ${kept.length ? kept.join(', ') : 'none'}`);
}

if (require.main === module) {
  const { annotate } = require('./frame.js');
  if (process.argv[2] === '--keep') keepMode().catch((e) => console.error(`::warning::${annotate(e.message)}`));
  else main().catch((e) => { console.error(`::error::${annotate(e.message)}`); process.exit(1); });
}

module.exports = { parseOverview, orgTotals, cardTotals, overview, orgCard, points, PANEL, keepLastGood, keepMode, isOverview, isCard, ORGS, KINDS, FILES, main };
