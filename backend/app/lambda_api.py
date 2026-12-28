"""Lambda entry point for the API, behind a function URL."""

from mangum import Mangum

from .main import app

# Mangum would run startup and shutdown on every request, so they are off. Models load on first use.
handler = Mangum(app, lifespan="off")
