#!/usr/bin/env python3
"""On-Sprite entrypoint for the scoped Seeps loop. No LLM or provider key required."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import uuid

ROOT = Path(__file__).resolve().parent.parent


def run(*args):
    subprocess.run(["swamp", *args], cwd=ROOT, check=True, timeout=180)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("prompt", nargs="?", default="Compost this repo. Grow something we can breakfast on in the morning.")
    parser.add_argument("answer_args", nargs="*")
    parser.add_argument("--question-timeout", type=int, default=15, choices=range(1, 61), metavar="1..60")
    args = parser.parse_args()
    if args.prompt == "answer":
        if len(args.answer_args) != 2:
            parser.error("answer requires QUESTION_ID and 'material description'")
        question_id, answer = args.answer_args
        question_id = str(uuid.UUID(question_id))
        if not answer.strip() or len(answer) > 2000:
            parser.error("answer must contain 1..2000 characters")
        directory = ROOT / ".seeps-answers"
        question = json.loads((directory / f"{question_id}.json").read_text())
        if time.time() * 1000 >= question["deadline"]:
            parser.error("question deadline expired; no answer recorded")
        with (directory / f"{question_id}.txt").open("x", encoding="utf-8") as target:
            target.write(answer)
        print("Context recorded. This does not authorize a public write.")
        return
    if args.answer_args:
        parser.error("quote the prompt as one argument")
    if sys.platform != "linux" or not Path("/.sprite/api.sock").exists():
        parser.error("run this entrypoint inside the configured demo Sprite")
    import fcntl
    os.environ["PATH"] = str(ROOT / "bin") + os.pathsep + os.environ.get("PATH", "")
    with (ROOT / ".seeps-loop.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            parser.error("another Seeps loop owns this workspace; try after it finishes")
        run("workflow", "validate", "seeps-compost")
        run("workflow", "run", "seeps-compost", "--input", json.dumps({
            "prompt": args.prompt, "questionTimeoutSeconds": args.question_timeout,
        }), "--json")
        run("data", "query", 'model("seeps-compost") && name == "scan"', "--select", "content", "--json")
        run("data", "query", 'model("seeps-beads") && specName == "issue"', "--select", "content", "--json")


if __name__ == "__main__":
    try:
        main()
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired, OSError, ValueError) as error:
        print(f"Seeps stopped: {error}", file=sys.stderr)
        sys.exit(1)
