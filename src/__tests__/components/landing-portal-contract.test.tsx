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
 *   · TRAVESÍA (AdnPuff): núcleo que se expande, barrido verde (línea ADN),
 *     constelación de partículas de DIRECCIONES FIJAS (determinista, sin
 *     Math.random en render) y líneas de velocidad.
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

describe('ADNEGOCIO-LANDING-PORTAL-EXPERIENCE-003 — contrato de la travesía (AdnPuff)', () => {
  const puff = read('src/components/landing/AdnPuff.tsx');

  it('el núcleo del portal se expande sobre el overlay', () => {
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

  it('líneas de velocidad — aceleración de la cámara en el pico', () => {
    expect(puff).toContain('speedScaleX');
    expect(puff).toContain('LÍNEAS DE VELOCIDAD');
  });

  it('los elementos del cruce original se conservan (flash, anillos, rayos, viñeta)', () => {
    expect(puff).toContain('flashOpacity');
    expect(puff).toContain('ringScale');
    expect(puff).toContain('ring2Scale');
    expect(puff).toContain('streakScale');
    expect(puff).toContain('vignetteOpacity');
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
