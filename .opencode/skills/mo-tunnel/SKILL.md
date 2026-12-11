---
name: Mo Tunnel
description: Use when the user says "mở tunnel", "/mo-tunnel", or asks to restart the local DeepTutor Cloudflare tunnel and point Pythagoras Ask more at it.
---

# Mở tunnel

Restart the local DeepTutor mentor only when the current tunnel is dead. Pythagoras on Vercel calls `DEEPTUTOR_URL`. A new quick tunnel gets a new `trycloudflare.com` address, so the running Vercel deployment must be redeployed with that address. Never print the OpenAI key or the tunnel URL.

## Check first

1. Read `DEEPTUTOR_URL` from `.env.local` if it exists. Do not print it.
2. `GET http://127.0.0.1:8001/health/ready`
3. If `DEEPTUTOR_URL` is set, `GET $DEEPTUTOR_URL/health/ready`

If both return 200, stop. Say Ask more still works. Do not start a second tunnel. Do not change Vercel. Do not redeploy.

## If DeepTutor is down

Start it with the existing script. The key stays in the Excel file and the process environment.

```powershell
& "C:\Users\Dien\Desktop\adaptive_math_us\services\deeptutor\.venv\Scripts\python.exe" "C:\Users\Dien\Desktop\adaptive_math_us\services\deeptutor\run_with_excel_key.py"
```

Wait until `http://127.0.0.1:8001/health/ready` returns 200. If the Excel file or key is missing, stop and say so. Never print the key or write it into a config file.

## If the tunnel is down

Start one quick tunnel:

```powershell
& "C:\Program Files (x86)\cloudflared\cloudflared.exe" tunnel --url http://127.0.0.1:8001 --no-autoupdate --protocol http2
```

Read the new `https://*.trycloudflare.com` address from its log. If Cloudflare returns 429, stop. Do not redeploy a dead address.

Write the address only to gitignored `.env.local` as `DEEPTUTOR_URL`. Keep `DEEPTUTOR_PARTNER_ID=pythagoras-mentor`.

## Point Pythagoras at the new address

Updating the Vercel variable is not enough. Redeploy production.

```powershell
npx vercel env add DEEPTUTOR_URL --environment production --value "<new-url>" --yes --sensitive --force --project adative-math-coach
npx vercel deploy --prod --yes --project adative-math-coach --logs --env DEEPTUTOR_URL=<new-url> --env DEEPTUTOR_PARTNER_ID=pythagoras-mentor
```

Do not upload `API_KEY*.xlsx`, `services/deeptutor/.venv`, or `services/deeptutor/runtime`. `.vercelignore` already excludes them. Do not commit those files.

## Prove it

`POST https://adative-math-coach.vercel.app/api/tutor/ask` with a study sheet that contains a sentence of at least 12 characters. Accept the run only when `cited` is true and the citation is an exact span of that sheet. Otherwise say the button is not ready. Do not invent an answer.

Tell the user the app link only: https://adative-math-coach.vercel.app
Do not put the tunnel address in the reply unless the user asks for it.
