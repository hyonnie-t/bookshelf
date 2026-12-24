// 아이폰 위젯용 작은 공개 파일 data/widget.json (2026-12-25). public.json은 1.27MB라 위젯이 읽기엔 무겁다.
// 비공개 기록은 받지 않는다. 이미 공개되는 책(public.json의 books)·글 날짜만 보고 만들어서, 공개 화면에 없는 값은 나갈 길이 없다.
// 사용: tools/publish.js가 공개 반영 때 같이 쓴다. 따로 만들 때는 node tools/widget-data.js (public.json은 안 바뀜)
// 숫자·순서는 방문자 화면과 같다: 올해 권수 = 돌아보기 «해마다 읽은 책»(js/app.js readYear, 방문자는 books[].y), 순서 = 책장 «최근부터»(js/app.js md)
const fs = require('fs'), path = require('path');
const READING_MAX = 3;

function widgetData(pub, blogPosts = []) {
  const moved = pub.moved || {};
  const movedTo = (id) => { let n = 0; while (moved[id] && n++ < 9) id = moved[id]; return id; };
  const postDays = new Map();
  [...(pub.posts || []), ...blogPosts].forEach((p) => new Set((p.w || []).map(movedTo)).forEach((id) => { if (!postDays.has(id)) postDays.set(id, []); postDays.get(id).push(p.d); }));
  const inYear = (days, y) => days.filter((d) => d && d.length >= 7 && d.slice(0, 4) === y).sort()[0];
  const yearOf = (b) => b.y || ([...(postDays.get(b.id) || [])].filter(Boolean).sort()[0] || '').slice(0, 4); // 연도가 비면 처음 쓴 글의 해(js/app.js rebuild)
  const dayOf = (b) => inYear([b.fd], yearOf(b)) || inYear(postDays.get(b.id) || [], yearOf(b)) || b.fd || '';
  const newest = (list) => list.map((b) => [yearOf(b) + ' ' + dayOf(b), b]).sort((a, b) => b[0].localeCompare(a[0])).map(([, b]) => b);
  const slim = (b) => ({ id:b.id, t:b.t, a:b.a || '' }); // id는 책 창 주소(#book/id)에 쓴다
  const books = (pub.books || []).filter((b) => b.k === 'book' && b.t);
  const done = books.filter((b) => !b.st); // 읽는 중('reading')·안 읽음('not')은 읽은 권수에서 뺀다
  const year = pub.at.slice(0, 4);
  const last = newest(done)[0];
  return { at:pub.at, year:+year, count:done.filter((b) => yearOf(b) === year).length, reading:newest(books.filter((b) => b.st === 'reading')).slice(0, READING_MAX).map(slim), last:last ? slim(last) : null };
}

function writeWidget(dataDir, pub, blogPosts) {
  const data = widgetData(pub, blogPosts);
  fs.writeFileSync(path.join(dataDir, 'widget.json'), JSON.stringify(data) + '\n');
  return data;
}

module.exports = { widgetData, writeWidget };

if (require.main === module) {
  const dir = path.join(__dirname, '..', 'data'), read = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  console.log(writeWidget(dir, read('public.json'), read('blog.json').posts));
}
