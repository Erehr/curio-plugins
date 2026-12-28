// What the graphics card runs. The order of the steps and much of the math in `DEVELOP` follow LightCraft (Apache 2.0, see README.md), simplified and in GLSL.
const HEAD = `#version 300 es
precision highp float;
precision highp int;
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
const float GREY = 0.18;
// light in stops from middle grey; the little added keeps black from going on forever
float stops(vec3 c) { return log2((max(dot(c, LUMA), 0.0) + 0.0006) / GREY); }
`

/** Stops and the smallest channel of the picture in small, with the square of the first. */
export const MEASURE = `${HEAD}
uniform sampler2D source;
uniform vec2 size;
out vec4 result;
void main() {
  vec3 c = texture(source, gl_FragCoord.xy / size).rgb;
  float l = stops(c);
  result = vec4(l, l * l, min(c.r, min(c.g, c.b)), 1.0);
}`

/** The smallest of the third channel around, along one direction. */
export const LOWEST = `${HEAD}
uniform sampler2D from;
uniform vec2 along;
uniform int reach;
out vec4 result;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy), end = textureSize(from, 0) - 1;
  result = texelFetch(from, at, 0);
  for (int i = -reach; i <= reach; i++) result.b = min(result.b, texelFetch(from, clamp(at + ivec2(along) * i, ivec2(0), end), 0).b);
}`

export const BLUR = `${HEAD}
uniform sampler2D from;
uniform vec2 along;
uniform float sigma;
out vec4 result;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy), end = textureSize(from, 0) - 1;
  int reach = int(ceil(sigma * 2.5));
  vec4 sum = vec4(0.0);
  float total = 0.0;
  for (int i = -reach; i <= reach; i++) {
    float w = exp(-0.5 * float(i * i) / (sigma * sigma));
    sum += w * texelFetch(from, clamp(at + ivec2(along) * i, ivec2(0), end), 0);
    total += w;
  }
  result = sum / total;
}`

/** From means and mean squares: what each pixel's stops are multiplied by and added to, to give those of its surroundings with the edges kept (a guided filter). */
export const FIT = `${HEAD}
uniform sampler2D means;
uniform float even;
out vec4 result;
void main() {
  vec4 m = texelFetch(means, ivec2(gl_FragCoord.xy), 0);
  float spread = max(m.g - m.r * m.r, 0.0);
  float a = spread / (spread + even);
  result = vec4(a, m.r * (1.0 - a), m.b, 1.0);
}`

/** The picture in small. */
export const COPY = `${HEAD}
uniform sampler2D source;
uniform vec2 size;
out vec4 result;
void main() { result = texture(source, gl_FragCoord.xy / size); }`

/** Puts two fits into one texture. */
export const JOIN = `${HEAD}
uniform sampler2D one;
uniform sampler2D two;
out vec4 result;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  result = vec4(texelFetch(one, at, 0).rg, texelFetch(two, at, 0).rg);
}`

export const DEVELOP = `${HEAD}
uniform sampler2D source;
uniform sampler2D fits;
uniform sampler2D haze;
uniform sampler2D curves;
uniform vec2 sourceSize;
// from the canvas to the result, in its pixels, and from the result to the source, in the source's
uniform vec2 origin;
uniform float zoom;
uniform vec2 resultSize;
uniform mat3 toSource;
uniform float height;
uniform bool upsideDown;
// how many of the source's pixels one drawn covers
uniform float step1;

uniform vec3 balance;
uniform float gain;
uniform float highlights;
uniform float shadows;
uniform bool toned;
uniform bool channels;
uniform float clarity;
uniform float textured;
uniform float textureReach;
uniform float dehaze;
uniform vec3 air;
uniform float sharpen;
uniform float quietLight;
uniform float quietColor;
uniform float vibrance;
uniform float saturation;
uniform bool grey;
uniform bool mixed;
uniform float mixHue[8];
uniform float mixSaturation[8];
uniform float mixLight[8];
uniform bool graded;
uniform vec3 wheels[3];
uniform float gradeBalance;
uniform float vignette;
uniform float vignetteReach;
uniform float grain;
uniform float grainSize;
uniform bool clipping;
out vec4 result;

const float TAU = 6.283185307;
const float BANDS[8] = float[8](0.506, 1.012, 1.885, 2.478, 3.403, 4.538, 5.236, 5.847);

vec4 at(vec2 p) { return textureLod(source, p / sourceSize, max(log2(step1) - 0.3, 0.0)); }

vec3 encode(vec3 c) { c = max(c, 0.0); return mix(12.92 * c, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
vec3 decode(vec3 v) { return mix(v / 12.92, pow((max(v, 0.0) + 0.055) / 1.055, vec3(2.4)), step(0.04045, v)); }

vec3 toLab(vec3 c) {
  vec3 m = vec3(dot(c, vec3(0.4122214708, 0.5363325363, 0.0514459929)), dot(c, vec3(0.2119034982, 0.6806995451, 0.1073969566)), dot(c, vec3(0.0883024619, 0.2817188376, 0.6299787005)));
  m = sign(m) * pow(abs(m), vec3(1.0 / 3.0));
  return vec3(dot(m, vec3(0.2104542553, 0.7936177850, -0.0040720468)), dot(m, vec3(1.9779984951, -2.4285922050, 0.4505937099)), dot(m, vec3(0.0259040371, 0.7827717662, -0.8086757660)));
}
vec3 fromLab(vec3 lab) {
  vec3 m = vec3(lab.x + 0.3963377774 * lab.y + 0.2158037573 * lab.z, lab.x - 0.1055613458 * lab.y - 0.0638541728 * lab.z, lab.x - 0.0894841775 * lab.y - 1.2914855480 * lab.z);
  m = m * m * m;
  return vec3(dot(m, vec3(4.0767416621, -3.3077115913, 0.2309699292)), dot(m, vec3(-1.2684380046, 2.6097574011, -0.3413193965)), dot(m, vec3(-0.0041960863, -0.7034186147, 1.7076147010)));
}

/** Column 0 is the curve for all channels, 1 to 3 are those of red, green and blue. */
float curve(int column, float v) {
  float x = clamp(v, 0.0, 1.0) * 1023.0;
  int i = min(int(x), 1022);
  return mix(texelFetch(curves, ivec2(i, 0), 0)[column], texelFetch(curves, ivec2(i + 1, 0), 0)[column], x - float(i));
}

/** The curve on the largest and the smallest channel. The third keeps its place between them, so the hue stays. */
vec3 tone(vec3 v) {
  float hi = max(v.r, max(v.g, v.b)), lo = min(v.r, min(v.g, v.b));
  float newHi = curve(0, hi), newLo = curve(0, lo);
  return hi - lo < 1e-5 ? vec3(newHi) : newLo + (v - lo) * (newHi - newLo) / (hi - lo);
}

/** What keeps a brighter picture from being cut off at white: how much less than the gain a pixel gets. */
float shoulder(vec3 c) {
  const float knee = 0.6;
  float y = max(c.r, max(c.g, c.b));
  if (gain <= 1.0 || y <= knee) return 1.0;
  float end = (gain - knee) / (1.0 - knee), z = (y - knee) / (1.0 - knee);
  return min((knee + (1.0 - knee) * z * (1.0 + z / (end * end)) / (1.0 + z)) / y, 1.0);
}

/** Colors out of range move towards their own light until they fit. */
vec3 fit(vec3 c) {
  float y = clamp(dot(c, LUMA), 0.0, 1.0), hi = max(c.r, max(c.g, c.b)), lo = min(c.r, min(c.g, c.b));
  float t = 0.0;
  if (hi > 1.0) t = (hi - 1.0) / max(hi - y, 1e-5);
  if (lo < 0.0) t = max(t, -lo / max(y - lo, 1e-5));
  return mix(c, vec3(y), clamp(t, 0.0, 1.0));
}

float hash(vec2 p) {
  uvec2 q = uvec2(ivec2(p)) * uvec2(1597334673u, 3812015801u);
  uint n = (q.x ^ q.y) * 1597334673u;
  n ^= n >> 15; n *= 2246822519u; n ^= n >> 13;
  return float(n >> 8) / 16777216.0;
}
float noise(vec2 p) {
  vec2 i = floor(p), f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y) * 2.0 - 1.0;
}

/** Evens out what differs little from its neighbors: color noise more widely than that of light. A view in small does so less, as making it smaller has already. */
vec3 quiet(vec2 p, vec3 c, float l) {
  float reach = max(step1, 1.0) * 1.3;
  vec3 sum = c, colors = c / max(dot(c, LUMA), 1e-4);
  float total = 1.0, totalColor = 1.0, light = 0.0;
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    if (x == 0 && y == 0) continue;
    vec3 n = at(p + vec2(x, y) * reach).rgb;
    float d = (stops(n) - l) / (0.12 + 0.75 * quietLight), near = exp(-float(x * x + y * y) / 6.0);
    float w = near * exp(-d * d);
    sum += n * w;
    total += w;
    vec3 wide = at(p + vec2(x, y) * reach * 2.2).rgb;
    float e = (stops(wide) - l) / 1.2;
    w = exp(-float(x * x + y * y) / 8.0 - e * e);
    colors += w * wide / max(dot(wide, LUMA), 1e-4);
    totalColor += w;
  }
  float less = max(step1, 1.0);
  light = mix(dot(c, LUMA), dot(sum / total, LUMA), min(quietLight * 1.6, 1.0) / less);
  return mix(c / max(dot(c, LUMA), 1e-4), colors / totalColor, min(quietColor * 1.4, 1.0) / less) * light;
}

/** How far a pixel's stops are from those around it at a distance of about \`reach\`. */
float detail(vec2 p, float l, float reach) {
  float sum = l, total = 1.0;
  for (int i = 0; i < 12; i++) {
    float turn = float(i) * 2.3999632, far = sqrt((float(i) + 0.5) / 12.0);
    float w = exp(-1.5 * far * far);
    sum += w * stops(at(p + vec2(cos(turn), sin(turn)) * far * reach * 2.0).rgb);
    total += w;
  }
  return l - sum / total;
}

vec3 colored(vec3 c) {
  vec3 lab = toLab(c);
  float l = lab.x, chroma = length(lab.yz), hue = chroma < 1e-6 ? 0.0 : atan(lab.z, lab.y);
  if (mixed) {
    float h = mod(hue, TAU), dh = 0.0, ds = 0.0, dl = 0.0;
    for (int i = 0; i < 8; i++) {
      int j = (i + 1) & 7;
      float span = mod(BANDS[j] - BANDS[i] + TAU, TAU), d = mod(h - BANDS[i] + TAU, TAU);
      if (d <= span) {
        float s = 0.5 - 0.5 * cos(d / span * 3.14159265);
        dh = mix(mixHue[i], mixHue[j], s);
        ds = mix(mixSaturation[i], mixSaturation[j], s);
        dl = mix(mixLight[i], mixLight[j], s);
        break;
      }
    }
    float w = min(chroma / 0.12, 1.0);
    hue += dh * 0.55 * w;
    chroma *= grey ? 1.0 : max(1.0 + ds, 0.0);
    l += dl * 0.22 * w * sqrt(max(l, 0.05));
  }
  float low = 1.0 - clamp(chroma / 0.22, 0.0, 1.0), skin = 1.0;
  if (vibrance > 0.0) {
    float q = (mod(hue - 0.95 + 0.5 * TAU, TAU) - 0.5 * TAU) / 0.35;
    skin = 1.0 - 0.6 * exp(-q * q);
  }
  chroma *= max(1.0 + vibrance * low * low * skin * (vibrance < 0.0 ? 0.85 : 1.2), 0.0) * (1.0 + saturation);
  if (grey) chroma = 0.0;
  lab = vec3(l, chroma * cos(hue), chroma * sin(hue));
  if (graded) {
    float m = 0.5 - gradeBalance * 0.25;
    float dark = 1.0 - smoothstep(m - 0.4, m + 0.1, lab.x), bright = smoothstep(m - 0.1, m + 0.4, lab.x);
    float w[3] = float[3](dark, max(1.0 - dark - bright, 0.0), bright);
    for (int i = 0; i < 3; i++) lab += w[i] * vec3(wheels[i].z * 0.16, wheels[i].xy * 0.12);
  }
  return fromLab(lab);
}

void main() {
  vec2 screen = vec2(gl_FragCoord.x, upsideDown ? height - gl_FragCoord.y : gl_FragCoord.y);
  vec2 place = (screen - origin) / zoom;
  if (place.x < 0.0 || place.y < 0.0 || place.x >= resultSize.x || place.y >= resultSize.y) discard;
  vec2 p = (toSource * vec3(place, 1.0)).xy;
  // a straightened crop can reach over the edge by a pixel, as it is made of whole ones
  if (p.x < -2.0 || p.y < -2.0 || p.x > sourceSize.x + 2.0 || p.y > sourceSize.y + 2.0) discard;
  vec4 drawn = at(p);
  vec3 c = drawn.rgb;
  float before = stops(c);
  if (quietLight > 0.0 || quietColor > 0.0) c = quiet(p, c, before);
  // what follows finds details by this, so the noise isn't taken for one
  if (quietLight > 0.0) before = stops(c);

  if (dehaze != 0.0) {
    float veil = clamp(min(texture(haze, p / sourceSize).b, min(c.r / air.r, min(c.g / air.g, c.b / air.b))), 0.0, 1.0);
    if (dehaze > 0.0) {
      float t = max(1.0 - 0.95 * dehaze * veil, 0.12);
      c = max((c - air * (1.0 - t)) / t, 0.0);
    } else c = mix(c, air * 0.9, -dehaze * 0.7 * (0.35 + 0.65 * veil));
  }
  c *= balance * gain;
  c *= shoulder(c);

  float now = stops(c);
  vec4 fits1 = texture(fits, p / sourceSize);
  float around = fits1.x * before + fits1.y + now - before;
  float more = 0.0;
  if (shadows != 0.0) more += shadows * 1.7 * pow(1.0 - smoothstep(-4.8, 0.3, around), 1.5);
  if (highlights != 0.0) more += highlights * (highlights < 0.0 ? 1.25 : 1.4) * smoothstep(-1.0, 2.4, around);
  if (clarity != 0.0) {
    float q = around / 3.2;
    more += clarity * 0.85 * clamp(before - fits1.z * before - fits1.w, -2.5, 2.5) * (0.35 + 0.65 * exp(-q * q));
  }
  if (textured != 0.0) {
    float d = detail(p, before, max(textureReach, step1));
    more += textured * 1.1 * clamp(d, -1.0, 1.0) * (1.0 - 0.6 * smoothstep(0.4, 1.6, abs(d)));
  }
  if (sharpen != 0.0) {
    float d = detail(p, before, max(0.7, step1 * 0.6));
    more += sharpen * 2.2 * d / (1.0 + abs(d) * 1.6) * smoothstep(0.015, 0.07, abs(d)) / max(step1, 1.0);
  }
  if (more != 0.0) c *= exp2(more);
  // only pixels that were changed can be out of range
  c = fit(c);

  if (toned || channels) {
    vec3 v = encode(c);
    if (toned) v = tone(v);
    if (channels) v = vec3(curve(1, v.r), curve(2, v.g), curve(3, v.b));
    c = decode(clamp(v, 0.0, 1.0));
  }
  if (mixed || graded || grey || vibrance != 0.0 || saturation != 0.0) c = fit(colored(c));

  if (vignette != 0.0) {
    vec2 v = place / resultSize * 2.0 - 1.0;
    float t = smoothstep(vignetteReach, vignetteReach + 0.9, length(v) / 1.2);
    c = vignette < 0.0 ? c * (1.0 + vignette * t) : c + (1.0 - c) * vignette * t * 0.5;
  }
  vec3 v = encode(c);
  if (grain != 0.0) {
    float l = dot(v, LUMA);
    // the same for every part of an enlarged pixel, and weaker where one drawn covers several grains
    vec2 g = (step1 < 1.0 ? floor(place) + 0.5 : place) / grainSize;
    v += grain / max(step1 / max(grainSize, 1.0), 1.0) * 0.2 * (noise(g) * 0.65 + noise(g * 2.1 + 37.0) * 0.35) * (0.35 + 2.6 * l * (1.0 - l));
  }
  if (clipping) {
    if (max(v.r, max(v.g, v.b)) >= 0.998) v = vec3(1.0, 0.2, 0.15);
    else if (max(v.r, max(v.g, v.b)) <= 0.004) v = vec3(0.15, 0.35, 1.0);
  }
  result = vec4(v, drawn.a);
}`
