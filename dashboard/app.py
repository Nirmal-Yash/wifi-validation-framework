import io
import os
import sys
import time
from pathlib import Path

try:
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    MATPLOTLIB_AVAILABLE = True
except ImportError:
    MATPLOTLIB_AVAILABLE = False

from flask import Flask, Response, jsonify, render_template, request, session, send_file

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from lib.config_bootstrap import load_dotenv_safe
from lib.db_helper import get_all_results, get_latest_results, get_metric_history, get_pass_rate_by_firmware, init_db
from dashboard.api_v1 import create_api_blueprint
from dashboard.query import DashboardQueryService
from lib.repositories import SQLiteDatabase, resolve_database_path
from lib.security import AuthManager
from lib.services import apply_security_headers

ROOT = Path(__file__).resolve().parent.parent
load_dotenv_safe(project_root=ROOT, warn_insecure=False)
DATABASE_PATH = resolve_database_path(project_root=ROOT)
RUNNER_HOST = "127.0.0.1"
try:
    RUNNER_PORT = int(os.getenv("NETREGRESS_PORT", "5050"))
except ValueError as exc:
    raise RuntimeError("NETREGRESS_PORT must be an integer") from exc
if not 1 <= RUNNER_PORT <= 65535:
    raise RuntimeError("NETREGRESS_PORT must be between 1 and 65535")


def render_svg_chart(pass_rates):
    width, height = 700, 320
    if not pass_rates:
        return (
            '<svg xmlns="http://www.w3.org/2000/svg" width="700" height="320">'
            '<text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" font-family="sans-serif" font-size="16" fill="#64748b">No test data available</text></svg>'
        )
    bars = []
    margin_left, margin_bottom, margin_top = 60, 50, 40
    chart_w = width - margin_left - 40
    chart_h = height - margin_top - margin_bottom
    bar_width = min(60, chart_w // max(1, len(pass_rates) * 2))
    spacing = chart_w / max(1, len(pass_rates))
    y_95 = margin_top + chart_h * 0.05
    grid = (
        f'<line x1="{margin_left}" y1="{y_95}" x2="{width-40}" y2="{y_95}" stroke="#94a3b8" stroke-dasharray="4,4"/>'
        f'<text x="{width-35}" y="{y_95+4}" font-family="sans-serif" font-size="11" fill="#64748b">95%</text>'
    )
    for index, row in enumerate(pass_rates):
        rate = round(100 * row["passed"] / row["total"], 1) if row["total"] else 0
        h = chart_h * rate / 100
        x = margin_left + index * spacing + (spacing - bar_width) / 2
        y = margin_top + chart_h - h
        color = "#15803d" if rate >= 95 else "#d97706" if rate >= 80 else "#b91c1c"
        bars.append(f'<rect x="{x}" y="{y}" width="{bar_width}" height="{h}" rx="4" fill="{color}"/>')
        bars.append(f'<text x="{x+bar_width/2}" y="{y-8}" text-anchor="middle" font-family="sans-serif" font-size="12" font-weight="bold" fill="#1e293b">{rate}%</text>')
        bars.append(f'<text x="{x+bar_width/2}" y="{margin_top+chart_h+24}" text-anchor="middle" font-family="sans-serif" font-size="12" fill="#475569">{row["firmware_version"]}</text>')
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}">'
        f'<rect width="100%" height="100%" fill="#ffffff" rx="8"/>'
        f'<text x="{width/2}" y="24" text-anchor="middle" font-family="sans-serif" font-size="15" font-weight="bold" fill="#0f172a">Test Pass Rate by Firmware Version</text>'
        f'{grid}<line x1="{margin_left}" y1="{margin_top+chart_h}" x2="{width-40}" y2="{margin_top+chart_h}" stroke="#cbd5e1"/>'
        f'{"".join(bars)}</svg>'
    )


def create_app(database_path: str | Path = DATABASE_PATH, *, auth_manager: AuthManager | None = None):
    flask_app = Flask(__name__)
    flask_app.secret_key = os.getenv("NETREGRESS_SESSION_SECRET") or os.urandom(32)
    flask_app.config.update(
        SESSION_COOKIE_NAME=os.getenv("NETREGRESS_SESSION_COOKIE_NAME","netregress_session"),
        SESSION_COOKIE_PATH="/",
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE=os.getenv("NETREGRESS_SESSION_COOKIE_SAMESITE", "Lax"),
        SESSION_COOKIE_SECURE=os.getenv("NETREGRESS_SESSION_COOKIE_SECURE","0").lower() in {"1","true","yes"},
        SESSION_REFRESH_EACH_REQUEST=True,
        SESSION_IDLE_TIMEOUT_SECONDS=int(os.getenv("NETREGRESS_SESSION_IDLE_TIMEOUT_SECONDS","1800")),
        PERMANENT_SESSION_LIFETIME=3600,
        MAX_CONTENT_LENGTH=int(os.getenv("NETREGRESS_MAX_REQUEST_BYTES","4194304")),
    )
    @flask_app.after_request
    def harden_response(response):
        response = apply_security_headers(
            response,
            no_store=request.path.startswith("/api/v1/") or bool(session.get("netregress_user")),
            hsts=bool(flask_app.config["SESSION_COOKIE_SECURE"]),
        )
        # Packaged Tauri authenticates with an explicit in-memory bearer, not
        # Flask's ambient cookie. Suppress serialization on every request in
        # this transport, including denied routes and handlers that might add
        # session fields after API authorization.
        authorization = request.headers.get("Authorization", "").strip()
        if (
            request.headers.get("Origin") == "tauri://localhost"
            and authorization.partition(" ")[0].lower() == "bearer"
        ):
            session.permanent = False
            session.modified = False
        origin = request.headers.get("Origin", "")
        allowed_origins = {
            "tauri://localhost", "http://tauri.localhost", "https://tauri.localhost",
            "http://127.0.0.1:5173", "http://localhost:5173",
        }
        if request.path.startswith("/api/v1/") and origin in allowed_origins:
            response.headers["Access-Control-Allow-Origin"] = origin
            response.headers["Access-Control-Allow-Credentials"] = "true"
            response.headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, PATCH, DELETE, OPTIONS"
            response.headers["Access-Control-Allow-Headers"] = "Content-Type, X-CSRF-Token, Idempotency-Key, Authorization"
            response.headers.add("Vary", "Origin")
        return response
    query = DashboardQueryService(SQLiteDatabase(database_path))
    auth_manager = auth_manager or AuthManager.from_env()
    flask_app.config["NETREGRESS_QUERY"] = query
    flask_app.config["NETREGRESS_AUTH"] = auth_manager
    flask_app.register_blueprint(create_api_blueprint(query, auth_manager=auth_manager))

    @flask_app.before_request
    def require_dashboard_authentication():
        if request.path.startswith("/api/v1/") or request.path == "/favicon.ico":
            return None
        if os.getenv("NETREGRESS_DISABLE_LEGACY_UI", "0").strip().lower() in {"1", "true", "yes"}:
            return jsonify({"error": {"code": "LEGACY_UI_DISABLED", "message": "Legacy dashboard routes are disabled; use /api/v1 and the React UI."}}), 410
        if not auth_manager.required:
            return None
        identity = session.get("netregress_user")
        if identity is None:
            return Response("Authentication required. Use POST /api/v1/auth/login.", status=401, mimetype="text/plain")
        if not isinstance(identity, dict):
            session.clear()
            return Response("Invalid session. Sign in again.", status=401, mimetype="text/plain")
        projects = identity.get("projects", ["*"])
        if not isinstance(projects, (list, tuple)) or tuple(projects) != ("*",):
            return Response("Project-scoped access is not supported by the legacy dashboard. Use a project-aware API client.", status=403, mimetype="text/plain")
        try:
            last_activity = float(session.get("netregress_last_activity", 0))
        except (TypeError, ValueError):
            last_activity = 0
        idle_timeout = float(flask_app.config["SESSION_IDLE_TIMEOUT_SECONDS"])
        if last_activity <= 0 or time.time() - last_activity > idle_timeout:
            session.clear()
            return Response("Session expired after inactivity. Sign in again.", status=401, mimetype="text/plain")
        # Legacy page navigation counts as direct user interaction. Legacy
        # polling endpoints under /api/ must not extend the idle session.
        if not request.path.startswith("/api/"):
            session["netregress_last_activity"] = time.time()
        return None

    @flask_app.route("/")
    def index():
        init_db()
        return render_template("index.html", results=get_latest_results(), pass_rates=get_pass_rate_by_firmware())

    @flask_app.route("/chart")
    def chart():
        init_db()
        pass_rates = get_pass_rate_by_firmware()
        if not pass_rates:
            return Response("No data", mimetype="text/plain")
        if MATPLOTLIB_AVAILABLE:
            try:
                labels = [row["firmware_version"] for row in pass_rates]
                rates = [round(100 * row["passed"] / row["total"], 1) if row["total"] else 0 for row in pass_rates]
                fig, ax = plt.subplots(figsize=(8, 4))
                colors = ["#2e7d32" if rate >= 95 else "#e65100" if rate >= 80 else "#c62828" for rate in rates]
                ax.bar(labels, rates, color=colors, edgecolor="white", width=0.5)
                ax.set_ylim(0, 110)
                ax.set_ylabel("Pass Rate (%)")
                ax.set_title("Test Pass Rate by Firmware Version")
                ax.axhline(y=95, color="#1a3c6e", linestyle="--", linewidth=1)
                for i, value in enumerate(rates):
                    ax.text(i, value + 1, f"{value}%", ha="center", fontweight="bold")
                buf = io.BytesIO()
                plt.tight_layout()
                plt.savefig(buf, format="png", dpi=120)
                plt.close(fig)
                buf.seek(0)
                return send_file(buf, mimetype="image/png")
            except Exception:
                pass
        return Response(render_svg_chart(pass_rates), mimetype="image/svg+xml")

    @flask_app.route("/regressions")
    def regressions():
        return render_template("regressions.html")

    @flask_app.route("/runs")
    def runs_page():
        return render_template("runs.html")

    @flask_app.route("/runs/<run_id>")
    def run_page(run_id):
        return render_template("run_detail.html", run_id=run_id)

    @flask_app.route("/runs/<run_id>/tests/<test_result_id>")
    def test_page(run_id, test_result_id):
        return render_template("test_detail.html", run_id=run_id, test_result_id=test_result_id)

    @flask_app.route("/performance")
    def performance_page():
        return render_template("performance.html")

    @flask_app.route("/telemetry")
    def telemetry_page():
        return render_template("telemetry.html")

    @flask_app.route("/lab-health")
    def lab_health_page():
        return render_template("lab_health.html")

    @flask_app.route("/artifacts")
    def artifacts_page():
        return render_template("artifacts.html")

    @flask_app.route("/api/results")
    def api_results():
        init_db()
        return jsonify([dict(row) for row in get_latest_results()])

    @flask_app.route("/api/pass-rates")
    def api_pass_rates():
        init_db()
        return jsonify([dict(row) for row in get_pass_rate_by_firmware()])

    @flask_app.route("/api/regressions")
    def api_regressions():
        init_db()
        from regression.diff_engine import run_diff
        return jsonify(run_diff())

    @flask_app.route("/api/metrics/<path:test_name>")
    def api_metrics(test_name):
        init_db()
        return jsonify([dict(row) for row in get_metric_history(test_name)])

    @flask_app.route("/export/csv")
    def export_csv():
        init_db()
        rows = get_all_results()
        lines = ["test_name,status,firmware_version,duration_ms,metric_value,metric_unit,timestamp,error_message"]
        for row in rows:
            error = (row["error_message"] or "").replace(",", ";").replace("\n", " ")
            lines.append(
                f"{row['test_name']},{row['status']},{row['firmware_version']},{row['duration_ms']},"
                f"{row['metric_value']},{row['metric_unit']},{row['timestamp']},{error}"
            )
        return Response(
            "\n".join(lines),
            mimetype="text/csv",
            headers={"Content-Disposition": "attachment;filename=wifi_validation_results.csv"},
        )

    @flask_app.errorhandler(500)
    def handle_internal_error(_exc):
        import secrets as _secrets
        trace_id = (request.headers.get("X-Request-Id") or "").strip()[:64] or ("trc_" + _secrets.token_hex(12))
        if request.path.startswith("/api/"):
            return jsonify({
                "error": {
                    "code": "INTERNAL_ERROR",
                    "message": "An unexpected internal error occurred.",
                    "details": {"trace_id": trace_id},
                }
            }), 500
        return Response(f"Internal server error (trace_id={trace_id})", status=500, mimetype="text/plain")

    return flask_app


app = create_app()

if __name__ == "__main__":
    init_db()
    print(f"NetRegress Runner API listening at http://{RUNNER_HOST}:{RUNNER_PORT}")
    app.run(host=RUNNER_HOST, port=RUNNER_PORT, debug=False)
