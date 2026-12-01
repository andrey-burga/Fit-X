/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — AcceptInvitationView
 * Allows invited users without an existing account to set their password via
 * POST /api/v1/auth/register-invite and enter immediately, or lets authenticated
 * users redeem a role-upgrade invitation via POST /api/v1/invitations/redeem.
 */

import React, { useState, useEffect } from 'react';
import { useApp } from '../context/AppContext';
import { acceptInvitation } from '../services/adminUserService';
import { navigateBrowserPath } from '../services/catalystClient';

function extractInvitationParams(): { inviteId: string; token: string } {
  if (typeof window === 'undefined') {
    return { inviteId: '', token: '' };
  }

  const hash = window.location.hash || '';
  const hashQueryIdx = hash.indexOf('?');
  const hashParams =
    hashQueryIdx !== -1 ? new URLSearchParams(hash.substring(hashQueryIdx + 1)) : null;
  const searchParams = new URLSearchParams(window.location.search || '');

  const inviteId = (searchParams.get('inviteId') || hashParams?.get('inviteId') || '').trim();
  const token = (searchParams.get('token') || hashParams?.get('token') || '').trim();
  return { inviteId, token };
}

export const AcceptInvitationView: React.FC = () => {
  const {
    currentUser,
    isAuthenticated,
    isDemoMode,
    registerWithInvitation,
    navigate,
    refreshUserClaims,
    showToast,
  } = useApp();

  const [inviteId, setInviteId] = useState<string>(() => extractInvitationParams().inviteId);
  const [token, setToken] = useState<string>(() => extractInvitationParams().token);
  const [displayName, setDisplayName] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [confirmPassword, setConfirmPassword] = useState<string>('');
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [acceptedTerms, setAcceptedTerms] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(false);
  const [redeemedRole, setRedeemedRole] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    const syncParams = () => {
      const extracted = extractInvitationParams();
      if (extracted.inviteId) setInviteId(extracted.inviteId);
      if (extracted.token) setToken(extracted.token);
    };
    syncParams();
    window.addEventListener('popstate', syncParams);
    window.addEventListener('hashchange', syncParams);
    return () => {
      window.removeEventListener('popstate', syncParams);
      window.removeEventListener('hashchange', syncParams);
    };
  }, []);

  const hasQueryParams = Boolean(inviteId && token);
  const isAlreadySignedInRealAccount = isAuthenticated && !isDemoMode && !!currentUser;

  const handleActivateWithPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    const safeInviteId = inviteId.trim();
    const safeToken = token.trim();
    if (!safeInviteId || !safeToken) {
      setErrorMessage('Ingresa el ID de invitación y el token enviados por tu administrador.');
      return;
    }
    if (password.length < 8) {
      setErrorMessage('La contraseña debe tener al menos 8 caracteres.');
      return;
    }
    if (password !== confirmPassword) {
      setErrorMessage('Las contraseñas no coinciden.');
      return;
    }
    if (!acceptedTerms) {
      setErrorMessage(
        'Debes aceptar los Términos y Condiciones y autorizar el tratamiento de datos personales (Habeas Data).'
      );
      return;
    }

    setLoading(true);
    try {
      const result = await registerWithInvitation({
        inviteId: safeInviteId,
        token: safeToken,
        password,
        displayName: displayName.trim() || undefined,
        acceptedTerms: true,
      });
      if (!result.success) {
        setErrorMessage(result.error || 'No se pudo activar la invitación.');
      } else {
        setRedeemedRole(result.assignedRole || 'athlete');
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Error al activar la cuenta.');
    } finally {
      setLoading(false);
    }
  };

  const handleAuthenticatedRedeem = async () => {
    if (!inviteId.trim() || !token.trim()) {
      setErrorMessage('Enlace de invitación incompleto o inválido.');
      return;
    }

    setLoading(true);
    setErrorMessage(null);
    try {
      const result = await acceptInvitation(inviteId.trim(), token.trim());
      setRedeemedRole(result.assignedRole);
      showToast(result.message, 'success');
      await refreshUserClaims();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Error al canjear la invitación.');
    } finally {
      setLoading(false);
    }
  };

  const handleGoToLogin = () => {
    navigateBrowserPath('/', { replace: true });
    navigate('login');
  };

  return (
    <div className="min-h-screen bg-surface flex items-center justify-center p-4 sm:p-6 text-on-surface antialiased">
      <div className="w-full max-w-md bg-surface-container-lowest rounded-2xl p-6 sm:p-8 border border-surface-container shadow-xl flex flex-col gap-5">
        {/* Brand Lockup */}
        <div className="flex flex-col items-center gap-1.5 text-center">
          <div className="w-12 h-12 rounded-xl bg-primary flex items-center justify-center text-on-primary font-bold shadow-md">
            <span className="material-symbols-outlined text-2xl">mark_email_read</span>
          </div>
          <h1 className="font-headline-md text-xl sm:text-2xl font-bold tracking-tight mt-2">
            Activa tu cuenta VigorCore
          </h1>
          <p className="font-body-sm text-xs sm:text-sm text-on-surface-variant">
            {isAlreadySignedInRealAccount
              ? 'Canjea tu código de invitación con tu sesión activa.'
              : 'Crea tu contraseña para activar tu invitación e ingresar de inmediato.'}
          </p>
        </div>

        {/* Error Banner */}
        {errorMessage && (
          <div
            role="alert"
            className="p-3.5 rounded-xl bg-error-container/20 border border-error/30 text-error text-xs text-left"
          >
            <span className="font-bold flex items-center gap-1.5 mb-0.5">
              <span className="material-symbols-outlined text-sm">error</span>
              No se pudo completar la activación
            </span>
            <span>{errorMessage}</span>
          </div>
        )}

        {redeemedRole ? (
          <div className="flex flex-col gap-4 items-center text-center">
            <div className="w-16 h-16 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center dark:bg-emerald-950/50 dark:text-emerald-400">
              <span className="material-symbols-outlined text-3xl">verified</span>
            </div>
            <div>
              <h2 className="text-lg font-bold text-on-surface">¡Cuenta Activada con Éxito!</h2>
              <p className="text-xs text-on-surface-variant mt-1">
                Se te ha asignado el rol oficial de{' '}
                <span className="font-bold text-primary">[{redeemedRole}]</span>.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                navigate(
                  redeemedRole === 'admin' || redeemedRole === 'superadmin'
                    ? 'admin-usuarios'
                    : 'dashboard-nutricional'
                )
              }
              className="w-full py-2.5 rounded-xl bg-primary text-on-primary font-semibold text-sm shadow-sm hover:bg-primary/90 transition-all cursor-pointer"
            >
              Ir a mi Panel
            </button>
          </div>
        ) : isAlreadySignedInRealAccount ? (
          <div className="flex flex-col gap-4">
            <div className="p-3.5 rounded-xl bg-surface-container-low border border-surface-container flex flex-col gap-1.5 text-left text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-on-surface-variant">ID de Invitación:</span>
                <span className="font-mono text-on-surface truncate">{inviteId || '(no detectado)'}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-on-surface-variant">Estado del Token:</span>
                <span className={token ? 'text-emerald-600 font-semibold' : 'text-error font-semibold'}>
                  {token ? 'Token presente' : 'Token faltante'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-on-surface-variant">Sesión actual:</span>
                <span className="font-semibold text-on-surface truncate">{currentUser.email}</span>
              </div>
            </div>

            {!hasQueryParams && (
              <div className="space-y-3">
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-on-surface-variant">
                    ID de Invitación
                  </label>
                  <input
                    type="text"
                    value={inviteId}
                    onChange={e => setInviteId(e.target.value)}
                    placeholder="inv_..."
                    className="w-full px-3.5 py-2 rounded-xl bg-surface-container-low border border-surface-container text-xs font-mono text-on-surface"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-on-surface-variant">
                    Token de Invitación
                  </label>
                  <input
                    type="text"
                    value={token}
                    onChange={e => setToken(e.target.value)}
                    placeholder="Pega el token recibido"
                    className="w-full px-3.5 py-2 rounded-xl bg-surface-container-low border border-surface-container text-xs font-mono text-on-surface"
                  />
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={handleAuthenticatedRedeem}
              disabled={loading || !inviteId.trim() || !token.trim()}
              className="w-full py-2.5 rounded-xl bg-primary text-on-primary font-semibold text-sm shadow-sm hover:bg-primary/90 transition-all disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer"
            >
              {loading ? (
                <>
                  <div className="w-4 h-4 border-2 border-on-primary border-t-transparent rounded-full animate-spin" />
                  Validando invitación...
                </>
              ) : (
                'Aceptar y Canjear Invitación'
              )}
            </button>

            <button
              type="button"
              onClick={() => navigate('dashboard-nutricional')}
              className="text-xs text-on-surface-variant hover:text-on-surface underline mt-1 text-center cursor-pointer"
            >
              Volver a mi panel
            </button>
          </div>
        ) : (
          <form onSubmit={handleActivateWithPassword} className="flex flex-col gap-3.5">
            {/* Invitation Token Status / Manual Entry */}
            <div className="p-3 rounded-xl bg-surface-container-low border border-surface-container text-xs space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-on-surface-variant">Código de invitación:</span>
                <span className={hasQueryParams ? 'text-emerald-600 font-semibold' : 'text-amber-600 font-semibold'}>
                  {hasQueryParams ? 'Detectado en enlace' : 'Ingreso manual'}
                </span>
              </div>
              {!hasQueryParams && (
                <div className="grid grid-cols-1 gap-2 pt-1">
                  <input
                    type="text"
                    required
                    value={inviteId}
                    onChange={e => setInviteId(e.target.value)}
                    placeholder="ID de invitación (ej. inv_...)"
                    className="w-full px-3 py-2 rounded-lg bg-surface border border-surface-container text-xs font-mono text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40"
                  />
                  <input
                    type="text"
                    required
                    value={token}
                    onChange={e => setToken(e.target.value)}
                    placeholder="Token de seguridad"
                    className="w-full px-3 py-2 rounded-lg bg-surface border border-surface-container text-xs font-mono text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40"
                  />
                </div>
              )}
            </div>

            <div className="space-y-1">
              <label
                htmlFor="invite-display-name"
                className="block text-xs font-semibold text-on-surface-variant"
              >
                Nombre completo (opcional)
              </label>
              <input
                id="invite-display-name"
                type="text"
                autoComplete="name"
                value={displayName}
                onChange={e => setDisplayName(e.target.value)}
                placeholder="Tu nombre"
                disabled={loading}
                className="w-full px-3.5 py-2.5 rounded-xl bg-surface-container-low border border-surface-container text-sm text-on-surface placeholder:text-on-surface-variant/60 focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="invite-password"
                className="block text-xs font-semibold text-on-surface-variant"
              >
                Crear contraseña (mínimo 8 caracteres)
              </label>
              <div className="relative">
                <input
                  id="invite-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  minLength={8}
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="Mínimo 8 caracteres"
                  disabled={loading}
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

            <div className="space-y-1">
              <label
                htmlFor="invite-confirm-password"
                className="block text-xs font-semibold text-on-surface-variant"
              >
                Confirmar contraseña
              </label>
              <input
                id="invite-confirm-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={e => setConfirmPassword(e.target.value)}
                placeholder="Repite tu contraseña"
                disabled={loading}
                className="w-full px-3.5 py-2.5 rounded-xl bg-surface-container-low border border-surface-container text-sm text-on-surface placeholder:text-on-surface-variant/60 focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary"
              />
            </div>

            <label
              htmlFor="accept-terms-checkbox"
              className="flex items-start gap-2.5 p-3 rounded-xl bg-surface-container-low border border-surface-container text-xs text-on-surface-variant leading-relaxed cursor-pointer select-none"
            >
              <input
                id="accept-terms-checkbox"
                type="checkbox"
                required
                checked={acceptedTerms}
                onChange={e => setAcceptedTerms(e.target.checked)}
                disabled={loading}
                className="mt-0.5 h-4 w-4 rounded border-outline-variant text-primary focus:ring-2 focus:ring-primary/40 shrink-0 cursor-pointer"
              />
              <span>
                Acepto los{' '}
                <a
                  href="/terminos"
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={e => e.stopPropagation()}
                  className="font-semibold text-primary hover:underline"
                >
                  Términos y Condiciones
                </a>{' '}
                y autorizo el tratamiento de mis datos personales conforme a la{' '}
                <a
                  href="/privacidad"
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={e => e.stopPropagation()}
                  className="font-semibold text-primary hover:underline"
                >
                  Política de Privacidad (Habeas Data)
                </a>
                .
              </span>
            </label>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-xl bg-primary text-on-primary font-bold text-sm shadow-md shadow-primary/20 hover:bg-primary-container transition-all disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer mt-1"
            >
              {loading ? (
                <>
                  <div className="w-4 h-4 border-2 border-on-primary border-t-transparent rounded-full animate-spin" />
                  Activando cuenta...
                </>
              ) : (
                <>
                  <span className="material-symbols-outlined text-base">how_to_reg</span>
                  <span>Crear contraseña y activar cuenta</span>
                </>
              )}
            </button>

            <div className="flex items-center justify-between pt-2 border-t border-surface-container/60 text-xs">
              <button
                type="button"
                onClick={handleGoToLogin}
                className="text-primary hover:underline font-medium cursor-pointer"
              >
                ¿Ya tienes cuenta? Iniciar sesión
              </button>
              <button
                type="button"
                onClick={() => {
                  navigateBrowserPath('/', { replace: true });
                  navigate('landing');
                }}
                className="text-on-surface-variant hover:text-on-surface cursor-pointer"
              >
                Inicio
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
