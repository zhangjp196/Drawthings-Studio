// Run with: node --test tests/test_creation_flow.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

function runtime(kind) {
  const c = { console };
  c.window = c;
  vm.createContext(c);
  vm.runInContext(fs.readFileSync(path.join(root, 'static/vendor/vue.global.prod.js'), 'utf8'), c);
  Object.assign(c, {
    ref: c.Vue.ref, computed: c.Vue.computed, reactive: c.Vue.reactive,
    watch: c.Vue.watch, nextTick: c.Vue.nextTick, onMounted: () => {},
    VueFlowCore: { VueFlow: {} }, I18N: { t: key => key },
    Tasks: { store: c.Vue.reactive({ jobs: {} }) }, API: {}, router: {},
    document: { querySelector: () => null },
  });
  for (const name of [`creation-flow-${kind}`, `project-flow-${kind}`, `project-${kind}`]) {
    vm.runInContext(fs.readFileSync(path.join(root, `static/spa/js/views/${name}.js`), 'utf8'), c);
  }
  return c;
}

for (const kind of ['comic', 'drama']) {
  test(`${kind}: saved state and navigation through creation nodes`, async () => {
    const c = runtime(kind), events = [];
    const props = c.Vue.reactive({ project: { first_image_url: '' },
      seasons: [{ id: 's1', arc: '', characters: [], first_image_url: '' },
        { id: 's2', arc: 'outline', characters: [{ name: 'A' }], first_image_url: 'cover' }],
      chapters: [{ season_id: 's2', index: 15, status: 'done', media_url: 'media' },
        { season_id: 's2', index: 16, status: 'planned', media_url: '' }], seasonId: 'overall' });
    const component = c.Views[`${kind}CreationFlow`];
    const flow = component.setup(props, { emit: (...args) => events.push(args) });
    assert.equal(flow.expanded.value, true);
    assert.match(component.template, /:aria-expanded="expanded"/);
    assert.match(component.template, /height: 220px/);
    assert.match(flow.items.value[0].label, /flowPending/);
    assert.match(flow.items.value[1].label, /flowPending/);
    props.seasonId = 's2';
    await c.Vue.nextTick();
    assert.equal(flow.selectedId.value, 's2');
    assert.match(flow.items.value[1].label, /flowDone/);
    assert.match(flow.items.value[2].label, /1$/);
    assert.match(flow.items.value[3].label, /flowDone/);
    assert.match(flow.items.value[5].label, /1\/2$/);
    assert.match(flow.items.value[6].label, /1\/2$/);
    assert.equal(flow.items.value[7].status, '', 'export has no invented completion status');
    flow.onNodeClick({ node: { id: 'chars' } });
    assert.equal(events[0][0], 'open-step');
    assert.equal(events[0][1].target, 'chars');
    assert.equal(events[0][1].seasonId, 's2');
    props.chapters[1].status = 'done';
    props.chapters[1].media_url = 'media2';
    assert.match(flow.items.value[5].label, /2\/2$/);
    assert.match(flow.items.value[6].label, /2\/2$/);

    const page = c.Views[kind === 'comic' ? 'projectComic' : 'projectDrama'].setup({ id: 'p1' });
    page.data.value = { project: {}, seasons: props.seasons, chapters: props.chapters };
    for (const [target, tab, sub] of [['arc', 'outline', 'arc'], ['chars', 'outline', 'chars'],
      ['cover', 'outline', 'cover'], ['chapters', 'chapters', null], ['generate', 'chapters', null],
      ['preview', 'chapters', null], ['export', 'done', null]]) {
      page.openCreationStep({ target, seasonId: 's2' });
      assert.equal(page.seasonId.value, 's2');
      assert.equal(page.tab.value, tab);
      if (sub) assert.equal(page.oSub.value, sub);
    }
    page.openCreationStep({ target: 'project-cover' });
    assert.equal(page.seasonId.value, 'overall');
    await c.Vue.nextTick();
  });
}
