import uuid

from flask import Flask, request, jsonify, send_from_directory

from tools import TOOL_DECLARATIONS
from gemini_runner import run_function_calling_loop

app = Flask(__name__, static_folder="static", static_url_path="/static")

# In-memory session store: session_id -> {contents, step_count}
sessions: dict[str, dict] = {}


@app.route("/")
def index():
    return send_from_directory("static", "index.html")


@app.route("/api/run", methods=["POST"])
def api_run():
    data = request.get_json()
    prompt = data.get("prompt", "").strip()
    if not prompt:
        return jsonify({"error": "No prompt provided"}), 400

    session_id = data.get("session_id")

    # Load or create session
    if session_id and session_id in sessions:
        session = sessions[session_id]
    else:
        session_id = uuid.uuid4().hex
        session = {"contents": None, "step_count": 0}
        sessions[session_id] = session

    try:
        new_steps, updated_contents = run_function_calling_loop(
            prompt,
            contents=session["contents"],
            step_offset=session["step_count"],
        )
        session["contents"] = updated_contents
        session["step_count"] += len(new_steps)

        return jsonify({
            "session_id": session_id,
            "steps": new_steps,
            "total_steps": session["step_count"],
        })
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@app.route("/api/reset", methods=["POST"])
def api_reset():
    data = request.get_json() or {}
    session_id = data.get("session_id")
    if session_id and session_id in sessions:
        del sessions[session_id]
    return jsonify({"ok": True})


@app.route("/api/tools", methods=["GET"])
def api_tools():
    return jsonify({"tools": TOOL_DECLARATIONS})


if __name__ == "__main__":
    app.run(debug=True, port=5001)
