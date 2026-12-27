"""Auditoría local de compatibilidad de XuperTV. Solo requiere Python 3.9+ y Git."""
import argparse
import csv
import json
import re
import subprocess
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LOCAL = ROOT / "auditorias-locales"
PERFILES = ("1.x", "2.x", "3.x", "3.5", "4.x", "5.x", "6.x", "22+")
# Un cambio puede afectar a más de una familia.
FAMILIAS = {
    "Fluido": (r"fluido|smooth|ffmpeg|relay|mpeg-ts|black screen|audio.only", {
        "FL1": "Elegir Fluido en frío y repetir en caliente. Registrar contenedor, primer cuadro y audio. Sin negro, audio solo ni bucle de rescate.",
        "FL2": "Volver a Normal, cerrar y reabrir el título. Respetar la elección sin reactivar Fluido.",
    }),
    "Directo": (r"\blive\b|en vivo|24/7|hls|zapping|segmentos", {
        "TV1": "Canal normal durante 10 min. Sin saltos ni congelaciones. Comparar secuencias HLS y segmentos sin recorte.",
        "TV2": "Canal 24/7 durante 15 min. Ventana corta, secuencia estable, sin retrocesos ni saltos de posición.",
        "TV3": "Filtrar, buscar, marcar con amarilla, ver favoritos y volver a Todos. Foco visible y favorito persistente al reabrir.",
    }),
    "Reproductor y VOD": (r"player|playback|reproductor|\bvod\b|episod|cap[ií]tulo|series|resume|temporada|hevc|avc|uhd", {
        "VO4": "Comparar AVC 1080p y HEVC en Auto y calidad manual compatible. Anotar resolución real, audio y tirones. No exigir UHD a un panel HD.",
        "VO1": "Normal durante 45 min. Pausar, reanudar y avanzar. Sin pausa espontánea, deriva de audio ni bloqueo. Anotar cuadros descartados.",
        "VO2": "Reanudar capítulo a mitad, avanzar manualmente y dejar terminar el siguiente. Un avance por final, posición propia, idioma y modo correctos.",
        "VO3": "Repetir con una interrupción breve y controlada de red. Anotar error y recuperación. Sin bucle ni pérdida del progreso.",
    }),
    "Portal": (r"portal|sesi[oó]n|session|semilla|seed|magis|moviezone", {
        "PO1": "Abrir catálogo en frío y con sesión existente. Buscar y abrir una ficha. Registrar origen, tiempo y código de error si cambia de fuente.",
    }),
    "Interfaz": (r"\bui\b|viewport|focus|foco|naveg|navig|720p|4k|styles|layout|remote|escala|infobar", {
        "UI1": "Recorrer inicio, ajustes y reproductor con flechas, OK y Atrás. Sin recorte ni pérdida de foco. Repetir con puntero si existe.",
    }),
    "Catálogo": (r"catalog|home|hero|rail|anime|poster|novelas|car[aá]tula", {
        "CA1": "Recorrer un riel completo y volver al inicio. Abrir ficha y regresar. Sin duplicados, carátulas bloqueadas ni foco perdido.",
    }),
    "Red": (r"dns|doh|sni|cdn|proxy|network|timeout|\bip\b|netdiag", {
        "RE1": "Analizar red y reproducir el mismo caso en dos redes por separado. Anotar DNS, HTTP, tiempos y errores. Confirmar reproducción aunque la prueba responda OK.",
    }),
    "Servicio": (r"luna|\bping\b|acg|service|servicio|diagn[oó]stico|diag\b|netdiag", {
        "SV1": "Arranque en frío. Comprobar ping en 25 s, módulos, versión de Node y diagnóstico en 45 s. Registrar denegación o método desconocido.",
    }),
    "Instalación": (r"updater|\bota\b|instala|openssh|ipk", {
        "IN1": "Comparar instalación limpia y actualización en equipos de prueba. Confirmar versiones de app y servicio, permisos de FFmpeg y preferencias tras actualizar.",
    }),
    "Recursos": (r"memory|memoria|\bram\b|background|segundo plano", {
        "RC1": "Alternar catálogo, directo y VOD diez veces. Minimizar y volver. Sin cierre, superficie negra, audio duplicado ni pérdida de control.",
    }),
}
CASOS = {k: v for _, grupo in FAMILIAS.values() for k, v in grupo.items()}


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT, encoding="utf8").strip()


def historial():
    ref = git("rev-parse", "--short", "HEAD")
    log = git("log", "--no-merges", "--format=%h %s", ref).splitlines()
    fixes = [s.split(" ", 1) for s in log if re.match(r"^\w+ fix\b", s, re.I)]
    grupos = {}
    for nombre, (patron, _) in FAMILIAS.items():
        grupos[nombre] = [h for h, titulo in fixes if re.search(patron, titulo, re.I)]
    vistos = {h for grupo in grupos.values() for h in grupo}
    print("# Riesgos de compatibilidad por historial Git\n")
    print(f"Corte `{ref}` · {len(log)} commits sin merges · {len(fixes)} asuntos que comienzan por fix.")
    print("Se buscan términos en el asunto. Cada commit cuenta una vez por familia y puede aparecer en varias.")
    print("Los recuentos miden cambios, no usuarios ni fallos únicos. Incluyen herramientas. Un cero puede indicar falta de datos.\n")
    print("| Familia | Correcciones | Casos | Commits coincidentes |")
    print("|---|---:|---|---|")
    for nombre, ids in sorted(grupos.items(), key=lambda par: -len(par[1])):
        print(f"| {nombre} | {len(ids)} | {', '.join(FAMILIAS[nombre][1])} | {', '.join(ids) or '—'} |")
    print("\nSin clasificar —", ", ".join(h for h, _ in fixes if h not in vistos) or "ninguno")
    print("\n## Casos y criterios de aceptación\n")
    for clave, criterio in CASOS.items():
        print(f"- **{clave}** {criterio}")


ENTORNO = ["perfil", "modelo", "webOS", "firmware", "panel", "red", "escenario"]
DATOS = ["resultado", "servicio", "node", "codigo", "contenedor", "codec", "resolucion", "primer_cuadro_ms",
         "descartados", "timeouts", "observacion"]
CAMPOS = ENTORNO + ["caso", "base", "candidata"] + [
    lado + "_" + campo for lado in ("antes", "ahora") for campo in DATOS
] + ["criterio"]


def extraer(ruta):
    """Solo proyecta campos técnicos conocidos del TXT del instalador."""
    raw = ruta.read_text(encoding="utf-8-sig", errors="replace")
    datos = {}
    for clave, patron in {
        "app": r" +version: ([0-9.]+)",
        "servicio": r"version servicio +: ([0-9.]+)",
        "node": r"v(\d+\.\d+\.\d+)",
        "red": r"veredicto +: (ok|dns-distinto|dns-local-falla|doh-bloqueado|doh-sin-respuesta|sin-salida|algun-servidor|incompleto) +->.*",
        "modulos_con_error": r"  loadErrors: (\{.*\})",
        "proxy": r"  proxy: (\{.*\})",
    }.items():
        match = re.search("^" + patron + "$", raw, re.M)
        if not match:
            continue
        valor = match.group(1)
        if clave in ("proxy", "modulos_con_error"):
            try:
                obj = json.loads(valor)
            except ValueError:
                continue
            if not isinstance(obj, dict):
                continue
            if clave == "proxy":
                valor = {k: obj[k] for k in ("reqs", "errors", "timeouts", "badStatus", "lastStatus")
                         if type(obj.get(k)) is int}
            else:
                valor = len(obj)
        datos[clave] = valor
    if not datos:
        raise SystemExit("No se reconocieron datos del instalador.")
    print(json.dumps(datos, indent=2))


def crear(ruta, base, candidata):
    if not base.strip() or not candidata.strip() or base.strip() == candidata.strip():
        raise SystemExit("Indica dos compilaciones distintas.")
    LOCAL.mkdir(exist_ok=True)
    with ruta.open("x", encoding="utf-8-sig", newline="") as archivo:
        writer = csv.DictWriter(archivo, fieldnames=CAMPOS, delimiter=";")
        writer.writeheader()
        for perfil in PERFILES:
            for caso, criterio in CASOS.items():
                writer.writerow(dict(perfil=perfil, caso=caso, base=base.strip(),
                                     candidata=candidata.strip(), criterio=criterio))
    print(ruta)


def comparar(ruta):
    pendientes = {(p, c) for p in PERFILES for c in CASOS}
    totales = Counter()
    versiones = set()
    resultados = set()
    with ruta.open(encoding="utf-8-sig", newline="") as archivo:
        lector = csv.DictReader(archivo, delimiter=";")
        if lector.fieldnames != CAMPOS:
            raise SystemExit("Encabezado incorrecto. Usa la plantilla CSV separada por punto y coma.")
        for numero, fila in enumerate(lector, 2):
            if None in fila or None in fila.values():
                raise SystemExit(f"Fila {numero} con columnas incorrectas.")
            f = {k: v.strip() for k, v in fila.items()}
            perfil, caso = f["perfil"], f["caso"]
            if perfil not in PERFILES or caso not in CASOS:
                raise SystemExit(f"Perfil o caso desconocido en fila {numero}.")
            versiones.add((f["base"], f["candidata"]))
            if len(versiones) > 1 or not f["base"] or not f["candidata"] or f["base"] == f["candidata"]:
                raise SystemExit(f"Revisa las versiones en fila {numero}.")
            pendientes.discard((perfil, caso))
            a, b = (f[lado + "_resultado"].upper() for lado in ("antes", "ahora"))
            if not {a, b} <= {"", "OK", "FALLO", "BLOQUEADO"}:
                raise SystemExit(f"Resultado desconocido en fila {numero}.")
            estado = {("OK", "FALLO"): "REGRESIÓN", ("FALLO", "FALLO"): "PERSISTE",
                      ("FALLO", "OK"): "CORREGIDO", ("OK", "OK"): "ESTABLE"}.get((a, b), "PENDIENTE")
            if b == "FALLO" and estado == "PENDIENTE":
                estado = "FALLO SIN BASE"
            if "BLOQUEADO" in (a, b) and b != "FALLO":
                estado = "BLOQUEADO"
            if (a or b) and not all(f[k] for k in ENTORNO):
                totales["SIN CONTEXTO"] += 1
                print(f"Fila {numero} sin contexto completo")
            if b in ("OK", "FALLO"):
                resultados.add((caso, f["escenario"], b))
            totales[estado] += 1
            if estado != "ESTABLE" and (a or b):
                print(f"{estado} · fila {numero} · {perfil} {f['modelo']} · {caso} {f['escenario']}")
    totales["AUSENTE"] = len(pendientes)
    for caso, escenario, valor in sorted(resultados):
        if valor == "OK" and (caso, escenario, "FALLO") in resultados:
            print(f"Resultado desigual en candidata · {caso} {escenario}")
    print(" | ".join(f"{k} {v}" for k, v in totales.items() if v))
    if any(v for k, v in totales.items() if k not in ("ESTABLE", "CORREGIDO")):
        raise SystemExit(1)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="accion", required=True)
    sub.add_parser("historial")
    sub.add_parser("extraer").add_argument("archivo", type=Path)
    nuevo = sub.add_parser("crear")
    nuevo.add_argument("base")
    nuevo.add_argument("candidata")
    for comando in (nuevo, sub.add_parser("comparar")):
        comando.add_argument("nombre", help="Nombre local sin extensión")
    args = parser.parse_args()
    if args.accion == "historial":
        historial()
    elif args.accion == "extraer":
        extraer(args.archivo)
    else:
        if not re.fullmatch(r"[a-zA-Z0-9_-]+", args.nombre):
            parser.error("Usa letras, números, guion o guion bajo.")
        ruta = LOCAL / (args.nombre + ".csv")
        if args.accion == "crear":
            crear(ruta, args.base, args.candidata)
        else:
            comparar(ruta)
