-- ============================================================================
-- INERCIA HIDRÁULICA DEL FABRICANTE, POR MODELO DEL CATÁLOGO (vía FM, doc. 3.c)
-- ----------------------------------------------------------------------------
-- La RES060_FM pide certificar la inercia «de acuerdo con las especificaciones
-- del fabricante». El CIFO FM imprime el mínimo del fabricante CON SU FUENTE, y
-- sin ese dato acreditado no se genera (Fran, 30/11/2026). El dato es del MODELO,
-- no de la obra: va en `aerotermia`, una vez, y vale para todos los expedientes.
--
-- Columnas de texto/número, no un JSONB: el listado del catálogo hace select('*').
-- Tabla existente: no hace falta RLS ni GRANT nuevos (regla 150 es para tablas nuevas).
-- Idempotente. Se aplica a mano, con el «sí» de Fran, en el SQL editor de Supabase.
-- ============================================================================
ALTER TABLE public.aerotermia
    ADD COLUMN IF NOT EXISTS inercia_min_litros          numeric,      -- mínimo de agua de la instalación para UNA unidad, sin el agua interna de la unidad
    ADD COLUMN IF NOT EXISTS inercia_min_cascada_litros  numeric,      -- mínimo POR UNIDAD cuando van en cascada (null = el mismo)
    ADD COLUMN IF NOT EXISTS inercia_exige_deposito      boolean NOT NULL DEFAULT false, -- el fabricante EXIGE depósito de inercia (no basta el agua de la instalación)
    ADD COLUMN IF NOT EXISTS inercia_fuente_documento    text,         -- p. ej. «Manual de instalación SHP M PRO, cód. 6332386, rev. R3»
    ADD COLUMN IF NOT EXISTS inercia_fuente_pagina       text,         -- p. ej. «§9.3.2, pág. 166»
    ADD COLUMN IF NOT EXISTS inercia_fuente_cita         text,         -- la frase LITERAL del fabricante
    ADD COLUMN IF NOT EXISTS inercia_fuente_url          text,
    ADD COLUMN IF NOT EXISTS inercia_comprobado_por      text,
    ADD COLUMN IF NOT EXISTS inercia_comprobado_at       timestamptz;

COMMENT ON COLUMN public.aerotermia.inercia_min_litros IS
    'Volumen mínimo de agua de la instalación que exige el fabricante para una unidad (L), sin el agua interna. Lo imprime el CIFO FM (doc. 3.c) con su fuente.';
COMMENT ON COLUMN public.aerotermia.inercia_min_cascada_litros IS
    'Mínimo POR UNIDAD en cascada (L). Null = el mismo que inercia_min_litros.';
COMMENT ON COLUMN public.aerotermia.inercia_exige_deposito IS
    'true si el fabricante exige depósito de inercia: el CIFO no admite el caso «sin depósito».';

-- 01/12/2026 (Fran): la CARTA del fabricante que acompaña a sus expedientes cuando la
-- instalación va SIN depósito de inercia (Panasonic, nota informativa de las Aquarea
-- K, L, M y N). Enlace de Drive a la carpeta del catálogo «01. FICHAS TECNICAS
-- AEROTERMIA»: el CIFO FM la copia a la carpeta del expediente y la anexa. Con ella,
-- inercia_min_litros = 0 quiere decir «el fabricante no fija un mínimo».
ALTER TABLE public.aerotermia
    ADD COLUMN IF NOT EXISTS inercia_carta               text;
COMMENT ON COLUMN public.aerotermia.inercia_carta IS
    'Enlace de Drive (carpeta del catálogo) a la carta del fabricante que se anexa SIEMPRE al CIFO FM de ese modelo, con o sin depósito de inercia.';
