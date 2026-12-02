# Consumo de tokens: dónde se va y qué se recortó (2026-12-01)

Fran (01/12/2026): «creo que estamos haciendo demasiado uso de tokens, no sé si a través del VPS…
sin perjudicar tal y como funciona el sistema». Plan Ultra: el lunes y el martes se comieron el
**44 % del límite semanal**. A ese ritmo, el tope llegaba el viernes.

## Lo medido

Se midió leyendo el `usage` de cada respuesta en los historiales de Claude Code del proyecto
(`~/.claude/projects/C--Proyectos-app-brokergy/**.jsonl`) y los registros del asistente del VPS
(`scratch/asistente/consumo.jsonl` y `contestador.jsonl`).

**El PC (lunes y martes):**

- 9.716 llamadas al modelo.
- **Contexto por llamada:** mediana de 234.000 tokens; el 10 % más pesado, por encima de 342.000.
- **Lectura de caché:** 2.290 millones de tokens, el 68 % del gasto ponderado.
- **Por modelo:** Opus, el 84 %; Sonnet, el 13 %.
- **Subagentes:** el 27 %.
- **Concentración:** 8 sesiones hacen la mitad del gasto.
- **Lo fijo:** cada sesión o subagente arranca ya con unos **114.000 tokens**. De ellos, unos 23.000
  son herramientas de conectores, 10.000 la lista de skills y 14.000 la memoria y el CLAUDE.md.

**Las sesiones que más gastaron:**

| Sesión | Parte | Por qué |
|---|---|---|
| Una de desarrollo | 15 % | 12 subagentes con Opus, cada uno hasta unos 370.000 tokens |
| DIRECCIÓN y sus subagentes | 14 % | Su contexto llegó a **964.000 tokens**: Sonnet tiene una ventana de 1 M y no compactaba hasta el 97 % |
| Sesiones de obra | casi todo el resto | Con Opus haciendo trabajo de comercial o de técnico |

**El VPS (14 días)** gasta del orden de una vigésima parte que el PC.

- **Contestador:** 1.036 llamadas con Sonnet, unos 87 $ a precio de API. Tamaño del prompt:
  - mediana, 17.000 tokens;
  - el 10 % más pesado, 78.000;
  - el máximo, 240.000.
- **Encargos del asistente:** 164 trabajos, unos 220 $. Los 90 de la última semana fueron todos con
  Opus. No es por `ES_CEE`: en el `.env` del VPS está `ASISTENTE_MODELO=opus`, por decisión de Fran
  del 25/11/2026 («que el VPS sea lo mismo que esto»).
- **De dónde salen las cifras del contestador:** el 78.000 y el 240.000 salen de
  `contestador.jsonl`, que cuenta todo lo que manda Claude Code, sus propias instrucciones
  incluidas. Lo que guarda `wa_contestador` es solo el prompt: mediana de 16.000 tokens y máximo
  de 34.000.

## Qué se cambió

**REGLA — las sesiones compactan a 250.000 tokens, no al llenarse la ventana.**

- Dónde: `modelSettings.<modelo>.autoCompactWindow` = 250000 en `~/.claude/settings.json`, para Opus,
  Sonnet y Fable.
- Antes: Opus estaba en 400.000 y Sonnet sin tope, con ventana de 1 M.
- Por qué: el gasto va con el tamaño del contexto que se relee en cada llamada. La alternativa es la
  variable `CLAUDE_CODE_AUTO_COMPACT_WINDOW`, que la misma función lee antes que los ajustes.

**REGLA — comercial y técnico con Sonnet también en la sesión que ya existe.**

- La ficha de DIRECCIÓN cambia el modelo de la sesión de obra antes de encargarle
  (`set_session_model`).
- Opus solo para el responsable técnico y para generar un CEE.

**Las tareas programadas que solo despiertan a DIRECCIÓN van con Haiku.** Son la mini-ronda de cada
hora y la ronda diaria: `model:` en su `SKILL.md`.

## Lo que queda

- **Conectores y plugins sin uso** (Vercel, Shopify, Canva, los de ventas, marketing, RR. HH.,
  legal o finanzas): ocupan la lista de herramientas y de skills de cada sesión. Se quitan en los
  ajustes de claude.ai o en los plugins, con la confirmación de Fran.
- **VPS** (sesión CHATBOT WHATSAPP):
  - El contestador ya no llama al modelo para un «ok» o un «gracias» (`esCortesia`). Desplegado el
    02/12 (commit 89781158). Un «ya me dices algo» o un «me avisas cuando lo tengas» sí se
    contesta: el cliente está esperando algo.
  - El asistente con Sonnet salvo para los CEE (`ASISTENTE_MODELO=sonnet`; los CEE siguen en
    `MODELO_CEE=opus`) revierte la decisión del 25/11: lo decide Fran.
