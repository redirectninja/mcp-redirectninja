#!/usr/bin/env bash
# Deploys the hosted MCP server (mcp.redirectninja.com) to AWS Lambda from main.
#
# Nothing secret is stored here: the certificate ARN, domain, issuer and API URL are read from
# the stack as deployed, and the OAuth public key from the identity service's JWKS, which is
# the key that signs the tokens. Needs the AWS CLI and SAM CLI, logged in to the AWS account.
#
#   npm run deploy:lambda
#
# Environment: AWS_REGION (default eu-west-1), STACK (default redirectninja-mcp),
# SKIP_GIT_CHECK=1 to deploy something other than an up-to-date, clean main.
# Keep it to bash 3.2 (macOS's /bin/bash) and ASCII: 3.2 reads a byte such as the first of
# "…" right after $NAME as part of the name.
set -euo pipefail

REGION="${AWS_REGION:-eu-west-1}"
STACK="${STACK:-redirectninja-mcp}"
JWKS_URL="https://auth.redirectninja.com/.well-known/jwks.json"

cd "$(dirname "$0")/.."

if [[ "${SKIP_GIT_CHECK:-}" != "1" ]]; then
    git fetch -q origin main
    branch="$(git branch --show-current)"
    [[ "$branch" == "main" ]] || { echo "On $branch, not main. Deploy what is released: git checkout main && git pull." >&2; exit 1; }
    [[ -z "$(git status --porcelain)" ]] || { echo "Uncommitted changes; commit or stash them first." >&2; exit 1; }
    [[ "$(git rev-parse HEAD)" == "$(git rev-parse origin/main)" ]] || { echo "main isn't the same as origin/main; git pull first." >&2; exit 1; }
fi

param() {
    aws cloudformation describe-stacks --stack-name "$STACK" --region "$REGION" \
        --query "Stacks[0].Parameters[?ParameterKey=='$1'].ParameterValue | [0]" --output text
}

echo "Reading the live settings of ${STACK} in ${REGION}..."
CERT_ARN="$(param CertificateArn)"
DOMAIN="$(param DomainName)"
ISSUER="$(param OAuthIssuer)"
API_URL="$(param ApiUrl)"
DEPLOYED_KEY="$(param OAuthPublicKey)"
for v in CERT_ARN DOMAIN ISSUER API_URL; do
    [[ -n "${!v}" && "${!v}" != "None" ]] || { echo "Couldn't read $v from the stack." >&2; exit 1; }
done

# The signing key as one line with \n after each line, as the template wants it (and as the
# awk command in docs/hosting.md writes it, so an unchanged key deploys no change).
KEY="$(curl -sf "$JWKS_URL" | node -e '
    const k = JSON.parse(require("fs").readFileSync(0)).keys[0];
    const pem = require("crypto").createPublicKey({ key: k, format: "jwk" }).export({ type: "spki", format: "pem" });
    process.stdout.write(pem.trim().split("\n").map(line => line + "\\n").join(""));
')"
[[ "$KEY" == -----BEGIN\ PUBLIC\ KEY-----* ]] || { echo "Couldn't read the public key from $JWKS_URL." >&2; exit 1; }
if [[ "$KEY" != "$DEPLOYED_KEY" ]]; then
    echo "Note: the identity service's key differs from the deployed one; this deploy switches to it."
fi

echo "Bundling $(node -p "require('./package.json').version")..."
npm run -s bundle:lambda

# The inner quotes matter: SAM splits values at spaces, and the key has some.
sam deploy --template-file infra/template.yaml --stack-name "$STACK" --resolve-s3 \
    --capabilities CAPABILITY_IAM --region "$REGION" --confirm-changeset \
    --parameter-overrides \
        "CertificateArn=$CERT_ARN" \
        "DomainName=$DOMAIN" \
        "OAuthIssuer=$ISSUER" \
        "ApiUrl=$API_URL" \
        "OAuthPublicKey=\"$KEY\""

FUNCTION="$(aws cloudformation describe-stack-resources --stack-name "$STACK" --region "$REGION" \
    --query "StackResources[?ResourceType=='AWS::Lambda::Function'].PhysicalResourceId | [0]" --output text)"
echo "Deployed. Reconnect the connector in your AI app to see new tools. Logs:"
echo "  aws logs tail /aws/lambda/$FUNCTION --region $REGION --since 15m"
