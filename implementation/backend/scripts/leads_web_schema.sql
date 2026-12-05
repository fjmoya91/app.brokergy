-- ============================================================================
-- leads_web_contactos — el AGENTE de los leads de la web (2026-12-05)
-- ----------------------------------------------------------------------------
-- Los que piden «Calcula tu ayuda» en la web (`datos_calculo.origen = 'landing_publica'`)
-- se quedaban en LEAD sin que nadie les escribiera. El agente les escribe UNA vez con lo
-- que falta, les recuerda dos veces y, si dan señales, se lo pasa a Fran.
-- Cada fila es UN lead que el agente ha tocado: el claim atómico (una por oportunidad,
-- índice único) se crea ANTES de enviar, así que dos vueltas no le escriben dos veces.
-- Servicio: services/leadsWeb.js · Por qué: docs/conocimiento/claude-automatizacion/el-agente-de-leads-web.md
--
-- Sin el email del lead (está en `clientes`); el teléfono, en 9 dígitos, para casar sus
-- respuestas por WhatsApp (como `wa_bienvenidas`).
-- Regla 150: RLS sin policies y GRANT a service_role en el mismo script.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.leads_web_contactos (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    oportunidad_id  UUID NOT NULL,
    numero          TEXT NOT NULL,          -- id_oportunidad, para leerlo
    nombre          TEXT,                   -- solo el nombre de pila, para el saludo
    canal           VARCHAR(10),            -- 'email' · 'whatsapp'
    tel9            VARCHAR(9),

    -- El caso al escribirle (A–F, R; K, M y G no se escriben: se avisa a Fran)
    caso            VARCHAR(2),
    -- 'ENVIANDO' → tomada por una vuelta · 'PENDIENTE_ACK' → WhatsApp en la cola sin ACK
    -- · 'ESCRITO' → esperando respuesta · 'INTERES' → ha dado señales, aviso a Fran
    -- · 'RELEVO' → material completo, al comercial · 'PARA_FRAN' → lo decide Fran (M, duplicado)
    -- · 'EN_OTRO' → mismo contacto que otra fila · 'SIN_RESPUESTA' → dos recordatorios sin nada
    -- · 'CERRADO' → la oportunidad dejó de ser LEAD · 'EXCLUIDO' → quitado a mano · 'ERROR'
    estado          VARCHAR(14) NOT NULL DEFAULT 'ENVIANDO'
                    CHECK (estado IN ('ENVIANDO', 'PENDIENTE_ACK', 'ESCRITO', 'INTERES', 'RELEVO', 'PARA_FRAN',
                                      'EN_OTRO', 'SIN_RESPUESTA', 'CERRADO', 'EXCLUIDO', 'ERROR')),
    paso            VARCHAR(2),             -- 'P1' primer mensaje · 'R1' · 'R2' recordatorios
    modo            VARCHAR(6) NOT NULL DEFAULT 'copia' CHECK (modo IN ('copia', 'real')),

    enviado_at      TIMESTAMPTZ,            -- el primer mensaje
    ultimo_envio_at TIMESTAMPTZ,            -- el último (para los topes)
    proximo_at      TIMESTAMPTZ,            -- el siguiente recordatorio (solo en modo real)
    intentos        INT NOT NULL DEFAULT 0,
    wa_cola_id      TEXT,                   -- id en whatsapp_queue, para esperar el ACK
    message_id      TEXT,                   -- el Message-ID del email
    n_subidas_al_enviar INT NOT NULL DEFAULT 0,  -- ficheros subidos al escribirle: si crece, ha dado señales

    asunto          TEXT,
    texto           TEXT,                   -- el último mensaje que se le mandó
    respuesta       TEXT,                   -- lo que hizo (subió, contestó: «una foto», el texto…)
    motivo          TEXT,
    acciones        JSONB NOT NULL DEFAULT '[]',   -- rastro corto (≤ 12): [{ accion, paso, canal, destino, at }]

    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS leads_web_contactos_op_uq ON public.leads_web_contactos (oportunidad_id);
-- Los recordatorios que tocan.
CREATE INDEX IF NOT EXISTS leads_web_contactos_prox_idx ON public.leads_web_contactos (proximo_at) WHERE estado = 'ESCRITO';
-- Los topes del día y de la hora.
CREATE INDEX IF NOT EXISTS leads_web_contactos_env_idx ON public.leads_web_contactos (ultimo_envio_at);
-- Las respuestas por WhatsApp de quien espera.
CREATE INDEX IF NOT EXISTS leads_web_contactos_tel_idx ON public.leads_web_contactos (tel9) WHERE estado IN ('ESCRITO', 'PENDIENTE_ACK');

-- La lista de leads de la web, cada 15 min: filtrar por `datos_calculo->>'origen'` sin índice
-- descomprime el datos_calculo de TODAS las oportunidades (regla 22). En la vuelta en seco del
-- 05/12/2026 una de tres acabó en «statement timeout». Con el índice solo se leen las suyas.
-- CONCURRENTLY: no bloquea el autoguardado mientras se construye (198 MB el 05/12/2026); va fuera
-- de una transacción, así que se ejecuta suelto. Ejecutado en producción el 05/12/2026.
CREATE INDEX CONCURRENTLY IF NOT EXISTS oportunidades_origen_idx ON public.oportunidades ((datos_calculo->>'origen'));

ALTER TABLE public.leads_web_contactos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.leads_web_contactos FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.leads_web_contactos TO service_role;

-- ----------------------------------------------------------------------------
-- oportunidad_historial_append — UNA línea más en datos_calculo.historial, atómica.
-- Solo toca la clave `historial` (jsonb_set), así que no pisa el autoguardado ni
-- reforma_uploads (regla de oro: nada de leer y reescribir datos_calculo entero).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.oportunidad_historial_append(p_id uuid, p_entrada jsonb)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  IF p_entrada IS NULL OR jsonb_typeof(p_entrada) <> 'object' THEN
    RETURN;
  END IF;

  UPDATE public.oportunidades
  SET datos_calculo = jsonb_set(
        COALESCE(datos_calculo, '{}'::jsonb),
        '{historial}',
        CASE WHEN jsonb_typeof(datos_calculo->'historial') = 'array'
             THEN datos_calculo->'historial' ELSE '[]'::jsonb END || jsonb_build_array(p_entrada),
        true)
  WHERE id = p_id;
END;
$$;

-- FROM PUBLIC no basta: Supabase da EXECUTE a anon y authenticated por privilegios por defecto.
REVOKE EXECUTE ON FUNCTION public.oportunidad_historial_append(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.oportunidad_historial_append(uuid, jsonb) TO service_role;
