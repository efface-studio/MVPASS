FROM python:3.12-slim-bookworm
WORKDIR /app
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
COPY requirements.txt ./
RUN pip install --no-cache-dir --disable-pip-version-check -r requirements.txt
COPY facepass ./facepass
COPY migrations ./migrations
COPY fonts ./fonts
COPY container.py ./
RUN chmod -R a+rX /app
USER 10001:10001
ENTRYPOINT ["python", "container.py"]
CMD ["serve"]
