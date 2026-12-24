/**
 * ADNEGOCIO-LANDING-PORTAL-EXPERIENCE-003 — contratos de la experiencia portal.
 *
 * La evolución del cruce (COIN-TRANSITION-001 → PORTAL-003) añade, sin
 * reescrituras ni dependencias nuevas:
 *   · MEDALLÓN monumental: metal negro y cromo con reflejos esmeralda
 *     (#00FF66), relieves grabados, hélice ADN protagonista y el IRIS — el
 *     anillo interior que despierta con la aproximación y se abre como portal
 *     en el cruce (f(progreso), reversible).
 *   · BLUR DIRECCIONAL contenido en la aceleración de la inmersión.
 *   · TRAVESÍA (AdnPuff) — CINEMATIC-LIGHTING-001: LUMINANCIA AMBIENTAL del
 *     cruce (núcleo esmeralda pico 0.30, sin blanco), barrido verde a media
 *     intensidad (línea ADN), constelación de partículas de DIRECCIONES
 *     FIJAS (determinista, sin Math.random en render), anillos contenidos y
 *     viñeta suave. ELIMINADOS: destello blanco (fogonazo), rayos de luz
 *     (lens flare) y líneas de velocidad.
 *   · reduced-motion: el Puff de flujo NO se monta (contrato documentado); la
 *     composición estática del medallón sigue completa y visible.
 *
 * Ningún contrato previo se debilita: moneda única en todos los viewports,
 * marca EN LA CARA sin animación propia, puente exitProgress intacto.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (p: string) => readFileSync(resolve(__dirname, '../../..', p), 'utf-8');

describe('ADNEGOCIO-LANDING-PORTAL-EXPERIENCE-003 — contrato del medallón (AdnCoin)', () => {
  const coin = read('src/components/landing/AdnCoin.tsx');

  it('el IRIS del portal existe y es f(progreso) — despierta y se expande', () => {
    expect(coin).toContain('adn-coin-iris');
    expect(coin).toContain('irisScale');
    expect(coin).toContain('irisOpacity');
    // El iris usa MotionValue (useTransform), no timers ni estados pegajosos.
    expect(coin).toContain('useTransform');
  });

  it('metal negro y cromo — el esmeralda vive en los bordes, no en la masa', () => {
    // Paleta grafito/cromo de la cara (el verde pasa a ser reflejo de borde).
    expect(coin).toContain('#0a0f0c');
    expect(coin).toContain('#4a5c51');
    // El reflejo esmeralda del aro se conserva (identidad inalterable).
    expect(coin).toContain('rgba(0,255,102,0.16)');
  });

  it('relieves grabados y hélice ADN protagonista', () => {
    expect(coin).toContain('Relieves grabados');
    expect(coin).toContain('Muescas de acuño');
    expect(coin).toContain('Hélice ADN');
    // El núcleo ADN lee como fuente de luz del medallón.
    expect(coin).toContain('Resplandor radial tras la marca');
  });

  it('blur direccional contenido en la aceleración (solo filter)', () => {
    expect(coin).toContain('motionBlur');
    expect(coin).toContain("blur(2.4px)");
  });

  it('determinismo: sin Math.random en el render de la pieza', () => {
    expect(coin).not.toMatch(/Math\.random/);
  });

  it('los contratos COIN-TRANSITION-001 siguen intactos', () => {
    // La marca sigue llegando como slot (children) — sin animación propia.
    expect(coin).toContain('{children}');
    // El tilt estático sigue presente (la pieza sigue ERGUIDA).
    expect(coin).toContain("rotateY(-19deg) rotateX(7deg)");
  });
});

describe('ADNEGOCIO-LANDING-PORTAL-EXPERIENCE-003/CINEMATIC-LIGHTING-001 — contrato de la travesía (AdnPuff)', () => {
  const puff = read('src/components/landing/AdnPuff.tsx');

  it('el núcleo del portal se expande sobre el overlay (luz ambiental)', () => {
    expect(puff).toContain('adn-puff-core');
    expect(puff).toContain('coreScale');
    expect(puff).toContain('coreOpacity');
  });

  it('barrido verde — la línea ADN atraviesa el centro (continuidad ADN-006)', () => {
    expect(puff).toContain('adn-puff-sweep');
    expect(puff).toContain('sweepScaleX');
  });

  it('constelación de partículas determinista (direcciones y distancias fijas)', () => {
    expect(puff).toContain('BURST_ANGLES');
    expect(puff).toContain('BURST_RADII');
    expect(puff).toContain('adn-puff-burst');
    // Sin USO de Math.random en render (la mención documental en comentarios es legítima).
    expect(puff).not.toMatch(/Math\.random\s*\(/);
  });

  it('CINEMATIC-LIGHTING-001: el destello brusco NO existe (sin fogonazo, sin lens flare, sin líneas de velocidad)', () => {
    // Capas eliminadas por la misión de refinamiento de iluminación.
    expect(puff).not.toContain('flashOpacity');
    expect(puff).not.toContain('streakScale');
    expect(puff).not.toContain('streakOpacity');
    expect(puff).not.toContain('speedScaleX');
    expect(puff).not.toContain('speedOpacity');
    // El núcleo blanco casi opaco del fogonazo (rgba(224,255,238,0.95)) no vuelve.
    expect(puff).not.toContain('224,255,238');
    expect(puff).not.toContain('232,255,242');
    expect(puff).not.toContain('#d6ffe8');
  });

  it('la luz del cruce es discreta: picos contenidos y rampas anchas', () => {
    // Pico de luminancia ambiental 0.30 (antes 1.0) — presencia, no fogonazo.
    expect(puff).toContain('[0, 0.3, 0]');
    // Anillos contenidos (antes 0.9/0.55) y viñeta suave (antes 0.5/0.65).
    expect(puff).toContain('[0, 0.42, 0]');
    expect(puff).toContain('[0, 0.24, 0]');
    expect(puff).toContain('[0, 0.32, 0.42, 0]');
  });

  it('las capas de luz consumen los tokens del landing (AGENTS.md L13: tokens semánticos, no hex crudo)', () => {
    // Revisión P1 de CINEMATIC-LIGHTING-001: si la paleta central cambia,
    // el cruce la acompaña — derivados vía color-mix con la transparencia
    // como alpha independiente (los niveles de la misión quedan intactos).
    expect(puff).toContain('var(--lp-accent)');
    expect(puff).toContain('var(--lp-gradient-start)');
    expect(puff).toContain('var(--lp-gradient-end)');
    expect(puff).toContain('var(--lp-bg)');
    // Sin colores crudos duplicados en el componente: ni rgba() numéricos
    // ni hex literales — el blanco de color-mix es medio neutro de
    // luminosidad, no un color corporativo.
    expect(puff).not.toMatch(/rgba\s*\(\s*\d/);
    expect(puff).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  it('los elementos ambientales del cruce se conservan (anillos, viñeta, partículas)', () => {
    expect(puff).toContain('ringScale');
    expect(puff).toContain('ring2Scale');
    expect(puff).toContain('vignetteOpacity');
    expect(puff).toContain('burstOpacity');
  });
});

describe('ADNEGOCIO-LANDING-PORTAL-EXPERIENCE-003 — reduced-motion y jerarquía del hero', () => {
  const hero = read('src/components/landing/HeroSection.tsx');

  it('el Puff de flujo NO se monta en reduced-motion (contrato documentado)', () => {
    expect(hero).toContain('!cine && !reduceMotion && <AdnPuff variant="flow"');
  });

  it('la marca sigue EN LA CARA de la moneda, sin animación propia (COIN-001)', () => {
    const slot = hero.slice(hero.indexOf('<AdnHeroScene'), hero.indexOf('</AdnHeroScene>'));
    expect(slot).toContain('<BrandWordmark');
    expect(slot).not.toContain('initial=');
    expect(slot).not.toContain('animate=');
    expect(hero).toContain('<AdnHeroScene exitProgress={exitProgress}>');
  });

  it('el puente splash→escena de la misión 003 se conserva (UNA SOLA PELÍCULA)', () => {
    expect(hero).toContain('HeroSplashHandoff');
    expect(hero).toContain('ADN_SPLASH_DONE_EVENT');
  });

  it('el overlay cine sigue a nivel de LandingPage con heroExitMv (COIN-001)', () => {
    const landing = read('src/app/LandingPage.tsx');
    expect(landing).toContain('<AdnPuff variant="cine" progress={heroExitMv} />');
  });
});
