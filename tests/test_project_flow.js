// Run with: node --test tests/test_project_flow.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
function runtime() {
  const context = { console };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'static/vendor/vue.global.prod.js'), 'utf8'), context);
  Object.assign(context, {
    ref: context.Vue.ref, computed: context.Vue.computed, reactive: context.Vue.reactive,
    watch: context.Vue.watch, nextTick: context.Vue.nextTick, onMounted: () => {},
    VueFlowCore: { VueFlow: {} }, I18N: { t: (key, ...args) => `${key}(${args.join(',')})` },
    Tasks: { store: context.Vue.reactive({ jobs: {} }) }, router: {}, API: {},
    document: { querySelector: () => null },
  });
  for (const file of ['project-flow-comic', 'project-flow-drama', 'project-comic', 'project-drama']) {
    vm.runInContext(fs.readFileSync(path.join(root, `static/spa/js/views/${file}.js`), 'utf8'), context);
  }
  return context;
}

for (const [kind, flow, project, prefix] of [
  ['comic', 'comicProjectFlow', 'projectComic', 'p'],
  ['drama', 'dramaProjectFlow', 'projectDrama', 'd'],
]) {
  test(`${kind}: flow navigates between seasons and preserves global chapter index`, async () => {
    const c = runtime(), events = [];
    const props = { projectId: 'p1', seasons: [{ id: 's1', number: 1 }, { id: 's2', number: 2 }],
      chapters: [{ season_id: 's1', index: 0, status: 'done' }, { season_id: 's2', index: 15, status: 'done' }] };
    const view = c.Views[flow].setup(props, { emit: (...args) => events.push(args) });
    view.open(view.pageItems.value[1]);
    await c.Vue.nextTick();
    assert.equal(view.scope.value, 's2');
    assert.equal(view.pageItems.value[0].index, 15);
    view.open(view.pageItems.value[0]);
    assert.deepEqual(events[1], ['open-chapter', 's2', 15]);

    const page = c.Views[project].setup({ id: 'p1' });
    page.data.value = { project: {}, seasons: props.seasons, chapters: props.chapters };
    page.openFlowChapter('s2', 15);
    await c.Vue.nextTick();
    assert.equal(page.seasonId.value, 's2');
    assert.equal(page.cur.value, 15);
    assert.equal(page.curCh.value.index, 15);
    assert.equal(page.tab.value, 'chapters');
    page.selectSeason('s1');
    page.selectSeason('s2');
    assert.equal(page.cur.value, 15);
    c.API.get = async () => page.data.value;
    await page.load();
    assert.equal(page.curCh.value.index, 15, 'reload must retain a valid global index');
  });

  test(`${kind}: pages, persisted statuses and matching running jobs`, async () => {
    const c = runtime();
    c.Tasks.store.jobs = {
      match: { id: 'match', scope: kind, target_id: 'p1', status: 'running', note: 'working' },
      otherProject: { id: 'otherProject', scope: kind, target_id: 'p2', status: 'running' },
      otherScope: { id: 'otherScope', scope: kind === 'comic' ? 'drama' : 'comic', target_id: 'p1', status: 'running' },
      finished: { id: 'finished', scope: kind, target_id: 'p1', status: 'done' },
    };
    const chapters = Array.from({ length: 65 }, (_, i) => ({ season_id: 's1', index: i + 15,
      status: i === 0 ? 'done' : i === 1 ? 'error' : 'planned' }));
    const view = c.Views[flow].setup({ projectId: 'p1', seasons: [{ id: 's1', number: 1 }], chapters }, { emit: () => {} });
    assert.equal(view.expanded.value, true, 'flow is visible when the project opens');
    assert.equal(view.runningJobs.value.length, 1);
    assert.equal(view.runningJobs.value[0].note, 'working');
    assert.match(view.pageItems.value[0].label, /1\/65/);
    view.open(view.pageItems.value[0]);
    await c.Vue.nextTick();
    assert.equal(view.pages.value, 3);
    assert.equal(view.pageItems.value.length, 30);
    assert.match(view.pageItems.value[0].label, new RegExp(`${prefix}\\.flowDone`));
    assert.match(view.pageItems.value[1].label, new RegExp(`${prefix}\\.flowError`));
    assert.match(view.pageItems.value[2].label, new RegExp(`${prefix}\\.flowPending`));
    assert.equal(view.nodes.value.length, 30);
    view.page.value = 2;
    assert.equal(view.pageItems.value.length, 5);
    assert.equal(view.pageItems.value[0].index, 75);
    assert.equal(view.nodes.value.length, 5);
    assert.match(c.Views[flow].template, /:key="scope \+ ':' \+ page/);
    c.Tasks.store.jobs.match.status = 'done';
    assert.equal(view.runningJobs.value.length, 0);
  });
}
