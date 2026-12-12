/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Vista Legal Unificada (Acceso Público)
 * Incluye:
 * - Aviso Legal y Titularidad
 * - Política de Privacidad y Tratamiento de Datos (Ley 1581 de 2012 - Colombia)
 * - Términos y Condiciones con Descargo de Responsabilidad Médica y Nutricional
 * - Política de Cookies Técnicas y Almacenamiento Local
 */

import React, { useEffect, useState } from 'react';
import { Activity, ArrowLeft, Cookie, FileText, Mail, Scale, ShieldCheck } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { NavigationPath } from '../types';
import { navigateBrowserPath } from '../services/catalystClient';

export type LegalTabId = 'aviso-legal' | 'privacidad' | 'terminos' | 'cookies';

interface LegalTabConfig {
  id: LegalTabId;
  routePath: NavigationPath;
  browserPath: string;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}

const LEGAL_TABS: LegalTabConfig[] = [
  {
    id: 'aviso-legal',
    routePath: 'legal',
    browserPath: '/legal',
    label: 'Aviso Legal y Titularidad',
    shortLabel: 'Aviso Legal',
    icon: Scale,
  },
  {
    id: 'privacidad',
    routePath: 'privacidad',
    browserPath: '/privacidad',
    label: 'Política de Privacidad (Habeas Data)',
    shortLabel: 'Privacidad',
    icon: ShieldCheck,
  },
  {
    id: 'terminos',
    routePath: 'terminos',
    browserPath: '/terminos',
    label: 'Términos y Condiciones',
    shortLabel: 'Términos',
    icon: FileText,
  },
  {
    id: 'cookies',
    routePath: 'cookies',
    browserPath: '/cookies',
    label: 'Política de Cookies',
    shortLabel: 'Cookies',
    icon: Cookie,
  },
];

function resolveTabFromPath(path: NavigationPath): LegalTabId {
  switch (path) {
    case 'privacidad':
      return 'privacidad';
    case 'terminos':
      return 'terminos';
    case 'cookies':
      return 'cookies';
    case 'legal':
    default:
      return 'aviso-legal';
  }
}

export const LegalView: React.FC = () => {
  const { currentPath, navigate, isAuthenticated } = useApp();
  const [activeTab, setActiveTab] = useState<LegalTabId>(() => resolveTabFromPath(currentPath));

  useEffect(() => {
    setActiveTab(resolveTabFromPath(currentPath));
  }, [currentPath]);

  const handleSelectTab = (tab: LegalTabConfig) => {
    setActiveTab(tab.id);
    if (typeof window !== 'undefined' && window.location.pathname !== '/') {
      navigateBrowserPath(tab.browserPath, { replace: false, silent: true });
    }
    navigate(tab.routePath);
  };

  const handlePrimaryReturn = () => {
    if (typeof window !== 'undefined' && window.location.pathname !== '/') {
      navigateBrowserPath('/', { replace: false, silent: true });
    }
    navigate(isAuthenticated ? 'dashboard-nutricional' : 'landing');
  };

  return (
    <div className="min-h-screen bg-background text-on-background font-landing-body flex flex-col">
      {/* Barra superior pública */}
      <header className="sticky top-0 z-30 pt-[calc(var(--sat)+0.4rem)] pb-2.5 min-h-[calc(3.75rem+var(--sat))] bg-background/95 backdrop-blur-md border-b border-outline-variant/50">
        <div className="max-w-[1040px] mx-auto px-4 sm:px-6 lg:px-8 min-h-10 md:min-h-11 flex items-center justify-between gap-6">
          <button
            type="button"
            onClick={handlePrimaryReturn}
            className="inline-flex items-center gap-2.5 font-landing-display text-lg font-bold tracking-tight text-on-background whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"
          >
            <span
              className="w-7 h-7 rounded-lg bg-primary text-on-primary inline-flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              <Activity className="w-4 h-4" />
            </span>
            <span>
              Vigor<span className="text-primary">Core</span>
            </span>
          </button>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handlePrimaryReturn}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-outline-variant bg-surface-container-lowest hover:bg-surface-container-low text-on-background text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              <span>{isAuthenticated ? 'Volver al panel' : 'Volver al inicio'}</span>
            </button>
            {!isAuthenticated && (
              <button
                type="button"
                onClick={() => {
                  if (typeof window !== 'undefined' && window.location.pathname !== '/') {
                    navigateBrowserPath('/', { replace: false, silent: true });
                  }
                  navigate('login');
                }}
                className="hidden sm:inline-flex items-center px-4 py-2 rounded-lg bg-primary hover:bg-primary-container text-on-primary text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Iniciar sesión
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Contenido legal principal */}
      <main className="flex-1 max-w-[1040px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-8">
        {/* Encabezado editorial */}
        <section className="space-y-3 border-b border-outline-variant/50 pb-6">
          <p className="text-xs font-semibold tracking-wide text-primary">
            Información Legal y Cumplimiento · República de Colombia
          </p>
          <h1
            className="font-landing-display text-2xl sm:text-3xl font-bold tracking-tight text-on-background"
            style={{ textWrap: 'balance' }}
          >
            Marco Legal, Privacidad y Condiciones de Uso de VigorCore
          </h1>
          <p className="text-sm sm:text-base text-on-surface-variant leading-relaxed max-w-3xl">
            Documentación regulatoria aplicable al uso de <span className="font-medium text-on-background">app.vigorcore.lat</span>, elaborada conforme a la Ley Estatutaria 1581 de 2012 de Protección de Datos Personales y el Decreto 1377 de 2013 de Colombia.
          </p>
        </section>

        {/* Navegación por pestañas */}
        <div
          role="tablist"
          aria-label="Secciones legales de VigorCore"
          className="flex flex-wrap items-center gap-1.5 p-1.5 rounded-xl bg-surface-container-low border border-outline-variant/50"
        >
          {LEGAL_TABS.map(tab => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => handleSelectTab(tab)}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
                  isActive
                    ? 'bg-surface-container-lowest text-on-background shadow-2xs border border-outline-variant/40'
                    : 'text-on-surface-variant hover:text-on-background hover:bg-surface-container-lowest/60'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-primary' : ''}`} />
                <span className="hidden md:inline">{tab.label}</span>
                <span className="md:hidden">{tab.shortLabel}</span>
              </button>
            );
          })}
        </div>

        {/* Panel activo */}
        <article className="bg-surface-container-lowest border border-outline-variant/60 rounded-2xl p-6 sm:p-10 space-y-8 text-sm sm:text-[15px] leading-relaxed text-on-surface-variant">
          {activeTab === 'aviso-legal' && (
            <div className="space-y-6 max-w-3xl">
              <div className="space-y-2">
                <h2 className="font-landing-display text-xl sm:text-2xl font-bold text-on-background">
                  Aviso Legal y Titularidad
                </h2>
                <p className="text-xs text-on-surface-variant">
                  Última actualización: diciembre de 2026 · Jurisdicción aplicable: República de Colombia
                </p>
              </div>

              <section className="space-y-2.5 pt-2 border-t border-outline-variant/40">
                <h3 className="text-base font-semibold text-on-background">
                  1. Identificación del proyecto y responsable
                </h3>
                <p>
                  En cumplimiento del deber de información y transparencia digital, se informa que la aplicación web{' '}
                  <strong className="text-on-background">VigorCore</strong>, accesible desde el dominio{' '}
                  <strong className="text-on-background">app.vigorcore.lat</strong>, es operada bajo la titularidad y responsabilidad directa de:
                </p>
                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 rounded-xl bg-surface-container-low/70 border border-outline-variant/40 text-xs sm:text-sm">
                  <div>
                    <dt className="text-on-surface-variant">Titular responsable</dt>
                    <dd className="font-semibold text-on-background mt-0.5">Jhony Andrey Burga Velasco</dd>
                  </div>
                  <div>
                    <dt className="text-on-surface-variant">Domicilio</dt>
                    <dd className="font-semibold text-on-background mt-0.5">Saravena, Arauca, Colombia</dd>
                  </div>
                  <div>
                    <dt className="text-on-surface-variant">Plataforma</dt>
                    <dd className="font-semibold text-on-background mt-0.5">VigorCore (app.vigorcore.lat)</dd>
                  </div>
                  <div>
                    <dt className="text-on-surface-variant">Correo de contacto</dt>
                    <dd className="font-semibold text-primary mt-0.5">
                      <a href="mailto:soporte@vigorcore.lat" className="hover:underline">
                        soporte@vigorcore.lat
                      </a>
                    </dd>
                  </div>
                </dl>
              </section>

              <section className="space-y-2.5 pt-4 border-t border-outline-variant/40">
                <h3 className="text-base font-semibold text-on-background">
                  2. Objeto del servicio
                </h3>
                <p>
                  VigorCore es una plataforma privada orientada a la organización de planes alimentarios, cálculo referencial de macronutrientes, gestión de rutinas de fuerza, seguimiento de sesiones de entrenamiento y registro manual de actividades de acondicionamiento físico. El acceso a la zona privada requiere cuenta habilitada mediante invitación autorizada.
                </p>
              </section>

              <section className="space-y-2.5 pt-4 border-t border-outline-variant/40">
                <h3 className="text-base font-semibold text-on-background">
                  3. Propiedad intelectual
                </h3>
                <p>
                  El nombre comercial <strong className="text-on-background">VigorCore</strong>, su código fuente, arquitectura de datos, interfaces gráficas, textos técnicos y estructura funcional pertenecen a{' '}
                  <strong className="text-on-background">Jhony Andrey Burga Velasco</strong> o se utilizan bajo licencias válidas. Queda prohibida su reproducción total o parcial, ingeniería inversa no autorizada, redistribución o explotación comercial sin consentimiento previo y por escrito del titular.
                </p>
              </section>

              <section className="space-y-2.5 pt-4 border-t border-outline-variant/40">
                <h3 className="text-base font-semibold text-on-background">
                  4. Legislación aplicable
                </h3>
                <p>
                  Este aviso legal y toda relación derivada del uso de VigorCore se rigen por las leyes de la República de Colombia, en particular la Ley 1581 de 2012, la Ley 527 de 1999 sobre comercio electrónico y mensajes de datos, y demás normas concordantes.
                </p>
              </section>
            </div>
          )}

          {activeTab === 'privacidad' && (
            <div className="space-y-6 max-w-3xl">
              <div className="space-y-2">
                <h2 className="font-landing-display text-xl sm:text-2xl font-bold text-on-background">
                  Política de Privacidad y Tratamiento de Datos Personales (Habeas Data)
                </h2>
                <p className="text-xs text-on-surface-variant">
                  Conforme a la Ley Estatutaria 1581 de 2012 y el Decreto 1377 de 2013 — República de Colombia
                </p>
              </div>

              <section className="space-y-2.5 pt-2 border-t border-outline-variant/40">
                <h3 className="text-base font-semibold text-on-background">
                  1. Responsable del tratamiento
                </h3>
                <p>
                  El responsable del tratamiento de los datos personales recolectados a través de{' '}
                  <strong className="text-on-background">app.vigorcore.lat</strong> es{' '}
                  <strong className="text-on-background">Jhony Andrey Burga Velasco</strong>, domiciliado en Saravena, Arauca, Colombia. Para cualquier solicitud relacionada con privacidad o ejercicio de derechos de Habeas Data, el canal oficial de atención es{' '}
                  <a href="mailto:soporte@vigorcore.lat" className="text-primary font-semibold hover:underline">
                    soporte@vigorcore.lat
                  </a>.
                </p>
              </section>

              <section className="space-y-2.5 pt-4 border-t border-outline-variant/40">
                <h3 className="text-base font-semibold text-on-background">
                  2. Datos personales y biométricos/deportivos recolectados
                </h3>
                <p>
                  Al aceptar la invitación y utilizar la plataforma, VigorCore trata únicamente los datos necesarios para operar tu espacio personal:
                </p>
                <ul className="list-disc pl-5 space-y-1.5">
                  <li>
                    <strong className="text-on-background">Datos de cuenta e identidad:</strong> correo electrónico, nombre visible, rol asignado dentro de la plataforma y fecha/hora de aceptación de términos y privacidad (<span className="font-landing-mono text-xs">accepted_terms_at</span>).
                  </li>
                  <li>
                    <strong className="text-on-background">Datos biométricos y nutricionales:</strong> peso corporal, estatura, edad, porcentaje de grasa corporal opcional, sexo utilizado en ecuaciones energéticas, nivel de actividad (PAL), objetivos calóricos, registro diario de comidas, recetas, hidratación y listas de compras.
                  </li>
                  <li>
                    <strong className="text-on-background">Datos de entrenamiento y acondicionamiento:</strong> rutinas personalizadas, ejercicios, series, repeticiones, cargas levantadas, RIR, duración de entrenamientos y sesiones de cardio/running ingresadas manualmente.
                  </li>
                </ul>
              </section>

              <section className="space-y-2.5 pt-4 border-t border-outline-variant/40">
                <h3 className="text-base font-semibold text-on-background">
                  3. Finalidad del tratamiento
                </h3>
                <p>
                  Tus datos se utilizan de manera exclusiva para prestar las funcionalidades contratadas o habilitadas en VigorCore: calcular requerimientos energéticos referenciales, almacenar tu historial nutricional y deportivo, sincronizar tus rutinas entre dispositivos y mantener la seguridad de acceso a tu cuenta. VigorCore <strong className="text-on-background">no vende, alquila ni comparte datos personales con terceros</strong> con fines publicitarios o comerciales.
                </p>
              </section>

              <section className="space-y-2.5 pt-4 border-t border-outline-variant/40">
                <h3 className="text-base font-semibold text-on-background">
                  4. Seguridad de la información y aislamiento de datos
                </h3>
                <p>
                  Para proteger la confidencialidad e integridad de tus registros personales y biométricos, VigorCore implementa controles técnicos verificables:
                </p>
                <ul className="list-disc pl-5 space-y-1.5">
                  <li>
                    <strong className="text-on-background">Cifrado en tránsito:</strong> todas las comunicaciones entre tu navegador y nuestros servidores se realizan mediante protocolo seguro <strong className="text-on-background">HTTPS / TLS</strong>.
                  </li>
                  <li>
                    <strong className="text-on-background">Protección de contraseñas:</strong> las contraseñas nunca se almacenan en texto plano; se procesan en servidor mediante derivación criptográfica <strong className="text-on-background">scrypt</strong> con sal aleatoria única por usuario.
                  </li>
                  <li>
                    <strong className="text-on-background">Aislamiento por usuario en PostgreSQL:</strong> las sesiones están protegidas con cookies firmadas <span className="font-landing-mono text-xs">HttpOnly</span> y protección CSRF, y cada entidad almacenada en la base de datos PostgreSQL está estrictamente particionada por identificador único de usuario (<span className="font-landing-mono text-xs">uid</span>), impidiendo el acceso cruzado entre cuentas.
                  </li>
                </ul>
              </section>

              <section className="space-y-2.5 pt-4 border-t border-outline-variant/40">
                <h3 className="text-base font-semibold text-on-background">
                  5. Derechos del titular (Habeas Data) y procedimiento de solicitud
                </h3>
                <p>
                  De acuerdo con el artículo 8 de la Ley 1581 de 2012, como titular de los datos tienes derecho en cualquier momento a:
                </p>
                <ul className="list-disc pl-5 space-y-1">
                  <li>Conocer, actualizar y rectificar tus datos personales frente al responsable.</li>
                  <li>Solicitar prueba de la autorización otorgada al momento de activar tu cuenta.</li>
                  <li>Revocar la autorización y/o solicitar la supresión definitiva de tu cuenta y registros asociados.</li>
                  <li>Acceder de forma gratuita a los datos personales que hayan sido objeto de tratamiento.</li>
                </ul>
                <p>
                  Para ejercer cualquiera de estos derechos, envía un correo electrónico desde tu dirección registrada a{' '}
                  <a href="mailto:soporte@vigorcore.lat" className="text-primary font-semibold hover:underline">
                    soporte@vigorcore.lat
                  </a>{' '}
                  indicando en el asunto <em>&ldquo;Solicitud Habeas Data — VigorCore&rdquo;</em> y el detalle de tu petición (consulta, rectificación o eliminación). Las consultas serán atendidas dentro de los diez (10) días hábiles siguientes a su recepción y los reclamos dentro de los quince (15) días hábiles, conforme a los artículos 14 y 15 de la Ley 1581 de 2012.
                </p>
              </section>
            </div>
          )}

          {activeTab === 'terminos' && (
            <div className="space-y-6 max-w-3xl">
              <div className="space-y-2">
                <h2 className="font-landing-display text-xl sm:text-2xl font-bold text-on-background">
                  Términos y Condiciones de Uso
                </h2>
                <p className="text-xs text-on-surface-variant">
                  Aplicables a todos los usuarios habilitados en app.vigorcore.lat
                </p>
              </div>

              {/* Descargo médico/nutricional destacado de forma sobria */}
              <section className="p-5 rounded-xl bg-surface-container-low border border-outline-variant/70 space-y-2">
                <h3 className="text-base font-bold text-on-background">
                  Descargo explícito de responsabilidad médica, nutricional y deportiva
                </h3>
                <p className="text-on-surface text-sm leading-relaxed">
                  VigorCore es exclusivamente una herramienta digital de seguimiento personal, registro histórico y cálculo matemático referencial (como ecuaciones TMB/TDEE o estimación teórica de 1RM).{' '}
                  <strong>
                    La plataforma no presta servicios médicos, nutricionales ni terapéuticos, ni reemplaza el diagnóstico, criterio clínico o prescripción de un médico, nutricionista o profesional de la salud habilitado.
                  </strong>
                </p>
                <p className="text-xs sm:text-sm text-on-surface-variant leading-relaxed">
                  Antes de iniciar cualquier déficit calórico, modificación dietética relevante o programa de entrenamiento de fuerza o alta intensidad —especialmente si presentas lesiones, condiciones cardiovasculares, metabólicas o trastornos alimentarios— debes consultar previamente con un profesional de la salud. El usuario asume de manera autónoma y bajo su propia responsabilidad la interpretación y ejecución de sus rutinas y alimentación.
                </p>
              </section>

              <section className="space-y-2.5 pt-4 border-t border-outline-variant/40">
                <h3 className="text-base font-semibold text-on-background">
                  1. Acceso, registro e invitación
                </h3>
                <p>
                  El acceso a VigorCore opera bajo modelo de invitación autorizada. Al crear su contraseña y activar la cuenta, el usuario declara ser mayor de edad (o contar con autorización expresa de su representante legal), proporcionar información veraz y aceptar expresamente estos Términos y la Política de Privacidad. Las credenciales de ingreso son personales e intransferibles.
                </p>
              </section>

              <section className="space-y-2.5 pt-4 border-t border-outline-variant/40">
                <h3 className="text-base font-semibold text-on-background">
                  2. Reglas de uso aceptable
                </h3>
                <p>El usuario se compromete a utilizar la plataforma de forma lícita y respetuosa, absteniéndose de:</p>
                <ul className="list-disc pl-5 space-y-1">
                  <li>Intentar vulnerar los mecanismos de autenticación, aislamiento de datos o seguridad de la plataforma.</li>
                  <li>Realizar scraping automatizado, ataques de denegación de servicio o pruebas de intrusión sin autorización previa.</li>
                  <li>Suplantar la identidad de terceros o compartir accesos administrativos asignados de forma personal.</li>
                </ul>
              </section>

              <section className="space-y-2.5 pt-4 border-t border-outline-variant/40">
                <h3 className="text-base font-semibold text-on-background">
                  3. Propiedad intelectual y contenido del usuario
                </h3>
                <p>
                  El software, código, diseño visual y arquitectura de VigorCore son propiedad de{' '}
                  <strong className="text-on-background">Jhony Andrey Burga Velasco</strong>. Los registros diarios, rutinas personalizadas, recetas y notas creadas por el usuario permanecen bajo su titularidad; el usuario otorga únicamente la autorización técnica indispensable para almacenar, procesar y mostrar dichos registros dentro de su cuenta privada.
                </p>
              </section>

              <section className="space-y-2.5 pt-4 border-t border-outline-variant/40">
                <h3 className="text-base font-semibold text-on-background">
                  4. Disponibilidad y limitación de responsabilidad
                </h3>
                <p>
                  Aunque aplicamos buenas prácticas de respaldo e infraestructura para mantener el servicio disponible, VigorCore no garantiza disponibilidad ininterrumpida ante mantenimientos programados o fallas de terceros proveedores de red/nube. En la máxima medida permitida por la ley colombiana, el titular no será responsable por daños indirectos derivados de lesiones deportivas, decisiones alimentarias tomadas sin supervisión profesional o uso indebido de la plataforma.
                </p>
              </section>

              <section className="space-y-2.5 pt-4 border-t border-outline-variant/40">
                <h3 className="text-base font-semibold text-on-background">
                  5. Modificaciones y contacto
                </h3>
                <p>
                  Podemos actualizar estos Términos cuando evolucionen las funcionalidades de la plataforma o los requisitos normativos. Para dudas o notificaciones, escribe a{' '}
                  <a href="mailto:soporte@vigorcore.lat" className="text-primary font-semibold hover:underline">
                    soporte@vigorcore.lat
                  </a>.
                </p>
              </section>
            </div>
          )}

          {activeTab === 'cookies' && (
            <div className="space-y-6 max-w-3xl">
              <div className="space-y-2">
                <h2 className="font-landing-display text-xl sm:text-2xl font-bold text-on-background">
                  Política de Cookies Técnicas y Almacenamiento Local
                </h2>
                <p className="text-xs text-on-surface-variant">
                  Uso estricto para autenticación y funcionalidad operativa — Sin rastreadores publicitarios
                </p>
              </div>

              <section className="space-y-2.5 pt-2 border-t border-outline-variant/40">
                <h3 className="text-base font-semibold text-on-background">
                  1. Política libre de publicidad y rastreo de terceros
                </h3>
                <p>
                  VigorCore <strong className="text-on-background">no utiliza cookies publicitarias, píxeles de seguimiento, perfiles de comportamiento ni cookies de analítica de terceros</strong>. Únicamente empleamos mecanismos técnicos esenciales necesarios para que tu sesión segura y las herramientas del entrenamiento funcionen correctamente.
                </p>
              </section>

              <section className="space-y-3 pt-4 border-t border-outline-variant/40">
                <h3 className="text-base font-semibold text-on-background">
                  2. Detalle de cookies y almacenamiento utilizado
                </h3>
                <div className="overflow-x-auto border border-outline-variant/50 rounded-xl">
                  <table className="w-full text-left text-xs sm:text-sm min-w-[520px]">
                    <thead className="bg-surface-container-low border-b border-outline-variant/50 text-on-surface-variant">
                      <tr>
                        <th className="py-3 px-4 font-semibold">Nombre / Mecanismo</th>
                        <th className="py-3 px-4 font-semibold">Tipo</th>
                        <th className="py-3 px-4 font-semibold">Finalidad técnica</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-outline-variant/40">
                      <tr>
                        <td className="py-3 px-4 font-landing-mono font-semibold text-on-background">
                          vigor_session
                        </td>
                        <td className="py-3 px-4">Cookie técnica esencial (HttpOnly, Secure)</td>
                        <td className="py-3 px-4">
                          Mantiene tu sesión autenticada verificada en el servidor mediante firma criptográfica y protege el acceso a tus datos privados.
                        </td>
                      </tr>
                      <tr>
                        <td className="py-3 px-4 font-landing-mono font-semibold text-on-background">
                          localStorage (cronómetros y sesión en vivo)
                        </td>
                        <td className="py-3 px-4">Almacenamiento local del navegador</td>
                        <td className="py-3 px-4">
                          Conserva marcas de tiempo absolutas de cronómetros de entrenamiento, temporizadores de descanso al bloquear la pantalla móvil, cola de sincronización offline aislada por cuenta y preferencias de demostración local.
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="space-y-2.5 pt-4 border-t border-outline-variant/40">
                <h3 className="text-base font-semibold text-on-background">
                  3. Control desde el navegador
                </h3>
                <p>
                  Al tratarse exclusivamente de elementos técnicos indispensables para el inicio de sesión y la continuidad operativa del entrenamiento en vivo, su bloqueo total desde la configuración del navegador impedirá iniciar sesión o conservar el cronómetro al bloquear la pantalla del teléfono. Puedes eliminar las cookies y el almacenamiento local en cualquier momento cerrando sesión o borrando los datos del sitio en tu navegador.
                </p>
              </section>
            </div>
          )}
        </article>
      </main>

      {/* Footer discreto */}
      <footer className="border-t border-outline-variant/50 bg-surface-container-lowest py-8">
        <div className="max-w-[1040px] mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs text-on-surface-variant">
          <div>
            <p className="font-medium text-on-background">
              VigorCore (app.vigorcore.lat) · Jhony Andrey Burga Velasco
            </p>
            <p className="mt-0.5">Saravena, Arauca, Colombia</p>
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            {LEGAL_TABS.map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleSelectTab(tab)}
                className={`hover:text-on-background hover:underline underline-offset-4 cursor-pointer ${
                  activeTab === tab.id ? 'font-semibold text-primary' : ''
                }`}
              >
                {tab.shortLabel}
              </button>
            ))}
            <a
              href="mailto:soporte@vigorcore.lat"
              className="inline-flex items-center gap-1 hover:text-primary hover:underline underline-offset-4 font-medium"
            >
              <Mail className="w-3.5 h-3.5" aria-hidden="true" />
              <span>soporte@vigorcore.lat</span>
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
};
