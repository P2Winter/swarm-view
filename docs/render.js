'use strict';
const $ = (id) => document.getElementById(id);
const field = $('field'),
  back = $('back'),
  bg = back.getContext('2d');
const TAU = 2 * Math.PI,
  { sin, cos, sqrt, exp, min, max, abs, floor } = Math;
const clamp = (n, a = 0, b = 1) => max(a, min(n, b)),
  mix = (a, b, k) => a + (b - a) * k;
let seed = 1297;
function rand() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
}
function normal() {
  return (rand() + rand() + rand() + rand() - 2) * 1.7;
}
let w,
  h,
  dp,
  portrait,
  unit,
  dirty = true;
let playing = !matchMedia('(prefers-reduced-motion: reduce)').matches,
  focus = -1,
  clean = false;
let density = 0.8,
  tails = 0.45,
  motion = 1,
  clock = 0;
const cursor = { x: 0, y: 0, strength: 0, on: false, down: false };
const gl = field.getContext('webgl2', {
  alpha: true,
  antialias: false,
  premultipliedAlpha: true,
  depth: false,
  stencil: false,
});
const ctx = !gl && field.getContext('2d');
const stream = new Float32Array(74000 * 9);
let count = 0,
  viewport;
function createGL() {
  const program = gl.createProgram();
  function compile(type, src) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  compile(
    gl.VERTEX_SHADER,
    '#version 300 es\n' +
      'precision highp float;\n' +
      'layout(location=0) in vec4 segment; layout(location=1) in vec3 color;\n' +
      'layout(location=2) in vec2 radii; uniform vec2 size;\n' +
      'out vec2 p; flat out vec3 tint; flat out float len; flat out vec2 widths;\n' +
      'void main(){\n' +
      ' vec2 corner=vec2(float(gl_VertexID%2),float(gl_VertexID/2));\n' +
      ' len=length(segment.zw); vec2 t=len>0.001?segment.zw/len:vec2(1.,0.);\n' +
      ' float r=radii.y; p=mix(vec2(-len-r,-r),vec2(r,r),corner);\n' +
      ' vec2 v=segment.xy+t*p.x+vec2(-t.y,t.x)*p.y;\n' +
      ' gl_Position=vec4((v/size*2.-1.)*vec2(1.,-1.),0.,1.);\n' +
      ' tint=color; widths=radii;\n' +
      '}',
  );
  compile(
    gl.FRAGMENT_SHADER,
    '#version 300 es\n' +
      'precision highp float;\n' +
      'in vec2 p; flat in vec3 tint; flat in float len; flat in vec2 widths;out vec4 frag;\n' +
      'void main(){\n' +
      ' float rad=widths.x< -1.5?widths.y*.42:abs(widths.x); float s=clamp(-p.x/max(len,.0001),0.,1.);\n' +
      ' vec2 residual=p+vec2(s*len,0.); float d2=dot(residual,residual);\n' +
      ' float glow=exp2(-5.8*d2/(widths.y*widths.y));\n' +
      ' float core=exp2(-1.45*d2/(rad*rad));\n' +
      ' float k=widths.x<0.?(widths.x< -1.5?core:glow):((core+.085*glow)*(1.-.92*s));\n' +
      ' vec3 rgb=tint*k;frag=vec4(rgb,max(rgb.r,max(rgb.g,rgb.b)));\n' +
      '}',
  );
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  viewport = gl.getUniformLocation(program, 'size');
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, stream.byteLength, gl.DYNAMIC_DRAW);
  for (const [i, n, offset] of [
    [0, 4, 0],
    [1, 3, 4],
    [2, 2, 7],
  ]) {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, n, gl.FLOAT, false, 36, offset * 4);
    gl.vertexAttribDivisor(i, 1);
  }
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE);
}
if (gl) createGL();
field.addEventListener('webglcontextlost', (e) => e.preventDefault());
field.addEventListener('webglcontextrestored', () => {
  createGL();
  resize();
});
function point(x, y, vx, vy, r, g, b, rad, halo) {
  stream[count++] = x;
  stream[count++] = y;
  stream[count++] = vx;
  stream[count++] = vy;
  stream[count++] = r;
  stream[count++] = g;
  stream[count++] = b;
  stream[count++] = rad;
  stream[count++] = halo;
}
function paint() {
  if (gl) {
    gl.viewport(0, 0, field.width, field.height);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(viewport, w, h);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, stream, 0, count);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count / 9);
  } else {
    ctx.setTransform(dp, 0, 0, dp, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (let i = 0; i < count; i += 9) {
      const x = stream[i],
        y = stream[i + 1],
        r = stream[i + 7];
      let m =
        'rgb(' +
        floor(stream[i + 4] * 255) +
        ',' +
        floor(stream[i + 5] * 255) +
        ',' +
        floor(stream[i + 6] * 255) +
        ')';
      if (r < 0) {
        let halo = ctx.createRadialGradient(x, y, 0, x, y, stream[i + 8]);
        const norm = max(0.00001, stream[i + 4], stream[i + 5], stream[i + 6]);
        const rgba = [stream[i + 4], stream[i + 5], stream[i + 6]]
          .map((x) => floor((x * 255) / norm))
          .join(',');
        halo.addColorStop(0, 'rgba(' + rgba + ',' + min(1, norm) + ')');
        halo.addColorStop(1, 'rgba(' + rgba + ',0)');
        ctx.fillStyle = halo;
        ctx.fillRect(x - stream[i + 8], y - stream[i + 8], 2 * stream[i + 8], 2 * stream[i + 8]);
      } else {
        ctx.strokeStyle = m;
        ctx.lineWidth = 1.35 * r;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x - stream[i + 2] - 0.05, y - stream[i + 3]);
        ctx.stroke();
      }
    }
  }
}
const colors = ['#50e4ed', '#b299ff', '#ffad69'];
for (let s = 0; s < 3; s++)
  for (let j = 0; j < 3; j++)
    for (let i = 0; i < 6; i++) {
      const a = (s * TAU) / 3 - 1.83 + i * 0.262 + j * 0.103,
        r = 17 - j * 4.7 - i * i * 0.179;
      $('mark').insertAdjacentHTML(
        'beforeend',
        '<circle stroke="none" fill="' +
          colors[s] +
          '" cx="' +
          (20 + cos(a) * r) +
          '" cy="' +
          (20 + sin(a) * r) +
          '" r="' +
          (1.79 - 0.172 * i - 0.122 * j) +
          '"/>',
      );
    }
function resize() {
  w = innerWidth;
  h = innerHeight;
  portrait = w / h < 0.94;
  dp = min(devicePixelRatio || 1, 1.7, Math.max(0.5, Math.sqrt(2600000 / (w * h))));
  unit = portrait ? min(w / 695, h / 1080) : min(w / 1390, h / 800);
  for (const el of [field, back]) {
    el.width = Math.round(w * dp);
    el.height = Math.round(h * dp);
  }
  bg.setTransform(dp, 0, 0, dp, 0, 0);
  let bytes = 834565;
  function uniform() {
    bytes = (Math.imul(bytes, 1664525) + 1013904223) >>> 0;
    return bytes / 4294967296;
  }
  for (let i = 0; i < min(5400, (w * h) / 665); i++) {
    const x = w * uniform(),
      y = h * uniform(),
      v = uniform(),
      r = 0.23 + uniform() ** 4 * 0.7;
    bg.beginPath();
    bg.arc(x, y, r, 0, TAU);
    bg.fillStyle = 'rgba(159,186,225,' + (0.06 + v * v * 0.42) + ')';
    bg.fill();
    if (v > 0.96 && r > 0.75) {
      const haze = bg.createRadialGradient(x, y, 0, x, y, 6);
      haze.addColorStop(0, '#839af51c');
      haze.addColorStop(1, '#839af500');
      bg.fillStyle = haze;
      bg.fillRect(x - 6, y - 6, 12, 12);
    }
  }
  dirty = true;
}
resize();
window.addEventListener('resize', resize);

// Moving, periodic spline spines. Lateral waves curl separate schools around each
// spine in depth. The same positions feed a GPU renderer and a 2D fallback.

const SAMPLES = 256,
  N = gl ? 11400 : 3650;
function makePool() {
  const palette = [
    [0.11, 0.19, 0.33],
    [0.4, 0.68, 0.92],
    [1, 0.97, 1],
  ];
  const birds = Array.from({ length: N }, (_, i) => {
    const kind = rand(),
      wing = floor(rand() * 9);
    const k = rand(),
      col = k < 0.5 ? 0 : 1;
    const rgb = palette[col].map((v, j) => mix(v, palette[col + 1][j], k * 2 - col));
    const big = kind > 0.969,
      fine = kind < 0.58;
    const spread = (rand() < 0.13 ? 2.35 : 1) * (fine ? 1.1 : 0.87);
    return {
      t: rand(),
      delta: 0.78 + rand() * 0.44,
      wave: rand() * TAU,
      freq: 0.6 + rand() * 0.67,
      off: normal() * spread,
      depth: normal() * spread,
      personal: rand(),
      wing,
      radius: big ? 1.05 + rand() * 0.8 : fine ? 0.32 + rand() * 0.38 : 0.58 + rand() * 0.56,
      lum:
        (big ? 0.85 + rand() * 0.6 : fine ? 0.14 + 0.37 * rand() : 0.42 + 0.5 * rand()) *
        (spread > 1.5 ? 0.58 : 1),
      tail: big ? 1.15 + rand() * 0.85 : rand() ** 2 * 0.9 + 0.09,
      r: rgb[0],
      g: rgb[1],
      b: rgb[2],
      big,
    };
  });

  return birds;
}
const pool = makePool();
function cloud(key, g) {
  return {
    key,
    g,
    path: new Array(15),
    birds: pool,
    pts: new Float32Array(30),
    spine: new Float32Array((SAMPLES + 1) * 8),
    time: 1.3 * g,
    power: 0,
    attack: 0,
    flash: 0,
    alpha: 1,
    screen: [0, 0],
    hit: [],
    choice: 0,
    flare: 0,
    units: [],
    x: 0,
    y: 0,
    r: 0,
    phase: g * 1.127,
  };
}
function cat(a, b, c, d, t) {
  return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
}
function spine(cl) {
  const { path, pts, spine: p, g, a, time: t } = cl,
    n = path.length;

  let cx = cl.x,
    cy = cl.y,
    size = cl.r / 230;
  cl.size = size;
  const rot = t * 0.22 + g * 1.37,
    tilt = sin(rot) * 0.5;
  for (let i = 0; i < n; i++) {
    const f = (TAU * i) / n;
    const twist = f + sin(f * 2 - t * 0.37) * 0.18;
    const radius =
      cl.r *
      (0.89 + 0.125 * sin(3 * f + t * 0.49 + g) + 0.102 * cos(2 * f + t * 0.69) + 0.1 * cl.flash);
    const x = radius * cos(twist),
      y = radius * sin(twist) * (0.7 + 0.11 * cos(rot)) + 0.16 * cl.r * sin(3 * f + rot * 2);
    pts[2 * i] = cx + x * cos(tilt) - y * sin(tilt);
    pts[2 * i + 1] = cy + x * sin(tilt) + y * cos(tilt);
  }
  for (let i = 0; i < SAMPLES; i++) {
    const k = (i / SAMPLES) * n,
      l = k | 0,
      r = k - l,
      j = i * 8;
    for (let m = 0; m < 2; m++)
      p[j + m] = cat(
        pts[((l + n - 1) % n) * 2 + m],
        pts[l * 2 + m],
        pts[((l + 1) % n) * 2 + m],
        pts[((l + 2) % n) * 2 + m],
        r,
      );
  }
  for (let i = 0; i < SAMPLES; i++) {
    const j = i * 8,
      f = (i / SAMPLES) * TAU,
      j1 = ((i + 1) % SAMPLES) * 8,
      j0 = ((i + SAMPLES - 1) % SAMPLES) * 8;
    const dx = p[j1] - p[j0],
      dy = p[j1 + 1] - p[j0 + 1];
    const d = max(3.6 * size, sqrt(dx * dx + dy * dy));
    p[j + 2] = dx / d;
    p[j + 3] = dy / d;
    const breath = sin(f * 3 - t * 0.57 + g * 1.6),
      tight = sin(f * 2 + t * 0.5);
    p[j + 4] = size * (30 + 13 * breath + 9 * tight);
    p[j + 5] = f * 3 - t * 0.9 + sin(f * 2 + t * 0.53) * 1.7;
    const u = 0.5 - 0.5 * cos(f + 0.28 * sin(t * 0.45));
    p[j + 6] = 0.52 + 0.48 * sqrt(u);
    p[j + 7] = 0.5 + 0.5 * sin(f * 2 + t * 0.6 + g * 3);
    cl.hit[i * 2] = p[j];
    cl.hit[i * 2 + 1] = p[j + 1];
  }
  p.copyWithin(SAMPLES * 8, 0, 8);
}
function flock(cl) {
  const { g, time: t, spine: p, size, alpha, flash, power, birds } = cl;
  const c = cl.rgb;
  const scale = clamp(size, 0.67, 1.65),
    brightness = (gl ? 1.36 : 1.65) * alpha * (0.85 + power * 0.42 + flash * 0.35);
  const ripple = cl.flare,
    strength = cursor.strength,
    reach = clamp(size * 152, 90, 260);
  const stretch = (tails * 0.12 + tails * tails * 29) * (1 + power * 0.36) * scale;
  const travel = t * 0.095,
    light = cl.choice;
  // Low frequency scattered light along the flight path.
  for (let i = 0; i < SAMPLES; i += 12) {
    const j = i * 8,
      m = p[j + 6] * brightness * (gl ? 0.031 : 0.04);
    point(p[j], p[j + 1], 0, 0, c[0] * m, c[1] * m, c[2] * m, -1, 145 * size + p[j + 4] * 2.4);
  }
  // A sparse set of luminous streamlines makes the collective turn legible.
  if (gl && tails > 0.03)
    for (let lane = 0; lane < cl.lanes; lane++) {
      let ox = 0,
        oy = 0;
      const phase = (lane % 9) * 2.4;
      const ds = (lane % 3) * 0.41 + 0.57;
      let start = floor((lane * 0.317 + t * (0.049 + 0.0015 * lane)) * SAMPLES);
      for (let i = 0; i < 122; i++) {
        const j = ((start + i) % SAMPLES) * 8,
          sp = p[j + 4],
          th = p[j + 5] + phase;
        const bend =
          sp * (sin(th) * ds + 0.25 * sin(0.73 * t + 2.12 * lane) + 0.24 * sin(1.3 * lane));
        const ahead = sp * (0.35 * cos(th) + 0.26 * cos(0.58 * t + lane));
        let x = p[j] + p[j + 2] * ahead - p[j + 3] * bend,
          y = p[j + 1] + p[j + 3] * ahead + p[j + 2] * bend;
        if (strength > 0.001) {
          const xx = x - cursor.x,
            yy = y - cursor.y,
            d = sqrt(xx * xx + yy * yy);
          if (d < reach) {
            const q = (1 - d / reach) ** 2 * strength;
            x += (xx * 0.95 - yy * 0.72) * q;
            y += (yy * 0.95 + xx * 0.72) * q;
          }
        }
        const dx = x - ox,
          dy = y - oy;
        const v =
          0.3 *
          brightness *
          density *
          p[j + 6] *
          sin((i / 122) * Math.PI) ** 2 *
          tails *
          (1 + 0.6 * cos(th));
        if (i > 0 && dx * dx + dy * dy < 440 * size * size)
          point(x, y, dx, dy, c[0] * v, c[1] * v, c[2] * v, -2, max(1.25, 1.32 * scale));
        ox = x;
        oy = y;
      }
    }
  const limit = cl.limit;
  for (let i = 0; i < limit; i++) {
    const b = birds[(i + cl.offset) % N];
    let u = b.t + travel * b.delta;
    u = (u - floor(u)) * SAMPLES;
    const k = u | 0,
      j = 8 * k,
      r = u - k;
    const dx = mix(p[j + 2], p[j + 10], r),
      dy = mix(p[j + 3], p[j + 11], r),
      th = p[j + 5] + b.wing * 2.4 + r * 0.074,
      spread = mix(p[j + 4], p[j + 12], r);
    const turn = sin(th),
      depth = cos(th),
      flutter = b.wave + t * b.freq;
    const arc = (b.wing % 3) * 0.41 + 0.57;
    const across =
      spread * (turn * arc + 0.48 * b.off + 0.2 * sin(flutter) + 0.12 * sin(flutter * 2.25));
    const fwd = spread * (0.44 * b.depth + 0.35 * depth + 0.31 * cos(flutter));
    let x = mix(p[j], p[j + 8], r) + dx * fwd - dy * across;
    let y = mix(p[j + 1], p[j + 9], r) + dy * fwd + dx * across;
    const fac = 0.91 + 0.28 * depth + 0.12 * b.depth;
    let tilt = depth * spread * 0.008 + cos(flutter) * 0.22;
    if (strength > 0.001) {
      const xx = x - cursor.x,
        yy = y - cursor.y,
        d2 = xx * xx + yy * yy;
      if (d2 < reach * reach) {
        const amt = (1 - sqrt(d2) / reach) ** 2 * strength;
        x += (xx * 0.95 - yy * 0.72) * amt;
        y += (yy * 0.95 + xx * 0.72) * amt;
        tilt += 0.45 * amt;
      }
    }
    let shine = 0;
    if (ripple > 0) {
      const dist = abs(u / SAMPLES - light);
      shine = exp(-(min(dist, 1 - dist) ** 2) * 520) * ripple;
    }
    const v =
      b.lum *
      brightness *
      p[j + 6] *
      (0.85 + 0.34 * sin(flutter * 2)) *
      max(0.35, fac) *
      (1 + shine * 1.8);
    const radius = max(0.32 / dp, b.radius * max(0.42, fac) * scale);
    const len = stretch * b.tail * (0.5 + b.personal) * fac;
    const vx = (dx - dy * tilt) * len,
      vy = (dy + dx * tilt) * len;
    point(
      x,
      y,
      vx,
      vy,
      (c[0] * b.b + b.r * 0.36) * v,
      (c[1] * b.b + b.r * 0.36) * v,
      (c[2] * b.b + b.r * 0.36) * v,
      radius,
      radius * (b.big ? 6.5 : 2.7),
    );
    if (b.big && b.personal > 0.73)
      point(x, y, 0, 0, v * 0.7, v * 0.7, v * 0.7, radius * 0.64, radius * 1.5);
  }
}
