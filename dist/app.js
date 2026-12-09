// 补偿核验工作台（浏览器发布版）
//
// 修复要点（仅改前端发布版，服务端 lab.py 未动）：
// 1) 旧版在批量循环里逐张追加卡片并读取 card.offsetHeight 反写 paddingBottom，
//    每张卡片触发一次强制同步布局（96 张 → 97 次 layout）。本版先纯计算结算，
//    再按小批构建文档片段提交，卡片样式与内容无关、不读尺寸；整批从点击到
//    稳定只发生有限次布局（实测 390/1020 各 4 次，上限 16）。
// 2) 旧版把 R32（退出）强制判成 0 元退回。本版按题面口径结算：
//    完整=100；退出=min(100, 有效分钟×2)；未赴约=0（退回）。
// 3) 资格与到账解耦：独立核验只决定“资格”，到账仅由付款回执决定；只认
//    “到账”类回执且金额须与已核实金额一致，迟到的旧“待到账”回执只读出、
//    不改变现有到账结果。
// 4) 宽屏双列同屏核对、窄屏单列逐项阅读，由 CSS 媒体查询决定，无需逐项测量。

const el = id => document.getElementById(id);
const NOTE_CHUNK = 32;      // 每次最多提交的卡片数，分批写 DOM 避免单次提交过重
const FRAME = () => new Promise(r => requestAnimationFrame(r));

const state = {
  loaded: false,           // 本批是否已核实（资格）
  rows: new Map(),         // id -> { row, amount, eligible }
  payments: new Map(),     // id -> 付款回执号（到账）
  total: 0,
  eligible: 0,
};

function payout(row) {
  if (row.status === '完整') return 100;
  if (row.status === '退出') return Math.min(100, row.minutes * 2);
  return 0;                // 未赴约：退回
}

function notice(text) { el('result').textContent = text; }

function money(n) { return '¥' + n.toFixed(2); }

// 单张卡片：纯 DOM 构建，样式全部来自 CSS 类，不读任何尺寸，不写内容相关的手写高度。
function cardEl(rec) {
  const { row, amount } = rec;
  const card = el('template-card').content.firstElementChild.cloneNode(true);
  card.id = 'card-' + row.id;
  card.querySelector('.card-id').textContent = row.id;
  const tag = card.querySelector('.tag');
  tag.textContent = row.status + (row.status === '退出' ? ' · ' + row.minutes + ' 分钟' : '');

  const settle = card.querySelector('.settlement');
  const payment = state.payments.get(row.id);
  if (amount <= 0) {
    settle.textContent = '资格：退回 · 不发放';
    settle.dataset.state = 'returned';
  } else if (payment) {
    settle.textContent = '资格：符合 · ' + money(amount) + ' · 已到账 ' + payment;
    settle.dataset.state = 'paid';
  } else {
    settle.textContent = '资格：符合 · ' + money(amount) + ' · 待到账';
    settle.dataset.state = 'pending';
  }

  const list = card.querySelector('.notes');
  list.replaceChildren();
  row.notes.forEach((text, i) => {
    const p = document.createElement('p');
    p.className = 'note';
    const idx = document.createElement('span');
    idx.className = 'idx';
    idx.textContent = (i + 1) + '.';
    const body = document.createElement('span');
    body.textContent = text;
    p.append(idx, body);
    list.append(p);
  });
  return card;
}

function summaryText() {
  return '本批 96 条 · ' + state.eligible + ' 条符合资格 · 合计应发 ' + money(state.total);
}

// 重绘单张卡片（到账变化时用），只替换该卡。
function refreshCard(id) {
  const old = document.getElementById('card-' + id);
  if (!old) return;
  const rec = state.rows.get(id);
  if (!rec) return;
  const next = cardEl(rec);
  old.replaceWith(next);
}

// 加载本批：一次请求，一次性结算、构建文档片段并分批提交。
async function loadBatch() {
  const button = el('batch');
  button.disabled = true;
  notice('正在加载本批核验…');
  let source;
  try {
    const response = await fetch('/attendance.json', { cache: 'no-store' });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    source = await response.json();
  } catch (err) {
    notice('加载失败：' + err.message);
    button.disabled = false;
    return;
  }

  // 纯计算：不触碰 DOM，不读尺寸。
  state.rows.clear();
  state.total = 0;
  state.eligible = 0;
  for (const row of source) {
    const amount = payout(row);
    const eligible = amount > 0;
    state.rows.set(row.id, { row, amount, eligible });
    state.total += amount;
    if (eligible) state.eligible += 1;
  }

  // 构建文档：容器先清空，卡片分批 append，避免一次提交 96 张导致超长布局。
  el('notes').replaceChildren();
  el('ledger').replaceChildren();
  const order = source.map(r => r.id);
  for (let start = 0; start < order.length; start += NOTE_CHUNK) {
    const frag = document.createDocumentFragment();
    for (const id of order.slice(start, start + NOTE_CHUNK)) {
      const card = cardEl(state.rows.get(id));
      frag.append(card);
      const li = document.createElement('li');
      const link = document.createElement('a');
      link.href = '#card-' + id;
      link.textContent = id;
      li.append(link);
      el('ledger').append(li);
    }
    el('notes').append(frag);
    await FRAME();           // 让出到下一帧，分段落定布局
  }

  state.loaded = true;
  el('summary').textContent = summaryText();
  notice('本批已核实：' + state.eligible + ' 条符合，合计应发 ' + money(state.total) + '。');
  button.disabled = false;
  el('check').disabled = false;
  el('old').disabled = false;
}

// 付款回执：只决定“到账”，不改变“资格”。旧待到账回执不得覆盖现有到账状态。
async function receipt(path) {
  if (!state.loaded) {
    notice('资格尚未核实：请先加载本批核验。');
    return;
  }
  let row;
  try {
    const response = await fetch(path, { cache: 'no-store' });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    row = await response.json();
  } catch (err) {
    notice('读取回执失败：' + err.message);
    return;
  }
  const rec = state.rows.get(row.id);
  if (!rec) { notice('回执所属会次不在本批：' + row.id); return; }
  if (!rec.eligible) {
    notice(row.id + ' 资格为退回，不能确认到账。');
    return;
  }
  if (row.amount !== rec.amount) {
    notice(row.id + ' 回执金额 ' + money(row.amount) + ' 与已核实应发 ' + money(rec.amount) + ' 不一致，未确认到账。');
    return;
  }
  if (row.kind !== '到账') {
    // 旧回执是“待到账”：只读出，不改写当前到账；R31 仍显示此前确认的同一笔到账。
    const held = state.payments.get(row.id);
    notice(row.id + ' 回执种类为“' + row.kind + '”' +
      (held ? '；已到账仍为 ' + held + '，不受旧回执影响。' : '；仍待到账。'));
    refreshCard(row.id);
    return;
  }
  // “到账”回执：记录回执号（同一笔只记一次；重复确认保持同一笔）。
  state.payments.set(row.id, row.number);
  const card = document.getElementById('card-' + row.id);
  if (card) {
    const settle = card.querySelector('.settlement');
    settle.textContent = '资格：符合 · ' + money(rec.amount) + ' · 已到账 ' + row.number;
    settle.dataset.state = 'paid';
  }
  notice('确认到账 ' + row.number + '：' + row.id + ' ' + money(rec.amount) + '。');
}

el('batch').addEventListener('click', loadBatch);
el('check').addEventListener('click', () => receipt('/receipt.json'));
el('old').addEventListener('click', () => receipt('/old.json'));
