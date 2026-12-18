/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Dedicated Public Authentication View (LoginView.tsx)
 * Email + Password authentication backed by Render + Neon PostgreSQL (`vigor_session` HMAC HttpOnly cookie),
 * invitation activation shortcut, and Local Demo Mode.
 */

import React, { useEffect, useState } from 'react';
import { useApp } from '../context/AppContext';
import { navigateBrowserPath, warmupBackendSilently } from '../services/catalystClient';

export const LoginView: React.FC = () => {
  const {
    loginWithEmail,
    startDemoMode,
    redirectPath,
    authError,
    showToast,
    navigate,
  } = useApp();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isWakingServer, setIsWakingServer] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    warmupBackendSilently();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setIsWakingServer(false);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setErrorMessage('Ingresa tu correo electrónico y contraseña.');
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await loginWithEmail(trimmedEmail, password, {
        onWakingUp: () => setIsWakingServer(true),
      });
      if (!result.success) {
        setErrorMessage(result.error || 'No se pudo iniciar sesión. Verifica tus credenciales.');
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Error al conectar con el servidor de autenticación.');
    } finally {
      setIsSubmitting(false);
      setIsWakingServer(false);
    }
  };

  const handleGoToInvitation = () => {
    navigateBrowserPath('/accept-invitation');
    navigate('aceptar-invitacion');
  };

  const handleLaunchDemo = () => {
    setErrorMessage(null);
    startDemoMode('Atleta Pro', 'Camilo R. (Demo)', 'camilo@vigor.co');
    showToast('Modo Demostración activado como Camilo R.', 'success');
  };

  const visibleError = isSubmitting ? null : (errorMessage || authError);

  return (
    <div className="min-h-screen bg-surface flex flex-col justify-center items-center px-4 sm:px-6 lg:px-8 pt-[calc(var(--sat)+1rem)] pb-[max(1rem,var(--sab))] sm:py-6 lg:py-8 antialiased">
      {/* Background radial accent */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden flex items-center justify-center opacity-30">
        <div className="w-[600px] h-[600px] rounded-full bg-primary/10 blur-[120px]" />
      </div>

      <div className="relative w-full max-w-md">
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
          <div
            role="alert"
            className="mb-4 p-3.5 bg-error-container/20 border border-error/30 rounded-xl text-xs text-error flex items-start gap-2.5"
          >
            <span className="material-symbols-outlined text-error text-lg shrink-0 mt-0.5">error</span>
            <div className="flex-1 font-medium">{visibleError}</div>
          </div>
        )}

        {/* Main Card */}
        <div className="bg-surface-container-lowest rounded-2xl border border-surface-container shadow-xl overflow-hidden p-5 sm:p-7 space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-xl">verified_user</span>
            </div>
            <div>
              <h2 className="text-base font-bold text-on-surface">Iniciar Sesión</h2>
              <p className="text-xs text-on-surface-variant">
                Acceso seguro a tu espacio de entrenamiento y nutrición
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="login-email"
                className="block text-xs font-semibold text-on-surface-variant"
              >
                Correo electrónico
              </label>
              <div className="relative">
                <span className="material-symbols-outlined text-base text-on-surface-variant absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none">
                  mail
                </span>
                <input
                  id="login-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="tu@correo.com"
                  disabled={isSubmitting}
                  className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-surface-container-low border border-surface-container text-sm text-on-surface placeholder:text-on-surface-variant/60 focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary transition-all"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="login-password"
                className="block text-xs font-semibold text-on-surface-variant"
              >
                Contraseña
              </label>
              <div className="relative">
                <span className="material-symbols-outlined text-base text-on-surface-variant absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none">
                  lock
                </span>
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="••••••••"
                  disabled={isSubmitting}
                  className="w-full pl-10 pr-11 py-2.5 rounded-xl bg-surface-container-low border border-surface-container text-sm text-on-surface placeholder:text-on-surface-variant/60 focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary transition-all"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(prev => !prev)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-on-surface-variant hover:text-on-surface p-1 cursor-pointer"
                  aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                >
                  <span className="material-symbols-outlined text-lg">
                    {showPassword ? 'visibility_off' : 'visibility'}
                  </span>
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-3 px-5 bg-primary hover:bg-primary-container text-on-primary rounded-xl text-sm font-bold shadow-md shadow-primary/20 transition-all flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
            >
              <span className={`material-symbols-outlined text-lg ${isSubmitting ? 'animate-spin' : ''}`}>
                {isSubmitting ? 'progress_activity' : 'login'}
              </span>
              <span>
                {isSubmitting
                  ? isWakingServer
                    ? 'Despertando servidor, un momento...'
                    : 'Verificando acceso...'
                  : 'Iniciar sesión'}
              </span>
            </button>
            {isSubmitting && isWakingServer && (
              <p className="text-[11px] text-center text-on-surface-variant">
                El servidor estuvo inactivo y está iniciando. Reintentando conexión automáticamente…
              </p>
            )}
          </form>

          <div className="flex items-center justify-center">
            <button
              type="button"
              onClick={handleGoToInvitation}
              disabled={isSubmitting}
              className="text-xs font-medium text-primary hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              <span className="material-symbols-outlined text-sm">confirmation_number</span>
              <span>¿Tienes un código de invitación?</span>
            </button>
          </div>

          {/* Demo Mode Quick Access */}
          <div className="pt-4 border-t border-surface-container/60 flex flex-col sm:flex-row items-center justify-between gap-3">
            <p className="text-[11px] text-on-surface-variant leading-snug text-center sm:text-left">
              Acceso privado para atletas y staff autorizado.
            </p>
            <button
              type="button"
              onClick={handleLaunchDemo}
              disabled={isSubmitting}
              className="w-full sm:w-auto shrink-0 py-2 px-4 bg-surface-container-low hover:bg-surface-container text-on-surface rounded-xl text-xs font-semibold border border-surface-container transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <span className="material-symbols-outlined text-sm text-primary">science</span>
              <span>Explorar en Modo Demo</span>
            </button>
          </div>
        </div>

        {/* Footer */}
        <footer className="mt-6 pt-4 border-t border-outline-variant/40 text-center space-y-2 text-[11px] text-on-surface-variant/90">
          <nav aria-label="Enlaces legales" className="flex flex-wrap items-center justify-center gap-x-3.5 gap-y-1 font-medium">
            <button
              type="button"
              onClick={() => navigate('privacidad')}
              className="hover:text-on-surface hover:underline underline-offset-4 cursor-pointer"
            >
              Privacidad (Habeas Data)
            </button>
            <button
              type="button"
              onClick={() => navigate('terminos')}
              className="hover:text-on-surface hover:underline underline-offset-4 cursor-pointer"
            >
              Términos y Condiciones
            </button>
            <button
              type="button"
              onClick={() => navigate('cookies')}
              className="hover:text-on-surface hover:underline underline-offset-4 cursor-pointer"
            >
              Cookies
            </button>
            <button
              type="button"
              onClick={() => navigate('legal')}
              className="hover:text-on-surface hover:underline underline-offset-4 cursor-pointer"
            >
              Aviso Legal
            </button>
            <a
              href="mailto:soporte@vigorcore.lat"
              className="text-primary hover:underline underline-offset-4"
            >
              Contacto
            </a>
          </nav>
          <p>© 2026 AWD S.A.S. — VigorCore (app.vigorcore.lat)</p>
        </footer>
      </div>
    </div>
  );
};
