// studio v10 画布：Vue Flow 引擎 + v10 外观（季框/连线/生成环/小地图/zoomer/空态/项目浮卡）。
// 世界坐标存 chapters.x/y、ideas.x/y；视口只在前端内存（按项目 id 记忆）。
(function () {
  window.Views = window.Views || {};
  const VFC = window.VueFlowCore || {};
  const { ref, computed, watch, onMounted, nextTick } = Vue;

  const NODE_W = 176;
  const NODE_H = 98;
  const IDEA_W = 152;

  // 评分读取：后端字段为 score（0=未评），兼容旧 review/review_score
  const scoreOf = (c) => {
    const s = Number(c && c.score) || 0;
    if (s > 0) return s;
    if (c && c.review_score != null) return Number(c.review_score);
    return c && c.review ? c.review.score : null;
  };
  // 元信息按线展示：小说字数 / 漫画尺寸 / 短剧时长
  const metaOf = (c, line) => {
    const T = window.StUI.t;
    if (line === 'novel') return `${(c.content || '').length} ${T('字', 'w')}`;
    if (line === 'comic') return c.width && c.height ? `${c.width}×${c.height}` : '';
    return c.seconds ? `${c.seconds}s` : c.width && c.height ? `${c.width}×${c.height}` : '';
  };

  // ---- 章节点 ----
  const ChapterNode = {
    name: 'ChapterNode',
    props: ['id', 'data', 'selected'],
    components: { Handle: VFC.Handle },
    setup() { return { Position: VFC.Position }; },
    template: `
      <div class="st-node" :class="{ 'st-sel': selected, 'st-gen': data.gen != null }">
        <span v-if="data.gen != null" class="st-st">
          <svg viewBox="0 0 16 16">
            <circle cx="8" cy="8" r="6" fill="none" stroke="var(--line)" stroke-width="2.5"/>
            <circle cx="8" cy="8" r="6" fill="none" stroke="var(--acc)" stroke-width="2.5"
                    pathLength="100" :stroke-dasharray="data.gen + ' 100'" stroke-linecap="round"/>
          </svg>
        </span>
        <img v-if="data.line === 'comic' && data.media" class="st-thumb" :src="data.media" :alt="data.title" loading="lazy" onerror="this.remove()" />
        <video v-else-if="data.line === 'drama' && data.media" class="st-thumb" :src="data.media" preload="metadata" muted playsinline onerror="this.remove()"></video>
        <div class="st-t">{{ data.title || '…' }}</div>
        <div class="st-m" v-if="data.meta || data.score != null">{{ data.meta }}<span v-if="data.score != null"> · {{ T('评', 'score') }} {{ data.score }}</span></div>
        <span v-if="data.gen != null" class="st-pill st-run">{{ data.gen }}%</span>
        <span v-else-if="data.done" class="st-pill st-done">{{ T('已成', 'done') }}</span>
        <span v-else class="st-pill">{{ T('待写', 'todo') }}</span>
        <Handle type="target" :position="Position.Top" />
        <Handle type="source" :position="Position.Bottom" />
      </div>`,
    methods: { T: (zh, en) => window.StUI.t(zh, en) },
  };

  // ---- 灵感卡 ----
  const IdeaNode = {
    name: 'IdeaNode',
    props: ['id', 'data'],
    components: { Handle: VFC.Handle },
    setup() { return { Position: VFC.Position }; },
    template: `
      <div class="st-idea">
        <span class="st-ix">{{ T('灵感', 'idea') }}</span>{{ data.text || '…' }}
        <Handle type="target" :position="Position.Top" />
        <Handle type="source" :position="Position.Bottom" />
      </div>`,
    methods: { T: (zh, en) => window.StUI.t(zh, en) },
  };

  // ---- 季框（虚线包围盒，不参与拖拽） ----
  const SeasonNode = {
    name: 'SeasonNode',
    props: ['data'],
    template: `
      <div class="st-frame" :style="{ width: data.w + 'px', height: data.h + 'px' }">
        <span class="st-fl">{{ data.title }}</span>
      </div>`,
  };

  // ---- 点阵底（6000×6000，随视口平移缩放，等价原型 #world 背景） ----
  const DotsNode = { name: 'DotsNode', template: `<div class="st-dots"></div>` };

  window.Views.studioCanvas = {
    components: {
      VueFlow: VFC.VueFlow,
      ChapterNode: ChapterNode,
      IdeaNode: IdeaNode,
      SeasonNode: SeasonNode,
      DotsNode: DotsNode,
    },
    props: {
      line: { type: String, default: 'novel' },
      project: { type: Object, default: null },
      chapters: { type: Array, default: () => [] },
      ideas: { type: Array, default: () => [] },
      seasons: { type: Array, default: () => [] },
      selected: { type: Number, default: -1 },
    },
    emits: ['open', 'idea-edit', 'season-rename', 'move', 'idea-move', 'idea-add', 'tidy',
      'bible', 'export', 'delete-project', 'add-chapter', 'outline', 'loaded'],
    setup(props, { emit }) {
      const StUI = window.StUI;
      const T = StUI.t;
      const vf = VFC.useVueFlow ? VFC.useVueFlow() : null;
      const viewports = new Map();          // 项目 id → {x,y,zoom}
      const viewport = ref({ x: 60, y: 60, zoom: 1 });
      const stageEl = ref(null);
      const miniEl = ref(null);
      const pv = ref(null);              // 右侧媒体预览浮卡（漫画图 / 短剧视频）

      const key = computed(() => (props.project ? props.project.id : ''));

      // 默认位置：不落库时按季序/章序铺开（8 行一列，列距 210；与 tidy 同规则）
      const ciOf = computed(() => {
        const m = {};
        props.chapters.forEach((c) => {
          const arr = bySeason.value[c.season_id] || [];
          const k = arr.findIndex((x) => x.index === c.index);
          m[c.index] = k < 0 ? 0 : k;
        });
        return m;
      });
      function positionOf(c) {
        const si = props.seasons.findIndex((s) => s.id === c.season_id);
        const ci = ciOf.value[c.index] || 0;
        const unplaced = c.x == null || (c.x === 0 && c.y === 0);
        const x = unplaced ? (si < 0 ? 0 : si) * 430 + 70 + Math.floor(ci / 8) * 210 : c.x;
        const y = unplaced ? (ci % 8) * 132 + 80 : c.y;
        return { x, y };
      }

      const bySeason = computed(() => {
        const map = {};
        props.seasons.forEach((s) => { map[s.id] = []; });
        props.chapters.forEach((c) => {
          if (!map[c.season_id]) map[c.season_id] = [];
          map[c.season_id].push(c);
        });
        Object.keys(map).forEach((k) => map[k].sort((a, b) => a.index - b.index));
        return map;
      });

      const nodes = computed(() => {
        const out = [];
        // 点阵底
        out.push({ id: '__dots', type: 'dots', position: { x: 0, y: 0 }, draggable: false, selectable: false, focusable: false, zIndex: -10 });
        // 季框
        props.seasons.forEach((s) => {
          const ms = bySeason.value[s.id] || [];
          if (!ms.length) return;
          const pts = ms.map((c) => positionOf(c));
          const x0 = Math.min(...pts.map((p) => p.x)) - 26;
          const y0 = Math.min(...pts.map((p) => p.y)) - 36;
          const x1 = Math.max(...pts.map((p) => p.x + NODE_W)) + 26;
          const y1 = Math.max(...pts.map((p) => p.y + NODE_H)) + 26;
          out.push({
            id: 'season:' + s.id,
            type: 'season',
            position: { x: x0, y: y0 },
            draggable: false,
            selectable: false,
            focusable: false,
            zIndex: -5,
            data: { title: s.title || '', w: x1 - x0, h: y1 - y0, season: s },
          });
        });
        // 章节
        props.chapters.forEach((c, i) => {
          out.push({
            id: 'ch:' + c.index,
            type: 'chapter',
            position: positionOf(c),
            draggable: true,
            selectable: false,
            data: {
              title: c.title,
              line: props.line,
              media: c.media_url || '',
              meta: metaOf(c, props.line),
              done: c.status === 'done',
              score: scoreOf(c),
              gen: StUI.state.gen['ch:' + c.index] != null ? StUI.state.gen['ch:' + c.index] : null,
              chapter: c,
            },
          });
        });
        // 灵感
        (props.ideas || []).forEach((d) => {
          out.push({
            id: 'idea:' + d.id,
            type: 'idea',
            position: { x: d.x == null ? 760 : d.x, y: d.y == null ? 120 : d.y },
            draggable: true,
            selectable: false,
            data: { text: d.text, idea: d },
          });
        });
        return out;
      });

      const edges = computed(() => {
        const out = [];
        props.seasons.forEach((s) => {
          const ms = bySeason.value[s.id] || [];
          for (let i = 0; i < ms.length - 1; i++) {
            const a = ms[i];
            const b = ms[i + 1];
            const run = StUI.state.gen['ch:' + a.index] != null || StUI.state.gen['ch:' + b.index] != null;
            out.push({
              id: `e:${a.index}-${b.index}`,
              source: 'ch:' + a.index,
              target: 'ch:' + b.index,
              type: 'default',
              class: run ? 'run' : '',
            });
          }
        });
        return out;
      });

      // ---- 视口 ----
      function stageRect() {
        return (stageEl.value && stageEl.value.getBoundingClientRect()) || { left: 0, top: 0, width: 1200, height: 800 };
      }
      function applyViewport(v) {
        viewport.value = v;
        if (vf && vf.setViewport) vf.setViewport(v);
      }
      function saveViewport() {
        if (key.value) viewports.set(key.value, { ...viewport.value });
      }
      function fit() {
        const all = props.chapters.map((c, i) => ({ ...positionOf(c, i), w: NODE_W, h: NODE_H }))
          .concat((props.ideas || []).map((d) => ({ x: d.x || 760, y: d.y || 120, w: IDEA_W, h: 40 })));
        if (!all.length) return;
        const x0 = Math.min(...all.map((c) => c.x)) - 70;
        const y0 = Math.min(...all.map((c) => c.y)) - 70;
        const x1 = Math.max(...all.map((c) => c.x + c.w)) + 50;
        const y1 = Math.max(...all.map((c) => c.y + c.h)) + 50;
        const r = stageRect();
        const z = Math.max(0.3, Math.min(1.4, Math.min((r.width - 110) / (x1 - x0), (r.height - 110) / (y1 - y0))));
        applyViewport({ x: (r.width - (x1 - x0) * z) / 2 - x0 * z, y: (r.height - (y1 - y0) * z) / 2 - y0 * z, zoom: z });
      }
      function zoomAt(f, cx, cy) {
        const r = stageRect();
        const px = cx == null ? r.left + r.width / 2 : cx;
        const py = cy == null ? r.top + r.height / 2 : cy;
        const v = viewport.value;
        const z2 = Math.max(0.3, Math.min(2.5, v.zoom * f));
        const lx = px - r.left;
        const ly = py - r.top;
        applyViewport({ x: lx - (lx - v.x) * (z2 / v.zoom), y: ly - (ly - v.y) * (z2 / v.zoom), zoom: z2 });
      }

      // 小地图几何
      const mini = computed(() => {
        const all = props.chapters.map((c, i) => ({ ...positionOf(c, i), done: c.status === 'done', gen: StUI.state.gen['ch:' + c.index] != null }))
          .concat((props.ideas || []).map((d) => ({ x: d.x || 760, y: d.y || 120, idea: true })));
        if (!all.length) return null;
        const x0 = Math.min(...all.map((c) => c.x)) - 50;
        const y0 = Math.min(...all.map((c) => c.y)) - 50;
        const x1 = Math.max(...all.map((c) => c.x)) + 200;
        const y1 = Math.max(...all.map((c) => c.y)) + 140;
        const sc = Math.min(148 / (x1 - x0), 96 / (y1 - y0));
        const r = stageRect();
        const v = viewport.value;
        return {
          dots: all.map((c) => ({
            x: (c.x - x0) * sc,
            y: (c.y - y0) * sc,
            cls: c.idea ? 'idea' : (c.done ? 'done' : (c.gen ? 'run' : '')),
          })),
          vp: {
            x: (-v.x / v.zoom - x0) * sc,
            y: (-v.y / v.zoom - y0) * sc,
            w: (r.width / v.zoom) * sc,
            h: (r.height / v.zoom) * sc,
          },
          x0, y0, sc,
        };
      });
      function miniJump(e) {
        if (!mini.value) return;
        const r = (miniEl.value && miniEl.value.getBoundingClientRect()) || { left: 0, top: 0 };
        const { x0, y0, sc } = mini.value;
        const wx = x0 + (e.clientX - r.left) / sc;
        const wy = y0 + (e.clientY - r.top) / sc;
        const s = stageRect();
        const z = viewport.value.zoom;
        applyViewport({ x: s.width / 2 - wx * z, y: s.height / 2 - wy * z, zoom: z });
      }

      // ---- 事件 ----
      function openPv(c) {
        if (!c || !c.media_url || props.line === 'novel') return false;
        pv.value = { title: c.title, media: c.media_url, line: props.line, meta: metaOf(c, props.line), score: scoreOf(c) };
        return true;
      }
      function onNodeClick({ node }) {
        if (!node || node.type !== 'chapter') return;
        const c = node.data.chapter;
        // 漫画/短剧有媒体 → 右侧悬浮预览；其余（小说/无媒体）→ 打开编辑 sheet
        if (openPv(c)) return;
        emit('open', c);
      }
      function onNodeDblClick({ node }) {
        if (!node) return;
        if (node.type === 'chapter') emit('open', node.data.chapter);
        else if (node.type === 'idea') emit('idea-edit', node.data.idea);
        else if (node.type === 'season') emit('season-rename', node.data.season);
      }
      function onNodeDragStop({ node }) {
        if (!node) return;
        if (node.type === 'chapter') {
          emit('move', { index: node.data.chapter.index, x: Math.round(node.position.x), y: Math.round(node.position.y) });
        } else if (node.type === 'idea') {
          emit('idea-move', { id: node.data.idea.id, x: Math.round(node.position.x), y: Math.round(node.position.y) });
        }
      }
      function onWheel(e) {
        if (!(e.ctrlKey || e.metaKey)) return;      // 其余滚轮交给 Vue Flow 平移
        e.preventDefault();
        e.stopPropagation();
        zoomAt(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX, e.clientY);
      }
      function onViewportChange(v) {
        if (v && typeof v.zoom === 'number') {
          viewport.value = { x: v.x, y: v.y, zoom: v.zoom };
          saveViewport();
        }
      }

      // 生成进度就地刷新节点数据
      watch(() => StUI.state.gen, () => {
        if (!vf || !vf.getNodes) return;
        vf.getNodes.value.forEach((n) => {
          if (n.type !== 'chapter') return;
          const pct = StUI.state.gen[n.id] != null ? StUI.state.gen[n.id] : null;
          if (n.data) n.data.gen = pct;
        });
      }, { deep: true });

      watch(key, () => {
        const v = viewports.get(key.value);
        if (v) applyViewport(v);
        else nextTick(() => fit());
      });
      watch(() => props.id, () => { pv.value = null; });

      onMounted(() => {
        const v = viewports.get(key.value);
        if (v) applyViewport(v);
        else nextTick(() => fit());
      });
      // #pv=<index> 深链：直接打开该章节的右侧预览（分享 / 截图用）
      const tryHashPv = () => {
        const m = /#pv=(\d+)/.exec(location.hash || '');
        if (!m) return false;
        const c = props.chapters.find((x) => x.index === Number(m[1]));
        return c ? openPv(c) : false;
      };
      if (!tryHashPv()) {
        const stop = watch(() => props.chapters.length, () => { if (tryHashPv()) stop(); });
      }

      return {
        T, vf, nodes, edges, viewport, stageEl, miniEl, mini, pv,
        fit, zoomAt, miniJump, onNodeClick, onNodeDblClick, onNodeDragStop, onWheel, onViewportChange,
        nodeTypes: { chapter: ChapterNode, idea: IdeaNode, season: SeasonNode, dots: DotsNode },
      };
    },
    template: `
      <div class="st-stage" ref="stageEl" @wheel="onWheel">
        <VueFlow
          :nodes="nodes" :edges="edges" :node-types="nodeTypes"
          :default-viewport="viewport" :min-zoom="0.3" :max-zoom="2.5"
          :nodes-draggable="true" :nodes-connectable="false" :elements-selectable="false"
          :pan-on-scroll="true" :zoom-on-scroll="false" :zoom-on-double-click="false"
          :prevent-scrolling="true" :fit-view-on-init="false"
          :apply-default="false" :elevate-nodes-on-select="false" :elevate-edges-on-select="false"
          @node-click="onNodeClick" @node-double-click="onNodeDblClick"
          @node-drag-stop="onNodeDragStop" @viewport-change-end="onViewportChange"
        />

        <!-- 项目浮卡 -->
        <div v-if="project" class="st-pfloat" @wheel.stop>
          <div class="st-pfh">{{ project.title }}</div>
          <button class="st-pfbtn" @click="$emit('bible')">{{ T('设定集', 'Story bible') }}</button>
          <button class="st-pfbtn" @click="$emit('export')">{{ T('导出', 'Export') }}</button>
          <button class="st-pfbtn" @click="$emit('delete-project')">{{ T('删除项目', 'Delete project') }}</button>
        </div>

        <!-- 媒体预览浮卡（漫画图 / 短剧视频），点章节节点打开 -->
        <div v-if="pv" class="st-pv" @wheel.stop>
          <div class="st-pvh">
            <span class="st-pvt">{{ pv.title }}</span>
            <button class="st-pvx" :title="T('关闭', 'Close')" @click="pv = null">
              <svg class="ic" viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8"/></svg>
            </button>
          </div>
          <img v-if="pv.line === 'comic'" class="st-pvimg" :src="pv.media" :alt="pv.title" />
          <video v-else class="st-pvimg" :src="pv.media" controls muted playsinline preload="metadata"></video>
          <div class="st-pvmeta">{{ pv.meta }}<span v-if="pv.score != null"> · {{ T('评', 'score') }} {{ pv.score }}</span></div>
        </div>

        <!-- 空项目 -->
        <div v-if="project && !chapters.length" class="st-blank" style="display:block">
          <div class="st-big">{{ T('白纸也是开始', 'A blank page is a start') }}</div>
          <div>{{ T('点顶栏 ＋ 落一章，或按', 'Hit ＋ up top to add a chapter, or press') }} <span class="st-kbd">⌘K</span></div>
          <div style="margin-top:12px;display:flex;gap:8px;justify-content:center;pointer-events:auto">
            <button class="st-btn" @click="$emit('add-chapter')">{{ T('落一章', 'Add chapter') }}</button>
            <button class="st-btn" @click="$emit('outline')">{{ T('一键大纲', 'Outline') }}</button>
          </div>
        </div>

        <!-- 缩放器 -->
        <div class="st-zoomer" @wheel.stop>
          <button :title="T('缩小', 'Zoom out')" @click="zoomAt(1/1.2)">
            <svg class="ic" viewBox="0 0 16 16"><circle cx="7" cy="7" r="4.4"/><path d="M5.2 7h3.6M10.4 10.4L14 14"/></svg>
          </button>
          <span class="st-z">{{ Math.round(viewport.zoom * 100) }}%</span>
          <button :title="T('放大', 'Zoom in')" @click="zoomAt(1.2)">
            <svg class="ic" viewBox="0 0 16 16"><circle cx="7" cy="7" r="4.4"/><path d="M5.2 7h3.6M7 5.2v3.6M10.4 10.4L14 14"/></svg>
          </button>
          <button :title="T('适配', 'Fit')" @click="fit()">
            <svg class="ic" viewBox="0 0 16 16"><path d="M2.5 5.5v-3h3M13.5 5.5v-3h-3M2.5 10.5v3h3M13.5 10.5v3h-3"/></svg>
          </button>
        </div>

        <!-- 小地图 -->
        <div class="st-mini" ref="miniEl" @click.stop="miniJump" @wheel.stop v-if="mini">
          <span v-for="(d, i) in mini.dots" :key="i" class="st-d" :class="d.cls ? 'st-' + d.cls : ''"
                :style="{ left: d.x + 'px', top: d.y + 'px' }"></span>
          <span class="st-vp" :style="{ left: mini.vp.x + 'px', top: mini.vp.y + 'px', width: mini.vp.w + 'px', height: mini.vp.h + 'px' }"></span>
        </div>
      </div>`,
  };
})();
