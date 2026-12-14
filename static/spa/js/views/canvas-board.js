// 共享画布板：章节节点 + 灵感便签的无限画布视图（类型无关基础设施，三线共用）。
// 滚轮平移 · ⌘/Ctrl+滚轮缩放（clamp 0.3–2.5）· 拖节点改位置（松手 emit position 持久化）· 双击 fit。
// 设计规格见 prototype/design/03-canvas.md。
window.Views = window.Views || {};
Views.canvasBoard = {
  props: {
    chapters: { type: Array, default: () => [] },
    ideas: { type: Array, default: () => [] },
  },
  emits: ['position', 'select'],
  data() {
    return { tx: 60, ty: 60, z: 1, drag: null };
  },
  computed: {
    worldStyle() {
      return { transform: `translate(${this.tx}px, ${this.ty}px) scale(${this.z})` };
    },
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
    pick(c) {
      this.$emit('select', c);
    },
  },
  template: `
    <div class="canvas-stage" ref="stage" @wheel.prevent="onWheel" @dblclick="fit">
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
          :style="{ left: (i.x || 0) + 'px', top: (i.y || 0) + 'px' }">
          {{ i.text }}
        </div>
      </div>
      <div class="canvas-hud">{{ Math.round(z * 100) }}% · {{ chapters.length }}</div>
    </div>`,
};