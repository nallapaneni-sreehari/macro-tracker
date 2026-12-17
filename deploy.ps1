# Usage
# .\deploy.ps1 -SkipBuild
# .\deploy.ps1 -SkipBuild -Tag v1.2

param(
    [switch]$SkipBuild,          # Skip Angular build (use existing www/)
    [string]$Tag = "latest"      # Docker image tag, e.g. -Tag v1.2
)

$DOCKER_IMAGE  = if ($env:DEPLOY_DOCKER_IMAGE) { $env:DEPLOY_DOCKER_IMAGE } else { Write-Host "Error: Set DEPLOY_DOCKER_IMAGE env variable (e.g. r151149/macro-tracker)" -ForegroundColor Red; exit 1 }
$SERVER        = if ($env:DEPLOY_SERVER)       { $env:DEPLOY_SERVER }       else { Write-Host "Error: Set DEPLOY_SERVER env variable (e.g. sree@iamsreehari.in)" -ForegroundColor Red; exit 1 }
$COMPOSE_FILE  = if ($env:DEPLOY_COMPOSE_FILE) { $env:DEPLOY_COMPOSE_FILE } else { Write-Host "Error: Set DEPLOY_COMPOSE_FILE env variable (e.g. /root/projects/macros-tracker/macros-tracker-server/docker-compose.yml)" -ForegroundColor Red; exit 1 }
$DEPLOY_KEY    = if ($env:DEPLOY_SSH_KEY)      { $env:DEPLOY_SSH_KEY }      else { "$env:USERPROFILE\.ssh\id_ed25519_deploy" }
$PLATFORM      = if ($env:DEPLOY_PLATFORM)     { $env:DEPLOY_PLATFORM }     else { "linux/arm64" }

# ── 1. Build Angular app ────────────────────────────────────────────────────
if (-not $SkipBuild) {
    Write-Host "`n[1/4] Building Angular app..." -ForegroundColor Cyan
    npm run build
    if ($LASTEXITCODE -ne 0) { Write-Host "Angular build failed." -ForegroundColor Red; exit 1 }
} else {
    Write-Host "`n[1/4] Skipping Angular build (using existing www-web/)." -ForegroundColor Yellow
}

# ── 2. Build Docker image ────────────────────────────────────────────────────
Write-Host "`n[2/4] Building Docker image ${DOCKER_IMAGE}:${Tag}..." -ForegroundColor Cyan
docker build --no-cache --platform $PLATFORM -t "${DOCKER_IMAGE}:${Tag}" -f macros-tracker-server/Dockerfile .
if ($LASTEXITCODE -ne 0) { Write-Host "Docker build failed." -ForegroundColor Red; exit 1 }

# ── 3. Push to Docker Hub ────────────────────────────────────────────────────
Write-Host "`n[3/4] Pushing to Docker Hub..." -ForegroundColor Cyan
docker push "${DOCKER_IMAGE}:${Tag}"
if ($LASTEXITCODE -ne 0) { Write-Host "Docker push failed. Are you logged in? Run: docker login" -ForegroundColor Red; exit 1 }

# ── 4. Pull & restart on VM ──────────────────────────────────────────────────
Write-Host "`n[4/4] Deploying on server..." -ForegroundColor Cyan

# Push compose and environment configuration to VM. The compose env_file is
# resolved relative to the compose file, so both files must share a directory.
Write-Host "  Syncing docker-compose.yml and .env to VM..." -ForegroundColor Gray
scp -i $DEPLOY_KEY macros-tracker-server/docker-compose.yml "${SERVER}:~/docker-compose.yml"
if ($LASTEXITCODE -ne 0) { Write-Host "Failed to sync docker-compose.yml to VM." -ForegroundColor Red; exit 1 }

scp -i $DEPLOY_KEY macros-tracker-server/.env "${SERVER}:~/macro-tracker.env"
if ($LASTEXITCODE -ne 0) { Write-Host "Failed to sync .env to VM." -ForegroundColor Red; exit 1 }

$COMPOSE_DIR = $COMPOSE_FILE.Substring(0, $COMPOSE_FILE.LastIndexOf('/'))
$remoteCommand = "sudo mv ~/docker-compose.yml '$COMPOSE_FILE' && sudo mv ~/macro-tracker.env '$COMPOSE_DIR/.env' && sudo chmod 600 '$COMPOSE_DIR/.env' && sudo docker pull ${DOCKER_IMAGE}:${Tag} && sudo docker compose -f '$COMPOSE_FILE' --env-file '$COMPOSE_DIR/.env' up -d --force-recreate api"
ssh -i $DEPLOY_KEY $SERVER $remoteCommand
if ($LASTEXITCODE -ne 0) { Write-Host "Remote deploy failed." -ForegroundColor Red; exit 1 }

Write-Host "`nDeployed successfully! Image: ${DOCKER_IMAGE}:${Tag}" -ForegroundColor Green
