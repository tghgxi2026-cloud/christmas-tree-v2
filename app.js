// ============================================================
// app.js — 全部 UI 交互（v2 重建版，触摸优先，无摄像头）
// 入口、题字、许愿、回忆相册、大图查看、净屏观赏、触摸手势
// ============================================================
import { bootScene, addPhoto, removePhoto, bus, photos, highlightPhoto, setManualSpread, setSpin, tiltCamera, dollyCamera, setWishActive } from "./main.js";

console.log("✅ app.js loaded");

/* --------------------- DOM --------------------- */
const $ = (id) => document.getElementById(id);
const root = $("experience");
const els = {
  intro: $("intro"),
  startEnter: $("start-enter"),
  fullscreen: $("fullscreen-btn"),
  memoryBtn: $("memory-btn"),
  memoryPanel: $("memory-panel"),
  memoryScrim: $("panel-scrim"),
  memoryClose: $("memory-close"),
  memoryList: $("memory-list"),
  memoryCount: $("memory-count"),
  dropzone: $("dropzone"),
  fileInput: $("memory-file"),
  textInput: $("memory-text"),
  textAdd: $("memory-add-text"),
  viewer: $("photo-viewer"),
  viewerCard: $("viewer-card"),
  viewerImage: $("focus-image"),
  viewerTitle: $("viewer-title"),
  viewerDesc: $("viewer-desc"),
  viewerClose: $("viewer-close"),
  toast: $("toast"),
  toastText: $("toast-text"),
  dedicationName: $("dedication-name"),
  dedicationEdit: $("dedication-edit"),
  dedicationEditor: $("dedication-editor"),
  dedicationEditorScrim: $("dedication-editor-scrim"),
  dedicationEditorClose: $("dedication-editor-close"),
  dedicationEditorSave: $("dedication-editor-save"),
  dedicationInput: $("dedication-input"),
  dedicationCount: $("dedication-count"),
  dedicationPreviewName: $("dedication-preview-name"),
  wishBtn: $("wish-btn"),
  wishQuote: $("wish-quote"),
  wishQuoteText: $("wish-quote-text"),
  wishQuoteEn: $("wish-quote-en"),
  cinemaBtn: $("cinema-btn"),
  cinemaExit: $("cinema-exit"),
  spreadBtn: $("spread-btn"),
  spreadBtnLabel: $("spread-btn-label"),
};

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

/* ============================================================
   一、Toast
   ============================================================ */
let toastTimer = null;
function showToast(msg, dur = 2600) {
  els.toastText.textContent = msg;
  els.toast.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove("is-visible"), dur);
}
bus.on("ui:toast", ({ msg, dur }) => showToast(msg, dur));

/* ============================================================
   二、题字（To: xxx）—— 编辑 / 自适应字号 / 本地保存
   ============================================================ */
const DEDICATION_KEY = "xmas-dedication-v1";
let dedicationText = "亲爱的";

// 依据字数与中文占比计算合适的字号，保证长文本不会撑破容器或遮挡圣诞树
function fitName(el, text) {
  const chars = [...(text || "")];
  const n = chars.length;
  const width = chars.reduce((s, c) => s + (/[\u2E80-\u9FFF\uFF00-\uFFEF]/.test(c) ? 1 : 0.58), 0) || 1;
  const isNarrow = window.innerWidth <= 720;
  const maxFont = isNarrow ? 28 : 44;
  const minFont = isNarrow ? 15 : 16;
  const maxLineWidth = isNarrow ? 7 : 9;
  let size = maxFont;
  if (width > maxLineWidth) {
    size = (maxFont * maxLineWidth * 3) / (width * 2.0);
  }
  size = Math.max(minFont, Math.min(maxFont, Math.round(size)));
  el.style.setProperty("--name-size", size + "px");
  el.style.letterSpacing = n > 24 ? "0.01em" : "0.03em";
}
function applyDedication(text) {
  dedicationText = (text ?? "").trim();
  els.dedicationName.textContent = dedicationText;
  els.dedicationPreviewName.textContent = dedicationText;
  fitName(els.dedicationName, dedicationText);
  fitName(els.dedicationPreviewName, dedicationText);
}
function saveDedication() {
  const value = els.dedicationInput.value.trim();
  applyDedication(value);
  try { localStorage.setItem(DEDICATION_KEY, dedicationText); } catch (e) { /* 隐私模式下忽略 */ }
  closeDedicationEditor();
  showToast(value ? "这份心意，已刻上这棵树 ✦" : "已清空题字", 2600);
}
function openDedicationEditor() {
  els.dedicationInput.value = dedicationText;
  updateDedicationCount();
  fitName(els.dedicationPreviewName, dedicationText);
  els.dedicationEditor.classList.add("is-open");
  root.classList.add("panel-open");
  setTimeout(() => { els.dedicationInput.focus(); els.dedicationInput.setSelectionRange(999, 999); }, 260);
}
function closeDedicationEditor() {
  els.dedicationEditor.classList.remove("is-open");
  root.classList.remove("panel-open");
}
function updateDedicationCount() {
  els.dedicationCount.textContent = els.dedicationInput.value.length + " 字";
}
els.dedicationEdit.addEventListener("click", (e) => { e.stopPropagation(); openDedicationEditor(); });
els.dedicationEditorClose.addEventListener("click", closeDedicationEditor);
els.dedicationEditorScrim.addEventListener("click", closeDedicationEditor);
els.dedicationEditorSave.addEventListener("click", saveDedication);
els.dedicationInput.addEventListener("input", () => {
  updateDedicationCount();
  fitName(els.dedicationPreviewName, els.dedicationInput.value);
  els.dedicationPreviewName.textContent = els.dedicationInput.value;
});
els.dedicationInput.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); saveDedication(); }
});
window.addEventListener("resize", () => {
  fitName(els.dedicationName, dedicationText);
  if (els.dedicationEditor.classList.contains("is-open")) fitName(els.dedicationPreviewName, els.dedicationInput.value);
});
// 初始化：读取本地保存的题字
(() => {
  let saved = "亲爱的";
  try { saved = localStorage.getItem(DEDICATION_KEY) ?? "亲爱的"; } catch (e) { /* 忽略 */ }
  applyDedication(saved);
})();

/* ============================================================
   三、许愿 —— 粒子四散 + 中央随机文案
   ============================================================ */
const WISHES = [
  ["愿你所念，皆有回响", "may it echo back"],
  ["山高水长，后会有期", "until we meet again"],
  ["愿你被这世界温柔以待", "be gentle with you"],
  ["所爱隔山海，山海皆可平", "love can move mountains"],
  ["万物皆有裂痕，那是光照进来的地方", "the light gets in"],
  ["且将新火试新茶，诗酒趁年华", "while we still can"],
  ["愿你的孤独，都有星光作伴", "stars keep you company"],
  ["慢慢来，好戏都在烟火里", "good things take time"],
  ["你奔赴山海，我守着星光", "i keep the lights"],
  ["人间值得，你也值得", "you are worth it too"],
  ["愿风雪之后，皆是坦途", "smooth roads ahead"],
  ["把日子过成诗，把心事酿成酒", "live it like a poem"],
  ["星河滚烫，你是人间理想", "you are the ideal"],
  ["愿你历尽千帆，归来仍是少年", "stay young at heart"],
  ["所有相遇，都是久别重逢", "a long awaited reunion"],
  ["心有猛虎，细嗅蔷薇", "in the quiet, strength"],
  ["愿你手中有光，眼里有海", "light in hand, sea in eyes"],
  ["岁月悠长，星光为伴", "spanned by starlight"],
  ["若你决定灿烂，山无遮海无拦", "go, and be brilliant"],
  ["此去经年，愿你平安喜乐", "peace be with you"],
];
let wishAnimating = false;
let lastWishIndex = -1;

function showWishQuote() {
  if (wishAnimating) return;
  let i = Math.floor(Math.random() * WISHES.length);
  if (i === lastWishIndex) i = (i + 1) % WISHES.length; // 避免连续重复
  lastWishIndex = i;
  const [zh, en] = WISHES[i];
  els.wishQuoteText.textContent = zh;
  els.wishQuoteEn.textContent = en;
  wishAnimating = true;
  setWishActive(true); // 粒子四散 + 隐去，让文案成为主角

  const q = els.wishQuote;
  const text = els.wishQuoteText;
  const enEl = els.wishQuoteEn;
  const orn = q.querySelector(".wish-quote__ornament");
  [q, text, enEl, orn].forEach(el => { el.getAnimations().forEach(a => a.cancel()); });

  q.classList.add("is-visible");
  const ease = "cubic-bezier(0.16,1,0.3,1)";
  q.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 700, easing: ease, fill: "forwards" });
  orn.animate([
    { opacity: 0, transform: "scaleX(0.4)" },
    { opacity: 1, transform: "scaleX(1)" },
  ], { duration: 900, delay: 120, easing: ease, fill: "forwards" });
  text.animate([
    { opacity: 0, transform: "translateY(22px)", filter: "blur(12px)", letterSpacing: "0.32em" },
    { opacity: 1, transform: "translateY(0)", filter: "blur(0)", letterSpacing: "0.16em" },
  ], { duration: 1100, delay: 180, easing: ease, fill: "forwards" });
  enEl.animate([
    { opacity: 0, transform: "translateY(10px)" },
    { opacity: 1, transform: "translateY(0)" },
  ], { duration: 800, delay: 560, easing: ease, fill: "forwards" });

  setTimeout(() => {
    q.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 900, easing: "ease-in", fill: "forwards" });
    text.animate([
      { opacity: 1, transform: "translateY(0)", filter: "blur(0)" },
      { opacity: 0, transform: "translateY(-18px)", filter: "blur(10px)" },
    ], { duration: 900, easing: "ease-in", fill: "forwards" });
    setTimeout(() => {
      q.classList.remove("is-visible");
      wishAnimating = false;
      setWishActive(false); // 文案收起，粒子平滑恢复
    }, 900);
  }, 3600);
}
if (els.wishBtn) els.wishBtn.addEventListener("click", showWishQuote);

/* ============================================================
   四、大图查看器（每张照片不同的过渡动效）
   ============================================================ */
const VIEWER_SHOW_MS = 3000; // 大图展示多久后自动关闭
let viewerState = { open: false, id: null, anim: null, capAnim: null, closeAnim: null };
let viewerAutoCloseTimer = null;

const VIEWER_ENTRANCES = [
  (el) => el.animate([
    { opacity: 0, transform: "translateY(60px) scale(0.6) rotate(-8deg)", filter: "blur(14px)" },
    { opacity: 1, transform: "translateY(0) scale(1) rotate(0)", filter: "blur(0)" },
  ], { duration: 900, easing: "cubic-bezier(0.16,1,0.3,1)", fill: "forwards" }),
  (el) => el.animate([
    { opacity: 0, transform: "perspective(1200px) rotateY(90deg) scale(0.8)" },
    { opacity: 1, transform: "perspective(1200px) rotateY(0) scale(1)" },
  ], { duration: 950, easing: "cubic-bezier(0.22,1,0.36,1)", fill: "forwards" }),
  (el) => el.animate([
    { opacity: 0, transform: "scale(0.2) rotate(180deg)", filter: "blur(8px)" },
    { opacity: 1, transform: "scale(1) rotate(0)", filter: "blur(0)" },
  ], { duration: 1000, easing: "cubic-bezier(0.34,1.56,0.64,1)", fill: "forwards" }),
  (el) => el.animate([
    { opacity: 0, transform: "translateX(-120px) rotate(-12deg)" },
    { opacity: 1, transform: "translateX(0) rotate(0)" },
  ], { duration: 850, easing: "cubic-bezier(0.16,1,0.3,1)", fill: "forwards" }),
  (el) => el.animate([
    { opacity: 0, transform: "translateY(-70px) scale(1.25)", filter: "blur(10px)" },
    { opacity: 1, transform: "translateY(0) scale(1)" },
  ], { duration: 880, easing: "cubic-bezier(0.16,1,0.3,1)", fill: "forwards" }),
  (el) => el.animate([
    { opacity: 0, transform: "perspective(1200px) rotateX(-85deg) scale(0.7)" },
    { opacity: 1, transform: "perspective(1200px) rotateX(0) scale(1)" },
  ], { duration: 980, easing: "cubic-bezier(0.22,1,0.36,1)", fill: "forwards" }),
];

function openViewer(rec) {
  if (!rec) return;
  if (viewerState.open && viewerState.id === rec.id) return;
  closeViewer(true);

  els.viewerImage.src = rec.src;
  els.viewerTitle.textContent = rec.caption || "圣诞回忆";
  els.viewerDesc.textContent = "有些光，只想与你一起收藏。";
  els.viewer.classList.add("is-open");
  root.classList.add("viewer-open");

  const style = rec.id % VIEWER_ENTRANCES.length;
  viewerState.closeAnim?.cancel?.();
  viewerState = { open: true, id: rec.id, anim: null, capAnim: null, closeAnim: null };
  viewerState.anim = VIEWER_ENTRANCES[style](els.viewerCard);
  viewerState.capAnim = els.viewerCard.parentElement.querySelector(".photo-viewer__caption").animate([
    { opacity: 0, transform: "translateY(16px)" },
    { opacity: 1, transform: "translateY(0)" },
  ], { duration: 800, delay: 260, easing: "cubic-bezier(0.16,1,0.3,1)", fill: "forwards" });

  highlightPhoto(rec.id, true);

  // 展示后自动关闭，无需手动点
  clearTimeout(viewerAutoCloseTimer);
  viewerAutoCloseTimer = setTimeout(() => {
    if (viewerState.open && viewerState.id === rec.id) closeViewer();
  }, VIEWER_SHOW_MS);
}
function closeViewer(silent = false) {
  clearTimeout(viewerAutoCloseTimer);
  if (viewerState.open && !silent) {
    viewerState.closeAnim = els.viewerCard.animate([
      { opacity: 1, transform: "scale(1)" },
      { opacity: 0, transform: "scale(0.86)", filter: "blur(6px)" },
    ], { duration: 420, easing: "cubic-bezier(0.4,0,1,1)", fill: "forwards" });
  }
  viewerState.anim?.cancel?.();
  viewerState.capAnim?.cancel?.();
  els.viewerCard.style.opacity = "";
  els.viewerCard.style.transform = "";
  if (viewerState.id !== null) highlightPhoto(viewerState.id, false);
  const keepCloseAnim = viewerState.closeAnim;
  viewerState = { open: false, id: null, anim: null, capAnim: null, closeAnim: keepCloseAnim };
  els.viewer.classList.remove("is-open");
  root.classList.remove("viewer-open");
}
els.viewerClose.addEventListener("click", () => closeViewer());
els.viewer.querySelector(".photo-viewer__backdrop").addEventListener("click", () => closeViewer());
// 点树上的照片放大（main.js 的射线拾取发来）
bus.on("photo:tapped", (id) => {
  const rec = photos.find(p => p.id === id);
  if (rec) openViewer(rec);
});

/* ============================================================
   五、回忆面板（照片墙）
   ============================================================ */
function renderMemory() {
  els.memoryList.innerHTML = "";
  photos.forEach((rec, i) => {
    const card = document.createElement("div");
    card.className = "memory-card";
    card.tabIndex = 0;

    const img = document.createElement("img");
    img.src = rec.src;
    img.alt = rec.caption;
    card.appendChild(img);

    const idx = document.createElement("span");
    idx.className = "memory-card__index";
    idx.textContent = String(i + 1).padStart(2, "0");
    card.appendChild(idx);

    const title = document.createElement("span");
    title.className = "memory-card__title";
    title.textContent = rec.caption;
    card.appendChild(title);

    const del = document.createElement("button");
    del.className = "memory-card__remove";
    del.setAttribute("aria-label", "删除照片");
    del.textContent = "×";
    del.addEventListener("click", (e) => { e.stopPropagation(); removePhoto(rec.id); });
    card.appendChild(del);

    const open = () => { closeMemory(); openViewer(rec); };
    card.addEventListener("click", open);
    card.addEventListener("keydown", (e) => { if (e.key === "Enter") open(); });
    els.memoryList.appendChild(card);
  });
  els.memoryCount.textContent = String(photos.length).padStart(2, "0");
}
bus.on("photo:added", renderMemory);
bus.on("photo:removed", renderMemory);
renderMemory();

function openMemory() {
  els.memoryPanel.classList.add("is-open");
  els.memoryScrim.classList.add("is-open");
  root.classList.add("panel-open");
}
function closeMemory() {
  els.memoryPanel.classList.remove("is-open");
  els.memoryScrim.classList.remove("is-open");
  root.classList.remove("panel-open");
}
els.memoryBtn.addEventListener("click", openMemory);
els.memoryClose.addEventListener("click", closeMemory);
els.memoryScrim.addEventListener("click", closeMemory);

/** 批量添加图片文件（只保存在本页内存里，关掉页面就没了） */
function addFiles(files) {
  let n = 0;
  for (const f of files) {
    if (!f.type.startsWith("image/")) continue;
    const reader = new FileReader();
    reader.onload = (e) => {
      addPhoto(e.target.result, f.name.replace(/\.[^.]+$/, ""));
      n++;
      if (n === 1) showToast("回忆已落在树上 ✦");
    };
    reader.readAsDataURL(f);
  }
  if (![...files].some(f => f.type.startsWith("image/"))) showToast("请选择图片文件");
}
els.dropzone.addEventListener("click", () => els.fileInput.click());
els.fileInput.addEventListener("change", (e) => { addFiles(e.target.files); e.target.value = ""; });
["dragenter", "dragover"].forEach(ev => els.dropzone.addEventListener(ev, (e) => {
  e.preventDefault(); els.dropzone.classList.add("is-dragging");
}));
["dragleave", "drop"].forEach(ev => els.dropzone.addEventListener(ev, (e) => {
  e.preventDefault(); els.dropzone.classList.remove("is-dragging");
}));
els.dropzone.addEventListener("drop", (e) => addFiles(e.dataTransfer.files));

/** 通过“文档”批量插入：每行一个图片链接 / data:image / 本地图片路径 */
els.textAdd.addEventListener("click", () => {
  const text = els.textInput.value.trim();
  if (!text) { showToast("先粘贴图片链接或路径"); return; }
  const tokens = text.split(/[\s,，、;；]+/).filter(Boolean);
  const valid = tokens.filter(t =>
    /^https?:\/\//i.test(t) || /^data:image\//i.test(t) || /\.(png|jpe?g|gif|webp|avif)(\?.*)?$/i.test(t)
  );
  if (!valid.length) { showToast("没识别到图片链接，请检查格式"); return; }
  valid.forEach((url, i) => {
    const name = decodeURIComponent(url.split("/").pop() || "").replace(/\?.*/, "").replace(/\.[^.]+$/, "") || `回忆 ${i + 1}`;
    addPhoto(url, name.slice(0, 12));
  });
  els.textInput.value = "";
  showToast(`已从文档插入 ${valid.length} 张照片 ✦`);
});

/* ============================================================
   六、本地照片清单：先读静态 photos.json，再试 /api/photos
   （两个都没有时静默跳过；本版默认不带照片）
   ============================================================ */
let localPhotosLoaded = false;
async function loadLocalPhotos() {
  if (localPhotosLoaded) return;
  localPhotosLoaded = true;
  try {
    let list = [];
    try {
      const res = await fetch("./photos.json");
      if (res.ok) {
        const data = await res.json();
        list = Array.isArray(data.photos) ? data.photos : [];
      }
    } catch (e) { /* 无静态清单就走服务器扫描 */ }
    if (!list.length) {
      try {
        const res = await fetch("./api/photos");
        if (res.ok) {
          const data = await res.json();
          list = Array.isArray(data.photos) ? data.photos : [];
        }
      } catch (e) { /* 无服务器接口也正常，静默跳过 */ }
    }
    if (!list.length) return;
    const existing = new Set(photos.map(p => p.src));
    let added = 0;
    for (const item of list) {
      const url = item.url || item.src;
      if (!url || existing.has(url)) continue;
      const caption = item.name || item.caption || `回忆 ${String(added + 1).padStart(2, "0")}`;
      addPhoto(url, caption);
      existing.add(url);
      added++;
    }
    if (added) setTimeout(() => showToast(`已把 ${added} 张照片挂上树 ✦`, 2600), 500);
  } catch (e) {
    console.warn("本地照片加载失败", e);
  }
}
// 页面一打开就先把清单里的照片预下载好（还不挂上树），
// 这样点进来看树的时候，照片已经在浏览器缓存里了，相框直接显示照片，不会先黑后亮。
async function preloadLocalPhotos() {
  try {
    const res = await fetch("./photos.json");
    if (!res.ok) return;
    const data = await res.json();
    const list = Array.isArray(data.photos) ? data.photos : [];
    await Promise.all(list.map(item => new Promise((resolve) => {
      const url = item.url || item.src;
      if (!url) return resolve();
      const im = new Image();
      im.onload = resolve; im.onerror = resolve;
      im.src = url;
      setTimeout(resolve, 10000);
    })));
  } catch (e) { /* 忽略，进场后 loadLocalPhotos 会再正常加载 */ }
}
preloadLocalPhotos();

/* ============================================================
   七、入口 / 全屏
   ============================================================ */
let entered = false;
function hideIntro() { els.intro.classList.add("is-leaving"); }

function enterExperience() {
  if (entered) return;
  const ok = bootScene();
  if (!ok) {
    showToast("当前浏览器不支持 WebGL，请换个浏览器打开", 4500);
    return;
  }
  entered = true;
  hideIntro();
  loadLocalPhotos();
  setTimeout(() => { els.intro.style.display = "none"; }, 1000);
  showToast("单指划动旋转 · 双指张开散开、合拢聚回 · 点照片放大 · 点✦许愿", 4600);
}
els.startEnter.addEventListener("click", enterExperience);

els.fullscreen.addEventListener("click", async () => {
  try {
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
    else await document.exitFullscreen();
  } catch (e) { showToast("全屏切换失败"); }
});
document.addEventListener("fullscreenchange", () => {
  root.classList.toggle("is-fullscreen", !!document.fullscreenElement);
});

/* ============================================================
   八、净屏观赏：隐藏所有 UI，只留星光；点任意处退出
   ============================================================ */
function enterCinema() {
  root.classList.add("is-cinema");
  showToast("净屏观赏 · 点任意处返回", 2400);
}
function exitCinema() {
  root.classList.remove("is-cinema");
  showToast("已退出净屏观赏", 1400);
}
els.cinemaBtn.addEventListener("click", () => {
  if (root.classList.contains("is-cinema")) exitCinema(); else enterCinema();
});
els.cinemaExit.addEventListener("click", exitCinema);

/* ============================================================
   九、散开 / 聚拢按钮（与双指捏合同一个状态）
   ============================================================ */
let spreadOn = false;
let pinchOpenness = 0;
function syncSpreadBtn() {
  if (els.spreadBtnLabel) els.spreadBtnLabel.textContent = spreadOn ? "聚拢" : "散开";
  if (els.spreadBtn) els.spreadBtn.classList.toggle("is-active", spreadOn);
}
if (els.spreadBtn) els.spreadBtn.addEventListener("click", () => {
  spreadOn = !spreadOn;
  pinchOpenness = spreadOn ? 1 : 0;
  setManualSpread(pinchOpenness);
  syncSpreadBtn();
});

/* ============================================================
   十、触摸手势（触摸优先；鼠标拖拽同样走这套逻辑）
   单指：左右划转树（转速跟手指速度走，松手带惯性），上下划俯仰
   双指：张开散开、合拢聚回
   滚轮：缩放
   ============================================================ */
const sceneCanvas = $("scene-canvas");
const roamPointers = new Map();
let pinchPrevDist = 0;
let spinStopTimer = null;
let spinVel = 0; // 平滑后的划动速度 px/s
let lastSwipeX = 0;
let lastSwipeT = 0;
let flingTimer = null;
let cinemaTapStart = null;
if (sceneCanvas) {
  sceneCanvas.addEventListener("pointerdown", (e) => {
    if (!entered) return;
    cinemaTapStart = { x: e.clientX, y: e.clientY, t: performance.now() };
    clearInterval(flingTimer);
    flingTimer = null;
    setSpin(0);
    spinVel = 0;
    lastSwipeX = e.clientX;
    lastSwipeT = performance.now();
    roamPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (roamPointers.size === 2) {
      const [a, b] = [...roamPointers.values()];
      pinchPrevDist = Math.hypot(a.x - b.x, a.y - b.y);
    }
  });
  sceneCanvas.addEventListener("pointermove", (e) => {
    if (!entered || !roamPointers.has(e.pointerId)) return;
    const prev = roamPointers.get(e.pointerId);
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    roamPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (roamPointers.size === 1) {
      // 单指左右划：转树，转速跟手指速度走；上下划：俯仰
      tiltCamera(dy * 0.004);
      const now = performance.now();
      const dt = now - lastSwipeT;
      if (dt > 0 && dt < 200) {
        const vel = (dx / dt) * 1000; // px/s
        spinVel = spinVel * 0.5 + vel * 0.5;
        setSpin(Math.max(-10, Math.min(10, spinVel * 0.012)));
      }
      lastSwipeX = e.clientX;
      lastSwipeT = now;
      clearTimeout(spinStopTimer);
      spinStopTimer = setTimeout(() => { setSpin(0); spinVel = 0; }, 90);
    } else if (roamPointers.size === 2) {
      // 双指张开散开、合拢聚回
      const [a, b] = [...roamPointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinchPrevDist > 0) {
        pinchOpenness = Math.max(0, Math.min(1, pinchOpenness + (d - pinchPrevDist) * 0.006));
        setManualSpread(pinchOpenness);
      }
      pinchPrevDist = d;
    }
  });
  const roamPointerEnd = (e) => {
    if (!roamPointers.has(e.pointerId)) return;
    roamPointers.delete(e.pointerId);
    // 净屏观赏时轻点任意处退出（不是拖拽才算点按）
    if (cinemaTapStart && root.classList.contains("is-cinema")) {
      const dx = e.clientX - cinemaTapStart.x, dy = e.clientY - cinemaTapStart.y;
      if (Math.hypot(dx, dy) < 8 && performance.now() - cinemaTapStart.t < 500) exitCinema();
    }
    cinemaTapStart = null;
    if (roamPointers.size === 0) {
      clearTimeout(spinStopTimer);
      // 松手后带一点惯性，转速慢慢衰减停下
      clearInterval(flingTimer);
      flingTimer = setInterval(() => {
        spinVel *= 0.88;
        setSpin(Math.max(-10, Math.min(10, spinVel * 0.012)));
        if (Math.abs(spinVel) < 4) {
          setSpin(0);
          spinVel = 0;
          clearInterval(flingTimer);
          flingTimer = null;
        }
      }, 50);
      spreadOn = pinchOpenness > 0.5;
      syncSpreadBtn();
      pinchPrevDist = 0;
    } else if (roamPointers.size === 1) {
      pinchPrevDist = 0;
    }
  };
  sceneCanvas.addEventListener("pointerup", roamPointerEnd);
  sceneCanvas.addEventListener("pointercancel", roamPointerEnd);
  sceneCanvas.addEventListener("wheel", (e) => {
    if (!entered) return;
    e.preventDefault();
    dollyCamera(e.deltaY > 0 ? 1.08 : 0.92);
  }, { passive: false });
}

// 键盘快捷：Esc 关闭大图 / 面板 / 净屏
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (els.dedicationEditor.classList.contains("is-open")) closeDedicationEditor();
  else if (viewerState.open) closeViewer();
  else if (els.memoryPanel.classList.contains("is-open")) closeMemory();
  else if (root.classList.contains("is-cinema")) exitCinema();
});

console.log("✅ 全部交互已绑定");
