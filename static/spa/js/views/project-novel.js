// 项目详情 · 小说版：头部（标题/进度）+ 季选择栏 + 页签（大纲 / 章节 / 导出）。
// 大纲：季标题/章数设定/本季大纲（可手改 + AI 生成）；章节：规划 + 逐章正文生成（后台任务 + SSE）+ 手改；
// 导出：全部季与章节正文导出 TXT。与漫画/短剧版完全独立：无图片/视频/封面/评分逻辑。
window.Views = window.Views || {};
Views.projectNovel = {
  props: ['id'],
  components: { 'chapter-card': Views.chapterCardNovel, 'canvas-board': Views.canvasBoard },
  template: `
    <div class="page" v-if="data">
      <div class="ds-crumbs">
        <router-link to="/">{{ I18N.t('nav.workspace') }}</router-link>
        <span>›</span><span>{{ data.project.title || data.project.origin }}</span>
      </div>
      <div class="proj-hero">
        <div class="proj-hero-main">
          <div class="proj-kicker">
            <el-tag size="small" type="warning" effect="light">{{ I18N.t('proj.novel') }}</el-tag>
            <span class="muted small">{{ doneChapters }}/{{ totalChapters }} · {{ donePct }}%</span>
          </div>
          <h1 class="ptitle">{{ data.project.title || data.project.origin }}</h1>
          <p class="meta muted">{{ I18N.t('novel.metaLength', totalChapters) }}
            · {{ I18N.t('p.metaLlm', data.project.llm_name) }}</p>
          <div class="proj-progress"><i :style="{ width: donePct + '%' }"></i></div>
        </div>
        <div class="proj-head-actions">
          <el-button @click="openCfg">{{ I18N.t('novel.settings') }}</el-button>
          <el-button @click="router.push('/')">{{ I18N.t('novel.back') }}</el-button>
        </div>
      </div>

      <!-- 季选择栏 -->
      <div class="season-bar">
        <button v-for="s in seasons" :key="s.id" type="button" class="season-item" :class="{ active: seasonId === s.id }" @click="selectSeason(s.id)">
          {{ s.title || I18N.t('novel.season', s.number) }}
        </button>
        <el-popconfirm :title="I18N.t('novel.seasonAddConfirm')" @confirm="addSeason">
          <template #reference><button type="button" class="season-item season-add">{{ I18N.t('novel.seasonAdd') }}</button></template>
        </el-popconfirm>
        <el-popconfirm v-if="seasons.length > 1" :title="I18N.t('novel.seasonDelConfirm')" @confirm="delSeason">
          <template #reference><button type="button" class="season-item season-del">{{ I18N.t('novel.seasonDel') }}</button></template>
        </el-popconfirm>
      </div>

      <el-tabs v-model="tab" class="subtabs">
        <!-- ============ 大纲：季标题 / 章数设定 / 本季大纲 ============ -->
        <el-tab-pane :label="I18N.t('novel.tabOutline')" name="outline">
          <el-card shadow="never">
            <div class="actions outline-bar">
              <el-button type="primary" :loading="busyArc" @click="genArc">{{ I18N.t('novel.genArc') }}</el-button>
              <el-button :loading="busySave" @click="saveSeason">{{ I18N.t('novel.save') }}</el-button>
              <span class="muted" v-if="busyArc" style="margin-left:10px;">{{ I18N.t('p.busy') }}</span>
            </div>
            <el-form label-position="top">
              <el-form-item :label="I18N.t('novel.seasonTitle')">
                <el-input v-model="sTitle" maxlength="100" />
              </el-form-item>
              <el-form-item :label="I18N.t('novel.countMin') + ' / ' + I18N.t('novel.countMax')">
                <div class="res-row">
                  <el-input-number v-model="sCountMin" :min="0" :max="500" size="small" />
                  <span>—</span>
                  <el-input-number v-model="sCountMax" :min="0" :max="500" size="small" />
                </div>
              </el-form-item>
              <el-form-item :label="I18N.t('novel.seasonArc')">
                <el-input v-model="sArc" type="textarea" :rows="8" :placeholder="I18N.t('novel.seasonArcPh')" />
              </el-form-item>
            </el-form>
            <p class="hint" v-if="!sArc">{{ I18N.t('novel.arcEmpty') }}</p>
          </el-card>
        </el-tab-pane>

        <!-- ============ 章节：规划 + 正文生成 + 手改 ============ -->
        <el-tab-pane :label="I18N.t('novel.tabChapters')" name="chapters">
          <el-card shadow="never">
            <div class="actions outline-bar">
              <el-button :loading="busyPlan" @click="planChapters">{{ I18N.t('novel.planChapters') }}</el-button>
              <el-button type="primary" :loading="busyGen" @click="runGen(null)">{{ I18N.t('novel.genText') }}</el-button>
              <el-button v-if="busyGen" @click="stopGen">{{ I18N.t('novel.stop') }}</el-button>
              <span class="muted" v-if="busyGen" style="margin-left:10px;">{{ progress.text || I18N.t('p.busy') }}</span>
            </div>
            <p class="hint">{{ I18N.t('novel.planHint') }} {{ I18N.t('novel.textHint') }}</p>
            <el-empty v-if="!seasonChapters.length" :description="I18N.t('novel.chEmpty')" :image-size="48" />
            <chapter-card v-for="c in seasonChapters" :key="c.index" :chapter="c" :busy="busyGen"
                          :expanded="expandedIdx === c.index" @toggle="toggleExpand(c.index)"
                          @save="saveChapter" @regen="regenChapter" @versions="openVersions" />
          </el-card>
        </el-tab-pane>

        <!-- ============ 导出：TXT ============ -->
        <el-tab-pane :label="I18N.t('novel.tabExport')" name="export">
          <el-card shadow="never">
            <div class="actions outline-bar">
              <el-button type="primary" :loading="busyExport" @click="exportTxt">{{ I18N.t('novel.exportTxt') }}</el-button>
              <span class="muted" style="margin-left:10px;">{{ I18N.t('novel.exportHint') }}</span>
            </div>
          </el-card>
        </el-tab-pane>
        <el-tab-pane :label="I18N.t('novel.tabCanvas')" name="canvas">
          <canvas-board
            :chapters="data.chapters"
            :ideas="data.ideas || []"
            @position="savePos"
            @idea-add="addIdea"
            @idea-move="moveIdea"
            @idea-del="delIdea"
            @select="tab = 'chapters'"
          ></canvas-board>
        </el-tab-pane>
      </el-tabs>

      <!-- 项目设置 -->
      <el-dialog v-model="cfgOpen" :title="I18N.t('novel.cfgTitle')" width="560px">
        <p class="hint">{{ I18N.t('novel.cfgHint') }}</p>
        <el-form label-position="top">
          <el-form-item :label="I18N.t('novel.pTitle')">
            <el-input v-model="cfg.title" maxlength="100" />
          </el-form-item>
          <el-form-item :label="I18N.t('cf.llm')">
            <el-select v-model="cfg.llm" style="width:100%">
              <el-option v-for="c in llmConfigs" :key="c.id" :value="c.id" :label="c.name + '（' + c.model + '）'" />
            </el-select>
          </el-form-item>
          <el-form-item :label="I18N.t('novel.globalPrompt')">
            <el-input v-model="cfg.globalPrompt" type="textarea" :rows="4" :placeholder="I18N.t('novel.globalPromptPh')" />
          </el-form-item>
        </el-form>
        <template #footer>
          <el-button @click="cfgOpen = false">{{ I18N.t('novel.cancel') }}</el-button>
          <el-button type="primary" :loading="busyCfg" @click="saveCfg">{{ I18N.t('novel.save') }}</el-button>
        </template>
      </el-dialog>

      <el-dialog v-model="versionsOpen" :title="I18N.t('novel.chVersions')" width="560px">
        <div v-for="v in versions" :key="v.id" class="ver-row">
          <span class="muted small">{{ v.ts }}</span>
          <span class="ver-text">{{ v.text }}</span>
          <el-button size="small" @click="restoreVersion(v)">{{ I18N.t('common.restore') }}</el-button>
        </div>
        <p v-if="!versions.length" class="hint">{{ I18N.t('common.noVersions') }}</p>
      </el-dialog>
    </div>
  `,
  setup(props) {
    const data = ref(null);
    const tab = ref('outline');
    const seasonId = ref('');
    const expandedIdx = ref(-1);
    let activeJobId = null;

    const seasons = computed(() => data.value?.seasons || []);
    const curSeason = computed(() => seasons.value.find(x => x.id === seasonId.value) || null);
    const seasonChapters = computed(() => (data.value?.chapters || []).filter(c => c.season_id === seasonId.value));
    const totalChapters = computed(() => (data.value?.chapters || []).length);
    const doneChapters = computed(() => (data.value?.chapters || []).filter(c => c.status === 'done').length);
    const donePct = computed(() => (totalChapters.value ? Math.round((doneChapters.value * 100) / totalChapters.value) : 0));
    const llmConfigs = computed(() => data.value?.llm_configs || []);

    // 大纲表单（季作用域）
    const sTitle = ref('');
    const sArc = ref('');
    const sCountMin = ref(0);
    const sCountMax = ref(0);
    function syncSeasonForm() {
      const s = curSeason.value;
      sTitle.value = s?.title || '';
      sArc.value = s?.arc || '';
      sCountMin.value = s?.count_min || 0;
      sCountMax.value = s?.count_max || 0;
    }
    watch([seasonId, data], syncSeasonForm);

    const progress = Vue.reactive({ text: '' });
    const busyArc = ref(false);
    const busyPlan = ref(false);
    const busySave = ref(false);
    const busyGen = ref(false);
    const busyExport = ref(false);
    const busyCfg = ref(false);
    const cfgOpen = ref(false);
    const cfg = Vue.reactive({ title: '', llm: '', globalPrompt: '' });

    async function savePos(p) {
      await API.post(`/api/novels/${props.id}/chapters/${p.index}/position`, p);
    }
    async function addIdea(i) {
      await API.post(`/api/novels/${props.id}/ideas`, i);
      data.value = await API.get('/api/novels/' + props.id);
    }
    async function moveIdea(i) {
      await API.post(`/api/novels/${props.id}/ideas/${i.id}/position`, i);
    }
    async function delIdea(i) {
      await API.del(`/api/novels/${props.id}/ideas/${i.id}`);
      data.value = await API.get('/api/novels/' + props.id);
    }

    async function load() {
      try {
        data.value = await API.get('/api/novels/' + props.id);
      } catch (e) {
        router.replace('/');
        return;
      }
      const s = data.value.seasons || [];
      if (!s.find(x => x.id === seasonId.value)) seasonId.value = s[0]?.id || '';
      syncSeasonForm();
    }

    function selectSeason(id) {
      seasonId.value = id;
      expandedIdx.value = -1;
    }

    async function addSeason() {
      const r = await API.post(`/api/novels/${props.id}/seasons`, {});
      seasonId.value = r.id;
      await load();
    }

    async function delSeason() {
      await API.del(`/api/novels/${props.id}/seasons/${seasonId.value}`);
      seasonId.value = '';
      await load();
    }

    // ---- 大纲（同步步骤）----
    async function saveSeason() {
      busySave.value = true;
      try {
        await API.patch(`/api/novels/${props.id}/seasons/${seasonId.value}`, {
          title: sTitle.value, arc: sArc.value, count_min: sCountMin.value, count_max: sCountMax.value,
        });
        ElementPlus.ElMessage.success(I18N.t('novel.saved'));
        await load();
      } catch (e) {
        ElementPlus.ElMessage.error(e.message);
      } finally {
        busySave.value = false;
      }
    }

    async function genArc() {
      busyArc.value = true;
      try {
        await API.post(`/api/novels/${props.id}/action`, { step: 'season_arc', season_id: seasonId.value }, 0);
        ElementPlus.ElMessage.success(I18N.t('novel.msgDone'));
        await load();
      } catch (e) {
        ElementPlus.ElMessage.error(e.message);
      } finally {
        busyArc.value = false;
      }
    }

    async function planChapters() {
      busyPlan.value = true;
      try {
        await API.post(`/api/novels/${props.id}/action`, {
          step: 'chapters', season_id: seasonId.value, count_min: sCountMin.value, count_max: sCountMax.value,
        }, 0);
        ElementPlus.ElMessage.success(I18N.t('novel.msgDone'));
        await load();
      } catch (e) {
        ElementPlus.ElMessage.error(e.message);
      } finally {
        busyPlan.value = false;
      }
    }

    // ---- 正文生成（后台任务 + SSE；任务脱离页面运行）----
    function applyChapterLive(d) {
      const ch = (data.value?.chapters || []).find(c => c.index === d.index);
      if (!ch) return;
      ch.title = d.title; ch.summary = d.summary; ch.content = d.content;
      ch.status = d.status; ch.error = d.error;
    }

    async function runGen(indices) {
      busyGen.value = true; progress.text = ''; activeJobId = null;
      try {
        const body = { step: 'generate', season_id: seasonId.value };
        if (indices && indices.length) body.indices = indices;
        const r = await Tasks.run(`/api/novels/${props.id}/tasks`, body, {
          onJobId: (id) => { activeJobId = id; },
          onEvent: (ev, d) => {
            if (ev === EVENTS.PROGRESS) progress.text = I18N.t('novel.genProgress', d.current, d.total);
            else if (ev === EVENTS.CHAPTER) applyChapterLive(d);
          },
        });
        if (r.status === 'cancelled') ElementPlus.ElMessage.info(I18N.t('novel.textStopped'));
        else ElementPlus.ElMessage.success(I18N.t('novel.msgDone'));
        await load();
      } catch (e) {
        ElementPlus.ElMessage.error(e.message);
        await load();
      } finally {
        busyGen.value = false; progress.text = ''; activeJobId = null;
      }
    }

    function stopGen() {
      if (activeJobId) Tasks.cancel(activeJobId);
    }

    async function regenChapter(c) {
      await runGen([c.index]);
    }

    // 手改章节：整季 chapters 数组按位置对账（标题/摘要/正文）
    async function saveChapter(edited) {
      try {
        const list = seasonChapters.value.map(c => {
          const src = c.index === edited.index ? edited : c;
          return { title: src.title || '', summary: src.summary || '', content: src.content || '' };
        });
        await API.patch(`/api/novels/${props.id}/seasons/${seasonId.value}`, { chapters: list });
        ElementPlus.ElMessage.success(I18N.t('novel.saved'));
        await load();
      } catch (e) {
        ElementPlus.ElMessage.error(e.message);
      }
    }
    const versionsOpen = ref(false);
    const versions = ref([]);
    const versionsCh = ref(null);
    async function openVersions(ch) {
      versionsCh.value = ch;
      const r = await API.get(`/api/novels/${props.id}/chapters/${ch.index}/versions`);
      versions.value = r.versions || [];
      versionsOpen.value = true;
    }
    async function restoreVersion(v) {
      await API.post(`/api/novels/${props.id}/chapters/${versionsCh.value.index}/versions/${v.id}/restore`);
      ElementPlus.ElMessage.success(I18N.t('novel.restored'));
      versionsOpen.value = false;
      await load();
    }

    function toggleExpand(idx) {
      expandedIdx.value = expandedIdx.value === idx ? -1 : idx;
    }

    // ---- 导出 / 设置 ----
    async function exportTxt() {
      busyExport.value = true;
      try {
        await API.download(`/api/novels/${props.id}/text/export`);
      } catch (e) {
        ElementPlus.ElMessage.error(e.message);
      } finally {
        busyExport.value = false;
      }
    }

    function openCfg() {
      const p = data.value.project;
      cfg.title = p.title || '';
      cfg.llm = p.llm_config_id || '';
      cfg.globalPrompt = p.global_prompt || '';
      cfgOpen.value = true;
    }

    async function saveCfg() {
      busyCfg.value = true;
      try {
        await API.post(`/api/novels/${props.id}/config`, {
          title: cfg.title, global_prompt: cfg.globalPrompt, llm_config_id: cfg.llm,
        });
        cfgOpen.value = false;
        ElementPlus.ElMessage.success(I18N.t('novel.saved'));
        await load();
      } catch (e) {
        ElementPlus.ElMessage.error(e.message);
      } finally {
        busyCfg.value = false;
      }
    }

    onMounted(load);
    return {
      data, tab, seasonId, expandedIdx, seasons, curSeason, seasonChapters,
      totalChapters, doneChapters, donePct, llmConfigs,
      sTitle, sArc, sCountMin, sCountMax, progress,
      busyArc, busyPlan, busySave, busyGen, busyExport, busyCfg, cfgOpen, cfg,
      load, selectSeason, addSeason, delSeason, saveSeason, genArc, planChapters,
      savePos,
      openVersions,
      restoreVersion,
      addIdea,
      moveIdea,
      delIdea,
      runGen, stopGen, regenChapter, saveChapter, toggleExpand, exportTxt, openCfg, saveCfg,
    };
  },
};
