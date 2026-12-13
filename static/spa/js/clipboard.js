// 全局选中 / 右键菜单 / 复制粘贴：文本保留浏览器原生部分选中；图片、视频可点选后复制。
(function () {
  let menu = null;
  let picked = null;

  function tr(key, fallback) { try { return I18N.t(key) || fallback; } catch (e) { return fallback; } }

  function closeMenu() {
    if (menu) { menu.remove(); menu = null; }
  }

  function ensureMenu() {
    if (menu) return menu;
    menu = document.createElement('div');
    menu.className = 'ds-ctx';
    menu.setAttribute('role', 'menu');
    document.body.appendChild(menu);
    return menu;
  }

  function showMenu(x, y, items) {
    const el = ensureMenu();
    el.innerHTML = '';
    items.forEach((item) => {
      if (!item) return;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ds-ctx-item';
      btn.textContent = item.label;
      btn.addEventListener('click', async (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        closeMenu();
        try { await item.run(); } catch (err) { console.warn(err); }
      });
      el.appendChild(btn);
    });
    el.style.visibility = 'hidden';
    el.style.left = '0px';
    el.style.top = '0px';
    const rect = el.getBoundingClientRect();
    el.style.left = Math.max(6, Math.min(x, window.innerWidth - rect.width - 8)) + 'px';
    el.style.top = Math.max(6, Math.min(y, window.innerHeight - rect.height - 8)) + 'px';
    el.style.visibility = 'visible';
  }

  function pickedMedia() {
    return picked && document.body.contains(picked) ? picked : null;
  }

  function clearPicked() {
    document.querySelectorAll('.ds-picked').forEach((el) => el.classList.remove('ds-picked'));
    picked = null;
  }

  function pick(el) {
    clearPicked();
    picked = el;
    el.classList.add('ds-picked');
  }

  function mediaUrl(el) {
    return el.currentSrc || el.src || el.getAttribute('src') || '';
  }

  async function copyText(text) {
    if (!text) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }

  async function imageToPngBlob(img) {
    if (img.tagName === 'VIDEO') throw new Error('video');
    const canvas = document.createElement('canvas');
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    canvas.width = w; canvas.height = h;
    canvas.getContext('2d').drawImage(img, 0, 0, w, h);
    return await new Promise((resolve, reject) => {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('encode failed'))), 'image/png');
    });
  }

  async function copyImage(img) {
    try {
      const blob = await imageToPngBlob(img);
      if (!navigator.clipboard || !navigator.clipboard.write || typeof ClipboardItem === 'undefined') {
        throw new Error('clipboard image unsupported');
      }
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    } catch (e) {
      await copyText(mediaUrl(img));  // 不支持写图片剪贴板时退回复制地址
    }
  }

  function editableOf(el) {
    const node = el && el.closest ? el.closest('input, textarea, [contenteditable="true"]') : null;
    return node || null;
  }

  function selectedTextIn(el) {
    if (!el) return '';
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
      const a = el.selectionStart || 0;
      const b = el.selectionEnd || 0;
      return el.value.slice(a, b);
    }
    return window.getSelection() ? window.getSelection().toString() : '';
  }

  function insertText(el, text) {
    if (!el || !text) return;
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
      const a = el.selectionStart ?? el.value.length;
      const b = el.selectionEnd ?? a;
      el.setRangeText(text, a, b, 'end');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    el.focus();
    const sel = window.getSelection();
    if (sel && sel.rangeCount) {
      const range = sel.getRangeAt(0);
      range.deleteContents();
      range.insertNode(document.createTextNode(text));
      range.collapse(false);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      document.execCommand('insertText', false, text);
    }
  }

  async function pasteInto(el) {
    if (!navigator.clipboard || !navigator.clipboard.readText) return;
    const text = await navigator.clipboard.readText();
    insertText(el, text);
  }

  function deleteSelection(el) {
    if (!el) return;
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
      const a = el.selectionStart || 0;
      const b = el.selectionEnd || a;
      if (b > a) {
        el.setRangeText('', a, b, 'end');
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }
      return;
    }
    const sel = window.getSelection();
    if (sel && sel.rangeCount) sel.deleteFromDocument();
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function selectElementText(el) {
    if (!el) return;
    if (el.select) { el.focus(); el.select(); return; }
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function saveMedia(el) {
    const url = mediaUrl(el);
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = url.split('/').pop() || (el.tagName === 'VIDEO' ? 'video.mp4' : 'image.png');
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  document.addEventListener('contextmenu', (e) => {
    const target = e.target;
    if (!(target instanceof Element)) return;
    const editable = editableOf(target);
    const media = target.closest('img, video');
    const selection = window.getSelection() ? window.getSelection().toString() : '';
    const items = [];
    if (editable) {
      const selected = selectedTextIn(editable);
      items.push({ label: tr('clip.copy', '复制'), run: () => copyText(selected || editable.value || '') });
      items.push({ label: tr('clip.cut', '剪切'), run: async () => { await copyText(selected); deleteSelection(editable); } });
      items.push({ label: tr('clip.paste', '粘贴'), run: () => pasteInto(editable) });
      items.push({ label: tr('clip.selectAll', '全选'), run: () => { editable.focus(); if (editable.select) editable.select(); } });
    } else if (media) {
      if (media.tagName === 'IMG') {
        items.push({ label: tr('clip.copyImage', '复制图片'), run: () => copyImage(media) });
        items.push({ label: tr('clip.copyUrl', '复制图片地址'), run: () => copyText(mediaUrl(media)) });
        items.push({ label: tr('clip.saveImage', '图片另存为'), run: () => saveMedia(media) });
      } else {
        items.push({ label: tr('clip.copyUrl', '复制视频地址'), run: () => copyText(mediaUrl(media)) });
        items.push({ label: tr('clip.saveVideo', '视频另存为'), run: () => saveMedia(media) });
      }
    } else {
      const block = target.closest('p, span, div, h1, h2, h3, h4, li, td, th, label, b, small, strong');
      const text = (selection || (block ? block.innerText : '')).trim();
      if (text) {
        items.push({ label: tr('clip.copy', '复制'), run: () => copyText(text) });
        if (block) items.push({ label: tr('clip.selectAll', '全选'), run: () => selectElementText(block) });
      }
    }
    if (!items.length) return;
    e.preventDefault();
    showMenu(e.clientX, e.clientY, items);
  });

  document.addEventListener('click', (e) => {
    const target = e.target;
    if (!(target instanceof Element)) return;
    if (target.closest('.ds-ctx')) return;
    closeMenu();
    const media = target.closest('img, video');
    if (media) pick(media);
    else clearPicked();
  }, true);

  document.addEventListener('keydown', (e) => {
    const mod = e.metaKey || e.ctrlKey;
    const key = String(e.key || '').toLowerCase();
    if (key === 'escape') { closeMenu(); clearPicked(); }
    if (mod && key === 'c') {
      const media = pickedMedia();
      const editable = editableOf(e.target);
      const selection = window.getSelection() ? window.getSelection().toString() : '';
      if (media && !editable && !selection) {
        e.preventDefault();
        if (media.tagName === 'IMG') copyImage(media).catch(() => copyText(mediaUrl(media)));
        else copyText(mediaUrl(media));
      }
    }
    if (mod && key === 'v' && editableOf(e.target)) {
      // 输入框保留原生粘贴；非输入区域不拦截。
    }
  });

  window.addEventListener('scroll', closeMenu, true);
  window.addEventListener('resize', closeMenu);
  document.addEventListener('mousedown', (e) => {
    if (menu && !menu.contains(e.target)) closeMenu();
  });
})();
