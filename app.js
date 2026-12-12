'use strict';
/* 勉強伴走アプリ — 勉強記録・グラフ・目標・タスク管理（データは localStorage に保存） */

const $ = id => document.getElementById(id);
const KEY = 'studybuddy.v1';
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseYmd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const today = () => ymd(new Date());
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const fmtMin = m => { m = Math.round(m); const h = Math.floor(m / 60), r = m % 60; return h ? (r ? `${h}時間${r}分` : `${h}時間`) : `${r}分`; };
const WD = ['日', '月', '火', '水', '木', '金', '土'];
const fmtDate = s => { const d = parseYmd(s); return `${d.getMonth() + 1}/${d.getDate()}(${WD[d.getDay()]})`; };
const daysUntil = s => Math.round((parseYmd(s) - parseYmd(today())) / 86400000);

// ---------- データ ----------
function defaults() {
  const names = ['国語', '数学', '英語', '理科', '社会'];
  return {
    subjects: names.map((name, i) => ({ id: uid() + i, name, slot: i })),
    logs: [], tasks: [], exams: [], goal: { dailyMinutes: 120 }, timer: null,
  };
}
let db;
try { db = JSON.parse(localStorage.getItem(KEY)) || defaults(); } catch { db = defaults(); }
const save = () => localStorage.setItem(KEY, JSON.stringify(db));

const subj = id => db.subjects.find(s => s.id === id);
// 色は科目ごとに固定（順位ではなく科目に付く）。8枠を超えたらグレー
const colorOf = id => { const s = subj(id); return s && s.slot < 8 ? `var(--series-${s.slot + 1})` : 'var(--series-other)'; };
function freeSlot() {
  const used = new Set(db.subjects.map(s => s.slot));
  for (let i = 0; i < 8; i++) if (!used.has(i)) return i;
  return 8;
}

function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.h); toast.h = setTimeout(() => (t.hidden = true), 2200);
}

// ---------- 集計 ----------
const minutesOn = date => db.logs.filter(l => l.date === date).reduce((a, l) => a + l.minutes, 0);
function streak() {
  let d = new Date(), n = 0;
  if (!minutesOn(ymd(d))) d = addDays(d, -1); // 今日まだなら昨日から数える
  while (minutesOn(ymd(d)) > 0) { n++; d = addDays(d, -1); }
  return n;
}
function weekStart(d = new Date()) { return addDays(d, -((d.getDay() + 6) % 7)); }
function sumRange(from, days) {
  let t = 0; for (let i = 0; i < days; i++) t += minutesOn(ymd(addDays(from, i))); return t;
}

// ---------- タブ ----------
document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => {
  document.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('on', x === b));
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t.id === 'tab-' + b.dataset.tab));
  render();
});

// ---------- ホーム ----------
function renderHome() {
  const t = minutesOn(today()), goal = db.goal.dailyMinutes;
  $('todayTotal').textContent = fmtMin(t);
  const pct = goal ? Math.min(100, t / goal * 100) : 0;
  $('todayBar').style.width = pct + '%';
  $('todayBar').classList.toggle('full', goal && t >= goal);
  $('todayGoal').textContent = goal ? (t >= goal ? `🎉 目標 ${fmtMin(goal)} 達成！` : `目標 ${fmtMin(goal)} まであと ${fmtMin(goal - t)}`) : '目標未設定';
  const s = streak();
  $('streak').textContent = `${s}日`;
  $('streakSub').textContent = s === 0 ? '今日から始めよう' : minutesOn(today()) ? '今日も記録済み 👍' : '今日も記録して記録を伸ばそう';
  const ws = weekStart(), w = sumRange(ws, 7), lw = sumRange(addDays(ws, -7), 7);
  $('weekTotal').textContent = fmtMin(w);
  $('weekSub').textContent = `先週 ${fmtMin(lw)}`;
  const next = db.exams.filter(e => daysUntil(e.date) >= 0).sort((a, b) => a.date.localeCompare(b.date))[0];
  if (next) {
    const n = daysUntil(next.date);
    $('examName').textContent = next.name + ' まで';
    $('examDays').textContent = n === 0 ? '今日！' : `あと${n}日`;
    $('examDate').textContent = fmtDate(next.date);
  } else {
    $('examName').textContent = '次の目標日'; $('examDays').textContent = '—'; $('examDate').textContent = '目標・タスクタブで登録';
  }
  const list = db.tasks.filter(x => (!x.date || x.date <= today()) && (!x.done || x.doneOn === today()));
  renderTaskList($('homeTasks'), list, '今日のタスクはありません');
}

// ---------- ストップウォッチ ----------
function fillSubjectSelect(sel) {
  const v = sel.value;
  sel.innerHTML = db.subjects.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
  if (subj(v)) sel.value = v;
}
function renderTimer() {
  const on = !!db.timer;
  $('timerStart').hidden = on; $('timerStop').hidden = !on; $('timerCancel').hidden = !on;
  $('timerSubject').disabled = on;
  if (on) $('timerSubject').value = db.timer.subjectId;
  const sec = on ? Math.floor((Date.now() - db.timer.start) / 1000) : 0;
  $('timerDisplay').textContent = `${pad(Math.floor(sec / 3600))}:${pad(Math.floor(sec / 60) % 60)}:${pad(sec % 60)}`;
  document.title = on ? `⏱ ${$('timerDisplay').textContent} - 勉強伴走アプリ` : '勉強伴走アプリ';
}
$('timerStart').onclick = () => {
  if (!db.subjects.length) return toast('先に科目を追加してください');
  db.timer = { subjectId: $('timerSubject').value, start: Date.now() }; save(); renderTimer();
};
$('timerStop').onclick = () => {
  const min = Math.max(1, Math.round((Date.now() - db.timer.start) / 60000));
  db.logs.push({ id: uid(), subjectId: db.timer.subjectId, date: ymd(new Date(db.timer.start)), minutes: min, memo: 'ストップウォッチ' });
  db.timer = null; save(); render(); toast(`${fmtMin(min)} を記録しました`);
};
$('timerCancel').onclick = () => { if (confirm('計測を破棄しますか？')) { db.timer = null; save(); renderTimer(); } };
setInterval(() => db.timer && renderTimer(), 1000);

// ---------- 記録 ----------
let logLimit = 30;
function renderLogs() {
  const logs = [...db.logs].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  $('logList').innerHTML = logs.slice(0, logLimit).map(l => {
    const s = subj(l.subjectId);
    return `<li><span class="swatch" style="background:${colorOf(l.subjectId)}"></span>
      <div class="l-main">${esc(s ? s.name : '（削除された科目）')}<div class="l-sub">${fmtDate(l.date)}${l.memo ? '・' + esc(l.memo) : ''}</div></div>
      <span class="l-min">${fmtMin(l.minutes)}</span><button class="del" data-dellog="${l.id}" aria-label="削除">✕</button></li>`;
  }).join('') || '<li class="empty">まだ記録がありません</li>';
  $('moreLogs').hidden = logs.length <= logLimit;
  $('subjectList').innerHTML = db.subjects.map(s => `<li><span class="swatch" style="background:${colorOf(s.id)}"></span>
    <span class="t-text">${esc(s.name)}</span><button class="del" data-rensub="${s.id}">名前変更</button><button class="del" data-delsub="${s.id}" aria-label="削除">✕</button></li>`).join('');
}
$('moreLogs').onclick = () => { logLimit += 30; renderLogs(); };
$('logForm').onsubmit = e => {
  e.preventDefault();
  if (!db.subjects.length) return toast('先に科目を追加してください');
  db.logs.push({ id: uid(), subjectId: $('logSubject').value, date: $('logDate').value, minutes: +$('logMinutes').value, memo: $('logMemo').value.trim() });
  save(); $('logMemo').value = ''; render(); toast('記録しました');
};
$('subjectForm').onsubmit = e => {
  e.preventDefault();
  const name = $('subjectName').value.trim(); if (!name) return;
  db.subjects.push({ id: uid(), name, slot: freeSlot() }); save(); $('subjectName').value = ''; render();
};
document.addEventListener('click', e => {
  const d = e.target.dataset;
  if (d.dellog && confirm('この記録を削除しますか？')) { db.logs = db.logs.filter(l => l.id !== d.dellog); save(); render(); }
  if (d.delsub) {
    const n = db.logs.filter(l => l.subjectId === d.delsub).length;
    if (confirm(n ? `この科目の記録 ${n} 件も削除されます。よろしいですか？` : 'この科目を削除しますか？')) {
      db.subjects = db.subjects.filter(s => s.id !== d.delsub);
      db.logs = db.logs.filter(l => l.subjectId !== d.delsub);
      if (db.timer && db.timer.subjectId === d.delsub) db.timer = null;
      save(); render();
    }
  }
  if (d.rensub) {
    const s = subj(d.rensub), name = prompt('新しい科目名', s.name);
    if (name && name.trim()) { s.name = name.trim().slice(0, 20); save(); render(); }
  }
  if (d.deltask) { db.tasks = db.tasks.filter(t => t.id !== d.deltask); save(); render(); }
  if (d.delexam) { db.exams = db.exams.filter(x => x.id !== d.delexam); save(); render(); }
});

// ---------- グラフ ----------
let range = 7, showTable = false;
document.querySelectorAll('[data-range]').forEach(b => b.onclick = () => {
  range = +b.dataset.range;
  document.querySelectorAll('[data-range]').forEach(x => x.classList.toggle('on', x === b));
  renderChart();
});
$('tableToggle').onclick = () => { showTable = !showTable; $('tableToggle').textContent = showTable ? 'グラフで見る' : '表で見る'; renderChart(); };

function chartData() {
  const start = addDays(new Date(), -(range - 1));
  const days = [...Array(range)].map((_, i) => ymd(addDays(start, i)));
  const ids = db.subjects.map(s => s.id);
  const rows = days.map(date => {
    const by = {}; let total = 0;
    for (const l of db.logs) if (l.date === date && ids.includes(l.subjectId)) { by[l.subjectId] = (by[l.subjectId] || 0) + l.minutes; total += l.minutes; }
    return { date, by, total };
  });
  return { days, rows };
}

function renderChart() {
  const { rows } = chartData();
  const used = db.subjects.filter(s => rows.some(r => r.by[s.id]));
  $('legend').innerHTML = used.length >= 2 ? used.map(s => `<span><span class="swatch" style="background:${colorOf(s.id)}"></span>${esc(s.name)}</span>`).join('') : '';
  $('dailyChart').style.display = showTable ? 'none' : 'block';
  $('dailyTable').hidden = !showTable;
  if (showTable) {
    $('dailyTable').innerHTML = `<table><thead><tr><th>日付</th>${db.subjects.map(s => `<th>${esc(s.name)}</th>`).join('')}<th>合計</th></tr></thead><tbody>` +
      rows.slice().reverse().map(r => `<tr><td>${fmtDate(r.date)}</td>${db.subjects.map(s => `<td>${r.by[s.id] ? r.by[s.id] + '分' : '—'}</td>`).join('')}<td><b>${fmtMin(r.total)}</b></td></tr>`).join('') + '</tbody></table>';
  } else drawBars(rows);

  // 科目別合計（降順の横棒）
  const totals = db.subjects.map(s => ({ s, m: rows.reduce((a, r) => a + (r.by[s.id] || 0), 0) })).filter(x => x.m).sort((a, b) => b.m - a.m);
  const max = totals[0] ? totals[0].m : 1, sum = totals.reduce((a, x) => a + x.m, 0);
  $('subjRangeLabel').textContent = `（直近${range}日・合計 ${fmtMin(sum)}）`;
  $('subjectBars').innerHTML = totals.map(({ s, m }) => `<div class="hbar"><span class="name">${esc(s.name)}</span>
    <div class="track"><div class="fill" style="width:${m / max * 100}%;background:${colorOf(s.id)}"></div></div>
    <span class="val">${fmtMin(m)}</span></div>`).join('') || '<p class="empty">この期間の記録はありません</p>';
}

function axisLabel(t) {
  t = Math.round(t); const h = Math.floor(t / 60), r = t % 60;
  return h ? (r ? `${h}h${r}m` : `${h}h`) : `${r}m`;
}
function niceMax(v) {
  const steps = [60, 120, 180, 240, 360, 480, 600, 720, 960, 1200, 1440];
  return steps.find(s => s >= v) || Math.ceil(v / 60) * 60;
}

function drawBars(rows) {
  const svg = $('dailyChart');
  const W = svg.clientWidth || 600, H = 280, m = { t: 16, r: 12, b: 28, l: 48 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b;
  const goal = db.goal.dailyMinutes;
  const yMax = niceMax(Math.max(60, goal * 1.1, ...rows.map(r => r.total)));
  const y = v => m.t + ih - v / yMax * ih;
  const band = iw / rows.length, bw = Math.max(4, Math.min(36, band * 0.6));
  const ticks = [0, .25, .5, .75, 1].map(f => f * yMax);
  let s = `<g>`;
  for (const t of ticks) s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(t)}" y2="${y(t)}" stroke="var(--grid)" stroke-width="1"/>
    <text x="${m.l - 6}" y="${y(t) + 4}" text-anchor="end">${axisLabel(t)}</text>`;
  const labelEvery = Math.ceil(rows.length / Math.max(1, Math.floor(iw / 48)));
  rows.forEach((r, i) => {
    const cx = m.l + band * i + band / 2, x = cx - bw / 2;
    let acc = 0;
    const segs = db.subjects.filter(sb => r.by[sb.id]);
    segs.forEach((sb, k) => {
      const v = r.by[sb.id], y0 = y(acc), y1 = y(acc + v);
      const gap = k < segs.length - 1 ? 0 : 0;
      const h = Math.max(1, y0 - y1 - (k > 0 ? 2 : 0)); // 2px の隙間
      const top = y0 - (k > 0 ? 2 : 0) - h;
      if (k === segs.length - 1) { // 最上段だけ上の角を丸める
        const rr = Math.min(4, h, bw / 2);
        s += `<path d="M${x},${top + h} V${top + rr} Q${x},${top} ${x + rr},${top} H${x + bw - rr} Q${x + bw},${top} ${x + bw},${top + rr} V${top + h} Z" fill="${colorOf(sb.id)}"/>`;
      } else s += `<rect x="${x}" y="${top}" width="${bw}" height="${h}" fill="${colorOf(sb.id)}"/>`;
      acc += v + gap;
    });
    if (i % labelEvery === 0 || i === rows.length - 1) {
      const d = parseYmd(r.date);
      s += `<text x="${cx}" y="${H - 8}" text-anchor="middle">${d.getMonth() + 1}/${d.getDate()}</text>`;
    }
    s += `<rect class="hit" data-i="${i}" x="${m.l + band * i}" y="${m.t}" width="${band}" height="${ih}" fill="transparent"/>`;
  });
  if (goal) s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(goal)}" y2="${y(goal)}" stroke="var(--text-secondary)" stroke-dasharray="4 4" stroke-width="1.5" pointer-events="none"/>
    <text class="goal-label" pointer-events="none" x="${W - m.r}" y="${y(goal) - 5}" text-anchor="end">目標 ${fmtMin(goal)}</text>`;
  s += `</g>`;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.innerHTML = s;

  const tip = $('tooltip');
  svg.querySelectorAll('.hit').forEach(h => {
    h.onmouseenter = h.onclick = () => {
      const r = rows[+h.dataset.i];
      svg.querySelectorAll('.hit').forEach(o => o.setAttribute('fill', 'transparent'));
      h.setAttribute('fill', 'rgba(128,128,128,.08)');
      tip.innerHTML = `<div class="head">${fmtDate(r.date)}　${fmtMin(r.total)}</div>` +
        (db.subjects.filter(sb => r.by[sb.id]).reverse().map(sb => `<div class="row"><span class="swatch" style="background:${colorOf(sb.id)}"></span>${esc(sb.name)}<b>${fmtMin(r.by[sb.id])}</b></div>`).join('') || '<div class="l-sub">記録なし</div>');
      tip.hidden = false;
      const bx = +h.getAttribute('x') + band / 2, tw = tip.offsetWidth;
      tip.style.left = Math.min(Math.max(0, bx - tw / 2), W - tw) + 'px';
      tip.style.top = '0px';
    };
  });
  svg.onmouseleave = () => { tip.hidden = true; svg.querySelectorAll('.hit').forEach(o => o.setAttribute('fill', 'transparent')); };
}
window.addEventListener('resize', () => $('tab-chart').classList.contains('on') && renderChart());

// ---------- 目標・試験 ----------
$('goalForm').onsubmit = e => { e.preventDefault(); db.goal.dailyMinutes = Math.round(+$('goalHours').value * 60); save(); render(); toast('目標を保存しました'); };
$('examForm').onsubmit = e => {
  e.preventDefault();
  db.exams.push({ id: uid(), name: $('examNameIn').value.trim(), date: $('examDateIn').value });
  save(); $('examNameIn').value = ''; render();
};
function renderGoals() {
  $('goalHours').value = db.goal.dailyMinutes / 60;
  $('examList').innerHTML = [...db.exams].sort((a, b) => a.date.localeCompare(b.date)).map(x => {
    const n = daysUntil(x.date);
    return `<li><div class="l-main">${esc(x.name)}<div class="l-sub">${fmtDate(x.date)}</div></div>
      <span class="l-min">${n > 0 ? `あと${n}日` : n === 0 ? '今日！' : '終了'}</span><button class="del" data-delexam="${x.id}" aria-label="削除">✕</button></li>`;
  }).join('') || '<li class="empty">まだ登録がありません</li>';
  const f = tfilter;
  const list = db.tasks.filter(t => f === 'all' || (f === 'done' ? t.done : !t.done))
    .sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'));
  renderTaskList($('taskList'), list, f === 'done' ? '完了したタスクはありません' : 'タスクはありません');
}

// ---------- タスク ----------
let tfilter = 'open';
document.querySelectorAll('[data-tfilter]').forEach(b => b.onclick = () => {
  tfilter = b.dataset.tfilter;
  document.querySelectorAll('[data-tfilter]').forEach(x => x.classList.toggle('on', x === b));
  renderGoals();
});
function renderTaskList(ul, list, emptyMsg) {
  ul.innerHTML = list.map(t => {
    const over = t.date && !t.done && t.date < today();
    return `<li class="${t.done ? 'done' : ''}"><input type="checkbox" data-task="${t.id}" ${t.done ? 'checked' : ''} aria-label="完了">
      <span class="t-text">${esc(t.text)}</span>${t.date ? `<span class="t-due ${over ? 'over' : ''}">${over ? '期限切れ ' : ''}${fmtDate(t.date)}</span>` : ''}
      <button class="del" data-deltask="${t.id}" aria-label="削除">✕</button></li>`;
  }).join('') || `<li class="empty">${emptyMsg}</li>`;
}
document.addEventListener('change', e => {
  const id = e.target.dataset.task; if (!id) return;
  const t = db.tasks.find(x => x.id === id);
  t.done = e.target.checked; t.doneOn = t.done ? today() : null;
  save(); render(); if (t.done) toast('おつかれさま！ ✅');
});
$('homeTaskForm').onsubmit = e => {
  e.preventDefault();
  db.tasks.push({ id: uid(), text: $('homeTaskText').value.trim(), date: today(), done: false });
  save(); $('homeTaskText').value = ''; render();
};
$('taskForm').onsubmit = e => {
  e.preventDefault();
  db.tasks.push({ id: uid(), text: $('taskText').value.trim(), date: $('taskDate').value || null, done: false });
  save(); $('taskText').value = ''; render();
};

// ---------- バックアップ ----------
$('exportBtn').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' }));
  a.download = `study-backup-${today()}.json`; a.click(); URL.revokeObjectURL(a.href);
};
$('importFile').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    if (!Array.isArray(d.subjects) || !Array.isArray(d.logs)) throw new Error();
    if (!confirm('今のデータを上書きして復元しますか？')) return;
    db = { ...defaults(), ...d }; save(); render(); toast('復元しました');
  } catch { toast('バックアップファイルを読み込めませんでした'); }
  e.target.value = '';
};

// ---------- 描画 ----------
function render() {
  fillSubjectSelect($('timerSubject')); fillSubjectSelect($('logSubject'));
  renderHome(); renderTimer(); renderLogs(); renderGoals();
  if ($('tab-chart').classList.contains('on')) renderChart();
}
$("logDate").value = today();
if (!localStorage.getItem(KEY)) save();
render();
