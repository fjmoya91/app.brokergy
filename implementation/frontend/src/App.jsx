import React, { useState, useEffect, useRef, Suspense } from 'react';
import axios from 'axios';
import { CatastroSearchBox } from './components/CatastroSearchBox';
import { ParcelaCard } from './components/ParcelaCard';
// Un bloque se simula con el certificado del EDIFICIO: el mismo sembrado que aplica el
// funnel al aceptar la puerta previa, para que la demanda y la superficie sean las del
// certificado y no una estimación por envolvente.
import { seedInputsFromCees } from './features/calculator/logic/ceeSeed';
import { ConfirmationCard } from './components/ConfirmationCard';
import { PropertySheet } from './components/PropertySheet';
import { GeoLocatingOverlay } from './components/GeoLocatingOverlay';
import { MapPickerModal } from './components/MapPickerModal';
import { CalculatorView } from './features/calculator/views/CalculatorView';
import { AdminPanelView } from './features/admin/views/AdminPanelView';
import { useAuth } from './context/AuthContext';
import ProfileUnavailable from './components/ProfileUnavailable';
import { LoginView } from './features/auth/views/LoginView';

import { DynamicNetworkBackground } from './components/DynamicNetworkBackground';
import { DashboardLayout } from './components/layout/DashboardLayout';
import { ClientesView } from './features/clientes/views/ClientesView';
import { AerotermiaView } from './features/aerotermia/views/AerotermiaView';
import { VentanasView } from './features/ventanas/views/VentanasView';
import { ExpedientesView } from './features/expedientes/views/ExpedientesView';
import { LotesView } from './features/lotes/views/LotesView';
import { DashboardView } from './features/dashboard/views/DashboardView';
import { SeguimientoView } from './features/seguimiento/views/SeguimientoView';
import { CeeDirectosView } from './features/cee-directo/views/CeeDirectosView';
import { FacturacionView } from './features/facturacion/views/FacturacionView';
import { ResetPasswordView } from './features/auth/views/ResetPasswordView';
import { AceptarPropuestaView } from './features/public/views/AceptarPropuestaView';
import { CertAckView } from './features/public/views/CertAckView';
import { CeeAckView } from './features/public/views/CeeAckView';
import { AceptarOfertaCeeView } from './features/public/views/AceptarOfertaCeeView';
import { InformeClienteView } from './features/informes/views/InformeClienteView';
import { API_DOCS_CEE_DIRECTO } from './features/docs/docsApi';
import { SubirCifoView } from './features/public/views/SubirCifoView';
import { PresentarCeeView } from './features/public/views/PresentarCeeView';
import { PresentarEncargoView } from './features/public/views/PresentarEncargoView';
import { PresentarPendientesView } from './features/public/views/PresentarPendientesView';
import { SubirRiteView } from './features/public/views/SubirRiteView';
import { SubirInstaladorView } from './features/public/views/SubirInstaladorView';
import { SubirCeeView } from './features/public/views/SubirCeeView';
import { FirmarAnexosView } from './features/public/views/FirmarAnexosView';
import { FirmarRegistroCeeView } from './features/public/views/FirmarRegistroCeeView';
import FirmaMovilView from './features/firma/FirmaMovilView';
import CroquisMovilView from './features/cee-envolvente/views/CroquisMovilView';
import EncargoTecnicoView from './features/encargo/EncargoTecnicoView';
import { FirmarLoteView } from './features/public/views/FirmarLoteView';
import { SujetoObligadoPublicoView } from './features/public/views/SujetoObligadoPublicoView';
import { SubirDocsReformaView } from './features/public/views/SubirDocsReformaView';
import { ConfirmarCobroView } from './features/cobro/views/ConfirmarCobroView';
import { RecibidoCobroView } from './features/cobro/views/RecibidoCobroView';
import { ConsejoFacturaView } from './features/public/views/ConsejoFacturaView';
import { FacturaObraView } from './features/public/views/FacturaObraView';
import { FacturaAhorroView } from './features/cobro/views/FacturaAhorroView';
import { InteresFmView } from './features/fm/views/InteresFmView';
import { EnlaceCortoView } from './features/public/views/EnlaceCortoView';
import { RespuestasCobroView } from './features/cobro/views/RespuestasCobroView';
import AsistenteFlotante from './features/asistente/AsistenteFlotante';
import { PortalLoginView } from './features/public/views/PortalLoginView';
import { MiExpedienteView } from './features/public/views/MiExpedienteView';
import { WhatsappSettingsView } from './features/whatsapp/views/WhatsappSettingsView';
import { UsuariosView } from './features/admin/views/UsuariosView';
import { getRoleFlags } from './utils/roleFlags';
import { lazyWithReload } from './utils/lazyWithReload';

// Si la pestaña lleva abierta desde antes de un deploy, el chunk que pide React
// ya no existe en el servidor. lazyWithReload recarga sola la página (una vez
// por chunk) en lugar de enseñar "Algo ha fallado"; este flag hace que, al
// volver, se reabra "Nueva simulación" donde estaba el usuario.
const RESUME_NEW_SIM = 'brokergy:resume-new-sim';
// Espejo de `showSearchModal` a nivel de módulo: los factories lazy viven fuera
// del componente y no pueden leer su estado.
let newSimulationOpen = false;
const markResumeNewSimulation = () => {
  if (!newSimulationOpen) return;
  try { sessionStorage.setItem(RESUME_NEW_SIM, '1'); } catch { /* modo privado */ }
};

// Landing pública — chunk separado (lazy) para que admin/partners no lo descarguen
const LandingFunnelView = lazyWithReload(() => import('./features/landing/views/LandingFunnelView'), {
  name: 'LandingFunnelView',
  beforeReload: markResumeNewSimulation,
});
// La envolvente en su propia ventana (/envolvente/:id) — chunk lazy: solo se
// descarga cuando se abre, no en cada carga del panel.
const EnvolventeVentana = lazyWithReload(
    () => import('./features/cee-envolvente/views/EnvolventeVentana'),
    { name: 'EnvolventeVentana' });
// Puerta "¿Tienes el CEE anterior?" previa a Nueva simulación (SOLO ADMIN) — chunk lazy
const CeePrevioGate = lazyWithReload(() => import('./features/cee/CeePrevioGate'), {
  name: 'CeePrevioGate',
  beforeReload: markResumeNewSimulation,
});

// App nueva del INSTALADOR (fase 1, beta por empresa con APP_INSTALADOR_BETA): se
// monta EN LUGAR del DashboardLayout cuando `/api/usuarios/me` trae
// `app_instalador: true`. Chunk aparte: nadie más lo descarga.
// Ver docs/conocimiento/instalador-app/app-del-instalador-fase-1.md.
const HostInstalador = lazyWithReload(() => import('./features/instalador/HostInstalador'), { name: 'HostInstalador' });

const API_URL = '/api/catastro'; // Vercel force redeploy v3

function App() {
  const { user, loading: authLoading, profileError, signOut } = useAuth();
  const { isAdmin: isAdminUser, isStaff: isStaffUser, isCertificador: isCertificadorUser } = getRoleFlags(user);
  const [step, setStep] = useState('ADMIN');

  // 0. Detección de landing pública (/calcula-tu-ayuda y /p/[slug]).
  //    Se renderiza condicionalmente más abajo, antes que cualquier otra vista,
  //    para que el visitante no necesite estar autenticado ni cargue el dashboard.
  // Formulario «Calcula tu ayuda» (2026-11-09): UNA ruta, y la obra llega en el enlace
  // (`?obra=caldera|reforma`, la tarjeta pulsada en brokergy.es/ayudas), así no se
  // vuelve a preguntar. `?ref=` dice quién mandó el enlace (p. ej. `fran` por WhatsApp).
  // Nada personal viaja en la URL. /reforma y /ayudas-aerotermia siguen valiendo.
  const [landingRoute] = useState(() => {
    const path = window.location.pathname;
    const qs = new URLSearchParams(window.location.search);
    const obraQs = ['caldera', 'reforma'].includes(qs.get('obra')) ? qs.get('obra') : null;
    const refQs = /^[a-z0-9_-]{1,30}$/i.test(qs.get('ref') || '') ? qs.get('ref').toLowerCase() : null;
    if (path === '/reforma') {
      return { type: 'brokergy', slug: null, variant: 'reforma', obra: obraQs || 'reforma', ref: refQs };
    }
    if (path === '/calcula-tu-ayuda' || path === '/ayudas-aerotermia') {
      return { type: 'brokergy', slug: null, variant: 'reforma', obra: obraQs || (path === '/ayudas-aerotermia' ? 'caldera' : null), ref: refQs };
    }
    if (path.startsWith('/p/')) {
      const slug = path.split('/p/')[1]?.split('/')[0] || null;
      if (slug && /^[a-z0-9]([a-z0-9-]{1,78}[a-z0-9])$/.test(slug)) {
        // La landing white-label del partner usa el mismo flujo; la obra, por `?obra=`.
        return { type: 'partner', slug, variant: 'reforma', obra: obraQs, ref: refQs };
      }
    }
    return null;
  });

  // 1. Detectar parámetros de URL (necesarios para inicializar otros estados)
  const [resetToken, setResetToken] = useState(() => {
    const path = window.location.pathname;
    const params = new URLSearchParams(window.location.search);
    if (path === '/reset-password') return params.get('token') || null;
    return null;
  });

  const [initialExpediente] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('exp') || null;
  });

  // Deep-link a un CEE contratado suelto: `?cee=<id>`. Es el enlace que llevan los
  // mensajes al certificador y los avisos del equipo, y el que abre la ficha desde
  // el cliente. Va aparte de `?exp=` a proposito: son dos tablas distintas y el
  // mismo UUID no vale en las dos.
  const [initialCeeDirecto] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    // Un INFORME técnico (`?informe=<id>`, el enlace de los avisos del equipo) vive
    // en la misma pestaña: CeeDirectosView lo abre con el prefijo `inf:`.
    if (params.get('informe')) return `inf:${params.get('informe')}`;
    return params.get('cee') || null;
  });

  // Deep-link de FIRMA: ?exp=<id>&firmar=cesion abre el expediente y lanza ya el
  // popup de Autofirma sobre el documento indicado (hoy la contrafirma del Anexo de
  // Cesión, desde el aviso de "falta tu firma"). Se consume una sola vez.
  const [initialFirmarDoc] = useState(() => {
    return new URLSearchParams(window.location.search).get('firmar') || null;
  });

  // Deep-link a un listado ya filtrado por estado: ?tab=expedientes&estados=X
  // o ?tab=oportunidades&opestado=X. Los genera el cuadro de mando al abrir una
  // pestaña nueva desde el embudo, para no perder el panel de origen.
  const [initialExpEstados] = useState(() => {
    const v = new URLSearchParams(window.location.search).get('estados');
    return v ? v.split(',').filter(Boolean) : null;
  });
  const [initialOpEstado] = useState(() => {
    return new URLSearchParams(window.location.search).get('opestado') || null;
  });
  const [initialExpPrioridad] = useState(() => {
    return new URLSearchParams(window.location.search).get('prioridad') || null;
  });

  // Deep-link a una oportunidad: /?op=<id_oportunidad> (usado por los enlaces de la
  // ficha de cliente cuando no hay handler de navegación en el contexto actual).
  const [initialOportunidad] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('op') || null;
  });
  const [opLinkHandled, setOpLinkHandled] = useState(false);
  // La dirección y el historial con los que se CARGÓ la página, antes de que el
  // efecto de la URL de abajo los toque: la app del instalador abre ahí al recargar
  // o desde un enlace directo, también tras iniciar sesión (fase 5).
  const [direccionDeCarga] = useState(() => ({
    search: window.location.search,
    iaFicha: window.history.state?.iaFicha,
  }));

  const [firmaOportunidadId] = useState(() => {
    const path = window.location.pathname;
    if (path.startsWith('/firma/')) return path.split('/firma/')[1] || null;
    return null;
  });

  const [certAckData] = useState(() => {
    const path = window.location.pathname;
    if (path.startsWith('/cert-ack/')) {
       const id = path.split('/cert-ack/')[1];
       const params = new URLSearchParams(window.location.search);
       const token = params.get('token');
       const phase = params.get('phase');
       if (id && token) return { id, token, phase };
    }
    return null;
  });

  const [cifoUploadId] = useState(() => {
    const path = window.location.pathname;
    if (path.startsWith('/subir-cifo/')) return path.split('/subir-cifo/')[1] || null;
    return null;
  });

  // Confirmación de datos de cobro: /cobro/:expedienteId?token=...
  // Lleva token porque detrás se puede REESCRIBIR el IBAN del cliente — no basta
  // con conocer el id del expediente, como en /subir-cifo.
  // Enlace corto de los mensajes al cliente: /r/:codigo (EnlaceCortoView, enlaceCorto.js).
  const [enlaceCorto] = useState(() => {
    const m = window.location.pathname.match(/^\/r\/([A-Za-z0-9]{6,12})\/?$/);
    return m ? m[1].toUpperCase() : null;
  });

  const [cobroData] = useState(() => {
    const path = window.location.pathname;
    if (!path.startsWith('/cobro/')) return null;
    const id = path.split('/cobro/')[1]?.split('/')[0] || null;
    if (!id) return null;
    // /cobro/:id/recibido — el recordatorio «¿te ha llegado el ingreso?» (RecibidoCobroView).
    const recibido = path.split('/cobro/')[1]?.split('/')[1] === 'recibido';
    return { id, recibido, token: new URLSearchParams(window.location.search).get('token') || '' };
  });

  // Factor multiplicador: ¿le interesa al cliente la vía nueva? /fm/:expedienteId?token= (regla 267).
  const [fmInteresData] = useState(() => {
    const m = window.location.pathname.match(/^\/fm\/([^/]+)\/?$/);
    return m ? { id: m[1], token: new URLSearchParams(window.location.search).get('token') || '' } : null;
  });

  // Autofactura de un cliente EMPRESA: /factura-ahorro/:expedienteId?token= (mismo token que /cobro).
  const [facturaAhorroData] = useState(() => {
    const m = window.location.pathname.match(/^\/factura-ahorro\/([^/]+)\/?$/);
    return m ? { id: m[1], token: new URLSearchParams(window.location.search).get('token') || '' } : null;
  });

  // El texto recomendado para la FACTURA del instalador: /consejo-factura/:expedienteId?token=
  // (ConsejoFacturaView, backend utils/consejoFactura.js). `/consejo-factura/demo` sin API.
  const [consejoFacturaData] = useState(() => {
    const m = window.location.pathname.match(/^\/consejo-factura\/([^/]+)\/?$/);
    return m ? { id: m[1], token: new URLSearchParams(window.location.search).get('token') || '' } : null;
  });

  // La FACTURA DE LA OBRA hecha en la app, en la plantilla del instalador: /factura-obra/:expedienteId?token=
  // (FacturaObraView, backend routes/facturaInstalador.js). `/factura-obra/demo` sin API.
  const [facturaObraData] = useState(() => {
    const m = window.location.pathname.match(/^\/factura-obra\/([^/]+)\/?$/);
    return m ? { id: m[1], token: new URLSearchParams(window.location.search).get('token') || '' } : null;
  });

  const [riteUploadId] = useState(() => {
    const path = window.location.pathname;
    if (path.startsWith('/subir-rite/')) return path.split('/subir-rite/')[1] || null;
    return null;
  });

  // Enlace ÚNICO del instalador: /instalador/:expedienteId. Enseña TODO lo que
  // le queda en esa obra (firmar el CIFO, devolver el RITE) en un solo sitio.
  // /subir-cifo y /subir-rite siguen vivos: sus enlaces ya viajan en mensajes
  // enviados y en los recordatorios del parte diario.
  const [instaladorId] = useState(() => {
    const path = window.location.pathname;
    if (path.startsWith('/instalador/')) return path.split('/instalador/')[1]?.split('/')[0] || null;
    return null;
  });

  // Envolvente térmica en VENTANA PROPIA: /envolvente/:expedienteId.
  // No es una ruta pública —exige sesión, como el resto del expediente—: se
  // abre en otra pestaña para poder seguir consultando la app sin perder lo
  // que se lleve señalado en el plano.
  const [envolventeId] = useState(() => {
    const path = window.location.pathname;
    if (path.startsWith('/envolvente/')) return path.split('/envolvente/')[1]?.split('/')[0] || null;
    return null;
  });

  // Subida pública del CEE registrado por el certificador: /subir-cee/:expedienteId?token=&phase=
  // Presentar el CEE: /presentar-cee/:expedienteId?token=&phase=
  // Los dos pasos que le quedan al certificador tras el visto bueno — firmar y
  // presentar. Comparte token con /subir-cee: mismo técnico, mismo expediente,
  // misma fase.
  const [presentarCeeData] = useState(() => {
    const path = window.location.pathname;
    if (!path.startsWith('/presentar-cee/')) return null;
    const expedienteId = path.split('/presentar-cee/')[1]?.split('/')[0] || null;
    const sp = new URLSearchParams(window.location.search);
    const token = sp.get('token');
    const phase = sp.get('phase') === 'final' ? 'final' : 'inicial';
    return (expedienteId && token) ? { expedienteId, token, phase } : null;
  });

  // Encargo de PRESENTACIÓN a una persona de fuera, sin cuenta:
  // /presentar/:negocio/:id?fase=&token=  (negocio = cae | cee)
  const [presentarEncargoData] = useState(() => {
    const m = window.location.pathname.match(/^\/presentar\/(cae|cee)\/([^/?#]+)/);
    if (!m) return null;
    const sp = new URLSearchParams(window.location.search);
    const token = sp.get('token');
    const fase = sp.get('fase') === 'final' ? 'final' : 'inicial';
    return token ? { negocio: m[1], id: m[2], token, fase } : null;
  });

  // La BANDEJA de quien presenta: /presentar/pendientes?token=
  const [presentarPendientesToken] = useState(() => {
    if (!/^\/presentar\/pendientes\/?$/.test(window.location.pathname)) return null;
    return new URLSearchParams(window.location.search).get('token') || null;
  });

  const [ceeUploadData] = useState(() => {
    const path = window.location.pathname;
    if (path.startsWith('/subir-cee/')) {
      const expedienteId = path.split('/subir-cee/')[1]?.split('/')[0] || null;
      const sp = new URLSearchParams(window.location.search);
      const token = sp.get('token');
      const phase = sp.get('phase') === 'final' ? 'final' : 'inicial';
      if (expedienteId && token) return { expedienteId, token, phase };
    }
    return null;
  });

  // Acuse del encargo de un CEE contratado suelto: /cee-ack/:id?token=
  // El técnico contesta desde el email o el WhatsApp, sin estar logueado.
  const [ceeAckData] = useState(() => {
    const path = window.location.pathname;
    if (path.startsWith('/cee-ack/')) {
      const id = path.split('/cee-ack/')[1]?.split('/')[0] || null;
      const sp = new URLSearchParams(window.location.search);
      const token = sp.get('token');
      // `r=si` acepta al abrirse (el gesto de siempre del CAE); `r=no` abre la
      // pantalla de confirmación. Sin `r`, se pregunta.
      const respuestaInicial = sp.get('r') === 'si' ? 'si' : sp.get('r') === 'no' ? 'no' : null;
      if (id && token) return { id, token, respuestaInicial };
    }
    return null;
  });

  // Subida del CEE registrado de un CEE contratado SUELTO:
  // /subir-cee-directo/:id?token=&phase=  (gemelo de /subir-cee/ para el CAE)
  const [ceeDirectoUploadData] = useState(() => {
    const path = window.location.pathname;
    if (path.startsWith('/subir-cee-directo/')) {
      const id = path.split('/subir-cee-directo/')[1]?.split('/')[0] || null;
      const sp = new URLSearchParams(window.location.search);
      const token = sp.get('token');
      const phase = sp.get('phase') === 'final' ? 'final' : 'inicial';
      if (id && token) return { expedienteId: id, token, phase };
    }
    return null;
  });

  // Firma de anexos por el cliente: /firmar-anexos/:expedienteId
  const [firmarAnexosId] = useState(() => {
    const path = window.location.pathname;
    if (path.startsWith('/firmar-anexos/')) return path.split('/firmar-anexos/')[1] || null;
    return null;
  });

  // Papeles del propietario para registrar el CEE en su comunidad (regla 255):
  // /firmar-registro-cee/:expedienteId
  const [firmarRegistroCeeId] = useState(() => {
    const path = window.location.pathname;
    if (path.startsWith('/firmar-registro-cee/')) return path.split('/firmar-registro-cee/')[1]?.split(/[/?#]/)[0] || null;
    return null;
  });

  // Hoja de firma para el TELÉFONO: /firma-movil/:token. La abre quien está
  // firmando en el ordenador escaneando un QR; aquí no se ve el documento, solo
  // se firma y la firma vuelve al PC.
  const [firmaMovilToken] = useState(() => {
    const path = window.location.pathname;
    if (path.startsWith('/firma-movil/')) return path.split('/firma-movil/')[1]?.split('/')[0] || null;
    return null;
  });

  // El CROQUIS de la envolvente pintado con el dedo: /croquis-movil/:token. Lo
  // abre el teléfono al escanear el QR de la ventana de la envolvente; lo que
  // se pinta aquí se ve en el ordenador según se dibuja.
  const [croquisMovilToken] = useState(() => {
    const path = window.location.pathname;
    if (path.startsWith('/croquis-movil/')) return path.split('/croquis-movil/')[1]?.split('/')[0] || null;
    return null;
  });

  // La PÁGINA DEL ENCARGO del certificador: /encargo/:id?token=&phase=[&origen=cee].
  // Todo el encargo en una página para el móvil (ver services/encargoTecnico.js).
  const [encargoData] = useState(() => {
    const path = window.location.pathname;
    if (!path.startsWith('/encargo/')) return null;
    const id = path.split('/encargo/')[1]?.split('/')[0] || null;
    const sp = new URLSearchParams(window.location.search);
    const token = sp.get('token');
    const phase = sp.get('phase') === 'final' ? 'final' : 'inicial';
    const origen = sp.get('origen') === 'cee' ? 'cee' : null;
    return (id && token) ? { id, token, phase, origen } : null;
  });

  // Aceptación de una OFERTA de CEE directo: /aceptar-cee/:token
  const [ofertaCeeToken] = useState(() => {
    const path = window.location.pathname;
    if (path.startsWith('/aceptar-cee/')) return path.split('/aceptar-cee/')[1]?.split('/')[0] || null;
    return null;
  });

  // El enlace del CLIENTE de un informe técnico: /informe/:token (y /informe/demo).
  const [informeToken] = useState(() => {
    const path = window.location.pathname;
    if (path.startsWith('/informe/')) return path.split('/informe/')[1]?.split('/')[0] || null;
    return null;
  });

  // Firma en cadena del lote por el Sujeto Obligado: /firmar-lote/:loteId
  const [firmarLoteId] = useState(() => {
    const path = window.location.pathname;
    if (path.startsWith('/firmar-lote/')) return path.split('/firmar-lote/')[1] || null;
    return null;
  });

  // Cómo va el Sujeto Obligado, para él mismo y de solo lectura: /so/:token
  const [soPublicoToken] = useState(() => {
    const path = window.location.pathname;
    if (path.startsWith('/so/')) return path.split('/so/')[1]?.split('/')[0] || null;
    return null;
  });

  // Subida de documentación del lead /reforma: /subir-docs/:uuid?token=...
  const [reformaDocsData] = useState(() => {
    const path = window.location.pathname;
    if (path.startsWith('/subir-docs/')) {
      const uuid = path.split('/subir-docs/')[1]?.split('/')[0] || null;
      const sp = new URLSearchParams(window.location.search);
      const token = sp.get('token');
      const rol = sp.get('rol') || null; // 'cliente' | 'instalador' → enlace scoped por rol
      const need = sp.get('need') || null; // lista de slots concretos a mostrar (lo que falta)
      if (uuid && token) return { uuid, token, rol, need };
    }
    return null;
  });

  // Documentación para el CEE de un CEE DIRECTO: /subir-cee-docs/:id?token=&need=
  const [ceeDocsData] = useState(() => {
    const path = window.location.pathname;
    if (!path.startsWith('/subir-cee-docs/')) return null;
    const id = path.split('/subir-cee-docs/')[1]?.split('/')[0] || null;
    const sp = new URLSearchParams(window.location.search);
    const token = sp.get('token');
    return id && token ? { id, token, need: sp.get('need') || null } : null;
  });

  // Portal del cliente: /portal (login) y /mi-expediente/:uuid?token= (home).
  const [portalRoute] = useState(() => {
    const path = window.location.pathname;
    const sp = new URLSearchParams(window.location.search);
    if (path.startsWith('/mi-expediente/')) {
      const uuid = path.split('/mi-expediente/')[1]?.split('/')[0] || null;
      const token = sp.get('token');
      if (uuid && token) return { view: 'home', uuid, token };
    }
    if (path === '/mi-expediente' || path === '/portal') return { view: 'login' };
    return null;
  });

  // 2. Inicializar navegación basada en los parámetros detectados.
  //    La pestaña activa vive en la URL (?tab=), igual que el expediente abierto
  //    (?exp=), para que al RECARGAR la página sigamos donde estábamos. Un efecto
  //    más abajo mantiene la URL sincronizada con el estado.
  const TABS_VALIDAS = ['dashboard', 'seguimiento', 'oportunidades', 'expedientes', 'cee-directos', 'facturacion', 'clientes', 'prescriptores', 'lotes', 'aerotermia', 'ventanas', 'usuarios', 'whatsapp'];
  // Sin ?tab= no sabemos aún el rol (el usuario carga después), así que arrancamos
  // en 'dashboard' y el efecto de abajo redirige a quien no deba verlo. Al revés
  // —arrancar en oportunidades y saltar al panel— provocaría un parpadeo de vista.
  const [activeTab, setActiveTab] = useState(() => {
    if (initialExpediente) return 'expedientes';
    // Se lee de la URL y no de `initialCeeDirecto`: ese estado se declara mas
    // abajo y aqui todavia no existe.
    if (new URLSearchParams(window.location.search).get('cee')) return 'cee-directos';
    if (new URLSearchParams(window.location.search).get('informe')) return 'cee-directos';
    const tab = new URLSearchParams(window.location.search).get('tab');
    if (TABS_VALIDAS.includes(tab)) return tab;
    // En el MÓVIL se entra a despachar, no a mirar indicadores: el cuadro de mando
    // en una pantalla de 375 px es un muro de KPIs por el que hay que hacer scroll
    // antes de llegar a nada accionable. Quien abre la app desde el teléfono quiere
    // saber a quién tiene que escribir hoy. En el escritorio manda el cuadro de mando,
    // que es donde se mira "cómo va el negocio". Si el rol no puede ver Seguimiento,
    // el efecto de abajo lo reconduce igual que antes.
    if (typeof window !== 'undefined' && window.matchMedia?.('(max-width: 767px)').matches) return 'seguimiento';
    return 'dashboard';
  });

  // Ajustar pestaña inicial cuando el usuario carga
  useEffect(() => {
    const { isAdmin, isCertificador, isStaff } = getRoleFlags(user);
    // El certificador entra a su cartera. Antes se le mandaba SIEMPRE a
    // Expedientes, lo que hacía imposible abrir ninguna otra pestaña; ahora los
    // CEE contratados sueltos también se le asignan, así que 'cee-directos' es
    // un destino legítimo y se respeta si es donde está.
    if (isCertificador && activeTab !== 'expedientes' && activeTab !== 'cee-directos') {
      setActiveTab('expedientes');
    }
    // El cuadro de mando es SOLO ADMIN: agrega los importes y el margen de toda
    // la cartera. Cualquier otro rol (incluido TRABAJADOR) que llegue por
    // ?tab=dashboard cae en su vista de siempre.
    if (user && activeTab === 'dashboard' && !isAdmin) {
      setActiveTab('oportunidades');
    }
    // Expedientes son INTERNOS de Brokergy (ADMIN/TRABAJADOR/CERTIFICADOR). Si un
    // partner llega a la pestaña (p.ej. abriendo una URL ?exp=<id> a mano), lo
    // devolvemos a su vista por defecto. El backend además rechaza con 403.
    if (user && activeTab === 'expedientes' && !isStaff && !isCertificador) {
      setActiveTab('oportunidades');
    }
    // Seguimiento es la cola de trabajo del equipo interno: ADMIN y TRABAJADOR. No
    // lleva importes (por eso no es admin-only como el cuadro de mando), pero enseña
    // la cartera entera, así que el certificador y los partners quedan fuera.
    if (user && activeTab === 'seguimiento' && !isStaff) {
      setActiveTab('oportunidades');
    }
    // Facturación (presupuestos y artículos) es del equipo interno, como sus rutas.
    if (user && activeTab === 'facturacion' && !isStaff) {
      setActiveTab('oportunidades');
    }
  }, [user?.id, user?.rol, user?.id_rol, activeTab]);

  const [showSearchModal, setShowSearchModal] = useState(false);
  // Nueva simulación (admin): puerta previa "¿Qué certificados energéticos tienes?".
  // ceeResolved=false → mostramos la puerta; true → pasamos al funnel normal.
  // ceePrevioData = { inicial, final } (cualquiera de los dos puede ser null).
  const [ceeResolved, setCeeResolved] = useState(false);
  const [ceePrevioData, setCeePrevioData] = useState(null);
  // `opts.equipo` lo manda el Catálogo de la app del instalador («Calcular una obra con
  // este equipo»): el embudo arranca con ese modelo y su precio. Un clic normal pasa
  // el EVENTO, que no trae `equipo`, y abre la simulación de siempre.
  const [equipoInicial, setEquipoInicial] = useState(null);
  // Desde un PRESUPUESTO de la app del instalador (22/11/2026): el cliente, la dirección de la
  // obra, el equipo y el importe ya vienen; al crearse, `alCrear` lo liga y se vuelve a su ficha.
  // Sin `opts.presupuesto` todo sigue exactamente igual.
  const [presupuestoInicial, setPresupuestoInicial] = useState(null);
  const openNewSimulation = (opts) => {
    newSimulationOpen = true; setCeeResolved(false); setCeePrevioData(null);
    const presu = opts?.presupuesto?.id ? opts.presupuesto : null;
    const eqPresu = presu?.equipo?.aerotermia_id
      ? { id: presu.equipo.aerotermia_id, marca: presu.equipo.marca || '', nombre: presu.equipo.modelo || '', precio_sin_iva: null, origen: 'presupuesto' }
      : null;
    setEquipoInicial(opts?.equipo?.id ? opts.equipo : eqPresu);
    setPresupuestoInicial(presu);
    setShowSearchModal(true);
  };
  const closeNewSimulation = () => { newSimulationOpen = false; setShowSearchModal(false); setCeeResolved(false); setCeePrevioData(null); setEquipoInicial(null); setPresupuestoInicial(null); };

  // Si la recarga vino de un chunk obsoleto mientras el usuario abría "Nueva
  // simulación", la reabrimos por él: se consume una sola vez por sesión.
  const [resumeNewSim] = useState(() => {
    try {
      const pending = sessionStorage.getItem(RESUME_NEW_SIM) === '1';
      sessionStorage.removeItem(RESUME_NEW_SIM);
      return pending;
    } catch { return false; }
  });
  const resumedNewSimRef = useRef(false);
  useEffect(() => {
    if (!resumeNewSim || resumedNewSimRef.current || !user) return;
    resumedNewSimRef.current = true;
    openNewSimulation();
  }, [resumeNewSim, user?.id]);

  // El deep link ?exp ya NO se borra de la URL: es lo que permite que al recargar
  // sigamos en el mismo expediente. La sincronización vive más abajo, junto a
  // `openExpedienteId`.

  const [candidates, setCandidates] = useState([]);
  const [selectedCandidate, setSelectedCandidate] = useState(null);
  const [propertyData, setPropertyData] = useState(null);
  const [calculatorData, setCalculatorData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  // States for Existing Opportunity Flow
  const [showExistingModal, setShowExistingModal] = useState(false);
  const [existingOpportunityData, setExistingOpportunityData] = useState(null);
  const [pendingPropertyData, setPendingPropertyData] = useState(null);
  const [showOverwriteConfirm, setShowOverwriteConfirm] = useState(false);

  // Geolocate states
  const [geoStage, setGeoStage] = useState(null); // 'gps' | 'catastro' | 'neighbors' | null
  const [lastGeoCoords, setLastGeoCoords] = useState(null); // { lat, lng } — última posición usada para reverse-geocode
  const [showMapPicker, setShowMapPicker] = useState(false);

  // Scroll al inicio cuando cambia de pantalla (mejora UX en móvil)
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [step]);

  // Una PARCELA con división horizontal no se pinta con PropertySheet: esa ficha describe
  // UN inmueble (sus construcciones, su planta, su participación) y aquí lo que hay es un
  // edificio entero. Los tres sitios que abrían la ficha pasan por aquí para no tener que
  // acordarse de la excepción en cada uno.
  const mostrarFicha = (data) => {
    setPropertyData(data);
    setStep(data?.isParcela ? 'PARCELA' : 'RESULT');
  };

  const checkExistingOpportunity = async (data) => {
    if (!data?.rc) {
      mostrarFicha(data);
      return;
    }

    setLoading(true);
    setExistingOpportunityData(null);
    setPendingPropertyData(data);
    try {
      const res = await axios.get(`/api/oportunidades/${data.rc}`);
      setExistingOpportunityData(res.data);
      setPendingPropertyData(data);
      setShowExistingModal(true);
    } catch (err) {
      // 404 es que no existe, lo tratamos como nueva
      mostrarFicha(data);
    } finally {
      setLoading(false);
    }
  };

  const handleSearch = async (query) => {
    setLoading(true);
    setError(null);
    // Limpiar inputs persistentes al buscar una nueva RC para evitar contaminar la nueva calculadora
    setPersistentCalculatorInputs(null);
    try {
      const res = await axios.get(`${API_URL}/search`, { params: { q: query } });

      if (res.data.type === 'RC_RESULT' || res.data.type === 'RC_PARCELA') {
        // RC_PARCELA es un EDIFICIO completo. Comparte camino con el inmueble — incluido
        // el aviso de "oportunidad ya existente", que se busca por la misma RC — y solo
        // cambia la pantalla que se pinta al final (`mostrarFicha`).
        checkExistingOpportunity(res.data.data);
      } else if (res.data.type === 'ADDRESS_CANDIDATES') {
        if (res.data.data.length === 0) {
          setError('No se encontraron direcciones. Intenta ser más específico.');
        } else {
          setCandidates(res.data.data);
          setSelectedCandidate(res.data.data[0]);
          setStep('CONFIRM');
        }
      }
    } catch (err) {
      console.error(err);
      const details = err.response?.data?.details || err.message || '';
      const code = err.response?.data?.code || '';
      
      let errorMsg = 'No se pudo completar la búsqueda.';
      
      if (code === 'RC_INVALID_FORMAT') {
        errorMsg = 'La referencia catastral no tiene un formato válido: 20 caracteres si es de una vivienda o local, 14 si es la del edificio o la parcela. Revisa que no falte ningún dígito.';
      } else if (code === 'RC_NOT_FOUND') {
        errorMsg = 'No se ha encontrado ninguna propiedad con esa referencia. Verifica que sea correcta o busca por dirección.';
      } else if (code === 'CATASTRO_TIMEOUT' || details.includes('timeout')) {
        errorMsg = 'Los servidores de Catastro están tardando demasiado en responder. Inténtalo de nuevo en unos momentos.';
      } else if (code === 'CATASTRO_DOWN' || code === 'CATASTRO_UNREACHABLE') {
        errorMsg = 'El servicio de Catastro parece estar fuera de servicio temporalmente. Puedes probar con la entrada manual.';
      } else if (err.response?.data?.details) {
        errorMsg = err.response.data.details;
      }
      
      setError(errorMsg);
    } finally {
      setLoading(false);
    }
  };

  // Construye el candidate y carga vecinos. Reutilizable desde GPS y MapPicker.
  const buildCandidateFromPropertyData = async (propertyData, location) => {
    const candidate = {
      description: propertyData.address,
      rc: propertyData.rc,
      location,
      imageUrl: `${API_URL}/image/${propertyData.rc}`,
      fullData: propertyData,
      isResolved: true,
      neighbors: []
    };

    if (propertyData.address) {
      try {
        setGeoStage('neighbors');
        const neighborsRes = await axios.get(`${API_URL}/neighbors`, {
          params: { address: propertyData.address }
        });
        candidate.neighbors = neighborsRes.data;
      } catch (e) {
        console.warn('No se pudieron cargar vecinos', e);
      }
    }

    return candidate;
  };

  const handleGeolocate = () => {
    return new Promise((resolve) => {
      if (!navigator.geolocation) {
        setError('Tu navegador no soporta geolocalización.');
        resolve();
        return;
      }

      setError(null);
      setPersistentCalculatorInputs(null);
      setGeoStage('gps');

      navigator.geolocation.getCurrentPosition(
        async (position) => {
          try {
            const { latitude: lat, longitude: lng } = position.coords;
            setLastGeoCoords({ lat, lng });
            setGeoStage('catastro');

            const revRes = await axios.post(`${API_URL}/reverse-geocode`, {
              lat,
              lng,
              source: 'gps'
            });
            const propertyData = revRes.data;

            const candidate = await buildCandidateFromPropertyData(propertyData, { lat, lng });

            setSelectedCandidate(candidate);
            setCandidates([candidate]);
            setStep('CONFIRM');
          } catch (err) {
            console.error(err);
            if (err.response?.status === 404) {
              setError('No se ha encontrado ninguna propiedad en tu ubicación actual. Prueba a ajustar la posición en el mapa o a buscar por dirección.');
            } else {
              setError('No se pudo obtener la información catastral de tu ubicación.');
            }
          } finally {
            setGeoStage(null);
            resolve();
          }
        },
        (err) => {
          setGeoStage(null);
          console.error('Geolocation error', err);
          if (err.code === 1) {
            setError('Has denegado el acceso a la ubicación. Habilítalo en los ajustes del navegador para usar esta función.');
          } else if (err.code === 2) {
            setError('No se pudo determinar tu ubicación. Comprueba que el GPS está activo.');
          } else if (err.code === 3) {
            setError('Tu ubicación ha tardado demasiado en obtenerse. Inténtalo de nuevo.');
          } else {
            setError('No se pudo obtener tu ubicación.');
          }
          resolve();
        },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
      );
    });
  };

  // Llamado desde MapPickerModal cuando el usuario confirma una ubicación manual.
  const handleMapPickConfirm = async (propertyData) => {
    setShowMapPicker(false);
    setGeoStage('neighbors');
    try {
      const candidate = await buildCandidateFromPropertyData(propertyData, lastGeoCoords);
      setSelectedCandidate(candidate);
      setCandidates([candidate]);
      setStep('CONFIRM');
    } catch (err) {
      console.error(err);
      setError('No se pudo cargar el entorno de la vivienda seleccionada.');
    } finally {
      setGeoStage(null);
    }
  };

  const handleAddressSelect = async (suggestion) => {
    setLoading(true);
    setError(null);
    setPersistentCalculatorInputs(null);
    try {
      // 1. Get Details (Lat/Lng)
      const detailsRes = await axios.get(`${API_URL}/place-details`, { params: { place_id: suggestion.place_id } });
      const location = detailsRes.data; // { lat, lng }
      setLastGeoCoords(location);

      // 2. Resolve to RC using reverse-geocode
      const revRes = await axios.post(`${API_URL}/reverse-geocode`, {
        lat: location.lat,
        lng: location.lng
      });

      const propertyData = revRes.data;

      // 3. Fetch Neighbors (Wait for this to ensure UI has data)
      let neighbors = [];
      try {
        const neighborsRes = await axios.get(`${API_URL}/neighbors`, {
          params: { address: suggestion.description }
        });
        neighbors = neighborsRes.data;
      } catch (neighErr) {
        console.warn("Could not fetch neighbors", neighErr);
      }

      // 4. Prepare main candidate
      const candidate = {
        description: propertyData.address,
        rc: propertyData.rc,
        location: location,
        imageUrl: `${API_URL}/image/${propertyData.rc}`,
        fullData: propertyData,
        isResolved: true,
        neighbors: neighbors // Neighbors loaded
      };

      setSelectedCandidate(candidate);
      setCandidates([candidate]);
      setStep('CONFIRM');

    } catch (err) {
      console.error(err);
      setError('No se pudo obtener la información catastral de esta dirección.');
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmAddress = async (candidate) => {
    // Limpiar inputs persistentes al confirmar una nueva dirección
    setPersistentCalculatorInputs(null);
    // If we already have the full data (from Autocomplete flow or Neighbor select), just use it
    if (candidate.isResolved && candidate.fullData) {
      // Ensure we use the CANDIDATE's full data (which might be a neighbor, not the original propertyData state)
      checkExistingOpportunity(candidate.fullData);
    } else {
      setLoading(true);
      setError(null);
      try {
        const res = await axios.get(`${API_URL}/property-data`, { params: { rc: candidate.rc } });
        checkExistingOpportunity(res.data);
      } catch (err) {
        console.error(err);
        const details = err.response?.data?.details || '';
        setError(details || 'No se pudo obtener el detalle de esta propiedad.');
      } finally {
        setLoading(false);
      }
    }
  };

  const [persistentCalculatorInputs, setPersistentCalculatorInputs] = useState(null);

  const reset = () => {
    setStep('SEARCH');
    setSelectedCandidate(null);
    setPropertyData(null);
    setCalculatorData(null);
    setPersistentCalculatorInputs(null);
    setExistingOpportunityData(null);
    setPendingPropertyData(null);
    setShowExistingModal(false);
    setShowOverwriteConfirm(false);
  };

  // Abre la calculadora con el EDIFICIO COMPLETO como objeto de la actuación.
  //
  // REGLA — del Catastro sale la IDENTIDAD del edificio (dirección, zona, año, cuántas
  // viviendas), nunca la superficie del cálculo: la del Catastro es CONSTRUIDA y por
  // inmueble, y la ficha RES060 pide la útil habitable "del edificio o vivienda según
  // certificado de eficiencia energética". Esa la trae el .xml, y por eso se entra ya en
  // modo "Cálculo Real": arrancar en estimado invitaría a firmar una demanda inventada
  // para un edificio, que es justo lo que el certificado da hecho.
  const handleCalcularBloque = (parcela, cees = null) => {
    if (!parcela) return;
    // El CEE que se haya cargado en la puerta previa (`CeePrevioGate`) entra aquí igual
    // que entra en el funnel: siembra demanda, superficie y el objeto `cee_previo`. Sin
    // esto, el .xml del edificio se quedaba en la puerta y había que volver a subirlo.
    const semillaCee = (cees?.inicial || cees?.final)
      ? seedInputsFromCees({ inicial: cees.inicial || null, final: cees.final || null, inputs: {} })
      : {};
    handleOpenCalculator({
      ...semillaCee,
      rc: parcela.rc,
      tipoInmueble: 'bloque',
      // El nº de viviendas del Catastro es la mejor semilla para repartir la deducción
      // del IRPF entre propietarios; se puede corregir en la calculadora.
      numViviendas: parcela.dwellingCount || 0,
      numOwners: parcela.dwellingCount || 1,
      anio: parcela.yearBuilt || undefined,
      zona: parcela.climateInfo?.climateZone || undefined,
      provincia: parcela.provinceCode || '',
      direccion: parcela.address || '',
      refCatastral: parcela.rc,
      // Un bloque es de la comunidad de propietarios, que tiene CIF: nunca es "piso"
      // con participación parcial (eso bajaría la deducción al 40 %).
      tipo: 'unifamiliar',
      participation: 100,
      demandMode: 'manual',
    });
  };

  const handleOpenCalculator = (data) => {
    // Si ya tenemos inputs guardados para esta misma RC, los usamos.
    // De lo contrario, usamos la data inicial de PropertySheet.
    let baseData = data;
    if (persistentCalculatorInputs && data && persistentCalculatorInputs.rc === data.rc) {
      if (persistentCalculatorInputs.isPersistent) {
        // Oportunidad guardada: los valores del usuario tienen prioridad absoluta sobre el Catastro,
        // EXCEPTO plantas y superficieCalefactable que siempre se recalculan desde las construcciones
        // seleccionadas en PropertySheet (el usuario acaba de elegir qué elementos calcular).
        baseData = {
          ...data,
          ...persistentCalculatorInputs,
          plantas: data.plantas,
          superficieCalefactable: data.superficieCalefactable,
          selectedConstructions: data.selectedConstructions,
          construcciones: data.construcciones,
          construcciones_elegidas: data.construcciones_elegidas,
          isPersistent: true
        };
      } else {
        // Sesión nueva (RC recién buscada): el Catastro puede actualizar construcciones, año, etc.
        baseData = {
          ...persistentCalculatorInputs,
          ...data,
          anio: persistentCalculatorInputs.anio || data.anio || persistentCalculatorInputs.yearBuilt || data.yearBuilt,
          isPersistent: true
        };
      }
    }

    // SIEMPRE asegurar que si conocemos una referencia de cliente previa para esta RC, la inyectamos
    if (existingOpportunityData && existingOpportunityData.ref_catastral === data.rc) {
      baseData = {
        ...baseData,
        id_oportunidad: existingOpportunityData.id_oportunidad,
        referenciaCliente: existingOpportunityData.referencia_cliente || baseData.referenciaCliente || '',
        prescriptor_id: existingOpportunityData.prescriptor_id || '', // INYECTAR EL PARTNER EXISTENTE
        instalador_asociado_id: existingOpportunityData.instalador_asociado_id || '', // INYECTAR EL INSTALADOR EXISTENTE
        cliente_id: existingOpportunityData.cliente_id,
        drive_folder_id: existingOpportunityData.datos_calculo?.drive_folder_id,
        drive_folder_link: existingOpportunityData.datos_calculo?.drive_folder_link,
        cod_cliente_interno: existingOpportunityData.datos_calculo?.cod_cliente_interno || ''
      };
    }

    setCalculatorData(baseData);
    setStep('CALCULATOR');
  };

  const handleBackFromCalculator = (currentInputs) => {
    // Al volver, guardamos el estado actual de los inputs
    if (currentInputs) {
      setPersistentCalculatorInputs(currentInputs);
      // Sincronizar el año de vuelta a la ficha técnica para mantener coherencia visual
      if ((currentInputs.anio || currentInputs.yearBuilt) && propertyData) {
        const syncAnio = currentInputs.anio || currentInputs.yearBuilt;
        setPropertyData(prev => prev ? { ...prev, yearBuilt: syncAnio } : null);
      }
    }

    if (!propertyData) {
      setStep('SEARCH');
    } else {
      setStep('RESULT');
    }
  };

  const [selectedClientId, setSelectedClientId] = useState(null);
  // `pendingRestoreExp` — expediente a ABRIR al montar/navegar (se pasa a
  // ExpedientesView como initialSelectedId y se limpia tras restaurarlo).
  // `openExpedienteId` — expediente REALMENTE abierto ahora mismo, que ExpedientesView
  // reporta de vuelta; es el que se refleja en la URL. Van separados porque el detalle
  // vive dentro de ExpedientesView, no aquí.
  const [pendingRestoreExp, setPendingRestoreExp] = useState(initialExpediente);
  // Gemelo de `pendingRestoreExp` para los CEE directos: el detalle vive dentro de
  // CeeDirectosView, no aqui, asi que se le pasa cual abrir y se limpia al hacerlo.
  const [pendingCeeDirecto, setPendingCeeDirecto] = useState(initialCeeDirecto);
  // Gemelo de `openExpedienteId` para los CEE directos: cuál está abierto AHORA.
  // Es lo que mantiene `?cee=` en la barra de direcciones mientras lo miras, para
  // que recargar no te devuelva al listado y el enlace se pueda pegar en un chat.
  const [openCeeDirecto, setOpenCeeDirecto] = useState(initialCeeDirecto);
  // Documento a firmar nada más abrir el expediente (?firmar=). Se limpia en cuanto
  // el detalle lo consume, para que no vuelva a saltar al navegar a otro expediente.
  const [pendingFirmarDoc, setPendingFirmarDoc] = useState(initialFirmarDoc);
  // Filtros precargados al saltar desde el cuadro de mando a un listado —ya sea
  // navegación interna o, como ahora, una pestaña nueva abierta con ?estados=/
  // ?opestado= en la URL—. Se consumen y se limpian en destino para que no se
  // reapliquen al volver.
  const [pendingExpEstados, setPendingExpEstados] = useState(initialExpEstados);
  const [pendingOpEstado, setPendingOpEstado] = useState(initialOpEstado);
  const [openExpedienteId, setOpenExpedienteId] = useState(null);
  const [returnToExpediente, setReturnToExpediente] = useState(null);
  const [navNonce, setNavNonce] = useState(0);

  // Oportunidad abierta en la calculadora (solo si es una guardada, con id): es lo
  // que permite volver a ella con ?op= al recargar.
  const openOportunidadId = (step === 'CALCULATOR' && persistentCalculatorInputs?.isPersistent)
    ? (persistentCalculatorInputs.id_oportunidad || null)
    : null;

  // Refleja en la URL dónde estamos, para que un F5 no nos devuelva al principio.
  // Solo en el dashboard logueado (`/`): las vistas públicas tienen su propio path.
  // Se usa replaceState para no llenar el historial: el botón "atrás" del navegador
  // debe seguir saliendo de la app, no deshaciendo cambios de pestaña.
  //
  // Tres estados posibles, excluyentes: un expediente abierto (?tab=expedientes&exp=),
  // una oportunidad abierta en la calculadora (?op=), o una pestaña a secas (?tab=).
  useEffect(() => {
    if (!user || window.location.pathname !== '/') return;
    // La app del INSTALADOR escribe ella misma dónde está (`seccion`, `obra`…: ver
    // features/instalador/ui/direccion.js). Aquí solo se lleva `op` (la oportunidad
    // abierta dentro de su cáscara) y se respeta el estado del historial.
    if (user.app_instalador) {
      const u = new URL(window.location);
      u.searchParams.delete('tab');
      if (openOportunidadId) u.searchParams.set('op', openOportunidadId); else u.searchParams.delete('op');
      window.history.replaceState(window.history.state, '', u);
      return;
    }
    const url = new URL(window.location);
    const p = url.searchParams;
    // 'estados'/'opestado' solo sirven para sembrar el filtro AL ABRIR la
    // pestaña (deep-link del cuadro de mando); una vez consumidos no deben
    // quedar pegados en la barra de direcciones en cada cambio de pestaña.
    p.delete('exp'); p.delete('op'); p.delete('tab');
    // `cee` se limpia SIEMPRE y solo lo repone la pestaña de CEE directos: si no,
    // el parámetro se quedaba pegado en la URL al cambiar de pestaña y la
    // siguiente recarga reabría un expediente que ya no venía a cuento.
    p.delete('cee');
    p.delete('informe');
    p.delete('cobro'); p.delete('facturar');
    p.delete('estados'); p.delete('opestado'); p.delete('prioridad');
    // 'firmar' es una orden de un solo uso (abrir el popup de firma): en cuanto se
    // ha leído no debe quedarse pegado en la barra de direcciones.
    p.delete('firmar');
    if (openExpedienteId && activeTab === 'expedientes') {
      p.set('tab', 'expedientes');
      p.set('exp', openExpedienteId);
    } else if (openCeeDirecto && activeTab === 'cee-directos') {
      p.set('tab', 'cee-directos');
      if (String(openCeeDirecto).startsWith('inf:')) p.set('informe', String(openCeeDirecto).slice(4));
      else p.set('cee', openCeeDirecto);
    } else if (openOportunidadId) {
      p.set('op', openOportunidadId);
    } else if (activeTab) {
      p.set('tab', activeTab);
    }
    window.history.replaceState({}, '', url);
  }, [user, activeTab, openExpedienteId, openOportunidadId]);

  const loadOpportunity = async (op) => {
    setStep('RESULT');
    setLoading(true);
    setError(null);
    setActiveTab('oportunidades');

    try {
      // El LISTADO viaja LIGERO (regla 22): de `datos_calculo` solo trae los
      // campos que pinta la tabla, porque traerlo entero son 47 MB por petición
      // y eso tumbó la base dos veces el 21/09/2026. Pero resembrar la
      // calculadora necesita el objeto ENTERO —inputs, result y los snapshots
      // anidados—, así que aquí se recarga por su id (`GET /:id` sigue
      // devolviendo `*`). Es UNA fila, no la cartera entera.
      //
      // Si la recarga falla se sigue con lo que trajo el listado: abrir la
      // simulación a medias se ve en pantalla y se corrige; no poder abrirla,
      // no. El deep-link `?op=` ya llega con el objeto completo y vuelve a
      // pedirlo — cuesta una petición pequeña y deja UN solo camino.
      if (op?.id_oportunidad) {
        try {
          const { data: completa } = await axios.get(`/api/oportunidades/${op.id_oportunidad}`);
          if (completa?.datos_calculo?.inputs) op = { ...op, ...completa };
        } catch (e) {
          console.warn('[loadOpportunity] no se pudo recargar entera:', e.message);
        }
      }

      let catastroData = null;
      
      if (!op.ref_catastral || op.ref_catastral === 'MANUAL') {
        catastroData = {
          rc: op.ref_catastral || 'MANUAL',
          address: op.referencia_cliente || 'Ubicación Manual',
          verified: false,
          source: 'Registro Manual',
          constructions: [],
          yearBuilt: op.datos_calculo?.inputs?.yearBuilt || 2000
        };
      } else {
        try {
          const res = await axios.get(`${API_URL}/property-data`, { params: { rc: op.ref_catastral } });
          catastroData = res.data;
        } catch (catError) {
          console.warn('Catastro service failed, using local fallback data:', catError);
          const code = catError.response?.data?.code || '';
          
          // Fallback data: use what we have in the opportunity
          catastroData = {
            rc: op.ref_catastral,
            address: op.referencia_cliente || 'Dirección guardada',
            verified: false,
            source: 'Datos locales (Catastro no responde)',
            constructions: [],
            yearBuilt: op.datos_calculo?.inputs?.yearBuilt || 0,
            use: op.datos_calculo?.inputs?.use || 'Residencial',
            totalSurface: op.datos_calculo?.inputs?.constructionSurface || 0,
            summaryByType: { 'VIVIENDA': op.datos_calculo?.inputs?.constructionSurface || 0 },
            floors: { total: op.datos_calculo?.inputs?.numFloors || op.datos_calculo?.inputs?.floors || 1 },
            participation: op.datos_calculo?.inputs?.participation?.toString() || '100,00',
            typeCatastro: op.datos_calculo?.inputs?.houseType || 'Cargado desde base de datos',
            climateInfo: {
                climateZone: op.datos_calculo?.inputs?.climateZone || '—',
                altitude: op.datos_calculo?.inputs?.altitude || '—'
            }
          };

          // El catastro falló o tardó demasiado, pero los datos guardados de
          // la oportunidad son suficientes para mostrar la calculadora. No
          // mostramos warning visible al admin para no confundirlo — solo
          // dejamos un log en consola para diagnóstico.
          console.warn(`[loadOpportunity] Catastro no respondió (code=${code || 'unknown'}). Usando datos locales de la oportunidad.`);
        }
      }

      setExistingOpportunityData(op);
      const inputsData = typeof op.datos_calculo === 'string' ? JSON.parse(op.datos_calculo) : (op.datos_calculo || {});

      // Extraer y EXCLUIR las claves 'inputs' y 'result' del spread root.
      // Si no se excluyen:
      //  - 'inputs' anidado puede contener un 'result' obsoleto de una carga previa,
      //    que sobreescribiría datos_calculo.result (la versión canónica más reciente).
      //  - 'inputs.inputs' puede recursivar tras múltiples saves/loads.
      const { inputs: nestedInputs = {}, result: savedResult, ...rootInputs } = inputsData;
      // Limpiar también 'result' del nested por si quedó stale de un load anterior
      const { result: _staleNestedResult, inputs: _staleNestedInputs, ...cleanNested } = nestedInputs;

      const inputs = {
        ...rootInputs, // Propiedades en la raíz (sin 'inputs' ni 'result')
        ...cleanNested, // Propiedades anidadas (también sin 'inputs' ni 'result')
        // Priorizamos la columna SQL canónica, pero caemos al cliente_id guardado en
        // los inputs si la navegación (p.ej. desde el modal de cliente) no la trae.
        // Sin este fallback el botón de "Resultados" creía que no había cliente y
        // ofrecía "crear" en vez de "ver ficha" del cliente ya vinculado.
        cliente_id: op.cliente_id || cleanNested.cliente_id || rootInputs.cliente_id || null,
        instalador_asociado_id: op.instalador_asociado_id || '',
        estado: rootInputs.estado || 'BORRADOR',
        cod_cliente_interno: rootInputs.cod_cliente_interno || '',
        id_uuid: op.id,
        id_oportunidad: op.id_oportunidad,
        prescriptor_id: op.prescriptor_id || cleanNested.prescriptor_id || rootInputs.prescriptor_id || '',
        // Referencia del cliente — priorizamos la columna SQL canónica de la
        // oportunidad. Sin esto, los LEAD de la landing pública abrían la
        // calculadora con el campo vacío (los inputs no la replicaban) y al
        // guardar se sobreescribía la referencia original con un valor en blanco.
        referenciaCliente: op.referencia_cliente || cleanNested.referenciaCliente || rootInputs.referenciaCliente || '',
        isPersistent: true,
        demandMode: (cleanNested.demandMode || rootInputs.demandMode) || 'estimated',
        // Resultado guardado canónico (siempre desde la raíz, no desde nested)
        result: savedResult || null
      };

      console.log('[loadOpportunity] Loaded:', {
        opId: op.id_oportunidad,
        hasSavedResult: !!savedResult,
        savedCaeBonus: savedResult?.financials?.caeBonus,
        demandMode: inputs.demandMode,
        superficie: inputs.superficie,
        scopHeating: inputs.scopHeating,
        caePriceClient: inputs.caePriceClient,
      });
      const savedAnio = inputs.anio || inputs.yearBuilt || op.anio;
      if (savedAnio) {
        catastroData.yearBuilt = Number(savedAnio);
        inputs.anio = Number(savedAnio);
        inputs.yearBuilt = Number(savedAnio);
      }
      setPersistentCalculatorInputs(inputs);
      setPropertyData(catastroData);
      // Ir directamente al calculador con los inputs guardados, sin pasar por PropertySheet.
      // Pasar por PropertySheet causaba que los datos frescos del Catastro sobreescribieran
      // los valores guardados por el usuario (superficie, demandMode, SCOP, etc.).
      setCalculatorData(inputs);
      setStep('CALCULATOR');
    } catch (err) {
      console.error('Fatal error loading opportunity:', err);
      setError('Error al procesar los datos de la oportunidad.');
      setStep('ADMIN');
    } finally {
      setLoading(false);
    }
  };

  // Deep-link a oportunidad: al cargar con /?op=<id> y usuario logueado, traemos la
  // oportunidad y la abrimos en la calculadora (loadOpportunity). Solo una vez.
  // NO se borra el ?op de la URL: es lo que permite volver a la misma oportunidad al
  // recargar. El efecto de sincronización de arriba lo mantiene mientras siga abierta.
  useEffect(() => {
    if (!initialOportunidad || !user || opLinkHandled) return;
    setOpLinkHandled(true);
    axios.get(`/api/oportunidades/${initialOportunidad}`)
      .then(r => { if (r.data && r.data.id_oportunidad) loadOpportunity(r.data); })
      .catch(e => console.warn('[op deep-link] no se pudo cargar la oportunidad:', e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialOportunidad, user, opLinkHandled]);

  const handleNavigate = (tab, payload, fromExpediente = null) => {
    if (fromExpediente) {
        setReturnToExpediente(fromExpediente);
    }

    if (tab === 'clientes') {
      setActiveTab('clientes');
      setStep('ADMIN');
      if (payload?.cliente_id) {
        setSelectedClientId(payload.cliente_id);
      }
    }

    if (tab === 'expedientes') {
      setActiveTab('expedientes');
      setStep('ADMIN');
      if (payload?.expediente_id) {
        setPendingRestoreExp(payload.expediente_id);
      }
      // Filtro de estados precargado (lo usa el cuadro de mando al abrir una fase).
      if (payload?.estados) setPendingExpEstados(payload.estados);
    } else if (tab === 'cee-directos') {
      // Abrir un CEE directo concreto (desde el listado de clientes): el detalle
      // vive dentro de CeeDirectosView y se le pasa cuál abrir.
      setActiveTab('cee-directos');
      setStep('ADMIN');
      if (payload?.cee_id) setPendingCeeDirecto(payload.cee_id);
    } else if (tab === 'oportunidades') {
      if (payload?.ref_catastral) {
        loadOpportunity(payload);
      } else {
        setActiveTab('oportunidades');
        setStep('ADMIN');
        if (payload?.estado) setPendingOpEstado(payload.estado);
      }
    } else {
      setActiveTab(tab);
      setStep('ADMIN');
    }
  };

  // Los enlaces del asistente (?exp= / ?cee= / ?op=) se abren aquí dentro, igual que
  // un deep-link: el nonce remonta la vista para que abra ESE aunque hubiera otro abierto.
  const abrirDesdeAsistente = ({ exp, cee, op }) => {
    if (exp) {
      setActiveTab('expedientes');
      setStep('ADMIN');
      setPendingRestoreExp(exp);
      setNavNonce(n => n + 1);
    } else if (cee) {
      setActiveTab('cee-directos');
      setStep('ADMIN');
      setPendingCeeDirecto(cee);
      setNavNonce(n => n + 1);
    } else if (op) {
      axios.get(`/api/oportunidades/${encodeURIComponent(op)}`)
        .then(r => { if (r.data && r.data.id_oportunidad) loadOpportunity(r.data); })
        .catch(e => setError(`No se ha podido abrir la oportunidad ${op}: ${e.response?.data?.error || e.message}`));
    }
  };

  if (authLoading) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center">
        <div className="animate-pulse text-primary-500 font-bold tracking-widest text-sm uppercase">Cargando...</div>
      </div>
    );
  }

  // Rutas públicas con su propio layout full-bleed → sin red decorativa y
  // sin padding del contenedor padre (el componente cubre 100% del viewport).
  const isPublicRoute = !!(landingRoute || reformaDocsData || ceeDocsData || firmaOportunidadId || ofertaCeeToken || informeToken || certAckData || enlaceCorto || cobroData || facturaAhorroData || fmInteresData || consejoFacturaData || facturaObraData || cifoUploadId || riteUploadId || instaladorId || presentarCeeData || presentarEncargoData || presentarPendientesToken || ceeUploadData || ceeDirectoUploadData || ceeAckData || firmarAnexosId || firmarRegistroCeeId || firmaMovilToken || croquisMovilToken || encargoData || firmarLoteId || soPublicoToken || portalRoute);
  const isLoggedDashboard = user && !firmaOportunidadId && !ofertaCeeToken && !informeToken && !ceeDocsData && !resetToken && !certAckData && !enlaceCorto && !cobroData && !facturaAhorroData && !fmInteresData && !consejoFacturaData && !facturaObraData && !cifoUploadId && !riteUploadId && !instaladorId && !presentarCeeData && !presentarEncargoData && !presentarPendientesToken && !ceeUploadData && !ceeDirectoUploadData && !ceeAckData && !firmarAnexosId && !firmarRegistroCeeId && !firmaMovilToken && !croquisMovilToken && !encargoData && !soPublicoToken && !reformaDocsData && !landingRoute && !portalRoute && !envolventeId;
  const wrapperPadding = (isLoggedDashboard || isPublicRoute || (user && envolventeId)) ? 'p-0' : 'px-4 py-8';
  const wrapperHeight = isLoggedDashboard ? 'h-screen overflow-hidden' : '';

  // En la ventana de la ENVOLVENTE, `overflow-x-clip` y no `-hidden`: `hidden`
  // en un eje obliga a `auto` en el otro, y esa caja con scroll (que nunca
  // scrollea: crece con la página) se convertía en la referencia de todo
  // `position: sticky` de dentro — la cabecera y el panel de la pared se iban
  // con la página. `clip` recorta lo mismo sin crearla. Solo en esa ruta: en
  // las demás no se ha medido qué cambiaría.
  const recorteX = user && envolventeId ? 'overflow-x-clip' : 'overflow-x-hidden';

  // La calculadora y sus pasos previos (SEARCH/CONFIRM/PARCELA/RESULT/CALCULATOR):
  // la pinta el DashboardLayout y, para la app del instalador, su propia cáscara.
  const vistaCalculadora = (
    <div className="animate-fade-in w-full max-w-[1600px] mx-auto px-6 sm:px-10 py-10 relative z-10">
      {/* Main Content Areas */}
      {(step === 'SEARCH' || step === 'CONFIRM') && (
        <header className="max-w-6xl mx-auto text-center mb-10 animate-slide-down">
          <div className="inline-flex items-center gap-4 mb-4">
              <h1 className="text-3xl md:text-5xl font-bold tracking-tight">
                <span className="text-white">Calculadora</span>{' '}
                <span className="text-gradient">BROKERGY</span>
              </h1>
          </div>
          <p className="text-white/60 text-lg max-w-3xl mx-auto">
            La herramienta líder en valoración de ahorros y bonos energéticos CAE.
          </p>
        </header>
      )}

      {step === 'SEARCH' && (
        <div className="animate-fade-in max-w-4xl mx-auto">
          <CatastroSearchBox
            onSearch={handleSearch}
            onAddressSelect={handleAddressSelect}
            onGeolocate={handleGeolocate}
            onManualEntry={() => handleOpenCalculator(null)}
            // Cualquiera con sesión (también el partner): la ruta es enforceAuth.
            permiteFotoRc={!!user}
          />
        </div>
      )}



      {step === 'CONFIRM' && candidates.length > 0 && (
        <div className="animate-slide-up max-w-4xl mx-auto">
          <ConfirmationCard
            candidate={selectedCandidate}
            onConfirm={handleConfirmAddress}
            onCancel={reset}
            onPickOnMap={lastGeoCoords ? () => setShowMapPicker(true) : undefined}
          />
        </div>
      )}

      {step === 'PARCELA' && propertyData?.isParcela && (
        <div className="animate-slide-up max-w-4xl mx-auto">
          <ParcelaCard
            parcela={propertyData}
            permiteBloque={isStaffUser}
            onCalcularBloque={handleCalcularBloque}
            onSelectDwelling={(d) => d?.rc && handleSearch(d.rc)}
            onCancel={reset}
          />
        </div>
      )}

      {step === 'RESULT' && propertyData && (
        <div className="animate-slide-up">
          <button
            onClick={() => { 
              if (returnToExpediente) {
                setActiveTab('expedientes');
                setStep('ADMIN');
                setReturnToExpediente(null);
                setSelectedClientId(null);
              } else {
                reset(); 
                if (user) setStep('ADMIN'); 
              }
            }}
            className="mb-8 flex items-center gap-3 text-amber-500/60 hover:text-amber-500 transition-colors group px-4 py-2 bg-amber-500/5 hover:bg-amber-500/10 border border-amber-500/10 rounded-xl"
          >
            <svg className="w-5 h-5 group-hover:-translate-x-1 transition-transform" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
            </svg>
            <span className="font-bold uppercase tracking-widest text-xs">
              {returnToExpediente ? 'Volver al Expediente' : 'Volver al panel'}
            </span>
          </button>
          <PropertySheet
            data={propertyData}
            onCalculateDemand={handleOpenCalculator}
            initialSelection={persistentCalculatorInputs?.selectedConstructions}
          />
        </div>
      )}

      {step === 'CALCULATOR' && (
        <CalculatorView
          key={calculatorData?.rc || 'manual'}
          initialData={calculatorData}
          onBack={handleBackFromCalculator}
          onNavigate={handleNavigate}
        />
      )}
    </div>
  );

  return (
    <div className={`min-h-screen bg-slate-950 ${recorteX} relative`}>
      {/* Red decorativa solo en pantallas tipo login/reset, no en flujos públicos */}
      {!isPublicRoute && <DynamicNetworkBackground />}

      <div className={`relative z-10 ${wrapperPadding} ${wrapperHeight}`}>
        {user && envolventeId ? (
          <Suspense fallback={
            <div className="min-h-screen flex items-center justify-center">
              <div className="animate-pulse text-brand font-bold tracking-widest text-sm uppercase">
                Cargando la envolvente…
              </div>
            </div>
          }>
            <EnvolventeVentana expedienteId={envolventeId} />
          </Suspense>
        ) : landingRoute ? (
          <Suspense fallback={
            <div className="min-h-screen flex items-center justify-center">
              <div className="animate-pulse text-amber-500 font-bold tracking-widest text-sm uppercase">Cargando…</div>
            </div>
          }>
            <LandingFunnelView route={landingRoute} variant={landingRoute.variant || 'default'} />
          </Suspense>
        ) : portalRoute ? (
          portalRoute.view === 'home'
            ? <MiExpedienteView uuid={portalRoute.uuid} token={portalRoute.token} />
            : <PortalLoginView />
        ) : ceeDocsData ? (
          <SubirDocsReformaView uuid={ceeDocsData.id} token={ceeDocsData.token} need={ceeDocsData.need}
            api={API_DOCS_CEE_DIRECTO} intro="Documentación para tu certificado energético" />
        ) : reformaDocsData ? (
          <SubirDocsReformaView uuid={reformaDocsData.uuid} token={reformaDocsData.token} rol={reformaDocsData.rol} need={reformaDocsData.need} />
        ) : instaladorId ? (
          <SubirInstaladorView expedienteId={instaladorId} />
        ) : enlaceCorto ? (
          <EnlaceCortoView codigo={enlaceCorto} />
        ) : fmInteresData ? (
          <InteresFmView expedienteId={fmInteresData.id} token={fmInteresData.token} />
        ) : facturaAhorroData ? (
          <FacturaAhorroView expedienteId={facturaAhorroData.id} token={facturaAhorroData.token} />
        ) : consejoFacturaData ? (
          <ConsejoFacturaView expedienteId={consejoFacturaData.id} token={consejoFacturaData.token} />
        ) : facturaObraData ? (
          <FacturaObraView expedienteId={facturaObraData.id} token={facturaObraData.token} />
        ) : cobroData ? (
          cobroData.recibido
            ? <RecibidoCobroView expedienteId={cobroData.id} token={cobroData.token} />
            : <ConfirmarCobroView expedienteId={cobroData.id} token={cobroData.token} />
        ) : cifoUploadId ? (
          <SubirCifoView expedienteId={cifoUploadId} />
        ) : riteUploadId ? (
          <SubirRiteView expedienteId={riteUploadId} />
        ) : presentarPendientesToken ? (
          <PresentarPendientesView token={presentarPendientesToken} />
        ) : presentarEncargoData ? (
          <PresentarEncargoView negocio={presentarEncargoData.negocio} id={presentarEncargoData.id}
                                token={presentarEncargoData.token} fase={presentarEncargoData.fase} />
        ) : presentarCeeData ? (
          <PresentarCeeView expedienteId={presentarCeeData.expedienteId}
                            token={presentarCeeData.token} fase={presentarCeeData.phase} />
        ) : ceeUploadData ? (
          <SubirCeeView expedienteId={ceeUploadData.expedienteId} token={ceeUploadData.token} phase={ceeUploadData.phase} />
        ) : ceeAckData ? (
          <CeeAckView id={ceeAckData.id} token={ceeAckData.token} respuestaInicial={ceeAckData.respuestaInicial} />
        ) : ceeDirectoUploadData ? (
          <SubirCeeView
            expedienteId={ceeDirectoUploadData.expedienteId}
            token={ceeDirectoUploadData.token}
            phase={ceeDirectoUploadData.phase}
            endpoint="cee-directo-upload"
          />
        ) : firmaMovilToken ? (
          <FirmaMovilView token={firmaMovilToken} />
        ) : croquisMovilToken ? (
          <CroquisMovilView token={croquisMovilToken} />
        ) : encargoData ? (
          <EncargoTecnicoView id={encargoData.id} token={encargoData.token} phase={encargoData.phase} origen={encargoData.origen} />
        ) : firmarAnexosId ? (
          <FirmarAnexosView expedienteId={firmarAnexosId} />
        ) : firmarRegistroCeeId ? (
          <FirmarRegistroCeeView expedienteId={firmarRegistroCeeId} />
        ) : firmarLoteId ? (
          <FirmarLoteView loteId={firmarLoteId} />
        ) : soPublicoToken ? (
          <SujetoObligadoPublicoView token={soPublicoToken} />
        ) : certAckData ? (
          <CertAckView expedienteId={certAckData.id} token={certAckData.token} phase={certAckData.phase} />
        ) : ofertaCeeToken ? (
          <AceptarOfertaCeeView token={ofertaCeeToken} />
        ) : informeToken ? (
          <InformeClienteView token={informeToken} />
        ) : firmaOportunidadId ? (
          <AceptarPropuestaView idOportunidad={firmaOportunidadId} />
        ) : resetToken ? (
          <div className="flex items-center justify-center min-h-[70vh]">
            <ResetPasswordView
              token={resetToken}
              onBackToLogin={() => {
                setResetToken(null);
                window.history.replaceState({}, '', '/');
              }}
            />
          </div>
        ) : !user ? (
          <div className="flex items-center justify-center min-h-[70vh]">
            <LoginView onSuccess={() => setStep('ADMIN')} />
          </div>
        ) : (profileError && !user?.rol) ? (
          // Sesión válida pero sin saber quién eres. No se monta el dashboard: sin
          // rol, el menú se recorta y las listas salen vacías, y eso se lee como
          // datos perdidos en vez de como una incidencia pasajera.
          <ProfileUnavailable mensaje={profileError} />
        ) : user?.app_instalador ? (
          // App nueva del INSTALADOR (beta). Lo de siempre —la calculadora de una
          // oportunidad, la Nueva simulación— se pinta DENTRO de su cáscara.
          <Suspense fallback={<div className="min-h-screen flex items-center justify-center text-white/50 text-sm">Cargando…</div>}>
            <HostInstalador
              user={user}
              signOut={signOut}
              direccion={direccionDeCarga.search}
              fichaEnHistorial={direccionDeCarga.iaFicha}
              onNueva={openNewSimulation}
              onAbrirOportunidad={(id) => {
                setError(null);
                axios.get(`/api/oportunidades/${encodeURIComponent(id)}`)
                  .then(r => { if (r.data && r.data.id_oportunidad) loadOpportunity(r.data); })
                  .catch(e => setError(`No se ha podido abrir la obra ${id}: ${e.response?.data?.error || e.message}`));
              }}
              externo={step !== 'ADMIN' || error ? (
                <>
                  {error && (
                    <div className="max-w-md mx-auto p-4">
                      <div className="bg-red-500/10 border border-red-500/20 p-4 rounded-2xl text-sm">
                        <p className="text-white/80">{error}</p>
                        <button onClick={() => setError(null)} className="mt-2 text-[10px] font-black uppercase tracking-widest text-red-300">Cerrar aviso</button>
                      </div>
                    </div>
                  )}
                  {loading && step === 'RESULT' && (
                    <p className="text-center py-10 text-white/60 text-sm">Cargando la obra…</p>
                  )}
                  {step !== 'ADMIN' && vistaCalculadora}
                </>
              ) : null}
              onCerrarExterno={() => { setError(null); setStep('ADMIN'); }}
            />
          </Suspense>
        ) : (
          <DashboardLayout
            activeTab={activeTab}
            onNueva={openNewSimulation}
            // La calculadora (step ≠ ADMIN) lleva su propia barra fija abajo en el móvil.
            barraMovil={step === 'ADMIN'}
            onTabChange={(tab) => {
              const { isAdmin, isStaff, isCertificador } = getRoleFlags(user);
              const uRole = (user?.rol || '').toUpperCase();

              // Bloqueos de seguridad por pestaña
              if (tab === 'dashboard' && !isAdmin) return;      // cuadro de mando: SOLO ADMIN
              if (tab === 'aerotermia' && !isAdmin) return;   // ajustes globales: solo ADMIN
              // El catálogo de ventanas lo trabaja quien rellena el expediente, que
              // a menudo es un TRABAJADOR: son datos técnicos, no ajustes con dinero.
              if (tab === 'ventanas' && !isStaff) return;
              if (tab === 'whatsapp' && !isAdmin) return;      // ajustes globales: solo ADMIN
              if (tab === 'usuarios' && !isAdmin) return;      // gestión de usuarios: solo ADMIN
              if (tab === 'lotes' && !isStaff) return;         // operativa interna: ADMIN + TRABAJADOR
              if (tab === 'facturacion' && !isStaff) return;   // presupuestos y artículos: ADMIN + TRABAJADOR
              if (tab === 'prescriptores' && !isStaff && uRole !== 'DISTRIBUIDOR') return;
              // El certificador tiene DOS carteras: los expedientes CAE y los CEE
              // contratados sueltos. Antes esta guarda le ignoraba el clic en
              // cualquier otra pestaña, así que el enlace del encargo le llevaba al
              // CEE una vez y después no tenía manera de volver a entrar.
              if (isCertificador && tab !== 'expedientes' && tab !== 'cee-directos') return;
              
              setActiveTab(tab);
              setStep('ADMIN'); // Volver a la lista al cambiar de pestaña
              setSelectedClientId(null); // Limpiar seleccion previa
              setPendingRestoreExp(null); // Cancelar restauración pendiente
              setOpenExpedienteId(null); // Al cambiar de pestaña ya no hay expediente abierto
              setOpenCeeDirecto(null);   // ídem para los CEE directos
              setReturnToExpediente(null); // Limpiar retorno si cambia manualmente
              setNavNonce(prev => prev + 1); // Incrementar nonce para forzar reset de vista si se pulsa de nuevo
            }}
          >
            {/* Global Loading Overlay */}
            {loading && step === 'RESULT' && (
              <div className="fixed inset-0 z-[500] bg-black/60 backdrop-blur-sm flex items-center justify-center p-6">
                <div className="bg-bkg-surface border border-white/10 p-8 rounded-3xl shadow-2xl flex flex-col items-center gap-4 animate-in fade-in zoom-in duration-300">
                  <svg className="w-10 h-10 animate-spin text-brand" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                  </svg>
                  <div className="text-center">
                    <h3 className="text-white font-bold text-lg">Cargando Oportunidad</h3>
                    <p className="text-white/40 text-sm">Consultando datos catastrales...</p>
                  </div>
                </div>
              </div>
            )}

            {/* Global Error Message */}
            {error && (
              <div className="fixed top-8 left-1/2 -translate-x-1/2 z-[600] w-full max-w-md animate-in slide-in-from-top-4 duration-500 px-4">
                <div className="bg-red-500/10 border border-red-500/20 backdrop-blur-md p-4 rounded-2xl flex items-start gap-4 shadow-2xl">
                  <div className="w-10 h-10 rounded-full bg-red-500/20 flex items-center justify-center flex-shrink-0 text-red-400">
                    <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                  </div>
                  <div className="flex-1">
                    <h3 className="text-red-400 font-bold text-sm mb-1 uppercase tracking-tight">Error detectado</h3>
                    <p className="text-white/70 text-xs leading-relaxed">{error}</p>
                    <button onClick={() => setError(null)} className="mt-3 text-[9px] font-black uppercase tracking-widest text-red-400/60 hover:text-red-400 transition-colors">Cerrar aviso</button>
                  </div>
                </div>
              </div>
            )}
            {/* Asistente (botón flotante): solo ADMIN, como su ruta del backend. */}
            {/* `pantalla`: lo que está abierto AHORA, para que «genera el CIFO» sepa de cuál. */}
            {isAdminUser && <AsistenteFlotante onAbrir={abrirDesdeAsistente} pantalla={{
              tab: activeTab,
              exp: activeTab === 'expedientes' ? openExpedienteId : null,
              cee: activeTab === 'cee-directos' ? openCeeDirecto : null,
              op: openOportunidadId,
            }} />}
            {step === 'ADMIN' && activeTab === 'dashboard' && isAdminUser ? (
              <DashboardView key={`dash-${navNonce}`} />
            ) : step === 'ADMIN' && activeTab === 'seguimiento' && isStaffUser ? (
              <SeguimientoView key={`seg-${navNonce}`} />
            ) : step === 'ADMIN' && activeTab === 'whatsapp' && isAdminUser ? (
              <WhatsappSettingsView key={`wwa-${navNonce}`} />
            ) : step === 'ADMIN' && activeTab === 'usuarios' && isAdminUser ? (
              <UsuariosView key={`usuarios-${navNonce}`} />
            ) : step === 'ADMIN' && activeTab === 'expedientes' ? (
              <ExpedientesView
                key={`exp-${navNonce}`}
                onNavigate={handleNavigate}
                initialSelectedId={pendingRestoreExp}
                onClearInitialSelection={() => setPendingRestoreExp(null)}
                initialFirmarDoc={pendingFirmarDoc}
                onClearInitialFirmarDoc={() => setPendingFirmarDoc(null)}
                onOpenExpedienteChange={setOpenExpedienteId}
                initialEstados={pendingExpEstados}
                onClearInitialEstados={() => setPendingExpEstados(null)}
                initialPrioridad={initialExpPrioridad}
              />
            ) : step === 'ADMIN' && activeTab === 'cee-directos' ? (
              <CeeDirectosView
                key={`ceedir-${navNonce}`}
                initialSelectedId={pendingCeeDirecto}
                onClearInitialSelection={() => setPendingCeeDirecto(null)}
                onOpenChange={setOpenCeeDirecto}
              />
            ) : step === 'ADMIN' && activeTab === 'facturacion' && isStaffUser ? (
              <FacturacionView key={`fact-${navNonce}`} onNavigate={handleNavigate} />
            ) : step === 'ADMIN' && activeTab === 'venta-cruzada' && isStaffUser ? (
              <RespuestasCobroView key={`vc-${navNonce}`} onNavigate={handleNavigate} />
            ) : step === 'ADMIN' && activeTab === 'lotes' && isStaffUser ? (
              <LotesView key={`lotes-${navNonce}`} onNavigate={handleNavigate} />
            ) : step === 'ADMIN' && activeTab === 'aerotermia' && isAdminUser ? (
              <AerotermiaView key={`aero-${navNonce}`} />
            ) : step === 'ADMIN' && activeTab === 'ventanas' && isStaffUser ? (
              <VentanasView key={`vent-${navNonce}`} />
            ) : step === 'ADMIN' && activeTab === 'clientes' ? (
              <ClientesView 
                key={`cli-${navNonce}`}
                onNavigate={handleNavigate}
                onLoadOpportunity={loadOpportunity} 
                initialSelectedId={selectedClientId}
                onClearInitialSelection={() => setSelectedClientId(null)}
                returnToExpediente={returnToExpediente}
                onReturnToExpediente={() => {
                    setActiveTab('expedientes');
                    setStep('ADMIN');
                    setReturnToExpediente(null);
                    setSelectedClientId(null);
                }}
              />
            ) : step === 'ADMIN' ? (
              <AdminPanelView
                key={`admin-${navNonce}`}
                activeTab={activeTab}
                onNavigate={handleNavigate}
                initialEstado={pendingOpEstado}
                onClearInitialEstado={() => setPendingOpEstado(null)}
                onBackToCalculator={openNewSimulation}
                onLoadOpportunity={loadOpportunity}
                returnToExpediente={returnToExpediente}
                onReturnToExpediente={() => {
                    setActiveTab('expedientes');
                    setStep('ADMIN');
                    setReturnToExpediente(null);
                }}
              />
            ) : (
              vistaCalculadora
            )}
            
            {/* Footer */}
            <footer className="max-w-6xl mx-auto mt-auto py-8 text-center border-t border-white/5">
              {(user?.rol || '').toUpperCase() === 'ADMIN' ? (
                <p className="text-white/20 text-[10px] uppercase tracking-[0.2em] font-bold opacity-50">
                  Brokergy Analytics · © 2026
                </p>
              ) : (
                // Portal de partner (white-label): crédito "powered by BROKERGY" con el
                // ámbar de marca inline (para que .partner-accent NO lo repinte).
                <a href="https://www.brokergy.es" target="_blank" rel="noopener noreferrer"
                  className="group inline-flex items-center gap-2 py-1 opacity-70 hover:opacity-100 transition-opacity">
                  <span className="text-[9px] uppercase tracking-[0.3em] font-bold text-white/40">powered by</span>
                  <span className="text-sm font-black tracking-tight leading-none">
                    <span className="text-white">BROKER</span><span style={{ color: '#FFA000' }}>GY</span>
                  </span>
                  <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: '#FFA000', boxShadow: '0 0 8px 1px rgba(255,160,0,0.7)' }}></span>
                </a>
              )}
            </footer>
          </DashboardLayout>
        )}
      </div>

       {/* Nueva Simulación (admin/partner): abre el funnel friendly en modo internal.
           Tras "CALCULAR", la oportunidad creada se carga directamente en
           CalculatorView con loadOpportunity(). */}
       {showSearchModal && (
        <div className="fixed inset-0 z-[100] bg-bkg-deep overflow-y-auto animate-fade-in">
          <Suspense fallback={
            <div className="min-h-screen flex items-center justify-center">
              <div className="animate-pulse text-amber-500 font-bold tracking-widest text-sm uppercase">Cargando…</div>
            </div>
          }>
            {isAdminUser && !ceeResolved ? (
              <CeePrevioGate
                onCancel={closeNewSimulation}
                onSkip={() => { setCeePrevioData(null); setCeeResolved(true); }}
                onDone={({ inicial, final }) => {
                  setCeePrevioData(inicial || final ? { inicial: inicial || null, final: final || null } : null);
                  setCeeResolved(true);
                }}
              />
            ) : (
            <LandingFunnelView
              mode="internal"
              variant="reforma"
              initialCeeData={ceePrevioData}
              equipoInicial={equipoInicial}
              presupuestoInicial={presupuestoInicial}
              onCancel={closeNewSimulation}
              // La referencia buscada era la de un EDIFICIO y se ha elegido simularlo
              // entero: el funnel de preguntas (caldera, emisores, habitaciones) es de
              // una vivienda y aquí no aplica, así que se sale directo a la calculadora
              // en modo bloque. La oportunidad se guarda desde ella, como siempre.
              onBloque={(parcela) => { closeNewSimulation(); handleCalcularBloque(parcela, ceePrevioData); }}
              onCreated={async (opResult) => {
                newSimulationOpen = false;
                setShowSearchModal(false);
                setEquipoInicial(null);
                const presu = presupuestoInicial;
                setPresupuestoInicial(null);
                // Desde un presupuesto: se liga a la oportunidad y se vuelve a su ficha.
                if (presu?.alCrear) { try { await presu.alCrear(opResult); } catch (err) { console.error('[App] Ligando el presupuesto:', err); } return; }
                if (!opResult?.id_oportunidad) return;
                // Obtener el objeto completo de la oportunidad recién creada
                // (con ref_catastral y datos_calculo) y delegar en
                // loadOpportunity, que hará todo el flujo de abrir CalculatorView.
                try {
                  const { data: opFull } = await axios.get(`/api/oportunidades/${opResult.id_oportunidad}`);
                  loadOpportunity(opFull);
                } catch (err) {
                  console.error('[App] Error cargando oportunidad recién creada:', err);
                }
              }}
            />
            )}
          </Suspense>
        </div>
      )}

      {/* GPS / Catastro loading overlay (sobre cualquier vista) */}
      <GeoLocatingOverlay stage={geoStage} />

      {/* Map picker (ajuste manual de ubicación) */}
      {showMapPicker && lastGeoCoords && (
        <MapPickerModal
          initialLat={lastGeoCoords.lat}
          initialLng={lastGeoCoords.lng}
          onConfirm={handleMapPickConfirm}
          onCancel={() => setShowMapPicker(false)}
        />
      )}

      {showExistingModal && existingOpportunityData && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fade-in">
          <div className="bg-slate-900 rounded-2xl max-w-md w-full p-8 border border-amber-500/30 shadow-2xl relative">
            <div className="absolute top-0 left-0 w-full h-2 bg-gradient-to-r from-amber-500 to-orange-500"></div>

            {!showOverwriteConfirm ? (
              <>
                <h3 className="text-2xl font-bold text-white text-center mb-2 flex flex-col items-center">
                  <span className="text-4xl mb-3">📂</span>
                  Oportunidad Existente
                </h3>
                <p className="text-slate-400 text-center mb-6 text-sm">
                  La ref. catastral <span className="text-white font-mono">{existingOpportunityData.ref_catastral}</span> ya se calculó anteriormente por <strong className="text-amber-400">{existingOpportunityData.prescriptor || 'BROKERGY'}</strong> con la referencia del cliente: <br /><strong className="text-amber-400 block mt-2 text-lg uppercase">{existingOpportunityData.referencia_cliente || 'SIN NOMBRE'}</strong>.
                </p>
                <div className="flex flex-col gap-3">
                  <button
                    className="w-full py-3 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-900 font-black rounded-xl transition-all shadow-lg shadow-amber-500/20"
                    onClick={() => {
                      setShowExistingModal(false);
                      const inputs = existingOpportunityData.datos_calculo?.inputs || {};
                      setPersistentCalculatorInputs(inputs);
                      mostrarFicha(pendingPropertyData);
                    }}
                  >
                    Cargar datos existentes
                  </button>
                  <button
                    className="w-full py-3 bg-white/5 hover:bg-white/10 border border-white/10 text-white font-bold rounded-xl transition-all"
                    onClick={() => setShowOverwriteConfirm(true)}
                  >
                    Sobrescribir (Cargar nueva)
                  </button>
                </div>
              </>
            ) : (
              <div className="animate-fade-in text-center">
                <div className="w-16 h-16 bg-red-500/20 rounded-full flex items-center justify-center mx-auto mb-4 border border-red-500/30">
                  <span className="text-3xl">⚠️</span>
                </div>
                <h3 className="text-2xl font-bold text-white mb-2">¿Estás seguro?</h3>
                <p className="text-slate-400 mb-6 text-sm">
                  Si seleccionas sobrescribir, todos los datos guardados anteriormente por <strong className="text-white">{existingOpportunityData.prescriptor}</strong> para este cliente se perderán permanentemente.
                </p>
                <div className="flex flex-col gap-3">
                  <button
                    className="w-full py-3 bg-red-600 hover:bg-red-500 text-white font-bold rounded-xl transition-all shadow-lg shadow-red-500/20"
                    onClick={() => {
                      setShowExistingModal(false);
                      setShowOverwriteConfirm(false);
                      setPersistentCalculatorInputs(null);
                      mostrarFicha(pendingPropertyData);
                    }}
                  >
                    Sí, sobrescribir datos
                  </button>
                  <button
                    className="w-full py-3 bg-white/5 hover:bg-white/10 border border-white/10 text-white font-bold rounded-xl transition-all"
                    onClick={() => setShowOverwriteConfirm(false)}
                  >
                    Cancelar y volver
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
