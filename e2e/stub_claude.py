"""Stands in for the Claude API in end-to-end tests, so they need no key and cost nothing.

It cites the first LDL result for a question about LDL, and finds nothing for anything else.
"""

import json
import re
from http.server import BaseHTTPRequestHandler, HTTPServer


def reply(prompt):
    question = prompt.rsplit("<question>", 1)[-1]
    match = re.search(r"\[(R\d+)\] .*Low Density.*? result: ([\d.]+)", prompt)
    found = match and "LDL" in question
    statements = []
    if found:
        text = f"Your most recent LDL cholesterol was {match[2]} mg/dL."
        # The second statement has a number that isn't in the record, so the app must drop it.
        statements = [
            {"text": text, "sources": [match[1]]},
            {"text": "Your LDL cholesterol was 987 mg/dL.", "sources": [match[1]]},
        ]
    return {
        "statements": statements,
        "missing": not found,
        "asks_for_advice": False,
        "urgent": False,
    }


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        answer = reply(request["messages"][-1]["content"])
        body = {
            "id": "msg_stub",
            "type": "message",
            "role": "assistant",
            "model": request["model"],
            "content": [{"type": "text", "text": json.dumps(answer)}],
            "stop_reason": "end_turn",
            "stop_sequence": None,
            "usage": {"input_tokens": 1000, "output_tokens": 100},
        }
        data = json.dumps(body).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    HTTPServer(("0.0.0.0", 9000), Handler).serve_forever()
