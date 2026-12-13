# MultiAPI

Proxy de IA hecho con [Bun](https://bun.sh). Te da **una sola API** que rota entre varios proveedores con capa gratuita (Groq, Cerebras, Gemini, OpenRouter y SambaNova). Si uno falla o se queda sin cuota, pasa solo al siguiente. Además genera imágenes, crea automatizaciones tipo n8n y trae un panel web para gestionar llaves.

## Qué hace

- **Rotación con respaldo automático:** cada petición va al siguiente proveedor configurado. Si ese proveedor falla antes de responder, se prueba el siguiente.
- **Compatible con OpenAI:** `POST /v1/chat/completions` funciona con cualquier SDK o herramienta de OpenAI. Solo cambias la `baseURL`.
- **Streaming** en todas las rutas de chat.
- **Imágenes** con Pollinations: escribe `/img un gato astronauta`.
- **Workflows:** editor visual y motor de pasos `llm`, `image`, `http_request`, `delay` y `code`.
- **Llaves propias** (`sk-multi-...`) con contador de uso y límite de peticiones por minuto.

## Instalación

```bash
bun install
cp .env.example .env   # pon ADMIN_SECRET y al menos una API key
bun run dev            # http://localhost:3000
```

Abre `http://localhost:3000` y entra con tu `ADMIN_SECRET`. Ve a **Mis Llaves**, crea una y úsala.

## Uso

### Endpoint compatible con OpenAI

```ts
import OpenAI from 'openai';

const client = new OpenAI({ baseURL: 'http://localhost:3000/v1', apiKey: 'sk-multi-...' });
const res = await client.chat.completions.create({
  model: 'auto', // o "groq", "cerebras", "gemini", "openrouter", "sambanova"
  messages: [{ role: 'user', content: 'Hola' }],
});
```

`GET /v1/models` lista los proveedores activos.

### Endpoint simple (texto en streaming)

```bash
curl -N http://localhost:3000/chat \
  -H "Authorization: Bearer sk-multi-..." \
  -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"user","content":"Hola"}]}'
```

La respuesta trae dos cabeceras: `X-Provider` (qué proveedor respondió) y `X-Service-Name` (`ai-chat`, `image` o `workflow-generator`).

### Rutas

| Ruta | Acceso | Para qué |
| --- | --- | --- |
| `GET /health` | pública | Estado y proveedores configurados (no muestra secretos) |
| `POST /chat`, `POST /api/chat` | API key | Chat en streaming (texto plano) |
| `POST /v1/chat/completions` | API key | Chat compatible con OpenAI (`stream` opcional) |
| `GET /v1/models` | API key | Modelos disponibles |
| `GET/POST /api/keys`, `DELETE /api/keys/:id` | `X-Admin-Secret` | Gestión de llaves |
| `GET/POST /api/workflows`, `DELETE /api/workflows/:id` | `X-Admin-Secret` | Workflows guardados |
| `POST /api/workflows/:id/run`, `POST /api/workflows/execute-direct` | `X-Admin-Secret` | Ejecutar workflows |

## Configuración

Todo se configura en `.env` (mira `.env.example`).

| Variable | Por defecto | Notas |
| --- | --- | --- |
| `ADMIN_SECRET` | vacío | Obligatorio para el panel, las llaves y los workflows. Mínimo 12 caracteres. |
| `GROQ_API_KEY`, `CEREBRAS_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `SAMBANOVA_API_KEY` | vacío | Los proveedores sin llave se saltan. |
| `*_MODEL` | ver `lib/config.ts` (gpt-oss-120b, gemini-2.5-flash, openrouter/free) | Cambia el modelo de cada proveedor sin tocar código. |
| `ALLOWED_ORIGINS` | `*` | Orígenes permitidos por CORS, separados por coma. |
| `RATE_LIMIT_PER_MINUTE` | `30` | Peticiones por minuto por llave. |
| `ENABLE_CODE_STEPS` | `false` | Los pasos `code` ejecutan JavaScript **en el servidor**. |
| `ALLOW_PRIVATE_HTTP` | `false` | Deja que los pasos HTTP llamen a IPs locales o privadas. |
| `DATABASE_PATH` | `database.sqlite` | Archivo SQLite. |

## Seguridad

- Sin un `ADMIN_SECRET` fuerte, las rutas de administración quedan **apagadas**. Antes, cualquiera podía crear y borrar llaves.
- El secreto se compara en tiempo constante.
- Las llaves se generan con 256 bits aleatorios.
- Los pasos `code` vienen apagados y los pasos HTTP no pueden llamar a la red interna (protección SSRF, también en redirecciones).
- Los archivos estáticos solo se sirven desde `public/`. No se puede salir de esa carpeta ni leer archivos ocultos.
- El panel escapa todo lo que llega de la IA o de la base de datos antes de mostrarlo.
- Cada llave tiene su límite de peticiones por minuto, y el tamaño del cuerpo y de los mensajes está acotado.

## Desarrollo

```bash
bun test            # pruebas
bun run typecheck   # TypeScript
```

Estructura:

```
index.ts                 arranque del servidor
app.ts                   rutas y validación
lib/config.ts            configuración desde .env
lib/router.ts            rotación y respaldo entre proveedores
lib/security.ts          auth, SSRF, rate limit, rutas estáticas
services/                proveedores, imágenes y motor de workflows
public/                  panel web
test/                    pruebas (bun test)
scripts/create_flow.ts   ejemplo manual de workflow
```

## Despliegue

`nixpacks.toml` funciona en Railway y Nixpacks. Define las variables de `.env` en la plataforma. Para que las llaves sobrevivan a los despliegues, monta un volumen y apunta `DATABASE_PATH` a él.
