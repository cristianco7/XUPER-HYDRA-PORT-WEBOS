# Riesgos de compatibilidad por historial Git

Corte `50355f9` · 147 commits sin merges · 76 asuntos que comienzan por fix.
Se buscan términos en el asunto. Cada commit cuenta una vez por familia y puede aparecer en varias.
Los recuentos miden cambios, no usuarios ni fallos únicos. Incluyen herramientas. Un cero puede indicar falta de datos.

| Familia | Correcciones | Casos | Commits coincidentes |
|---|---:|---|---|
| Reproductor y VOD | 21 | VO4, VO1, VO2, VO3 | 8a79c31, 61ab50b, cbb8767, 6fdd1c3, c2ade72, 6c1544d, aa1dfb4, 0e04072, 19dee41, c12c268, 88259fc, 05bf160, 77f2cb1, b67be5d, ed8f0c6, 307f300, 5c522fd, 8423234, 033d502, ede8783, 9e6cfa9 |
| Directo | 18 | TV1, TV2, TV3 | 34e9f8b, e922aff, 9a90ada, 9930e56, b5ce189, 6804138, a8257be, 52683c3, c5abfef, 216ea92, e1253c6, 8d83eb7, 307f300, 81c5bd3, d86af8f, e30aa9e, 5c522fd, 76e8f4e |
| Portal | 18 | PO1 | 5ea3a25, aa1dfb4, ee2b7f2, d0e8b8c, e2dd6b9, 630eece, 88259fc, 34e9f8b, 0ed6d4e, ed8f0c6, afbc0a2, 66ad622, 5c89e67, 2795607, dc57253, 9df1d51, 81c5bd3, 2888a0c |
| Red | 16 | RE1 | cbb8767, 19dee41, 77f2cb1, dc57253, 9930e56, b5ce189, e1253c6, 8d83eb7, 1335aa8, fe02493, 81c5bd3, cf6bb05, 4bb57f9, d86af8f, 09913f6, 2f922bc |
| Fluido | 14 | FL1, FL2 | 61ab50b, cbb8767, d3582a6, b815cd5, c21b8da, 695ab1a, 5a23d1b, 6676dd4, e3f4e14, 05bf160, c0fd6fc, b67be5d, 8423234, f00667d |
| Interfaz | 12 | UI1 | f60b64a, 732de18, 66ad622, c5abfef, 5ad8262, fe02493, cf6bb05, 843f9fe, 033d502, ede8783, 9e6cfa9, f00667d |
| Catálogo | 10 | CA1 | cbb8767, 5ea3a25, ee2b7f2, d3d1b37, d0e8b8c, e2dd6b9, 6ddad43, 3e2b7c9, c0fd6fc, 2888a0c |
| Servicio | 10 | SV1 | 216ea92, 81c5bd3, cf6bb05, 4bb57f9, b3ccd00, d86af8f, e30aa9e, 3daa44b, 09913f6, 6476198 |
| Instalación | 5 | IN1 | 4065190, 1335aa8, fe02493, 033d502, ede8783 |
| Recursos | 0 | RC1 | — |

Sin clasificar — ninguno

## Casos y criterios de aceptación

- **FL1** Elegir Fluido en frío y repetir en caliente. Registrar contenedor, primer cuadro y audio. Sin negro, audio solo ni bucle de rescate.
- **FL2** Volver a Normal, cerrar y reabrir el título. Respetar la elección sin reactivar Fluido.
- **TV1** Canal normal durante 10 min. Sin saltos ni congelaciones. Comparar secuencias HLS y segmentos sin recorte.
- **TV2** Canal 24/7 durante 15 min. Ventana corta, secuencia estable, sin retrocesos ni saltos de posición.
- **TV3** Filtrar, buscar, marcar con amarilla, ver favoritos y volver a Todos. Foco visible y favorito persistente al reabrir.
- **VO4** Comparar AVC 1080p y HEVC en Auto y calidad manual compatible. Anotar resolución real, audio y tirones. No exigir UHD a un panel HD.
- **VO1** Normal durante 45 min. Pausar, reanudar y avanzar. Sin pausa espontánea, deriva de audio ni bloqueo. Anotar cuadros descartados.
- **VO2** Reanudar capítulo a mitad, avanzar manualmente y dejar terminar el siguiente. Un avance por final, posición propia, idioma y modo correctos.
- **VO3** Repetir con una interrupción breve y controlada de red. Anotar error y recuperación. Sin bucle ni pérdida del progreso.
- **PO1** Abrir catálogo en frío y con sesión existente. Buscar y abrir una ficha. Registrar origen, tiempo y código de error si cambia de fuente.
- **UI1** Recorrer inicio, ajustes y reproductor con flechas, OK y Atrás. Sin recorte ni pérdida de foco. Repetir con puntero si existe.
- **CA1** Recorrer un riel completo y volver al inicio. Abrir ficha y regresar. Sin duplicados, carátulas bloqueadas ni foco perdido.
- **RE1** Analizar red y reproducir el mismo caso en dos redes por separado. Anotar DNS, HTTP, tiempos y errores. Confirmar reproducción aunque la prueba responda OK.
- **SV1** Arranque en frío. Comprobar ping en 25 s, módulos, versión de Node y diagnóstico en 45 s. Registrar denegación o método desconocido.
- **IN1** Comparar instalación limpia y actualización en equipos de prueba. Confirmar versiones de app y servicio, permisos de FFmpeg y preferencias tras actualizar.
- **RC1** Alternar catálogo, directo y VOD diez veces. Minimizar y volver. Sin cierre, superficie negra, audio duplicado ni pérdida de control.
