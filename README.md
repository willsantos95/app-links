# Link Redirector App V2

Versão 2 do encurtador e redirecionador de links com painel web administrativo, rastreamento de cliques e PostgreSQL.

## Novidades da versão 2

- Painel web em `/admin`
- Cadastro de links pelo navegador
- Filtros por texto, status e período
- Exclusão de links
- Ativar/desativar links
- Histórico de cliques por link
- Registro de IP, user-agent e referer
- Cards de resumo com total de links e cliques

## Estrutura

- `server.js` -> aplicação principal
- `public/admin.html` -> painel web
- `public/styles.css` -> estilo do painel
- `public/app.js` -> lógica do frontend
- `init.sql` -> criação das tabelas no PostgreSQL
- `.env.example` -> variáveis de ambiente
- `Dockerfile` -> deploy no Easypanel/VPS

## Variáveis de ambiente

Copie `.env.example` para `.env` e ajuste:

```env
PORT=3000
BASE_URL=https://go.seudominio.com
DB_HOST=postgres
DB_PORT=5432
DB_NAME=linksdb
DB_USER=postgres
DB_PASSWORD=suasenha
DB_SSL=false
ADMIN_KEY=troque-essa-chave
```

## Instalação local

```bash
npm install
npm start
```

## Banco de dados

Execute o `init.sql` no PostgreSQL.

## Endpoints

### Público

- `GET /health`
- `POST /shorten`
- `GET /:code`
- `GET /admin`

### Administrativos

Essas rotas exigem a header `x-admin-key` com o valor de `ADMIN_KEY`.

- `GET /links`
- `GET /stats/summary`
- `PATCH /links/:code/toggle`
- `DELETE /links/:code`
- `GET /links/:code/clicks`

## Exemplo de criação de link

```http
POST /shorten
Content-Type: application/json
```

```json
{
  "url": "https://produto.com/meu-link-de-afiliado",
  "customCode": "oferta-tv"
}
```

## Painel web

Acesse:

```text
https://go.seudominio.com/admin
```

Digite a `ADMIN_KEY` no topo do painel para carregar os dados administrativos.

## Deploy na VPS / Easypanel

1. Suba os arquivos para um repositório GitHub.
2. Crie um serviço PostgreSQL na VPS/Easypanel.
3. Rode o `init.sql` no banco.
4. Crie um App Service apontando para o repositório.
5. Configure as variáveis de ambiente.
6. Defina a porta 3000 no serviço.
7. Aponte o domínio ou subdomínio para a VPS.
8. Adicione o domínio no serviço.

## Exemplo de uso com n8n

No node HTTP Request:

- Method: `POST`
- URL: `https://go.seudominio.com/shorten`
- Body:

```json
{
  "url": "{{ $json.link_afiliado }}"
}
```

Depois use `data.short_url` no node que envia a mensagem.
