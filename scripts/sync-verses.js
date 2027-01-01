// 새벽설교 폴더를 읽어 verses-data.js(새벽묵상 구절+묵상문 목록)를 자동으로 갱신하고,
// 변경이 있으면 커밋 후 GitHub에 push합니다.
// 작업 스케줄러가 주기적으로 이 스크립트를 실행합니다. 수동 실행도 가능합니다: node scripts/sync-verses.js

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const SERMON_DIR = 'N:\\개인\\0.클로드 에이전트\\설교집\\새벽설교';
// 2026-12-08: 특별새벽기도회 기간에는 새벽설교 대신 특새 설교를 「오늘의 말씀」에 올린다(같은 날짜면 특새가 우선).
// 파일 이름: "YYYY-MM-DD, 특새 N일 제목.md". 본문 전체는 md 끝 "## 홈페이지 본문" 섹션(docx에는 안 들어감)에서,
// 묵상문은 설교 본문(첫 인용 블록 뒤 ~ "## 함께 기도합니다" 앞)과 기도 제목에서 가져온다.
// 단, md에 "## 홈페이지 요약" 섹션이 있으면 그 요약만 묵상문으로 쓴다.
const TUKSE_DIR = path.join(path.dirname(SERMON_DIR), '특별새벽기도회');
const TUKSE_FILENAME_RE = /^(\d{4}-\d{2}-\d{2}), 특새 (\d+)일 (.+)\.md$/;
const PROJECT_DIR = path.join(__dirname, '..');
const DATA_JS = path.join(PROJECT_DIR, 'verses-data.js');

// 2026-11-15부터 같은 날 "… 클로드.md"와 "… 재미나이.md" 두 편을 쓴다(사용자가 비교용으로 읽음).
// 홈페이지에는 클로드판만 올리고(제목 끝 " 클로드"는 뗀다), 재미나이판은 건너뛴다. 꼬리표 없는 예전 파일도 그대로 읽는다.
const FILENAME_RE = /^(\d{4}-\d{2}-\d{2}), (\d+)강 (?!.* 재미나이\.md$)(.+?)(?: 클로드)?\.md$/;
const BODY_LINE_RE = /^>\s*본문:\s*([^\s0-9][^\s]*)\s+(\d+):(\d+)/m;
const TAG_LINE_RE = /^>\s*새벽묵상:\s*([^\s0-9][^\s]*)\s+(\d+):(\d+)/m;
const VERSE_LINE_RE = /^(?:(\d+):)?(\d+)\.\s+(.+)$/gm;
const REFLECTION_SECTION_RE = /## 새벽묵상\s*\([^)]*\)\s*\n+([\s\S]*?)(?:\n---|\n## )/;

// "## 본문" 섹션의 번호 매김 줄들을 {chapter, verse, text} 목록으로 파싱한다.
// "N. 텍스트" 줄은 현재 장(章)을 따르고, "장:절. 텍스트" 줄은 장이 바뀔 때 등장한다.
function parseVerseList(sectionText, startChapter) {
  const list = [];
  let currentChapter = startChapter;
  let m;
  VERSE_LINE_RE.lastIndex = 0;
  while ((m = VERSE_LINE_RE.exec(sectionText))) {
    const [, chapterPart, versePart, text] = m;
    if (chapterPart) currentChapter = chapterPart;
    list.push({ chapter: currentChapter, verse: versePart, text: text.trim() });
  }
  return list;
}

const SUPERSCRIPT_DIGITS = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹' };
function toSuperscript(numStr) {
  return String(numStr).split('').map(c => SUPERSCRIPT_DIGITS[c] || c).join('');
}

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(line);
  fs.appendFileSync(path.join(__dirname, 'sync.log'), line + '\n');
}

function parseSermon(filePath, fileName) {
  const m = FILENAME_RE.exec(fileName);
  if (!m) return null;
  const [, date, gang, title] = m;

  const text = fs.readFileSync(filePath, 'utf8');

  const bodyMatch = BODY_LINE_RE.exec(text);
  if (!bodyMatch) {
    log(`경고: ${fileName} 에서 "> 본문:" 줄을 찾지 못함 — 건너뜀`);
    return null;
  }
  const [, book, startChapter, startVerse] = bodyMatch;

  const bodySectionIdx = text.indexOf('## 본문');
  const afterBody = bodySectionIdx >= 0 ? text.slice(bodySectionIdx) : text;
  // "## 본문" 섹션은 다음 "---" 구분선에서 끝난다 — 그 뒤(적용 질문/찬송가 등)의
  // 번호 매김 줄(1. 2. …)이 본문 절로 잘못 섞이지 않도록 여기서 자른다.
  const sectionEndMatch = /\n---/.exec(afterBody);
  const searchArea = sectionEndMatch ? afterBody.slice(0, sectionEndMatch.index) : afterBody;
  const verseList = parseVerseList(searchArea, startChapter);
  if (verseList.length === 0) {
    log(`경고: ${fileName} 에서 본문 구절 목록을 찾지 못함 — 건너뜀`);
    return null;
  }

  // "> 새벽묵상: 책 장:절" 태그가 있으면 그 구절을, 없으면 본문의 첫 절을 사용한다.
  const tagMatch = TAG_LINE_RE.exec(text);
  let chosen = null;
  if (tagMatch) {
    const [, , tagChapter, tagVerse] = tagMatch;
    chosen = verseList.find(v => v.chapter === tagChapter && v.verse === tagVerse);
    if (!chosen) {
      log(`경고: ${fileName} 의 "> 새벽묵상: ${tagChapter}:${tagVerse}" 태그와 일치하는 절을 본문에서 찾지 못함 — 첫 절로 대체`);
    }
  } else {
    log(`안내: ${fileName} 에 "> 새벽묵상:" 태그가 없어 본문 첫 절을 사용함 (더 나은 절을 고르려면 태그를 추가하세요)`);
  }
  if (!chosen) chosen = verseList[0];

  const reflectionMatch = REFLECTION_SECTION_RE.exec(text);
  const reflection = reflectionMatch ? reflectionMatch[1].trim() : '';
  if (!reflection) {
    log(`안내: ${fileName} 에 "## 새벽묵상 (700-800자 내외)" 섹션이 없어 묵상문 없이 게재됨`);
  }

  // 본문 전체(모든 절)를 절 번호(위첨자 숫자)와 함께 하나의 성구 텍스트로 합친다 — 상세페이지에서 보여주기 위함.
  const fullPassage = verseList
    .map((v, i) => {
      const chapterChanged = i > 0 && v.chapter !== verseList[i - 1].chapter;
      const label = chapterChanged ? `${toSuperscript(v.chapter)}:${toSuperscript(v.verse)}` : toSuperscript(v.verse);
      return `${label} ${v.text}`;
    })
    .join(' ');
  const lastVerse = verseList[verseList.length - 1];
  const fullRef = verseList.length > 1
    ? `${book} ${startChapter}:${startVerse}-${lastVerse.chapter !== startChapter ? lastVerse.chapter + ':' : ''}${lastVerse.verse}`
    : `${book} ${chosen.chapter}:${chosen.verse}`;

  return {
    date,
    series: `새벽설교 ${gang}강 · ${title}`,
    verse: chosen.text,
    ref: `${book} ${chosen.chapter}:${chosen.verse}`,
    reflection,
    fullPassage,
    fullRef
  };
}

// "## 홈페이지 요약" 섹션의 글을 묵상문 형식으로 돌려준다. 섹션이 없으면 null, 비어 있으면 ''.
function extractHomeSummary(lines) {
  const start = lines.findIndex(l => /^##\s+홈페이지 요약\s*$/.test(l));
  if (start < 0) return null;
  let end = lines.findIndex((l, k) => k > start && /^(##\s|---\s*$)/.test(l));
  if (end < 0) end = lines.length;
  return lines.slice(start + 1, end).join('\n')
    .replace(/^#{3,}\s+/gm, '').replace(/^-\s+/gm, '• ').replace(/\*\*/g, '')
    .replace(/\n{3,}/g, '\n\n').trim();
}

function parseTukse(filePath, fileName) {
  const m = TUKSE_FILENAME_RE.exec(fileName);
  if (!m) return null;
  const [, date, day, fileTitle] = m;
  const text = fs.readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n');
  // 제목은 md 첫 "# " 줄을 우선한다(2026-12-15: 2일 설교 제목이 바뀌어도 파일 이름은 그대로 둠).
  const h1 = /^#\s+(.+)$/m.exec(text);
  const title = h1 ? h1[1].trim() : fileTitle;

  const refMatch = /\*\*본문\*\*\s*(\S+)\s+(\d+):(\d+)/.exec(text);
  const homeIdx = text.indexOf('## 홈페이지 본문');
  if (!refMatch || homeIdx < 0) {
    log(`경고: ${fileName} 에 "**본문**" 줄이나 "## 홈페이지 본문" 섹션이 없음 — 건너뜀`);
    return null;
  }
  const [, book, chapter, startVerse] = refMatch;
  const verseList = parseVerseList(text.slice(homeIdx), chapter);
  if (verseList.length === 0) {
    log(`경고: ${fileName} 의 "## 홈페이지 본문"에서 절을 찾지 못함 — 건너뜀`);
    return null;
  }

  // 첫 인용 블록(> 절번호 …)의 절을 대표 구절로 쓴다.
  const lines = text.split('\n');
  const firstQuote = lines.findIndex(l => /^>\s*\d+\s/.test(l));
  // 2026-12-15 새 형식: 인용 블록에 본문 전체가 들어가므로 "## 홈페이지 본문" 안의 "대표 구절: N" 줄이 있으면 그것을 쓴다.
  const keyMark = /^대표 구절:\s*(\d+)/m.exec(text.slice(homeIdx));
  const keyNum = keyMark ? keyMark[1] : (firstQuote >= 0 ? /^>\s*(\d+)/.exec(lines[firstQuote])[1] : verseList[0].verse);
  const chosen = verseList.find(v => v.verse === keyNum) || verseList[0];

  // 설교 본문: 인용 블록이 끝난 뒤부터 "## 함께 기도합니다"·"## 추천 찬송"·"---" 가운데 먼저 나오는 것 앞까지
  // (2026-12-15 새 형식은 들어가며·번호 소제목·맺으며·묵상·나눔 질문까지 묵상문에 들어간다)
  let i = firstQuote >= 0 ? firstQuote : 0;
  while (i < lines.length && (lines[i].startsWith('>') || lines[i].trim() === '' || i === firstQuote)) i++;
  const prayIdx = lines.findIndex(l => /^## 함께 기도합니다/.test(l));
  const bodyEnd = lines.findIndex((l, k) => k > i && /^(---\s*$|## 함께 기도합니다|## 추천 찬송|## 검증 상태)/.test(l));
  // 2쪽판(2026-12-08)부터 설교 중간에 "## 소제목"이 있다 — 묵상문에는 "##" 표시 없이 소제목 글만 남긴다.
  const body = lines.slice(i, bodyEnd > 0 ? bodyEnd : undefined).join('\n')
    .replace(/^##\s+/gm, '').replace(/^-\s+/gm, '• ').replace(/\*\*/g, '').trim();
  let prayers = '';
  if (prayIdx >= 0) {
    const pl = [];
    for (let k = prayIdx + 1; k < lines.length && !/^(---|## )/.test(lines[k]); k++) {
      const pm = /^-\s+(.+)$/.exec(lines[k]);
      if (pm) pl.push('• ' + pm[1].trim());
    }
    if (pl.length) prayers = '\n\n함께 기도합니다\n' + pl.join('\n');
  }

  // 2026-12-15: md에 "## 홈페이지 요약" 섹션이 있으면 설교 전문 대신 그 요약을 묵상문으로 쓴다(기도 제목도 붙이지 않음).
  // 섹션은 다음 "## " 제목이나 "---" 줄 앞에서 끝난다. 요약 안의 소제목은 "### "로 쓰면 되고, 묵상문에는 글만 남는다.
  const summary = extractHomeSummary(lines);
  if (summary === '') log(`경고: ${fileName} 의 "## 홈페이지 요약" 섹션이 비어 있어 설교 전문을 씀`);

  const fullPassage = verseList.map(v => `${toSuperscript(v.verse)} ${v.text}`).join(' ');
  const last = verseList[verseList.length - 1];
  return {
    date,
    series: `송년 특별새벽기도회 ${day}일 · ${title}`,
    verse: chosen.text,
    ref: `${book} ${chapter}:${chosen.verse}`,
    reflection: summary || (body + prayers),
    fullPassage,
    fullRef: verseList.length > 1 ? `${book} ${chapter}:${startVerse}-${last.verse}` : `${book} ${chapter}:${chosen.verse}`
  };
}

function jsStringLiteral(s) {
  return '"' + String(s)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r\n/g, '\\n')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\n') + '"';
}

function buildDataFile(entries) {
  const lines = entries.map((e, i) => {
    const comma = i === entries.length - 1 ? '' : ',';
    return `  {date:${jsStringLiteral(e.date)}, series:${jsStringLiteral(e.series)}, verse:${jsStringLiteral(e.verse)}, ref:${jsStringLiteral(e.ref)}, reflection:${jsStringLiteral(e.reflection)}, fullPassage:${jsStringLiteral(e.fullPassage)}, fullRef:${jsStringLiteral(e.fullRef)}}${comma}`;
  });
  return '// 이 파일은 scripts/sync-verses.js가 새벽설교 폴더를 읽어 자동으로 재생성합니다. 손으로 고치지 마세요.\n'
    + 'var sermonVerses = [\n' + lines.join('\n') + '\n];\n';
}

// 2026-12-23: 2027년 설교부터 설교집의 "YYYY년" 폴더 안에 저장한다.
// 2027-01-02: 2026년 설교도 설교집의 "2026년" 폴더 안으로 옮겨져, 바로 아래의 옛 폴더가 없어도 연도 폴더를 읽는다.
// 옛 폴더와 연도 폴더를 모두 읽고, 같은 이름의 파일이 양쪽에 있으면 연도 폴더 것을 쓴다.
function listSermonDirs(baseDir) {
  const root = path.dirname(baseDir);
  if (!fs.existsSync(root)) return [];
  return [baseDir, ...fs.readdirSync(root).filter(d => /^\d{4}년$/.test(d)).sort()
    .map(d => path.join(root, d, path.basename(baseDir)))].filter(d => fs.existsSync(d));
}

function listSermonFiles(re, baseDir = SERMON_DIR) {
  const found = new Map();
  for (const dir of listSermonDirs(baseDir)) {
    for (const f of fs.readdirSync(dir)) if (re.test(f)) found.set(f, path.join(dir, f));
  }
  return [...found];
}

function main() {
  if (listSermonDirs(SERMON_DIR).length === 0) {
    log(`설교 폴더를 찾을 수 없음: ${SERMON_DIR} (N드라이브 연결 확인 필요) — 중단`);
    return;
  }

  const entries = [];
  for (const [f, filePath] of listSermonFiles(FILENAME_RE)) {
    const parsed = parseSermon(filePath, f);
    if (parsed) entries.push(parsed);
  }
  for (const [f, filePath] of listSermonFiles(TUKSE_FILENAME_RE, TUKSE_DIR)) {
    const parsed = parseTukse(filePath, f);
    if (!parsed) continue;
    const dup = entries.findIndex(e => e.date === parsed.date);
    if (dup >= 0) entries.splice(dup, 1);
    entries.push(parsed);
  }
  entries.sort((a, b) => a.date.localeCompare(b.date));

  if (entries.length === 0) {
    log('파싱된 새벽설교가 없음 — 중단');
    return;
  }

  const newData = buildDataFile(entries);
  const oldData = fs.existsSync(DATA_JS) ? fs.readFileSync(DATA_JS, 'utf8') : '';

  if (newData === oldData) {
    log(`변경 없음 (설교 ${entries.length}건, 최신: ${entries[entries.length - 1].date})`);
    return;
  }

  fs.writeFileSync(DATA_JS, newData, 'utf8');
  log(`verses-data.js 갱신 완료 (설교 ${entries.length}건, 최신: ${entries[entries.length - 1].date})`);

  try {
    const status = execFileSync('git', ['status', '--porcelain', 'verses-data.js'], { cwd: PROJECT_DIR }).toString();
    if (!status.trim()) {
      log('git 변경사항 없음');
      return;
    }
    execFileSync('git', ['add', 'verses-data.js'], { cwd: PROJECT_DIR });
    execFileSync('git', ['commit', '-m',
      `새벽묵상 자동 갱신 (${entries[entries.length - 1].date} 기준 ${entries.length}개 구절)\n\nCo-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>`
    ], { cwd: PROJECT_DIR });
    execFileSync('git', ['pull', '--rebase', '--autostash', '-q'], { cwd: PROJECT_DIR });
    execFileSync('git', ['push'], { cwd: PROJECT_DIR });
    log('git commit/push 완료');
  } catch (err) {
    log('git 처리 중 오류: ' + err.message);
  }
}

main();
