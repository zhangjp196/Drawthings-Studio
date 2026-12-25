// studio v10 · 成稿预览：按导出顺序把各季 / 各章串成一篇完整稿子（导出后的预览）。
// 小说 = 标题 + 季 + 章正文；漫画 / 短剧 = 项目信息 + 各季大纲 + 各章图/视频 + 摘要 + 剧本 + 提示词。
// 顶部提供对应导出动作（TXT / ZIP / PDF / 合成视频）。纯展示 + 事件，不持有壳状态。
(function () {
  window.Views = window.Views || {};
  const { ref, computed } = Vue;

  function parseChars(raw) {
    if (!raw) return [];
    if (Array.isArray(raw)) return raw;
    if (typeof raw === 'string') {
      try {
        const arr = JSON.parse(raw);
        return Array.isArray(arr) ? arr : [];
      } catch (e) { return []; }
    }
    return [];
  }
  function charLine(c) {
    return [c.name || c.title || '', c.role || '', c.desc || c.description || c.note || ''].filter(Boolean).join(' · ');
  }

  window.Views.studioPreview = {
    props: {
      line: { type: String, default: 'novel' },
      project: { type: Object, default: null },
      seasons: { type: Array, default: () => [] },
      chapters: { type: Array, default: () => [] },
    },
    emits: ['edit'],
    template: `
      <div class="st-preview">
        <div class="st-pvbar">
          <div class="st-pvbar-info">
            <span class="st-pvbar-eyebrow">{{ T('导出成稿预览', 'Export manuscript preview') }}</span>
            <span class="st-pvbar-meta">{{ summaryText }}</span>
          </div>
          <span style="flex:1"></span>
          <button v-if="line === 'novel'" type="button" class="st-btn st-pri" :disabled="busy" @click="doExport('txt')">
            <svg class="ic" viewBox="0 0 16 16"><path d="M8 2.5v7M5 6.5l3 3 3-3M2.5 11.5v2h11v-2"/></svg>{{ T('下载 TXT', 'Download TXT') }}
          </button>
          <template v-else>
            <button type="button" class="st-btn st-pri" :disabled="busy" @click="doExport('zip')">
              <svg class="ic" viewBox="0 0 16 16"><path d="M8 2.5v7M5 6.5l3 3 3-3M2.5 11.5v2h11v-2"/></svg>{{ T('下载 ZIP', 'Download ZIP') }}
            </button>
            <button v-if="line === 'comic'" type="button" class="st-btn" :disabled="busy" @click="doExport('pdf')">{{ T('导出 PDF', 'Export PDF') }}</button>
            <button v-else type="button" class="st-btn" :disabled="busy" @click="doExport('video')">{{ T('合成视频', 'Compose video') }}</button>
          </template>
        </div>
        <div class="st-pvscroll">
          <article class="st-doc">
            <header class="st-doc-hero">
              <img v-if="coverUrl" class="st-doc-cover" :src="coverUrl" :alt="title" />
              <div class="st-doc-hero-main">
                <div class="st-doc-kind">{{ kindName }}</div>
                <h1 class="st-doc-title">{{ title }}</h1>
                <p v-if="originText" class="st-doc-origin">{{ originText }}</p>
                <dl v-if="metaRows.length" class="st-doc-meta">
                  <div v-for="row in metaRows" :key="row.k">
                    <dt>{{ row.k }}</dt><dd>{{ row.v }}</dd>
                  </div>
                </dl>
              </div>
            </header>

            <section v-for="sec in sections" :key="sec.key" class="st-doc-sec">
              <h2 class="st-doc-sec-title">{{ sec.heading }}</h2>
              <p v-if="sec.arc" class="st-doc-arc">{{ sec.arc }}</p>
              <ul v-if="sec.chars.length" class="st-doc-chars">
                <li v-for="(c, i) in sec.chars" :key="i">{{ c }}</li>
              </ul>

              <article v-for="ch in sec.chapters" :key="sec.key + ':' + ch.index" class="st-doc-ch">
                <div class="st-doc-ch-head">
                  <span class="st-doc-ch-num">{{ ch.n }}</span>
                  <h3 class="st-doc-ch-title">{{ ch.title }}</h3>
                  <span v-if="ch.done" class="st-doc-badge st-done">{{ T('已成', 'done') }}</span>
                  <button type="button" class="st-doc-edit" @click="$emit('edit', ch.raw)">{{ T('编辑', 'Edit') }}</button>
                </div>
                <div v-if="ch.media_url" class="st-doc-media">
                  <img v-if="line === 'comic'" :src="ch.media_url" :alt="ch.title" loading="lazy" />
                  <video v-else :src="ch.media_url" controls muted playsinline preload="metadata"></video>
                </div>
                <p v-if="ch.summary" class="st-doc-summary">{{ ch.summary }}</p>
                <div v-if="ch.body" class="st-doc-body">{{ ch.body }}</div>
                <div v-if="ch.prompt" class="st-doc-prompt">
                  <div class="st-doc-lbl">{{ T('提示词', 'Prompt') }}</div>
                  <pre>{{ ch.prompt }}</pre>
                </div>
                <div v-if="ch.meta" class="st-doc-chmeta">{{ ch.meta }}</div>
              </article>
              <p v-if="!sec.chapters.length" class="st-doc-empty">{{ T('本季还没有章节', 'No chapters in this season yet') }}</p>
            </section>

            <div v-if="!sections.length" class="st-doc-empty big">{{ T('还没有内容可预览', 'Nothing to preview yet') }}</div>
          </article>
        </div>
      </div>
    `,
    setup(props) {
      const StUI = window.StUI;
      const T = StUI.t;
      const busy = ref(false);

      const title = computed(() => (props.project && (props.project.title || props.project.origin)) || '');
      const coverUrl = computed(() => (props.project && props.project.first_image_url) || '');
      const originText = computed(() => (props.project && props.project.origin) || '');
      const kindName = computed(() => {
        if (props.line === 'comic') return T('漫画', 'Comic');
        if (props.line === 'drama') return T('短剧', 'Short drama');
        return T('小说', 'Novel');
      });
      const unit = (which) => StUI.unit(props.line, which);

      const seasonList = computed(() => {
        const list = (props.seasons || []).slice().sort((a, b) => (a.number || 0) - (b.number || 0));
        return list.length ? list : [{ id: null, number: 1, title: '', arc: '', characters: [] }];
      });
      function chaptersOf(s) {
        const list = (props.chapters || []).slice().sort((a, b) => (a.index || 0) - (b.index || 0));
        if (s && s.id != null) return list.filter((c) => c.season_id === s.id);
        return list;
      }

      const sections = computed(() => seasonList.value.map((s, si) => {
        const chs = chaptersOf(s);
        const heading = s.title || `第 ${s.number != null ? s.number : si + 1} ${unit('season')}`;
        const chars = parseChars(s.characters).map(charLine).filter(Boolean);
        const chapters = chs.map((c) => {
          const n = c.index != null ? String(c.index + 1) : '';
          const nLabel = props.line === 'novel'
            ? T(`第 ${n} 章`, `Ch. ${n}`)
            : T(`第 ${n} ${unit('chapter')}`, `${unit('chapter')} ${n}`);
          let body = '';
          if (props.line === 'novel') body = (c.content || '').trim();
          else body = (c.description || '').trim();
          const prompt = props.line === 'novel' ? '' : (c.prompt || '').trim();
          let meta = '';
          if (props.line === 'novel') meta = `${(c.content || '').length} ${T('字', 'words')}`;
          else if (props.line === 'comic') meta = c.width && c.height ? `${c.width}×${c.height}` : '';
          else meta = [c.width && c.height ? `${c.width}×${c.height}` : '', c.seconds ? `${c.seconds}s` : ''].filter(Boolean).join(' · ');
          return {
            raw: c,
            index: c.index,
            n: nLabel,
            title: c.title || `${T('未命名', 'Untitled')}`,
            done: c.status === 'done',
            media_url: c.media_url || '',
            summary: (c.summary || '').trim(),
            body,
            prompt,
            meta,
          };
        });
        return { key: s.id != null ? String(s.id) : 's' + si, heading, arc: String(s.arc || '').trim(), chars, chapters };
      }).filter((sec) => sec.chapters.length || sec.arc || sec.chars.length));

      const totalWords = computed(() => (props.chapters || []).reduce((a, c) => a + ((c.content || '').length), 0));
      const summaryText = computed(() => {
        const secN = sections.value.length;
        const chN = (props.chapters || []).length;
        if (props.line === 'novel') return `${secN} ${unit('season')} · ${chN} ${unit('chapter')} · ${totalWords.value.toLocaleString()} ${T('字', 'words')}`;
        return `${secN} ${unit('season')} · ${chN} ${unit('chapter')}`;
      });

      const metaRows = computed(() => {
        const p = props.project || {};
        const rows = [];
        if (p.global_prompt) rows.push({ k: T('全局要求', 'Global prompt'), v: p.global_prompt });
        if (p.res_width && p.res_height) rows.push({ k: T('默认分辨率', 'Default resolution'), v: `${p.res_width}×${p.res_height}` });
        if (p.llm_name) rows.push({ k: T('模型', 'Model'), v: p.llm_name });
        return rows;
      });

      async function doExport(kind) {
        const p = props.project;
        if (!p || !p.id || busy.value) return;
        busy.value = true;
        try {
          const urls = {
            txt: `/api/novels/${p.id}/text/export`,
            zip: `/api/${props.line === 'drama' ? 'dramas' : props.line === 'comic' ? 'comics' : 'novels'}/${p.id}/export/zip`,
            pdf: `/api/comics/${p.id}/export/pdf`,
            video: `/api/dramas/${p.id}/export/video`,
          };
          await API.download(urls[kind]);
        } catch (e) {
          StUI.toast((e && e.message) || String(e));
        } finally {
          busy.value = false;
        }
      }

      return { T, busy, title, coverUrl, originText, kindName, sections, summaryText, metaRows, doExport };
    },
  };
})();
