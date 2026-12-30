#!/usr/bin/env bash
# Creates whatever is missing in the Google Cloud project, then builds and deploys. Safe to re-run.
set -euo pipefail

REGION=asia-east1
NAME=qrcode-fighter # Cloud Run service, Artifact Registry repo, Firestore database, and service account
SECRET_NAME=qrcode-fighter-gen-secret

usage() {
  echo "usage: scripts/deploy.sh [--dry-run] [PROJECT_ID]"
  echo "PROJECT_ID defaults to the project in gcloud config."
}

DRY_RUN=false
PROJECT=
for arg in "$@"; do
  case $arg in
    --dry-run) DRY_RUN=true ;;
    -h | --help) usage; exit 0 ;;
    -*) usage >&2; exit 2 ;;
    *) PROJECT=$arg ;;
  esac
done
[ -n "$PROJECT" ] || PROJECT=$(gcloud config get-value project 2>/dev/null || true)
if [ -z "$PROJECT" ] || [ "$PROJECT" = "(unset)" ]; then
  usage >&2
  exit 2
fi

cd "$(dirname "$0")/.."

ACCOUNT="$NAME@$PROJECT.iam.gserviceaccount.com"

# Prints a command, and runs it unless this is a dry run.
run() {
  printf '+'
  printf ' %q' "$@"
  printf '\n'
  $DRY_RUN || "$@"
}

# True when the resource exists. A dry run cannot ask, so it shows the creation commands.
exists() {
  printf '? %s\n' "$*"
  ! $DRY_RUN && "$@" >/dev/null 2>&1
}

# A new service account takes a while to be visible to IAM.
retry() {
  local attempt
  for attempt in 1 2 3 4 5; do
    "$@" && return 0
    sleep $((attempt * 3))
  done
  "$@"
}

echo "project: $PROJECT, region: $REGION, service: $NAME"

run gcloud services enable --project="$PROJECT" \
  run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  firestore.googleapis.com iam.googleapis.com secretmanager.googleapis.com

if ! exists gcloud artifacts repositories describe "$NAME" --project="$PROJECT" --location="$REGION"; then
  run gcloud artifacts repositories create "$NAME" --project="$PROJECT" --location="$REGION" \
    --repository-format=docker
fi

if ! exists gcloud firestore databases describe --project="$PROJECT" --database="$NAME"; then
  run gcloud firestore databases create --project="$PROJECT" --database="$NAME" \
    --location="$REGION" --type=firestore-native
fi

if ! exists gcloud iam service-accounts describe "$ACCOUNT" --project="$PROJECT"; then
  run gcloud iam service-accounts create "$NAME" --project="$PROJECT" \
    --display-name="QRCode Fighter server"
fi

# Limit Firestore access strictly to the dedicated qrcode-fighter database.
retry run gcloud projects add-iam-policy-binding "$PROJECT" \
  --member="serviceAccount:$ACCOUNT" --role=roles/datastore.user \
  --condition="expression=resource.name==\"projects/$PROJECT/databases/$NAME\",title=$NAME-database" \
  --format=none

# Create GEN_SECRET in Secret Manager if missing, and ensure at least one ENABLED version exists
# without ever printing or overwriting an existing enabled version.
if ! exists gcloud secrets describe "$SECRET_NAME" --project="$PROJECT"; then
  run gcloud secrets create "$SECRET_NAME" --project="$PROJECT" --replication-policy=automatic
fi

HAS_ENABLED_VERSION=false
if ! $DRY_RUN; then
  ENABLED_VER=$(gcloud secrets versions list "$SECRET_NAME" --project="$PROJECT" \
    --filter="state=ENABLED" --format="value(name)" --limit=1 2>/dev/null || true)
  [ -n "$ENABLED_VER" ] && HAS_ENABLED_VERSION=true
else
  echo "? gcloud secrets versions list $SECRET_NAME --project=$PROJECT --filter=state=ENABLED --format=value(name) --limit=1"
fi

if ! $HAS_ENABLED_VERSION; then
  if $DRY_RUN; then
    echo "+ openssl rand -hex 32 | tr -d '\\n' | gcloud secrets versions add $SECRET_NAME --project=$PROJECT --data-file=-"
  else
    openssl rand -hex 32 | tr -d '\n' | gcloud secrets versions add "$SECRET_NAME" \
      --project="$PROJECT" --data-file=- >/dev/null
  fi
fi

retry run gcloud secrets add-iam-policy-binding "$SECRET_NAME" --project="$PROJECT" \
  --member="serviceAccount:$ACCOUNT" --role=roles/secretmanager.secretAccessor \
  --format=none

TAG=$(date -u +%Y%m%d-%H%M%S)
IMAGE="$REGION-docker.pkg.dev/$PROJECT/$NAME/server:$TAG"

if ! run gcloud builds submit --project="$PROJECT" --tag="$IMAGE" .; then
  cat >&2 <<MESSAGE

The build failed; nothing was deployed. Ensure the Cloud Build service account has
roles/artifactregistry.writer on Artifact Registry repo "$NAME".
MESSAGE
  exit 1
fi

run gcloud run deploy "$NAME" --project="$PROJECT" --region="$REGION" \
  --image="$IMAGE" \
  --service-account="$ACCOUNT" \
  --allow-unauthenticated \
  --port=8080 \
  --min-instances=0 \
  --max-instances=2 \
  --labels="app=$NAME" \
  --set-env-vars="NODE_ENV=production,STORE_BACKEND=firestore,FIRESTORE_DATABASE=$NAME" \
  --set-secrets="GEN_SECRET=$SECRET_NAME:latest"

if $DRY_RUN; then
  URL='SERVICE_URL'
  echo "? gcloud run services describe $NAME --project=$PROJECT --region=$REGION --format=value(status.url)"
else
  URL=$(gcloud run services describe "$NAME" --project="$PROJECT" --region="$REGION" --format='value(status.url)')
fi

run curl --fail --silent --show-error --retry 5 --retry-delay 3 --retry-all-errors "$URL/api/health"
printf '\n'
$DRY_RUN || echo "deployed: $URL"
