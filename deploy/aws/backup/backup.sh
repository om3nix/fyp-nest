#!/bin/bash
# Nightly backup: database + vector store, encrypted, to the private bucket and local disk.
set -euo pipefail
cd /opt/agentvault
umask 077
name="agentvault-$(date -u +%Y%m%d-%H%M%S).tar.gz.enc"
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
mkdir -p backup/files
docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' > "$work/database.dump"
key=$(sed -n 's/^QDRANT__SERVICE__API_KEY=//p' env/qdrant.env)
net=agentvault_default
api() { docker run --rm --network $net -e K="$key" node:22-slim node -e "$1"; }
api 'const h={"api-key":process.env.K},u="http://qdrant:6333";(async()=>{const r=await(await fetch(u+"/snapshots?wait=true",{method:"POST",headers:h})).json();const n=r.result.name;const b=await fetch(u+"/snapshots/"+n,{headers:h});if(!b.ok)throw new Error("snapshot "+b.status);process.stdout.write(Buffer.from(await b.arrayBuffer()),()=>fetch(u+"/snapshots/"+n,{method:"DELETE",headers:h}))})()' > "$work/qdrant.snapshot"
test -s "$work/database.dump" && test -s "$work/qdrant.snapshot"
tar cz -C "$work" . | openssl enc -aes-256-cbc -pbkdf2 -salt -pass file:env/backup.key -out "backup/files/$name"
chmod 755 backup/files; chmod 644 "backup/files/$name"
docker compose run --rm --no-deps -T -v /opt/agentvault/backup/files:/backup:ro -v /opt/agentvault/backup/upload.cjs:/upload.cjs:ro backend node /upload.cjs put "$name"
find backup/files -name '*.enc' -mtime +7 -delete
echo "$(date -u +%FT%TZ) ok $name $(stat -c %s "backup/files/$name") bytes"
