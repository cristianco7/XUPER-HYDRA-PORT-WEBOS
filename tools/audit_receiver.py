"""Receptor opcional en el servidor del desarrollador. Python 3.9+, sin dependencias."""
import argparse
import json
import re
import sqlite3
from collections import Counter, defaultdict
from contextlib import closing
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

DIR = Path(__file__).resolve().parents[1] / "auditorias-locales"
DB = DIR / "informes.sqlite"
EVENT = re.compile(
    r"(?:app|normal|live|fluido)/(?:-|mp4|ts)/"
    r"(?:apertura|inicio|espera|sin_avance|posible_sin_imagen|inicio_lento|descartados|"
    r"fluido_timeout|fluido_salida|javascript|promesa|luna_denegado|luna_metodo|"
    r"servicio_timeout|servicio_error|servicio_excepcion|catalogo_error|sesion_error|fuente_error|"
    r"modulos_error|ffmpeg_error|red_aviso|hls_aviso|cdn_(?:errors|timeouts|badStatus)|"
    r"video_error_[0-9]|ms_(?:resolveSmooth|resolveLive|resolve|home|ping|reproduccion)_(?:rapido|medio|lento))"
)


def accept(data):
    if type(data) is not dict or set(data) != {"version", "os", "panel", "avc", "hevc", "counts"}:
        return False
    counts = data["counts"]
    return (isinstance(data["version"], str) and re.fullmatch(r"[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,5}", data["version"])
            and isinstance(data["os"], str) and re.fullmatch(r"\?|[0-9]{1,2}(?:\.[0-9]{1,2})?", data["os"])
            and data["panel"] in ("HD", "FHD", "UHD")
            and type(data["avc"]) is bool and type(data["hevc"]) is bool
            and type(counts) is dict and counts
            and all(EVENT.fullmatch(k) and type(v) is int and 1 <= v <= 120 for k, v in counts.items())
            and sum(counts.values()) <= 120)


def database():
    DIR.mkdir(exist_ok=True)
    db = sqlite3.connect(DB)
    db.execute("CREATE TABLE IF NOT EXISTS reports(day TEXT, version TEXT, profile TEXT, counts TEXT)")
    with db:
        db.execute("DELETE FROM reports WHERE day < date('now','-29 days')")
    return db


class Receiver(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        if self.path != "/v1/audit":
            return self.send_error(404)
        self.connection.settimeout(5)
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 8192 or "Transfer-Encoding" in self.headers:
                return self.send_error(413)
            data = json.loads(self.rfile.read(length).decode("utf8"))
            if not accept(data):
                return self.send_error(400)
        except (ValueError, RecursionError, TimeoutError):
            return self.send_error(400)
        profile = "{} · {} · AVC {} · HEVC {}".format(
            data["os"], data["panel"], int(data["avc"]), int(data["hevc"]))
        with closing(database()) as db, db:
            db.execute("INSERT INTO reports VALUES(date('now'),?,?,?)",
                       (data["version"], profile, json.dumps(data["counts"])))
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()


def dashboard(base, candidate):
    totals = Counter()
    hits = defaultdict(Counter)
    with closing(database()) as db:
        for version, profile, counts in db.execute(
                "SELECT version, profile, counts FROM reports WHERE version IN (?,?)", (base, candidate)):
            totals[profile, version] += 1
            for event in json.loads(counts):
                hits[profile, event][version] += 1
    html = ["""<!doctype html><html lang="es"><meta charset="utf-8">
    <title>Compatibilidad XuperTV</title><style>
    body{background:#111620;color:#edf2fe;font:16px system-ui;margin:4vw}
    table{border-collapse:collapse;width:100%}td,th{text-align:left;padding:12px;border-bottom:1px solid #354155}
    th{position:sticky;top:0;background:#213047} .up{color:#ffbc76} .down{color:#68dec2}
    </style><h1>Compatibilidad de XuperTV</h1>
    <p>Últimos 30 días UTC · Informes voluntarios con el evento / informes del perfil.
    La diferencia se expresa en puntos porcentuales. Un aumento de actividad no implica un fallo.</p>
    <p>AVC y HEVC indican soporte declarado. 0 significa sin confirmación.</p>"""]
    html.append(f"<table><tr><th>webOS y pantalla<th>Modo / formato / evento<th>{base}<th>{candidate}<th>Diferencia</tr>")
    for (profile, event), values in sorted(hits.items()):
        html.append(f"<tr><td>{profile}<td>{event}")
        rates = []
        for version in (base, candidate):
            n = totals[profile, version]
            rate = values[version] * 100 / n if n else None
            rates.append(rate)
            html.append(f"<td>{values[version]}/{n} · {rate:.1f}%" if n else "<td>Sin muestra")
        if None in rates:
            html.append("<td>Sin comparación")
        else:
            delta = rates[1] - rates[0]
            color = "up" if delta > 0 else "down" if delta < 0 else ""
            html.append(f"<td class='{color}'>{delta:+.1f} pp")
        html.append("</tr>")
    html.append("</table>" if hits else "</table><p>Sin informes para estas versiones.</p>")
    out = DIR / "panel.html"
    out.write_text("\n".join(html), encoding="utf8")
    print(out)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    sub = cli.add_subparsers(dest="action", required=True)
    sub.add_parser("servir")
    compare = sub.add_parser("panel")
    compare.add_argument("base")
    compare.add_argument("candidata")
    args = cli.parse_args()
    if args.action == "servir":
        with HTTPServer(("127.0.0.1", 8920), Receiver) as server:
            server.serve_forever()
    else:
        if not all(re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", v) for v in (args.base, args.candidata)):
            cli.error("Se esperan dos versiones numéricas X.Y.Z")
        dashboard(args.base, args.candidata)
