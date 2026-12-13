'use strict';
let S = null;               // server state
let cardIdx = 0;
let flipped = false;
let filter = 'all';
let wordbookScope = 'level'; // level：只看目前程度；all：全部程度
let wordbookPage = 0, reviewPage = 0;
const PAGE_SIZE = 50;
const BATCH_SIZE = 20;      // 今日單字每批 20 個，數字鍵跳字
function paginate(words, page) {
  const pages = Math.max(1, Math.ceil(words.length / PAGE_SIZE));
  const p = Math.min(Math.max(0, page), pages - 1);
  return {slice: words.slice(p * PAGE_SIZE, (p + 1) * PAGE_SIZE), page: p, pages};
}
function renderPager(el, total, page, pages, onPage) {
  if (!el) return;
  el.innerHTML = total > PAGE_SIZE
    ? `<button type="button" class="btn ghost small" data-pg="-1" ${page === 0 ? 'disabled' : ''}>上一頁</button>
       <span class="muted">第 ${page + 1} / ${pages} 頁・共 ${total} 個</span>
       <button type="button" class="btn ghost small" data-pg="1" ${page >= pages - 1 ? 'disabled' : ''}>下一頁</button>`
    : '';
  el.querySelectorAll('[data-pg]').forEach(b => b.addEventListener('click', () => onPage(page + (+b.dataset.pg))));
}
let calCursor = new Date(); calCursor.setDate(1);
let quiz = null;
const lookupCache = {};
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g,
  c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const POS_ZH = {noun:'名詞', verb:'動詞', adjective:'形容詞', adverb:'副詞',
  preposition:'介系詞', pronoun:'代名詞', conjunction:'連接詞'};
const posZh = p => POS_ZH[p] || p || '';
const statusLabel = s => s === 'known' ? '已記住' : s === 'learning' ? '還不熟' : '未學';
function dateLabel(iso) {
  if (!iso) return '';
  const d = new Date(iso + 'T00:00:00');
  const wd = ['星期日','星期一','星期二','星期三','星期四','星期五','星期六'][d.getDay()];
  return `${d.getMonth() + 1}月${d.getDate()}日 ${wd}`;
}

/* 網頁版：不連伺服器，改呼叫同一頁裡的 Backend（backend.js），
   資料存在這個瀏覽器。介面沿用 /api/... 路徑，畫面程式不用大改。 */
async function api(path, body) {
  try {
    const data = await Backend.handle(path,
      body === undefined ? undefined : JSON.parse(JSON.stringify(body)));
    return JSON.parse(JSON.stringify(data));
  } catch (e) {
    if (e instanceof Backend.UserError) throw e;
    console.error(e);
    throw new Error('發生錯誤：' + (e && e.message ? e.message : e));
  }
}

/* ---------------- 發音：優先本機英文語音，離線可唸 ---------------- */
function speak(text) {
  if (!text || !('speechSynthesis' in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'en-US';
  u.rate = S ? S.settings.speechRate : 1;
  const voices = speechSynthesis.getVoices().filter(v => v.lang.startsWith('en'));
  u.voice = voices.find(v => v.localService && v.lang === 'en-US')
         || voices.find(v => v.localService) || voices[0] || null;
  speechSynthesis.speak(u);
}
if ('speechSynthesis' in window && speechSynthesis.onvoiceschanged !== undefined) {
  speechSynthesis.onvoiceschanged = () => {};
}
/* 切換單字（數字鍵跳字／左右箭頭／上一批下一批）後自動唸出該單字，
   用保存的發音速度與本機語音（speak 內處理）。一般模式與全部複習
   三模式共用同一條路徑，只唸一次。 */
function speakCurrentWord() {
  const w = S && S.todayWords[cardIdx];
  if (w) speak(w.word);
}
function goToCard(idx, opts = {}) {
  if (!S || !S.todayWords.length) return;
  const target = Math.min(Math.max(0, idx), S.todayWords.length - 1);
  const changed = target !== cardIdx;
  cardIdx = target; flipped = false; renderCard();
  // 數字鍵是明確點選，點目前這張也唸；箭頭到邊界沒切換就不唸
  if (changed || opts.speakSame) speakCurrentWord();
}

/* ---------------- 例句逐字 ---------------- */
function exampleHTML(w) {
  if (!w.example) return '<p class="muted">（例句查無，連網補查後會補上）</p>';
  const tokens = w.example.split(/(\s+)/).map(part => {
    const m = part.match(/^([^A-Za-z]*)([A-Za-z][A-Za-z'-]*)([^A-Za-z]*)$/);
    if (!m) return esc(part);
    return `${esc(m[1])}<span class="token" data-token="${esc(m[2])}">${esc(m[2])}</span>${esc(m[3])}`;
  }).join('');
  return `<p class="example">“${tokens}”</p>
          <div class="lookup-pill"></div>
          ${w.exampleZh ? `<p class="example-zh">${esc(w.exampleZh)}</p>` : ''}`;
}
function bindExample(container, mainWord) {
  const pill = container.querySelector('.lookup-pill');
  let timer = null;
  container.querySelectorAll('.token').forEach(tok => {
    const activate = async () => {
      container.querySelectorAll('.token').forEach(t => t.classList.remove('active'));
      tok.classList.add('active');
      const raw = tok.dataset.token;
      speak(raw);
      let info;
      if (mainWord && raw.toLowerCase() === mainWord.word.toLowerCase()) {
        // 例句裡的主單字直接用主單字卡音標，確保一致
        info = {ipa: mainWord.ipa, meaning: mainWord.meaning};
      } else if (lookupCache[raw.toLowerCase()]) {
        info = lookupCache[raw.toLowerCase()];
      } else {
        info = await api('/api/lookup?word=' + encodeURIComponent(raw))
          .catch(() => ({ipa: null, meaning: null}));
        lookupCache[raw.toLowerCase()] = info;
      }
      if (pill) pill.innerHTML = `<span class="pill"><span class="p-word">${esc(raw)}</span>` +
        `<span class="p-ipa">${esc(info.ipa || '查無音標')}</span>` +
        `<span class="zh-meaning">${esc(info.meaning || '查無中文意思')}</span></span>`;
    };
    tok.addEventListener('mouseenter', () => {
      clearTimeout(timer); timer = setTimeout(activate, 280);
    });
    tok.addEventListener('mouseleave', () => clearTimeout(timer));
    tok.addEventListener('click', e => { e.stopPropagation(); activate(); });
  });
}

/* 「加入自選」按鈕：已在自選就顯示已加入 */
function customBtnHTML(w, small) {
  const cls = 'btn ghost' + (small ? ' small' : '') + ' add-custom-btn';
  return w.custom
    ? `<button type="button" class="${cls}" disabled>✓ 已在自選</button>`
    : `<button type="button" class="${cls}" data-act="add-custom">＋ 加入自選</button>`;
}
async function addToCustom(w) {
  const r = await api('/api/wordbook/add', {word: w.word});
  const keep = cardIdx;
  S = r.state; cardIdx = keep; render();
  return r.message;
}

/* ---------------- 渲染 ---------------- */
function render() {
  document.body.classList.toggle('light', S.settings.themeMode === 'light');
  $('theme-toggle').textContent = S.settings.themeMode === 'light' ? '☾' : '☀';
  $('today-label').textContent = S.todayLabel;
  $('today-theme').textContent = S.theme;
  renderSettings(); renderCard(); renderQuizStart(); renderCalendar();
  renderReview(); renderWordbook(); renderBankCounts();
}

const REVIEW_MODES = [
  ['wordbook_all', '複習單字本全部單字', () => `單字本共 ${S.words.length} 個`],
  ['level_all', '今天把這個程度的單字全部學完',
   () => `${(S.levels.find(l => l.key === S.settings.level) || {}).label || ''}字庫共 ${S.bankCounts[S.settings.level] || 0} 個`],
  ['learning_all', '複習全部還不熟的單字',
   () => `還不熟共 ${S.words.filter(w => w.status === 'learning').length} 個`],
];
function modeText() {
  const total = S.todayWords.length;
  if (S.settings.dailyMode === 'normal')
    return `目前模式：一般模式・每天 ${S.settings.dailyCount} 個（今天共 ${total} 個）`;
  const found = REVIEW_MODES.find(([k]) => k === S.settings.dailyMode);
  return `目前模式：全部複習・${found ? found[1] : ''}（今天共 ${total} 個）`;
}
function renderSettings() {
  $('level-grid').innerHTML = S.levels.map(lv =>
    `<button type="button" class="level-btn ${S.settings.level === lv.key ? 'selected' : ''}"
       data-level="${lv.key}"><span class="lv-name">${esc(lv.label)}</span>
       <span class="lv-desc">${esc(lv.desc)}</span></button>`).join('');
  $('level-grid').querySelectorAll('.level-btn').forEach(b =>
    b.addEventListener('click', () =>
      saveSettings(b.dataset.level, S.settings.dailyCount, S.settings.dailyMode)));
  const normal = S.settings.dailyMode === 'normal';
  $('count-row').innerHTML = [3, 5, 8, 10].map(n =>
    `<button type="button" class="count-btn ${normal && S.settings.dailyCount === n ? 'selected' : ''}"
       data-count="${n}">${n}</button>`).join('');
  $('count-row').querySelectorAll('.count-btn').forEach(b =>
    b.addEventListener('click', () => saveSettings(S.settings.level, +b.dataset.count, 'normal')));
  const custom = $('custom-count');
  if (document.activeElement !== custom) custom.value = S.settings.dailyCount;
  $('review-mode-grid').innerHTML = REVIEW_MODES.map(([key, label, desc]) =>
    `<button type="button" class="level-btn ${S.settings.dailyMode === key ? 'selected' : ''}"
       data-mode="${key}"><span class="lv-name">${esc(label)}</span>
       <span class="lv-desc">${esc(desc())}</span></button>`).join('');
  $('review-mode-grid').querySelectorAll('[data-mode]').forEach(b =>
    b.addEventListener('click', () =>
      saveSettings(S.settings.level, S.settings.dailyCount, b.dataset.mode)));
  $('mode-note').textContent = modeText();
}
async function saveSettings(level, count, mode) {
  try {
    S = await api('/api/settings', {level, dailyCount: count, dailyMode: mode});
    cardIdx = 0; flipped = false; render();
  } catch (e) { alert(e.message); }
}
function saveCustomCount() {
  const raw = $('custom-count').value.trim();
  const n = Number(raw);
  if (!/^[0-9]+$/.test(raw) || !Number.isInteger(n) || n < 1 || n > 100) {
    $('custom-count-msg').textContent = '自訂數量請填 1–100 的整數。';
    return;
  }
  $('custom-count-msg').textContent = '';
  saveSettings(S.settings.level, n, 'normal');
}

function renderCard() {
  const words = S.todayWords;
  cardIdx = Math.min(cardIdx, Math.max(0, words.length - 1));
  const marked = words.filter(w => w.status !== 'new').length;
  $('mode-label').textContent = modeText();
  $('progress-label').textContent = `已標記 ${marked} / ${words.length}`;
  $('progress-fill').style.width = words.length ? (marked / words.length * 100) + '%' : '0';
  $('streak-label').innerHTML = S.checkedToday
    ? `<span class="stamp">打卡</span> 連續 ${S.streak} 天`
    : `連續 ${S.streak} 天・累計打卡 ${S.totalCheckins} 天`;
  $('checkin-btn').disabled = S.checkedToday || !words.length;
  $('checkin-btn').textContent = S.checkedToday ? '今天已打卡' : '蓋章打卡';
  renderSpeed();
  const wrap = $('flashcard-wrap');
  if (!words.length) {
    const empty = {
      learning_all: '目前沒有還不熟的單字，所以這一組是空的。先切回一般模式學新字，標記「還不熟」後再來全部複習。',
      wordbook_all: '單字本目前沒有單字，所以這一組是空的。先切回一般模式學新字，或在單字本自己加單字。',
      level_all: '這個程度的字庫目前沒有單字。請換一個程度，或匯入單字包。',
    }[S.settings.dailyMode] || '今天沒有單字。';
    wrap.innerHTML = `<p class="muted">${esc(empty)}</p>`;
    return;
  }
  const w = words[cardIdx];
  const batchStart = Math.floor(cardIdx / BATCH_SIZE) * BATCH_SIZE;
  const batchEnd = Math.min(words.length, batchStart + BATCH_SIZE);
  const numBtns = [];
  for (let i = batchStart; i < batchEnd; i++) {
    numBtns.push(`<button type="button" class="num-btn ${i === cardIdx ? 'selected' : ''}"
      data-card-idx="${i}" aria-label="第 ${i + 1} 個單字">${i - batchStart + 1}</button>`);
  }
  wrap.innerHTML = `
  <div class="batch-bar">
    <span class="muted">第 ${batchStart + 1}–${batchEnd} 個，共 ${words.length} 個</span>
    ${words.length > BATCH_SIZE ? `<span class="batch-nav">
      <button type="button" class="btn ghost small" data-batch="-1" ${batchStart === 0 ? 'disabled' : ''}>上一批</button>
      <button type="button" class="btn ghost small" data-batch="1" ${batchEnd >= words.length ? 'disabled' : ''}>下一批</button>
    </span>` : ''}
  </div>
  <div class="batch-nums">${numBtns.join('')}</div>
  <div class="flashcard ${flipped ? 'flipped' : ''}" id="flashcard" title="點一下翻卡">
    <div class="flash-inner">
      <div class="flash-face flash-front">
        <div class="main-word">${esc(w.word)}</div>
        <div class="ipa">${esc(w.ipa || '查無音標')}</div>
        <p class="front-meaning">${esc(posZh(w.pos))}・<span class="zh-meaning">${esc(w.meaning || '查無中文意思')}</span></p>
        <div class="btn-row">
          <button type="button" class="btn ghost" data-act="say-word">🔊 單字發音</button>
          ${customBtnHTML(w)}
        </div>
        <p class="note">點卡片翻面看例句</p>
      </div>
      <div class="flash-face flash-back">
        <div class="main-word" style="font-size:36px">${esc(w.word)}
          <span class="ipa">${esc(w.ipa || '查無音標')}</span></div>
        <p class="meaning-line">${esc(posZh(w.pos))}・<span class="zh-meaning">${esc(w.meaning || '查無中文意思')}</span></p>
        <div class="example-box">${exampleHTML(w)}</div>
        <div class="btn-row">
          <button type="button" class="btn ghost" data-act="say-word">🔊 單字發音</button>
          <button type="button" class="btn ghost" data-act="say-example">🔊 例句發音</button>
          ${customBtnHTML(w)}
        </div>
      </div>
    </div>
  </div>
  <div class="card-actions">
    <button type="button" class="btn ghost arrow-btn" id="prev-btn" aria-label="上一個單字" ${cardIdx === 0 ? 'disabled' : ''}>←</button>
    <button type="button" class="btn danger-outline mark-btn" data-act="learning">還不熟</button>
    <button type="button" class="btn primary mark-btn" data-act="known">記住了</button>
    <button type="button" class="btn ghost arrow-btn" id="next-btn" aria-label="下一個單字" ${cardIdx >= words.length - 1 ? 'disabled' : ''}>→</button>
  </div>
  <p class="note center">「還不熟」的單字會放進下面的複習清單，之後再回來看。<span class="status-tag ${w.status}">${statusLabel(w.status)}</span></p>`;
  const card = $('flashcard');
  card.addEventListener('click', () => { flipped = !flipped; card.classList.toggle('flipped', flipped); });
  bindExample(card, w);
  // 數字鍵跳字、上一批/下一批、左右箭頭：切換後自動唸出該單字
  wrap.querySelectorAll('[data-card-idx]').forEach(b =>
    b.addEventListener('click', () => goToCard(+b.dataset.cardIdx, {speakSame: true})));
  wrap.querySelectorAll('[data-batch]').forEach(b =>
    b.addEventListener('click', () => goToCard(batchStart + (+b.dataset.batch) * BATCH_SIZE)));
  $('prev-btn').addEventListener('click', () => goToCard(cardIdx - 1));
  $('next-btn').addEventListener('click', () => goToCard(cardIdx + 1));
  wrap.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', async e => {
    e.stopPropagation();
    const act = b.dataset.act;
    if (act === 'say-word') speak(w.word);
    else if (act === 'say-example') speak(w.example);
    else if (act === 'add-custom') {
      try { $('checkin-msg').textContent = await addToCustom(w); }
      catch (err) { alert(err.message); }
    } else {
      try {
        const oldIdx = cardIdx;
        S = await api('/api/word-status', {id: w.id, status: act});
        flipped = false;
        if (oldIdx < S.todayWords.length - 1) {
          // 標記後自動跳下一張，比照箭頭切換自動發音（只唸一次）
          cardIdx = oldIdx + 1; render(); speakCurrentWord();
        } else {
          render();
        }
      } catch (err) { alert(err.message); }
    }
  }));
}
function renderSpeed() {
  $('speed-btns').innerHTML = [0.5, 0.75, 1, 1.25, 1.5].map(r =>
    `<button type="button" class="speed-btn ${S.settings.speechRate === r ? 'selected' : ''}"
       data-rate="${r}">${r}×</button>`).join('');
  $('speed-btns').querySelectorAll('.speed-btn').forEach(b =>
    b.addEventListener('click', async () => {
      S.settings.speechRate = +b.dataset.rate; renderSpeed();
      await api('/api/speech-rate', {rate: +b.dataset.rate}).catch(() => {});
      const w = S.todayWords[cardIdx]; if (w) speak(w.word);
    }));
}


/* ---------------- 小測驗 ---------------- */
function renderQuizStart() {
  const body = $('quiz-body');
  if (quiz && !quiz.done) return; // 測驗進行中不重繪
  const pool = [...S.todayWords, ...S.words.filter(w => w.status !== 'new')]
    .filter((w, i, a) => a.findIndex(x => x.id === w.id) === i && w.meaning);
  body.innerHTML = `
    ${S.quiz ? `<p class="muted">今天測驗成績：${S.quiz.score} / ${S.quiz.total}</p>` : ''}
    <p class="muted">用今天與已學的單字出題，看英文選中文意思。</p>
    <button type="button" class="btn primary" id="quiz-start" ${pool.length < 2 ? 'disabled' : ''}>開始測驗</button>`;
  const btn = $('quiz-start');
  if (btn) btn.addEventListener('click', () => startQuiz(pool));
}
function shuffle(a) { return a.map(x => [Math.random(), x]).sort((p, q) => p[0] - q[0]).map(p => p[1]); }
function startQuiz(pool) {
  const distractPool = S.words.filter(w => w.meaning);
  const questions = shuffle(pool).slice(0, Math.min(5, pool.length)).map(w => {
    const wrong = shuffle(distractPool.filter(x => x.id !== w.id && x.meaning !== w.meaning))
      .slice(0, 3).map(x => x.meaning);
    return {word: w, options: shuffle([w.meaning, ...wrong]), picked: null};
  });
  quiz = {questions, idx: 0, score: 0, done: false};
  renderQuizQ();
}
function renderQuizQ() {
  const body = $('quiz-body');
  if (quiz.idx >= quiz.questions.length) {
    quiz.done = true;
    body.innerHTML = `<p class="quiz-q">測驗完成：答對 ${quiz.score} / ${quiz.questions.length} 題</p>
      <button type="button" class="btn primary" id="quiz-again">再測一次</button>`;
    api('/api/quiz', {score: quiz.score, total: quiz.questions.length})
      .then(s => { S = s; }).catch(() => {});
    $('quiz-again').addEventListener('click', () => { quiz = null; renderQuizStart(); });
    return;
  }
  const q = quiz.questions[quiz.idx];
  body.innerHTML = `
    <p class="muted">第 ${quiz.idx + 1} / ${quiz.questions.length} 題</p>
    <p class="quiz-q"><span class="q-word">${esc(q.word.word)}</span>
      <span class="ipa">${esc(q.word.ipa || '')}</span>
      <button type="button" class="btn ghost small" id="quiz-say">🔊</button></p>
    <div class="quiz-options">${q.options.map(o =>
      `<button type="button" class="quiz-opt" data-opt="${esc(o)}">${esc(o)}</button>`).join('')}</div>
    <p class="note" id="quiz-feedback"></p>`;
  $('quiz-say').addEventListener('click', () => speak(q.word.word));
  body.querySelectorAll('.quiz-opt').forEach(b => b.addEventListener('click', () => {
    if (q.picked) return;
    q.picked = b.dataset.opt;
    const correct = q.picked === q.word.meaning;
    if (correct) quiz.score++;
    body.querySelectorAll('.quiz-opt').forEach(x => {
      if (x.dataset.opt === q.word.meaning) x.classList.add('correct');
      else if (x === b) x.classList.add('wrong');
      x.disabled = true;
    });
    $('quiz-feedback').innerHTML = (correct ? '答對了！' : '答錯了，') +
      `${esc(q.word.word)} 是「<span class="zh-meaning">${esc(q.word.meaning)}</span>」。`;
    setTimeout(() => { quiz.idx++; renderQuizQ(); }, 1400);
  }));
}

/* ---------------- 打卡月曆 ---------------- */
function renderCalendar() {
  const y = calCursor.getFullYear(), m = calCursor.getMonth();
  $('cal-title').textContent = `${y} 年 ${m + 1} 月`;
  const done = new Set(S.checkinDates);
  const first = new Date(y, m, 1), days = new Date(y, m + 1, 0).getDate();
  const todayIso = S.today;
  let html = ['日','一','二','三','四','五','六']
    .map(d => `<div class="cal-cell head">${d}</div>`).join('');
  for (let i = 0; i < first.getDay(); i++) html += '<div class="cal-cell empty"></div>';
  for (let d = 1; d <= days; d++) {
    const iso = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    html += `<div class="cal-cell ${done.has(iso) ? 'done' : ''} ${iso === todayIso ? 'today' : ''}">
      ${done.has(iso) ? '✓ ' : ''}${d}</div>`;
  }
  $('cal-grid').innerHTML = html;
  $('cal-summary').textContent =
    `連續打卡 ${S.streak} 天・累計 ${S.totalCheckins} 天・已記住 ${S.knownCount} 個字・還不熟 ${S.learningCount} 個字`;
}

/* ---------------- 單字列（複習＋單字本共用） ---------------- */
let bigTimer = null;
/* inReview：複習清單裡一律顯示「＋ 加入自選」按鈕（不顯示自選標籤） */
function wordRowHTML(w, inReview) {
  return `<div class="word-row" data-id="${w.id}">
    <div class="w-line"><span class="w-word">${esc(w.word)}</span>
      <span class="w-ipa">${esc(w.ipa || '查無音標')}</span>
      ${inReview
        ? `<button type="button" class="btn ghost small add-custom-btn" data-act="add-custom">＋ 加入自選</button>`
        : (w.custom ? '<span class="status-tag custom-tag">自選</span>' : customBtnHTML(w, true))}
      <span class="status-tag ${w.status}">${statusLabel(w.status)}</span></div>
    <div class="w-meta">${esc(posZh(w.pos))}・<span class="zh-meaning">${esc(w.meaning || '查無中文意思')}</span>・${esc(dateLabel(w.assignedDate))}</div>
    <div class="word-detail">
      <div class="example-box">${exampleHTML(w)}</div>
      <div class="btn-row">
        <button type="button" class="btn ghost" data-act="say-example">🔊 例句發音</button>
        <button type="button" class="btn primary" data-act="known">標記記住了</button>
        <button type="button" class="btn danger-outline" data-act="learning">標記還不熟</button>
        ${w.custom ? `<button type="button" class="btn ghost" data-act="edit">編輯</button>
          <button type="button" class="btn ghost" data-act="delete">${w.source === 'custom' ? '刪除' : '移出自選'}</button>` : ''}
      </div>
      ${w.custom ? `<div class="edit-box" hidden>
        <label>音標<input data-f="ipa" value="${esc(w.ipa || '')}" placeholder="例如：/ɛr/"></label>
        <label>詞性<input data-f="pos" value="${esc(w.pos || '')}" placeholder="例如：名詞"></label>
        <label>中文意思<input data-f="meaning" value="${esc(w.meaning || '')}" placeholder="例如：空氣"></label>
        <label>例句<input data-f="example" value="${esc(w.example || '')}" placeholder="英文例句"></label>
        <label>例句中文<input data-f="exampleZh" value="${esc(w.exampleZh || '')}" placeholder="例句的中文翻譯"></label>
        <div class="btn-row">
          <button type="button" class="btn primary" data-act="save">儲存</button>
          <button type="button" class="btn ghost" data-act="cancel">取消</button>
        </div>
        <p class="note edit-msg"></p>
      </div>` : ''}
    </div>
  </div>`;
}
function bindWordRows(container, words) {
  const big = $('bigcard');
  container.querySelectorAll('.word-row').forEach(row => {
    const w = words.find(x => x.id === +row.dataset.id);
    if (!w) return;
    row.addEventListener('mouseenter', () => {
      clearTimeout(bigTimer);
      bigTimer = setTimeout(() => {
        speak(w.word);
        row.classList.add('active');
        big.querySelector('.big-word').textContent = w.word;
        big.querySelector('.big-ipa').textContent = w.ipa || '查無音標';
        big.querySelector('.big-meaning').innerHTML =
          `<span class="zh-meaning">${esc(w.meaning || '查無中文意思')}</span>（${esc(posZh(w.pos))}）`;
        const r = row.getBoundingClientRect();
        big.style.display = 'block';
        big.style.left = Math.max(8, Math.min(r.left, innerWidth - big.offsetWidth - 8)) + 'px';
        const above = r.top - big.offsetHeight - 10;
        big.style.top = (above > 8 ? above : r.bottom + 10) + 'px';
      }, 250);
    });
    row.addEventListener('mouseleave', () => {
      clearTimeout(bigTimer); row.classList.remove('active'); big.style.display = 'none';
    });
    row.addEventListener('click', e => {
      if (e.target.closest('button') || e.target.closest('.token') || e.target.closest('.edit-box')) return;
      row.classList.toggle('open');
    });
    bindExample(row, w);
    row.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', async e => {
      e.stopPropagation();
      const act = b.dataset.act;
      try {
        const box = row.querySelector('.edit-box');
        if (act === 'say-example') speak(w.example);
        else if (act === 'add-custom') {
          const msgId = container.id === 'review-list' ? 'review-msg' : 'add-msg';
          const m = await addToCustom(w); $(msgId).textContent = m;
        }
        else if (act === 'edit') { row.classList.add('open'); box.hidden = !box.hidden; }
        else if (act === 'cancel') { box.hidden = true; }
        else if (act === 'save') {
          const body = {id: w.id};
          box.querySelectorAll('[data-f]').forEach(i => { body[i.dataset.f] = i.value; });
          const r = await api('/api/wordbook/edit', body);
          S = r.state; render(); $('add-msg').textContent = r.message;
        } else if (act === 'delete') {
          const msg = w.source === 'custom'
            ? `刪除「${w.word}」？（會從單字本整個刪除）`
            : `把「${w.word}」移出自選？（這個字的學習紀錄會保留在單字本）`;
          if (confirm(msg)) { S = await api('/api/wordbook/delete', {id: w.id}); render(); }
        } else { S = await api('/api/word-status', {id: w.id, status: act}); render(); }
      } catch (err) { alert(err.message); }
    }));
  });
}
function renderReview() {
  const words = S.words.filter(w => w.status === 'learning');
  const pg = paginate(words, reviewPage); reviewPage = pg.page;
  $('review-list').innerHTML = words.length
    ? pg.slice.map(w => wordRowHTML(w, true)).join('')
    : '<p class="muted">目前沒有還不熟的單字。</p>';
  bindWordRows($('review-list'), pg.slice);
  renderPager($('review-pager'), words.length, pg.page, pg.pages,
    p => { reviewPage = p; renderReview(); });
}
let searchExact = true;    // 搜尋框上方的按鈕切換：true＝精確搜尋（預設），false＝模糊搜尋
function renderWordbook() {
  const lv = S.settings.level;
  const lvLabel = (S.levels.find(l => l.key === lv) || {}).label || '';
  const levelWords = S.words.filter(w => (w.levels || []).includes(lv));
  $('wordbook-title').textContent = wordbookScope === 'level'
    ? `單字本・${lvLabel} 共 ${levelWords.length} 個（全部程度 ${S.words.length} 個）`
    : `單字本・全部程度 共 ${S.words.length} 個`;
  const scopes = [['level', `只看${lvLabel}`], ['all', '全部程度']];
  $('scope-btns').innerHTML = scopes.map(([k, label]) =>
    `<button type="button" class="filter-btn ${wordbookScope === k ? 'selected' : ''}" data-scope="${k}">${esc(label)}</button>`).join('');
  $('scope-btns').querySelectorAll('.filter-btn').forEach(b =>
    b.addEventListener('click', () => { wordbookScope = b.dataset.scope; wordbookPage = 0; renderWordbook(); }));
  const filters = [['all','全部'], ['learning','還不熟'], ['known','已記住'], ['custom','自選']];
  $('filter-btns').innerHTML = filters.map(([k, label]) =>
    `<button type="button" class="filter-btn ${filter === k ? 'selected' : ''}" data-filter="${k}">${label}</button>`).join('');
  $('filter-btns').querySelectorAll('.filter-btn').forEach(b =>
    b.addEventListener('click', () => { filter = b.dataset.filter; wordbookPage = 0; renderWordbook(); }));
  const q = ($('search-input').value || '').trim().toLowerCase();
  let words = wordbookScope === 'level' ? levelWords : S.words;
  if (filter === 'learning') words = words.filter(w => w.status === 'learning');
  if (filter === 'known') words = words.filter(w => w.status === 'known');
  if (filter === 'custom') words = words.filter(w => w.custom);
  if (q && searchExact) {
    // 精確搜尋：英文要整個字相同；中文要和某一個意思完全相同
    words = words.filter(w => w.word.toLowerCase() === q
      || (w.meaning || '').split(/[；;，,、／/：:\s]+/).some(m =>
           m.replace(/[（(][^）)]*[）)]/g, '').trim() === q || m.trim() === q));
  } else if (q) {
    words = words.filter(w => w.word.toLowerCase().includes(q)
      || (w.meaning || '').includes(q));
  }
  $('search-mode').textContent = !q ? ''
    : `${searchExact ? '精確' : '模糊'}搜尋「${q}」：找到 ${words.length} 個`;
  $('search-type-btns').querySelectorAll('[data-stype]').forEach(b =>
    b.classList.toggle('selected', (b.dataset.stype === 'exact') === searchExact));
  const pg = paginate(words, wordbookPage); wordbookPage = pg.page;
  $('wordbook-list').innerHTML = words.length
    ? pg.slice.map(w => wordRowHTML(w)).join('')
    : '<p class="muted">沒有符合的單字。</p>';
  bindWordRows($('wordbook-list'), pg.slice);
  renderPager($('wordbook-pager'), words.length, pg.page, pg.pages,
    p => { wordbookPage = p; renderWordbook(); });
}
function renderBankCounts() {
  const label = Object.fromEntries(S.levels.map(l => [l.key, l.label]));
  $('bank-counts').textContent = '目前字庫：' + S.levels
    .map(l => `${label[l.key]} ${S.bankCounts[l.key] || 0} 字`).join('、');
}

/* ---------------- 事件 ---------------- */
/* 畫面放大／縮小：整頁一起縮放，記在這個瀏覽器（localStorage），下次打開沿用 */
const ZOOM_KEY = 'vocab-zoom', ZOOM_MIN = 0.7, ZOOM_MAX = 1.6;
function applyZoom(z) {
  z = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(z * 10) / 10));
  document.querySelector('main').style.zoom = z === 1 ? '' : String(z);
  $('zoom-reset').textContent = Math.round(z * 100) + '%';
  $('zoom-out').disabled = z <= ZOOM_MIN;
  $('zoom-in').disabled = z >= ZOOM_MAX;
  try { localStorage.setItem(ZOOM_KEY, String(z)); } catch (e) { /* 無痕模式存不了就算了 */ }
  return z;
}
let zoomLevel = applyZoom(parseFloat((() => {
  try { return localStorage.getItem(ZOOM_KEY); } catch (e) { return null; } })()) || 1);
$('zoom-in').addEventListener('click', () => { zoomLevel = applyZoom(zoomLevel + 0.1); });
$('zoom-out').addEventListener('click', () => { zoomLevel = applyZoom(zoomLevel - 0.1); });
$('zoom-reset').addEventListener('click', () => { zoomLevel = applyZoom(1); });

$('theme-toggle').addEventListener('click', async () => {
  const mode = S.settings.themeMode === 'light' ? 'dark' : 'light';
  S.settings.themeMode = mode; render();
  await api('/api/theme-mode', {mode}).catch(() => {});
});
$('custom-count-btn').addEventListener('click', saveCustomCount);
$('custom-count').addEventListener('keydown', e => {
  if (e.key === 'Enter') saveCustomCount();
});
$('regen-btn').addEventListener('click', async () => {
  try { S = await api('/api/regenerate', {}); cardIdx = 0; flipped = false; render(); }
  catch (e) { alert(e.message); }
});
$('checkin-btn').addEventListener('click', async () => {
  try {
    S = await api('/api/checkin', {}); render();
    $('checkin-msg').textContent = `打卡成功！連續 ${S.streak} 天。`;
  } catch (e) { $('checkin-msg').textContent = e.message; }
});
$('cal-prev').addEventListener('click', () => {
  calCursor.setMonth(calCursor.getMonth() - 1); renderCalendar();
});
$('cal-next').addEventListener('click', () => {
  calCursor.setMonth(calCursor.getMonth() + 1); renderCalendar();
});
async function addWord() {
  const word = $('add-input').value.trim();
  if (!word) return;
  $('add-btn').disabled = true;
  try {
    const r = await api('/api/wordbook/add', {word});
    S = r.state; $('add-input').value = '';
    render(); $('add-msg').textContent = r.message;
  } catch (e) { $('add-msg').textContent = e.message; }
  $('add-btn').disabled = false;
}
$('add-btn').addEventListener('click', addWord);
$('add-input').addEventListener('keydown', e => { if (e.key === 'Enter') addWord(); });
$('search-input').addEventListener('input', () => { wordbookPage = 0; renderWordbook(); });
$('search-type-btns').querySelectorAll('[data-stype]').forEach(b => b.addEventListener('click', () => {
  searchExact = b.dataset.stype === 'exact'; wordbookPage = 0; renderWordbook();
}));

$('export-btn').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(Backend.exportData(), null, 1)],
    {type: 'application/json'});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `vocabulary-backup-${S ? S.today : 'data'}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  $('update-msg').textContent = '備份檔已下載。';
});
$('pack-url-btn').addEventListener('click', async () => {
  const url = $('pack-url').value.trim();
  if (!url) { $('update-msg').textContent = '請先填入單字包網址。'; return; }
  $('update-msg').textContent = '下載單字包中…';
  try {
    const r = await api('/api/update/pack-url', {url});
    $('update-msg').textContent = r.message;
    S = await api('/api/state'); render();
  } catch (e) { $('update-msg').textContent = e.message; }
});
$('pack-file').addEventListener('change', async e => {
  const file = e.target.files[0]; if (!file) return;
  try {
    const content = await file.text();
    const r = await api('/api/update/pack-file', {content});
    $('update-msg').textContent = r.message;
    S = await api('/api/state'); render();
  } catch (err) { $('update-msg').textContent = '匯入失敗：' + err.message; }
  e.target.value = '';
});
$('import-file').addEventListener('change', async e => {
  const file = e.target.files[0]; if (!file) return;
  if (!confirm('匯入備份會覆蓋目前的打卡與單字本資料，確定嗎？')) { e.target.value = ''; return; }
  try {
    const data = JSON.parse(await file.text());
    S = await api('/api/import', {data});
    cardIdx = 0; render(); $('update-msg').textContent = '備份匯入完成。';
  } catch (err) { $('update-msg').textContent = '匯入失敗：' + err.message; }
  e.target.value = '';
});

Backend.load().then(() => api('/api/state')).then(s => { S = s; render(); })
  .catch(e => { document.querySelector('main').innerHTML =
    '<p>讀取資料失敗：' + esc(e.message) + '</p>'; });
