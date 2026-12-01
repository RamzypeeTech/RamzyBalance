FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    VIRTUAL_ENV=/app/.venv \
    PATH="/app/.venv/bin:$PATH"

WORKDIR /app

# Keep every dependency, including the PostgreSQL driver, inside the app's runtime venv.
RUN python -m venv /app/.venv
COPY requirements.txt /app/requirements.txt
RUN /app/.venv/bin/python -m pip install --no-cache-dir --upgrade pip \
    && /app/.venv/bin/python -m pip install --no-cache-dir -r /app/requirements.txt \
    && /app/.venv/bin/python -c "import psycopg; print('psycopg', psycopg.__version__)"

COPY . /app

# Collect with production settings so WhiteNoise's compressed static storage is active.
RUN DEBUG=False \
    DJANGO_SECRET_KEY=container-build-static-check-only \
    /app/.venv/bin/python manage.py collectstatic --noinput \
    && test -f /app/staticfiles/css/main.css \
    && test -f /app/staticfiles/css/public-site.css \
    && test -f /app/staticfiles/css/variables.css \
    && test -f /app/staticfiles/js/theme.js \
    && test -f /app/staticfiles/assets/images/logo.svg \
    && test -f /app/staticfiles/assets/icons/favicon.svg

EXPOSE 8000

# Use the same app venv for the web server and all Django management commands.
CMD ["sh", "-c", "exec /app/.venv/bin/gunicorn book_keeping.wsgi:application --bind 0.0.0.0:${PORT:-8000} --workers ${WEB_CONCURRENCY:-2}"]
