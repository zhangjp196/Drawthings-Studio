// 共享画布板：章节节点 + 灵感便签的无限画布视图（类型无关基础设施，三线共用）。
// 滚轮平移 · ⌘/Ctrl+滚轮缩放（clamp 0.3–2.5）· 拖节点/便签改位置（松手 emit 持久化）·
// 双击空白处新建便签（内联编辑）· HUD 适配 · 右下角小地图（节点 + 视口框）。
// 设计规格见 prototype/design/03-canvas.md。
window.Views = window.Views || {};
Views.canvasBoard = {
  props: {
    chapters: { type: Array, default: () => [] },
    ideas: { type: Array, default: () => [] },
  },
  emits: ['position', 'select', 'idea-add', 'idea-move', 'idea-del'],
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
  },
  mounted() {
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
    },
  },
  template: `
    <div class="canvas-stage" ref="stage" @wheel.prevent="onWheel" @dblclick="stageDbl">
      <div class="canvas-world" :style="worldStyle">
        <div
          class="canvas-node"
          v-for="c in chapters"
          :key="c.index"
          :class="'st-' + c.status"
          :style="{ left: (c.x || 0) + 'px', top: (c.y || 0) + 'px' }"
          @pointerdown="nodeDown($event, c)"
          @pointermove="nodeMove"
          @pointerup="nodeUp"
          @click="pick(c)">
          <div class="cn-title">{{ c.title || '#' + (c.index + 1) }}</div>
          <div class="cn-sum">{{ c.summary || c.content || '' }}</div>
        </div>
        <div
          class="canvas-idea"
          v-for="i in ideas"
          :key="i.id"
          :style="{ left: (i.x || 0) + 'px', top: (i.y || 0) + 'px' }"
          @pointerdown="ideaDown($event, i)"
          @pointermove="ideaMove"
          @pointerup="ideaUp">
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
      </div>
      <div v-if="mmBox" class="canvas-minimap">
        <span v-for="c in chapters" :key="'mc' + c.index" class="mm-dot" :style="mmPos(c)"></span>
        <span v-for="i in ideas" :key="'mi' + i.id" class="mm-idea" :style="mmPos(i)"></span>
        <span v-if="mmView" class="mm-view" :style="mmView"></span>
      </div>
    </div>`,
};