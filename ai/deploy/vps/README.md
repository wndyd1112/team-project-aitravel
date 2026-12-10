# VPS deployment preparation

These files run the FastAPI AI service in Docker behind Caddy. Caddy obtains and renews HTTPS certificates for `AI_DOMAIN`; the app itself is not exposed directly on the public network.

## Before deploying

1. Create an Ubuntu VPS with a stable public IPv4 address.
2. Point a domain's DNS `A` record (the `AI_DOMAIN` value below) to that IPv4 address.
3. Allow inbound TCP ports 22, 80, and 443 in the VPS firewall/provider firewall. Keep port 8000 closed to the public.
4. Install Docker Engine and the Docker Compose plugin on the VPS.
5. Copy `.env.example` to `.env` on the VPS and replace every placeholder. Never commit or send the real `.env` file.
   - `AI_SERVICE_API_KEY` must match the Bearer token configured by the backend.
   - `NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET`, and `ODSAY_API_KEY` are the AI service's provider credentials.
   - Register the VPS's stable public IP with ODsay if the issued key is restricted by source IP.

## Start the service

From the `ai` directory on the VPS:

```sh
docker compose --env-file .env -f deploy/vps/compose.yaml up -d --build
```

Check startup:

```sh
docker compose --env-file .env -f deploy/vps/compose.yaml ps
docker compose --env-file .env -f deploy/vps/compose.yaml logs --tail=100 ai caddy
```

The public API base URL will be `https://<AI_DOMAIN>`. The health endpoint `/` is public. API routes under `/api/` require `Authorization: Bearer <AI_SERVICE_API_KEY>`.

## Connect the backend

Set the backend's AI service base URL to `https://<AI_DOMAIN>` and set its Bearer token to the same `AI_SERVICE_API_KEY`. Confirm the exact backend environment-variable names with the backend code before changing its deployment settings. Keep the Render AI service available until the VPS endpoint and backend integration have both been verified.
