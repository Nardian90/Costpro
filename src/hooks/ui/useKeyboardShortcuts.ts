'use client';

import { useEffect, useCallback } from 'react';
import { useUIStore, ViewType } from '@/store';
// ADN-ENTRADA-BLOQUEO-001 (misión §9): con la sesión bloqueada, los atajos
// globales NO operan — no se puede navegar ni abrir paneles por teclado.
import { useScreensaverStore } from '@/store/screensaver-store';

interface ShortcutConfig {
  key: string;
  ctrlOrCmd: boolean;
  alt?: boolean;
  shift?: boolean;
  handler: () => void;
  description: string;
  global?: boolean;
}

export const SHORTCUTS_REGISTRY: { key: string; label: string; description: string }[] = [
  { key: 'Ctrl+K', label: 'Command Palette', description: 'Abrir paleta de comandos' },
  { key: 'Ctrl+B', label: 'Toggle Sidebar', description: 'Mostrar/ocultar barra lateral' },
  { key: 'Ctrl+/', label: 'Keyboard Help', description: 'Ver atajos de teclado' },
  // GATE 1 §1: un solo concepto — Ctrl+1 = Inicio (dashboard)
  { key: 'Ctrl+1', label: 'Inicio', description: 'Ir a Inicio (dashboard)' },
  // GATE 1.3: label alineado con la navegación ("Vender"); destino intacto
  // F4 (IA-F12): la descripción también se alinea — "Terminal de Venta" es el
  // término retirado (solo sobrevive como keyword de búsqueda en la definición).
  { key: 'Ctrl+2', label: 'Vender', description: 'Ir a Vender (POS)' },
  { key: 'Ctrl+3', label: 'Inventario', description: 'Ir al Stock Actual' },
  // P2-4: implementados pero no documentados — ahora en el registro
  { key: 'Ctrl+4', label: 'IPV', description: 'Ir al módulo IPV (EN DESARROLLO, admin)' },
  { key: 'Ctrl+5', label: 'Fichas de Costo', description: 'Ir al módulo de fichas de costo' },
  { key: 'Escape', label: 'Close', description: 'Cerrar panel/modal activo' },
  { key: 'Ctrl+Shift+H', label: 'Help', description: 'Ir al Centro de Ayuda' },
];

/**
 * Global keyboard shortcuts hook.
 * Registers document-level keydown listeners for navigation shortcuts.
 */
export function useKeyboardShortcuts() {
  const { 
    setCurrentView, 
    toggleSidebar, 
    setSidebarState,
    isCalculatorOpen, 
    setIsCalculatorOpen,
    isChatBotOpen,
    setIsChatBotOpen,
    currentView
  } = useUIStore();

  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    // MISIÓN ADN-ENTRADA-BLOQUEO-001 (§9): bloqueado = sin atajos. El shell está
    // inert (sin foco/clic), pero estos listeners viven en window: el guard
    // evita acciones ciegas (navegar, abrir paleta) mientras la pantalla de
    // bloqueo cubre la aplicación.
    if (useScreensaverStore.getState().active) return;
    const tag = (e.target as HTMLElement).tagName;
    const isInInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target as HTMLElement).isContentEditable;

    // QW-7: Permitir Ctrl+/Cmd+ combinaciones incluso dentro de inputs
    // (ej: Ctrl+2 para ir a POS mientras escribes en el buscador)
    const isMod = e.ctrlKey || e.metaKey;
    if (isInInput && !isMod) {
      return; // Solo bloquear atajos sin Ctrl/Cmd dentro de inputs
    }

    // Ctrl+K — already handled by CommandPalette internally
    // Ctrl+/ — Open keyboard help modal (dispatches custom event)
    if (isMod && e.key === '/') {
      e.preventDefault();
      window.dispatchEvent(new CustomEvent('toggle-keyboard-help'));
      return;
    }

    // Ctrl+B — Toggle sidebar
    if (isMod && e.key === 'b') {
      e.preventDefault();
      toggleSidebar();
      return;
    }

    // Ctrl+1 — Dashboard
    if (isMod && e.key === '1') {
      e.preventDefault();
      setCurrentView('dashboard');
      return;
    }

    // Ctrl+2 — POS
    if (isMod && e.key === '2') {
      e.preventDefault();
      setCurrentView('pos');
      return;
    }

    // Ctrl+3 — Inventory
    if (isMod && e.key === '3') {
      e.preventDefault();
      setCurrentView('inventory');
      return;
    }

    // Ctrl+4 — IPV
    if (isMod && e.key === '4') {
      e.preventDefault();
      setCurrentView('ipv');
      return;
    }

    // Ctrl+5 — Costos
    if (isMod && e.key === '5') {
      e.preventDefault();
      setCurrentView('cost-sheets');
      return;
    }

    // Ctrl+Shift+H — Help
    if (isMod && e.shiftKey && (e.key === 'h' || e.key === 'H')) {
      e.preventDefault();
      setCurrentView('help');
      return;
    }

    // Escape — Close overlays
    if (e.key === 'Escape') {
      if (isCalculatorOpen) {
        setIsCalculatorOpen(false);
        return;
      }
      if (isChatBotOpen) {
        setIsChatBotOpen(false);
        return;
      }
    }
  }, [
    setCurrentView, toggleSidebar, setSidebarState,
    isCalculatorOpen, setIsCalculatorOpen,
    isChatBotOpen, setIsChatBotOpen, currentView
  ]);

  useEffect(() => {
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [handleKeyDown]);
}
