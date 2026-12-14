import { GLSL_RIVER } from "./scene";

export const VERT = /* glsl */ `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

/* ------------------------------------------------------------------ */
/* Shared: noise, river geometry, terrain, sky, atmosphere              */
/* ------------------------------------------------------------------ */

const COMMON = /* glsl */ `
precision highp float;
uniform vec2 uRes;
uniform vec3 uCam;
uniform float uYaw;
uniform float uTanV;
uniform float uUvH;
${GLSL_RIVER}

const float PI = 3.14159265;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
// value noise in -1..1 with analytic derivatives
vec3 noised(vec2 x) {
  vec2 i = floor(x);
  vec2 f = fract(x);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  float k1 = b - a, k2 = c - a, k4 = a - b - c + d;
  return vec3(-1.0 + 2.0 * (a + k1 * u.x + k2 * u.y + k4 * u.x * u.y), 2.0 * du * (vec2(k1, k2) + k4 * u.yx));
}
const mat2 ROT = mat2(1.6, 1.2, -1.2, 1.6);
float fbm(vec2 p, int oct) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 10; i++) {
    if (i >= oct) break;
    s += a * noise(p);
    p = ROT * p;
    a *= 0.5;
  }
  return s;
}
// fbm whose fine detail is suppressed on steep slopes: carves gullies and
// sharp ridges the way water erosion does
float erosion(vec2 p, int oct) {
  float a = 0.0, b = 1.0;
  vec2 d = vec2(0.0);
  for (int i = 0; i < 10; i++) {
    if (i >= oct) break;
    vec3 n = noised(p);
    d += n.yz;
    a += b * n.x / (1.0 + dot(d, d));
    b *= 0.5;
    p = ROT * p;
  }
  return a;
}
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float hg(float c, float g) {
  float g2 = g * g;
  return (1.0 - g2) / (4.0 * PI * pow(1.0 + g2 - 2.0 * g * c, 1.5));
}

/* --- river ------------------------------------------------------------ */

float trunkX(float z) { return T_OFF + T_A * sin(z * T_F + T_PH); }
float branchX(float z, vec4 P) {
  float u = max(z - ZS, 0.0);
  return trunkX(z) + P.x * u * smoothstep(0.0, 22.0, u) + P.y * (1.0 + u * 0.012) * sin(P.z * u + P.w) * smoothstep(0.0, 30.0, u);
}
float trunkW(float z) { return T_W * (1.9 - 0.9 * smoothstep(0.0, ZS, z)); }
float branchW(float z, float w) { return mix(T_W, w, smoothstep(0.0, 25.0, max(z - ZS, 0.0))); }

// x: signed distance to the bank (negative inside water)
// y: signed offset across the channel (-1 .. 1)
// z: channel slope dx/dz
// w: channel half width
vec4 chan(vec2 p, vec4 P, float w, bool isTrunk) {
  float z = p.y;
  float c, d0, d1;
  if (isTrunk) {
    c = trunkX(z); d0 = trunkX(z - 0.5); d1 = trunkX(z + 0.5);
  } else {
    c = branchX(z, P); d0 = branchX(z - 0.5, P); d1 = branchX(z + 0.5, P);
  }
  float slope = d1 - d0;
  float off = (p.x - c) / sqrt(1.0 + slope * slope);
  return vec4(abs(off) - w, off / w, slope, w);
}
vec4 river(vec2 p) {
  vec4 best = vec4(1e5, 0.0, 0.0, 1.0);
  if (p.y < ZS) {
    best = chan(p, vec4(0.0), trunkW(p.y), true);
  } else {
    vec4 c;
    c = chan(p, B0, branchW(p.y, BW0), false); if (c.x < best.x) best = c;
    c = chan(p, B1, branchW(p.y, BW1), false); if (c.x < best.x) best = c;
    c = chan(p, B2, branchW(p.y, BW2), false); if (c.x < best.x) best = c;
    c = chan(p, B3, branchW(p.y, BW3), false); if (c.x < best.x) best = c;
  }
  return best;
}

/* --- terrain ------------------------------------------------------------ */

// bare ground. dn: distance to the nearest river bank (negative in water)
float ground(vec2 p, int oct, out float dn) {
  float z = p.y;
  dn = river(p).x;
  float hills = erosion(p * 0.03 + vec2(3.1, 1.7), oct) * 3.9 + 1.5;
  float mid = 0.0;
  if (z > 45.0) {
    float m = fbm(p * 0.017 + vec2(7.0, 2.0), min(oct, 6));
    mid = m * m * 23.0 * smoothstep(50.0, 190.0, z);
  }
  float mtn = 0.0;
  if (z > 160.0) {
    float r = erosion(p * 0.0068 + vec2(1.3, 9.1), oct) * 0.5 + 0.55;
    mtn = r * r * 46.0 * smoothstep(170.0, 470.0, z);
  }
  float h = hills + mid + mtn;
  float valley = 9.0 + z * 0.12;
  float c = smoothstep(0.0, valley, dn);
  c *= c;
  float land = mix(0.35, max(h, 0.35), c);
  return mix(-1.2, land, smoothstep(-1.2, 0.35, dn));
}

float forestMask(vec2 p, float g, float dn) {
  float m = smoothstep(0.5, 2.4, dn);                    // a clear strip along the banks
  m *= smoothstep(31.0, 20.0, g);                         // treeline on the high peaks
  m *= smoothstep(0.27, 0.42, fbm(p * 0.034 + vec2(11.0, 4.0), 3)); // clearings
  return m;
}

// spruce crowns on a jittered grid; crown: 1 at the tip, 0 at the rim
float canopy(vec2 p, out float crown, out float tid) {
  const float TS = 1.45;
  vec2 g = p / TS;
  vec2 i = floor(g);
  vec2 f = fract(g);
  float h = 0.0;
  crown = 0.0;
  tid = 0.0;
  for (int y = -1; y <= 1; y++)
  for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(float(x), float(y));
    vec2 r = hash22(i + o);
    vec2 c = (o + 0.12 + 0.76 * r - f) * TS;
    float d = length(c);
    float rad = 0.62 + 0.42 * r.y;
    float k = 1.0 - d / rad;
    if (k > 0.0) {
      float th = 2.3 + 2.7 * r.x;
      // tiers of branches give the cone a ragged spruce profile
      float tiers = 1.0 - 0.07 * smoothstep(0.3, 1.0, fract(k * (4.0 + 2.0 * r.y)));
      float ht = th * k * (0.82 + 0.18 * k) * tiers;
      if (ht > h) { h = ht; crown = k; tid = r.x * 7.0 + r.y; }
    }
  }
  return h;
}

float vegetation(vec2 p, float t, float g, float dn, out float crown, out float tid) {
  crown = 0.0;
  tid = 0.0;
  float m = forestMask(p, g, dn);
  if (m <= 0.0) return 0.0;
  float fade = 1.0 - smoothstep(170.0, 330.0, t);
  float far = 1.25 + 1.0 * noise(p * 0.75);
  float near = fade > 0.0 ? canopy(p, crown, tid) : 0.0;
  if (fade <= 0.0) crown = 0.5;
  return m * mix(far, near, fade);
}

float heightT(vec2 p, float t, int oct) {
  float dn;
  float g = ground(p, oct, dn);
  if (g <= 0.0) return g;
  float c, id;
  return g + vegetation(p, t, g, dn, c, id);
}

/* --- camera, sky, atmosphere --------------------------------------------- */

vec3 rayDir(vec2 frag) {
  vec2 uv = frag / uRes * 2.0 - 1.0;
  float aspect = uRes.x / uRes.y;
  vec3 d = normalize(vec3(uv.x * uTanV * aspect, (uv.y - uUvH) * uTanV, 1.0));
  float c = cos(uYaw), s = sin(uYaw);
  return vec3(d.x * c + d.z * s, d.y, -d.x * s + d.z * c);
}

const vec3 SUN_COL = vec3(1.0, 0.36, 0.1);

vec3 skyGlow(vec3 rd) {
  float y = rd.y;
  float h = max(y, 0.0);
  float s = dot(rd, SUN);
  float ang = acos(clamp(dot(normalize(rd.xz + 1e-5), normalize(SUN.xz)), -1.0, 1.0));
  float warm = exp(-ang * ang / 0.32);   // ~23 degrees either side of the sun
  float warmW = exp(-ang * ang / 1.6);   // broad
  // altitude gradient, deep navy at the zenith
  vec3 zen = vec3(0.005, 0.013, 0.045);
  vec3 midc = vec3(0.02, 0.04, 0.115);
  vec3 c = mix(midc, zen, smoothstep(0.02, 0.6, h));
  // a real sunset sky goes orange → rose → violet → navy, never through brown
  c = mix(c, vec3(0.085, 0.06, 0.17), exp(-h * 3.4) * 0.85);
  c = mix(c, mix(vec3(0.26, 0.08, 0.15), vec3(0.9, 0.27, 0.1), warm), exp(-h * mix(11.0, 7.5, warm)) * (0.55 + 0.4 * warmW));
  c = mix(c, mix(vec3(0.42, 0.15, 0.14), vec3(1.5, 0.52, 0.13), warm), exp(-h * mix(38.0, 22.0, warm)));
  c += vec3(1.3, 0.55, 0.16) * exp(-h * 90.0) * (0.15 + 0.85 * warm) * 0.6;
  // Mie forward scattering halo around the sun
  c += vec3(1.0, 0.44, 0.15) * hg(s, 0.78) * 0.2 * exp(-h * 2.5);
  if (y < 0.0) c = mix(c, vec3(0.028, 0.026, 0.04), smoothstep(0.0, 0.06, -y));
  return c;
}

vec3 skyBase(vec3 rd) {
  vec3 c = skyGlow(rd);
  if (rd.y < -0.002) return c;
  float s = dot(rd, SUN);
  c += vec3(1.0, 0.6, 0.3) * pow(max(s, 0.0), 1400.0) * 5.0;
  // sun disc (HDR; the bloom pass spreads it)
  c += vec3(1.0, 0.8, 0.55) * smoothstep(0.99986, 0.99993, s) * 40.0;
  return c;
}

// art direction: cloud banks frame the sides, the centre stays calm
float coverFor(vec3 rd) {
  float az = atan(rd.x, rd.z) - uYaw;
  float hf = atan(uTanV * uRes.x / uRes.y);
  float side = smoothstep(0.16, 0.95, abs(az / hf - 0.06));
  float lowBand = smoothstep(0.004, 0.02, rd.y) * smoothstep(0.1, 0.035, rd.y);
  float hi = smoothstep(0.9, 0.3, rd.y);
  return clamp(side * hi * 1.05 + lowBand * 0.5, 0.0, 1.0);
}

// screen uv (0..1) of a world direction, z < 0 when behind the camera
vec3 dirToUv(vec3 d) {
  float c = cos(uYaw), s = sin(uYaw);
  vec3 q = vec3(d.x * c - d.z * s, d.y, d.x * s + d.z * c);
  if (q.z <= 0.0) return vec3(0.0, 0.0, -1.0);
  float aspect = uRes.x / uRes.y;
  vec2 uv = vec2(q.x / q.z / (uTanV * aspect), q.y / q.z / uTanV + uUvH);
  return vec3(uv * 0.5 + 0.5, 1.0);
}

// haze takes the colour of the sky just above the horizon in that direction
vec3 hazeColor(vec3 rd) {
  return skyGlow(normalize(vec3(rd.x, max(rd.y, 0.0) * 0.5 + 0.018, rd.z))) * 0.92;
}

// exponential height fog integrated along the ray, with blue scattered first
// so distant ridges turn violet away from the sun and amber toward it
vec3 applyAtmos(vec3 col, vec3 ro, vec3 rd, float t) {
  const float a = 0.0024;
  const float b = 0.034;
  float k = rd.y * b;
  float base = a * exp(-ro.y * b);
  float od = abs(k) < 1e-5 ? base * t : base * (1.0 - exp(-t * k)) / k;
  vec3 tr = exp(-od * vec3(0.82, 1.0, 1.28));
  return col * tr + hazeColor(rd) * (1.0 - tr);
}
`;

/* ------------------------------------------------------------------ */
/* Pass 1 — terrain, forests and their reflections. Rendered once per    */
/* resize, in strips, into two float targets.                           */
/* ------------------------------------------------------------------ */

export const TERRAIN_FRAG = /* glsl */ `#version 300 es
${COMMON}
layout(location = 0) out vec4 oCol;
layout(location = 1) out vec4 oPos;

const float TMAX = 1100.0;
const float ENVELOPE = 6.2; // tallest tree + margin

int octFor(float t) { return int(mix(9.0, 5.0, smoothstep(20.0, 420.0, t))); }

vec3 normalAt(vec2 p, float t, int o) {
  float e = 0.018 + 0.0016 * t;
  float hx = heightT(p + vec2(e, 0.0), t, o) - heightT(p - vec2(e, 0.0), t, o);
  float hz = heightT(p + vec2(0.0, e), t, o) - heightT(p - vec2(0.0, e), t, o);
  return normalize(vec3(-hx, 2.0 * e, -hz));
}

float shadow(vec3 ro, float tc) {
  float res = 1.0;
  float t = 0.1;
  for (int i = 0; i < 80; i++) {
    vec3 p = ro + SUN * t;
    float dn;
    float g = ground(p.xz, 4, dn);
    float h = max(g, 0.0);
    if (t < 16.0 && g > 0.0) {
      float c, id;
      h += vegetation(p.xz, tc, g, dn, c, id);
    }
    float d = p.y - h;
    res = min(res, 7.0 * d / t);
    if (res < 0.0 || t > 320.0) break;
    t += clamp(d * 0.5, 0.08 + t * 0.02, 1.5 + t * 0.12);
  }
  return clamp(res, 0.0, 1.0);
}

float terrainAO(vec3 p) {
  float occ = 0.0;
  for (int i = 1; i <= 5; i++) {
    float r = 0.55 * float(i * i);
    float ang = float(i) * 2.39996;
    vec2 off = vec2(cos(ang), sin(ang)) * r;
    float dn;
    float h = max(ground(p.xz + off, 4, dn), 0.0);
    occ += max(h - p.y, 0.0) / r;
  }
  return clamp(1.0 - occ * 0.16, 0.3, 1.0);
}

// march a ray against ground + forest; returns t or -1
float march(vec3 ro, vec3 rd, float tStart, float tEnd, float tBase, int maxSteps, float ceilY) {
  float t = tStart;
  float lt = t;
  bool hit = false;
  for (int i = 0; i < 520; i++) {
    if (i >= maxSteps) break;
    vec3 p = ro + rd * t;
    if (p.y > ceilY && rd.y > 0.0) break;
    float tc = tBase + t;
    int o = octFor(tc);
    float dn;
    float g = ground(p.xz, o, dn);
    float gy = max(g, 0.0);
    float dh0 = p.y - gy;
    float step;
    if (dh0 > ENVELOPE) {
      step = 0.42 * (dh0 - ENVELOPE + 0.4);
    } else {
      float c, id;
      float hv = g > 0.0 ? vegetation(p.xz, tc, g, dn, c, id) : 0.0;
      float dh = p.y - gy - hv;
      if (dh < 0.0011 * tc) { hit = true; break; }
      step = (hv > 0.0 ? 0.24 : 0.4) * dh;
    }
    lt = t;
    t += max(step, 0.0035 * tc + 0.012);
    if (t > tEnd) break;
  }
  if (!hit) return -1.0;
  float a = lt, b = t;
  for (int i = 0; i < 8; i++) {
    float m = 0.5 * (a + b);
    vec3 p = ro + rd * m;
    float tc = tBase + m;
    if (p.y - max(heightT(p.xz, tc, octFor(tc)), 0.0) < 0.0) b = m; else a = m;
  }
  return b;
}

// full shading of a land or forest point; returns HDR colour before haze
vec3 shadeLand(vec3 p, vec3 rd, float t, bool cheap) {
  int o = octFor(t);
  float dn;
  float g = ground(p.xz, o, dn);
  float crown = 0.0, tid = 0.0;
  float hv = g > 0.0 ? vegetation(p.xz, t, g, dn, crown, tid) : 0.0;
  vec3 n = normalAt(p.xz, t, cheap ? max(o - 2, 4) : o + 1);
  float isTree = smoothstep(0.08, 0.35, hv);

  // needle clumps: fine bump on the crowns close to the camera
  if (!cheap) {
    float k = isTree * (1.0 - smoothstep(15.0, 90.0, t));
    if (k > 0.0) {
      vec2 q = p.xz * 7.0 + p.y * 3.0;
      float b0 = noise(q), bx = noise(q + vec2(0.2, 0.0)), bz = noise(q + vec2(0.0, 0.2));
      n = normalize(n + k * vec3(b0 - bx, 0.0, b0 - bz) * 2.2);
    }
  }

  // albedo
  float v = fract(sin(tid * 12.9898) * 43758.5);
  vec3 needles = mix(vec3(0.014, 0.026, 0.02), vec3(0.03, 0.042, 0.024), v);
  needles = mix(needles, vec3(0.035, 0.03, 0.02), step(0.86, v) * 0.6); // a few rust-brown trees
  needles *= 0.75 + 0.5 * noise(p.xz * 5.0 + p.y);
  float slope = 1.0 - n.y;
  float strata = fbm(vec2(p.x * 0.35, p.y * 2.4 + p.z * 0.2), 3);
  vec3 rock = vec3(0.07, 0.064, 0.06) * (0.65 + 0.7 * strata);
  vec3 soil = mix(vec3(0.03, 0.026, 0.018), vec3(0.055, 0.05, 0.032), noise(p.xz * 1.3));
  vec3 alb = mix(soil, rock, smoothstep(0.38, 0.7, slope));
  alb = mix(alb, vec3(0.014, 0.012, 0.012), smoothstep(1.6, 0.15, dn)); // wet banks
  alb = mix(alb, needles, isTree);

  // light
  float dif = max(dot(n, SUN), 0.0);
  float VdotL = dot(rd, SUN);
  float sh = cheap ? 0.45 : shadow(p + n * 0.12, t);
  float ao = cheap ? 0.7 : terrainAO(p);
  float canopyAO = mix(1.0, mix(0.22, 1.0, smoothstep(0.0, 3.2, hv) * (0.55 + 0.45 * crown)), step(0.05, hv + 0.01) * smoothstep(0.0, 0.3, forestMask(p.xz, g, dn)));
  ao *= canopyAO;

  vec3 sunC = SUN_COL * 3.4;
  vec3 skyUp = vec3(0.045, 0.075, 0.17);
  vec3 skyHor = vec3(0.16, 0.08, 0.06);
  vec3 amb = mix(skyHor, skyUp, 0.5 + 0.5 * n.y) * 1.25;
  float rim = pow(1.0 - max(dot(n, -rd), 0.0), 3.0) * pow(max(VdotL, 0.0), 2.0);
  float trans = isTree * pow(max(VdotL, 0.0), 5.0) * (1.0 - 0.6 * crown);

  vec3 lin = sunC * dif * sh;
  lin += amb * ao;
  lin += sunC * (rim * 1.6 + trans * 0.7) * sh;
  // bounce light from the bright water onto the banks and the lower trees
  lin += vec3(1.0, 0.32, 0.07) * 0.75 * exp(-max(dn, 0.0) * 0.55) * smoothstep(4.0, 0.0, p.y) * (0.4 + 0.6 * ao);
  return alb * lin;
}

void main() {
  vec3 ro = uCam;
  vec3 rd = rayDir(gl_FragCoord.xy);

  float t = march(ro, rd, 0.5, TMAX, 0.0, 520, 120.0);
  if (t < 0.0) {
    oCol = vec4(0.0, 0.0, 0.0, 1.0);
    oPos = vec4(0.0, 0.0, 0.0, TMAX);
    return;
  }
  vec3 p = ro + rd * t;
  float dn;
  float g = ground(p.xz, octFor(t), dn);

  if (g <= 0.0) {
    // water: precompute what the calm surface reflects of the hills and trees.
    // the sky part of the reflection is shaded every frame in the composite pass.
    vec3 rr = vec3(rd.x, -rd.y, rd.z);
    vec3 wo = vec3(p.x, 0.02, p.z);
    float tr = march(wo, rr, 0.25, 520.0, t, 240, 75.0);
    vec3 rc = vec3(0.0);
    float hitR = 0.0;
    if (tr > 0.0) {
      vec3 q = wo + rr * tr;
      rc = applyAtmos(shadeLand(q, rr, t + tr, true), wo, rr, tr);
      hitR = 1.0;
    }
    oCol = vec4(rc, 0.5);
    oPos = vec4(p.x, hitR, p.z, t);
    return;
  }

  vec3 col = shadeLand(p, rd, t, false);
  col = applyAtmos(col, ro, rd, t);
  oCol = vec4(col, 0.0);
  oPos = vec4(p, t);
}
`;

/* ------------------------------------------------------------------ */
/* Pass 2 — every frame: sky, clouds, water, mist. Output is HDR; alpha  */
/* carries the light-shaft mask.                                         */
/* ------------------------------------------------------------------ */

export const COMPOSITE_FRAG = /* glsl */ `#version 300 es
${COMMON}
uniform sampler2D uColTex;
uniform sampler2D uPosTex;
uniform sampler2D uCloudTex;
uniform float uTime;
uniform float uFlow;
out vec4 oFrag;

vec4 cirrus(vec3 ro, vec3 rd) {
  if (rd.y < 0.01) return vec4(0.0);
  float dist = (950.0 - ro.y) / rd.y;
  vec2 w = (ro.xz + rd.xz * dist) * 0.0009;
  w = mat2(0.92, 0.38, -0.38, 0.92) * w;
  float n = fbm(vec2(w.x, w.y * 4.5) + vec2(uTime * 0.0015, 0.0), 5);
  float a = smoothstep(0.55, 0.82, n) * 0.14 * smoothstep(0.01, 0.12, rd.y) * exp(-dist * 0.00007) * (0.25 + 0.75 * coverFor(rd));
  float s = max(dot(rd, SUN), 0.0);
  vec3 col = SUN_COL * (0.28 + 1.5 * pow(s, 5.0)) + vec3(0.05, 0.05, 0.11);
  return vec4(col, a);
}

vec3 waterCol(vec3 p, vec3 rd, float t, ivec2 ip, vec3 ownRefl, float ownHit) {
  vec4 rv = river(p.xz);
  float acr = clamp(rv.y, -1.0, 1.0);
  vec2 fdir = normalize(vec2(rv.z, 1.0));
  vec2 fper = vec2(fdir.y, -fdir.x);
  vec2 q = vec2(dot(p.xz, fper), dot(p.xz, fdir));
  float time = uTime * uFlow;
  float lod = smoothstep(20.0, 280.0, t);

  // surface: wind ripples (rotated per octave so they don't line up) riding on a
  // slow swell that the current carries downstream
  vec2 grad = vec2(0.0);
  float a = 1.0, fr = 0.35;
  float foot = t * 2.0 * uTanV / uRes.y; // world size of one pixel here
  for (int i = 0; i < 6; i++) {
    float an = float(i) * 1.13;
    mat2 R2 = mat2(cos(an), -sin(an), sin(an), cos(an));
    vec2 uvw = R2 * vec2(q.x, q.y - time * (0.9 + 0.35 * float(i))) * fr * vec2(1.0, 0.7);
    vec3 n = noised(uvw + float(i) * 7.31);
    // ripples smaller than a pixel would only alias into speckle
    float keep = 1.0 - smoothstep(0.12, 0.35, fr * foot);
    grad += (transpose(R2) * (n.yz * vec2(1.0, 0.7))) * fr * a * keep;
    a *= 0.52;
    fr *= 1.95;
  }
  grad *= 0.11;
  vec3 nW = normalize(vec3(-(grad.x * fper.x + grad.y * fdir.x), 1.0, -(grad.x * fper.y + grad.y * fdir.y)));

  float cosv = clamp(dot(-rd, nW), 0.0, 1.0);
  float F = 0.02 + 0.98 * pow(1.0 - cosv, 5.0);
  vec3 r = reflect(rd, nW);
  r.y = max(r.y, 0.002);

  // sky + clouds in the reflection (the sun itself only as glints, below)
  // the surface is never a perfect mirror: blend in a rougher reflection that
  // leans toward the bright horizon, which is what makes rivers glow at dusk
  vec3 rr = normalize(vec3(r.x, 0.03 + max(r.y, 0.0) * 0.04, r.z));
  vec3 sky = min(mix(skyGlow(r), skyGlow(rr), 0.75), vec3(2.2));
  vec3 ruv = dirToUv(r);
  if (ruv.z > 0.0 && ruv.x > 0.0 && ruv.x < 1.0 && ruv.y > 0.0 && ruv.y < 1.0) {
    vec4 cl = texture(uCloudTex, ruv.xy);
    sky = sky * (1.0 - cl.a) + cl.rgb;
  }
  // hills and trees in the reflection, from the static pass, displaced by the waves
  vec2 off = vec2(nW.x, -nW.z) * uRes.y * 0.06 / (1.0 + t * 0.03);
  ivec2 ip2 = clamp(ip + ivec2(off), ivec2(0), ivec2(uRes) - 1);
  vec4 c2 = texelFetch(uColTex, ip2, 0);
  vec4 p2 = texelFetch(uPosTex, ip2, 0);
  bool ok = abs(c2.a - 0.5) < 0.1;
  vec3 tR = ok ? c2.rgb : ownRefl;
  float hitR = ok ? p2.y : ownHit;
  // reflected trees stay crisp along the banks; out in the open river the
  // distant hills only tint the water, so it keeps one even brightness
  float bank = 1.0 - smoothstep(0.4, 3.5, -rv.x);
  float hitW = hitR * mix(0.22, 0.8, bank);
  vec3 refl = mix(sky, tR, hitW);

  // the water itself is dark: a little silt scattering the low sun, nothing more
  float center = 1.0 - acr * acr;
  float silt = fbm(vec2(q.x * 0.3, (q.y - time * 0.7) * 0.05), 3);
  vec3 bodyC = vec3(0.009, 0.011, 0.012) + vec3(0.05, 0.018, 0.006) * (0.4 + 0.6 * silt) * center;

  // a calm river from above is mostly a mirror of the sky
  float R = clamp(0.62 + F * 0.6, 0.0, 0.96);
  vec3 col = mix(bodyC, refl, R);
  // ripple troughs catch less sky
  col *= 0.92 + 0.16 * clamp(0.5 + dot(nW.xz, -normalize(SUN.xz)) * 12.0, 0.0, 1.0);

  // sun glitter on the tilted facets
  float sr = max(dot(r, SUN), 0.0);
  // (glints break up on tiny ripples instead of forming one mirror blob)
  float spark = noise(vec2(q.x * 6.0, (q.y - time * 3.0) * 2.2)) * noise(vec2(q.x * 3.1 + 5.0, (q.y - time * 2.0) * 4.3));
  spark = smoothstep(0.32, 0.62, spark);
  col += vec3(1.0, 0.62, 0.32) * min(pow(sr, 600.0) * 26.0, 6.0) * spark * (1.0 - 0.6 * lod) * (1.0 - hitW);
  col += SUN_COL * pow(sr, 40.0) * 0.2 * (0.4 + spark) * (1.0 - hitW);
  // the broad sun path: countless ripples each throwing back a bit of the low sun
  float toward = pow(max(dot(normalize(rd.xz), normalize(SUN.xz)), 0.0), 2.0);
  col += SUN_COL * 0.5 * (0.35 + 0.65 * toward) * (0.55 + 0.9 * spark) * (1.0 - 0.5 * hitW);
  // shallows: the edge of the water darkens into the wet bank
  float depth = -rv.x;
  col = mix(vec3(0.012, 0.01, 0.009), col, smoothstep(0.0, 0.7, depth));
  return col;
}

// ground mist settling in the valleys, drifting slowly
vec3 applyMist(vec3 col, vec3 p, vec3 rd, float t) {
  const float Hs = 3.4;
  const float D = 0.008;
  float y0 = uCam.y;
  float y1 = max(p.y, 0.0);
  float dy = y1 - y0;
  float od = abs(dy) < 0.02 ? D * exp(-y0 / Hs) * t : D * Hs * t / dy * (exp(-y0 / Hs) - exp(-y1 / Hs));
  vec2 m = p.xz * 0.022 + vec2(uTime * 0.009, uTime * 0.004);
  float n = fbm(m + fbm(m * 1.7 + 2.0, 3) * 0.9, 4);
  od *= 0.2 + 1.7 * smoothstep(0.34, 0.74, n);
  float dn = river(p.xz).x;
  od *= mix(0.35, 1.0, smoothstep(-0.5, 2.0, dn)) * smoothstep(20.0, 110.0, t);
  float amt = 1.0 - exp(-od);
  vec3 mc = vec3(0.05, 0.065, 0.12) + SUN_COL * hg(dot(rd, SUN), 0.72) * 0.45;
  mc += vec3(0.9, 0.26, 0.05) * 0.12 * exp(-max(dn, 0.0) * 0.18);
  return mix(col, mc, amt);
}

void main() {
  ivec2 ip = ivec2(gl_FragCoord.xy);
  vec4 ct = texelFetch(uColTex, ip, 0);
  vec4 pt = texelFetch(uPosTex, ip, 0);
  vec3 rd = rayDir(gl_FragCoord.xy);
  float t = pt.w;

  vec3 col;
  float shafts = 0.0;
  if (ct.a > 0.75) {
    vec3 sky = skyBase(rd);
    vec4 ci = cirrus(uCam, rd);
    col = mix(sky, ci.rgb, ci.a);
    vec4 cu = texture(uCloudTex, gl_FragCoord.xy / uRes);
    col = col * (1.0 - cu.a) + cu.rgb;
    shafts = clamp(lum(sky) - 0.3, 0.0, 1.6) * (1.0 - cu.a) * (1.0 - 0.5 * ci.a);
  } else {
    vec3 p;
    if (ct.a > 0.25) {
      p = vec3(pt.x, 0.0, pt.z);
      col = waterCol(p, rd, t, ip, ct.rgb, pt.y);
      col = applyAtmos(col, uCam, rd, t);
    } else {
      p = pt.xyz;
      col = ct.rgb;
    }
    col = applyMist(col, p, rd, t);
  }
  oFrag = vec4(col, shafts);
}
`;

/* ------------------------------------------------------------------ */
/* Post: bloom, light shafts, filmic tone mapping                        */
/* ------------------------------------------------------------------ */

export const DOWN_FRAG = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uTexel;
uniform vec2 uDst;
uniform float uThreshold;
out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy / uDst;
  vec4 c = texture(uSrc, uv + uTexel * vec2(-1.0, -1.0));
  c += texture(uSrc, uv + uTexel * vec2(1.0, -1.0));
  c += texture(uSrc, uv + uTexel * vec2(-1.0, 1.0));
  c += texture(uSrc, uv + uTexel * vec2(1.0, 1.0));
  c *= 0.25;
  if (uThreshold > 0.0) {
    float br = max(c.r, max(c.g, c.b));
    float knee = 0.6;
    float soft = clamp(br - uThreshold + knee, 0.0, 2.0 * knee);
    soft = soft * soft / (4.0 * knee + 1e-4);
    c.rgb *= max(soft, br - uThreshold) / max(br, 1e-4);
  }
  o = c;
}
`;

export const BLUR_FRAG = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uDir;
uniform vec2 uDst;
out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy / uDst;
  vec4 c = texture(uSrc, uv) * 0.2270270270;
  c += (texture(uSrc, uv + uDir * 1.3846153846) + texture(uSrc, uv - uDir * 1.3846153846)) * 0.3162162162;
  c += (texture(uSrc, uv + uDir * 3.2307692308) + texture(uSrc, uv - uDir * 3.2307692308)) * 0.0702702703;
  o = c;
}
`;

export const RAYS_FRAG = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uSun;
uniform vec2 uDst;
out vec4 o;
float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  vec2 uv = gl_FragCoord.xy / uDst;
  const int N = 56;
  vec2 delta = (uv - uSun) * (0.9 / float(N));
  vec2 q = uv - delta * h(gl_FragCoord.xy);
  float illum = 1.0;
  float sum = 0.0;
  for (int i = 0; i < N; i++) {
    q -= delta;
    sum += texture(uSrc, q).a * illum;
    illum *= 0.962;
  }
  o = vec4(vec3(sum / float(N)), 1.0);
}
`;

export const FINAL_FRAG = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uScene;
uniform sampler2D uBloomA;
uniform sampler2D uBloomB;
uniform sampler2D uRays;
uniform vec2 uDst;
uniform float uExposure;
uniform float uTime;
uniform float uRayAmt;
uniform vec2 uSun;
uniform sampler2D uColTex;  // terrain pass: alpha 0.5 marks water
uniform float uHighlight;   // 0..1, paints the visible river in brand orange
out vec4 o;

float isWater(ivec2 q) {
  q = clamp(q, ivec2(0), ivec2(uDst) - 1);
  return abs(texelFetch(uColTex, q, 0).a - 0.5) < 0.1 ? 1.0 : 0.0;
}

// soft coverage of the water around this pixel (smooths the stair-stepped edge
// and drops slivers glimpsed between single trees)
float waterSoft(vec2 fc, float r) {
  float acc = 0.0, wsum = 0.0;
  for (int y = -2; y <= 2; y++)
  for (int x = -2; x <= 2; x++) {
    vec2 o = vec2(float(x), float(y));
    float w = exp(-dot(o, o) * 0.35);
    acc += isWater(ivec2(fc + o * r)) * w;
    wsum += w;
  }
  return acc / wsum;
}

// ACES (Stephen Hill's fit)
vec3 rrt(vec3 v) {
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}
const mat3 ACES_IN = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
const mat3 ACES_OUT = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));

float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

// lo-fi lens: soft focus with chromatic fringing toward the edges
vec3 lens(vec2 uv) {
  vec2 px = 1.0 / uDst;
  vec2 d = uv - 0.5;
  vec2 ca = d * dot(d, d) * 0.035 + d * 0.0035;
  vec3 c = vec3(0.0);
  const vec2 K[6] = vec2[6](vec2(1.0, 0.0), vec2(-0.5, 0.87), vec2(-0.5, -0.87), vec2(-1.0, 0.0), vec2(0.5, 0.87), vec2(0.5, -0.87));
  for (int i = 0; i < 6; i++) {
    vec2 o = K[i] * px * 1.4;
    c.r += texture(uScene, uv + o + ca).r;
    c.g += texture(uScene, uv + o).g;
    c.b += texture(uScene, uv + o - ca).b;
  }
  return c / 6.0;
}

void main() {
  vec2 uv = gl_FragCoord.xy / uDst;
  vec3 c = mix(texture(uScene, uv).rgb, lens(uv), 0.75);
  // generous halation: highlights bleed into everything around them
  c += texture(uBloomA, uv).rgb * 0.55;
  c += texture(uBloomB, uv).rgb * 0.85;
  float above = smoothstep(-0.16, 0.04, uv.y - uSun.y);
  c += vec3(1.0, 0.44, 0.15) * texture(uRays, uv).r * uRayAmt * mix(0.25, 1.0, above);

  c *= uExposure;
  c = clamp(ACES_OUT * rrt(ACES_IN * c), 0.0, 1.0);

  // grade: cool, deep shadows and warm highlights
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(c, c * vec3(0.9, 0.98, 1.12), (1.0 - smoothstep(0.0, 0.3, l)) * 0.5);
  c = mix(vec3(l), c, 1.1);
  c = c * c * (3.0 - 2.0 * c) * 0.22 + c * 0.78;
  c = pow(max(c, 0.0), vec3(1.0 / 2.2));

  if (uHighlight > 0.001) {
    float r = max(1.0, uDst.y / 420.0);
    float m = smoothstep(0.38, 0.72, waterSoft(gl_FragCoord.xy, r));
    float halo = waterSoft(gl_FragCoord.xy, r * 3.2);
    vec3 orange = mix(vec3(1.0, 0.34, 0.1), vec3(1.0, 0.62, 0.3), smoothstep(0.1, 0.6, uv.y));
    // keep a little of the water's own shimmer under the colour
    float wl = dot(c, vec3(0.299, 0.587, 0.114));
    orange *= 0.82 + 0.45 * smoothstep(0.15, 0.75, wl);
    c = mix(c, orange, m * uHighlight * 0.9);
    c += vec3(1.0, 0.42, 0.12) * halo * (1.0 - m) * uHighlight * 0.35;
  }

  // faded film stock: lifted blacks, rolled-off whites
  c = c * 0.9 + vec3(0.05, 0.04, 0.055);

  vec2 cuv = uv * 2.0 - 1.0;
  float v = smoothstep(1.6, 0.25, length(cuv * vec2(0.85, 1.0)));
  c *= mix(0.6, 1.0, v);

  // heavy grain, re-rolled at 24 fps, strongest in the mid-tones
  float fr = floor(uTime * 24.0);
  vec2 gp = gl_FragCoord.xy + vec2(fr * 17.0, fr * 29.0);
  float g = (h(gp) + h(gp + 0.37) + h(gp + 0.71)) / 3.0 - 0.5;
  float lum2 = dot(c, vec3(0.299, 0.587, 0.114));
  c += g * (0.13 + 0.12 * (1.0 - abs(lum2 * 2.0 - 1.0)));
  c += (vec3(h(gp + 3.1), h(gp + 5.3), h(gp + 7.7)) - 0.5) * 0.035; // colour noise
  o = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`;

/* ------------------------------------------------------------------ */
/* Clouds — ray-marched cumulus layer at half resolution. Refreshed a    */
/* slice per frame: the clouds drift slowly enough that it never shows.  */
/* Output is premultiplied: rgb = in-scattered light, a = coverage.      */
/* ------------------------------------------------------------------ */

export const CLOUD_FRAG = /* glsl */ `#version 300 es
${COMMON}
uniform float uTime;
out vec4 o;

const float CB = 240.0;
const float CT = 480.0;

float field(vec2 xz, int oct) {
  vec2 q = xz * 0.0024 + vec2(uTime * 0.0017, uTime * 0.0004);
  vec2 wp = vec2(fbm(q * 0.5 + 2.0, 3), fbm(q * 0.5 + 6.7, 3));
  return fbm(q + wp * 1.1, oct);
}

// heightfield cumulus: flat bases, towers where the field is dense,
// lumpy sides from noise that varies with altitude
float dens(vec3 p, float th, int oct) {
  float h = (p.y - CB) / (CT - CB);
  if (h < 0.0 || h > 1.0) return 0.0;
  float d = field(p.xz, oct);
  float ex = (d - th) * 5.5;
  ex -= (noise(p.xz * 0.019 + p.y * 0.023) - 0.5) * 0.6;
  // fine billows on the surface of the towers
  ex -= (noise(p.xz * 0.06 - p.y * 0.05 + 3.0) - 0.5) * 0.28;
  float v = ex - h * h * 2.4 - h * 0.4;
  return clamp(v * 3.2, 0.0, 1.0) * smoothstep(0.0, 0.05, h);
}

void main() {
  vec3 ro = uCam;
  vec3 rd = rayDir(gl_FragCoord.xy);
  if (rd.y < 0.004) { o = vec4(0.0); return; }
  float cover = coverFor(rd);
  if (cover < 0.02) { o = vec4(0.0); return; }
  float th = mix(1.0, 0.43, cover);

  float t0 = (CB - ro.y) / rd.y;
  float t1 = (CT - ro.y) / rd.y;
  const int N = 30;
  float dt = (t1 - t0) / float(N);
  float j = hash12(gl_FragCoord.xy + fract(uTime) * 17.0);

  float s = dot(rd, SUN);
  float phase = (mix(hg(s, 0.62), hg(s, -0.2), 0.3)) * 4.0 * PI;
  vec3 sunC = vec3(1.0, 0.3, 0.07) * 2.1;
  vec3 amb = vec3(0.04, 0.05, 0.11);

  float T = 1.0;
  vec3 L = vec3(0.0);
  for (int i = 0; i < N; i++) {
    vec3 pos = ro + rd * (t0 + (float(i) + j) * dt);
    float den = dens(pos, th, 6);
    if (den > 0.004) {
      float od = 0.0;
      float ls = 16.0;
      vec3 lp = pos;
      for (int k = 0; k < 4; k++) {
        lp += SUN * ls;
        od += dens(lp, th, 3) * ls;
        ls *= 1.9;
      }
      float beer = exp(-od * 0.02);
      float powder = 1.0 - exp(-den * 2.0);
      float hgt = (pos.y - CB) / (CT - CB);
      vec3 S = sunC * beer * (min(phase, 5.0) * 0.32 + 0.16) * (0.35 + 0.65 * powder);
      S += amb * (0.35 + 0.65 * hgt);
      // warm light bounced up from the glowing land and haze below
      S += vec3(0.35, 0.1, 0.03) * (1.0 - hgt) * 0.35;
      float Tr = exp(-den * 0.035 * dt);
      L += T * S * (1.0 - Tr);
      T *= Tr;
      if (T < 0.03) break;
    }
  }
  float a = 1.0 - T;
  float fade = exp(-t0 * 0.00019);
  L = L * fade + hazeColor(rd) * a * (1.0 - fade);
  o = vec4(L, a * mix(0.55, 1.0, fade));
}
`;
