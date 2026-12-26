// 효니의 책장: 공개 화면은 data/public.json(책·인스타 서평), 주인 로그인 뒤에는 비공개 기록을 겹쳐 보여 주고 고칠 수 있다.
import * as remote from './fb.js';
import * as local from './local.js';
import { hasText, suggest, wordStats } from './guess.js';
import { spineColor, SAMPLE_COVERS } from './spine.js';
import { buildWordIndex, layoutGraph, narrowIndex, relatedWords, wordDoc, wordGraph, WORD_KINDS } from './words.js';
import { pickTheme, authorTheme, firstAuthorOf, sameBook } from './kdc.js';
import { mergePlan, undoPlan, dupCount, movedCounts, seriesPair } from './merge.js';
import { seriesGroups, seriesIndex, keepTogether, seriesKey } from './series.js';
import { bareTitle, relayChain, SRC_NAME, pickSource, needNext, judgeFill, fillGroup, FILL_GROUPS, titleDiffers } from './fill-tool.js';
import { coverNorm, spineFit, splitTargets, triedWhy, spineResult, groupResults, triedPatch, triedClear, pickedSpines } from './spine-tool.js';
import { isbnQuery, sameIsbn, mergeLines, loanGuess, fitSize, seeError } from './photo.js';
import { isReading, isNotRead, readState, countsRead, canMarkReading, canMarkNot, settleRecs, setReading, hasDoneRec, lastUnreadAt, readingPatch } from './reading.js';
import { activeMonths, monthStats, monthVoice, nextBooks, prevMonth, nextMonth, daysIn, monthQuestions, yearStats, yearVoice } from './month.js';
import { goalCandidates, goalProgress, goalLabel, goalBadge, goalLine, pickGoals, parseGoal } from './goals.js';

const LOCAL = document.documentElement.dataset.mode === 'local'; // 범용판(/my/): 로그인 없이 기기에 저장
const fb = LOCAL ? local : remote;
const DEMO = !LOCAL && new URLSearchParams(location.search).get('demo') === '1'; // 시험용: 가짜 기록으로 주인 화면, 저장은 메모리에만
const KINDS = [['book','책'],['reading','읽는 중'],['film','영화·드라마'],['show','전시·공연'],['trip','여행'],['other','다른 글'],['wishlist','읽을 목록'],['all','전체']];
const THEMES = [['소설','소설'],['에세이','에세이'],['역사','역사'],['철학','철학'],['사회·정치','사회정치'],['여성','여성'],['과학·환경','과학환경'],['사랑·관계','사랑관계'],['죽음·상실','죽음상실'],['일·노동','일노동'],['교육','교육'],['법','법'],['SF·판타지','SF판타지'],['여행','여행'],['예술','예술'],['시','시'],['심리','심리'],['인문','인문'],['청소년·그림책','청소년그림책'],['경제·자기계발','경제자기계발'],['기타','기타']];
const POST_KINDS = [['review','서평'],['etc','결산·일상'],['blog','블로그'],['all','전체']];
const PAGE = 24;
const $ = (id) => document.getElementById(id);
const el = (tag, props, ...kids) => { const n = Object.assign(document.createElement(tag), props || {}); kids.flat(Infinity).forEach((k) => { if (k != null) n.append(k); }); return n; };
const themeVar = (t) => { const f = THEMES.find((x) => x[0] === t); return `var(--t-${f ? f[1] : '없음'})`; };
const hash = (s) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7);
const today = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const validCode = (c) => /^[A-Za-z0-9_-]{5,}$/.test(c);
const igUrl = (c) => `https://www.instagram.com/p/${c}/`;

const S = { kind:'book', theme:'', q:'', hideUnknown:true, onlyIg:false, onlyMe:false, pKind:'review', pq:'', pShown:PAGE, owner:false, user:null, view:'shelf', lf:'all', lq:'', ls:'theme', cur:null, lastWhere:'', order:'new', ry:'', drill:'', drillN:20, rOpen:'', rMore:[], voice:0, rm:'', rq:0, rqm:'', rt:'sum', gshift:0 };
const D = { pub:null, blog:[], spines:{}, y24:{}, y24miss:{}, works:new Map(), posts:[], byWork:new Map(), priv:{}, lib:[], moved:new Map() };
// 합쳐서 빠진 책의 id를 남긴 책의 id로 바꾼다. 서평·서재 연결을 고쳐 쓰지 않아 되돌리기가 쉽다
// 찾기: 띄어쓰기와 문장부호를 무시하고, 여러 낱말은 순서와 상관없이 모두 들어 있으면 찾는다
const squeeze = (s) => (s || '').replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase();
const hasAll = (hay, q) => { const terms = (q || '').split(/\s+/).map(squeeze).filter(Boolean); return terms.length ? terms.every((t) => hay.includes(t)) : !(q || '').trim(); }; // 문장부호만 적으면 아무것도 안 찾는다
// 그래도 없을 때만 쓰는 찾기: 제목에 글자 순서만 맞으면 찾는다(«레슨케미» → 레슨 인 케미스트리). 짧은 말은 엉뚱한 책까지 잡으니 세 글자부터
const titleInOrder = (w, q) => { const s = squeeze(q); if (s.length < 3) return false; let i = 0; for (const c of squeeze(w.t)) if (c === s[i]) i++; return i === s.length; };
const movedTo = (id) => { let n = 0; while (D.moved.has(id) && n++ < 9) id = D.moved.get(id); return id; };
const VIEWS = ['shelf', 'library', 'want', 'posts', 'recap'];
const LIB_KINDS = [['all','전체'],['own','소장'],['out','빌려준 책'],['in','빌려 온 책'],['unread','아직 안 읽음']];
const DEFAULT_WHERE = '내 책장';
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.edition === 'eink'; // 이북리더기 에디션은 움직임을 끈다

/* ---------- 데이터 ---------- */
function rebuild() {
  const works = new Map();
  (D.pub.books || []).forEach((b) => works.set(b.id, { recs:[], notes:[], known:true, th:[], ...b, pub:true }));
  if (S.owner) Object.entries(D.priv.works || {}).forEach(([id, w]) => {
    const pub = works.get(id) || {};
    const m = { recs:[], notes:[], ...pub, ...w, id, th:w.th || (DEMO ? pub.th : []) || [], y:w.y || pub.y || '', fd:w.fd || pub.fd || '' };
    if (w.ser === undefined) delete m.ser; // 시리즈 손으로 고치기도 비공개 칸이 정한다(지운 값을 공개본이 되살리지 않게, 2026-11-15 검토자 재현)
    if (w.face === undefined) delete m.face; // 표지로 세우기(2026-12-26)도 비공개 칸이 정한다(«자동으로»가 공개본의 옛 값에 덮이지 않게)
    if (w.st === undefined) delete m.st; // 읽기 상태는 비공개 칸이 정한다. 공개본의 st('reading'·'not', tools/publish.js가 만듦)가 주인이 바꾼 상태를 덮지 않게(2026-11-15)
    works.set(id, m);
  });
  D.moved = new Map();
  for (const [id, w] of works) { w.recs = w.recs || []; w.notes = w.notes || []; w.archived = w.archived || []; w.marks = w.marks || []; w.th = w.th || []; if (w.del) { if (w.into) D.moved.set(id, w.into); works.delete(id); } }
  // 공개본의 옮김 표(tools/publish.js). 주인이 되돌려 다시 살아난 책은 따르지 않는다
  Object.entries(D.pub.moved || {}).forEach(([from, to]) => { if (!works.has(from) && !D.moved.has(from)) D.moved.set(from, to); });
  const posts = new Map((D.pub.posts || []).map((p) => [p.c, { ...p, w:p.w || [] }]));
  if (S.owner) {
    Object.values(D.priv.igAdded || {}).forEach((p) => posts.set(p.c, { ...p, w:p.w || [] }));
    Object.entries(D.priv.igLinks || {}).forEach(([c, l]) => { const p = posts.get(c); if (p) { p.w = l.w || []; if (l.k) p.k = l.k; } });
  }
  D.blog.forEach((p) => posts.set(p.c, { ...p, w:p.w || [], blog:true })); // 티스토리 글은 data/blog.json에서만 온다
  D.works = works;
  posts.forEach((p) => { p.w = [...new Set(p.w.map(movedTo))].filter((id) => works.has(id)); if (!p.w.length && p.k === 'review') p.k = 'etc'; });
  D.posts = [...posts.values()].sort((a, b) => b.d.localeCompare(a.d));
  D.byWork = new Map();
  D.posts.forEach((p) => p.w.forEach((id) => { if (!D.byWork.has(id)) D.byWork.set(id, []); D.byWork.get(id).push(p); }));
  works.forEach((w) => {
    const rv = D.byWork.get(w.id) || [];
    if (!w.pub && !w.notes.length && w.archived.length && !w.marks.length && !w.recs.length && !rv.length) { works.delete(w.id); return; } // 메모를 다 보관해 글이 없는 칸은 책장에서 뺀다. 되돌리면 다시 꽂힌다(tools/publish.js와 같은 기준)
    w.nameHay = squeeze([w.t, w.a, w.p].filter(Boolean).join(' '));
    w.hay = squeeze([w.t, w.a, w.p, typeof w.ser === 'string' ? w.ser : '', ...w.notes.flatMap((n) => [n.l, n.b]), ...w.recs.flatMap((r) => [r.l, r.b]), ...w.marks.flatMap((m) => [m.q, m.why]), ...rv.map((p) => p.x)].filter(Boolean).join(' '));
    if (!w.y) { const d = [...w.recs.map((r) => r.d), ...w.notes.map((n) => n.d), ...rv.map((p) => p.d)].filter(Boolean).sort()[0]; if (d) w.y = d.slice(0, 4); }
    if (!w.fd) w.fd = [...w.recs.map((r) => r.d), ...w.notes.map((n) => n.d), ...rv.map((p) => p.d)].filter(Boolean).sort()[0] || '';
    // 책장의 달 묶음에 쓰는 날짜: 그해의 읽은 기록 → 처음 날짜 → 메모 → 서평 → 읽다 멈춘 기록 순으로 먼저 있는 것
    const inYear = (ds) => ds.filter((d) => d && d.length >= 7 && d.slice(0, 4) === w.y).sort()[0];
    w.md = inYear(w.recs.filter((r) => r.st !== 'unread').map((r) => r.d)) || inYear([w.fd]) || inYear(w.notes.map((n) => n.d)) || inYear(rv.map((p) => p.d)) || inYear(w.recs.map((r) => r.d)) || '';
  });
  D.posts.forEach((p) => { p.hay = squeeze([p.x, p.t, ...p.w.map((id) => { const w = works.get(id); return w ? titleOf(w) : ''; })].filter(Boolean).join(' ')); });
  // 내 서재는 비공개 칸(library)에만 있다. 읽은 책과는 w로 이어질 뿐 섞지 않는다
  D.lib = S.owner ? Object.entries(D.priv.library || {}).map(([id, v]) => ({ ...v, id, w:v.w ? movedTo(v.w) : '', st:v.st || 'own', loans:v.loans || [], th:v.th || [] })) : [];
  D.series = seriesIndex(seriesGroups([...works.values()])); // 시리즈 묶음(2026-11-15, js/series.js). 권마다 따로인 책을 이어 주는 표시일 뿐
}
const titleOf = (w) => w.t || { book:'제목 미확인 책', film:'제목 미확인 영화', show:'제목 미확인 공연', trip:'여행 기록', other:'제목 없는 글', wishlist:'읽을 목록' }[w.k] || '제목 없음';
const reviewsOf = (w) => D.byWork.get(w.id) || [];
// 나만 보기: 직접 정한 값이 먼저다. 정한 적 없으면 책·영화가 아닌 칸(여행·공연·다른 글·읽을 목록)은 나만 본다. tools/publish.js와 같은 기준
const isOnlyMe = (w) => w.only === undefined ? !['book','film'].includes(w.k || 'book') : !!w.only;
const showsOnlyMe = (w) => S.owner && !LOCAL && isOnlyMe(w);
const list = () => [...D.works.values()];
// 다 읽은 기록이 없고 미완독·읽는 중 표시가 있는 책. 공개 화면은 public.json의 st로 안다
const inShelfKind = (w, k) => k === 'all' || (k === 'reading' ? isReading(w) : w.k === k && !(k === 'book' && isReading(w)));

/* ---------- 책장 ---------- */
const isHidden = (w) => S.hideUnknown && !w.known && ['book','film','show'].includes(w.k);
function matches(w, loose) {
  if (!inShelfKind(w, S.kind)) return false;
  if (S.theme && !w.th.includes(S.theme)) return false;
  if (S.onlyIg && !reviewsOf(w).length) return false;
  if (S.onlyMe && !showsOnlyMe(w)) return false;
  if (isHidden(w) && !S.q && !S.onlyMe) return false; // 찾을 때는 숨긴 기록까지 찾아 준다
  if (S.q && !(loose ? titleInOrder(w, S.q) : hasAll(w.hay, S.q))) return false;
  return true;
}
function chips() {
  const all = list().filter((w) => !isHidden(w));
  $('onlyIg').setAttribute('aria-pressed', S.onlyIg);
  $('showUnknown').setAttribute('aria-pressed', !S.hideUnknown);
  if ($('onlyMe')) { $('onlyMe').setAttribute('aria-pressed', S.onlyMe); $('onlyMe').textContent = `나만 보기 ${list().filter(showsOnlyMe).length}`; }
  const count = (k) => all.filter((w) => inShelfKind(w, k)).length;
  const kinds = KINDS.filter(([k]) => k === 'all' ? false : count(k));
  const rows = kinds.length > 1 ? [...kinds, ['all','전체']] : [];
  $('kinds').replaceChildren(...rows.map(([k, label]) => {
    const b = el('button', { className:'chip', type:'button', textContent:`${label} ${count(k)}` });
    b.setAttribute('aria-pressed', S.kind === k);
    b.onclick = () => { S.kind = k; renderShelf(); };
    return b;
  }));
  const used = new Set(all.flatMap((w) => w.th));
  $('themes').replaceChildren(...[['', '주제 전체']].concat(THEMES.filter(([t]) => used.has(t))).map(([t]) => {
    const b = el('button', { className:'chip', type:'button' });
    if (t) { const sw = el('span', { className:'sw' }); sw.style.background = themeVar(t); b.append(sw, t); } else b.textContent = '주제 전체';
    b.setAttribute('aria-pressed', S.theme === t);
    b.onclick = () => { S.theme = S.theme === t ? '' : t; renderShelf(); };
    return b;
  }));
  foldSummary();
}
const SHORT_LATIN = /(?<![0-9A-Za-z])([0-9A-Za-z]{1,2})(?![0-9A-Za-z])/;
const spineText = (label) => el('span', {}, label.split(SHORT_LATIN).map((x, i) => (i % 2 ? el('i', { className:'tcy', textContent:x }) : x)));
// 책등 줄 4가지와 자세는 책 id로 정해 새로고침해도 같다
const LINES = ['ln-t1', 'ln-t2', 'ln-b1', 'ln-n'];
const lineOf = (id) => LINES[Math.abs(hash('line' + id)) % 4];
// 책 꺼내기: 누른 책이 선반에서 살짝 빠져나온 뒤 책 창이 펼쳐진다(움직임 끔·이북리더기면 바로 연다)
function pullOut(b, go) {
  if (calm()) { go(); return; }
  if (b._pull) return; // 빠르게 두 번 눌러도 한 번만 연다
  b.classList.add('pull');
  if (b.animate) b.animate([
    { translate:'0 0', scale:'1' },
    { translate:'0 -22px', scale:'1.04', boxShadow:'4px 10px 14px -4px rgba(0,0,0,.35)', offset:.28 },
    { translate:'0 0', scale:'1' },
  ], { duration:600, easing:'cubic-bezier(.3,.7,.3,1)' });
  b._pull = setTimeout(() => { b._pull = 0; go(); }, 170);
  setTimeout(() => b.classList.remove('pull'), 620);
}
const spineMark = (w) => (w.guess ? '추정' : isReading(w) ? '미완' : isNotRead(w) ? '안읽음' : showsOnlyMe(w) ? '나만' : ''); // 안읽음(2026-11-15)은 세 글자라 책등 높이 계산(markH)이 글자 수를 본다
// 책등 색(2026-11-14): data/spines.json의 [바탕, 글자, 강조]는 tools/cover-colors.js가 표지에서 뽑았다. 글자는 바탕과 대비 4.5 이상.
// 색이 없는 책(표지를 못 찾음·범용판)은 예전처럼 주제 색 바탕이고, 색이 있는 책은 주제 색을 아래 작은 띠로 남긴다
const coverColors = (w) => (!LOCAL && w && (w.k || 'book') === 'book' && D.spines[w.id]) || null;
// 칠하는 색은 표지 색 그대로가 아니라 고른 색 에디션의 범위로 옮긴 색이다(js/spine.js). 에디션이나 밝은·어두운 화면이 바뀌면 repaintSpines가 다시 칠한다
const isDark = () => { const m = /(\d+)\D+(\d+)\D+(\d+)/.exec(getComputedStyle(document.body).backgroundColor); return !!m && (+m[1] * 0.299 + +m[2] * 0.587 + +m[3] * 0.114) < 110; };
function tintSpine(b, id, c, dark = isDark()) {
  const p = spineColor(c, document.documentElement.dataset.edition || 'base', dark, hash('tone' + id));
  b.dataset.cid = id;
  b.style.backgroundColor = p.bg; b.style.color = p.ink;
  b.style.setProperty('--ln', p.ln);
  // 표지 색 조각: 표지를 위에서 아래로 훑은 색을 책등 전체에 깐다(칸 사이만 살짝 번지게). 눕힌 책은 왼쪽에서 오른쪽으로.
  // 종이 결(가로 줄무늬)은 css 규칙이 인라인에 덮이므로 여기서 함께 깐다. 이북리더기는 css가 !important로 지운다
  const n = p.stops.length, lie = b.classList.contains('lie');
  const strip = n ? `linear-gradient(to ${lie ? 'right' : 'bottom'},${p.stops.map((c, i) => `${c} ${(i / n * 100 + (i ? 2.5 : 0)).toFixed(1)}% ${((i + 1) / n * 100 - (i < n - 1 ? 2.5 : 0)).toFixed(1)}%`).join(',')})` : '';
  b.style.backgroundImage = [lie ? '' : 'repeating-linear-gradient(to bottom,rgba(0,0,0,.025) 0 1px,transparent 1px 3px)', strip].filter(Boolean).join(',');
}
function repaintSpines() {
  const dark = isDark();
  document.querySelectorAll('.spine.cov[data-cid]').forEach((b) => { const c = D.spines[b.dataset.cid]; if (c) tintSpine(b, b.dataset.cid, c, dark); });
}
function paintSpine(b, w) {
  const c = coverColors(w);
  if (!c) { b.style.backgroundColor = themeVar(w.th[0]); return null; } // background 대신 색만(css의 결·그늘 background-image가 덧입혀진다)
  b.classList.add('cov');
  tintSpine(b, w.id, c);
  if (w.th[0]) { const band = el('b', { className:'band' }); band.style.background = themeVar(w.th[0]); b.append(band); }
  return c;
}
// 실물 책등(2026-11-14, 효니 결정): data/y24.json의 y[id]=[예스24 상품 번호, 책등 그림 가로/세로, 실물 키 mm(모르면 0)].
// 그림은 저장하지 않고 볼 때 예스24에서 불러온다. 받는 동안·못 받으면 아래에 깐 색 책등이 보인다.
// 주인이 책 창에서 고른 판은 works/{id}.y24: [번호, 비율] = 이 판, 0 = 색 책등, 1 = 자동(y24.json). publish.js가 배열·0만 공개본에 옮긴다
const SPINE_VIEW_KEY = LOCAL ? 'myshelf-spineview' : 'shelf-spineview';
let spineView = 'real';
try { if (localStorage.getItem(SPINE_VIEW_KEY) === 'color') spineView = 'color'; } catch (e) {}
// L은 세로 400px·약 3KB, XL은 1200px·약 20KB(2026-11-14 실측). 책등은 198px까지라 화면 배율 2 이하는 L로 충분하다
const Y24_IMG = (no) => `https://image.yes24.com/goods/${no}/SIDE/${(window.devicePixelRatio || 1) > 2 ? 'XL' : 'L'}`;
// «이미지 없음» 그림은 L 280x400·XL 420x600이라 비율로 거른다(책등은 0.02~0.35)
const notSpine = (img) => { const r = img.naturalWidth / img.naturalHeight; return !(r >= 0.02 && r <= 0.35); };
function realOf(w) {
  if (!w || !w.id || (w.k || 'book') !== 'book') return null; // 범용판도(2026-11-14): 책 찾기로 꽂을 때 저장한 works/{id}.y24만 쓴다(y24.json은 효니 책장 것)
  const base = D.y24[w.id];
  if (Array.isArray(w.y24)) { const [no, r] = w.y24; return /^\d+$/.test(String(no)) && r > 0 ? { no:String(no), r:+r, mh:base && String(base[0]) === String(no) ? base[2] : 0, own:true } : null; }
  if (w.y24 === 0) return null;
  return base ? { no:String(base[0]), r:+base[1], mh:+base[2] || 0 } : null;
}
const realView = () => spineView === 'real' && document.documentElement.dataset.edition !== 'eink';
const useReal = (w) => (realView() ? realOf(w) : null);
// 실물 책등 보기의 색 책등(2026-11-14, 효니 쪽지 «사진 있는 거랑 없는 거랑 굵기 달라서 이상함»): 사진 책등은 실제 비율이라 대부분 14~19px인데
// 색 책등은 37~83px이었다. 실물 책등 보기에서는 색 책등(사진이 없거나 못 받은 책)도 실제 책처럼 키 195~240mm·두께 키의 6~12%로 그리고 제목은 한 줄로 줄인다
const thinColor = (w) => realView() && (w.k || 'book') === 'book';
const thinSize = (w) => { const h = realH(195 + Math.abs(hash('mh' + w.id)) % 46); return { h, wd:Math.max(18, Math.round(h * (0.06 + Math.abs(hash('thick' + w.id)) % 7 * 0.01))) }; };
// 키: 실물 265mm 이상이면 선반 끝(198px), 모르면 210mm로. 폭은 그림 비율 그대로라 두께가 저절로 들어간다
const realH = (mh) => Math.max(120, Math.min(198, Math.round((mh || 210) * 198 / 265)));
let rebalanceTimer;
function addRealImg(b, real, colorW, colorH) {
  b.classList.add('real');
  const img = el('img', { className:'real-img', alt:'', decoding:'async', loading:'lazy' });
  img.referrerPolicy = 'no-referrer';
  const back = () => { // 못 받으면 원래 키·폭의 색 책등으로 돌리고 줄을 다시 고른다
    img.remove(); b.classList.remove('real', 'real-on'); b.style.width = colorW + 'px'; b.style.height = colorH + 'px';
    clearTimeout(rebalanceTimer); rebalanceTimer = setTimeout(() => { if (S.view === 'shelf') balanceRacks(); }, 300);
  };
  img.onload = () => { if (notSpine(img)) back(); else b.classList.add('real-on'); };
  img.onerror = back;
  img.src = Y24_IMG(real.no);
  b.append(img);
}
// 출판사: 책등 아래쪽에 작게(실제 책처럼). 괄호·«출판사» 꼬리를 떼고 다섯 글자까지
const pubShort = (p) => { const s = String(p || '').replace(/\(.*?\)|\[.*?\]/g, '').replace(/\s*(출판사|출판|주식회사|㈜|\(주\))\s*/g, '').trim(); return s.length > 5 ? s.slice(0, 5) : s; };
// 눕혀 쌓은 책: 가로 제목 22px, 폭은 제목 길이로만 정한다. 서평 막대는 오른쪽 끝, ×n은 제목 오른쪽
function lyingSpine(w) {
  const rv = reviewsOf(w), items = w.notes.length + w.recs.length + rv.length;
  const full = titleOf(w), mark = spineMark(w);
  const raw = w.t || (w.notes[0] || {}).l || (w.recs[0] || {}).l || full;
  const label = raw.length > 24 ? raw.slice(0, 23) + '…' : raw;
  const wd = Math.max(70, Math.min(130, 32 + label.length * 10));
  const b = el('button', { type:'button', className:'spine lie' + (w.known ? '' : ' unknown') + (rv.length ? ' has-ig' : '') });
  b.style.width = wd + 'px';
  b.append(el('span', { textContent:label }));
  if (coverColors(w)) { b.classList.add('cov'); tintSpine(b, w.id, coverColors(w)); }
  else b.style.backgroundColor = themeVar(w.th[0]);
  if (mark) b.append(el('i', { textContent:mark }));
  if (items > 1) b.append(el('i', { textContent:'×' + items }));
  b.setAttribute('aria-label', full + (w.a ? ', ' + w.a : '') + ', 글 ' + rv.length + '개' + (showsOnlyMe(w) ? ', 나만 보기' : ''));
  b.onclick = () => pullOut(b, () => openBook(w.id, b));
  return b;
}
function spine(w, pose) {
  const rv = reviewsOf(w), items = w.notes.length + w.recs.length + rv.length;
  const full = titleOf(w), multi = items > 1;
  const raw = w.t || (w.notes[0] || {}).l || (w.recs[0] || {}).l || full;
  const mark = spineMark(w);
  const thin = thinColor(w) ? thinSize(w) : null;
  // 얇은 색 책등은 한 줄(글자 약 12px)에 들어가는 만큼만: 위아래 여백·×n·추정 표시·주제 띠 자리를 빼고 남은 높이
  const markH = mark ? Math.max(16, mark.length * 8) : 0; // 표시 글자(두 글자, «안읽음»은 세 글자) 높이
  const room = thin ? Math.max(3, Math.floor((thin.h - 22 - (multi ? 16 : 0) - markH) / 12)) : 24;
  const label = raw.length > room ? raw.slice(0, room - 1) + '…' : raw;
  const cols = thin ? 1 : label.length <= 8 ? 1 : label.length <= 16 ? 2 : 3;
  const len = rv.reduce((a, p) => a + p.x.length, 0) + w.notes.reduce((a, n) => a + (n.len || 0), 0);
  let h = Math.min(198, (cols > 1 ? 150 : 124) + Math.min(36, Math.round(Math.sqrt(len) * .8)) + (multi ? 22 : 0) + (mark ? markH + 2 : 0));
  // 출판사 자리: 제목 글자 높이(한 줄 약 13.5px)+위아래 여백+출판사 글자(약 10.5px)+띠. 198px 안에 다 들어갈 때만 넣고 그만큼 책을 키운다
  const pub = coverColors(w) && !mark && !thin ? pubShort(w.p) : '';
  const pubH = pub ? pub.length * 10.5 + 18 : 0;
  const need = Math.ceil(Math.ceil(label.length / cols) * 13.5 + 16 + (multi ? 16 : 0) + pubH + 6);
  const real = useReal(w);
  const showPub = !real && pub && need <= 198;
  if (showPub) h = Math.max(h, need);
  if (thin) h = thin.h;
  const colorW = thin ? thin.wd : 18 + cols * 19 + Math.abs(hash(full + w.fd) % 9), colorH = h;
  if (real) h = realH(real.mh);
  const wd = real ? Math.max(14, Math.round(h * real.r)) : colorW;
  const b = el('button', { type:'button', className:'spine' + (thin ? ' thin' : '') + (w.known ? '' : ' unknown') + (multi ? ' multi' : '') + (mark ? ' guess' : '') + (rv.length ? ' has-ig' : '') + ' ' + lineOf(w.id) + (pose && pose.lean ? ' lean' : '') });
  b.style.height = h + 'px'; b.style.width = wd + 'px';
  let gap = 0;
  if (pose && pose.lean) { // 기대어 선다(2026-11-15 효니 쪽지 «받쳐 주는 책이 있어야 자연스러운데»): 왼쪽 아래 모서리가 축, 윗부분이 왼쪽에 선 책에 닿는다
    const tilt = 6 + Math.abs(hash('tilt' + w.id)) % 4, t = tilt * Math.PI / 180, hn = pose.lean; // hn = 왼쪽(받치는) 책 키
    b.style.setProperty('--tilt', -tilt + 'deg');
    // 받치는 책이 이 책보다 크면 이 책 위 모서리가 옆면에 닿고(h·sin), 작으면 받치는 책 윗면에 걸친다(hn·tan)
    gap = Math.max(2, Math.round(hn >= h * Math.cos(t) ? h * Math.sin(t) : hn * Math.tan(t)) - 1);
  }
  b.append(spineText(label));
  paintSpine(b, w);
  if (showPub) { b.classList.add('has-pub'); b.style.paddingBottom = Math.ceil(pubH) + 'px'; b.append(el('small', { className:'pub', textContent:pub })); }
  if (mark) b.append(el('i', { className:'est', textContent:mark }));
  if (multi) b.append(el('i', { className:'times', textContent:`×${items}` }));
  if (real) addRealImg(b, real, colorW, colorH);
  b.setAttribute('aria-label', `${full}${w.a ? ', ' + w.a : ''}, 글 ${rv.length}개${showsOnlyMe(w) ? ', 나만 보기' : ''}`);
  b.onclick = () => pullOut(b, () => openBook(w.id, b));
  const slot = el('div', { className:'slot' + (pose && pose.lean ? ' lean' : '') }, b);
  if (gap) slot.style.setProperty('--gap', gap + 'px');
  return slot;
}
// 표지로 세운 책(2026-12-26, 효니 «응 그러자» — 원목 책장): 효니 책장의 원목 책장·실물 책등 보기에서만. 표지는 책 창과 같은 예스24 그림을 볼 때 불러온다(저장 안 함).
// works/{id}.face = true 늘 표지로 / false 늘 책등으로 / 없음 자동(그 칸에서 밑줄 많은 순, 칸마다 1~2권)
const woodOn = () => !!document.documentElement.dataset.wood;
const phoneShelf = matchMedia('(max-width:599px)'); // css의 선반 1.25배와 같은 폭
const canFace = (w) => woodOn() && !!useReal(w);
const markCount = (w) => Math.max((w.marks || []).length, (w.qs || []).length);
function pickFaces(items) {
  const ok = items.filter(canFace), on = ok.filter((w) => w.face === true);
  const max = phoneShelf.matches || items.length < 10 ? 1 : 2;
  const auto = ok.filter((w) => typeof w.face !== 'boolean' && (!spineMark(w) || isReading(w)))
    .sort((a, b) => markCount(b) - markCount(a) || reviewsOf(b).length - reviewsOf(a).length || a.id.localeCompare(b.id));
  return new Set([...on, ...auto.slice(0, Math.max(0, max - on.length))]);
}
function faceBook(w, height) {
  const real = realOf(w), h = height || realH(real.mh), rv = reviewsOf(w), full = titleOf(w), only = showsOnlyMe(w), mark = isReading(w) ? (only ? '나만' : '') : spineMark(w);
  const b = el('button', { type:'button', className:'face' + (rv.length ? ' has-ig' : '') }, el('span', { textContent:w.t || full }));
  b.style.height = h + 'px'; b.style.width = Math.round(h * 0.69) + 'px';
  const c = coverColors(w); // 그림을 받는 동안·못 받으면 표지 색 바탕에 제목
  if (c) { const p = spineColor(c, 'base', isDark(), hash('tone' + w.id)); b.style.backgroundColor = p.bg; b.style.color = p.ink; } else { b.style.backgroundColor = themeVar(w.th[0]); b.style.color = 'var(--ink)'; }
  const img = el('img', { alt:'', decoding:'async', loading:'lazy' });
  img.referrerPolicy = 'no-referrer';
  img.onload = () => {
    b.classList.add('on');
    const wd = Math.round(h * Math.max(0.5, Math.min(1, img.naturalWidth / img.naturalHeight))); // 좁은 시집·네모난 그림책도 안 잘리게
    if (Math.abs(wd - parseFloat(b.style.width)) < 3) return;
    b.style.width = wd + 'px';
    clearTimeout(rebalanceTimer); rebalanceTimer = setTimeout(() => { if (S.view === 'shelf') balanceRacks(); }, 300);
  };
  img.onerror = () => img.remove();
  img.src = Y24_COVER(real.no);
  b.append(img);
  if (mark) b.append(el('i', { textContent:mark }));
  b.setAttribute('aria-label', `${full}${w.a ? ', ' + w.a : ''}, 글 ${rv.length}개${only ? ', 나만 보기' : ''}`);
  b.onclick = () => pullOut(b, () => openBook(w.id, b));
  return el('div', { className:'slot facing' }, b);
}
// 맨 위 «읽는 중» 칸: 최근에 읽던 책 몇 권만 표지로. 나머지는 «모두 보기»(읽는 중 종류)로 간다
function readingShelf() {
  if (!woodOn() || spineView !== 'real' || S.kind !== 'book' || S.q || S.theme || S.onlyIg || S.onlyMe) return null;
  const all = list().filter((w) => inShelfKind(w, 'reading') && !isHidden(w));
  const key = (w) => `${w.y || ''} ${w.md || w.fd || ''}`;
  const top = all.filter((w) => canFace(w) && w.face !== false).sort((a, b) => key(b).localeCompare(key(a))).slice(0, phoneShelf.matches ? 3 : 5);
  if (!top.length) return null;
  const more = el('button', { className:'copy', type:'button', textContent:`${all.length}권 모두 보기` });
  more.onclick = () => { S.kind = 'reading'; renderShelf(); const first = $('kinds').querySelector('[aria-pressed="true"]'); if (first) first.focus({ preventScroll:true }); };
  return el('section', { className:'shelf now' }, el('div', { className:'shelf-head' }, el('h2', { textContent:'읽는 중' }), all.length > top.length ? more : null),
    el('div', { className:'months' }, el('div', { className:'month' }, el('div', { className:'rack' }, top.map((w) => faceBook(w, phoneShelf.matches ? 90 : 172))))));
}
phoneShelf.addEventListener('change', () => { if (woodOn() && D.works.size) renderShelf(); }); // 폭이 바뀌면 세우는 권수도 바뀐다

// 선반 끝: 책이 8권 이상이면 2~3권을 눕혀 쌓고(선반당 한 번), 그 앞에 기대어 선 책을 둔다. 기댄 책과 눕힌 책은 합쳐 3권을 넘기지 않는다
function shelfBooks(items) {
  const n = items.length;
  if (n < 4) return items.map((w) => spine(w));
  const seed = Math.abs(hash('end' + items[n - 1].id));
  const lie = n >= 8 && seed % 3 ? (n >= 14 && seed % 2 ? 3 : 2) : 0;
  // 기댄 책은 한 권만, 왼쪽에 선 책에 기댄다(2026-11-15). 받치는 책이 이 책 키의 55%보다 낮으면 기대지 않고 바로 세운다
  const lean = lie === 3 ? 0 : lie ? (seed >> 2) % 2 : 1;
  const out = items.slice(0, n - lie - lean).map((w) => spine(w));
  items.slice(n - lie - lean, n - lie).forEach((w) => {
    const prev = out[out.length - 1].firstChild, hn = parseFloat(prev.style.height) || 0;
    const me = spine(w), mh = parseFloat(me.firstChild.style.height) || 0;
    out.push(hn >= mh * 0.55 ? spine(w, { lean:hn }) : me);
  });
  if (lie) {
    out.push(el('div', { className:'slot pile' }, items.slice(n - lie).map((w) => {
      const b = lyingSpine(w);
      b.style.marginLeft = (Math.abs(hash('off' + w.id)) % 8 - 1) + 'px'; // -1~6px 어긋나게
      return b;
    })));
  }
  return out;
}
let io;
function watch(sel) {
  if (!('IntersectionObserver' in window)) { document.querySelectorAll(sel).forEach((n) => n.classList.add('show')); return; }
  io = io || new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('show'); io.unobserve(e.target); } }), { rootMargin:'0px 0px -5% 0px' });
  document.querySelectorAll(sel).forEach((n) => { if (!n.classList.contains('show')) io.observe(n); });
}
const NAMED_GROUP = '제목·저자 일치';
const ORDERS = [['new','최신순'],['old','오래된순']];
/* 접는 칸: 첫 화면에 책이 보이도록 주제·순서와 관리 도구를 접어 둔다. 펼친 상태는 기기별로 기억한다 */
const FOLD_KEY = LOCAL ? 'myshelf-fold' : 'shelf-fold';
const fold = { filters:false, tools:false, lib:false }; // lib: 내 서재 «관리»(2026-11-27)
try { (localStorage.getItem(FOLD_KEY) || '').split(',').forEach((k) => { if (k in fold) fold[k] = true; }); } catch (e) {}
function syncFold() {
  $('filterPanel').hidden = !fold.filters;
  $('toolsPanel').hidden = !(fold.tools && S.owner);
  if ($('libToolsPanel')) { $('libToolsPanel').hidden = !(fold.lib && S.owner); $('foldLibTools').setAttribute('aria-expanded', fold.lib); }
  $('foldFilters').setAttribute('aria-expanded', fold.filters);
  $('foldTools').setAttribute('aria-expanded', fold.tools);
}
function toggleFold(k) {
  fold[k] = !fold[k];
  try { localStorage.setItem(FOLD_KEY, Object.keys(fold).filter((x) => fold[x]).join(',')); } catch (e) {}
  syncFold();
}
function foldSummary() {
  const on = [S.theme, S.order === 'old' ? '오래된순' : '', S.onlyIg ? '서평 있는 책' : '', S.owner && !LOCAL && !S.hideUnknown ? '제목 미확인 포함' : '', S.onlyMe ? '나만 보기' : ''].filter(Boolean);
  $('foldLabel').textContent = on.length ? `주제·순서: ${on[0]}${on.length > 1 ? ` 외 ${on.length - 1}` : ''}` : '주제·순서';
  $('foldFilters').classList.toggle('on', on.length > 0);
}
const ORDER_KEY = LOCAL ? 'myshelf-order' : 'shelf-order';
try { if (localStorage.getItem(ORDER_KEY) === 'old') S.order = 'old'; } catch (e) {}
function syncOrder() {
  ['shelfSort', 'postSort'].filter($).forEach((id) => { [...$(id).children].forEach((b) => b.setAttribute('aria-pressed', b.dataset.order === S.order)); });
}
function setOrder(v) {
  if (S.order === v) return;
  S.order = v;
  try { localStorage.setItem(ORDER_KEY, v); } catch (e) {}
  syncOrder();
  renderShelf();
  renderPosts(true);
}
['shelfSort', 'postSort'].filter($).forEach((id) => {
  $(id).replaceChildren(...ORDERS.map(([v, label]) => {
    const b = el('button', { className:'chip', type:'button', textContent:label });
    b.dataset.order = v;
    b.onclick = () => setOrder(v);
    return b;
  }));
});
syncOrder();
// 그해 책을 달마다 나눈다. 달을 아는 책이 하나도 없는 해(공개 화면의 옛 책들)는 예전처럼 한 선반에 꽂는다
function yearBody(y, rows, unit) {
  const dir = S.order === 'old' ? 1 : -1;
  // 같은 선반(같은 달) 안의 같은 시리즈 권은 권 순서로 붙여 꽂는다(2026-11-15). 다른 달에 읽은 권은 읽은 달 그대로
  const rack = (items) => {
    const row = keepTogether(items.sort((a, b) => dir * (a.md || a.fd).localeCompare(b.md || b.fd)), D.series), faces = pickFaces(row);
    return el('div', { className:'rack' }, shelfBooks(row.filter((w) => !faces.has(w))), row.filter((w) => faces.has(w)).map((w) => faceBook(w)));
  };
  const months = {}, unknown = [];
  rows.forEach((w) => { const m = /^\d{4}$/.test(y) ? w.md.slice(0, 7) : ''; if (m) (months[m] = months[m] || []).push(w); else unknown.push(w); });
  const keys = Object.keys(months).sort((a, b) => dir * a.localeCompare(b));
  if (!keys.length) return woodOn() ? el('div', { className:'months' }, el('div', { className:'month' }, rack(rows))) : rack(rows);
  const part = (label, items) => el('div', { className:'month' }, el('div', { className:'month-head' }, el('h3', { textContent:label }), el('span', { textContent:`${items.length}${unit}` })), rack(items));
  return el('div', { className:'months' }, keys.map((m) => jumpMark(part(`${+m.slice(5)}월`, months[m]), m)), unknown.length ? part('달을 모르는 책', unknown) : null);
}
function renderShelf() {
  queueJump();
  chips();
  let rows = list().filter((w) => matches(w));
  const loose = !!S.q && !rows.length;
  if (loose) rows = list().filter((w) => matches(w, true));
  const unit = S.kind === 'film' ? '편' : '권';
  $('count').textContent = `${rows.length}${unit}`;
  const byYear = {};
  const named = new Set(S.q ? rows.filter((w) => hasAll(w.nameHay, S.q)) : []); // 서평·메모에만 나온 책에 묻히지 않게 제목·저자에 있는 책을 맨 위에 모은다
  const groupOf = (w) => loose ? '비슷한 제목' : (named.size &&named.size < rows.length && named.has(w) ? NAMED_GROUP : w.y || '날짜 없음');
  rows.forEach((w) => { (byYear[groupOf(w)] = byYear[groupOf(w)] || []).push(w); });
  const ys = Object.keys(byYear).sort((a, b) => (b === NAMED_GROUP) - (a === NAMED_GROUP) || (a === '날짜 없음') - (b === '날짜 없음') || (S.order === 'old' ? a.localeCompare(b) : b.localeCompare(a))); // 날짜 없는 칸은 맨 아래
  if (LOCAL && !D.works.size) {
    const first = el('button', { className:'btn', type:'button', textContent:'첫 책 꽂기' });
    first.onclick = () => openBookForm(null);
    $('shelves').replaceChildren(el('div', { className:'empty' }, el('div', { textContent:'아직 꽂은 책이 없어요. 가입은 필요 없고, 기록은 이 기기에만 남아요.' }), first));
    return;
  }
  if (!ys.length) {
    const reset = el('button', { className:'btn', type:'button', textContent:'조건 풀기' });
    reset.onclick = () => { Object.assign(S, { kind:'all', theme:'', q:'', hideUnknown:!S.owner, onlyIg:false, onlyMe:false }); $('q').value = ''; renderShelf(); };
    $('shelves').replaceChildren(el('div', { className:'empty' }, el('div', { textContent:'조건에 맞는 책이 없어요. 종류나 주제를 바꿔 보세요.' }), reset));
    return;
  }
  $('shelves').replaceChildren(...[readingShelf()].filter(Boolean), ...ys.map((y) => jumpMark(el('section', { className:'shelf' },
    el('div', { className:'shelf-head' }, el('h2', { textContent:y }), el('span', { textContent:`${byYear[y].length}${unit}` + ((n) => (n ? ` · 그중 안 읽음 ${n}` : ''))(byYear[y].filter(isNotRead).length) })), // 안 읽음(2026-11-15)은 책장에 꽂히되 머리글 «읽은 책» 수에서 빠지니 연도 머리글에 따로 적는다
    yearBody(y, byYear[y], unit)), y)));
  balanceRacks();
  if ($('y24Note')) $('y24Note').hidden = !(realView() && document.querySelector('#shelves .spine.real,#shelves .face')); // 예스24 이용약관 제6조 출처 표기
  watch('.shelf');
}
// 두 줄 넘게 꽂히는 칸: 아랫줄에 한두 권만 남지 않게, 줄 수는 그대로 두고 칸 폭을 줄여 줄마다 비슷하게 꽂는다(글의 줄 고르기와 같은 생각)
function balanceRacks() {
  const racks = [...$('shelves').querySelectorAll('.rack')], wood = woodOn();
  racks.forEach((r) => { r.style.maxWidth = ''; r.style.paddingRight = ''; });
  const leans = [...$('shelves').querySelectorAll('.slot.lean')];
  leans.forEach((s) => s.classList.remove('alone')); // 지난번에 바로 세운 책은 좁게 재지므로 풀고 잰다(2026-12-26 검토자 재현: 폰에서 줄이 하나 늘었다)
  const plan = racks.map((r) => {
    const ws = [...r.children].map((k) => k.getBoundingClientRect().width);
    if (ws.length < 3) return 0;
    const cs = getComputedStyle(r), side = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth);
    const inner = r.getBoundingClientRect().width - side;
    const rows = (W) => { let n = 1, x = 0; ws.forEach((w) => { if (x && x + w > W + 0.5) { n++; x = 0; } x += w; }); return n; };
    const R = rows(inner);
    if (R < 2) return 0;
    let lo = Math.max(...ws), hi = inner;
    while (hi - lo > 1) { const mid = (lo + hi) / 2; if (rows(mid) <= R) hi = mid; else lo = mid; }
    if (hi + 2 >= inner) return 0;
    return wood ? Math.floor(inner - hi - 1 + parseFloat(cs.paddingRight)) : Math.ceil(hi) + side + 1; // 원목 책장은 칸이 벽까지 차야 하니 폭 대신 오른쪽 여백을 늘린다
  });
  racks.forEach((r, i) => { if (plan[i]) r.style[wood ? 'paddingRight' : 'maxWidth'] = plan[i] + 'px'; });
  // 기댄 책이 줄의 맨 앞으로 넘어가면 받칠 책이 없으니 바로 세운다(창 폭이 바뀌면 다시 잰다)
  const setAlone = (list) => list.forEach((s) => { const p = s.previousElementSibling; s.classList.toggle('alone', !p || Math.abs(p.getBoundingClientRect().bottom - s.getBoundingClientRect().bottom) > 4); }); // 달 선반은 칸 키가 달라 아랫변으로 같은 줄인지 본다
  setAlone(leans);
  if (!wood) return;
  // 원목 책장은 표지가 줄 끝에 있어 폭이 조금만 달라도 혼자 밀린다. 여백을 준 뒤 줄이 늘었으면 그 칸은 여백을 버린다
  const lines = (r) => new Set([...r.children].map((k) => Math.round(k.getBoundingClientRect().bottom / 8))).size;
  const pads = racks.filter((r, i) => plan[i]), after = pads.map(lines);
  pads.forEach((r) => { r._pad = r.style.paddingRight; r.style.paddingRight = ''; });
  setAlone(leans);
  const free = pads.map(lines);
  pads.forEach((r, i) => { if (after[i] <= free[i]) r.style.paddingRight = r._pad; });
  setAlone(leans);
}
let rackTimer = 0, rackW = innerWidth;
window.addEventListener('resize', () => { if (innerWidth === rackW) return; rackW = innerWidth; clearTimeout(rackTimer); rackTimer = setTimeout(() => { if (S.view === 'shelf') balanceRacks(); }, 120); });

/* ---------- 바로 가기·맨 위로 ---------- */
const jumpMark = (n, label) => { n.dataset.jump = label; n.tabIndex = -1; return n; };
const jumpScope = () => (S.view === 'shelf' ? $('shelves') : S.view === 'library' ? $('cases') : S.view === 'posts' ? $('posts') : null);
const smooth = () => (calm() ? 'auto' : 'smooth');
const isMonthMark = (l) => /^\d{4}-\d{2}$/.test(l);
const yearOfMark = (l) => (isMonthMark(l) ? l.slice(0, 4) : l);
// 달은 옆으로 이어 꽂혀 한 줄에 여럿이다. 누른 칩이 그 줄의 다른 달로 바뀌어 보이지 않게, 직접 스크롤할 때까지 표시를 고정한다
let jumpPin = '';
['wheel', 'touchstart', 'keydown'].forEach((t) => window.addEventListener(t, () => { jumpPin = ''; }, { passive:true }));
function goJump(label) {
  const find = () => jumpScope().querySelector(`[data-jump="${CSS.escape(label)}"], [data-jump^="${CSS.escape(label)}-"]`);
  let target = find();
  if (!target && S.view === 'posts') { // 아직 안 펼친 해·달의 글이면 거기까지 펼친다
    const i = postRows().findIndex((p) => p.d.startsWith(label));
    if (i < 0) return;
    S.pShown = i + PAGE;
    renderPosts();
    target = find();
  }
  if (!target) return;
  jumpPin = label;
  target.scrollIntoView({ block:'start', behavior:smooth() });
  target.focus({ preventScroll:true });
}
// 연도(또는 서재 칸) → 그 안의 달. 책장은 연도·달별로 꽂혀 있고 서재는 칸별이다. 종류·주제는 이미 고르기 단추가 있다
function jumpGroups() {
  const scope = jumpScope();
  const marks = S.view === 'posts' ? postRows().map((p) => p.d.slice(0, 7)) : scope ? [...scope.querySelectorAll('[data-jump]')].map((n) => n.dataset.jump) : [];
  const groups = new Map();
  marks.forEach((l) => { const y = yearOfMark(l); if (!groups.has(y)) groups.set(y, []); if (isMonthMark(l) && !groups.get(y).includes(l)) groups.get(y).push(l); });
  return groups;
}
let jumpMap = new Map(), jumpYear = null;
// 지금 보는 해 바로 뒤에만 달을 펼쳐, 메뉴가 한 줄을 넘지 않게 한다
function drawJump(year) {
  jumpYear = year;
  const chip = (label, text, cls, aria) => {
    const b = el('button', { className:'chip' + (cls ? ' ' + cls : ''), type:'button', textContent:text });
    b.dataset.j = label;
    if (aria) b.setAttribute('aria-label', aria);
    b.onclick = () => goJump(label);
    return b;
  };
  $('jump').replaceChildren(...[...jumpMap.entries()].flatMap(([y, months]) => [chip(y, y), ...(y === year ? months.map((m) => chip(m, `${+m.slice(5)}월`, 'jm', `${m.slice(0, 4)}년 ${+m.slice(5)}월`)) : [])]));
}
function nowMark() {
  const line = $('topnav').getBoundingClientRect().bottom + 16, scope = jumpScope();
  if (jumpPin && scope && scope.querySelector(`[data-jump="${CSS.escape(jumpPin)}"], [data-jump^="${CSS.escape(jumpPin)}-"]`)) return jumpPin;
  jumpPin = '';
  let now = '';
  const marks = scope ? [...scope.querySelectorAll('[data-jump]')] : [];
  for (const n of marks) { if (n.getBoundingClientRect().top <= line) now = n.dataset.jump; else break; }
  if (innerHeight + scrollY >= document.documentElement.scrollHeight - 2 && marks.length && (S.view !== 'posts' || $('postsMore').hidden)) now = marks[marks.length - 1].dataset.jump; // 끝까지 내려오면 마지막 묶음(덜 펼친 서평은 제외)
  return now || (marks[0] && marks[0].dataset.jump) || '';
}
function renderJump() {
  jumpMap = jumpGroups();
  const box = $('jump'), hasMonths = [...jumpMap.values()].some((m) => m.length);
  box.hidden = jumpMap.size < 2 && !hasMonths;
  box.setAttribute('aria-label', S.view === 'library' ? '서재 칸으로 바로 가기' : '연도와 달로 바로 가기');
  if (box.hidden) box.replaceChildren(); else drawJump(yearOfMark(nowMark()));
  spy();
}
let jumpQueued = false;
function queueJump() { if (jumpQueued) return; jumpQueued = true; queueMicrotask(() => { jumpQueued = false; renderJump(); }); }
let lastScrollY = 0;
// 지금 보는 묶음을 메뉴에 표시하고, 내려왔으면 맨 위로 단추를 보인다
function spy() {
  $('toTop').classList.toggle('show', scrollY > 500);
  if (Math.abs(scrollY - lastScrollY) > 8) {
    const atEnd = innerHeight + scrollY >= document.documentElement.scrollHeight - 4;
    document.body.classList.toggle('scroll-down', scrollY > lastScrollY && scrollY > 200 && !atEnd);
    lastScrollY = scrollY;
  }
  const box = $('jump');
  if (box.hidden) return;
  const now = nowMark(), year = yearOfMark(now);
  if (year !== jumpYear) drawJump(year);
  [...box.children].forEach((b) => {
    const on = b.dataset.j === now || b.dataset.j === year;
    if (on && b.getAttribute('aria-current') !== 'true' && (b.dataset.j === now)) box.scrollLeft = b.offsetLeft - (box.clientWidth - b.offsetWidth) / 2;
    if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
  });
}
let spyQueued = false;
window.addEventListener('scroll', () => { if (spyQueued) return; spyQueued = true; requestAnimationFrame(() => { spyQueued = false; spy(); }); }, { passive:true });
$('toTop').onclick = () => {
  scrollTo({ top:0, behavior:smooth() });
  const tab = document.querySelector('.tab[aria-selected="true"]');
  if (tab) tab.focus({ preventScroll:true });
};
const syncNavH = () => document.documentElement.style.setProperty('--nav-h', `${$('topnav').offsetHeight}px`);
syncNavH();
if ('ResizeObserver' in window) new ResizeObserver(syncNavH).observe($('topnav'));

/* ---------- 색 에디션: 기기마다 저장한다 ---------- */
const EDITIONS = [['base','표지 색','책마다 표지에서 뽑은 색'],['paper','오래된 종이','크림색 종이와 나무 선반'],['forest','숲속 서재','이끼색과 풀색'],['sea','새벽 바다','맑고 서늘한 푸른색'],['blossom','봄 벚꽃','연한 분홍빛'],['ink','먹과 한지','거의 무채색인 묵직한 서가'],['night','밤 서재','늘 어두운 밤빛 배경에 표지 색 그대로'],['eink','이북리더기','흑백·큰 글자·움직임 없음. 전자잉크 화면용']];
// 효니 책장은 색 대신 나무 종류(2026-12-26, 효니 «에디션 거의 의미 없는 거 같아서»·«원목 책장을 살릴 수 있는 에디션»). 값은 <html data-wood>, 이북리더기만 예전처럼 data-edition="eink"(원목 책장 끔).
// 옛 색 에디션을 저장해 둔 기기는 index.html 첫 줄 스크립트가 월넛으로 연다. 범용판은 색 에디션 그대로
const WOODS = [['walnut','월넛','짙은 밤색. 책 색이 가장 또렷해요'],['oak','오크','밝은 꿀색 나무에 따뜻한 벽'],['cherry','체리','붉은 나무에 풀빛 벽'],['ebony','흑단','먹빛 나무에 차분한 벽']];
const ED_KEY = LOCAL ? 'myshelf-edition' : 'shelf-edition';
const curEdition = () => document.documentElement.dataset.edition || (LOCAL ? 'base' : document.documentElement.dataset.wood || 'walnut');
function syncBarColor() {
  const c = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  const m = document.querySelector('meta[name="theme-color"]');
  if (c && m) m.content = c;
}
function setEdition(id) {
  const wasEink = curEdition() === 'eink';
  const de = document.documentElement;
  if (LOCAL ? id === 'base' : id !== 'eink') delete de.dataset.edition; else de.dataset.edition = id;
  if (!LOCAL) { if (id === 'eink') delete de.dataset.wood; else de.dataset.wood = id; }
  syncBarColor();
  repaintSpines();
  if ((spineView === 'real' || !LOCAL) && wasEink !== (id === 'eink')) { if (D.works.size) renderShelf(); if (D.lib.length) { renderLibrary(); renderWant(); } } // 이북리더기는 흑백 색 책등이라 실물 그림 책장을 다시 꽂는다
}
function setSpineView(v) {
  if (spineView === v) return;
  spineView = v;
  if (D.works.size) renderShelf();
  if (D.lib.length) { renderLibrary(); renderWant(); } // 내 서재·읽고 싶은 책 책등 보기도 같은 실물/색 책등을 따른다
}
function openEditionForm() {
  const was = curEdition();
  let chosen = false;
  const dark = matchMedia('(prefers-color-scheme: dark)').matches; // 견본은 지금 에디션이 아니라 기기 설정 기준(밤 서재에서 열어도 다른 에디션은 고르면 보일 판으로)
  const THEME_SAMPLES = ['소설','에세이','역사','철학','사회·정치','여행','법','시','과학·환경','예술'];
  const wood = (id) => !LOCAL && id !== 'eink';
  const opts = (LOCAL ? EDITIONS : [...WOODS, EDITIONS.find(([id]) => id === 'eink')]).map(([id, name, note]) => {
    if (LOCAL && id === 'base') { name = '조용한 서가'; note = '지금까지 쓰던 차분한 색'; } // 범용판은 표지 색을 쓰지 않고 주제 색으로 칠한다
    if (LOCAL && id === 'night') note = '늘 어두운 밤빛 배경';
    const r = el('input', { type:'radio', name:'edition', value:id, checked:id === was });
    r.onchange = () => setEdition(id);
    const sw = el('span', { className:'ed-swatch' }, SAMPLE_COVERS.map((c, i) => { // 견본은 실제 책등과 같은 규칙으로 칠한다
      const s = el('i');
      s.style.background = LOCAL ? themeVar(THEME_SAMPLES[i]) : id === 'eink' ? '#fff' : spineColor([c], id, id === 'night' || dark, i).bg; s.style.height = `${60 + (i * 37) % 40}%`;
      return s;
    }));
    if (wood(id)) sw.dataset.wood = id; else sw.dataset.edition = id;
    sw.setAttribute('aria-hidden', 'true');
    return el('label', { className:'ed-opt' }, r, el('b', { textContent:name }), sw, el('p', { className:'ed-note', style:'grid-column:1 / -1', textContent:note }));
  });
  const box = el('div', { className:'ed-list', role:'radiogroup', ariaLabel:LOCAL ? '색 에디션' : '책장 나무' }, opts);
  // 책등 보기(효니 본판만): 실물 책등(예스24 그림, 못 찾은 책은 색 책등) / 색 책등(모든 책을 아래 에디션 색으로)
  const wasView = spineView;
  const views = el('fieldset', { className:'field reading-pick' }, el('legend', { textContent:'책등' }),
    el('div', { className:'segs' }, [['real', '실물 책등'], ['color', '색 책등']].map(([v, l]) => {
      const r = el('input', { type:'radio', name:'spineview', value:v, checked:v === wasView });
      r.onchange = () => setSpineView(v);
      return el('label', { className:'seg' }, r, el('span', { textContent:l }));
    })),
    el('small', { textContent:LOCAL ? '실물 책등은 예스24 책등 사진이에요. 못 찾은 책과 이북리더기 에디션은 아래 색으로 칠해요.' : '실물 책등은 예스24 사진이에요. 표지로 세운 책도 실물 책등일 때만 보여요.' }));
  $('form').addEventListener('close', () => { if (!chosen) { setEdition(was); setSpineView(wasView); } }, { once:true });
  showForm(LOCAL ? '색 에디션' : '책장 나무', [views, box, el('p', { className:'ed-note', textContent:!LOCAL ? '고르면 뒤의 책장이 바로 바뀌어요. 이 기기에서만 바뀌어요.' : '고르면 뒤의 책장이 바로 바뀌어요. 이 기기에서만 바뀌고, 어두운 화면에서는 같은 색의 어두운 판으로 보여요.' })].filter(Boolean), async () => {
    chosen = true;
    try { localStorage.setItem(ED_KEY, curEdition()); localStorage.setItem(SPINE_VIEW_KEY, spineView); } catch (e) {}
    toast(LOCAL ? '이 색으로 쓸게요' : '이 책장으로 쓸게요');
  }, LOCAL ? '이 색으로 쓰기' : '이 책장으로 쓰기');
}
$('editionBtn').onclick = openEditionForm;

/* ---------- 새로고침 단추 ---------- */
// 홈 화면에 추가한 앱은 주소창·당겨서 새로고침이 없어 새 버전을 보려면 앱을 껐다 켜야 한다. 앱 파일 캐시만 지우고 다시 불러온다.
// 비공개 기록(IndexedDB)·localStorage·로그인은 건드리지 않는다. 캐시 이름은 루트 bookshelf-, 범용판 myshelf-(같은 주소에 있는 다른 앱 캐시는 지우지 않는다)
async function refreshApp() {
  const btn = $('refreshBtn');
  if (btn.disabled) return;
  // 인터넷이 끊겨 있으면 새 버전을 받을 수 없고, 캐시를 지운 뒤 다시 읽으면 빈 화면이 된다
  if (navigator.onLine === false) { toast('인터넷이 끊겨 있어요. 연결되면 다시 눌러 주세요.'); return; }
  // 양식 창이 열려 있으면 쓰던 내용이 날아갈 수 있어 한 번 묻는다(모달이 열려 있으면 보통 이 단추는 눌리지 않는다)
  if ($('form').open && !await ask('쓰던 내용이 있으면 사라져요. 그래도 새로고침할까요?', '새로고침')) return;
  btn.disabled = true; btn.classList.add('spinning');
  const limit = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms))]);
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const turn = new Promise((r) => setTimeout(r, calm ? 0 : 700));
  try {
    if ('serviceWorker' in navigator) { const reg = await limit(navigator.serviceWorker.getRegistration(), 2000); if (reg) await limit(reg.update().catch(() => {}), 3000); }
    if ('caches' in window) { const pre = LOCAL ? 'myshelf-' : 'bookshelf-'; const ks = await limit(caches.keys(), 2000); await Promise.all((ks || []).filter((k) => k.startsWith(pre)).map((k) => caches.delete(k))); }
  } catch (e) { console.error(e); }
  await turn;
  location.reload();
}
$('refreshBtn').onclick = refreshApp;
syncBarColor();
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { syncBarColor(); repaintSpines(); });

/* ---------- 책 자세히 ---------- */
// 앞머리: 첫 문장(12~70자)이 글의 일부일 때만. 문장이 전부이거나 너무 길면 나누지 않는다
function postLead(x) {
  const m = /^\s*([^\n]{12,70}?[.!?…。])(?=\s|$)\s*([\s\S]*)$/.exec(x || '');
  if (!m) return null;
  const rest = m[2].trim();
  return rest.length >= 20 ? { head:m[1].trim(), rest } : null;
}
// 표지 문장: 필사한 밑줄(12~160자) 하나. 날마다 바뀐다. 없으면 null
function coverQuote(w) {
  if (!w.id) return null;
  // 주인은 자기 밑줄 전부, 방문자는 공개본(public.json의 qs=[[문장,쪽]])에 올라간 문장만(효니 결정 2026-11-09: 문장은 기본 공개, 밑줄마다 끌 수 있음)
  const src = S.owner ? (w.marks || []).map((m) => ({ q:tidy(m.q), p:m.p })) : (w.qs || []).map((x) => ({ q:tidy(x[0]), p:x[1] }));
  const ok = src.filter((m) => m.q.length >= 12 && m.q.length <= 160);
  if (!ok.length) return null;
  const m = ok[Math.abs(hash(`${today()}:${w.id}`)) % ok.length];
  return { q:m.q, where:pageLabel(m.p) };
}
function postBlock(p, { showBooks = false, ownerTools = false, inWork = null } = {}) {
  const lead = showBooks && !p.t ? postLead(p.x) : null; // 서평 목록 카드: 앞머리 한 줄을 위에 따로 보이고 본문은 그 뒤부터 (공개 글이라 누구나)
  const text = el('p', { className:'post-text', textContent:lead ? lead.rest : p.x });
  const long = text.textContent.length > 420;
  if (long) text.classList.add('clamp');
  const kids = [el('div', { className:'when', textContent:p.blog ? `${p.d} · 블로그` : p.d })];
  if (p.t) kids.push(el('p', { className:'post-title', textContent:p.t }));
  else if (lead) kids.push(el('p', { className:'post-lead', textContent:lead.head }));
  if (showBooks && p.w.length) {
    kids.push(el('div', { className:'post-books' }, p.w.map((id) => {
      const w = D.works.get(id); if (!w) return null;
      const b = el('button', { className:'chip book-chip', type:'button', textContent:titleOf(w) });
      b.onclick = () => openBook(id, b);
      return b;
    })));
  }
  kids.push(text);
  const foot = el('div', { className:'memo-foot' });
  if (long) {
    const more = el('button', { className:'copy', type:'button', textContent:'더 보기' });
    more.setAttribute('aria-expanded', 'false');
    more.onclick = () => { const open = text.classList.toggle('clamp'); more.textContent = open ? '더 보기' : '접기'; more.setAttribute('aria-expanded', String(!open)); };
    foot.append(more);
  }
  if (p.blog) foot.append(el('a', { className:'copy link', href:p.u, target:'_blank', rel:'noopener', textContent:'블로그에서 읽기' }));
  else if (validCode(p.c)) foot.append(el('a', { className:'copy link', href:igUrl(p.c), target:'_blank', rel:'noopener', textContent:'인스타그램에서 보기' }));
  if (ownerTools && S.owner && !p.blog) {
    if (inWork) {
      const un = el('button', { className:'copy', type:'button', textContent:'이 책 글이 아니에요' });
      un.onclick = () => saveLinks(p, p.w.filter((x) => x !== inWork), '연결을 풀었어요', inWork).catch((e) => { console.error(e); toast(e.userMsg || '저장하지 못했어요. 인터넷 연결을 확인해 주세요'); });
      foot.append(un);
    } else {
      const link = el('button', { className:'copy', type:'button', textContent:'책과 잇기' });
      link.onclick = () => openLinkForm(p);
      foot.append(link);
    }
  }
  kids.push(foot);
  return el('article', { className:'memo post' }, kids);
}
function openBook(rawId, from, item) {
  const id = movedTo(rawId);
  const w = D.works.get(id);
  if (!w) { toast('이 책을 찾지 못했어요'); return; }
  S.cur = item ? { lib:item.id } : { id };
  renderTome(w, item || (S.owner ? libByWork(id) : null), from);
}
// 서재의 책: 읽은 책과 이어져 있으면 그 기록까지, 아니면 서재 정보만 펼친다
function openLib(libId, from) {
  const it = D.lib.find((x) => x.id === libId);
  if (!it) { toast('이 책을 찾지 못했어요'); return; }
  const w = libWork(it);
  if (w) { openBook(w.id, from, it); return; }
  S.cur = { lib:libId };
  renderTome({ t:it.t, a:it.a, p:it.p, k:'book', th:it.th, recs:[], notes:[], marks:[] }, it, from);
}
const privateTag = () => LOCAL ? null : el('span', { className:'only-tag', textContent:'나만 보기' });
/* 글 하나씩의 공개 여부(2026-11-09): 메모·기록은 기본이 나만 보기고 글마다 pub:true로 공개한다. 밑줄은 기본 공개고 pub:false로 끈다.
   공개는 tools/publish.js가 책 공개본의 ms=[[본문, 날짜]]로 옮긴다(책이 공개 상태일 때만, 별점·내 생각은 안 감(본문이 비면 한 줄 평)). 범용판에는 없다 */
const MS_MAX = 1000, MS_COUNT = 5;
const baseOnlyTag = () => LOCAL ? null : el('span', { className:'only-tag', textContent:'기본은 나만 보기' });
const visTag = (open) => LOCAL ? null : el('span', { className:'only-tag vis' + (open ? ' open' : ''), textContent:open ? '공개' : '나만 보기' });
const itemBody = (x) => String(x.b || x.l || '').trim();
// 책 창을 다시 그려도 보던 자리가 그대로 있도록 스크롤을 붙잡았다 되돌린다
function keepScroll(job) {
  const at = ['.pages', '.leaf.r'].map((c) => { const n = document.querySelector(`#sheet-body ${c}`); return [c, n ? n.scrollTop : 0]; });
  return job().then(() => at.forEach(([c, top]) => { const n = document.querySelector(`#sheet-body ${c}`); if (n) n.scrollTop = top; })).catch(() => {});
}
// 글(기록·메모)의 «방문자에게 공개» 칸. 고치기 창 아래에 둔다(2026-11-14 효니 선택: 카드에는 «고치기»만). 밑줄은 openMarkForm에 따로 있다(기본 공개)
function pubBox(x) {
  if (LOCAL) return null;
  const input = el('input', { type:'checkbox', checked:!!(x && x.pub === true) });
  const box = el('label', { className:'check' }, input, ' 방문자에게 공개 (다음 공개 반영 때 이 책 페이지에 올라가요. 책이 공개 상태일 때만 보여요)');
  box.input = input;
  return box;
}
// 공개를 새로 켤 때만 막을 것을 보고 확인 창을 한 번 띄운다. 거절하면 저장하지 않는다
async function pubCheck(box, was, body, group, w) {
  if (!box || !box.input.checked || was) return;
  if (!body) throw fail('본문이 없는 글은 공개할 수 없어요. 공개 칸을 끄거나 본문을 적어 주세요.');
  if (body.length > MS_MAX) throw fail(`${MS_MAX}자가 넘어서 공개할 수 없어요. 줄이거나 나눠 주세요.`);
  if (!await ask(`이 글을 방문자에게 공개할까요? 다음 공개 반영 때 «${titleOf(w) || '이 책'}» 페이지에 올라가요. ${group === 'recs' ? '별점은 안 올라가요(본문이 비어 있으면 한 줄 평이 올라가요). ' : ''}(책이 공개 상태일 때만 보여요)`, '공개하기', false)) throw fail('공개하지 않았어요. 저장하려면 공개 칸을 끄고 다시 눌러 주세요.');
}
const setPub = (x, box) => { if (!box) return x; const z = { ...x }; if (box.input.checked) z.pub = true; else delete z.pub; return z; };
/* 한 줄 평 공개(2026-11-15, 효니 쪽지 «한 줄평은 다 공개해도 됨 이것도 온오프 되도록 버튼으로»): 관리의 스위치 meta/linePub(전체)와 기록마다 끄기 recs[].lp=false.
   공개 반영(tools/publish.js)이 공개 책의 한 줄 평만 books[].ls로 옮긴다. 별점·긴 글(b)·메모는 그대로 나만 보기. 범용판에는 없다 */
/* 글감 서랍으로 보내기(2026-11-15, 효니 쪽지 «돌아보기 섹션에 글감 서랍으로 옮길 만한 추천 있음»). 글감 서랍 앱은 보기만 하고 원본은 볼트라서
   책장은 비공개 칸 meta/toGeulgam/{책id} = {t 제목, a 저자, why 왜 골랐나, at 날짜}만 남긴다. 볼트 정리(weekly-vault-check)가 이 칸을 읽어
   0-수신함에 «type: 글감, 출처: 책장 YYYY-MM-DD» 노트로 옮기면 서랍에 뜬다(글감 서랍 쪽 일, 인수인계 글). 범용판에는 없다 */
const GEUL_ACTS = new Set(['서평으로 남겨 볼 책', '다시 읽어 볼 책', '읽다 멈춘 책']); // 글감이 될 만한 추천만(소장·정리 추천은 빼고)
// 합쳐서 빠진 책으로 보낸 기록은 남긴 책을 따라간다(movedTo, 2026-11-15 검토자 지적). 빼면 옛 키도 함께 지운다
const geulKeys = (id) => Object.keys((D.priv.meta || {}).toGeulgam || {}).filter((k) => movedTo(k) === id);
const geulOf = (id) => { const g = (D.priv.meta || {}).toGeulgam || {}, k = geulKeys(id)[0]; return k ? g[k] : null; };
const geulOff = (id) => Object.fromEntries(geulKeys(id).map((k) => [k, null]));
const geulVal = (w, why) => ({ t:titleOf(w), a:w.a || '', why, at:today() });
async function saveGeul(patch, msg) {
  await write('meta/toGeulgam', patch, 'update');
  const m = D.priv.meta = D.priv.meta || {}, g = m.toGeulgam = { ...(m.toGeulgam || {}) };
  Object.entries(patch).forEach(([id, v]) => { if (v === null) delete g[id]; else g[id] = v; });
  toast(msg);
}
// 돌아보기 «다음 할 일» 목록 위에 붙는 줄: 한꺼번에 고르기 → 한 번에 저장
function geulTop(books, why) {
  if (LOCAL || !books.length) return null;
  const sent = books.filter((w) => geulOf(w.id)).length;
  const b = el('button', { className:'copy', type:'button', textContent:sent ? `글감 서랍으로 보내기 · 보낸 책 ${sent}권` : '글감 서랍으로 보내기' });
  b.onclick = () => openGeulForm(books, why);
  return el('div', { className:'drill-top' }, b);
}
function openGeulForm(books, why) {
  const boxes = books.map((w) => { const c = el('input', { type:'checkbox', checked:!!geulOf(w.id) }); c.dataset.id = w.id; return c; });
  const count = el('small', { role:'status' });
  const sync = () => { count.textContent = `고른 책 ${boxes.filter((c) => c.checked).length}권`; };
  const all = el('button', { className:'copy', type:'button', textContent:'모두 고르기' }), none = el('button', { className:'copy', type:'button', textContent:'모두 풀기' });
  all.onclick = () => { boxes.forEach((c) => { c.checked = true; }); sync(); }; none.onclick = () => { boxes.forEach((c) => { c.checked = false; }); sync(); };
  boxes.forEach((c) => c.addEventListener('change', sync)); sync();
  const list = el('div', { className:'checks geul-list' }, books.map((w, i) => el('label', { className:'check' }, boxes[i], el('span', { textContent:titleOf(w) }), w.a ? el('small', { textContent:firstAuthor(w) }) : null)));
  showForm('글감 서랍으로 보내기', [el('small', { textContent:`«${why}» 중에서 글로 쓰고 싶은 책을 골라요. 고른 책은 글감 서랍 보낼 목록에 남고, 볼트 정리 때 서랍으로 옮겨요. 이미 보낸 책은 체크돼 있고, 풀면 빠져요.` }), el('div', { className:'actions' }, all, none, count), list], async () => {
    const patch = {};
    boxes.forEach((c) => { const on = !!geulOf(c.dataset.id); if (c.checked && !on) patch[c.dataset.id] = geulVal(D.works.get(c.dataset.id), why); if (!c.checked && on) Object.assign(patch, geulOff(c.dataset.id)); });
    if (!Object.keys(patch).length) throw fail('바뀐 게 없어요. 보낼 책을 고르거나 풀어 주세요');
    const add = Object.values(patch).filter(Boolean).length, del = Object.keys(patch).length - add;
    await saveGeul(patch, [add ? `${add}권 보냈어요` : '', del ? `${del}권 뺐어요` : ''].filter(Boolean).join(' · '));
    renderRecap();
  }, '한 번에 저장');
}
/* 블로그·인스타 초안 요청(2026-11-25, 효니 말 «연동 기능도 넣어 주면 좋겠다» → «책장 기록 → 초안 만들기»). 앱은 글을 쓰지 않는다.
   비공개 칸 meta/toDraft/{책id} = {t 제목, a 저자, at 요청한 날, to:['blog','insta'], memo?, done?:{at, dir}}만 남기고,
   Claude가 «초안 요청 확인해줘»를 받으면 tools/draft-requests.js가 이 칸과 그 책의 기록·밑줄·메모·인스타 글을 읽어
   클로드작업\산출물\블로그글\블로그\<제목>\에 블로그 초안과 인스타 캡션을 따로 쓴다. done은 Claude 쪽이 쓴다. 범용판에는 없다.
   합쳐서 빠진 책으로 남긴 요청은 글감 서랍처럼 movedTo로 남긴 책을 따라간다 */
const DRAFT_TO = [['blog', '블로그 서평'], ['insta', '인스타 캡션']];
const draftAll = () => (D.priv.meta || {}).toDraft || {};
const draftKeys = (id) => Object.keys(draftAll()).filter((k) => movedTo(k) === id);
const draftOf = (id) => {
  const ds = draftKeys(id).map((k) => draftAll()[k]).filter(Boolean);
  if (ds.length < 2) return ds[0] || null;
  const late = (x, y) => String(x.at || '').localeCompare(String(y.at || '')) >= 0 ? x : y;
  const memo = [...new Set(ds.map((d) => tidy(d.memo)).filter(Boolean))].join(' / ').slice(0, 300);
  return { ...ds.reduce(late), to:DRAFT_TO.map(([k]) => k).filter((k) => ds.some((d) => (d.to || []).includes(k))), ...(memo ? { memo } : {}), done:ds.every((d) => d.done) ? ds.reduce(late).done || ds.find((d) => d.done).done : undefined };
};
const draftOff = (id) => Object.fromEntries(draftKeys(id).map((k) => [k, null]));
const draftToText = (d) => (d.to || []).map((t) => (DRAFT_TO.find((x) => x[0] === t) || [, t])[1]).join('·');
const draftState = (d) => d.done ? `초안 나옴 ${d.done.at || ''}`.trim() : `기다림 · ${d.at || ''} 요청`;
// 초안 재료: 글이 있는 기록·밑줄·메모·인스타 서평(블로그 글은 앞부분만 있어 안 셈)
const draftStuff = (w) => ({ 기록:w.recs.filter((r) => tidy(r.l) || tidy(r.b)).length, 밑줄:w.marks.length, 메모:w.notes.length, '인스타 서평':reviewsOf(w).filter((p) => !p.blog).length });
async function saveDraft(patch, msg) {
  await write('meta/toDraft', patch, 'update');
  const m = D.priv.meta = D.priv.meta || {}, g = m.toDraft = { ...(m.toDraft || {}) };
  Object.entries(patch).forEach(([id, v]) => { if (v === null) delete g[id]; else g[id] = v; });
  syncDraftBtn();
  toast(msg);
}
function openDraftForm(w) {
  const cur = draftOf(w.id), stuff = draftStuff(w), total = Object.values(stuff).reduce((a, b) => a + b, 0);
  const boxes = DRAFT_TO.map(([k, name]) => { const c = el('input', { type:'checkbox', checked:cur ? (cur.to || []).includes(k) : true }); c.value = k; return el('label', { className:'check' }, c, ' ' + name); });
  const memo = el('textarea', { rows:3, maxLength:300, value:cur && cur.memo ? cur.memo : '', placeholder:'Claude에게 덧붙일 말(없어도 돼요)' });
  const kids = [
    el('small', { textContent:'이 책의 기록·밑줄·메모·인스타 서평으로 Claude가 블로그 서평 초안과 인스타 캡션을 따로 써요. 앱이 바로 글을 쓰지는 않고 요청만 남겨요. Claude에게 «초안 요청 확인해줘»라고 하면 그때 써서 클로드작업 산출물 블로그 폴더에 둬요. 발행은 안 해요.' }),
    el('p', { className:'draft-stuff', textContent:'쓸 재료: ' + (Object.entries(stuff).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(' · ') || '없음') }),
  ];
  if (cur) kids.push(el('p', { className:'only-state' }, el('span', { className:'only-tag', textContent:draftState(cur) }), el('small', { textContent:cur.done ? `${cur.done.dir || '블로그 폴더'}에 있어요. 다시 저장하면 새로 요청해요.` : `쓸 곳: ${draftToText(cur)}` })));
  kids.push(el('div', { className:'field' }, el('span', { textContent:'쓸 곳' }), el('div', { className:'checks' }, boxes)), field('덧붙일 말', memo, '예: 도서 제공 글, 빼 줬으면 하는 이야기'));
  if (cur) kids.push(formTools(formBtn('요청 빼기', async () => { try { await saveDraft(draftOff(w.id), '초안 요청 목록에서 뺐어요'); $('form').close(); if ($('sheet').open) reshow(); } catch (e) { saveFailed(e); } }, true)));
  showForm(cur ? '블로그·인스타 초안 요청 고치기' : '블로그·인스타 초안 요청', kids, async () => {
    const to = boxes.map((b) => b.querySelector('input')).filter((c) => c.checked).map((c) => c.value);
    if (!to.length) throw fail('블로그나 인스타 중 하나는 골라 주세요');
    if (!total) throw fail('쓸 재료가 없어요. 기록이나 밑줄을 먼저 남겨 주세요');
    const val = { t:titleOf(w), a:w.a || '', at:today(), n:Date.now(), to };
    if (tidy(memo.value)) val.memo = memo.value.trim().slice(0, 300);
    await saveDraft({ ...draftOff(w.id), [w.id]:val }, cur ? '초안 요청을 다시 남겼어요' : '초안 요청 목록에 넣었어요. Claude에게 «초안 요청 확인해줘»라고 말해 주세요');
    if ($('sheet').open) reshow();
  }, cur ? '다시 요청' : '요청 남기기');
}
// 관리 «초안 요청 목록»: 남긴 요청을 모아 보고, 고른 것을 한 번에 뺀다(다 쓴 요청 정리)
function syncDraftBtn() {
  const b = $('draftList');
  if (!b) return;
  b.hidden = LOCAL;
  // 합쳐서 같은 책이 된 요청은 한 권으로 센다(목록·책 창과 같은 기준, 2026-11-25 재검토 지적)
  const ids = [...new Set(Object.keys(draftAll()).filter((k) => draftAll()[k]).map(movedTo))];
  const all = ids.map((id) => (D.works.get(id) ? draftOf(id) : null) || draftAll()[draftKeys(id)[0]]).filter(Boolean), open = all.filter((d) => !d.done).length;
  b.textContent = all.length ? `초안 요청 목록 ${open ? `· 기다림 ${open}` : `${all.length}`}` : '초안 요청 목록';
}
function openDraftList() {
  const byBook = new Map();
  Object.entries(draftAll()).forEach(([k, d]) => { if (!d) return; const id = movedTo(k); if (!byBook.has(id)) byBook.set(id, []); byBook.get(id).push(k); });
  const rows = [...byBook.entries()].map(([id, keys]) => [id, (D.works.get(id) ? draftOf(id) : null) || draftAll()[keys[0]], keys]).sort((x, y) => String(y[1].at || '').localeCompare(String(x[1].at || '')));
  if (!rows.length) { showForm('초안 요청 목록', [el('p', { className:'warn', textContent:'남긴 초안 요청이 없어요. 책 창 «⋯ 더 보기 → 블로그·인스타 초안 요청»으로 남겨요.' })]); return; }
  const boxes = rows.map(([, , keys]) => { const c = el('input', { type:'checkbox' }); c.dataset.keys = keys.join(' '); return c; });
  const count = el('small', { role:'status' });
  const sync = () => { count.textContent = `뺄 요청 ${boxes.filter((c) => c.checked).length}개`; };
  const doneAll = rows.some((r) => r[1].done) ? el('button', { className:'copy', type:'button', textContent:'초안 나온 것 모두 고르기' }) : null;
  if (doneAll) doneAll.onclick = () => { boxes.forEach((c, i) => { c.checked = !!rows[i][1].done; }); sync(); };
  boxes.forEach((c) => c.addEventListener('change', sync)); sync();
  const list = el('div', { className:'checks geul-list' }, rows.map(([id, d], i) => {
    const w = D.works.get(id);
    return el('label', { className:'check' }, boxes[i], el('span', { textContent:w ? titleOf(w) : d.t || '지운 책' }), el('small', { textContent:[draftState(d), draftToText(d)].filter(Boolean).join(' · ') }));
  }));
  showForm('초안 요청 목록', [el('small', { textContent:'책장에서 남긴 블로그·인스타 초안 요청이에요. «기다림»은 Claude가 아직 안 쓴 요청이고, Claude에게 «초안 요청 확인해줘»라고 하면 써요(월요일 주간 정리 때도 써요). 고른 요청은 목록에서 빠져요(쓴 초안 파일은 그대로).' }), el('div', { className:'actions' }, doneAll, count), list], async () => {
    const patch = Object.fromEntries(boxes.filter((c) => c.checked).flatMap((c) => c.dataset.keys.split(' ').map((k) => [k, null])));
    const n = boxes.filter((c) => c.checked).length;
    if (!Object.keys(patch).length) throw fail('뺄 요청을 골라 주세요');
    await saveDraft(patch, `${n}개 뺐어요`);
  }, '고른 요청 빼기');
}
const linePubOn = () => !LOCAL && !!(D.priv.meta || {}).linePub;
const linePubShows = (w) => linePubOn() && w.k === 'book' && !isOnlyMe(w);
// 지금 켜면 올라갈 한 줄 평 수(대략: 이미 공개된 책만 센다. 실제 수는 공개 반영 때 정해진다)
const lineCount = () => { let n = 0, b = 0; list().forEach((w) => { if (!w.pub || w.k !== 'book' || isOnlyMe(w)) return; const k = w.recs.filter((r) => tidy(r.l) && r.lp !== false && tidy(r.l).length <= 200).length; if (k) { n += k; b++; } }); return { n, b }; };
// 기록 카드의 한 줄 평 옆 작은 단추: 스위치가 켜져 있을 때만 보이고, 누르면 그 한 줄만 공개/숨김으로 바로 저장한다
function lineToggle(w, i) {
  if (!S.owner || !linePubShows(w)) return null;
  const open = w.recs[i].lp !== false;
  const b = el('button', { className:'only-tag vis line-vis' + (open ? ' open' : ''), type:'button', textContent:open ? '공개' : '숨김', title:open ? '누르면 이 한 줄 평만 숨겨요' : '누르면 이 한 줄 평도 공개해요' });
  b.setAttribute('aria-pressed', open);
  b.onclick = async () => {
    const cur = D.works.get(w.id) || w, r = cur.recs[i];
    if (!r) return;
    const z = { ...r };
    if (z.lp === false) delete z.lp; else z.lp = false;
    const recs = [...cur.recs]; recs[i] = z;
    await keepScroll(() => memoSave({ ...cur, recs }, z.lp === false ? '이 한 줄 평은 숨겨요' : '이 한 줄 평도 다음 공개 반영 때 올라가요'));
  };
  return b;
}
// 기록 고치기 창의 같은 칸(스위치가 켜져 있을 때만)
function lineBox(w, r) {
  if (!linePubShows(w)) return null;
  const input = el('input', { type:'checkbox', checked:!r || r.lp !== false });
  const box = el('label', { className:'check' }, input, ' 한 줄 평 공개 (관리의 «한 줄 평 공개»가 켜져 있어 다음 공개 반영 때 올라가요. 별점·기록 본문은 안 올라가요)');
  box.input = input;
  return box;
}
function syncLinePub() {
  const b = $('linePub');
  if (!b) return;
  b.hidden = LOCAL;
  b.textContent = `한 줄 평 공개: ${linePubOn() ? '켬' : '끔'}`;
  b.setAttribute('aria-pressed', linePubOn());
}
if ($('linePub')) $('linePub').onclick = async () => {
  const on = !linePubOn();
  if (on) { const { n, b } = lineCount(); if (!await ask(`한 줄 평 공개를 켤까요? 공개된 책 ${b}권의 한 줄 평 ${n}개가 다음 공개 반영 때 방문자에게 보여요. 별점·기록 본문·메모는 그대로 나만 보기예요. 기록마다 책 창에서 숨길 수 있어요.`, '켜기', false)) return; }
  try {
    await write('meta/linePub', on ? true : null);
    const m = D.priv.meta = D.priv.meta || {};
    if (on) m.linePub = true; else delete m.linePub;
    refreshAll();
    toast(on ? '한 줄 평 공개를 켰어요. 다음 공개 반영 때 올라가요' : '한 줄 평 공개를 껐어요. 다음 공개 반영 때 내려가요');
  } catch (e) { toast(e.userMsg || '저장하지 못했어요'); }
};
// 고치기 창 아래의 (보관) ··· 지우기 줄. 누르면 창을 닫고 일을 한다(지우기는 확인 창을 거친다)
function formTools(...btns) {
  btns = btns.filter(Boolean);
  return btns.length ? el('div', { className:'memo-foot form-tools' }, btns) : null;
}
function formBtn(label, job, danger) {
  const b = el('button', { className:'copy' + (danger ? ' danger' : ''), type:'button', textContent:label });
  b.onclick = async () => { b.disabled = true; try { await job(); } finally { b.disabled = false; } };
  return b;
}
// 모든 글(기록·밑줄·메모)의 카드: «고치기»만(2026-11-14). 공개 여부는 옆의 표(visTag)가 보이고, 공개·보관·지우기는 고치기 창 안에 있다
function itemTools(w, { edit }) {
  const e = el('button', { className:'copy', type:'button', textContent:'고치기' });
  e.onclick = edit;
  return el('div', { className:'memo-foot' }, e);
}
async function delRec(w, i, onYes) {
  const cur = D.works.get(w.id) || w;
  if (!await ask('이 기록을 지울까요? 되돌릴 수 없어요.')) return;
  if (onYes) onYes();
  const recs = cur.recs.filter((_, x) => x !== i);
  const next = { ...cur, recs };
  settleRecs(next); // 남은 기록으로 읽는 중인지 다시 정한다(기록을 더할 때와 같은 기준, js/reading.js)
  await keepScroll(() => memoSave(next, '기록을 지웠어요'));
}
// 공개 페이지(data/public.json)는 tools/publish.js로만 바뀐다. 그래서 지금 방문자에게 어떻게 보이는지를 그대로 적는다
function onlyMeText(w) {
  const on = isOnlyMe(w), rv = reviewsOf(w).some((p) => !p.blog);
  const merged = [...D.moved].some(([from, to]) => to === w.id && (D.pub.books || []).some((b) => b.id === from)); // 이 칸에 합쳐졌지만 공개본에는 아직 남은 책
  if (on && (w.pub || merged)) return '공개 페이지에는 아직 남아 있어요. 다음 공개 반영 때 내려가요.';
  if (on) return rv ? '방문자에게 이 책이 안 보여요. 이어진 인스타 글은 공개로 남고 책 연결만 빠져요.' : '방문자에게 안 보여요.';
  if (w.pub) return '방문자에게 책 정보(제목·저자·주제·날짜)와 인스타 글이 보여요. 기록과 메모는 나만 봐요.';
  if (!w.t || w.guess) return '제목을 확인하기 전까지는 공개되지 않아요.';
  const done = w.k === 'book' && w.known && (w.recs.some((r) => r.st !== 'unread') || w.st === 'done'); // tools/publish.js와 같은 기준
  if (w.only === false || done || rv) return '다음 공개 반영 때 책 정보(제목·저자·주제·날짜)가 올라가요. 기록과 메모는 나만 봐요.';
  return '아직 공개 페이지에 없어요. 다 읽은 기록을 남기면 다음 공개 반영 때 책 정보가 올라가요.';
}
// 제목 미확인 책: 메모의 드문 낱말·저자·같은 무렵 인스타 글로 «혹시 이 책?» 후보 3개(js/guess.js). 누를 때만 찾는 말이 중계로 나가고, 후보를 누르기 전에는 아무것도 저장하지 않는다
function guessBox(w) {
  const out = el('ul', { className:'found' });
  const msg = el('p', { className:'warn', role:'status', hidden:true });
  const go = el('button', { className:'btn ghost', type:'button', textContent:'혹시 이 책?' });
  go.onclick = async () => {
    go.disabled = true; msg.hidden = false; msg.textContent = '후보를 찾는 중이에요'; out.replaceChildren();
    try {
      const books = list().filter((x) => x.k === 'book');
      const shelf = books.filter((x) => x.known && x.t).map((x) => ({ id:x.id, t:x.t, a:x.a, p:x.p }));
      const { top } = await suggest(w, { stats:wordStats(books), posts:D.posts.filter((p) => !p.blog), shelf, search:(q) => fromRelay(q) });
      msg.textContent = top.length ? '맞는 책을 누르면 제목과 저자가 채워져요. 단서가 약해 틀릴 수 있어요.' : '단서로는 후보를 찾지 못했어요. «책 고치기»에서 직접 찾아 주세요.';
      out.replaceChildren(...top.map((c) => {
        const pick = el('button', { type:'button' }, el('strong', { textContent:c.t }), el('span', { textContent:[c.a, c.p, c.y].filter(Boolean).join(' · ') }), el('span', { className:'why', textContent:c.why }));
        pick.onclick = async () => {
          out.querySelectorAll('button').forEach((b) => { b.disabled = true; });
          try { const next = { ...w, t:c.t, a:c.a || w.a || '', p:c.p || w.p || '', known:true }; delete next.guess; if (!(next.th || []).length) { const got = await autoTheme({ a:next.a }, w.id); if (got) next.th = [got.th]; } await saveWork(next, `«${c.t}»로 채웠어요`); reshow(); }
          catch (e) { console.error(e); out.querySelectorAll('button').forEach((b) => { b.disabled = false; }); toast('채우지 못했어요'); }
        };
        return el('li', {}, pick);
      }));
    } catch (e) { console.error(e); msg.textContent = '지금은 찾지 못했어요. 잠시 뒤 다시 눌러 주세요.'; }
    go.disabled = false;
  };
  return el('div', { className:'guess-box' }, go, hasText(w) ? null : el('small', { textContent:'메모 글이 없어 날짜와 저자 단서만 써요.' }), msg, out, el('small', { textContent:'누르면 메모의 낱말 몇 개와 저자만 앱스크립트를 거쳐 카카오 책 검색으로 가요.' }));
}
function reshow() {
  if (!$('sheet').open || !S.cur) return;
  if (S.cur.lib) openLib(S.cur.lib, $('sheet').returnEl); else openBook(S.cur.id, $('sheet').returnEl);
}
// 책 창 표지 그림(2026-11-14): 책을 열 때 중계(예스24 책 검색)로 그때그때 찾는다. 주소는 이 창이 열려 있는 동안 메모리에만 두고 저장하지 않는다(운영정책 제5조 제20호).
// 표지 색이 있는 책(= 도구가 표지를 찾은 책)만 찾는다. 못 찾거나 그림이 안 열리면 자리를 비운다
const COVER_URL = new Map(), COVER_ASK = new Map(), COVER_Y24 = new Map();
// 예스24 상품 번호를 아는 책(실물 책등 판)은 표지도 그 판의 그림을 바로 쓴다(2026-11-14, 예스24 Open API로 옮김). 표지 L은 세로 약 500px
const y24No = (w) => { const r = realOf(w); return r ? r.no : ''; };
const Y24_COVER = (no) => `https://image.yes24.com/goods/${no}/L`;
// 책 정보를 바꾼 뒤 표지를 다시 찾게 메모리를 지운다(2026-11-15, 효니 쪽지 «책 정보 고치거나 했을 때 표지 다시 제대로 넣기»)
function forgetCover(id) { COVER_URL.delete(id); COVER_ASK.delete(id); COVER_Y24.delete(id); }
function findCover(w) {
  if (COVER_URL.has(w.id)) return Promise.resolve(COVER_URL.get(w.id));
  if (y24No(w)) { const url = Y24_COVER(y24No(w)); COVER_URL.set(w.id, url); return Promise.resolve(url); }
  if (!COVER_ASK.has(w.id)) {
    const title = String(w.t || '').split(/\s+[-:]\s+|\s*:\s*/)[0].trim();
    const author = String(w.a || '').split('/')[0].split(/[,·]/)[0].replace(/\s+외$/, '').trim();
    const t = coverNorm(title), a = coverNorm(author);
    // 예스24에 맞는 표지가 없거나 안 되면 자리를 비운다(효니 책장·범용판 같음). 카카오 예비는 2026-11-30 뺐다(효니 «카카오 빼자»). 국립중앙도서관 표지는 20권 시험 0권이라 쓰지 않는다
    const ask = (q) => relayBooks(q, 'y24').catch(() => []);

    const pick = (list) => { const ok = list.filter((x) => /^https:\/\//.test(x.cover || '')); const au = (x) => !a || coverNorm((x.authors || []).join()).includes(a);
      return ok.find((x) => coverNorm(x.title) === t && au(x)) || ok.find((x) => coverNorm(x.title).startsWith(t) && au(x)) || ok.find((x) => coverNorm(x.title) === t) || null; };
    const job = (async () => {
      let m = pick(await ask(`${title} ${author}`.trim()));
      if (!m && author) m = pick(await ask(title));
      const url = m ? m.cover : ''; // 예스24 표지 L을 받은 그대로 쓴다
      if (COVER_ASK.get(w.id) !== job) return url; // 그사이 책 정보를 고쳐 forgetCover로 지워졌으면 옛 제목 결과를 메모리에 남기지 않는다(2026-11-15 검토자 지적)
      if (m && m.y24) COVER_Y24.set(w.id, m.y24); // 출처 링크용(메모리에만)
      COVER_URL.set(w.id, url); COVER_ASK.delete(w.id);
      return url;
    })();
    COVER_ASK.set(w.id, job);
  }
  return COVER_ASK.get(w.id);
}
function coverImage(w) {
  // 방문자에게도 보여 준다(효니 2026-11-14 «방문자가 많을 거 같진 않은데»). 방문자도 중계 하루 상한 3,000건을 같이 쓴다
  // 범용판(2026-11-14): 책등 색 자료가 없어 책마다 열 때 예스24에서 표지를 찾는다(제목이 있는 책, 저장하지 않음)
  if (!(coverColors(w) || y24No(w) || (LOCAL && w.t)) || !relayOn() || !w.known) return null;
  const c = coverColors(w);
  const img = el('img', { className:'book-cover', alt:'', decoding:'async' });
  img.referrerPolicy = 'no-referrer';
  const credit = el('a', { className:'y24-credit', target:'_blank', rel:'noopener', textContent:'표지·정보: 예스24', hidden:true });
  const box = el('div', { className:'book-cover-box wait' }, img);
  box.style.backgroundColor = c ? c[0] : themeVar(w.th[0]); // 그림이 오기 전에는 책등 색 판
  box.setAttribute('aria-hidden', 'true'); // 제목·저자가 바로 아래 글자로 있다
  const gone = () => { box.remove(); credit.remove(); };
  // 예스24는 표지가 없어도 «이미지 준비중» 그림을 준다: L은 정확히 280×400(2026-11-14 검토자 재현, 책장 561권 표지 중에는 없음). 그 크기이거나 가로가 더 넓거나 너무 작으면 뺀다
  img.onload = () => { const W = img.naturalWidth, H = img.naturalHeight; if ((W === 280 && H === 400 && /yes24\.com/.test(img.src)) || W > H || H < 100) gone(); else box.classList.remove('wait'); };
  img.onerror = gone;
  findCover(w).then((url) => {
    if (!url) { gone(); return; }
    img.src = url;
    const no = y24No(w) || COVER_Y24.get(w.id); // 예스24 이용약관 제6조: 출처와 상품 상세 링크(방문자 화면에도)
    if (no && /yes24\.com/.test(url)) { credit.href = `https://www.yes24.com/Product/Goods/${no}`; credit.hidden = false; }
  });
  return el('div', { className:'cover-wrap' }, box, credit);
}

// 책등 상태 한 줄(주인). 2026-11-14 책 창 왼쪽의 책등 단추 줄(옛 spineBox)을 없애고 «⋯ 더 보기 → 책등 바꾸기» 창(openY24Form) 맨 위로 옮겼다
// (효니 «책등 UI 버튼도 일일히 페이지마다 보이는 게 맞아?»). 방문자에게는 «공개 반영» 뒤에 바뀐다
function spineState(w) {
  const real = realOf(w);
  const state = w.y24 === 0 ? '색 책등으로 꽂아 둠' : real ? (real.own ? '직접 고른 예스24 판' : '예스24 책등') : LOCAL ? '색 책등 · 아래에서 예스24 책등을 골라요' : '예스24에서 못 찾아 색 책등';
  const kids = [el('span', { className:'only-tag', textContent:'지금' }), el('small', { textContent:state })];
  if (real) kids.push(el('a', { href:`https://www.yes24.com/Product/Goods/${real.no}`, target:'_blank', rel:'noopener', textContent:'예스24에서 보기' }));
  return el('p', { className:'only-state spine-state' }, kids);
}
const canPickSpine = (w) => !!(w.id && (w.k || 'book') === 'book' && w.known);
// 다른 책·다른 판으로 바뀐 책은 책등 색(data/spines.json)을 다시 뽑게 비공개 meta/recolor/{id}에 «제목|판»을 적는다(2026-11-15).
// 색은 앱이 못 만든다. tools/cover-colors.js가 공개 반영 때 읽어 그 책만 다시 뽑고, spines.json rc에 같은 값을 적어 다음엔 건너뛴다. 범용판·책이 아닌 칸은 안 적는다
async function markRecolor(w, t, y24) {
  if (LOCAL || !w.id || (w.k || 'book') !== 'book') return; // 색이 없는(못 찾은) 책도 적는다: 고친 제목으로 다시 찾아 색이 생기면 책 창 표지도 생긴다(검토자 재현)
  const v = `${t || ''}|${Array.isArray(y24) ? y24[0] : y24 === 0 ? 0 : ''}`;
  try { await write(`meta/recolor/${w.id}`, v); const m = D.priv.meta = D.priv.meta || {}; m.recolor = { ...(m.recolor || {}), [w.id]:v }; } catch (e) { console.warn('책등 색 표시 저장 실패', e.message); }
}
async function setY24(w, v, msg, raise) {
  forgetCover(w.id);
  markRecolor(w, w.t, v); // 판이 바뀌면 표지·책등 색도 그 판으로(2026-11-15). 표지 메모리는 저장 전에 지워 다시 그릴 때 새로 찾는다
  try { await saveWork({ ...w, y24:v }, msg); } catch (e) { console.error(e); if (raise) throw e; toast(e.userMsg || '저장하지 못했어요. 인터넷 연결을 확인해 주세요'); return; }
  if ($('sheet').open) reshow();
}
// 표지로 세우기(2026-12-26): 책 창 «⋯ 더 보기»에서. v = true 표지, false 책등, undefined 자동. 방문자 화면은 다음 공개 반영 때
async function setFace(w, v) {
  const was = w.face, put = async (f, msg) => { const cur = D.works.get(w.id); if (!cur) return; await saveWork({ ...cur, face:f }, msg); if ($('sheet').open) reshow(); };
  try { await put(v, ''); toastUndo(v === true ? '책장에 표지로 세웠어요' : v === false ? '책장에 책등으로 꽂았어요' : '밑줄 많은 순서로 저절로 골라요', () => put(was, '되돌렸어요')); } catch (e) { saveFailed(e); }
}
function faceTools(w) {
  if (LOCAL || !canPickSpine(w) || !canFace(w)) return []; // 이북리더기·색 책등 보기에서는 표지를 안 세우므로 메뉴도 없다
  const one = (label, v) => { const b = el('button', { className:'copy', type:'button', textContent:label }); b.onclick = () => setFace(w, v); return b; };
  return [w.face !== true ? one('표지로 세우기', true) : null, w.face !== false ? one('책등으로 꽂기', false) : null, typeof w.face === 'boolean' ? one('표지·책등 자동으로', undefined) : null].filter(Boolean);
}
// 예스24 상품 주소(또는 번호)를 붙여 넣으면 책등 그림을 받아 보고 비율을 재서 저장한다. 그림은 저장하지 않는다
function openY24Form(w) {
  const p = y24Picker(w);
  p.findCands(); // 창을 열면 바로 후보를 찾는다
  const real = realOf(w), auto = D.y24[w.id];
  // 창 아래 줄: «색 책등으로»·«되돌리기». 보이는 조건은 옛 spineBox와 같다(범용판은 «찾은 판»(y24.json)이 없어 되돌리기가 없다)
  const back = !LOCAL && (w.y24 === 0 || Array.isArray(w.y24)) ? formBtn(auto ? '찾은 판으로 되돌리기' : '자동으로 되돌리기', async () => { $('form').close(); await setY24(w, 1, '책등을 처음 찾은 판으로 되돌렸어요'); }) : null;
  const off = w.y24 !== 0 && real ? formBtn('색 책등으로', async () => { $('form').close(); await setY24(w, 0, '이 책은 색 책등으로 꽂을게요'); }) : null;
  showForm('책등 바꾸기', [spineState(w), el('small', { textContent:'예스24에서 찾은 판이에요. 책등 사진을 누르면 골라져요.' }), p.cands, field('또는 예스24 상품 주소', p.inp, '예스24에서 맞는 판을 열고 주소를 붙여 넣어요'), p.search, p.msg, p.prev, formTools(off, back)].filter(Boolean), async () => {
    if (!p.got()) throw fail('책등 사진을 고르거나, 책등 사진이 있는 상품 주소를 넣어 주세요');
    await setY24(w, p.got(), LOCAL ? '책등을 바꿨어요' : '책등을 바꿨어요. 방문자 화면은 공개 반영 뒤에 바뀌어요', true);
  }, '이 책등으로');
}
// 예스24 상품 번호로 책등 사진을 받아 [번호, 가로/세로]를 준다. 사진이 없거나(«이미지 없음») 못 받으면 null
function measureSpine(no) {
  return new Promise((done) => {
    const img = new Image(); img.referrerPolicy = 'no-referrer';
    const t = setTimeout(() => done(null), 15000); // 사진이 끝없이 안 오면 한꺼번에 찾기가 거기서 멈춘다
    img.onload = () => { clearTimeout(t); done(notSpine(img) ? null : [String(no), +(img.naturalWidth / img.naturalHeight).toFixed(4)]); };
    img.onerror = () => { clearTimeout(t); done(null); };
    img.src = Y24_IMG(no);
  });
}
// 주소 칸 하나: 붙여 넣으면 책등 사진을 받아 보여 주고, 책등이 맞으면 got()이 [번호, 비율]을 준다(«책등 바꾸기»와 관리의 «책등 다시 찾기»가 같이 씀)
function y24Picker(w, onGot) {
  const inp = el('input', { type:'text', inputMode:'url', placeholder:'https://www.yes24.com/Product/Goods/…', autocomplete:'off' });
  const prev = el('div', { className:'y24-prev' });
  const msg = el('small', { textContent:'' });
  const q = y24Query(w);
  const search = el('a', { href:'https://m.yes24.com/Search?query=' + encodeURIComponent(q), target:'_blank', rel:'noopener', textContent:'예스24에서 이 책 찾기' });
  let got = null, seq = 0;
  const check = () => {
    const no = (inp.value.match(/(?:Goods\/(?:Detail\/)?|goods\/|^\s*)(\d{4,})/) || [])[1];
    got = null; prev.replaceChildren();
    if (!no) { msg.textContent = inp.value.trim() ? '주소에서 상품 번호를 못 찾았어요' : ''; return; }
    const me = ++seq;
    msg.textContent = '책등 사진을 받는 중…';
    const img = el('img', { alt:'', decoding:'async' });
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      if (me !== seq) return;
      const r = img.naturalWidth / img.naturalHeight;
      if (notSpine(img)) { msg.textContent = '이 상품에는 책등 사진이 없어요. 다른 판을 골라 주세요.'; return; }
      got = [no, +r.toFixed(4)];
      msg.textContent = '이 책등으로 바꿀까요?';
      prev.replaceChildren(img);
      if (onGot) onGot(got);
    };
    img.onerror = () => { if (me === seq) msg.textContent = '책등 사진을 받지 못했어요. 번호를 확인해 주세요.'; };
    img.src = Y24_IMG(no);
  };
  inp.addEventListener('input', () => { check(); if (!got && onGot) onGot(null); });
  // 후보 찾기(2026-11-14, 예스24 Open API): 제목·첫 저자로 예스24를 찾아 판마다 책등 사진을 나란히 보인다. 누르면 주소 칸에 번호가 들어가 위와 같이 확인한다.
  // 책등 사진이 없는 판(«이미지 없음» 그림)은 사진이 오면 뺀다. 제목·저자가 맞는 판을 앞에 둔다
  const cands = el('div', { className:'y24-cands', role:'group', ariaLabel:'예스24 판 후보' });
  let asked = null;
  // auto: 사진을 다 받은 뒤 제목·저자가 맞는 판 중 책등 사진이 있는 첫 판을 저절로 누른다(«후보 한꺼번에 찾기», 저장 전에 바꿀 수 있다)
  const findCands = (auto) => asked || (asked = (async () => {
    cands.replaceChildren(el('small', { textContent:'예스24에서 판을 찾는 중…' }));
    let books;
    try { books = (await relayBooks(q, 'y24')).filter((b) => b.y24); } catch (e) { cands.replaceChildren(el('small', { textContent:'예스24에서 찾지 못했어요. «예스24에서 이 책 찾기»로 열어 주소를 붙여 넣어 주세요.' })); asked = null; return; }
    const fit = (b) => spineFit(w, b); // js/spine-tool.js(«책등 다시 찾기»와 같은 판정)
    books.sort((x, y) => fit(y) - fit(x));
    const shown = books.slice(0, 6);
    if (!shown.length) { cands.replaceChildren(el('small', { textContent:'예스24에 맞는 판이 없어요.' })); return; }
    let left = shown.length, settled = 0;
    const none = () => { if (--left === 0) cands.replaceChildren(el('small', { textContent:'찾은 판에 책등 사진이 없어요.' })); };
    const ok = new Map(); // 책등 사진이 있는 판 → 단추
    const allDone = () => { if (++settled < shown.length || !auto || got || inp.value.trim()) return; const first = shown.find((b) => fit(b) && ok.has(b)); if (first) ok.get(first).click(); };
    cands.replaceChildren(...shown.map((b) => {
      const img = el('img', { alt:'', decoding:'async' }); // 사진 없는 판을 바로 빼야 해서 미루지 않고 받는다(L 한 장 약 3KB)
      img.referrerPolicy = 'no-referrer';
      const btn = el('button', { type:'button', title:b.title, ariaLabel:`${b.title}, ${b.publisher} ${b.year}` }, img, el('span', { textContent:[(b.title.match(/\(([^)]*)\)\s*$/) || [])[1], b.publisher, b.year].filter(Boolean).join(' ') })); // 판 이름(«큰글자도서» 등)이 있으면 앞에
      img.onload = () => { if (notSpine(img)) { btn.remove(); none(); } else ok.set(b, btn); allDone(); };
      img.onerror = () => { btn.remove(); none(); allDone(); };
      img.src = Y24_IMG(b.y24);
      btn.onclick = () => { cands.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', x === btn)); inp.value = b.y24; inp.dispatchEvent(new Event('input')); };
      return btn;
    }));
  })());
  return { inp, search, msg, prev, cands, findCands, got:() => got };
}
// 책등 다시 찾기(관리, 2026-11-14 처음 만듦 → 같은 날 일괄 흐름으로 바꿈. 출처: 효니 말 «일괄 다시 찾기를 하고 내가 선택하게 해줘야지 하나씩 언제 누르고 있냐»)
// 실물 책등이 없는 책을 «찾아볼 책»과 «사진 없음으로 확인된 책»(접어 둠)으로 나누고, «한꺼번에 찾기» 한 번으로 여섯 권씩 예스24(중계 src=y24)에서 찾는다.
// 결과는 «찾았어요(맞는 판을 미리 고름) / 직접 골라 주세요 / 못 찾았어요(접힘)» 세 묶음으로만 보이고, «고른 책등 저장» 한 번으로 끝난다.
// 사진 없음·맞는 판 없음으로 끝난 책은 meta/y24tried에 남겨 다음에 열 때 다시 찾지 않는다. 판정·묶음은 js/spine-tool.js(시험 tools/test-spine-tool.js)
const Y24_MISS = { nomatch:'예스24에서 맞는 책을 못 찾음', noside:'찾은 판에 책등 사진이 없음' };
const spineTargets = () => list().filter((w) => w.id && (w.k || 'book') === 'book' && w.known && !w.guess && w.y24 !== 0 && !realOf(w));
const y24Query = (w) => `${String(w.t || '').split(/\s*:\s*/)[0]} ${String(w.a || '').split(/[,·/]/)[0]}`.trim();
// 한 권 찾기: 예스24 판을 찾고 앞의 여섯 판마다 책등 사진을 받아 비율을 잰다. 중계가 실패하면 status:'fail'(기억하지 않음)
async function spineSearch(w) {
  let books;
  try { books = (await relayBooks(y24Query(w), 'y24')).filter((b) => b.y24); } catch (e) { return { w, status:'fail', why:'', cands:[], pick:null }; }
  const top = [...books].sort((x, y) => spineFit(w, y) - spineFit(w, x)).slice(0, 6), photo = {};
  await Promise.all(top.map(async (b) => { const m = await measureSpine(b.y24); if (m) photo[b.y24] = m[1]; }));
  return { w, ...spineResult(w, top, photo) };
}
// 여러 권을 한꺼번에 찾는 뼈대(«빈 칸 채우기»·«책등 다시 찾기»가 같이 씀, 2026-11-14): size권씩 같이 찾고 «멈추기»·«이어서 찾기».
// 멈추면 그때 찾고 있던 묶음까지는 보여 준다. 창을 닫거나 다른 창으로 바뀌면 멈춘다. busy()인 동안 저장은 막는다(각 창의 저장에서 확인)
function batchRun({ todo, size, job, onEach, progress, done }) {
  const go = el('button', { className:'btn', type:'button', textContent:'한꺼번에 찾기' });
  const stop = el('button', { className:'btn ghost', type:'button', textContent:'멈추기', hidden:true });
  let run = 0, busy = false;
  go.onclick = async () => {
    const mine = ++run, items = todo(), host = $('form-body').firstChild; // 이 창의 머리(다른 창이 열리면 바뀐다)
    const alive = () => $('form').open && host && host.isConnected;
    busy = true; go.hidden = true; stop.hidden = false; stop.disabled = false;
    for (let i = 0; i < items.length && mine === run && alive(); i += size) {
      progress(i, items.length);
      const got = await Promise.all(items.slice(i, i + size).map(job));
      got.forEach(onEach); // 창을 닫았어도 그 묶음 결과는 남긴다(검토자 재현: 버려지면 다시 열 때 그 책들을 또 찾았다)
      if (!alive()) break;
    }
    busy = false; stop.hidden = true;
    const left = todo().length;
    if (alive()) { go.textContent = '이어서 찾기'; go.hidden = !left; }
    done(!left, alive()); // 창을 닫아 멈췄어도 부른다(찾은 결과를 기억하게). 둘째 값이 false면 화면은 그리지 않는다(닫힌 창이 새 창의 카드를 가져가지 않게, 검토자 재현)
  };
  stop.onclick = () => { run++; stop.disabled = true; };
  return { go, stop, busy:() => busy };
}
const SPINE = { res:new Map(), again:false, open:{}, flying:new Set() }; // 이 세션에서 찾은 결과(창을 닫아도 남아 다시 열면 이어서 보인다). again: «다시 찾아보기»를 눌렀음
function openSpineTool({ lib } = {}) { // lib: true 내 서재 관리 «서재 책등 다시 찾기»(2026-11-27) — 서재 책만, 이어지지 않은 책은 서재 칸 library/{id}.y24에 / 'want' 읽고 싶은 책(2026-11-27 쪽지 imwyek8kt5lcy)
  const targets = (lib === true ? libSpineTargets() : lib === 'want' ? libSpineTargets('want') : spineTargets()).sort((a, b) => KO.compare(titleOf(a), titleOf(b)));
  const ids = new Set([...spineTargets(), ...libSpineTargets(), ...libSpineTargets('want')].map((w) => w.id)); // 다른 범위(전체·서재)에서 찾은 결과는 남긴다
  [...SPINE.res.keys()].forEach((id) => { if (!ids.has(id)) SPINE.res.delete(id); else { const r = SPINE.res.get(id), t = targets.find((w) => w.id === id); if (t) r.w = t; delete r.el; } }); // 그사이 책등이 생긴 책은 빼고, 카드는 이 창에서 새로 만든다(옛 창의 «고른 책 n권»을 고치지 않게, 검토자 재현)
  const tried = () => ((D.priv.meta || {}).y24tried || {});
  // 이 세션에서 이미 찾아본 책은 기억(y24tried)에 올라가도 결과 묶음에 남기고, 접힌 «확인된 책» 목록에는 겹쳐 넣지 않는다
  const split = () => { const s = splitTargets(targets, D.y24miss, tried(), SPINE.again), seen = (w) => SPINE.res.has(w.id); return { todo:[...s.todo, ...s.known.filter(seen)], known:s.known.filter((w) => !seen(w)) }; };
  const todo = () => split().todo.filter((w) => { const r = SPINE.res.get(w.id); return (!r || r.status === 'fail') && !SPINE.flying.has(w.id); }); // 닫힌 창에서 아직 찾는 중인 책은 빼서 두 번 찾지 않는다
  const head = el('p', { className:'warn', role:'status' });
  const groups = el('div', { className:'spine-groups' });
  const count = el('small', { className:'pick-count', role:'status' });
  const results = () => targets.map((w) => SPINE.res.get(w.id)).filter(Boolean);
  const sum = () => { count.textContent = `고른 책 ${Object.keys(pickedSpines(results())).length}권`; };
  const summary = () => {
    const s = split(), g = groupResults(results()), left = todo().length;
    if (!targets.length) return lib === true ? '서재 책 모두 실물 책등 사진이 있어요.' : lib === 'want' ? '읽고 싶은 책 모두 실물 책등 사진이 있어요.' : '모든 책에 실물 책등 사진이 있어요.';
    const done = results().length ? ` 찾았어요 ${g.found.length} · 직접 골라 주세요 ${g.pick.length} · 못 찾았어요 ${g.none.length}.` : '';
    return `찾아볼 책 ${s.todo.length}권${left && left < s.todo.length ? `(남은 책 ${left}권)` : ''} · 예스24에 책등 사진이 없다고 확인된 책 ${s.known.length}권(맨 아래 접어 둠).${done}`;
  };
  // 카드: 제목·저자 + 후보 책등 사진. 사진을 누르면 그 판, 고른 사진을 다시 누르면 «이 책은 안 바꿈»
  const card = (r) => {
    const row = el('div', { className:'dup-row spine-row' });
    const btns = r.cands.map((c) => {
      const img = el('img', { alt:'', decoding:'async', loading:'lazy' }); img.referrerPolicy = 'no-referrer'; img.src = Y24_IMG(c.no);
      const b = el('button', { type:'button', title:c.title, ariaLabel:`${c.title}, ${c.publisher} ${c.year}` }, img, el('span', { textContent:[(c.title.match(/\(([^)]*)\)\s*$/) || [])[1], c.publisher, c.year].filter(Boolean).join(' ') }));
      b.onclick = () => { r.pick = r.pick === c.no ? null : c.no; paint(); sum(); };
      return [c, b];
    });
    const paint = () => { btns.forEach(([c, b]) => b.setAttribute('aria-pressed', String(r.pick === c.no))); row.classList.toggle('picked', !!r.pick); };
    paint();
    r.paint = paint;
    row.append(el('strong', { textContent:titleOf(r.w) }), el('div', { className:'when', textContent:[r.w.a || '저자 없음', r.w.p].filter(Boolean).join(' · ') }),
      el('div', { className:'y24-cands', role:'group', ariaLabel:'예스24 판 후보' }, btns.map(([, b]) => b)));
    return row;
  };
  // 못 찾은 책: 예스24 찾기 링크와 «주소로 넣기»(옛 줄과 같은 y24Picker)
  const missRow = (r) => {
    const row = el('div', { className:'dup-row spine-row' });
    const p = y24Picker(r.w, (g) => { r.manual = g; row.classList.toggle('picked', !!g); sum(); });
    if (r.manual) { p.inp.value = r.manual[0]; row.classList.add('picked'); } // 다시 연 창에서도 넣어 둔 주소가 보이게(다시 확인하지 않아 r.manual이 잠깐 비지 않는다)
    row.append(el('strong', { textContent:titleOf(r.w) }), el('div', { className:'when', textContent:[r.w.a || '저자 없음', r.status === 'fail' ? '찾다가 끊겼어요(«이어서 찾기»로 다시)' : Y24_MISS[r.why]].filter(Boolean).join(' · ') }),
      el('div', { className:'memo-foot' }, p.search), el('details', {}, el('summary', { textContent:'주소로 넣기' }), p.inp), p.msg, p.prev,
      // 다시 찾기(2026-11-15): 찾는 말을 고쳐 예스24 판을 찾고, 고르면 주소 칸에 번호가 들어가 책등 사진을 확인한다
      rowSearch(y24Query(r.w), (b) => { p.inp.value = b.y24; p.inp.dispatchEvent(new Event('input')); }, { only:'y24' }));
    return row;
  };
  const elOf = (r) => r.el || (r.el = r.status === 'found' || r.status === 'pick' ? card(r) : missRow(r));
  const draw = () => {
    const g = groupResults(results()), s = split();
    const kids = [];
    if (g.found.length) kids.push(el('h3', { className:'sec', textContent:`찾았어요 ${g.found.length}` }), el('small', { textContent:'제목·저자가 맞는 판을 골라 뒀어요. 다른 사진을 누르면 그 판으로, 고른 사진을 다시 누르면 이 책은 그대로 둬요.' }), el('div', { className:'fill-list' }, g.found.map(elOf)));
    if (g.pick.length) kids.push(el('h3', { className:'sec', textContent:`직접 골라 주세요 ${g.pick.length}` }), el('small', { textContent:'책등 사진은 있는데 제목·저자가 딱 맞지 않아 골라 두지 않았어요.' }), el('div', { className:'fill-list' }, g.pick.map(elOf)));
    // 접힌 묶음은 펼친 상태를 기억한다(찾는 중 여섯 권마다 다시 그려도 닫히지 않게)
    const fold = (key, ...inner) => { const d = el('details', { className:'spine-fold', open:!!SPINE.open[key] }, ...inner); d.addEventListener('toggle', () => { SPINE.open[key] = d.open; }); return d; };
    if (g.none.length) kids.push(fold('none', el('summary', { textContent:`못 찾았어요 ${g.none.length}` }), el('div', { className:'fill-list' }, g.none.map(elOf))));
    if (s.known.length) {
      const again = el('button', { className:'copy', type:'button', textContent:'다시 찾아보기' });
      again.onclick = () => { SPINE.again = true; draw(); head.textContent = summary(); ready(); };
      kids.push(fold('known', el('summary', { textContent:`예스24에 책등 사진이 없다고 확인된 책 ${s.known.length}권` }),
        el('small', { textContent:'예스24에 사진이 새로 올라왔을 수 있어요. «다시 찾아보기»를 누르면 이 책들도 «한꺼번에 찾기»에 넣어요.' }), el('div', { className:'memo-foot' }, again),
        el('ul', { className:'spine-known' }, s.known.map((w) => el('li', { textContent:`${titleOf(w)} · ${Y24_MISS[triedWhy(w.id, D.y24miss, tried())] || ''}` })))));
    }
    groups.replaceChildren(...kids);
  };
  // 찾기가 끝나거나 멈추면 «사진 없음·맞는 판 없음»을 한 번에 기억한다(이번에 사진을 찾은 책은 지난 기억을 지운다). 실패해도 창은 그대로
  const remember = async () => {
    const all = results(), t = tried();
    const patch = { ...triedPatch(all.filter((r) => t[r.w.id] !== r.why)), ...triedClear(all, t) };
    if (!Object.keys(patch).length) return;
    try {
      await write('meta/y24tried', patch, 'update');
      const m = D.priv.meta = D.priv.meta || {}, next = { ...(m.y24tried || {}) };
      Object.entries(patch).forEach(([k, v]) => { if (v === null) delete next[k]; else next[k] = v; });
      m.y24tried = next;
    } catch (e) { console.error(e); }
  };
  const batch = batchRun({
    todo, size:6, job:(w) => { SPINE.flying.add(w.id); return spineSearch(w).finally(() => SPINE.flying.delete(w.id)); },
    onEach:(r) => { const old = SPINE.res.get(r.w.id); if (old) delete old.el; SPINE.res.set(r.w.id, r); },
    progress:(i, n) => { const g = groupResults(results()); head.textContent = `찾는 중 ${Math.min(i + 6, n)}/${n} · 찾음 ${g.found.length + g.pick.length}`; draw(); sum(); },
    done:(full, live) => { remember(); if (!live) return; head.textContent = summary(); draw(); sum(); },
  });
  const ready = () => { const n = todo().length; batch.go.hidden = !n; batch.go.textContent = results().length && n ? '이어서 찾기' : '한꺼번에 찾기'; };
  const allOn = el('button', { className:'copy', type:'button', textContent:'찾은 책 모두 고르기' });
  allOn.onclick = () => { results().forEach((r) => { if (r.status === 'found' && !r.pick) { r.pick = (r.cands.find((c) => c.fit) || r.cands[0]).no; r.paint && r.paint(); } }); sum(); };
  const allOff = el('button', { className:'copy', type:'button', textContent:'모두 풀기' });
  allOff.onclick = () => { results().forEach((r) => { if (r.pick) { r.pick = null; r.paint && r.paint(); } if (r.manual) { r.manual = null; delete r.el; } }); draw(); sum(); };
  head.textContent = summary(); draw(); sum(); ready();
  showForm(lib === true ? '서재 책등 다시 찾기' : lib === 'want' ? '읽고 싶은 책 책등 찾기' : '책등 다시 찾기', [head, el('div', { className:'actions' }, batch.go, batch.stop), groups], async () => {
    if (batch.busy()) throw fail('찾는 중이에요. 다 찾거나 «멈추기»를 누른 뒤 저장해 주세요.');
    const picked = pickedSpines(results());
    if (!Object.keys(picked).length) throw fail('저장할 책등을 하나 이상 골라 주세요');
    const out = {}, libOut = {};
    Object.entries(picked).forEach(([id, v]) => {
      if (id.startsWith('lib_')) { const it = D.lib.find((x) => 'lib_' + x.id === id); if (it) { const { id:_, ...data } = { ...it, y24:v }; libOut[it.id] = JSON.parse(JSON.stringify(data)); } return; } // 서재에만 있는 책
      const cur = D.works.get(id); if (cur) out[id] = storedWork({ ...cur, y24:v });
    });
    if (Object.keys(out).length) await write('works', out, 'update');
    if (Object.keys(libOut).length) { await write('library', libOut, 'update'); Object.entries(libOut).forEach(([id, v]) => { setPriv('library', id, v); SPINE.res.delete('lib_' + id); }); }
    Object.entries(out).forEach(([id, v]) => { setPriv('works', id, v); SPINE.res.delete(id); forgetCover(id); const cur = D.works.get(id); if (cur) markRecolor(cur, cur.t, v.y24); }); // 판이 바뀌면 표지도 그 판으로(2026-11-15)
    refreshAll();
    toast(`${Object.keys(out).length + Object.keys(libOut).length}권의 책등을 바꿨어요${LOCAL || !Object.keys(out).length ? '' : '. 방문자 화면은 공개 반영 뒤에 바뀌어요'}`);
  }, '고른 책등 저장');
  $('form-body').querySelector('.form-foot').prepend(el('div', { className:'pick-sum' }, count, allOn, allOff)); // 저장 단추 옆에 붙어 스크롤해도 보인다
  if (!targets.length) $('form-body').querySelector('.form-foot').hidden = true; // 찾을 책이 없으면 저장 단추도 없다
}
if ($('refindSpines')) $('refindSpines').onclick = openSpineTool;
/* ---------- 내 서재 관리 (2026-11-27, 효니 쪽지 imwx6ye9kn0m1 «내 서재에 꽂힌 책도 관리 페이지로 책등 다시 찾기나 이런 기능 지원해줘(관리 탭을 따로두거나)») ----------
   내 서재 탭 «관리»(접는 칸 fold.lib): 돌려준 책 기록 남기기 · 읽은 책과 잇기 · 서재 책등 다시 찾기. 모두 «모아 보기 → 고르기 → 한 번에 저장».
   새 칸: library/{id}.y24(서재에만 있는 책의 책등 [번호, 비율]), library/{id}.norec(돌려준 책을 기록 없이 둠). publish.js는 library를 읽지 않는다 */
const libPseudo = (it) => ({ id:'lib_' + it.id, lib:it.id, t:it.t || '', a:it.a || '', p:it.p || '', th:libThemes(it), k:'book', known:true, recs:[], notes:[], marks:[], y24:it.y24 });
function libSpineTargets(scope) { // 서재에 꽂힌 책 중 실물 책등이 없는 책: 이어진 읽은 책은 그 책(works에 저장), 안 이어진 책은 서재 칸(lib_ 키)
  if (!S.owner) return [];
  if (scope === 'want') return D.lib.filter(wantSpineless).map(libPseudo); // 읽고 싶은 책(아직 안 읽은 책): 늘 서재 칸(library/{id}.y24)에
  const act = D.lib.filter(isActive), linked = new Set(act.filter((x) => !Array.isArray(x.y24)).map(libWork).filter(Boolean).map((w) => w.id));
  return [...spineTargets().filter((w) => linked.has(w.id)), ...act.filter((x) => !libWork(x) && x.t && !Array.isArray(x.y24) && x.y24 !== 0).map(libPseudo)];
}
const libData = (it) => { const { id, ...data } = it; return JSON.parse(JSON.stringify(data)); };
const libTitleSort = (a, b) => KO.compare(leadTrim(a.t), leadTrim(b.t));
// 고르기 칸 하나(체크): 저장 단추 옆 «고른 책 n권»과 같이 쓴다
function libCheckRow(on, main, sub, onChange) {
  const box = el('input', { type:'checkbox', checked:on });
  box.onchange = () => onChange(box.checked);
  return el('label', { className:'check lib-pick' }, box, el('span', {}, el('strong', { textContent:main }), sub ? el('small', { className:'when', textContent:` ${sub}` }) : null));
}
function openLibLinkTool() {
  const rows = D.lib.filter((x) => x.st !== 'want' && !libWork(x) && x.t).sort(libTitleSort);
  const found = [], none = [];
  rows.forEach((it) => { const w = readMatch(it.t, it.a); if (!w) { none.push(it); return; } const others = D.lib.filter((x) => x.id !== it.id && x.st !== 'want' && libWork(x) && libWork(x).id === w.id).length; found.push({ it, w, on:!others, others }); });
  const count = el('small', { className:'pick-count', role:'status' });
  const sum = () => { count.textContent = `고른 책 ${found.filter((r) => r.on).length}권`; };
  const kids = [el('p', { className:'warn', textContent:rows.length ? `읽은 책과 이어지지 않은 서재 책 ${rows.length}권 · 같은 제목·저자의 읽은 책을 찾은 책 ${found.length}권.` : '서재 책이 모두 읽은 책과 이어져 있어요.' })];
  if (found.length) kids.push(el('small', { textContent:'이으면 서재 책등이 읽은 책의 책등(표지 색·실물 책등)으로 보이고, 책 창에 그 책의 기록이 보여요. 다른 서재 책이 이미 이어진 읽은 책은 골라 두지 않았어요.' }),
    el('div', { className:'fill-list' }, found.map((r) => libCheckRow(r.on, r.it.t, `→ 읽은 책 «${titleOf(r.w)}»${r.w.a ? ` (${firstAuthorOf(r.w.a)})` : ''}${r.others ? ` · 이미 서재 책 ${r.others}권이 이어짐` : ''}`, (v) => { r.on = v; sum(); }))));
  if (none.length) kids.push(el('details', { className:'spine-fold' }, el('summary', { textContent:`같은 책을 못 찾았어요 ${none.length}` }),
    el('small', { textContent:'제목이나 저자가 달라 저절로 못 이었어요. 책을 눌러 «서재 정보 고치기»의 제목 칸에서 읽은 책을 골라 주세요.' }),
    el('ul', { className:'spine-known' }, none.map((it) => { const b = el('button', { className:'linkish', type:'button', textContent:[it.t, libAuthor(it)].filter(Boolean).join(' · ') }); b.onclick = () => openLibForm(it); return el('li', {}, b); }))));
  showForm('읽은 책과 잇기', kids, async () => {
    const pick = found.filter((r) => r.on);
    if (!pick.length) throw fail('이을 책을 하나 이상 골라 주세요');
    const out = {};
    pick.forEach((r) => { out[r.it.id] = libData({ ...r.it, w:r.w.id }); });
    await write('library', out, 'update');
    Object.entries(out).forEach(([id, v]) => setPriv('library', id, v));
    refreshAll();
    toast(`서재 책 ${pick.length}권을 읽은 책과 이었어요`);
  }, '고른 책 잇기');
  if (found.length) { $('form-body').querySelector('.form-foot').prepend(el('div', { className:'pick-sum' }, count)); sum(); }
  else $('form-body').querySelector('.form-foot').hidden = true;
}
// 돌려준 책 기록 남기기: 돌려준 빌린 책 중 빌린 동안의 기록이 없는 책(«기록 안 남길래요»로 둔 책 빼고)을 모아 책마다 다 읽음/덜 읽음/안 남김
function openReturnRecTool() {
  const items = D.lib.filter(needsReturnRec).sort((a, b) => lastBack(b).back.localeCompare(lastBack(a).back));
  const picks = new Map(); // 서재 id → 'done'|'part'|'want'|'skip'
  const count = el('small', { className:'pick-count', role:'status' });
  const sum = () => { const n = (k) => [...picks.values()].filter((v) => v === k).length; count.textContent = `다 읽음 ${n('done')} · 덜 읽음 ${n('part')} · 읽고 싶음 ${n('want')} · 안 남김 ${n('skip')}`; };
  const where = (it) => { const w = returnWork(it); return w ? `읽은 책 «${titleOf(w)}»에 기록을 더해요` : '새 읽은 책으로 꽂아요'; };
  const row = (it) => {
    const l = lastBack(it), name = `rr${it.id}`;
    const segs = el('div', { className:'segs', role:'radiogroup', ariaLabel:`«${it.t}» 기록` }, [['done', '다 읽음'], ['part', '덜 읽음'], wantFolds(it) ? null : ['want', '읽고 싶음'], ['skip', '안 남김']].filter(Boolean).map(([v, t]) => {
      const inp = el('input', { type:'radio', name, value:v });
      inp.onchange = () => { picks.set(it.id, v); sum(); };
      return el('label', { className:'seg' }, inp, el('span', { textContent:t }));
    }));
    return el('div', { className:'dup-row' }, el('strong', { textContent:it.t || '제목 없음' }),
      el('div', { className:'when', textContent:[fromWho(l.who), l.d ? `${l.d} 빌림` : '', `${l.back} 돌려줌`, where(it)].filter(Boolean).join(' · ') }), segs);
  };
  const kids = [el('p', { className:'warn', textContent:items.length ? `돌려준 빌린 책 중 읽은 기록이 없는 책 ${items.length}권. 고르지 않은 책은 그대로 둬요.` : '돌려준 빌린 책은 모두 기록이 있어요.' })];
  if (items.length) kids.push(el('small', { textContent:'기록 날짜는 돌려준 날이에요. 별점·한 줄 평은 나중에 책 창 «기록 고치기»에서 더해요. «읽고 싶음»은 기록 없이 읽고 싶은 책으로 옮겨요. «안 남김»은 이 목록에 다시 안 나와요.' }), el('div', { className:'fill-list' }, items.map(row)));
  showForm('돌려준 책 기록 남기기', kids, async () => {
    if (!picks.size) throw fail('책마다 다 읽음·덜 읽음·읽고 싶음·안 남김 중 하나를 골라 주세요');
    const works = {}, lib = {}, made = [], wanted = new Set(); // wanted: 이 저장에서 읽고 싶은 책으로 옮긴 제목(같은 책 서재 칸이 둘이면 하나만 옮김)
    for (const it of items) {
      const v = picks.get(it.id);
      if (!v) continue;
      const l = lastBack(it);
      if (v === 'skip') { lib[it.id] = libData({ ...it, norec:l.back }); continue; }
      if (v === 'want') { const x = toWant(it, l.back, wanted); if (x.st === 'want') wanted.add(norm(it.t || '')); lib[it.id] = libData(x); continue; }
      const rec = { d:l.back, r:null, l:'', b:'' };
      if (v === 'part') rec.st = 'unread';
      // 같은 저장에서 방금 만든 책도 본다(검토자 재현: 같은 책 서재 칸이 둘이면 새 읽은 책이 둘 생겼다)
      const key = `${norm(it.t)}|${squeeze(firstAuthorOf(it.a || ''))}`;
      const have = returnWork(it) || (made.find((m) => m.key === key) || {}).w || null;
      let w = have ? (works[have.id] ? { ...have, ...works[have.id], id:have.id } : have) : null;
      if (w) w = settleRecs({ ...w, recs:[...w.recs, rec] });
      else {
        const id = DEMO ? `demo${Date.now()}${made.length}` : await fb.newId();
        w = { id, t:it.t, a:it.a || '', p:it.p || '', k:'book', th:libThemes(it), recs:[rec], notes:[], known:true, y:l.back.slice(0, 4), fd:l.back };
        if (v === 'part') w.unread = true;
        made.push({ key, w });
      }
      works[w.id] = storedWork(w);
      lib[it.id] = libData({ ...it, w:w.id });
    }
    if (Object.keys(works).length) await write('works', works, 'update');
    if (Object.keys(lib).length) await write('library', lib, 'update');
    Object.entries(works).forEach(([id, v]) => setPriv('works', id, v));
    Object.entries(lib).forEach(([id, v]) => setPriv('library', id, v));
    refreshAll();
    const n = Object.keys(works).length;
    const wn = wanted.size, said = [n ? `${n}권을 읽은 책 기록으로 남겼어요${made.length ? `(새로 꽂은 책 ${made.length}권)` : ''}` : '', wn ? `${wn}권을 읽고 싶은 책에 담았어요` : ''].filter(Boolean);
    toast(said.length ? said.join(' · ') : '기록 없이 돌려준 책으로 뒀어요');
  }, '한 번에 저장');
  if (items.length) { $('form-body').querySelector('.form-foot').prepend(el('div', { className:'pick-sum' }, count)); sum(); }
  else $('form-body').querySelector('.form-foot').hidden = true; // 할 일이 없으면 저장 단추도 없다(검토자 지적)
}
// 서재 옮기기(2026-11-27, 집 서재·학교 서재): 서재에 꽂힌 책을 한 목록으로(지금 학교 서재인 책은 체크), 찾는 말로 좁혀 체크를 바꾸고 한 번에 저장.
// 바뀐 책만 library/{id}.room을 쓴다. 학교로 옮긴 책의 위치(where)는 지운다(집 칸 이름이 학교에 남지 않게, 학교 안 칸은 서재 정보 고치기에서)
function openRoomTool() {
  const rows = D.lib.filter(isActive).sort(libTitleSort);
  const want = new Map(rows.map((it) => [it.id, roomOf(it) === 'school']));
  const count = el('small', { className:'pick-count', role:'status' });
  const changed = () => rows.filter((it) => want.get(it.id) !== (roomOf(it) === 'school'));
  const sum = () => { const c = changed(), toS = c.filter((it) => want.get(it.id)).length; count.textContent = `학교로 ${toS}권 · 집으로 ${c.length - toS}권`; };
  const q = el('input', { className:'search', type:'search', placeholder:'제목, 저자, 주제 찾기', ariaLabel:'옮길 책 찾기' });
  const list = el('div', { className:'fill-list' });
  const draw = () => {
    const shown = rows.filter((it) => !q.value.trim() || hasAll(squeeze([it.t, it.a, it.p, it.where, ...libThemes(it)].filter(Boolean).join(' ')), q.value));
    list.replaceChildren(...shown.map((it) => libCheckRow(want.get(it.id), it.t || '제목 없음', [libAuthor(it), it.st === 'in' ? '빌려 온 책' : '', roomOf(it) === 'school' ? '지금 학교 서재' : '지금 집 서재'].filter(Boolean).join(' · '), (v) => { want.set(it.id, v); sum(); })));
  };
  q.addEventListener('input', draw);
  const allOn = el('button', { className:'copy', type:'button', textContent:'보이는 책 모두 학교로' });
  allOn.onclick = () => { list.querySelectorAll('input[type=checkbox]').forEach((c) => { if (!c.checked) { c.checked = true; c.onchange(); } }); };
  const allOff = el('button', { className:'copy', type:'button', textContent:'보이는 책 모두 집으로' });
  allOff.onclick = () => { list.querySelectorAll('input[type=checkbox]').forEach((c) => { if (c.checked) { c.checked = false; c.onchange(); } }); };
  draw();
  showForm('서재 옮기기', [el('p', { className:'warn', textContent:rows.length ? '체크한 책은 학교 서재, 체크하지 않은 책은 집 서재예요. 체크를 바꾼 책만 옮겨요.' : '서재에 꽂힌 책이 없어요.' }),
    el('small', { textContent:'같은 책이 집과 학교에 다 있으면 옮기지 말고, 학교 서재를 보면서 «한 권 꽂기»로 하나 더 꽂아 주세요.' }), q, el('div', { className:'memo-foot' }, allOn, allOff), list], async () => {
    const c = changed();
    if (!c.length) throw fail('옮길 책이 없어요. 체크를 바꿔 주세요');
    const out = {};
    c.forEach((it) => { const toS = want.get(it.id), next = setRoom({ ...it }, toS ? 'school' : 'home'); if (toS) next.where = ''; out[it.id] = libData(next); });
    await write('library', out, 'update');
    Object.entries(out).forEach(([id, v]) => setPriv('library', id, v));
    refreshAll();
    const toS = c.filter((it) => want.get(it.id)).length;
    toast([toS ? `학교 서재로 ${toS}권` : '', c.length - toS ? `집 서재로 ${c.length - toS}권` : ''].filter(Boolean).join(' · ') + ' 옮겼어요');
  }, '옮기기');
  if (rows.length) { $('form-body').querySelector('.form-foot').prepend(el('div', { className:'pick-sum' }, count)); sum(); }
  else $('form-body').querySelector('.form-foot').hidden = true;
}
// 관리 단추 글자에 할 일 수(돌려준 책 기록·이을 책)
function syncLibTools() {
  if (!$('libToolsPanel') || !S.owner) return;
  const rr = D.lib.filter(needsReturnRec).length, ln = D.lib.filter((x) => x.st !== 'want' && !libWork(x) && x.t && readMatch(x.t, x.a)).length;
  $('libReturnRec').textContent = rr ? `돌려준 책 기록 남기기 ${rr}` : '돌려준 책 기록 남기기';
  $('libLink').textContent = ln ? `읽은 책과 잇기 ${ln}` : '읽은 책과 잇기';
  $('foldLibTools').textContent = rr + ln ? `관리 ${rr + ln}` : '관리';
}
if ($('libRoomMove')) $('libRoomMove').onclick = openRoomTool;
if ($('libReturnRec')) { $('libReturnRec').onclick = openReturnRecTool; $('libLink').onclick = openLibLinkTool; $('libSpines').onclick = () => openSpineTool({ lib:true }); }
// 책 창 제목 아래 «시리즈 토지 · 1 2 3»(2026-11-15). 지금 권은 진하게, 책장에 있는 권만. 누르면 창을 겹치지 않고 그 권으로 바꿔 연다(방문자에게도)
function seriesChips(w) {
  const g = w.id && D.series && D.series.get(w.id);
  if (!g) return null;
  const chips = g.ids.filter((id) => D.works.has(id)).map((id) => {
    const x = D.works.get(id), v = g.vol[id];
    const b = el('button', { type:'button', className:'series-vol', textContent:v != null ? String(v) : titleOf(x), title:titleOf(x) });
    if (id === w.id) { b.setAttribute('aria-current', 'true'); b.disabled = true; }
    else b.onclick = () => { S.cur = { id }; openBook(id, $('sheet').returnEl); };
    return b;
  });
  return el('nav', { className:'series-row', ariaLabel:`시리즈 ${g.name}` }, el('span', { textContent:`시리즈 ${g.name}` }), chips);
}
// 왼쪽 면은 책 정보, 오른쪽 면은 글. 폰에서는 한 면으로 이어진다
function renderTome(w, item, from) {
  const close = el('button', { className:'close', type:'button', textContent:'×', ariaLabel:'닫기' });
  close.onclick = closeBook;
  const kindName = (KINDS.find((k) => k[0] === w.k) || [,''])[1];
  const rv = reviewsOf(w);
  const byline = [w.a, w.p, kindName === '책' ? '' : kindName].filter(Boolean).join(' · ');
  const cq = coverQuote(w);
  const cover = coverImage(w);
  const left = [el('div', { className:'title-page' }, cover, el('h2', { id:'sheet-title', textContent:titleOf(w) }), seriesChips(w), el('p', { className:'by', textContent:byline }),
    cq ? el('figure', { className:'cover-q' }, el('blockquote', { textContent:cq.q }), cq.where ? el('figcaption', { textContent:cq.where }) : null) : null)];
  // 읽기 상태(2026-11-15, 효니 쪽지 «읽는 중 완독은 온오프 버튼»): 주인에게는 예전 «읽는 중» 글자 자리에 세 칸 단추, 방문자에게는 글자만
  if (S.owner && w.id && w.k === 'book' && !hasDoneRec(w)) left.push(readingSegs(w));
  else if (isReading(w) || isNotRead(w)) left.push(el('p', { className:'by', textContent:isReading(w) ? '읽는 중' : '안 읽음' }));
  if (w.th.length) left.push(el('div', { className:'title-tags' }, w.th.map((t) => { const s = el('span', { className:'tag', textContent:t }); s.style.background = themeVar(t); return s; })));
  if (w.guess && S.owner) left.push(el('p', { className:'warn', textContent:'제목과 저자는 메모 내용으로 추정한 것이에요. 틀렸으면 고쳐 주세요.' }));
  if (S.owner && !LOCAL && w.id && w.k === 'book' && !w.known && relayOn()) left.push(guessBox(w));
  const body = [];
  const rvBlog = rv.filter((p) => p.blog), rvIg = rv.filter((p) => !p.blog);
  if (rvBlog.length) body.push(el('h3', { className:'sec', textContent:`블로그 글 ${rvBlog.length}` }), rvBlog.map((p) => postBlock(p)));
  if (rvIg.length) body.push(el('h3', { className:'sec', textContent:`인스타 서평 ${rvIg.length}` }), rvIg.map((p) => postBlock(p, { ownerTools:true, inWork:w.id })));
  // 방문자에게는 공개본(public.json의 ms=[[본문, 날짜]])에 올라간 글만 보인다. 주인은 아래에서 자기 기록·메모를 그대로 본다
  if (!S.owner && (w.ms || []).length) body.push(el('h3', { className:'sec', textContent:`남긴 글 ${w.ms.length}` }), w.ms.map((x) => el('div', { className:'memo' }, x[1] ? el('div', { className:'when', textContent:x[1] }) : null, el('p', { className:'post-text', textContent:x[0] }))));
  // 공개 한 줄 평(2026-11-15): public.json의 ls=[[한 줄 평, 날짜]]. 주인이 «한 줄 평 공개»를 켰을 때 tools/publish.js가 넣는다
  if (!S.owner && (w.ls || []).length) body.push(el('h3', { className:'sec', textContent:`한 줄 평 ${w.ls.length}` }), w.ls.map((x) => el('div', { className:'memo' }, x[1] ? el('div', { className:'when', textContent:x[1] }) : null, el('p', { className:'line', textContent:x[0] }))));
  if (!S.owner && !rvIg.length && !(w.ms || []).length && !(w.ls || []).length) body.push(el('p', { className:'warn', textContent:w.k === 'film' ? '아직 쓴 감상이 없는 작품이에요.' : '아직 쓴 서평이 없는 책이에요.' }));
  let lib = null;
  if (S.owner) {
    lib = libBox(item, w);
    if (lib.box) left.push(lib.box);
    if (!LOCAL && w.id && isOnlyMe(w)) left.push(el('p', { className:'only-state' }, el('span', { className:'only-tag', textContent:'이 책 전체 나만 보기' }), el('small', { textContent:onlyMeText(w) })));
    if (!rv.length && !w.recs.length && !w.notes.length && !w.marks.length) {
      const kids = [el('p', { className:'warn', textContent:w.id ? '아직 남긴 글이 없어요.' : '아직 읽은 기록이 없어요.' })];
      if (!w.id) { const go = el('button', { className:'btn', type:'button', textContent:'읽고 기록 남기기' }); go.onclick = () => openBookForm(null, { pre:item }); kids.push(go); }
      body.push(el('div', { className:'blank-page' }, kids));
    }
    if (w.recs.length) {
      body.push(el('h3', { className:'sec' }, w.k === 'film' ? '내 감상 기록' : '내 독서 기록', baseOnlyTag()));
      w.recs.forEach((r, i) => {
        const score = r.r == null ? '' : starText(r.r);
        body.push(el('div', { className:'memo' },
          el('div', { className:'when' }, [r.d || '날짜 없음', r.st === 'unread' ? '읽는 중·미완독' : '', score].filter(Boolean).join(' · '), visTag(r.pub === true)),
          r.l ? el('p', { className:'line' }, r.l, lineToggle(w, i)) : null,
          r.b ? el('p', { className:'post-text', textContent:r.b }) : null,
          itemTools(w, { edit:() => openRecForm(w, i) })));
      });
    }
    if (w.marks.length) {
      body.push(el('h3', { className:'sec' }, `밑줄 ${w.marks.length}`, LOCAL ? null : el('span', { className:'only-tag', textContent:'문장은 기본 공개' })));
      marksInOrder(w).forEach((m) => body.push(markRow(w, m)));
    }
    if (w.notes.length) {
      body.push(el('h3', { className:'sec' }, `메모 ${w.notes.length}`, baseOnlyTag()));
      w.notes.forEach((n, i) => body.push(el('div', { className:'memo' + (S.justMemo === `${w.id}:${i}` ? ' just' : '') },
        el('div', { className:'when' }, [n.d, n.v, n.g ? '내용으로 이 책에 연결함' : '', n.s === 'want' ? '읽고 싶음' : n.s === 'reading' ? '읽는 중' : ''].filter(Boolean).join(' · ') || '날짜 없음', visTag(n.pub === true)),
        n.b ? el('p', { className:'post-text', textContent:n.b }) : el('p', { className:'line none', textContent:n.l || '본문 없음' }),
        itemTools(w, { edit:() => openMemoForm(w, i) }))));
    }
    if (w.archived && w.archived.length) {
      const open = el('button', { className:'copy', type:'button', textContent:`보관한 메모 ${w.archived.length}` });
      open.onclick = () => openMemoBin(w.id);
      body.push(el('div', { className:'memo-foot' }, open));
    }
  }
  const share = el('button', { className:'copy', type:'button', textContent:w.k === 'film' ? '이 작품 링크 복사' : '이 책 링크 복사' });
  share.onclick = () => copy(`${location.origin}${location.pathname}#book/${encodeURIComponent(w.id)}`);
  if (S.owner && w.id) { // 위: 글 더하기(진한 단추), 아래: 책 고치기 · 더 보기(합치기·링크·서재). 2026-11-14 단추 정리(효니 선택)
    const addRec = el('button', { className:'btn', type:'button', textContent:'기록 더하기' });
    addRec.onclick = () => openRecForm(w, -1);
    const editBook = el('button', { className:'btn ghost', type:'button', textContent:'책 고치기' });
    editBook.onclick = () => openBookForm(w);
    const merge = el('button', { className:'copy', type:'button', textContent:'같은 책과 합치기' });
    merge.onclick = () => openMergePick(w);
    const lastIn = mergedInto(w.id)[0];
    let unmerge = null; // 합치기 되돌리기(2026-11-14): «겹치는 책 고치기» 안에만 있어 찾기 어려웠다
    if (lastIn) { unmerge = el('button', { className:'copy', type:'button', textContent:`합치기 되돌리기(«${lastIn[1].t || '제목 없음'}»)` }); unmerge.onclick = async () => { if (await ask(UNDO_MSG, '되돌리기')) undoMerge(lastIn[0]).then(() => { if ($('sheet').open) reshow(); }).catch(saveFailed); }; }
    let spineBtn = null; // 책등 바꾸기(2026-11-14, 책 창 왼쪽에 늘 보이던 책등 줄을 메뉴로)
    if (canPickSpine(w)) { spineBtn = el('button', { className:'copy', type:'button', textContent:'책등 바꾸기' }); spineBtn.onclick = () => openY24Form(w); }
    let addMark = null;
    if (w.k === 'book') { addMark = el('button', { className:'btn', type:'button', textContent:'밑줄 더하기' }); addMark.onclick = () => openMarkForm(w); }
    let geul = null; // 글감 서랍(2026-11-15): 범용판 없음, 한 권씩은 여기서, 여러 권은 돌아보기 «다음 할 일»에서
    if (!LOCAL && w.known) { const on = !!geulOf(w.id); geul = el('button', { className:'copy', type:'button', textContent:on ? '글감 서랍에서 빼기' : '글감 서랍에 넣기' }); geul.onclick = () => saveGeul(on ? geulOff(w.id) : { [w.id]:geulVal(w, '책 창에서 고름') }, on ? '글감 서랍 보낼 목록에서 뺐어요' : '글감 서랍 보낼 목록에 넣었어요').then(() => { if ($('sheet').open) reshow(); }).catch(saveFailed); }
    let draftBtn = null; // 블로그·인스타 초안 요청(2026-11-25): 범용판 없음, 제목 확인된 책만
    if (!LOCAL && w.known) { const d = draftOf(w.id); draftBtn = el('button', { className:'copy', type:'button', textContent:!d ? '블로그·인스타 초안 요청' : d.done ? '블로그·인스타 초안 다시 요청' : `블로그·인스타 초안 요청 고치기(${d.at || '요청함'})` }); draftBtn.onclick = () => openDraftForm(w); }
    left.push(el('div', { className:'actions' }, addRec, addMark), el('div', { className:'actions sub' }, editBook, moreMenu([merge, unmerge, spineBtn, ...faceTools(w), w.pub ? share : null, geul, draftBtn, ...lib.tools])));
  } else if (S.owner && lib.tools.length) left.push(el('div', { className:'actions sub' }, lib.tools)); // 서재에만 있는 책: 서재 단추는 그대로
  else if (w.pub) left.push(el('div', { className:'memo-foot share' }, share));
  // 표지: 앞면은 책등과 같은 색, 뒷면은 왼쪽 면과 같은 종이. 펼칠 때와 덮을 때만 보인다
  const flip = el('div', { className:'flip' },
    el('div', { className:'flip-front' }, el('strong', { textContent:titleOf(w) }), w.a ? el('span', { textContent:w.a }) : null, cq ? el('em', { className:'flip-q', textContent:cq.q }) : null),
    el('div', { className:'flip-back' }));
  flip.setAttribute('aria-hidden', 'true');
  const fc = coverColors(w), front = flip.firstChild, seen = COVER_URL.get(w.id);
  front.style.backgroundColor = fc ? fc[0] : themeVar(w.th[0]);
  if (fc) front.style.color = fc[1];
  if (seen) { front.classList.add('pic'); front.style.setProperty('--pic', `url("${seen}")`); } // 한 번 받은 표지는 펼칠 때 앞표지 그림으로
  const rightLeaf = el('div', { className:'leaf r', tabIndex:0 }, body.flat());
  rightLeaf.setAttribute('role', 'region');
  rightLeaf.setAttribute('aria-label', '서평과 기록');
  const tome = $('sheet-body');
  tome.replaceChildren(el('div', { className:'pages' }, el('div', { className:'leaf l' }, left), rightLeaf), close, flip);
  if (from || !$('sheet').open) $('sheet').returnEl = from;
  if (!$('sheet').open) {
    clearTimeout(tomeT);
    tome.classList.remove('closing', 'opening');
    $('sheet').showModal(); pushDlg('sheet');
    if (!calm()) { tome.classList.add('opening'); tomeT = setTimeout(() => tome.classList.remove('opening'), 760); }
  }
}
let tomeT;
function closeBook() {
  const s = $('sheet'), tome = $('sheet-body');
  if (!s.open || tome.classList.contains('closing')) return;
  if (calm()) { s.close(); return; }
  clearTimeout(tomeT);
  tome.classList.remove('opening');
  tome.classList.add('closing');
  tomeT = setTimeout(() => { if (s.open) s.close(); }, 320);
}
$('sheet').addEventListener('click', (e) => { if (e.target === $('sheet')) closeBook(); });
$('sheet').addEventListener('cancel', (e) => { e.preventDefault(); closeBook(); });
$('sheet').addEventListener('close', () => {
  clearTimeout(tomeT);
  $('sheet-body').classList.remove('closing', 'opening');
  let r = $('sheet').returnEl;
  if (r && !r.isConnected && r.dataset.lib) r = [...document.querySelectorAll('.lbook')].find((b) => b.dataset.lib === r.dataset.lib); // 저장으로 책장을 다시 그렸을 때
  if (r && r.isConnected) r.focus();
  popDlg('sheet');
});
// 창을 열 때 기록을 하나 쌓아, 폰의 뒤로 가기가 앱을 떠나지 않고 창만 닫게 한다
// 창을 닫을 때 쓰는 back이 브라우저의 옛 스크롤 위치로 되돌리지 않게 한다(부드럽게 스크롤한 직후 열면 위로 튀었다, 2026-11-07)
function pushDlg(id) { try { history.scrollRestoration = 'manual'; history.pushState({ dlg:id }, '', location.href); } catch (e) {} }
// 양식과 책 창이 한꺼번에 닫히면 앞의 back이 끝나기 전에 뒤의 창이 닫히므로, 진행 중인 back을 세어 함께 뺀다
let popping = 0;
function popDlg(id) { if (popping || (history.state && history.state.dlg === id)) { popping++; history.back(); } }
window.addEventListener('popstate', () => {
  const askOpen = document.querySelector('.ask-dlg');
  if (askOpen) askOpen.close(); // 뒤로 가기는 취소로 친다
  popping = Math.max(0, popping - 1);
  const top = history.state && history.state.dlg;
  if ($('form').open && top !== 'form') $('form').close();
  if ($('sheet').open && top !== 'form' && top !== 'sheet') closeBook();
  if (!top && location.hash.startsWith('#book/')) history.replaceState(null, '', location.pathname + location.search);
});

/* ---------- 서평 글 목록 ---------- */
const inKind = (p, k) => k === 'all' || (k === 'blog' ? !!p.blog : (p.k || 'etc') === k);
function postRows() {
  const rows = D.posts.filter((p) => inKind(p, S.pKind) && hasAll(p.hay, S.pq));
  return S.order === 'old' ? rows.reverse() : rows;
}
function renderPosts(reset) {
  queueJump();
  if (reset) S.pShown = PAGE;
  const count = (k) => D.posts.filter((p) => inKind(p, k)).length;
  $('postKinds').replaceChildren(...POST_KINDS.filter(([k]) => k !== 'blog' || count(k)).map(([k, label]) => {
    const b = el('button', { className:'chip', type:'button', textContent:`${label} ${count(k)}` });
    b.setAttribute('aria-pressed', S.pKind === k);
    b.onclick = () => { S.pKind = k; renderPosts(true); };
    return b;
  }));
  const rows = postRows();
  $('pcount').textContent = `${rows.length}개`;
  const shown = rows.slice(0, S.pShown);
  if (!shown.length) { $('posts').replaceChildren(el('div', { className:'empty' }, el('div', { textContent:'찾는 글이 없어요.' }))); $('postsMore').hidden = true; return; }
  $('posts').replaceChildren(...shown.map((p) => { const n = postBlock(p, { showBooks:true, ownerTools:!p.w.length }); n.classList.add('card', 'rise'); return jumpMark(n, p.d.slice(0, 7)); }));
  watch('.rise');
  $('postsMore').hidden = shown.length >= rows.length;
  if (shown.length < rows.length) {
    const more = el('button', { className:'btn ghost', type:'button', textContent:`더 보기 (${rows.length - shown.length}개 남음)` });
    more.onclick = () => { S.pShown += PAGE; renderPosts(); };
    $('postsMore').replaceChildren(more);
  }
}

/* ---------- 돌아보기 ---------- */
const doneRecs = (w) => w.recs.filter((r) => r.st !== 'unread');
const firstRead = (w) => doneRecs(w).map((r) => r.d).filter(Boolean).sort()[0] || '';
const readYear = (w) => { const d = firstRead(w); return d ? d.slice(0, 4) : (reviewsOf(w).length || w.pub ? w.y : ''); };
const ratedRows = (books) => books.flatMap((w) => doneRecs(w).filter((r) => r.r != null).map((r) => ({ w, d:r.d, r:r.r })));
const bookRows = (books) => books.map((w) => { const r = doneRecs(w).filter((x) => x.r != null).map((x) => x.r); return { w, d:firstRead(w) || w.md || w.fd, r:r.length ? r[r.length - 1] : null }; });
const meanOf = (rows) => (rows.length ? rows.reduce((a, x) => a + x.r, 0) / rows.length : 0);
const pct = (n, total) => (total ? Math.round(n / total * 100) : 0);
const ratingWord = (r) => (r === 0 ? '최하' : `${r}점`);
const firstAuthor = (w) => firstAuthorOf(w.a); // 첫 저자 판정은 js/kdc.js 하나(2026-11-14 연결 점검: 앱·kdc·서재 세 곳이 달랐다)
const signed = (n) => (Math.abs(n) < .05 ? '0.0' : `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(1)}`);
const DRILL_PAGE = 20;

// 숫자를 누르면 그 자리 아래에 해당하는 책을 펼친다. 창을 겹치지 않아 책을 열고 닫아도 목록이 그대로 남는다
function fillDrill(slot, title, rows) {
  const dir = S.order === 'old' ? 1 : -1;
  const sorted = [...rows].sort((a, b) => (!a.d - !b.d) || dir * (a.d || '').localeCompare(b.d || ''));
  const shown = sorted.slice(0, S.drillN);
  const list = el('ul', { className:'drill-list' }, shown.map((x) => {
    const when = x.d && x.d.length >= 7 ? x.d.slice(0, 7).replace('-', '.') : (x.d || x.w.y || '');
    const b = el('button', { className:'drill-row', type:'button' }, el('span', { className:'drill-title', textContent:titleOf(x.w) }),
      el('span', { className:'drill-meta', textContent:[firstAuthor(x.w), when, x.r != null ? ratingWord(x.r) : ''].filter(Boolean).join(' · ') }));
    b.style.borderLeftColor = themeVar(x.w.th[0]);
    b.onclick = () => openBook(x.w.id, b);
    return el('li', {}, b, x.lines ? wordLines(x.lines, x.word) : null);
  }));
  const close = el('button', { className:'copy', type:'button', textContent:'접기' });
  close.onclick = () => closeDrill(true);
  const orders = el('div', { className:'drill-order', role:'group', ariaLabel:'목록 순서' }, ORDERS.map(([v, label]) => {
    const b = el('button', { className:'copy', type:'button', textContent:label });
    b.setAttribute('aria-pressed', S.order === v);
    b.onclick = () => { setOrder(v); fillDrill(slot, title, rows); };
    return b;
  }));
  const more = sorted.length > shown.length ? el('button', { className:'btn ghost', type:'button', textContent:`더 보기 (${sorted.length - shown.length}개 남음)` }) : null;
  if (more) more.onclick = () => { S.drillN += DRILL_PAGE; fillDrill(slot, title, rows); };
  slot.replaceChildren(el('div', { className:'drill-panel' },
    el('div', { className:'drill-head' }, el('strong', { textContent:`${title} ${rows.length}` }), orders, close), rows.top ? rows.top() : null, list, more));
}
function closeDrill(refocus) {
  const opened = '#recap [aria-expanded="true"]:not(.rfold-head)'; // 접는 카드 제목은 펼침 목록이 아니다
  const on = document.querySelector(opened);
  S.drill = '';
  document.querySelectorAll(opened).forEach((b) => b.setAttribute('aria-expanded', 'false'));
  document.querySelectorAll('#recap .drill-slot').forEach((s) => s.replaceChildren());
  if (refocus && on) on.focus();
  markNet($('wordMap'));
}
function drillable(btn, key, title, getRows, slot) {
  const own = slot || el('div', { className:'drill-slot' });
  const opened = S.drill === key;
  btn.setAttribute('aria-expanded', opened);
  btn.onclick = () => {
    const was = S.drill === key;
    closeDrill();
    if (was) return;
    S.drill = key; S.drillN = DRILL_PAGE;
    btn.setAttribute('aria-expanded', 'true');
    fillDrill(own, title, getRows());
    if (own.closest('.word-card')) scrollWordMap(own); else own.scrollIntoView({ block:'nearest', behavior:smooth() });
  };
  if (opened) fillDrill(own, title, getRows());
  return slot ? btn : [btn, own];
}
// 폰·눕힌 폰에서는 카드를 한 줄 결론으로 접고 한 번에 하나만 연다. 넓은 화면은 카드를 그대로 둔다
const FOLD_MQ = matchMedia('(max-width:767px), (max-height:500px)');
const folds = () => FOLD_MQ.matches;
FOLD_MQ.addEventListener('change', () => { if ($('recap').children.length) renderRecap(); });
// always: 넓은 화면에서도 접는다(월별 결산, 2026-11-17 효니 쪽지 «월별 결산 좋긴한데 접게 해주라»)
function foldCard(key, line, card, always) {
  if (!folds() && !always) return card;
  const [title, ...rest] = card.children, open = S.rOpen === key, bodyId = `rfold-${key}`;
  const btn = el('button', { className:'rfold-head', type:'button' },
    el('span', { className:'rfold-t' }, el('span', { className:'rfold-name' }, ...title.childNodes), line ? el('span', { className:'rfold-line', textContent:line }) : null),
    el('span', { className:'rfold-mark', ariaHidden:'true' }));
  btn.setAttribute('aria-expanded', open);
  btn.setAttribute('aria-controls', bodyId);
  btn.onclick = () => openRecapFold(key);
  const body = el('div', { className:'rfold-body', id:bodyId }, rest);
  body.hidden = !open;
  card.replaceChildren(el('h2', { className:'rfold-h' }, btn), body);
  card.classList.add('rfold');
  card.classList.toggle('open', open);
  card.dataset.fold = key;
  return card;
}
function openRecapFold(key) {
  const was = S.rOpen === key;
  closeDrill();
  S.rOpen = was ? '' : key;
  document.querySelectorAll('#recap .rfold').forEach((c) => {
    const on = c.dataset.fold === S.rOpen;
    c.classList.toggle('open', on);
    c.querySelector('.rfold-head').setAttribute('aria-expanded', on);
    c.querySelector('.rfold-body').hidden = !on;
    if (!on) return;
    const map = c.querySelector('#wordMap');
    if (map) { if (map.dataset.pending) drawWordMap(map); else placeNet(map); } // 숨어 있으면 칩 크기를 못 재므로 열 때 그린다
    c.scrollIntoView({ block:'start', behavior:smooth() }); // 위 카드가 닫혀 올라가도 연 카드 제목이 화면에 남게
  });
}
// 접은 화면에서 긴 목록은 앞(과 끝)만 보여 주고 가운데를 단추 뒤에 둔다
function shortList(key, items, keep, tail = 0) {
  if (!folds() || S.rMore.includes(key) || items.length <= keep + tail + 1) return items;
  const mid = items.slice(keep, items.length - tail);
  const more = el('button', { className:'copy rfold-more', type:'button', textContent:`나머지 ${mid.length}개 보기` });
  more.onclick = () => {
    S.rMore.push(key);
    const nodes = mid.flat(Infinity);
    more.replaceWith(...nodes);
    nodes[0].focus({ preventScroll:true });
  };
  return [items.slice(0, keep), more, tail ? items.slice(-tail) : []];
}

/* 독서 성향 문장: 담백한 평서체(2026-11-17 효니 쪽지 «ㅎㅎ 남발»으로 ㅎㅎ·(?)·말줄임 흉내를 뺐다). 날마다, 그리고 «다른 말로»를 누를 때마다 바뀐다. 문장마다 실제 숫자에서 나온 조건을 건다 */
const hasJong = (s) => { const c = s.charCodeAt(s.length - 1) - 0xAC00; return c >= 0 && c <= 11171 && c % 28 > 0; };
const josa = (s, a, b) => s + (hasJong(s) ? a : b);
const THEME_VOICE = {
  '소설':['남의 인생 구경을 못 참는 사람', '이야기에 약한 사람', '퇴근하면 딴 세상으로 도망치는 사람'],
  '에세이':['남의 하루가 제일 재밌는 사람', '남의 일기장 앞에서 오래 머무는 사람'],
  '역사':['책에서도 교실을 못 벗어난 역사 선생님', '퇴근해도 옛날로 돌아가는 사람', '지난 일을 또 따져 묻는 사람'],
  '청소년·그림책':['아이들 책장을 먼저 훑는 선생님', '그림책 앞에서 오래 서 있는 어른'],
  '사회·정치':['세상 돌아가는 꼴을 책으로 따지는 사람', '뉴스 보다 말고 책을 펴는 사람'],
  '과학·환경':['모르는 세계 앞에서 신나는 사람', '지구 걱정을 책으로 하는 사람'],
  '여성':['여자들 이야기를 찾아 읽는 사람', '지워진 이름을 찾아 읽는 사람'],
  '철학':['답 없는 질문을 사서 붙드는 사람', '왜냐고 묻다 밤을 새우는 사람'],
  '인문':['이것저것 왜냐고 묻는 사람', '궁금한 게 많은 사람'],
  '심리':['남의 마음도 내 마음도 궁금한 사람', '내 마음부터 들여다보는 사람'],
  '예술':['그림 보러 책을 펴는 사람', '책으로 전시장을 도는 사람'],
  '시':['짧은 말에 오래 붙들리는 사람', '한 줄 앞에서 멈춰 서는 사람'],
  '사랑·관계':['사람 사이가 제일 어렵고 재밌는 사람', '남의 연애에 진심인 사람'],
  '경제·자기계발':['가끔 정신 차리려고 책을 펴는 사람', '돈 공부도 책으로 하는 사람'],
  'SF·판타지':['지구 밖까지 나가 보는 사람', '없는 세계에서 더 잘 노는 사람'],
  '법':['법 앞에서 더 파고드는 사람', '조문 사이를 뒤지는 사람'],
  '일·노동':['일하는 사람 이야기에 오래 머무는 사람', '남의 일터가 궁금한 사람'],
  '죽음·상실':['잃는 이야기를 피하지 않는 사람', '끝에 대해 자꾸 읽는 사람'],
  '교육':['퇴근해도 교실 생각을 못 끄는 선생님', '남의 교실이 궁금한 선생님'],
  '여행':['책으로 먼저 떠나는 사람', '가방보다 책부터 싸는 사람'],
};
function readerVoice({ ts, books, rated, avg, sd, authors, reviewed, again, bestM, ry, prevN, seed }) {
  const mix = (s) => { let h = hash(s); h = Math.imul(h ^ (h >>> 13), 0x5bd1e995); h = Math.imul(h ^ (h >>> 15), 0x2d2c9f47); return (h ^ (h >>> 16)) >>> 0; }; // 칸마다 따로 움직이게 섞는다(그냥 hash면 앞말과 뒷말이 같이 돌아 조합이 몇 개 안 나온다)
  const pick = (arr, tag) => arr[mix(`${seed}|${tag}`) % arr.length];
  if (books.length < 10) return { headline:books.length ? `${books.length}권. 성향을 따지기엔 아직 적다.` : '', lines:[] };
  if (!ts.length) return { headline:'', lines:[] };
  const main = (ts.find(([t]) => t !== '기타') || ts[0])[0], top = ts[0][0], p = pct(ts[0][1], books.length), share = ts[0][1] / books.length;
  const noun = pick(THEME_VOICE[main] || [`${main} 칸부터 들르는 사람`], 'noun');
  const shownAvg = +avg.toFixed(1), enough = rated.length >= 10;
  const breadth = share >= .5 ? ['한 칸이 유독 닳은', '옆 칸은 잘 안 보는'] : ts.length >= 8 ? ['온 서가를 떠돌아도 결국', '이것저것 손대 봐도 결국', '책장 앞에서 길을 잃어도 결국'] : ['자주 가는 칸이 정해진', '늘 가던 칸으로 돌아가는'];
  const rate = sd >= .9 ? ['좋고 싫음을 별로 다 말하면서', '별점으로 할 말 다 하면서'] : shownAvg < 3.2 ? ['별은 짜게 주면서', '별 하나도 쉽게 안 주면서', '3점도 아껴 주면서'] : shownAvg < 3.8 ? ['별점은 덤덤하게 주면서', '호들갑 없이 별을 주면서'] : ['좋으면 별부터 주면서', '별을 후하게 뿌리면서'];
  const lead = pick(enough ? [...rate, ...breadth] : breadth, 'lead');
  const first = ts.length > 1 ? pick([
    `${josa(top, '이', '가')} ${p}%로 1위다. 다음은 ${ts[1][0]}(${pct(ts[1][1], books.length)}%).`,
    `제일 많이 펼친 건 ${top}(${p}%), 그다음이 ${ts[1][0]}(${pct(ts[1][1], books.length)}%)다.`,
    ...(ts.length >= 8 && share < .5 ? [`주제만 ${ts.length}개를 돌았다. ${josa(top, '이', '가')} ${p}%로 그나마 제일 많다.`] : []),
    ...(share >= .4 ? [`${top} ${p}%. 한쪽으로 꽤 기울었다.`] : []),
  ], 'first') : `${top}만 읽었다.`;
  const facts = [];
  if (enough) {
    const hi = pct(rated.filter((x) => x.r >= 4.5).length, rated.length), lo = pct(rated.filter((x) => x.r <= 2).length, rated.length);
    facts.push(pick([`평균 ${avg.toFixed(1)}점. 4.5점 이상은 ${hi}%${hi < 15 && shownAvg < 3.8 ? '뿐이다' : '다'}.`, ...(lo >= 10 ? [`평균 ${avg.toFixed(1)}점. 2점 이하도 ${lo}%다. 아쉬운 책엔 아쉽다고 준다.`] : shownAvg >= 3.2 ? [`평균 ${avg.toFixed(1)}점. 2점 이하는 ${lo}%뿐이다. 나쁜 말은 잘 안 한다.`] : [])], 'rate'));
    if (sd >= .9) facts.push('점수 폭이 넓다. 좋으면 좋고 아니면 아니다.');
    else if (sd < .6) facts.push('점수가 한곳에 몰린다. 웬만해선 안 흔들린다.');
  }
  const authorList = [...authors.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'ko'));
  if (authorList.length) {
    const [a, x] = authorList[0], repeat = pct(authorList.filter(([, v]) => v.length > 1).flatMap(([, v]) => v).length, books.length);
    if (x.length >= 3) facts.push(pick([`${a} 책이 ${x.length}권이다. 이쯤이면 따라 읽는 사이다.`, `제일 많이 읽은 저자는 ${a}(${x.length}권). 한 권으로 안 끝났다.`], 'author'));
    facts.push(repeat < 25 ? `두 권 이상 읽은 저자의 책은 ${repeat}%뿐이다. 한 저자에 오래 안 머문다.` : `두 권 이상 읽은 저자의 책이 ${repeat}%다. 또 찾아 읽는 저자가 있다.`);
  }
  if (!LOCAL) {
    const rv = pct(reviewed, books.length);
    facts.push(rv >= 40 ? pick([`읽은 책의 ${rv}%에 서평을 썼다. 읽고 그냥 못 넘어간다.`, `${rv}%는 서평까지 남겼다.`], 'review') : `서평을 쓴 건 ${rv}%다.`);
  }
  if (again >= 3) facts.push(`같은 책을 다시 편 게 ${again}권이다. 한 번으로 안 끝났다.`);
  if (bestM) facts.push(['01', '02', '07', '08'].includes(bestM) ? `${+bestM}월에 제일 많이 읽었다. 방학 때 몰아 읽었다.` : `${+bestM}월에 제일 많이 읽었다.`);
  if (ry && prevN && ry !== today().slice(0, 4)) { const d = books.length - prevN; if (d) facts.push(d > 0 ? `${+ry - 1}년보다 ${d}권 더 읽었다.` : `${+ry - 1}년보다 ${-d}권 덜 읽었다.`); }
  const order = facts.map((t, i) => [mix(`${seed}|f${i}`), t]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  return { headline:`${lead} ${noun}`, lines:[first, ...order.slice(0, 2)] };
}
function setRecapTab(k) {
  S.rt = k; closeDrill();
  renderRecap();
  const box = $('recap'), b = box.querySelector(`[data-rtab="${k}"]`);
  if (b) b.focus({ preventScroll:true });
  box.querySelectorAll(':scope > .card').forEach((c) => c.classList.add('tabbed'));
}
function setPeriod(y) {
  S.ry = y; S.drill = '';
  renderRecap();
  const b = $('recap').querySelector(`[data-period="${y}"]`);
  if (b) b.focus({ preventScroll:true });
}
function renderRecap() {
  const box = $('recap'), redraw = S.view === 'recap' && box.children.length > 0, allBooks = list().filter((w) => w.known && countsRead(w)); // 제목 확인 안 된 칸은 책장 권수처럼 뺀다. 읽는 중·안 읽음(2026-11-15)도 뺀다
  if (LOCAL && !allBooks.length) { box.replaceChildren(el('div', { className:'empty span2' }, el('div', { textContent:'책을 꽂으면 해마다 읽은 책과 내 독서 성향을 모아 보여 줄게요.' }))); return; }
  const yc = {};
  allBooks.forEach((w) => { const y = readYear(w); if (y) yc[y] = (yc[y] || 0) + 1; });
  const ys = Object.keys(yc).sort(), maxY = Math.max(1, ...Object.values(yc)), topY = ys.find((y) => yc[y] === maxY);
  const noYear = allBooks.length - Object.values(yc).reduce((a, b) => a + b, 0);
  const ry = yc[S.ry] ? S.ry : '';
  const books = ry ? allBooks.filter((w) => readYear(w) === ry) : allBooks;
  const when = ry ? `${ry}년` : '지금까지';
  /* 돌아보기 탭(2026-11-17 효니 쪽지 «살짝~ 돌아보기가 넘 많아서 탭을 나눠도 좋겠다»): 한눈에·결산·더 깊이. 볼 탭은 메모리에만(S.rt).
     결산 탭은 «전체»가 없고, 해를 안 골랐으면 가장 최근 해를 보인다(쪽지 «왜 2023 결산만 있어?»: 전엔 기간에서 해를 골라야만 떴다) */
  const recOk = S.owner && ys.length > 0, deepOk = S.owner; // 범용판도 결산 탭(2026-11-24 효니 답 «넣어», 한 달 평은 «~요» 말투)
  const tab = S.rt === 'rec' && recOk ? 'rec' : S.rt === 'deep' && deepOk ? 'deep' : 'sum';
  const cy = tab === 'rec' ? (ry || ys[ys.length - 1]) : ry;
  const head = (text, only) => el('h2', {}, text, only ? ' ' : null, only ? privateTag() : null);
  const sec = (text) => el('h3', { className:'recap-sec', textContent:text });
  const hbar = (label, n, max, color, onclick, shown) => { const fill = el('div', { className:'fill' }); fill.style.width = `${n / max * 100}%`; fill.style.background = color;
    const b = el('button', { className:'hbar', type:'button' }, el('span', { textContent:label, title:label }), el('div', { className:'track' }, fill), el('span', { className:'n', textContent:shown || n }));
    if (onclick) b.onclick = onclick; return b; };

  const period = el('div', { className:'row span2', role:'group', ariaLabel:tab === 'rec' ? '결산할 해' : '돌아볼 기간' }, [...(tab === 'rec' ? [] : [['', '전체']]), ...[...ys].reverse().map((y) => [y, y])].map(([y, label]) => {
    const b = el('button', { className:'chip', type:'button', textContent:label });
    b.dataset.period = y;
    b.setAttribute('aria-pressed', cy === y);
    b.onclick = () => setPeriod(y);
    return b;
  }));

  /* 성향 */
  const rated = S.owner ? ratedRows(books) : [];
  const avg = meanOf(rated);
  const sd = rated.length ? Math.sqrt(rated.reduce((a, x) => a + (x.r - avg) ** 2, 0) / rated.length) : 0;
  const tc = {};
  books.forEach((w) => w.th.forEach((t) => { tc[t] = (tc[t] || 0) + 1; }));
  const ts = Object.entries(tc).sort((a, b) => b[1] - a[1]);
  const authorBooks = new Map();
  books.forEach((w) => { const a = firstAuthor(w); if (!a) return; if (!authorBooks.has(a)) authorBooks.set(a, []); authorBooks.get(a).push(w); });
  const reviewedBooks = books.filter((w) => reviewsOf(w).some((p) => !p.blog));
  const againBooks = books.filter((w) => new Set(doneRecs(w).map((r) => r.d).filter(Boolean)).size > 1);
  const rc = {};
  rated.forEach((x) => { rc[x.r] = (rc[x.r] || 0) + 1; });
  const oftenR = RATING_STEPS.filter((r) => rc[r]).sort((a, b) => rc[b] - rc[a])[0];
  const dated = S.owner ? books.map((w) => [w, firstRead(w).slice(0, 7)]).filter(([, m]) => m.length === 7) : [];
  const byCalMonth = {};
  dated.forEach(([, m]) => { byCalMonth[m.slice(5)] = (byCalMonth[m.slice(5)] || 0) + 1; });
  const best = Object.keys(byCalMonth).sort((a, b) => byCalMonth[b] - byCalMonth[a])[0];
  let lines = [];
  let headline = '';
  if (!LOCAL) {
    const said = readerVoice({ ts, books, rated, avg, sd, authors:authorBooks, reviewed:reviewedBooks.length, again:S.owner ? againBooks.length : 0, bestM:dated.length >= 10 ? best : '', ry, prevN:ry ? yc[+ry - 1] : 0, seed:`${ry}|${today()}|${S.voice}` });
    headline = said.headline; lines = said.lines;
  } else if (books.length >= 10 && ts.length) {
    const share = ts[0][1] / books.length;
    const shownAvg = +avg.toFixed(1); // 화면에 보이는 평균과 같은 값으로 가른다
    const rateWord = rated.length < 10 ? '' : shownAvg < 3.2 ? '별점이 깐깐하고' : shownAvg < 3.8 ? '별점을 고르게 주고' : '별점이 후하고';
    const body = share >= .5 ? `${ts[0][0]} 위주로 읽는 독자` : ts.length >= 8 ? `두루 읽는 ${ts[0][0]} 독자` : `몇몇 주제를 오가는 ${ts[0][0]} 독자`;
    headline = [rateWord, body].filter(Boolean).join(' ');
    const top3 = ts.slice(0, 3).map(([t]) => t);
    lines.push(`가장 많이 읽은 주제는 ${ts[0][0]}(${pct(ts[0][1], books.length)}%)${top3.length > 1 ? `이고, 위 ${top3.length}개 주제를 합치면 책의 ${pct(books.filter((w) => w.th.some((t) => top3.includes(t))).length, books.length)}%` : ''}예요.`);
    if (rated.length >= 10) {
      lines.push(`평균 ${avg.toFixed(1)}점. 4.5점 이상은 ${pct(rated.filter((x) => x.r >= 4.5).length, rated.length)}%, 2점 이하는 ${pct(rated.filter((x) => x.r <= 2).length, rated.length)}%예요.`);
      if (sd >= .9) lines.push('점수 폭이 넓어서 좋고 싫음이 뚜렷한 편이에요.');
      else if (sd < .6) lines.push('점수가 한곳에 모이는 편이에요.');
    }
    const repeat = [...authorBooks.values()].filter((x) => x.length > 1).flat().length;
    lines.push(`2권 이상 읽은 저자의 책이 ${pct(repeat, books.length)}%예요.`);
    if (!LOCAL) lines.push(`읽은 책의 ${pct(reviewedBooks.length, books.length)}%에 서평을 썼어요.`);
  }
  const tileSlot = el('div', { className:'drill-slot' });
  const tile = (label, value, key, title, getRows) => {
    const b = el('button', { className:'tile', type:'button' }, el('span', { className:'tile-n', textContent:value }), el('span', { className:'tile-l', textContent:label }));
    if (!getRows().length) { b.disabled = true; return b; }
    return drillable(b, key, title, getRows, tileSlot);
  };
  const tiles = [tile('읽은 책', `${books.length}권`, 't:all', `${when} 읽은 책`, () => bookRows(books))];
  if (rated.length) {
    tiles.push(tile('평균 별점', `${avg.toFixed(1)}점`, 't:rated', '별점을 남긴 기록', () => rated));
    tiles.push(tile('자주 준 별점', ratingWord(oftenR), 't:often', `${ratingWord(oftenR)} 준 기록`, () => rated.filter((x) => x.r === oftenR)));
  }
  if (!LOCAL) tiles.push(tile('서평 쓴 책', `${reviewedBooks.length}권`, 't:rev', '서평 쓴 책', () => bookRows(reviewedBooks)));
  tiles.push(tile('만난 저자', `${authorBooks.size}명`, 't:authors', '저자를 아는 책', () => bookRows([...authorBooks.values()].flat())));
  if (S.owner) tiles.push(tile('다시 읽은 책', `${againBooks.length}권`, 't:again', '다시 읽은 책', () => bookRows(againBooks)));
  const voiceBtn = el('button', { className:'copy voice-btn', type:'button', textContent:'다른 말로' });
  voiceBtn.dataset.voice = '1';
  voiceBtn.onclick = () => {
    S.voice += 1;
    renderRecap();
    const again = $('recap').querySelector('[data-voice]');
    if (again) again.focus({ preventScroll:true });
    const card = $('recap').querySelector('.profile');
    if (card) card.classList.add('voiced');
  };
  const profile = el('div', { className:'card span2 profile' }, el('p', { className:'profile-when', textContent:`${when}의 독서 성향` }),
    headline ? el('h2', { className:'profile-head', textContent:headline }) : null,
    lines.length ? el('ul', { className:'profile-lines' }, lines.map((t) => el('li', { textContent:t }))) : null,
    !LOCAL && books.length >= 10 ? voiceBtn : null,
    el('div', { className:'tiles' }, tiles), tileSlot);

  /* 기록으로 고르는 다음 할 일: 접지 않고 성향 바로 아래 둔다 */
  let actsCard = null;
  if (S.owner && rated.length) {
    const ownedIds = new Set(D.lib.filter((it) => it.st === 'own' && it.w).map((it) => it.w));
    const bestOf = (w) => Math.max(...doneRecs(w).filter((r) => r.r != null).map((r) => r.r), -1);
    const high = books.filter((w) => bestOf(w) >= 4.5), low = books.filter((w) => bestOf(w) >= 0 && bestOf(w) <= 2);
    const daysAgo = (n) => new Date(Date.now() + 9 * 3600e3 - n * 864e5).toISOString().slice(0, 10);
    const threeYearsAgo = daysAgo(1096), halfYearAgo = daysAgo(182);
    const lastTouch = (w) => [...w.recs.map((r) => r.d), ...w.notes.map((n) => n.d), ...(w.marks || []).map((m) => m.d), w.fd].filter((d) => d && d.length >= 7).sort().pop() || ''; // 연도만 적힌 날짜는 언제인지 몰라 뺀다
    const acts = [
      D.lib.some(isActive) ? ['소장하면 좋을 책', '4.5점 이상 줬는데 서재에 없어요', high.filter((w) => !ownedIds.has(w.id))] : null,
      D.lib.some(isActive) ? ['서재에서 정리해도 될 책', '서재에 있는데 2점 이하를 줬어요', low.filter((w) => ownedIds.has(w.id))] : null,
      LOCAL ? null : ['서평으로 남겨 볼 책', '4.5점 이상 줬는데 서평이 없어요', high.filter((w) => !reviewsOf(w).length)],
      ['다시 읽어 볼 책', '4.5점 이상 줬고 3년 넘게 안 펼쳤어요', high.filter((w) => { const ds = new Set(doneRecs(w).map((r) => r.d).filter(Boolean)); return ds.size === 1 && lastTouch(w) && lastTouch(w) < threeYearsAgo; })],
      ry ? null : ['읽다 멈춘 책', '읽는 중인데 반년 넘게 기록이 없어요', list().filter((w) => w.k === 'book' && w.known && isReading(w) && lastTouch(w) && lastTouch(w) < halfYearAgo)],
    ].filter((x) => x && x[2].length);
    if (acts.length) actsCard = el('div', { className:'card span2 acts-card' }, head('기록으로 고르는 다음 할 일', true), el('p', { className:'sub', textContent:'별점과 서재, 서평을 함께 봤어요' }),
      el('div', { className:'act-list' }, acts.map(([label, hint, rows]) => drillable(el('button', { className:'act', type:'button' }, el('span', { className:'act-t' }, el('strong', { textContent:label }), el('small', { textContent:hint })), el('span', { className:'n', textContent:`${rows.length}권` })), `x:${label}`, label, () => { const r = bookRows(rows); if (GEUL_ACTS.has(label)) r.top = () => geulTop(rows, label); return r; }))));
  }

  const monthCard = tab === 'rec' ? monthReview(cy) : null; // 이달의 돌아보기(2026-11-16): 효니 책장 주인 화면만. 2026-11-17부터 결산 탭에서 접어 둔다
  const nextCard = S.owner ? nextBooksCard() : null;
  const yearRecap = tab === 'rec' ? yearReview(cy, allBooks.filter((w) => readYear(w) === cy), allBooks) : null; // 연말 결산(2026-11-16): 결산 탭 맨 위

  /* 해마다 */
  const yearCard = foldCard('years', topY ? `최다 ${topY}년 ${maxY}권` : '', el('div', { className:'card span2' }, head('해마다 읽은 책'), el('p', { className:'sub', textContent:topY ? `${topY}년에 ${maxY}권으로 가장 많이 읽었어요. 막대를 누르면 그해만 돌아봐요${noYear ? `. 읽은 해를 모르는 ${noYear}권은 막대에서 빠져요` : ''}` : '' }),
    el('div', { className:'years' }, ys.map((y) => { const bar = el('div', { className:'ybar' }); bar.style.height = `${yc[y] / maxY * 100}%`; bar.style.flex = '0 0 auto';
      const col = el('button', { className:'ycol' + ((ry ? y === ry : y === topY) ? ' top' : ''), type:'button' }, el('span', { className:'yval', textContent:yc[y] }), bar);
      col.setAttribute('aria-label', `${y}년 ${yc[y]}권, 이 해만 돌아보기`);
      col.setAttribute('aria-pressed', ry === y);
      col.onclick = () => setPeriod(ry === y ? '' : y);
      return col; })),
    el('div', { className:'ylabels' }, ys.map((y) => el('span', { textContent:"'" + y.slice(2) })))));

  /* 달력 */
  const goalCard = S.owner && !ry ? goalsCard() : null; // 다음 달 독서 목표(2026-11-24, 범용판도 2026-11-24 효니 답 «내 토큰 쓰는 거면 말구»): 지금 기준이라 해를 고르면 숨긴다
  const T = { sum:[profile, actsCard, goalCard, nextCard, yearCard], rec:[yearRecap, monthCard], deep:[] }; // 탭마다 카드
  if (S.owner) {
    if (dated.length) {
      const mc = {};
      dated.forEach(([, m]) => { mc[m] = (mc[m] || 0) + 1; });
      const maxM = Math.max(...Object.values(mc));
      const rowYs = [...new Set(Object.keys(mc).map((m) => m.slice(0, 4)))].sort().reverse();
      // 빈 달 없이 이어 읽은 가장 긴 때
      const seq = Object.keys(mc).sort();
      const idx = (m) => +m.slice(0, 4) * 12 + +m.slice(5);
      let run = [seq[0], seq[0], 1], cur = [seq[0], seq[0], 1];
      seq.slice(1).forEach((m, i) => { cur = idx(m) === idx(seq[i]) + 1 ? [cur[0], m, cur[2] + 1] : [m, m, 1]; if (cur[2] > run[2]) run = cur; });
      const slot = el('div', { className:'drill-slot' });
      const cell = (y, mm) => {
        const key = `${y}-${mm}`, n = mc[key] || 0;
        if (!n) return el('span', { className:'hcell empty-cell', ariaHidden:'true' });
        const mix = [12, 20, 30, 72, 88][Math.min(4, Math.floor(n / maxM * 5))]; // 밝은 판·어두운 판 모두 글자 대비 4.5가 안 나오는 중간 농도(31~71)는 쓰지 않는다
        const b = el('button', { className:'hcell' + (mix > 50 ? ' deep' : ''), type:'button', textContent:n, title:`${y}년 ${+mm}월 ${n}권` });
        b.style.background = `color-mix(in srgb, var(--accent) ${mix}%, var(--surface))`;
        b.setAttribute('aria-label', `${y}년 ${+mm}월 ${n}권`);
        return drillable(b, `m:${key}`, `${y}년 ${+mm}월에 읽은 책`, () => bookRows(dated.filter(([, m]) => m === key).map(([w]) => w)), slot);
      };
      const months = Array.from({ length:12 }, (_, i) => String(i + 1).padStart(2, '0'));
      const fmt = (m) => m.replace('-', '.');
      const runText = run[2] > 1 ? ` 가장 오래 이어 읽은 때는 ${fmt(run[0])}~${fmt(run[1])}, ${run[2]}개월이에요.` : '';
      T.deep.push(foldCard('cal', `가장 많이 읽은 달 ${+best}월`, el('div', { className:'card span2' }, head('달력으로 보는 독서', true),
        el('p', { className:'sub', textContent:`${+best}월에 가장 많이 읽었어요.${ry ? '' : runText} 날짜가 남은 ${dated.length}권 기준이에요` }),
        el('div', { className:'heat' }, el('span', { className:'heat-corner' }), months.map((mm) => el('span', { className:'heat-m', textContent:+mm })),
          rowYs.flatMap((y) => [el('span', { className:'heat-y', textContent:"'" + y.slice(2) }), ...months.map((mm) => cell(y, mm))])), slot)));
    }

    /* 이맘때: 지난해들의 이번 달 */
    if (!ry) {
      const nowY = today().slice(0, 4), nowM = today().slice(5, 7), past = {};
      dated.forEach(([w, m]) => { if (m.slice(5) === nowM && m.slice(0, 4) < nowY) (past[m.slice(0, 4)] = past[m.slice(0, 4)] || []).push(w); });
      const pastYs = Object.keys(past).sort().reverse();
      if (pastYs.length) {
        const slot = el('div', { className:'drill-slot' });
        T.deep.push(foldCard('then', `${+pastYs[0] === +nowY - 1 ? '작년' : `${pastYs[0]}년`} ${+nowM}월 ${past[pastYs[0]].length}권`, el('div', { className:'card span2' }, head('이맘때 읽은 책', true),
          el('p', { className:'sub', textContent:`지난해들의 ${+nowM}월에 읽은 책이에요. 누르면 그 책이 나와요` }),
          el('div', { className:'again' }, pastYs.map((y) => drillable(el('button', { className:'chip', type:'button', textContent:`${y}년 ${past[y].length}권` }), `n:${y}`, `${y}년 ${+nowM}월에 읽은 책`, () => bookRows(past[y]), slot))), slot)));
      }
    }

    // 숨은 탭에서는 글을 훑지 않는다
    if (tab === 'deep') T.deep.push(foldCard('word', '내 글에 자주 나온 말과 이어진 말', el('div', { className:'card span2' }, head('낱말 지도', true), wordCard(ry))));

    /* 별점 */
    if (rated.length) {
      const maxR = Math.max(1, ...Object.values(rc));
      const avgByYear = ry ? [] : ys.map((y) => [y, ratedRows(allBooks.filter((w) => readYear(w) === y))]).filter(([, rows]) => rows.length >= 5);
      T.deep.push(foldCard('rate', `평균 ${avg.toFixed(1)}점 · 최다 ${ratingWord(oftenR)}`, el('div', { className:'card' }, head('별점', true), el('p', { className:'sub', textContent:`별점을 남긴 ${rated.length}건, 평균 ${avg.toFixed(1)}점. 누르면 그 책이 나와요` }),
        RATING_STEPS.filter((r) => rc[r]).map((r) => drillable(hbar(ratingWord(r), rc[r], maxR, 'var(--bar)'), `r:${r}`, `${ratingWord(r)} 준 기록`, () => rated.filter((x) => x.r === r))),
        avgByYear.length > 1 ? sec('해마다 평균 별점') : null,
        avgByYear.length > 1 ? shortList('rateY', (folds() ? [...avgByYear].reverse() : avgByYear).map(([y, rows]) => hbar(y, meanOf(rows), 5, 'var(--bar)', () => setPeriod(y), meanOf(rows).toFixed(1))), 3) : null)));
      const need = ry ? 3 : 5;
      const taste = ts.map(([t]) => { const rows = rated.filter((x) => x.w.th.includes(t)); return { t, rows, delta:meanOf(rows) - avg }; }).filter((x) => x.rows.length >= need).sort((a, b) => b.delta - a.delta);
      if (taste.length > 1) {
        const maxD = Math.max(.1, ...taste.map((x) => Math.abs(x.delta)));
        const hiT = taste[0], loT = taste[taste.length - 1];
        T.deep.push(foldCard('taste', `${hiT.t} ${signed(hiT.delta)}, ${loT.t} ${signed(loT.delta)}`, el('div', { className:'card' }, head('높게 주는 주제, 낮게 주는 주제', true),
          el('p', { className:'sub', textContent:`내 평균 ${avg.toFixed(1)}점보다 얼마나 높거나 낮은지예요. 별점 ${need}건 이상인 주제만 봐요` }),
          shortList('taste', taste.map((x) => {
            const fill = el('i', { className:'dfill ' + (x.delta >= 0 ? 'up' : 'down') });
            fill.style.width = `${Math.abs(x.delta) / maxD * 50}%`;
            const b = el('button', { className:'dbar', type:'button' }, el('span', { textContent:x.t }), el('span', { className:'dtrack' }, fill), el('span', { className:'n', textContent:signed(x.delta) }));
            b.setAttribute('aria-label', `${x.t}, 평균 ${meanOf(x.rows).toFixed(1)}점, 내 평균보다 ${signed(x.delta)}, ${x.rows.length}건`);
            b.title = `평균 ${meanOf(x.rows).toFixed(1)}점 · ${x.rows.length}건`;
            return drillable(b, `d:${x.t}`, `${x.t}에 준 별점`, () => x.rows);
          }), 3, 3))));
      }
    }
  }

  /* 주제 */
  const themeCard = ts.length ? foldCard('themes', `최다 ${ts[0][0]} ${ts[0][1]}권`, el('div', { className:'card' }, head('주제별 책'), el('p', { className:'sub', textContent:ry ? `${ry}년에 읽은 책의 주제예요. 누르면 그 책이 나와요` : '누르면 책장에서 그 주제만 보여요' }),
    shortList('themes', ts.map(([t, n]) => {
      if (ry) return drillable(hbar(t, n, ts[0][1], themeVar(t)), `th:${t}`, `${ry}년 ${t}`, () => bookRows(books.filter((w) => w.th.includes(t))));
      return hbar(t, n, ts[0][1], themeVar(t), () => { Object.assign(S, { kind:'book', theme:t, q:'', hideUnknown:true, onlyIg:false }); $('q').value = ''; show('shelf'); renderShelf(); scrollTo(0, 0); });
    }), 6))) : null;
  T.sum.push(themeCard);

  /* 저자 */
  const authors = [...authorBooks.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'ko'));
  const shownAuthors = authors.filter(([, x]) => x.length > 1).slice(0, 10);
  if (authors.length) {
    const list2 = shownAuthors.length ? shownAuthors : authors.slice(0, 5);
    const trust = rated.length ? authors.map(([a, x]) => { const rows = ratedRows(x); return { a, rows, m:meanOf(rows) }; }).filter((x) => x.rows.length >= 2 && x.m >= Math.max(3.5, avg + .5)).sort((a, b) => b.m - a.m || b.rows.length - a.rows.length).slice(0, 8) : [];
    const trustSlot = el('div', { className:'drill-slot' });
    T.sum.push(foldCard('authors', list2[0][1].length > 1 ? `최다 ${list2[0][0]} ${list2[0][1].length}권` : `저자 ${authors.length}명`, el('div', { className:'card' }, head('많이 읽은 저자'), el('p', { className:'sub', textContent:`저자 ${authors.length}명 중 2권 이상 읽은 저자는 ${authors.filter(([, x]) => x.length > 1).length}명이에요` }),
      shortList('authors', list2.map(([a, x]) => drillable(hbar(a, x.length, list2[0][1].length, 'var(--bar)'), `a:${a}`, `${a}의 책`, () => bookRows(x))), 5),
      trust.length ? el('h3', { className:'recap-sec' }, '믿고 읽는 저자 ', privateTag()) : null,
      trust.length ? el('div', { className:'again' }, trust.map((x) => drillable(el('button', { className:'chip', type:'button', textContent:`${x.a} ${x.m.toFixed(1)}` }), `ta:${x.a}`, `${x.a}에게 준 별점`, () => x.rows, trustSlot))) : null,
      trust.length ? trustSlot : null)));
  }

  /* 주제 변화 */
  if (!ry && ys.length > 1) {
    const topOfYear = (y) => { const c = {}; allBooks.filter((w) => readYear(w) === y).forEach((w) => w.th.forEach((t) => { c[t] = (c[t] || 0) + 1; })); return Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 3); };
    const newest = ys[ys.length - 1], newestTop = topOfYear(newest)[0];
    (deepOk ? T.deep : T.sum).push(foldCard('shift', newestTop ? `${newest}년 최다 ${newestTop[0]}` : '', el('div', { className:'card' }, head('해마다 많이 읽은 주제'), el('p', { className:'sub', textContent:'그해에 가장 많이 읽은 주제 세 개예요' }),
      el('table', { className:'ytable' }, el('tbody', {}, [...ys].reverse().map((y) => el('tr', {}, el('th', { scope:'row', textContent:y }), el('td', {}, topOfYear(y).map(([t, n]) => { const g = el('span', { className:'tag' }, `${t} `, el('b', { textContent:n })); g.style.background = themeVar(t); return g; })))))))));
  }

  /* 서평 */
  if (!LOCAL && !ry) {
    const pc = {};
    D.posts.filter((p) => p.k === 'review' && !p.blog).forEach((p) => { const y = p.d.slice(0, 4); pc[y] = (pc[y] || 0) + 1; });
    const pys = Object.keys(pc).sort().reverse(), maxP = Math.max(1, ...Object.values(pc));
    const reviewed = [...D.byWork.entries()].map(([id, ps]) => [D.works.get(id), ps.filter((p) => !p.blog).length]).filter(([w, n]) => w && n > 1).sort((a, b) => b[1] - a[1]).slice(0, 24);
    T.sum.push(foldCard('posts', `지금까지 ${Object.values(pc).reduce((a, b) => a + b, 0)}편`, el('div', { className:'card' }, head('해마다 쓴 서평'), el('p', { className:'sub', textContent:'@hyonnie_books에 올린 서평 글 기준' }),
      pys.map((y) => hbar(y, pc[y], maxP, 'var(--bar)')),
      reviewed.length ? sec('여러 번 쓴 책') : null,
      reviewed.length ? el('div', { className:'again' }, shortList('postsAgain', reviewed.map(([w, n]) => { const b = el('button', { className:'chip', type:'button', textContent:`${titleOf(w)} ×${n}` }); b.onclick = () => openBook(w.id, b); return b; }), 6)) : null)));
  }
  const names = [['sum', '한눈에'], ...(recOk ? [['rec', '결산']] : []), ...(deepOk ? [['deep', '더 깊이']] : [])];
  const rtabs = names.length > 1 ? el('div', { className:'rtabs span2', role:'tablist', ariaLabel:'돌아보기 묶음' }, names.map(([k, label], i) => {
    const b = el('button', { className:'rtab', type:'button', role:'tab', textContent:label });
    b.dataset.rtab = k;
    b.setAttribute('aria-selected', tab === k);
    b.tabIndex = tab === k ? 0 : -1;
    b.onclick = () => { if (tab !== k) setRecapTab(k); };
    b.onkeydown = (e) => { const d = { ArrowRight:1, ArrowLeft:-1 }[e.key]; if (!d) return; e.preventDefault(); setRecapTab(names[(i + d + names.length) % names.length][0]); };
    return b;
  })) : null;
  box.replaceChildren(...[rtabs, period, ...T[tab]].filter(Boolean));
  placeNet($('wordMap'));
  if (redraw) return; // 보고 있는 화면을 기간·저장으로 다시 그릴 때는 카드가 깜박이지 않게 움직임을 뺀다
  box.querySelectorAll('.card').forEach((c) => c.classList.add('rise'));
  watch('#recap .rise');
}

/* ---------- 이달의 돌아보기 (2026-11-16) ----------
   효니 쪽지 «다른 독서 웹앱 기능 … 돌아보기 기능이 더 강화되면 좋겠음»(월간 분석·달 돌아보기·추천 책 사진), «효니 문체 더 들어가야할듯».
   계산·문장은 js/month.js. 효니 책장 주인 화면만(범용판·공개 화면 없음). 저장하는 칸이 없다(볼 달 S.rm은 메모리에만) */
const bookThick = (w) => { const r = realOf(w); return r ? r.r * (r.mh || 210) : 0; }; // 책등 사진 비율 × 키(모르면 210mm) = 두께 mm
const cardSign = () => (LOCAL ? ((D.priv.meta || {}).name || '').trim() || '나의 책장' : '@hyonnie_books · 효니의 책장'); // 결산 그림 아래 서명(범용판은 그 사람 책장 이름, 2026-11-24)
const isKnown = (w) => !!w.known;
function shownMonth(ry) {
  // 결산 탭(2026-11-17)은 늘 해를 넘기므로 그해 달만 고르고 넘긴다. 그해에 기록 남은 달이 없으면 월별 결산을 띄우지 않는다(다른 해 달이 뜨면 헷갈림)
  const ms = activeMonths(list()).filter((m) => !ry || m.startsWith(ry));
  if (!ms.length) return { ms, ym:'' };
  return { ms, ym:ms.includes(S.rm) ? S.rm : ms[ms.length - 1] };
}
function setMonth(ym, focusSel) {
  S.rm = ym; closeDrill();
  renderRecap();
  const card = $('recap').querySelector('.month-card:not(.year-card)'); // 해를 고르면 연말 결산 카드가 앞에 온다(검토자 지적 2026-11-16)
  if (!card) return;
  card.classList.add('turned');
  const b = focusSel && card.querySelector(focusSel);
  if (b) b.focus({ preventScroll:true });
}
function monthReview(ry) {
  const { ms, ym } = shownMonth(ry);
  if (!ym) return null;
  const books = list();
  const cur = monthStats(books, ym, { thick:bookThick, known:isKnown, reading:isReading });
  const pm = prevMonth(ym), prev = monthStats(books, pm, { thick:bookThick, known:isKnown, reading:isReading });
  const all = ratedRows(books.filter((w) => w.known && countsRead(w)));
  const v = monthVoice(cur, prev, { avgAll:meanOf(all), ratedAll:all.length, themeVoice:LOCAL ? null : THEME_VOICE, title:titleOf, polite:LOCAL }); // 범용판: 효니 별명 칭호 없이 «~요» 말투
  const at = ms.indexOf(ym), [y, m] = ym.split('-');
  const nav = (dir) => {
    const to = ms[at + dir];
    const b = el('button', { className:'copy mnav', type:'button', textContent:dir < 0 ? '‹' : '›', ariaLabel:dir < 0 ? '기록이 있는 앞 달' : '기록이 있는 다음 달' });
    b.dataset.mnav = dir;
    if (!to) b.disabled = true; else b.onclick = () => setMonth(to, `[data-mnav="${dir}"]`);
    return b;
  };
  const pick = el('select', { className:'mpick', ariaLabel:'돌아볼 달' }, [...ms].reverse().map((x) => el('option', { value:x, textContent:`${x.slice(0, 4)}년 ${+x.slice(5)}월`, selected:x === ym })));
  pick.onchange = () => setMonth(pick.value, '.mpick');
  const slot = el('div', { className:'drill-slot' });
  const delta = (a, b) => { if (!prev.dayN && !b || !a && !b) return null; const d = a - b; return d ? el('small', { className:'tile-d' + (d > 0 ? ' up' : ' down'), textContent:`${d > 0 ? '↑' : '↓'} ${Math.abs(d)}` }) : el('small', { className:'tile-d', textContent:'그대로' }); };
  const uniq = (ws) => [...new Set(ws)];
  const dayRows = (pred) => bookRows(uniq([...cur.days.values()].flat().filter(pred).map((x) => x.w)));
  const tile = (label, value, d, key, title, getRows) => {
    const b = el('button', { className:'tile', type:'button' }, el('span', { className:'tile-n', textContent:value }), el('span', { className:'tile-l' }, label, d ? ' ' : null, d));
    if (!getRows().length) { b.disabled = true; return b; }
    return drillable(b, key, title, getRows, slot);
  };
  const tiles = el('div', { className:'tiles mtiles' },
    tile('다 읽은 책', `${cur.doneN}권`, delta(cur.doneN, prev.doneN), `mo:done`, `${+m}월에 다 읽은 책`, () => cur.done.map(({ w, d }) => ({ w, d, r:(cur.rated.find((x) => x.w === w) || {}).r ?? null }))),
    tile('기록을 남긴 날', `${cur.dayN}일`, delta(cur.dayN, prev.dayN), `mo:days`, `${+m}월에 기록을 남긴 책`, () => dayRows(() => true)),
    tile('밑줄', `${cur.marks}개`, delta(cur.marks, prev.marks), `mo:marks`, `${+m}월에 밑줄 그은 책`, () => dayRows((x) => x.kind === 'mark')),
    tile('남긴 글', `${cur.writes}개`, delta(cur.writes, prev.writes), `mo:writes`, `${+m}월에 글을 남긴 책`, () => dayRows(() => true)));
  const facts = [
    cur.measured ? `쌓은 높이 약 ${(cur.mm / 10).toFixed(1)}cm${cur.measured < cur.doneN ? ` (책등 크기를 아는 ${cur.measured}권)` : ''}` : '',
    cur.run >= 2 ? `가장 길게 이어 남긴 날 ${cur.run}일` : '',
    cur.rated.length ? `별점 평균 ${cur.avg.toFixed(1)}점` : '',
  ].filter(Boolean);
  const bookBtn = (w) => { const b = el('button', { className:'chip mbook', type:'button', textContent:titleOf(w) }); b.onclick = () => openBook(w.id, b); return b; };
  const pair = (label, w) => el('span', { className:'mpair' }, el('span', { className:'mpath-l', textContent:label }), bookBtn(w)); // 이름표와 책이 줄 바꿈에 떨어지지 않게
  const path = cur.doneN >= 2 ? el('div', { className:'mpath' }, pair('처음', cur.done[0].w), el('span', { className:'mpath-arrow', ariaHidden:'true', textContent:'→' }), pair('마지막', cur.done[cur.doneN - 1].w)) : null;
  const para = (label, lines) => (lines.length ? el('div', { className:'mpara' }, el('h3', { className:'recap-sec', textContent:label }), lines.map((t) => el('p', { textContent:t }))) : null);
  const quote = v.quote ? el('figure', { className:'mquote' }, el('blockquote', { textContent:v.quote.q }), el('figcaption', {}, `«${titleOf(v.quote.w)}»${v.quote.p ? ` ${v.quote.p}쪽` : ''}`)) : null;
  // 한 달 달력: 기록이 있는 날을 누르면 그날 기록한 책이 펼쳐진다
  const first = new Date(Date.UTC(+y, +m - 1, 1)).getUTCDay(), n = daysIn(ym);
  const maxDay = Math.max(1, ...[...cur.days.values()].map((x) => uniq(x.map((e) => e.w)).length));
  const calSlot = el('div', { className:'drill-slot' });
  const cells = [...'일월화수목금토'].map((d, i) => el('span', { className:'mcal-w' + (i === 0 ? ' sun' : ''), textContent:d }));
  for (let i = 0; i < first; i++) cells.push(el('span', { className:'mcal-d empty-cell', ariaHidden:'true' }));
  for (let d = 1; d <= n; d++) {
    const key = `${ym}-${String(d).padStart(2, '0')}`, es = cur.days.get(key) || [];
    const ws = uniq(es.map((e) => e.w));
    if (!ws.length) { cells.push(el('span', { className:'mcal-d', textContent:d })); continue; }
    const doneDay = es.some((e) => e.kind === 'done');
    const b = el('button', { className:'mcal-d on' + (doneDay ? ' done' : ''), type:'button' }, el('span', { textContent:d }), el('i', { className:'mcal-n', textContent:ws.length > 1 ? ws.length : '' }));
    b.style.setProperty('--mix', `${Math.round(18 + ws.length / maxDay * 22)}%`);
    b.setAttribute('aria-label', `${+m}월 ${d}일, 책 ${ws.length}권${doneDay ? ', 다 읽은 날' : ''}`);
    cells.push(drillable(b, `mc:${key}`, `${+m}월 ${d}일에 기록한 책`, () => ws.map((w) => ({ w, d:key, r:null })), calSlot));
  }
  const save = el('button', { className:'btn ghost msave', type:'button', textContent:'결산 카드 그림으로 저장' });
  save.onclick = () => saveCardImage((photos) => monthCanvas(cur, v, photos), `책장_${cur.ym}_결산.png`, save);
  // 이달 책을 글감 서랍으로(2026-11-16): 기존 openGeulForm(체크 → 한 번에 저장, meta/toGeulgam/{id}) 그대로. 카드에 늘 보이는 단추는 이것 하나
  const doneWs = cur.done.map((x) => x.w), sent = doneWs.filter((w) => geulOf(w.id)).length;
  const geul = el('button', { className:'btn ghost msave', type:'button', textContent:sent ? `결산 글감 고르기 · 보낸 책 ${sent}권` : '결산 글감 고르기' });
  geul.onclick = () => openGeulForm(doneWs, `${y}년 ${+m}월 결산 글감`);
  if (LOCAL) geul.hidden = true; // 글감 서랍은 효니 볼트 쪽 일이라 범용판엔 없다
  return foldCard('month', `${y}년 ${+m}월 · 다 읽은 책 ${cur.doneN}권 · ${v.name}`, el('div', { className:'card span2 month-card' },
    el('h2', {}, '월별 결산 ', privateTag()),
    el('div', { className:'mhead' }, nav(-1), pick, nav(1)),
    el('p', { className:'profile-when' }, `${y}년 ${+m}월의 나 `, privateTag()),
    el('h2', { className:'profile-head', textContent:v.name }),
    tiles, slot,
    facts.length ? el('p', { className:'sub mfacts', textContent:facts.join(' · ') }) : null,
    path,
    para('변화', v.change), para('습관', v.habit),
    v.next ? el('p', { className:'mnext', textContent:v.next }) : null,
    quote ? el('h3', { className:'recap-sec', textContent:'이달의 밑줄' }) : null, quote,
    monthQuestionBox(ym),
    el('h3', { className:'recap-sec', textContent:'한 달의 달력' }),
    el('div', { className:'mcal' }, cells), calSlot,
    el('p', { className:'sub mnote', textContent:'기록·메모·밑줄에 남은 날짜로만 셌어요. 말은 그 숫자에서 골랐어요.' }),
    cur.doneN ? el('div', { className:'msaves' }, save, geul) : null), true);
}
/* 이달에 남긴 물음표(2026-11-16, 효니 말 «그달의 내 물음이 문장이 어색해»: 이름은 효니가 고르고, 답이 없으면 이 이름).
   그달 메모·밑줄의 내 생각·기록 본문에서 효니가 쓴 «?» 문장만(js/month.js monthQuestions). AI가 짓지 않는다. 주인 화면만, 결산 그림에는 넣지 않는다.
   «다른 물음표»는 볼 순서만 넘기고(S.rq, 메모리에만) 저장하지 않는다 */
const Q_LABEL = '아직 답하지 못한 질문'; // 효니 결정 2026-11-16 «아직 답하지 못한 질문»
const Q_SRC = { note:'메모', mark:'밑줄에 쓴 내 생각', rec:'기록' };
function monthQuestionBox(ym) {
  const qs = monthQuestions(list(), ym, { known:isKnown });
  if (!qs.length) return null;
  if (S.rqm !== ym) { S.rqm = ym; S.rq = 0; }
  const box = el('div', { className:'mqbox' });
  const draw = () => {
    const x = qs[S.rq % qs.length], [, mm, dd] = x.d.split('-');
    const book = el('button', { className:'chip mbook', type:'button', textContent:titleOf(x.w) });
    book.onclick = () => openBook(x.w.id, book);
    const more = qs.length > 1 ? el('button', { className:'copy', type:'button', textContent:`다른 질문 (${S.rq % qs.length + 1}/${qs.length})` }) : null;
    if (more) more.onclick = () => { S.rq = (S.rq + 1) % qs.length; draw(); box.querySelector('.mquestion').classList.add('turned'); box.querySelector('button.copy').focus({ preventScroll:true }); };
    box.replaceChildren(el('h3', { className:'recap-sec', textContent:Q_LABEL }),
      el('figure', { className:'mquote mquestion' }, el('blockquote', { textContent:x.q }), el('figcaption', { className:'mq-cap' }, book, el('span', { textContent:`${+mm}월 ${+dd}일 ${Q_SRC[x.src]}` }))),
      more);
  };
  draw();
  return box;
}
// 결산 카드 그림(1080×1350, 인스타 세로 비율): 그달 다 읽은 책의 책등(실물 사진, 없으면 표지 색)과 숫자. «나만 보기» 책은 그림에서 뺀다.
// 예스24 책등 사진은 Access-Control-Allow-Origin:*라 crossOrigin으로 받아 그린다. 그래도 캔버스가 막히면 사진 없이 다시 그린다
const cssVar = (name) => getComputedStyle(document.body).getPropertyValue(name).trim();
function loadImg(src) {
  return new Promise((ok) => {
    const img = new Image(); img.crossOrigin = 'anonymous';
    const t = setTimeout(() => ok(null), 6000);
    img.onload = () => { clearTimeout(t); ok(notSpine(img) ? null : img); };
    img.onerror = () => { clearTimeout(t); ok(null); };
    img.src = src;
  });
}
async function monthCanvas(cur, v, photos) {
  const W0 = 1080, H0 = 1350, pad = 72, cv = document.createElement('canvas');
  cv.width = W0; cv.height = H0;
  const g = cv.getContext('2d'), body = getComputedStyle(document.body).fontFamily, head = cssVar('--font-title') || body;
  const C = { bg:cssVar('--bg') || '#f6f1e7', card:cssVar('--surface') || '#fff', ink:cssVar('--ink') || '#222', muted:cssVar('--muted') || '#666', line:cssVar('--line') || '#ddd', accent:cssVar('--accent') || '#8a4b2f', wood:cssVar('--wood') || '#9a6b45' };
  g.fillStyle = C.bg; g.fillRect(0, 0, W0, H0);
  const [y, m] = cur.ym.split('-');
  g.fillStyle = C.muted; g.font = `500 34px ${body}`; g.textBaseline = 'top';
  g.fillText(`${y}년 ${+m}월의 책장`, pad, pad);
  g.fillStyle = C.ink; g.font = `700 60px ${head}`;
  const words = v.name.split(' '), lines = [''];
  words.forEach((wd) => { const t = lines[lines.length - 1] ? `${lines[lines.length - 1]} ${wd}` : wd; if (g.measureText(t).width > W0 - pad * 2 && lines[lines.length - 1]) lines.push(wd); else lines[lines.length - 1] = t; });
  lines.slice(0, 2).forEach((t, i) => g.fillText(t, pad, pad + 56 + i * 76));
  // 숫자 네 칸
  const nums = [['다 읽은 책', `${cur.doneN}권`], ['기록을 남긴 날', `${cur.dayN}일`], ['밑줄', `${cur.marks}개`], cur.measured ? ['쌓은 높이', `${(cur.mm / 10).toFixed(1)}cm`] : ['남긴 글', `${cur.writes}개`]];
  const top = pad + 56 + Math.min(2, lines.length) * 76 + 32, bw = (W0 - pad * 2 - 24 * 3) / 4;
  nums.forEach(([l, n], i) => {
    const x = pad + i * (bw + 24);
    g.fillStyle = C.card; g.strokeStyle = C.line; g.lineWidth = 2;
    g.beginPath(); g.roundRect(x, top, bw, 150, 16); g.fill(); g.stroke();
    g.fillStyle = C.ink; g.font = `700 48px ${head}`; g.fillText(n, x + 24, top + 28);
    g.fillStyle = C.muted; g.font = `500 26px ${body}`; g.fillText(l, x + 24, top + 96);
  });
  const shown = cur.done.map((x) => x.w).filter((w) => !isOnlyMe(w));
  const floor = 1130;
  await drawShelf(g, shown, { pad, W0, floor, maxH:560, photos, C, body });
  // 한 줄 평(변화 첫 문장)과 표시
  g.fillStyle = C.ink; g.font = `500 32px ${body}`; g.textBaseline = 'top';
  g.fillText(fitText(g, v.change[0] || v.habit[0] || '', W0 - pad * 2), pad, floor + 52);
  g.fillStyle = C.muted; g.font = `500 26px ${body}`;
  g.fillText(cardSign(), pad, H0 - pad - 26);
  return { cv, hidden:cur.doneN - shown.length };
}
const fitText = (g, s, max) => { let t = String(s); while (t.length > 1 && g.measureText(t).width > max) t = t.slice(0, -2) + '…'; return t; };
// 결산 그림의 선반: 책등을 아래를 맞춰 세운다(실물 사진, 없으면 표지 색·주제 색). 넘치면 모두 같은 비율로 줄이고, 적으면 maxH까지 키운다
async function drawShelf(g, ws, { pad, W0, floor, maxH, photos, C, body }) {
  const k = 1.6;
  const items = await Promise.all(ws.map(async (w) => {
    const real = realOf(w), img = photos && real ? await loadImg(`https://image.yes24.com/goods/${real.no}/SIDE/L`) : null;
    const h = (real && real.mh ? real.mh : 195 + Math.abs(hash('mh' + w.id)) % 46) * k;
    const wd = img ? Math.max(18, h * img.naturalWidth / img.naturalHeight) : Math.max(28, h * (real ? real.r : 0.08));
    return { w, img, h, wd };
  }));
  const total = items.reduce((a, x) => a + x.wd + 4, 0), room = W0 - pad * 2, sc = Math.min(room / Math.max(1, total), maxH / Math.max(1, ...items.map((x) => x.h))); // 적으면 키우고 많으면 줄인다
  let x = pad + Math.max(0, (room - total * sc) / 2);
  items.forEach(({ w, img, h, wd }) => {
    const hh = h * sc, ww = wd * sc, top2 = floor - hh;
    if (img) g.drawImage(img, x, top2, ww, hh);
    else {
      const c = coverColors(w);
      g.fillStyle = c ? `#${String(c[0]).replace('#', '')}` : (cssVar(themeVar(w.th[0]).slice(4, -1)) || C.accent);
      g.fillRect(x, top2, ww, hh);
      g.fillStyle = c ? `#${String(c[1]).replace('#', '')}` : '#fff';
      if (ww >= 10) { // 아주 많은 해(연말 결산)는 책등이 가늘어 글자를 넣지 않는다
        const fs = Math.max(12, Math.min(26, ww * .55));
        g.save(); g.translate(x + ww / 2, top2 + 14); g.rotate(Math.PI / 2); g.font = `600 ${fs}px ${body}`; g.textBaseline = 'middle';
        g.fillText(fitText(g, titleOf(w), hh - 28), 0, 0); g.restore();
      }
    }
    x += ww + 4 * sc;
  });
  g.fillStyle = C.wood; g.fillRect(pad - 16, floor, W0 - pad * 2 + 32, 16);
}
// 결산 그림 저장(이달·연말 같이 씀): make(photos) → { cv, hidden }. 폰(터치)은 공유 창, 아니면 내려받기
async function saveCardImage(make, name, btn) {
  btn.disabled = true; const was = btn.textContent; btn.textContent = '그리는 중…';
  try {
    await document.fonts.ready;
    let made = await make(true), blob;
    try { blob = await new Promise((ok, no) => { try { made.cv.toBlob((b) => (b ? ok(b) : no(new Error('blob'))), 'image/png'); } catch (e) { no(e); } }); }
    catch (e) { made = await make(false); blob = await new Promise((ok) => made.cv.toBlob(ok, 'image/png')); } // 사진 때문에 캔버스가 막히면 색 책등으로
    const file = new File([blob], name, { type:'image/png' });
    const note = made.hidden ? ` 나만 보기 ${made.hidden}권은 그림에서 뺐어요.` : '';
    if (matchMedia('(pointer:coarse)').matches && navigator.canShare && navigator.canShare({ files:[file] })) {
      try { await navigator.share({ files:[file] }); toast('결산 카드를 보냈어요.' + note); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    const a = el('a', { href:URL.createObjectURL(blob), download:name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    toast('결산 카드를 저장했어요.' + note);
  } catch (e) { console.error(e); toast('그림을 만들지 못했어요'); }
  finally { btn.disabled = false; btn.textContent = was; }
}

/* ---------- 연말 결산 (2026-11-16, 효니 «1,2,3 다 해도 될 거 같은데») ----------
   «결산» 탭 맨 위에 뜬다(2026-11-17 전에는 기간 단추에서 해를 고를 때만 이달의 돌아보기 위에 떴다). 이번 달 결산 카드의 1년판이고 말투는 인스타 «추천·결산»(존댓말·📌·👉, js/month.js yearVoice).
   묶음은 «해마다 읽은 책» 막대와 같은 readYear(처음 다 읽은 해). 나만 보기 책은 제목·책등에서만 빼고 숫자에는 센다(효니 결정 2026-11-16 «지금처럼 셈»).
   주인 화면·효니 책장만, 저장하는 칸이 없다 */
function yearReview(ry, books, allBooks) {
  const opt = { firstAuthor:firstAuthorOf, thick:bookThick, only:isOnlyMe, known:isKnown };
  const cur = yearStats(books, list(), ry, opt);
  if (!cur.doneN) return null;
  const pb = allBooks.filter((w) => readYear(w) === String(+ry - 1));
  const v = yearVoice(cur, pb.length ? yearStats(pb, list(), String(+ry - 1), opt) : null, { title:titleOf, ongoing:ry === today().slice(0, 4) });
  const hidTop = cur.top.length - cur.shownTop.length;
  const chips = cur.shownTop.length ? el('div', { className:'row ychips' }, cur.shownTop.slice(0, 6).map((w) => { const b = el('button', { className:'chip mbook', type:'button', textContent:titleOf(w) }); b.onclick = () => openBook(w.id, b); return b; })) : null;
  const save = el('button', { className:'btn ghost msave', type:'button', textContent:`${ry}년 결산 카드 그림으로 저장` });
  save.onclick = () => saveCardImage((photos) => yearCanvas(cur, v, photos), `책장_${ry}_연말결산.png`, save);
  return el('div', { className:'card span2 month-card year-card' },
    el('p', { className:'profile-when' }, `${ry}년 결산 `, privateTag()),
    el('h2', { className:'profile-head', textContent:v.big }),
    el('ul', { className:'ylist' }, v.items.map(([label, text]) => el('li', {}, el('strong', { textContent:`📌 ${label}` }), el('span', { textContent:text })))),
    cur.best != null ? el('p', { className:'sub', textContent:`가장 높게 준 별점 ${ratingWord(cur.best)}${hidTop ? ` · 나만 보기 ${hidTop}권은 제목을 뺐어요(숫자엔 셈)` : ''}` }) : null,
    chips,
    v.more.length ? el('div', { className:'mpara' }, v.more.map((t) => el('p', { textContent:`👉 ${t}` }))) : null,
    save);
}
// 연말 결산 그림(1080×1350): 제목줄·숫자 네 칸·📌 네 줄·선반(가장 높게 준 책부터, 나만 보기 빼고 최대 40권). 별점 숫자·밑줄 문장은 넣지 않는다
async function yearCanvas(cur, v, photos) {
  const W0 = 1080, H0 = 1350, pad = 72, cv = document.createElement('canvas');
  cv.width = W0; cv.height = H0;
  const g = cv.getContext('2d'), body = getComputedStyle(document.body).fontFamily, head = cssVar('--font-title') || body;
  const C = { bg:cssVar('--bg') || '#f6f1e7', card:cssVar('--surface') || '#fff', ink:cssVar('--ink') || '#222', muted:cssVar('--muted') || '#666', line:cssVar('--line') || '#ddd', accent:cssVar('--accent') || '#8a4b2f', wood:cssVar('--wood') || '#9a6b45' };
  g.fillStyle = C.bg; g.fillRect(0, 0, W0, H0);
  g.textBaseline = 'top';
  g.fillStyle = C.muted; g.font = `500 34px ${body}`; g.fillText(v.head, pad, pad);
  g.fillStyle = C.ink; g.font = `700 64px ${head}`; g.fillText(fitText(g, v.big, W0 - pad * 2), pad, pad + 56);
  const nums = [['완독한 책', `${cur.doneN}권`], ['다시 만난 책', `${cur.again.length}권`], ['밑줄', `${cur.marks}개`], cur.measured ? ['쌓은 높이', `${(cur.mm / 10).toFixed(0)}cm`] : ['많이 읽은 달', cur.bestM ? `${+cur.bestM[0]}월` : '—']];
  const top = pad + 56 + 96, bw = (W0 - pad * 2 - 24 * 3) / 4;
  nums.forEach(([l, n], i) => {
    const x = pad + i * (bw + 24);
    g.fillStyle = C.card; g.strokeStyle = C.line; g.lineWidth = 2;
    g.beginPath(); g.roundRect(x, top, bw, 150, 16); g.fill(); g.stroke();
    g.fillStyle = C.ink; g.font = `700 48px ${head}`; g.fillText(fitText(g, n, bw - 40), x + 24, top + 28);
    g.fillStyle = C.muted; g.font = `500 26px ${body}`; g.fillText(l, x + 24, top + 96);
  });
  let y = top + 150 + 40;
  v.items.slice(0, 4).forEach(([label, text]) => {
    g.fillStyle = C.accent; g.font = `700 30px ${body}`; g.fillText(`📌 ${label}`, pad, y);
    g.fillStyle = C.ink; g.font = `500 28px ${body}`;
    // 두 줄까지 감싸고 넘치면 둘째 줄 끝을 줄인다(제목이 둘 이상이면 끝 말이 잘렸다, 검토자 지적 2026-11-16)
    const max = W0 - pad * 2, lines = [''];
    [...text].forEach((ch) => { const t = lines[lines.length - 1] + ch; if (g.measureText(t).width > max && lines.length < 2) lines.push(ch.trim() ? ch : ''); else lines[lines.length - 1] = t; });
    lines.forEach((t, i) => g.fillText(fitText(g, t, max), pad, y + 42 + i * 38));
    y += 42 + lines.length * 38 + 16;
  });
  const rateOf = (w) => Math.max(-1, ...w.recs.filter((r) => r.st !== 'unread' && r.r != null).map((r) => r.r));
  const shelf = cur.books.filter((w) => !isOnlyMe(w)).sort((a, b) => rateOf(b) - rateOf(a) || (firstRead(a) || '').localeCompare(firstRead(b) || '')).slice(0, 40);
  const floor = 1160;
  await drawShelf(g, shelf, { pad, W0, floor, maxH:Math.max(200, floor - y - 24), photos, C, body });
  g.fillStyle = C.muted; g.font = `500 26px ${body}`; g.textBaseline = 'top';
  g.fillText(cardSign(), pad, H0 - pad - 26);
  return { cv, hidden:cur.books.filter(isOnlyMe).length };
}
// 서재에서 고른 다음 책: 소장했는데 아직 안 읽은 책 가운데 요즘(지난 1년) 읽는 책과 이어지는 책
function nextBooksCard() {
  if (!D.lib.length) return null;
  const since = new Date(Date.now() + 9 * 3600e3 - 365 * 864e5).toISOString().slice(0, 10);
  const here = D.lib.filter((it) => { const l = openLoan(it); return !(l && l.dir === 'out'); }); // 빌려준 책은 지금 서재에 없다
  const got = nextBooks(here, list(), { firstAuthor:firstAuthorOf, seriesKey, done:(w) => w.known && countsRead(w), work:(id) => D.works.get(id), since, today:today() });
  if (!got.length) return null;
  return foldCard('next', `${got.length}권 · ${got[0].it.t}`, el('div', { className:'card span2 next-card' }, el('h2', {}, '서재에서 고른 다음 책 ', privateTag()),
    el('p', { className:'sub', textContent:'소장했는데 아직 안 읽은 책 중에 요즘 읽는 책과 이어지는 책이에요' }),
    el('div', { className:'act-list' }, got.map(({ it, why }) => {
      const b = el('button', { className:'act', type:'button' }, el('span', { className:'act-t' }, el('strong', { textContent:it.t }), el('small', { textContent:[libAuthor(it), ...why].filter(Boolean).join(' · ') })));
      b.onclick = () => openLib(it.id, b);
      return b;
    }))));
}

/* ---------- 다음 달 독서 목표 (2026-11-24) ----------
   효니 쪽지 «다음 달 독서 목표 제안 … 기존에 내가 독서 빙고에서 했던 것들 … 빈틈을 제공하거나 새로운 독서목표를 통한 리프레시 및 동기부여».
   계산은 js/goals.js. 주인 화면만(공개 화면 없음). 범용판도 같은 카드(2026-11-24 효니 답 «내 토큰 쓰는 거면 말구»: 계산만 해서 토큰·서버를 안 씀, 서평 목표만 빠짐). 저장 칸은 비공개 meta/goals/{YYYY-MM} = {g:[목표 키], at}.
   이룬 정도는 저장하지 않고 그때그때 기록에서 센다(합치기·기록 고치기를 해도 따로 맞출 게 없다) */
const goalsOf = (ym) => { const v = ((D.priv.meta || {}).goals || {})[ym]; return v && Array.isArray(v.g) ? v.g.filter((k) => parseGoal(k)) : []; };
const goalCtx = () => ({ works:list(), lib:D.lib, posts:LOCAL ? [] : D.posts, today:today(), known:isKnown, reading:isReading, firstAuthor:firstAuthorOf, libWork:(it) => (it.w ? movedTo(it.w) : '') });
function goalBadgeEl(key, on) {
  const b = goalBadge(key);
  const box = el('span', { className:'goal-badge' + (on === false ? ' off' : '') + (b.img ? '' : ' emo'), ariaHidden:'true' });
  if (b.img) box.append(el('img', { src:new URL('../' + b.img, import.meta.url).href, alt:'', width:56, height:56, loading:'lazy', decoding:'async' })); // 범용판(/my/)에서도 같은 그림(js/ 기준 경로)
  else box.textContent = b.emoji;
  return box;
}
// 정해 둔 달의 목표 칸: 배지는 이루면 색이 들어온다(빙고 도장처럼)
function goalTiles(ym, keys, ctx, future) {
  return el('div', { className:'goal-tiles' }, keys.map((k) => {
    const p = goalProgress(k, ctx, ym), on = future ? null : p.done;
    const sub = future ? '그달이 되면 기록에서 세요' : p.done ? `이뤘어요 ${p.n}/${p.need}` : `${p.n}/${p.need}`;
    return el('div', { className:'goal-tile' + (p.done && !future ? ' done' : '') }, goalBadgeEl(k, on), el('span', { className:'goal-t' }, el('strong', { textContent:goalLabel(k) }), el('small', { textContent:sub })));
  }));
}
function goalsCard() {
  if (!S.owner) return null;
  const ctx = goalCtx(), now = today().slice(0, 7), next = nextMonth(now), prev = prevMonth(now);
  const mine = goalsOf(now), planned = goalsOf(next), before = goalsOf(prev);
  const res = (ym, keys) => keys.map((k) => ({ ...goalProgress(k, ctx, ym), label:goalLabel(k) }));
  const kids = [], lines = [];
  if (before.length) lines.push(goalLine(res(prev, before), prev));
  if (mine.length) kids.push(el('h3', { className:'recap-sec', textContent:`${+now.slice(5)}월 목표 · 이번 달` }), goalTiles(now, mine, ctx, false));
  const cands = goalCandidates(ctx, next);
  let line;
  if (planned.length) {
    kids.push(el('h3', { className:'recap-sec', textContent:`${+next.slice(5)}월 목표` }), goalTiles(next, planned, ctx, true));
    line = `${+next.slice(5)}월 목표 ${planned.length}개 정함`;
  } else {
    const shown = pickGoals(cands, S.gshift || 0);
    kids.push(el('h3', { className:'recap-sec', textContent:`${+next.slice(5)}월에 해 볼 만한 것` }),
      el('div', { className:'goal-tiles' }, shown.map((c) => el('div', { className:'goal-tile' }, goalBadgeEl(c.key), el('span', { className:'goal-t' }, el('strong', { textContent:c.label }), el('small', { textContent:c.why }))))));
    line = shown.length ? `제안 ${shown.length}개 · ${shown[0].label}` : '';
  }
  if (mine.length && !planned.length) { const r = res(now, mine); line = `${+now.slice(5)}월 목표 ${r.filter((x) => x.done).length}/${r.length}`; }
  const more = el('button', { className:'copy', type:'button', textContent:'다른 목표 보기' });
  more.onclick = () => { S.gshift = ((S.gshift || 0) + 1) % Math.max(1, Math.ceil(cands.length / 3)); renderRecap(); const c = $('recap').querySelector('.goal-card'); if (c) c.classList.add('turned'); };
  const pick = el('button', { className:'copy', type:'button', textContent:planned.length || mine.length ? '목표 고치기' : '목표로 정하기' });
  pick.onclick = () => openGoalForm(cands);
  const card = el('div', { className:'card span2 goal-card' }, el('h2', {}, '다음 달 독서 목표 ', privateTag()),
    el('p', { className:'sub', textContent:'독서 빙고처럼 한 달에 해 볼 일을 골라요. 내 기록에서 빈 곳을 먼저 찾았어요' }),
    lines.length ? el('div', { className:'goal-lines' }, lines.map((t) => el('p', { textContent:t }))) : null,
    kids,
    el('div', { className:'actions goal-actions' }, planned.length ? null : more, pick));
  return foldCard('goals', line, card);
}
// 목표 정하기: 달 고르기 → 후보를 체크(3개까지) → 한 번에 저장. 다 풀고 저장하면 그달 목표를 지운다
function openGoalForm(cands) {
  const now = today().slice(0, 7), next = nextMonth(now);
  const sel = el('select', { ariaLabel:'목표를 정할 달' }, [[next, `다음 달 (${+next.slice(5)}월)`], [now, `이번 달 (${+now.slice(5)}월)`]].map(([v, t]) => el('option', { value:v, textContent:t })));
  if (!goalsOf(next).length && goalsOf(now).length) sel.value = now; // 이번 달 목표만 있으면 그걸 고치러 온 것
  const count = el('small', { role:'status' });
  const listBox = el('div', { className:'checks goal-checks' });
  let boxes = [];
  const sync = () => { const n = boxes.filter((c) => c.checked).length; count.textContent = n > 3 ? `고른 목표 ${n}개 · 3개까지 골라 주세요` : `고른 목표 ${n}개`; };
  const draw = () => {
    const ym = sel.value, saved = goalsOf(ym);
    const keys = [...new Set([...saved, ...cands.map((c) => c.key)])];
    const why = Object.fromEntries(cands.map((c) => [c.key, c.why]));
    const top = new Set(pickGoals(cands, S.gshift || 0).map((c) => c.key));
    boxes = keys.map((k) => { const c = el('input', { type:'checkbox', checked:saved.length ? saved.includes(k) : top.has(k) }); c.dataset.k = k; c.addEventListener('change', sync); return c; });
    listBox.replaceChildren(...keys.map((k, i) => el('label', { className:'check goal-check' }, boxes[i], goalBadgeEl(k), el('span', { className:'goal-t' }, el('strong', { textContent:goalLabel(k) }), why[k] ? el('small', { textContent:why[k] }) : null))));
    sync();
  };
  sel.onchange = draw;
  draw();
  showForm('독서 목표 정하기', [el('small', { textContent:'세 개까지 골라요. 이룬 정도는 그달 기록(다 읽은 책·서재·밑줄·서평)에서 저절로 세요. 다 풀고 저장하면 그달 목표가 지워져요.' }),
    el('label', { className:'goal-month' }, '달 ', sel), count, listBox], async () => {
    const ym = sel.value, g = boxes.filter((c) => c.checked).map((c) => c.dataset.k), was = goalsOf(ym);
    if (g.length > 3) throw fail('목표는 3개까지 골라 주세요');
    if (g.join('|') === was.join('|')) throw fail('바뀐 게 없어요. 목표를 고르거나 풀어 주세요');
    if (!g.length && !await ask(`${+ym.slice(5)}월 목표를 지울까요?`, '지우기', true)) return 'stay';
    const val = g.length ? { g, at:today() } : null;
    await write(`meta/goals/${ym}`, val);
    const m = D.priv.meta = D.priv.meta || {}, all = m.goals = { ...(m.goals || {}) };
    if (val) all[ym] = val; else delete all[ym];
    renderRecap();
    toast(g.length ? `${+ym.slice(5)}월 목표 ${g.length}개를 정했어요` : `${+ym.slice(5)}월 목표를 지웠어요`);
  }, '한 번에 저장');
}

/* ---------- 낱말 지도 ---------- */
// 주인 화면에만 그린다(공개 화면에서는 부르지 않고, 공개 파일에 낱말을 넣지 않는다). 글을 다 훑으므로 돌아보기를 볼 때 만들고, 저장해 책장이 다시 만들어지면 다시 만든다
const WORD_MAX = 120, W = { src:null, idx:[] };
// 연결망에 넣는 낱말 수: 폰 폭에서는 칩이 겹치지 않을 만큼만. 나머지는 «낱말 더 보기»의 칩 목록으로 본다
const netCount = () => { const w = $('recap').clientWidth || innerWidth; return w < 560 ? 18 : w < 900 ? 28 : 40; };
function wordIndex() {
  if (W.src !== D.works) {
    W.src = D.works;
    W.idx = buildWordIndex(list().filter((w) => WORD_KINDS.includes(w.k || 'book') && w.known).map((w) => wordDoc(w.id, w, reviewsOf(w).filter((p) => !p.blog).map((p) => p.x))));
  }
  return W.idx;
}
function wordsFor(ry) {
  const all = wordIndex();
  return ry ? narrowIndex(all, new Set(list().filter((w) => readYear(w) === ry).map((w) => w.id))) : all;
}
// 긴 문장은 낱말 둘레만 잘라 보여 주고 낱말에 표시한다
function wordLine(text, word) {
  const at = text.indexOf(word), max = 110;
  let s = text;
  if (text.length > max) { const start = Math.max(0, at - 40); s = (start ? '…' : '') + text.slice(start, start + max) + (start + max < text.length ? '…' : ''); }
  const i = s.indexOf(word);
  return i < 0 ? [s] : [s.slice(0, i), el('mark', { textContent:word }), s.slice(i + word.length)];
}
function wordLines(lines, word) {
  const seen = new Set();
  const shown = lines.filter((l) => { const k = squeeze(l.text); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 2);
  return el('ul', { className:'word-lines' }, shown.map((l) => el('li', {}, el('small', { className:'word-src', textContent:l.src }), el('span', {}, wordLine(l.text, word)))));
}
function wordRows(x, idx) {
  const rows = x.books.map((b) => { const w = D.works.get(b.id); return w ? { w, d:firstRead(w) || w.md || w.fd, r:null, lines:b.lines, word:x.word } : null; }).filter(Boolean);
  const near = relatedWords(idx.slice(0, WORD_MAX), x.word); // 칩으로 그릴 수 있는 낱말 안에서만 고른다. 밖의 낱말을 누르면 펼칠 자리가 없다
  if (near.length) rows.top = () => el('div', { className:'word-near' }, el('span', { className:'word-near-l', textContent:'함께 나오는 낱말' }), near.map((word) => {
    const b = el('button', { className:'chip', type:'button', textContent:word });
    b.onclick = () => openWord(word);
    return b;
  }));
  return rows;
}
function openWord(word) {
  closeDrill();
  S.drill = `w:${word}`; S.drillN = DRILL_PAGE;
  const card = $('wordMap');
  if (wordsFor(card.dataset.ry).findIndex((x) => x.word === word) >= netCount()) S.wordAll = true; // 접혀 있는 낱말일 때만 펼친다
  drawWordMap(card);
  const chip = [...card.querySelectorAll('[data-word]')].find((b) => b.dataset.word === word);
  if (chip) chip.focus({ preventScroll:true });
  scrollWordMap(card.querySelector('.drill-slot'));
}
function scrollWordMap(slot) {
  const net = slot.closest('.word-card').querySelector('.net');
  const fits = net && slot.getBoundingClientRect().top - net.getBoundingClientRect().top + 220 < innerHeight;
  (fits ? net : slot).scrollIntoView({ block:'start', behavior:smooth() });
}
function wordCard(ry) {
  const card = el('div', { className:'word-card', id:'wordMap' });
  card.dataset.ry = ry;
  if (S.view === 'recap' && (!folds() || S.rOpen === 'word')) drawWordMap(card); else card.dataset.pending = '1'; // 접혀 있으면 글을 훑지 않고 열 때 만든다
  return card;
}
function wordChip(x, i, idx, slot, card) {
  const size = i < 5 ? 3 : i < 15 ? 2 : 1; // 한 낱말이 유난히 많아도 크기가 고르게 갈리도록 순위로 나눈다
  const b = el('button', { className:`chip word-chip w${size}`, type:'button' }, x.word, el('b', { textContent:x.books.length }));
  b.dataset.word = x.word;
  b.style.setProperty('--i', Math.min(i, 30));
  b.setAttribute('aria-label', `${x.word}, ${x.books.length}권에 나옴`);
  drillable(b, `w:${x.word}`, `«${x.word}» 나온 책`, () => wordRows(x, idx), slot);
  b.addEventListener('click', () => markNet(card));
  return b;
}
function drawWordMap(card) {
  delete card.dataset.pending;
  if (card.querySelector('.net')) (card.closest('.card') || card).classList.add('drawn'); // 같은 카드를 다시 그릴 때는 움직이지 않는다. 등장 효과(.rise)가 바깥 카드에 있어 거기에 단다
  const ry = card.dataset.ry, idx = wordsFor(ry);
  if (idx.length < 3) {
    card.replaceChildren(el('p', { className:'sub', textContent:ry ? `${ry}년에 읽은 책에는 두 권 이상에 나온 낱말이 아직 적어요.` : '메모와 밑줄이 쌓이면 두 권 이상에 나온 낱말을 모아 보여 줄게요.' }));
    return;
  }
  const slot = el('div', { className:'drill-slot' }), count = netCount();
  const { nodes, edges } = wordGraph(idx, count);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'net-lines');
  svg.setAttribute('aria-hidden', 'true');
  const top = Math.max(...edges.map((e) => e.w), 0);
  edges.forEach((e) => { const line = document.createElementNS('http://www.w3.org/2000/svg', 'line'); if (e.w >= top * .6) line.setAttribute('class', 'strong'); line.dataset.a = nodes[e.a].word; line.dataset.b = nodes[e.b].word; svg.append(line); });
  const net = el('div', { className:'net', role:'group', ariaLabel:`낱말 연결망, 낱말 ${nodes.length}개` }, svg, nodes.map((x, i) => wordChip(x, i, idx, slot, card)));
  net.edges = edges;
  const rest = idx.slice(count, WORD_MAX);
  const cloud = S.wordAll && rest.length ? el('div', { className:'word-cloud' }, rest.map((x, i) => wordChip(x, count + i, idx, slot, card))) : null;
  const more = !S.wordAll && rest.length ? el('button', { className:'copy word-more', type:'button', textContent:`낱말 더 보기 (${rest.length}개)` }) : null;
  if (more) more.onclick = () => { S.wordAll = true; drawWordMap(card); const next = card.querySelector('.word-cloud [data-word]'); if (next) next.focus({ preventScroll:true }); };
  card.replaceChildren(
    el('p', { className:'sub', textContent:`${ry ? `${ry}년에 읽은 책의` : '내'} ${LOCAL ? '메모·밑줄' : '메모·밑줄·서평'}에서 두 권 이상에 나온 낱말이에요. 선은 같은 책에 함께 나오는 낱말을 잇고, 숫자는 이어진 책 수예요. 누르면 그 문장이 나와요` }),
    net, ...(more ? [more] : []), ...(cloud ? [cloud] : []), slot);
  placeNet(card);
}
// 칩의 실제 크기를 재서 자리를 정한다. 화면에 붙어 있어야 잴 수 있어 renderRecap도 그린 뒤에 부른다
function placeNet(card) {
  const net = card && card.querySelector('.net');
  if (!net || !net.isConnected || !net.clientWidth) return;
  const chips = [...net.querySelectorAll('.word-chip')], width = net.clientWidth;
  const { height, points } = layoutGraph(chips.map((b) => ({ w:b.offsetWidth, h:b.offsetHeight })), net.edges, width);
  net.style.height = `${height}px`;
  net.dataset.width = width;
  chips.forEach((b, i) => { b.style.left = `${points[i].x}px`; b.style.top = `${points[i].y}px`; });
  const center = (i) => [points[i].x + chips[i].offsetWidth / 2, points[i].y + chips[i].offsetHeight / 2];
  net.querySelectorAll('line').forEach((line, i) => { const e = net.edges[i], [x1, y1] = center(e.a), [x2, y2] = center(e.b); line.setAttribute('x1', x1); line.setAttribute('y1', y1); line.setAttribute('x2', x2); line.setAttribute('y2', y2); });
  markNet(card);
}
// 고른 낱말의 선과 이웃을 드러낸다
function markNet(card) {
  const net = card && card.querySelector('.net');
  if (!net) return;
  const word = S.drill.startsWith('w:') ? S.drill.slice(2) : '', near = new Set();
  net.querySelectorAll('line').forEach((line) => {
    const on = !!word && (line.dataset.a === word || line.dataset.b === word);
    line.classList.toggle('on', on);
    if (on) { near.add(line.dataset.a); near.add(line.dataset.b); }
  });
  net.classList.toggle('has-on', near.size > 0);
  net.querySelectorAll('.word-chip').forEach((b) => b.classList.toggle('near', near.has(b.dataset.word)));
}
// 폭이 바뀌면 자리를 다시 정한다. 낱말 수가 달라지는 폭이면 다시 그린다
function fitNet() {
  const card = $('wordMap'), net = card && card.querySelector('.net');
  if (!net || S.view !== 'recap' || card.dataset.pending) return;
  const idx = wordsFor(card.dataset.ry);
  if (net.querySelectorAll('.word-chip').length !== Math.min(netCount(), idx.length)) {
    const focused = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.word : '';
    if (S.drill.startsWith('w:') && idx.findIndex((x) => x.word === S.drill.slice(2)) >= netCount()) S.wordAll = true; // 열어 둔 낱말이 연결망 밖으로 나가면 칩 목록으로 펼쳐 둔다
    drawWordMap(card);
    const again = focused && [...card.querySelectorAll('[data-word]')].find((b) => b.dataset.word === focused);
    if (again) again.focus({ preventScroll:true });
    return;
  }
  if (+net.dataset.width !== net.clientWidth) placeNet(card);
}
window.addEventListener('resize', fitNet);
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { const c = $('wordMap'); if (c && S.view === 'recap') placeNet(c); });

/* ---------- 내 서재 ---------- */
const openLoan = (it) => it.loans.find((l) => !l.back);
const fromWho = (who) => `${who}${/(도서관|학교|문고)$/.test(who || '') ? '에서' : '에게서'}`; // 관악중앙도서관에서, 민수에게서
const isActive = (it) => it.st === 'own' || !!openLoan(it); // 빌려 온 책을 돌려주면 서가에서 빠지고 기록만 남는다
/* 집 서재·학교 서재(2026-11-27, 출처: 효니 쪽지 imwyek8kt5lcy «내가 소장한 책 우리집에 있는 거랑, 학교에 있는 애들 읽히는 용이 두 개인데 (애들 읽히는 건 내가 가진 책 중에서도 있음) 서재 분리해줄 수 있어?»)
   새 칸 library/{id}.room: 'school'이면 학교 서재, 없으면 집 서재(예전 책은 모두 집). 같은 책이 집과 학교에 다 있으면 서재 칸을 하나씩 따로 둔다(«이미 있는 책» 검사는 같은 서재 안에서만).
   내 서재 탭 맨 위 «모두/집 서재/학교 서재»(S.room, 기기별 localStorage)가 책장·숫자·빌린 기록·위치 칸을 그 서재로 좁힌다. 위치(where)는 서재 안의 칸 */
const roomOf = (it) => (it && it.room === 'school' ? 'school' : 'home');
const ROOM_NAMES = { home:'집 서재', school:'학교 서재' };
const ROOMS = [['all', '모두'], ['home', ROOM_NAMES.home], ['school', ROOM_NAMES.school]];
const ROOM_KEY = LOCAL ? 'myshelf-libroom' : 'shelf-libroom';
S.room = 'all';
try { const v = localStorage.getItem(ROOM_KEY); if (v === 'home' || v === 'school') S.room = v; } catch (e) {}
const inRoom = (it) => S.room === 'all' || roomOf(it) === S.room;
const roomFor = () => (S.room !== 'all' ? S.room : S.lastRoom || 'home'); // 새로 꽂을 서재: 보고 있는 서재, «모두»면 지난번에 고른 서재
const setRoom = (o, r) => { if (r === 'school') o.room = 'school'; else delete o.room; return o; };
const placeOf = (x) => x.where || (roomOf(x) === 'school' ? ROOM_NAMES.school : DEFAULT_WHERE); // 위치를 안 적은 학교 책은 «학교 서재» 칸
function roomSelect(value) {
  const s = el('select', { ariaLabel:'어느 서재' }, ...['home', 'school'].map((r) => el('option', { value:r, textContent:ROOM_NAMES[r] })));
  s.value = value === 'school' ? 'school' : 'home';
  return s;
}
const libWork = (it) => (it.w ? D.works.get(it.w) : null);
const libByWork = (id) => D.lib.find((x) => x.w === id && isActive(x)) || null;
const libRead = (it) => { const w = libWork(it); return !!w && w.k !== 'wishlist' && !isReading(w) && !isNotRead(w); }; // 이어진 책이 안 읽음이면 서재에서도 «아직 안 읽음»
const libThemes = (it) => (it.th.length ? it.th : (libWork(it) || {}).th || []);
// 첫 저자만: «저자, 역자 옮김», «A / B», «홍길동(지은이)», «첫 사람 외» 꼴에서 이름만 남긴다
const libAuthor = (it) => firstAuthorOf(it.a || (libWork(it) || {}).a || '');
const isLate = (l) => !!l.due && !l.back && l.due < today();
const norm = (s) => (s || '').replace(/\s+/g, '').toLowerCase();
// 이어질 읽은 책(2026-11-14 연결 점검): 첫 저자가 다르면 잇지 않고, 같은 제목이 둘 이상이면 못 정해 잇지 않는다(여러 권 꽂기·서재 관리 «읽은 책과 잇기»)
const sameFirst = (x, y) => { const p = squeeze(firstAuthorOf(x)), q = squeeze(firstAuthorOf(y)); return !p || !q || p === q || p.includes(q) || q.includes(p); };
const readMatch = (title, author) => { const c = list().filter((w) => w.t && w.k === 'book' && norm(w.t) === norm(title) && sameFirst(author, w.a)); return c.length === 1 ? c[0] : null; };
function libMatches(it) {
  const l = openLoan(it);
  if (S.lf === 'own' && it.st !== 'own') return false;
  if (S.lf === 'out' && !(l && l.dir === 'out')) return false;
  if (S.lf === 'in' && it.st !== 'in') return false;
  if (S.lf === 'unread' && libRead(it)) return false;
  if (!S.lq) return true;
  return hasAll(squeeze([it.t, it.a, it.p, it.where, ROOM_NAMES[roomOf(it)], ...it.loans.map((x) => x.who)].filter(Boolean).join(' ')), S.lq);
}
// 내 서재 보기(2026-11-15, 효니 쪽지 «내 서재에는 책등 기능 구현 안 하냐? 근데 이런 플랫한 느낌도 좋긴 하다»): 책등(읽은 책 책장과 같은 책등)/납작(예전 색면) 전환.
// 기기별 localStorage. 빌려준 책은 어느 보기에서든 빈자리(점선)로 둔다
const LIBVIEW_KEY = LOCAL ? 'myshelf-libview' : 'shelf-libview';
S.lv = 'spine';
try { if (localStorage.getItem(LIBVIEW_KEY) === 'flat') S.lv = 'flat'; } catch (e) {}
function libSpine(it) {
  const w = libWork(it), title = it.t || '제목 없음', l = openLoan(it);
  let b;
  const own24 = Array.isArray(it.y24) ? it.y24 : null; // 서재 칸에 저장한 책등(2026-11-27, 서재 관리 «서재 책등 다시 찾기»)
  if (w && (w.k || 'book') === 'book') b = spine(own24 && !realOf(w) ? { ...w, y24:own24 } : w).firstChild; // 읽은 책과 이어진 책: 표지 색·실물 책등 그대로(그 책에 사진이 없고 서재 칸에 있으면 서재 칸 것)
  else if (own24 && useReal(libPseudo(it))) b = spine(libPseudo(it)).firstChild; // 이어지지 않은 책도 서재 칸에 책등 사진이 있으면 사진 책등
  else if (realView()) { // 이어지지 않은 책: 실물 책등 보기에서는 얇은 색 책등(사진 책등과 굵기를 맞춤)
    const sz = thinSize({ id:it.id }), room = Math.max(3, Math.floor((sz.h - 22) / 12));
    b = el('button', { type:'button', className:`spine thin ${lineOf(it.id)}` });
    b.style.height = sz.h + 'px'; b.style.width = sz.wd + 'px';
    b.style.backgroundColor = themeVar(libThemes(it)[0]);
    b.append(spineText(title.length > room ? title.slice(0, room - 1) + '…' : title));
  } else return null; // 색 책등 보기에서 이어지지 않은 책은 납작한 색면이 같은 굵기라 그대로
  const status = libStatus(it, l);
  b.setAttribute('aria-label', [title, it.a, status].filter(Boolean).join(', '));
  b.title = [title, status].join(' · ');
  b.dataset.lib = it.id;
  b.onclick = () => pullOut(b, () => openLib(it.id, b));
  return el('div', { className:'lslot' }, b);
}
// 책등에 붙는 상태 글(읽고 싶은 책 책등 보기 2026-11-25도 같이 씀)
const libStatus = (it, l) => (it.st === 'want' ? ['읽고 싶은 책', wantOwned(it) ? '서재에 있음' : '', wantReading(it) ? '읽는 중' : ''].filter(Boolean).join(' · ') : it.st === 'in' ? (l ? `${fromWho(l.who)} 빌려 온 책` : '빌렸다가 돌려준 책') : '소장');
function caseBook(it) {
  const l = openLoan(it), out = !!l && l.dir === 'out';
  if (S.lv === 'spine' && !out) { const s = libSpine(it); if (s) return s; }
  const title = it.t || '제목 없음', th = libThemes(it);
  // 플랫한 색면에 얇은 줄과 저자만 더한다(효니 선택 2026-11-05). 빌려준 책은 빈자리로 보인다
  const label = title.length > 24 ? title.slice(0, 23) + '…' : title;
  const sub = out ? `${l.who.slice(0, 6)}에게` : libAuthor(it).slice(0, 6);
  const h = 146 + Math.abs(hash(title)) % 50;
  const perCol = Math.max(5, Math.floor((h - 30 - sub.length * 12) / 15));
  const cols = Math.min(3, Math.ceil(label.length / perCol));
  const b = el('button', { type:'button', className:`spine lbook ${lineOf(it.id)}${out ? ' gone' : ''}` });
  b.style.height = h + 'px';
  b.style.width = 14 + cols * 18 + Math.abs(hash(title + 'w')) % 14 + 'px';
  if (!out) b.style.backgroundColor = themeVar(th[0]);
  b.append(spineText(label));
  if (sub) b.append(el('small', { textContent:sub }));
  const status = out ? `${l.who}에게 빌려줌` : libStatus(it, l);
  b.setAttribute('aria-label', [title, it.a, status].filter(Boolean).join(', '));
  b.title = [title, status].join(' · ');
  b.dataset.lib = it.id;
  b.onclick = () => pullOut(b, () => openLib(it.id, b));
  return el('div', { className:'lslot' }, b);
}
function ledgerRow(it, l) {
  const i = it.loans.indexOf(l);
  const name = el('button', { className:'ledger-title', type:'button', textContent:it.t || '제목 없음' });
  name.onclick = () => openLib(it.id, name);
  const meta = [l.dir === 'out' ? `${l.who}에게` : fromWho(l.who), l.d ? `${l.d} 빌림` : '', l.due ? `${l.due}까지` : '', l.back ? `${l.back} 돌아옴` : ''].filter(Boolean).join(' · ');
  const tools = el('div', { className:'ledger-tools' });
  if (!l.back) tools.append(backButton(it, i));
  const fix = el('button', { className:'copy', type:'button', textContent:'고치기' });
  fix.onclick = () => openLoanForm(it, i);
  tools.append(fix);
  return el('li', { className:'ledger-row' + (isLate(l) ? ' late' : '') },
    el('div', { className:'ledger-main' }, name, el('div', { className:'when', textContent:meta }), isLate(l) ? el('strong', { className:'late-tag', textContent:'약속한 날 지남' }) : null), tools);
}
function backButton(it, i) {
  const l = it.loans[i];
  const b = el('button', { className:'copy', type:'button', textContent:l.dir === 'out' ? '돌려받았어요' : '돌려줬어요' });
  b.onclick = async () => {
    const loans = it.loans.map((x, n) => (n === i ? { ...x, back:today() } : x));
    try { await saveLib({ ...it, loans }, l.dir === 'out' ? '서가에 다시 꽂았어요' : '돌려준 기록을 남겼어요'); } catch (e) { saveFailed(e); return; }
    reshow();
    if (l.dir === 'in') askReturnRec(D.lib.find((x) => x.id === it.id) || { ...it, loans }, l);
  };
  return b;
}
/* 돌려준 빌린 책 → 읽은 기록(2026-11-27, 효니 쪽지 imwx6ye9kn0m1 «도서관에서 빌린 책은 돌려주게 되면 다 읽거나 덜 읽거나(읽는 중) 둘 중 하나니까 독서 기록 탭으로 넘겨야 하지 않을까?»)
   빌린 동안의 기록이 없으면 «다 읽었어요/읽다 말았어요/기록 안 남길래요»를 묻는다. 이어진 읽은 책이 있으면 «기록 더하기», 없으면 «책 추가»(pre로 서재 칸과 이음)를 연다.
   «기록 안 남길래요»는 library/{id}.norec=돌려준 날로 남겨 그 빌림만 서재 관리 «돌려준 책 기록 남기기»에 다시 안 나오게 한다(다시 빌려 돌려주면 또 나옴, 검토자 지적)
   기록을 넣을 읽은 책(returnWork)은 이어진 책 → 같은 제목·첫 저자 읽은 책(readMatch) 순. 책 창 묻기와 관리 창이 같은 기준(검토자 재현: 전에는 책 창만 이어진 책만 봐 같은 책이 하나 더 생겼다) */
const loanRecSince = (w, l) => !!w && w.recs.some((r) => (r.d || '') >= ((l && l.d) || '')); // 빌린 날 뒤에 남긴 기록이 있음(날짜 없는 빌림은 기록이 하나라도 있으면)
const lastBack = (it) => it.loans.filter((x) => x.dir === 'in' && x.back).sort((a, b) => b.back.localeCompare(a.back))[0] || null;
const returnWork = (it) => libWork(it) || (it.t ? readMatch(it.t, it.a) : null);
const needsReturnRec = (it) => { const l = it.st === 'in' && !openLoan(it) ? lastBack(it) : null; return !!l && it.norec !== l.back && it.norec !== true && !loanRecSince(returnWork(it), l); };
/* 못 읽고 돌려준 책 → 읽고 싶은 책(2026-12-21, 출처: 효니 말 «도서관 책 못 읽고 돌려주는 경우 읽고 싶은 책에 넣어도 좋을 듯»)
   같은 서재 칸을 st:'want'로 바꾼다(빌린 기록 loans·책등 y24·이어진 책 w는 그대로, 다시 «빌렸어요» 하면 loans에 이어 붙는다). added는 돌려준 날이라 «최근 담은» 맨 앞.
   같은 제목이 이미 읽고 싶은 책에 있으면 하나 더 만들지 않고 «기록 안 남길래요»처럼 norec만 남긴다. st가 'in'이 아니게 되니 «돌려준 책 기록 남기기»에도 다시 안 나온다 */
const wantTwin = (it, taken = new Set()) => { const key = norm(it.t || ''); return !!key && (taken.has(key) || D.lib.some((x) => x.id !== it.id && isWant(x) && norm(x.t) === key)); };
const wantFolds = (it) => !!wantDoneWork(it); // 이미 읽은 책(다시 빌린 책)은 읽고 싶은 책에 담아도 «읽은 책이 된 책»으로 접혀 안 보이니 고르지 못하게(검토자 지적)
const toWant = (it, back, taken) => (wantTwin(it, taken) ? { ...it, norec:back } : { ...it, st:'want', added:back });
async function askReturnRec(it, l) {
  if (loanRecSince(returnWork(it), l)) return;
  const pick = await choose(`«${it.t || '이 책'}»을 돌려줬어요. 읽은 책에 기록으로 남길까요?`, [['done', '다 읽었어요'], ['part', '덜 읽었어요'], wantFolds(it) ? null : ['want', '못 읽었어요 · 읽고 싶은 책에 담기'], ['skip', '기록 안 남길래요']].filter(Boolean));
  if (pick === 'skip') { saveLib({ ...it, norec:l.back || today() }, '기록 없이 돌려준 책으로 뒀어요').catch(saveFailed); return; }
  if (pick === 'want') { const twin = wantTwin(it); saveLib(toWant(it, l.back || today()), twin ? '이미 읽고 싶은 책에 있어요' : '읽고 싶은 책에 담았어요. 다음에 또 빌려요').catch(saveFailed); return; }
  if (pick) openReturnRec(it, pick === 'part');
}
async function openReturnRec(it, part) {
  const w = returnWork(it);
  if (w && !libWork(it)) { try { await saveLib({ ...it, w:w.id }, `읽은 책 «${titleOf(w)}»과 이었어요`); } catch (e) { saveFailed(e); return; } } // 같은 책이 이미 읽은 책에 있으면 잇고 거기에 기록
  if (w) openRecForm(w, -1, { unread:part });
  else openBookForm(null, { pre:it, unread:part });
}
const saveFailed = (e) => { console.error(e); toast(e.userMsg || '저장하지 못했어요. 인터넷 연결을 확인해 주세요'); };
function renderLedger() {
  const loans = D.lib.filter(inRoom).flatMap((it) => it.loans.map((l) => [it, l]));
  const byDue = (a, b) => (a[1].due || '9').localeCompare(b[1].due || '9');
  const open = loans.filter(([, l]) => !l.back);
  const out = open.filter(([, l]) => l.dir === 'out').sort(byDue), inn = open.filter(([, l]) => l.dir === 'in').sort(byDue);
  const past = loans.filter(([, l]) => l.back).sort((a, b) => b[1].back.localeCompare(a[1].back));
  const part = (title, rows) => (rows.length ? el('section', { className:'ledger-part' }, el('h3', { className:'sec', textContent:`${title} ${rows.length}` }), el('ul', { className:'ledger-list' }, rows.map(([it, l]) => ledgerRow(it, l)))) : null);
  const kids = [part('빌려준 책', out), part('빌려 온 책', inn)].filter(Boolean);
  if (past.length) {
    const box = el('details', { className:'ledger-part', open:S.pastOpen }, el('summary', { textContent:`지난 기록 ${past.length}` }), el('ul', { className:'ledger-list' }, past.map(([it, l]) => ledgerRow(it, l))));
    box.ontoggle = () => { S.pastOpen = box.open; };
    kids.push(box);
  }
  if (!kids.length && D.lib.length) kids.push(el('p', { className:'warn', textContent:'책장의 책을 누르면 빌려준 기록을 남길 수 있어요.' }));
  $('ledger').replaceChildren(...kids);
}
function drawRooms(all) {
  const box = $('libRooms');
  if (!box) return;
  const n = { all:all.length, home:all.filter((x) => roomOf(x) === 'home').length, school:all.filter((x) => roomOf(x) === 'school').length };
  box.hidden = !all.length;
  box.replaceChildren(...ROOMS.map(([k, label]) => {
    const b = el('button', { className:'chip room-chip', type:'button', textContent:`${label} ${n[k]}` });
    b.setAttribute('aria-pressed', S.room === k);
    b.onclick = () => { S.room = k; try { localStorage.setItem(ROOM_KEY, k); } catch (e) {} renderLibrary(); };
    return b;
  }));
}
function renderLibrary() {
  queueJump();
  if (!S.owner) { ['cases', 'ledger', 'libKinds', 'libRooms'].forEach((id) => $(id) && $(id).replaceChildren()); $('lcount').textContent = ''; return; }
  const all = D.lib.filter(isActive), act = all.filter(inRoom);
  drawRooms(all);
  const count = { all:act.length, own:act.filter((x) => x.st === 'own').length, out:act.filter((x) => { const l = openLoan(x); return l && l.dir === 'out'; }).length, in:act.filter((x) => x.st === 'in').length, unread:act.filter((x) => !libRead(x)).length };
  $('libKinds').replaceChildren(...LIB_KINDS.map(([k, label]) => {
    const b = el('button', { className:'chip', type:'button', textContent:`${label} ${count[k]}` });
    b.setAttribute('aria-pressed', S.lf === k);
    b.onclick = () => { S.lf = k; renderLibrary(); };
    return b;
  }));
  const sort = libSort();
  drawLibSort(sort);
  const rows = act.filter(libMatches);
  $('lcount').textContent = `${rows.length}권`;
  renderLedger();
  if (!act.length) {
    const one = el('button', { className:'btn', type:'button', textContent:'한 권 꽂기' }); one.onclick = () => openLibForm(null);
    const many = el('button', { className:'btn ghost', type:'button', textContent:'여러 권 한꺼번에 꽂기' }); many.onclick = openManyForm;
    const move = all.length ? el('button', { className:'btn ghost', type:'button', textContent:`${ROOM_NAMES[S.room === 'school' ? 'home' : 'school']} 책 옮겨 오기` }) : null; // 한 서재가 비었을 때: 다른 서재 책을 골라 옮긴다
    if (move) move.onclick = openRoomTool;
    const msg = all.length ? `${ROOM_NAMES[S.room]}에 아직 꽂은 책이 없어요. 새로 꽂거나 ${ROOM_NAMES[S.room === 'school' ? 'home' : 'school']}에 있는 책을 옮겨 오세요.` : '아직 꽂은 책이 없어요. 가진 책과 빌려 온 책을 꽂아 보세요.';
    $('cases').replaceChildren(el('section', { className:'lib-group' }, el('div', { className:'empty' }, el('div', { textContent:msg }), el('div', { className:'actions' }, one, many, move)), el('div', { className:'case' })));
    return;
  }
  if (!rows.length) {
    const reset = el('button', { className:'btn', type:'button', textContent:'조건 풀기' });
    reset.onclick = () => { S.lf = 'all'; S.lq = ''; $('lq').value = ''; renderLibrary(); };
    $('cases').replaceChildren(el('div', { className:'empty' }, el('div', { textContent:'조건에 맞는 책이 없어요.' }), reset));
    return;
  }
  const byTheme = sort === 'theme';
  $('cases').classList.toggle('by-theme', byTheme);
  $('cases').replaceChildren(...libSections(rows, sort).map(({ name, books, swatch, markOf }) => {
    const seen = new Set();
    const slots = books.map((it) => {
      const slot = caseBook(it), mark = markOf && markOf(it);
      if (mark && !seen.has(mark)) { seen.add(mark); jumpMark(slot, mark); } // 긴 선반 하나에서 그 글자의 첫 책으로 바로 간다
      return slot;
    });
    const h2 = el('h2');
    if (swatch) { const sw = el('span', { className:'sw' }); sw.style.background = themeVar(swatch === NO_THEME ? '' : swatch); h2.append(sw); }
    h2.append(name);
    const section = el('section', { className:`lib-group shelf${byTheme && books.length <= FEW_BOOKS ? ' few' : ''}` },
      el('div', { className:'shelf-head' }, h2, el('span', { textContent:`${books.length}권` })),
      el('div', { className:`case${byTheme ? ' fit' : ''}` }, slots));
    return seen.size ? section : jumpMark(section, name); // 글자로 건너뛰는 선반은 글자 칩만 둔다
  }));
  watch('.lib-group.shelf');
}
/* 꽂는 순서: 소장한 책만 순서를 바꾸고, 빌려 온 책은 언제나 맨 뒤 칸에 따로 둔다(내 책장에 있는 책이 아니라서) */
const NO_THEME = '주제 미정', LIB_FLAT = '소장한 책', LIB_IN = '빌려 온 책', NO_AUTHOR = '저자 미상', FEW_BOOKS = 8;
const LIB_SORTS = [['theme','주제'],['title','제목'],['author','저자'],['recent','최근'],['where','위치']];
const LIBSORT_KEY = LOCAL ? 'myshelf-libsort' : 'shelf-libsort';
try { const v = localStorage.getItem(LIBSORT_KEY); if (LIB_SORTS.some(([k]) => k === v)) S.ls = v; } catch (e) {}
const KO = new Intl.Collator('ko', { numeric:true, sensitivity:'base' }); // 1권 다음에 2권, 10권은 그 뒤
const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ', CHO_BASE = { ㄲ:'ㄱ', ㄸ:'ㄷ', ㅃ:'ㅂ', ㅆ:'ㅅ', ㅉ:'ㅈ' };
const leadTrim = (s) => (s || '').replace(/^[^\p{L}\p{N}]+/u, ''); // «」(처럼 앞에 붙은 문장부호는 순서에 넣지 않는다
function firstLetter(s) {
  const c = leadTrim(s)[0] || '', code = c.charCodeAt(0);
  if (code >= 0xAC00 && code <= 0xD7A3) { const ch = CHO[Math.floor((code - 0xAC00) / 588)]; return CHO_BASE[ch] || ch; }
  if (/[a-z]/i.test(c)) return 'A-Z';
  if (/\d/.test(c)) return '0-9';
  return '기타';
}
const libHasPlaces = () => new Set(D.lib.filter((x) => x.st === 'own' && isActive(x) && inRoom(x)).map(placeOf)).size >= 2;
const libSort = () => (S.ls === 'where' && !libHasPlaces() ? 'theme' : S.ls); // 위치를 적은 책이 없으면 위치 단추도 없다
function drawLibSort(sort) {
  const box = $('libSort');
  box.hidden = !D.lib.some(isActive);
  box.replaceChildren(el('span', { className:'sort-label', textContent:'꽂는 순서' }), ...LIB_SORTS.filter(([k]) => k !== 'where' || libHasPlaces()).map(([k, label]) => {
    const b = el('button', { className:'chip', type:'button', textContent:label });
    b.setAttribute('aria-pressed', sort === k);
    b.onclick = () => {
      S.ls = k;
      try { localStorage.setItem(LIBSORT_KEY, k); } catch (e) {}
      renderLibrary();
    };
    return b;
  }), el('span', { className:'sort-label', textContent:'보기' }), ...[['spine', '책등'], ['flat', '납작']].map(([k, label]) => {
    const b = el('button', { className:'chip', type:'button', textContent:label });
    b.setAttribute('aria-pressed', S.lv === k);
    b.onclick = () => { S.lv = k; try { localStorage.setItem(LIBVIEW_KEY, k); } catch (e) {} renderLibrary(); };
    return b;
  }));
}
function libSections(rows, sort) {
  const own = rows.filter((x) => x.st === 'own'), inn = rows.filter((x) => x.st === 'in');
  const byTitle = (a, b) => KO.compare(leadTrim(a.t), leadTrim(b.t));
  const out = [];
  if (sort === 'theme' || sort === 'where') {
    const groups = new Map();
    own.forEach((x) => { const k = sort === 'theme' ? libThemes(x)[0] || NO_THEME : placeOf(x); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x); });
    const rank = (t) => (t === NO_THEME ? 1e3 : (THEMES.findIndex((x) => x[0] === t) + 1) || 999); // 칸이 늘거나 줄어도 자리가 바뀌지 않게 주제 목록 순서를 따른다
    const names = [...groups.keys()].sort(sort === 'theme' ? (a, b) => rank(a) - rank(b) : (a, b) => groups.get(b).length - groups.get(a).length || a.localeCompare(b, 'ko'));
    // 위치별 칸 안에서는 예전처럼 주제 색이 모이도록 주제, 제목 순으로 꽂는다
    const inGroup = sort === 'theme' ? byTitle : (a, b) => rank(libThemes(a)[0] || NO_THEME) - rank(libThemes(b)[0] || NO_THEME) || byTitle(a, b);
    names.forEach((name) => out.push({ name, books:groups.get(name).sort(inGroup), swatch:sort === 'theme' ? name : '' }));
  } else if (own.length) {
    const byAuthor = (a, b) => (!libAuthor(a) - !libAuthor(b)) || KO.compare(leadTrim(libAuthor(a)), leadTrim(libAuthor(b))) || byTitle(a, b);
    const byRecent = (a, b) => (b.added || '').localeCompare(a.added || '') || byTitle(a, b);
    const markOf = sort === 'title' ? (x) => firstLetter(x.t) : sort === 'author' ? (x) => (libAuthor(x) ? firstLetter(libAuthor(x)) : NO_AUTHOR) : null;
    out.push({ name:LIB_FLAT, books:own.sort(sort === 'title' ? byTitle : sort === 'author' ? byAuthor : byRecent), markOf });
  }
  if (inn.length) out.push({ name:LIB_IN, books:inn.sort(byTitle) });
  return out;
}
// 책 창 왼쪽의 서재 상태(글)와, «더 보기» 메뉴로 가는 서재 단추들(2026-11-14 단추 정리)
function libBox(it, w) {
  if (it && isWant(it)) { // 읽고 싶은 책에서 연 책(2026-11-24): 서재 상태 대신 담아 둔 날과 고치기만
    const edit = el('button', { className:'copy', type:'button', textContent:'읽고 싶은 책 고치기' });
    edit.onclick = () => openWantForm(it);
    return { box:el('div', { className:'libbox' }, el('h3', { className:'sec', textContent:'읽고 싶은 책' }), el('p', { className:'libstate', textContent:[it.added ? `${it.added}에 담음` : '담아 둔 책', it.why].filter(Boolean).join(' · ') })), tools:[edit] };
  }
  if (!it) {
    const add = el('button', { className:'copy', type:'button', textContent:'내 서재에 꽂기' });
    add.onclick = () => openLibForm(null, { work:w });
    return { box:null, tools:[add] };
  }
  const l = openLoan(it);
  const school = roomOf(it) === 'school' ? ` · ${ROOM_NAMES.school}` : '';
  const state = it.st === 'in' ? (l ? `빌려 온 책 · ${fromWho(l.who)}${school}` : '빌렸다가 돌려준 책') : l ? `소장${school} · 지금 ${l.who}에게 빌려줌` : `소장 · ${[school ? ROOM_NAMES.school : '', it.where || (school ? '' : DEFAULT_WHERE)].filter(Boolean).join(' · ')}`;
  const kids = [el('h3', { className:'sec', textContent:'내 서재' }), el('p', { className:'libstate', textContent:state })];
  it.loans.forEach((x, i) => {
    const fix = el('button', { className:'copy', type:'button', textContent:'고치기' });
    fix.onclick = () => openLoanForm(it, i);
    const text = [x.dir === 'out' ? `${x.who}에게` : fromWho(x.who), x.d, x.due ? `${x.due}까지` : '', x.back ? `${x.back} 돌아옴` : ''].filter(Boolean).join(' · ');
    kids.push(el('div', { className:'loanline' + (isLate(x) ? ' late' : '') }, el('span', { textContent:text }), fix));
  });
  const tools = [];
  if (l) tools.push(backButton(it, it.loans.indexOf(l)));
  else if (it.st === 'own') { const lend = el('button', { className:'copy', type:'button', textContent:'빌려주기' }); lend.onclick = () => openLoanForm(it, -1); tools.push(lend); }
  if (it.st === 'in') {
    const mine = el('button', { className:'copy', type:'button', textContent:'내 책이 됐어요' });
    mine.onclick = () => {
      const loans = it.loans.map((x) => (x.back ? x : { ...x, back:today() }));
      saveLib({ ...it, st:'own', loans }, '내 책으로 옮겼어요').then(reshow).catch(saveFailed);
    };
    tools.push(mine);
  }
  const edit = el('button', { className:'copy', type:'button', textContent:'서재 정보 고치기' });
  edit.onclick = () => openLibForm(it);
  tools.push(edit);
  return { box:el('div', { className:'libbox' }, kids), tools };
}
// «⋯ 더 보기»: 자주 안 쓰는 단추를 접어 둔다. 책 창 안에서 펼쳐지는 목록이라 화면 밖으로 나가지 않는다. Esc·바깥 누르기·항목 누르기로 닫힌다
function moreMenu(items) {
  items = items.filter(Boolean);
  if (!items.length) return null;
  const btn = el('button', { className:'btn ghost', type:'button', textContent:'⋯ 더 보기' });
  const menu = el('div', { className:'more-menu', hidden:true, id:`more${Date.now().toString(36)}` }, items);
  btn.setAttribute('aria-expanded', 'false'); btn.setAttribute('aria-controls', menu.id);
  const wrap = el('div', { className:'more-wrap' }, btn, menu);
  const outside = (e) => { if (!wrap.contains(e.target)) set(false); };
  const esc = (e) => { if (e.key === 'Escape' && !menu.hidden) { e.stopPropagation(); e.preventDefault(); set(false); btn.focus(); } };
  const set = (open) => {
    menu.hidden = !open; btn.setAttribute('aria-expanded', String(open));
    if (open) { document.addEventListener('pointerdown', outside, true); menu.querySelector('button, a')?.focus({ preventScroll:true }); menu.scrollIntoView({ block:'nearest', behavior:calm() ? 'auto' : 'smooth' }); }
    else document.removeEventListener('pointerdown', outside, true);
  };
  btn.onclick = () => set(menu.hidden);
  wrap.addEventListener('keydown', esc);
  menu.addEventListener('click', (e) => { if (e.target.closest('button, a')) set(false); });
  return wrap;
}
/* ---------- 읽고 싶은 책 (2026-11-24, 효니 쪽지 imwulqxkgfg99 «읽고 싶은 책도 저장해두면 좋을듯 … 이 탭에 넣어주면 좋겠어») ----------
   내 서재와 같은 칸 library/{id}에 st:'want'로 둔다(로그인·백업·범용판 저장·드라이브 맞추기를 그대로 탄다). isActive가 false라 내 서재 화면·숫자·서재 도구에는 안 잡힌다.
   «샀어요»는 st:'own', «빌렸어요»는 st:'in'+빌린 기록으로 바꿔 내 서재로 옮기고, «읽고 기록 남기기»는 읽은 책을 만들어 w로 잇는다(이어진 책을 다 읽으면 «읽은 책이 된 책»으로 접힌다).
   제목이 같은 읽은 책이 이미 있으면 잇지 않아도 «읽은 책이 된 책»으로 친다. 공개 반영(tools/publish.js)은 library를 읽지 않아 늘 나만 보기다 */
const isWant = (it) => it.st === 'want';
const WANT_SORTS = [['recent','최근 담은'],['title','제목'],['theme','주제']];
S.ws = 'recent'; S.wq = ''; S.wantDoneOpen = false;
const WANT_VIEWS = [['spine','책등'],['list','목록']], WANTVIEW_KEY = LOCAL ? 'myshelf-wantview' : 'shelf-wantview'; // 기기별, 기본 책등(2026-11-25)
S.wv = 'spine';
try { if (localStorage.getItem(WANTVIEW_KEY) === 'list') S.wv = 'list'; } catch (e) {}
const bookKind = (w) => (w.k || 'book') === 'book';
const wantDoneWork = (it) => { // 이 책을 다 읽은 읽은 책(없으면 null)
  const w = it.w ? D.works.get(movedTo(it.w)) : null;
  if (w) return countsRead(w) ? w : null;
  const key = norm(it.t);
  return key ? list().find((x) => x.known && bookKind(x) && norm(x.t) === key && countsRead(x)) || null : null;
};
const wantOwned = (it) => { const key = norm(it.t); return key ? D.lib.find((x) => isActive(x) && norm(x.t) === key) || null : null; };
/* 읽고 싶은 책 실물 책등(2026-11-27, 출처: 효니 쪽지 imwyek8kt5lcy «읽고 싶은 책도 실물 책등으로! 꼭 이렇게 두 번 말하게 하지»)
   책등 보기·실물 책등 보기로 이 탭을 열면 책등 사진이 없는 책을 여섯 권씩 예스24(중계 src=y24)에서 저절로 찾는다(«책등 다시 찾기»와 같은 spineSearch·판정).
   제목·저자가 맞는 판(found)은 묻지 않고 library/{id}.y24=[번호, 비율]로 바로 저장하고, 사진 없음·맞는 판 없음은 meta/y24tried(lib_<id>)에 남겨 다시 안 찾는다.
   애매한 책(pick)은 SPINE.res에 남겨 «책등 찾기 n권»(openSpineTool({ lib:'want' }))에서 고른다. 이 세션에서 한 번 찾은 책은 다시 안 찾는다(WANT_AUTO.seen) */
const wantSpineless = (x) => { if (!isWant(x) || !x.t || Array.isArray(x.y24) || x.y24 === 0 || wantDoneWork(x)) return false; const w = libWork(x); return !(w && realOf(w)); };
const WANT_AUTO = { seen:new Set(), fail:{}, busy:false, n:0, i:0, saved:0 }; // fail: 받기 실패 횟수(중계가 오래 쉬다 깨면 처음 묶음이 12초를 넘겨 실패한다. 두 번까지 다시)
const wantAutoNote = el('p', { className:'note want-spine-note', role:'status' });
function drawWantAutoNote() {
  const left = S.owner ? libSpineTargets('want') : [], tried = (D.priv.meta || {}).y24tried || {};
  const ask = left.filter((w) => !tried[w.id]).length; // 사진 없음으로 확인된 책은 숫자에 넣지 않는다(창에서 접어 둠)
  const kids = [];
  if (WANT_AUTO.busy) kids.push(el('span', { textContent:`실물 책등 사진을 찾는 중이에요 ${Math.min(WANT_AUTO.i, WANT_AUTO.n)}/${WANT_AUTO.n}${WANT_AUTO.saved ? ` · 찾아 꽂은 책 ${WANT_AUTO.saved}권` : ''}` }));
  else if (ask && realView()) {
    const b = el('button', { className:'copy', type:'button', textContent:`책등 찾기 ${ask}권` });
    b.onclick = () => openSpineTool({ lib:'want' });
    kids.push(el('span', { textContent:'책등 사진을 직접 골라야 하는 책이 있어요 ' }), b);
  }
  wantAutoNote.replaceChildren(...kids);
  wantAutoNote.hidden = !kids.length;
}
function autoWantSpines() {
  if (!S.owner || DEMO || WANT_AUTO.busy || S.view !== 'want' || S.wv !== 'spine' || !realView()) return;
  const tried = (D.priv.meta || {}).y24tried || {};
  const todo = libSpineTargets('want').filter((w) => !tried[w.id] && !WANT_AUTO.seen.has(w.id) && !SPINE.flying.has(w.id) && !SPINE.res.has(w.id));
  if (!todo.length) return;
  Object.assign(WANT_AUTO, { busy:true, n:todo.length, i:0, saved:0 });
  drawWantAutoNote();
  let again = false;
  (async () => {
    for (let i = 0; i < todo.length; i += 6) {
      const part = todo.slice(i, i + 6);
      part.forEach((w) => { WANT_AUTO.seen.add(w.id); SPINE.flying.add(w.id); });
      const got = await Promise.all(part.map((w) => spineSearch(w).finally(() => SPINE.flying.delete(w.id))));
      const lib = {};
      got.forEach((r) => {
        const it = D.lib.find((x) => 'lib_' + x.id === r.w.id), c = r.status === 'found' && r.cands.find((x) => x.no === r.pick);
        if (c && c.ratio && it && wantSpineless(it) && norm(it.t) === norm(r.w.t)) lib[it.id] = libData({ ...it, y24:[c.no, c.ratio] }); // 그사이 고쳤으면 고친 칸 그대로에 책등만
        else if (r.status === 'pick' || r.status === 'found') SPINE.res.set(r.w.id, r); // 창에서 고르게 남긴다
        else if (r.status === 'fail' && (WANT_AUTO.fail[r.w.id] = (WANT_AUTO.fail[r.w.id] || 0) + 1) < 3) { WANT_AUTO.seen.delete(r.w.id); again = true; }
      });
      const patch = { ...triedPatch(got), ...triedClear(got, (D.priv.meta || {}).y24tried || {}) };
      try {
        if (Object.keys(lib).length) { await write('library', lib, 'update'); Object.entries(lib).forEach(([id, v]) => setPriv('library', id, v)); WANT_AUTO.saved += Object.keys(lib).length; }
        if (Object.keys(patch).length) {
          await write('meta/y24tried', patch, 'update');
          const m = D.priv.meta = D.priv.meta || {}, next = { ...(m.y24tried || {}) };
          Object.entries(patch).forEach(([k, v]) => { if (v === null) delete next[k]; else next[k] = v; });
          m.y24tried = next;
        }
      } catch (e) { console.error(e); break; } // 저장이 안 되면(연결 끊김) 멈추고 다음에 이 탭을 열 때 남은 책부터(이번에 본 책은 이 세션에서는 다시 안 찾음)
      WANT_AUTO.i = i + part.length;
      if (Object.keys(lib).length) refreshAll(); else drawWantAutoNote(); // setPriv만으로는 D.lib가 안 바뀐다(rebuild가 다시 만든다)
    }
  })().catch((e) => console.error(e)).finally(() => {
    WANT_AUTO.busy = false;
    if (WANT_AUTO.saved) toast(`읽고 싶은 책 ${WANT_AUTO.saved}권에 실물 책등을 꽂았어요`);
    if (again) setTimeout(autoWantSpines, 3000); // 받기에 실패한 책만 조금 뒤 다시(중계가 깨어난 뒤)
    if (S.view === 'want') renderWant();
  });
}
const wantReading = (it) => { const key = norm(it.t); return key ? list().find((x) => bookKind(x) && (x.id === movedTo(it.w || '') || norm(x.t) === key) && isReading(x)) || null : null; };
function wantRow(it) {
  const name = el('button', { className:'ledger-title', type:'button', textContent:it.t || '제목 없음' });
  name.onclick = () => openWantForm(it);
  const sw = el('span', { className:'sw' });
  sw.style.background = themeVar(libThemes(it)[0] || '');
  const done = wantDoneWork(it), have = !done && wantOwned(it), now = !done && wantReading(it);
  const meta = [it.a, it.added ? `${it.added} 담음` : ''].filter(Boolean).join(' · ');
  const tags = [have ? '서재에 있음' : '', now ? '읽는 중' : ''].filter(Boolean).map((t) => el('span', { className:'want-tag', textContent:t }));
  return el('li', { className:'ledger-row want-row' + (done ? ' done' : '') },
    el('div', { className:'ledger-main' }, el('div', { className:'want-head' }, sw, name, ...tags), meta ? el('div', { className:'when', textContent:meta }) : null, it.why ? el('p', { className:'want-why', textContent:it.why }) : null));
}
function renderWant() {
  if (!S.owner) { $('wants').replaceChildren(); $('wantSort').replaceChildren(); $('wcount').textContent = ''; return; }
  const all = D.lib.filter(isWant), open = all.filter((x) => !wantDoneWork(x)), done = all.filter((x) => wantDoneWork(x));
  const hit = (it) => !S.wq || hasAll(squeeze([it.t, it.a, it.p, it.why, ...libThemes(it)].filter(Boolean).join(' ')), S.wq);
  const rows = open.filter(hit), doneRows = done.filter(hit);
  $('wcount').textContent = `${rows.length}권`;
  $('wantSort').hidden = !open.length;
  const chips = (pairs, on, set) => pairs.map(([k, label]) => {
    const b = el('button', { className:'chip', type:'button', textContent:label });
    b.setAttribute('aria-pressed', on === k);
    b.onclick = () => { set(k); renderWant(); };
    return b;
  });
  $('wantSort').replaceChildren(el('span', { className:'sort-label', textContent:'순서' }), ...chips(WANT_SORTS, S.ws, (k) => { S.ws = k; }),
    el('span', { className:'sort-label', textContent:'보기' }), ...chips(WANT_VIEWS, S.wv, (k) => { S.wv = k; try { localStorage.setItem(WANTVIEW_KEY, k); } catch (e) {} }));
  const byTitle = (a, b) => KO.compare(leadTrim(a.t), leadTrim(b.t));
  const rank = (it) => { const t = libThemes(it)[0]; return t ? (THEMES.findIndex((x) => x[0] === t) + 1) || 999 : 1e3; };
  rows.sort(S.ws === 'title' ? byTitle : S.ws === 'theme' ? (a, b) => rank(a) - rank(b) || byTitle(a, b) : (a, b) => (b.added || '').localeCompare(a.added || '') || byTitle(a, b));
  const kids = [];
  if (!all.length) {
    const add = el('button', { className:'btn', type:'button', textContent:'읽고 싶은 책 담기' }); add.onclick = () => openWantForm(null);
    kids.push(el('div', { className:'empty' }, el('div', { textContent:'읽고 싶은 책을 담아 두면 여기 모여요. 산 책·빌린 책은 내 서재로, 다 읽은 책은 읽은 책으로 옮길 수 있어요.' }), el('div', { className:'actions' }, add)));
  } else if (!rows.length && S.wq) {
    const reset = el('button', { className:'btn', type:'button', textContent:'찾기 지우기' });
    reset.onclick = () => { S.wq = ''; $('wq').value = ''; renderWant(); };
    kids.push(el('div', { className:'empty' }, el('div', { textContent:'찾는 말에 맞는 책이 없어요.' }), reset));
  } else if (rows.length && S.wv === 'spine') { drawWantAutoNote(); kids.push(wantAutoNote, ...wantShelves(rows)); }
  else if (rows.length) kids.push(el('ul', { className:'ledger-list want-list' }, rows.map(wantRow)));
  else kids.push(el('p', { className:'warn', textContent:'담아 둔 책을 모두 읽었어요.' }));
  if (doneRows.length) {
    const box = el('details', { className:'ledger-part want-done', open:S.wantDoneOpen }, el('summary', { textContent:`읽은 책이 된 책 ${doneRows.length}` }), el('ul', { className:'ledger-list want-list' }, doneRows.sort(byTitle).map(wantRow)));
    box.ontoggle = () => { S.wantDoneOpen = box.open; };
    kids.push(box);
  }
  const old = list().filter((w) => w.k === 'wishlist').length; // 예전 아이폰 메모에서 온 «읽을 목록» 칸(읽은 책 탭 종류 «읽을 목록»)
  if (old) {
    const go = el('button', { className:'copy', type:'button', textContent:`옛 메모의 «읽을 목록» ${old}개 보기` });
    go.onclick = () => { S.kind = 'wishlist'; S.q = ''; $('q').value = ''; show('shelf'); renderShelf(); };
    kids.push(el('p', { className:'note' }, go));
  }
  $('wants').replaceChildren(...kids);
  watch('.want-row');
  watch('#wants .lib-group.shelf');
  autoWantSpines(); // 이 탭이 보일 때만 돈다(안에서 확인)
}
// 책등 보기(2026-11-25, 출처: 효니 쪽지 imwvj33gfq61c «읽고 싶은 책도 그 책 등으로 보이게 해주는 게 나을 거 같은 데»): 내 서재 책등 보기와 같은 책등(caseBook).
// 순서가 «주제»면 주제 칸마다, 아니면 고른 순서대로 한 선반. 다 읽은 책(«읽은 책이 된 책»)은 아래 목록 그대로. 책등을 누르면 책 창(«읽고 싶은 책 고치기»)
function wantShelves(rows) {
  const groups = new Map();
  rows.forEach((it) => { const k = S.ws === 'theme' ? libThemes(it)[0] || NO_THEME : '담아 둔 책'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(it); });
  return [...groups].map(([name, books]) => {
    const h2 = el('h2');
    if (S.ws === 'theme') { const sw = el('span', { className:'sw' }); sw.style.background = themeVar(name === NO_THEME ? '' : name); h2.append(sw); }
    h2.append(name);
    return el('section', { className:'lib-group shelf' }, el('div', { className:'shelf-head' }, h2, el('span', { textContent:`${books.length}권` })),
      el('div', { className:'case fit' }, books.map(caseBook)));
  });
}
const hitTitle = (id, title) => { const w = D.works.get(movedTo(id)); return !!w && norm(w.t) === norm(title); };
// 담기·고치기 한 창. 고치기 창 아래 줄(formTools)에 «샀어요·빌렸어요·읽고 기록 남기기·빼기»를 둔다(목록 줄에 늘 보이는 단추를 늘리지 않는다)
function openWantForm(it) {
  const isNew = !it, seed = it || {};
  let newId = '';
  const t = el('input', { type:'text', required:true, value:seed.t || '' });
  const a = el('input', { type:'text', value:seed.a || '' });
  const p = el('input', { type:'text', value:seed.p || '' });
  const why = el('textarea', { rows:3, maxLength:500, placeholder:'누가 추천했는지, 어디서 봤는지' });
  why.value = seed.why || '';
  const th = themeChecks(seed.th || []);
  const note = el('small', { className:'auto-note', role:'status', hidden:true });
  const check = () => { // 이미 읽었거나 서재에 있는 책이면 알려 준다(막지는 않는다)
    const x = { t:t.value.trim(), w:seed.w || '' }, done = x.t && wantDoneWork(x), have = x.t && wantOwned(x);
    note.hidden = !(done || have);
    note.textContent = done ? `이미 읽은 책이에요(«${titleOf(done)}»). «읽은 책이 된 책»에 들어가요.` : have ? '내 서재에 이미 있는 책이에요.' : '';
  };
  t.addEventListener('input', check);
  let pick = 0, spinePick = null, spineRun = 0;
  const kids = [bookLookup(async (b) => {
    t.value = b.t; a.value = b.a || a.value; p.value = b.p || p.value; check();
    // 실물 책등(2026-11-27): 예스24에서 고른 책은 그 판의 책등 사진을 재 두었다가 저장 때 library/{id}.y24로(«책 추가»의 spinePick과 같은 방식)
    spinePick = null; const sp = ++spineRun;
    if (b.y24) measureSpine(b.y24).then((g) => { if (sp === spineRun && g) spinePick = { got:g, t:b.t }; });
    if (th.values().length) return; // 주제가 비어 있을 때만(«내 서재에 꽂기»와 같은 규칙)
    const mine = ++pick, got = await autoTheme(b, '');
    if (mine === pick && got && !th.values().length) { th.set([got.th]); th.flash(got.th); }
  }), field('제목', t), note, field('저자', a), field('출판사', p), field('왜 읽고 싶은지', why, '비워도 돼요. 나만 봐요'), field('주제', th)];
  const save = async () => {
    const title = t.value.trim();
    if (!title) throw fail('제목을 적어 주세요');
    if (D.lib.some((x) => isWant(x) && x.id !== seed.id && norm(x.t) === norm(title))) throw fail('이미 담아 둔 책이에요');
    if (isNew && !newId) newId = await newLibId(); // 저장을 다시 눌러도 같은 칸에 쓰인다
    const base = isNew ? { id:newId, st:'want', added:today(), loans:[], w:'' } : { ...it };
    Object.assign(base, { t:title, a:a.value.trim(), p:p.value.trim(), th:th.values() });
    if (why.value.trim()) base.why = why.value.trim(); else delete base.why;
    if (!isNew && base.w && !hitTitle(base.w, title) && norm(title) !== norm(it.t)) base.w = ''; // 다른 책으로 바꾸면 예전 연결을 푼다
    if (spinePick && spinePick.t === title) base.y24 = spinePick.got;
    const refind = !isNew && norm(title) !== norm(it.t) && !(spinePick && spinePick.t === title);
    if (refind && base.y24 !== 0) delete base.y24; // 다른 책으로 바꾸면 옛 책등을 버리고 다시 찾는다(«색 책등으로» 고른 0은 둔다)
    await saveLib(base, isNew ? '읽고 싶은 책에 담았어요' : '고쳤어요');
    const tk = 'lib_' + base.id, m = D.priv.meta || {};
    if (refind) { WANT_AUTO.seen.delete(tk); SPINE.res.delete(tk); if ((m.y24tried || {})[tk]) write('meta/y24tried', { [tk]:null }, 'update').then(() => { delete m.y24tried[tk]; }).catch((e) => console.error(e)); } // 지난번 «사진 없음» 기억도 지워 새 제목으로 다시 찾게
    reshow();
  };
  if (it) {
    // 어느 서재에(2026-11-27 제미나이 의견): 학교 서재를 쓰기 시작했으면 묻고(닫으면 null), 아니면 집 서재
    const pickRoom = async () => (D.lib.some((x) => isActive(x) && roomOf(x) === 'school') ? choose(`«${it.t}»을 어느 서재에 꽂을까요?`, [['home', ROOM_NAMES.home], ['school', ROOM_NAMES.school]]) : 'home');
    const dropIfOwned = async (r) => { // 이미 서재에 있는 책(2026-11-24 검토 지적): 서재에 하나 더 꽂지 않고 읽고 싶은 책에서만 뺀다
      const have = D.lib.find((x) => isActive(x) && roomOf(x) === r && norm(x.t) === norm(it.t)); // 꽂을 서재 안에서만(집에 있는 책을 학교용으로 또 산 경우, 2026-11-27 검토 지적)
      if (!have) return false;
      if (!await ask(`«${have.t}»은 이미 ${ROOM_NAMES[r]}에 있어요. 서재 책은 그대로 두고 읽고 싶은 책에서만 뺄까요?`, '빼기')) return true;
      try { await write(`library/${it.id}`, null); setPriv('library', it.id, null); refreshAll(); $('form').close(); toast('읽고 싶은 책에서 뺐어요'); } catch (e) { saveFailed(e); }
      return true;
    };
    const bought = formBtn('샀어요', async () => {
      const r = await pickRoom();
      if (!r || await dropIfOwned(r)) return;
      try { await saveLib(setRoom({ ...it, st:'own', where:r === 'school' ? '' : S.lastWhere || '', added:today() }, r), `${ROOM_NAMES[r]}에 꽂았어요(서재 정보 고치기에서 옮길 수 있어요)`); $('form').close(); reshow(); } catch (e) { saveFailed(e); }
    });
    const borrowed = formBtn('빌렸어요', async () => { const r = await pickRoom(); if (r && !await dropIfOwned(r)) openWantLoan(it, r); });
    const read = formBtn('읽고 기록 남기기', async () => {
      const w = wantDoneWork(it);
      if (w) { $('form').close(); openBook(w.id); return; }
      openBookForm(null, { pre:it });
    });
    const del = formBtn('빼기', async () => {
      if (!await ask(`«${it.t}»을 읽고 싶은 책에서 뺄까요?`, '빼기')) return;
      try {
        await write(`library/${it.id}`, null);
        setPriv('library', it.id, null);
        refreshAll();
        $('form').close();
        if ($('sheet').open && S.cur && S.cur.lib === it.id) $('sheet').close();
        toast('읽고 싶은 책에서 뺐어요');
      } catch (e) { saveFailed(e); }
    }, true);
    kids.push(formTools(bought, borrowed, read, del));
  }
  showForm(isNew ? '읽고 싶은 책 담기' : '읽고 싶은 책 고치기', kids, save);
  check();
}
// 여러 권 한꺼번에 담기(2026-11-25, 출처: 효니 쪽지 imwvj33gfq61c «사진찍어서 인식 하는 기능»): «여러 권 한꺼번에 꽂기»와 같은 «제목 / 저자» 줄 + 책 찾기 + 사진으로 읽기(표지·책 추천 글·서점 화면).
// 저장은 한 번에 library/{id} st:'want'. 이미 담은 책은 빼고, 이미 읽은 책·서재에 있는 책은 목록에 표시만(담으면 «읽은 책이 된 책»·«서재에 있음»으로 보인다). 주제는 같은 저자 책이 있을 때만(네트워크 안 씀)
function openWantMany() {
  const x = el('textarea', { rows:8, placeholder:'한 줄에 한 권씩 적어 주세요\n이방인 / 알베르 카뮈\n코스모스' });
  const ids = new Map(), found = new Map();
  const box = el('ul', { className:'many-list', hidden:true });
  const wanted = () => new Set(D.lib.filter(isWant).map((b) => norm(b.t)));
  function draw() {
    const have = wanted(), seen = new Set(), rows = [];
    for (const line of manyLines(x.value)) {
      const { title, author } = manySplit(line), k = norm(title);
      if (!title || seen.has(k)) continue;
      seen.add(k);
      const probe = { t:title }, done = wantDoneWork(probe), own = wantOwned(probe);
      const note = have.has(k) ? '이미 담아 둬서 빼요' : done ? '이미 읽은 책이에요' : own ? '내 서재에 있는 책이에요' : '';
      rows.push(el('li', { className:'many-row' }, el('div', { className:'many-name' }, el('strong', { textContent:title }), author ? el('span', { textContent:author }) : null), note ? el('small', { className:'auto-note', textContent:note }) : null));
    }
    box.replaceChildren(...rows);
    box.hidden = !rows.length;
  }
  let timer = 0;
  x.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(draw, 400); });
  const lookup = bookLookup((b) => {
    found.set(norm(b.t), b);
    const lines = manyLines(x.value), line = b.a ? `${b.t} / ${b.a}` : b.t;
    const at = lines.findIndex((l) => norm(manySplit(l).title) === norm(b.t));
    if (at < 0) lines.push(line); else if (!manySplit(lines[at]).author) lines[at] = line;
    x.value = lines.join('\n');
    draw();
  }, { photo:false });
  const photoMsg = el('p', { className:'warn', role:'status', hidden:true }), picksBox = el('div');
  const photo = seeOn() ? el('div', { className:'photo-box' }, photoPick('사진으로 읽기', async (file, lab) => {
    lab.classList.add('busy'); photoMsg.hidden = false; photoMsg.textContent = '사진에서 책을 읽는 중이에요(보통 15초, 처음엔 1분쯤)'; picksBox.replaceChildren();
    try {
      const books = await photoBooks(file);
      if (!books.length) { photoMsg.textContent = books.isbn ? `바코드(${books.isbn})는 읽었지만 그 번호의 책을 찾지 못했어요. 위 찾는 칸에 제목을 적어 주세요.` : '사진에서 책 제목을 찾지 못했어요. 제목이 잘 보이게 다시 찍거나 아래에 적어 주세요.'; return; }
      const have = wanted();
      photoMsg.textContent = `사진에서 ${books.length}권을 읽었어요. 담을 책을 골라 «더하기»를 눌러 주세요.`;
      picksBox.replaceChildren(photoChoices(books, (b) => { const p = { t:b.t }; return have.has(norm(b.t)) ? ['이미 담아 둔 책이에요', true] : wantDoneWork(p) ? ['이미 읽은 책이에요', false] : wantOwned(p) ? ['내 서재에 있는 책이에요', false] : ['', false]; }, (picked) => {
        const m = mergeLines(manyLines(x.value), picked, have);
        x.value = m.lines.join('\n'); draw();
        photoMsg.textContent = [m.added ? `${m.added}권을 목록에 더했어요` : '새로 더한 책은 없어요', '제목이 맞는지 보고 담아 주세요.'].join(' · ');
      }));
    } catch (e) { photoMsg.textContent = e.userMsg || seeError(''); }
    finally { lab.classList.remove('busy'); }
  }), el('small', { textContent:'책 표지(여러 권도), 서점·책 추천 글 캡처, 책 목록 화면을 읽어요. 읽은 책 중 고른 책만 아래 목록에 더해요. 사진을 제미나이(구글)로 보내 제목·저자만 읽고, 책장에는 사진을 남기지 않아요.' }), photoMsg, picksBox) : null;
  const why = el('textarea', { rows:2, maxLength:500, placeholder:'누가 추천했는지, 어디서 봤는지' });
  showForm('여러 권 한꺼번에 담기', [lookup, photo, field('책 목록', x, '«제목 / 저자»로 적어요. 위에서 찾아 누르면 한 줄씩 더해져요'), box, field('왜 읽고 싶은지', why, '모든 책에 같이 적혀요. 비워도 돼요')].filter(Boolean), async () => {
    clearTimeout(timer); draw();
    const lines = manyLines(x.value);
    if (!lines.length) throw fail('책을 한 권 이상 적어 주세요');
    const have = wanted(), shelf = themeShelf(''), add = {};
    let n = 0, skipped = 0;
    for (const line of lines) {
      const { title, author } = manySplit(line), k = norm(title);
      if (!title || have.has(k)) { skipped++; continue; }
      have.add(k);
      const f = found.get(k), a = author || (f ? f.a || '' : ''), got = a ? pickTheme({ a, th:[] }, shelf, '', false) : null;
      if (!ids.has(k)) ids.set(k, await newLibId(ids.size)); // 저장을 다시 눌러도 같은 줄은 같은 칸에
      const it = { t:title, a, p:f ? f.p || '' : '', th:got ? [got.th] : [], st:'want', added:today(), loans:[], w:'' };
      if (why.value.trim()) it.why = why.value.trim();
      add[ids.get(k)] = it; n++;
    }
    if (!n) throw fail('새로 담을 책이 없어요. 모두 이미 담아 둔 책이에요.');
    await write('library', add, 'update');
    Object.entries(add).forEach(([id, v]) => setPriv('library', id, JSON.parse(JSON.stringify(v))));
    refreshAll();
    toast([`${n}권 담았어요`, skipped ? `이미 담아 둔 책 ${skipped}권은 뺐어요` : ''].filter(Boolean).join(' · '));
  }, '담기');
}
// «빌렸어요»: 누구에게서·빌린 날·돌려줄 날을 받아 빌려 온 책(st:'in')으로 내 서재에 꽂는다
function openWantLoan(it, room = roomFor()) {
  const who = el('input', { type:'text', required:true });
  who.setAttribute('list', 'peopleNames');
  const d = el('input', { type:'date', value:today() }), due = el('input', { type:'date' });
  const save = async () => {
    if (!who.value.trim()) throw fail('누구에게서 빌렸는지 적어 주세요');
    await saveLib(setRoom({ ...it, st:'in', added:today(), loans:[...(it.loans || []), { dir:'in', who:who.value.trim(), d:d.value, due:due.value }] }, room), `빌려 온 책으로 ${ROOM_NAMES[room]}에 꽂았어요`);
    reshow();
  };
  showForm(`«${it.t}» 빌렸어요`, [field('누구에게서', who, '도서관이면 도서관 이름'), nameList('peopleNames', D.lib.flatMap((x) => x.loans.map((l) => l.who))), field('빌린 날', d), field('돌려주기로 한 날', due)], save);
}
async function saveLib(it, msg) {
  const data = JSON.parse(JSON.stringify(it));
  delete data.id;
  await write(`library/${it.id}`, data);
  setPriv('library', it.id, data);
  refreshAll();
  toast(msg);
}
const newLibId = (n = 0) => (DEMO ? Promise.resolve(`demo${Date.now()}${n}`) : fb.newId('library'));
function nameList(id, names) { return el('datalist', { id }, [...new Set(names.filter(Boolean))].map((v) => el('option', { value:v }))); }
function whereInput(value) {
  const i = el('input', { type:'text', value, placeholder:DEFAULT_WHERE });
  i.setAttribute('list', 'whereNames');
  return i;
}
const whereList = () => nameList('whereNames', D.lib.map((x) => x.where));
function openLibForm(it, { work } = {}) {
  const isNew = !it, seed = it || work || {};
  let newId = '';
  const pickr = bookPicker(true);
  const t = pickr.input;
  t.value = seed.t || '';
  const a = el('input', { type:'text', value:seed.a || '' });
  const p = el('input', { type:'text', value:seed.p || '' });
  const where = whereInput(it ? it.where || '' : S.lastWhere);
  const room = roomSelect(it ? roomOf(it) : roomFor());
  const th = themeChecks(seed.th || []);
  t.addEventListener('change', () => {
    const hit = pickr.pick();
    if (!hit) return;
    t.value = hit.t; a.value = hit.a || ''; p.value = hit.p || '';
    th.querySelectorAll('input').forEach((c) => { c.checked = hit.th.includes(c.value); });
  });
  let libPick = 0;
  const kids = [bookLookup(async (b) => {
    t.value = b.t; a.value = b.a || a.value; p.value = b.p || p.value;
    if (th.values().length) return; // 주제가 비어 있을 때만(«책 고치기»의 autoTheme과 같은 규칙, 2026-11-14 연결 점검)
    const mine = ++libPick, got = await autoTheme(b, '');
    if (mine === libPick && got && !th.values().length) { th.set([got.th]); th.flash(got.th); }
  }), field('제목', t, '읽은 책에 있으면 목록에서 골라 주세요. 서평과 이어져요'), pickr.dl, field('저자', a), field('출판사', p)];
  let st, who, d, due;
  if (isNew) {
    st = el('select', {}, el('option', { value:'own', textContent:'내 책' }), el('option', { value:'in', textContent:'빌려 온 책' }));
    who = el('input', { type:'text' }); who.setAttribute('list', 'peopleNames');
    d = el('input', { type:'date', value:today() }); due = el('input', { type:'date' });
    const loanBox = el('div', { className:'sub-fields', hidden:true }, field('누구에게서', who), nameList('peopleNames', D.lib.flatMap((x) => x.loans.map((l) => l.who))), field('빌린 날', d), field('돌려주기로 한 날', due));
    const whereField = field('어느 칸에 꽂을까요', where, '거실, 교실 뒤 책꽂이처럼 적으면 서재 안에서 칸이 나뉘어요. 비워도 돼요');
    st.onchange = () => { loanBox.hidden = st.value !== 'in'; whereField.hidden = st.value === 'in'; };
    kids.push(field('구분', st), loanBox, field('어느 서재', room, '학교 서재는 학생들이 읽는 책이에요. 같은 책이 집에도 있으면 따로 하나 더 꽂아요'), whereField, whereList());
  } else {
    kids.push(field('어느 서재', room));
    if (it.st === 'own') kids.push(field('어느 칸에 꽂을까요', where), whereList());
  }
  kids.push(field('주제', th, '책등 색이 이 주제로 정해져요'));
  // 이어진 읽은 책(2026-11-14 연결 점검): 전에는 연결을 풀 단추가 없고, 제목 오타만 고쳐도 연결이 지워졌다
  const linkedW = it && it.w ? D.works.get(movedTo(it.w)) : null;
  const unlink = linkedW ? el('input', { type:'checkbox' }) : null;
  if (linkedW) kids.push(el('div', { className:'only-box' }, el('small', { textContent:`이어진 읽은 책: «${titleOf(linkedW)}»${linkedW.a ? ` (${linkedW.a})` : ''}. 다른 책과 이으려면 제목 칸에서 읽은 책을 골라 주세요.` }), el('label', { className:'check' }, unlink, ' 연결 풀기')));
  const save = async () => {
    const hit = pickr.pick();
    const title = hit ? hit.t : t.value.trim();
    if (!title) throw fail('제목을 적어 주세요');
    if (isNew && D.lib.some((x) => isActive(x) && roomOf(x) === room.value && norm(x.t) === norm(title))) throw fail(`이미 ${ROOM_NAMES[room.value]}에 있는 책이에요`);
    const link = hit ? hit.id : unlink && unlink.checked ? '' : it ? it.w || '' : work && work.t === title ? work.id : '';
    if (isNew && !newId) newId = await newLibId(); // 저장을 다시 눌러도 같은 칸에 쓰여 책이 겹치지 않는다
    const base = isNew ? { id:newId, st:st.value, added:today(), loans:[] } : { ...it };
    Object.assign(base, { t:title, a:a.value.trim(), p:p.value.trim(), w:link, th:th.values() });
    if (base.st === 'own') { base.where = where.value.trim(); S.lastWhere = base.where; }
    setRoom(base, room.value); S.lastRoom = room.value;
    if (isNew && base.st === 'in') {
      if (!who.value.trim()) throw fail('누구에게서 빌렸는지 적어 주세요');
      base.loans = [{ dir:'in', who:who.value.trim(), d:d.value, due:due.value }];
    }
    S.lf = 'all';
    await saveLib(base, isNew ? '서재에 꽂았어요' : '고쳤어요');
    reshow();
  };
  if (it) {
    const del = el('button', { className:'copy danger', type:'button', textContent:'서재에서 빼기' });
    del.onclick = async () => {
      if (!await ask(`«${it.t}»을 내 서재에서 뺄까요? 빌린 기록도 함께 지워져요.`, '빼기')) return;
      try {
        await write(`library/${it.id}`, null);
        setPriv('library', it.id, null);
        const stay = S.cur && S.cur.id;
        refreshAll();
        $('form').close();
        if (stay) reshow(); else if ($('sheet').open) $('sheet').close();
        toast('서재에서 뺐어요');
      } catch (e) { saveFailed(e); }
    };
    kids.push(el('div', { className:'memo-foot' }, del));
  }
  showForm(isNew ? '내 서재에 꽂기' : '서재 정보 고치기', kids, save);
}
// 여러 권 한꺼번에 꽂기(2026-11-14 주제 저절로): 책 찾기로 고른 책은 줄을 더하고, 책마다 주제를 하나 골라 둔다.
// 읽은 책과 이어지면 그 주제, 아니면 같은 저자 책 → 도서관 분류(ISBN으로 국립중앙도서관) 순. 고른 주제는 아래 목록에서 바꾼다
// 2026-11-26: 직접 적거나 사진으로 읽은 줄도 제목·저자로 한 번 찾아 같은 책(js/kdc.js sameBook)의 분류를 쓴다. 전에는 책 찾기로 고른 줄만 분류를 봐서
// 사진으로 읽은 새 책은 모두 «주제는 못 골랐어요»였다(출처: 효니 쪽지 imwxit2ptqkxv «여러 권 찾기 오류 주제가 안 찾아짐»)
const manySplit = (line) => { const [rawT, ...rest] = line.split(/\s+\/\s+/); return { title:rawT.trim(), author:rest.join(' / ').trim() }; }; // AC/DC처럼 제목 속 빗금은 자르지 않는다
const manyLines = (v) => v.split('\n').map((s) => s.trim()).filter(Boolean);
function openManyForm() {
  const x = el('textarea', { rows:10, placeholder:'한 줄에 한 권씩 적어 주세요\n이방인 / 알베르 카뮈\n코스모스' });
  const where = whereInput(S.lastWhere);
  const room = roomSelect(roomFor());
  const roomHave = () => new Set(D.lib.filter((b) => isActive(b) && roomOf(b) === room.value).map((b) => norm(b.t))); // 이미 그 서재에 있는 책(같은 책을 다른 서재에 하나 더 꽂을 수 있다)
  const ids = new Map(); // 저장을 다시 눌러도 같은 줄은 같은 칸에 쓰인다
  const found = new Map(); // 책 찾기로 고른 책(제목 키 → 찾은 정보, 저장 안 함)
  const picks = new Map(); // 제목 키 → { th, why, auto, busy, keep }. 손으로 고르면 auto:false라 다시 고르지 않는다
  const box = el('ul', { className:'many-list', hidden:true });
  // 같은 저자 책: 읽은 책 + 읽은 책과 안 이어진 서재 책
  const shelf = () => [...themeShelf(''), ...D.lib.filter((b) => isActive(b) && !b.w && (b.th || []).length).map((b) => ({ id:b.id, a:b.a, th:b.th }))];
  // 이어질 읽은 책: sameFirst·readMatch(내 서재 위, 서재 관리 «읽은 책과 잇기»와 같이 씀)
  const lookup = bookLookup((b) => {
    found.set(norm(b.t), b);
    const lines = manyLines(x.value), line = b.a ? `${b.t} / ${b.a}` : b.t;
    const at = lines.findIndex((l) => norm(manySplit(l).title) === norm(b.t));
    if (at < 0) lines.push(line); else if (!manySplit(lines[at]).author) lines[at] = line; // 제목만 적어 둔 줄은 저자를 붙인다
    x.value = lines.join('\n');
    draw();
  }, { photo:false }); // 2026-11-26: 사진 단추는 아래 «사진으로 읽기» 하나(전에는 «표지·바코드»가 따로 있어 헷갈렸다, 출처: 효니 말 «둘 차이는 뭐야?»)
  const pickSig = (k, author) => `${norm(author)}|${found.has(k) ? 1 : 0}`; // 저자를 나중에 붙이거나 책 찾기로 고르면 다시 고른다
  const choose = async (k, author, title) => { // 주제가 정해지지 않은 줄 하나에 주제를 고른다
    const f = found.get(k);
    let info = f ? { ...f, a:author || f.a } : { a:author };
    const byTitle = !f && relayOn() && squeeze(title).length >= 2; // 직접 적은 줄·사진으로 읽은 줄: 제목으로 찾아 본다
    const pk = { th:'', why:'', auto:true, sig:pickSig(k, author), busy:byTitle || !!(f && (f.kdc || f.isbn) && (f.kdc || relayOn())) };
    picks.set(k, pk);
    const sync = pickTheme({ a:info.a, th:[] }, shelf(), info.kdc || '', info.kid);
    if (sync || !pk.busy) { Object.assign(pk, { th:sync ? sync.th : '', why:sync ? sync.why : '', busy:false, just:!!sync }); return; }
    const gone = () => picks.get(k) !== pk || !pk.auto; // 그사이 손으로 골랐거나 줄을 지웠거나 저자를 고쳤다
    if (byTitle) {
      await new Promise((ok) => setTimeout(ok, 800)); // 치는 중인 제목마다 찾지 않게 잠깐 기다린다
      if (gone()) return;
      const q = [title, firstAuthorOf(author)].filter(Boolean).join(' ');
      const look = async () => sameBook(await fromRelay(q), title, author) || (author ? sameBook(await fromRelay(title), title, author) : null); // 저자 표기가 달라 못 찾으면 제목만으로
      // 중계가 느려도 «꽂기»를 오래 막지 않게 20초에서 그만둔다(그 줄은 «못 골랐어요»)
      const hit = await Promise.race([look().catch(() => null), new Promise((ok) => setTimeout(() => ok(null), 20000))]);
      if (gone()) return;
      info = hit ? { ...hit, a:author || hit.a } : null;
    }
    const got = info ? await autoTheme(info, '') : null;
    if (gone()) return;
    Object.assign(pk, { th:got ? got.th : '', why:got ? got.why : '', busy:false, just:!!got });
    const row = shown.get(k); // 목록을 통째로 다시 그리면 다른 줄에 열어 둔 고르기 칸이 닫혀 그 줄만 고친다
    if (row) { row.sel.value = pk.th; row.note.textContent = noteText(pk); if (pk.just) { row.sel.classList.add('just'); pk.just = false; } }
  };
  const shown = new Map(); // 제목 키 → 지금 보이는 { sel, note }
  const noteText = (pk) => pk.busy ? '주제 찾는 중이에요' : !pk.auto ? (pk.th ? '직접 고른 주제' : '주제 없이 꽂아요') : pk.th ? `골라 둔 주제 · ${pk.why} 기준` : '주제는 못 골랐어요. 골라 주세요';
  let timer = 0;
  function draw() {
    const have = roomHave(), seen = new Set(), rows = [];
    for (const line of manyLines(x.value)) {
      const { title, author } = manySplit(line), k = norm(title);
      if (!title || seen.has(k)) continue;
      seen.add(k);
      if (have.has(k)) { rows.push(el('li', { className:'many-row' }, el('div', { className:'many-name' }, el('strong', { textContent:title })), el('small', { className:'auto-note', textContent:'이미 서재에 있어 빼요' }))); continue; }
      const hit = readMatch(title, author);
      if (!picks.has(k) && hit && hit.th.length) picks.set(k, { th:hit.th[0], why:'읽은 책의 주제', auto:true, keep:hit.th });
      const old = picks.get(k);
      if (!old || (old.auto && !old.keep && old.sig !== pickSig(k, author))) choose(k, author, title);
      const pk = picks.get(k);
      const sel = el('select', { ariaLabel:`«${title}» 주제` }, el('option', { value:'', textContent:'주제 없음' }), ...THEMES.map(([t]) => el('option', { value:t, textContent:t })));
      sel.value = pk.th;
      const note = el('small', { className:'auto-note', role:'status', textContent:noteText(pk) });
      sel.onchange = () => { const next = { th:sel.value, why:'', auto:false }; picks.set(k, next); note.textContent = noteText(next); };
      if (pk.just) { sel.classList.add('just'); pk.just = false; }
      shown.set(k, { sel, note });
      rows.push(el('li', { className:'many-row' }, el('div', { className:'many-name' }, el('strong', { textContent:title }), author ? el('span', { textContent:author }) : null, hit ? el('small', { className:'auto-note', textContent:`읽은 책 «${hit.t}»${hit.a ? `(${firstAuthorOf(hit.a)})` : ''}에 이어져요` }) : null), sel, note));
    }
    [...picks.keys()].forEach((k) => { if (!seen.has(k)) picks.delete(k); }); // 지운 줄은 잊는다(다시 적으면 다시 고른다)
    [...shown.keys()].forEach((k) => { if (!seen.has(k) || !picks.has(k)) shown.delete(k); });
    box.replaceChildren(...rows);
    box.hidden = !rows.length;
  }
  x.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(draw, 400); });
  const themeField = el('div', { className:'field' }, el('span', { textContent:'책마다 주제' }), box, el('small', { textContent:'비어 있는 책만 하나 골라 둬요. 읽은 책 → 같은 저자 책 → 도서관 분류(제목으로 찾아 봐요) 순이에요. 틀리면 바꿔 주세요.' }));
  // 빌려 온 책 여러 권(2026-11-24, 사진 읽기와 같이): 한 창의 책은 모두 같은 곳·같은 날 빌린 것으로 꽂는다(«내 서재에 꽂기»의 빌려 온 책과 같은 모양)
  const st = el('select', {}, el('option', { value:'own', textContent:'내 책' }), el('option', { value:'in', textContent:'빌려 온 책' }));
  const who = el('input', { type:'text' }); who.setAttribute('list', 'peopleNames');
  const d = el('input', { type:'date', value:today() }), due = el('input', { type:'date' });
  const loanBox = el('div', { className:'sub-fields', hidden:true }, field('누구에게서', who, '도서관이면 도서관 이름'), nameList('peopleNames', D.lib.flatMap((b) => b.loans.map((l) => l.who))), field('빌린 날', d), field('돌려주기로 한 날', due));
  const whereField = field('어느 칸에 꽂을까요', where, '비워도 돼요');
  st.onchange = () => { loanBox.hidden = st.value !== 'in'; whereField.hidden = st.value === 'in'; };
  room.onchange = () => draw(); // «이미 서재에 있어 빼요»가 고른 서재를 따른다
  // 사진으로 읽기(2026-11-24 대출 화면 → 저녁에 서점 구매 내역·책장 사진 → 2026-11-26 표지·바코드와 하나로, 출처: 효니 말 «사진으로 읽기는 기능을 안 하고 … 여러 권을 인식한 다음에 선택을 할 수 있게»).
  // 제목은 표지 방식(cover, 표지·책등·목록 화면 다 읽고 빠름)으로 읽어 고르기 목록을 보인다. 목록 방식(list)은 빌린 곳·반납일만 보려고 같이 보내고,
  // 늦게 와도(2026-11-26 잴 때 291초) 기다리지 않는다. 대출 화면이면 그때 «빌려 온 책»으로 채운다
  const photoMsg = el('p', { className:'warn', role:'status', hidden:true });
  const loanMsg = el('p', { className:'warn', role:'status', hidden:true });
  const picksBox = el('div');
  let photoRun = 0;
  const photo = seeOn() ? el('div', { className:'photo-box' }, photoPick('사진으로 읽기', async (file, lab) => {
    const mine = ++photoRun;
    lab.classList.add('busy'); photoMsg.hidden = false; photoMsg.textContent = '사진에서 책을 읽는 중이에요(보통 15초, 처음엔 1분쯤)'; picksBox.replaceChildren();
    try {
      const books = await photoBooks(file);
      if (mine !== photoRun) return;
      if (!books.length) { photoMsg.textContent = books.isbn ? `바코드(${books.isbn})는 읽었지만 그 번호의 책을 찾지 못했어요. 위 찾는 칸에 제목을 적어 주세요.` : '사진에서 책 제목을 찾지 못했어요. 제목이 잘 보이게 다시 찍거나 아래에 적어 주세요.'; return; }
      const have = roomHave();
      photoMsg.textContent = `사진에서 ${books.length}권을 읽었어요. 꽂을 책을 골라 «더하기»를 눌러 주세요.`;
      picksBox.replaceChildren(photoChoices(books, (b) => (have.has(norm(b.t)) ? ['이미 서재에 있어요', true] : ['', false]), (picked) => {
        const m = mergeLines(manyLines(x.value), picked, have);
        x.value = m.lines.join('\n'); draw();
        photoMsg.textContent = [m.added ? `${m.added}권을 목록에 더했어요` : '새로 더한 책은 없어요', m.filled ? `${m.filled}권은 저자를 붙였어요` : '', '제목이 맞는지 보고 꽂아 주세요.'].filter(Boolean).join(' · ');
      }));
      // 빌린 곳·반납일은 제목을 읽은 뒤에 따로 묻는다. 같이 보내면 무료 열쇠의 분당 한도를 둘이 나눠 써 제목 읽기까지 «바빠요»가 났다(2026-11-26)
      seePhoto('list', file).catch(() => null).then((l) => {
        if (mine !== photoRun || !l || !l.books) return;
        const g = loanGuess(l.books);
        if (!(g.who || g.due) || st.value === 'in') return; // 이미 «빌려 온 책»으로 바꿔 두었으면 손대지 않는다
        st.value = 'in'; if (!who.value.trim()) who.value = g.who; if (!due.value) due.value = g.due; st.onchange();
        loanMsg.hidden = false;
        loanMsg.textContent = ['대출 화면이라 «빌려 온 책»으로 채웠어요', g.mixed ? '반납일이 책마다 달라 가장 많은 날을 넣었어요' : '', '빌린 날은 오늘로 넣었어요.'].filter(Boolean).join(' · ');
      });
    } catch (e) { if (mine === photoRun) photoMsg.textContent = e.userMsg || seeError(''); }
    finally { if (mine === photoRun) lab.classList.remove('busy'); }
  }), el('small', { textContent:'책 표지(여러 권도)·바코드, 책장 책등, 도서관 대출 화면, 서점 구매 내역 캡처를 읽어요. 읽은 책 중 고른 책만 아래 목록에 더해요. 사진을 제미나이(구글)로 보내 제목·저자·반납일만 읽고, 책장에는 사진을 남기지 않아요.' }), photoMsg, picksBox) : null;
  showForm('여러 권 한꺼번에 꽂기', [lookup, photo, field('책 목록', x, '«제목 / 저자»로 적어요. 위에서 찾아 누르면 한 줄씩 더해져요. 읽은 책에 같은 제목이 있으면 저절로 이어져요'), themeField, field('구분', st), loanMsg, loanBox, field('어느 서재', room), whereField, whereList()].filter(Boolean), async () => {
    clearTimeout(timer); draw();
    const lines = manyLines(x.value);
    if (!lines.length) throw fail('책을 한 권 이상 적어 주세요');
    const borrowed = st.value === 'in';
    if (borrowed && !who.value.trim()) throw fail('누구에게서 빌렸는지 적어 주세요');
    if ([...picks.values()].some((p) => p.busy)) throw fail('주제를 찾는 중이에요. 잠깐 뒤에 다시 눌러 주세요');
    const have = roomHave();
    const add = {};
    let linked = 0, skipped = 0, n = 0;
    for (const line of lines) {
      const { title, author } = manySplit(line);
      if (!title || have.has(norm(title))) { skipped++; continue; }
      have.add(norm(title));
      const hit = readMatch(title, author), f = found.get(norm(title)), pk = picks.get(norm(title));
      if (hit) linked++;
      if (!ids.has(norm(title))) ids.set(norm(title), await newLibId(ids.size));
      n++;
      const th = pk && pk.auto && pk.keep ? pk.keep : pk && pk.th ? [pk.th] : []; // 읽은 책 주제를 그대로 두면 둘째 주제까지 그대로
      add[ids.get(norm(title))] = { t:hit ? hit.t : title, a:author || (hit ? hit.a || '' : f ? f.a || '' : ''), p:hit ? hit.p || '' : f ? f.p || '' : '', w:hit ? hit.id : '', th, st:borrowed ? 'in' : 'own', where:borrowed ? '' : where.value.trim(), added:today(),
        loans:borrowed ? [{ dir:'in', who:who.value.trim(), d:d.value, due:due.value }] : [] };
      setRoom(add[ids.get(norm(title))], room.value);
    }
    if (!n) throw fail(`새로 꽂을 책이 없어요. 모두 이미 ${ROOM_NAMES[room.value]}에 있어요.`);
    await write('library', add, 'update');
    Object.entries(add).forEach(([id, v]) => setPriv('library', id, JSON.parse(JSON.stringify(v))));
    if (!borrowed) S.lastWhere = where.value.trim();
    S.lastRoom = room.value;
    S.lf = 'all';
    refreshAll();
    toast([`${n}권 ${borrowed ? '빌려 온 책으로 ' : ''}꽂았어요`, linked ? `읽은 책과 이은 책 ${linked}권` : '', skipped ? `이미 있는 책 ${skipped}권은 뺐어요` : ''].filter(Boolean).join(' · '));
  }, '꽂기');
}
function openLoanForm(it, i) {
  const editing = i >= 0, l = editing ? it.loans[i] : { dir:'out' };
  const who = el('input', { type:'text', required:true, value:l.who || '' });
  who.setAttribute('list', 'peopleNames');
  const d = el('input', { type:'date', value:editing ? l.d || '' : today() });
  const due = el('input', { type:'date', value:l.due || '' });
  const back = el('input', { type:'date', value:l.back || '' });
  const kids = [field(l.dir === 'out' ? '누구에게' : '누구에게서', who), nameList('peopleNames', D.lib.flatMap((x) => x.loans.map((y) => y.who))), field(l.dir === 'out' ? '빌려준 날' : '빌린 날', d), field(l.dir === 'out' ? '돌려받기로 한 날' : '돌려주기로 한 날', due, '정하지 않았으면 비워 두세요')];
  if (editing) kids.push(field('돌아온 날', back, '아직 안 돌아왔으면 비워 두세요'));
  const save = async () => {
    if (!who.value.trim()) throw fail('이름을 적어 주세요');
    const next = { ...l, who:who.value.trim(), d:d.value, due:due.value };
    if (editing && back.value) next.back = back.value; else delete next.back;
    const loans = [...it.loans];
    if (editing) loans[i] = next; else loans.push(next);
    await saveLib({ ...it, loans }, editing ? '고쳤어요' : '빌려준 기록을 남겼어요');
    reshow();
  };
  if (editing && l.dir === 'out') {
    const del = el('button', { className:'copy danger', type:'button', textContent:'이 기록 지우기' });
    del.onclick = async () => {
      if (!await ask('이 기록을 지울까요?')) return;
      try { await saveLib({ ...it, loans:it.loans.filter((_, n) => n !== i) }, '기록을 지웠어요'); $('form').close(); reshow(); } catch (e) { saveFailed(e); }
    };
    kids.push(el('div', { className:'memo-foot' }, del));
  }
  showForm(editing ? '빌린 기록 고치기' : `«${it.t}» 빌려주기`, kids, save);
}

/* ---------- 저장 ---------- */
async function write(path, value, how) {
  if (DEMO) { console.info('[demo] 저장 안 함', path); return; }
  if (!LOCAL && navigator.onLine === false) throw fail('인터넷이 끊겨 있어요. 연결되면 다시 눌러 주세요.');
  // Firebase 저장은 끊기면 응답 없이 기다리므로 시간을 정해 알린다. 늦게라도 연결되면 저장될 수 있다
  await Promise.race([(how === 'update' ? fb.updatePath : fb.writePath)(path, value), new Promise((_, no) => setTimeout(() => no(fail('응답이 늦어요. 인터넷을 확인해 주세요. 새로 고침해서 저장됐는지 본 뒤 다시 해 주세요.')), 15000))]);
}
const setPriv = (group, key, val) => { D.priv[group] = D.priv[group] || {}; if (val === null) delete D.priv[group][key]; else D.priv[group][key] = val; };
const refreshAll = () => { rebuild(); renderShelf(); renderLibrary(); renderWant(); renderPosts(); renderRecap(); renderToday(); setLede(); syncMemoBin(); syncLinePub(); syncDraftBtn(); syncLibTools(); if (S.owner) { const n = dupCountShown(); $('fixDups').textContent = n ? `겹치는 책 고치기 ${n}` : '겹치는 책 고치기'; $('foldTools').textContent = n ? `관리 ${n}` : '관리'; } };
// 공개 데이터의 책을 처음 고칠 때는 공개 필드를 함께 저장한다
function storedWork(w) {
  const { hay, nameHay, pub, qs, ms, ls, md, id, ...rest } = w; // ls(공개 한 줄 평, 2026-11-15)도 공개본에서 온 칸. qs·ms는 공개본에서 온 표지 문장·공개 글이라 비공개 칸에 되돌려 쓰지 않는다. md(달 묶음)·id는 rebuild가 늘 다시 만든다(2026-11-14)
  if (rest.st === 'reading') delete rest.st; // 공개본의 «읽는 중» 표시(tools/publish.js가 만듦). 비공개 칸에 굳히지 않는다. 다 읽음 표시 st:'done'은 그대로
  return JSON.parse(JSON.stringify(rest));
}
async function saveWork(w, msg) {
  const data = storedWork(w);
  await write(`works/${w.id}`, data);
  setPriv('works', w.id, data);
  refreshAll();
  toast(msg);
}
async function saveLinks(p, ids, msg, stayOn) {
  const k = ids.length ? 'review' : 'etc';
  const val = { w:ids, k };
  await write(`igLinks/${p.c}`, val);
  setPriv('igLinks', p.c, val);
  refreshAll();
  if ($('sheet').open && stayOn) openBook(stayOn, $('sheet').returnEl);
  toast(msg);
}

/* ---------- 확인 창 ---------- */
// 브라우저 기본 confirm은 앱 안 브라우저 등에서 창 없이 바로 취소로 끝나 지우기가 안 된다(2026-11-05 재현). 그래서 화면 안에 직접 그린다
function ask(message, yes = '지우기', danger = true) {
  return new Promise((done) => {
    const d = el('dialog', { className:'ask-dlg' });
    d.setAttribute('role', 'alertdialog');
    const no = el('button', { className:'btn ghost', type:'button', textContent:'취소' });
    no.onclick = () => d.close();
    const ok = el('button', { className:'btn' + (danger ? ' danger' : ''), type:'button', textContent:yes });
    ok.onclick = () => d.close('yes');
    d.append(el('p', { className:'ask-text', textContent:message }), el('div', { className:'actions' }, no, ok));
    d.addEventListener('close', () => { const r = d.returnValue === 'yes'; d.remove(); done(r); });
    document.body.append(d);
    d.showModal();
    no.focus(); // 되돌릴 수 없는 일이라 처음에는 취소에 둔다(공개도 밖으로 나가는 일이라 같다)
  });
}
// 여럿 중 하나 고르기(2026-11-27, 돌려준 책 기록): ask와 같은 앱 안 창. options=[[값, 글자], …], 닫거나 Esc면 ''
function choose(message, options) {
  return new Promise((done) => {
    const d = el('dialog', { className:'ask-dlg' });
    d.setAttribute('role', 'alertdialog');
    const btns = options.map(([v, label], i) => { const b = el('button', { className:'btn' + (i ? ' ghost' : ''), type:'button', textContent:label }); b.onclick = () => d.close(v); return b; });
    d.append(el('p', { className:'ask-text', textContent:message }), el('div', { className:'actions choose-actions' }, btns));
    d.addEventListener('close', () => { const r = d.returnValue || ''; d.remove(); done(r); });
    document.body.append(d);
    d.showModal();
    btns[0].focus();
  });
}

/* ---------- 밑줄 ---------- */
// 문장·쪽·내 생각을 한 묶음으로 두는 비공개 칸 marks. 아이폰 메모(notes)와 섞지 않고, tools/publish.js는 옮기지 않는다
const markId = () => 'm' + Date.now().toString(36) + Array.from(crypto.getRandomValues(new Uint8Array(3)), (b) => b.toString(16).padStart(2, '0')).join('');
const pageText = (s) => tidy(s).replace(/^pp?\.?\s*(?=\d)/i, '').replace(/\s*(?:쪽|페이지)$/, '').replace(/(\d)\s*[-~—―–]\s*(\d)/g, '$1–$2'); // 129-130도 129~130도 129–130으로 맞춘다
const pageLabel = (p) => (/^\d/.test(p || '') ? `p.${p}` : p || '');
const pageNum = (p) => { const m = /\d+/.exec(p || ''); return m ? +m[0] : Infinity; };
const marksInOrder = (w) => [...w.marks].sort((a, b) => pageNum(a.p) - pageNum(b.p) || (a.d || '').localeCompare(b.d || '') || (a.id || '').localeCompare(b.id || ''));
function markRow(w, m) {
  return el('div', { className:`memo mark${S.justMark === m.id ? ' just' : ''}` },
    el('div', { className:'when' }, [pageLabel(m.p), m.d].filter(Boolean).join(' · ') || '쪽 없음', visTag(m.pub !== false)),
    el('blockquote', { className:'mark-q', textContent:m.q }),
    m.why ? el('p', { className:'mark-why', textContent:m.why }) : null,
    itemTools(w, { edit:() => openMarkForm(w, m.id) }));
}
function openMarkForm(w, id) {
  const m = id ? w.marks.find((x) => x.id === id) || {} : {};
  const q = el('textarea', { rows:5, value:m.q || '' });
  const p = el('input', { type:'text', value:m.p || '', autocomplete:'off' });
  const why = el('textarea', { rows:3, value:m.why || '' });
  const d = el('input', { type:'date', value:m.d || today() });
  const open = el('input', { type:'checkbox', checked:m.pub !== false });
  const openBox = LOCAL ? null : el('label', { className:'check' }, open, ' 문장·쪽을 방문자에게 공개 (12~160자 문장만 책 표지에, 내 생각·날짜는 나만)');
  const del = id ? formBtn('지우기', async () => {
    if (!await ask('이 밑줄을 지울까요? 되돌릴 수 없어요.')) return;
    $('form').close();
    const cur = D.works.get(w.id) || w;
    await keepScroll(() => memoSave({ ...cur, marks:cur.marks.filter((x) => x.id !== id) }, '밑줄을 지웠어요'));
  }, true) : null;
  showForm(id ? '밑줄 고치기' : '밑줄 더하기', [field('문장', q, '책에서 옮긴 문장을 붙여 넣어요'), field('쪽', p, '129–130처럼 적어요. 없으면 비워 둬요'), field('내 생각', why, '왜 남겼는지 적어요. 비워 둬도 돼요'), field('날짜', d), openBox, formTools(id ? moveBtn(w, 'marks', (cur) => cur.marks.findIndex((x) => x.id === id)) : null, del)].filter(Boolean), async () => {
    const text = q.value.replace(/\r\n?/g, '\n').trim();
    if (!text) throw fail('문장을 붙여 넣어 주세요.');
    const next = { ...m, id:m.id || markId(), d:d.value, p:pageText(p.value), q:text, why:why.value.replace(/\r\n?/g, '\n').trim() };
    if (!LOCAL) { if (open.checked) delete next.pub; else next.pub = false; } // 켜짐이 기본이라 꺼 둔 밑줄만 표시를 남긴다
    const cur = D.works.get(w.id) || w; // 창을 연 뒤에 바뀌었을 수 있어 최신 칸에 넣는다
    const marks = id ? cur.marks.map((x) => (x.id === id ? next : x)) : [...cur.marks, next];
    await saveWork({ ...cur, marks }, '밑줄을 저장했어요');
    S.justMark = next.id;
    openBook(w.id, $('sheet').returnEl);
    S.justMark = '';
    const row = document.querySelector('#sheet-body .mark.just');
    if (row) row.scrollIntoView({ block:'center' });
  });
}

/* ---------- 오늘의 문장 ---------- */
// 주인과 범용판에서만 나온다(S.owner). 날짜로 정해 하루 동안 같은 문장이고, 밑줄이 있으면 절반은 밑줄에서 고른다
const memoSentences = (b) => (b || '').split(/\n+|(?<=[.!?…。])\s+/).map(tidy).filter((s) => s.length >= 12 && s.length <= 160 && !/https?:|#\S/.test(s));
function todayPool() {
  const marks = [], memos = [];
  list().forEach((w) => {
    w.marks.forEach((m) => marks.push({ w, text:m.q, where:pageLabel(m.p) }));
    if (['book', 'film', 'show'].includes(w.k)) w.notes.forEach((n) => { if (n.s === 'want') return; const parts = memoSentences(n.b); if (parts.length) memos.push({ w, parts, where:'옛 메모' }); });
  });
  return { marks, memos };
}
function todayPick() {
  if (!S.owner) return null;
  const { marks, memos } = todayPool();
  if (!marks.length && !memos.length) return null;
  const seed = Math.abs(hash(`${today()}:${S.todayN || 0}`));
  const pool = marks.length && (!memos.length || seed % 2 === 0) ? marks : memos;
  const it = pool[(seed >>> 1) % pool.length];
  const text = it.parts ? it.parts[(seed >>> 3) % it.parts.length] : it.text;
  return { w:it.w, where:it.where, text:text.length > 240 ? text.slice(0, 239) + '…' : text };
}
function renderToday() {
  const box = $('today');
  if (!box) return;
  const it = todayPick();
  if (!it) { box.hidden = true; box.replaceChildren(); return; }
  if (box.hidden) { box.hidden = false; box.classList.add('enter'); }
  const go = el('button', { className:'copy', type:'button', textContent:'이 책 펴기' });
  go.onclick = () => openBook(it.w.id, go);
  const other = el('button', { className:'copy', type:'button', textContent:'다른 문장' });
  other.onclick = () => {
    const next = () => { const was = it.text; let n = 0; do { S.todayN = (S.todayN || 0) + 1; } while (++n < 6 && todayPick().text === was); renderToday(); box.classList.remove('swap'); };
    if (calm()) { next(); return; }
    box.classList.add('swap'); // 글자가 먼저 사라진 뒤 새 글자를 보여 준다
    setTimeout(next, 150);
  };
  box.replaceChildren(
    el('h2', { className:'today-label', textContent:'오늘의 문장' }),
    el('blockquote', { className:'today-q', textContent:it.text }),
    el('div', { className:'today-foot' }, el('span', { className:'today-from', textContent:[titleOf(it.w), it.where].filter(Boolean).join(' · ') }), el('span', { className:'today-tools' }, go, other)));
}

/* ---------- 메모 보관·지우기 ---------- */
// 보관한 메모는 같은 칸의 archived로 옮긴다. notes에서 빠지므로 책등·찾기·돌아보기·공개 반영에 쓰이지 않는다
const memoOwner = (id) => { const w = D.priv.works[id]; return D.works.get(id) || { ...w, id, t:w.t || '', th:w.th || [], recs:w.recs || [], notes:w.notes || [], archived:w.archived || [], marks:w.marks || [] }; };
const emptyAfter = (w, notes, archived) => !w.pub && !notes.length && !archived.length && !w.marks.length && !w.recs.length && !reviewsOf(w).length;
function afterMemo() {
  if (!$('sheet').open) return;
  if (S.cur && S.cur.id && !D.works.has(S.cur.id)) closeBook(); else reshow();
}
let memoBusy = false; // 저장 중에 또 누르면 옛 내용으로 덮어써 앞 동작이 취소되므로 막는다
async function memoSave(next, msg) {
  if (memoBusy) return;
  memoBusy = true;
  try { await saveWork(next, msg); }
  catch (e) { console.error(e); toast(e.userMsg || '저장하지 못했어요. 인터넷 연결을 확인해 주세요'); throw e; }
  finally { memoBusy = false; }
  afterMemo();
}
// 메모 고치기 창 아래의 «보관 ··· 지우기». 창을 연 뒤 바뀌었을 수 있어 최신 칸에서 같은 메모를 찾는다
function memoTools(w, n0) {
  const fresh = () => { const cur = D.works.get(w.id) || w; const i = cur.notes.findIndex((x) => x === n0 || (n0.id != null && x.id === n0.id)); return [cur, i]; };
  const gone = () => { toast('그 사이 메모가 바뀌었어요. 창을 닫고 다시 열어 주세요'); };
  const keep = formBtn('보관', async () => {
    const [cur, i] = fresh();
    if (i < 0) return gone();
    $('form').close();
    const notes = cur.notes.filter((_, x) => x !== i), out = !cur.pub && !notes.length && !cur.marks.length && !cur.recs.length && !reviewsOf(cur).length;
    await memoSave({ ...cur, notes, archived:[...cur.archived, { ...cur.notes[i], arcAt:today() }] }, out ? '보관하고 책장에서 뺐어요. «보관한 메모»에서 되돌릴 수 있어요' : '보관했어요').catch(() => {});
  });
  keep.title = '지우지 않고 «보관한 메모»로 옮겨 둬요. 언제든 되돌릴 수 있어요';
  const del = formBtn('지우기', async () => {
    let [cur, i] = fresh();
    if (i < 0) return gone();
    const empty = emptyAfter(cur, cur.notes.filter((_, x) => x !== i), cur.archived);
    if (!await ask(empty ? '이 메모를 완전히 지울까요? 되돌릴 수 없어요. 이 칸에 남는 글이 없어서 책장에서도 빠져요.' : '이 메모를 완전히 지울까요? 되돌릴 수 없어요.')) return;
    [cur, i] = fresh();
    if (i < 0) return gone();
    $('form').close();
    const notes = cur.notes.filter((_, x) => x !== i);
    await memoSave({ ...cur, notes, ...(emptyAfter(cur, notes, cur.archived) ? { del:true } : {}) }, '메모를 지웠어요').catch(() => {});
  }, true);
  const move = moveBtn(w, 'notes', (cur) => cur.notes.findIndex((x) => x === n0 || (n0.id != null && x.id === n0.id)));
  return formTools(keep, move, del);
}
// 메모 고치기: 본문(b)과 날짜(d)만 고친다. 첫 줄(l)과 글자 수(len)는 본문에서 다시 만들어 책등 높이·찾기·돌아보기·낱말·겹침 판정이 새 글을 따른다. 보관한 메모는 «되돌리기» 뒤에 고친다
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
function openMemoForm(w, i) {
  const n0 = w.notes[i] || {};
  const b = el('textarea', { rows:10, value:n0.b || n0.l || '' });
  const d = el('input', { type:'date', value:ISO_DAY.test(n0.d || '') ? n0.d : '' });
  const pub = pubBox(n0);
  showForm('메모 고치기', [field('본문', b, '없애려면 아래 «지우기»를 눌러요'), field('날짜', d, n0.d && !ISO_DAY.test(n0.d) ? `지금은 «${n0.d}»로 적혀 있어요. 비워 두면 그대로 둬요` : ''), pub, memoTools(w, n0)].filter(Boolean), async () => {
    const text = b.value.replace(/\r\n?/g, '\n').trim();
    if (!text) throw fail('본문을 적어 주세요. 메모를 없애려면 «지우기»를 눌러요.');
    if (memoBusy) throw fail('저장하는 중이에요. 잠시 뒤 다시 눌러 주세요.');
    const cur = D.works.get(w.id); // 창을 연 뒤에 바뀌었을 수 있어 최신 칸에서 같은 메모를 찾는다
    const at = cur ? cur.notes.findIndex((x) => x === n0 || (n0.id != null && x.id === n0.id)) : -1;
    if (at < 0) throw fail('그 사이 메모가 바뀌었어요. 창을 닫고 다시 열어 주세요.');
    await pubCheck(pub, n0.pub === true, text, 'notes', cur);
    const same = text === (n0.b || n0.l || '').replace(/\r\n?/g, '\n').trim(); // 본문을 안 고쳤으면 b·l·len은 그대로 둔다(날짜만 고칠 때 본문이 새로 생기지 않게)
    const next = setPub({ ...cur.notes[at], ...(same ? {} : { b:text, l:text.split('\n')[0].trim().slice(0, 60), len:text.length }), d:d.value || cur.notes[at].d || '' }, pub);
    S.justMemo = `${w.id}:${at}`;
    try { await memoSave({ ...cur, notes:cur.notes.map((x, k) => (k === at ? next : x)) }, '메모를 고쳤어요'); }
    finally { setTimeout(() => { S.justMemo = ''; }, 0); }
  });
}
function archivedMemos(onlyId) {
  return Object.entries(D.priv.works || {}).filter(([id, w]) => !w.del && (w.archived || []).length && (!onlyId || id === onlyId))
    .flatMap(([id, w]) => w.archived.map((n, i) => ({ id, i, n })))
    .sort((a, b) => (b.n.arcAt || '').localeCompare(a.n.arcAt || ''));
}
function openMemoBin(onlyId) {
  const rows = archivedMemos(onlyId).map(({ id, i, n }) => {
    const w = memoOwner(id);
    const text = n.b || n.l || '본문 없음', long = text.length > 420;
    const body = el('p', { className:'post-text' + (long ? ' clamp' : ''), textContent:text });
    const back = el('button', { className:'copy', type:'button', textContent:'되돌리기' });
    const { arcAt, ...restored } = n;
    back.onclick = () => memoSave({ ...w, notes:[...w.notes, restored], archived:w.archived.filter((_, x) => x !== i) }, '메모를 되돌렸어요').then(() => openMemoBin(onlyId)).catch(() => {});
    const del = el('button', { className:'copy danger', type:'button', textContent:'완전히 지우기' });
    del.onclick = async () => {
      const archived = w.archived.filter((_, x) => x !== i), empty = emptyAfter(w, w.notes, archived);
      if (!await ask(empty ? '이 메모를 완전히 지울까요? 되돌릴 수 없어요. 이 칸의 마지막 글이라 칸도 함께 사라져요.' : '이 메모를 완전히 지울까요? 되돌릴 수 없어요.')) return;
      memoSave({ ...w, archived, ...(empty ? { del:true } : {}) }, '메모를 지웠어요').then(() => openMemoBin(onlyId)).catch(() => {});
    };
    const tools = [back, del];
    if (long) {
      const more = el('button', { className:'copy', type:'button', textContent:'더 보기' });
      more.onclick = () => { more.textContent = body.classList.toggle('clamp') ? '더 보기' : '접기'; };
      tools.unshift(more);
    }
    return el('div', { className:'dup-row' }, el('p', { className:'dup-book' }, el('strong', { textContent:titleOf(w) }), el('span', { textContent:[n.d || '날짜 없음', n.arcAt ? `${n.arcAt} 보관` : ''].filter(Boolean).join(' · ') })), body, el('div', { className:'dup-tools' }, tools));
  });
  showForm(onlyId ? '이 책의 보관한 메모' : '보관한 메모', rows.length ? rows : [el('p', { className:'warn', textContent:'보관한 메모가 없어요.' })]);
}
// 관리 도구 공통(2026-11-14 연결 점검): 저장 단추 옆에 «고른 ○○ n»을 붙인다(책등 다시 찾기·빈 칸 채우기·겹치는 메모). 돌려준 함수를 부르면 숫자를 다시 센다
function footCount(label, count) {
  const c = el('small', { className:'pick-count', role:'status' });
  const set = () => { c.textContent = `${label} ${count()}`; };
  set();
  const foot = $('form-body').querySelector('.form-foot');
  if (foot) foot.prepend(el('div', { className:'pick-sum' }, c));
  return set;
}
/* ---------- 인스타 글과 겹치는 메모 ---------- */
// 메모와 인스타 글이 다섯 글자 묶음을 얼마나 함께 갖는지 짧은 쪽 기준으로 잰다. 실제 메모 389개에서 비율 0.3~0.8 사이 건수가 거의 안 변했다(2026-11-05)
// 짧은 인용 메모는 긴 서평에 다 들어 있어도 같은 글이 아니므로, 미리 고르는 «거의 같음»은 긴 쪽 기준으로도 절반 넘게 겹칠 때만 준다
const OVERLAP_MIN = .5, OVERLAP_SURE = .8, OVERLAP_SURE_LONG = .5, GRAMS_MIN = 20;
const gramsOf = (s) => { const t = squeeze((s || '').replace(/#\S+/g, '')), g = new Set(); for (let i = 0; i + 5 <= t.length; i++) g.add(t.slice(i, i + 5)); return g; }; // 해시태그는 글마다 비슷해 뺀다
function memoOverlaps() {
  const posts = D.posts.filter((p) => !p.blog).map((p) => ({ p, g:gramsOf(p.x) })).filter((x) => x.g.size >= GRAMS_MIN);
  const index = new Map();
  posts.forEach((x, i) => x.g.forEach((g) => { if (!index.has(g)) index.set(g, []); index.get(g).push(i); }));
  const rows = [];
  list().forEach((w) => w.notes.forEach((n, i) => {
    const g = gramsOf(n.b || n.l);
    if (g.size < GRAMS_MIN) return;
    const hits = new Map();
    g.forEach((x) => (index.get(x) || []).forEach((k) => hits.set(k, (hits.get(k) || 0) + 1)));
    let best = null, score = 0, long = 0;
    hits.forEach((c, k) => {
      const r = c / Math.min(g.size, posts[k].g.size);
      if (r > score || (r === score && best && posts[k].p.w.includes(w.id))) { score = r; best = posts[k].p; long = c / Math.max(g.size, posts[k].g.size); }
    });
    if (score >= OVERLAP_MIN) rows.push({ w, i, n, p:best, score, sure:score >= OVERLAP_SURE && long >= OVERLAP_SURE_LONG });
  }));
  return rows.sort((a, b) => b.sure - a.sure || b.score - a.score);
}
async function archiveOverlaps(picked) {
  if (memoBusy) throw fail('저장하는 중이에요. 잠시 뒤 다시 눌러 주세요.');
  memoBusy = true;
  try {
    const stamp = today(), byWork = new Map();
    picked.forEach((r) => { if (!byWork.has(r.w.id)) byWork.set(r.w.id, { w:r.w, at:new Set() }); byWork.get(r.w.id).at.add(r.i); });
    const out = {};
    byWork.forEach(({ w, at }, id) => {
      out[id] = storedWork({ ...w, notes:w.notes.filter((_, x) => !at.has(x)), archived:[...w.archived, ...w.notes.filter((_, x) => at.has(x)).map((n) => ({ ...n, arcAt:stamp }))] });
    });
    await write('works', out, 'update');
    Object.entries(out).forEach(([id, v]) => setPriv('works', id, v));
    refreshAll();
    toast(`메모 ${picked.length}개를 보관했어요`);
  } finally { memoBusy = false; }
}
function openMemoOverlap() {
  showForm('인스타 글과 겹치는 메모', [el('p', { className:'warn', role:'status', textContent:'찾는 중이에요.' })]);
  setTimeout(showMemoOverlap, 30); // 글이 많으면 재는 동안 화면이 멈추므로 안내를 먼저 그린다
}
function showMemoOverlap() {
  if (!$('form').open) return;
  if (!((D.pub || {}).posts || []).length) { showForm('인스타 글과 겹치는 메모', [el('p', { className:'warn', textContent:'아직 인스타 글을 불러오는 중이에요. 잠시 뒤 다시 눌러 주세요.' })]); return; }
  const rows = memoOverlaps();
  if (!rows.length) { showForm('인스타 글과 겹치는 메모', [el('p', { className:'warn', textContent:'겹치는 메모가 없어요.' })]); return; }
  const sure = rows.filter((r) => r.sure).length;
  const boxes = rows.map((r) => el('input', { type:'checkbox', checked:r.sure }));
  const kids = rows.map((r, x) => {
    const books = r.p.w.map((id) => { const w = D.works.get(id); return w ? titleOf(w) : ''; }).filter(Boolean).join(', ') || '책 연결 없음';
    const leaves = !r.w.pub && !r.w.recs.length && !reviewsOf(r.w).length;
    return el('div', { className:'dup-row' },
      el('label', { className:'check overlap-pick' }, boxes[x], el('strong', { textContent:titleOf(r.w) })),
      el('div', { className:'when', textContent:[r.n.d || '날짜 없음', r.sure ? '거의 같음' : '일부 겹침'].join(' · ') }),
      el('p', { className:'post-text clamp', textContent:r.n.b || r.n.l }),
      el('div', { className:'memo-foot' }, validCode(r.p.c) ? el('a', { className:'copy link', href:igUrl(r.p.c), target:'_blank', rel:'noopener', textContent:`인스타 글 ${r.p.d}` }) : el('span', { className:'memo-name', textContent:`인스타 글 ${r.p.d}` }), el('span', { className:'memo-name', textContent:books })),
      leaves ? el('small', { className:'overlap-note', textContent:'이 칸의 메모를 다 보관하면 책장에서도 빠져요.' }) : null);
  });
  showForm('인스타 글과 겹치는 메모', [el('p', { className:'warn', textContent:`겹치는 메모 ${rows.length}개 중 거의 같은 ${sure}개를 골라 뒀어요. 보관해도 «보관한 메모»에서 되돌릴 수 있어요.` }), ...kids], async () => {
    const picked = rows.filter((_, x) => boxes[x].checked);
    if (!picked.length) throw fail('보관할 메모를 골라 주세요');
    await archiveOverlaps(picked);
  }, '고른 메모 보관');
  const upd = footCount('고른 메모', () => boxes.filter((b) => b.checked).length);
  boxes.forEach((b) => b.addEventListener('change', upd));
}
function syncMemoBin() {
  const b = $('memoBin');
  if (!b) return;
  const n = S.owner ? archivedMemos().length : 0;
  b.hidden = !n; b.textContent = `보관한 메모 ${n}`;
}

/* ---------- 입력 양식 ---------- */
function field(label, input, hint) { return el('label', { className:'field' }, el('span', { textContent:label }), input, hint ? el('small', { textContent:hint }) : null); }
// onSave가 없으면 저장 단추 없이 보여 준다. onSave가 'stay'를 돌려주면 창을 닫지 않는다(다음 화면을 같은 창에 그렸을 때)
function showForm(title, kids, onSave, saveLabel = '저장') {
  const close = el('button', { className:'close', type:'button', textContent:'×', ariaLabel:'닫기' });
  close.onclick = () => $('form').close();
  const err = el('p', { className:'form-err', role:'alert', hidden:true });
  const save = onSave ? el('button', { className:'btn', type:'submit', textContent:saveLabel }) : null;
  const form = $('form-body');
  form.replaceChildren(el('div', { className:'sheet-head' }, el('h2', { id:'form-title', textContent:title }), close), ...kids, err, ...(save ? [el('div', { className:'actions form-foot' }, save)] : []));
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (!save) return;
    save.disabled = true; save.textContent = '저장하는 중'; err.hidden = true;
    try { if (await onSave() !== 'stay') { $('form').close(); rehostToast(); } }
    catch (ex) { console.error(ex); err.textContent = ex.userMsg || '저장하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요. 쓴 내용은 그대로 있어요.'; err.hidden = false; }
    save.disabled = false; save.textContent = saveLabel;
  };
  if (!$('form').open) { $('form').showModal(); pushDlg('form'); }
  $('form').scrollTop = 0;
}
/* ---------- 인터넷에서 책 찾아 채우기 ---------- */
// 교보문고·알라딘은 다른 사이트에서 바로 읽을 수 없어(직접 확인 2026-11-05) 예스24·국립중앙도서관을 앱스크립트 중계로 먼저 찾고, 키 없는 공개 목록을 그다음에 쓴다. 안 나오면 서점 검색으로 넘겨 준다
const BOOK_RELAY = 'https://script.google.com/macros/s/AKfycbyijv6_u2vViI8hsdMvmzFWwLoZXaeEoayBU0WlYdFiCNGHZrpTxpYOZ0qrBwqyFzA7/exec'; // 앱스크립트 웹 앱 주소(tools/kakao-book-relay.gs). 주소는 공개돼도 되고 키는 스크립트 속성에만 있다
const relayOn = () => !!BOOK_RELAY;
// 예스24 Open API를 먼저 쓴다(효니 책장 2026-11-14 «응, 바꿔», 범용판도 같은 날 «응, 바꿔»).
// 예스24가 실패하면(키 없음·한도·서버 오류) 국립중앙도서관으로 한 번 더 찾는다. 효니 책장의 카카오 예비는 2026-11-30 뺐다(효니 «카카오 빼자»)
// 2026-11-15 바뀜(효니 쪽지 «yes24로 못 찾았을 때 대안»): 실패뿐 아니라 0건(세트 거른 뒤 포함)일 때도 다음 출처로. 순서는 js/fill-tool.js relayChain
// (예스24 → 국립중앙도서관). 한 책에 중계를 최대 두 번 부른다
const RELAY_SRC = 'y24';
const RELAY_NAME = SRC_NAME.y24;
const BACKUP_NAME = SRC_NAME.nl;
const tidy = (s) => String(s || '').replace(/\s+/g, ' ').trim();
// 책 칸 형식에 맞춘다: 제본 표시는 빼고, 저자는 «저자, 역자 옮김», 넷 이상이면 «첫 사람 외». 괄호 안은 판 이름·총서명일 수 있어 부제로 바꾸지 않는다
const bookTitle = (s) => tidy(s).replace(/\s*\((?:반?양장본?(?:\s*hard\s*cover)?|hard\s*cover|paperback)\)$/i, '');
const peopleText = (xs) => { const n = (xs || []).map(tidy).filter(Boolean); return n.length > 3 ? `${n[0]} 외` : n.join(', '); };
function bookAuthors(authors, translators) {
  const a = peopleText(authors), tr = peopleText(translators);
  return tr ? (a ? `${a}, ` : '') + `${tr} 옮김` : a;
}
async function getJson(url, ms = 5000) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), ms);
  try { const r = await fetch(url, { signal:c.signal }); if (!r.ok) throw new Error(String(r.status)); return await r.json(); } finally { clearTimeout(t); }
}
const uniqueBooks = (rows) => { const seen = new Set(); return rows.filter((b) => { const k = dupNorm(b.t + b.a + b.p); if (seen.has(k)) return false; seen.add(k); return true; }); };
const isbnOf = (s) => { const xs = String(s || '').split(/\s+/).filter(Boolean); return xs.find((x) => x.length === 13) || xs[0] || ''; }; // 카카오는 «10자리 13자리»로 준다
// 예스24는 세트 상품도 함께 준다(«채식주의자 + 소년이 온다 세트»). 한 권을 찾는 곳이라 뺀다
const isSet = (t) => /세트|\bset\b|박스\s*세트/i.test(t);
async function relayBooks(q, src) {
  const r = await getJson(`${BOOK_RELAY}?q=${encodeURIComponent(q)}${src ? `&src=${src}` : ''}`, 12000); // 앱스크립트는 오래 쉬면 깨어나는 데 몇 초 걸린다
  if (!r.ok) throw new Error(r.error || 'relay');
  return (r.books || []).filter((b) => !(src === 'y24' && isSet(b.title || '')));
}
// 사진 읽기(2026-11-24, js/photo.js): 사진을 긴 변 1600px JPEG로 줄여 중계 doPost로 보내면 제미나이가 대출 목록(list)·바코드 ISBN(isbn)을 읽는다.
// 효니 책장만(범용판은 남의 사진을 효니 열쇠로 제미나이에 보내지 않는다). 사진은 저장하지 않는다
const seeOn = () => relayOn() && !LOCAL;
function shrinkPhoto(file) {
  return new Promise((ok, no) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const { w, h } = fitSize(img.naturalWidth, img.naturalHeight);
      const c = el('canvas', { width:w, height:h });
      c.getContext('2d').drawImage(img, 0, 0, w, h); // 요즘 브라우저는 사진의 회전 정보를 그릴 때 따른다
      URL.revokeObjectURL(url);
      ok(c.toDataURL('image/jpeg', .85).split(',')[1]);
    };
    img.onerror = () => { URL.revokeObjectURL(url); no(fail('이 사진은 열 수 없어요. 다른 사진으로 해 주세요.')); };
    img.src = url;
  });
}
// 2026-11-26: 중계가 «바빠요»(upstream: 무료 열쇠의 모델이 모두 한도·붐빔)나 «답 못 받음»(fetch)을 주면 6초 뒤 한 번만 다시 묻는다.
// 같은 날 같은 사진이 몇 분 사이에 실패·성공을 오갔다(한도가 순간순간 차는 것, 열쇠는 제미나이 검토 도구와 같이 씀)
async function seePhoto(mode, file) {
  const img = await shrinkPhoto(file);
  try { return await seeOnce(mode, img); } catch (e) { if (e.code !== 'upstream' && e.code !== 'fetch') throw e; }
  await new Promise((ok) => setTimeout(ok, 6000));
  return seeOnce(mode, img);
}
async function seeOnce(mode, img) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), 110000); // 보통 15초, 오래 쉰 뒤 첫 번째나 제미나이가 붐비면 60~75초(2026-11-24 배포된 중계로 잼)
  let r;
  try {
    // text/plain(기본)으로 보내야 미리 묻기(preflight) 없이 앱스크립트가 받는다
    const res = await fetch(BOOK_RELAY, { method:'POST', body:JSON.stringify({ mode, img }), signal:c.signal });
    r = await res.json();
  } catch (e) { throw fail(seeError(e.name === 'AbortError' ? 'timeout' : '')); } finally { clearTimeout(t); }
  if (!r.ok) { const e = fail(seeError(r.error)); e.code = r.error; throw e; }
  return r;
}
// 표지·추천 글 사진(mode cover, 2026-11-25). 중계가 아직 옛 판(cover 모름 → bad_mode)이면 old 모드로 한 번 더 읽는다
async function seeCover(file, old) {
  try { return await seePhoto('cover', file); } catch (e) { if (e.code !== 'bad_mode') throw e; }
  const r = await seePhoto(old, file);
  return { isbn:r.isbn || '', books:r.books || [], old:true };
}
// 여러 권 창의 사진 읽기(2026-11-26): 표지 방식으로 읽고, 바코드만 읽힌 사진은 그 번호로 찾은 첫 책을 한 권으로(검토자 지적 2026-11-25). 돌려주는 배열의 isbn = 읽은 바코드
async function photoBooks(file) {
  const r = await seeCover(file, 'list');
  let books = (r.books || []).filter((b) => b && b.t);
  if (!books.length && r.isbn) {
    const hit = (await searchBooks(r.isbn)).rows.find((b) => sameIsbn(b, r.isbn) || b.isbn == null);
    if (hit) books = [{ t:hit.t, a:hit.a || '' }];
  }
  books.isbn = r.isbn || '';
  return books;
}
// 사진에서 읽은 책 고르기(2026-11-26, 출처: 효니 말 «여러권이 인식은 되고(목록 나열) 그 중에서 한 권씩 찾아서 입력을 해야함»): 체크 목록 → «고른 n권 더하기» 한 번.
// skip(b) → [표시 글, 고를 수 없음]. 이미 있는 책은 끈 채로 보이고, 더한 뒤에는 목록을 닫는다
function photoChoices(books, skip, onAdd) {
  const rows = books.map((b) => { const [why, off] = skip(b); return { b, why, c:el('input', { type:'checkbox', checked:!off, disabled:off }) }; });
  const add = el('button', { className:'btn', type:'button' });
  const all = el('button', { className:'copy', type:'button', textContent:'모두 고르기' });
  const none = el('button', { className:'copy', type:'button', textContent:'모두 풀기' });
  const upd = () => { const n = rows.filter((r) => r.c.checked).length; add.textContent = n ? `고른 ${n}권 더하기` : '고른 책이 없어요'; add.disabled = !n; };
  rows.forEach((r) => { r.c.onchange = upd; });
  all.onclick = () => { rows.forEach((r) => { if (!r.c.disabled) r.c.checked = true; }); upd(); };
  none.onclick = () => { rows.forEach((r) => { r.c.checked = false; }); upd(); };
  const wrap = el('div', { className:'photo-picks' },
    el('ul', { className:'pick-list' }, rows.map((r) => el('li', {}, el('label', { className:'pick-row' + (r.c.disabled ? ' off' : '') }, r.c,
      el('span', { className:'many-name' }, el('strong', { textContent:r.b.t }), r.b.a ? el('span', { textContent:r.b.a }) : null, r.why ? el('small', { className:'auto-note', textContent:r.why }) : null))))),
    el('div', { className:'pick-tools' }, add, all, none));
  add.onclick = () => { const picked = rows.filter((r) => r.c.checked).map((r) => r.b); wrap.remove(); onAdd(picked); };
  upd();
  return wrap;
}
// 사진 고르기 단추(폰은 찍기·사진 보관함 중 고름). label 안에 숨긴 file 칸이라 단추처럼 누른다
function photoPick(text, onFile) {
  const input = el('input', { type:'file', accept:'image/*', className:'sr-file' });
  const lab = el('label', { className:'btn ghost photo-pick' }, el('span', { textContent:text }), input);
  input.onchange = () => { const f = input.files && input.files[0]; input.value = ''; if (f) onFile(f, lab); };
  return lab;
}
// only: 한 출처만(책등 다시 찾기의 예스24 판 찾기)
async function fromRelay(q, only) {
  const tries = [];
  for (const src of typeof only === 'string' && only in SRC_NAME ? [only] : relayChain(LOCAL)) { // only가 문자열 출처가 아니면(배열 map의 번호 등) 출처 순서대로
    try { tries.push({ src, rows:await relayBooks(q, src) }); } catch (e) { console.warn(`${SRC_NAME[src]} 실패`, e.message); tries.push({ src, err:e }); }
    if (!needNext(tries[tries.length - 1])) break;
  }
  const got = pickSource(tries), books = got.rows, from = SRC_NAME[got.src];
  // isbn·kdc는 주제 저절로 고르기에만 쓰고 저장하지 않는다. y24(상품 번호)는 책등 다시 찾기 후보에만 쓴다. from은 실제로 찾은 곳(빈 칸 채우기 표시용, 저장 안 함)
  return uniqueBooks(books.map((b) => ({ t:bookTitle(b.title), a:bookAuthors(b.authors, b.translators), p:tidy(b.publisher), y:b.year || '', isbn:isbnOf(b.isbn), kdc:b.kdc || '', kid:!!b.kid, y24:b.y24 || '', from })));
}
async function searchBooks(raw) {
  const isbn = isbnQuery(raw), q = isbn || raw; // ISBN(바코드 사진·직접 적기)이면 그 번호인 책만 맞는 책으로 친다(2026-11-24)
  const enc = encodeURIComponent(isbn ? `isbn:${isbn}` : q);
  // 구글 도서·오픈 라이브러리는 isbn 칸이 없지만 «isbn:번호»로 정확히 찾은 결과라 맞는 책으로 친다(검토자 지적 2026-11-24)
  const fits = isbn ? (b) => b.isbn == null || sameIsbn(b, isbn) : (b) => hasAll(squeeze(`${b.t} ${b.a}`), q); // 출판사는 넣지 않는다(«사피엔»이 출판사 이름만 맞는 책을 맞다고 보지 않게)
  const sources = [
    relayOn() && (async () => {
      const rows = await fromRelay(q);
      if (rows.some(fits)) return rows;
      // 국립중앙도서관(전에는 카카오도)은 낱말 단위로 찾아 잘린 제목(«레슨 인 케미»)이나 띄엄띄엄 적은 말(«코끼리 장례식»)을 놓친다. 낱말을 줄여 다시 찾고 찾는 말이 다 들어 있는 책만 남긴다
      const words = q.split(/\s+/);
      const tries = words.length < 2 ? [] : [...new Set([words.slice(0, -1).join(' '), ...words.filter((x) => x.length >= 2)])].filter((x) => x !== q).slice(0, 3);
      // (x) => fromRelay(x): map의 둘째 인자(번호)가 출처(only)로 들어가 엉뚱한 출처를 부르던 것을 막는다(2026-11-15 검토자 재현). 한 번 찾기에 중계는 많아야 2 + 3×2번
      const more = (await Promise.allSettled(tries.map((x) => fromRelay(x)))).flatMap((r) => (r.status === 'fulfilled' ? r.value : [])).filter(fits);
      return more.length ? uniqueBooks(more).slice(0, 8) : rows;
    }),
    async () => ((await getJson(`https://www.googleapis.com/books/v1/volumes?maxResults=6&printType=books&q=${enc}`)).items || []).map(({ volumeInfo:v }) => ({ t:v.title || '', a:(v.authors || []).join(', '), p:v.publisher || '', y:(v.publishedDate || '').slice(0, 4) })),
    async () => ((await getJson(`https://openlibrary.org/search.json?limit=6&fields=title,author_name,publisher,first_publish_year&q=${enc}`)).docs || []).map((d) => ({ t:d.title || '', a:(d.author_name || []).join(', '), p:(d.publisher || [])[0] || '', y:d.first_publish_year ? String(d.first_publish_year) : '' })),
  ].filter(Boolean);
  let failed = false, loose = [];
  for (const source of sources) {
    try {
      const rows = (await source()).filter((b) => b.t), fit = rows.filter(fits);
      if (fit.length) return { rows:[...fit, ...rows.filter((b) => !fits(b))], failed:false };
      if (!loose.length) loose = rows;
    } catch (e) { failed = true; console.warn('책 찾기 실패', e.message); }
  }
  return { rows:loose, failed:failed && !loose.length, loose:!!loose.length };
}
const STORES = [['교보문고', 'https://search.kyobobook.co.kr/search?keyword='], ['알라딘', 'https://www.aladin.co.kr/search/wsearchresult.aspx?SearchTarget=Book&SearchWord=']];
function bookLookup(apply, { photo = true, label = '사진' } = {}) { // photo:false = 창에 «사진으로 읽기»가 따로 있어 «사진» 단추를 두 번 보이지 않게(여러 권 한꺼번에 담기)
  const q = el('input', { type:'search', maxLength:100, placeholder:'제목이나 저자로 찾기', ariaLabel:'인터넷에서 책 찾기' });
  const go = el('button', { className:'btn ghost', type:'button', textContent:'찾기' });
  const found = el('ul', { className:'found' });
  const msg = el('p', { className:'warn', role:'status', hidden:true });
  const links = STORES.map(([name, url]) => {
    const a = el('a', { className:'copy', href:url, target:'_blank', rel:'noopener noreferrer', textContent:name });
    q.addEventListener('input', () => { a.href = url + encodeURIComponent(q.value.trim()); });
    return a;
  });
  let run = 0;
  const search = async () => {
    const word = q.value.trim();
    if (!word) { q.focus(); return; }
    const mine = ++run;
    go.disabled = true; msg.hidden = false; msg.textContent = '찾는 중이에요'; found.replaceChildren();
    const { rows, failed, loose } = await searchBooks(word);
    if (mine !== run) return;
    go.disabled = false;
    msg.textContent = loose ? '찾는 말이 다 들어 있는 책은 없어요. 제목의 낱말을 끝까지 적어 보거나 서점에서 찾아 주세요. 아래는 비슷한 결과예요.' : rows.length ? '맞는 책을 누르면 아래 칸이 채워져요.' : failed ? '지금은 책 목록에서 정보를 받아 오지 못했어요(찾는 곳이 바쁘거나 인터넷이 끊겼을 수 있어요). 아래 칸에 제목과 저자를 직접 적거나, 서점에서 찾아 옮겨 주세요.' : '여기서는 찾지 못했어요. 서점에서 찾아 아래 칸에 적어 주세요.';
    found.replaceChildren(...rows.map((b) => {
      const pick = el('button', { type:'button' }, el('strong', { textContent:b.t }), el('span', { textContent:[b.a, b.p, b.y].filter(Boolean).join(' · ') }));
      pick.onclick = () => { apply(b); found.replaceChildren(); msg.textContent = `«${b.t}» 정보를 채웠어요. 틀린 곳이 있으면 고쳐 주세요.`; };
      return el('li', {}, pick);
    }));
  };
  go.onclick = search;
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); search(); } }); // 양식이 저장되지 않게
  // 사진(2026-11-24 바코드 → 2026-11-25 표지·추천 글까지, 출처: 효니 쪽지 imwvj33gfq61c «바코드로만 인식 되는 거야 사진찍어서 인식 하는 기능은 안 들어간 거 같애»):
  // 바코드가 보이면 ISBN으로, 아니면 표지·책등·추천 글에서 읽은 제목으로 찾는다. 여러 권이면 고를 단추를 보인다
  const barcode = seeOn() && photo ? photoPick(label, async (file, lab) => {
    const mine = ++run;
    lab.classList.add('busy'); go.disabled = true; msg.hidden = false; msg.textContent = '사진에서 책을 읽는 중이에요(보통 15초, 처음엔 1분쯤)'; found.replaceChildren();
    const find = async (word) => { q.value = word; q.dispatchEvent(new Event('input')); go.disabled = false; await search(); }; // 서점 링크도 그 말로
    try {
      const r = await seeCover(file, 'isbn');
      if (mine !== run) return;
      if (r.isbn) { await find(r.isbn); return; }
      const books = r.books;
      if (!books.length) { msg.textContent = r.old ? '바코드 숫자를 읽지 못했어요. 바코드 아래 숫자가 잘 보이게 다시 찍거나, 찾는 칸에 적어 주세요.' : '사진에서 책 제목이나 바코드를 찾지 못했어요. 표지 제목이 잘 보이게 다시 찍거나 찾는 칸에 적어 주세요.'; return; }
      if (books.length === 1) { await find(books[0].t); return; }
      msg.textContent = `사진에서 ${books.length}권을 읽었어요. 찾을 책을 눌러 주세요.`;
      found.replaceChildren(...books.slice(0, 12).map((b) => {
        const pick = el('button', { type:'button' }, el('strong', { textContent:b.t }), el('span', { textContent:b.a ? `${b.a} · 이 제목으로 찾기` : '이 제목으로 찾기' }));
        pick.onclick = () => find(b.t);
        return el('li', {}, pick);
      }));
    } catch (e) { if (mine === run) msg.textContent = e.userMsg || seeError(''); }
    finally { lab.classList.remove('busy'); if (mine === run) go.disabled = false; }
  }) : null;
  // 찾는 말이 실제로 가는 곳만 적는다
  const note = el('small', { textContent:(relayOn() ? `찾는 말만 구글 앱스크립트를 거쳐 ${RELAY_NAME}으로 보내요(예스24에 없거나 안 되면 ${BACKUP_NAME}). 거기서 못 찾으면 구글 도서와 오픈 라이브러리로도 보내요. 내 기록은 보내지 않아요.` : '찾는 말만 구글 도서와 오픈 라이브러리로 보내요. 내 기록은 보내지 않아요.') + (barcode ? ' «사진»은 표지·바코드·책 추천 글 사진을 제미나이(구글)로 보내 제목·저자·바코드 숫자만 읽어요. 책장에는 사진을 남기지 않아요.' : '') });
  return el('div', { className:'lookup' }, el('div', { className:'lookup-row' }, q, go, barcode), msg, found,
    el('div', { className:'store-links' }, el('span', { textContent:'서점에서 찾기' }), links), note);
}

/* ---------- 겹치는 책 고치기 ---------- */
// 2026-11-14 바로잡음(효니 «책 기록이 잘못합쳐지는 경우 수정 필요»): 합치기 창이 «합치면 이렇게 돼요» 미리보기가 되고, 남길 제목을 고르고, 같은 기록은 하나만 남긴다.
// 시리즈의 한 권(«토지»·«토지 4»)은 따로 묶는다. 합치기·되돌리기 계산은 js/merge.js(시험 tools/test-merge.js), 여기는 쓰기·화면만
const dupNorm = (s) => (s || '').replace(/[\s:·,.\-()«»"'!?~]/g, '').toLowerCase();
const pairKey = (a, b) => [a, b].sort().join('~');
function dupPairs() {
  const skip = (D.priv.meta || {}).notDup || {};
  const named = list().filter((w) => w.t && w.id).map((w) => [w, dupNorm(w.t)]).filter(([, n]) => n);
  const fa = (w) => dupNorm(firstAuthor(w));
  const out = [];
  named.forEach(([a, x], i) => {
    for (let j = i + 1; j < named.length; j++) {
      const [b, y] = named[j];
      // 왓챠 작품은 코드가 다르면 다른 작품이고(리메이크 등), 같은 제목의 책·공연과도 다른 작품이다
      if (a.wc && b.wc) continue;
      // 같은 시리즈의 다른 권(«토지 1»↔«토지 1부 4권», 2026-11-15 검토자 재현)은 겹치는 책 후보로 내지 않는다
      { const sa = seriesKey(a.t), sb = seriesKey(b.t); if (sa && sb && squeeze(sa.head) === squeeze(sb.head) && sa.vol !== sb.vol) continue; }
      if ((a.wc || b.wc) && a.k !== b.k) continue;
      if (!(x === y || (Math.min(x.length, y.length) >= 3 && (x.startsWith(y) || y.startsWith(x)))) || skip[pairKey(a.id, b.id)]) continue;
      const adiff = !!(fa(a) && fa(b) && fa(a) !== fa(b)); // 첫 저자가 둘 다 있고 다르면 «제목이 같아요»에서 «비슷해요»로 내린다
      const series = x !== y && seriesPair(a.t, b.t);
      out.push({ a, b, same:x === y && !adiff, series, adiff });
    }
  });
  return out.sort((p, q) => q.same - p.same);
}
const dupCountShown = () => dupPairs().filter((p) => !p.series).length; // 관리 단추의 숫자에는 시리즈 묶음을 세지 않는다
const kindName = (w) => (KINDS.find((k) => k[0] === w.k) || [,''])[1];
const bookCounts = (w) => `기록 ${w.recs.length} · 메모 ${w.notes.length}${w.marks.length ? ` · 밑줄 ${w.marks.length}` : ''} · 서평 ${reviewsOf(w).length}`;
const bookMeta = (w) => [kindName(w), w.a || '저자 없음', w.y, bookCounts(w)].filter(Boolean).join(' · ');
const bookWeight = (w) => w.recs.length + w.notes.length + w.marks.length + reviewsOf(w).length + (w.k === 'book' ? .5 : 0) + (w.a ? .25 : 0) - (w.guess || !w.t ? 100 : 0); // 추정 제목이나 제목 없는 칸보다 확인된 제목을 먼저 권한다
const UNDO_MSG = '이 합치기를 되돌릴까요? 합친 뒤 고친 저자·출판사·주제·연도는 합치기 전 값으로 돌아가요. 옮긴 기록·메모·밑줄은 고친 내용 그대로 원래 칸으로 돌아가고, 하나로 합친 같은 기록은 합치기 전 두 기록으로 돌아가요(합친 뒤 그 기록을 고쳤으면 고친 내용은 남지 않아요).';
const mergedInto = (id) => Object.entries(D.priv.works || {}).filter(([, x]) => x.del && x.into === id).sort((x, y) => (y[1].at || 0) - (x[1].at || 0)); // 가장 나중 것이 앞
function openDupTool() {
  const pairs = dupPairs();
  const row = ({ a, b, series, adiff }) => {
    const go = el('button', { className:series ? 'copy' : 'btn', type:'button', textContent:series ? '그래도 합치기' : '합치기' });
    go.onclick = () => openMergeForm(a, b, true);
    const no = el('button', { className:series ? 'btn' : 'copy', type:'button', textContent:'다른 책이에요' });
    no.onclick = async () => {
      try { await write(`meta/notDup/${pairKey(a.id, b.id)}`, true); const m = D.priv.meta = D.priv.meta || {}; m.notDup = { ...(m.notDup || {}), [pairKey(a.id, b.id)]:true }; refreshAll(); openDupTool(); } catch (e) { saveFailed(e); }
    };
    const line = (w) => el('p', { className:'dup-book' }, el('strong', { textContent:w.t }), el('span', { textContent:bookMeta(w) }));
    return el('div', { className:'dup-row' }, line(a), line(b), adiff ? el('small', { className:'dup-note', textContent:'저자가 달라요' }) : null, el('div', { className:'dup-tools' }, ...(series ? [no, go] : [go, no])));
  };
  const sec = (title, rows, note) => (rows.length ? el('section', { className:'dup-sec' }, el('h3', { className:'sec', textContent:`${title} ${rows.length}` }), note ? el('small', { className:'dup-note', textContent:note }) : null, rows.map(row)) : null);
  const kids = [sec('제목이 같아요', pairs.filter((p) => p.same)), sec('제목이 비슷해요', pairs.filter((p) => !p.same && !p.series)),
    sec('시리즈의 한 권으로 보여요', pairs.filter((p) => p.series), '한 권과 시리즈 전체(또는 다른 권)로 보여요. 같은 책이 아니면 «다른 책이에요»를 눌러 주세요.')].filter(Boolean);
  if (!kids.length) kids.push(el('p', { className:'warn', textContent:'겹쳐 보이는 책이 없어요.' }));
  const done = Object.entries(D.priv.works || {}).filter(([, w]) => w.del && w.into).sort((x, y) => (y[1].at || 0) - (x[1].at || 0)); // 먼저 되돌릴 수 있는 최근 합치기가 위로
  if (done.length) kids.push(el('section', { className:'dup-sec' }, el('h3', { className:'sec', textContent:`합친 책 ${done.length}` }), done.map(([id, w]) => {
    const back = el('button', { className:'copy', type:'button', textContent:'되돌리기' });
    back.onclick = async () => { if (await ask(UNDO_MSG, '되돌리기')) undoMerge(id).then(openDupTool).catch(saveFailed); };
    const keep = D.priv.works[w.into]; // 남긴 책을 나중에 책장에서 뺐어도 되돌릴 수 있게 저장된 값을 본다
    const c = keep ? movedCounts(keep, id) : null;
    const moved = c ? [c.recs && `기록 ${c.recs}`, c.notes && `메모 ${c.notes}`, c.marks && `밑줄 ${c.marks}`].filter(Boolean).join(' · ') : '';
    return el('div', { className:'dup-row' }, el('p', { className:'dup-book' }, el('strong', { textContent:w.t || '제목 없음' }), el('span', { textContent:keep ? [`«${keep.t || '제목 없음'}»에 합침`, w.at ? new Date(w.at + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ') : '', moved ? `옮긴 글: ${moved}` : '옮긴 글 없음'].filter(Boolean).join(' · ') : '합친 책을 찾지 못함' })), el('div', { className:'dup-tools' }, back));
  })));
  // 되돌릴 길(2026-11-14 연결 점검): «다른 책이에요»로 숨긴 짝과 «책장에서 빼기»로 뺀 책은 전에는 다시 볼 화면이 없었다. 접어 둔다
  const notDup = Object.keys((D.priv.meta || {}).notDup || {});
  const nameOf = (id) => { const w = D.works.get(movedTo(id)) || D.priv.works[id]; return w ? w.t || '제목 없음' : '지운 칸'; };
  if (notDup.length) kids.push(el('details', { className:'spine-fold' }, el('summary', { textContent:`다른 책으로 표시한 짝 ${notDup.length}` }), el('small', { textContent:'잘못 눌렀으면 «다시 보기»를 눌러요. 그 짝이 위 목록에 다시 나와요.' }), notDup.map((key) => {
    const again = el('button', { className:'copy', type:'button', textContent:'다시 보기' });
    again.onclick = async () => { try { await write(`meta/notDup/${key}`, null); const m = D.priv.meta || {}; if (m.notDup) delete m.notDup[key]; refreshAll(); openDupTool(); } catch (e) { saveFailed(e); } };
    const [x, y] = key.split('~');
    return el('div', { className:'dup-row' }, el('p', { className:'dup-book' }, el('strong', { textContent:`${nameOf(x)} / ${nameOf(y)}` })), el('div', { className:'dup-tools' }, again));
  })));
  const out = Object.entries(D.priv.works || {}).filter(([, w]) => w.del && !w.into && (w.t || (w.recs || []).length || (w.notes || []).length || (w.marks || []).length || (w.archived || []).length));
  if (out.length) kids.push(el('details', { className:'spine-fold' }, el('summary', { textContent:`책장에서 뺀 책 ${out.length}` }), el('small', { textContent:'«책 고치기 → 책장에서 빼기»로 뺐거나 마지막 글을 지운 칸이에요. «되살리기»를 누르면 책장에 다시 꽂혀요.' }), out.map(([id, w]) => {
    const back = el('button', { className:'copy', type:'button', textContent:'되살리기' });
    back.onclick = async () => { try { const { del, ...rest } = D.priv.works[id]; await write(`works/${id}`, rest); setPriv('works', id, rest); refreshAll(); openDupTool(); toast(`«${w.t || '제목 없음'}»을 다시 꽂았어요`); } catch (e) { saveFailed(e); } };
    return el('div', { className:'dup-row' }, el('p', { className:'dup-book' }, el('strong', { textContent:w.t || '제목 없음' }), el('span', { textContent:[w.a, `기록 ${(w.recs || []).length} · 메모 ${(w.notes || []).length + (w.archived || []).length} · 밑줄 ${(w.marks || []).length}`].filter(Boolean).join(' · ') })), el('div', { className:'dup-tools' }, back));
  })));
  showForm('겹치는 책 고치기', kids);
}
function openMergePick(w) {
  const pick = bookPicker(true, w.id);
  showForm(`«${titleOf(w)}»과 같은 책 고르기`, [field('같은 책', pick.input, '읽은 책에 있는 제목을 골라 주세요'), pick.dl], async () => {
    const hit = pick.pick();
    if (!hit) throw fail('아래 목록에서 책을 눌러 주세요');
    openMergeForm(w, hit, false);
    return 'stay';
  }, '다음');
}
// 어느 칸(id)을 남길지는 앱이 정한다(효니는 id를 모른다): 공개본에 있는 칸 → 서평·서재 연결이 있는 칸 → 글이 많은 칸
const keepScore = (w) => (w.pub ? 4 : 0) + (reviewsOf(w).length || D.lib.some((x) => x.w && movedTo(x.w) === w.id) ? 2 : 0);
const mergeLock = (keep, drop) => isOnlyMe(drop) && !drop.only && !isOnlyMe(keep); // 기본값으로 잠긴 칸을 공개될 수 있는 책에 합치면 책 정보는 안 옮긴다
function mergeSpine(keep, drop, tPick) { // 남는 칸에 책등이 없고(색 책등으로 고른 것도 아님) 빠지는 칸에 있으면 그 판을 이어 준다
  const rk = realOf(keep), rd = realOf(drop);
  // 빠지는 칸의 다른 제목을 남기면(2026-11-15, 써 보며 찾음: 제목은 바뀌는데 책등·표지는 옛 책 판이 남았다) 그 책 판을, 없으면 색 책등(책 고치기의 «다른 책으로 바꾸기»와 같은 규칙)
  if (tPick === 'drop' && tidy(drop.t) && tidy(drop.t) !== tidy(keep.t)) return rd ? [rd.no, rd.r] : rk ? 0 : null;
  return !rk && keep.y24 !== 0 && rd ? [rd.no, rd.r] : null;
}
function openMergeForm(a, b, backToList) {
  const keep = keepScore(b) > keepScore(a) || (keepScore(b) === keepScore(a) && bookWeight(b) > bookWeight(a)) ? b : a, drop = keep === a ? b : a;
  const lock = mergeLock(keep, drop), heavy = bookWeight(drop) > bookWeight(keep) ? 'drop' : 'keep';
  const choose = (f, label) => { // 둘 다 있고 다를 때만 고르기(한쪽만 있으면 그쪽)
    const k = tidy(keep[f]), d = lock ? '' : tidy(drop[f]);
    if (!k || !d || k === d) return null;
    const first = f === 't' ? heavy : 'keep';
    const box = el('fieldset', { className:'field keep-pick' }, el('legend', { textContent:label }),
      ...[['keep', k], ['drop', d]].map(([v, text]) => el('label', { className:'check' }, el('input', { type:'radio', name:`m-${f}`, value:v, checked:v === first }), ` ${text}`)));
    box.value = () => box.querySelector('input:checked').value;
    return box;
  };
  const tBox = choose('t', '남길 제목'), aBox = choose('a', '남길 저자'), pBox = choose('p', '남길 출판사');
  const nDup = dupCount(keep.recs, drop.recs);
  const dedupe = el('input', { type:'checkbox', checked:true });
  const dupBox = nDup ? el('label', { className:'check' }, dedupe, ` 같은 기록으로 보여 하나만 남겨요(${nDup}개). 날짜·미완독이 같고 별점이 같거나 한쪽이 비어 있는 기록이에요. 글이 긴 쪽을 남기고 빈 칸은 다른 쪽에서 채워요.`) : null;
  const preview = el('div', { className:'merge-preview', role:'status' });
  const opt = () => ({ t:tBox ? tBox.value() : 'keep', a:aBox ? aBox.value() : 'keep', p:pBox ? pBox.value() : 'keep', dedupe:!!nDup && dedupe.checked, lock, spine:mergeSpine(keep, drop, tBox ? tBox.value() : 'keep') });
  const draw = () => {
    const { next, dups } = mergePlan(keep, drop, opt());
    const wasPub = !LOCAL && !!(keep.pub || drop.pub), dark = !LOCAL && isOnlyMe(next);
    const pubMoving = wasPub && !dark ? [...drop.recs, ...drop.notes].filter((x) => x.pub === true).length : 0;
    const goesDark = wasPub && dark;
    const libs = D.lib.filter((x) => x.w && [keep.id, drop.id].includes(movedTo(x.w))).length;
    const rv = new Set([...reviewsOf(keep), ...reviewsOf(drop)]).size;
    preview.replaceChildren(...[el('h3', { className:'sec', textContent:'합치면 이렇게 돼요' }),
      el('p', { className:'dup-book' }, el('strong', { textContent:next.t || '제목 없음' }), el('span', { textContent:[next.a || '저자 없음', next.p, `기록 ${next.recs.length} · 메모 ${next.notes.length} · 밑줄 ${next.marks.length} · 서평 ${rv}`].filter(Boolean).join(' · ') })),
      next.recs.length ? el('ul', { className:'merge-recs' }, next.recs.map((r) => el('li', { textContent:[r.d || '날짜 없음', r.r == null ? '' : starText(r.r), r.st === 'unread' ? '읽는 중·미완독' : '', (r.mix || []).length ? '하나로 합침' : ''].filter(Boolean).join(' · ') }))) : null,
      dups ? el('small', { textContent:`같은 기록 ${dups}개를 하나로 합쳤어요. 되돌리면 두 기록으로 돌아가요.` }) : null,
      // 같은 시리즈의 다른 권(2026-11-15): 막지는 않고 권마다 따로 두기를 권한다
      ((g) => g && g === D.series.get(drop.id) && !(g.vol[keep.id] != null && g.vol[keep.id] === g.vol[drop.id]))(D.series && D.series.get(keep.id)) ? el('p', { className:'warn', textContent:'같은 시리즈의 다른 권이에요. 권마다 따로 두는 걸 권해요(책 창의 «시리즈» 칩으로 이어져 있어요).' }) : null,
      opt().spine === 0 ? el('small', { textContent:'다른 칸의 제목을 남겨서, 남는 책의 옛 책등 사진은 빼고 색 책등으로 꽂아요(표지도 새 제목으로 다시 찾아요).' })
        : opt().spine ? el('small', { textContent:opt().t === 'drop' ? '다른 칸의 제목을 남겨서 그 칸의 예스24 책등·표지를 써요.' : '남는 책에 책등 사진이 없어 다른 칸의 예스24 책등을 이어 줘요.' }) : null,
      // 공개에 걸리는 것(2026-11-14 연결 점검): 공개로 해 둔 글이 공개 책으로 오는지, 합친 책이 나만 보기로 잠겨 공개본에서 내려가는지, 서재 책 두 권이 이어지는지
      pubMoving ? el('small', { className:'warn-line', textContent:`공개로 해 둔 글 ${pubMoving}개가 이 책 공개 화면에 올라가요(다음 공개 반영 때).` }) : null,
      goesDark ? el('small', { className:'warn-line', textContent:'합친 책은 «나만 보기»라 지금 공개된 책이 다음 공개 반영 때 공개 페이지에서 내려가요.' }) : null,
      libs > 1 ? el('small', { className:'warn-line', textContent:`내 서재 책 ${libs}권이 이 책 하나에 이어져요. 책 창에는 첫 서재 책만 보여요.` }) : null].filter(Boolean));
  };
  [tBox, aBox, pBox].forEach((x) => x && x.addEventListener('change', draw));
  dedupe.addEventListener('change', draw);
  draw();
  const note = LOCAL ? '' : ' 공개 화면에는 다음 공개 반영 때 들어가요.';
  showForm('두 책을 한 권으로 합치기', [el('p', { className:'warn', textContent:`«${titleOf(keep)}»과 «${titleOf(drop)}»의 기록·메모·밑줄·서평 연결을 한 권으로 모아요. 비어 있는 저자·출판사·주제는 서로 채워요.${lock ? ' 한쪽은 «나만 보기» 칸이라 그 칸의 책 정보는 옮기지 않아요.' : ''}${note}` }),
    tBox, aBox, pBox, dupBox, preview, el('p', { className:'warn', textContent:'잘못 합쳤으면 책 창 «⋯ 더 보기 → 합치기 되돌리기»나 «겹치는 책 고치기»에서 되돌릴 수 있어요.' })].filter(Boolean), async () => {
    await mergeWorks(keep, drop, opt());
    if (backToList) { openDupTool(); return 'stay'; }
    S.cur = { id:keep.id };
    reshow();
    return undefined;
  }, '합치기');
}
async function mergeWorks(keep, drop, opt = {}) {
  const plan = mergePlan(keep, drop, { lock:mergeLock(keep, drop), spine:mergeSpine(keep, drop, opt.t), ...opt, now:Date.now() });
  const next = storedWork(plan.next), gone = storedWork(plan.gone);
  await write('works', { [keep.id]:next, [drop.id]:gone }, 'update');
  setPriv('works', keep.id, next);
  setPriv('works', drop.id, gone);
  // 남는 책의 제목·판이 바뀌면 표지·책등 색도 다시(2026-11-15 검토자 재현: 합친 뒤 옛 표지가 남았다)
  if (next.t !== keep.t || JSON.stringify(next.y24) !== JSON.stringify(keep.y24)) { forgetCover(keep.id); markRecolor({ ...keep, ...next, id:keep.id }, next.t, next.y24); }
  refreshAll();
  toast(`«${next.t || titleOf(keep)}» 한 권으로 합쳤어요${plan.dups ? ` · 같은 기록 ${plan.dups}개는 하나로` : ''}`);
}
// 나중에 합친 것부터 되돌린다. 그래야 합치기 전 값(was)으로 돌아가도 앞뒤가 맞는다
async function undoMerge(id) {
  const stored = D.priv.works[id];
  const keep = D.priv.works[stored.into];
  if (!keep) throw fail('합친 책을 찾지 못했어요');
  if (keep.del && keep.into) throw fail(`«${keep.t || '제목 없음'}»의 합치기를 먼저 되돌려 주세요`);
  const later = Object.values(D.priv.works).find((w) => w.del && w.into === stored.into && (w.at || 0) > (stored.at || 0));
  if (later) throw fail(`나중에 합친 «${later.t || '제목 없음'}»을 먼저 되돌려 주세요`);
  const { next, back } = undoPlan(stored, keep, id);
  await write('works', { [stored.into]:next, [id]:back }, 'update');
  setPriv('works', stored.into, next);
  setPriv('works', id, back);
  forgetCover(stored.into); forgetCover(id); // 되돌린 두 책 표지를 다시 찾는다(2026-11-15)
  if (next.t !== keep.t || JSON.stringify(next.y24) !== JSON.stringify(keep.y24)) markRecolor({ ...next, id:stored.into }, next.t, next.y24);
  refreshAll();
  toast('합치기 전으로 되돌렸어요');
}
$('fixDups').onclick = openDupTool;
// 글 하나를 다른 책으로 옮기기(2026-11-14): 기록·밑줄·메모가 엉뚱한 책에 붙었을 때 «합치기 되돌리기» 말고도 고칠 길. 각 고치기 창 아래 줄에 있다
// find(cur): 최신 칸에서 그 글의 자리(창을 연 뒤 바뀌었을 수 있다)
const MOVE_NAME = { recs:'기록', notes:'메모', marks:'밑줄' }, MOVE_OBJ = { recs:'기록을', notes:'메모를', marks:'밑줄을' }; // 조사(검토자: «메모을»)
const moveBtn = (w, group, find) => formBtn('다른 책으로 옮기기', async () => openMoveForm(w, group, find));
const emptyWork = (w) => !w.pub && !w.notes.length && !w.archived.length && !w.marks.length && !w.recs.length && !reviewsOf(w).length; // 메모를 지울 때(emptyAfter)와 같은 기준
function openMoveForm(w, group, find) {
  const name = MOVE_NAME[group];
  const pick = bookPicker(true, w.id);
  showForm(`${MOVE_OBJ[group]} 옮길 책 고르기`, [el('p', { className:'warn', textContent:`«${titleOf(w)}»의 ${name} 하나를 고른 책으로 옮겨요. 내용과 공개 여부는 그대로예요.` }), field('옮길 책', pick.input, '읽은 책에 있는 제목을 골라 주세요'), pick.dl], async () => {
    const hit = pick.pick();
    if (!hit) throw fail('아래 목록에서 책을 눌러 주세요');
    const dest = D.works.get(hit.id);
    if (!dest || !dest.id) throw fail('이 책으로는 옮길 수 없어요. 읽은 책에 있는 책을 골라 주세요.');
    if (group === 'marks' && (dest.k || 'book') !== 'book') throw fail('밑줄은 책으로만 옮길 수 있어요');
    const cur = D.works.get(w.id), at = cur ? find(cur) : -1;
    if (at < 0) throw fail('그 사이 글이 바뀌었어요. 창을 닫고 다시 열어 주세요.');
    const { from, mix, ...item } = cur[group][at]; // 옮긴 글은 합치기 표시를 뗀다(되돌리기 때 엉뚱한 칸으로 가지 않게)
    const src = { ...cur, [group]:cur[group].filter((_, k) => k !== at) };
    const to = { ...dest, [group]:[...dest[group], item] };
    if (group === 'recs') {
      to.recs.sort((x, y) => (x.d || '').localeCompare(y.d || ''));
      [src, to].forEach(settleRecs); // 남은 기록으로 읽는 중인지 다시 정한다(delRec과 같은 기준). 기록을 받은 «안 읽음» 책은 표시가 풀린다
    }
    const empty = emptyWork(src);
    if (!await ask(`이 ${MOVE_OBJ[group]} «${titleOf(dest)}»(으)로 옮길까요?${empty ? ` «${titleOf(cur)}»에는 남는 글이 없어서 책장에서 빠져요.` : ''}`, '옮기기', false)) return 'stay';
    if (empty) src.del = true;
    const a = storedWork(src), b = storedWork(to);
    await write('works', { [cur.id]:a, [dest.id]:b }, 'update');
    setPriv('works', cur.id, a); setPriv('works', dest.id, b);
    refreshAll();
    S.cur = { id:dest.id };
    if ($('sheet').open) reshow();
    toast(`«${titleOf(dest)}»(으)로 옮겼어요`);
    return undefined;
  }, '옮기기');
}

/* ---------- 빈 칸 채우기 (관리, 2026-11-14) ---------- */
// tools/fill-info.js와 같은 규칙: 저자·출판사·주제 중 빈 칸만 채운다(이미 적힌 칸은 덮지 않음). 제목·저자가 맞는 첫 결과만 «확실»로 미리 고른다
const blankOf = (w) => ['a', 'p', 'th'].filter((k) => (k === 'th' ? !w.th.length : !tidy(w[k])));
const fillTargets = () => list().filter((w) => w.id && w.k === 'book' && w.known && !w.guess && blankOf(w).length);
// 판정은 js/fill-tool.js judgeFill(시험 tools/test-fill-tool.js). 찾은 후보 c로 채울 것을 정한다
async function fillFrom(w, c, status) {
  const fill = {}, why = {};
  if (c && !tidy(w.a) && c.a) { fill.a = c.a; why.a = c.from || RELAY_NAME; }
  if (c && !tidy(w.p) && c.p) { fill.p = c.p; why.p = c.from || RELAY_NAME; }
  if (!w.th.length) { const t = await autoTheme({ a:w.a || fill.a || '', isbn:c ? c.isbn : '', kdc:c ? c.kdc : '', kid:c ? c.kid : false }, w.id); if (t) { fill.th = [t.th]; why.th = t.why; } }
  return { w, c, status, fill, why };
}
async function fillRow(w) {
  const fa = firstAuthor(w);
  let rows = await fromRelay(tidy(`${w.t} ${fa}`).slice(0, 100)).catch(() => null);
  if (rows && !rows.length && fa) rows = await fromRelay(tidy(w.t).slice(0, 100)).catch(() => null);
  if (rows == null) return { w, status:'fail', fill:{}, why:{} };
  const { c, status } = judgeFill(w, rows, fa);
  const r = await fillFrom(w, c, status);
  if (r.status === 'sure' && !Object.keys(r.fill).length) r.status = 'none';
  return r;
}
// 줄에서 다시 찾기(2026-11-15, 효니 쪽지 «빈 칸 채우기 오탈자로 거기서 다시 재검색»): 누르면 그 줄 안에 찾는 말 칸이 열리고, 고쳐서 찾으면 후보를 최대 5개 보인다.
// 하나를 누르면 onPick(책). «빈 칸 채우기»·«책등 다시 찾기»의 못 찾은 줄이 같이 쓴다. only: 한 출처만(책등은 예스24 판이어야 사진이 있다)
function rowSearch(initial, onPick, { only } = {}) {
  const open = el('button', { className:'copy', type:'button', textContent:'다시 찾기' });
  open.setAttribute('aria-expanded', 'false');
  const q = el('input', { type:'search', value:initial, maxLength:100, ariaLabel:'다시 찾을 말(제목·저자)' });
  const go = el('button', { className:'btn ghost', type:'button', textContent:'찾기' });
  const msg = el('small', { role:'status' });
  const cands = el('div', { className:'row-cands' });
  const box = el('div', { className:'row-search', hidden:true }, el('div', { className:'row-search-bar' }, q, go), msg, cands);
  open.onclick = () => { box.hidden = !box.hidden; open.setAttribute('aria-expanded', String(!box.hidden)); if (!box.hidden) { q.focus(); q.select(); } };
  const run = async () => {
    const s = tidy(q.value);
    if (!s) { msg.textContent = '찾을 말을 적어 주세요'; return; }
    go.disabled = true; msg.textContent = '찾는 중…'; cands.replaceChildren();
    try {
      const rows = (await fromRelay(s.slice(0, 100), only)).filter((b) => b.t && (!only || b.y24)).slice(0, 5);
      msg.textContent = rows.length ? `후보 ${rows.length}개 · 맞는 책을 눌러 주세요` : '못 찾았어요. 찾는 말을 줄이거나 바꿔 보세요.';
      cands.replaceChildren(...rows.map((b) => {
        const x = el('button', { type:'button', className:'row-cand' }, el('strong', { textContent:b.t }), el('small', { textContent:[b.a, b.p, b.y, b.from].filter(Boolean).join(' · ') }));
        x.setAttribute('aria-pressed', 'false');
        x.onclick = () => { cands.querySelectorAll('.row-cand').forEach((y) => y.setAttribute('aria-pressed', String(y === x))); onPick(b); };
        return x;
      }));
    } catch (e) { msg.textContent = '찾지 못했어요. 인터넷 연결을 확인해 주세요.'; }
    finally { go.disabled = false; }
  };
  go.onclick = run;
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); run(); } }); // 양식 저장으로 넘어가지 않게
  return el('div', { className:'row-search-wrap' }, open, box);
}
function openFillTool() {
  const targets = fillTargets();
  const LABEL = { a:'저자', p:'출판사', th:'주제' }, STATE = { sure:'확실', picked:'직접 고름', check:'확인 필요', none:'못 찾음', fail:'찾기 실패' };
  const head = el('p', { className:'warn', role:'status', textContent:targets.length ? `저자·출판사·주제 중 빈 칸이 있는 책이 ${targets.length}권이에요. 이미 적힌 칸은 그대로 두고 빈 칸만 채워요. 찾는 동안 제목·저자만 ${RELAY_NAME}(없으면 ${BACKUP_NAME})으로 가요.` : '빈 칸이 있는 책이 없어요.' });
  // 결과 묶음(2026-11-15): 채울 수 있어요 / 확인해 주세요 / 못 찾았어요(책등 다시 찾기와 같은 모양). 못 찾은 줄이 묻히지 않게
  const groups = Object.fromEntries(FILL_GROUPS.map(([k, name]) => { const h = el('h4', { className:'sec' }), body = el('div', {}); const sec = el('section', { className:'fill-group', hidden:true }, h, body); return [k, { sec, h, body, name }]; }));
  const list_ = el('div', { className:'fill-list' }, FILL_GROUPS.map(([k]) => groups[k].sec));
  const found = [];
  let upd = () => {}; // 저장 단추 옆 «고른 책 n»(창을 연 뒤 붙임)
  const paintGroups = () => FILL_GROUPS.forEach(([k]) => { const g = groups[k], n = found.filter((r) => fillGroup(r.status) === k).length; g.sec.hidden = !n; g.h.textContent = `${g.name} ${n}`; });
  const place = (r) => { const i = found.findIndex((x) => x.w.id === r.w.id); if (i >= 0) { found[i].el.remove(); found.splice(i, 1); } r.el = rowEl(r); found.push(r); groups[fillGroup(r.status)].body.append(r.el); paintGroups(); upd(); };
  const rowEl = (r) => {
    const can = () => !!Object.keys(r.fill).length || !!(r.retitle && r.retitle.input.checked);
    const box = el('input', { type:'checkbox', checked:r.status === 'sure' || (r.status === 'picked' && !!Object.keys(r.fill).length), disabled:!can() });
    r.box = box;
    const fills = Object.keys(r.fill).map((k) => el('span', { className:'fill-what' }, `${LABEL[k]}: `, el('strong', { textContent:[].concat(r.fill[k]).join(', ') }), el('small', { textContent:` ${r.why[k]}` })));
    // 찾은 책 제목이 책장 제목과 다르면(오타 등) «책 제목도 고치기»(기본 끔)
    r.retitle = r.status === 'picked' && titleDiffers(r.w, r.c) ? (() => { const input = el('input', { type:'checkbox' }); const lab = el('label', { className:'check' }, input, ` 책 제목도 «${r.c.t}»(으)로 고치기`); lab.input = input; input.onchange = () => { box.disabled = !can(); if (input.checked) box.checked = true; else if (!Object.keys(r.fill).length) box.checked = false; upd(); }; return lab; })() : null;
    const again = r.status === 'sure' ? null : rowSearch(tidy(`${r.w.t} ${firstAuthor(r.w)}`), async (b) => {
      const nr = await fillFrom(r.w, b, 'picked'); place(nr);
      // 써 보며 고침(2026-11-15): 고른 줄이 «채울 수 있어요» 묶음으로 옮겨 가 눈앞에서 사라졌다. 옮긴 줄로 따라가 한 번 물든다
      nr.el.scrollIntoView({ block:'center', behavior:calm() ? 'auto' : 'smooth' }); nr.el.classList.add('just');
    });
    return el('div', { className:'dup-row fill-row ' + r.status },
      el('label', { className:'check overlap-pick' }, box, el('strong', { textContent:titleOf(r.w) })),
      el('div', { className:'when', textContent:[STATE[r.status], r.w.a || '저자 없음', r.c ? `찾은 책: ${[r.c.t, r.c.a, r.c.p].filter(Boolean).join(' · ')}` : ''].filter(Boolean).join(' · ') }),
      fills.length ? el('div', { className:'fill-whats' }, fills) : el('small', { textContent:'채울 것을 찾지 못했어요' }), r.retitle, again);
  };
  const n = (st) => found.filter((r) => r.status === st).length;
  const batch = batchRun({ // 책등 다시 찾기와 같은 뼈대(2026-11-14): «한꺼번에 찾기»·«멈추기»·«이어서 찾기», 세 권씩
    todo:() => targets.filter((w) => !found.some((r) => r.w.id === w.id && r.status !== 'fail')), size:3, job:fillRow, // 찾다 실패한 책은 «이어서 찾기»로 다시(책등 다시 찾기와 같게)
    onEach:place,
    progress:() => { head.textContent = `찾는 중 ${found.length}/${targets.length} · 채울 것 찾음 ${n('sure') + n('check')}`; },
    done:() => { head.textContent = `${found.length}/${targets.length}권을 찾았어요. 확실 ${n('sure')} · 확인 필요 ${n('check')} · 못 찾음 ${n('none') + n('fail')}. 확실한 줄만 골라 뒀어요. 틀린 줄은 «다시 찾기»로 찾는 말을 고쳐 찾아요.`; },
  });
  batch.go.hidden = !targets.length;
  showForm('빈 칸 채우기', [head, el('div', { className:'actions' }, batch.go, batch.stop), list_], async () => {
    if (batch.busy()) throw fail('찾는 중이에요. 다 찾거나 «멈추기»를 누른 뒤 저장해 주세요.');
    const picked = found.filter((r) => r.box && r.box.checked);
    if (!picked.length) throw fail('채울 책을 골라 주세요');
    const out = {}, retitled = [];
    let n = 0;
    for (const r of picked) {
      const cur = D.works.get(r.w.id);
      if (!cur) continue;
      const next = { ...cur };
      Object.keys(r.fill).forEach((k) => { if (blankOf(cur).includes(k)) { next[k] = r.fill[k]; n++; } }); // 그사이 채운 칸은 덮지 않는다
      if (r.retitle && r.retitle.input.checked && r.c && r.c.t !== cur.t) {
        next.t = r.c.t; retitled.push(cur.id);
        // 다른 책(판)으로 제목을 바꾸면 옛 책등이 남지 않게: 고른 판의 책등 사진, 없으면 색 책등(책 고치기 openBookForm과 같은 규칙)
        if (D.y24[cur.id] || Array.isArray(cur.y24)) { const g = r.c.y24 ? await measureSpine(r.c.y24).catch(() => null) : null; next.y24 = g || 0; }
      }
      out[r.w.id] = storedWork(next);
    }
    await write('works', out, 'update');
    Object.entries(out).forEach(([id, v]) => setPriv('works', id, v));
    // 제목을 고친 책은 표지 메모리와 «책등 사진 없음» 기억(meta/y24tried)을 지운다(새 제목으로 다시 찾게)
    for (const id of retitled) { forgetCover(id); const rw = D.works.get(id); if (rw) await markRecolor(rw, out[id].t, out[id].y24); const t = (D.priv.meta || {}).y24tried; if (t && t[id]) { await write(`meta/y24tried/${id}`, null).catch(() => {}); delete t[id]; } SPINE.res.delete(id); }
    refreshAll();
    toast(`${picked.length}권을 저장했어요 · 빈 칸 ${n}개${retitled.length ? ` · 제목 ${retitled.length}권` : ''}`);
  }, '고른 책 저장');
  upd = footCount('고른 책', () => found.filter((r) => r.box && r.box.checked).length);
  list_.addEventListener('change', upd);
}
if ($('fillBlanks')) $('fillBlanks').onclick = openFillTool;

/* ---------- 읽기 상태 한꺼번에 (관리, 2026-11-15 효니 쪽지 «우시사 태그 책은 안 읽은 책이 대부분») ---------- */
// 네트워크를 쓰지 않는다. 찾는 말(책 찾기와 같은 hay: 제목·저자·메모·기록·밑줄·인스타 서평 글)·주제·지금 상태로 거르고 → 목록에서 고르고 → 한 번에 저장
const stateName = (v) => (READ_STATES.find((x) => x[0] === v) || [, ''])[1];
// 이 책을 to 상태로 바꿀 수 없으면 까닭, 바꿀 수 있으면 ''(js/reading.js readingPatch와 같은 규칙)
const readLock = (w, to) => (hasDoneRec(w) ? '다 읽은 기록이 있어 못 바꿈' : to === 'not' && !canMarkNot(w) ? '읽다 만 기록이 있어 «안 읽음»은 못 고름' : '');
function openReadTool() {
  const q = el('input', { type:'search', placeholder:'예: 해시태그, 저자 이름', ariaLabel:'찾는 말' });
  const th = el('select', { ariaLabel:'주제' }, el('option', { value:'', textContent:'모든 주제' }), THEMES.map(([t]) => el('option', { value:t, textContent:t })));
  const now = el('select', { ariaLabel:'지금 상태' }, el('option', { value:'', textContent:'모든 상태' }), READ_STATES.map(([v, l]) => el('option', { value:v, textContent:l })));
  const to = el('select', { ariaLabel:'바꿀 상태' }, READ_STATES.map(([v, l]) => el('option', { value:v, textContent:l })));
  to.value = 'not';
  const head = el('p', { className:'warn', role:'status' });
  const box = el('div', { className:'fill-list read-list' });
  const picked = new Set();
  let rows = [], upd = () => {};
  const books = () => list().filter((w) => w.id && w.k === 'book' && w.known && !w.guess);
  const draw = () => {
    rows = books().filter((w) => hasAll(w.hay, q.value) && (!th.value || w.th.includes(th.value)) && (!now.value || readState(w) === now.value)).sort((a, b) => titleOf(a).localeCompare(titleOf(b), 'ko'));
    const ok = rows.filter((w) => !readLock(w, to.value) && readState(w) !== to.value);
    [...picked].forEach((id) => { if (!ok.some((w) => w.id === id)) picked.delete(id); }); // 조건이 바뀌어 빠진 책·못 바꾸는 책은 고른 것에서 뺀다
    head.textContent = rows.length ? `맞는 책 ${rows.length}권 · 바꿀 수 있는 책 ${ok.length}권. 고른 책을 «${stateName(to.value)}»(으)로 한 번에 저장해요.` : '맞는 책이 없어요. 찾는 말이나 주제를 바꿔 보세요.';
    box.replaceChildren(...rows.map((w) => {
      const lock = readLock(w, to.value), same = !lock && readState(w) === to.value;
      const c = el('input', { type:'checkbox', checked:picked.has(w.id), disabled:!!lock || same });
      c.onchange = () => { if (c.checked) picked.add(w.id); else picked.delete(w.id); upd(); };
      return el('div', { className:'dup-row fill-row' + (lock || same ? ' locked' : '') },
        el('label', { className:'check overlap-pick' }, c, el('strong', { textContent:titleOf(w) })),
        el('div', { className:'when', textContent:[w.a || '저자 없음', `지금: ${stateName(readState(w))}`, lock || (same ? '이미 이 상태' : '')].filter(Boolean).join(' · ') }));
    }));
    upd();
  };
  let t0 = 0;
  q.addEventListener('input', () => { clearTimeout(t0); t0 = setTimeout(draw, 250); });
  [th, now, to].forEach((s) => s.addEventListener('change', draw));
  const filters = el('div', { className:'read-filters' }, field('찾는 말', q), field('주제', th), field('지금 상태', now), field('바꿀 상태', to));
  showForm('읽기 상태 한꺼번에', [filters, head, box], async () => {
    const ids = [...picked];
    if (!ids.length) throw fail('바꿀 책을 골라 주세요');
    const out = {};
    ids.forEach((id) => { const cur = D.works.get(id); if (cur && !readLock(cur, to.value) && readState(cur) !== to.value) { const at = lastUnreadAt(cur); out[id] = storedWork(readingPatch(cur, to.value, { r:at >= 0 ? cur.recs[at].r ?? null : null })); } }); // 미완독 기록이 다 읽은 기록이 될 때 날짜·별점은 그 기록 그대로
    if (!Object.keys(out).length) throw fail('바꿀 수 있는 책이 없어요');
    await write('works', out, 'update');
    Object.entries(out).forEach(([id, v]) => setPriv('works', id, v));
    refreshAll();
    toast(`${Object.keys(out).length}권을 «${stateName(to.value)}»(으)로 바꿨어요${LOCAL ? '' : '. 방문자 화면은 공개 반영 뒤에 바뀌어요'}`);
  }, '고른 책 저장');
  upd = footCount('고른 책', () => picked.size);
  const allOn = el('button', { className:'copy', type:'button', textContent:'모두 고르기' });
  allOn.onclick = () => { rows.forEach((w) => { if (!readLock(w, to.value) && readState(w) !== to.value) picked.add(w.id); }); draw(); };
  const allOff = el('button', { className:'copy', type:'button', textContent:'모두 풀기' });
  allOff.onclick = () => { picked.clear(); draw(); };
  $('form-body').querySelector('.pick-sum').append(allOn, allOff);
  draw();
}
if ($('readStates')) $('readStates').onclick = openReadTool;
if ($('draftList')) $('draftList').onclick = openDraftList;
/* 주제 더 붙이기(2026-11-15, 효니 쪽지 «주제 카테고리 대표 하나만 체크하는데 해당하는 주제 여러 개 체크할 수 있도록 -> 전수 조사 필요»).
   주제(th)는 처음부터 여러 개를 담는 칸이라 저장 구조는 그대로다. 이미 있는 책 전부를 Claude가 살펴 더할 주제를 data/theme-suggest.json에 두었다
   (s[id] = [주제…, 확신 'h'|'m'], 공개 책만 why[id]. 서재에만 있는 책은 id 앞에 'lib:'). 열면 «결과 모아 보기 → 고르기 → 한 번에 저장».
   있는 주제는 지우지도 순서를 바꾸지도 않고 뒤에 붙인다(첫 주제 = 대표: 책등 띠·서재 칸). 고르지 않은 추천은 meta/thSkip/{id}에 남겨 다시 안 보이고, 맨 아래에서 다시 볼 수 있다 */
let TH_SUG = null;
const thSkipOf = (id) => ((D.priv.meta || {}).thSkip || {})[id.replace(':', '_')] || [];
async function openThemeTool() {
  if (!TH_SUG) { try { TH_SUG = await getJson('data/theme-suggest.json', 15000); } catch (e) { toast('추천 파일을 못 읽었어요. 인터넷을 확인해 주세요'); return; } }
  const target = (key) => { if (key.startsWith('lib:')) { const it = D.lib.find((x) => x.id === key.slice(4)); return it && !it.w ? { key, lib:it, t:it.t, a:it.a, th:it.th || [] } : null; } const w = D.works.get(key); return w ? { key, w, t:titleOf(w), a:w.a, th:w.th } : null; };
  // 나만 보기·서재에만 있는 책의 추천은 공개 파일에 두지 않고 비공개 칸 meta/thSuggest(같은 모양, 키의 ':'는 '_')에 둔다(2026-11-15 검토자 지적)
  const privSug = Object.fromEntries(Object.entries((D.priv.meta || {}).thSuggest || {}).map(([k, v]) => [k.replace(/^lib_/, 'lib:'), v]));
  const all = Object.entries({ ...(TH_SUG.s || {}), ...privSug }).map(([key, v]) => { const x = target(key); if (!x) return null; const conf = v[v.length - 1] === 'm' ? 'm' : 'h'; const add = v.filter((t) => t !== 'h' && t !== 'm' && THEMES.some(([n]) => n === t) && !x.th.includes(t)); return add.length ? { ...x, add, conf, why:(TH_SUG.why || {})[key] || '' } : null; }).filter(Boolean)
    .sort((a, b) => KO.compare(a.t || '', b.t || ''));
  const fresh = (r) => r.add.filter((t) => !thSkipOf(r.key).includes(t));
  const pick = new Map(); // key → Set(고른 주제)
  const by = el('select', { ariaLabel:'추천 주제' }, el('option', { value:'', textContent:'모든 추천 주제' }), THEMES.map(([t]) => el('option', { value:t, textContent:t })));
  const conf = el('select', { ariaLabel:'확신' }, el('option', { value:'', textContent:'확실 + 그럴 법함' }), el('option', { value:'h', textContent:'확실한 것만' }), el('option', { value:'m', textContent:'그럴 법한 것만' }));
  const head = el('p', { className:'warn', role:'status' }), box = el('div', { className:'fill-list th-list' }), hidden = el('details', { className:'fold-more' });
  let upd = () => {}, rows = [];
  const chip = (r, t, on) => { const b = el('button', { type:'button', className:'chip th-chip', textContent:t }); b.setAttribute('aria-pressed', on); b.style.setProperty('--c', themeVar(t)); b.onclick = () => { const s = pick.get(r.key) || new Set(); if (s.has(t)) s.delete(t); else s.add(t); pick.set(r.key, s); b.setAttribute('aria-pressed', s.has(t)); upd(); }; return b; };
  const row = (r, list) => el('div', { className:'dup-row fill-row' }, el('strong', { textContent:r.t || '제목 없음' }),
    el('div', { className:'when', textContent:[r.a ? firstAuthorOf(r.a) : '저자 없음', `지금: ${r.th.join(' · ') || '주제 없음'}`, r.lib ? '서재에만 있는 책' : '', r.why, r.conf === 'm' ? '그럴 법함' : ''].filter(Boolean).join(' · ') }),
    el('div', { className:'th-chips' }, list.map((t) => chip(r, t, (pick.get(r.key) || new Set()).has(t)))));
  const draw = () => {
    rows = all.filter((r) => fresh(r).length && (!by.value || fresh(r).includes(by.value)) && (!conf.value || r.conf === conf.value));
    const nT = rows.reduce((a, r) => a + fresh(r).length, 0);
    head.textContent = rows.length ? `더 붙일 만한 주제가 있는 책 ${rows.length}권 · 추천 ${nT}개. 확실한 추천은 미리 골라 뒀어요. 누르면 풀리고, 다시 누르면 골라져요. 저장하면 고른 주제는 책 뒤에 붙고, 고르지 않은 추천은 다음부터 숨겨요.` : '남은 추천이 없어요.';
    box.replaceChildren(...rows.map((r) => row(r, fresh(r))));
    const gone = all.filter((r) => r.add.some((t) => thSkipOf(r.key).includes(t)));
    hidden.hidden = !gone.length;
    if (gone.length) {
      const again = el('button', { className:'copy', type:'button', textContent:'숨긴 추천 다시 보기' });
      again.onclick = async () => { try { const keys = gone.map((r) => r.key.replace(':', '_')); await write('meta/thSkip', Object.fromEntries(keys.map((k) => [k, null])), 'update'); const m = D.priv.meta || {}; if (m.thSkip) keys.forEach((k) => delete m.thSkip[k]); draw(); } catch (e) { saveFailed(e); } };
      hidden.replaceChildren(el('summary', { textContent:`숨긴 추천이 있는 책 ${gone.length}권` }), again);
    }
    upd();
  };
  all.forEach((r) => { if (r.conf === 'h') pick.set(r.key, new Set(fresh(r))); });
  [by, conf].forEach((s) => s.addEventListener('change', draw));
  showForm('주제 더 붙이기', [el('small', { textContent:'Claude가 책장 책 전부를 다시 살펴 더 붙일 만한 주제를 골라 뒀어요(2026-11-15). 있는 주제는 그대로 두고 뒤에 붙여요. 첫 주제가 대표라 책등 띠·서재 칸은 그대로예요.' }), el('div', { className:'read-filters' }, field('추천 주제', by), field('확신', conf)), head, box, hidden], async () => {
    const works = {}, lib = {}, skip = {}, shown = new Set(rows.map((r) => r.key));
    all.filter((r) => fresh(r).length).forEach((r) => { // 고른 주제는 거르기 칸 밖으로 숨은 책 것까지 저장하고, 숨기기는 지금 보이는 책만(2026-11-15 제미나이 지적)
      const on = [...(pick.get(r.key) || [])].filter((t) => fresh(r).includes(t)), off = shown.has(r.key) ? fresh(r).filter((t) => !on.includes(t)) : [];
      if (off.length) skip[r.key.replace(':', '_')] = [...new Set([...thSkipOf(r.key), ...off])];
      if (!on.length) return;
      if (r.lib) { const raw = (D.priv.library || {})[r.lib.id]; if (raw) lib[r.lib.id] = JSON.parse(JSON.stringify({ ...raw, th:[...(raw.th || []), ...on] })); }
      else { const cur = D.works.get(r.key); works[r.key] = storedWork({ ...cur, th:[...cur.th, ...on] }); }
    });
    const n = Object.keys(works).length + Object.keys(lib).length;
    if (!n && !Object.keys(skip).length) throw fail('고른 주제가 없어요');
    if (n && !(await ask(`${n}권에 주제를 더 붙여요. 고르지 않은 추천 ${Object.values(skip).length ? '은 다음부터 숨겨요' : '은 없어요'}. 저장할까요?`, '저장'))) return 'stay';
    if (Object.keys(works).length) await write('works', works, 'update');
    if (Object.keys(lib).length) await write('library', lib, 'update');
    if (Object.keys(skip).length) await write('meta/thSkip', skip, 'update');
    Object.entries(works).forEach(([id, v]) => setPriv('works', id, v));
    Object.entries(lib).forEach(([id, v]) => setPriv('library', id, v));
    const m = D.priv.meta = D.priv.meta || {}; m.thSkip = { ...(m.thSkip || {}), ...skip };
    refreshAll();
    toast(`${n}권에 주제를 더 붙였어요${LOCAL ? '' : '. 방문자 화면은 공개 반영 뒤에 바뀌어요'}`);
  }, '고른 주제 저장');
  upd = footCount('고른 주제', () => all.reduce((a, r) => a + [...(pick.get(r.key) || [])].filter((t) => fresh(r).includes(t)).length, 0));
  const allOn = el('button', { className:'copy', type:'button', textContent:'모두 고르기' });
  allOn.onclick = () => { rows.forEach((r) => pick.set(r.key, new Set(fresh(r)))); draw(); };
  const allOff = el('button', { className:'copy', type:'button', textContent:'모두 풀기' });
  allOff.onclick = () => { rows.forEach((r) => pick.delete(r.key)); draw(); };
  $('form-body').querySelector('.pick-sum').append(allOn, allOff);
  draw();
}
if ($('themeMore')) $('themeMore').onclick = openThemeTool;
if ($('memoBin')) $('memoBin').onclick = () => openMemoBin();
if ($('memoOverlap')) $('memoOverlap').onclick = openMemoOverlap;
const fail = (m) => { const e = new Error(m); e.userMsg = m; return e; };
function themeChecks(selected) {
  const box = el('div', { className:'checks' }, THEMES.map(([t]) => el('label', { className:'check' }, el('input', { type:'checkbox', value:t, checked:selected.includes(t) }), t)));
  box.values = () => [...box.querySelectorAll('input:checked')].map((i) => i.value);
  box.set = (vals) => box.querySelectorAll('input').forEach((i) => { i.checked = vals.includes(i.value); });
  // 저절로 켠 칩이 한 번 물든다(.just, 움직임 끔·이북리더기에서는 css가 끈다)
  box.flash = (v) => { const i = [...box.querySelectorAll('input')].find((x) => x.value === v); if (!i) return; const lab = i.closest('label'); lab.classList.remove('just'); void lab.offsetWidth; lab.classList.add('just'); };
  return box;
}
// 별점은 0.5 단위(효니 결정 2026-11-05). 0은 «최하», 0.5는 ½
const RATING_STEPS = [5, 4.5, 4, 3.5, 3, 2.5, 2, 1.5, 1, .5, 0];
function starText(r) { return r === 0 ? '최하' : '★'.repeat(Math.floor(r)) + (r % 1 ? '½' : ''); }
function ratingSelect(v) {
  const s = el('select', {}, ...[['', '남기지 않음'], ...RATING_STEPS.map((r) => [String(r), starText(r)])].map(([val, t]) => el('option', { value:val, textContent:t })));
  s.value = v == null ? '' : String(v);
  return s;
}
// 인스타 글 추가의 «아직 읽는 중» 칸. 미완독 기록이 있는 책에서는 칸이 숨는다(«책 고치기»에서 다 읽음으로 바꾼다)
const readingCheck = (w, label = ' 아직 읽는 중이에요') => el('label', { className:'check' }, el('input', { type:'checkbox', checked:!!(w && isReading(w)) }), label);
// 주제 저절로 고르기(2026-11-14): 책 찾기로 책을 고르면 주제 칩이 하나도 안 켜져 있을 때만 하나를 켠다. 같은 저자 책 → 도서관 분류(ISBN으로 국립중앙도서관) 순(js/kdc.js)
const themeShelf = (exceptId) => list().filter((x) => x.k === 'book' && x.known && x.th.length && x.id !== exceptId).map((x) => ({ id:x.id, a:x.a, th:x.th }));
async function autoTheme(found, id) {
  const me = { id, a:found.a || '', th:[] }, shelf = themeShelf(id);
  if (authorTheme(me, shelf) || found.kdc || !found.isbn || !relayOn()) return pickTheme(me, shelf, found.kdc, found.kid);
  try { // 예스24에는 분류가 없어 ISBN으로 국립중앙도서관에 한 번 더 묻는다(제목으로 찾으면 다른 판이 먼저 나온다)
    const r = await getJson(`${BOOK_RELAY}?src=nl&q=${encodeURIComponent(found.isbn)}`, 12000), b = r.ok && (r.books || [])[0];
    return pickTheme(me, shelf, b ? b.kdc : '', b ? b.kid : false);
  } catch (e) { return null; }
}
const READ_STATES = [['reading', '읽는 중'], ['done', '다 읽음'], ['not', '안 읽음']];
const NOT_LOCKED = '읽다 만 기록이 있는 책이라 «안 읽음»은 못 골라요';
let segBusy = false;
// 책 창 왼쪽의 세 칸 단추(2026-11-15). 누르면 바로 저장하고 «되돌리기» 토스트. 다 읽음으로 바꿀 때 미완독 기록은 오늘 날짜의 다 읽은 기록이 된다(readingPatch, 별점은 그 기록 그대로).
// 날짜·별점을 넣으려면 «책 고치기»
function readingSegs(w) {
  const now = readState(w), at = lastUnreadAt(w), name = `readseg-${w.id}`;
  const box = el('div', { className:'segs tome-segs', role:'radiogroup', ariaLabel:'읽기 상태' }, READ_STATES.map(([v, l]) => el('label', { className:'seg' }, el('input', { type:'radio', name, value:v, checked:v === now, disabled:v === 'not' && !canMarkNot(w) }), el('span', { textContent:l }))));
  box.addEventListener('change', async (e) => {
    const v = e.target.value, cur = D.works.get(w.id) || w;
    if (segBusy || readState(cur) === v) return;
    segBusy = true;
    const prev = { ...cur };
    const next = readingPatch(cur, v, v === 'done' && at >= 0 ? { d:today(), r:cur.recs[at].r ?? null } : {});
    try { await keepScroll(async () => { await saveWork(next, ''); reshow(); }); toastUndo(`«${READ_STATES.find((x) => x[0] === v)[1]}»으로 바꿨어요`, async () => { await saveWork(prev, '되돌렸어요'); reshow(); }); }
    catch (err) { toast(err.userMsg || '저장하지 못했어요'); reshow(); }
    finally { segBusy = false; }
  });
  const wrap = el('div', { className:'read-state' }, box);
  if (!canMarkNot(w)) wrap.append(el('small', { className:'by', textContent:NOT_LOCKED }));
  return wrap;
}
// 읽기 상태 고르기(«책 고치기»): 읽는 중 / 다 읽음 / 안 읽음 세 칸(2026-11-15). 다 읽음을 새로 고를 때만 다 읽은 날·별점이 보인다
function readingPicker(w) {
  const done = hasDoneRec(w), now = readState(w), at = lastUnreadAt(w);
  const box = el('fieldset', { className:'field reading-pick' }, el('legend', { textContent:'읽기 상태' }));
  if (done) {
    box.append(el('p', { className:'seg-fixed', textContent:'다 읽음' }), el('small', { textContent:'다 읽은 기록이 있어요. 다시 읽는 중이면 책 창의 «기록 더하기»에서 «아직 다 못 읽음»을 켜요.' }));
    return { box, value:() => 'done', extra:() => ({}) };
  }
  const opts = READ_STATES.map(([v, l]) => el('label', { className:'seg' }, el('input', { type:'radio', name:'readstate', value:v, checked:v === now, disabled:v === 'not' && !canMarkNot(w) }), el('span', { textContent:l })));
  const d = el('input', { type:'date', value:at >= 0 ? today() : '' });
  const r = ratingSelect(at >= 0 ? w.recs[at].r : null);
  const more = el('div', { className:'reading-more', hidden:true }, field('다 읽은 날', d, at >= 0 ? '읽는 중이던 기록(가장 최근 것)이 이 날짜의 다 읽은 기록으로 바뀌어요' : '비워 두면 기록은 더하지 않고 다 읽음으로만 바꿔요'), field('별점', r));
  const value = () => (box.querySelector('input:checked') || {}).value || now;
  box.addEventListener('change', () => { more.hidden = !(value() === 'done' && now !== 'done'); });
  box.append(el('div', { className:'segs' }, opts), ...(canMarkNot(w) ? [] : [el('small', { textContent:NOT_LOCKED })]), more);
  return { box, value, extra:() => ({ d:d.value, r:r.value === '' ? null : +r.value }) };
}
function openBookForm(w, { pre, unread } = {}) { // unread: 돌려준 빌린 책 «읽다 말았어요»(2026-11-27) // pre: 서재에만 있던 책을 읽은 책으로 옮길 때
  const isNew = !w, seed = w || pre || {};
  let newId = ''; // 저장을 다시 눌러도 같은 칸에 쓰여 책이 겹치지 않는다
  const t = el('input', { type:'text', required:true, value:seed.t || '' });
  const a = el('input', { type:'text', value:seed.a || '' });
  const p = el('input', { type:'text', value:seed.p || '' });
  const k = el('select', {}, ...KINDS.filter(([x]) => x !== 'all' && x !== 'reading').map(([x, l]) => el('option', { value:x, textContent:l })));
  k.value = w ? w.k : 'book';
  const th = themeChecks(seed.th || []);
  const thNote = el('small', { className:'auto-note', role:'status', hidden:true });
  let pickRun = 0, spinePick = null, spineRun = 0, foundTitle = '';
  const applyFound = async (f) => {
    t.value = f.t; a.value = f.a || a.value; p.value = f.p || p.value;
    // 실물 책등(2026-11-14): 예스24에서 고른 책은 그 판의 책등 사진을 재 두었다가 저장 때 works/{id}.y24로(사진이 없는 판이면 비움)
    spinePick = null; foundTitle = f.t; const sp = ++spineRun;
    if (f.y24) measureSpine(f.y24).then((g) => { if (sp === spineRun && g) spinePick = { got:g, t:f.t }; });
    if (th.values().length || k.value !== 'book') return; // 이미 고른 주제는 건드리지 않는다
    const mine = ++pickRun;
    thNote.hidden = false; thNote.textContent = '주제 찾는 중이에요';
    const got = await autoTheme(f, w ? w.id : '');
    if (mine !== pickRun) return;
    if (got && !th.values().length) { th.set([got.th]); thNote.textContent = `골라 둔 주제: ‹${got.th}› · ${got.why} 기준. 틀리면 눌러 고쳐요.`; th.flash(got.th); }
    else if (!got) thNote.textContent = '주제는 찾지 못했어요. 골라 주세요.';
    else thNote.hidden = true;
  };
  th.addEventListener('change', () => { pickRun++; thNote.hidden = true; });
  const kids = [bookLookup(applyFound), field('제목', t), field('저자', a), field('출판사', p), field('종류', k), el('div', { className:'field' }, el('span', { textContent:'주제' }), th, thNote)];
  let d, r, l, b, unfinished, reading = null, only = null, ser = null;
  if (isNew) {
    unfinished = el('label', { className:'check' }, el('input', { type:'checkbox', checked:!!unread }), ' 아직 읽는 중이에요');
    d = el('input', { type:'date', value:today() }); r = ratingSelect(null); l = el('input', { type:'text' }); b = el('textarea', { rows:6 });
    kids.push(field('읽은 날', d), unfinished, field('별점', r), field('한 줄 평', l), field('기록', b));
  } else {
    if (w.k === 'book') { reading = readingPicker(w); kids.push(reading.box); k.addEventListener('change', () => { reading.box.hidden = k.value !== 'book'; }); }
    { // 시리즈 손으로 고치기(2026-11-15, works/{id}.ser): 이름을 적으면 그 시리즈, «시리즈 아님»이면 빼기, 비우면 제목으로 저절로
      const g = D.series && D.series.get(w.id), auto = seriesKey(w.t);
      const inp = el('input', { type:'text', value:typeof w.ser === 'string' ? w.ser : '', placeholder:g ? `지금: ${g.name}` : auto ? `저절로: ${auto.head}` : '없으면 비워 둬요' });
      const no = el('input', { type:'checkbox', checked:w.ser === false });
      ser = { inp, no };
      kids.push(field('시리즈', inp, '제목이 달라 저절로 안 묶이는 권은 시리즈 이름을 적어요. 권마다 기록은 따로예요'), el('label', { className:'check' }, no, ' 시리즈 아님(제목 끝 숫자가 권 번호가 아니에요)'));
    }
    if (!LOCAL) { // «이 책 전체 나만 보기»(전에는 책 창에 따로 있던 칸)
      only = el('input', { type:'checkbox', checked:isOnlyMe(w) });
      kids.push(el('div', { className:'only-box' + (isOnlyMe(w) ? ' on' : '') }, el('label', { className:'check' }, only, ' 이 책 전체 나만 보기'), el('small', { textContent:onlyMeText(w) })));
    }
  }
  const save = async () => {
    const title = t.value.trim();
    if (!title) throw fail('제목을 적어 주세요');
    if (isNew && !newId) newId = DEMO ? `demo${Date.now()}` : await fb.newId();
    let base = isNew ? { id:newId, recs:[], notes:[], known:true } : { ...w };
    if (reading && k.value === 'book') base = readingPatch(base, reading.value(), reading.extra());
    Object.assign(base, { t:title, a:a.value.trim(), p:p.value.trim(), k:k.value, th:th.values(), known:true });
    delete base.guess;
    // 찾은 판의 책등: 제목을 찾은 그대로 두었고, 아직 고른 판이 없고(효니 책장은 y24.json에도 없는 책만) 책일 때만
    // 제목을 다른 책으로 바꿨으면(연결 점검 2026-11-14) y24.json의 옛 자동 책등이 있어도 고른 판으로
    const retitled = !isNew && title !== (w.t || '');
    // 책 찾기로 다른 책을 골라 제목이 바뀌었으면(검토자 재현: 옛 자동·직접 고른 책등이 새 제목에 남음) 고른 판의 책등, 그 판에 사진이 없으면 색 책등. 오타만 고친 제목은 그대로
    const swapped = retitled && foundTitle === title && k.value === 'book';
    if (swapped && (D.y24[base.id] || Array.isArray(base.y24) || spinePick)) base.y24 = spinePick && spinePick.t === title ? spinePick.got : 0;
    else if (spinePick && spinePick.t === title && k.value === 'book' && !Array.isArray(base.y24) && base.y24 !== 0 && !D.y24[base.id]) base.y24 = spinePick.got;
    else if (isNew && pre && Array.isArray(pre.y24) && norm(pre.t) === norm(title) && k.value === 'book' && !Array.isArray(base.y24)) base.y24 = pre.y24; // 서재·읽고 싶은 책 칸에 찾아 둔 책등(2026-11-27 검토 지적)
    if (isNew) { const rec = { d:d.value, r:r.value === '' ? null : +r.value, l:l.value.trim(), b:b.value.trim() }; if (unfinished.querySelector('input').checked) { rec.st = 'unread'; base.unread = true; } base.recs = [rec]; base.y = (d.value || today()).slice(0, 4); base.fd = d.value || today(); }
    if (ser) { if (ser.no.checked) base.ser = false; else if (tidy(ser.inp.value)) base.ser = tidy(ser.inp.value); else delete base.ser; }
    if (only && only.checked !== isOnlyMe(w)) { // 예전 책 창 칸과 같은 규칙: 책·영화는 풀면 only를 지워 원래 기준으로
      base.only = only.checked;
      if (!only.checked && ['book', 'film'].includes(base.k || 'book')) delete base.only;
    }
    // 책 정보를 바꾼 뒤 표지·책등(2026-11-15, 효니 쪽지 «책 정보 고치거나 했을 때 표지 다시 제대로 넣기»): 제목·저자·판이 바뀌면 표지 메모리를 지워 다시 찾고,
    // 제목이 바뀌면 «책등 사진 없음» 기억(meta/y24tried)도 지운다. 다른 책·판이면 책등 색을 다시 뽑게 적어 둔다
    const y24Moved = !isNew && JSON.stringify(base.y24) !== JSON.stringify(w.y24);
    if (!isNew && (retitled || a.value.trim() !== (w.a || '') || y24Moved)) forgetCover(base.id);
    await saveWork(base, isNew ? (base.unread ? '읽는 중인 책으로 꽂았어요' : '읽은 책에 꽂았어요') : '고쳤어요');
    if (retitled) { const tr = (D.priv.meta || {}).y24tried; if (tr && tr[base.id]) { await write(`meta/y24tried/${base.id}`, null).catch(() => {}); delete tr[base.id]; } SPINE.res.delete(base.id); }
    if (swapped || y24Moved || (retitled && !coverColors(w))) await markRecolor(w, title, base.y24); // 색을 못 찾은 책은 제목 오타를 고쳐도 다시 찾게
    if (pre) { await saveLib({ ...pre, w:base.id }, pre.st === 'want' ? '읽고 싶은 책과 이었어요' : '읽은 책과 이었어요'); S.cur = { lib:pre.id }; }
    if ($('sheet').open) openBook(base.id, $('sheet').returnEl);
    else { // 다른 종류를 보고 있어도 꽂힌 걸 바로 보여 준다. 양식의 기록이 먼저 빠진 뒤 연다
      let tries = 0;
      const go = () => { if (((history.state && history.state.dlg) === 'form' || $('form').open) && ++tries < 40) setTimeout(go, 50); else openBook(base.id, $('addBook')); };
      setTimeout(go, 50);
    }
  };
  const del = w ? el('button', { className:'copy danger', type:'button', textContent:'책장에서 빼기' }) : null;
  if (del) del.onclick = async () => { if (!await ask(`«${titleOf(w)}»을 책장에서 뺄까요?${w.marks.length ? ` 밑줄 ${w.marks.length}개도 함께 안 보이게 돼요.` : ''}`, '빼기')) return; try { await saveWork({ ...w, del:true }, '책장에서 뺐어요'); $('form').close(); if ($('sheet').open) $('sheet').close(); } catch (e) { toast('빼지 못했어요'); } };
  if (del) kids.push(el('div', { className:'memo-foot' }, del));
  showForm(isNew ? '책 추가' : '책 고치기', kids, save);
}
function openRecForm(w, i, { unread } = {}) { // unread: 돌려준 빌린 책 «읽다 말았어요»면 켜고, «다 읽었어요»면 끈 채로(2026-11-27)
  const r = i >= 0 ? w.recs[i] : {};
  const d = el('input', { type:'date', value:r.d || today() });
  const rt = ratingSelect(r.r);
  const st = el('label', { className:'check' }, el('input', { type:'checkbox', checked:i >= 0 ? r.st === 'unread' : unread === undefined ? isReading(w) : unread }), ' 아직 다 못 읽음'); // 읽는 중인 책에 새 기록을 더하면 읽는 중 그대로 둔다
  const l = el('input', { type:'text', value:r.l || '' });
  const b = el('textarea', { rows:8, value:r.b || '' });
  const pub = pubBox(r), lp = lineBox(w, i >= 0 ? r : null);
  const del = i >= 0 ? formBtn('지우기', () => delRec(w, i, () => $('form').close()), true) : null;
  const move = i >= 0 ? moveBtn(w, 'recs', (cur) => cur.recs.indexOf(r) >= 0 ? cur.recs.indexOf(r) : cur.recs.findIndex((x) => JSON.stringify(x) === JSON.stringify(r))) : null;
  const fRt = field('별점', rt), fL = field('한 줄 평', l), fB = field('기록', b);
  const mode = i < 0 ? recModeSegs([fRt, st, fL, lp].filter(Boolean), fB) : null; // 감상만 남기기(2026-11-25): 새로 더할 때만
  const kids = [mode, field('날짜', d), fRt, st, fL, lp, fB, pub, formTools(move, del)].filter(Boolean);
  const save = async () => {
    if (mode && mode.memo()) return saveMemoOnly(w, b, d, pub);
    const body = b.value.trim() || l.value.trim(); // 공개되는 글: 본문, 비면 한 줄 평(tools/publish.js와 같음)
    await pubCheck(pub, r.pub === true, body, 'recs', w);
    const next = setPub({ ...r, d:d.value, r:rt.value === '' ? null : +rt.value, l:l.value.trim(), b:b.value.trim() }, pub);
    if (st.querySelector('input').checked) next.st = 'unread'; else delete next.st;
    if (lp) { if (lp.input.checked) delete next.lp; else next.lp = false; } // 한 줄 평 공개(2026-11-15): 끈 것만 lp:false로 남긴다
    const recs = [...w.recs];
    if (i >= 0) recs[i] = next; else recs.push(next);
    await saveWork(settleRecs({ ...w, recs }), '기록을 저장했어요'); // 기록을 더하면 «안 읽음» 표시는 풀린다(다 읽은 기록 → 다 읽음, 미완독 → 읽는 중)
    openBook(w.id, $('sheet').returnEl);
  };
  // 공개·지우기는 이 창 아래에 있다(2026-11-14)
  showForm(i >= 0 ? '기록 고치기' : '기록 더하기', kids, save);
}
/* 감상만 남기기(2026-11-25, 효니 물음 «감상평만 더할 때 별점·한 줄 평 비워도 돼?»): «기록 더하기» 창 위 두 칸 고르기.
   «감상만 남기기»는 recs가 아니라 notes에 새 메모로 넣어 다 읽은 책 수·결산·독서 목표·읽기 상태에 안 잡힌다. 새 저장 칸은 없고
   메모 고치기·보관·옮기기·공개 반영(ms)·찾기·낱말·결산 «기록을 남긴 날»은 기존 notes 흐름 그대로. 범용판은 메모를 안 남겨(local.js cleanWork) 숨긴다 */
function recModeSegs(recOnly, fB) {
  if (LOCAL) return null;
  const box = el('div', { className:'segs', role:'radiogroup', ariaLabel:'무엇을 남길까요' }, [['rec', '읽은 기록'], ['memo', '감상만 남기기']].map(([v, t]) => el('label', { className:'seg' }, el('input', { type:'radio', name:'recmode', value:v, checked:v === 'rec' }), el('span', { textContent:t }))));
  const hint = el('small', { className:'rec-mode-hint', textContent:'메모로 남겨요. 읽기 상태·다 읽은 책 수·결산은 그대로예요.', hidden:true });
  const label = fB.querySelector('span'), wrap = el('div', { className:'rec-mode' }, box, hint);
  const memo = () => (box.querySelector('input:checked') || {}).value === 'memo';
  box.addEventListener('change', () => { const m = memo(); recOnly.forEach((n) => { n.hidden = m; }); hint.hidden = !m; label.textContent = m ? '감상' : '기록'; });
  wrap.memo = memo;
  return wrap;
}
async function saveMemoOnly(w, b, d, pub) {
  const text = b.value.replace(/\r\n?/g, '\n').trim();
  if (!text) throw fail('감상을 적어 주세요.');
  if (memoBusy) throw fail('저장하는 중이에요. 잠시 뒤 다시 눌러 주세요.');
  const cur = D.works.get(w.id) || w; // 창을 연 뒤 바뀌었을 수 있어 최신 칸에 더한다
  await pubCheck(pub, false, text, 'notes', cur);
  const used = new Set([...cur.notes, ...(cur.archived || [])].map((x) => x.id));
  let id = Date.now(); while (used.has(id)) id++; // 다른 메모처럼 숫자 id(고치기·옮기기가 id로 같은 메모를 찾는다)
  const note = setPub({ id, d:d.value || today(), b:text, l:text.split('\n')[0].trim().slice(0, 60), len:text.length }, pub);
  S.justMemo = `${w.id}:${cur.notes.length}`;
  try { await memoSave({ ...cur, notes:[...cur.notes, note] }, '감상을 메모로 남겼어요'); }
  finally { setTimeout(() => { S.justMemo = ''; }, 0); }
}
function bookPicker(required, exceptId) {
  const opts = list().filter((w) => w.t && w.id !== exceptId).sort((a, b) => a.t.localeCompare(b.t, 'ko'));
  const name = (w) => w.t + (w.a ? ` / ${w.a}` : '');
  const input = el('input', { type:'text', required, autocomplete:'off', placeholder:'제목이나 저자를 조금만 적어도 찾아요' });
  const dl = el('ul', { className:'found picks', hidden:true });
  let chosen = null; // 같은 제목·저자의 책이 둘이어도 누른 그 책으로 잇는다
  const pick = () => { if (chosen) return chosen; const same = opts.filter((w) => name(w) === input.value || w.t === input.value.trim()); return same.length === 1 ? same[0] : undefined; };
  const choose = (w) => { chosen = w; input.value = name(w); dl.hidden = true; dl.replaceChildren(); input.dispatchEvent(new Event('change', { bubbles:true })); };
  input.addEventListener('input', () => {
    const q = squeeze(input.value);
    chosen = null;
    let hits = !q || pick() ? [] : opts.filter((w) => hasAll(w.nameHay, input.value)).sort((a, b) => squeeze(b.t).includes(q) - squeeze(a.t).includes(q));
    if (q && !hits.length && !pick()) hits = opts.filter((w) => titleInOrder(w, input.value));
    dl.hidden = !hits.length;
    dl.replaceChildren(...hits.slice(0, 8).map((w) => {
      const b = el('button', { type:'button' }, el('strong', { textContent:w.t }), el('span', { textContent:[w.a, w.p, w.y].filter(Boolean).join(' · ') }));
      b.onclick = () => choose(w);
      return el('li', {}, b);
    }));
    if (hits.length > 8) dl.append(el('li', { className:'picks-more', textContent:`${hits.length - 8}권 더 있어요. 조금 더 적어 주세요.` }));
  });
  return { input, dl, pick };
}
function openLinkForm(p) {
  const b = bookPicker(true);
  showForm('이 글을 어느 책과 이을까요?', [field('책', b.input), b.dl], async () => {
    const hit = b.pick();
    if (!hit) throw fail('아래 목록에서 책을 눌러 주세요. 없는 책이면 «+ 책 추가»로 먼저 꽂아 주세요.');
    await saveLinks(p, [...new Set([...p.w, hit.id])], '이었어요');
  }, '잇기');
}
function openPostForm() {
  const url = el('input', { type:'url', required:true, placeholder:'https://www.instagram.com/p/…' });
  const d = el('input', { type:'date', value:today() });
  const x = el('textarea', { rows:8, required:true });
  const b = bookPicker(false);
  // 읽는 도중에 쓴 서평이면 책을 읽는 중으로 둔다. 서평을 이어도 다 읽은 책으로 바뀌지 않게
  const still = readingCheck(null, ' 이 책은 아직 읽는 중이에요');
  const syncStill = () => { const w = b.input.value.trim() ? b.pick() : null; still.hidden = !canMarkReading(w) || w.recs.some((r) => r.st === 'unread'); /* 미완독 기록이 있으면 이미 읽는 중이고 여기서 끄지 않는다 */ if (w) still.querySelector('input').checked = isReading(w); };
  b.input.addEventListener('change', syncStill); b.input.addEventListener('input', syncStill); syncStill();
  showForm('인스타 서평 추가', [field('글 주소', url), field('올린 날', d), field('글', x, '인스타 글을 복사해 붙여 넣어 주세요'), field('책', b.input, '비워 두면 결산·일상 글로 들어가요'), b.dl, still], async () => {
    const m = url.value.match(/instagram\.com\/(?:[^/]+\/)?(?:p|reel)\/([A-Za-z0-9_-]+)/);
    if (!m) throw fail('인스타 글 주소를 넣어 주세요');
    const c = m[1];
    if (!x.value.trim()) throw fail('글을 넣어 주세요');
    if (D.posts.some((p) => p.c === c)) throw fail('이미 들어 있는 글이에요');
    const hit = b.input.value.trim() ? b.pick() : null;
    if (b.input.value.trim() && !hit) throw fail('아래 목록에서 책을 눌러 주세요. 없는 책이면 «+ 책 추가»로 먼저 꽂아 주세요.');
    const val = { c, d:d.value || today(), x:x.value.trim(), k:hit ? 'review' : 'etc', w:hit ? [hit.id] : [] };
    const mark = hit && !still.hidden && canMarkReading(hit) && still.querySelector('input').checked !== isReading(hit);
    await write(`igAdded/${c}`, val);
    setPriv('igAdded', c, val);
    if (mark) { const next = { ...hit, recs:[...hit.recs], notes:[...hit.notes] }; setReading(next, still.querySelector('input').checked); await saveWork(next, '서평을 넣었어요'); return; }
    refreshAll();
    toast('서평을 넣었어요');
  });
}

/* ---------- 머리·탭·로그인 ---------- */
function setLede() {
  if (LOCAL) {
    const read = list().filter(countsRead).length, now = list().filter(isReading).length, not = list().filter(isNotRead).length;
    $('lede').textContent = `읽은 책 ${read}권` + (now ? `, 읽는 중 ${now}권` : '') + (not ? `, 안 읽음 ${not}권` : '');
    $('foot').textContent = fb.syncStatus().on ? '기록은 이 기기와 내 구글 드라이브에 저장돼요. 이 책장을 만든 사람에게는 가지 않아요. 드라이브와 맞출 수 없을 때도 이 기기에는 그대로 저장되고, 연결되면 알아서 맞춰요.' : '기록은 이 기기에만 저장되고 어디로도 보내지 않아요. 여러 기기에서 쓰려면 «내 구글 드라이브 연결»을 켜 보세요. 브라우저 기록을 지우거나 기기를 바꾸면 사라지고, 아이폰 사파리는 오래 안 쓰면 지워질 수 있어요. 가끔 «파일로 저장»을 눌러 두세요. 홈 화면에 추가하면 더 안전한데, 아이폰은 저장 공간이 따로라 추가하기 전에 파일로 저장한 뒤 홈 화면 앱에서 불러와 주세요.';
    return;
  }
  const books = list().filter((w) => countsRead(w) && !isHidden(w)).length, now = list().filter((w) => isReading(w) && !isHidden(w)).length, not = list().filter((w) => isNotRead(w) && !isHidden(w)).length, reviews = D.posts.filter((p) => p.k === 'review' && !p.blog).length, blogs = D.posts.filter((p) => p.blog).length;
  $('lede').textContent = `책 ${books}권` + (now ? `, 읽는 중 ${now}권` : '') + (not ? `, 안 읽음 ${not}권` : '') + `, 인스타 서평 ${reviews}개` + (blogs ? `, 블로그 글 ${blogs}개` : '');
  $('foot').textContent = S.owner
    ? '내 기록과 메모, 별점은 로그인한 나에게만 보여요. 고친 내용은 바로 저장되고, 공개 화면에는 다음 공개 반영 때 들어가요. 제목을 못 찾은 메모는 점선 책등으로 꽂아 뒀어요.'
    : '@hyonnie_books와 블로그 «효니의 기록»에 쓴 글을 책별로 모았어요.';
}
function applyName() {
  const name = ((D.priv.meta || {}).name || '').trim() || '나의 책장';
  document.querySelector('.cover h1').textContent = name;
  document.title = name;
}
function openNameForm() {
  const name = el('input', { type:'text', maxLength:40, value:(D.priv.meta || {}).name || '', placeholder:'나의 책장' });
  showForm('책장 이름', [field('이름', name, '비워 두면 «나의 책장»으로 보여요')], async () => {
    await write('meta/name', name.value.trim());
    setPriv('meta', 'name', name.value.trim());
    applyName();
    toast('이름을 바꿨어요');
  });
}
async function saveBackup() {
  const text = await fb.exportText();
  const file = new File([text], `my-bookshelf-${today()}.json`, { type:'application/json' });
  // 폰은 공유 창이 파일 저장의 확실한 길이다. 그 밖에는 내려받기
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare && navigator.canShare({ files:[file] })) {
    try { await navigator.share({ files:[file] }); } catch (e) { if (e.name === 'AbortError') return; throw e; }
  } else {
    const a = el('a', { href:URL.createObjectURL(file), download:file.name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }
  await fb.markBackup(today());
  setPriv('meta', 'lastBackup', today());
  renderWho();
  toast('파일로 저장했어요');
}
async function loadBackup(file) {
  const data = fb.parseBackup(await file.text());
  const count = (m) => Object.values(m || {}).filter((w) => !w.del).length;
  const linked = fb.syncStatus().on ? ' 내 구글 드라이브에 연결돼 있어서, 드라이브와 연결된 다른 기기의 기록도 이 파일대로 바뀌어요. 파일에 없는 책은 모든 기기에서 빠져요.' : '';
  if (!await ask(`지금 이 기기의 기록(${count(D.priv.works)}권)을 지우고 파일의 기록(${count(data.works)}권)으로 바꿀까요?${linked}`, '바꾸기')) return;
  await fb.replaceAll(data);
  D.priv = await fb.readPrivate();
  applyName(); renderWho(); refreshAll();
  toast('파일에서 불러왔어요');
}
function renderLocalTools(box) {
  const name = el('button', { className:'copy', type:'button', textContent:'이름 바꾸기' });
  name.onclick = openNameForm;
  const out = el('button', { className:'copy', type:'button', textContent:'파일로 저장' });
  out.onclick = () => saveBackup().catch((e) => { console.error(e); toast('저장하지 못했어요'); });
  const pick = el('input', { type:'file', accept:'.json,application/json', hidden:true });
  pick.onchange = () => { const f = pick.files[0]; pick.value = ''; if (f) loadBackup(f).catch((e) => { console.error(e); toast(e.userMsg || '불러오지 못했어요'); }); };
  const inn = el('button', { className:'copy', type:'button', textContent:'파일 불러오기' });
  inn.onclick = () => pick.click();
  const last = (D.priv.meta || {}).lastBackup, ss = fb.syncStatus();
  const drive = el('button', { className:`copy drive-btn${ss.err ? ' warn' : ''}`, type:'button', textContent:ss.on ? (ss.busy ? '드라이브 맞추는 중' : ss.err ? '드라이브 확인 필요' : '드라이브 연결됨') : '내 구글 드라이브 연결' });
  drive.onclick = openDriveForm;
  const state = ss.on ? (ss.err ? '드라이브와 못 맞춤 · 기록은 이 기기에 있어요' : ss.at ? `드라이브와 맞춤 ${whenText(ss.at)}` : '드라이브와 맞추는 중') : last ? `마지막 저장 ${last}` : '아직 파일로 저장 안 함';
  box.replaceChildren(el('span', { className:'me', textContent:state }), name, out, inn, drive, pick);
}
// 맞춘 때: 오늘이면 시각만
function whenText(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return '';
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return d.toDateString() === new Date().toDateString() ? hm : `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
}
/* ---------- 내 구글 드라이브 연결(범용판, 원하는 사람만) ---------- */
// 기록은 쓰는 사람이 만든 앱스크립트를 거쳐 그 사람 드라이브에만 간다. 이 책장을 만든 사람의 서버는 거치지 않는다
async function copyText(text, done) {
  try { await navigator.clipboard.writeText(text); toast(done); return true; }
  catch (e) { toast('복사하지 못했어요. 길게 눌러 직접 복사해 주세요'); return false; }
}
async function openDriveForm() {
  const ss = fb.syncStatus();
  if (ss.on) {
    const now = el('button', { className:'btn', type:'button', textContent:'지금 맞추기' });
    now.onclick = async () => { now.disabled = true; try { await fb.syncNow(); toast('드라이브와 맞췄어요'); } catch (e) { toast(e.userMsg || '맞추지 못했어요'); } now.disabled = false; openDriveForm(); };
    const share = el('button', { className:'btn ghost', type:'button', textContent:'다른 기기용 주소 복사' });
    share.onclick = async () => copyText(await fb.driveUrl(), '주소를 복사했어요. 다른 기기의 책장에 붙여 넣어 주세요');
    const off = el('button', { className:'copy danger', type:'button', textContent:'이 기기 연결 끊기' });
    off.onclick = async () => {
      if (!await ask('이 기기만 드라이브 연결을 끊을까요? 이 기기의 기록과 드라이브 파일은 둘 다 그대로 남아요.', '끊기')) return;
      await fb.disconnectDrive(); $('form').close(); renderWho(); toast('연결을 끊었어요');
    };
    showForm('내 구글 드라이브 연결', [
      el('p', { className:'drive-state' + (ss.err ? ' bad' : ''), textContent:ss.err || (ss.busy ? '지금 맞추는 중이에요.' : ss.at ? `${whenText(ss.at)}에 드라이브와 맞췄어요. 고치면 몇 초 뒤 알아서 올라가요.` : '아직 맞추지 못했어요.') }),
      el('p', { className:'sub', textContent:'다른 기기(폰·태블릿·PC)에서도 같은 책장을 쓰려면, 그 기기에서 이 책장을 열고 «내 구글 드라이브 연결» > «웹 앱 주소 붙여 넣기»에 아래 단추로 복사한 주소를 넣으세요. 주소가 열쇠라서, 아는 사람은 기록을 보고 바꿀 수도 있어요. 나에게만 보내 주세요.' }),
      el('div', { className:'actions drive-acts' }, share, now),
      el('p', { className:'note' }, off),
    ]);
    return;
  }
  const url = el('input', { type:'url', placeholder:'https://script.google.com/macros/s/…/exec', autocomplete:'off', spellcheck:false });
  url.setAttribute('inputmode', 'url');
  const code = el('button', { className:'copy', type:'button', textContent:'코드 복사' });
  code.onclick = async () => {
    code.disabled = true;
    try { const r = await fetch('drive-sync.gs', { cache:'no-cache' }); if (!r.ok) throw new Error(String(r.status)); await copyText(await r.text(), '코드를 복사했어요'); }
    catch (e) { console.error(e); toast('코드를 불러오지 못했어요. 인터넷을 확인해 주세요'); }
    code.disabled = false;
  };
  const step = (n, ...kids) => el('li', {}, ...kids);
  const guide = el('details', { className:'drive-guide', open:!matchMedia('(max-width: 599px)').matches }, // 폰은 두 번째 기기로 주소만 붙여 넣는 일이 많아 접어 둔다
    el('summary', { textContent:'처음 연결하기 (PC에서 5분쯤)' }),
    el('ol', { className:'drive-steps' },
      step(1, code, ' 단추로 연결 코드를 복사해요.'),
      step(2, el('a', { href:'https://script.new', target:'_blank', rel:'noopener', textContent:'새 앱스크립트 열기' }), ' (구글 로그인) → 있던 글을 모두 지우고 붙여 넣은 뒤 저장(Ctrl+S)해요.'),
      step(3, '오른쪽 위 ', el('b', { textContent:'배포 → 새 배포' }), ' → 톱니바퀴에서 ', el('b', { textContent:'웹 앱' }), '을 고르고, 실행 사용자 ', el('b', { textContent:'나' }), ', 액세스 권한 ', el('b', { textContent:'모든 사용자' }), ' → 배포.'),
      step(4, '권한을 물으면 ', el('b', { textContent:'액세스 승인 → 내 계정 → 고급 → 안전하지 않음으로 이동 → 허용' }), '. 내가 방금 만든 코드라 구글이 검사하지 않았다는 뜻이고, 드라이브 권한은 기록 파일을 내 드라이브에 저장하려고 묻는 거예요.'),
      step(5, '나온 ', el('b', { textContent:'웹 앱 주소' }), '(…/exec로 끝나요)를 복사해 아래에 붙여 넣어요.')),
    el('p', { className:'sub', textContent:'학교·회사 계정은 «모든 사용자»가 막혀 있을 수 있어요. 개인 gmail 계정으로 해 주세요.' }));
  showForm('내 구글 드라이브 연결', [
    el('p', { className:'sub', textContent:'여러 기기에서 같은 책장을 쓰고 싶을 때만 켜요. 기록은 내 구글 드라이브의 파일 «나의 책장 기록.json» 하나에 저장되고, 이 책장을 만든 사람에게는 가지 않아요. 연결해도 이 기기의 기록은 그대로 남아요.' }),
    guide,
    field('웹 앱 주소 붙여 넣기', url, '다른 기기에서 이미 연결했다면, 그 기기의 «다른 기기용 주소 복사»로 받은 주소만 넣으면 돼요. 두 기기의 기록은 합쳐져요.'),
  ], async () => {
    const before = list().length;
    const r = await fb.connectDrive(url.value);
    D.priv = await fb.readPrivate();
    applyName(); renderWho(); refreshAll();
    toast(r.had ? `연결했어요. 드라이브의 책 ${r.had}권과 이 기기 책 ${before}권을 합쳤어요` : '연결했어요. 이제 고치면 드라이브에도 저장돼요');
  }, '연결하기');
}
function renderWho() {
  const box = $('who');
  document.querySelectorAll('.owner-only').forEach((n) => { n.hidden = !S.owner; });
  syncFold();
  if (LOCAL) { renderLocalTools(box); return; }
  if (S.owner) {
    const out = el('button', { className:'copy', type:'button', textContent:'로그아웃' });
    out.onclick = async () => { if (!DEMO) await fb.signOutOwner(); leaveOwner(); };
    box.replaceChildren(el('span', { className:'me', textContent:DEMO ? '시험 화면' : '내 기록 보는 중' }), out);
  } else {
    const inBtn = el('button', { className:'copy', type:'button', textContent:'주인 로그인' });
    if (!DEMO) fb.warm();
    inBtn.onclick = async () => {
      inBtn.disabled = true;
      try {
        const u = await fb.signIn();
        if (u === 'redirect') return; // 구글 로그인 페이지로 넘어가는 중
        if (!u) toast('이 책장의 주인 계정이 아니에요');
        else await enterOwner(u);
      } catch (e) { if (e && e.code !== 'auth/popup-closed-by-user' && e.code !== 'auth/cancelled-popup-request') { console.error(e); toast('로그인하지 못했어요'); } }
      inBtn.disabled = false;
    };
    box.replaceChildren(inBtn);
  }
}
async function enterOwner(user) {
  S.user = user; S.owner = true;
  try { D.priv = DEMO ? await (await fetch('demo/private.json')).json() : await fb.readPrivate(); }
  catch (e) { console.error(e); S.owner = false; toast('내 기록을 불러오지 못했어요'); renderWho(); return; }
  renderWho(); refreshAll();
}
function leaveOwner() {
  S.hideUnknown = true;
  if ($('form').open) $('form').close();
  if ($('sheet').open) $('sheet').close();
  $('sheet-body').replaceChildren(); $('form-body').replaceChildren();
  S.owner = false; S.user = null; D.priv = {}; S.cur = null; S.onlyMe = false; S.lf = 'all'; S.lq = ''; S.lastWhere = ''; S.pastOpen = false; $('lq').value = '';
  if (S.kind !== 'book') S.kind = 'book';
  S.wq = ''; $('wq').value = '';
  if (S.view === 'library' || S.view === 'want') show('shelf');
  renderWho(); refreshAll();
}
function show(v, quiet) {
  if (((v === 'library' || v === 'want') && !S.owner) || (v === 'posts' && LOCAL)) return;
  if (S.view !== v) scrollTo(0, 0); // 메뉴가 위에 붙어 있어 내려온 채로 탭을 바꿀 수 있다. 새 화면은 처음부터 보여 준다
  S.view = v;
  VIEWS.forEach((x) => { $(`view-${x}`).hidden = x !== v; $(`tab-${x}`).setAttribute('aria-selected', x === v); });
  $('addBook').textContent = v === 'library' ? '+ 내 서재에 꽂기' : v === 'want' ? '+ 읽고 싶은 책' : '+ 책 추가';
  if (!quiet) { try { history.replaceState(null, '', `${location.pathname}${location.search}#${v}`); } catch (e) {} }
  if (v === 'shelf') balanceRacks(); // 숨은 동안 다시 그렸거나 창 폭이 바뀌었으면 폭을 못 쟀다. 보일 때 다시 잰다
  if (v === 'posts') watch('.rise');
  if (v === 'want') autoWantSpines();
  if (v === 'recap') { const c = document.querySelector('#wordMap[data-pending]'); if (c && !c.closest('.rfold-body[hidden]')) drawWordMap(c); else fitNet(); }
  renderJump();
}
VIEWS.forEach((v) => { $(`tab-${v}`).onclick = () => show(v); });
function route() {
  const h = location.hash;
  if (h.startsWith('#book/')) { let id = ''; try { id = decodeURIComponent(h.slice(6)); } catch (e) {} show('shelf', true); openBook(id); return; }
  if (VIEWS.map((v) => `#${v}`).includes(h)) show(h.slice(1), true);
}
window.addEventListener('hashchange', route);
$('q').addEventListener('input', (e) => { const had = !!S.q; S.q = e.target.value.trim(); if (S.q && !had) { S.prevKind = S.kind; S.kind = 'all'; } if (!S.q && had && S.prevKind) { S.kind = S.prevKind; S.prevKind = ''; } renderShelf(); });
$('pq').addEventListener('input', (e) => { S.pq = e.target.value.trim(); renderPosts(true); });
$('showUnknown').onclick = () => { S.hideUnknown = !S.hideUnknown; renderShelf(); setLede(); };
if ($('onlyMe')) $('onlyMe').onclick = () => { S.onlyMe = !S.onlyMe; S.kind = S.onlyMe ? 'all' : 'book'; renderShelf(); };
$('onlyIg').onclick = () => { S.onlyIg = !S.onlyIg; renderShelf(); };
$('foldFilters').onclick = () => toggleFold('filters');
$('foldTools').onclick = () => toggleFold('tools');
if ($('foldLibTools')) $('foldLibTools').onclick = () => toggleFold('lib');
syncFold();
$('lq').addEventListener('input', (e) => { S.lq = e.target.value.trim(); renderLibrary(); });
$('addMany').onclick = () => openManyForm();
$('wantMany').onclick = () => openWantMany();
$('addBook').onclick = () => (S.view === 'library' ? openLibForm(null) : S.view === 'want' ? openWantForm(null) : openBookForm(null));
$('wq').addEventListener('input', (e) => { S.wq = e.target.value.trim(); renderWant(); });
$('addPost').onclick = () => openPostForm();
$('form').addEventListener('click', (e) => { if (e.target === $('form')) $('form').close(); });
$('form').addEventListener('close', () => {
  popDlg('form');
  rehostToast();
});
function rehostToast() { if (!$('toast').hidden) ($('sheet').open ? $('sheet') : document.body).append($('toast')); } // 닫힌 창에 알림이 갇히지 않게

let toastT;
function toast(t) {
  const host = $('form').open ? $('form') : $('sheet').open ? $('sheet') : document.body;
  host.append($('toast')); $('toast').textContent = t; $('toast').hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { $('toast').hidden = true; }, 2200);
}
// «바꿨어요 · 되돌리기» 토스트(2026-11-15, 책 창 읽기 상태 단추). 5초 동안 보이고 되돌리기를 누르면 한 번만 부른다
function toastUndo(t, undo) {
  toast(t);
  const b = el('button', { className:'toast-undo', type:'button', textContent:'되돌리기' });
  b.onclick = async () => { b.disabled = true; $('toast').hidden = true; try { await undo(); } catch (e) { toast(e.userMsg || '되돌리지 못했어요'); } };
  $('toast').append(' · ', b);
  clearTimeout(toastT); toastT = setTimeout(() => { $('toast').hidden = true; }, 5000);
}
function copy(text) {
  const failMsg = () => toast('복사하지 못했어요');
  try { navigator.clipboard.writeText(text).then(() => toast('링크를 복사했어요'), failMsg); } catch (e) { failMsg(); }
}

// 다른 기기에서 고친 내용을 덮어쓰지 않게, 오래 비웠다 돌아오면 비공개 기록을 다시 읽는다
let hiddenAt = 0;
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (!S.owner || DEMO || Date.now() - hiddenAt < 3 * 60e3 || $('form').open) return;
  try { D.priv = await fb.readPrivate(); const open = $('sheet').open; refreshAll(); if (open) $('sheet').close(); } catch (e) { console.error(e); }
});

// 드라이브에서 다른 기기의 기록을 받았을 때. 양식을 쓰는 중이면 닫을 때 반영한다(쓰던 글이 사라지지 않게)
let drivePending = false;
async function applyDrive() {
  drivePending = false;
  D.priv = await fb.readPrivate();
  const open = $('sheet').open;
  applyName(); refreshAll();
  if (open) $('sheet').close();
}
function onDriveSync(ev) {
  if (!$('form').open) renderWho();
  if (ev !== 'pulled') return;
  if ($('form').open) { drivePending = true; return; }
  applyDrive().catch((e) => console.error(e));
}
$('form').addEventListener('close', () => { if (LOCAL) { renderWho(); if (drivePending) applyDrive().catch((e) => console.error(e)); } });

/* ---------- 시작 ---------- */
async function start() {
  if (LOCAL) {
    D.pub = { books:[], posts:[] };
    D.priv = await fb.readPrivate();
    S.owner = true; S.user = { uid:'local' };
    applyName(); renderWho(); refreshAll(); route();
    if (fb.isVolatile()) toast('이 창에서는 저장이 안 돼요. 창을 닫으면 기록이 사라져요');
    fb.onSync(onDriveSync);
    fb.initSync().catch((e) => console.error(e));
    return;
  }
  try {
    const r = await fetch('data/public.json', { cache:'no-cache' });
    if (!r.ok) throw new Error(String(r.status));
    D.pub = await r.json();
    // 블로그 글·책등 색은 없어도 책장은 열린다(색이 없으면 주제 색)
    const [blog, spines, y24] = await Promise.all([
      fetch('data/blog.json', { cache:'no-cache' }).then((x) => (x.ok ? x.json() : {})).then((x) => x.posts || []).catch(() => []),
      fetch('data/spines.json', { cache:'no-cache' }).then((x) => (x.ok ? x.json() : {})).then((x) => x.c || {}).catch(() => ({})),
      fetch('data/y24.json', { cache:'no-cache' }).then((x) => (x.ok ? x.json() : {})).catch(() => ({})),
    ]);
    D.blog = blog; D.spines = spines; D.y24 = y24.y || {}; D.y24miss = y24.miss || {};
  } catch (e) {
    console.error(e);
    const retry = el('button', { className:'btn', type:'button', textContent:'다시 불러오기' });
    retry.onclick = () => location.reload();
    $('lede').textContent = '';
    $('shelves').replaceChildren(el('div', { className:'empty' }, el('div', { textContent:'책장을 불러오지 못했어요. 인터넷 연결을 확인해 주세요.' }), retry));
    return;
  }
  renderWho(); refreshAll(); route();
  if (DEMO) { await enterOwner({ uid:'demo' }); route(); return; }
  const back = fb.takeIdToken();
  (back ? fb.finishRedirect(back).then((u) => { if (!u) toast('이 책장의 주인 계정이 아니에요'); }).catch((e) => { console.error(e); toast('로그인하지 못했어요'); }) : Promise.resolve())
    .then(() => fb.watchAuth((u) => { if (fb.isOwner(u) && !S.owner) enterOwner(u).then(route); else if (!u && S.owner) leaveOwner(); }))
    .catch((e) => console.error(e));
}
start();
