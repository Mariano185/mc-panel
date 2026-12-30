# Una máquina limpia con systemd, para instalar de verdad sin tocar la de quien prueba.
FROM node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214
RUN apt-get update && apt-get install -y --no-install-recommends dbus iproute2 kmod libpam-systemd procps systemd systemd-sysv && rm -rf /var/lib/apt/lists/*
# Que se apague como al apretar el botón, y no cortándola.
STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
