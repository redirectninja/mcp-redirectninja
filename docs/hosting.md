# Hosted mode: mcp.redirectninja.com

The hosted MCP server lets apps that can't run a local program (claude.ai, ChatGPT, the phone
apps) use Redirect Ninja. Users log in instead of pasting an API key.

```
AI app ──► mcp.redirectninja.com/mcp  (Lambda, this repo: checks the token's signature and audience)
   │              │
   │              └──► api.redirectninja.com/v1  (management API: checks the token again, applies its permissions)
   │
   └──► auth.redirectninja.com  (identity service: OAuth login, consent, tokens)
              └──► account.redirectninja.com/connect  (account app: the consent page)
```

How a user connects:

1. The app calls `/mcp` without a token and gets a 401 that points to
   `/.well-known/oauth-protected-resource/mcp`.
2. That names `auth.redirectninja.com` as the authorization server. The app registers itself there
   (dynamic client registration) and opens `/oauth/authorize` with PKCE.
3. The identity service sends the browser to the account app's consent page, where the user logs in
   if needed, picks one organization they own and the permission: read, or read and change.
4. The app redeems the code for an access token (ES256, 1 hour) and a refresh token (90 days,
   rotated on every use).
5. Each MCP request carries the access token. This server checks it, then calls the API with it.

Disconnecting: the user removes the app under API keys → Connected apps in the dashboard; its
refresh token stops working, and the last access token within the hour.

## One-time setup

### 1. Signing key (identity service)

```sh
openssl ecparam -name prime256v1 -genkey -noout | openssl pkcs8 -topk8 -nocrypt -out oauth-signing.pem
openssl ec -in oauth-signing.pem -pubout -out oauth-public.pem
```

Keep `oauth-signing.pem` secret, for example in the password manager next to the server's
`.env`. Only the identity service has it. The public key is safe to share.

To put a PEM in a one-line `.env` value: `awk 'NF {printf "%s\\n", $0}' oauth-public.pem`.

### 2. Identity service `.env`

```
OAUTH_SIGNING_KEY=-----BEGIN PRIVATE KEY-----\n…\n-----END PRIVATE KEY-----
OAUTH_ISSUER=https://auth.redirectninja.com
OAUTH_CONSENT_URL=https://account.redirectninja.com/connect
OAUTH_APPLICATION_ID=<Redirect Ninja's applicationId, the same as the account app's NEXT_PUBLIC_APP_ID>
OAUTH_SCOPES=redirects:read,redirects:write
OAUTH_API_AUDIENCE=https://api.redirectninja.com/v1
OAUTH_RESOURCES=https://mcp.redirectninja.com/mcp
```

`CORS_ORIGINS` must include `https://account.redirectninja.com` (it already does for the login).

### 3. Management API `.env`

```
OAUTH_PUBLIC_KEY=-----BEGIN PUBLIC KEY-----\n…\n-----END PUBLIC KEY-----
OAUTH_ISSUER=https://auth.redirectninja.com
OAUTH_API_AUDIENCE=https://api.redirectninja.com/v1
```

### 4. Certificate (ACM, renews itself)

In AWS Certificate Manager, in the region you deploy to: request a public certificate for
`mcp.redirectninja.com` with DNS validation. Add the CNAME record ACM shows in Cloudflare
(proxy off) and leave it there: ACM renews the certificate automatically for as long as the
record exists. Note the certificate's ARN.

### 5. Deploy the Lambda (AWS SAM)

Needs the AWS CLI and SAM CLI (`brew install awscli aws-sam-cli`), logged in to the AWS account.

```sh
npm run bundle:lambda
sam deploy --template-file infra/template.yaml --stack-name redirectninja-mcp --resolve-s3 \
  --capabilities CAPABILITY_IAM --region <region> \
  --parameter-overrides \
    "CertificateArn=<ARN from step 4>" \
    "OAuthPublicKey=\"$(awk 'NF {printf "%s\\n", $0}' oauth-public.pem)\""
```

The inner quotes around the key matter: SAM splits parameter values at spaces, and without them
the Lambda gets only `-----BEGIN` and refuses every token (`"spki" must be SPKI formatted string`
in its log).

The production public key can also be taken from the identity service, which guarantees it is
the one that signs the tokens:

```sh
curl -s https://auth.redirectninja.com/.well-known/jwks.json | node -e '
  const k = JSON.parse(require("fs").readFileSync(0)).keys[0];
  process.stdout.write(require("crypto").createPublicKey({ key: k, format: "jwk" }).export({ type: "spki", format: "pem" }));
' > oauth-public.pem
```

The output `DnsTarget` is the API Gateway domain to point to.

### 6. DNS

In Cloudflare: `mcp` CNAME `<DnsTarget>`, **proxy off** (grey cloud), so visitors get the ACM
certificate directly.

### 7. Check

The Lambda logs one line per request (method, path, status, MCP call, and why a token was
refused; never the token): `aws logs tail /aws/lambda/<function name> --region <region> --since 15m`.

```sh
curl https://mcp.redirectninja.com/.well-known/oauth-protected-resource/mcp
curl https://auth.redirectninja.com/.well-known/oauth-authorization-server
curl -i -X POST https://mcp.redirectninja.com/mcp   # 401 with WWW-Authenticate
# The one thing allowed without a token: the tool list (for directories). 200 with the tools.
curl -s -X POST https://mcp.redirectninja.com/mcp -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

Then add `https://mcp.redirectninja.com/mcp` as a custom connector in claude.ai and connect.

## Updating

From an up-to-date, clean `main`:

```sh
npm run deploy:lambda
```

`scripts/deploy-lambda.sh` bundles and runs `sam deploy` with the stack's own settings: the
certificate ARN, domain, issuer and API URL are read from the deployed stack, and the OAuth public
key from `https://auth.redirectninja.com/.well-known/jwks.json`. Nothing secret is stored in the
repo. SAM shows the change set and asks before deploying. `AWS_REGION` (default eu-west-1) and
`STACK` (default redirectninja-mcp) override the defaults.

## Run it locally

With the identity service on :3010 and the management API on :4000, both with the OAuth settings
above (local URLs instead of the production ones):

```sh
MCP_RESOURCE_URL=http://localhost:8787/mcp OAUTH_ISSUER=http://localhost:3010 \
OAUTH_PUBLIC_KEY="$(cat oauth-public.pem)" REDIRECTNINJA_API_URL=http://localhost:4000/v1 \
npm run serve
```

Then connect with the MCP Inspector (`npx @modelcontextprotocol/inspector`), transport
Streamable HTTP, URL `http://localhost:8787/mcp`.
