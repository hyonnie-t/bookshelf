// 위젯용 공개 파일 시험(2026-12-25): publish.js가 data/widget.json을 같이 쓰고, 공개 화면에 있는 값만 들어가는지. 가짜 데이터만 쓴다.
// 사용: node tools/test-widget-data.js
const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert'), { execFileSync } = require('child_process');
const REPO = path.join(__dirname, '..');
const { widgetData } = require('./widget-data.js');
let passed = 0;
const ok = (name, fn) => { fn(); passed++; console.log('  통과', name); };
const book = (id, y, fd, more) => ({ id, t:'제목 ' + id, a:'저자 ' + id, k:'book', th:[], y, fd, ...more });
const KEYS = ['at', 'year', 'count', 'reading', 'last'];

const pub = { at:'2026-12-25', books:[
  book('a', '2026', '2026-03-01'), book('b', '2026', '2026-11-02'), book('c', '2025', '2025-12-31'), book('d', '2026', '2026'),
  book('n', '2026', '2026-12-20', { st:'not' }), book('f', '2026', '2026-12-21', { k:'film' }), book('u', '2026', '2026-12-22', { t:'' }),
  ...['2026-01-01', '2026-05-05', '2024-01-01', '2026-09-09'].map((d, i) => book('r' + i, d.slice(0, 4), d, { st:'reading', p:'출판사' })),
], posts:[], moved:{ old:'d' } };
ok('올해 읽은 권수: 읽는 중·안 읽음·영화·다른 해·제목 없는 책은 뺀다', () => { const w = widgetData(pub); assert.strictEqual(w.count, 3); assert.strictEqual(w.year, 2026); assert.strictEqual(w.at, '2026-12-25'); });
ok('읽는 중은 최근 것부터 3권, 제목·저자·id만', () => assert.deepStrictEqual(widgetData(pub).reading, ['r3', 'r1', 'r0'].map((id) => ({ id, t:'제목 ' + id, a:'저자 ' + id }))));
ok('최근 다 읽은 책 1권', () => assert.strictEqual(widgetData(pub).last.id, 'b'));
ok('날짜가 연도뿐인 책은 그해 글 날짜로 본다(합친 책의 글도, 블로그 글도)', () => {
  assert.strictEqual(widgetData({ ...pub, posts:[{ c:'p', d:'2026-12-01', w:['old'] }] }).last.id, 'd');
  assert.strictEqual(widgetData(pub, [{ c:'q', d:'2026-12-01', w:['d'] }]).last.id, 'd');
});
ok('연도가 비면 처음 쓴 글의 해로 세고, 순서는 책장처럼 연도가 먼저다', () => {
  const w = widgetData({ at:'2026-12-25', books:[book('e', '', ''), book('g', '2025', '2026-05-01')], posts:[{ c:'p', d:'2026-02-01', w:['e'] }] });
  assert.strictEqual(w.count, 1);
  assert.strictEqual(w.last.id, 'e');
});
ok('책이 없으면 0권·빈 목록·null', () => assert.deepStrictEqual(widgetData({ at:'2027-01-01', books:[], posts:[] }), { at:'2027-01-01', year:2027, count:0, reading:[], last:null }));

// 공개 반영을 임시 사본에서 끝까지 돌린다
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'widget-'));
fs.mkdirSync(path.join(tmp, 'tools'));
fs.mkdirSync(path.join(tmp, 'data'));
['publish.js', 'widget-data.js'].forEach((f) => fs.copyFileSync(path.join(REPO, 'tools', f), path.join(tmp, 'tools', f)));
fs.writeFileSync(path.join(tmp, 'data/blog.json'), '{"posts":[]}');
fs.writeFileSync(path.join(tmp, 'data/public.json'), JSON.stringify({ at:'2026-01-01', books:[], posts:[] }));
const HIDE = '숨길글ZQX', ONLY = '나만보기책ZQX';
fs.writeFileSync(path.join(tmp, 'priv.json'), JSON.stringify({ meta:{ linePub:true }, works:{
  b1:{ t:'다 읽은 책', a:'저자', k:'book', known:true, th:[], y:'2026', fd:'2026-02-01', recs:[{ d:'2026-02-01', r:4.5, l:HIDE, b:HIDE, pub:true }], notes:[{ d:'2026-02-02', b:HIDE, pub:true }] },
  b2:{ t:'읽는 책', a:'저자', k:'book', known:true, th:[], y:'2026', fd:'2026-02-03', only:false, unread:true, recs:[{ d:'2026-02-03', st:'unread', l:HIDE }] },
  b3:{ t:ONLY, a:'저자', k:'book', known:true, th:[], only:true, y:'2026', fd:'2026-03-01', recs:[{ d:'2026-03-01' }] },
} }));
execFileSync(process.execPath, [path.join(tmp, 'tools/publish.js'), path.join(tmp, 'priv.json')], { cwd:tmp, encoding:'utf8' });
const text = fs.readFileSync(path.join(tmp, 'data/widget.json'), 'utf8'), out = JSON.parse(text);
const pubText = fs.readFileSync(path.join(tmp, 'data/public.json'), 'utf8');
ok('publish.js가 widget.json을 같이 쓴다', () => {
  assert.deepStrictEqual(out.reading, [{ id:'b2', t:'읽는 책', a:'저자' }]);
  assert.deepStrictEqual(out.last, { id:'b1', t:'다 읽은 책', a:'저자' });
  assert.strictEqual(out.at, JSON.parse(pubText).at);
});
ok('한 줄 평·글·나만 보기 책은 공개로 켠 글이라도 안 들어간다', () => { assert(pubText.includes(HIDE)); assert(!text.includes(HIDE) && !text.includes(ONLY)); assert.deepStrictEqual(Object.keys(out), KEYS); });
fs.rmSync(tmp, { recursive:true, force:true });

const real = fs.readFileSync(path.join(REPO, 'data/widget.json'), 'utf8');
ok('레포의 widget.json은 4KB보다 작고 정한 칸만 있다', () => {
  const w = JSON.parse(real);
  assert(Buffer.byteLength(real) < 4096);
  assert.deepStrictEqual(Object.keys(w), KEYS);
  [...w.reading, w.last].filter(Boolean).forEach((b) => assert.deepStrictEqual(Object.keys(b), ['id', 't', 'a']));
});
console.log(`${passed}개 통과`);
