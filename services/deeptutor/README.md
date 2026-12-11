# DeepTutor service

This is a separate process from Pythagoras. Pythagoras only sends a study sheet and a question to it.

The brain is OpenAI `gpt-4o`. The key is read from `OPENAI_API_KEY`. It is not written in `setup.json`.

```powershell
$env:OPENAI_API_KEY = "<the key already used by this app>"
.\services\deeptutor\start.ps1
```

Then set `DEEPTUTOR_URL` for the Next.js app. Locally that can be `http://127.0.0.1:8001`. For the Vercel app, run `services/deeptutor/tunnel.ps1` and point `DEEPTUTOR_URL` at the `trycloudflare.com` address it prints.

Ask more calls DeepTutor's partner agent. If this machine, DeepTutor, or the tunnel is off, the button says it is not ready and does not answer by itself. Do not share the tunnel address: it can spend the OpenAI key.
