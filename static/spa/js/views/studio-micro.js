// studio 微创作工作台（新 UI）：左侧作品管理（搜索 / 新建 / 设置 / 删除）+
// 右侧当前作品的会话 / 作品画廊 / 作品设置；彻底替换旧 micro 列表页与作品页。
(function () {
  window.Views = window.Views || {};
  const { ref, reactive, computed, watch, onMounted, onBeforeUnmount } = Vue;

  function normalizeMsg(m) {
    if (!m || m.role !== 'assistant') return m;
    let blocks = [];
    if (Array.isArray(m.parts) && m.parts.length) blocks = m.parts;
    else {
      if (m.content) blocks.push({ type: 'text', text: m.content });
      if (m.media_url) blocks.push({ type: 'media', url: m.media_url, prompt: m.prompt || '' });
    }
    return Object.assign({}, m, { blocks });
  }
  function isVideoUrl(u) { return /\.(mp4|mov|webm|gif)(\?|$)/i.test(u || ''); }

  window.Views.studioMicro = {
    components: {
      get MicroChat() { return window.Views.microChat; },
      get WorkLoras() { return window.Views.workLoras; },
    },
    props: ['id', 'sid'],
    template: `
      <div class="st-app st-micro-app">
        <aside class="st-mrail">
          <div class="st-mbrand">
            <span class="st-mlogo">M</span>
            <div class="st-mbrand-txt">
              <b>{{ T('微创作', 'Micro') }}</b>
              <small>MICRO LAB / LOCAL</small>
            </div>
            <button type="button" class="st-backbtn" :title="T('返回工作台', 'Back to workspace')" @click="goHome">
              <svg class="ic" viewBox="0 0 16 16"><path d="M10 3.5 5.5 8 10 12.5"/></svg>
            </button>
          </div>
          <button type="button" class="st-btn st-pri st-mnew" @click="openNewWork">
            <svg class="ic" viewBox="0 0 16 16"><path d="M8 3v10M3 8h10"/></svg>{{ T('新建作品', 'New work') }}
          </button>
          <div class="st-msearch">
            <svg class="ic" viewBox="0 0 16 16"><circle cx="7" cy="7" r="4.4"/><path d="M10.4 10.4L14 14"/></svg>
            <input v-model="q" type="text" :placeholder="T('搜索作品', 'Search works')" />
          </div>
          <div class="st-mrail-head">
            <span>{{ T('我的作品', 'Works') }}</span><span class="st-mcount">{{ works.length }}</span>
          </div>
          <div class="st-mlist">
            <div v-for="w in filteredWorks" :key="w.id" class="st-mitem" :class="{ 'st-on': w.id === activeId }" role="button" tabindex="0" @click="openWork(w.id)" @keydown.enter.self.prevent="openWork(w.id)" @keydown.space.self.prevent="openWork(w.id)">
              <div class="st-mitem-top">
                <span class="st-mkindtag" :class="kindClass(w)">{{ workKindLabel(w) }}</span>
                <span class="st-mitem-title" :title="w.title">{{ w.title || T('未命名作品', 'Untitled') }}</span>
              </div>
              <div class="st-mitem-meta">{{ w.session_count || 0 }} {{ T('会话', 'sessions') }} · {{ dateOf(w.updated_at) }}</div>
              <div class="st-mitem-actions" @click.stop>
                <button type="button" @click="openWorkSettings(w.id)">{{ T('设置', 'Settings') }}</button>
                <button type="button" class="danger" @click="askDeleteWork(w)">{{ T('删除', 'Delete') }}</button>
              </div>
            </div>
            <div v-if="!filteredWorks.length" class="st-mempty-small">
              {{ T('还没有作品，点上方「新建作品」开始', 'No works yet — create one above') }}
            </div>
          </div>
          <div class="st-mrail-foot">
            <span>{{ T('共', 'Total') }} {{ works.length }} {{ T('个作品', 'works') }}</span>
            <button type="button" class="st-mfoot-btn" @click="openGlobalSettings">
              <svg class="ic" viewBox="0 0 16 16"><circle cx="8" cy="8" r="2.6"/><path d="M8 1.8v2M8 12.2v2M1.8 8h2M12.2 8h2M3.6 3.6l1.4 1.4M11 11l1.4 1.4M12.4 3.6L11 5M5 11l-1.4 1.4"/></svg>{{ T('全局设置', 'Global settings') }}
            </button>
          </div>
        </aside>

        <main class="st-mmain">
          <template v-if="hasWork">
            <header class="st-mtop">
              <div class="st-mtop-sys">
                <top-tabs />
                <span class="st-mtop-sysmeta">MICRO WORKSPACE // FREE CREATE</span>
              </div>
              <div class="st-mtop-cmd">
                <div class="st-mtop-main">
                  <span class="st-mkindtag" :class="kindClass(work)">{{ workKindLabel(work) }}</span>
                  <h1 class="st-mtitle">{{ work.title || T('未命名作品', 'Untitled') }}</h1>
                  <span class="st-mtop-meta">{{ sessions.length }} {{ T('会话', 'sessions') }}</span>
                </div>
                <div class="st-vtabs">
                  <button type="button" class="st-vtab" :class="{ 'st-on': tab === 'chat' }" @click="setTab('chat')">{{ T('对话', 'Chat') }}</button>
                  <button type="button" class="st-vtab" :class="{ 'st-on': tab === 'works' }" @click="setTab('works')">{{ T('作品', 'Works') }}</button>
                  <button type="button" class="st-vtab" :class="{ 'st-on': tab === 'set' }" @click="setTab('set')">{{ T('作品设置', 'Work settings') }}</button>
                </div>
                <span class="st-mtop-gap"></span>
                <button type="button" class="st-btn" @click="openGlobalSettings">
                  <svg class="ic" viewBox="0 0 16 16"><circle cx="8" cy="8" r="2.6"/><path d="M8 1.8v2M8 12.2v2M1.8 8h2M12.2 8h2M3.6 3.6l1.4 1.4M11 11l1.4 1.4M12.4 3.6L11 5M5 11l-1.4 1.4"/></svg>{{ T('全局设置', 'Global settings') }}
                </button>
                <button type="button" class="st-btn st-pri" @click="openNewSession">
                  <svg class="ic" viewBox="0 0 16 16"><path d="M8 3v10M3 8h10"/></svg>{{ T('新建会话', 'New session') }}
                </button>
              </div>
            </header>

            <div class="st-mbody">
              <!-- 对话 -->
              <div v-if="tab === 'chat'" class="st-mchatwrap">
                <aside class="st-msess">
                  <div class="st-msess-head"><b>{{ T('会话', 'Sessions') }}</b><span>{{ sessions.length }}</span></div>
                  <div class="st-msess-list">
                    <div v-for="s in sessions" :key="s.id" class="st-msrow" :class="{ 'st-on': s.id === activeSid }" role="button" tabindex="0" @click="pickSession(s.id)" @keydown.enter.self.prevent="pickSession(s.id)" @keydown.space.self.prevent="pickSession(s.id)">
                      <div class="st-msrow-t">{{ s.title || T('未命名会话', 'Untitled session') }}</div>
                      <div class="st-msrow-m">{{ dateOf(s.created_at) }} · {{ s.msg_count || 0 }} {{ T('条消息', 'msgs') }}</div>
                      <div class="st-msrow-a" @click.stop>
                        <button type="button" @click="askRenameSession(s)">{{ T('重命名', 'Rename') }}</button>
                        <button type="button" class="danger" @click="askDeleteSession(s)">{{ T('删除', 'Delete') }}</button>
                      </div>
                    </div>
                    <div v-if="!sessions.length" class="st-mempty-small">
                      {{ T('还没有会话，点右上角「新建会话」', 'No sessions yet — create one above') }}
                    </div>
                  </div>
                </aside>
                <div class="st-mchatmain">
                  <micro-chat :id="activeId" :sid="activeSid" :novel="isNovel" :vision="isVision"
                              :has-session="hasSession" :msgs="msgs" @sent="onSent" @preview="openLb" />
                </div>
              </div>

              <!-- 作品 -->
              <div v-else-if="tab === 'works'" class="st-mworks">
                <template v-if="isNovel">
                  <div class="st-mworks-card">
                    <div>
                      <b>{{ T('纯文字作品', 'Text-only work') }}</b>
                      <p>{{ T('把全部会话文本按会话顺序合并导出为 TXT。', 'Export all sessions merged in order as a TXT file.') }}</p>
                    </div>
                    <button type="button" class="st-btn st-pri" :disabled="txtBusy" @click="exportTxt">{{ T('导出全部文本 TXT', 'Export all text TXT') }}</button>
                  </div>
                </template>
                <template v-else>
                  <div class="st-mgbar">
                    <div class="st-vtabs">
                      <button type="button" class="st-vtab" :class="{ 'st-on': galleryKind === 'image' }" @click="galleryKind = 'image'">
                        {{ T('图片', 'Images') }} {{ imageWorks.length }}
                      </button>
                      <button type="button" class="st-vtab" :class="{ 'st-on': galleryKind === 'video' }" @click="galleryKind = 'video'">
                        {{ T('视频', 'Videos') }} {{ videoWorks.length }}
                      </button>
                    </div>
                    <span style="flex:1"></span>
                    <button type="button" class="st-btn" :disabled="!galleryItems.length" @click="toggleGalleryAll">
                      {{ galleryAllSelected ? T('取消全选', 'Unselect all') : T('全选', 'Select all') }}
                    </button>
                    <button type="button" class="st-btn" :disabled="!gallerySel.length" @click="exportWorks(gallerySel, 'zip')">{{ T('导出所选 ZIP', 'Export selected ZIP') }}</button>
                    <button v-if="galleryKind === 'image'" type="button" class="st-btn" :disabled="!gallerySel.length" @click="exportWorks(gallerySel, 'pdf')">{{ T('导出所选 PDF', 'Export selected PDF') }}</button>
                    <button type="button" class="st-btn st-pri" :disabled="!galleryItems.length" @click="exportWorks(allItemIds, 'zip')">{{ T('导出全部 ZIP', 'Export all ZIP') }}</button>
                    <button type="button" class="st-btn st-danger" :disabled="!gallerySel.length" @click="askDeleteWorks">{{ T('删除所选', 'Delete selected') }}</button>
                  </div>
                  <div v-if="galleryItems.length" class="st-mggrid">
                    <div v-for="w in galleryItems" :key="w.id" class="st-mgitem" :class="{ 'st-sel': isGallerySel(w.id) }" @click="toggleGalleryOne(w.id)">
                      <div class="st-mgmedia">
                        <video v-if="galleryKind === 'video'" :src="w.media_url" controls preload="metadata"></video>
                        <img v-else :src="w.media_url" :alt="w.prompt || w.content || ''" loading="lazy" decoding="async" @click.stop="openLb([w.media_url], 0)" />
                        <span class="st-mgcheck">{{ isGallerySel(w.id) ? '✓' : '' }}</span>
                      </div>
                      <div class="st-mgcap">{{ w.prompt || w.content || T('（无提示词）', '(no prompt)') }}</div>
                      <div class="st-mgmeta">{{ galleryMeta(w) }}</div>
                      <div class="st-mgactions" @click.stop>
                        <button type="button" @click="exportWorks([w.id], 'zip')">ZIP</button>
                        <button v-if="galleryKind === 'image'" type="button" @click="exportWorks([w.id], 'pdf')">PDF</button>
                      </div>
                    </div>
                  </div>
                  <div v-else class="st-mempty">
                    {{ galleryKind === 'image' ? T('还没有图片作品', 'No images yet') : T('还没有视频作品', 'No videos yet') }}
                  </div>
                </template>
              </div>

              <!-- 作品设置 -->
              <div v-else class="st-msettings">
                <div class="st-mgbar">
                  <div class="st-vtabs">
                    <button type="button" class="st-vtab" :class="{ 'st-on': cfgTab === 'general' }" @click="cfgTab = 'general'">{{ T('通用', 'General') }}</button>
                    <button v-if="canImageTab" type="button" class="st-vtab" :disabled="!canImageTab" :class="{ 'st-on': cfgTab === 'image' }" @click="cfgTab = 'image'">{{ T('图像', 'Image') }}</button>
                    <button v-if="canVideoTab" type="button" class="st-vtab" :disabled="!canVideoTab" :class="{ 'st-on': cfgTab === 'video' }" @click="cfgTab = 'video'">{{ T('视频', 'Video') }}</button>
                  </div>
                </div>
                <div class="st-msetcard" v-if="cfgTab === 'general'">
                  <label>{{ T('作品标题', 'Work title') }}</label>
                  <input v-model="cfg.title" maxlength="200" :placeholder="T('给这个作品起个名字', 'Name this work')" />
                  <label>{{ T('LLM 配置', 'LLM config') }}</label>
                  <select v-model="cfg.llm">
                    <option v-for="c in llms" :key="c.id" :value="c.id">{{ c.name }}（{{ c.model }}）</option>
                  </select>
                  <label>{{ T('创作类型', 'Work kind') }}</label>
                  <select v-model="cfg.wkind">
                    <option value="visual">{{ T('视觉创作（图像 / 视频）', 'Visual (image / video)') }}</option>
                    <option value="novel">{{ T('小说（纯文字）', 'Novel (text only)') }}</option>
                  </select>
                  <p v-if="cfgNovel" class="st-mhint">{{ T('小说为纯文字创作：不建 DrawThings 客户端、不注册生成工具，全部会话文本可按顺序导出 TXT。', 'Novel work is text-only: no DrawThings client, no generation tools, export all sessions as TXT.') }}</p>
                  <template v-if="showVisualCfg">
                    <label>{{ T('DrawThings 配置', 'DrawThings config') }}</label>
                    <select v-model="cfg.dt">
                      <option value="">{{ T('不启用', 'Disabled') }}</option>
                      <option v-for="c in dts" :key="c.id" :value="c.id">{{ c.name }}</option>
                    </select>
                    <label>{{ T('评分依据', 'Score mode') }}</label>
                    <select v-model="cfg.score_mode">
                      <option value="image">{{ T('按生成图片评分', 'By generated image') }}</option>
                      <option value="prompt">{{ T('按提示词评分', 'By prompt') }}</option>
                    </select>
                    <label>{{ T('最大分辨率', 'Max side') }}</label>
                    <select v-model.number="cfg.side">
                      <option :value="0">{{ T('跟随配置默认', 'Follow config default') }}</option>
                      <option v-for="n in sides" :key="n" :value="n">{{ n }}</option>
                    </select>
                    <label class="st-mcheck"><input type="checkbox" v-model="cfg.auto_score" /> {{ T('生成后自动评分', 'Auto score after generation') }}</label>
                  </template>
                </div>
                <div class="st-msetcard" v-if="showImagePane">
                  <label>{{ T('图像模型', 'Image model') }}</label>
                  <input v-model="cfg.mi" list="st-m-img-models" :placeholder="T('跟随配置默认', 'Follow config default')" />
                  <datalist id="st-m-img-models"><option v-for="m in imgChoices" :key="m.file" :value="m.file">{{ m.label }}</option></datalist>
                  <label class="st-mcheck"><input type="checkbox" v-model="cfg.ref_i" /> {{ T('使用参考图', 'Use reference image') }}</label>
                  <work-loras v-model="cfg.loras_i" :config-id="cfg.dt" :label="T('图像 LoRA', 'Image LoRAs')" />
                  <label>{{ T('最大步数', 'Max steps') }}</label>
                  <input type="number" min="0" max="200" v-model.number="cfg.steps_i" />
                  <p class="st-mhint">{{ T('0 = 跟随配置默认', '0 = follow config default') }}</p>
                </div>
                <div class="st-msetcard" v-if="showVideoPane">
                  <label>{{ T('视频模型', 'Video model') }}</label>
                  <input v-model="cfg.mv" list="st-m-vid-models" :placeholder="T('跟随配置默认', 'Follow config default')" />
                  <datalist id="st-m-vid-models"><option v-for="m in vidChoices" :key="m.file" :value="m.file">{{ m.label }}</option></datalist>
                  <label class="st-mcheck"><input type="checkbox" v-model="cfg.ref_v" /> {{ T('使用参考视频', 'Use reference video') }}</label>
                  <work-loras v-model="cfg.loras_v" :config-id="cfg.dt" :label="T('视频 LoRA', 'Video LoRAs')" />
                  <label>{{ T('最大步数', 'Max steps') }}</label>
                  <input type="number" min="0" max="200" v-model.number="cfg.steps_v" />
                  <label>{{ T('最大秒数', 'Max seconds') }}</label>
                  <input type="number" min="0" max="10" v-model.number="cfg.seconds" />
                </div>
                <div class="st-msetfoot">
                  <button type="button" class="st-btn st-pri" :disabled="cfgBusy" @click="saveCfg">{{ T('保存设置', 'Save settings') }}</button>
                </div>
              </div>
            </div>
          </template>

          <div v-else class="st-mwelcome">
            <div class="st-mwelcome-card">
              <div class="st-meyebrow">{{ T('微创作', 'Micro studio') }}</div>
              <h1>{{ T('选一个作品，或新建一个', 'Pick a work, or create one') }}</h1>
              <p>{{ T('自由对话与即时生成，全部内容只存在本机。', 'Chat and create instantly — everything stays on this device.') }}</p>
              <button type="button" class="st-btn st-pri" @click="openNewWork">{{ T('新建作品', 'New work') }}</button>
            </div>
          </div>
        </main>

        <!-- 通用弹层 -->
        <div v-if="modal" class="st-mdmask" @click="modal = null"></div>
        <div v-if="modal" class="st-mdlg">
          <h3>{{ modal.title }}</h3>
          <template v-if="modal.kind === 'new-work'">
            <label>{{ T('作品名称', 'Work title') }}</label>
            <input v-model="newForm.title" maxlength="200" :placeholder="T('给这个作品起个名字', 'Name this work')" @keyup.enter="confirmModal" />
            <label>{{ T('创作类型', 'Work kind') }}</label>
            <select v-model="newForm.wkind">
              <option value="visual">{{ T('视觉创作（图像 / 视频）', 'Visual (image / video)') }}</option>
              <option value="novel">{{ T('小说（纯文字）', 'Novel (text only)') }}</option>
            </select>
            <label>{{ T('LLM 配置', 'LLM config') }}</label>
            <select v-model="newForm.llm">
              <option value="" disabled>{{ T('请选择 LLM 配置', 'Choose an LLM config') }}</option>
              <option v-for="c in llms" :key="c.id" :value="c.id">{{ c.name }}（{{ c.model }}）</option>
            </select>
            <template v-if="newIsVisual">
              <label>{{ T('DrawThings 配置（可选）', 'DrawThings config (optional)') }}</label>
              <select v-model="newForm.dt">
                <option value="">{{ T('不启用（纯对话）', 'Disabled (chat only)') }}</option>
                <option v-for="c in dts" :key="c.id" :value="c.id">{{ c.name }}</option>
              </select>
            </template>
            <p class="st-mhint">{{ T('更多模型与生成选项可在创建后的「设置」里调整。', 'More model and generation options are available under Settings after creation.') }}</p>
          </template>
          <template v-else-if="modal.kind === 'new-session' || modal.kind === 'rename-session'">
            <label>{{ T('会话名称', 'Session title') }}</label>
            <input v-model="modal.value" maxlength="200" :placeholder="T('给这个会话起个名字', 'Name this session')" @keyup.enter="confirmModal" />
          </template>
          <template v-else>
            <p class="st-mdtext">{{ modal.text }}</p>
          </template>
          <div class="st-mdfoot">
            <button type="button" class="st-btn" @click="modal = null">{{ T('取消', 'Cancel') }}</button>
            <button type="button" class="st-btn st-pri" :class="{ 'st-danger': modal.danger }" :disabled="modalBusy" @click="confirmModal">{{ modal.confirmText || T('确定', 'OK') }}</button>
          </div>
        </div>

        <el-image-viewer v-if="lb.show" :url-list="lb.list" :initial-index="lb.idx" :hide-on-click-modal="true" @close="lb.show = false" />
      </div>
    `,
    setup(props) {
      const StUI = window.StUI;
      const T = StUI.t;
      const works = ref([]);
      const llms = ref([]);
      const dts = ref([]);
      const q = ref('');
      const activeId = ref(props.id || '');
      const activeSid = ref(props.sid || '');
      const work = ref(null);
      const sessions = ref([]);
      const msgs = ref([]);
      const tab = ref('chat');
      let worksSeq = 0;
      let workSeq = 0;
      let sessionSeq = 0;
      let gallerySeq = 0;

      const hasWork = computed(() => !!work.value);
      const isNovel = computed(() => !!work.value && work.value.work_kind === 'novel');
      const isVision = computed(() => !!(work.value && work.value.vision));
      const hasSession = computed(() => !!activeSid.value);
      const filteredWorks = computed(() => {
        const k = q.value.trim().toLowerCase();
        if (!k) return works.value;
        return works.value.filter((w) => String(w.title || '').toLowerCase().includes(k));
      });

      function dateOf(s) { return String(s || '').slice(0, 10); }
      function kindClass(w) { return w && w.work_kind === 'novel' ? 'novel' : (w && w.drawthings_config_id ? 'comic' : 'drama'); }
      function workKindLabel(w) {
        if (w && w.work_kind === 'novel') return T('小说', 'Novel');
        if (w && w.drawthings_config_id) return T('生成', 'Generate');
        return T('纯对话', 'Chat');
      }
      function goHome() { window.router.push('/'); }
      function openGlobalSettings() { window.dispatchEvent(new CustomEvent('st-open-settings')); }

      async function loadWorks() {
        const seq = ++worksSeq;
        try {
          const r = await API.get('/api/micro?page=1&size=100');
          if (seq !== worksSeq) return;
          works.value = (r && r.works) || [];
          if (r && r.llm_configs) llms.value = r.llm_configs;
          if (r && r.drawthing_configs) dts.value = r.drawthing_configs;
        } catch (e) { if (seq === worksSeq) StUI.toast((e && e.message) || String(e)); }
      }
      async function loadSession() {
        const workId = activeId.value;
        const sid = activeSid.value;
        const seq = ++sessionSeq;
        if (!workId || !sid) { msgs.value = []; return; }
        try {
          const d = await API.get(`/api/micro/${workId}/${sid}`);
          if (seq !== sessionSeq || activeId.value !== workId || activeSid.value !== sid) return;
          if (d.sessions) sessions.value = d.sessions;
          if (d.work) work.value = d.work;
          msgs.value = ((d && d.messages) || []).map(normalizeMsg);
        } catch (e) {
          if (seq === sessionSeq && activeId.value === workId && activeSid.value === sid) {
            StUI.toast((e && e.message) || String(e));
          }
        }
      }
      async function loadWork() {
        const id = activeId.value;
        const seq = ++workSeq;
        if (!id) { work.value = null; sessions.value = []; msgs.value = []; return; }
        try {
          const d = await API.get(`/api/micro/${id}`);
          if (seq !== workSeq || activeId.value !== id) return;
          work.value = d.work;
          sessions.value = d.sessions || [];
          if (d.llm_configs) llms.value = d.llm_configs;
          if (d.drawthing_configs) dts.value = d.drawthing_configs;
          if (!sessions.value.some((s) => s.id === activeSid.value)) {
            activeSid.value = sessions.value.length ? sessions.value[0].id : '';
          }
          if (activeSid.value) await loadSession(); else msgs.value = [];
          if (seq !== workSeq || activeId.value !== id) return;
          syncCfg();
        } catch (e) {
          if (seq === workSeq && activeId.value === id) StUI.toast((e && e.message) || String(e));
        }
      }
      async function openWork(id) {
        activeId.value = id;
        activeSid.value = '';
        tab.value = 'chat';
        await loadWork();
      }
      async function openWorkSettings(id) {
        await openWork(id);
        tab.value = 'set';
        syncCfg();
      }
      async function pickSession(sid) {
        if (!sid || sid === activeSid.value) return;
        activeSid.value = sid;
        tab.value = 'chat';
        await loadSession();
      }
      async function onSent() { await Promise.all([loadWork(), loadWorks()]); }

      function setTab(t) {
        tab.value = t;
        if (t === 'works') loadGallery();
        if (t === 'set') syncCfg();
      }

      // ---- 弹层 ----
      const modal = ref(null);
      const modalBusy = ref(false);
      const newForm = reactive({ title: '', wkind: 'visual', llm: '', dt: '' });
      const newIsVisual = computed(() => newForm.wkind !== 'novel');

      async function openNewWork() {
        Object.assign(newForm, { title: '', wkind: 'visual', llm: '', dt: '' });
        modal.value = { kind: 'new-work', title: T('新建作品', 'New work'), confirmText: T('创建', 'Create') };
        try {
          const s = await API.get('/api/settings');
          if (s && s.default_llm_config_id && llms.value.some((c) => c.id === s.default_llm_config_id)) newForm.llm = s.default_llm_config_id;
          if (s && s.default_dt_config_id && dts.value.some((c) => c.id === s.default_dt_config_id)) newForm.dt = s.default_dt_config_id;
        } catch (e) { /* 无默认配置则手选 */ }
      }
      function openNewSession() {
        modal.value = { kind: 'new-session', title: T('新建会话', 'New session'), value: '', confirmText: T('创建', 'Create') };
      }
      function askRenameSession(s) {
        modal.value = { kind: 'rename-session', title: T('重命名会话', 'Rename session'), value: s.title || '', sid: s.id, confirmText: T('保存', 'Save') };
      }
      function askDeleteSession(s) {
        modal.value = { kind: 'delete-session', title: T('删除会话', 'Delete session'), text: T(`删除会话「${s.title || ''}」？`, `Delete session "${s.title || ''}"?`), sid: s.id, confirmText: T('删除', 'Delete'), danger: true };
      }
      function askDeleteWork(w) {
        modal.value = { kind: 'delete-work', title: T('删除作品', 'Delete work'), text: T(`删除作品「${w.title || ''}」及全部会话/生成内容？`, `Delete work "${w.title || ''}" and all sessions?`), wid: w.id, confirmText: T('删除', 'Delete'), danger: true };
      }
      function askDeleteWorks() {
        modal.value = { kind: 'delete-works', title: T('删除所选作品', 'Delete selected'), text: T(`删除所选 ${gallerySel.value.length} 个生成结果？`, `Delete ${gallerySel.value.length} selected results?`), confirmText: T('删除', 'Delete'), danger: true };
      }
      async function confirmModal() {
        const m = modal.value;
        if (!m || modalBusy.value) return;
        modalBusy.value = true;
        try {
          if (m.kind === 'new-work') {
            if (!newForm.title.trim()) { StUI.toast(T('请填写作品名称', 'Title is required')); return; }
            if (!newForm.llm) { StUI.toast(T('请选择 LLM 配置', 'LLM config is required')); return; }
            const r = await API.post('/api/micro', {
              title: newForm.title.trim(),
              llm_config_id: newForm.llm,
              work_kind: newForm.wkind,
              drawthings_config_id: newForm.wkind === 'novel' ? '' : newForm.dt,
            });
            modal.value = null;
            await Promise.all([loadWorks(), r && r.id ? openWork(r.id) : Promise.resolve()]);
            StUI.toast(T('作品已创建', 'Work created'), 'ok');
          } else if (m.kind === 'new-session') {
            const r = await API.post(`/api/micro/${activeId.value}/sessions`, { title: m.value || '' });
            modal.value = null;
            activeSid.value = (r && r.id) || '';
            await Promise.all([loadWork(), loadWorks()]);
          } else if (m.kind === 'rename-session') {
            await API.post(`/api/micro/${activeId.value}/${m.sid}/rename`, { title: m.value || '' });
            modal.value = null;
            await loadWork();
          } else if (m.kind === 'delete-session') {
            await API.post(`/api/micro/${activeId.value}/${m.sid}/delete`);
            modal.value = null;
            if (activeSid.value === m.sid) activeSid.value = '';
            await Promise.all([loadWork(), loadWorks()]);
          } else if (m.kind === 'delete-work') {
            await API.post(`/api/micro/${m.wid}/delete`);
            modal.value = null;
            if (activeId.value === m.wid) { activeId.value = ''; work.value = null; sessions.value = []; msgs.value = []; }
            await loadWorks();
            if (!activeId.value && works.value.length) await openWork(works.value[0].id);
          } else if (m.kind === 'delete-works') {
            await API.post(`/api/micro/${activeId.value}/works/delete`, { ids: gallerySel.value });
            modal.value = null;
            gallerySel.value = [];
            await Promise.all([loadGallery(), loadWork()]);
          }
        } catch (e) {
          StUI.toast((e && e.message) || String(e));
        } finally {
          modalBusy.value = false;
        }
      }

      // ---- 作品画廊 ----
      const galleryKind = ref('image');
      const galleryWorks = ref([]);
      const gallerySel = ref([]);
      const galleryBusy = ref(false);
      const imageWorks = computed(() => galleryWorks.value.filter((w) => !isVideoUrl(w.media_url)));
      const videoWorks = computed(() => galleryWorks.value.filter((w) => isVideoUrl(w.media_url)));
      const galleryItems = computed(() => galleryKind.value === 'image' ? imageWorks.value : videoWorks.value);
      const allItemIds = computed(() => galleryItems.value.map((w) => w.id));
      const galleryAllSelected = computed(() => allItemIds.value.length > 0 && allItemIds.value.every((id) => gallerySel.value.includes(id)));
      watch(galleryKind, () => { gallerySel.value = []; });
      async function loadGallery() {
        const id = activeId.value;
        const seq = ++gallerySeq;
        if (!id) return;
        try {
          const r = await API.get(`/api/micro/${id}/works`);
          if (seq !== gallerySeq || activeId.value !== id) return;
          galleryWorks.value = (r && r.works) || [];
          gallerySel.value = [];
        } catch (e) {
          if (seq === gallerySeq && activeId.value === id) StUI.toast((e && e.message) || String(e));
        }
      }
      function isGallerySel(id) { return gallerySel.value.includes(id); }
      function toggleGalleryOne(id) {
        const k = gallerySel.value.indexOf(id);
        if (k >= 0) gallerySel.value.splice(k, 1);
        else gallerySel.value.push(id);
      }
      function toggleGalleryAll() {
        if (galleryAllSelected.value) gallerySel.value = [];
        else gallerySel.value = allItemIds.value.slice();
      }
      function galleryMeta(w) {
        const seg = [];
        if (w.width && w.height) seg.push(`${w.width}×${w.height}`);
        if (w.seconds) seg.push(`${w.seconds}s`);
        if (w.model) seg.push(w.model);
        if (w.session_title) seg.push(w.session_title);
        if (w.created_at) seg.push(dateOf(w.created_at));
        return seg.join(' · ');
      }
      async function exportWorks(ids, format) {
        if (!ids || !ids.length || galleryBusy.value) return;
        galleryBusy.value = true;
        try {
          await API.download(`/api/micro/${activeId.value}/works/export?ids=${ids.join(',')}&format=${format}`);
        } catch (e) { StUI.toast((e && e.message) || String(e)); } finally { galleryBusy.value = false; }
      }
      const txtBusy = ref(false);
      async function exportTxt() {
        if (txtBusy.value) return;
        txtBusy.value = true;
        try { await API.download(`/api/micro/${activeId.value}/text/export`); } catch (e) { StUI.toast((e && e.message) || String(e)); } finally { txtBusy.value = false; }
      }

      // ---- 作品设置 ----
      const cfg = reactive({ loras_i: null, loras_v: null, title: '', llm: '', wkind: 'visual', dt: '', mi: '', mv: '', ref_i: false, ref_v: false, steps_i: 0, steps_v: 0, side: 0, seconds: 0, score_mode: 'image', auto_score: false });
      const cfgTab = ref('general');
      const cfgBusy = ref(false);
      const cfgNovel = computed(() => cfg.wkind === 'novel');
      const showVisualCfg = computed(() => !cfgNovel.value);
      const canImageTab = computed(() => !cfgNovel.value && !!cfg.dt);
      const canVideoTab = computed(() => !cfgNovel.value && !!cfg.dt);
      const showImagePane = computed(() => !cfgNovel.value && cfgTab.value === 'image');
      const showVideoPane = computed(() => !cfgNovel.value && cfgTab.value === 'video');
      const sides = [512, 768, 1024, 1536, 2048, 3072, 4096];
      const dtModels = ref([]);
      const imgChoices = computed(() => dtModels.value.filter((m) => m.file && !m.video).map((m) => ({ file: m.file, label: m.file + (m.name ? ' · ' + m.name : '') })));
      const vidChoices = computed(() => dtModels.value.filter((m) => m.file && m.video).map((m) => ({ file: m.file, label: m.file + (m.name ? ' · ' + m.name : '') })));
      async function fetchModels() {
        const c = dts.value.find((x) => x.id === cfg.dt);
        if (!c || !c.base_url) { dtModels.value = []; return; }
        const configId = cfg.dt;
        try {
          const r = await API.get('/api/dt-models?base_url=' + encodeURIComponent(c.base_url));
          if (cfg.dt !== configId) return;
          dtModels.value = (r && r.models) || [];
        } catch (e) { if (cfg.dt === configId) dtModels.value = []; }
      }
      function syncDtFields() {
        const w = work.value;
        if (!w) return;
        const c = dts.value.find((x) => x.id === cfg.dt);
        cfg.mi = w.dt_model_image || (c ? (c.model_image || '') : '');
        cfg.mv = w.dt_model_video || (c ? (c.model_video || '') : '');
        cfg.ref_i = (w.dt_ref_image === '1') || (w.dt_ref_image === '' && !!c && !!c.ref_image);
        cfg.ref_v = (w.dt_ref_video === '1') || (w.dt_ref_video === '' && !!c && !!c.ref_video);
        cfg.steps_i = w.dt_max_steps_image || 0;
        cfg.steps_v = w.dt_max_steps_video || 0;
        cfg.side = w.dt_max_side || 0;
        cfg.seconds = w.dt_max_seconds || 0;
        fetchModels();
      }
      function syncCfg() {
        const w = work.value;
        if (!w) return;
        cfg.loras_i = w.dt_loras_image == null ? null : w.dt_loras_image.map((x) => ({ ...x }));
        cfg.loras_v = w.dt_loras_video == null ? null : w.dt_loras_video.map((x) => ({ ...x }));
        cfg.title = w.title || '';
        cfg.llm = w.llm_config_id || '';
        cfg.wkind = w.work_kind || 'visual';
        cfg.dt = w.drawthings_config_id || '';
        cfg.score_mode = w.score_mode || 'image';
        cfg.auto_score = !!w.auto_score;
        syncDtFields();
      }
      watch(() => cfg.dt, () => {
        if (!cfg.dt && cfgTab.value !== 'general') cfgTab.value = 'general';
        syncDtFields();
      });
      watch(cfgNovel, (v) => { if (v) cfgTab.value = 'general'; });

      async function saveCfg() {
        if (!work.value || cfgBusy.value) return;
        cfgBusy.value = true;
        try {
          await API.post(`/api/micro/${activeId.value}/settings`, {
            title: cfg.title, llm_config_id: cfg.llm, work_kind: cfg.wkind,
            drawthings_config_id: cfg.dt,
            dt_model_image: cfg.mi, dt_model_video: cfg.mv,
            dt_loras_image: cfg.loras_i, dt_loras_video: cfg.loras_v,
            dt_ref_image: cfg.ref_i ? 1 : 0, dt_ref_video: cfg.ref_v ? 1 : 0,
            dt_max_steps_image: cfg.steps_i, dt_max_steps_video: cfg.steps_v,
            dt_max_side: cfg.side, dt_max_seconds: cfg.seconds,
            score_mode: cfg.score_mode, auto_score: cfg.auto_score ? 1 : 0,
          });
          StUI.toast(T('设置已保存', 'Settings saved'), 'ok');
          await Promise.all([loadWork(), loadWorks()]);
        } catch (e) { StUI.toast((e && e.message) || String(e)); } finally { cfgBusy.value = false; }
      }

      // 灯箱
      const lb = reactive({ show: false, list: [], idx: 0 });
      function openLb(list, idx) {
        const arr = Array.isArray(list) ? list.filter(Boolean) : (list ? [list] : []);
        if (!arr.length) return;
        const n = parseInt(idx, 10);
        lb.list = arr;
        lb.idx = Math.min(Math.max(Number.isFinite(n) ? n : 0, 0), arr.length - 1);
        lb.show = true;
      }

      async function boot() {
        if (activeId.value) {
          await Promise.all([loadWorks(), loadWork()]);
        } else {
          await loadWorks();
          if (works.value.length) await openWork(works.value[0].id);
        }
        // 深链：#works / #set / #new
        const h = (typeof location !== 'undefined' && location.hash) || '';
        if (h === '#works') setTab('works');
        else if (h === '#set') setTab('set');
        else if (h === '#new') await openNewWork();
        else if (h === '#global') openGlobalSettings();
      }
      onMounted(boot);
      onBeforeUnmount(() => { /* noop */ });

      return {
        T, works, llms, dts, q, activeId, activeSid, work, sessions, msgs, tab, hasWork, isNovel, isVision, hasSession, openGlobalSettings,
        filteredWorks, dateOf, kindClass, workKindLabel, goHome, openWork, openWorkSettings, pickSession, onSent, setTab,
        modal, modalBusy, newForm, newIsVisual, openNewWork, openNewSession, askRenameSession, askDeleteSession,
        askDeleteWork, askDeleteWorks, confirmModal,
        galleryKind, imageWorks, videoWorks, galleryItems, allItemIds, galleryAllSelected, gallerySel, galleryBusy,
        isGallerySel, toggleGalleryOne, toggleGalleryAll, galleryMeta, exportWorks, askDeleteWorks, exportTxt, txtBusy,
        cfg, cfgTab, cfgBusy, cfgNovel, showVisualCfg, canImageTab, canVideoTab, showImagePane, showVideoPane, sides, imgChoices, vidChoices,
        saveCfg, lb, openLb, loadGallery, galleryWorks,
      };
    },
  };
})();
