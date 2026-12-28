// Streams stdin's file into the private bucket and removes backups past the retention.
// Runs inside the backend container: node - <name>, with the file mounted at /backup.
const { S3Client, PutObjectCommand, ListObjectsV2Command, DeleteObjectCommand, GetObjectCommand } = require('/app/node_modules/@aws-sdk/client-s3');
const fs = require('node:fs');
const env = require('/app/node_modules/dotenv').parse(fs.readFileSync('/app/.env'));
const KEEP_DAYS = 14;
const Bucket = env.STORAGE_S3_BUCKET, Prefix = 'aws-fyp-backups/';
const s3 = new S3Client({ region: env.STORAGE_S3_REGION, endpoint: env.STORAGE_S3_ENDPOINT, credentials: { accessKeyId: env.STORAGE_S3_ACCESS_KEY_ID, secretAccessKey: env.STORAGE_S3_SECRET_ACCESS_KEY } });
(async () => {
  const [action, name] = process.argv.slice(2);
  if (action === 'get') {
    const r = await s3.send(new GetObjectCommand({ Bucket, Key: Prefix + name }));
    fs.writeFileSync('/backup/' + name, await r.Body.transformToByteArray());
    return;
  }
  await s3.send(new PutObjectCommand({ Bucket, Key: Prefix + name, Body: fs.readFileSync('/backup/' + name) }));
  const { Contents = [] } = await s3.send(new ListObjectsV2Command({ Bucket, Prefix }));
  const old = Contents.filter((o) => Date.now() - o.LastModified > KEEP_DAYS * 86_400_000);
  for (const o of old) await s3.send(new DeleteObjectCommand({ Bucket, Key: o.Key }));
  console.log(`uploaded ${name}; ${Contents.length - old.length} backup(s) in the bucket`);
})().catch((e) => { console.error('backup failed:', e.message); process.exit(1); });
