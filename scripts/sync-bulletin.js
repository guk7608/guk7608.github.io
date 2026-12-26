// 주보 게시판(bulletin.html) 동기화 — 매 주일 오전 11시(한국 시간)가 지난 주보만 게시한다.
//  - 주보 원본: N:\개인\0.주보\YYYY년\YYYY-MM-DD.hwpx (PDF가 없거나 hwpx보다 오래되었으면 한글로 PDF를 새로 만든다)
//  - 디자인 주보: N:\개인\0.클로드 에이전트\주보\YYYY-MM-DD, 디자인 주보.pdf 가 hwpx보다 새로우면 이것을 올린다. 오래되었으면 한글 주보 PDF를 올린다.
//  - 말씀노트 해답: N:\개인\0.클로드 에이전트\주보\YYYY-MM-DD, 말씀노트 해답.md
//  - 결과: bulletins/YYYY-MM-DD.pdf, bulletin-data.js → 변경이 있으면 커밋 후 GitHub에 push
// 한 번 게시한 PDF는 원본 PDF가 지워져도(수요일 밤 자동 삭제) 저장소에 그대로 남는다.
// Windows 작업 스케줄러 「성광홈페이지_주보게시」가 매주 주일 11:00·11:30·12:00에 실행한다. 수동: node scripts/sync-bulletin.js
// 시험용: node scripts/sync-bulletin.js --now 2026-11-29T11:00 (게시 기준 시각을 바꿔 실행, 커밋하지 않음)

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const BULLETIN_ROOT = 'N:\\개인\\0.주보';
const ANSWER_DIR = 'N:\\개인\\0.클로드 에이전트\\주보';
const PROJECT_DIR = path.join(__dirname, '..');
const OUT_DIR = path.join(PROJECT_DIR, 'bulletins');
const DATA_JS = path.join(PROJECT_DIR, 'bulletin-data.js');
const FIRST_DATE = '2026-11-29'; // 게시판을 연 날(이전 주보는 올리지 않음)
const DESIGN_FROM = '2026-12-27'; // 이 날짜부터 디자인 주보 PDF를 먼저 쓴다(2026-12-27 목사님 지시)
const PUBLISH_HOUR = 11;

const argNow = process.argv.indexOf('--now');
const NOW = argNow > 0 ? new Date(process.argv[argNow + 1]) : new Date();
const DRY = argNow > 0;

function log(msg) {
  const line = `[${new Date().toISOString()}] [주보] ${msg}`;
  console.log(line);
  if (!DRY) fs.appendFileSync(path.join(__dirname, 'sync.log'), line + '\n');
}

function js(s) {
  return '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r\n|\n|\r/g, '\\n') + '"';
}

// 해답 md: "> 절기: …", "> 호수: …", "> 설교: …" 머리말과 "## 번호 / 문항: … / 해답: …(여러 줄 가능)"
function parseAnswers(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const meta = {};
  for (const m of text.matchAll(/^>\s*(절기|호수|설교):\s*(.+)$/gm)) meta[m[1]] = m[2].trim();
  const items = [];
  for (const block of text.split(/^##\s+/m).slice(1)) {
    const q = /^문항:\s*([\s\S]*?)\n해답:/m.exec(block);
    const a = /^해답:\s*([\s\S]*)$/m.exec(block);
    if (q && a) items.push({ q: q[1].trim(), a: a[1].trim() });
  }
  return { meta, items };
}

function publishTime(date) {
  return new Date(`${date}T${String(PUBLISH_HOUR).padStart(2, '0')}:00:00+09:00`);
}

function main() {
  if (!fs.existsSync(BULLETIN_ROOT)) { log(`주보 폴더를 찾을 수 없음: ${BULLETIN_ROOT} (N드라이브 연결 확인 필요) — 중단`); return; }
  if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });

  // 이미 게시한 항목은 원본이 사라져도 유지한다.
  const entries = new Map();
  const old = fs.existsSync(DATA_JS) ? fs.readFileSync(DATA_JS, 'utf8') : '';
  const m = /var bulletins = (\[[\s\S]*\]);/.exec(old);
  if (m) for (const e of JSON.parse(m[1])) entries.set(e.date, e);

  const years = fs.readdirSync(BULLETIN_ROOT).filter(d => /^\d{4}년$/.test(d));
  for (const y of years) {
    for (const f of fs.readdirSync(path.join(BULLETIN_ROOT, y))) {
      const fm = /^(\d{4}-\d{2}-\d{2})\.hwpx$/.exec(f);
      if (!fm) continue;
      const date = fm[1];
      if (date < FIRST_DATE || NOW < publishTime(date)) continue; // 주일 11시 전에는 올리지 않음
      const hwpx = path.join(BULLETIN_ROOT, y, f);
      const pdf = path.join(BULLETIN_ROOT, y, `${date}.pdf`);
      const out = path.join(OUT_DIR, `${date}.pdf`);
      const hwpxTime = fs.statSync(hwpx).mtimeMs;
      const design = path.join(ANSWER_DIR, `${date}, 디자인 주보.pdf`);
      const hasDesign = date >= DESIGN_FROM && fs.existsSync(design);
      const useDesign = hasDesign && fs.statSync(design).mtimeMs >= hwpxTime;
      if (hasDesign && !useDesign) log(`경고: ${date} 디자인 주보가 한글 주보보다 오래됨 — 한글 주보 PDF를 씀`);
      if (useDesign) {
        if (!fs.existsSync(out) || !fs.readFileSync(out).equals(fs.readFileSync(design))) {
          log(`${date} 디자인 주보 PDF를 씀`);
          if (!DRY) fs.copyFileSync(design, out);
        }
      // 저장소 PDF가 hwpx보다 새로우면 그대로 둔다.
      } else if (!fs.existsSync(out) || fs.statSync(out).mtimeMs < hwpxTime) {
        if (!fs.existsSync(pdf) || fs.statSync(pdf).mtimeMs < hwpxTime) {
          log(`${date} PDF를 한글로 새로 만듦`);
          try {
            const r = execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
              path.join(__dirname, 'export-bulletin-pdf.ps1'), '-Hwpx', hwpx, '-Pdf', pdf]).toString().trim();
            log(`  ${r}`);
          } catch (err) { log(`  PDF 만들기 실패: ${err.message}`); }
        }
        if (fs.existsSync(pdf) && fs.statSync(pdf).mtimeMs >= hwpxTime - 1000) {
          if (!DRY) fs.copyFileSync(pdf, out);
        } else if (!fs.existsSync(out)) { log(`${date} PDF가 없어 건너뜀`); continue; }
      }
      const ansFile = path.join(ANSWER_DIR, `${date}, 말씀노트 해답.md`);
      const ans = fs.existsSync(ansFile) ? parseAnswers(ansFile) : { meta: {}, items: [] };
      if (!ans.items.length) log(`경고: ${date} 말씀노트 해답 파일이 없거나 비어 있음 (${ansFile})`);
      const prev = entries.get(date) || {};
      entries.set(date, {
        date,
        season: ans.meta['절기'] || prev.season || '',
        issue: ans.meta['호수'] || prev.issue || '',
        sermon: ans.meta['설교'] || prev.sermon || '',
        pdf: `bulletins/${date}.pdf`,
        notes: ans.items.length ? ans.items : (prev.notes || [])
      });
    }
  }

  const list = [...entries.values()].sort((a, b) => b.date.localeCompare(a.date));
  const body = '// 이 파일은 scripts/sync-bulletin.js가 자동으로 만듭니다. 손으로 고치지 마세요.\n'
    + 'var bulletins = ' + JSON.stringify(list, null, 1) + ';\n';
  const changed = body !== old;
  log(`게시 주보 ${list.length}건 (최신: ${list[0] ? list[0].date : '없음'}, 변경: ${changed ? '있음' : '없음'})`);
  if (DRY) { console.log(JSON.stringify(list.map(e => [e.date, e.notes.length]))); return; }
  if (changed) fs.writeFileSync(DATA_JS, body, 'utf8');

  try {
    execFileSync('git', ['add', 'bulletin-data.js', 'bulletins'], { cwd: PROJECT_DIR });
    const status = execFileSync('git', ['status', '--porcelain', 'bulletin-data.js', 'bulletins'], { cwd: PROJECT_DIR }).toString();
    if (!status.trim()) { log('git 변경사항 없음'); return; }
    execFileSync('git', ['commit', '-m', `주보 게시판 자동 갱신 (${list[0].date})\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`,
      '--', 'bulletin-data.js', 'bulletins'], { cwd: PROJECT_DIR });
    execFileSync('git', ['pull', '--rebase', '--autostash', '-q'], { cwd: PROJECT_DIR });
    execFileSync('git', ['push'], { cwd: PROJECT_DIR });
    log('git commit/push 완료');
  } catch (err) {
    log('git 처리 중 오류: ' + err.message);
  }
}

main();
