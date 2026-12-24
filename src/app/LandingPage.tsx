'use client';

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import Link from 'next/link';
import { motion, AnimatePresence, useMotionValue, useReducedMotion } from 'framer-motion';
import { toast } from 'sonner';
import {
  Lock, Headphones, X, Cookie, Newspaper,
} from 'lucide-react';
import type { MotionValue } from 'framer-motion';

// ── Shared data, animations, hooks ──
import { sectionIds, sectionLabels } from '@/components/landing/data';
import { BrandWordmark } from '@/components/landing/BrandWordmark';
import SectionDivider from '@/components/landing/SectionDivider';
import { useCookieConsent, usePromoBanner } from '@/components/landing/hooks';

// ── ADN-006: escenario persistente (sustitución real de escenas) ──
import CinemaStage, { type CinemaControls } from '@/components/landing/cinema/CinemaStage';
import CinemaModeBoundary from '@/components/landing/cinema/CinemaModeBoundary';
import { buildCinemaScenes } from '@/components/landing/cinema/sceneRegistry';
import { SceneFrame } from '@/components/landing/cinema/SceneContent';
import ActStage from '@/components/landing/CinematicAct';
import ActPager from '@/components/landing/ActPager';
import LandingHeader from '@/components/landing/LandingHeader';
// ADNEGOCIO-LANDING-COIN-TRANSITION-001 → CINEMATIC-LIGHTING-001: la luz
// ambiental del cruce (PUSH/PUFF) — overlay FIJO a nivel de página, alimentado
// por heroExitMv (el MISMO puente que ya consume el hero). Vive FUERA del
// panel del hero para acompañar la sustitución de escenas con luminancia
// discreta; el timeline GSAP NO se toca (solo transform/opacity propios).
import AdnPuff from '@/components/landing/AdnPuff';

// ── Extracted components ──
import HeroSection from '@/components/landing/HeroSection';
// ADN-ENHANCED-AMBIENT-001 (PARTE 1) → FINAL-POLISH-004: la segunda
// presentación se divide en dos escenas editoriales — el PROBLEMA (escena
// 01, tras el hero) y los CAMINOS DE ACCESO (escena 05, en el capítulo
// PRECIOS, después de explicar qué hace ADNegocio).
import ProblemSection from '@/components/landing/ProblemSection';
import PathsAccessSection from '@/components/landing/PathsAccessSection';
import { MultiStoreVisualSection } from '@/components/landing/MultiStoreVisualSection';
import FeaturesSection from '@/components/landing/FeaturesSection';
import ServicesStorySection from '@/components/landing/ServicesStorySection';
import PricingSection from '@/components/landing/PricingSection';
import FAQSection from '@/components/landing/FAQSection';
import FinalCTASection from '@/components/landing/FinalCTASection';
import NovedadesCard from '@/components/landing/NovedadesCard';
import FooterSection from '@/components/landing/FooterSection';
import type { FooterLinkId } from '@/components/landing/FooterSection';
import FooterModals from '@/components/landing/FooterModals';
import FloatingElements from '@/components/landing/FloatingElements';
import {
  ShortcutsModal, ContactModal, LoginModal,
} from '@/components/landing/Modals';
import InteractiveDemoModal from '@/components/landing/InteractiveDemoModal';
import CommandPalette from '@/components/landing/CommandPalette';
// ADNEGOCIO-LANDING-CINEMATIC-EXPERIENCE-001: secuencia de arranque numérica
// (1 vez por sesión, no bloqueante, saltable — ver AdnSplash.tsx).
import AdnSplash from '@/components/landing/AdnSplash';

/* ── Landing / Login Split Screen ── */
export default function LandingPage() {
  // FIX (2026-07-18): landing SIEMPRE dark + enhanced — sin toggle de theme
  const [mounted, setMounted] = useState(false);
  const [showScrollTop, setShowScrollTop] = useState(false);
  /* CONSISTENCIA-005: showChrome solo gatea el PROMO BANNER (entra al cruzar
     a la segunda presentación). El header ya NO se gatea — visible desde la
     primera pantalla (decisión del propietario, misión §2). */
  const [showChrome, setShowChrome] = useState(false);
  const [openFaq, setOpenFaq] = useState<number | null>(null);
  // ── Extracted hooks (3.2) ──
  const { showCookieBanner, handleAcceptCookies, handleRejectCookies, handleReopenCookieSettings } = useCookieConsent();
  const { showPromo, handleDismissPromo } = usePromoBanner();
  const [scrollProgress, setScrollProgress] = useState(0);
  const [activeSection, setActiveSection] = useState(0);

  const [showShortcutsModal, setShowShortcutsModal] = useState(false);
  const [showContactModal, setShowContactModal] = useState(false);
  const [contactForm, setContactForm] = useState({ name: '', email: '', company: '', phone: '', message: '' });
  const [pricingInView, setPricingInView] = useState(false);
  const [faqInViewState, setFaqInViewState] = useState(false);
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [loginDefaultTab, setLoginDefaultTab] = useState<'login' | 'register'>('login');

  // FC ACCESS FLOW FIX (2026-09-16): la entrada a /fc/ sin sesión llega aquí
  // como /?login=1&returnTo=%2Ffc%2F (wrapper del entry point). Abrimos el modal de
  // ADNegocio automáticamente — el único login del ecosistema. returnTo es
  // solo navegación (allowlist en src/lib/navigation.ts), nunca autorización.
  useEffect(() => {
    try {
      // MISIÓN ADN-ENTRADA-BLOQUEO-001 §7: tras «Cerrar sesión y cambiar de
      // usuario» desde la pantalla de bloqueo, el landing recibe la sesión ya
      // cerrada y abre el modal de inicio de sesión para OTRAS credenciales.
      // (Puente sessionStorage: sin recarga forzada, sin doble splash.)
      if (sessionStorage.getItem('adn-pending-login-modal') === '1') {
        sessionStorage.removeItem('adn-pending-login-modal');
        setLoginDefaultTab('login');
        setShowLoginModal(true);
        return;
      }
      const sp = new URLSearchParams(window.location.search);
      if (sp.get('login') === '1') {
        setLoginDefaultTab('login');
        setShowLoginModal(true);
      }
    } catch {
      /* noop */
    }
  }, []);

  // Al cerrar el modal sin autenticarse, limpiamos login/returnTo de la URL para
  // que un login posterior no herede un returnTo viejo. (Se conserva ?type=recovery.)
  const handleLoginModalChange = useCallback((v: boolean) => {
    setShowLoginModal(v);
    if (!v && typeof window !== 'undefined') {
      try {
        const u = new URL(window.location.href);
        if (u.searchParams.has('login') || u.searchParams.has('returnTo')) {
          u.searchParams.delete('login');
          u.searchParams.delete('returnTo');
          const qs = u.searchParams.toString();
          window.history.replaceState({}, '', u.pathname + (qs ? `?${qs}` : '') + u.hash);
        }
      } catch {
        /* noop */
      }
    }
  }, []);
  const [showMobileNav, setShowMobileNav] = useState(false);
  const [faqFeedback, setFaqFeedback] = useState<Record<number, 'up' | 'down' | null>>({});
  const [showConfetti, setShowConfetti] = useState(false);
  const [shortcutsSearch, setShortcutsSearch] = useState('');
  const [heroInView, setHeroInView] = useState(false);
  const [featuresInView, setFeaturesInView] = useState(false);
  const [footerInView, setFooterInView] = useState(false);
  const [showDemoModal, setShowDemoModal] = useState(false);
  const [showBackToFeatures, setShowBackToFeatures] = useState(false);
  const [sectionProgress, setSectionProgress] = useState(0);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [activeFooterModal, setActiveFooterModal] = useState<FooterLinkId | null>(null);
  /* ADN-006 — progreso de salida del Acto 1 (MotionValue estable que alimenta
     la coreografía de los fragmentos del caos; lo actualiza CinemaStage con
     el progreso del primer segmento del timeline maestro). */
  const heroExitMv = useMotionValue(0);

  /* ADN-006 — MODO CINE: escritorio (≥1024px) con altura suficiente (≥620px)
     y sin prefers-reduced-motion → escenario persistente con sustitución de
     escenas. Móvil / tablet / reduced-motion → flujo nativo (ActStage).
     ─────────────────────────────────────────────────────────────────────────
     CP-FIX-LANDING-RESPONSIVE (2026-11-20 §4.1/§4.2):
     · Umbral de altura 700→620px: la decisión usa el VIEWPORT CSS EFECTIVO
       (matchMedia), no la resolución física — con la barra de pestañas y
       dirección del navegador, un 1366×768 real deja ~630-670px CSS de alto y
       el cine quedaba desactivado al 100 % de zoom (el propietario lo
       recuperaba cambiando el zoom). 620px mantiene el flujo seguro en
       1024×600 y deja entrar a los portátiles comunes.
     · SONDA DE AJUSTE: CinemaStage mide si el contenido de cada escena cabe
       en el escenario; si la peor escena desborda (texto/CTA cortado), el
       modo cae a flujo — no se fuerza el cine por encima de la legibilidad.
       `cinemaBlocked` se re-evalúa al CRECER la ventana (resize debounced):
       matchMedia solo dispara al cambiar el RESULTADO de la query, no en
       cada píxel de crecimiento.
     · RED DE SEGURIDAD: si GSAP/ScrollTrigger falla en runtime
       (CinemaModeBoundary), el flujo nativo queda como alternativa
       funcional — sin reintentos en la sesión. */
  const [cinemaAllowed, setCinemaAllowed] = useState(false);
  const [cinemaBlocked, setCinemaBlocked] = useState(false);
  const [cinemaFailed, setCinemaFailed] = useState(false);
  const cinemaMode = cinemaAllowed && !cinemaBlocked && !cinemaFailed;
  const cinemaModeRef = useRef(false);
  useEffect(() => {
    const mqWidth = window.matchMedia('(min-width: 1024px)');
    const mqHeight = window.matchMedia('(min-height: 620px)');
    const mqReduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    const allowsCinema = () => mqWidth.matches && mqHeight.matches && !mqReduce.matches;
    const update = () => {
      const active = allowsCinema();
      setCinemaAllowed(active);
      if (!active) setCinemaBlocked(false); // fuera de rango: veredicto limpio
    };
    update();
    mqWidth.addEventListener('change', update);
    mqHeight.addEventListener('change', update);
    mqReduce.addEventListener('change', update);
    /* Reintento del bloqueo por contenido al cambiar el tamaño de la ventana:
       crecer la ventana debe volver a intentar el cine (la sonda vuelve a
       medir). Debounced: una sola re-medición al final del gesto. Determinista
       por tamaño — no oscila. */
    let retryTimer = 0;
    const onResizeRetry = () => {
      window.clearTimeout(retryTimer);
      retryTimer = window.setTimeout(() => {
        if (allowsCinema()) setCinemaBlocked(false);
      }, 300);
    };
    window.addEventListener('resize', onResizeRetry);
    return () => {
      mqWidth.removeEventListener('change', update);
      mqHeight.removeEventListener('change', update);
      mqReduce.removeEventListener('change', update);
      window.removeEventListener('resize', onResizeRetry);
      window.clearTimeout(retryTimer);
    };
  }, []);
  /* Ref sincronizada para los handlers de scroll (sin re-suscripciones). */
  useEffect(() => { cinemaModeRef.current = cinemaMode; }, [cinemaMode]);
  const handleCinemaOverflow = useCallback(
    (worst: { sceneIndex: number; overflowY: number; overflowX: number } | null) => {
      setCinemaBlocked(worst !== null);
      if (worst) {
        console.warn(`[landing] modo cine desactivado: la escena ${worst.sceneIndex} desborda el escenario (Δy=${worst.overflowY}px, Δx=${worst.overflowX}px) — cayendo al flujo nativo`);
      }
    },
    [],
  );
  const handleCinemaError = useCallback(() => { setCinemaFailed(true); }, []);

  /* Controles del escenario (gotoChapter…) — los consume la navegación por ID. */
  const cinemaControlsRef = useRef<CinemaControls | null>(null);
  const handleRegisterControls = useCallback((c: CinemaControls | null) => {
    cinemaControlsRef.current = c;
  }, []);
  const handleChapterProgress = useCallback((chapter: number, chapterUnits: number) => {
    setActiveSection(chapter);
    const rounded = Math.round(chapterUnits * 100) / 100;
    setSectionProgress((prev) => (prev === rounded ? prev : rounded));
  }, []);

  /* ADN-006 — el cambio del promo banner (altura 0↔36px sobre el escenario)
     desplaza el inicio del pin → re-medición del ScrollTrigger. */
  useEffect(() => {
    if (!cinemaMode) return;
    const t = setTimeout(() => cinemaControlsRef.current?.refresh(), 450);
    return () => clearTimeout(t);
  }, [showPromo, cinemaMode]);

  const heroRef = useRef<HTMLDivElement>(null);
  const featuresRef = useRef<HTMLDivElement>(null);
  const pricingRef = useRef<HTMLDivElement>(null);
  const faqRef = useRef<HTMLDivElement>(null);
  const leftPanelRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number>(0);
  const footerRef = useRef<HTMLElement>(null);

  /* ── ADN-LANDING-HERO-AND-PAGER-FIX-004 §5.2 — fuente de verdad única ──
     El paginador lateral, los atajos 1-5 y el drawer móvil navegan SIEMPRE por
     los IDs reales (sectionIds). ADN-006: en modo cine los ids viven en las
     PRIMERAS escenas de cada capítulo dentro del escenario fijado — el
     scrollIntoView no aplica sobre el escenario pineado, así que la
     navegación la ejecuta el controlador del escenario (gotoChapter, por
     posición de scroll del timeline). El fallback por ID (flujo) se conserva.
     FINAL-POLISH-004: en cine, si los controles aún no están registrados
     (carrera arranque↔navegación), se REINTENTA con presupuesto acotado
     antes de caer al flujo — nunca un clic perdido ni un destino erróneo. */
  const scrollToSectionById = useCallback((idx: number) => {
    const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const behavior: ScrollBehavior = reduce ? 'auto' : 'smooth';
    const attempt = (tries: number) => {
      const controls = cinemaControlsRef.current;
      if (controls && cinemaModeRef.current) {
        controls.gotoChapter(idx);
        // ADN-LANDING-LOCK-002 (§5): hash coherente con el destino real.
        history.pushState(null, '', `#${sectionIds[idx]}`);
        return;
      }
      if (cinemaModeRef.current && !controls && tries < 16) {
        window.setTimeout(() => attempt(tries + 1), 250);
        return;
      }
      const el = document.getElementById(sectionIds[idx]);
      if (!el) return;
      el.scrollIntoView({ behavior, block: 'start' });
      history.pushState(null, '', `#${sectionIds[idx]}`);
    };
    attempt(0);
  }, []);

  /* ── ADN-LANDING-LOCK-002 (§3.3) — «Conocer» → segunda presentación ──
     En cine, la segunda presentación es la ESCENA índice 1 del corredor
     (hero=0, problema=1): el destino exacto es el reposo de esa escena
     (controls.sceneScrollY(1)) — un gotoChapter(0) NO alcanza (el capítulo
     INICIO tiene dos escenas). En flujo, scrollIntoView del id real.
     Mismo reintento determinista que scrollToSectionById (FINAL-POLISH-004). */
  const scrollToSecondPresentation = useCallback(() => {
    const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const behavior: ScrollBehavior = reduce ? 'auto' : 'smooth';
    const attempt = (tries: number) => {
      const controls = cinemaControlsRef.current;
      if (controls && cinemaModeRef.current) {
        window.scrollTo({ top: controls.sceneScrollY(1), behavior });
        history.pushState(null, '', '#segunda-presentacion');
        return;
      }
      if (cinemaModeRef.current && !controls && tries < 16) {
        window.setTimeout(() => attempt(tries + 1), 250);
        return;
      }
      const el = document.getElementById('segunda-presentacion');
      if (!el) return;
      el.scrollIntoView({ behavior, block: 'start' });
      history.pushState(null, '', '#segunda-presentacion');
    };
    attempt(0);
  }, []);

  /* ── ADN-LANDING-LOCK-002 (§5) — carga directa con hash (/​#funcionalidades) ──
     Aliases legibles + ids canónicos; en cine se reintenta hasta que el
     escenario registra sus controles (el stage pineado no acepta
     scrollIntoView directo).
     FINAL-POLISH-004: el efecto se RE-EJECUTA cuando `cinemaMode` se asienta
     (matchMedia + sonda de ajuste pueden decidir el modo DESPUÉS del primer
     tick). Además se registra un LISTENER de `hashchange`: navegaciones
     same-document (editar la URL, atrás/adelante del navegador, enlaces
     ancla) no recargan la página y hoy quedaban sordas — el deep-link debe
     funcionar también sin recarga (misión §6: llegar directamente a las
     secciones). `scrollRestoration = manual`: la restauración automática del
     navegador pelea con el corredor pineado del escenario — el landing
     gestiona su propia posición (gotoChapter/scrollIntoView por hash). */
  useEffect(() => {
    const HASH_ALIASES: Record<string, number> = {
      hero: 0, inicio: 0,
      'como-funciona': 1, plataforma: 1, 'segunda-presentacion': 1,
      features: 2, funcionalidades: 2,
      pricing: 3, precios: 3,
      faq: 4, ayuda: 4,
    };
    if ('scrollRestoration' in history) {
      try { history.scrollRestoration = 'manual'; } catch { /* noop */ }
    }
    let tries = 0;
    const go = () => {
      const raw = (window.location.hash || '').replace('#', '').toLowerCase();
      if (!raw) return;
      const idx = HASH_ALIASES[raw];
      if (idx === undefined) return;
      if (raw === 'segunda-presentacion') { scrollToSecondPresentation(); return; }
      const controls = cinemaControlsRef.current;
      if (cinemaModeRef.current && !controls && tries < 16) {
        tries += 1;
        setTimeout(go, 250); // el escenario aún no registró controles
        return;
      }
      scrollToSectionById(idx);
    };
    const t = setTimeout(go, 650); // fuentes + montaje del escenario
    const onHashChange = () => { tries = 0; go(); };
    window.addEventListener('hashchange', onHashChange);
    return () => {
      clearTimeout(t);
      window.removeEventListener('hashchange', onHashChange);
    };
  }, [scrollToSectionById, scrollToSecondPresentation, cinemaMode]);

  useEffect(() => {
    queueMicrotask(() => setMounted(true));
    // BLINDAJE DEL LANDING (2026-10-06) — ZONA PROTEGIDA:
    // Antes este efecto forzaba 'dark + mode-enhanced' en <html> y restauraba
    // al desmontar. Eso acoplaba el landing al estado global y generaba una
    // carrera con IntelligentThemeHandler (resync en visibilitychange/focus
    // re-aplicaba mode-performance y mataba las animaciones del landing).
    // Ahora el landing es una superficie VISUALMENTE INDEPENDIENTE:
    //  - Scope propio: raíz con id="landing-root".
    //  - Tokens propios fijados en src/styles/landing-shield.css
    //    (html/body:has(#landing-root) + #landing-root) — sin depender de
    //    html.dark ni de next-themes.
    //  - Variantes dark:* siempre activas dentro de #landing-root
    //    (@custom-variant dark en globals.css incluye "#landing-root *").
    //  - Las reglas .mode-performance / .mode-enhanced quedan acotadas con
    //    html:not(:has(#landing-root)) → el Modo Performance/Enhanced de la
    //    app interna ya no alcanza al landing.
    //  - NO se escribe ni se lee localStorage de tema/modo; NO se mutan
    //    <html>/<body> por JS. Theme/Performance/Enhanced siguen funcionando
    //    con normalidad en la aplicación interna.
  }, []);

  // Listen for footer modal requests from LoginForm
  useEffect(() => {
    const handler = (e: Event) => {
      const ce = e as CustomEvent;
      if (ce.detail) setActiveFooterModal(ce.detail as FooterLinkId);
    };
    window.addEventListener('open-footer-modal', handler);
    return () => window.removeEventListener('open-footer-modal', handler);
  }, []);

  // PROMPT 3 GATE 1: «open-login» — puente para los CTAs del landing que no
  // reciben props (ServicesStorySection, demo modal). Repara el CTA muerto de
  // ServicesStory («Comenzar Gratis» despachaba este evento sin listener).
  // detail 'register' abre la pestaña de registro; el modal siempre respeta
  // un returnTo ya presente en la URL (p. ej. fijado por el CTA de FC).
  useEffect(() => {
    const handler = (e: Event) => {
      const ce = e as CustomEvent;
      setLoginDefaultTab(ce && ce.detail === 'register' ? 'register' : 'login');
      setShowLoginModal(true);
    };
    window.addEventListener('open-login', handler);
    return () => window.removeEventListener('open-login', handler);
  }, []);

  // FINAL-POLISH-004: «open-demo» — puente para la demostración desde CTAs
  // que no reciben props (cierre de la historia de la plataforma).
  useEffect(() => {
    const handler = () => setShowDemoModal(true);
    window.addEventListener('open-demo', handler);
    return () => window.removeEventListener('open-demo', handler);
  }, []);

  // Smooth scroll to top helper
  const smoothScrollToTop = useCallback(() => {
    const el = document.documentElement;
    const start = el.scrollTop;
    if (start === 0) return;
    const duration = 500;
    const startTime = performance.now();
    const animate = (currentTime: number) => {
      const elapsed = currentTime - startTime;
      const progress = Math.min(elapsed / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      el.scrollTop = start * (1 - eased);
      if (progress < 1) requestAnimationFrame(animate);
    };
    requestAnimationFrame(animate);
  }, []);

  // Scroll-to-top visibility + progress bar + stats + section reveals
  useEffect(() => {
    const handleScroll = () => {
      setShowScrollTop(window.scrollY > window.innerHeight * 0.1);
      setShowChrome(window.scrollY > window.innerHeight * 0.55);
      const docHeight = document.documentElement.scrollHeight - window.innerHeight;
      const progress = docHeight > 0 ? (window.scrollY / docHeight) * 100 : 0;
      setScrollProgress(progress);

      const faqEl = document.getElementById('faq');
      if (faqEl) {
        const r = faqEl.getBoundingClientRect();
        if (r.top < window.innerHeight * 0.85) setFaqInViewState(true);
      }

      // ADN-LANDING-HERO-AND-PAGER-FIX-004: el id real del root de pricing es
      // "pricing" (antes se consultaba "pricing-section", que nunca existió).
      const pricingEl = document.getElementById('pricing');
      if (pricingEl) {
        const r = pricingEl.getBoundingClientRect();
        if (r.top < window.innerHeight * 0.85) setPricingInView(true);
      }

      const featuresEl = document.getElementById('features');
      if (featuresEl && !cinemaModeRef.current) {
        const r = featuresEl.getBoundingClientRect();
        setShowBackToFeatures(r.bottom < 0);
      }

      const footerEl = document.getElementById('footer-section');
      if (footerEl) {
        const r = footerEl.getBoundingClientRect();
        if (r.top < window.innerHeight * 0.9) setFooterInView(true);
      }

      const numSections = sectionIds.length;
      /* ADN-006: en modo cine el scrollspy por posición NO aplica — los ids
         viven en las escenas del escenario fijado (geometría constante
         respecto al viewport, no posición de página). El capítulo activo y
         la profundidad los publica CinemaStage (onChapterProgress) desde el
         progreso real del timeline maestro. */
      if (!cinemaModeRef.current) {
        let activeAct = 0;
        let depth = 0;
        const activationLine = window.innerHeight * 0.5;
        for (let i = 0; i < numSections; i++) {
          const el = document.getElementById(sectionIds[i]);
          if (!el) continue;
          const rect = el.getBoundingClientRect();
          if (rect.top <= activationLine) {
            activeAct = i;
            depth = Math.min(1, Math.max(0, (activationLine - rect.top) / Math.max(rect.height, 1)));
          } else {
            break;
          }
        }
        setSectionProgress(activeAct + depth);
        // ADN-LANDING-HERO-AND-PAGER-FIX-004 §5.2 — scrollspy por posición:
        // el punto activo se deriva del mismo cálculo de progreso (posición del
        // top de cada sección respecto al viewport), determinista para secciones
        // de CUALQUIER altura. (El IntersectionObserver con threshold 0.3 nunca
        // disparaba en secciones >3× viewport — p. ej. "como-funciona" (5900px)
        // solo alcanza ~15% visible → el punto activo no sincronizaba.)
        // ADN-005: ahora sobre wrappers de acto — capítulos, no secciones.
        setActiveSection(Math.min(numSections - 1, Math.max(0, activeAct)));
      }
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    handleScroll(); // estado correcto al montar (p. ej. carga con hash de sección)
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  // ADN-LANDING-HERO-AND-PAGER-FIX-004 §5.2: el punto activo se calcula por
  // posición en el scroll handler (ver comentario en el bucle de progreso).
  // Un IntersectionObserver por umbral es insuficiente para secciones más
  // altas que el viewport. Estado inicial: sección 1 (hero) hasta primer scroll.

  const triggeredSections = useRef<Set<string>>(new Set());

  useEffect(() => {
    const sectionObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const target = entry.target;
          const sectionMap: Array<[HTMLElement | null, string, () => void]> = [
            [heroRef.current, 'hero', () => setHeroInView(true)],

            [featuresRef.current, 'features', () => setFeaturesInView(true)],
            [pricingRef.current, 'pricing', () => setPricingInView(true)],
            [faqRef.current, 'faq', () => setFaqInViewState(true)],
            [footerRef.current, 'footer', () => setFooterInView(true)],
          ];
          for (const [el, key, setter] of sectionMap) {
            if (target === el && !triggeredSections.current.has(key)) {
              triggeredSections.current.add(key);
              setter();
            }
          }
        });
      },
      { threshold: 0.15, rootMargin: '0px 0px -50px 0px' },
    );
    [heroRef, featuresRef, pricingRef, faqRef, footerRef].forEach((r) => {
      if (r.current) sectionObserver.observe(r.current);
    });
    return () => sectionObserver.disconnect();
  }, []);

  // FIX (2026-07-18): sin toggle de theme — landing siempre dark
  const handleToggleTheme = useCallback(() => {}, []);

  const toggleFaq = useCallback((index: number) => {
    setOpenFaq(openFaq === index ? null : index);
  }, [openFaq]);

  const handleContactSubmit = useCallback(() => {
    if (!contactForm.name.trim() || !contactForm.email.trim()) {
      toast.error('Por favor, completa los campos requeridos');
      return;
    }
    // FIX #004: Contact form no simulado — informa al usuario
    toast.info('En breve', { description: 'El formulario de contacto estará conectado pronto. Mientras tanto, escríbenos a adrianpompasantana@gmail.com o llama al +53 53183215' });
    setShowContactModal(false);
    setContactForm({ name: '', email: '', company: '', phone: '', message: '' });
  }, [contactForm]);

  // ADN-LANDING-HERO-AND-PAGER-FIX-004 §5.2: pager, atajos y drawer comparten
  // la navegación por ID real (scrollToSectionById). `scrollToSection` se
  // conserva como alias estable para el drawer móvil y usos existentes.
  const scrollToSection = scrollToSectionById;

  /* ADN-006 — Registro de escenas del escenario persistente (solo se construye
     una vez; el hero, los CAMINOS y el FAQ se inyectan con su contenido vivo
     — props y estado del propietario). Índices robustos por id canónico:
     hero → primera escena del capítulo 0; los CAMINOS viven justo después
     (misma escena de capítulo, ADN-ENHANCED-AMBIENT-001); faq → primera
     escena del capítulo 4. */
  const cinemaScenes = useMemo(() => {
    const scenes = buildCinemaScenes({
      onSignup: () => {
        setLoginDefaultTab('register');
        setShowLoginModal(true);
      },
      onOpenDemo: () => setShowDemoModal(true),
      onSeeFeatures: () => scrollToSectionById(2),
    });
    const heroIdx = scenes.findIndex((s) => s.id === 'hero');
    scenes[heroIdx] = {
      ...scenes[heroIdx],
      content: (
        <HeroSection
          heroInView={heroInView}
          showMobileNav={showMobileNav}
          leftPanelRef={leftPanelRef}
          heroRef={heroRef}
          setShowLoginModal={setShowLoginModal}
          setShowMobileNav={setShowMobileNav}
          setShowCommandPalette={setShowCommandPalette}
          setLoginDefaultTab={setLoginDefaultTab}
          exitProgress={heroExitMv}
          onConocer={scrollToSecondPresentation}
        />
      ),
    };
    /* FINAL-POLISH-004 — ESCENA 01 del INICIO: la segunda presentación es el
       PROBLEMA («Menos malabares, más negocio» + los cuatro malabares → un
       solo sistema). Contenido vivo: ProblemSection variant="scene" — la
       coreografía de entrada la aporta el escenario (inKind 'sweep').
       onContinue pasa al capítulo TODO CONECTADO por navegación canónica. */
    const problemaIdx = heroIdx + 1;
    scenes[problemaIdx] = {
      ...scenes[problemaIdx],
      content: (
        <SceneFrame className="items-center">
          <ProblemSection
            variant="scene"
            onContinue={() => scrollToSectionById(1)}
          />
        </SceneFrame>
      ),
    };
    /* FINAL-POLISH-004 — ESCENA 05 del ACCESO: los tres caminos de entrada
       viven en el capítulo PRECIOS (id 'pricing'), DESPUÉS de que el relato
       explicó el problema, la conexión, las herramientas y la plataforma.
       Contenido vivo: PathsAccessSection variant="scene". */
    const accesoIdx = scenes.findIndex((s) => s.id === 'pricing');
    scenes[accesoIdx] = {
      ...scenes[accesoIdx],
      content: (
        <SceneFrame className="items-center">
          <PathsAccessSection
            variant="scene"
            setShowLoginModal={setShowLoginModal}
            setLoginDefaultTab={setLoginDefaultTab}
            onOpenDemo={() => setShowDemoModal(true)}
          />
        </SceneFrame>
      ),
    };
    const faqIdx = scenes.findIndex((s) => s.id === 'faq');
    scenes[faqIdx] = {
      ...scenes[faqIdx],
      content: (
        <SceneFrame className="items-center">
          <div className="mx-auto w-full max-w-3xl">
            <FAQSection
              /* En el escenario el panel está fuera de turno (visibility:hidden)
                 hasta su escena: el gate por inView nunca dispararía — la escena
                 entra ya asentada y el movimiento lo aporta la transición.
                 compact: 7 preguntas + tabs + búsqueda caben en 100svh. */
              compact
              faqInViewState={true}
              openFaq={openFaq}
              toggleFaq={toggleFaq}
              faqFeedback={faqFeedback}
              setFaqFeedback={setFaqFeedback}
              faqRef={faqRef}
            />
          </div>
        </SceneFrame>
      ),
    };
    return scenes;
    /* openFaq/faqFeedback/toggleFaq SÍ van en deps: el acordeón del FAQ es
       estado vivo y el re-render reusa los mismos nodos de panel (las keys
       del escenario son estables), así que el timeline de GSAP sigue
       apuntando a los mismos elementos. */
  }, [scrollToSectionById, heroExitMv, faqRef, heroRef, leftPanelRef, openFaq, faqFeedback, toggleFaq]);

  // Demo modal uses InteractiveDemo (self-contained playback)

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      /* atajos 1-5 → navegación por ID real (fix punto 2 — ver scrollToSectionById) */
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) return;
      if (e.key === '?') { e.preventDefault(); setShowShortcutsModal((prev) => !prev); }
      // FIX (2026-07-18): 'T' theme toggle removed — landing is always dark.
      if (e.key >= '1' && e.key <= '5') { scrollToSectionById(parseInt(e.key) - 1); }
      if ((e.key === 'c' || e.key === 'C') && !e.ctrlKey && !e.metaKey) { e.preventDefault(); setShowContactModal(true); }
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') { e.preventDefault(); setShowCommandPalette((prev) => !prev); }
      /* ADN-005 §10 — teclado de capítulos: PageDown/PageUp/Home/End avanzan
         o retroceden POR ACTO (el teclado no debe quedar a mitad de una
         transición). Se ignora si hay un modal abierto (sin trampas de foco). */
      const modalOpen = showShortcutsModal || showContactModal || showCommandPalette || showLoginModal || showDemoModal || showMobileNav || activeFooterModal !== null;
      if (modalOpen) {
        if (e.key === 'Escape') { setShowShortcutsModal(false); setShowContactModal(false); setShowCommandPalette(false); }
        return;
      }
      if (e.key === 'PageDown') { e.preventDefault(); scrollToSectionById(Math.min(activeSection + 1, sectionIds.length - 1)); }
      else if (e.key === 'PageUp') { e.preventDefault(); scrollToSectionById(Math.max(activeSection - 1, 0)); }
      else if (e.key === 'Home') { e.preventDefault(); scrollToSectionById(0); }
      else if (e.key === 'End') { e.preventDefault(); scrollToSectionById(sectionIds.length - 1); }
      if (e.key === 'Escape') { setShowShortcutsModal(false); setShowContactModal(false); setShowCommandPalette(false); }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeSection, showShortcutsModal, showContactModal, showCommandPalette, showLoginModal, showDemoModal, showMobileNav, activeFooterModal, scrollToSectionById]);

  return (
    <div id="landing-root" className="landing-tokens min-h-screen flex flex-col bg-[#05070A] pb-[env(safe-area-inset-bottom)]">
      {/* ─── ADNEGOCIO-LANDING-CINEMATIC-EXPERIENCE-001 — SPLASH NUMÉRICO ───
          Secuencia de arranque (000→100) UNA VEZ POR SESIÓN: espera al
          CostProLoader existente, no bloquea (pointer-events:none, header y
          pager clicables desde el primer frame), saltable con tecla/clic y
          omitida en prefers-reduced-motion. Su barrido de salida revela la
          escena del hero a mitad de cascada (ART_DIRECTION.md §6). Se
          autogestiona: si ya se vio en la sesión, no renderiza nada. ─── */}
      <AdnSplash />

      {/* ─── Reading Progress Bar ─── */}
      <div className="fixed top-0 left-0 right-0 z-50 h-1 pointer-events-none">
        <div className="h-full w-full bg-white/5" />
        <div
          className={`h-full bg-gradient-to-r from-emerald-400 via-green-400 to-emerald-500 transition-[width] duration-150 ease-out shadow-[0_0_8px_rgba(34,197,94,0.4)]${scrollProgress > 90 ? ' scroll-progress-near-complete' : ''}`}
          style={{ width: `${scrollProgress}%` }}
          role="progressbar"
          aria-valuenow={Math.round(scrollProgress)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Progreso de lectura"
        />
      </div>

      {/* ─── CONSISTENCIA-005 §3: el rótulo flotante «NN%» se RETIRA — ruido
          visual duplicado: el progreso real ya lo comunican la barra superior,
          el hilo del ActPager y su contador «01 / 05» + nombre de capítulo. ─── */}

      {/* ─── ADN-005 — Navegador de capítulos (la línea ADN) ─── */}
      <ActPager
        active={activeSection}
        progress={sectionProgress}
        labels={sectionLabels}
        onSelect={scrollToSectionById}
      />

      {/* ─── Header fijo del landing (chrome persistente, fuera de las escenas:
          un ancestro con transform convertiría su position:fixed en absoluto).
          CONSISTENCIA-005 §2: SIEMPRE visible, también en la primera pantalla —
          el mismo menú superior en todo el recorrido. ─── */}
      <LandingHeader
        showMobileNav={showMobileNav}
        setShowMobileNav={setShowMobileNav}
        setShowLoginModal={setShowLoginModal}
        setLoginDefaultTab={setLoginDefaultTab}
        onNavigate={scrollToSectionById}
      />

      {/* ─── PROMO BANNER — chrome global bajo el header (ADN-005: salió de la
          escena del hero; reestilizado editorial de la misión 002). El spacer
          de 72px reproduce el hueco del header fijo del diseño original —
          ahora a nivel raíz, para que la escena fijada sea un 100svh limpio.
          CONSISTENCIA-005: sigue gateado por showChrome (entra con la segunda
          presentación); el header ya no depende de él. ─── */}
      <div aria-hidden="true" className="h-[72px] shrink-0" />
      <AnimatePresence>
        {showPromo && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            /* MISIÓN MOTION-REFINEMENT-003 (§3 — chrome de la 1ª presentación):
               la opacidad también se gatea por showChrome DENTRO de animate —
               con `style={{opacity}}` framer-motion la pisaba con el valor
               animado y el banner se veía en la primera presentación. */
            animate={{ height: 36, opacity: showChrome ? 1 : 0 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.4, ease: 'easeOut' }}
            className="relative overflow-hidden w-full bg-[#060b09]/95 border-b border-[#22c55e]/25 shrink-0 z-30"
            style={{ pointerEvents: showChrome ? 'auto' : 'none' }}
          >
            <div className="relative flex items-center justify-center px-9 h-9 gap-2.5">
              <span className="h-1.5 w-1.5 rounded-full bg-[#22c55e] shrink-0" aria-hidden="true" />
              <span className="font-mono text-[11px] text-white/70 tracking-wide truncate">
                Plataforma multi-tienda · Vitrina digital por tienda · Ficha de Costo gratis
              </span>
              <button
                type="button"
                onClick={handleDismissPromo}
                className="absolute right-2 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center transition-colors pointer-events-auto"
                aria-label="Cerrar promoción"
              >
                <X className="w-3 h-3 text-white" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ═══ UNA EXPERIENCIA, CINCO CAPÍTULOS (ADN-006) ═══
          MODO CINE (escritorio ≥1024px × ≥620px, sin reduced-motion, con
          contenido que cabe — sonda de ajuste; CP-FIX responsive 2026-11-20):
          ESCENARIO PERSISTENTE — un stage fijado de 100svh donde las 15
          escenas se SUSTITUYEN unas a otras con transiciones coreografiadas
          (GSAP ScrollTrigger: scrub lineal al gesto + snap direccional
          interrumpible). El visitante NO baja por una página: pasa de una
          escena completa a la siguiente.

          MODO FLUJO (móvil / tablet / alturas cortas / reduced-motion /
          contenido que desborda / fallo del motor): las mismas cinco áreas
          en flujo nativo con sus ids canónicos. */}
      {cinemaMode ? (
        <CinemaModeBoundary onError={handleCinemaError}>
          <CinemaStage
            scenes={cinemaScenes}
            registerControls={handleRegisterControls}
            onChapterProgress={handleChapterProgress}
            heroExitMv={heroExitMv}
            onContentOverflow={handleCinemaOverflow}
          />
          {/* COIN-TRANSITION-001 → CINEMATIC-LIGHTING-001 — la luz ambiental
              del cruce (PUSH/PUFF): overlay fijo sobre el escenario (z-30,
              bajo el header/pager z-40), pointer-events-none. La función es
              del progreso del scroll — rebobinable al subir; la viñeta previa
              cierra el túnel con suavidad y la luminancia discreta acompaña
              la sustitución de escenas (el solape del corredor GSAP garantiza
              la continuidad — sin fogonazos ni cortes). */}
          <AdnPuff variant="cine" progress={heroExitMv} />
        </CinemaModeBoundary>
      ) : (
      <main id="main-content">
        {/* ── CAPÍTULO 1 · INICIO (flujo nativo) ── */}
        <ActStage id="hero" act={1} className="bg-[#05070A]">
          <HeroSection
            heroInView={heroInView}
            showMobileNav={showMobileNav}
            leftPanelRef={leftPanelRef}
            heroRef={heroRef}
            setShowLoginModal={setShowLoginModal}
            setShowMobileNav={setShowMobileNav}
            setShowCommandPalette={setShowCommandPalette}
            setLoginDefaultTab={setLoginDefaultTab}
            onConocer={scrollToSecondPresentation}
          />

          {/* ── SEGUNDA PRESENTACIÓN (FINAL-POLISH-004 · escena 01) ──
              El problema de la dispersión y la transformación hacia un solo
              sistema. Sin selector de caminos: los tres accesos viven en la
              escena 05 (capítulo PRECIOS). En modo cine esta pieza es una
              escena del escenario (ver cinemaScenes). */}
          <ProblemSection variant="flow" />
        </ActStage>

        {/* ── CAPÍTULO 2 · TODO CONECTADO (flujo nativo) ── */}
        <ActStage id="como-funciona" act={2} className="relative bg-[#020617]">
          {/* ── MULTI-STORE VISUAL — el ecosistema conectado (escena 02) ── */}
          <MultiStoreVisualSection />
        </ActStage>

        {/* ── CAPÍTULO 3 · FUNCIONALIDADES + PLATAFORMA (escenas 03-04) ── */}
        <ActStage id="features" act={3} className="relative bg-[#05070A]">
          <FeaturesSection
            featuresInView={featuresInView}
            featuresRef={featuresRef}
          />

          <SectionDivider />

          {/* ── SERVICES STORY — UNA SOLA PLATAFORMA (escena 04): la interfaz
              real y la experiencia de operación como protagonistas ── */}
          <ServicesStorySection />
        </ActStage>

        <SectionDivider />

        {/* ── CAPÍTULO 4 · ACCESO + PRECIOS (escena 05) ── */}
        <ActStage id="pricing" act={4} className="relative bg-[#05070A]">
          {/* ── CAMINOS DE ENTRADA (escena 05 — jerarquía inferior) ── */}
          <PathsAccessSection
            variant="flow"
            setShowLoginModal={setShowLoginModal}
            setLoginDefaultTab={setLoginDefaultTab}
            onOpenDemo={() => setShowDemoModal(true)}
          />

          <SectionDivider />

          <PricingSection
            pricingInView={pricingInView}
            pricingRef={pricingRef}
            onSignup={() => {
              setLoginDefaultTab('register');
              setShowLoginModal(true);
            }}
          />
        </ActStage>

        <SectionDivider />

        {/* ── CAPÍTULO 5 · AYUDA + CIERRE ── */}
        <ActStage id="faq" act={5} className="relative bg-[#05070A]">
          <FAQSection
            faqInViewState={faqInViewState}
            openFaq={openFaq}
            toggleFaq={toggleFaq}
            faqFeedback={faqFeedback}
            setFaqFeedback={setFaqFeedback}
            faqRef={faqRef}
          />

          <SectionDivider />

          {/* ── NOVEDADES (CP-LANDING-NEWS-ACCESS-001) — tarjeta destacada de
              acceso a la vista pública existente /gaceta (El Diario Contable,
              ADN-011): Gaceta Oficial de Cuba + Actualizaciones de ADNegocio.
              En modo cine la escena de cierre lleva su versión compacta. ── */}
          <NovedadesCard />

          <SectionDivider />

          {/* ── FINAL CTA (compacto: convive con el FAQ en el capítulo 5) ── */}
          <FinalCTASection
            compact
            onOpenDemo={() => setShowDemoModal(true)}
            onSignup={() => {
              setLoginDefaultTab('register');
              setShowLoginModal(true);
            }}
          />
        </ActStage>
      </main>
      )}

      {/* ─── FOOTER ─── */}
      <FooterSection
        footerInView={footerInView}
        showCookieBanner={showCookieBanner}
        footerRef={footerRef}
        handleReopenCookieSettings={handleReopenCookieSettings}
        onContactClick={() => setShowContactModal(true)}
        onLinkClick={setActiveFooterModal}
      />

      {/* ─── Floating Elements ─── */}
      <FloatingElements
        showScrollTop={showScrollTop}
        scrollProgress={scrollProgress}
        showBackToFeatures={showBackToFeatures}
        showConfetti={showConfetti}
        mounted={mounted}
        smoothScrollToTop={smoothScrollToTop}
        setShowShortcutsModal={setShowShortcutsModal}
        scrollToSection={scrollToSection}
        featuresRef={featuresRef}
      />

      {/* ─── MODALS ─── */}
      <ShortcutsModal
        showShortcutsModal={showShortcutsModal}
        setShowShortcutsModal={setShowShortcutsModal}
        shortcutsSearch={shortcutsSearch}
        setShortcutsSearch={setShortcutsSearch}
      />
      <InteractiveDemoModal
        showDemoModal={showDemoModal}
        setShowDemoModal={setShowDemoModal}
      />
      <ContactModal
        showContactModal={showContactModal}
        setShowContactModal={setShowContactModal}
        contactForm={contactForm}
        setContactForm={setContactForm}
        handleContactSubmit={handleContactSubmit}
      />
      <LoginModal showLoginModal={showLoginModal} setShowLoginModal={handleLoginModalChange} defaultTab={loginDefaultTab} />
      <FooterModals activeModal={activeFooterModal} onClose={() => setActiveFooterModal(null)} />

      {/* ─── COMMAND PALETTE (Ctrl+K) ─── */}
      <CommandPalette
        isOpen={showCommandPalette}
        onClose={() => setShowCommandPalette(false)}
        onNavigate={(sectionId) => {
          /* ADN-006: en modo cine la navegación pasa por el controlador del
             escenario (gotoChapter); en flujo, scrollIntoView por ID. */
          const idx = sectionIds.indexOf(sectionId);
          if (idx >= 0) {
            scrollToSectionById(idx);
            return;
          }
          document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }}
        onLogin={() => setShowLoginModal(true)}
        onDemo={() => setShowDemoModal(true)}
        onContact={() => setShowContactModal(true)}
        onToggleTheme={handleToggleTheme}
        onShortcuts={() => setShowShortcutsModal(true)}
      />

      {/* ─── Cookie consent is now handled globally by <CookieConsent /> in layout.tsx ─── */}

      {/* ─── Mobile Navigation Drawer ─── */}
      <AnimatePresence>
        {showMobileNav && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.3 }}
              className="fixed inset-0 z-[70] drawer-overlay lg:hidden"
              onClick={() => setShowMobileNav(false)}
              aria-hidden="true"
            />
            <motion.div
              initial={{ x: -280 }}
              animate={{ x: 0 }}
              exit={{ x: -280 }}
              transition={{ type: 'spring', stiffness: 300, damping: 30 }}
              className="fixed top-0 left-0 bottom-0 z-[80] w-[280px] bg-[#0a0f1a] dark:bg-[#070c18] border-r border-white/[0.06] shadow-2xl lg:hidden flex flex-col mobile-nav-slide-enter"
            >
              <div className="flex items-center justify-between p-5 border-b border-white/[0.06]">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-lg bg-[#22c55e]/15 border border-[#22c55e]/20 flex items-center justify-center">
                    <Lock className="w-4 h-4 text-[#22c55e]" />
                  </div>
                  <BrandWordmark className="text-lg font-bold tracking-tight text-white font-[family-name:var(--font-space-grotesk)]" />
                </div>
                <button onClick={() => setShowMobileNav(false)} className="w-8 h-8 rounded-lg bg-white/[0.06] border border-white/[0.08] flex items-center justify-center hover:bg-white/10 transition-colors" aria-label="Cerrar menú">
                  <X className="w-4 h-4 text-white/60" />
                </button>
              </div>
              <nav aria-label="Navegación principal" className="flex-1 py-4 px-3 space-y-1 overflow-y-auto">
                {/* CP-LANDING-NEWS-ACCESS-001 — «Novedades» primero: en móvil el
                    acceso debe estar disponible desde el menú SIN desplazamientos
                    innecesarios (§3). Ruta real a /gaceta (El Diario Contable),
                    diferenciada con acento verde + icono; los capítulos siguen
                    debajo en su orden original. */}
                <Link
                  href="/gaceta"
                  data-testid="drawer-novedades"
                  onClick={() => setShowMobileNav(false)}
                  className="mb-2 flex w-full items-center gap-3 rounded-lg border border-[#22c55e]/25 bg-[#22c55e]/[0.08] px-4 py-3.5 text-sm font-semibold text-[#22c55e] transition-colors min-h-[44px] hover:bg-[#22c55e]/15"
                >
                  <Newspaper className="h-4 w-4 shrink-0" aria-hidden="true" />
                  Novedades
                  <span
                    aria-hidden="true"
                    className="ml-auto relative flex h-1.5 w-1.5 rounded-full bg-[#22c55e]"
                  >
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#22c55e] opacity-60 motion-reduce:hidden" />
                  </span>
                </Link>
                {sectionLabels.map((label, idx) => (
                  <button
                    key={sectionIds[idx]}
                    onClick={() => { scrollToSection(idx); setShowMobileNav(false); }}
                    className={`w-full flex items-center gap-3 px-4 py-3.5 rounded-lg text-sm font-medium transition-all duration-200 min-h-[44px] ${activeSection === idx ? 'bg-[#22c55e]/10 text-[#22c55e] border border-[#22c55e]/15' : 'text-white/60 hover:text-white/90 hover:bg-white/[0.04] border border-transparent'}`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full transition-all duration-200 ${activeSection === idx ? 'bg-[#22c55e]' : 'bg-white/20'}`} />
                    {label}
                  </button>
                ))}
              </nav>
              <div className="p-4 border-t border-white/[0.06]">
                {/* FIX-ENTRY (2026-09-20): drawer = SOLO navegación. Los tres caminos
                    (Plataforma · Ficha de Costo · Demostración) viven únicamente en el
                    selector del hero — el menú móvil ya no compite con esa decisión. */}
                <p className="text-[11px] text-white/40 text-center px-2">
                  Los accesos a la plataforma, Ficha de Costo y Demo están al inicio de la página.
                </p>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
