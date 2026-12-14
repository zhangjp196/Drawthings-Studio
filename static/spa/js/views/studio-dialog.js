// 创作外壳 · 弹窗（v10 dlg）：new / note / rename / confirm 四种；
// .st-mask + .st-dlg 组合，点遮罩关闭，Esc 由壳统一处理（本组件不监听键盘）。
// 契约：props kind/payload；emits done(value)、close。
window.Views = window.Views || {};

Views.studioDialog = {
  props: {
    kind: { type: String, default: '' },
    payload: { type: Object, default: () => ({}) },
  },
  emits: ['done', 'close'],
  template: `
    <div class="st-mask st-on" @click.self="close()"></div>
    <div class="st-dlg st-on">
      <template v-if="kind === 'new'">
        <h3>{{ T('新建', 'New') }}</h3>
        <div class="st-types">
          <button v-for="k in KINDS" :key="k" type="button" :class="{ 'st-on': type === k }"
                  @click="type = k">{{ kindLabel(k) }}</button>
        </div>
        <div class="st-f" style="margin-top:12px">
          <span>{{ T('标题', 'Title') }}</span>
          <input ref="firstEl" type="text" v-model="title" :placeholder="T('未命名', 'Untitled')" />
        </div>
        <div class="st-f">
          <span>{{ T('一句话构思', 'One-line premise') }}</span>
          <input type="text" v-model="origin" />
        </div>
        <div class="st-foot">
          <button type="button" class="st-btn" @click="close()">{{ T('取消', 'Cancel') }}</button>
          <button type="button" class="st-btn st-pri" @click="doNew()">{{ T('创建', 'Create') }}</button>
        </div>
      </template>

      <template v-else-if="kind === 'note'">
        <h3>{{ T('给明天的自己留句话', 'A note for tomorrow') }}</h3>
        <textarea ref="firstEl" v-model="noteText"
                  style="width:100%;min-height:70px;background:var(--sf2);border:1px solid var(--line);border-radius:9px;padding:8px 11px;font-size:13px"></textarea>
        <div class="st-foot">
          <button type="button" class="st-btn" @click="close()">{{ T('取消', 'Cancel') }}</button>
          <button type="button" class="st-btn st-pri" @click="doNote()">{{ T('留话', 'Leave it') }}</button>
        </div>
      </template>

      <template v-else-if="kind === 'rename'">
        <h3>{{ T('重命名', 'Rename') }}</h3>
        <div class="st-f">
          <span>{{ T('名称', 'Name') }}</span>
          <input ref="firstEl" type="text" v-model="name" />
        </div>
        <div class="st-foot">
          <button type="button" class="st-btn" @click="close()">{{ T('取消', 'Cancel') }}</button>
          <button type="button" class="st-btn st-pri" @click="doRename()">{{ T('保存', 'Save') }}</button>
        </div>
      </template>

      <template v-else-if="kind === 'confirm'">
        <h3>{{ confirmTitle }}</h3>
        <p v-if="confirmText" style="font-size:13px;color:var(--ink2);line-height:1.8">{{ confirmText }}</p>
        <div class="st-foot">
          <button type="button" class="st-btn" @click="close()">{{ T('取消', 'Cancel') }}</button>
          <button type="button" class="st-btn" style="border-color:var(--bad);color:var(--bad)"
                  @click="doConfirm()">{{ T('确定', 'Confirm') }}</button>
        </div>
      </template>
    </div>
  `,
  setup(props, { emit }) {
    const { ref, computed, watch, onMounted, nextTick } = Vue;
    const T = (zh, en) => StUI.t(zh, en);
    const KINDS = ['novel', 'comic', 'drama'];
    const kindLabel = (k) => StUI.kindLabel(k);

    const type = ref('novel');
    const title = ref('');
    const origin = ref('');
    const noteText = ref('');
    const name = ref('');
    const firstEl = ref(null);

    function init() {
      const p = props.payload || {};
      type.value = p.kind || 'novel';
      title.value = p.title || '';
      origin.value = p.origin || '';
      noteText.value = p.text || '';
      name.value = p.name || p.title || '';
    }

    const confirmTitle = computed(() => {
      const p = props.payload || {};
      return p.title || T('确定执行？', 'Are you sure?');
    });
    const confirmText = computed(() => {
      const p = props.payload || {};
      return p.text || p.desc || p.message || p.body || '';
    });

    function close() { emit('close'); }
    function doNew() {
      emit('done', {
        kind: type.value,
        title: title.value.trim() || T('未命名', 'Untitled'),
        origin: origin.value.trim(),
      });
    }
    function doNote() { emit('done', noteText.value.trim()); }
    function doRename() { emit('done', name.value.trim()); }
    function doConfirm() { emit('done', true); }

    watch(() => props.kind, init);
    watch(() => props.payload, init);

    onMounted(() => {
      init();
      nextTick(() => {
        try {
          if (firstEl.value) firstEl.value.focus();
        } catch (e) { /* 无头环境忽略 */ }
      });
    });

    init();
    return {
      KINDS, kindLabel, type, title, origin, noteText, name, firstEl,
      confirmTitle, confirmText, close, doNew, doNote, doRename, doConfirm, T,
    };
  },
};
