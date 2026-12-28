# One image for both Lambda functions. The API uses the default command; the worker's
# command is app.worker.handler (see infra/template.yaml).
FROM public.ecr.aws/lambda/python:3.12
COPY --from=ghcr.io/astral-sh/uv:0.9 /uv /bin/uv
WORKDIR ${LAMBDA_TASK_ROOT}

COPY pyproject.toml uv.lock ./
RUN uv export --frozen --no-dev --no-emit-project -o /tmp/requirements.txt \
 && uv pip install --system --no-cache -r /tmp/requirements.txt && rm /tmp/requirements.txt

# The models ship inside the image: only /tmp is writable on Lambda, and downloads would slow every cold start.
ENV MODEL_CACHE_DIR=/opt/models MODEL_THREADS=1
COPY app/__init__.py app/config.py app/models.py app/
RUN python -c "from app import models; models.embed_query('x'); models.reranker().score('x', ['y'])" \
 && chmod -R a+rX /opt/models
ENV HF_HUB_OFFLINE=1

COPY app app
COPY migrations migrations
CMD ["app.lambda_api.handler"]
