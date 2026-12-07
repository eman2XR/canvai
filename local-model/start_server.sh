#!/bin/zsh
# Starts the local sketch model server for Canvai's Live mode on http://127.0.0.1:8766. Run in your own Terminal.
cd "$(dirname "$0")"
exec .venv/bin/python -W ignore server.py "$@"
