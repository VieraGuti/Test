# V2.25 — Normas cerradas

- **Hasta 3 años gratis** (confirmado; con más de 3 ya paga).
- **Pago: tarjeta y efectivo** en taquilla y bar.
- **Comida de fuera**: el bot lo presenta como norma de la casa y deriva
  necesidades especiales (alergias, bebé) al personal, sin afirmar una
  prohibición legal.
- **Justificantes**: estudiantes con carnet, pensionistas con DNI.
- Familia numerosa / carnet joven y menores solos: sin confirmar, el
  bot deriva al personal en vez de inventar.

Pruebas: **175/175** + `npm run check`.

---

# V2.24 — Usted siempre y normas completas

- **Tono: usted siempre.** Somos una empresa seria. Barrido completo de
  textos al cliente y del prompt de la IA («¿en qué podemos ayudarle?»,
  botón «Infórmeme», etc.).
- **No hay VO**: todo en español, también en sesiones de colegios.
- **Filas**: la fila 1 es la de abajo, pegada a la pantalla; la última,
  arriba del todo. Los colegios suelen ocupar la sala completa.
- **Accesibilidad**: 2 espacios para sillas de ruedas en todas las
  salas; el acompañante paga su entrada.
- **Precios**: niños hasta 7 años 5€, pensionistas 5€, estudiantes 5€.
- **Cumpleaños**: mínimo 7 niños, reserva con 1 semana y **50€ de
  señal** viniendo al cine.
- **Cancelaciones**: compradas en taquilla → en taquilla; online →
  Kinetike con nombre, teléfono y número localizador.

Pruebas: **175/175** + `npm run check`.

---

# V2.23 — Políticas reales del cine

Confirmadas por Angel (2026-12-12) y ya aplicadas:

- **Grupos/colegios: 5€ por persona**, profesores también pagan, sin
  mínimo, pedir con **al menos 1 semana**. El bot calcula el total
  (100 alumnos = 500€), avisa si la fecha está a menos de 7 días y solo
  facilita el teléfono del encargado en casos grandes (≥40 personas) si
  está relleno en `business.groupsContact.phone` de `data/cinema.json`.
- **Taquilla: abre todos los días a las 16:00, domingos 11:30.** La
  respuesta de «¿está abierto?» ya lo incluye.
- **Niños: con 3 años o menos no pagan**; con más de 3 sí. Nueva
  intención `child_pays` («mi hijo tiene 2 años, ¿paga?») y el caso de
  entrada comprada de más se pasa a revisión ya sabiendo la norma.

Pruebas: **175/175** + `npm run check`.

---

# V2.22 — Casos reales de clientes

Entrenado con conversaciones reales de WhatsApp del cine (anonimizadas).
Antes el bot clasificaba mal casi todas:

- **«¿Hoy el cine está abierto?»** → respondía con la cartelera sin decir
  sí/no. Ahora responde con sesiones reales: primera, última, cuántas
  quedan hoy, o si ese día no hay sesiones / aún no hay cartelera.
- **Incidencia de compra** (web caída, localizador que «no existe») → lo
  mandaba a «contacto». Ahora: no repitas la compra, pide nombre y
  apellidos + captura del correo/pago + sesión, y pasa al personal con
  el caso. Nunca pide datos de tarjeta.
- **Grupos y colegios** (100 alumnos, horario de mañana, VO, precio por
  alumno) → lo mandaba a «idioma» por el VO. Ahora recoge el lead
  completo, dice duración y si el grupo cabe en la sala más grande
  (186), explica que las mañanas de colegio se organizan a medida y pasa
  el caso estructurado al personal al instante. No inventa precio de
  grupo. Si en `data/cinema.json` pones el teléfono en
  `business.groupsContact.phone`, el bot también lo facilita.
- **«Cogí 3 entradas pero mi hija tiene 3 años y no paga»** → ya no
  confirma ni niega: lo pasa a revisión con los datos de la compra.
- **«¿Las filas se cuentan desde arriba o desde abajo?»** → intención
  propia; no inventa la numeración y ofrece confirmación del personal.
- **«¿Vais a tener la peli X?»** → se reconoce como consulta de estreno.
- **Merienda de cumpleaños**: después de la película y dura **toda la
  tarde** (respuesta real del personal).
- «Precio por persona» ya no se confunde con pedir hablar con una persona.

Pruebas: **174/174** + `npm run check`.

---

# V2.21 — Cumpleaños: no perder clientes por la cartelera

La cartelera de Kinetike cubre 1-2 semanas y los cumpleaños se preguntan
antes. Antes el bot respondía «todavía no tenemos publicada la cartelera»
y el cliente se perdía. Ahora:

- Si la fecha del cumpleaños **ya tiene cartelera**, propone las películas
  de ese día con las **infantiles/familiares primero** (por clasificación
  y género), con sesiones y disponibilidad para el grupo.
- Si **aún no hay cartelera**, ofrece el botón **«🔔 Infórmame»** (también
  entiende «infórmame cuando haya peli para esa fecha» escrito). El aviso
  guarda fecha, niños, adultos, pack y película deseada si la hay.
- En cada refresco de cartelera, el bot revisa los avisos: en cuanto
  Kinetike publica esa fecha, **escribe él al cliente** proponiéndole las
  infantiles de ese día para que elija y se cierre la reserva. Si solo hay
  pelis de adultos y aún faltan días, espera por si entra una infantil;
  a 4 días propone lo mejor que haya.
- Fuera de la ventana de 24h de WhatsApp (Meta exige plantilla para texto
  libre), el aviso queda pendiente para cuando el cliente escriba y el
  personal lo ve en Discord para contactarle si quiere.
- Cada lead capturado se registra en el canal staff de registro y se puede
  listar con **`!cumples`** (también cuenta en `!brain`).
- El cliente puede cancelar con «🔕 Cancelar aviso».

Pruebas: **172/172** + `npm run check`.

---

# V2.20 — Inteligencia conversacional

Mejoras del cerebro determinista de WhatsApp (sin depender de la IA opcional):

- **Prioridades semánticas**: «silla de ruedas» es accesibilidad aunque diga
  «hay sitio»; «cuánto sale ir 4 con cotufas» es presupuesto, no solo combos;
  un problema de compra/cambio manda sobre el resto.
- **Nuevas intenciones reales**: cambiar/mover entrada, descuentos y carnet
  joven, «mi hijo paga?», «otra de miedo», «quiero ir esta noche»,
  reservar/comprar entradas.
- **Multi-intención**: «¿cuánto cuesta y a qué hora es X mañana?» responde
  sesiones + precio en el mismo mensaje.
- **Erratas en títulos**: «dunne», «residen evl», «coyot» identifican la
  película si el candidato es único.
- **Horas y franjas naturales**: `8pm`, `20h`, «después de comer» (tarde),
  «antes de cenar» (noche).
- **Personas naturales**: «reservar 3 entradas» = 3 adultos;
  «con mi pareja» = 2.
- **Recomendaciones**: sinónimos de género (miedo→terror, para reír→comedia),
  «otra / no quiero esa» excluye la película activa y ordena por próxima sesión.

Pruebas: **165/165** + `npm run check`.

---

# V2.19 — Paneles con jerarquía + IA WhatsApp opcional

**Discord:** acción principal destacada en cada panel (antes todo gris
Secondary), color de acento por tipo de panel, sesiones agrupadas por
día en la ficha, nota media de la comunidad, pie de frescura
«Fuente: Kinetike · actualizado hace X», cartelera con presupuesto de
caracteres Components V2 (ya no la rechaza Discord con títulos largos),
reseñas en Components V2 con póster y `allowedMentions` vacío en paneles.

**WhatsApp:** IA generativa opcional como fallback cuando el motor
determinista no entiende, acotada solo a Zentral Center con datos
oficiales, response-guard y límites de gasto. Se activa con la clave
del cine en `.env` (`ZENTRAL_AI_*`, ver `docs/AI_WHATSAPP.md`);
compatible OpenAI/Groq/OpenRouter/DeepSeek/Ollama local. Sin clave,
el bot se comporta exactamente igual que antes.

Pruebas: **160/160** + `npm run check`.

---

# V2.18.6 — Arreglo de críticos (seguridad y datos)

Solo se corrigen 4 problemas críticos de la V2.18.5, sin funciones nuevas:

1. **Webhook de WhatsApp fail-closed**: sin `WHATSAPP_APP_SECRET` ya no se acepta ningún webhook (antes se aceptaban todos). El token de verificación vacío tampoco valida.
2. **Origen de transcripts no envenenable**: solo un host `*.trycloudflare.com` puede fijar el origen público; un `x-forwarded-host` arbitrario ya no redirige los enlaces de transcript a otro dominio. Para dominio propio, `TRANSCRIPT_PUBLIC_BASE_URL`.
3. **Store sin pérdida silenciosa**: si `data/state.json` está corrupto se conserva como `state.json.corrupt-<fecha>` antes de arrancar limpio, y un fallo de escritura ya no bloquea todos los guardados posteriores.
4. **Menciones de clientes neutralizadas**: el texto/nombre de clientes de WhatsApp y los logs de tickets se envían a Discord con `allowedMentions: { parse: [] }` (un `@everyone` escrito por un cliente ya no pinga).

Además, el paquete ya no incluye `.env` ni datos privados (`data/state.json`, transcripts, cachés) y trae `.gitignore` + `.env.example`. **Al actualizar conserva tu `.env` y tu carpeta `data/` actuales.**

---

# V2.18.5 — Discord Safe Reply Fix

Corrige `MESSAGE_REFERENCE_UNKNOWN_MESSAGE` en comandos largos como `!refresh`. Si el mensaje original desaparece mientras Kinetike/widget se actualizan, el bot responde igualmente en el canal sin caerse.

# V2.18.4 — Purchase + Discord Session Fix

- Restaura el enlace directo de compra de WhatsApp cuando una sesión también incluye contador de butacas libres.
- El guard ya no confunde `100 butacas libres` con el aforo total de la Sala 3.
- Discord muestra solo próximas sesiones en la ficha de película; no arrastra sesiones de ayer.
- Una disponibilidad ausente sigue siendo `sin dato`; nunca se convierte en `0 libres`.
- Un `0` explícito y real sigue mostrándose como 0 libres.

# V2.18.3 — Kinetike Metadata Guard

Hotfix para un cambio de markup de Kinetike que podía confundir controles `<input type="image">` de clasificación/accesibilidad con el póster real. Esto provocaba fichas como título `-`, imagen `+16` y búsquedas de tráiler `- tráiler oficial castellano`.

- Selección de póster estricta: prioriza `/Imagenes/peliculas/` o el control de `sesionesFuturas`.
- Rechaza iconos de clasificación, butacas, accesibilidad, logos y fondos como póster.
- Rechaza títulos basura (`-`, `SALA 3`, `Película 1881`, etc.).
- Conserva título/póster buenos del último snapshot/histórico si Kinetike entrega un dato roto.
- El buscador de tráiler no consulta YouTube si el título no es válido.

# V2.18.2 — Widget Availability Fix

Corrige un falso `0 libres`: cuando Kinetike no publica contador de butacas, `null` ya no se convierte en `0`. Las sesiones futuras sin contador muestran solo el horario, y el bot nunca concluye `no cabe` sin un dato real del widget. También endurece la lectura del widget usando `#movies-grid` (y el XPath observado como fallback) y reintentos de hidratación.

# Zentral Community Bot V2.18.1 — Brain + Widget Hotfix

Hotfix basado en conversación real de WhatsApp. Corrige la interpretación de fechas naturales como `día 2.` y `2 OCTUBRE`, mantiene en un mismo turno cumpleaños + grupo + fecha + petición de películas + precios, y evita que avisos pendientes de seguimiento interrumpan una consulta activa.

El lector del nuevo widget de Zentral también se endurece: prueba variantes con/sin `www`, usa Chrome real vía Playwright, espera red, desplaza la página para activar contenido lazy/IntersectionObserver y revisa frames antes de declarar el widget vacío. Si aun así falla, Kinetike sigue funcionando como fuente principal.

Caso de regresión cubierto: `HOLA PARA HACER UN CUMPLE, SOMOS 3 ADULTOS, 20 NIÑOS, SERIA PARA EL DIA 2. QUE PELICULAS TIENEN Y PRECIOS` conserva **20 niños + 3 adultos + 02/10 + películas + precios** sin pedir de nuevo la fecha.

Pruebas: **135/135** + `npm run check`.

Documentación: `ACTUALIZAR_V2_18_1_BRAIN_WIDGET_HOTFIX.txt`.

---

# Zentral Community Bot V2.18.0 — Widget Zentral + Cumpleaños Contextual + Handoff con historial

V2.18 integra el nuevo widget público de `cinezentralcenter.com` como **fuente complementaria** de la cartelera. Kinetike sigue siendo la autoridad para fecha/hora/sala/venta; el widget añade, cuando los publica, **butacas libres por sesión**, género, duración, clasificación, versión y director. Si el widget falla, la cartelera sigue funcionando con Kinetike y caché: nunca se cae el bot por perder el contador.

En WhatsApp, las consultas de disponibilidad ya pueden responder con el contador real (`186 butacas libres`, etc.), las listas de sesiones muestran disponibilidad cuando existe y los cumpleaños cruzan **fecha + película + grupo + sesiones + plazas libres** sin inventar datos. Los contadores son informativos y el personal sigue confirmando la reserva final.

También incorpora el arreglo del flujo real de cumpleaños: `¿qué otras opciones hay?` vuelve a mostrar los 3 packs, responder `1`, `2` o `3` cambia el pack aunque ya hubiera otro seleccionado, y el handoff a Discord incluye el **historial completo de WhatsApp de ese mismo día** para que el personal reciba el contexto antes de contestar. El transcript final parte de ese mismo historial.

No se implementa deep-linking de butacas ni automatización del checkout de Kinetike: la compra sigue usando el enlace oficial normal.

Pruebas: **130/130** + `npm run check`.

Documentación: `ACTUALIZAR_V2_18_WIDGET_CUMPLE_HISTORIAL.txt`.

---

# Zentral Community Bot V2.17.1 — Movie Knowledge Engine

V2.17 incorpora un motor cinematográfico modular para WhatsApp: director, reparto, duración, sinopsis, clasificación por edad, adecuación infantil, postcréditos sin spoilers, secuelas, saga/franquicia, género, país, año y valoración. Puede contestar varias de estas preguntas en un mismo mensaje y conserva la película activa para seguimientos como `¿y quién sale?` o `¿tiene postcréditos?`.

La prioridad se resuelve **por campo**: los datos de Zentral/Kinetike ganan cuando existen; TMDB es opcional y Wikidata/Wikipedia sirven de fallback. Una fuente externa no sustituye horarios, salas, precios ni programación del cine. Las selecciones pendientes (`1`, `la primera`, `esa`) se resuelven antes de ejecutar otra búsqueda, evitando el antiguo caso `Doraemon -> 1 -> Beatles`.

Pruebas: **115/115** + `npm run check`.

Documentación: `ACTUALIZAR_V2_17_MOVIE_KNOWLEDGE.txt` y `docs/V2_17_MOVIE_KNOWLEDGE.md`.

---

# Zentral Community Bot V2.15.7 — Web-first + estrenos externos + lenguaje natural

V2.15.7 mejora WhatsApp para preguntas que todavía no tienen respuesta en la cartelera local. Para consultas como `¿cuándo sale X?`, `pa cuando X`, `q dia estrenan X`, `X?`, etc., el orden es estricto:

1. **Kinetike / sesiones reales de Zentral**.
2. **Web oficial de Zentral Center**.
3. **Fuente externa de Internet (Wikidata/MediaWiki)** solo si Zentral todavía no tiene fecha.
4. Si ninguna fuente es suficientemente fiable, el bot lo dice y no inventa.

Una fecha externa **nunca se convierte en fecha de estreno en Zentral**. El cliente recibe una respuesta diferenciando programación del cine y estreno publicado fuera del cine.

También amplía la comprensión de escritura casual y errores frecuentes (`q peli ai oi`, `kuando sale`, `presio`, `dnd aparco`, etc.) sin aplicar autocorrecciones agresivas sobre los títulos de películas.

Pruebas: **97/97** + `npm run check`.

Documentación: `ACTUALIZAR_V2_15_7_ESTRENOS_WEB_FIRST.txt`.

---

# Zentral Community Bot V2.15 — God Mode / Zentral Brain

V2.15 convierte la capa de WhatsApp en un asistente mucho más contextual: memoria estructurada, confidence score, prioridad/urgencia, Handoff Pro, planificador de visita con entradas + combos, referencias como “la segunda”, desambiguación de películas, guard anti-invenciones y analítica interna.

La regla de idioma se mantiene simple y explícita: **las sesiones se proyectan en español**. El bot no inventa VOSE ni sesiones en otros idiomas.

Comandos nuevos/clave para administración:

- `!brain` — diagnóstico agregado del asistente: intenciones, baja confianza, urgencias y handoffs.
- `!gaps` — preguntas no cubiertas agrupadas por similitud.

Documentación: `ACTUALIZAR_V2_15_GOD_MODE.txt` y `docs/V2_15_GOD_MODE.md`.

---

# Zentral Community Bot V2.14 — Conversación contextual y respuestas operativas

V2.14 refuerza el asistente de WhatsApp con contexto real de película/fecha/hora, incidencias de compra, devoluciones, objetos perdidos, reclamaciones, primera/última sesión, hora aproximada de fin, estado de venta online, idioma en español, aforo de salas y registro de preguntas todavía no cubiertas.

Nuevo comando de administración: `!gaps` muestra las consultas que el bot no pudo resolver con información oficial, para decidir qué respuestas añadir después. Consulta `ACTUALIZAR_V2_14_RESPUESTAS_FULL.txt` y `docs/WHATSAPP_RESPONSE_CASES.md`.

---

# Zentral Community Bot V2.10 — Smart WhatsApp + Tickets con transcript

Esta versión incluye **tickets numerados**, número completo en los handoffs privados de WhatsApp y **transcripts web privados optimizados para móvil** al cerrar, además del archivo privado en `#registro-tickets`, envío por DM, favoritos/avisos, indicador de “escribiendo…” y modo **Cost Saver** para reducir mensajes salientes de Meta.

El transcript es un HTML autocontenido con logo, datos del ticket, buscador, conversación, timestamps y botón de impresión. Se guarda además en `data/transcripts/AÑO/MES/`.

> Importante: `!setup` crea/normaliza el canal privado `#registro-tickets`. El PATCH no toca tu `.env`, por lo que el túnel actual de Cloudflare no cambia.

---

# Zentral Community Bot V2.8 — Discord + WhatsApp Business Platform

**Cambio principal:** Kinetike no entrega siempre la cartelera completa con un GET HTTP normal. Esta versión reutiliza el mismo enfoque que ya funcionaba en el otro bot de Zentral: abre la página con un navegador real (Chrome/Edge), espera a que ASP.NET/JavaScript pinte `.panel_peli`, lee títulos, pósters, clasificación, duración, sesiones, sala y parámetros de compra, y navega con `#imgSiguiente` para sincronizar varios días.

`CINEMA_DATA_URL` sigue siendo **opcional** y debe quedar vacío si quieres Kinetike directo.

Configuración recomendada:

```env
CINEMA_DATA_URL=
KINETIKE_CINE=ZENTRALCENTER
KINETIKE_BASE=https://kinetike.com:83/views/
KINETIKE_URL=https://kinetike.com:83/views/init.aspx?cine=ZENTRALCENTER
KINETIKE_BROWSER_CHANNEL=chrome
KINETIKE_SYNC_DAYS=7
```

Si no tienes Google Chrome, cambia `KINETIKE_BROWSER_CHANNEL=msedge`. No descarga un Chromium aparte: usa Chrome/Edge ya instalado en Windows.

Después de arrancar, prueba `!refresh`. En consola deberías ver líneas como `[KINETIKE] 20/09/2026 · X películas · navegador chrome`.

---

# Zentral Community Bot V2.4 — Components V2

Bot **público/comunidad** de Cines Zentral Center. Es un proyecto separado del bot interno de limpieza/incidencias/Kinetike.

## Novedad grande de V2.4

La interfaz deja de parecer un bot básico de embeds y pasa a usar **Discord Components V2** para los paneles principales.

- Contenedores modernos con acento rojo Zentral.
- Cartelera visual con **galería de pósters reales** leídos de Kinetike.
- Los pósters se descargan desde Kinetike y el bot los vuelve a subir a Discord para que carguen aunque Kinetike use un puerto/certificado incómodo.
- Ficha de película con **póster, título, duración, clasificación, sinopsis, sala y sesiones**.
- Botones de compra por hora cuando Kinetike expone el `numEntradas.aspx` de esa sesión.
- Botones directos **Seguir** y **Valorar** desde la propia ficha.
- Recomendaciones con la misma ficha visual, no una respuesta de texto cutre.
- Precios, combos, cumpleaños, normas, avisos e información general migrados a Components V2.
- El panel público de cartelera se actualiza cuando el bot detecta cambios reales en la programación.

Consulta `docs/COMPONENTS_V2.md` para el diseño.

## También conserva V2.3

- Canales informativos de solo lectura.
- `#cine-charla` como único canal público de conversación libre.
- Tickets privados usuario + `Zentral Staff`.
- Moderación de enlaces, spam, menciones, palabras bloqueadas y spoilers contextuales.
- Valoraciones 1–5 y reseñas sin spoilers.
- Seguimiento de películas y avisos por DM.
- Cartelera directa desde Kinetike sin `CINEMA_DATA_URL` obligatorio.
- Caché de la última cartelera válida; nunca inventa horarios.

## Instalación Windows

1. Instala Node.js 20 o superior.
2. Copia `.env.example` a `.env`.
3. Crea el bot en Discord Developer Portal.
4. Activa **Server Members Intent** y **Message Content Intent**.
5. En `.env` pon `DISCORD_TOKEN` y `GUILD_ID`.
6. Ejecuta `START_WINDOWS.bat`.

O manualmente:

```bash
npm install
npm test
npm start
```

Después ejecuta una vez en Discord:

```text
!setup
```

Eso reemplaza los paneles antiguos por los nuevos paneles Components V2 y reaplica los permisos.

## Permisos del bot

- View Channels
- Send Messages
- Embed Links
- Attach Files
- Read Message History
- Manage Messages
- Manage Channels
- Manage Roles
- Moderate Members (solo si activas timeout automático)

**Attach Files** es importante en V2.4 porque el bot sube a Discord los pósters descargados de Kinetike.

El rol del bot debe estar por encima de los roles que vaya a gestionar.

## Cartelera Kinetike

`CINEMA_DATA_URL` es opcional. Si está vacío, el bot entra directamente en Kinetike de Zentral Center.

Extrae cuando están disponibles:

- película;
- póster;
- sinopsis;
- duración;
- clasificación por edad;
- fecha/hora;
- sala;
- URL directa de compra de esa sesión.

Si Kinetike falla, conserva la última cartelera válida marcada como desactualizada y no inventa datos.

## Canales

Los paneles son de solo lectura. El público interactúa con botones, selectores y modales.

`#cine-charla` es el canal de conversación libre. Una cuenta con permiso `Administrator` podrá escribir igualmente porque Discord ignora los overwrites para administradores.

## Moderación de spoilers

No depende de `||spoiler||`. Analiza eventos de trama y el contexto reciente de la conversación.

Ejemplo:

- Usuario A: `¿Qué tal Spiderman?`
- Usuario B: `guay pero si me muero por un perro es como xd`

El segundo mensaje entra en contexto de película + muerte y puede bloquearse. Hay excepciones para frases como `me muero de risa` o `me muero por verla`.

## Comandos mínimos

Solo administración:

- `!setup` — reconstruye paneles y permisos.
- `!refresh` — fuerza Kinetike y actualiza la cartelera visual.

El público no necesita memorizar slash commands.

## Personalización

- `data/cinema.json`: precios, combos, cumpleaños e información fija.
- `data/blocked-words.txt`: palabras a bloquear.
- `.env`: token, servidor, fuente e intervalos.

## Seguridad

No subas `.env` ni el token a GitHub. Si un token se filtra, regénéralo inmediatamente en Discord Developer Portal.


## Kinetike / enlaces de compra

Los enlaces de compra directos viven bajo `/views/numEntradas.aspx`. La V2.5.1 normaliza automáticamente `KINETIKE_BASE`, incluso si se configura solo como `https://kinetike.com:83`, para evitar el 404 de `/numEntradas.aspx`.
\n\n## V2.6 — En Directo + precios + avisos anti-spam\n\n- Nuevo canal `#en-directo`: estado por sala, progreso aproximado, próxima sesión y compra directa.\n- La compra online deja de mostrarse cuando faltan 30 minutos o menos; se indica compra en taquilla.\n- `#precios-y-combos` usa un único panel de **Precios** con botones por categoría.\n- Combo 2 corregido: refresco mediano **de grifo** (Coca-Cola, Coca-Cola Zero, Sprite, Fanta Limón/Naranja).\n- Catálogo de cotufas, refrescos, latas, chocolates, snacks y chuches incluido.\n- Avisos de seguidores: ya no se envían por el simple paso del tiempo cuando desaparece una sesión pasada.\n- El canal público de avisos no se llena con cambios rutinarios de sesiones.\n- Tras publicar una reseña, el panel **Valora películas** se vuelve a colocar al final del canal.\n


## V2.7.1 — Fix de sesiones en curso

Kinetike deja de ofrecer compra online cuando una sesión entra en la ventana de cierre. El bot ahora:

- detecta también horas visibles aunque ya no sean enlaces comprables;
- conserva sesiones previamente verificadas hasta su final estimado;
- mantiene `#en-directo` en **EN CURSO** aunque no queden sesiones futuras;
- cambia a **FINALIZADO POR HOY** solo cuando la película realmente ha terminado.

## V2.7 — Logo en directo + Trailer Rooms

- `#en-directo` usa ahora el mismo logo local de Zentral que el resto de paneles Components V2.
- La ficha de cada película incluye **▶️ Ver tráiler juntos** aunque Kinetike no entregue `trailerUrl`.
- Al pulsarlo, el bot busca en YouTube por el título de la película y prioriza resultados con **tráiler/oficial**, canales verificados y distribuidoras/canales conocidos.
- Crea un canal de voz temporal privado bajo la categoría de cine y genera una invitación de un solo uso.
- Cuando el usuario entra al canal de voz, espera 3 segundos y publica el vídeo/enlace de YouTube en el chat del propio canal.
- Si YouTube no permite verificar con suficiente confianza un vídeo concreto, el bot publica la búsqueda de tráiler oficial en vez de elegir un vídeo dudoso.
- La sala se elimina al finalizar la duración detectada del tráiler; si no puede detectar la duración usa 180 s por defecto. También se elimina si queda vacía o supera su vida máxima.
- Discord no permite a un bot normal iniciar `Go Live`/screen-share ni pulsar Play automáticamente; el bot prepara el reproductor/enlace dentro del canal para que el usuario lo reproduzca.

Permisos adicionales recomendados para el bot: **Create Instant Invite**, **Connect** y **View Channel**, además de **Manage Channels** y los permisos de mensajes ya usados por el proyecto.

## V2.7.2 — tráilers en castellano

Las salas temporales de tráiler priorizan resultados de YouTube en castellano de España. Se penalizan resultados subtitulados, latino/LatAm e inglés. Los cachés antiguos sin etiqueta de idioma se ignoran para evitar reutilizar un tráiler inglés guardado por V2.7.

## V2.8 — WhatsApp Business Platform

La misma lógica de Zentral llega ahora a WhatsApp mediante la **Cloud API oficial de Meta**:

- menú interactivo de cartelera, precios e información;
- lenguaje natural (`que pelis hay`, `a las 6`, `quiero coyote a las 9`, `parking`, `trailer resident`);
- compra directa a la sesión exacta de Kinetike cuando faltan más de 30 min;
- aviso de compra en taquilla cuando la venta online ya está cerrada;
- tráilers oficiales priorizando castellano de España;
- precios completos del cine y bar;
- estado `En directo` por sala;
- parking, ubicación y cumpleaños;
- webhook con deduplicación y validación HMAC opcional.

Consulta `docs/WHATSAPP.md`. WhatsApp queda desactivado por defecto hasta configurar `WHATSAPP_ENABLED=true` y las credenciales de Meta.

## WhatsApp Human Handoff (V2.9)

El menú de WhatsApp incluye **👤 Hablar con personal**. Al usarlo, el bot pausa las respuestas automáticas solo para ese cliente y crea un canal privado temporal bajo **🔒 STAFF** en Discord. Los mensajes entrantes se reflejan allí y las respuestas del staff se envían al cliente por WhatsApp. El staff puede pulsar **Atender** y **Finalizar / devolver al bot**; el cliente también dispone de **🤖 Volver al bot**.

Variable opcional: `WHATSAPP_HUMAN_HANDOFF_ENABLED=true`.

## Cybrancee / Pterodactyl — Cloudflare Tunnel automático (V2.15.2)

En hosting Linux no hace falta instalar `cloudflared` como root. Con `WHATSAPP_AUTO_TUNNEL=true` y `WHATSAPP_TUNNEL_AUTO_INSTALL=true`, el bot intenta usar `cloudflared` del sistema y, si no existe, descarga el binario oficial de Cloudflare en `.runtime/cloudflared`, le da permisos y arranca el Quick Tunnel automáticamente.

Configuración recomendada:

```env
WHATSAPP_ENABLED=true
WHATSAPP_AUTO_TUNNEL=true
WHATSAPP_TUNNEL_AUTO_INSTALL=true
WHATSAPP_AUTO_UPDATE_META_WEBHOOK=true
WHATSAPP_PORT=8790
CLOUDFLARED_PATH=
```

Para hostings que esperan `index.js` en la raíz, V2.15.2 incluye un launcher compatible. En Cybrancee puedes usar `BOT_JS_FILE=index.js`.


## V2.15.3 — Sesiones reales mandan sobre “Próximo estreno”

La clasificación visual de Discord prioriza ahora las sesiones verificadas de Kinetike. Si una película tiene al menos una sesión con fecha de hoy, aparece en **En cartelera** aunque la web oficial todavía la mantenga dentro de **Próximo estreno** (por ejemplo, durante un preestreno).

La etiqueta de próximo estreno solo se usa cuando no existe ninguna sesión hoy. Esto evita casos como **EN EL CORAZÓN DE LA BESTIA** el 24/09/2026: Kinetike tenía sesiones 16:30, 18:45 y 21:00, por lo que debe contar como película en cartelera ese día.

También cuentan las sesiones que ya hayan empezado o terminado durante el día: una película no deja de estar “en cartelera hoy” simplemente porque su última sesión ya haya pasado.

## V2.17.2 — Birthday conversation state

El flujo de cumpleaños ahora tiene prioridad conversacional real. Respuestas como `perfecto`, `vale` y `sí` no vuelven al buscador de películas. La selección de películas desde la lista de cumpleaños mantiene la fecha y el grupo, y los planes completos pasan a una confirmación antes del Human Handoff.
