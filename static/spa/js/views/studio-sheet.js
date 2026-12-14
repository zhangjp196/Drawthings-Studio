// studio 右抽屉 sheet（384px）：8 个模式（edit/tasks/export/set/micro/idea/ver/bible）。
// 由 studio.js 以 <studio-sheet :mode :ctx :chapter :idea :entry @close @mutated> 挂载；
// ctx = { line, project, detail }；'mutated' 让外壳重新拉取详情。样式见 css/sheet.css（.sh- 前缀）。
window.Views = window.Views || {};

Views.studioSheet = {
  // micro-chat.js 在本文件之后加载（index.html 顺序固定）：getter 延迟取值，挂载时已就绪。
  components: { get MicroChat() { return Views.microChat; } },
  props: {
    mode: { type: String, default: '' },
    ctx: { type: Object, default: null },
    chapter: { type: Object, default: null },
    idea: { type: Object, default: null },
    entry: { type: Object, default: null },
  },
  emits: ['close', 'mutated'],
  template: `
    <aside class="sh-sheet" :class="{ on: !!mode }">
      <template v-if="mode">
        <div class="sh-hd">
          <b>{{ title }}</b>
          <span class="sh-sub" v-if="subtitle">{{ subtitle }}</span>
          <button type="button" class="sh-x" @click="emit('close')">✕</button>
        </div>
        <div class="sh-bd">

          <!-- ===== 章节编辑 ===== -->
          <template v-if="mode === 'edit'">
            <template v-if="chapter">
              <label>标题</label>
              <input v-model="editForm.title" placeholder="章节标题" />
              <label>摘要</label>
              <textarea v-model="editForm.summary" rows="3" placeholder="章节摘要"></textarea>
              <template v-if="line === 'novel'">
                <label>正文</label>
                <textarea v-model="editForm.content" class="sh-body" placeholder="正文（手改后保存）"></textarea>
              </template>
              <template v-else>
                <label>提示词</label>
                <textarea v-model="editForm.prompt" placeholder="画面提示词"></textarea>
                <label>负向提示词</label>
                <textarea v-model="editForm.negative_prompt" rows="2" placeholder="负向提示词"></textarea>
                <template v-if="line === 'drama'">
                  <label>时长（秒）</label>
                  <input type="number" v-model.number="editForm.seconds" min="1" />
                </template>
              </template>
              <div class="sh-acts">
                <button type="button" class="sh-btn primary" :disabled="busy" @click="saveEdit">保存</button>
              </div>
            </template>
            <div v-else class="sh-empty">{{ I18N.t('sheet.empty') }}</div>
          </template>

          <!-- ===== 任务 ===== -->
          <template v-else-if="mode === 'tasks'">
            <div class="sh-acts">
              <button type="button" class="sh-btn" @click="refreshTasks">刷新</button>
            </div>
            <div v-if="!jobs.length" class="sh-empty">{{ I18N.t('sheet.empty') }}</div>
            <div v-for="j in jobs" :key="j.id" class="sh-job">
              <div class="sh-job-top">
                <span class="sh-job-name" :title="j.title">{{ j.title || j.target_id }}</span>
                <span class="sh-job-st" :class="'st-' + j.status">{{ statusText(j.status) }}</span>
              </div>
              <div class="sh-job-meta">{{ kindText(j.kind) }}<template v-if="j.note"> · {{ j.note }}</template></div>
              <div class="sh-job-err" v-if="j.error">{{ j.error }}</div>
              <div class="sh-acts" v-if="j.status === 'running'">
                <button type="button" class="sh-btn danger" @click="cancelJob(j)">取消</button>
              </div>
            </div>
          </template>

          <!-- ===== 导出 ===== -->
          <template v-else-if="mode === 'export'">
            <div class="sh-acts" v-if="line === 'novel'">
              <button type="button" class="sh-btn primary" :disabled="busy" @click="exportTxt">导出 TXT</button>
            </div>
            <template v-else>
              <div class="sh-acts">
                <select v-if="seasons.length" v-model="expSeason" class="sh-sel">
                  <option value="">全部季</option>
                  <option v-for="s in seasons" :key="s.id" :value="s.id">{{ s.title || ('第 ' + s.number + ' 季') }}</option>
                </select>
                <button type="button" class="sh-btn primary" :disabled="busy" @click="exportZip">导出 ZIP</button>
                <button v-if="line === 'comic'" type="button" class="sh-btn" :disabled="busy" @click="exportPdf">导出 PDF</button>
              </div>
            </template>
          </template>

          <!-- ===== 项目设置 ===== -->
          <template v-else-if="mode === 'set'">
            <label>项目名称</label>
            <input v-model="setForm.title" placeholder="项目名称" />
            <template v-if="line === 'novel'">
              <label>全局要求</label>
              <textarea v-model="setForm.global" rows="3" placeholder="全局要求（作用于所有章）"></textarea>
            </template>
            <label>模型</label>
            <select v-model="setForm.llm" class="sh-sel">
              <option value="">（不变）</option>
              <option v-for="c in llmConfigs" :key="c.id" :value="c.id">{{ c.name }}</option>
            </select>
            <template v-if="seasons.length">
              <label>季</label>
              <select v-model="setSeason" class="sh-sel">
                <option value="">（不改季大纲）</option>
                <option v-for="s in seasons" :key="s.id" :value="s.id">{{ s.title || ('第 ' + s.number + ' 季') }}</option>
              </select>
              <template v-if="setSeason">
                <label>季大纲</label>
                <textarea v-model="setForm.arc" rows="3" placeholder="季大纲"></textarea>
              </template>
            </template>
            <div class="sh-acts">
              <button type="button" class="sh-btn primary" :disabled="busy" @click="saveSet">保存</button>
            </div>
          </template>

          <!-- ===== 微创作 ===== -->
          <template v-else-if="mode === 'micro'">
            <div v-if="micro.loading" class="sh-empty">…</div>
            <div v-else-if="!micro.work" class="sh-empty">{{ I18N.t('sheet.empty') }}</div>
            <template v-else>
              <div class="sh-acts" v-if="!micro.sid">
                <button type="button" class="sh-btn primary" :disabled="busy" @click="createSession">新建会话</button>
              </div>
              <template v-else>
                <div class="sh-acts" v-if="micro.sessions.length > 1">
                  <select v-model="micro.sid" class="sh-sel" @change="loadMicroMsgs">
                    <option v-for="s in micro.sessions" :key="s.id" :value="s.id">{{ s.title || I18N.t('common.unnamed') }}</option>
                  </select>
                </div>
                <micro-chat :id="micro.work.id" :sid="micro.sid" :novel="microNovel" :vision="!!micro.work.vision"
                            :has-session="true" :msgs="micro.msgs" @sent="loadMicroMsgs" />
              </template>
            </template>
          </template>

          <!-- ===== 灵感便签 ===== -->
          <template v-else-if="mode === 'idea'">
            <template v-if="idea">
              <label>内容</label>
              <textarea v-model="ideaForm.text" class="sh-body" placeholder="灵感内容"></textarea>
              <div class="sh-acts">
                <button type="button" class="sh-btn primary" :disabled="busy" @click="saveIdea">保存</button>
                <button type="button" class="sh-btn danger" :disabled="busy" @click="delIdea">删除</button>
              </div>
            </template>
            <div v-else class="sh-empty">{{ I18N.t('sheet.empty') }}</div>
          </template>

          <!-- ===== 版本 ===== -->
          <template v-else-if="mode === 'ver'">
            <div v-if="vers.loading" class="sh-empty">…</div>
            <template v-else>
              <div v-if="!vers.list.length" class="sh-empty">{{ I18N.t('common.noVersions') }}</div>
              <div v-for="v in vers.list" :key="v.id" class="sh-ver">
                <div class="sh-ver-top">
                  <span class="sh-ver-ts">{{ v.ts }}</span>
                  <button type="button" class="sh-btn" :disabled="busy" @click="restoreVer(v)">{{ I18N.t('common.restore') }}</button>
                </div>
                <div class="sh-ver-text">{{ shortText(v.text) }}</div>
              </div>
            </template>
          </template>

          <!-- ===== 设定集 ===== -->
          <template v-else-if="mode === 'bible'">
            <template v-if="entry">
              <label>类别</label>
              <input v-model="entryForm.kind" placeholder="类别" />
              <label>名称</label>
              <input v-model="entryForm.name" placeholder="名称" />
              <label>备注</label>
              <textarea v-model="entryForm.note" rows="3" placeholder="备注"></textarea>
              <div class="sh-acts">
                <button type="button" class="sh-btn primary" :disabled="busy" @click="saveEntry(entryForm)">{{ I18N.t('common.save') }}</button>
                <button type="button" class="sh-btn danger" :disabled="busy" @click="delEntry(entry)">删除</button>
              </div>
            </template>
            <template v-else>
              <div v-for="e in bibleList" :key="e.id" class="sh-entry">
                <input v-model="e.kind" class="sh-in-kind" placeholder="类别" />
                <input v-model="e.name" placeholder="名称" />
                <textarea v-model="e.note" rows="2" placeholder="备注"></textarea>
                <div class="sh-acts">
                  <button type="button" class="sh-btn primary" :disabled="busy" @click="saveEntry(e)">{{ I18N.t('common.save') }}</button>
                  <button type="button" class="sh-btn danger" :disabled="busy" @click="delEntry(e)">删除</button>
                </div>
              </div>
              <div class="sh-entry sh-entry-new">
                <input v-model="bibleForm.kind" class="sh-in-kind" placeholder="类别" />
                <input v-model="bibleForm.name" placeholder="名称" />
                <textarea v-model="bibleForm.note" rows="2" placeholder="备注"></textarea>
                <div class="sh-acts">
                  <button type="button" class="sh-btn primary" :disabled="busy" @click="addEntry">{{ I18N.t('common.create') }}</button>
                </div>
              </div>
            </template>
          </template>

        </div>
      </template>
    </aside>
  `,
  setup(props, { emit }) {
    const URLS = { novel: '/api/novels', comic: '/api/comics', drama: '/api/dramas' };
    const TITLES = {
      edit: 'sheet.edit', tasks: 'sheet.tasks', export: 'sheet.export', set: 'sheet.settings',
      micro: 'sheet.micro', idea: 'sheet.idea', ver: 'sheet.versions', bible: 'sheet.bible',
    };

    const line = computed(() => (props.ctx && props.ctx.line) || 'novel');
    const base = computed(() => URLS[line.value] || URLS.novel);
    const proj = computed(() => (props.ctx && props.ctx.project) || null);
    const detail = computed(() => (props.ctx && props.ctx.detail) || null);
    const seasons = computed(() => (detail.value && detail.value.seasons) || []);
    const llmConfigs = computed(() => (detail.value && detail.value.llm_configs) || []);

    const busy = ref(false);
    const title = computed(() => (TITLES[props.mode] ? I18N.t(TITLES[props.mode]) : ''));
    const subtitle = computed(() => {
      if (props.chapter) return `#${(props.chapter.index || 0) + 1} ${props.chapter.title || I18N.t('common.unnamed')}`;
      return '';
    });

    function toast(msg, type) {
      try { (type === 'error' ? ElementPlus.ElMessage.error : ElementPlus.ElMessage.success)(msg); } catch (e) { /* 无 UI 环境 */ }
    }

    // ---------- 章节编辑 ----------
    const editForm = ref({ title: '', summary: '', content: '', prompt: '', negative_prompt: '', seconds: 0 });
    watch(() => [props.chapter, props.mode], () => {
      const ch = props.chapter || {};
      editForm.value = {
        title: ch.title || '', summary: ch.summary || '', content: ch.content || '',
        prompt: ch.prompt || '', negative_prompt: ch.negative_prompt || '',
        seconds: ch.seconds || 0,
      };
    }, { immediate: true });

    async function saveEdit() {
      const ch = props.chapter;
      if (!ch || ch.index === undefined || busy.value) return;
      busy.value = true;
      try {
        const list = (detail.value && detail.value.chapters) || [];
        if (line.value === 'novel') {
          const chapters = list.map((c) =>
            c.index === ch.index
              ? { title: editForm.value.title, summary: editForm.value.summary, content: editForm.value.content }
              : { title: c.title || '', summary: c.summary || '' });
          await API.patch(`${base.value}/seasons/${ch.season_id}`, { chapters });
        } else {
          await API.post(`${base.value}/edit/${ch.index}`, {
            season_id: ch.season_id,
            prompt: editForm.value.prompt,
            negative_prompt: editForm.value.negative_prompt,
            ...(line.value === 'drama' ? { seconds: editForm.value.seconds } : {}),
          });
          const chapters = list.map((c) =>
            c.index === ch.index
              ? { title: editForm.value.title, summary: editForm.value.summary }
              : { title: c.title || '', summary: c.summary || '' });
          await API.patch(`${base.value}/seasons/${ch.season_id}`, { chapters });
        }
        toast('已保存');
        emit('mutated');
      } catch (e) {
        toast(e.message, 'error');
      } finally {
        busy.value = false;
      }
    }

    // ---------- 任务 ----------
    const jobs = computed(() =>
      Tasks.store.order.map((id) => Tasks.store.jobs[id]).filter(Boolean).slice(0, 50)
    );
    function refreshTasks() {
      try { Tasks.refresh(); } catch (e) { /* 忽略 */ }
    }
    async function cancelJob(j) {
      try { await Tasks.cancel(j.id); } catch (e) { toast(e.message, 'error'); }
    }
    function statusText(s) {
      const t = I18N.t('tc.status.' + s);
      return t && t !== 'tc.status.' + s ? t : (s || '');
    }
    function kindText(k) {
      const t = I18N.t('tc.kind.' + k);
      return t && t !== 'tc.kind.' + k ? t : (k || '');
    }

    // ---------- 导出 ----------
    const expSeason = ref('');
    function exportQs() {
      return expSeason.value ? `?season_id=${encodeURIComponent(expSeason.value)}` : '';
    }
    async function exportTxt() {
      if (busy.value) return;
      busy.value = true;
      try { await API.download(`${base.value}/${proj.value.id}/text/export`); } catch (e) { toast(e.message, 'error'); }
      finally { busy.value = false; }
    }
    async function exportZip() {
      if (busy.value) return;
      busy.value = true;
      try { await API.download(`${base.value}/${proj.value.id}/export/zip${exportQs()}`); } catch (e) { toast(e.message, 'error'); }
      finally { busy.value = false; }
    }
    async function exportPdf() {
      if (busy.value) return;
      busy.value = true;
      try { await API.download(`${base.value}/${proj.value.id}/export/pdf${exportQs()}`); } catch (e) { toast(e.message, 'error'); }
      finally { busy.value = false; }
    }

    // ---------- 项目设置 ----------
    const setForm = ref({ title: '', global: '', llm: '', arc: '' });
    const setSeason = ref('');
    watch(() => [props.ctx, props.mode], () => {
      const p = (props.ctx && props.ctx.project) || {};
      setForm.value = { title: p.title || '', global: p.global_prompt || '', llm: p.llm_config_id || '', arc: '' };
      setSeason.value = '';
      expSeason.value = '';
    }, { immediate: true });

    async function saveSet() {
      if (busy.value || !proj.value) return;
      busy.value = true;
      try {
        if (line.value === 'novel') {
          await API.post(`${base.value}/config`, {
            title: setForm.value.title,
            global_prompt: setForm.value.global,
            llm_config_id: setForm.value.llm || null,
          });
        } else {
          await API.post(`${base.value}/rename`, { title: setForm.value.title });
          await API.post(`${base.value}/config`, {
            llm_config_id: setForm.value.llm,
            drawthings_config_id: proj.value.drawthings_config_id,
          });
        }
        if (setSeason.value && setForm.value.arc) {
          await API.patch(`${base.value}/seasons/${setSeason.value}`, { arc: setForm.value.arc });
        }
        toast('已保存');
        emit('mutated');
      } catch (e) {
        toast(e.message, 'error');
      } finally {
        busy.value = false;
      }
    }

    // ---------- 微创作（最近作品 → 最新会话 → 消息流） ----------
    const micro = ref({ loading: false, work: null, sessions: [], sid: '', msgs: [] });
    const microNovel = computed(() => !!micro.value.work && micro.value.work.work_kind === 'novel');
    function normalizeMsg(m) {
      if (m.role !== 'assistant') return m;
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
      if (!micro.value.work || !micro.value.sid) return;
      try {
        const d = await API.get(`/api/micro/${micro.value.work.id}/${micro.value.sid}`);
        micro.value.msgs = (d.messages || []).map(normalizeMsg);
      } catch (e) {
        toast(e.message, 'error');
      }
    }
    async function loadMicro() {
      micro.value.loading = true;
      try {
        const list = await API.get('/api/micro?page=1&size=1');
        const w = (list.works || [])[0] || null;
        micro.value.work = null;
        micro.value.sessions = [];
        micro.value.sid = '';
        micro.value.msgs = [];
        if (!w) return;
        const d = await API.get(`/api/micro/${w.id}`);
        micro.value.work = d.work || w;
        micro.value.sessions = d.sessions || [];
        if (micro.value.sessions.length) {
          micro.value.sid = micro.value.sessions[0].id;
          await loadMicroMsgs();
        }
      } catch (e) {
        toast(e.message, 'error');
      } finally {
        micro.value.loading = false;
      }
    }
    async function createSession() {
      if (busy.value || !micro.value.work) return;
      busy.value = true;
      try {
        await API.post(`/api/micro/${micro.value.work.id}/sessions`, {});
        await loadMicro();
      } catch (e) {
        toast(e.message, 'error');
      } finally {
        busy.value = false;
      }
    }

    // ---------- 灵感便签 ----------
    const ideaForm = ref({ text: '' });
    watch(() => [props.idea, props.mode], () => {
      ideaForm.value = { text: (props.idea && props.idea.text) || '' };
    }, { immediate: true });

    async function saveIdea() {
      if (busy.value || !props.idea || !proj.value) return;
      busy.value = true;
      try {
        await API.post(`${base.value}/${proj.value.id}/ideas/${props.idea.id}`, { text: ideaForm.value.text });
        toast('已保存');
        emit('mutated');
      } catch (e) {
        toast(e.message, 'error');
      } finally {
        busy.value = false;
      }
    }
    async function delIdea() {
      if (busy.value || !props.idea || !proj.value) return;
      busy.value = true;
      try {
        await API.del(`${base.value}/${proj.value.id}/ideas/${props.idea.id}`);
        emit('mutated');
        emit('close');
      } catch (e) {
        toast(e.message, 'error');
      } finally {
        busy.value = false;
      }
    }

    // ---------- 版本 ----------
    const vers = ref({ loading: false, list: [] });
    async function loadVersions() {
      const ch = props.chapter;
      if (!ch || ch.index === undefined || !proj.value) return;
      vers.value.loading = true;
      try {
        const d = await API.get(`${base.value}/${proj.value.id}/chapters/${ch.index}/versions`);
        vers.value.list = d.versions || [];
      } catch (e) {
        toast(e.message, 'error');
      } finally {
        vers.value.loading = false;
      }
    }
    function shortText(t) {
      const s = String(t || '');
      return s.length > 160 ? s.slice(0, 160) + '…' : s;
    }
    async function restoreVer(v) {
      const ch = props.chapter;
      if (busy.value || !ch || ch.index === undefined || !proj.value) return;
      busy.value = true;
      try {
        await API.post(`${base.value}/${proj.value.id}/chapters/${ch.index}/versions/${v.id}/restore`);
        toast('已恢复版本');
        emit('mutated');
        await loadVersions();
      } catch (e) {
        toast(e.message, 'error');
      } finally {
        busy.value = false;
      }
    }

    // ---------- 设定集 ----------
    const bibleList = ref([]);
    const bibleForm = ref({ kind: '', name: '', note: '' });
    const entryForm = ref({ kind: '', name: '', note: '' });
    function syncBible() {
      bibleList.value = ((detail.value && detail.value.bible) || []).map((e) => Object.assign({}, e));
      bibleForm.value = { kind: '', name: '', note: '' };
      const en = props.entry;
      entryForm.value = en
        ? { id: en.id, kind: en.kind || '', name: en.name || '', note: en.note || '' }
        : { id: null, kind: '', name: '', note: '' };
    }
    async function saveEntry(e) {
      if (busy.value || !proj.value) return;
      busy.value = true;
      try {
        if (e && e.id !== undefined) {
          await API.post(`${base.value}/${proj.value.id}/bible/${e.id}`, { kind: e.kind, name: e.name, note: e.note });
        }
        toast('已保存');
        emit('mutated');
        syncBible();
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        busy.value = false;
      }
    }
    async function addEntry() {
      if (busy.value || !proj.value) return;
      busy.value = true;
      try {
        await API.post(`${base.value}/${proj.value.id}/bible`, {
          kind: bibleForm.value.kind, name: bibleForm.value.name, note: bibleForm.value.note,
        });
        bibleForm.value = { kind: '', name: '', note: '' };
        toast('已创建');
        emit('mutated');
        syncBible();
      } catch (e) {
        toast(e.message, 'error');
      } finally {
        busy.value = false;
      }
    }
    async function delEntry(e) {
      if (busy.value || !proj.value || !e || e.id === undefined) return;
      busy.value = true;
      try {
        await API.del(`${base.value}/${proj.value.id}/bible/${e.id}`);
        emit('mutated');
        syncBible();
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        busy.value = false;
      }
    }

    // ---------- 模式切换 / Esc ----------
    watch(() => props.mode, (m) => {
      if (m === 'tasks') refreshTasks();
      else if (m === 'micro') loadMicro();
      else if (m === 'ver') loadVersions();
      else if (m === 'bible') syncBible();
    }, { immediate: true });
    function onKey(e) {
      if (!props.mode) return;
      if (e.key === 'Escape') emit('close');
    }
    onMounted(() => window.addEventListener('keydown', onKey));
    onBeforeUnmount(() => window.removeEventListener('keydown', onKey));

    return {
      emit, line, proj, detail, seasons, llmConfigs,
      busy, title, subtitle, toast,
      editForm, saveEdit,
      jobs, refreshTasks, cancelJob, statusText, kindText,
      expSeason, exportTxt, exportZip, exportPdf,
      setForm, setSeason, saveSet,
      micro, microNovel, loadMicroMsgs, loadMicro, createSession,
      ideaForm, saveIdea, delIdea,
      vers, loadVersions, shortText, restoreVer,
      bibleList, bibleForm, entryForm, saveEntry, addEntry, delEntry,
      onKey,
    };
  },
};