FROM python:3.12-slim-bookworm AS receiver
RUN apt-get update -qq && \
    apt-get install -y --no-install-recommends squeezelite libopus0 && \
    rm -rf /var/lib/apt/lists/* && \
    mkdir /run/spinroom && chown 1000:1000 /run/spinroom
FROM receiver
WORKDIR /app
COPY --chmod=0444 receiver.py ./receiver.py
ENV OMP_NUM_THREADS=1
USER 1000:1000
ENTRYPOINT ["python3","-I","-B","/app/receiver.py"]
