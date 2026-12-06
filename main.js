// ============================================================
// main.js — 原生 WebGL 粒子圣诞树（v2 重建版，零依赖）
// 不引用 three.js / MediaPipe / 任何外部库，全部手写 WebGL1，
// 在微信内置浏览器和 GitHub Pages 上都能直接打开，无需 VPN。
// 行为与原版一致：螺旋粒子树、地面光环、树顶爱心、彩色挂饰、照片相框。
// ============================================================

// ---------- 极简事件总线（app.js 订阅 photo:tapped 等事件） ----------
const _listeners = new Map();
export const bus = {
  on(name, fn) {
    if (!_listeners.has(name)) _listeners.set(name, new Set());
    _listeners.get(name).add(fn);
    return () => bus.off(name, fn);
  },
  off(name, fn) { _listeners.get(name)?.delete(fn); },
  emit(name, payload) {
    const set = _listeners.get(name);
    if (set) for (const fn of set) {
      try { fn(payload); } catch (e) { console.error("[bus]", name, e); }
    }
  },
};

/** 照片数据：每张 {id, src, caption}，运行态由本文件填充 */
export const photos = [];
let _photoId = 0;
function nextPhotoId() { return ++_photoId; }

// ---------- 小工具 ----------
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const rand = (a, b) => a + Math.random() * (b - a);

// ---------- 向量 / 矩阵（列主序，与 WebGL 一致） ----------
function v3Sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function v3Cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function v3Dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function v3Len(a) { return Math.hypot(a[0], a[1], a[2]); }
function v3Norm(a) { const l = v3Len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }

function mat4Perspective(fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}
function mat4LookAt(eye, target, up) {
  const z = v3Norm(v3Sub(eye, target));
  const x = v3Norm(v3Cross(up, z));
  const y = v3Cross(z, x);
  return new Float32Array([
    x[0], y[0], z[0], 0,
    x[1], y[1], z[1], 0,
    x[2], y[2], z[2], 0,
    -v3Dot(x, eye), -v3Dot(y, eye), -v3Dot(z, eye), 1,
  ]);
}
function mat4Multiply(a, b) {
  // 返回 a * b（列主序）
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] +
        a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return out;
}
function mat4Translation(x, y, z) {
  return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);
}
function mat4RotationY(a) {
  const c = Math.cos(a), s = Math.sin(a);
  return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]);
}
function mat4RotationZ(a) {
  const c = Math.cos(a), s = Math.sin(a);
  return new Float32Array([c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
}
// 以 right/up/forward 三个基向量 + 位置拼出矩阵（列分别为 right*s、up*s、forward、pos）
function mat4FromBasis(r, u, f, p, s) {
  return new Float32Array([
    r[0] * s, r[1] * s, r[2] * s, 0,
    u[0] * s, u[1] * s, u[2] * s, 0,
    f[0], f[1], f[2], 0,
    p[0], p[1], p[2], 1,
  ]);
}
const MAT4_IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

// ---------- 性能自适应：手机降粒子数、降像素比 ----------
const IS_MOBILE = (window.matchMedia && window.matchMedia("(pointer: coarse)").matches) || window.innerWidth < 768;
const DPR_CAP = IS_MOBILE ? 1.5 : 2;
const dprCap = () => Math.min(window.devicePixelRatio || 1, DPR_CAP);
const PARTICLE_COUNT = IS_MOBILE ? 12000 : 28000;

// ---------- 树的形态 ----------
const TREE_H = 9.6;
const TREE_BOTTOM = -4.8;
const TREE_R = 4.5;

function coneRadius(t) { return TREE_R * Math.pow(1 - t, 0.86); }
function treePoint(t, angle, jitter = 0) {
  const r = coneRadius(t) + jitter;
  return { x: Math.cos(angle) * r, y: TREE_BOTTOM + t * TREE_H, z: Math.sin(angle) * r };
}
function scatterPoint() {
  const u = Math.random(), v = Math.random();
  const theta = u * Math.PI * 2, phi = Math.acos(2 * v - 1);
  const r = rand(5.5, 12);
  return {
    x: Math.sin(phi) * Math.cos(theta) * r,
    y: Math.cos(phi) * r * 0.7 + rand(-1, 1),
    z: Math.sin(phi) * Math.sin(theta) * r,
  };
}
/** 生成螺旋 + 层叠混合的树形坐标（与原版同一套分布） */
function spiralTreePoint(i) {
  const rnd = Math.random();
  const t = Math.pow(Math.random(), 0.72); // 底部更密
  const baseR = coneRadius(t);
  let angle, r;
  if (rnd < 0.68) {
    // 螺旋丝带：6 条主螺旋
    const strands = 6, turns = 7.5;
    const strand = i % strands;
    angle = t * turns * Math.PI * 2 + strand * (Math.PI * 2 / strands) + rand(-0.14, 0.14);
    r = baseR * (0.9 + 0.22 * Math.random());
  } else if (rnd < 0.9) {
    // 层叠圆环：13 个离散高度，每层一圈
    const layers = 13;
    const layer = Math.floor(t * layers) / (layers - 1);
    const lt = clamp(layer);
    angle = Math.random() * Math.PI * 2;
    r = coneRadius(lt) * (0.94 + 0.1 * Math.random());
    return { x: Math.cos(angle) * r, y: TREE_BOTTOM + lt * TREE_H + rand(-0.08, 0.08), z: Math.sin(angle) * r, t: lt };
  } else {
    // 飘散粒子：填充锥形内部
    angle = Math.random() * Math.PI * 2;
    r = baseR * Math.sqrt(Math.random());
  }
  return { x: Math.cos(angle) * r, y: TREE_BOTTOM + t * TREE_H + rand(-0.06, 0.06), z: Math.sin(angle) * r, t };
}
/** 粒子颜色：深冰蓝 → 冰蓝 → 银白 → 暖粉 → 粉金，五段渐变 */
function treeColor(t) {
  const stops = [
    [0.00, [0x3d / 255, 0x8f / 255, 0xd6 / 255]],
    [0.28, [0x8f / 255, 0xd8 / 255, 0xff / 255]],
    [0.55, [0xf6 / 255, 0xfa / 255, 0xff / 255]],
    [0.82, [0xff / 255, 0xc4 / 255, 0xe0 / 255]],
    [1.00, [0xff / 255, 0xe0 / 255, 0xc0 / 255]],
  ];
  let c = stops[0][1].slice();
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i][0]) {
      const [t0, c0] = stops[i - 1], [t1, c1] = stops[i];
      const k = (t - t0) / (t1 - t0 || 1);
      c = [lerp(c0[0], c1[0], k), lerp(c0[1], c1[1], k), lerp(c0[2], c1[2], k)];
      break;
    }
    c = stops[i][1].slice();
  }
  // 轻微随机抖动，让颜色不那么死板
  return [clamp(c[0] + rand(-0.03, 0.03)), clamp(c[1] + rand(-0.03, 0.03)), clamp(c[2] + rand(-0.03, 0.04))];
}

// ---------- 程序化贴图（2D Canvas 生成，全部本地） ----------
function radialTextureCanvas() {
  // 白色亮核 → 透明边缘的柔光点，供粒子光晕和照片背光共用
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.25, "rgba(255,255,255,0.55)");
  g.addColorStop(0.6, "rgba(255,255,255,0.12)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return c;
}
function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function drawCover(ctx, img, x, y, w, h) {
  const ir = img.width / img.height, br = w / h;
  let sw, sh, sx, sy;
  if (ir > br) { sh = img.height; sw = sh * br; sx = (img.width - sw) / 2; sy = 0; }
  else { sw = img.width; sh = sw / br; sx = 0; sy = (img.height - sh) / 2; }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}
/** 相框贴图：金色画框 + 照片 + 标题；图片异步加载完成后重绘 */
function makeFrameTexture(imageSrc, caption) {
  const c = document.createElement("canvas");
  c.width = 512; c.height = 640;
  const ctx = c.getContext("2d");
  const drawFrame = (drawn) => {
    ctx.clearRect(0, 0, 512, 640);
    const g = ctx.createLinearGradient(0, 0, 512, 640);
    g.addColorStop(0, "#f6ead0"); g.addColorStop(0.5, "#d9bd8c"); g.addColorStop(1, "#9a7742");
    ctx.fillStyle = g; roundRectPath(ctx, 6, 6, 500, 628, 16); ctx.fill();
    ctx.strokeStyle = "rgba(70,44,16,0.5)"; ctx.lineWidth = 3; roundRectPath(ctx, 14, 14, 484, 612, 12); ctx.stroke();
    ctx.fillStyle = "#0b1610"; roundRectPath(ctx, 30, 30, 452, 500, 6); ctx.fill();
    if (drawn) {
      ctx.save(); roundRectPath(ctx, 30, 30, 452, 500, 6); ctx.clip();
      drawCover(ctx, drawn, 30, 30, 452, 500); ctx.restore();
    } else {
      // 还没加载出图时先画一个 🎄 占位，绝不一直黑着
      ctx.fillStyle = "rgba(255,225,170,0.12)";
      ctx.font = '64px "Apple Color Emoji","Segoe UI Emoji",serif';
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText("🎄", 256, 280);
    }
    ctx.fillStyle = "rgba(20,12,4,0.35)"; roundRectPath(ctx, 30, 546, 452, 62, 5); ctx.fill();
    ctx.fillStyle = "#fff3d4"; ctx.font = '500 27px "Songti SC","SimSun",serif';
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    let text = String(caption || "圣诞回忆");
    if (text.length > 12) text = text.slice(0, 11) + "…";
    ctx.fillText(text, 256, 578);
  };
  drawFrame(null);
  const tex = createTextureFromCanvas(c);
  if (imageSrc) {
    // 加载失败自动重试 3 次：一次断连不再等于永远黑框；
    // data: 链接不拼缓存参数（拼了会破坏 data 地址），只对普通地址加 retry 参数。
    const bustable = !/^data:/i.test(imageSrc);
    const img = new Image();
    let tries = 0;
    img.onload = () => { drawFrame(img); uploadCanvasToTexture(tex, c); };
    img.onerror = () => {
      tries++;
      if (tries > 3) return;
      setTimeout(() => {
        img.src = bustable
          ? imageSrc + (imageSrc.indexOf("?") >= 0 ? "&" : "?") + "retry=" + tries
          : imageSrc;
      }, 1200 * tries);
    };
    img.src = imageSrc;
  }
  return { tex, canvas: c };
}

// ---------- WebGL 基础 ----------
let gl = null;
let canvasEl = null;
let booted = false;
let projMatrix = null;
let viewMatrix = null;

function compileShader(type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    console.error("着色器编译失败:", gl.getShaderInfoLog(sh));
    return null;
  }
  return sh;
}
function makeProgram(vsSrc, fsSrc) {
  const vs = compileShader(gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl.FRAGMENT_SHADER, fsSrc);
  if (!vs || !fs) return null;
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    console.error("着色器链接失败:", gl.getProgramInfoLog(prog));
    return null;
  }
  return prog;
}
function createTextureFromCanvas(c) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
}
function uploadCanvasToTexture(tex, c) {
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
}
function makeBuffer(data) {
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  return buf;
}
function bindAttrib(prog, name, buffer, size) {
  const loc = gl.getAttribLocation(prog, name);
  if (loc < 0) return;
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
}
function uniform(prog, name) { return gl.getUniformLocation(prog, name); }

// ---------- 着色器 ----------
const TREE_VERT = `
  attribute vec3 aTree;
  attribute vec3 aScatter;
  attribute vec3 aColor;
  attribute float aSize;
  attribute float aPhase;
  uniform mat4 uProj;
  uniform mat4 uView;
  uniform mat4 uModel;
  uniform float uSpread;
  uniform float uTime;
  uniform float uDpr;
  uniform float uFade;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec3 pos = mix(aTree, aScatter, uSpread);
    float w = uSpread * 0.5;
    pos.x += sin(uTime * 0.7 + aPhase) * w;
    pos.y += cos(uTime * 0.55 + aPhase) * w;
    pos.z += sin(uTime * 0.65 + aPhase * 1.4) * w;
    vColor = aColor;
    vAlpha = (0.55 + 0.45 * sin(uTime * 2.2 + aPhase * 2.0)) * uFade;
    vec4 mv = uView * uModel * vec4(pos, 1.0);
    gl_PointSize = aSize * uDpr * (72.0 / max(-mv.z, 0.1)) * (1.0 - 0.25 * uSpread);
    gl_Position = uProj * mv;
  }
`;
const TREE_FRAG = `
  precision mediump float;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;
    float core = smoothstep(0.17, 0.0, d);
    float halo = pow(smoothstep(0.5, 0.0, d), 1.35);
    float glow = core * 0.85 + halo * 0.6;
    vec3 lit = mix(vColor, vec3(1.0), core * 0.35);
    gl_FragColor = vec4(lit, glow * clamp(vAlpha, 0.0, 1.0));
  }
`;
// 通用柔光点（地面光环、星空、爱心、挂饰、光晕都用它）
const SPRITE_VERT = `
  attribute vec3 aPos;
  attribute vec3 aColor;
  attribute float aSize;
  attribute float aPhase;
  uniform mat4 uProj;
  uniform mat4 uView;
  uniform mat4 uModel;
  uniform float uRotY;
  uniform float uHeightPx;
  uniform float uOpacity;
  uniform float uFade;
  uniform float uTime;
  uniform float uSizeMul;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec3 pos = aPos;
    if (uRotY != 0.0) {
      float c = cos(uRotY), s = sin(uRotY);
      pos = vec3(c * pos.x + s * pos.z, pos.y, -s * pos.x + c * pos.z);
    }
    vColor = aColor;
    vAlpha = uOpacity * uFade * (0.72 + 0.28 * sin(uTime * 2.0 + aPhase));
    vec4 mv = uView * uModel * vec4(pos, 1.0);
    gl_PointSize = aSize * uSizeMul * (uHeightPx * 0.5 / max(-mv.z, 0.1));
    gl_Position = uProj * mv;
  }
`;
const SPRITE_FRAG = `
  precision mediump float;
  varying vec3 vColor;
  varying float vAlpha;
  uniform sampler2D uTex;
  void main() {
    vec4 tex = texture2D(uTex, gl_PointCoord);
    gl_FragColor = vec4(vColor * tex.rgb, tex.a * vAlpha);
  }
`;
// 照片相框（带纹理的四边形）
const PHOTO_VERT = `
  attribute vec3 aPos;
  attribute vec2 aUv;
  uniform mat4 uProj;
  uniform mat4 uView;
  uniform mat4 uModel;
  varying vec2 vUv;
  void main() {
    vUv = aUv;
    gl_Position = uProj * uView * uModel * vec4(aPos, 1.0);
  }
`;
const PHOTO_FRAG = `
  precision mediump float;
  varying vec2 vUv;
  uniform sampler2D uTex;
  uniform float uOpacity;
  void main() {
    vec4 c = texture2D(uTex, vUv);
    gl_FragColor = vec4(c.rgb, c.a * uOpacity);
    if (gl_FragColor.a < 0.01) discard;
  }
`;

let treeProg, spriteProg, photoProg;
let radialTex = null;
let treeCloud = null;      // {count, buffers}
let ringClouds = [];       // [{cloud, speed, rot, colorIdx}]
let starCloud = null;
let heartCloud = null;
let heartGlows = [];       // 两个大光晕点（单独画，方便呼吸）
let ornamentCloud = null;
let quadBuffers = null;    // 单位四边形

function makePointsCloud(arrays) {
  return {
    count: arrays.aPos.length / 3,
    bufPos: makeBuffer(arrays.aPos),
    bufColor: makeBuffer(arrays.aColor),
    bufSize: makeBuffer(arrays.aSize),
    bufPhase: makeBuffer(arrays.aPhase),
  };
}
function bindPointsCloud(prog, cloud) {
  bindAttrib(prog, "aPos", cloud.bufPos, 3);
  bindAttrib(prog, "aColor", cloud.bufColor, 3);
  bindAttrib(prog, "aSize", cloud.bufSize, 1);
  bindAttrib(prog, "aPhase", cloud.bufPhase, 1);
}

function buildTreeParticles() {
  const tree = new Float32Array(PARTICLE_COUNT * 3);
  const scatter = new Float32Array(PARTICLE_COUNT * 3);
  const colors = new Float32Array(PARTICLE_COUNT * 3);
  const sizes = new Float32Array(PARTICLE_COUNT);
  const phases = new Float32Array(PARTICLE_COUNT);
  for (let i = 0; i < PARTICLE_COUNT; i++) {
    const tp = spiralTreePoint(i);
    const sc = scatterPoint();
    tree[i * 3] = tp.x; tree[i * 3 + 1] = tp.y; tree[i * 3 + 2] = tp.z;
    scatter[i * 3] = sc.x; scatter[i * 3 + 1] = sc.y; scatter[i * 3 + 2] = sc.z;
    const c = treeColor(tp.t ?? clamp((tp.y - TREE_BOTTOM) / TREE_H));
    colors[i * 3] = c[0]; colors[i * 3 + 1] = c[1]; colors[i * 3 + 2] = c[2];
    // 大小分层：多数细密星点 + 少量较大亮点，制造闪烁层次
    sizes[i] = Math.random() < 0.08 ? rand(2.2, 3.4) : rand(0.7, 1.7);
    phases[i] = rand(0, Math.PI * 2);
  }
  treeCloud = {
    count: PARTICLE_COUNT,
    bufTree: makeBuffer(tree),
    bufScatter: makeBuffer(scatter),
    bufColor: makeBuffer(colors),
    bufSize: makeBuffer(sizes),
    bufPhase: makeBuffer(phases),
  };
}
function buildGroundRings() {
  const radii = [2.6, 3.4, 4.3, 5.4];
  const ringColors = [[0xbf / 255, 0xe6 / 255, 1], [1, 0xd9 / 255, 0xe8 / 255], [0x9e / 255, 0xd4 / 255, 1], [1, 0xc9 / 255, 0xde / 255]];
  ringClouds = radii.map((radius, ri) => {
    const count = 900 + ri * 250;
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const phases = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + rand(-0.01, 0.01);
      const r = radius + rand(-0.12, 0.12);
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = TREE_BOTTOM - 0.15 + rand(-0.05, 0.05);
      pos[i * 3 + 2] = Math.sin(a) * r;
      col[i * 3] = ringColors[ri][0]; col[i * 3 + 1] = ringColors[ri][1]; col[i * 3 + 2] = ringColors[ri][2];
      sizes[i] = rand(0.7, 1.5);
      phases[i] = rand(0, Math.PI * 2);
    }
    return {
      cloud: makePointsCloud({ aPos: pos, aColor: col, aSize: sizes, aPhase: phases }),
      speed: (ri % 2 === 0 ? 1 : -1) * (0.03 + ri * 0.012),
      rot: 0,
    };
  });
}
function buildStars() {
  const N = 1600;
  const pos = new Float32Array(N * 3), col = new Float32Array(N * 3);
  const sizes = new Float32Array(N), phases = new Float32Array(N);
  const warm = [1, 0xd9 / 255, 0xb8 / 255], cool = [0xbf / 255, 0xe0 / 255, 1], white = [1, 1, 1];
  for (let i = 0; i < N; i++) {
    const r = rand(35, 100), th = Math.random() * Math.PI * 2, ph = Math.acos(2 * Math.random() - 1);
    pos[i * 3] = Math.sin(ph) * Math.cos(th) * r;
    pos[i * 3 + 1] = Math.cos(ph) * r;
    pos[i * 3 + 2] = Math.sin(ph) * Math.sin(th) * r;
    const roll = Math.random();
    const base = roll < 0.12 ? warm : roll < 0.3 ? cool : white;
    const w = rand(0.35, 1);
    col[i * 3] = base[0] * w; col[i * 3 + 1] = base[1] * w; col[i * 3 + 2] = base[2] * w;
    sizes[i] = 0.62;
    phases[i] = rand(0, Math.PI * 2);
  }
  starCloud = makePointsCloud({ aPos: pos, aColor: col, aSize: sizes, aPhase: phases });
}
function buildTopHeart() {
  const N = 1400;
  const pos = new Float32Array(N * 3), col = new Float32Array(N * 3);
  const sizes = new Float32Array(N), phases = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const t = Math.random() * Math.PI * 2;
    const x = 16 * Math.pow(Math.sin(t), 3);
    const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    pos[i * 3] = x * 0.028 + rand(-0.02, 0.02);
    pos[i * 3 + 1] = y * 0.028 + rand(-0.02, 0.02) + (TREE_BOTTOM + TREE_H + 0.55);
    pos[i * 3 + 2] = rand(-0.06, 0.06);
    col[i * 3] = 1; col[i * 3 + 1] = 0x9f / 255; col[i * 3 + 2] = 0xc4 / 255;
    sizes[i] = 0.13;
    phases[i] = rand(0, Math.PI * 2);
  }
  heartCloud = makePointsCloud({ aPos: pos, aColor: col, aSize: sizes, aPhase: phases });
  // 两层大光晕（单独的点，方便做呼吸）
  const mkGlow = (size, color) => makePointsCloud({
    aPos: new Float32Array([0, TREE_BOTTOM + TREE_H + 0.55, 0]),
    aColor: new Float32Array(color),
    aSize: new Float32Array([size]),
    aPhase: new Float32Array([0]),
  });
  heartGlows = [
    { cloud: mkGlow(3.6, [1, 0xc8 / 255, 0xde / 255]), baseOpacity: 0.85 },
    { cloud: mkGlow(6.2, [1, 0xd0 / 255, 0xe2 / 255]), baseOpacity: 0.5 },
  ];
}
function buildOrnaments() {
  // 彩色挂饰小球：挂在树锥表面，饱和色 + 柔光，像发光的彩球
  const palette = [
    [1, 0x5a / 255, 0x5a / 255], [1, 0xd1 / 255, 0x66 / 255], [0x6a / 255, 0xb8 / 255, 1],
    [0x7b / 255, 0xe4 / 255, 0x95 / 255], [1, 0x9f / 255, 0xc4 / 255], [0xc9 / 255, 0x9a / 255, 1],
  ];
  const N = 46;
  const pos = new Float32Array(N * 3), col = new Float32Array(N * 3);
  const sizes = new Float32Array(N), phases = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const t = rand(0.08, 0.92);
    const p = treePoint(t, rand(0, Math.PI * 2), rand(0.02, 0.12));
    pos[i * 3] = p.x; pos[i * 3 + 1] = p.y; pos[i * 3 + 2] = p.z;
    const c = palette[i % palette.length];
    col[i * 3] = c[0]; col[i * 3 + 1] = c[1]; col[i * 3 + 2] = c[2];
    sizes[i] = rand(0.22, 0.34);
    phases[i] = rand(0, Math.PI * 2);
  }
  ornamentCloud = makePointsCloud({ aPos: pos, aColor: col, aSize: sizes, aPhase: phases });
}
function buildQuad() {
  // 单位四边形（-0.5..0.5），照片和光晕共用
  const pos = new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]);
  const uv = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
  const idx = new Uint16Array([0, 1, 2, 0, 2, 3]);
  const bufPos = makeBuffer(pos);
  const bufUv = makeBuffer(uv);
  const bufIdx = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, bufIdx);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
  quadBuffers = { bufPos, bufUv, bufIdx };
}

// ---------- 照片 ----------
const PHOTO_W = 0.82, PHOTO_H = 1.02;   // 相框尺寸
const HALO_W = 1.9, HALO_H = 2.1;       // 背后光晕尺寸
const ENTRANCES = [
  (p) => ({ s: 0.25 + 0.75 * smoothstep(0, 1, p) + Math.sin(p * Math.PI) * 0.28, ry: 0, rz: 0, y: 0, o: smoothstep(0, 0.25, p) }),
  (p) => ({ s: smoothstep(0, 1, p), ry: (1 - p) * Math.PI, rz: 0, y: 0, o: smoothstep(0, 0.4, p) }),
  (p) => ({ s: smoothstep(0, 1, p), ry: 0, rz: (1 - p) * Math.PI * 2, y: (1 - p) * 5, o: smoothstep(0, 0.5, p) }),
  (p) => ({ s: 1, ry: p < 0.5 ? (0.5 - p) * Math.PI * 2 : 0, rz: 0, y: 0, o: smoothstep(0, 0.2, p) }),
  (p) => {
    const c = 1.70158, c3 = c + 1;
    const e = 1 + c3 * Math.pow(p - 1, 3) + c * Math.pow(p - 1, 2);
    return { s: clamp(e, 0, 1.45), ry: 0, rz: 0, y: (1 - p) * -2, o: smoothstep(0, 0.3, p) };
  },
  (p) => ({ s: smoothstep(0, 1, p) * (1 + Math.sin(p * Math.PI * 3) * 0.06), ry: 0, rz: (1 - p) * 0.5, y: (1 - p) * -3.5, o: smoothstep(0, 0.45, p) }),
];
let photoObjects = [];
let clockStart = 0;

function createPhotoObject(rec) {
  const frame = makeFrameTexture(rec.src, rec.caption);
  // 随机挂在树上（不同高度、不同角度）
  const t = rand(0.14, 0.88);
  const tree = treePoint(t, rand(0, Math.PI * 2), rand(0.15, 0.55));
  const sc = scatterPoint();
  const obj = {
    id: rec.id, tex: frame.tex,
    tx: tree.x, ty: tree.y, tz: tree.z,
    sx: sc.x, sy: sc.y, sz: sc.z,
    baseRotY: rand(-0.3, 0.3), phase: rand(0, 6.28),
    style: rec.id % ENTRANCES.length,
    enterStart: (performance.now() - clockStart) / 1000,
    enterDur: rand(0.85, 1.35),
    highlight: 0, highlightTarget: 0,
    // 每帧更新，供点按拾取用
    center: [0, 0, 0], right: [1, 0, 0], up: [0, 1, 0], scale: 1,
  };
  rec._obj = obj;
  photoObjects.push(obj);
  return obj;
}
export function addPhoto(src, caption) {
  const rec = { id: nextPhotoId(), src, caption: caption || "圣诞回忆" };
  photos.push(rec);
  if (booted) createPhotoObject(rec);
  bus.emit("photo:added", rec);
  return rec;
}
export function removePhoto(id) {
  const i = photos.findIndex(p => p.id === id);
  if (i >= 0) photos.splice(i, 1);
  const oi = photoObjects.findIndex(o => o.id === id);
  if (oi >= 0) {
    const o = photoObjects[oi];
    gl.deleteTexture(o.tex);
    photoObjects.splice(oi, 1);
  }
  bus.emit("photo:removed", id);
}
export function highlightPhoto(id, on) {
  const o = photoObjects.find(x => x.id === id);
  if (o) o.highlightTarget = on ? 1 : 0;
}

// ---------- 相机（球面轨道，树转、相机只负责俯仰和远近） ----------
const camTarget = [0, 0.4, 0];
let camRadius = 19, camPhi = 1.529, camTheta = 0;
function cameraEye() {
  const sp = Math.sin(camPhi), cp = Math.cos(camPhi);
  return [
    camTarget[0] + camRadius * sp * Math.sin(camTheta),
    camTarget[1] + camRadius * cp,
    camTarget[2] + camRadius * sp * Math.cos(camTheta),
  ];
}
/** 上下俯仰：直接改相机极角，树本身不歪；夹住角度，永不钻到地板下、也不到正头顶 */
export function tiltCamera(dPhi) {
  camPhi = clamp(camPhi + dPhi, 0.35, 1.55);
}
/** 滚轮缩放 */
export function dollyCamera(factor) {
  camRadius = clamp(camRadius * factor, 8, 34);
}

// ---------- 形态控制（app.js 调用） ----------
let spreadCur = 0;
let manualSpread = null;   // null = 未手动控制（聚拢）；0..1 = 按钮/捏合设定值
export function setManualSpread(v) { manualSpread = v; }
let spinTarget = 0;        // 目标角速度（rad/s），由触摸划动速度驱动
export function setSpin(v) { spinTarget = v; }
let wishActive = false;    // 许愿展示中：粒子四散 + 整体淡出
export function setWishActive(b) { wishActive = b; }

// ---------- 主循环 ----------
let rotY = 0;
let spinCur = 0;
let fadeCur = 1;
let lastFrameT = 0;

function treeModelMatrix(bobY) {
  return mat4Multiply(mat4Translation(0, bobY, 0), mat4RotationY(rotY));
}
function updatePhotos(time, fade, bobY) {
  const eye = cameraEye();
  const cosR = Math.cos(rotY), sinR = Math.sin(rotY);
  for (const o of photoObjects) {
    let s = 1, ry = 0, rz = 0, oy = 0, opa = 1;
    if (o.enterStart >= 0) {
      const p = clamp((time - o.enterStart) / o.enterDur);
      const st = ENTRANCES[o.style](p);
      s = st.s; ry = st.ry; rz = st.rz; oy = st.y; opa = st.o;
      if (p >= 1) o.enterStart = -1;
    }
    o.highlight += (o.highlightTarget - o.highlight) * 0.12;
    const k = clamp(spreadCur, 0, 1);
    // 树内坐标 → 世界坐标：绕 Y 旋转 + 上下浮动
    const lx = lerp(o.tx, o.sx, k), ly = lerp(o.ty, o.sy, k), lz = lerp(o.tz, o.sz, k);
    const bob = Math.sin(time * 0.9 + o.phase) * 0.12;
    const wx = cosR * lx + sinR * lz;
    const wy = ly + oy + bob + bobY;
    const wz = -sinR * lx + cosR * lz;
    const scale = s * (1 + 0.35 * o.highlight);
    // 公告板：面朝相机
    const fwd = v3Norm(v3Sub(eye, [wx, wy, wz]));
    const right = v3Norm(v3Cross([0, 1, 0], fwd));
    const up = v3Cross(fwd, right);
    o.center = [wx, wy, wz]; o.right = right; o.up = up; o.scale = scale;
    // 世界矩阵 = 公告板基 * 局部旋转（先 Y 后 Z，与原版一致）
    const basis = mat4FromBasis(right, up, fwd, [wx, wy, wz], scale);
    o.matrix = mat4Multiply(basis, mat4Multiply(mat4RotationY(o.baseRotY + ry), mat4RotationZ(rz)));
    o.opacity = opa * fade;
    o.haloOpacity = ((0.28 + 0.14 * Math.sin(time * 1.8 + o.phase)) * opa + o.highlight * 0.45) * fade;
    o.haloMatrix = mat4Multiply(
      mat4FromBasis(right, up, fwd, [wx - fwd[0] * 0.05, wy - fwd[1] * 0.05, wz - fwd[2] * 0.05], 1),
      mat4Multiply(mat4RotationY(o.baseRotY + ry), mat4RotationZ(rz)),
    );
    // 光晕用单位四边形缩放成 1.9 x 2.1：把缩放写进矩阵（先缩放再旋转）
    o.haloMatrix = mat4Multiply(o.haloMatrix, new Float32Array([HALO_W, 0, 0, 0, 0, HALO_H, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]));
    o.frameMatrix = mat4Multiply(o.matrix, new Float32Array([PHOTO_W, 0, 0, 0, 0, PHOTO_H, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]));
  }
}
function drawSpriteCloud(cloud, model, rotYv, opacity, fade, time, sizeMul = 1) {
  gl.useProgram(spriteProg);
  gl.uniformMatrix4fv(uniform(spriteProg, "uProj"), false, projMatrix);
  gl.uniformMatrix4fv(uniform(spriteProg, "uView"), false, viewMatrix);
  gl.uniformMatrix4fv(uniform(spriteProg, "uModel"), false, model);
  gl.uniform1f(uniform(spriteProg, "uRotY"), rotYv);
  gl.uniform1f(uniform(spriteProg, "uHeightPx"), canvasEl.height);
  gl.uniform1f(uniform(spriteProg, "uOpacity"), opacity);
  gl.uniform1f(uniform(spriteProg, "uFade"), fade);
  gl.uniform1f(uniform(spriteProg, "uTime"), time);
  gl.uniform1f(uniform(spriteProg, "uSizeMul"), sizeMul);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, radialTex);
  gl.uniform1i(uniform(spriteProg, "uTex"), 0);
  bindPointsCloud(spriteProg, cloud);
  gl.drawArrays(gl.POINTS, 0, cloud.count);
}
function drawQuad(tex, model, opacity, additive) {
  gl.useProgram(photoProg);
  gl.uniformMatrix4fv(uniform(photoProg, "uProj"), false, projMatrix);
  gl.uniformMatrix4fv(uniform(photoProg, "uView"), false, viewMatrix);
  gl.uniformMatrix4fv(uniform(photoProg, "uModel"), false, model);
  gl.uniform1f(uniform(photoProg, "uOpacity"), opacity);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.uniform1i(uniform(photoProg, "uTex"), 0);
  gl.blendFunc(additive ? gl.SRC_ALPHA : gl.SRC_ALPHA, additive ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
  bindAttrib(photoProg, "aPos", quadBuffers.bufPos, 3);
  bindAttrib(photoProg, "aUv", quadBuffers.bufUv, 2);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, quadBuffers.bufIdx);
  gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
}

function animate(nowMs) {
  requestAnimationFrame(animate);
  const dt = Math.min(((nowMs - lastFrameT) / 1000) || 0.016, 0.05);
  lastFrameT = nowMs;
  const time = (nowMs - clockStart) / 1000;

  // 形态：按钮/捏合设定散开程度；许愿时彻底四散
  let target = manualSpread != null ? manualSpread : 0;
  if (wishActive) target = 1;
  spreadCur += (target - spreadCur) * (1 - Math.exp(-dt * 4.2));

  // 整体淡出：许愿文案展示期间粒子几乎隐去，让文案成为主角
  const fadeTarget = wishActive ? 0.06 : 1;
  fadeCur += (fadeTarget - fadeCur) * (1 - Math.exp(-dt * (wishActive ? 4.5 : 3.2)));

  // 旋转：基础缓慢自转 + 手指划动角速度；许愿四散时轻微加速
  spinCur += (spinTarget - spinCur) * (1 - Math.exp(-dt * 6));
  rotY += dt * (0.06 + spreadCur * 0.12 + spinCur + (wishActive ? 0.5 : 0));
  const bobY = Math.sin(time * 0.7) * 0.1;

  // 相机
  const eye = cameraEye();
  viewMatrix = mat4LookAt(eye, camTarget, [0, 1, 0]);

  // 光环随散开淡入并反向缓慢旋转
  for (const r of ringClouds) {
    r.rot += dt * r.speed * (1 + spreadCur);
  }
  // 心形呼吸
  const pulse = 0.85 + 0.15 * Math.sin(time * 2.1);

  updatePhotos(time, fadeCur, bobY);
  const treeModel = treeModelMatrix(bobY);

  // ---- 绘制 ----
  gl.viewport(0, 0, canvasEl.width, canvasEl.height);
  gl.clearColor(0x03 / 255, 0x0a / 255, 0x10 / 255, 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.BLEND);
  gl.enable(gl.DEPTH_TEST);

  // 星空（最远，不参与遮挡）
  gl.depthMask(false);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
  drawSpriteCloud(starCloud, MAT4_IDENTITY, 0, 0.78, 1, time);

  // 照片：先画光晕（加色、不写深度），再画相框（正常混合、写深度，挡住身后的粒子）
  for (const o of photoObjects) {
    gl.depthMask(false);
    drawQuad(radialTex, o.haloMatrix, o.haloOpacity, true);
  }
  for (const o of photoObjects) {
    gl.depthMask(true);
    drawQuad(o.tex, o.frameMatrix, o.opacity, false);
  }
  gl.depthMask(false);

  // 树粒子（加色）
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
  gl.useProgram(treeProg);
  gl.uniformMatrix4fv(uniform(treeProg, "uProj"), false, projMatrix);
  gl.uniformMatrix4fv(uniform(treeProg, "uView"), false, viewMatrix);
  gl.uniformMatrix4fv(uniform(treeProg, "uModel"), false, treeModel);
  gl.uniform1f(uniform(treeProg, "uSpread"), spreadCur);
  gl.uniform1f(uniform(treeProg, "uTime"), time);
  gl.uniform1f(uniform(treeProg, "uDpr"), dprCap());
  gl.uniform1f(uniform(treeProg, "uFade"), fadeCur);
  bindAttrib(treeProg, "aTree", treeCloud.bufTree, 3);
  bindAttrib(treeProg, "aScatter", treeCloud.bufScatter, 3);
  bindAttrib(treeProg, "aColor", treeCloud.bufColor, 3);
  bindAttrib(treeProg, "aSize", treeCloud.bufSize, 1);
  bindAttrib(treeProg, "aPhase", treeCloud.bufPhase, 1);
  gl.drawArrays(gl.POINTS, 0, treeCloud.count);

  // 地面光环
  for (const r of ringClouds) {
    drawSpriteCloud(r.cloud, treeModel, r.rot, 0.35 + spreadCur * 0.4, fadeCur, time);
  }
  // 树顶爱心 + 两层呼吸光晕
  drawSpriteCloud(heartCloud, treeModel, 0, 0.95, fadeCur, time);
  drawSpriteCloud(heartGlows[0].cloud, treeModel, 0, heartGlows[0].baseOpacity * (0.6 + pulse * 0.3) * fadeCur, 1, time, 0.85 + pulse * 0.3);
  drawSpriteCloud(heartGlows[1].cloud, treeModel, 0, heartGlows[1].baseOpacity * fadeCur, 1, time, 0.85 + pulse * 0.3);
  // 彩色挂饰
  drawSpriteCloud(ornamentCloud, treeModel, 0, 0.95, fadeCur, time);
}

// ---------- 点按拾取：轻点树上的照片 → 放大 ----------
function pickPhoto(clientX, clientY) {
  const rect = canvasEl.getBoundingClientRect();
  const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
  const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
  const eye = cameraEye();
  const fwd = v3Norm(v3Sub(camTarget, eye));
  const right = v3Norm(v3Cross(fwd, [0, 1, 0]));
  const up = v3Cross(right, fwd);
  const tanHalf = Math.tan((55 * Math.PI / 180) / 2);
  const aspect = rect.width / rect.height;
  const dir = v3Norm([
    fwd[0] + right[0] * ndcX * tanHalf * aspect + up[0] * ndcY * tanHalf,
    fwd[1] + right[1] * ndcX * tanHalf * aspect + up[1] * ndcY * tanHalf,
    fwd[2] + right[2] * ndcX * tanHalf * aspect + up[2] * ndcY * tanHalf,
  ]);
  let best = null, bestT = Infinity;
  for (const o of photoObjects) {
    const n = v3Norm(v3Sub(eye, o.center)); // 相框朝向相机的法线
    const denom = v3Dot(dir, n);
    if (Math.abs(denom) < 1e-6) continue;
    const t = v3Dot(v3Sub(o.center, eye), n) / denom;
    if (t <= 0 || t >= bestT) continue;
    const hit = [eye[0] + dir[0] * t, eye[1] + dir[1] * t, eye[2] + dir[2] * t];
    const d = v3Sub(hit, o.center);
    const a = Math.abs(v3Dot(d, o.right));
    const b = Math.abs(v3Dot(d, o.up));
    if (a <= (PHOTO_W / 2) * o.scale && b <= (PHOTO_H / 2) * o.scale) {
      best = o; bestT = t;
    }
  }
  return best ? best.id : null;
}
function bindTapPick() {
  let tapStart = null;
  canvasEl.addEventListener("pointerdown", (e) => {
    tapStart = { x: e.clientX, y: e.clientY, t: performance.now() };
  });
  canvasEl.addEventListener("pointerup", (e) => {
    if (!tapStart) return;
    const dx = e.clientX - tapStart.x, dy = e.clientY - tapStart.y;
    const dt = performance.now() - tapStart.t;
    tapStart = null;
    if (Math.hypot(dx, dy) > 8 || dt > 500) return; // 拖拽旋转，不算点按
    const id = pickPhoto(e.clientX, e.clientY);
    if (id != null) bus.emit("photo:tapped", id);
  });
}

// ---------- 启动 ----------
function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  const dpr = dprCap();
  canvasEl.width = Math.floor(w * dpr);
  canvasEl.height = Math.floor(h * dpr);
  canvasEl.style.width = w + "px";
  canvasEl.style.height = h + "px";
  projMatrix = mat4Perspective(55 * Math.PI / 180, w / h, 0.1, 400);
}
export function bootScene() {
  if (booted) return true;
  canvasEl = document.getElementById("scene-canvas");
  const ctx = canvasEl.getContext("webgl", { antialias: !IS_MOBILE, alpha: false, powerPreference: "high-performance" })
    || canvasEl.getContext("experimental-webgl", { antialias: !IS_MOBILE, alpha: false });
  if (!ctx) return false;
  gl = ctx;
  clockStart = performance.now();
  lastFrameT = clockStart;

  treeProg = makeProgram(TREE_VERT, TREE_FRAG);
  spriteProg = makeProgram(SPRITE_VERT, SPRITE_FRAG);
  photoProg = makeProgram(PHOTO_VERT, PHOTO_FRAG);
  if (!treeProg || !spriteProg || !photoProg) return false;

  radialTex = createTextureFromCanvas(radialTextureCanvas());
  buildTreeParticles();
  buildGroundRings();
  buildStars();
  buildTopHeart();
  buildOrnaments();
  buildQuad();
  photos.forEach(createPhotoObject);

  resize();
  window.addEventListener("resize", resize);
  bindTapPick();

  booted = true;
  lastFrameT = performance.now();
  requestAnimationFrame(animate);
  bus.emit("scene:ready");
  console.log("✅ 原生 WebGL 粒子场景就绪");
  return true;
}
