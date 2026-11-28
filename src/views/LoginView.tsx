/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Dedicated Public Authentication View (LoginView.tsx)
 * Top-level Zoho Catalyst Hosted Login (`window.location.assign`) with clean History API
 * `/auth/callback` return + HMAC Session Exchange, and Local Demo Mode.
 */

import React, { useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import { authBridge, buildCleanCatalystCallbackUrl } from '../services/catalystClient';

function detectIframeHost(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export const LoginView: React.FC = () => {
  const {
    startDemoMode,
    redirectPath,
    authError,
    showToast,
    navigate,
  } = useApp();

  const [isRedirecting, setIsRedirecting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const isInIframe = useMemo(() => detectIframeHost(), []);
  const cleanRedirectUri = useMemo(() => buildCleanCatalystCallbackUrl(), []);

  const handleHostedLogin = async () => {
    setErrorMessage(null);
    setIsRedirecting(true);
    try {
      if (typeof window !== 'undefined' && redirectPath && redirectPath !== 'landing' && redirectPath !== 'login') {
        try {
          sessionStorage.setItem('vigor_post_login_path', redirectPath);
        } catch {
          // Ignore storage restrictions
        }
      }
      await authBridge.startHostedLogin('/auth/callback');
    } catch (err: any) {
      setIsRedirecting(false);
      setErrorMessage(err?.message || 'Error al redirigir a Zoho Catalyst Hosted Login.');
    }
  };

  const handleOpenInNewTab = () => {
    if (typeof window === 'undefined') return;
    window.open(window.location.href, '_blank', 'noopener,noreferrer');
  };

  const handleLaunchDemo = () => {
    setErrorMessage(null);
    startDemoMode('Atleta Pro', 'Camilo R. (Demo)', 'camilo@vigor.co');
    showToast('Modo Demostración activado como Camilo R.', 'success');
  };

  const visibleError = errorMessage || authError;

  return (
    <div className="min-h-screen bg-surface flex flex-col justify-center items-center p-4 sm:p-6 lg:p-8 antialiased">
      {/* Background radial accent */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden flex items-center justify-center opacity-30">
        <div className="w-[600px] h-[600px] rounded-full bg-primary/10 blur-[120px]" />
      </div>

      <div className="relative w-full max-w-lg">
        <div className="mb-4 flex items-center justify-start">
          <button
            type="button"
            onClick={() => navigate('landing')}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-on-surface-variant hover:text-primary transition-colors cursor-pointer"
          >
            <span className="material-symbols-outlined text-base">arrow_back</span>
            <span>Volver a la página principal</span>
          </button>
        </div>

        {/* Brand Header */}
        <div className="text-center mb-6">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-primary text-on-primary shadow-lg shadow-primary/25 mb-3">
            <span className="material-symbols-outlined text-3xl">vital_signs</span>
          </div>
          <h1 className="font-headline-sm text-2xl sm:text-3xl font-black tracking-tight text-on-surface">
            VIGOR<span className="text-primary">CORE</span>
          </h1>
          <p className="font-label-sm text-sm text-on-surface-variant mt-1">
            Plataforma Privada de Alto Rendimiento, Nutrición y Fuerza
          </p>
        </div>

        {/* Redirect Notice Banner */}
        {redirectPath && (
          <div className="mb-4 p-3.5 bg-primary-container/15 border border-primary/30 rounded-xl text-xs text-on-surface flex items-center gap-2.5 shadow-xs">
            <span className="material-symbols-outlined text-primary text-lg shrink-0">lock</span>
            <div>
              <span className="font-semibold block text-primary">Acceso Restringido</span>
              Inicia sesión para continuar hacia la vista solicitada.
            </div>
          </div>
        )}

        {/* Error Alert */}
        {visibleError && (
          <div className="mb-4 p-3.5 bg-error-container/20 border border-error/30 rounded-xl text-xs text-error space-y-2.5">
            <div className="flex items-start gap-2.5">
              <span className="material-symbols-outlined text-error text-lg shrink-0 mt-0.5">error</span>
              <div className="flex-1 font-medium">{visibleError}</div>
            </div>
            {isInIframe && (
              <div className="flex flex-wrap gap-2 pl-7">
                <button
                  type="button"
                  onClick={handleOpenInNewTab}
                  className="px-3 py-1.5 rounded-lg bg-amber-600 text-white font-semibold text-[11px] hover:bg-amber-700 transition-colors cursor-pointer"
                >
                  Abrir en pestaña nueva
                </button>
              </div>
            )}
          </div>
        )}

        {/* Main Card */}
        <div className="bg-surface-container-lowest rounded-2xl border border-surface-container shadow-xl overflow-hidden p-5 sm:p-7 space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-xl">verified_user</span>
            </div>
            <div>
              <h2 className="text-base font-bold text-on-surface">
                Acceso Seguro con Zoho Catalyst
              </h2>
              <p className="text-xs text-on-surface-variant">
                Hosted Login Top-Level · Sesión HMAC HttpOnly
              </p>
            </div>
          </div>

          <div className="rounded-xl bg-surface-container-low/70 border border-surface-container p-4 space-y-2 text-xs text-on-surface-variant">
            <p className="leading-relaxed">
              Serás redirigido al portal oficial de autenticación de Zoho Catalyst en navegación completa y regresarás automáticamente a{' '}
              <code className="font-mono text-[11px] text-on-surface bg-surface-container px-1.5 py-0.5 rounded">
                {cleanRedirectUri}
              </code>
              .
            </p>
          </div>

          <button
            type="button"
            onClick={handleHostedLogin}
            disabled={isRedirecting}
            className="w-full py-3.5 px-5 bg-primary hover:bg-primary-container text-on-primary rounded-xl text-sm font-bold shadow-md shadow-primary/20 transition-all flex items-center justify-center gap-2.5 disabled:opacity-60 cursor-pointer"
          >
            <span className={`material-symbols-outlined text-lg ${isRedirecting ? 'animate-spin' : ''}`}>
              {isRedirecting ? 'progress_activity' : 'login'}
            </span>
            <span>
              {isRedirecting ? 'Redirigiendo a Zoho Catalyst...' : 'Iniciar sesión con Zoho Catalyst'}
            </span>
          </button>

          {isInIframe && (
            <button
              type="button"
              onClick={handleOpenInNewTab}
              className="w-full py-2.5 px-4 bg-amber-600/15 hover:bg-amber-600/25 text-amber-700 dark:text-amber-300 border border-amber-500/30 rounded-xl text-xs font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              <span className="material-symbols-outlined text-base">open_in_new</span>
              <span>Abrir en pestaña nueva para iniciar sesión</span>
            </button>
          )}

          {/* Demo Mode Quick Access */}
          <div className="pt-4 border-t border-surface-container/60 flex flex-col sm:flex-row items-center justify-between gap-3">
            <p className="text-[11px] text-on-surface-variant leading-snug text-center sm:text-left">
              Acceso exclusivo por invitación o cuenta autorizada de VigorCore.
            </p>
            <button
              type="button"
              onClick={handleLaunchDemo}
              disabled={isRedirecting}
              className="w-full sm:w-auto shrink-0 py-2 px-4 bg-surface-container-low hover:bg-surface-container text-on-surface rounded-xl text-xs font-semibold border border-surface-container transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <span className="material-symbols-outlined text-sm text-primary">science</span>
              <span>Explorar en Modo Demo</span>
            </button>
          </div>
        </div>

        {/* Footer */}
        <div className="mt-5 text-center text-[11px] text-on-surface-variant/85">
          © 2026 AWD S.A.S. — VigorCore Performance Platform.
        </div>
      </div>
    </div>
  );
};
