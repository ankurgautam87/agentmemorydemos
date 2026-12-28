FROM node:24-alpine AS frontend
WORKDIR /demo
COPY package.json package-lock.json ./
RUN npm ci --no-fund --no-audit
COPY frontend/ frontend/
COPY web/index.html web/style.css web/mark.svg web/
RUN npm run build

FROM nginx:1.30-alpine AS proxy
COPY --from=frontend /demo/web /demo/web
COPY nginx.conf.in /tmp/template.conf
RUN mkdir -p /demo/logs && sed -e 's|@ROOT@|/demo/web|g' -e 's|@LISTEN@|8080|g' \
    -e 's|@AGENT1@|agent1:8000|g' -e 's|@AGENT2@|agent2:8000|g' -e 's|@AGENT3@|agent3:8000|g' \
    /tmp/template.conf > /demo/nginx.conf
ENTRYPOINT ["nginx","-p","/demo/","-c","/demo/nginx.conf"]

FROM python:3.14-slim AS worker
WORKDIR /demo
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY setup_embeddings.py ./
RUN python setup_embeddings.py
COPY api.py store.py customer_service.py assistant.py guardrails.py learner.py rag.py schema.sql ./
COPY skills/ skills/
RUN mkdir -p /vectors && chown 10001:10001 /vectors
USER 10001
CMD ["python","-m","uvicorn","api:app","--host","0.0.0.0","--port","8000","--no-access-log"]
