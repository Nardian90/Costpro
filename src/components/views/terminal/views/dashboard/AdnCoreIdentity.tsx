'use client';

/**
 * AdnCoreIdentity — «NÚCLEO ADN · IDENTIDAD» del Inicio (ADN-DASHBOARD-INTEGRATION-001).
 *
 * PORT 1:1 del componente cinematográfico del demo aprobado (moneda ADN
 * tridimensional: grafito cepillado + canto cromado, grabados en relieve vía
 * normal map, iluminación verde esmeralda + plata, anillos orbitales,
 * partículas ambientales, pulsos de energía y respuesta al cursor). El código
 * de escena proviene DEL DEMO REAL — no se reconstruyó ni se simplificó; lo
 * único nuevo es el ALOJAMIENTO EN REACT:
 *
 *   · Componente cliente autocontenido: la escena vive dentro de UN effect.
 *   · El <canvas> se crea y elimina en el propio effect → cada montaje parte
 *     de un contexto WebGL fresco (Strict Mode: init→cleanup→init sin
 *     contextos muertos ni renderizados duplicados).
 *   · Limpieza exhaustiva: rAF cancelado, ResizeObserver/visibilitychange/
 *     matchMedia/mouse desenganchados, PMREM + envMap + texturas + geometrías
 *     + materiales + renderer dispuestos, canvas retirado del DOM. Cero fugas.
 *   · `import('three')` DINÁMICO dentro del effect: three queda en el chunk
 *     lazy del componente (el propio archivo viaja por next/dynamic con
 *     ssr:false desde AICommandCenterView) → no toca el first-load JS.
 *   · Rendimiento: el bucle se DETIENE con la pestaña oculta
 *     (visibilitychange) y con prefers-reduced-motion (frame estático); en
 *     contenedores estrechos se reduce pixelRatio (1.5) y densidad de
 *     partículas (24) — escritorio conserva el render íntegro del demo (2.0 /
 *     40 partículas).
 *   · Encuadre: cámara base idéntica al demo (fov 40, z 5.5); solo en
 *     contenedores más estrechos que altos (móvil) se aleja proporcionalmente
 *     para que la moneda quede completa — sin deformar ni recortar.
 *   · Sin estilos globales: las únicas reglas CSS son keyframes con nombre
 *     `adn-core-*` que solo afectan a clases de este componente.
 *   · Fallback honesto si no hay WebGL (o falla el chunk): emblema estático
 *     con la misma identidad visual — nunca rompe el Dashboard.
 *
 * MODOS (ADN-UX-3D-INTEGRATION-001):
 *   · `dashboard`  — widget con marco del Inicio (comportamiento certificado).
 *   · `screensaver`— pantalla completa por inactividad / botón manual.
 *   · `ambient`    — capa ambiental SIN chrome, SIN fondo propio, SIN
 *     interactividad y SIN fallback visible: la firma del núcleo vive DETRÁS
 *     del contenido (Panel de Control en dark+enhanced; hero del landing).
 *     El contenedor es transparente — la profundidad la aportan el modelado,
 *     las luces y los anillos; la intensidad la gobierna el wrapper (opacidad
 *     + pointer-events). El intro dolly de 1,6 s queda reservado a screensaver.
 *     (El antiguo modo `landing` con botón COMENZAR se retira: la entrada
 *     memorable ahora es parte del propio hero del landing — una sola
 *     experiencia, sin valla intermedia — misión ADN-UX-3D-INTEGRATION-001.)
 *
 * LÍMITES DE LA MISIÓN: no toca cálculos, consultas, navegación ni demás
 * secciones del Panel de Control; es únicamente el componente visual.
 */

import React, { useEffect, useRef, useState } from 'react';
import type * as ThreeNS from 'three';
import { cn } from '@/lib/utils';

/* ─── Overlays del demo (etiqueta superior + pista inferior) ─────────────── */

const LABEL_STYLE: React.CSSProperties = {
  position: 'absolute',
  top: 18,
  left: 20,
  fontSize: 10,
  fontWeight: 700,
  letterSpacing: 2,
  textTransform: 'uppercase',
  color: '#6b7280',
  zIndex: 5,
  display: 'flex',
  alignItems: 'center',
  gap: 8,
};

const HINT_STYLE: React.CSSProperties = {
  position: 'absolute',
  bottom: 14,
  left: '50%',
  transform: 'translateX(-50%)',
  fontSize: 10,
  color: '#6b7280',
  letterSpacing: 3,
  zIndex: 5,
  opacity: 0.5,
  pointerEvents: 'none',
  fontWeight: 600,
  whiteSpace: 'nowrap',
};

const PANEL_BACKGROUND =
  'radial-gradient(ellipse at 30% 50%, rgba(34, 197, 94, 0.06) 0%, transparent 50%), ' +
  'radial-gradient(ellipse at 50% 50%, #0a0a0a 0%, #050505 100%)';

/* Únicas reglas CSS del componente (prefijo propio — sin fugas globales). */
const ADN_CORE_STYLES = `
@keyframes adn-core-pulse-kf {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.5; transform: scale(0.8); }
}
.adn-core-pulse-dot {
  width: 6px; height: 6px; border-radius: 50%;
  background: #22c55e;
  box-shadow: 0 0 8px rgba(34, 197, 94, 0.4);
  animation: adn-core-pulse-kf 2s infinite;
}
@keyframes adn-core-rise-kf {
  from { opacity: 0; transform: translateY(14px); }
  to { opacity: 1; transform: translateY(0); }
}
.adn-core-rise { animation: adn-core-rise-kf 0.9s ease-out 0.25s both; }
@media (prefers-reduced-motion: reduce) {
  .adn-core-pulse-dot { animation: none; }
  .adn-core-rise { animation: none; }
}
`;

export type AdnCoreMode = 'dashboard' | 'screensaver' | 'ambient';

export interface AdnCoreIdentityProps {
  className?: string;
  /** dashboard: widget del Inicio · screensaver: pantalla completa por inactividad · ambient: capa de fondo sin chrome (ADN-UX-3D-INTEGRATION-001). */
  mode?: AdnCoreMode;
  /** ADN-ENHANCED-AMBIENT-001 (PARTE 3): escala del encuadre como factor
   *  LINEAL del tamaño aparente del modelo (1 = demo intacto). Implementado
   *  alejando la cámara (BASE_Z/frameScale) — toda la composición (moneda,
   *  anillos, partículas, suelo) escala proporcionalmente SIN recortes ni
   *  reencuadres: se conserva la calidad y el encuadre del demo. Solo el
   *  consumo del dashboard lo usa (0.55 ≈ -45%); hero y screensaver
   *  permanecen en 1. */
  frameScale?: number;
  /**
   * MISIÓN LANDING-EXPERIENCE-FINAL-POLISH-004 (§3.1): plataforma metálica
   * del hero — podio pulido con aros esmeralda emisivos y contraluz verde
   * bajo el modelo (dirección de arte de la referencia de acabado). Solo el
   * hero del landing la activa; dashboard/screensaver permanecen intactos
   * (default false).
   */
  stage?: boolean;
}

export default function AdnCoreIdentity({ className, mode = 'dashboard', frameScale = 1, stage = false }: AdnCoreIdentityProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [webglUnavailable, setWebglUnavailable] = useState(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    /* Detección temprana de WebGL sobre un canvas desechable (jamás sobre el
       canvas real — evita contextos pre-creados con atributos distintos). */
    function webglAvailable(): boolean {
      try {
        const probe = document.createElement('canvas');
        return Boolean(probe.getContext('webgl2') || probe.getContext('webgl'));
      } catch {
        return false;
      }
    }
    if (!webglAvailable()) {
      setWebglUnavailable(true);
      return;
    }

    let disposed = false;
    let cleanupScene: (() => void) | null = null;

    import('three')
      .then((THREE) => {
        if (disposed) return;
        cleanupScene = initAdnCoreScene(THREE, container, setWebglUnavailable, mode, frameScale, stage);
      })
      .catch(() => {
        // Reintento ÚNICO con pequeño retardo: la carga de un chunk puede
        // fallar por una carrera puntual (compilación on-demand en dev, red
        // inestable) — no se degrada a fallback por un fallo transitorio.
        setTimeout(() => {
          if (disposed) return;
          import('three')
            .then((THREE) => {
              if (disposed) return;
              cleanupScene = initAdnCoreScene(THREE, container, setWebglUnavailable, mode, frameScale, stage);
            })
            .catch(() => {
              if (!disposed) setWebglUnavailable(true);
            });
        }, 400);
      });

    return () => {
      disposed = true;
      if (cleanupScene) cleanupScene();
    };
  }, []);

  // Modo inmersivo (misión §3): lienzo completo sin marco de tarjeta.
  const immersive = mode === 'screensaver';
  // Capa ambiental: transparencia total — el wrapper decide opacidad y z.
  const ambient = mode === 'ambient';

  return (
    <section
      ref={containerRef}
      data-testid="adn-core-identity"
      role="img"
      aria-label={
        mode === 'screensaver'
          ? 'Núcleo ADN · Identidad — protector de pantalla de ADNegocio'
          : mode === 'ambient'
            ? 'Núcleo ADN · Identidad — firma ambiental de ADNegocio'
            : 'Núcleo ADN · Identidad — emblema tridimensional interactivo de ADNegocio'
      }
      className={cn(
        'relative w-full overflow-hidden',
        !immersive && !ambient && 'rounded-2xl border',
        className
      )}
      style={{
        background: ambient ? 'transparent' : PANEL_BACKGROUND,
        ...(immersive || ambient ? {} : { borderColor: '#222222', cursor: 'pointer' as const }),
      }}
    >
      <style>{ADN_CORE_STYLES}</style>

      {/* Capa ambiental: sin etiqueta — nada debe competir con el contenido
          que vive encima del núcleo. */}
      {!ambient && (
        <div style={LABEL_STYLE} aria-hidden="true">
          <span className="adn-core-pulse-dot" />
          NÚCLEO ADN · IDENTIDAD
        </div>
      )}

      {mode === 'dashboard' && (
        <div style={HINT_STYLE} aria-hidden="true">
          ADNEGOCIO · INTERACTIVO
        </div>
      )}

      {/* Modo SCREENSAVER (misión ADN-ENTRADA-BLOQUEO-001): sin pista de
          salida por interacción — la pantalla de bloqueo se libera SOLO con la
          contraseña validada (o el cambio de usuario). La comunicación vive en
          el propio overlay (identidad + formulario), no en el lienzo 3D. */}

      {/* Fallback honesto — SOLO en modos protagonistas. La capa ambiental
          degrada a NADA (el contenido ya cubre el hueco; un emblema estático
          competiría con la información — ADN-UX-3D-INTEGRATION-001). */}
      {webglUnavailable && !ambient && (
        <div
          aria-hidden="true"
          className="absolute inset-0 flex items-center justify-center"
        >
          <div
            className="flex items-center justify-center"
            style={{
              width: 180,
              height: 180,
              borderRadius: '50%',
              border: '2px solid rgba(34, 197, 94, 0.35)',
              boxShadow: '0 0 60px rgba(34, 197, 94, 0.12)',
              background:
                'radial-gradient(circle, #1a1a1a 0%, #050505 72%)',
            }}
          >
            <span
              style={{
                fontSize: 44,
                fontWeight: 800,
                letterSpacing: 4,
                color: '#9ca3af',
                textShadow: '0 0 24px rgba(34, 197, 94, 0.25)',
              }}
            >
              ADN
            </span>
          </div>
        </div>
      )}
    </section>
  );
}

/* ══════════════════════════════════════════════════════════════════════════
   ESCENA — port del script del demo. Todo vive en esta función y en su
   closure; `cleanup()` devuelto revierte ABSOLUTAMENTE todo lo creado.
   ══════════════════════════════════════════════════════════════════════════ */

function initAdnCoreScene(
  THREE: typeof ThreeNS,
  container: HTMLElement,
  onFatal: (unavailable: boolean) => void,
  mode: AdnCoreMode = 'dashboard',
  /* ADN-ENHANCED-AMBIENT-001 (PARTE 3): escala lineal del encuadre —
     aleja la cámara proporcionalmente (todo el sistema escala junto). */
  frameScale = 1,
  /* MISIÓN FINAL-POLISH-004: podio metálico del hero (solo modo stage). */
  stage = false
): () => void {
  /* Flag de vida del montaje (scope PROPIO de la escena — el guard de
     startLoop lo consulta; el effect tiene el suyo para la carrera del
     import dinámico). */
  let disposed = false;

  /* ── Lienzo propio del montaje (Strict Mode seguro) ─────────────────────
     ABSOLUTO dentro del contenedor: nunca aporta altura al flujo → el
     contenedor queda gobernado únicamente por sus min-h (sin bucle de
     retroalimentación canvas↔contenedor vía ResizeObserver). ───────────── */
  const canvas = document.createElement('canvas');
  canvas.style.position = 'absolute';
  canvas.style.inset = '0';
  canvas.style.display = 'block';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  container.appendChild(canvas);

  /* ── Registro de recursos GPU para la limpieza ────────────────────────── */
  const disposables: Array<{ dispose(): void }> = [];
  const listeners: Array<[EventTarget, string, EventListenerOrEventListenerObject]> = [];
  let pulseTimeout: ReturnType<typeof setTimeout> | null = null;

  let renderer: ThreeNS.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  } catch {
    container.removeChild(canvas);
    onFatal(true);
    return () => {};
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio, container.clientWidth < 640 ? 1.5 : 2));
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  /* ADN-ENHANCED-AMBIENT-001 (PARTE 3): BASE_Z dividido por frameScale —
     cámara más lejos = modelo más pequeño SIN tocar geometría ni luces;
     la composición del demo se conserva íntegra (misión: «conservar su
     calidad visual»). El cap 8.5 del narrow-path escala igual para
     mantener el mismo margen relativo. */
  const BASE_Z = 5.5 / frameScale;
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
  camera.position.set(0, 0.2, BASE_Z);

  /* ── Configuración por modo (misión §5 — un componente, tres modos) ──────
     La MISMA escena/geometría/materiales sirve a los tres modos; solo cambia
     la coreografía de entrada: dashboard entra directo (comportamiento
     certificado), landing/screensaver hacen un dolly-in cinematográfico de
     1.6 s con ease-out cúbico (sin efectos añadidos — misión §2). ─────── */
  const INTRO_MS = 1600;
  const INTRO_FROM_Z = BASE_Z * 1.35;
  let targetZ = BASE_Z;
  let introDone = mode !== 'screensaver';
  let introStartedAt = 0;

  /* ── Environment map para reflejos (canvas equirectangular del demo) ──── */
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  pmremGenerator.compileEquirectangularShader();

  function createEnvTexture(): ThreeNS.CanvasTexture {
    const size = 512;
    const c = document.createElement('canvas');
    c.width = size * 2;
    c.height = size;
    const ctx = c.getContext('2d')!;

    const grad = ctx.createLinearGradient(0, 0, size * 2, 0);
    grad.addColorStop(0, '#0a0a0a');
    grad.addColorStop(0.3, '#050505');
    grad.addColorStop(0.5, '#000000');
    grad.addColorStop(0.7, '#0a0a0a');
    grad.addColorStop(1, '#151515');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size * 2, size);

    const greenGrad = ctx.createRadialGradient(size * 0.15, size * 0.5, 0, size * 0.15, size * 0.5, size * 0.5);
    greenGrad.addColorStop(0, 'rgba(34, 197, 94, 0.6)');
    greenGrad.addColorStop(0.5, 'rgba(34, 197, 94, 0.2)');
    greenGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = greenGrad;
    ctx.fillRect(0, 0, size, size);

    const whiteGrad = ctx.createRadialGradient(size * 1.7, size * 0.3, 0, size * 1.7, size * 0.3, size * 0.4);
    whiteGrad.addColorStop(0, 'rgba(255, 255, 255, 0.5)');
    whiteGrad.addColorStop(0.5, 'rgba(200, 200, 200, 0.15)');
    whiteGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = whiteGrad;
    ctx.fillRect(size, 0, size, size);

    const topGrad = ctx.createRadialGradient(size, 0, 0, size, 0, size * 0.6);
    topGrad.addColorStop(0, 'rgba(255, 255, 255, 0.2)');
    topGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = topGrad;
    ctx.fillRect(0, 0, size * 2, size);

    const tex = new THREE.CanvasTexture(c);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    return tex;
  }

  const envTexture = createEnvTexture();
  const envMap = pmremGenerator.fromEquirectangular(envTexture).texture;
  scene.environment = envMap;
  envTexture.dispose();

  /* ── Iluminación cinematográfica (idéntica al demo) ───────────────────── */
  const ambientLight = new THREE.AmbientLight(0x111111, 0.4);
  scene.add(ambientLight);

  const greenLight = new THREE.SpotLight(0x22c55e, 8, 20, Math.PI / 4, 0.5, 1);
  greenLight.position.set(-4, 1, 2);
  greenLight.target.position.set(0, 0, 0);
  scene.add(greenLight);
  scene.add(greenLight.target);

  const whiteLight = new THREE.SpotLight(0xffffff, 4, 20, Math.PI / 5, 0.6, 1);
  whiteLight.position.set(3, 4, 3);
  whiteLight.target.position.set(0, 0, 0);
  scene.add(whiteLight);
  scene.add(whiteLight.target);

  const rimLight = new THREE.PointLight(0x88aaff, 1.5, 10);
  rimLight.position.set(0, 2, -4);
  scene.add(rimLight);

  const fillLight = new THREE.PointLight(0x222222, 0.5, 8);
  fillLight.position.set(0, -3, 2);
  scene.add(fillLight);

  /* ── Texturas de la moneda (canvas 2048 del demo, sin cambios) ────────── */

  function createFaceTexture(): ThreeNS.CanvasTexture {
    const size = 2048;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d')!;

    const baseGrad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    baseGrad.addColorStop(0, '#2a2a2a');
    baseGrad.addColorStop(0.4, '#1a1a1a');
    baseGrad.addColorStop(0.8, '#0d0d0d');
    baseGrad.addColorStop(1, '#050505');
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, 0, size, size);

    ctx.globalAlpha = 0.04;
    for (let i = 0; i < 200; i++) {
      const y = Math.random() * size;
      ctx.strokeStyle = Math.random() > 0.5 ? '#ffffff' : '#000000';
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y + (Math.random() - 0.5) * 20);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    ctx.strokeStyle = 'rgba(200, 200, 200, 0.6)';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2 - 30, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(150, 150, 150, 0.3)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2 - 60, 0, Math.PI * 2);
    ctx.stroke();

    for (let i = 0; i < 5; i++) {
      ctx.strokeStyle = `rgba(255, 255, 255, ${0.05 + i * 0.01})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, size / 2 - 100 - i * 40, 0, Math.PI * 2);
      ctx.stroke();
    }

    for (let i = 0; i < 72; i++) {
      const angle = (i / 72) * Math.PI * 2;
      const len = i % 6 === 0 ? 40 : 15;
      const inner = size / 2 - 80;
      const outer = inner - len;
      ctx.strokeStyle = i % 6 === 0 ? 'rgba(200, 200, 200, 0.5)' : 'rgba(150, 150, 150, 0.2)';
      ctx.lineWidth = i % 6 === 0 ? 2 : 1;
      ctx.beginPath();
      ctx.moveTo(size / 2 + Math.cos(angle) * inner, size / 2 + Math.sin(angle) * inner);
      ctx.lineTo(size / 2 + Math.cos(angle) * outer, size / 2 + Math.sin(angle) * outer);
      ctx.stroke();
    }

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 2;
    const patternPoints: Array<[number, number]> = [
      [size / 2 - 400, size / 2 - 200],
      [size / 2 - 200, size / 2 - 400],
      [size / 2 + 200, size / 2 - 400],
      [size / 2 + 400, size / 2 - 200],
      [size / 2 + 400, size / 2 + 200],
      [size / 2 + 200, size / 2 + 400],
      [size / 2 - 200, size / 2 + 400],
      [size / 2 - 400, size / 2 + 200],
    ];
    ctx.beginPath();
    ctx.moveTo(patternPoints[0][0], patternPoints[0][1]);
    for (let i = 1; i < patternPoints.length; i++) {
      ctx.lineTo(patternPoints[i][0], patternPoints[i][1]);
    }
    ctx.closePath();
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(size / 2 - 500, size / 2 - 300);
    ctx.lineTo(size / 2 + 500, size / 2 + 300);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(size / 2 + 500, size / 2 - 300);
    ctx.lineTo(size / 2 - 500, size / 2 + 300);
    ctx.stroke();

    for (let i = 0; i < 12; i++) {
      const angle = (i / 12) * Math.PI * 2;
      const x = size / 2 + Math.cos(angle) * (size / 2 - 150);
      const y = size / 2 + Math.sin(angle) * (size / 2 - 150);
      ctx.fillStyle = 'rgba(200, 200, 200, 0.4)';
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fill();
    }

    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    return tex;
  }

  function createNormalMap(): ThreeNS.CanvasTexture {
    const size = 2048;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d')!;

    ctx.fillStyle = 'rgb(128, 128, 255)';
    ctx.fillRect(0, 0, size, size);

    const ringRadius = size / 2 - 30;
    const ringWidth = 20;
    for (let i = 0; i < ringWidth; i++) {
      const r = ringRadius - i;
      const intensity = 128 + (i / ringWidth) * 60;
      ctx.strokeStyle = `rgb(${intensity}, ${intensity}, 255)`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, r, 0, Math.PI * 2);
      ctx.stroke();
    }

    const innerRingRadius = size / 2 - 60;
    for (let i = 0; i < 8; i++) {
      const r = innerRingRadius - i;
      const intensity = 128 + (i / 8) * 40;
      ctx.strokeStyle = `rgb(${intensity}, ${intensity}, 255)`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, r, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 420px Inter, Arial, sans-serif';

    ctx.fillStyle = 'rgb(80, 80, 200)';
    ctx.fillText('ADN', size / 2 + 4, size / 2 - 40 + 4);

    ctx.fillStyle = 'rgb(180, 180, 255)';
    ctx.fillText('ADN', size / 2 - 2, size / 2 - 40 - 2);

    ctx.fillStyle = 'rgb(140, 140, 255)';
    ctx.fillText('ADN', size / 2, size / 2 - 40);

    ctx.font = 'bold 90px Inter, Arial, sans-serif';
    ctx.fillStyle = 'rgb(80, 80, 200)';
    ctx.fillText('ADNEGOCIO', size / 2 + 2, size / 2 + 200 + 2);
    ctx.fillStyle = 'rgb(180, 180, 255)';
    ctx.fillText('ADNEGOCIO', size / 2 - 1, size / 2 + 200 - 1);
    ctx.fillStyle = 'rgb(140, 140, 255)';
    ctx.fillText('ADNEGOCIO', size / 2, size / 2 + 200);

    for (let i = 0; i < 72; i++) {
      const angle = (i / 72) * Math.PI * 2;
      const len = i % 6 === 0 ? 40 : 15;
      const inner = size / 2 - 80;
      const outer = inner - len;
      ctx.strokeStyle = i % 6 === 0 ? 'rgb(160, 160, 255)' : 'rgb(140, 140, 255)';
      ctx.lineWidth = i % 6 === 0 ? 3 : 1;
      ctx.beginPath();
      ctx.moveTo(size / 2 + Math.cos(angle) * inner, size / 2 + Math.sin(angle) * inner);
      ctx.lineTo(size / 2 + Math.cos(angle) * outer, size / 2 + Math.sin(angle) * outer);
      ctx.stroke();
    }

    ctx.strokeStyle = 'rgb(140, 140, 255)';
    ctx.lineWidth = 4;
    const patternPoints: Array<[number, number]> = [
      [size / 2 - 400, size / 2 - 200],
      [size / 2 - 200, size / 2 - 400],
      [size / 2 + 200, size / 2 - 400],
      [size / 2 + 400, size / 2 - 200],
      [size / 2 + 400, size / 2 + 200],
      [size / 2 + 200, size / 2 + 400],
      [size / 2 - 200, size / 2 + 400],
      [size / 2 - 400, size / 2 + 200],
    ];
    ctx.beginPath();
    ctx.moveTo(patternPoints[0][0], patternPoints[0][1]);
    for (let i = 1; i < patternPoints.length; i++) {
      ctx.lineTo(patternPoints[i][0], patternPoints[i][1]);
    }
    ctx.closePath();
    ctx.stroke();

    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    return tex;
  }

  function createRoughnessMap(): ThreeNS.CanvasTexture {
    const size = 2048;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d')!;

    ctx.fillStyle = 'rgb(100, 100, 100)';
    ctx.fillRect(0, 0, size, size);

    ctx.globalAlpha = 0.1;
    for (let i = 0; i < 300; i++) {
      const y = Math.random() * size;
      ctx.strokeStyle = Math.random() > 0.5 ? '#ffffff' : '#000000';
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y + (Math.random() - 0.5) * 20);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    ctx.strokeStyle = 'rgb(40, 40, 40)';
    ctx.lineWidth = 20;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2 - 30, 0, Math.PI * 2);
    ctx.stroke();

    const centerGrad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    centerGrad.addColorStop(0, 'rgb(60, 60, 60)');
    centerGrad.addColorStop(0.5, 'rgb(80, 80, 80)');
    centerGrad.addColorStop(1, 'rgb(100, 100, 100)');
    ctx.fillStyle = centerGrad;
    ctx.fillRect(0, 0, size, size);

    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    return tex;
  }

  function createEdgeTexture(): ThreeNS.CanvasTexture {
    const w = 2048;
    const h = 512;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;

    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#888888');
    grad.addColorStop(0.2, '#cccccc');
    grad.addColorStop(0.4, '#555555');
    grad.addColorStop(0.5, '#aaaaaa');
    grad.addColorStop(0.6, '#444444');
    grad.addColorStop(0.8, '#999999');
    grad.addColorStop(1, '#666666');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    const grooveCount = 180;
    for (let i = 0; i < grooveCount; i++) {
      const x = (i / grooveCount) * w;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(0,0,0,0.3)' : 'rgba(255,255,255,0.15)';
      ctx.fillRect(x, 0, w / grooveCount / 2, h);
    }

    for (let i = 0; i < 6; i++) {
      const x = (i / 6) * w + w / 12;
      const segGrad = ctx.createLinearGradient(x, 0, x + w / 6, 0);
      segGrad.addColorStop(0, 'rgba(34, 197, 94, 0)');
      segGrad.addColorStop(0.5, 'rgba(34, 197, 94, 0.3)');
      segGrad.addColorStop(1, 'rgba(34, 197, 94, 0)');
      ctx.fillStyle = segGrad;
      ctx.fillRect(x, h * 0.3, w / 6, h * 0.4);
    }

    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    return tex;
  }

  function createBackTexture(): ThreeNS.CanvasTexture {
    const size = 2048;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d')!;

    const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, '#1a1a1a');
    grad.addColorStop(0.5, '#0d0d0d');
    grad.addColorStop(1, '#050505');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    ctx.globalAlpha = 0.03;
    for (let i = 0; i < 150; i++) {
      const y = Math.random() * size;
      ctx.strokeStyle = Math.random() > 0.5 ? '#ffffff' : '#000000';
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y + (Math.random() - 0.5) * 20);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    ctx.strokeStyle = 'rgba(150, 150, 150, 0.4)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2 - 30, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(34, 197, 94, 0.25)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 30; i++) {
      const y = size / 2 - 400 + i * 26;
      const offset = Math.sin(i * 0.4) * 100;
      ctx.beginPath();
      ctx.moveTo(size / 2 - 150 + offset, y);
      ctx.lineTo(size / 2 + 150 - offset, y);
      ctx.stroke();
    }

    ctx.strokeStyle = 'rgba(200, 200, 200, 0.3)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, 200, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, 180, 0, Math.PI * 2);
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(200, 200, 200, 0.4)';
    ctx.font = 'bold 60px Inter, Arial, sans-serif';
    ctx.fillText('ADN', size / 2, size / 2 - 20);
    ctx.font = '28px Inter, Arial, sans-serif';
    ctx.fillStyle = 'rgba(34, 197, 94, 0.5)';
    ctx.fillText('CORE SYSTEM', size / 2, size / 2 + 30);
    ctx.font = '20px Inter, Arial, sans-serif';
    ctx.fillStyle = 'rgba(150, 150, 150, 0.4)';
    ctx.fillText('v2.0 · 2026', size / 2, size / 2 + 70);

    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    return tex;
  }

  /* ── Construcción de la moneda ─────────────────────────────────────────── */

  const coinGroup = new THREE.Group();
  scene.add(coinGroup);

  const coinRadius = 1.4;
  const coinThickness = 0.18;

  const bodyGeo = new THREE.CylinderGeometry(coinRadius, coinRadius, coinThickness, 128, 1, true);
  const edgeTex = createEdgeTexture();
  const bodyMat = new THREE.MeshStandardMaterial({
    map: edgeTex,
    metalness: 1.0,
    roughness: 0.25,
    envMapIntensity: 1.5,
    side: THREE.FrontSide,
  });
  const coinBody = new THREE.Mesh(bodyGeo, bodyMat);
  coinGroup.add(coinBody);
  disposables.push(bodyGeo, bodyMat, edgeTex);

  const faceTex = createFaceTexture();
  const normalMap = createNormalMap();
  const roughnessMap = createRoughnessMap();

  const faceGeo = new THREE.CircleGeometry(coinRadius - 0.02, 128);
  const faceMat = new THREE.MeshStandardMaterial({
    map: faceTex,
    normalMap: normalMap,
    normalScale: new THREE.Vector2(1.5, 1.5),
    roughnessMap: roughnessMap,
    metalness: 0.85,
    roughness: 0.55,
    envMapIntensity: 1.2,
  });
  const frontFace = new THREE.Mesh(faceGeo, faceMat);
  frontFace.rotation.x = -Math.PI / 2;
  frontFace.position.y = coinThickness / 2 + 0.001;
  coinGroup.add(frontFace);
  disposables.push(faceGeo, faceMat, faceTex, normalMap, roughnessMap);

  const backTex = createBackTexture();
  const backMat = new THREE.MeshStandardMaterial({
    map: backTex,
    metalness: 0.85,
    roughness: 0.5,
    envMapIntensity: 1.0,
  });
  const backFace = new THREE.Mesh(faceGeo, backMat);
  backFace.rotation.x = Math.PI / 2;
  backFace.position.y = -coinThickness / 2 - 0.001;
  coinGroup.add(backFace);
  disposables.push(backMat, backTex);

  const bevelGeo = new THREE.TorusGeometry(coinRadius - 0.01, 0.035, 24, 128);
  const bevelMat = new THREE.MeshStandardMaterial({
    color: 0xcccccc,
    metalness: 1.0,
    roughness: 0.15,
    envMapIntensity: 2.0,
  });
  const bevelFront = new THREE.Mesh(bevelGeo, bevelMat);
  bevelFront.rotation.x = Math.PI / 2;
  bevelFront.position.y = coinThickness / 2;
  coinGroup.add(bevelFront);

  const bevelBack = bevelFront.clone();
  bevelBack.position.y = -coinThickness / 2;
  coinGroup.add(bevelBack);
  disposables.push(bevelGeo, bevelMat);

  const innerRingGeo = new THREE.TorusGeometry(coinRadius - 0.15, 0.015, 16, 128);
  const innerRingMat = new THREE.MeshStandardMaterial({
    color: 0x999999,
    metalness: 1.0,
    roughness: 0.2,
    envMapIntensity: 1.8,
  });
  const innerRingFront = new THREE.Mesh(innerRingGeo, innerRingMat);
  innerRingFront.rotation.x = Math.PI / 2;
  innerRingFront.position.y = coinThickness / 2 + 0.002;
  coinGroup.add(innerRingFront);
  disposables.push(innerRingGeo, innerRingMat);

  const accentRingGeo = new THREE.TorusGeometry(coinRadius + 0.01, 0.015, 16, 128);
  const accentRingMat = new THREE.MeshBasicMaterial({
    color: 0x22c55e,
    transparent: true,
    opacity: 0.4,
  });
  const accentRing = new THREE.Mesh(accentRingGeo, accentRingMat);
  accentRing.rotation.x = Math.PI / 2;
  coinGroup.add(accentRing);
  disposables.push(accentRingGeo, accentRingMat);

  coinGroup.rotation.x = Math.PI * 0.12;
  coinGroup.rotation.y = -Math.PI * 0.15;

  /* ── Suelo con reflejo, sombra y resplandor verde ──────────────────────── */

  const groundGeo = new THREE.PlaneGeometry(20, 20);
  const groundMat = new THREE.MeshStandardMaterial({
    color: 0x080808,
    metalness: 0.3,
    roughness: 0.8,
    transparent: true,
    opacity: 0.6,
  });
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -2.2;
  scene.add(ground);
  disposables.push(groundGeo, groundMat);

  const shadowGeo = new THREE.CircleGeometry(1.8, 64);
  const shadowMat = new THREE.MeshBasicMaterial({
    color: 0x000000,
    transparent: true,
    opacity: 0.5,
  });
  const shadow = new THREE.Mesh(shadowGeo, shadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = -2.19;
  scene.add(shadow);
  disposables.push(shadowGeo, shadowMat);

  const glowGeo = new THREE.CircleGeometry(2.5, 64);
  const glowMat = new THREE.MeshBasicMaterial({
    color: 0x22c55e,
    transparent: true,
    opacity: 0.08,
    blending: THREE.AdditiveBlending,
  });
  const groundGlow = new THREE.Mesh(glowGeo, glowMat);
  groundGlow.rotation.x = -Math.PI / 2;
  groundGlow.position.set(-0.5, -2.18, 0);
  scene.add(groundGlow);
  disposables.push(glowGeo, glowMat);

  /* ── MISIÓN FINAL-POLISH-004 · PLATAFORMA DEL HERO (solo stage) ──────────
     Podio metálico pulido bajo el modelo: dos discos apilados (plataforma +
     base), canto cepillado reutilizando la textura del demo, y aros esmeralda
     emisivos en los bordes — la referencia de acabado: tecnología, precisión
     y control sin convertir el hero en una exhibición de efectos. La moneda
     flota unos grados por encima del podio (levitación sobria, sin
     intersecciones) y un contraluz verde bajo el modelo le devuelve a la
     cara inferior la luz que el podio «refleja». */
  const STAGE_TOP_Y = -1.42;
  const STAGE_COIN_Y = 0.42;

  if (stage) {
    const platformGeo = new THREE.CylinderGeometry(1.85, 1.95, 0.5, 96, 1, false);
    const platformSideTex = createEdgeTexture();
    const platformMat = new THREE.MeshStandardMaterial({
      map: platformSideTex,
      metalness: 1.0,
      roughness: 0.28,
      envMapIntensity: 1.6,
    });
    const platform = new THREE.Mesh(platformGeo, platformMat);
    platform.position.y = STAGE_TOP_Y - 0.25;
    scene.add(platform);
    disposables.push(platformGeo, platformMat, platformSideTex);

    const topGeo = new THREE.CircleGeometry(1.85, 96);
    const topMat = new THREE.MeshStandardMaterial({
      color: 0x0c0f0d,
      metalness: 0.85,
      roughness: 0.35,
      envMapIntensity: 1.1,
    });
    const platformTop = new THREE.Mesh(topGeo, topMat);
    platformTop.rotation.x = -Math.PI / 2;
    platformTop.position.y = STAGE_TOP_Y + 0.001;
    scene.add(platformTop);
    disposables.push(topGeo, topMat);

    const baseGeo = new THREE.CylinderGeometry(2.3, 2.42, 0.14, 96, 1, false);
    const baseMat = new THREE.MeshStandardMaterial({
      color: 0x0a0a0a,
      metalness: 0.9,
      roughness: 0.4,
      envMapIntensity: 1.0,
    });
    const platformBase = new THREE.Mesh(baseGeo, baseMat);
    platformBase.position.y = STAGE_TOP_Y - 0.57;
    scene.add(platformBase);
    disposables.push(baseGeo, baseMat);

    // Aros esmeralda emisivos — el acento luminoso del podio
    const rimGeo = new THREE.TorusGeometry(1.86, 0.022, 16, 128);
    const rimMat = new THREE.MeshBasicMaterial({
      color: 0x22c55e,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
    });
    const stageRim = new THREE.Mesh(rimGeo, rimMat);
    stageRim.rotation.x = Math.PI / 2;
    stageRim.position.y = STAGE_TOP_Y;
    scene.add(stageRim);
    disposables.push(rimGeo, rimMat);

    const rim2Geo = new THREE.TorusGeometry(2.32, 0.014, 16, 128);
    const rim2Mat = new THREE.MeshBasicMaterial({
      color: 0x22c55e,
      transparent: true,
      opacity: 0.32,
      blending: THREE.AdditiveBlending,
    });
    const stageRim2 = new THREE.Mesh(rim2Geo, rim2Mat);
    stageRim2.rotation.x = Math.PI / 2;
    stageRim2.position.y = STAGE_TOP_Y - 0.5;
    scene.add(stageRim2);
    disposables.push(rim2Geo, rim2Mat);

    // Contraluz esmeralda desde el podio — relleno inferior de la moneda
    const stageUnderLight = new THREE.PointLight(0x22c55e, 2.2, 7);
    stageUnderLight.position.set(0, STAGE_TOP_Y + 0.15, 1.4);
    scene.add(stageUnderLight);
    disposables.push(stageUnderLight);
  }

  /* ── Anillos orbitales sutiles + segmentos verdes ─────────────────────── */

  const ringsGroup = new THREE.Group();
  scene.add(ringsGroup);

  function createSubtleRing(radius: number, tube: number, opacity: number): ThreeNS.Mesh {
    const geo = new THREE.TorusGeometry(radius, tube, 16, 200);
    const mat = new THREE.MeshStandardMaterial({
      color: 0x666666,
      metalness: 0.9,
      roughness: 0.3,
      transparent: true,
      opacity: opacity,
      envMapIntensity: 1.0,
    });
    disposables.push(geo, mat);
    return new THREE.Mesh(geo, mat);
  }

  const ring1 = createSubtleRing(2.2, 0.015, 0.3);
  ring1.rotation.x = Math.PI * 0.5;
  ring1.rotation.z = Math.PI * 0.1;
  ringsGroup.add(ring1);

  const ring2 = createSubtleRing(2.6, 0.012, 0.2);
  ring2.rotation.x = Math.PI * 0.35;
  ring2.rotation.y = Math.PI * 0.15;
  ringsGroup.add(ring2);

  function createGreenSegment(radius: number, tube: number, arcLength: number): ThreeNS.Mesh {
    const geo = new THREE.TorusGeometry(radius, tube * 1.8, 16, 64, arcLength);
    const mat = new THREE.MeshBasicMaterial({
      color: 0x22c55e,
      transparent: true,
      opacity: 0.7,
      blending: THREE.AdditiveBlending,
    });
    disposables.push(geo, mat);
    return new THREE.Mesh(geo, mat);
  }

  const seg1 = createGreenSegment(2.2, 0.015, Math.PI * 0.25);
  seg1.rotation.x = Math.PI * 0.5;
  seg1.rotation.z = Math.PI * 0.1;
  ringsGroup.add(seg1);

  const seg2 = createGreenSegment(2.6, 0.012, Math.PI * 0.2);
  seg2.rotation.x = Math.PI * 0.35;
  seg2.rotation.y = Math.PI * 0.15;
  ringsGroup.add(seg2);

  /* ── Partículas ambientales (40 escritorio / 24 móvil) ─────────────────── */

  const particleCount = container.clientWidth < 640 ? 24 : 40;
  const particlesGeo = new THREE.BufferGeometry();
  const particlePositions = new Float32Array(particleCount * 3);
  const particleData: Array<{ theta: number; phi: number; r: number; speed: number; offset: number }> = [];

  for (let i = 0; i < particleCount; i++) {
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    const r = 2.5 + Math.random() * 1.5;
    particlePositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    particlePositions[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta) * 0.5;
    particlePositions[i * 3 + 2] = r * Math.cos(phi);
    particleData.push({
      theta,
      phi,
      r,
      speed: 0.001 + Math.random() * 0.003,
      offset: Math.random() * Math.PI * 2,
    });
  }
  particlesGeo.setAttribute('position', new THREE.BufferAttribute(particlePositions, 3));

  const particleMat = new THREE.PointsMaterial({
    color: 0x22c55e,
    size: 0.025,
    transparent: true,
    opacity: 0.5,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const particles = new THREE.Points(particlesGeo, particleMat);
  scene.add(particles);
  disposables.push(particlesGeo, particleMat);

  /* ── Pulso de energía (clic) ───────────────────────────────────────────── */

  let energyPulse: ThreeNS.Mesh | null = null;

  function triggerPulse(): void {
    if (energyPulse) {
      scene.remove(energyPulse);
      (energyPulse.geometry as ThreeNS.BufferGeometry).dispose();
      (energyPulse.material as ThreeNS.Material).dispose();
      energyPulse = null;
    }
    const geo = new THREE.RingGeometry(1.5, 1.55, 64);
    const mat = new THREE.MeshBasicMaterial({
      color: 0x22c55e,
      transparent: true,
      opacity: 0.8,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    energyPulse = new THREE.Mesh(geo, mat);
    energyPulse.rotation.x = Math.PI / 2;
    energyPulse.userData = { progress: 0 };
    scene.add(energyPulse);

    accentRingMat.opacity = 1.0;
    if (pulseTimeout) clearTimeout(pulseTimeout);
    pulseTimeout = setTimeout(() => {
      accentRingMat.opacity = 0.4;
    }, 300);
  }

  /* ── Interacción con el cursor (listeners SOLO del contenedor) ────────── */

  let mouseX = 0;
  let mouseY = 0;
  let targetTiltX = Math.PI * 0.12;
  let targetTiltY = -Math.PI * 0.15;
  let isHovering = false;

  const onMouseMove = ((e: MouseEvent) => {
    const rect = container.getBoundingClientRect();
    mouseX = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
    mouseY = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
    isHovering = true;

    targetTiltX = Math.PI * 0.12 + mouseY * 0.15;
    targetTiltY = -Math.PI * 0.15 + mouseX * 0.2;
  }) as EventListener;

  const onMouseLeave = (() => {
    isHovering = false;
    targetTiltX = Math.PI * 0.12;
    targetTiltY = -Math.PI * 0.15;
  }) as EventListener;

  const onClick = (() => {
    if (!staticMode) triggerPulse();
  }) as EventListener;

  container.addEventListener('mousemove', onMouseMove);
  container.addEventListener('mouseleave', onMouseLeave);
  container.addEventListener('click', onClick);
  listeners.push(
    [container, 'mousemove', onMouseMove],
    [container, 'mouseleave', onMouseLeave],
    [container, 'click', onClick]
  );

  /* ── Redimensionado (ResizeObserver del contenedor, no de window) ─────── */

  /* ── Movimiento reducido: frame estático, sin bucle ni pulsos ──────
     Declarado ANTES del primer applySize() (este lo consulta — TDZ). ─ */
  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  let staticMode = reducedMotionQuery.matches;

  /* Entrada cinematográfica SOLO en modos inmersivos y con movimiento. */
  if (!introDone && !staticMode) {
    introStartedAt = performance.now();
    camera.position.z = INTRO_FROM_Z;
  }

  /* Cap razonable de FPS (misión §6): ~45 fps escritorio / ~30 fps móvil.
     La cadencia se compensa con el factor `k` en cada frame para conservar
     la MISMA velocidad angular por segundo que el demo a 60 fps. */
  const FRAME_BUDGET_MS = container.clientWidth < 640 ? 33.4 : 22;
  let lastRenderAt = 0;

  let lastW = 0;
  let lastH = 0;

  function applySize(): void {
    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    if (w === lastW && h === lastH) return;
    lastW = w;
    lastH = h;

    renderer.setSize(w, h, false); // estilos CSS fijos 100%/100% — sin tocarlos
    const aspect = w / h;
    camera.aspect = aspect;
    /* Encuadre adaptativo (misión §3 — solo se adapta el encuadre, jamás la
       calidad): en contenedores estrechos que altos (móvil / columna
       vertical) la cámara se aleja proporcionalmente y la moneda se eleva
       para conservar presencia y quedar bien encuadrada; en escritorio
       (aspect ≥ 1.05) cámara y composición son EXACTAMENTE las del demo. */
    if (aspect >= 1.05) {
      targetZ = BASE_Z;
      camera.position.set(0, 0.2, targetZ);
      coinGroup.position.y = stage ? STAGE_COIN_Y : 0;
    } else {
      targetZ = Math.min(BASE_Z * Math.sqrt(1.05 / aspect), 8.5 / frameScale);
      camera.position.set(0, 0.2, targetZ);
      coinGroup.position.y = stage ? STAGE_COIN_Y : 0.35;
    }
    camera.updateProjectionMatrix();

    if (staticMode) renderer.render(scene, camera); // frame estático siempre encuadrado
  }
  applySize();

  const resizeObserver = new ResizeObserver(() => applySize());
  resizeObserver.observe(container);

  /* ── Pausa fuera de viewport (misión §6): el Inicio es scrollable — la
     animación NO consume GPU cuando el núcleo no está a la vista. ────── */
  let inView = true;
  const intersectionObserver =
    typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver(
          (entries) => {
            const visible = entries[entries.length - 1]?.isIntersecting ?? true;
            inView = visible;
            if (visible) startLoop();
            else stopLoop();
          },
          { threshold: 0.05 }
        )
      : null;
  intersectionObserver?.observe(container);

  const onReducedMotionChange = ((e: MediaQueryListEvent) => {
    staticMode = e.matches;
    if (staticMode) {
      stopLoop();
      renderer.render(scene, camera);
    } else {
      startLoop();
    }
  }) as EventListener;
  reducedMotionQuery.addEventListener?.('change', onReducedMotionChange);
  listeners.push([reducedMotionQuery as unknown as EventTarget, 'change', onReducedMotionChange]);

  /* ── Bucle de animación — se PAUSA con la pestaña oculta ──────────────── */

  const clock = new THREE.Clock();
  let rafId = 0;
  let running = false;

  function startLoop(): void {
    if (running || staticMode || document.hidden || disposed || !inView) return;
    running = true;
    clock.getDelta(); // descarta el tiempo acumulado mientras estuvo pausado
    lastRenderAt = performance.now();
    rafId = requestAnimationFrame(tick);
  }

  function stopLoop(): void {
    running = false;
    cancelAnimationFrame(rafId);
  }

  function tick(): void {
    if (!running) return;
    rafId = requestAnimationFrame(tick);
    const now = performance.now();
    if (now - lastRenderAt < FRAME_BUDGET_MS) return; // cap de FPS razonable
    lastRenderAt = now;
    animateFrame();
  }

  function animateFrame(): void {
    const t = clock.getElapsedTime();
    // Compensación del cap de FPS: mismos radianes por SEGUNDO que el demo.
    const k = FRAME_BUDGET_MS / 16.67;

    // Dolly-in de entrada (landing/screensaver) — ease-out cúbico.
    if (!introDone) {
      const p = Math.min(1, (performance.now() - introStartedAt) / INTRO_MS);
      camera.position.z = INTRO_FROM_Z + (targetZ - INTRO_FROM_Z) * (1 - Math.pow(1 - p, 3));
      if (p >= 1) introDone = true;
    }

    // Rotación lenta — cara siempre visible (demo)
    coinGroup.rotation.y += 0.003 * k;

    // Oscilación sutil + inclinación por cursor
    coinGroup.rotation.x += (targetTiltX + Math.sin(t * 0.5) * 0.02 - coinGroup.rotation.x) * 0.05;
    coinGroup.rotation.z += (Math.sin(t * 0.3) * 0.03 - coinGroup.rotation.z) * 0.05;

    // Hover: intensifica la luz verde
    const targetGreenIntensity = isHovering ? 12 : 8;
    greenLight.intensity += (targetGreenIntensity - greenLight.intensity) * 0.05;

    // Pulso del anillo de acento
    accentRingMat.opacity = 0.4 + Math.sin(t * 2) * 0.1;

    // Rotación de anillos orbitales
    ring1.rotation.z += 0.001 * k;
    ring2.rotation.z -= 0.0008 * k;
    seg1.rotation.z += 0.001 * k;
    seg2.rotation.z -= 0.0008 * k;

    // Partículas orbitando
    const pos = particlesGeo.attributes.position.array as Float32Array;
    for (let i = 0; i < particleCount; i++) {
      const v = particleData[i];
      v.theta += v.speed * k;
      const r = v.r + Math.sin(t * 0.3 + v.offset) * 0.1;
      pos[i * 3] = r * Math.sin(v.phi) * Math.cos(v.theta);
      pos[i * 3 + 1] = r * Math.sin(v.phi) * Math.sin(v.theta) * 0.4;
      pos[i * 3 + 2] = r * Math.cos(v.phi);
    }
    particlesGeo.attributes.position.needsUpdate = true;

    // Pulso de energía en expansión
    if (energyPulse) {
      energyPulse.userData.progress += 0.015 * k;
      const p = energyPulse.userData.progress as number;
      const scale = 1 + p * 3;
      energyPulse.scale.set(scale, scale, scale);
      (energyPulse.material as ThreeNS.MeshBasicMaterial).opacity = 0.8 * (1 - p);
      if (p >= 1) {
        scene.remove(energyPulse);
        (energyPulse.geometry as ThreeNS.BufferGeometry).dispose();
        (energyPulse.material as ThreeNS.Material).dispose();
        energyPulse = null;
      }
    }

    // Movimiento sutil de luces
    greenLight.position.x = -4 + Math.sin(t * 0.2) * 0.3;
    whiteLight.position.x = 3 + Math.cos(t * 0.15) * 0.2;

    renderer.render(scene, camera);
  }

  const onVisibilityChange = (() => {
    if (document.hidden) stopLoop();
    else startLoop();
  }) as EventListener;
  document.addEventListener('visibilitychange', onVisibilityChange);
  listeners.push([document, 'visibilitychange', onVisibilityChange]);

  // Arranque: bucle continuo (o frame único con movimiento reducido).
  if (staticMode) {
    renderer.render(scene, camera);
  } else {
    startLoop();
  }

  /* ── Limpieza total (Strict Mode + desmontaje + GATE 9) ───────────────── */

  return function cleanup(): void {
    disposed = true;
    stopLoop();

    for (const [target, type, fn] of listeners) {
      target.removeEventListener(type, fn);
    }
    listeners.length = 0;
    resizeObserver.disconnect();

    if (pulseTimeout) clearTimeout(pulseTimeout);

    if (energyPulse) {
      (energyPulse.geometry as ThreeNS.BufferGeometry).dispose();
      (energyPulse.material as ThreeNS.Material).dispose();
      energyPulse = null;
    }

    for (const d of disposables) d.dispose();
    disposables.length = 0;

    intersectionObserver?.disconnect();
    envMap.dispose();
    pmremGenerator.dispose();
    renderer.dispose();

    if (canvas.parentNode === container) container.removeChild(canvas);
  };
}
