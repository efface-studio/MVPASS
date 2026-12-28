FROM caddy:2-alpine
# Only the unprivileged internal port 8080 is used.
RUN if getcap /usr/bin/caddy | grep -q cap_net_bind_service; then setcap -r /usr/bin/caddy; fi
COPY --from=web_release /app/.next/recovery/ /srv/recovery/
COPY --chmod=444 Caddyfile /etc/caddy/Caddyfile
USER 10001:10001
