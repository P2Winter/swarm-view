'use strict';
const token = document.querySelector('meta[name="swarm"]').content;
const local =
  location.hostname === '127.0.0.1' && location.protocol === 'http:' && token !== 'demo';
const saved = local ? [] : demoFrames();
const myColors = [
  '#4de5e9',
  '#bb90ff',
  '#ffa456',
  '#ff7caa',
  '#6de9a9',
  '#6ba7ff',
  '#ebd672',
  '#f182ff',
  '#8ccddd',
];
const palette = new Map();
const order = new Map([...palette]);
const map = new Map(),
  labels = new Map(),
  history = [],
  log = [],
  keys = new Set();
let latest = null,
  packet = null,
  visible = [],
  projects = [],
  selected = '',
  mode = local ? 'live' : 'replay',
  tab = '',
  timer = 0,
  page = 0,
  place = 0,
  samples = saved,
  replayAt = 0;
let lastPop = '',
  lastAt = 0,
  toast = null,
  tip = '',
  lastSync = 0,
  inFlight = false;
let previousFrame = 0,
  hitList = [],
  frameCost = 0,
  frames = 0;
const short = (t) =>
  new Date(t * 1000).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  });
const age = (n) =>
  n < 6
    ? 'now'
    : n < 60
      ? n + 's ago'
      : n < 3600
        ? floor(n / 60) + 'm ago'
        : floor(n / 3600) + 'h ago';
function color(key) {
  if (!palette.has(key)) palette.set(key, palette.size % myColors.length);
  return myColors[palette.get(key)];
}
function make(tag, cls, text) {
  const el = document.createElement(tag);
  el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}
function label(r) {
  if (r.agent && r.role) return r.name + ' · ' + r.role;
  return r.name;
}
function initCloud(key) {
  if (!order.has(key)) order.set(key, order.size);
  const g = order.get(key),
    c = cloud(key, g);
  c.rgb = color(key)
    .slice(1)
    .match(/../g)
    .map((n) => parseInt(n, 16) / 255);
  c.offset = (g * 2143) % N;
  map.set(key, c);
  return c;
}
function inform(text) {
  clearTimeout(timer);
  $('message').textContent = text;
  $('message').classList.add('on');
  timer = setTimeout(() => $('message').classList.remove('on'), 3900);
}
function popup(ev) {
  if (!$('notify').checked || clean || !playing || document.hidden) return;
  const el = $('pop'),
    r = ev.row;
  el.querySelector('small').textContent =
    r.project + (r.name === r.project || r.name === r.app ? ' · ' + r.app : ' · ' + r.name);
  el.querySelector('strong').textContent = ev.action;
  el.style.setProperty('--accent', color(r.project));
  el.classList.add('visible');
  lastAt = performance.now();
  lastPop = r.project;
  clearTimeout(toast);
  toast = setTimeout(() => el.classList.remove('visible'), 3100);
  const c = map.get(r.project);
  if (c) c.attack = 1;
}
function setPacket(data, opening = false) {
  packet = data;
  const working = data.rows.filter((r) => r.state === 'working');
  const grouped = new Map();
  for (const r of working) {
    let group = grouped.get(r.project);
    if (!group) grouped.set(r.project, (group = []));
    group.push(r);
  }
  const newEvents = [];
  for (const [stamp, id, action, priority] of data.notes) {
    if (['Command finished', 'Tool call finished', 'Team update'].includes(action)) continue;
    const row = data.rows.find((x) => x.id === id);
    if (!row) continue;
    const key = stamp + id + action;
    if (keys.has(key)) continue;
    keys.add(key);
    const ev = { stamp, row, action, priority };
    if (data.now - stamp <= (opening ? 16 : 10)) newEvents.push(ev);
    log.push(ev);
  }
  if (keys.size > 1300) {
    const previous = [...keys].slice(-500);
    keys.clear();
    previous.forEach((k) => keys.add(k));
  }
  log.sort((a, b) => b.stamp - a.stamp);
  if (log.length > 100) log.length = 100;
  projects = [];
  for (const [key, rows] of grouped) {
    const c = map.get(key) || initCloud(key);
    c.units = rows.sort((a, b) => a.id.localeCompare(b.id));
    c.sessions = rows.filter((r) => !r.agent);
    c.agents = rows.filter((r) => r.agent);
    c.roots = rows.filter((r) => !r.parent || !rows.some((p) => p.id === r.parent));
    c.active = rows.reduce((sum, r) => sum + exp(-max(0, data.now - r.last) / 40), 0);
    projects.push(c);
  }
  projects.sort((a, b) => a.g - b.g);
  if (!grouped.has(selected)) selected = '';
  const leads = working.filter((r) => !r.agent).length,
    agents = working.length - leads;
  $('folder').querySelector('span').textContent =
    leads +
    (leads === 1 ? ' session · ' : ' sessions · ') +
    agents +
    (agents === 1 ? ' agent' : ' agents');
  $('empty').hidden = !!working.length;
  if (!working.length) {
    $('empty').querySelector('strong').textContent = data.ok.length
      ? 'Between tasks'
      : data.error
        ? 'Connection lost'
        : 'No activity source found';
    $('empty').querySelector('p').textContent = data.ok.length
      ? 'New sessions will appear here when work starts.'
      : data.error
        ? 'Restart the local app to reconnect.'
        : 'Start a local Codex or Claude Code session. You can also open docs/index.html for a demo.';
  }
  $('warning').hidden = !data.issues?.length;
  $('warning').textContent = (data.issues || []).join(' · ');
  layout();
  if (tab) drawer();
  const choices = newEvents.filter(
    (e) =>
      (!selected || e.row.project === selected) &&
      (e.priority >= 2 || (e.row.project !== lastPop && performance.now() - lastAt > 19000)),
  );
  choices.sort(
    (a, b) =>
      b.priority +
        (b.row.project !== lastPop ? 1.3 : 0) -
        (a.priority + (a.row.project !== lastPop ? 1.3 : 0)) || b.stamp - a.stamp,
  );
  if (choices.length && (!lastAt || performance.now() - lastAt > 3500)) popup(choices[0]);
  dirty = true;
}
const capacity = () => (w < 680 || w / h < 0.985 ? 4 : 6);
function changePage(step) {
  page =
    (page + step + Math.ceil(projects.length / capacity())) %
    Math.ceil(projects.length / capacity());
  layout();
}
function layout() {
  const cap = capacity(),
    total = Math.ceil(projects.length / cap);
  page = clamp(page, 0, max(0, total - 1));
  visible = selected
    ? projects.filter((c) => c.key === selected)
    : projects.slice(page * cap, page * cap + cap);
  $('scope').querySelector('span').textContent = selected ? '‹ All projects' : 'All projects';
  $('pages').hidden = !!selected || total < 2;
  $('pages').querySelector('span').textContent = page + 1 + ' / ' + total;
  $('labels').replaceChildren();
  labels.clear();
  const n = visible.length;
  const desktop = [
    [],
    [[0.5, 0.49, 0.42]],
    [
      [0.27, 0.48, 0.325],
      [0.73, 0.5, 0.325],
    ],
    [
      [0.285, 0.49, 0.34],
      [0.696, 0.28, 0.24],
      [0.69, 0.73, 0.234],
    ],
    [
      [0.255, 0.443, 0.296],
      [0.688, 0.236, 0.221],
      [0.548, 0.739, 0.206],
      [0.841, 0.666, 0.175],
    ],
  ];
  const narrow = [
    [],
    [[0.5, 0.49, 0.404]],
    [
      [0.5, 0.266, 0.33],
      [0.5, 0.75, 0.33],
    ],
    [
      [0.5, 0.175, 0.235],
      [0.43, 0.524, 0.227],
      [0.58, 0.842, 0.222],
    ],
    [
      [0.5, 0.226, 0.248],
      [0.27, 0.6, 0.166],
      [0.74, 0.57, 0.177],
      [0.48, 0.87, 0.163],
    ],
  ];
  const compact = w < 680 || w / h < 0.985;
  const side = tab && w >= 1000 ? 337 : 0;
  const width = w - side;
  const top = compact ? min(h * 0.22, 130) : min(h * 0.16, 99);
  const bottom = min(h * 0.23, (mode === 'live' ? 105 : 133) + (total > 1 && !selected ? 29 : 0));
  const height = max(110, h - top - bottom);
  let list = compact ? narrow[n] : desktop[n];
  if (!list)
    list = Array.from({ length: n }, (_, i) => [
      ((i % 3) + 0.5) / 3,
      (floor(i / 3) + 0.5) / 2,
      0.204,
    ]);
  const sum = visible.reduce((s, c) => s + Math.pow(c.units.length, 0.48), 0);
  visible.forEach((c, i) => {
    const [x, y, r] = list[i],
      u = min(width * (compact ? 1.2 : 0.63), height);
    c.tx = x * width;
    c.ty = top + y * height;
    c.tr = r * u * (compact ? 1 : 1.11);
    if (compact && n === 1) c.tr = min(width * 0.375, height * 0.49);
    if (!c.r) {
      c.r = c.tr;
      c.x = c.tx;
      c.y = c.ty;
    }
    c.limit = floor(
      ((N * density * Math.pow(c.units.length, 0.48)) / sum) * ($('low').checked ? 0.55 : 1),
    );
    c.lanes = gl ? ($('low').checked ? 2 : max(2, floor(15 / n))) : 0;
    const b = make('button', 'key');
    b.style.setProperty('--accent', color(c.key));
    b.setAttribute('aria-label', 'Open ' + c.key);
    b.append(make('strong', '', c.key));
    const line = make('span', 'line');
    line.appendChild(make('i', 'dot'));
    const title =
      c.sessions.length > 1
        ? c.sessions.length + ' sessions'
        : c.sessions.length
          ? c.sessions[0].app
          : 'Agents';
    const sub = c.agents.length
      ? ' · ' + c.agents.length + (' agent' + (c.agents.length === 1 ? '' : 's'))
      : '';
    line.append(document.createTextNode(title + sub));
    b.append(line);
    b.onclick = () => select(c.key);
    $('labels').append(b);
    c.el = b;
    if (($('names').checked || selected) && !(selected && compact && c.units.length > 5)) {
      for (const r of c.units) {
        const name = make('div', 'agent', r.name);
        $('labels').append(name);
        labels.set(r.id, name);
      }
    }
  });
  dirty = true;
}
function select(key) {
  selected = selected === key ? '' : key;
  if (selected && w >= 1000) {
    tab = 'working';
    drawer();
  } else if (!selected || w < 1000) {
    tab = '';
    drawer();
  }
  layout();
}
function gleam(x, y, c, rad, force) {
  const [r, g, b] = c.rgb,
    amt = force;
  point(x, y, 0, 0, r * amt * 0.55, g * amt * 0.55, b * amt * 0.55, -1, rad * 6.4);
  point(x, y, 0, 0, r * amt, g * amt, b * amt, rad, rad * 2.8);
  point(x, y, 0, 0, amt, amt, amt, rad * 0.59, rad * 1.7);
}
function lights(c) {
  const root = c.roots.length ? c.roots : c.units;
  const show = !!selected,
    rad = clamp(c.r / 160, 0.72, 1.26);
  const seen = new Set();
  function light(r, x, y, angle, level) {
    if (seen.has(r.id)) return;
    seen.add(r.id);
    const size = (r.agent ? 2.62 : 5) * rad;
    const bright =
      0.83 + 0.23 * cos(4 * clock + angle) + exp(-max(0, packet.now - r.last) / 32) * 0.61;
    gleam(x, y, c, size, bright);
    hitList.push({ x, y, r, c });
    if (!r.agent)
      for (let i = 0; i < 26; i++) {
        const a = (TAU * i) / 26,
          ring = 9.4 * rad;
        point(
          x + cos(a) * ring,
          y + sin(a) * ring,
          -sin(a) * 2,
          cos(a) * 2,
          c.rgb[0] * 0.53,
          c.rgb[1] * 0.53,
          c.rgb[2] * 0.53,
          0.56,
          1.5,
        );
      }
    const name = labels.get(r.id);
    if (name) {
      name.style.left = clamp(x, 52, w - 52) + 'px';
      name.style.top = y + (r.agent ? 8 : 14) + 'px';
    }
    const children = c.agents.filter((t) => t.parent === r.id);
    const orbit = min(c.r * (show ? 0.315 : 0.263), show ? 94 : 68) / max(1, level + 1);
    children.forEach((s, j) => {
      const a = angle + (TAU * j) / children.length + clock * (0.55 + 0.125 * level);
      const tx = x + orbit * cos(a),
        ty = y + orbit * 0.86 * sin(a);
      const length = sqrt((x - tx) ** 2 + (y - ty) ** 2);
      if (length > 10 && gl)
        point(tx, ty, tx - x, ty - y, c.rgb[0] * 0.32, c.rgb[1] * 0.32, c.rgb[2] * 0.32, -2, 1.1);
      light(s, tx, ty, a, level + 1);
    });
  }
  root.forEach((r, i) => {
    const a = (TAU * i) / root.length + clock * (0.18 + c.power * 0.04) + c.phase + 0.26;
    const orbit = c.r * (0.87 + 0.05 * sin(c.time + i));
    const x = c.x + cos(a) * orbit,
      y = c.y + sin(a) * orbit * 0.71;
    light(r, x, y, a, 0);
  });
}
function render(now) {
  requestAnimationFrame(render);
  if (document.hidden) {
    previousFrame = 0;
    return;
  }
  if (!dirty && (!playing || now - previousFrame < 1000 / ($('low').checked ? 15 : 30) - 0.8))
    return;
  const t0 = performance.now(),
    dt = previousFrame ? clamp((now - previousFrame) / 1000, 0, 0.11) : 0.03;
  previousFrame = now;
  const dtm = playing ? dt * motion : 0;
  clock += dtm;
  if (mode === 'replay' && playing && samples.length) {
    replayAt += dtm;
    if (replayAt >= 1.6) {
      replayAt = 0;
      advance((place + 1) % samples.length);
    }
  }
  const ease = playing ? 1 - exp(-dt * 5) : 1;
  cursor.strength = mix(cursor.strength, cursor.on ? 0.96 : 0, ease);
  count = 0;
  hitList = [];
  for (const c of visible) {
    c.x = mix(c.x, c.tx, ease);
    c.y = mix(c.y, c.ty, ease);
    c.r = mix(c.r, c.tr, ease);
    c.power = mix(c.power, 1 - exp(-c.active * 0.82), ease * 0.5);
    c.time += dtm * (0.45 + 0.5 * c.power);
    c.flash = mix(c.flash, c.attack, ease);
    c.attack *= exp(-dtm * 1.7);
    c.flare = c.flash;
    c.choice = (clock * 0.27) % 1;
    c.el.style.left = c.x + 'px';
    c.el.style.top = c.y + 'px';
    spine(c);
    flock(c);
    lights(c);
  }
  paint();
  dirty = false;
  frameCost += performance.now() - t0;
  frames++;
}

function drawer() {
  $('side').hidden = !tab;
  $('folder').setAttribute('aria-pressed', !!tab && tab !== 'updates');
  $('activity').setAttribute('aria-pressed', tab === 'updates');
  if (!tab) return;
  const body = $('scroll'),
    offset = body.scrollTop;
  body.replaceChildren();
  $('side').querySelector('h2').textContent =
    selected || (tab === 'updates' ? 'Activity' : 'Sessions and agents');
  for (const id of ['working', 'recent', 'updates']) $(id).classList.toggle('on', tab === id);
  const current = packet?.now || 0;
  const entry = (r, text, detail, stamp) => {
    const button = make('button', r.agent && tab !== 'updates' ? 'child' : '');
    button.style.setProperty('--accent', color(r.project));
    const col = make('span', 'stack', text);
    col.append(make('small', '', detail));
    button.append(make('i', 'dot'), col, make('span', 'stamp', age(max(0, current - stamp))));
    button.onclick = () => {
      if (!projects.some((c) => c.key === r.project)) {
        inform('This project is currently quiet.');
        return;
      }
      selected = r.project;
      tab = w >= 1000 ? 'working' : '';
      drawer();
      layout();
      const c = map.get(selected);
      if (c) c.attack = 1;
    };
    body.append(button);
  };
  if (selected) {
    const back = make('button', 'mini', '‹ All projects');
    back.onclick = () => {
      selected = '';
      drawer();
      layout();
    };
    body.append(back);
  }
  let entries = 0;
  if (tab === 'updates') {
    for (const ev of log) {
      const r = ev.row;
      if (selected && r.project !== selected) continue;
      entry(r, ev.action, r.project + ' · ' + r.name, ev.stamp);
      entries++;
    }
  } else {
    const rows = (packet?.rows || []).filter(
      (r) =>
        (r.state === 'working') === (tab === 'working') && (!selected || r.project === selected),
    );
    const groups = [...new Set(rows.map((r) => r.project))].sort(
      (a, b) => (order.get(a) ?? 999) - (order.get(b) ?? 999),
    );
    for (const k of groups) {
      const heading = make('button', 'heading', k);
      heading.style.color = color(k);
      heading.onclick = () => {
        if (projects.some((c) => c.key === k)) select(k);
        else inform('This project is currently quiet.');
      };
      body.append(heading);
      const team = rows.filter((r) => r.project === k),
        seen = new Set();
      function item(r) {
        if (seen.has(r.id)) return;
        seen.add(r.id);
        entries++;
        const unit = team.filter((x) => x.name === r.name);
        const suffix = unit.length > 1 ? ' · ' + r.id.slice(-4).toUpperCase() : '';
        const text = label(r) + suffix;
        const context = r.agent
          ? packet.rows.find((t) => t.id === r.parent)?.name || 'Agent'
          : 'Session';
        entry(
          r,
          text,
          r.app + ' · ' + context + (r.state !== 'working' ? ' · ' + r.state : ''),
          r.last,
        );
        team.filter((a) => a.parent === r.id).forEach(item);
      }
      team.filter((r) => !r.agent).forEach(item);
      team.forEach(item);
    }
  }
  if (!entries)
    body.append(
      make(
        'p',
        'dim',
        tab === 'working'
          ? 'No working sessions.'
          : tab === 'recent'
            ? 'No other sessions in this hour.'
            : 'No updates in this view yet.',
      ),
    );
  body.scrollTop = offset;
}
function openTab(target) {
  settings(false);
  tab = tab === target ? '' : target;
  drawer();
  layout();
}

function modeUI() {
  const live = mode === 'live';
  $('clip').hidden = live;
  if (!local) return;
  $('live').setAttribute('aria-pressed', live);
  $('replay').setAttribute('aria-pressed', !live);
  if (!live) {
    $('jump').max = samples.length - 1;
    $('rate').textContent = samples === saved ? 'Saved replay' : 'Recent replay';
  }
}
function advance(index) {
  if (!index || index < place) {
    keys.clear();
    log.length = 0;
  }
  place = index;
  $('jump').value = index;
  $('when').textContent = short(samples[index].now);
  setPacket(samples[index], index === 0);
}
function replay() {
  samples = local ? history.slice() : saved;
  if (!samples.length) return;
  keys.clear();
  log.length = 0;
  selected = '';
  page = 0;
  replayAt = 0;
  mode = 'replay';
  modeUI();
  advance(0);
}
async function poll() {
  if (!local || inFlight || document.hidden) return;
  inFlight = true;
  try {
    const res = await fetch('/feed', {
      headers: { 'X-Swarm-Key': token },
      cache: 'no-store',
      signal: AbortSignal.timeout(6500),
    });
    if (!res.ok) throw Error();
    const s = await res.json();
    if (!s.rows || !s.ok) throw Error();
    latest = s;
    if (s.now !== history.at(-1)?.now) history.push(s);
    if (history.length > 450) history.shift();
    $('replay').disabled = history.length < 2;
    $('replay').title =
      history.length < 2 ? 'Collecting live samples…' : 'Replay this tab’s recent activity';
    if (mode === 'live' && (playing || !packet || !packet.ok.length)) setPacket(s, !lastSync);
    lastSync = Date.now();
    $('live').classList.remove('wait');
  } catch {
    if (mode === 'live') {
      $('live').classList.add('wait');
      setPacket({ error: true, rows: [], ok: [], now: floor(Date.now() / 1000), notes: [] });
    }
  } finally {
    inFlight = false;
  }
}
function settings(open) {
  $('panel').hidden = !open;
  $('settings').setAttribute('aria-expanded', open);
  if (open && tab) {
    tab = '';
    drawer();
    layout();
  }
}
function controls() {
  settings(false);
  tab = '';
  drawer();
  layout();
  clean = !clean;
  document.body.classList.toggle('clean', clean);
  $('main').inert = clean;
  $('pop').classList.remove('visible');
}
function showPlay() {
  $('live').querySelector('span').textContent = local ? (playing ? 'Live' : 'Paused') : 'Demo';
  $('play')
    .querySelector('path')
    .setAttribute('d', playing ? 'M6 5h4v14H6zM14 5h4v14h-4z' : 'M7 4v16l13-8z');
  $('play').title = playing ? 'Pause (Space)' : 'Play (Space)';
  $('play').setAttribute('aria-label', playing ? 'Pause motion' : 'Play motion');
}
function pause() {
  playing = !playing;
  showPlay();
  dirty = true;
  if (playing && mode === 'live' && latest) setPacket(latest, true);
}
async function full() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    inform('Press H to hide the controls in this window.');
  }
}
function help() {
  settings(false);
  const link = $('source');
  const owner = location.hostname.endsWith('.github.io') ? location.hostname.split('.')[0] : null;
  const slug = location.pathname.split('/').filter(Boolean)[0];
  const fallback = document.querySelector('meta[name="repository"]')?.content;
  const address = owner && slug ? 'https://github.com/' + owner + '/' + slug : fallback;
  link.hidden = !address;
  if (address) link.href = address;
  $('help').showModal();
}
$('done').onclick = () => $('help').close();
$('about').onclick = help;
$('replay').onclick = () => {
  replay();
  if (!playing) pause();
};
$('live').onclick = async () => {
  if (!local) {
    help();
    return;
  }
  keys.clear();
  log.length = 0;
  mode = 'live';
  modeUI();
  if (!playing) pause();
  if (latest) setPacket(latest, true);
  await poll();
};
$('jump').oninput = (e) => {
  replayAt = 0;
  advance(+e.target.value);
};
$('settings').onclick = () => settings($('panel').hidden);
$('close').onclick = () => settings(false);
$('hide').onclick = controls;
$('full').onclick = full;
$('play').onclick = pause;
$('speed').onclick = () => {
  motion = motion === 1 ? 1.5 : motion === 1.5 ? 2 : motion === 2 ? 0.5 : 1;
  $('speed').textContent = motion + '×';
};
$('folder').onclick = () => openTab('working');
$('activity').onclick = () => openTab('updates');
$('dismiss').onclick = () => openTab('');
$('scope').onclick = () => {
  if (selected) select(selected);
  else openTab('working');
};
for (const key of ['working', 'recent', 'updates'])
  $(key).onclick = () => {
    tab = key;
    drawer();
  };
$('prev').onclick = () => changePage(-1);
$('next').onclick = () => changePage(1);
function display() {
  density = +$('density').value / 100;
  tails = +$('trail').value / 100;
  if (!$('notify').checked) $('pop').classList.remove('visible');
  layout();
}
for (const id of ['names', 'notify', 'low', 'density', 'trail']) {
  const el = $(id);
  try {
    const v = localStorage.getItem('swarm.display.' + id);
    if (v !== null) {
      if (el.type === 'checkbox') el.checked = v === 'true';
      else el.value = v;
    }
  } catch {}
  el.oninput = () => {
    display();
    try {
      localStorage.setItem('swarm.display.' + id, el.type === 'checkbox' ? el.checked : el.value);
    } catch {}
  };
}
document.addEventListener('pointerdown', (e) => {
  if (!$('panel').hidden && !$('panel').contains(e.target) && !$('settings').contains(e.target))
    settings(false);
});
window.addEventListener('keydown', (e) => {
  if ($('help').open || e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
  const key = e.key.toLowerCase();
  if (key === 'h') controls();
  if (key === 'f') full();
  if (key === 'escape') {
    if (clean) controls();
    else if (!$('panel').hidden) settings(false);
    else if (selected) select(selected);
    else if (tab) openTab('');
  }
  if (key === ' ' && !e.target.matches('button:focus-visible, input, summary')) {
    e.preventDefault();
    pause();
  }
});
function nearest(x, y) {
  let best = 21 ** 2,
    found = null;
  for (const a of hitList) {
    const d = (x - a.x) ** 2 + (y - a.y) ** 2;
    if (d < best) {
      best = d;
      found = a;
    }
  }
  return found;
}
field.onpointermove = (e) => {
  const x = (cursor.x = e.clientX),
    y = (cursor.y = e.clientY);
  cursor.on = true;
  const current = nearest(x, y),
    hint = $('hint');
  hint.hidden = !current;
  field.style.cursor =
    current || visible.some((c) => Math.hypot(c.x - x, c.y - y) < c.r * 1.13)
      ? 'pointer'
      : 'default';
  if (!current) return;
  const r = current.r;
  hint.textContent = label(r);
  hint.append(make('small', '', r.project + ' · ' + r.app));
  hint.style.left = clamp(x, 120, w - 120) + 'px';
  hint.style.top = max(80, y - 9) + 'px';
};
field.onpointerleave = () => {
  cursor.on = false;
  $('hint').hidden = true;
};
field.onclick = (e) => {
  $('hint').hidden = true;
  if (clean) {
    controls();
    return;
  }
  const x = e.clientX,
    y = e.clientY;
  const target = nearest(x, y)?.c || visible.find((c) => Math.hypot(c.x - x, c.y - y) < c.r * 1.2);
  if (target) select(target.key);
  else if (selected) select(selected);
  else if (tab) openTab('');
};
window.addEventListener('resize', layout);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    dirty = true;
    poll();
  }
});
display();
modeUI();
showPlay();
if (local) {
  $('replay').disabled = true;
  $('replay').title = 'Collecting live samples…';
  poll();
  setInterval(() => {
    if (!document.hidden) poll();
  }, 4000);
  setInterval(() => {
    if (document.hidden)
      fetch('/awake', { cache: 'no-store', headers: { 'X-Swarm-Key': token } }).catch(() => {});
  }, 90000);
} else {
  $('modeBox').classList.add('demo');
  $('live').title = 'Fictional project activity';
  $('live').setAttribute('aria-pressed', true);
  $('replay').textContent = 'Get app ↗';
  $('replay').title = 'Run on your computer';
  $('replay').onclick = help;
  $('clip').hidden = false;
  $('rate').textContent = 'Demo';
  $('jump').max = saved.length - 1;
  replay();
}
requestAnimationFrame(render);
