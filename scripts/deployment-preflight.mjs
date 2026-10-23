import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = fs.readFileSync(path.join(root, 'wrangler.toml'), 'utf8');
const failures = [];

function getTomlString(key) {
  const match = config.match(new RegExp(`^${key}\\s*=\\s*"([^"]*)"\\s*$`, 'm'));
  return match ? match[1].trim() : '';
}

const databaseId = getTomlString('database_id');
const accessDomain = getTomlString('ACCESS_TEAM_DOMAIN');
const adminEmails = getTomlString('ADMIN_EMAILS');
const pagesOutputDirectory = getTomlString('pages_build_output_dir');

if (pagesOutputDirectory !== './dist') {
  failures.push('Set pages_build_output_dir to "./dist" and deploy with "wrangler pages deploy dist".');
}
if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(databaseId)) {
  failures.push('Set [[d1_databases]].database_id to the actual D1 database UUID.');
}
if (!/^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(accessDomain) ||
    accessDomain.includes('REPLACE_WITH')) {
  failures.push('Set ACCESS_TEAM_DOMAIN to your Cloudflare Access team hostname.');
}
const emails = adminEmails.split(',').map(email => email.trim()).filter(Boolean);
if (!emails.length || emails.some(email => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) ||
    adminEmails.includes('REPLACE_WITH')) {
  failures.push('Set ADMIN_EMAILS to one or more valid, comma-separated admin email addresses.');
}
const outputDirectory = path.resolve(root, pagesOutputDirectory || '.');
for (const asset of ['index.html', '_headers', 'manifest.json']) {
  if (!fs.existsSync(path.join(outputDirectory, asset))) {
    failures.push(`Build the Pages assets first; ${path.join(pagesOutputDirectory, asset)} is missing.`);
  }
}
if (!fs.existsSync(path.join(root, 'functions'))) {
  failures.push('The root-level functions/ directory is required for Pages Function routes.');
}

if (failures.length) {
  console.error('Deployment preflight failed:');
  failures.forEach(failure => console.error(`- ${failure}`));
  process.exitCode = 1;
} else {
  console.log('Cloudflare Pages configuration values are present.');
  console.log('Before deploying, verify required secrets and Daraja environment variables in the Pages project settings.');
}
