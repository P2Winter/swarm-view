'use strict';

// An invented sequence, independent of the observer. It also runs from file://.
function demoFrames() {
  const cast = [
    ['Atlas UI', 'Studio', 'Codex'],
    ['Atlas UI', 'Ember', 'Codex', 0, 'Layout'],
    ['Atlas UI', 'Flint', 'Codex', 0, 'Accessibility'],
    ['Atlas UI', 'Piper', 'Codex', 0, 'Tests'],
    ['Atlas UI', 'Design system', 'Claude'],
    ['Atlas UI', 'Echo', 'Claude', 4, 'Components'],
    ['Atlas UI', 'Rue', 'Claude', 4, 'Icons'],
    ['Atlas UI', 'Docs', 'Codex'],
    ['Atlas UI', 'Moss', 'Codex', 7, 'Examples'],
    ['Atlas UI', 'Reed', 'Codex', 7, 'Review'],
    ['Orbit API', 'Gateway', 'Codex'],
    ['Orbit API', 'Delta', 'Codex', 10, 'Routes'],
    ['Orbit API', 'Workers', 'Claude'],
    ['Field Notes', 'Editor', 'Claude'],
    ['Field Notes', 'Fern', 'Claude', 13, 'Search'],
    ['Night Sky', 'Star chart', 'Codex'],
  ];
  const stories = [
    [2, 'Accessibility check finished'],
    [11, 'Routes updated'],
    [14, 'Search index rebuilt'],
    [8, 'Examples saved', 'done'],
    [15, 'Star chart rendered'],
    [3, 'Layout tests passed', 'done'],
    [12, 'Queue drained'],
    [5, 'Component library updated'],
    [13, 'Draft saved'],
    [1, 'Mobile layout updated'],
    [6, 'Icons exported', 'done'],
    [11, 'Route tests passed', 'done'],
    [9, 'Review complete', 'done'],
    [15, 'New frame rendered'],
    [8, 'Writing examples', 'working'],
    [10, 'API schema updated'],
    [14, 'Search tests passed', 'done'],
    [3, 'Checking the layout', 'working'],
    [6, 'Building icons', 'working'],
    [12, 'Worker tests passed'],
    [11, 'Checking routes', 'working'],
    [9, 'Review started', 'working'],
    [14, 'Refreshing search', 'working'],
    [4, 'Design tokens saved'],
  ];
  const base = new Date(2025, 0, 1, 10, 30).getTime() / 1000;
  const id = (i) => 'demo-' + String(i).padStart(2, '0');
  const rows = cast.map(([project, name, app, parent, role], i) => ({
    id: id(i),
    project,
    name,
    app,
    role: role || '',
    parent: parent === undefined ? '' : id(parent),
    agent: parent !== undefined,
    last: base - i,
    state: 'working',
  }));
  const frames = [];
  for (let i = 0; i < stories.length * 3; i++) {
    const t = base + i * 4;
    const [who, action, state] = stories[Math.floor(i / 3)];
    const notes = [];
    if (i % 3 === 0) {
      if (state) rows[who].state = state;
      rows[who].last = t;
      notes.push([t, id(who), action, 3]);
    }
    const actor = rows[(i * 7) % rows.length];
    if (actor.state === 'working') actor.last = t;
    frames.push({ now: t, rows: rows.map((row) => ({ ...row })), ok: ['Codex', 'Claude'], notes });
  }
  return frames;
}
