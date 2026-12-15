"""A Codex statusline provider using newline-delimited MCP over stdio."""

import json
import re
import sys
import time
from pathlib import Path

from review_character_counts import JsonlFollower, configured_log_path


URI = "ui://corrective-feedback/footer"
TOOL = {
    "name": "statusline",
    "title": "Corrective feedback",
    "description": "Render the local corrective feedback footer for Codex.",
    "inputSchema": {"type": "object", "properties": {}},
    "_meta": {
        "openai/ui": {"entrypoints": [{"type": "statusline", "resourceUri": URI}]}
    },
}


class Feedback:
    """Follow only the feedback log. Keep the latest result separate for each thread."""

    def __init__(self):
        self.log = None
        self.latest = {}

    def read(self, thread_id):
        if not thread_id:
            return []
        try:
            path = configured_log_path("codex")
            if self.log is None or self.log.path != path:
                self.log = JsonlFollower(path)
                self.latest.clear()
            reset, records = self.log.poll()
        except (OSError, ValueError):
            self.log = None
            self.latest.clear()
            return []
        if reset:
            self.latest.clear()
        for record in records:
            if not isinstance(record, dict) or record.get("host") != "codex":
                continue
            key = record.get("sessionId")
            items = record.get("corrections")
            if isinstance(key, str) and isinstance(items, list):
                self.latest[key] = (items, time.monotonic())
        items, start = self.latest.get(thread_id, ([], 0))
        if not items:
            return []
        # The Codex footer shows two rows. Rotate through longer reviews.
        index = int((time.monotonic() - start) // 8) % len(items)
        return items[index], index, len(items)


feedback = Feedback()


def text(value, color):
    # Treat logged excerpts as untrusted terminal text and bound the UI payload.
    value = re.sub(r"[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]", " ", value)
    return {"type": "text", "props": {"color": color, "maxLines": 1}, "children": [value[:400]]}


def render(state):
    thread = state.get("thread", {})
    model = thread.get("model", {})
    usage = thread.get("usage", {})
    context = usage.get("context", {})
    total = usage.get("total") or {}
    cwd = thread.get("workspace", {}).get("cwd", "")
    name = model.get("display_name") or "Codex"
    effort = model.get("reasoning_level")
    fields = {
        "model": (name, "status-model"),
        "model-with-reasoning": (f"{name} {effort}" if effort else name, "status-model"),
        "current-dir": (Path(cwd).name or cwd, "status-path"),
        "context-used": (f"{context['used_percentage']}% used" if "used_percentage" in context else "", "status-usage"),
    }
    for key, tokens, label in (
        ("used-tokens", context.get("used_tokens"), "tokens"),
        ("total-input-tokens", total.get("total_input_tokens"), "in"),
        ("total-output-tokens", total.get("output_tokens"), "out"),
    ):
        if tokens is not None:
            fields[key] = (f"{tokens:,} {label}", "status-usage")
    selected = state.get("config", {}).get("statusline_items", [])
    status = [text(*fields[key]) for key in selected if key in fields and fields[key][0]]
    children = []
    hide = "--hide-in-raw" in sys.argv and state.get("app", {}).get("display_mode") == "raw"
    current = None if hide else feedback.read(thread.get("id"))
    if current:
        item, index, count = current
        if isinstance(item, dict):
            label = "Suggestion" if item.get("kind") == "suggestion" else "Correction"
            if count > 1:
                label += f" {index + 1}/{count}"
            original, corrected = item.get("original"), item.get("corrected")
            explanation = item.get("explanation")
            if all(isinstance(v, str) for v in (original, corrected, explanation)):
                children.append(text(f"{label}: “{original[:140]}” → “{corrected[:140]}”", "#5599ff"))
                status.insert(0, text(explanation, "#5599ff"))
    children.append({"type": "row", "props": {"gap": 2, "rowGap": 0, "wrap": "wrap"},
                     "children": status or [text(name, "status-model")]})
    return {"type": "col", "props": {"gap": 0}, "children": children}


def respond(method, params):
    if method == "initialize":
        return {
            "protocolVersion": "2025-06-18",
            "capabilities": {"tools": {}, "resources": {}},
            "serverInfo": {"name": "corrective-feedback", "version": "1.0"},
        }
    if method == "ping":
        return {}
    if method == "tools/list":
        return {"tools": [TOOL]}
    if method == "tools/call":
        if params.get("name") != TOOL["name"]:
            raise ValueError("Unknown tool name")
        return {
            "content": [{"type": "text", "text": f"The statusline resource is {URI}."}]
        }
    if method == "resources/list":
        return {
            "resources": [
                {"name": "footer", "uri": URI, "mimeType": "application/json"}
            ]
        }
    if method == "resources/templates/list":
        return {"resourceTemplates": []}
    if method == "resources/read":
        if params.get("uri") != URI:
            raise ValueError("Unknown resource URI")
        state = params.get("_meta", {}).get("com.openai/codex-statusline-state", {})
        return {
            "contents": [
                {
                    "uri": URI,
                    "mimeType": "application/json",
                    "text": json.dumps(render(state), ensure_ascii=False),
                }
            ]
        }
    raise KeyError(method)


def main():
    for line in sys.stdin.buffer:
        reply = {"jsonrpc": "2.0", "id": None}
        try:
            request = json.loads(line)
            if not isinstance(request, dict) or not isinstance(
                request.get("method"), str
            ):
                reply["error"] = {"code": -32600, "message": "Invalid request"}
            elif "id" not in request:
                continue
            else:
                reply["id"] = request["id"]
                reply["result"] = respond(request["method"], request.get("params", {}))
        except json.JSONDecodeError:
            reply["error"] = {"code": -32700, "message": "Parse error"}
        except KeyError:
            reply["error"] = {"code": -32601, "message": "Method not found"}
        except (TypeError, ValueError, AttributeError):
            reply["error"] = {"code": -32602, "message": "Invalid parameters"}
        print(json.dumps(reply), flush=True)


if __name__ == "__main__":
    main()
