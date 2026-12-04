// Cómo se pinta el SEGUIMIENTO del formulario «¿te interesa el factor multiplicador?»
// (regla 267). Las etapas y qué toca en cada una las calcula el SERVIDOR
// (backend utils/viaFm.js · estadoFormularioFm / ETAPAS_FORMULARIO_FM); aquí solo el color.
// Lo usan el panel «Vía FM» y la lista «Formularios FM» de Expedientes.

export const ETAPA_CHIP = {
    sin_enlace: 'bg-white/5 text-white/40 border-white/10',
    preparado: 'bg-amber-500/10 text-amber-300/80 border-amber-500/20',
    enviado: 'bg-sky-500/10 text-sky-300 border-sky-500/30',
    visto: 'bg-sky-500/15 text-sky-200 border-sky-400/40',
    no_interesa: 'bg-white/5 text-white/50 border-white/15',
    interesa: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    en_fm: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
};

// El orden en que se agrupan en la lista: primero lo que nos toca a nosotros.
export const ORDEN_ETAPAS = ['interesa', 'preparado', 'visto', 'enviado', 'en_fm', 'no_interesa', 'sin_enlace'];

export const CANAL_TXT = { whatsapp: 'WhatsApp', email: 'email', otro: 'otro medio' };

export const fechaCorta = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—');
