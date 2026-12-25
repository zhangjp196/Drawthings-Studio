// studio v10 · 成稿预览（导出后的最终成稿，按线区分）：
//   小说 = 标题 + 季/章标题 + 正文；
//   漫画 = 标题 + 漫画页图片（按季/章序，无剧本/提示词/摘要等额外内容）；
//   短剧 = 标题 + 片段视频（按集/片段序，无剧本/提示词/摘要等额外内容）。
// 顶部提供对应导出动作（TXT / ZIP / PDF / 合成视频）。纯展示 + 事件，不持有壳状态。
(function () {
  window.Views = window.Views || {};
  const { ref, computed } = Vue;

  window.Views.studioPreview = {
    props: {
      line: { type: String, default: 'novel' },
      project: { type: Object, default: null },
      seasons: { type: Array, default: () => [] },
      chapters: { type: Array, default: () => [] },
    },
    emits: ['edit'],
    template: `
      <div class="st-preview" :class="'st-preview-' + line">
        <div class="st-pvbar">
          <div class="st-pvbar-info">
            <span class="st-pvbar-eyebrow">{{ T('成稿预览', 'Manuscript preview') }}</span>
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
          <!-- ===== 小说：纯正文成稿 ===== -->
          <article v-if="line === 'novel'" class="st-rd st-rd-novel">
            <h1 class="st-rd-title">{{ title }}</h1>
            <section v-for="sec in sections" :key="sec.key" class="st-rd-sec">
              <h2 class="st-rd-sec-title">{{ sec.heading }}</h2>
              <article v-for="ch in sec.chapters" :key="ch.index" class="st-rd-ch">
                <h3 class="st-rd-ch-title"><span class="st-rd-num">{{ ch.label }}</span>{{ ch.title }}</h3>
                <div v-if="ch.body" class="st-rd-prose">{{ ch.body }}</div>
                <div v-else class="st-rd-missing">{{ T('本章尚未落笔', 'This chapter is not written yet') }}</div>
              </article>
            </section>
            <div v-if="!sections.length" class="st-rd-missing box">{{ T('还没有内容可预览', 'Nothing to preview yet') }}</div>
          </article>

          <!-- ===== 漫画：只有漫画页（图） ===== -->
          <article v-else-if="line === 'comic'" class="st-rd st-rd-comic">
            <h1 class="st-rd-title">{{ title }}</h1>
            <section v-for="sec in sections" :key="sec.key" class="st-rd-sec">
              <h2 class="st-rd-sec-title">{{ sec.heading }}</h2>
              <article v-for="ch in sec.chapters" :key="ch.index" class="st-cm-page">
                <div class="st-cm-cap"><span class="st-rd-num">{{ ch.label }}</span><b>{{ ch.title }}</b></div>
                <img v-if="ch.media_url" class="st-cm-img" :src="ch.media_url" :alt="ch.title" loading="lazy" />
                <div v-else class="st-cm-missing">{{ T('本页图片尚未生成', 'This page has no image yet') }}</div>
              </article>
            </section>
            <div v-if="!sections.length" class="st-rd-missing box">{{ T('还没有内容可预览', 'Nothing to preview yet') }}</div>
          </article>

          <!-- ===== 短剧：只有片段视频 ===== -->
          <article v-else class="st-rd st-rd-drama">
            <h1 class="st-rd-title">{{ title }}</h1>
            <section v-for="sec in sections" :key="sec.key" class="st-rd-sec">
              <h2 class="st-rd-sec-title">{{ sec.heading }}</h2>
              <article v-for="ch in sec.chapters" :key="ch.index" class="st-dr-clip">
                <div class="st-dr-cap"><span class="st-rd-num">{{ ch.label }}</span><b>{{ ch.title }}</b></div>
                <video v-if="ch.media_url" class="st-dr-video" :src="ch.media_url" controls playsinline preload="metadata"></video>
                <div v-else class="st-dr-missing">{{ T('本片段视频尚未生成', 'This clip has no video yet') }}</div>
              </article>
            </section>
            <div v-if="!sections.length" class="st-rd-missing box">{{ T('还没有内容可预览', 'Nothing to preview yet') }}</div>
          </article>
        </div>
      </div>
    `,
    setup(props) {
      const StUI = window.StUI;
      const T = StUI.t;
      const busy = ref(false);

      const title = computed(() => (props.project && (props.project.title || props.project.origin)) || '');
      const kindName = computed(() => {
        if (props.line === 'comic') return T('漫画', 'Comic');
        if (props.line === 'drama') return T('短剧', 'Short drama');
        return T('小说', 'Novel');
      });
      const unit = (which) => StUI.unit(props.line, which);

      const seasonList = computed(() => {
        return (props.seasons || []).slice().sort((a, b) => (a.number || 0) - (b.number || 0));
      });
      function chaptersOf(s) {
        const list = (props.chapters || []).slice().sort((a, b) => (a.index || 0) - (b.index || 0));
        if (s && s.id != null) return list.filter((c) => c.season_id === s.id);
        return list;
      }

      const sections = computed(() => {
        const seasons = seasonList.value.length
          ? seasonList.value
          : [{ id: null, number: 1, title: '' }];
        return seasons.map((s, si) => {
          const chs = chaptersOf(s);
          const heading = s.title || `第 ${s.number != null ? s.number : si + 1} ${unit('season')}`;
          const chapters = chs.map((c) => {
            const n = c.index != null ? String(c.index + 1) : '';
            const label = props.line === 'novel'
              ? T(`第 ${n} 章`, `Ch. ${n}`)
              : T(`第 ${n} ${unit('chapter')}`, `${unit('chapter')} ${n}`);
            return {
              index: c.index,
              label,
              title: c.title || `${T('未命名', 'Untitled')}`,
              body: props.line === 'novel' ? (c.content || '').trim() : '',
              media_url: props.line === 'novel' ? '' : (c.media_url || ''),
            };
          });
          return { key: s.id != null ? String(s.id) : 's' + si, heading, chapters };
        }).filter((sec) => sec.chapters.length);
      });

      const totalWords = computed(() => (props.chapters || []).reduce((a, c) => a + ((c.content || '').length), 0));
      const summaryText = computed(() => {
        const secN = sections.value.length;
        const chN = (props.chapters || []).length;
        if (props.line === 'novel') {
          return `${kindName.value} · ${secN} ${unit('season')} · ${chN} ${unit('chapter')} · ${totalWords.value.toLocaleString()} ${T('字', 'words')}`;
        }
        return `${kindName.value} · ${secN} ${unit('season')} · ${chN} ${unit('chapter')}`;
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

      return { T, busy, title, kindName, sections, summaryText, doExport };
    },
  };
})();
