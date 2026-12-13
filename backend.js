'use strict';
/* 每天學英文單字打卡・純網頁版「後端」
   原本 Python 版 app.py 的邏輯改寫成在瀏覽器裡執行：
   資料存在這台裝置、這個瀏覽器的 IndexedDB（每個人各自一份，互不影響）。
   備份檔格式與 Python 版相同，兩邊可以互相匯入。 */
const Backend = (() => {
  const LEVELS = [
    {key: 'basic', label: '基礎', desc: 'A1–A2 日常常用字'},
    {key: 'daily', label: '日常', desc: 'B1 生活、工作、旅行'},
    {key: 'advanced', label: '進階', desc: 'B2–C1 考試與職場'},
    {key: 'elementary', label: '國小', desc: '課綱約 300 字・最基礎生活字'},
    {key: 'junior', label: '國中', desc: '課綱基本 1,200 字・參考 2,000 字'},
    {key: 'senior', label: '高中', desc: '常用 4,500 字・參考詞彙表 Level 1–5'},
    {key: 'university', label: '大學', desc: '學術常用字彙（無統一官方字表）'},
    {key: 'gept_elementary', label: '全民英檢初級', desc: 'A2・約 2,000 字'},
    {key: 'gept_intermediate', label: '全民英檢中級', desc: 'B1・約 5,000 字'},
    {key: 'gept_high_intermediate', label: '全民英檢中高級', desc: 'B2・約 8,000 字'},
    {key: 'gept_advanced', label: '全民英檢高級', desc: 'C1・約 12,000 字（官方未公布字表）'},
    {key: 'custom', label: '自選', desc: '自己在單字本加入的單字'},
  ];
  const LEVEL_KEYS = new Set(LEVELS.map(l => l.key));
  const DAILY_MODES = {
    normal: '一般模式',
    wordbook_all: '全部複習・複習單字本全部單字',
    level_all: '全部複習・今天把這個程度的單字全部學完',
    learning_all: '全部複習・複習全部還不熟的單字',
  };
  const THEMES = ['生活日常', '飲食', '旅行', '工作', '健康', '自然環境', '科技',
    '學校學習', '社交', '購物金錢', '家庭', '交通', '運動', '天氣', '時間'];
  const WEEKDAYS = ['星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日'];
  const WORD_COLS = ['id', 'word', 'ipa', 'pos', 'meaning', 'example', 'example_zh',
    'theme', 'level', 'source', 'status', 'assigned_date', 'created_at', 'custom'];
  const DAY_COLS = ['day', 'level', 'count', 'theme', 'word_ids', 'checked_in',
    'quiz_score', 'quiz_total', 'regen', 'mode'];

  class UserError extends Error {}
  const fail = msg => { throw new UserError(msg); };

  /* ---------------- 資料（記憶體）＋存檔（IndexedDB） ---------------- */
  let D = null;          // 目前資料
  let wordIdx = null;    // 小寫單字 → words 列

  function emptyData() {
    return {settings: {}, words: [], daily_sets: {}, checkins: new Set(),
            history: new Set(), cache: {}, bank_extra: {}, nextId: 1};
  }
  const hKey = (word, level, day) => `${word}\t${level}\t${day}`;
  function rebuildIndex() {
    wordIdx = new Map();
    for (const w of D.words) wordIdx.set(w.word.toLowerCase(), w);
  }

  // 存檔格式＝Python 版匯出格式（表格列），方便互相匯入
  function toTables() {
    const pick = (row, cols) => Object.fromEntries(cols.map(c => [c, row[c] ?? null]));
    return {
      app: '每天學英文單字打卡 網頁版', version: 1,
      settings: Object.entries(D.settings).map(([key, value]) => ({key, value})),
      words: D.words.map(w => pick(w, WORD_COLS)),
      daily_sets: Object.values(D.daily_sets).map(d => pick(d, DAY_COLS)),
      checkins: [...D.checkins].sort().map(day => ({day})),
      history: [...D.history].map(k => {
        const [word, level, assigned_date] = k.split('\t');
        return {word, level, assigned_date};
      }),
      cache: Object.entries(D.cache).map(([key, value]) => ({key, value})),
      bank_extra: Object.values(D.bank_extra),
    };
  }
  function fromTables(t) {
    const d = emptyData();
    for (const r of t.settings || []) d.settings[r.key] = String(r.value);
    const seen = new Set();
    for (const r of t.words || []) {
      if (!r || !r.word) continue;
      const key = String(r.word).toLowerCase();
      if (seen.has(key)) continue;  // words.word UNIQUE
      seen.add(key);
      const row = Object.fromEntries(WORD_COLS.map(c => [c, r[c] ?? null]));
      row.id = Number(row.id) || 0;
      row.source = row.source || 'daily';
      row.status = row.status || 'new';
      row.custom = Number(row.custom) ? 1 : 0;
      d.words.push(row);
    }
    // 舊版備份沒有 custom 欄位：以前自己加的字放進自選
    if (!(t.words || []).some(r => r && 'custom' in r)) {
      for (const w of d.words) if (w.source === 'custom') w.custom = 1;
    }
    let maxId = 0;
    for (const w of d.words) if (w.id > maxId) maxId = w.id;
    for (const w of d.words) if (!w.id) w.id = ++maxId;
    d.nextId = maxId + 1;
    for (const r of t.daily_sets || []) {
      if (!r || !r.day) continue;
      const row = Object.fromEntries(DAY_COLS.map(c => [c, r[c] ?? null]));
      row.word_ids = typeof row.word_ids === 'string' ? row.word_ids : JSON.stringify(row.word_ids || []);
      row.checked_in = Number(row.checked_in) || 0;
      row.regen = Number(row.regen) || 0;
      row.mode = row.mode || 'normal';
      d.daily_sets[r.day] = row;
    }
    for (const r of t.checkins || []) if (r && r.day) d.checkins.add(r.day);
    for (const r of t.history || []) if (r && r.word) d.history.add(hKey(r.word, r.level, r.assigned_date));
    for (const r of t.cache || []) if (r && r.key) d.cache[r.key] = r.value;
    for (const r of t.bank_extra || []) if (r && r.word) d.bank_extra[`${r.level}\t${r.word}`] = r;
    return d;
  }

  const DB_NAME = 'vocab-checkin', STORE = 'kv', KEY = 'data';
  let idb = null;
  function openIdb() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) return reject(new Error('no indexedDB'));
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  function idbGet() {
    return new Promise((resolve, reject) => {
      const tx = idb.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(KEY);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  function idbPut(value) {
    return new Promise((resolve, reject) => {
      const tx = idb.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(value, KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }
  async function load() {
    let saved = null;
    try {
      idb = await openIdb();
      saved = await idbGet();
    } catch (e) {
      idb = null;  // 無痕模式等不支援 IndexedDB：改用 localStorage
      try { saved = JSON.parse(localStorage.getItem('vocab-checkin-data') || 'null'); } catch (e2) { saved = null; }
    }
    D = saved ? fromTables(saved) : emptyData();
    rebuildIndex();
  }
  async function save() {
    const tables = toTables();
    try {
      if (idb) await idbPut(tables);
      else localStorage.setItem('vocab-checkin-data', JSON.stringify(tables));
    } catch (e) {
      throw new UserError('資料存不進瀏覽器（可能是空間不足或無痕模式）。請先匯出備份，以免資料遺失。');
    }
    if (navigator.storage && navigator.storage.persist && !save.asked) {
      save.asked = true;  // 請瀏覽器不要自動清掉這個網站的資料
      navigator.storage.persist().catch(() => {});
    }
  }

  /* ---------------- 設定 ---------------- */
  const getSetting = (k, def) => (k in D.settings ? D.settings[k] : def);
  const setSetting = (k, v) => { D.settings[k] = String(v); };
  function settings() {
    const mode = getSetting('dailyMode', 'normal');
    const theme = getSetting('themeMode', 'dark');
    return {
      level: getSetting('level', 'daily'),
      dailyCount: parseInt(getSetting('dailyCount', '5'), 10) || 5,
      dailyMode: mode in DAILY_MODES ? mode : 'normal',
      speechRate: parseFloat(getSetting('speechRate', '1')) || 1,
      themeMode: theme === 'light' ? 'light' : 'dark',
    };
  }

  /* ---------------- 單字庫 ---------------- */
  const BASE_BANK = (window.WORD_BANK || []).map(it => {
    if (!it.levels || !it.levels.length) it.levels = [it.level || 'daily'];
    return it;
  });
  const LEXICON = window.LEXICON || {};
  function loadBank() {
    const extra = Object.values(D.bank_extra).map(r => ({
      level: r.level, word: r.word, ipa: r.ipa, pos: r.pos, meaning: r.meaning,
      example: r.example, example_zh: r.example_zh, theme: r.theme, levels: [r.level]}));
    // 自選：單字本裡加入自選的字
    const custom = D.words.filter(w => w.custom).map(w => ({
      level: 'custom', word: w.word, ipa: w.ipa, pos: w.pos, meaning: w.meaning,
      example: w.example, example_zh: w.example_zh, theme: w.theme, levels: ['custom']}));
    return (extra.length || custom.length) ? BASE_BANK.concat(extra, custom) : BASE_BANK;
  }
  const bankForLevel = level => loadBank().filter(w => (w.levels || []).includes(level));
  function levelPreference(level, item) {
    const gept = item.gept, sl = item.senior_level || 0;
    if (level === 'gept_elementary') return gept === 'E' ? 0 : 1;
    if (level === 'gept_intermediate') return ({I: 0, E: 1})[gept] ?? 2;
    if (level === 'gept_high_intermediate') return ({H: 0, I: 1, E: 2})[gept] ?? 3;
    if (level === 'daily') return (gept === 'I' || sl === 2 || sl === 3) ? 0 : 1;
    if (level === 'advanced' || level === 'university')
      return (gept === 'H' || sl >= 5 || item.academic) ? 0 : 1;
    if (level === 'senior') return (sl >= 2 && sl <= 5) ? 0 : 1;
    if (level === 'junior') return item.junior_tier === 'basic1200' ? 0 : 1;
    return 0;
  }
  function bankCounts() {
    const counts = {}, seen = new Set();
    for (const item of loadBank()) {
      for (const lv of item.levels || [item.level || 'daily']) {
        const key = lv + '\t' + item.word.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        counts[lv] = (counts[lv] || 0) + 1;
      }
    }
    return counts;
  }
  let levelMapCache = null, levelMapExtraSize = -1;
  function wordLevelsMap() {
    const n = Object.keys(D.bank_extra).length;
    if (!levelMapCache || levelMapExtraSize !== n) levelMapCache = buildLevelMap();
    levelMapExtraSize = n;
    // 自選會常常變動，不放進快取，這裡另外補上
    const m = new Map(levelMapCache);
    for (const w of D.words) {
      if (!w.custom) continue;
      const key = w.word.toLowerCase();
      m.set(key, new Set([...(m.get(key) || []), 'custom']));
    }
    return m;
  }
  function buildLevelMap() {
    const m = new Map();
    for (const item of BASE_BANK.concat(Object.values(D.bank_extra).map(r => ({word: r.word, levels: [r.level]})))) {
      const key = item.word.toLowerCase();
      if (!m.has(key)) m.set(key, new Set());
      for (const lv of item.levels || [item.level || 'daily']) m.get(key).add(lv);
    }
    return m;
  }

  /* ---------------- 日期 ---------------- */
  const pad = n => String(n).padStart(2, '0');
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const todayDate = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); };
  // 與 Python date.toordinal() 相同（0001-01-01 為 1）
  const ordinal = d => Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000) + 719163;
  const themeFor = d => THEMES[ordinal(d) % THEMES.length];
  const pyWeekday = d => (d.getDay() + 6) % 7;

  // 固定種子的排序鍵（同一天同一設定結果相同）
  function seededKey(seed, word) {
    const s = seed + ':' + word;
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 2654435761);
      h2 = Math.imul(h2 ^ c, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
  }
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  function sortBy(arr, keyFn) {
    const keyed = arr.map(x => [keyFn(x), x]);
    keyed.sort((p, q) => {
      for (let i = 0; i < p[0].length; i++) {
        const c = cmp(p[0][i], q[0][i]);
        if (c) return c;
      }
      return 0;
    });
    return keyed.map(p => p[1]);
  }

  /* ---------------- 每日一組 ---------------- */
  function pickWords(day, level, count, regen = 0, exclude = new Set()) {
    let bank = bankForLevel(level);
    if (!bank.length && level !== 'custom') bank = bankForLevel('daily');  // 自選沒有字就是空的
    const seen = new Set();
    for (const k of D.history) {
      const [word, lv] = k.split('\t');
      if (lv === level) seen.add(word.toLowerCase());
    }
    const theme = themeFor(day);
    const seed = `${iso(day)}:${level}:${regen}`;
    const order = pool => sortBy(pool, w => [levelPreference(level, w),
      w.theme !== theme ? 1 : 0, seededKey(seed, w.word)]);
    const fresh = bank.filter(w => !seen.has(w.word.toLowerCase()) && !exclude.has(w.word.toLowerCase()));
    let picked = order(fresh).slice(0, count);
    if (picked.length < count) {
      // 該程度字庫用完（或換一組排除太多）才循環
      const inPicked = new Set(picked);
      const rest = bank.filter(w => !inPicked.has(w) && !exclude.has(w.word.toLowerCase()));
      picked = picked.concat(order(rest).slice(0, count - picked.length));
    }
    if (picked.length < count) {
      const inPicked = new Set(picked);
      const rest = bank.filter(w => !inPicked.has(w));
      picked = picked.concat(order(rest).slice(0, count - picked.length));
    }
    return [picked, theme];
  }

  function upsertWord(item, day, source = 'daily', level = null) {
    const row = wordIdx.get(item.word.toLowerCase());
    if (row) {
      row.assigned_date = iso(day);
      if (!row.level) row.level = level || item.level || null;
      return row.id;
    }
    const w = {
      id: D.nextId++, word: item.word, ipa: item.ipa ?? null, pos: item.pos ?? null,
      meaning: item.meaning ?? null, example: item.example ?? null,
      example_zh: item.example_zh ?? null, theme: item.theme ?? null,
      level: level || item.level || null, source, status: 'new',
      assigned_date: iso(day), created_at: iso(day), custom: 0};
    D.words.push(w);
    wordIdx.set(w.word.toLowerCase(), w);
    return w.id;
  }

  // ORDER BY assigned_date DESC, id DESC
  const byRecent = (a, b) => cmp(b.assigned_date || '', a.assigned_date || '') || (b.id - a.id);

  function buildSet(day, level, count, mode, regen = 0, exclude = new Set()) {
    if (mode === 'wordbook_all') {
      let rows = [...D.words].sort(byRecent);
      if (regen) rows = sortBy(D.words, r => [seededKey(`${iso(day)}:wordbook:${regen}`, r.word)]);
      return [rows.map(r => r.id), '全部複習・單字本'];
    }
    if (mode === 'learning_all') {
      let rows = D.words.filter(w => w.status === 'learning').sort(byRecent);
      if (regen) rows = sortBy(rows, r => [seededKey(`${iso(day)}:learning:${regen}`, r.word)]);
      return [rows.map(r => r.id), '全部複習・還不熟'];
    }
    if (mode === 'level_all') {
      const seen = new Set();
      let items = [];
      for (const w of sortBy(bankForLevel(level), x => [x.word.toLowerCase()])) {
        if (!seen.has(w.word.toLowerCase())) { seen.add(w.word.toLowerCase()); items.push(w); }
      }
      if (regen) items = sortBy(items, w => [seededKey(`${iso(day)}:${level}:all:${regen}`, w.word)]);
      const ids = items.map(w => upsertWord(w, day, 'daily', level));
      for (const w of items) D.history.add(hKey(w.word, level, iso(day)));
      const label = (LEVELS.find(l => l.key === level) || {}).label || level;
      return [ids, `全部複習・${label}全部`];
    }
    const [picked, theme] = pickWords(day, level, count, regen, exclude);
    const ids = picked.map(w => upsertWord(w, day, 'daily', level));
    for (const w of picked) D.history.add(hKey(w.word, level, iso(day)));
    return [ids, theme];
  }

  function ensureToday(day) {
    const key = iso(day);
    if (D.daily_sets[key]) return D.daily_sets[key];
    const cfg = settings();
    const [ids, theme] = buildSet(day, cfg.level, cfg.dailyCount, cfg.dailyMode);
    D.daily_sets[key] = {day: key, level: cfg.level, count: ids.length, theme,
      word_ids: JSON.stringify(ids), checked_in: 0, quiz_score: null,
      quiz_total: null, regen: 0, mode: cfg.dailyMode};
    return D.daily_sets[key];
  }
  const byId = () => new Map(D.words.map(w => [w.id, w]));

  function todayTouched(dayRow) {
    if (dayRow.checked_in || dayRow.quiz_score != null) return true;
    const ids = JSON.parse(dayRow.word_ids);
    const m = byId();
    return ids.some(i => m.has(i) && m.get(i).status !== 'new');
  }

  function regenerate(day, level, count, mode) {
    const old = ensureToday(day);
    const cfg = settings();
    level = level || cfg.level;
    count = count || cfg.dailyCount;
    mode = mode || cfg.dailyMode;
    const m = byId();
    const oldRows = JSON.parse(old.word_ids).map(i => m.get(i)).filter(Boolean);
    const regen = (old.regen || 0) + 1;
    // 未標記的舊組字從歷史移除（之後還能再出）；已標記與打卡保留
    for (const r of oldRows) {
      if (r.status === 'new') D.history.delete(hKey(r.word, old.level, iso(day)));
    }
    const exclude = mode === 'normal' ? new Set(oldRows.map(r => r.word.toLowerCase())) : new Set();
    const [ids, theme] = buildSet(day, level, count, mode, regen, exclude);
    Object.assign(old, {level, count: ids.length, theme, word_ids: JSON.stringify(ids), regen, mode});
  }

  function streak(today) {
    let count = 0;
    const cursor = new Date(today);
    if (!D.checkins.has(iso(cursor))) cursor.setDate(cursor.getDate() - 1);
    while (D.checkins.has(iso(cursor))) { count++; cursor.setDate(cursor.getDate() - 1); }
    return count;
  }

  function wordDict(row, levelMap) {
    const levels = new Set(levelMap.get(row.word.toLowerCase()) || []);
    if (row.level) levels.add(row.level);
    return {
      levels: [...levels].sort(), id: row.id, word: row.word, ipa: row.ipa,
      pos: row.pos, meaning: row.meaning, example: row.example,
      exampleZh: row.example_zh, theme: row.theme, level: row.level,
      source: row.source, status: row.status, assignedDate: row.assigned_date,
      custom: !!row.custom,
    };
  }

  function getState(today) {
    const dayRow = ensureToday(today);
    const ids = JSON.parse(dayRow.word_ids);
    const levelMap = wordLevelsMap();
    const m = byId();
    const todayWords = ids.filter(i => m.has(i)).map(i => wordDict(m.get(i), levelMap));
    const allWords = [...D.words].sort(byRecent).map(r => wordDict(r, levelMap));
    const checkins = [...D.checkins].sort();
    const mode = dayRow.mode || 'normal';
    return {
      today: iso(today),
      todayLabel: `${today.getMonth() + 1}月${today.getDate()}日 ${WEEKDAYS[pyWeekday(today)]}`,
      theme: dayRow.theme, mode, modeLabel: DAILY_MODES[mode] || '一般模式',
      settings: settings(), levels: LEVELS, bankCounts: bankCounts(),
      todayWords, words: allWords, checkedToday: !!dayRow.checked_in,
      checkinDates: checkins, streak: streak(today), totalCheckins: checkins.length,
      quiz: dayRow.quiz_score != null ? {score: dayRow.quiz_score, total: dayRow.quiz_total} : null,
      knownCount: allWords.filter(w => w.status === 'known').length,
      learningCount: allWords.filter(w => w.status === 'learning').length,
    };
  }

  /* ---------------- 查字（離線） ---------------- */
  function lookupOffline(word) {
    const key = word.toLowerCase();
    if (D.cache['lookup:' + key]) {
      try { return JSON.parse(D.cache['lookup:' + key]); } catch (e) { /* 壞掉就略過 */ }
    }
    const lex = LEXICON[key];
    if (lex) return {word, ipa: lex.ipa ?? null, meaning: lex.meaning ?? null,
      pos: lex.pos ?? null, source: '內建詞彙表'};
    const item = loadBank().find(it => it.word.toLowerCase() === key);
    if (item) return {word, ipa: item.ipa ?? null, meaning: item.meaning ?? null,
      pos: item.pos ?? null, example: item.example ?? null,
      exampleZh: item.example_zh ?? null, source: '內建單字庫'};
    const row = wordIdx.get(key);
    if (row && (row.ipa || row.meaning)) return {word, ipa: row.ipa, meaning: row.meaning,
      pos: row.pos, example: row.example, exampleZh: row.example_zh, source: '單字本'};
    return {word, ipa: null, meaning: null, pos: null, source: null};
  }

  /* ---------------- 單字包 ---------------- */
  function importPack(payload) {
    const items = payload && !Array.isArray(payload) && typeof payload === 'object' ? payload.words : payload;
    if (!Array.isArray(items)) fail('單字包格式不對：需要 JSON 陣列，或 {"words": [...]}');
    let added = 0, skipped = 0;
    for (const item of items) {
      if (!item || typeof item !== 'object' || !item.word) { skipped++; continue; }
      const level = LEVEL_KEYS.has(item.level) ? item.level : 'daily';
      const word = String(item.word).trim();
      D.bank_extra[`${level}\t${word}`] = {
        level, word, ipa: item.ipa ?? null, pos: item.pos ?? null,
        meaning: item.meaning || item.meaningZh || null, example: item.example ?? null,
        example_zh: item.example_zh || item.exampleZh || null,
        theme: item.theme || '生活日常'};
      added++;
    }
    return {added, skipped, bankCounts: bankCounts()};
  }

  function parseDailyCount(value) {
    const msg = '每天幾個單字請填 1–100 的整數';
    if (typeof value === 'boolean') fail(msg);
    if (typeof value === 'string') {
      if (!/^[0-9]+$/.test(value.trim())) fail(msg);
      value = parseInt(value.trim(), 10);
    }
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 100) fail(msg);
    return value;
  }

  /* ---------------- 對應原本的 /api/... ---------------- */
  async function handle(path, body) {
    const today = todayDate();
    const day = iso(today);
    const [route, qs] = path.split('?');
    if (body === undefined) {  // GET
      if (route === '/api/state') { const s = getState(today); await save(); return s; }
      if (route === '/api/lookup') {
        const word = (new URLSearchParams(qs || '').get('word') || '').trim();
        return lookupOffline(word);
      }
      fail('找不到這個功能');
    }
    let result;
    switch (route) {
      case '/api/settings': {
        const cfg = settings();
        const level = body.level ?? cfg.level;
        const count = parseDailyCount(body.dailyCount ?? cfg.dailyCount);
        const mode = body.dailyMode ?? cfg.dailyMode;
        if (!LEVEL_KEYS.has(level)) fail('單字程度不正確');
        if (!(mode in DAILY_MODES)) fail('複習模式不正確');
        setSetting('level', level); setSetting('dailyCount', count); setSetting('dailyMode', mode);
        const dayRow = ensureToday(today);
        const oldMode = dayRow.mode || 'normal';
        const need = mode !== oldMode || mode !== 'normal'
          || dayRow.level !== level || dayRow.count !== count;
        if (need) regenerate(today, level, count, mode);
        else if (dayRow.level !== level) dayRow.level = level;
        result = getState(today);
        break;
      }
      case '/api/regenerate': {
        const dayRow = ensureToday(today);
        if (dayRow.checked_in) fail('今天已打卡，不能換一組');
        if (todayTouched(dayRow)) fail('今天已經開始學了，不能換一組');
        regenerate(today);
        result = getState(today);
        break;
      }
      case '/api/speech-rate': {
        const rate = Number(body.rate ?? 1);
        if (![0.5, 0.75, 1, 1.25, 1.5].includes(rate)) fail('速度值不正確');
        setSetting('speechRate', rate);
        result = {speechRate: rate};
        break;
      }
      case '/api/theme-mode': {
        if (body.mode !== 'dark' && body.mode !== 'light') fail('主題值不正確');
        setSetting('themeMode', body.mode);
        result = {themeMode: body.mode};
        break;
      }
      case '/api/word-status': {
        if (!['new', 'learning', 'known'].includes(body.status)) fail('狀態值不正確');
        const w = D.words.find(x => x.id === Number(body.id));
        if (w) w.status = body.status;
        result = getState(today);
        break;
      }
      case '/api/checkin': {
        const dayRow = ensureToday(today);
        const ids = JSON.parse(dayRow.word_ids);
        if (!ids.length) fail('今天這一組沒有單字，不能蓋章打卡；請先切回一般模式或選其他複習模式');
        const m = byId();
        const done = ids.filter(i => m.has(i) && m.get(i).status !== 'new').length;
        if (done < ids.length) fail(`還有 ${ids.length - done} 個字沒標記，標記完才能蓋章打卡`);
        D.checkins.add(day);
        dayRow.checked_in = 1;
        result = getState(today);
        break;
      }
      case '/api/quiz': {
        const dayRow = ensureToday(today);
        dayRow.quiz_score = parseInt(body.score, 10);
        dayRow.quiz_total = parseInt(body.total, 10);
        result = getState(today);
        break;
      }
      case '/api/wordbook/add': {
        const word = String(body.word ?? '').trim();
        if (!/^[A-Za-z][A-Za-z' -]*$/.test(word)) fail('請輸入英文單字');
        const existing = wordIdx.get(word.toLowerCase());
        if (existing) {
          let message;
          if (existing.custom) message = `「${existing.word}」已經在自選裡了`;
          else {
            // 原本就在單字本（每日學過的字）：直接加入自選，學習紀錄保留
            existing.custom = 1;
            message = `已把「${existing.word}」加入自選（原本就在單字本，學習紀錄保留）`;
          }
          result = {state: getState(today), message};
          break;
        }
        const info = lookupOffline(word);
        const note = (!info.ipa || !info.meaning)
          ? '內建字庫查不到這個字的完整音標／意思，已先存進單字本（顯示查無）。' : null;
        const w = {id: D.nextId++, word, ipa: info.ipa ?? null, pos: info.pos ?? null,
          meaning: info.meaning ?? null, example: info.example ?? null,
          example_zh: info.exampleZh ?? null, theme: null, level: null,
          source: 'custom', status: 'new', assigned_date: day, created_at: day, custom: 1};
        D.words.push(w); wordIdx.set(word.toLowerCase(), w);
        result = {state: getState(today), message: note || `已加入「${word}」`};
        break;
      }
      case '/api/wordbook/delete': {
        const id = Number(body.id);
        const i = D.words.findIndex(x => x.id === id);
        if (i < 0 || !D.words[i].custom) fail('這個字不在自選裡');
        if (D.words[i].source === 'custom') {
          // 自己新增的字：整個刪除
          wordIdx.delete(D.words[i].word.toLowerCase()); D.words.splice(i, 1);
        } else {
          // 每日學過的字：只移出自選，學習紀錄保留
          D.words[i].custom = 0;
        }
        result = getState(today);
        break;
      }
      case '/api/wordbook/edit': {
        const w = D.words.find(x => x.id === Number(body.id));
        if (!w || !w.custom) fail('只能編輯自選裡的單字');
        const vals = {};
        for (const [key, col] of [['ipa', 'ipa'], ['pos', 'pos'], ['meaning', 'meaning'],
                                  ['example', 'example'], ['exampleZh', 'example_zh']]) {
          const v = String(body[key] ?? '').trim();
          if (v.length > 500) fail('每個欄位最多 500 個字');
          vals[col] = v || null;
        }
        Object.assign(w, vals);
        delete D.cache['lookup:' + w.word.toLowerCase()];  // 自己改過的內容優先
        result = {state: getState(today), message: `已儲存「${w.word}」`};
        break;
      }
      case '/api/update/pack-url': {
        const url = String(body.url ?? '').trim();
        if (!/^https?:\/\//.test(url)) fail('請填入單字包的 http/https 網址');
        let payload;
        try {
          const r = await fetch(url);
          if (!r.ok) throw new Error(String(r.status));
          const text = await r.text();
          if (text.length > 5 * 1024 * 1024) fail('單字包太大（上限 5MB）');
          payload = JSON.parse(text);
        } catch (e) {
          if (e instanceof UserError) throw e;
          return {ok: false, offline: true,
            message: '下載不到單字包（可能離線、網址不正確，或該網站不允許網頁直接下載）。可以改用「選擇本機單字包檔案」匯入。'};
        }
        result = importPack(payload);
        Object.assign(result, {ok: true, message: `單字包匯入完成：新增/更新 ${result.added} 個字`});
        break;
      }
      case '/api/update/pack-file': {
        let payload;
        try { payload = JSON.parse(body.content || ''); } catch (e) { fail('檔案不是正確的 JSON'); }
        result = importPack(payload);
        Object.assign(result, {ok: true, message: `單字包匯入完成：新增/更新 ${result.added} 個字`});
        break;
      }
      case '/api/import': {
        const data = body.data;
        if (!data || typeof data !== 'object' || !('words' in data)) fail('備份檔格式不對');
        D = fromTables(data);
        rebuildIndex();
        result = getState(today);
        break;
      }
      default:
        fail('找不到這個功能');
    }
    await save();
    return result;
  }

  function exportData() { return toTables(); }

  return {load, handle, exportData, UserError};
})();
