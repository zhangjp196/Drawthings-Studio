// 短剧项目页 —— 本季预览侧栏（短剧专属，不与漫画共享）。
// 纯展示 + 事件：父组件传 items/urls/current/total；短剧为视频，**单列、一行一个可播放视频**（点标题切到该章），
// 与漫画（图片平铺/画廊 + 放大）刻意分开。
window.Views = window.Views || {};

Views.dramaSeasonPreview = {
  props: {
    items: { type: Array, default: () => [] },   // [{index,title,url,has,k}]
    urls: { type: Array, default: () => [] },    // 有媒体章节的 url（用于计数提示）
    current: { type: Number, default: 0 },       // 当前选中章（季内序号）
    total: { type: Number, default: 0 },         // 本季章节数
  },
  emits: ['select'],
  template: `
    <div class="pv-side">
      <div class="pv-side-head">
        <b>{{ I18N.t('p.tabPreview') }}</b>
      </div>
      <div class="muted small">{{ I18N.t('d.pvHint') }}</div>
      <div class="pv-side-body">
        <template v-for="(it, i) in items" :key="'pv' + it.index">
          <video v-if="it.has" :src="it.url" preload="metadata" controls playsinline
                 style="display:block;width:100%;aspect-ratio:16/9;object-fit:contain;background:var(--surface-2);border:1px solid var(--line);border-radius:var(--r-sm)"></video>
          <div v-else class="pv-ph" style="aspect-ratio:16/9" :title="I18N.t('d.pvMissing')">{{ it.index + 1 }}</div>
          <div class="pv-cap" :class="{ current: i === current }" style="cursor:pointer"
               @click="$emit('select', i)">{{ i + 1 }}. {{ it.title || I18N.t('d.clip', it.index + 1) }}</div>
        </template>
      </div>
    </div>
  `,
  setup() {
    return {};
  },
};
