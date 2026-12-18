import React, { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { UserAvatar } from '../layout/UserAvatar';
import { formatUserRoleLabel } from '../../utils/roleDisplay';
import { navigateBrowserPath, warmupBackendSilently } from '../../services/catalystClient';

export const AuthModal: React.FC = () => {
  const {
    currentUser,
    isAuthenticated,
    isDemoMode,
    loginWithEmail,
    startDemoMode,
    logout,
    isLoggingOut,
    isAuthModalOpen,
    closeAuthModal,
    navigate,
  } = useApp();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isWakingServer, setIsWakingServer] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (isAuthModalOpen && (!isAuthenticated || isDemoMode)) {
      warmupBackendSilently();
    }
  }, [isAuthModalOpen, isAuthenticated, isDemoMode]);

  if (!isAuthModalOpen) return null;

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
      if (result.success) {
        setPassword('');
        closeAuthModal();
      } else {
        setErrorMessage(result.error || 'No se pudo iniciar sesión. Verifica tus credenciales.');
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Error al iniciar sesión.');
    } finally {
      setIsSubmitting(false);
      setIsWakingServer(false);
    }
  };

  const handleGoToInvitation = () => {
    closeAuthModal();
    navigateBrowserPath('/accept-invitation');
    navigate('aceptar-invitacion');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-inverse-surface/50 backdrop-blur-xs transition-opacity"
        onClick={closeAuthModal}
      />

      {/* Modal Dialog */}
      <div className="relative w-full max-w-md bg-surface-container-lowest rounded-2xl shadow-2xl border border-surface-container overflow-hidden z-10 flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="p-space-lg pb-space-md border-b border-surface-container/40 flex items-start justify-between">
          <div className="flex items-center gap-space-sm">
            <div className="w-10 h-10 rounded-xl bg-primary flex items-center justify-center text-on-primary font-bold shadow-sm">
              <span className="material-symbols-outlined text-2xl">vital_signs</span>
            </div>
            <div>
              <h2 className="font-headline-sm text-headline-sm text-on-surface font-semibold">
                {isAuthenticated && !isDemoMode ? 'Perfil de Usuario' : 'Acceso a VigorCore'}
              </h2>
              <p className="font-label-sm text-label-sm text-on-surface-variant">
                {isAuthenticated && !isDemoMode
                  ? 'Gestión de credenciales y sesión'
                  : 'Inicia sesión con tu correo y contraseña'}
              </p>
            </div>
          </div>
          <button
            onClick={closeAuthModal}
            className="p-1.5 rounded-lg text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors cursor-pointer"
            title="Cerrar"
            type="button"
          >
            <span className="material-symbols-outlined text-xl">close</span>
          </button>
        </div>

        {/* Content Body */}
        <div className="p-space-lg overflow-y-auto space-y-4">
          {isAuthenticated && currentUser && (
            <div className="flex flex-col gap-space-md">
              <div className="flex items-center gap-space-md p-space-md bg-surface-container-low rounded-xl border border-surface-container">
                <UserAvatar
                  name={currentUser.name}
                  avatarUrl={currentUser.avatarUrl}
                  sizeClassName="w-14 h-14"
                  className="rounded-full ring-2 ring-primary"
                />
                <div className="flex flex-col min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-headline-sm text-base font-bold text-on-surface truncate">
                      {currentUser.name}
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-primary-fixed text-on-primary-fixed shrink-0">
                      {formatUserRoleLabel(currentUser.role)}
                    </span>
                  </div>
                  <span className="text-body-sm text-on-surface-variant truncate">{currentUser.email}</span>
                  <span className="text-label-sm text-on-surface-variant/80 mt-0.5 flex items-center gap-1">
                    <span className="material-symbols-outlined text-xs text-primary">
                      {isDemoMode ? 'science' : 'cloud_done'}
                    </span>
                    {isDemoMode ? 'Demostración local' : 'PostgreSQL Neon'}
                  </span>
                </div>
              </div>

              {!isDemoMode && (
                <>
                  <div className="p-space-sm bg-primary-container/10 border border-primary/20 rounded-xl text-xs text-on-surface-variant flex items-start gap-2">
                    <span className="material-symbols-outlined text-primary text-base shrink-0 mt-0.5">
                      security
                    </span>
                    <span>
                      Sesión cifrada HttpOnly activa y datos aislados de forma segura por tu UID.
                    </span>
                  </div>

                  <div className="flex flex-col gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        closeAuthModal();
                        navigate('perfil-atleta');
                      }}
                      className="w-full py-2.5 px-4 bg-primary hover:bg-primary-container text-on-primary rounded-xl font-medium text-sm transition-colors flex items-center justify-center gap-2 shadow-xs cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-base">account_circle</span>
                      Gestionar Perfil &amp; Preferencias
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        closeAuthModal();
                        navigate('guia-y-ajustes');
                      }}
                      className="w-full py-2.5 px-4 bg-surface-container-low hover:bg-surface-container text-on-surface rounded-xl font-medium text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-base">tune</span>
                      Protocolo Nutricional
                    </button>
                    <button
                      type="button"
                      disabled={isLoggingOut}
                      onClick={async () => {
                        const res = await logout();
                        if (res.success) {
                          closeAuthModal();
                        }
                      }}
                      className="w-full py-2.5 px-4 bg-error-container/20 hover:bg-error-container/40 text-error rounded-xl font-medium text-sm transition-colors flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-base">logout</span>
                      {isLoggingOut ? 'Cerrando sesión...' : 'Cerrar Sesión'}
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Email + Password Login Form for unauthenticated or Demo upgrade */}
          {(!isAuthenticated || isDemoMode) && (
            <div className="space-y-4">
              {errorMessage && (
                <div className="p-3 bg-error-container/25 border border-error/30 rounded-xl text-error text-xs flex items-start gap-2">
                  <span className="material-symbols-outlined text-base shrink-0 mt-0.5">error</span>
                  <span className="font-medium">{errorMessage}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-3">
                <div className="space-y-1">
                  <label
                    htmlFor="modal-login-email"
                    className="block text-xs font-semibold text-on-surface-variant"
                  >
                    Correo electrónico
                  </label>
                  <input
                    id="modal-login-email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    placeholder="tu@correo.com"
                    disabled={isSubmitting}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-surface-container-low border border-surface-container text-sm text-on-surface placeholder:text-on-surface-variant/60 focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary"
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="modal-login-password"
                    className="block text-xs font-semibold text-on-surface-variant"
                  >
                    Contraseña
                  </label>
                  <div className="relative">
                    <input
                      id="modal-login-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      required
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      placeholder="••••••••"
                      disabled={isSubmitting}
                      className="w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-surface-container-low border border-surface-container text-sm text-on-surface placeholder:text-on-surface-variant/60 focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(prev => !prev)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-on-surface-variant hover:text-on-surface p-1 cursor-pointer"
                      aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                    >
                      <span className="material-symbols-outlined text-base">
                        {showPassword ? 'visibility_off' : 'visibility'}
                      </span>
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full py-3 px-4 bg-primary hover:bg-primary-container text-on-primary rounded-xl font-bold text-sm transition-colors flex items-center justify-center gap-2 shadow-sm disabled:opacity-60 cursor-pointer"
                >
                  <span className={`material-symbols-outlined text-base ${isSubmitting ? 'animate-spin' : ''}`}>
                    {isSubmitting ? 'progress_activity' : 'login'}
                  </span>
                  <span>
                    {isSubmitting
                      ? isWakingServer
                        ? 'Despertando servidor, un momento...'
                        : 'Iniciando sesión...'
                      : 'Iniciar sesión'}
                  </span>
                </button>
                {isSubmitting && isWakingServer && (
                  <p className="text-[11px] text-center text-on-surface-variant">
                    El servidor estuvo inactivo y está iniciando. Reintentando conexión…
                  </p>
                )}
              </form>

              <div className="flex items-center justify-center">
                <button
                  type="button"
                  onClick={handleGoToInvitation}
                  className="text-xs font-medium text-primary hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-sm">confirmation_number</span>
                  <span>¿Tienes un código de invitación?</span>
                </button>
              </div>

              <div className="pt-2 border-t border-surface-container/60 flex flex-col gap-2">
                <p className="text-[11px] text-on-surface-variant text-center">
                  Acceso privado por invitación o cuenta autorizada de VigorCore.
                </p>
                {!isDemoMode && (
                  <button
                    type="button"
                    onClick={() => {
                      startDemoMode('Atleta Pro', 'Camilo R. (Demo)', 'camilo@vigor.co');
                      closeAuthModal();
                    }}
                    className="w-full py-2.5 px-3 bg-surface-container-low hover:bg-surface-container text-on-surface text-xs font-semibold rounded-xl border border-surface-container transition-colors flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-sm text-primary">science</span>
                    <span>Explorar en Modo Demo</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
