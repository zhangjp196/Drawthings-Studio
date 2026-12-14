// 共享画布板：章节节点 + 灵感便签 + 季框连线的无限画布视图（类型无关基础设施，三线共用）。
// 滚轮平移 · ⌘/Ctrl+滚轮缩放（clamp 0.3–2.5）· 拖节点/便签改位置（松手 emit 持久化）·
// 双击空白处新建便签（内联编辑）· 双击季框改名 · 双击灵感卡改写 · HUD 适配/排布 ·
// 右下角小地图（状态色点 + 点击跳转视口）。设计规格见 prototype/design/03-canvas.md。
window.Views = window.Views || {};
Views.canvasBoard = {
  props: {
    chapters: { type: Array, default: () => [] },
    ideas: { type: Array, default: () => [] },
    seasons: { type: Array, default: () => [] },
  },
  emits: ['position', 'select', 'idea-add', 'idea-move', 'idea-del', 'open', 'season-rename', 'idea-edit', 'tidy'],
  data() {
    return { tx: 60, ty: 60, z: 1, drag: null, composer: null, stageW: 800, stageH: 500 };
  },
  computed: {
    worldStyle() {
      return { transform: `translate(${this.tx}px, ${this.ty}px) scale(${this.z})` };
    },
    mmBox() {
      const pts = [...this.chapters.map((c) => [c.x || 0, c.y || 0]), ...this.ideas.map((i) => [i.x || 0, i.y || 0])];
      if (!pts.length) return null;
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      const minX = Math.min(...xs);
      const minY = Math.min(...ys);
      return { minX, minY, w: Math.max(1, Math.max(...xs) - minX + 220), h: Math.max(1, Math.max(...ys) - minY + 160) };
    },
    mmView() {
      if (!this.mmBox) return null;
      const b = this.mmBox;
      const x0 = -this.tx / this.z;
      const y0 = -this.ty / this.z;
      return {
        left: (((x0 - b.minX) / b.w) * 100).toFixed(2) + '%',
        top: (((y0 - b.minY) / b.h) * 100).toFixed(2) + '%',
        width: ((this.stageW / this.z / b.w) * 100).toFixed(2) + '%',
        height: ((this.stageH / this.z / b.h) * 100).toFixed(2) + '%',
      };
    },
    // 季框：季内章节 min/max 外扩（节点 176×98 + 边距 26/36，规格 pad≈50/140 量级，v10 数值）。
    seasonFrames() {
      const out = [];
      for (const s of this.seasons || []) {
        const ms = this.chapters.filter((c) => c.season_id === s.id);
        if (!ms.length) continue;
        const xs = ms.map((c) => c.x || 0);
        const ys = ms.map((c) => c.y || 0);
        const minX = Math.min(...xs);
        const minY = Math.min(...ys);
        out.push({
          season_id: s.id,
          name: s.title || '',
          x: minX - 26,
          y: minY - 36,
          w: Math.max(...xs) - minX + 176 + 52,
          h: Math.max(...ys) - minY + 98 + 72,
        });
      }
      return out;
    },
    // 季内相邻章节连线（按 index 排序）；任一端运行态 → 强调色。
    seasonEdges() {
      const out = [];
      for (const s of this.seasons || []) {
        const ms = this.chapters
          .filter((c) => c.season_id === s.id)
          .sort((a, b) => (a.index || 0) - (b.index || 0));
        for (let i = 0; i < ms.length - 1; i++) {
          out.push({ a: ms[i], b: ms[i + 1], run: this.isRunning(ms[i]) || this.isRunning(ms[i + 1]) });
        }
      }
      return out;
    },
  },
  mounted() {
    injectCanvasCss();
    const box = this.$refs.stage && this.$refs.stage.getBoundingClientRect();
    if (box) {
      this.stageW = box.width || 800;
      this.stageH = box.height || 500;
    }
  },
  methods: {
    onWheel(e) {
      if (e.ctrlKey || e.metaKey) {
        const f = e.deltaY < 0 ? 1.1 : 0.9;
        this.z = Math.max(0.3, Math.min(2.5, this.z * f));
      } else {
        this.tx -= e.deltaX;
        this.ty -= e.deltaY;
      }
    },
    nodeDown(e, c) {
      this.drag = { c, sx: e.clientX, sy: e.clientY, ox: c.x || 0, oy: c.y || 0 };
      e.currentTarget.setPointerCapture(e.pointerId);
      e.preventDefault();
    },
    nodeMove(e) {
      if (!this.drag) return;
      this.drag.c.x = this.drag.ox + (e.clientX - this.drag.sx) / this.z;
      this.drag.c.y = this.drag.oy + (e.clientY - this.drag.sy) / this.z;
    },
    nodeUp() {
      if (!this.drag) return;
      const c = this.drag.c;
      this.drag = null;
      this.$emit('position', { index: c.index, x: Math.round(c.x), y: Math.round(c.y) });
    },
    ideaDown(e, i) {
      this.drag = { i, sx: e.clientX, sy: e.clientY, ox: i.x || 0, oy: i.y || 0 };
      e.currentTarget.setPointerCapture(e.pointerId);
      e.preventDefault();
    },
    ideaMove(e) {
      if (!this.drag || !this.drag.i) return;
      this.drag.i.x = this.drag.ox + (e.clientX - this.drag.sx) / this.z;
      this.drag.i.y = this.drag.oy + (e.clientY - this.drag.sy) / this.z;
    },
    ideaUp() {
      if (!this.drag || !this.drag.i) return;
      const i = this.drag.i;
      this.drag = null;
      this.$emit('idea-move', { id: i.id, x: Math.round(i.x), y: Math.round(i.y) });
    },
    stageDbl(e) {
      if (e.target.closest('.canvas-node, .canvas-idea, .canvas-composer')) return;
      const rect = this.$refs.stage.getBoundingClientRect();
      this.composer = {
        x: (e.clientX - rect.left - this.tx) / this.z,
        y: (e.clientY - rect.top - this.ty) / this.z,
        text: '',
      };
    },
    confirmIdea() {
      const text = (this.composer && this.composer.text || '').trim();
      if (!text || !this.composer) return;
      this.$emit('idea-add', { text, x: Math.round(this.composer.x), y: Math.round(this.composer.y) });
      this.composer = null;
    },
    delIdea(i) {
      this.$emit('idea-del', { id: i.id });
    },
    fit() {
      const pts = [...this.chapters.map((c) => [c.x || 0, c.y || 0]), ...this.ideas.map((i) => [i.x || 0, i.y || 0])];
      if (!pts.length) return;
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      const w = Math.max(1, Math.max(...xs) - Math.min(...xs) + 220);
      const h = Math.max(1, Math.max(...ys) - Math.min(...ys) + 160);
      const box = this.$refs.stage.getBoundingClientRect();
      this.z = Math.max(0.3, Math.min(1.4, Math.min(box.width / w, box.height / h)));
      this.tx = -Math.min(...xs) * this.z + 40;
      this.ty = -Math.min(...ys) * this.z + 40;
    },
    mmPos(p) {
      const b = this.mmBox;
      if (!b) return {};
      return {
        left: (((p.x || 0) - b.minX) / b.w) * 100 + '%',
        top: (((p.y || 0) - b.minY) / b.h) * 100 + '%',
      };
    },
    pick(c) {
      this.$emit('select', c);
      this.$emit('open', { chapter: c });
    },
    // 运行态：view 字段 status 为 running/gen（生成中）时连线/节点用强调色 + 生成环。
    isRunning(c) {
      return ['running', 'gen'].includes(c.status);
    },
    seasonDbl(f) {
      this.$emit('season-rename', { season_id: f.season_id, name: f.name });
    },
    ideaDbl(i) {
      this.$emit('idea-edit', { idea: i });
    },
    tidy() {
      this.$emit('tidy');
    },
    // 季内相邻章节贝塞尔连线（v10：节点中心 x+88，锚点 y+40）。
    edgePath(e) {
      const ax = (e.a.x || 0) + 88;
      const ay = e.a.y || 0;
      const bx = (e.b.x || 0) + 88;
      const by = e.b.y || 0;
      return `M${ax},${ay + 40} C${ax},${ay + 80} ${bx},${by} ${bx},${by + 40}`;
    },
    mmDotCls(c) {
      if (c.status === 'done') return 'mm-dot cv-dot-done';
      if (this.isRunning(c)) return 'mm-dot cv-dot-run';
      return 'mm-dot';
    },
    // 小地图点击跳转：世界坐标 = 包围盒原点 + (click-rect)/scale，视口中心移到该点。
    mmJump(e) {
      const b = this.mmBox;
      const mini = this.$refs.mini;
      if (!b || !mini) return;
      const rect = mini.getBoundingClientRect();
      const sx = rect.width / b.w;
      const sy = rect.height / b.h;
      const wx = b.minX + (e.clientX - rect.left) / sx;
      const wy = b.minY + (e.clientY - rect.top) / sy;
      this.tx = this.stageW / 2 - wx * this.z;
      this.ty = this.stageH / 2 - wy * this.z;
    },
  },
  template: `
    <div class="canvas-stage" ref="stage" @wheel.prevent="onWheel" @dblclick="stageDbl">
      <div class="canvas-world" :style="worldStyle">
        <div
          v-for="f in seasonFrames"
          :key="'sf' + f.season_id"
          class="cv-season"
          :style="{ left: f.x + 'px', top: f.y + 'px', width: f.w + 'px', height: f.h + 'px' }"
          @dblclick.stop="seasonDbl(f)">
          <span class="cv-season-label">{{ f.name }}</span>
        </div>
        <svg class="cv-edges">
          <path
            v-for="(e, ei) in seasonEdges"
            :key="'se' + ei"
            :d="edgePath(e)"
            :class="e.run ? 'cv-edge-run' : 'cv-edge'"></path>
        </svg>
        <div
          class="canvas-node"
          v-for="c in chapters"
          :key="c.index"
          :class="['st-' + c.status, { 'cv-node-run': isRunning(c) }]"
          :style="{ left: (c.x || 0) + 'px', top: (c.y || 0) + 'px' }"
          @pointerdown="nodeDown($event, c)"
          @pointermove="nodeMove"
          @pointerup="nodeUp"
          @click="pick(c)">
          <div class="cn-title">{{ c.title || '#' + (c.index + 1) }}</div>
          <div class="cn-sum">{{ c.summary || c.content || '' }}</div>
          <span v-if="isRunning(c)" class="cv-gen">
            <svg viewBox="0 0 16 16">
              <circle cx="8" cy="8" r="6" fill="none" stroke="var(--el-border-color)" stroke-width="2.5"></circle>
              <circle cx="8" cy="8" r="6" fill="none" stroke="var(--el-color-primary)" stroke-width="2.5" pathLength="100" stroke-dasharray="70 100" stroke-linecap="round"></circle>
            </svg>
          </span>
        </div>
        <div
          class="canvas-idea"
          v-for="i in ideas"
          :key="i.id"
          :style="{ left: (i.x || 0) + 'px', top: (i.y || 0) + 'px' }"
          @pointerdown="ideaDown($event, i)"
          @pointermove="ideaMove"
          @pointerup="ideaUp"
          @dblclick.stop="ideaDbl(i)">
          <button type="button" class="ci-del" @click.stop="delIdea(i)">×</button>
          {{ i.text }}
        </div>
        <div
          v-if="composer"
          class="canvas-composer"
          :style="{ left: composer.x + 'px', top: composer.y + 'px' }">
          <textarea v-model="composer.text" rows="3" :placeholder="I18N.t('canvas.ideaPh')"></textarea>
          <div class="cc-row">
            <button type="button" @click="confirmIdea">{{ I18N.t('common.save') }}</button>
            <button type="button" @click="composer = null">{{ I18N.t('common.cancel') }}</button>
          </div>
        </div>
      </div>
      <div class="canvas-hud">
        <span>{{ Math.round(z * 100) }}% · {{ chapters.length }}</span>
        <button type="button" @click="fit">{{ I18N.t('canvas.fit') }}</button>
        <button type="button" @click="tidy">{{ I18N.t('canvas.tidy') }}</button>
      </div>
      <div v-if="mmBox" ref="mini" class="canvas-minimap cv-minimap" @click="mmJump">
        <span v-for="c in chapters" :key="'mc' + c.index" :class="mmDotCls(c)" :style="mmPos(c)"></span>
        <span v-for="i in ideas" :key="'mi' + i.id" class="mm-idea" :style="mmPos(i)"></span>
        <span v-if="mmView" class="mm-view" :style="mmView"></span>
      </div>
    </div>`,
};

// canvas.css 由本组件挂载时幂等注入（index.html 已链接时跳过；vm 测试环境无 document 直接返回）。
function injectCanvasCss() {
  if (typeof document === 'undefined' || !document.head) return;
  if (document.querySelector('link[href*="canvas.css"]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = '/static/spa/css/canvas.css';
  link.setAttribute('data-canvas-css', '1');
  document.head.appendChild(link);
}