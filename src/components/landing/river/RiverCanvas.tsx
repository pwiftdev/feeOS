"use client";

import { useEffect, useRef, useState } from "react";
import { SUN, cameraFor, project, type ScenePreset } from "./scene";
import { BLUR_FRAG, CLOUD_FRAG, COMPOSITE_FRAG, DOWN_FRAG, FINAL_FRAG, RAYS_FRAG, TERRAIN_FRAG, VERT } from "./shaders";
import { cn } from "@/lib/format";

interface Props {
  preset: ScenePreset;
  className?: string;
  /** brightness multiplier before tone mapping */
  exposure?: number;
  onReady?: () => void;
  /** max device pixel ratio for the render target */
  maxDpr?: number;
  /** false pauses rendering while the canvas is fully covered by other layers */
  active?: boolean;
  /** 0..1, read every frame: paints the visible river in brand orange */
  highlight?: { current: number };
}

/** deliberately low: the canvas is stretched by the browser for a soft, lo-fi image */
const MAX_PIXELS = 520_000;
/** the static terrain pass is split across frames so it never blocks the page */
const STRIPS = 12;
const BASE_EXPOSURE = 1.55;
/** the cloud layer is refreshed one slice per frame */
const CLOUD_SLICES = 8;

function compile(gl: WebGL2RenderingContext, type: number, src: string) {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(s);
    gl.deleteShader(s);
    throw new Error(log ?? "shader compile failed");
  }
  return s;
}

function program(gl: WebGL2RenderingContext, frag: string) {
  const p = gl.createProgram()!;
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, VERT));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, frag));
  gl.bindAttribLocation(p, 0, "aPos");
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? "link failed");
  return p;
}

type Prog = { p: WebGLProgram; u: (name: string) => WebGLUniformLocation | null };
type RT = { fbo: WebGLFramebuffer; tex: WebGLTexture; w: number; h: number };

/**
 * Procedural river landscape.
 *
 * 1. Terrain pass (once per size, in strips): eroded hills, spruce forest,
 *    soft shadows, AO, aerial perspective, and the reflection of the hills in
 *    the water — written to float targets so the land never shimmers.
 * 2. Composite pass (every frame): sky, cumulus and cirrus, flowing water,
 *    valley mist. HDR output; alpha carries a light-shaft mask.
 * 3. Post: bloom (two radii), light shafts from the sun, ACES tone mapping.
 */
export function RiverCanvas({ preset, className, exposure = 1, onReady, maxDpr = 0.5, active = true, highlight }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const activeRef = useRef(active);
  const kickRef = useRef<() => void>(() => {});
  useEffect(() => {
    activeRef.current = active;
    if (active) kickRef.current();
  }, [active]);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const readyCb = useRef(onReady);
  readyCb.current = onReady;
  const hiRef = useRef(highlight);
  hiRef.current = highlight;

  useEffect(() => {
    const canvas = ref.current!;
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: "high-performance", premultipliedAlpha: false });
    if (!gl || !gl.getExtension("EXT_color_buffer_float")) {
      setFailed(true);
      return;
    }

    const mk = (frag: string): Prog => {
      const p = program(gl, frag);
      const cache = new Map<string, WebGLUniformLocation | null>();
      return {
        p,
        u: (n) => {
          if (!cache.has(n)) cache.set(n, gl.getUniformLocation(p, n));
          return cache.get(n) ?? null;
        },
      };
    };
    let P: Record<"terrain" | "cloud" | "comp" | "down" | "blur" | "rays" | "final", Prog>;
    try {
      P = { terrain: mk(TERRAIN_FRAG), cloud: mk(CLOUD_FRAG), comp: mk(COMPOSITE_FRAG), down: mk(DOWN_FRAG), blur: mk(BLUR_FRAG), rays: mk(RAYS_FRAG), final: mk(FINAL_FRAG) };
    } catch (e) {
      console.error("[feeOS river]", e);
      setFailed(true);
      return;
    }

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const makeTex = (w: number, h: number, linear: boolean) => {
      const t = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, t);
      const f = linear ? gl.LINEAR : gl.NEAREST;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
      return t;
    };
    const makeRT = (w: number, h: number): RT => {
      const tex = makeTex(w, h, true);
      const fbo = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return { fbo, tex, w, h };
    };

    let W = 0,
      H = 0;
    let terrainFbo: WebGLFramebuffer | null = null;
    let texCol: WebGLTexture | null = null;
    let texPos: WebGLTexture | null = null;
    let rts: Record<"scene" | "cloud" | "half" | "qA" | "qB" | "eA" | "eB" | "rays", RT> | null = null;
    let cloudSlice = -1; // -1: render every slice on the next frame
    let sunUv: [number, number] | null = null;
    let strip = STRIPS;
    let flow = 1;
    let raf = 0;
    let visible = true;
    let disposed = false;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    const start = performance.now() - Math.random() * 20_000;
    let slow = 0;
    let lastFrame = 0;
    let frameSkip = false;

    const freeTargets = () => {
      if (terrainFbo) gl.deleteFramebuffer(terrainFbo);
      if (texCol) gl.deleteTexture(texCol);
      if (texPos) gl.deleteTexture(texPos);
      if (rts) {
        for (const rt of Object.values(rts)) {
          gl.deleteFramebuffer(rt.fbo);
          gl.deleteTexture(rt.tex);
        }
      }
      terrainFbo = texCol = texPos = null;
      rts = null;
    };

    const setCam = (prog: Prog) => {
      const cam = cameraFor(preset, W / H);
      flow = cam.flow;
      gl.uniform2f(prog.u("uRes"), W, H);
      gl.uniform3f(prog.u("uCam"), cam.x, cam.y, cam.z);
      gl.uniform1f(prog.u("uYaw"), cam.yaw);
      gl.uniform1f(prog.u("uTanV"), cam.tanV);
      gl.uniform1f(prog.u("uUvH"), 1 - 2 * cam.horizon);
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return;
      let scale = Math.min(window.devicePixelRatio || 1, maxDpr);
      const px = rect.width * rect.height * scale * scale;
      if (px > MAX_PIXELS) scale *= Math.sqrt(MAX_PIXELS / px);
      const nw = Math.round(rect.width * scale);
      const nh = Math.round(rect.height * scale);
      if (nw === W && nh === H && terrainFbo) return;
      W = nw;
      H = nh;
      canvas.width = W;
      canvas.height = H;
      freeTargets();
      texCol = makeTex(W, H, false);
      texPos = makeTex(W, H, false);
      terrainFbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, terrainFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texCol, 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, texPos, 0);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      const d = (n: number) => Math.max(1, Math.round(n));
      rts = {
        scene: makeRT(W, H),
        cloud: makeRT(d(W / 2), d(H / 2)),
        half: makeRT(d(W / 2), d(H / 2)),
        qA: makeRT(d(W / 4), d(H / 4)),
        qB: makeRT(d(W / 4), d(H / 4)),
        eA: makeRT(d(W / 8), d(H / 8)),
        eB: makeRT(d(W / 8), d(H / 8)),
        rays: makeRT(d(W / 4), d(H / 4)),
      };
      // where the sun sits on screen, for the light shafts
      const cam = cameraFor(preset, W / H);
      const sp = project(cam, W, H, cam.x + SUN[0] * 1e5, cam.y + SUN[1] * 1e5, cam.z + SUN[2] * 1e5);
      sunUv = sp ? [sp.x / W, 1 - sp.y / H] : null;
      strip = 0;
      cloudSlice = -1;
      schedule();
    };

    const tri = () => gl.drawArrays(gl.TRIANGLES, 0, 3);
    const use = (prog: Prog, target: RT | null, w: number, h: number) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fbo : null);
      gl.viewport(0, 0, w, h);
      gl.useProgram(prog.p);
    };
    const bind = (prog: Prog, name: string, unit: number, tex: WebGLTexture) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(prog.u(name), unit);
    };

    const renderStrip = () => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, terrainFbo);
      gl.viewport(0, 0, W, H);
      gl.useProgram(P.terrain.p);
      setCam(P.terrain);
      gl.enable(gl.SCISSOR_TEST);
      // top strips first: sky and horizon resolve before the foreground
      const h = Math.ceil(H / STRIPS);
      const y0 = H - (strip + 1) * h;
      gl.scissor(0, Math.max(0, y0), W, h + Math.min(0, y0));
      tri();
      gl.disable(gl.SCISSOR_TEST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      strip++;
    };

    const down = (src: RT, dst: RT, threshold: number) => {
      use(P.down, dst, dst.w, dst.h);
      bind(P.down, "uSrc", 0, src.tex);
      gl.uniform2f(P.down.u("uTexel"), 1 / src.w, 1 / src.h);
      gl.uniform2f(P.down.u("uDst"), dst.w, dst.h);
      gl.uniform1f(P.down.u("uThreshold"), threshold);
      tri();
    };
    const blur = (src: RT, dst: RT, dx: number, dy: number, spread: number) => {
      use(P.blur, dst, dst.w, dst.h);
      bind(P.blur, "uSrc", 0, src.tex);
      gl.uniform2f(P.blur.u("uDir"), (dx * spread) / src.w, (dy * spread) / src.h);
      gl.uniform2f(P.blur.u("uDst"), dst.w, dst.h);
      tri();
    };

    const renderClouds = (time: number) => {
      if (!rts) return;
      const c = rts.cloud;
      use(P.cloud, c, c.w, c.h);
      setCam(P.cloud);
      gl.uniform2f(P.cloud.u("uRes"), c.w, c.h);
      gl.uniform1f(P.cloud.u("uTime"), time);
      const all = cloudSlice < 0;
      const from = all ? 0 : cloudSlice;
      const to = all ? CLOUD_SLICES : cloudSlice + 1;
      const h = Math.ceil(c.h / CLOUD_SLICES);
      gl.enable(gl.SCISSOR_TEST);
      for (let k = from; k < to; k++) {
        gl.scissor(0, k * h, c.w, h);
        tri();
      }
      gl.disable(gl.SCISSOR_TEST);
      cloudSlice = all ? 0 : (cloudSlice + 1) % CLOUD_SLICES;
    };

    const render = (now: number) => {
      if (!rts || !texCol || !texPos) return;
      const time = reduce.matches ? 12 : (now - start) / 1000;
      renderClouds(time);

      // scene (HDR)
      use(P.comp, rts.scene, W, H);
      setCam(P.comp);
      bind(P.comp, "uColTex", 0, texCol);
      bind(P.comp, "uPosTex", 1, texPos);
      bind(P.comp, "uCloudTex", 2, rts.cloud.tex);
      gl.uniform1f(P.comp.u("uTime"), time);
      gl.uniform1f(P.comp.u("uFlow"), flow);
      tri();

      // bloom: bright pass → quarter (tight) and eighth (wide)
      down(rts.scene, rts.half, 1.1);
      down(rts.half, rts.qA, 0);
      blur(rts.qA, rts.qB, 1, 0, 1.2);
      blur(rts.qB, rts.qA, 0, 1, 1.2);
      down(rts.qA, rts.eA, 0);
      blur(rts.eA, rts.eB, 1, 0, 1.6);
      blur(rts.eB, rts.eA, 0, 1, 1.6);

      // light shafts from the sun through the gaps in clouds and ridges
      use(P.rays, rts.rays, rts.rays.w, rts.rays.h);
      bind(P.rays, "uSrc", 0, rts.half.tex);
      gl.uniform2f(P.rays.u("uSun"), sunUv?.[0] ?? 0.5, sunUv?.[1] ?? 0.5);
      gl.uniform2f(P.rays.u("uDst"), rts.rays.w, rts.rays.h);
      tri();

      // compose + tone map to the canvas
      use(P.final, null, W, H);
      bind(P.final, "uScene", 0, rts.scene.tex);
      bind(P.final, "uBloomA", 1, rts.qA.tex);
      bind(P.final, "uBloomB", 2, rts.eA.tex);
      bind(P.final, "uRays", 3, rts.rays.tex);
      gl.uniform2f(P.final.u("uDst"), W, H);
      gl.uniform1f(P.final.u("uExposure"), BASE_EXPOSURE * exposure);
      gl.uniform1f(P.final.u("uTime"), time);
      gl.uniform1f(P.final.u("uRayAmt"), sunUv ? 0.45 : 0);
      gl.uniform2f(P.final.u("uSun"), sunUv?.[0] ?? 0.5, sunUv?.[1] ?? 0.5);
      bind(P.final, "uColTex", 4, texCol);
      gl.uniform1f(P.final.u("uHighlight"), hiRef.current?.current ?? 0);
      tri();
    };

    const frame = (now: number) => {
      raf = 0;
      if (disposed || !terrainFbo) return;
      if (strip < STRIPS) {
        renderStrip();
        if (strip === STRIPS) {
          render(now);
          setReady(true);
          readyCb.current?.();
        }
        schedule();
        return;
      }
      if (!visible || document.hidden || !activeRef.current) return;
      // adaptive: drop to ~30fps on slow GPUs
      const dt = now - lastFrame;
      lastFrame = now;
      if (dt > 0 && dt < 200) slow = slow * 0.95 + (dt > 24 ? 1 : 0) * 0.05;
      frameSkip = slow > 0.5 ? !frameSkip : false;
      if (!frameSkip) render(now);
      if (!reduce.matches) schedule();
    };

    function schedule() {
      if (!raf && !disposed) raf = requestAnimationFrame(frame);
    }
    kickRef.current = schedule;

    const ro = new ResizeObserver(() => {
      clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(resize, terrainFbo ? 180 : 0);
    });
    let resizeTimer = 0;
    ro.observe(canvas);
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      if (visible) schedule();
    });
    io.observe(canvas);
    const onVis = () => !document.hidden && schedule();
    document.addEventListener("visibilitychange", onVis);
    const onReduce = () => schedule();
    reduce.addEventListener("change", onReduce);
    const onLost = (e: Event) => {
      e.preventDefault();
      setFailed(true);
    };
    canvas.addEventListener("webglcontextlost", onLost);

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      clearTimeout(resizeTimer);
      ro.disconnect();
      io.disconnect();
      document.removeEventListener("visibilitychange", onVis);
      reduce.removeEventListener("change", onReduce);
      canvas.removeEventListener("webglcontextlost", onLost);
      // release GPU objects (the context itself is reused if the effect re-runs)
      freeTargets();
      gl.deleteBuffer(buf);
      gl.deleteVertexArray(vao);
      for (const prog of Object.values(P)) gl.deleteProgram(prog.p);
    };
  }, [preset, exposure, maxDpr]);

  const shown = ready && !failed ? "opacity-100" : "opacity-0";
  return (
    <>
      <canvas ref={ref} aria-hidden className={cn("absolute inset-0 size-full transition-opacity duration-[900ms] ease-out", shown, className)} />
      {/* fine film grain at screen resolution, over the soft low-res render */}
      <div aria-hidden className={cn("film-grain pointer-events-none absolute inset-0 transition-opacity duration-[900ms]", shown)} />
    </>
  );
}

/** Static painted fallback shown beneath the canvas until it is ready (and when WebGL is unavailable). */
export function RiverFallback({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={cn("absolute inset-0", className)}
      style={{
        background:
          "radial-gradient(60% 30% at 78% 52%, rgba(255,122,26,0.55), transparent 70%), radial-gradient(40% 40% at 50% 100%, rgba(255,87,26,0.35), transparent 70%), linear-gradient(180deg, #050b17 0%, #0c1a33 38%, #2a2535 52%, #0b1218 58%, #070b0d 100%)",
      }}
    />
  );
}
