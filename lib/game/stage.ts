/**
 * Draws flat polygons that give off light.
 *
 * Every shape carries two colours: `surface`, how much light it reflects, and `light`,
 * how much it emits. Solid shapes are opaque and painted in order; `glow` shapes only add
 * light to what is already there. Both stay crisp and vector-like. The light is then gathered into a pyramid of ever softer copies, which is
 * used twice: as the halo around each source, and as the illumination that makes nearby
 * surfaces visible. Nothing is lit by anything else, so whatever is far from a source is black.
 *
 * Colours are linear and light can exceed 1. Values are only squeezed to the screen's
 * range at the very end, with a little dither so faint halos do not band. The finished
 * picture can also be bent, as if the air in front of it were shaking: see `Distortion`.
 */
export type RGB = readonly [number, number, number];
export type Point = readonly [number, number];
export type Matrix = readonly [number, number, number, number, number, number];
export type Exposure = Readonly<{ halo: number; bounce: number; ambient: number }>;
/** A ring that pushes the picture outwards as it passes. Its very centre is left alone, so whatever caused it stays sharp. Positions and sizes are in shape coordinates. */
export type Shock = Readonly<{ x: number; y: number; radius: number; push: number }>;
export type Distortion = Readonly<{
  shocks: readonly Shock[];
  /** Width of each ring. */
  width: number;
  /** A steady ripple around one point, for the buzz. */
  ripple: Readonly<{ x: number; y: number; push: number; phase: number }>;
  /** Rows of the picture knocked sideways by up to this much. `seed` picks which. */
  tear: number; seed: number;
}>;

export const BLACK: RGB = [0, 0, 0];

const LEVELS = 6;
/** How much each softer copy adds. Halos lean on the tight ones to keep the blacks deep; illumination on the wide ones. */
const HALO: readonly number[] = [0.5, 0.5, 0.42, 0.3, 0.17, 0.08];
const BOUNCE: readonly number[] = [0, 0.4, 0.8, 1.1, 1.2, 1];
const FLOATS = 9;
const SHOCKS = 5;
/** Largest number of pixels drawn; denser screens are rendered a little below native. */
const MAX_PIXELS = 4_200_000;

const SHAPE_VERTEX = `#version 300 es
layout(location=0) in vec2 position; layout(location=1) in vec3 surface; layout(location=2) in vec3 light; layout(location=3) in float cover;
uniform vec2 size; out vec3 vSurface; out vec3 vLight; out float vCover;
void main() { vSurface = surface; vLight = light; vCover = cover; gl_Position = vec4(position / size * vec2(2, -2) + vec2(-1, 1), 0, 1); }`;
const SHAPE_FRAGMENT = `#version 300 es
precision highp float; in vec3 vSurface; in vec3 vLight; in float vCover;
layout(location=0) out vec4 surface; layout(location=1) out vec4 light;
void main() { surface = vec4(vSurface, vCover); light = vec4(vLight, vCover); }`;
const SCREEN_VERTEX = `#version 300 es
out vec2 uv; void main() { uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(uv * 2.0 - 1.0, 0, 1); }`;
/** Averages a square of taps over one destination pixel and its surroundings, so thin moving lines do not shimmer. Halving needs 2 a side; bigger steps need 4. */
const downBy = (taps: number) => `#version 300 es
precision highp float; in vec2 uv; out vec4 color; uniform sampler2D source; uniform vec2 pixel;
void main() { vec3 sum = vec3(0); for (int y = 0; y < ${taps}; y++) for (int x = 0; x < ${taps}; x++) sum += texture(source, uv + (vec2(x, y) - ${(taps - 1) / 2}) * ${(2 / taps).toFixed(1)} * pixel).rgb; color = vec4(sum / ${(taps * taps).toFixed(1)}, 1); }`;
const UP = `#version 300 es
precision highp float; in vec2 uv; out vec4 color; uniform sampler2D sharp; uniform sampler2D soft; uniform vec2 pixel; uniform vec2 weight;
void main() {
  vec3 sum = texture(soft, uv).rgb * 4.0;
  sum += (texture(soft, uv + vec2(pixel.x, 0)).rgb + texture(soft, uv - vec2(pixel.x, 0)).rgb + texture(soft, uv + vec2(0, pixel.y)).rgb + texture(soft, uv - vec2(0, pixel.y)).rgb) * 2.0;
  sum += texture(soft, uv + pixel).rgb + texture(soft, uv - pixel).rgb + texture(soft, uv + vec2(pixel.x, -pixel.y)).rgb + texture(soft, uv + vec2(-pixel.x, pixel.y)).rgb;
  color = vec4(texture(sharp, uv).rgb * weight.x + sum / 16.0 * weight.y, 1);
}`;
const COMPOSE = `#version 300 es
precision highp float; in vec2 uv; out vec4 color;
uniform sampler2D surface; uniform sampler2D light; uniform sampler2D halo; uniform sampler2D bounce; uniform vec3 exposure;
uniform vec2 size; uniform vec4 shocks[${SHOCKS}]; uniform float width; uniform vec4 ripple; uniform vec2 tear;
float grain(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float chance(float n) { return fract(sin(n * 91.3458) * 47453.5453); }
vec2 push(vec2 p) {
  vec2 sum = vec2(0);
  for (int i = 0; i < ${SHOCKS}; i++) {
    vec2 d = p - shocks[i].xy; float r = max(length(d), 1.0); float k = (r - shocks[i].z) / width;
    sum += d / r * shocks[i].w * exp(-k * k) * smoothstep(0.45, 1.2, r / width);
  }
  vec2 d = p - ripple.xy; float r = max(length(d), 1.0);
  sum += d / r * ripple.z * sin(r / width * 9.0 - ripple.w) * exp(-r * r / (width * width * 4.0)) * smoothstep(0.35, 0.8, r / width);
  float row = floor(p.y / (width * 0.4));
  sum.x += tear.x * (chance(row + tear.y) * 2.0 - 1.0) * step(0.5, chance(row * 1.7 + tear.y * 3.1));
  return sum;
}
void main() {
  // Each colour is bent by a slightly different amount, so lines fringe while they shake and only then.
  vec2 p = gl_FragCoord.xy; vec2 bent = push(p);
  vec2 at = (p - bent) / size; vec2 less = (p - bent * 0.84) / size; vec2 more = (p - bent * 1.16) / size;
  vec3 lit = vec3(texture(light, less).r, texture(light, at).g, texture(light, more).b);
  vec3 c = lit + texture(halo, at).rgb * exposure.x + texture(surface, at).rgb * (texture(bounce, at).rgb * exposure.y + exposure.z);
  c = 1.0 - exp(-c);
  c = mix(c * 12.92, 1.055 * pow(max(c, vec3(1e-6)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  float n = grain(gl_FragCoord.xy) - 0.5;
  color = vec4(c + n * 1.2 / 255.0 * step(0.0005, c.r + c.g + c.b), 1);
}`;

type Target = { texture: WebGLTexture; frame: WebGLFramebuffer; width: number; height: number };
type Program = { program: WebGLProgram; at: (name: string) => WebGLUniformLocation | null };

export class Stage {
  /** False when the browser has no WebGL2; drawing then does nothing. */
  readonly supported: boolean;
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null;
  private lost = false;
  private programs: { shape: Program; halve: Program; shrink: Program; up: Program; compose: Program } | null = null;
  private buffer: WebGLBuffer | null = null;
  private order: WebGLBuffer | null = null;
  private shapes: WebGLVertexArrayObject | null = null;
  private screen: WebGLVertexArrayObject | null = null;
  private many: { frame: WebGLFramebuffer; buffers: WebGLRenderbuffer[] } | null = null;
  private surface: Target | null = null;
  private light: Target | null = null;
  private down: Target[] = [];
  private halo: Target[] = [];
  private bounce: Target[] = [];
  private wide = true;

  private vertices = new Float32Array(16384 * FLOATS);
  private count = 0;
  /** Corners are stored once and shared by the triangles that meet at them. */
  private indices = new Uint32Array(65536);
  private used = 0;
  private matrix: Matrix = [1, 0, 0, 1, 0, 0];
  /** Device pixels per CSS pixel actually used. */
  ratio = 1;
  private size = { width: 1, height: 1, unit: 1 };
  private onLost = (event: Event) => { event.preventDefault(); this.lost = true; };
  private onRestored = () => { this.lost = false; this.build(); this.allocate(); };

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    this.supported = this.gl !== null;
    if (!this.gl) return;
    canvas.addEventListener('webglcontextlost', this.onLost);
    canvas.addEventListener('webglcontextrestored', this.onRestored);
    this.lost = this.gl.isContextLost();
    if (!this.lost) this.build();
  }

  private compile(vertex: string, fragment: string): Program {
    const gl = this.gl!;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(program, shader); gl.deleteShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(`Shader failed: ${gl.getShaderInfoLog(shader)}`);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(`Program failed: ${gl.getProgramInfoLog(program)}`);
    const known = new Map<string, WebGLUniformLocation | null>();
    return { program, at: name => { if (!known.has(name)) known.set(name, gl.getUniformLocation(program, name)); return known.get(name)!; } };
  }

  private build(): void {
    const gl = this.gl!;
    this.many = null; this.surface = null; this.light = null; this.down = []; this.halo = []; this.bounce = [];
    // Without float targets light is clipped at 1: flatter highlights, but the same picture.
    this.wide = gl.getExtension('EXT_color_buffer_float') !== null;
    this.programs = { shape: this.compile(SHAPE_VERTEX, SHAPE_FRAGMENT), halve: this.compile(SCREEN_VERTEX, downBy(2)), shrink: this.compile(SCREEN_VERTEX, downBy(4)), up: this.compile(SCREEN_VERTEX, UP), compose: this.compile(SCREEN_VERTEX, COMPOSE) };
    this.screen = gl.createVertexArray();
    this.shapes = gl.createVertexArray(); this.buffer = gl.createBuffer(); this.order = gl.createBuffer();
    gl.bindVertexArray(this.shapes); gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.order);
    for (const [index, length, offset] of [[0, 2, 0], [1, 3, 2], [2, 3, 5], [3, 1, 8]]) {
      gl.enableVertexAttribArray(index); gl.vertexAttribPointer(index, length, gl.FLOAT, false, FLOATS * 4, offset * 4);
    }
    gl.bindVertexArray(null);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
  }

  private target(width: number, height: number, format: number): Target {
    const gl = this.gl!;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture); gl.texStorage2D(gl.TEXTURE_2D, 1, format, width, height);
    for (const side of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, side, gl.LINEAR);
    for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE);
    const frame = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    return { texture, frame, width, height };
  }

  private release(): void {
    const { gl } = this;
    if (!gl) return;
    for (const target of [this.surface, this.light, ...this.down, ...this.halo, ...this.bounce]) if (target) { gl.deleteTexture(target.texture); gl.deleteFramebuffer(target.frame); }
    if (this.many) { gl.deleteFramebuffer(this.many.frame); for (const buffer of this.many.buffers) gl.deleteRenderbuffer(buffer); }
    this.surface = null; this.light = null; this.many = null; this.down = []; this.halo = []; this.bounce = [];
  }

  /** `unit` is the size of one world unit in CSS pixels, so halos scale with the track rather than the screen. */
  resize(width: number, height: number, density: number, unit: number): void {
    this.ratio = Math.min(density, Math.sqrt(MAX_PIXELS / Math.max(1, width * height)));
    this.canvas.width = Math.max(1, Math.round(width * this.ratio)); this.canvas.height = Math.max(1, Math.round(height * this.ratio));
    this.size = { width, height, unit };
    if (this.gl && !this.lost) this.allocate();
  }

  private allocate(): void {
    const gl = this.gl!;
    this.release();
    const { width, height } = this.canvas;
    const lightFormat = this.wide ? gl.R11F_G11F_B10F : gl.RGBA8;
    const softFormat = this.wide ? gl.RGBA16F : gl.RGBA8;
    this.surface = this.target(width, height, gl.SRGB8_ALPHA8);
    this.light = this.target(width, height, lightFormat);
    const frame = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    const buffers = [gl.SRGB8_ALPHA8, lightFormat].map((format, i) => {
      const buffer = gl.createRenderbuffer();
      const samples = Math.min(4, (gl.getInternalformatParameter(gl.RENDERBUFFER, format, gl.SAMPLES) as Int32Array | null)?.[0] ?? 0);
      gl.bindRenderbuffer(gl.RENDERBUFFER, buffer); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, width, height);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.RENDERBUFFER, buffer);
      return buffer;
    });
    this.many = { frame, buffers };
    let w = this.size.width / (2 * this.size.unit); let h = this.size.height / (2 * this.size.unit);
    for (let i = 0; i < LEVELS; i++) {
      const size = [Math.max(1, Math.round(w)), Math.max(1, Math.round(h))] as const;
      this.down.push(this.target(...size, softFormat));
      this.halo.push(this.target(...size, softFormat));
      // The first illumination level is never read, so it stays a stub.
      this.bounce.push(this.target(...(i ? size : [1, 1] as const), softFormat));
      w /= 2; h /= 2;
    }
  }

  begin(): void { this.count = 0; this.used = 0; }
  /** Maps shape coordinates to device pixels: [a, b, c, d, e, f] as in canvas `setTransform`. */
  transform(matrix: Matrix): void { this.matrix = matrix; }

  private vertex(x: number, y: number, surface: RGB, light: RGB, cover: number): number {
    if ((this.count + 1) * FLOATS > this.vertices.length) { const more = new Float32Array(this.vertices.length * 2); more.set(this.vertices); this.vertices = more; }
    const m = this.matrix; const v = this.vertices; const i = this.count * FLOATS;
    v[i] = m[0] * x + m[2] * y + m[4]; v[i + 1] = m[1] * x + m[3] * y + m[5];
    v[i + 2] = surface[0]; v[i + 3] = surface[1]; v[i + 4] = surface[2];
    v[i + 5] = light[0]; v[i + 6] = light[1]; v[i + 7] = light[2]; v[i + 8] = cover;
    return this.count++;
  }

  private triangle(a: number, b: number, c: number): void {
    if (this.used + 3 > this.indices.length) { const more = new Uint32Array(this.indices.length * 2); more.set(this.indices); this.indices = more; }
    this.indices[this.used++] = a; this.indices[this.used++] = b; this.indices[this.used++] = c;
  }

  /** A polygon that can be fanned from its first corner. `light` may be one colour, or one per corner for a falloff. */
  fill(points: readonly Point[], surface: RGB, light: RGB | readonly RGB[], cover = 1): void {
    const single = typeof light[0] === 'number'; const first = this.count;
    for (let i = 0; i < points.length; i++) this.vertex(points[i][0], points[i][1], surface, single ? light as RGB : (light as readonly RGB[])[i], cover);
    for (let i = 2; i < points.length; i++) this.triangle(first, first + i - 1, first + i);
  }

  /** One level row of a solid sheet, joined to the row before it when given that row's result. */
  row(xs: readonly number[], y: number, surface: RGB, lights: readonly RGB[], before: number | null): number {
    const first = this.count;
    for (let i = 0; i < xs.length; i++) this.vertex(xs[i], y, surface, lights[i], 1);
    if (before !== null) for (let i = 1; i < xs.length; i++) { this.triangle(before + i - 1, before + i, first + i); this.triangle(before + i - 1, first + i, first + i - 1); }
    return first;
  }

  /** A polygon that only adds light to whatever is under it. */
  glow(points: readonly Point[], light: RGB | readonly RGB[]): void { this.fill(points, BLACK, light, 0); }

  /** A line of even width through `points`, mitred at its bends. It adds light; `light` may be given per point. */
  stroke(points: readonly Point[], width: number, light: RGB | readonly RGB[], closed = false): void {
    const last = points.length - 1; const half = width / 2; const single = typeof light[0] === 'number'; const first = this.count;
    for (let i = 0; i <= last; i++) {
      const [x, y] = points[i];
      const before = i ? points[i - 1] : closed ? points[last] : null; const after = i < last ? points[i + 1] : closed ? points[0] : null;
      let nx = 0; let ny = 0; let ox = 0; let oy = 0;
      if (before) { const dx = x - before[0]; const dy = y - before[1]; const length = Math.sqrt(dx * dx + dy * dy) || 1; ox = -dy / length; oy = dx / length; nx += ox; ny += oy; }
      if (after) { const dx = after[0] - x; const dy = after[1] - y; const length = Math.sqrt(dx * dx + dy * dy) || 1; ox = -dy / length; oy = dx / length; nx += ox; ny += oy; }
      const reach = half / Math.max(0.3, nx * ox + ny * oy); const own = single ? light as RGB : (light as readonly RGB[])[i];
      this.vertex(x + nx * reach, y + ny * reach, BLACK, own, 0); const at = this.vertex(x - nx * reach, y - ny * reach, BLACK, own, 0);
      if (i) { this.triangle(at - 3, at - 1, at); this.triangle(at - 3, at, at - 2); }
    }
    if (closed) { const end = this.count - 2; this.triangle(end, first, first + 1); this.triangle(end, first + 1, end + 1); }
  }

  /** Shape coordinates to device pixels, measured up from the bottom as the shader does. */
  private project(x: number, y: number): Point { const m = this.matrix; return [m[0] * x + m[2] * y + m[4], this.canvas.height - (m[1] * x + m[3] * y + m[5])]; }

  private pass(program: Program, target: Target | null, textures: readonly (readonly [string, Target])[]): void {
    const gl = this.gl!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target?.frame ?? null);
    gl.viewport(0, 0, target?.width ?? this.canvas.width, target?.height ?? this.canvas.height);
    gl.useProgram(program.program);
    textures.forEach(([name, source], unit) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, source.texture); gl.uniform1i(program.at(name), unit); });
  }

  /** Lights the frame, bends it, and puts it on screen. `distortion` is measured with the transform it is called under. */
  end({ halo, bounce, ambient }: Exposure, distortion: Distortion | null = null): void {
    const { gl, programs, many, surface, light } = this;
    if (!gl || this.lost || !programs || !many || !surface || !light) return;
    const { width, height } = this.canvas;
    gl.bindFramebuffer(gl.FRAMEBUFFER, many.frame);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    gl.viewport(0, 0, width, height);
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 1]); gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 1]);
    gl.useProgram(programs.shape.program); gl.uniform2f(programs.shape.at('size'), width, height);
    gl.bindVertexArray(this.shapes); gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.vertices.subarray(0, this.count * FLOATS), gl.STREAM_DRAW);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.indices.subarray(0, this.used), gl.STREAM_DRAW);
    gl.drawElements(gl.TRIANGLES, this.used, gl.UNSIGNED_INT, 0);
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, many.frame);
    for (const [i, target] of [surface, light].entries()) {
      gl.readBuffer(gl.COLOR_ATTACHMENT0 + i); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, target.frame);
      gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    }
    gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);

    gl.bindVertexArray(this.screen);
    const draw = () => gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.down.forEach((target, i) => {
      const source = i ? this.down[i - 1] : light; const program = source.width > target.width * 2.4 ? programs.shrink : programs.halve;
      this.pass(program, target, [['source', source]]);
      gl.uniform2f(program.at('pixel'), 1 / target.width, 1 / target.height); draw();
    });
    for (const [chain, weights, first] of [[this.halo, HALO, 0], [this.bounce, BOUNCE, 1]] as const) {
      if (chain === this.bounce && !bounce) continue;
      for (let i = LEVELS - 1; i >= first; i--) {
        const softest = i === LEVELS - 1; const soft = softest ? this.down[i] : chain[i + 1];
        this.pass(programs.up, chain[i], [['sharp', this.down[i]], ['soft', soft]]);
        gl.uniform2f(programs.up.at('pixel'), 1 / soft.width, 1 / soft.height); gl.uniform2f(programs.up.at('weight'), weights[i], softest ? 0 : 1); draw();
      }
    }
    this.pass(programs.compose, null, [['surface', surface], ['light', light], ['halo', this.halo[0]], ['bounce', this.bounce[1]]]);
    const { compose } = programs; const unit = Math.hypot(this.matrix[0], this.matrix[1]);
    const shocks = new Float32Array(SHOCKS * 4);
    distortion?.shocks.slice(-SHOCKS).forEach((shock, i) => shocks.set([...this.project(shock.x, shock.y), shock.radius * unit, shock.push * unit], i * 4));
    const ripple = distortion ? [...this.project(distortion.ripple.x, distortion.ripple.y), distortion.ripple.push * unit, distortion.ripple.phase] : [0, 0, 0, 0];
    gl.uniform3f(compose.at('exposure'), halo, bounce, ambient); gl.uniform2f(compose.at('size'), width, height);
    gl.uniform4fv(compose.at('shocks'), shocks); gl.uniform1f(compose.at('width'), Math.max(1, (distortion?.width ?? 60) * unit));
    gl.uniform4fv(compose.at('ripple'), ripple); gl.uniform2f(compose.at('tear'), (distortion?.tear ?? 0) * unit, distortion?.seed ?? 0); draw();
    gl.bindVertexArray(null);
  }

  dispose(): void {
    this.canvas.removeEventListener('webglcontextlost', this.onLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    this.release();
  }
}

/** The same corners moved `by` units towards the inside, for drawing an outline as a shape with its middle taken out. */
export function inset(points: readonly Point[], by: number): Point[] {
  const area = points.reduce((sum, [x, y], i) => { const [u, v] = points[(i + 1) % points.length]; return sum + x * v - u * y; }, 0);
  const side = Math.sign(area) || 1;
  const edges = points.map((from, i) => {
    const to = points[(i + 1) % points.length]; const length = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
    const n: Point = [side * (from[1] - to[1]) / length, side * (to[0] - from[0]) / length];
    return { n, d: n[0] * from[0] + n[1] * from[1] + by };
  });
  return points.map((point, i) => {
    const a = edges[(i + points.length - 1) % points.length]; const b = edges[i];
    const cross = a.n[0] * b.n[1] - a.n[1] * b.n[0];
    if (Math.abs(cross) < 1e-6) return [point[0] + b.n[0] * by, point[1] + b.n[1] * by];
    return [(a.d * b.n[1] - b.d * a.n[1]) / cross, (b.d * a.n[0] - a.d * b.n[0]) / cross];
  });
}
