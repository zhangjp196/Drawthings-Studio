// studio v10 · 右抽屉 sheet（C）：八模式 edit / tasks / export / set / micro / idea / ver / bible。
// 视觉唯一依据 prototype/studio-v10.html 的 .sheet 段与 renderSheet()；样式全部来自 studio.css（.st- 系列）。
// 数据由壳持有（props：mode/chapter/project/line/seasons/chapters/ideas/bible）；
// 生成/重写/扩写/续写/评审/沉浸交壳处理（emit），本组件只做展示、本地编辑与写库。
// 组合式 API 从 Vue 解构（与 studio-canvas.js 同款）：视图脚本不依赖 router.js 之后才挂的 window.*。
(function () {
  window.Views = window.Views || {};
  const { ref, reactive, computed, watch, onBeforeUnmount } = Vue;

  Views.studioSheet = {
  // micro-chat.js 在本文件之后加载（index.html 顺序固定）：getter 延迟取值，挂载时已就绪。
  components: { get MicroChat() { return Views.microChat; } },
  props: {
    mode: { type: String, default: '' },
    chapter: { type: Object, default: null },
    project: { type: Object, default: null },
    line: { type: String, default: '' },
    seasons: { type: Array, default: null },
    chapters: { type: Array, default: null },
    ideas: { type: Array, default: null },
    bible: { type: Array, default: null },
    // 兼容当前壳的旧签名（studio.js 传 ctx/idea/entry）：新壳按契约传上面的扁平 props 即可。
    ctx: { type: Object, default: null },
    idea: { type: Object, default: null },
    entry: { type: Object, default: null },
  },
  emits: ['close', 'mutated', 'zen', 'gen', 'review', 'export'],
  template: `
    <aside class="st-sheet" :class="{ 'st-on': !!mode }">
      <div class="st-hd">
        <span>{{ headTitle }}</span>
        <span style="flex:1"></span>
        <button type="button" class="st-ib" @click="close">
          <svg class="ic" viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8"/></svg>
        </button>
      </div>
      <div class="st-bd" :style="mode === 'micro' ? { padding: 0, display: 'flex', flexDirection: 'column' } : null">

        <!-- ========== 编辑 ========== -->
        <template v-if="mode === 'edit'">
          <template v-if="chapter">
            <template v-if="!diffRows">
              <div v-if="tomorrow" class="st-tmr">
                {{ t('昨日留言：', 'Yesterday: ') }}{{ tomorrow }}
                <button type="button" @click="dismissTomorrow">{{ t('知道了', 'Got it') }}</button>
              </div>
              <div class="st-wstats">
                <span>{{ t('字', 'Words') }} <b>{{ stats.len }}</b></span>
                <span>{{ t('段', 'Paras') }} <b>{{ stats.paras }}</b></span>
                <span>{{ t('句', 'Sent.') }} <b>{{ stats.sent }}</b></span>
                <span>{{ t('均句', 'Avg') }} <b>{{ stats.avg }}</b></span>
              </div>
              <label>{{ t('标题', 'Title') }}</label>
              <input :value="form.title" @input="onField('title', $event)" />
              <label>{{ t('摘要', 'Summary') }}</label>
              <input :value="form.summary" @input="onField('summary', $event)" />
              <div class="st-wbar">
                <span v-for="f in FONTS" :key="f" class="st-wsel" :class="{ 'st-on': type.f === f }" @click="setFont(f)">{{ fontLabel(f) }}</span>
                <select :value="type.lh" @change="setLh($event)">
                  <option v-for="x in LHS" :key="x" :value="x">{{ t('行距', 'Leading') }} {{ x }}</option>
                </select>
                <span class="st-wsel" :class="{ 'st-on': type.ind }" @click="toggleInd">{{ type.ind ? t('缩进开', 'Indent on') : t('缩进关', 'Indent off') }}</span>
                <span class="st-tgt">{{ t('目标', 'Target') }}<input type="number" min="1" :value="target" @change="setTarget($event)" /></span>
              </div>
              <div class="st-tbar"><i :style="{ width: pct + '%' }"></i></div>
              <textarea :class="['w-' + type.f, type.ind ? 'st-ind' : '']" :style="{ lineHeight: type.lh }"
                :value="text" :placeholder="placeholder" @input="onText"></textarea>
              <div class="st-acts">
                <button type="button" @click="onGen('generate')">
                  <svg class="ic" viewBox="0 0 16 16"><path d="M8 2l1.4 4.6L14 8l-4.6 1.4L8 14l-1.4-4.6L2 8l4.6-1.4z"/></svg>{{ t('生成', 'Generate') }}
                </button>
                <button type="button" @click="onGen('rewrite')">{{ t('重写', 'Rewrite') }}</button>
                <button type="button" @click="onGen('expand')">{{ t('扩写', 'Expand') }}</button>
                <button type="button" @click="onGen('continue')">{{ t('续写', 'Continue') }}</button>
                <button type="button" @click="onZen">{{ t('沉浸', 'Focus') }}</button>
                <button type="button" @click="markDone">{{ t('完成', 'Done') }}</button>
                <button type="button" @click="saveVer">{{ t('存版本', 'Save version') }}</button>
                <button type="button" @click="onReview">{{ t('评审', 'Review') }}</button>
                <button type="button" @click="insertTpl">{{ t('模板', 'Template') }}</button>
                <button type="button" @click="openTomorrow">{{ t('留明日', 'Note for tomorrow') }}</button>
                <button type="button" @click="delChapter">{{ t('删除', 'Delete') }}</button>
              </div>
              <div v-if="review" class="st-rev">
                <span class="st-bar"><i :style="{ width: review.score + '%' }"></i></span>
                <b>{{ review.score }}</b>
                <p>{{ review.comment }}</p>
              </div>
              <div style="margin-top:12px">
                <div v-for="(v, i) in versions" :key="v.id" class="st-vrow">
                  <span class="st-t">{{ v.ts }}</span>
                  <span>{{ (v.text || '').length }} {{ t('字', 'words') }}</span>
                  <span style="flex:1"></span>
                  <button type="button" @click="openDiff(i)">{{ t('对比', 'Diff') }}</button>
                  <button type="button" @click="restoreVer(v)">{{ t('恢复', 'Restore') }}</button>
                </div>
                <div v-if="!versions.length" style="font-size:11px;color:var(--ink3)">{{ t('暂无版本', 'No versions yet') }}</div>
              </div>
              <div class="st-notes">
                <div v-for="(n, i) in notes" :key="i" class="st-note" :class="'st-' + n.who">{{ n.t }}</div>
              </div>
              <div v-if="tmrOpen" class="st-setsec" style="margin-top:10px">
                <span>{{ t('给明天的自己留句话', 'A note for tomorrow') }}</span>
                <textarea v-model="tmrText" style="min-height:70px;font-size:13px"></textarea>
                <div class="st-acts">
                  <button type="button" @click="tmrOpen = false">{{ t('取消', 'Cancel') }}</button>
                  <button type="button" class="st-btn st-pri" @click="leaveTomorrow">{{ t('留话', 'Leave it') }}</button>
                </div>
              </div>
            </template>
            <template v-else>
              <p style="font-size:12px;color:var(--ink3);margin-bottom:8px">
                {{ t('上：版本', 'Top: version') }} {{ diffRows.version.ts }} · {{ t('下：当前', 'Bottom: current') }}
              </p>
              <div class="st-diffbox">{{ diffRows.old.pre }}<mark>{{ diffRows.old.mid }}</mark>{{ diffRows.old.post }}</div>
              <div class="st-diffbox">{{ diffRows.now.pre }}<mark>{{ diffRows.now.mid }}</mark>{{ diffRows.now.post }}</div>
              <div class="st-acts">
                <button type="button" class="st-btn st-pri" @click="restoreCurrent">{{ t('恢复此版', 'Restore this version') }}</button>
                <button type="button" @click="closeDiff">{{ t('回编辑', 'Back to editor') }}</button>
              </div>
            </template>
          </template>
          <div v-else style="font-size:12px;color:var(--ink3)">{{ t('未选择章节', 'No chapter selected') }}</div>
        </template>

        <!-- ========== 版本对比 ========== -->
        <template v-else-if="mode === 'ver'">
          <template v-if="chapter">
            <template v-if="diffRows">
              <p style="font-size:12px;color:var(--ink3);margin-bottom:8px">
                {{ t('上：版本', 'Top: version') }} {{ diffRows.version.ts }} · {{ t('下：当前', 'Bottom: current') }}
              </p>
              <div class="st-diffbox">{{ diffRows.old.pre }}<mark>{{ diffRows.old.mid }}</mark>{{ diffRows.old.post }}</div>
              <div class="st-diffbox">{{ diffRows.now.pre }}<mark>{{ diffRows.now.mid }}</mark>{{ diffRows.now.post }}</div>
              <div class="st-acts">
                <button type="button" class="st-btn st-pri" @click="restoreCurrent">{{ t('恢复此版', 'Restore this version') }}</button>
                <button type="button" @click="closeDiff">{{ t('回编辑', 'Back to editor') }}</button>
              </div>
            </template>
            <template v-else>
              <div v-for="(v, i) in versions" :key="v.id" class="st-vrow">
                <span class="st-t">{{ v.ts }}</span>
                <span>{{ (v.text || '').length }} {{ t('字', 'words') }}</span>
                <span style="flex:1"></span>
                <button type="button" @click="openDiff(i)">{{ t('对比', 'Diff') }}</button>
                <button type="button" @click="restoreVer(v)">{{ t('恢复', 'Restore') }}</button>
              </div>
              <div v-if="!versions.length" style="font-size:11px;color:var(--ink3)">{{ t('暂无版本', 'No versions yet') }}</div>
            </template>
          </template>
          <div v-else style="font-size:12px;color:var(--ink3)">{{ t('未选择章节', 'No chapter selected') }}</div>
        </template>

        <!-- ========== 灵感卡 ========== -->
        <template v-else-if="mode === 'idea'">
          <textarea v-model="ideaText" style="min-height:120px" :placeholder="t('灵感…', 'Idea…')"></textarea>
          <div class="st-acts">
            <button type="button" class="st-btn st-pri" :disabled="busy" @click="saveIdea">{{ t('保存', 'Save') }}</button>
            <button v-if="currentIdea" type="button" :disabled="busy" @click="delIdea">{{ t('删除', 'Delete') }}</button>
          </div>
        </template>

        <!-- ========== 设定集 ========== -->
        <template v-else-if="mode === 'bible'">
          <div v-for="b in bibleRows" :key="b.id" class="st-vrow" style="cursor:pointer" @click="selectEntry(b)">
            <span class="st-wsel">{{ typeLabel(b.type || b.kind) }}</span>
            <span style="flex:1;font-weight:600">{{ b.name }}</span>
          </div>
          <div v-if="!bibleRows.length" style="color:var(--ink3);font-size:12px">{{ t('暂无设定', 'No entries yet') }}</div>
          <label>{{ t('名称', 'Name') }}</label>
          <input v-model="bibleForm.name" />
          <label>{{ t('类型', 'Type') }}</label>
          <select v-model="bibleForm.type">
            <option v-for="x in BIBLE_TYPES" :key="x" :value="x">{{ typeLabel(x) }}</option>
          </select>
          <label>{{ t('备注', 'Note') }}</label>
          <textarea v-model="bibleForm.note" style="min-height:80px"></textarea>
          <div class="st-acts">
            <button type="button" class="st-btn st-pri" :disabled="busy" @click="saveBible">{{ bibleForm.id != null ? t('保存', 'Save') : t('添加', 'Add') }}</button>
            <button v-if="bibleForm.id != null" type="button" :disabled="busy" @click="delBible">{{ t('删除', 'Delete') }}</button>
            <button v-if="bibleForm.id != null" type="button" @click="newBible">{{ t('新建', 'New') }}</button>
          </div>
        </template>

        <!-- ========== 工单 ========== -->
        <template v-else-if="mode === 'tasks'">
          <div v-for="j in taskJobs" :key="j.id" class="st-lrow">
            <span style="flex:1">{{ j.title || j.name || j.target_id || j.id }}</span>
            <span class="st-bar"><i :style="{ width: taskPct(j) + '%' }"></i></span>
            <span style="width:34px;color:var(--ink3);font-size:11px">{{ taskPct(j) }}%</span>
            <button v-if="j.status === 'running'" type="button" class="st-ib" style="color:var(--bad)" @click="cancelTask(j)">
              <svg class="ic" viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8"/></svg>
            </button>
          </div>
          <div v-if="!taskJobs.length" style="color:var(--ink3);text-align:center;padding:30px 0">{{ t('暂无工单', 'No tasks') }}</div>
        </template>

        <!-- ========== 导出 ========== -->
        <template v-else-if="mode === 'export'">
          <pre class="st-prev">{{ exportText }}</pre>
          <div class="st-acts" style="margin-top:10px">
            <button type="button" class="st-btn st-pri" :disabled="busy" @click="downloadTxt">
              {{ line === 'novel' ? t('下载 TXT', 'Download TXT') : t('下载 ZIP', 'Download ZIP') }}
            </button>
            <button v-if="line === 'comic'" type="button" class="st-btn" :disabled="busy" @click="downloadPdf">{{ t('导出 PDF', 'Export PDF') }}</button>
            <button v-if="line === 'drama'" type="button" class="st-btn" :disabled="busy" @click="downloadVideo">{{ t('合成视频', 'Compose video') }}</button>
            <button type="button" class="st-btn" :disabled="busy" @click="downloadMd">Markdown</button>
          </div>
        </template>

        <!-- ========== 设置 ========== -->
        <template v-else-if="mode === 'set'">
          <div class="st-setsec">
            <span>{{ t('模型', 'Model') }}</span>
            <label>{{ t('生成模型', 'Generation model') }}</label>
            <select v-model="set.model" @change="pickModel">
              <option v-if="!modelOptions.length" value="">{{ t('未配置模型', 'No model configured') }}</option>
              <option v-for="m in modelOptions" :key="m" :value="m">{{ m }}</option>
            </select>
            <label>{{ t('端点', 'Endpoint') }}</label>
            <input v-model="set.endpoint" placeholder="https://api.example.com/v1" />
            <label>{{ t('温度', 'Temperature') }}</label>
            <select v-model="set.temp">
              <option v-for="x in tempOptions" :key="x" :value="x">{{ x }}</option>
            </select>
          </div>
          <div class="st-setsec">
            <span>{{ t('写作', 'Writing') }}</span>
            <label>{{ t('每章默认目标', 'Default chapter target') }}</label>
            <input type="number" min="1" v-model.number="set.chapterTarget" />
            <label>{{ t('每日目标', 'Daily goal') }}</label>
            <input type="number" min="1" v-model.number="set.dailyGoal" />
            <label style="display:flex;align-items:center;gap:8px;font-weight:400">
              <input type="checkbox" v-model="set.autoVer" style="width:auto" /> {{ t('生成前自动存版本', 'Auto-save a version before generating') }}
            </label>
          </div>
          <div class="st-setsec">
            <span>{{ t('界面', 'Appearance') }}</span>
            <div class="st-acts">
              <button type="button" @click="toggleTheme">{{ t('切换夜 / 昼', 'Toggle dark / light') }}</button>
            </div>
          </div>
          <div class="st-setsec">
            <span>{{ t('数据', 'Data') }}</span>
            <div class="st-acts">
              <button type="button" :disabled="busy" @click="downloadAll">{{ t('导出全部 TXT', 'Export all TXT') }}</button>
              <button type="button" @click="resetDemo">{{ t('重置演示', 'Reset demo') }}</button>
            </div>
          </div>
          <div class="st-setsec">
            <span>{{ t('关于', 'About') }}</span>
            <p style="font-size:12px;color:var(--ink3)">Drawthings Studio · {{ t('本地单用户创作台 · 数据存本地', 'Local single-user studio · data stored locally') }}</p>
          </div>
          <div class="st-acts" style="margin-top:2px">
            <button type="button" class="st-btn st-pri" @click="saveSettings">{{ t('保存设置', 'Save settings') }}</button>
          </div>
        </template>

        <!-- ========== 微创作 ========== -->
        <template v-else-if="mode === 'micro'">
          <div v-if="micro.loading" style="padding:16px;font-size:12px;color:var(--ink3)">…</div>
          <div v-else-if="!micro.work" style="padding:16px;font-size:12px;color:var(--ink3)">{{ t('暂无微创作作品', 'No micro works yet') }}</div>
          <template v-else>
            <div v-if="micro.sessions.length > 1" style="padding:8px 12px 0">
              <select :value="micro.sid" @change="switchSession($event)">
                <option v-for="s in micro.sessions" :key="s.id" :value="s.id">{{ s.title || s.id }}</option>
              </select>
            </div>
            <div v-if="!micro.sid" class="st-acts" style="padding:10px 12px">
              <button type="button" class="st-btn st-pri" :disabled="busy" @click="createSession">{{ t('新建会话', 'New session') }}</button>
            </div>
            <div v-else style="flex:1;min-height:0;display:flex;flex-direction:column;padding:8px 12px 0">
              <micro-chat :id="micro.work.id" :sid="micro.sid" :novel="microNovel" :vision="!!micro.work.vision"
                :has-session="true" :msgs="micro.msgs" @sent="loadMicroMsgs" />
            </div>
          </template>
        </template>

      </div>
    </aside>
  `,
  setup(props, { emit }) {
    const URLS = { novel: '/api/novels', comic: '/api/comics', drama: '/api/dramas' };
    const FONTS = ['song', 'hei', 'mono'];
    const LHS = [1.8, 2, 2.2, 2.4];
    const TEMPS = ['0.4', '0.8', '1.2'];
    const BIBLE_TYPES = ['人物', '世界', '物件'];
    const t = StUI.t;
    const type = StUI.state.type;

    // ---------- 壳 props / 旧 ctx 兼容 ----------
    const ctx = computed(() => props.ctx || {});
    const project = computed(() => props.project || ctx.value.project || null);
    const line = computed(() => props.line || ctx.value.line || (project.value && project.value.kind) || 'novel');
    const base = computed(() => URLS[line.value] || URLS.novel);
    const detail = computed(() => ctx.value.detail || null);
    const chapter = computed(() => props.chapter || null);
    const seasons = computed(() => props.seasons || (detail.value && detail.value.seasons) || []);
    const chapters = computed(() => props.chapters || (detail.value && detail.value.chapters) || []);
    const ideaList = computed(() => props.ideas || (detail.value && detail.value.ideas) || []);
    const bibleProp = computed(() => props.bible || (detail.value && detail.value.bible) || []);

    const busy = ref(false);
    const notes = computed(() => StUI.state.notes.slice(-30));

    // ---------- 编辑表单 ----------
    const form = reactive({ title: '', summary: '', content: '', prompt: '', negative_prompt: '' });
    const dirty = ref(false);
    const formKey = ref('');
    const localTarget = ref(1200);
    const tomorrow = computed(() => StUI.state.tomorrow || '');
    const tmrOpen = ref(false);
    const tmrText = ref('');
    let saveTimer = 0;

    const isNovel = computed(() => line.value === 'novel');
    const text = computed({
      get: () => (isNovel.value ? form.content : form.prompt),
      set: (v) => { if (isNovel.value) form.content = v; else form.prompt = v; },
    });
    const placeholder = computed(() => (isNovel.value
      ? t('落笔…', 'Start writing…')
      : t('画面 / 镜头提示词…', 'Shot prompt…')));
    const stats = computed(() => {
      const raw = text.value || '';
      const len = raw.length;
      const paras = raw.split(/\n+/).filter((x) => x.trim()).length;
      const sent = raw.split(/[。！？!?]/).filter((x) => x.trim()).length;
      return { len, paras, sent, avg: sent ? Math.round(len / sent) : 0 };
    });
    const target = computed(() => Number(localTarget.value) || 1200);
    const pct = computed(() => Math.min(100, Math.round(((text.value || '').length / target.value) * 100)));
    const review = computed(() => {
      const c = chapter.value;
      if (!c) return null;
      if (c.review && Number.isFinite(Number(c.review.score))) return c.review;
      if (Number(c.score) > 0) return { score: Number(c.score), comment: c.score_note || '' };
      return null;
    });

    function syncForm(force) {
      const c = chapter.value;
      const key = c ? `${c.season_id || ''}:${c.index}` : '';
      if (!force && dirty.value && key === formKey.value) return;
      formKey.value = key;
      form.title = c ? (c.title || '') : '';
      form.summary = c ? (c.summary || '') : '';
      form.content = c ? (c.content || '') : '';
      form.prompt = c ? (c.prompt || '') : '';
      form.negative_prompt = c ? (c.negative_prompt || '') : '';
      localTarget.value = Number(c && c.target) || Number(StUI.state.cfg.chapterTarget) || 1200;
      dirty.value = false;
      verSel.value = -1;
    }

    function fontLabel(f) {
      if (f === 'hei') return t('黑', 'Sans');
      if (f === 'mono') return t('等宽', 'Mono');
      return t('宋', 'Serif');
    }
    function typeLabel(v) {
      if (v === '世界') return t('世界', 'World');
      if (v === '物件') return t('物件', 'Object');
      if (v === '人物') return t('人物', 'Character');
      return v || '';
    }
    function setFont(f) { StUI.setType({ f }); }
    function setLh(e) {
      const v = Number(e && e.target && e.target.value);
      StUI.setType({ lh: LHS.indexOf(v) >= 0 ? v : 2 });
    }
    function toggleInd() { StUI.setType({ ind: !type.ind }); }
    function setTarget(e) { localTarget.value = Math.max(1, Math.round(Number(e && e.target && e.target.value) || 1200)); }

    function touch() {
      dirty.value = true;
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(() => { saveTimer = 0; saveEdit(true); }, 900);
    }
    function onField(k, e) {
      form[k] = e && e.target ? e.target.value : '';
      touch();
    }
    function onText(e) {
      const val = e && e.target ? e.target.value : '';
      const prev = text.value || '';
      if (isNovel.value && val.length > prev.length) StUI.addDaily(val.length - prev.length);
      text.value = val;
      touch();
    }
    function dismissTomorrow() {
      StUI.state.tomorrow = '';
      StUI.persist();
    }
    function openTomorrow() {
      tmrText.value = '';
      tmrOpen.value = true;
    }
    function leaveTomorrow() {
      const v = String(tmrText.value || '').trim();
      StUI.state.tomorrow = v;
      StUI.persist();
      tmrText.value = '';
      tmrOpen.value = false;
      if (v) StUI.toast(t('已留下', 'Noted'), 'ok');
    }

    // 章节列表（季内顺序 = 扁平 index 升序；comic/drama 的 /edit/{index} 用季内序号）
    function seasonChapters(sid) {
      const list = chapters.value.filter((c) => c.season_id === sid).sort((a, b) => a.index - b.index);
      if (!list.length && chapter.value) return [chapter.value];
      return list;
    }

    async function saveEdit(silent) {
      const c = chapter.value;
      const p = project.value;
      if (!c || !p || busy.value) return;
      busy.value = true;
      try {
        const ord = seasonChapters(c.season_id);
        const same = (x) => x.index === c.index;
        if (isNovel.value) {
          const list = ord.map((x) => (same(x)
            ? { title: form.title, summary: form.summary, content: form.content }
            : { title: x.title || '', summary: x.summary || '', content: x.content || '' }));
          await API.patch(`${base.value}/${p.id}/seasons/${c.season_id}`, { chapters: list });
        } else {
          const pos = ord.findIndex(same);
          if (pos >= 0) {
            await API.post(`${base.value}/${p.id}/edit/${pos}`, {
              season_id: c.season_id,
              prompt: form.prompt,
              negative_prompt: form.negative_prompt,
            });
          }
          const list = ord.map((x) => (same(x)
            ? { title: form.title, summary: form.summary }
            : { title: x.title || '', summary: x.summary || '' }));
          await API.patch(`${base.value}/${p.id}/seasons/${c.season_id}`, { chapters: list });
        }
        dirty.value = false;
        if (!silent) StUI.toast(t('已保存', 'Saved'), 'ok');
        emit('mutated');
        loadVersions();
      } catch (e) {
        StUI.toast(e.message || String(e));
      } finally {
        busy.value = false;
      }
    }

    function markDone() {
      StUI.toast(t('已成', 'Marked done'), 'ok');
    }
    function insertTpl() {
      text.value = (text.value || '') + '\n\n【开场】\n\n【发展】\n\n【转折】\n\n【收束】\n';
      StUI.toast(t('模板已插入', 'Template inserted'), 'ok');
      touch();
    }
    function onGen(kind) {
      if (!chapter.value) return;
      emit('gen', { chapter: chapter.value, kind });
    }
    function onReview() {
      if (chapter.value) emit('review', chapter.value);
    }
    function onZen() {
      if (chapter.value) emit('zen', chapter.value);
    }
    async function delChapter() {
      const c = chapter.value;
      const p = project.value;
      if (!c || !p) return;
      const msg = t('删除这一章？内容一并丢弃。', 'Delete this chapter? Its content will be lost.');
      const ok = typeof window.confirm === 'function' ? window.confirm(msg) : true;
      if (!ok) return;
      if (isNovel.value) {
        StUI.toast(t('小说章节请到项目页删除', 'Delete novel chapters in the project page'));
        return;
      }
      if (busy.value) return;
      busy.value = true;
      try {
        await API.del(`${base.value}/${p.id}/chapters/${c.index}`);
        emit('mutated');
        emit('close');
        StUI.toast(t('已删除', 'Deleted'), 'ok');
      } catch (e) {
        StUI.toast(e.message || String(e));
      } finally {
        busy.value = false;
      }
    }

    // ---------- 版本 ----------
    const versions = ref([]);
    const verSel = ref(-1);

    async function loadVersions() {
      const c = chapter.value;
      const p = project.value;
      if (!c || !p) { versions.value = []; return; }
      try {
        const d = await API.get(`${base.value}/${p.id}/chapters/${c.index}/versions`);
        versions.value = (d && d.versions) || [];
      } catch (e) {
        versions.value = [];
      }
      if (props.mode === 'ver' && verSel.value < 0 && versions.value.length) verSel.value = 0;
    }
    async function saveVer() {
      const c = chapter.value;
      const p = project.value;
      if (!c || !p || busy.value) return;
      busy.value = true;
      try {
        await API.post(`${base.value}/${p.id}/chapters/${c.index}/versions`, { text: text.value || '' });
        await loadVersions();
        StUI.toast(t('已存版本', 'Version saved'), 'ok');
      } catch (e) {
        StUI.toast(e.message || String(e));
      } finally {
        busy.value = false;
      }
    }
    async function restoreVer(v) {
      const c = chapter.value;
      const p = project.value;
      if (!c || !p || !v || busy.value) return;
      busy.value = true;
      try {
        await API.post(`${base.value}/${p.id}/chapters/${c.index}/versions/${v.id}/restore`);
        dirty.value = false;
        verSel.value = -1;
        await loadVersions();
        emit('mutated');
        StUI.toast(t('已恢复', 'Restored'), 'ok');
      } catch (e) {
        StUI.toast(e.message || String(e));
      } finally {
        busy.value = false;
      }
    }
    function restoreCurrent() {
      const v = versions.value[verSel.value];
      if (v) restoreVer(v);
    }

    // 原型算法：找公共前后缀，差异段 <mark>
    function buildDiff(o, n) {
      const a = String(o == null ? '' : o);
      const b = String(n == null ? '' : n);
      let p = 0;
      while (p < a.length && p < b.length && a[p] === b[p]) p++;
      let s = 0;
      while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
      return {
        old: { pre: a.slice(0, p), mid: a.slice(p, a.length - s), post: a.slice(a.length - s) },
        now: { pre: b.slice(0, p), mid: b.slice(p, b.length - s), post: b.slice(b.length - s) },
      };
    }
    const diffRows = computed(() => {
      const v = versions.value[verSel.value];
      if (!v) return null;
      return Object.assign({ version: v }, buildDiff(v.text || '', text.value || ''));
    });
    function openDiff(i) {
      if (i >= 0 && i < versions.value.length) verSel.value = i;
    }
    function closeDiff() {
      verSel.value = -1;
      if (props.mode === 'ver') emit('close');
    }

    // ---------- 灵感卡 ----------
    const ideaText = ref('');
    const currentIdea = computed(() => props.idea || ideaList.value[0] || null);

    async function saveIdea() {
      const p = project.value;
      const val = String(ideaText.value || '').trim();
      if (!val) { StUI.toast(t('灵感不能为空', 'Idea cannot be empty')); return; }
      if (!p || busy.value) return;
      busy.value = true;
      try {
        const cur = currentIdea.value;
        if (cur && cur.id != null) await API.post(`${base.value}/${p.id}/ideas/${cur.id}`, { text: val });
        else await API.post(`${base.value}/${p.id}/ideas`, { text: val });
        StUI.toast(t('灵感已存', 'Idea saved'), 'ok');
        emit('mutated');
        emit('close');
      } catch (e) {
        StUI.toast(e.message || String(e));
      } finally {
        busy.value = false;
      }
    }
    async function delIdea() {
      const p = project.value;
      const cur = currentIdea.value;
      if (!p || !cur || cur.id == null || busy.value) return;
      busy.value = true;
      try {
        await API.del(`${base.value}/${p.id}/ideas/${cur.id}`);
        emit('mutated');
        emit('close');
        StUI.toast(t('已删除', 'Deleted'), 'ok');
      } catch (e) {
        StUI.toast(e.message || String(e));
      } finally {
        busy.value = false;
      }
    }

    // ---------- 设定集 ----------
    const fetchedBible = ref(null);
    const bibleForm = reactive({ id: null, type: '人物', name: '', note: '' });
    const bibleRows = computed(() => (fetchedBible.value && fetchedBible.value.length ? fetchedBible.value : bibleProp.value));

    async function loadBible() {
      const p = project.value;
      if (!p) return;
      try {
        const d = await API.get(`${base.value}/${p.id}/bible`);
        fetchedBible.value = (d && d.bible) || [];
      } catch (e) {
        fetchedBible.value = null;
      }
    }
    function selectEntry(b) {
      if (!b) return;
      bibleForm.id = b.id;
      bibleForm.type = b.type || b.kind || '人物';
      bibleForm.name = b.name || '';
      bibleForm.note = b.note || '';
    }
    function newBible() {
      bibleForm.id = null;
      bibleForm.type = '人物';
      bibleForm.name = '';
      bibleForm.note = '';
    }
    async function saveBible() {
      const p = project.value;
      const name = String(bibleForm.name || '').trim();
      if (!name) { StUI.toast(t('名称必填', 'Name is required')); return; }
      if (!p || busy.value) return;
      busy.value = true;
      try {
        // 后端字段为 kind（人物/世界/物件）；type 一并回传兼容旧约定。
        const body = { kind: bibleForm.type, type: bibleForm.type, name, note: String(bibleForm.note || '') };
        if (bibleForm.id != null) {
          await API.post(`${base.value}/${p.id}/bible/${bibleForm.id}`, body);
        } else {
          const r = await API.post(`${base.value}/${p.id}/bible`, body);
          if (r && r.id != null) bibleForm.id = r.id;
        }
        await loadBible();
        emit('mutated');
        StUI.toast(t('设定已存', 'Entry saved'), 'ok');
      } catch (e) {
        StUI.toast(e.message || String(e));
      } finally {
        busy.value = false;
      }
    }
    async function delBible() {
      const p = project.value;
      if (!p || bibleForm.id == null || busy.value) return;
      busy.value = true;
      try {
        await API.del(`${base.value}/${p.id}/bible/${bibleForm.id}`);
        newBible();
        await loadBible();
        emit('mutated');
        StUI.toast(t('已删除', 'Deleted'), 'ok');
      } catch (e) {
        StUI.toast(e.message || String(e));
      } finally {
        busy.value = false;
      }
    }

    // ---------- 工单（window.Tasks；实际 API：store/order + cancel/refresh） ----------
    const taskJobs = computed(() => {
      const T = window.Tasks;
      if (!T) return [];
      const store = T.store || T.state;
      if (store && store.order && store.jobs) {
        return store.order.map((id) => store.jobs[id]).filter(Boolean).slice(0, 50);
      }
      if (store && Array.isArray(store.jobs)) return store.jobs.slice(0, 50);
      if (typeof T.list === 'function') {
        const l = T.list();
        if (Array.isArray(l)) return l.slice(0, 50);
      }
      return [];
    });
    function taskPct(j) {
      if (!j) return 0;
      const n = Number(j.pct);
      if (Number.isFinite(n) && n > 0) return Math.min(100, Math.round(n));
      const m = /^\s*(\d+)\s*\/\s*(\d+)/.exec(String(j.note || ''));
      if (m) {
        const total = Number(m[2]) || 0;
        return total ? Math.min(100, Math.round((Number(m[1]) / total) * 100)) : 0;
      }
      return j.status === 'done' ? 100 : 0;
    }
    function refreshTasks() {
      try {
        if (window.Tasks && typeof window.Tasks.refresh === 'function') window.Tasks.refresh();
      } catch (e) { /* 无 SSE 环境（自测）忽略 */ }
    }
    async function cancelTask(j) {
      if (!j || !j.id) return;
      try {
        if (window.Tasks && typeof window.Tasks.cancel === 'function') await window.Tasks.cancel(j.id);
        refreshTasks();
      } catch (e) {
        StUI.toast(e.message || String(e));
      }
    }

    // ---------- 导出 ----------
    function chapterText(c) {
      return (c && (c.content || c.prompt || c.description)) || '';
    }
    const exportText = computed(() => {
      const p = project.value;
      if (!p) return '';
      let out = `# ${p.title || ''}\n`;
      const list = seasons.value.length ? seasons.value : [{ id: null, title: '' }];
      list.forEach((s) => {
        out += `\n## ${s.title || ''}\n`;
        const inSeason = s.id == null ? chapters.value : chapters.value.filter((c) => c.season_id === s.id);
        inSeason.forEach((c, i) => {
          out += `\n### ${i + 1}. ${c.title || ''}\n${chapterText(c) || '（未写）'}\n`;
        });
      });
      return out;
    });

    function downloadBlob(name, body) {
      try {
        const a = document.createElement('a');
        const obj = URL.createObjectURL(new Blob([body], { type: 'text/plain;charset=utf-8' }));
        a.href = obj;
        a.download = name;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(obj), 1000);
      } catch (e) {
        StUI.toast(e.message || String(e));
      }
    }
    async function downloadTxt() {
      const p = project.value;
      if (!p || busy.value) return;
      busy.value = true;
      emit('export');
      try {
        if (isNovel.value) {
          await API.download(`/api/novels/${p.id}/text/export`);
        } else {
          await API.download(`${base.value}/${p.id}/export/zip`);
        }
      } catch (e) {
        StUI.toast(e.message || String(e));
      } finally {
        busy.value = false;
      }
    }
    async function downloadPdf() {
      const p = project.value;
      if (!p || busy.value) return;
      busy.value = true;
      emit('export');
      try {
        await API.download(`/api/comics/${p.id}/export/pdf`);
      } catch (e) {
        StUI.toast(e.message || String(e));
      } finally {
        busy.value = false;
      }
    }
    async function downloadVideo() {
      const p = project.value;
      if (!p || busy.value) return;
      busy.value = true;
      emit('export');
      try {
        await API.download(`/api/dramas/${p.id}/export/video`);
      } catch (e) {
        StUI.toast(e.message || String(e));
      } finally {
        busy.value = false;
      }
    }
    function downloadMd() {
      const p = project.value;
      if (!p) return;
      emit('export');
      downloadBlob(`${p.title || 'export'}.md`, exportText.value);
      StUI.toast(t('已下载', 'Downloaded'), 'ok');
    }
    async function downloadAll() {
      if (busy.value) return;
      busy.value = true;
      try {
        const lines = [['novel', '/api/novels'], ['comic', '/api/comics'], ['drama', '/api/dramas']];
        let out = '';
        for (const [, url] of lines) {
          let list = [];
          try {
            const d = await API.get(`${url}?page=1&size=100`);
            list = (d && d.projects) || [];
          } catch (e) {
            list = [];
          }
          for (const p of list) {
            let det = null;
            try { det = await API.get(`${url}/${p.id}`); } catch (e) { det = null; }
            const ssn = (det && det.seasons) || [];
            const chs = (det && det.chapters) || [];
            out += `\n# ${p.title || ''}\n`;
            ssn.forEach((s) => {
              out += `\n## ${s.title || ''}\n`;
              chs.filter((c) => c.season_id === s.id).forEach((c, i) => {
                out += `\n### ${i + 1}. ${c.title || ''}\n${chapterText(c)}\n`;
              });
            });
          }
        }
        downloadBlob('drawthings-全部.txt', out);
        StUI.toast(t('已下载全部', 'All downloaded'), 'ok');
      } catch (e) {
        StUI.toast(e.message || String(e));
      } finally {
        busy.value = false;
      }
    }

    // ---------- 设置（读 /api/configs，拿不到回落 StUI.state.cfg） ----------
    const llmItems = ref([]);
    const set = reactive({ model: '', endpoint: '', temp: '0.8', chapterTarget: 1200, dailyGoal: 1000, autoVer: true });
    const modelOptions = computed(() => {
      const names = llmItems.value.map((i) => i.name).filter(Boolean);
      if (set.model && names.indexOf(set.model) < 0) names.unshift(set.model);
      return names;
    });
    const tempOptions = computed(() => {
      const list = TEMPS.slice();
      if (set.temp && list.indexOf(set.temp) < 0) list.unshift(set.temp);
      return list;
    });

    function resetSetForm() {
      const cfg = StUI.state.cfg;
      const item = llmItems.value[0] || null;
      set.model = cfg.model || (item && item.name) || '';
      set.endpoint = cfg.endpoint || (item && item.base_url) || '';
      const rawTemp = cfg.temp != null ? cfg.temp : (item && item.temperature != null ? item.temperature : '0.8');
      set.temp = String(rawTemp);
      set.chapterTarget = Number(cfg.chapterTarget) || 1200;
      set.dailyGoal = Number(StUI.state.daily.goal || cfg.dailyGoal) || 1000;
      set.autoVer = cfg.autoVer !== false;
    }
    async function loadConfigs() {
      try {
        const d = await API.get('/api/configs');
        llmItems.value = (d && d.llm_items) || [];
      } catch (e) {
        llmItems.value = [];
      }
      resetSetForm();
    }
    function pickModel() {
      const item = llmItems.value.find((i) => i.name === set.model);
      if (!item) return;
      set.endpoint = item.base_url || set.endpoint;
      if (item.temperature != null) set.temp = String(item.temperature);
    }
    function saveSettings() {
      const chapterTarget = Math.max(1, Math.round(Number(set.chapterTarget) || 1200));
      const dailyGoal = Math.max(1, Math.round(Number(set.dailyGoal) || 1000));
      StUI.setSetting({
        model: set.model,
        endpoint: String(set.endpoint || ''),
        temp: String(set.temp),
        chapterTarget,
        dailyGoal,
        autoVer: !!set.autoVer,
      });
      StUI.state.daily.goal = dailyGoal;
      StUI.persist();
      StUI.toast(t('全局设置已保存', 'Settings saved'), 'ok');
    }
    function toggleTheme() {
      try {
        if (typeof document === 'undefined') return;
        if (window.Theme && typeof window.Theme.set === 'function') {
          const dark = document.documentElement.classList.contains('dark');
          window.Theme.set(dark ? 'light' : 'dark');
        } else {
          document.documentElement.classList.toggle('dark');
        }
      } catch (e) { /* 主题失败不影响设置 */ }
    }
    function resetDemo() {
      const ok = typeof window.confirm === 'function'
        ? window.confirm(t('重置演示数据？', 'Reset the demo data?'))
        : false;
      if (ok && typeof window.location !== 'undefined' && window.location.reload) window.location.reload();
    }

    // ---------- 微创作（最近作品 → 最新会话 → <micro-chat>） ----------
    const micro = reactive({ loading: false, work: null, sessions: [], sid: '', msgs: [] });
    const microNovel = computed(() => !!(micro.work && micro.work.work_kind === 'novel'));
    function normalizeMsg(m) {
      if (!m || m.role !== 'assistant') return m;
      let blocks = [];
      if (Array.isArray(m.parts) && m.parts.length) {
        blocks = m.parts;
      } else {
        if (m.content) blocks.push({ type: 'text', text: m.content });
        if (m.media_url) blocks.push({ type: 'media', url: m.media_url, prompt: m.prompt || '' });
      }
      return Object.assign({}, m, { blocks });
    }
    async function loadMicroMsgs() {
      if (!micro.work || !micro.sid) return;
      try {
        const d = await API.get(`/api/micro/${micro.work.id}/${micro.sid}`);
        micro.msgs = ((d && d.messages) || []).map(normalizeMsg);
      } catch (e) {
        StUI.toast(e.message || String(e));
      }
    }
    async function loadMicro() {
      micro.loading = true;
      try {
        const list = await API.get('/api/micro?page=1&size=1');
        const w = (list && list.works && list.works[0]) || null;
        micro.work = null;
        micro.sessions = [];
        micro.sid = '';
        micro.msgs = [];
        if (!w) return;
        const d = await API.get(`/api/micro/${w.id}`);
        micro.work = (d && d.work) || w;
        micro.sessions = (d && d.sessions) || [];
        if (micro.sessions.length) {
          micro.sid = micro.sessions[0].id;
          await loadMicroMsgs();
        }
      } catch (e) {
        StUI.toast(e.message || String(e));
      } finally {
        micro.loading = false;
      }
    }
    async function createSession() {
      if (!micro.work || busy.value) return;
      busy.value = true;
      try {
        await API.post(`/api/micro/${micro.work.id}/sessions`, {});
        await loadMicro();
      } catch (e) {
        StUI.toast(e.message || String(e));
      } finally {
        busy.value = false;
      }
    }
    function switchSession(e) {
      micro.sid = e && e.target ? e.target.value : micro.sid;
      loadMicroMsgs();
    }

    // ---------- 标题 / 关闭 / 模式切换 ----------
    const headTitle = computed(() => {
      const p = project.value || {};
      if (props.mode === 'edit') {
        if (diffRows.value) return t('版本对比', 'Version diff');
        return form.title || (chapter.value && chapter.value.title) || '';
      }
      if (props.mode === 'tasks') return t('工单', 'Tasks');
      if (props.mode === 'export') return `${t('导出', 'Export')} · ${p.title || ''}`;
      if (props.mode === 'set') return t('设置', 'Settings');
      if (props.mode === 'micro') return t('微创作', 'Micro studio');
      if (props.mode === 'idea') return t('灵感卡', 'Idea card');
      if (props.mode === 'ver') return t('版本对比', 'Version diff');
      if (props.mode === 'bible') return t('设定集', 'Bible');
      return '';
    });

    function close() {
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = 0;
        if (dirty.value) saveEdit(true);
      }
      emit('close');
    }

    watch(() => props.mode, (m) => {
      if (m === 'edit') {
        verSel.value = -1;
        syncForm(true);
        loadVersions();
      } else if (m === 'ver') {
        syncForm(true);
        loadVersions();
      } else if (m === 'tasks') {
        refreshTasks();
      } else if (m === 'micro') {
        loadMicro();
      } else if (m === 'bible') {
        loadBible();
        if (props.entry) selectEntry(props.entry);
      } else if (m === 'set') {
        loadConfigs();
      } else if (m === 'idea') {
        ideaText.value = (currentIdea.value && currentIdea.value.text) || '';
      }
    }, { immediate: true });

    watch(() => props.chapter, () => {
      syncForm(false);
      if (props.mode === 'edit' || props.mode === 'ver') loadVersions();
    });
    watch(() => props.entry, (e) => {
      if (props.mode === 'bible' && e) selectEntry(e);
    }, { immediate: true });
    watch(() => [props.mode, currentIdea.value && currentIdea.value.id], () => {
      if (props.mode === 'idea') ideaText.value = (currentIdea.value && currentIdea.value.text) || '';
    });

    if (typeof onBeforeUnmount === 'function') {
      onBeforeUnmount(() => {
        if (saveTimer) { clearTimeout(saveTimer); saveTimer = 0; }
        if (dirty.value) saveEdit(true);
      });
    }

    return {
      t, type, FONTS, LHS, BIBLE_TYPES,
      project, line, chapter, seasons, chapters,
      busy, notes, form, text, stats, target, pct, localTarget, placeholder,
      tomorrow, tmrOpen, tmrText, review, headTitle,
      fontLabel, typeLabel, setFont, setLh, toggleInd, setTarget,
      onField, onText, dismissTomorrow, openTomorrow, leaveTomorrow,
      saveEdit, saveVer, restoreVer, restoreCurrent, loadVersions,
      versions, diffRows, openDiff, closeDiff, verSel,
      markDone, insertTpl, onGen, onReview, onZen, delChapter,
      ideaText, currentIdea, saveIdea, delIdea,
      bibleRows, bibleForm, loadBible, selectEntry, newBible, saveBible, delBible,
      taskJobs, taskPct, refreshTasks, cancelTask,
      exportText, downloadTxt, downloadPdf, downloadVideo, downloadMd, downloadAll, downloadBlob,
      set, llmItems, modelOptions, tempOptions, loadConfigs, resetSetForm, pickModel, saveSettings, toggleTheme, resetDemo,
      micro, microNovel, loadMicro, loadMicroMsgs, createSession, switchSession,
      close, emit,
    };
  },
};
})();
