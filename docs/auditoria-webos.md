# Auditoría de compatibilidad entre televisores

Desde 3.1.123 la IPK incluye el [observador ES5](../webos/fidelity/js/audit.js). Funciona en la TV sin PC ni Python. El [inventario del historial](riesgos-webos.md) contiene los commits, los 16 casos y sus criterios. La [matriz de laboratorio](../tools/auditoria.py) es complementaria y funciona en el PC con Python 3.9+ y Git.

## Consultar un fallo en la TV

1. Reproducir el problema. Abrir **Ajustes → Auditoría**. Al entrar se consulta el estado del servicio local por ping. No se lanza una prueba de red desde este panel.
2. Anotar versión, modelo, webOS, firmware, panel, RAM, Node y servicio, según disponibilidad. El signo ? indica información ausente o soporte sin confirmar. La memoria JS, cuando existe, mide el heap del navegador en MB. La resolución del panel puede ser la ventana informada por webOS.
3. Usar **Página siguiente** para consultar eventos anteriores y **Más recientes** para actualizar la vista. Cada línea muestra hora local, versión, modo, contenedor solicitado si se conoce, evento, valor, dimensiones del vídeo y estados readyState/networkState. Una foto también muestra datos técnicos del equipo.
4. **Borrar registro** requiere pulsar dos veces en 12 segundos. Borra el historial de esta auditoría en la TV. Los logs independientes de FFmpeg, el servicio y los informes ya recibidos tienen su propio ciclo de vida.

El registro rota a los 120 eventos. Guarda en localStorage tras 1,5 s y al ocultarse la aplicación. Si el almacenamiento falla se conserva en memoria mientras la aplicación siga abierta. Un cierre abrupto puede perder los últimos eventos. El observador no intercepta controles ni cambia el vídeo.

| Señal | Interpretación y límites |
|---|---|
| apertura, inicio, ms_reproduccion, inicio_lento | Apertura de app, carga de fuente y tiempo hasta el primer playing. Si faltó playing al muestrear después de 15 s se registra una alerta. No confirma cuándo se vio el primer cuadro. |
| espera, video_error, sin_avance | Espera después de reproducir, código del reproductor o posición idéntica en tres intervalos de 4 s. Revisar pausas y estado de red. |
| posible_sin_imagen, descartados | Tres muestras sin ancho o con cero cuadros decodificados. Algunos contadores fallan. El primer valor positivo de cuadros descartados por carga no es una tasa. |
| fluido_timeout, fluido_salida | Última salida observada de Fluido y cuadros informados. El modo de la fila es el vigente al muestrear y puede haber cambiado. |
| ms_home, ms_ping, ms_resolve, ms_resolveLive, ms_resolveSmooth | Duración total en ms de la llamada desde la interfaz, incluso si falla. |
| javascript, promesa, servicio_excepcion, modulos_error | Error global o rechazo sin manejar (los captura la app una sola vez en `xNoteError` y los avisa con `XuperAudit.error()`; el valor es 0), incremento de excepciones del servicio y cantidad de módulos fallidos al consultar ping. Los errores capturados internamente pueden no aparecer. |
| luna_*, servicio_*, catalogo_error, sesion_error, fuente_error, ffmpeg_error | Fallos del bus, servicio, portal, fuentes o ejecutable. Se conserva un código numérico cuando se reconoce. Cero puede significar sin dato. |
| cdn_*, red_aviso, hls_aviso | Incrementos del proxy desde la muestra anterior, diagnóstico distinto de OK y anomalías del tamaño de ventana. La primera muestra puede incluir actividad previa del servicio. Para secuencias y latencias consultar Diagnóstico → Ver TV en vivo. |

## Envío a soporte (Telegram)

La auditoría clasifica cada evento y decide qué hacer. El envío usa el método Luna `sendReport` del servicio, que publica el reporte en el Telegram de soporte mediante el Worker configurado en `index.js` (`REPORT_WEBHOOK_URL`). Si ese Worker cambia, los reportes dejan de llegar.

| Gravedad | Eventos | Qué ocurre |
|---|---|---|
| Grave / crash | `servicio_excepcion`, `modulos_error`, `ffmpeg_error`, `luna_denegado`, `luna_metodo`, `servicio_timeout` (2 veces), `javascript` y `promesa` (3 veces) | Se envía solo, una vez por tipo y sesión, y como mucho una vez cada 6 h por tipo aunque se reinicie la app. |
| Pide confirmación | `reproduccion_fallida`, `catalogo_error` y `sesion_error` (3 veces) | Aviso inmediato en pantalla. Al salir del reproductor se abre un modal con **Aceptar y enviar** y **Ahora no**. Máximo 3 modales por sesión y 5 minutos entre ellos. |
| Solo registro | Cambios automáticos de modo (`modo_auto_error`, `modo_auto_novideo`, `modo_auto_audio`, `fluido_no_respondio`, `fluido_timeout`, `fluido_salida`), `video_error`, `posible_sin_imagen`, tiempos y el resto | Se guardan y viajan en el resumen de cualquier reporte. |

`reproduccion_fallida` se registra cuando el `<video>` dio error, no se recuperó en 6 s (ni por reintento ni por cambio de modo) y la app mostró el error. El valor es el código del reproductor: 3 es decodificación y 4 es formato no soportado, que es lo habitual cuando la TV no admite el códec. No se genera en TV en vivo.

El modal no se abre sobre el reproductor para no interferir con sus teclas: el aviso aparece al momento y el modal al volver a la pantalla anterior.

Límites: como máximo 3 envíos automáticos por hora, 8 por día y uno por tipo cada 6 h. Si el envío falla (o el servicio no responde) se guarda en una cola de hasta 3 reportes y se reintenta cuando el servicio responde. **Ajustes → Auditoría → Envío auto** activa o desactiva los envíos automáticos. La primera vez que se abre la pantalla de inicio se muestra un aviso breve sobre el envío automático.

Envío manual: hay uno solo, **Diagnóstico → Enviar reporte** (el de la app). Ese reporte incluye al final el resumen de la auditoría (`XuperAudit.digest()`: estado del envío automático, últimos 10 eventos y conteos), sin repetir lo que Diagnóstico ya trae.

Qué viaja en los envíos automáticos y confirmados: versión de la app y del servicio, Node, modelo de TV, webOS, firmware, panel, RAM, soporte AVC/HEVC, modo y contenedor, códec informado por la fuente, estado del vídeo, los últimos 5 errores de la app ya saneados por `Ka()` (los mismos que muestra Diagnóstico), los últimos 14 eventos con su hora local y un resumen de conteos. No viajan títulos, nombres de canal ni credenciales; `Ka()` oculta URLs y valores tipo `token=`/`key=`, pero no es un filtro perfecto. El Worker ve la IP de la TV como cualquier servidor. No se garantiza anonimato.

### Sin solapamiento con la app

| Capacidad | Dónde vive (única) | Qué hace la auditoría |
|---|---|---|
| Captura de errores JS y promesas | `xNoteError` en `app.js` | Solo los cuenta vía `XuperAudit.error()`; no instala oyentes propios. Los errores anteriores a `init()` quedan en espera y no se pierden. |
| Mensajes de error | `xClientErrors` en `app.js` | Los toma por `hooks.errors()` al armar un reporte; no guarda copia. |
| Envío manual | Diagnóstico → Enviar reporte | Aporta `digest()` al texto. |
| Transporte | Método Luna `sendReport` | Lo reutiliza; ignora sus propias llamadas para no auditarse en bucle. |
| Datos del equipo | `webOS.deviceInfo` de la app | Recibe el resultado con `XuperAudit.device()`; no hace otra llamada. |
| Modal | `DialogManager` y estilos `dialog-telegram-*` | Reutiliza ambos (`openSupportDialog`). |

La prueba `node tests/audit-soporte.test.js` simula el reproductor y comprueba estos casos.

## Receptor propio (opcional, ya no lo usa la app)

Hasta la 3.1.123 la auditoría podía enviar un resumen a un receptor propio (desactivado por defecto). Ahora el envío es el de arriba; la IPK ya no carga `config/audit.js` (se eliminó) y `tools/audit_receiver.py` se conserva solo por si se quiere volver a esa opción. La IPK no transmite a ese receptor.

En el servidor del desarrollador ejecutar con Python 3.9+ desde la raíz del proyecto.

```sh
python tools/audit_receiver.py servir
```

El [receptor](../tools/audit_receiver.py) escucha en 127.0.0.1:8920. Publicar únicamente POST /v1/audit mediante un proxy HTTPS sin redirecciones, con certificado válido, límite de 8192 bytes, control de frecuencia y registros de acceso desactivados. No exponer la carpeta de trabajo. El cliente envía texto JSON por XMLHttpRequest sin credenciales adicionales. El receptor responde 204 con CORS. No hay autenticación de dispositivo y los datos pueden ser simulados.

Las notas siguientes describen el formato histórico de ese receptor (resumen de conteos sin modelo exacto ni firmware). Si se reactiva, hay que volver a conectar el botón de envío en `audit.js`, y ampliar la lista `EVENT` del receptor con los eventos nuevos (`modo_auto_*`, `fluido_no_respondio`, `reproduccion_fallida_N`), o rechazará esos informes.

El receptor valida los campos y guarda en SQLite en auditorias-locales. Descarta días anteriores a los últimos 30 días UTC en cada recepción o generación del panel. Para comparar dos versiones que ya envían informes, ejecutar en el servidor y abrir el archivo privado generado en auditorias-locales/panel.html.

```sh
python tools/audit_receiver.py panel 3.1.123 3.1.124
```

El panel agrupa por versión, webOS, clase de pantalla y códecs. Cuenta cada evento como presente una vez por informe y divide por todos los informes del perfil y versión, incluso si no se usó ese modo. Las diferencias orientan la investigación. No representan usuarios únicos ni probabilidad de fallo por intento. Una versión sin informes muestra “Sin muestra”. Usar la matriz para reproducir las diferencias bajo condiciones comparables.

## Decidir qué repetir

Para investigar una corrección, reproducir el síntoma en el equipo afectado y repetir el mismo escenario en un equipo donde funcionaba. Priorizar los siguientes contrastes antes de ampliar la cobertura.

| Cambio | Contraste | Evidencia |
|---|---|---|
| Fluido y Normal | webOS 2/3 frente a 4 y 22+, en frío y en caliente | FL1, FL2 y VO4. En 8423234, e3f4e14 y 61ab50b cambió el arranque. Registrar contenedor inicial, reintento y salida. El contrato del proyecto pide fMP4 en todas las versiones y el historial incluye TS. Documentar la discrepancia aunque haya imagen. |
| Arranque y actualización | 3.x con poca RAM frente a 4+ y 22+ | SV1 e IN1. 3daa44b, e30aa9e y 6476198 muestran cambios en permisos Luna. Separar método desconocido, acceso denegado, error de carga y demora. |
| Series y películas | mismo archivo y pista en HD y UHD | VO1–VO4. Comparar con 6c1544d y c2ade72. Registrar minuto de congelación y si el audio continúa. |
| Directo y red | misma red con dos TVs, luego misma TV en otra red | TV1, TV2, RE1 y PO1. Comparar e922aff y b5ce189. Anotar secuencias de entrada/salida, latencias y errores durante el corte. Un HTTP 403 puede figurar como conexión exitosa. |
| Interfaz y memoria | 720p, 1080p y 4K, mando clásico y puntero | UI1, TV3, CA1 y RC1. cf6bb05 y 843f9fe afectan la escala. RC1 cubre un riesgo adicional de memoria señalado en 215cbad, fuera del filtro fix. |

## Recoger evidencia

Desde la raíz del repositorio en PowerShell, crear una matriz nueva por pareja de compilaciones. Sustituir los identificadores de ejemplo por versiones o hashes inequívocos. El comando conserva matrices previas y rechaza nombres repetidos.

```powershell
python tools/auditoria.py crear 3.1.122 candidata-01 ronda01
```

1. Abrir `auditorias-locales/ronda01.csv` como UTF-8 separado por punto y coma, con columnas de texto. Elegir el perfil de webOS. Usar 3.5 por separado de 3.x y duplicar filas para modelos adicionales o generaciones posteriores a 22.
2. Mantener una fila por equipo, caso y condición. Anotar modelo comercial, versión exacta, firmware, panel y alias de red. Usar el mismo escenario en distintos equipos, por ejemplo `clip-A-AVC-frio`. Duplicar filas al cambiar de red, pista, arranque o modo de instalación. Evitar direcciones, números de serie y títulos reales.
3. Completar `antes_resultado` en la base y `ahora_resultado` en la candidata con OK, FALLO o BLOQUEADO. Dejar vacío lo pendiente. Comparar con la misma configuración. Si cambia el firmware, abrir otra fila. Repetir los fallos intermitentes y anotar la frecuencia y pasos en observación.
4. Usar la tecla azul durante la reproducción para resolución y cuadros descartados. En Ajustes → Diagnóstico, consultar Ver TV en vivo o Ver Modo Fluido inmediatamente tras el fallo. Registrar código, contenedor, versión del servicio y Node cuando estén disponibles. Generar reporte aporta tiempos. Para contadores acumulados anotar la diferencia entre inicio y final del caso. Dejar vacías las medidas desconocidas.
5. Para un TXT ya disponible del instalador, obtener un resumen técnico opcional y copiar las medidas pertinentes a la fila. La extracción omite campos ausentes y no adjudica resultados. El TXT original puede contener IP, URL y datos de sesión. El modo Diagnose del instalador también fuerza una activación, por lo que conviene capturar primero el fallo.

```powershell
python tools/auditoria.py extraer tools/diagnostico-xupertv-tv.txt
python tools/auditoria.py comparar ronda01
```

## Leer el resultado

Si FL1 pasa de FALLO a OK en webOS 22 y de OK a FALLO en 3.5, aparecerán CORREGIDO y REGRESIÓN en las filas respectivas. Investigar la segunda antes de cerrar el caso. PERSISTE identifica un fallo en ambas versiones. FALLO SIN BASE requiere recuperar la referencia. Un resultado desigual señala casos con el mismo escenario y resultados opuestos. Revisar las condiciones antes de atribuir la diferencia al hardware.

El comparador devuelve 1 si detecta fallos, falta contexto o quedan combinaciones pendientes, bloqueadas o ausentes. Devuelve 0 si todas las filas están estables o corregidas y cubren la matriz. Es un resumen de observaciones declaradas. No valida el hardware, no compara automáticamente las métricas ni certifica todos los modelos de un perfil. No hay bloqueo automático de publicaciones.

Para actualizar el inventario desde el HEAD local completo usar PowerShell 7.

```powershell
python -X utf8 tools/auditoria.py historial | Set-Content -Encoding utf8 docs/riesgos-webos.md
```
