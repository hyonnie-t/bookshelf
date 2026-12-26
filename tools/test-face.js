// 표지로 세우기 works/{id}.face(2026-12-26): 공개 반영이 직접 고른 true·false만 옮기고, 합치기·되돌리기가 남는 칸 값을 지키는지
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const { execFileSync } = require('child_process');
const REPO = path.join(__dirname, '..');
(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'face-'));
  try {
    ['tools', 'data'].forEach((d) => fs.mkdirSync(path.join(tmp, d)));
    ['publish.js', 'widget-data.js'].forEach((f) => fs.copyFileSync(path.join(REPO, 'tools', f), path.join(tmp, 'tools', f)));
    fs.writeFileSync(path.join(tmp, 'data/public.json'), JSON.stringify({ at:'2026-01-01', books:[], posts:[] }));
    fs.writeFileSync(path.join(tmp, 'data/blog.json'), JSON.stringify({ posts:[] }));
    const w = (face) => ({ t:'책 ' + face, a:'저자', k:'book', known:true, th:[], recs:[{ d:'2026-01-02' }], notes:[], ...(face === undefined ? {} : { face }) });
    fs.writeFileSync(path.join(tmp, 'priv.json'), JSON.stringify({ works:{ on:w(true), off:w(false), auto:w(undefined), odd:w('x') } }));
    execFileSync('node', [path.join(tmp, 'tools/publish.js'), path.join(tmp, 'priv.json')], { stdio:'pipe' });
    const by = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(tmp, 'data/public.json'), 'utf8')).books.map((b) => [b.id, b]));
    assert.strictEqual(by.on.face, true); assert.strictEqual(by.off.face, false);
    assert.ok(by.auto && !('face' in by.auto)); assert.ok(by.odd && !('face' in by.odd));
    const M = await import('data:text/javascript;base64,' + fs.readFileSync(path.join(REPO, 'js/merge.js')).toString('base64'));
    const keep = { id:'k', t:'가', recs:[], notes:[], marks:[], archived:[], th:[], known:true, face:true }, drop = { ...keep, id:'d', face:false };
    const { next, gone } = M.mergePlan(keep, drop, {});
    assert.strictEqual(next.face, true);
    const u = M.undoPlan(gone, next, 'd');
    assert.strictEqual(u.next.face, true); assert.strictEqual(u.back.face, false);
    const auto = { ...keep }; delete auto.face;
    const m = M.mergePlan(auto, { ...drop, face:true }, {});
    assert.strictEqual(m.next.face, true); // 자동인 칸은 빠지는 칸의 값을 잇는다
    const v = M.undoPlan(m.gone, m.next, 'd');
    assert.ok(!('face' in v.next)); assert.strictEqual(v.back.face, true);
    console.log('표지로 세우기 시험 10개 통과');
  } finally { fs.rmSync(tmp, { recursive:true, force:true }); }
})().catch((e) => { console.error(e); process.exit(1); });
