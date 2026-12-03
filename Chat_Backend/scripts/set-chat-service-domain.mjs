#!/usr/bin/env node
import process from 'node:process';

const args = process.argv.slice(2);
const options = {domain: '', usernames: [], allUsers: false, apply: false, help: false};

for (let index = 0; index < args.length; index += 1) {
  const argument = args[index];
  if (argument === '--help' || argument === '-h') options.help = true;
  else if (argument === '--apply') options.apply = true;
  else if (argument === '--all-users') options.allUsers = true;
  else if (argument === '--username') {
    const value = args[++index];
    if (!value) throw new Error('--username needs an account name');
    options.usernames.push(value.trim());
  } else if (argument === '--domain') {
    const value = args[++index];
    if (!value) throw new Error('--domain needs a URL');
    options.domain = value;
  } else {
    throw new Error(`Unknown argument: ${argument}`);
  }
}

if (options.help) {
  console.log(`Usage:\n  node scripts/set-chat-service-domain.mjs --domain https://chat.example.com/mobilechat-api --username giuxe.pro1 [--username hrm.pro1] [--apply]\n  node scripts/set-chat-service-domain.mjs --domain https://chat.example.com/mobilechat-api --all-users [--apply]\n\nWithout --apply, this only prints the CouchDB documents and 779 values that would change.`);
  process.exit(0);
}

const couchBaseUrl = String(process.env.COUCHDB_URL || '').trim().replace(/\/+$/, '');
const couchUsername = String(process.env.COUCHDB_USERNAME || '');
const couchPassword = String(process.env.COUCHDB_PASSWORD || '');
const userTable = String(process.env.COUCHDB_USER_TABLE || 'lv_lv0066').trim();
if (!couchBaseUrl || !couchUsername || !couchPassword) {
  throw new Error('Set COUCHDB_URL, COUCHDB_USERNAME, and COUCHDB_PASSWORD in the environment first.');
}
if (!userTable || userTable.startsWith('_')) {
  throw new Error('COUCHDB_USER_TABLE must be the application account document prefix, normally lv_lv0066.');
}
if (!options.domain) throw new Error('--domain is required');
if (options.allUsers === (options.usernames.length > 0)) {
  throw new Error('Choose either one or more --username values, or --all-users.');
}

let targetDomain;
try {
  const parsed = new URL(options.domain.trim());
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error();
  }
  targetDomain = `${parsed.protocol.toLowerCase()}//${parsed.host.toLowerCase()}${parsed.pathname.replace(/\/+$/, '')}`;
} catch {
  throw new Error('--domain must be an http(s) base URL without credentials, query, or fragment.');
}

const requestedUsers = new Set(options.usernames.filter(Boolean));
if (!options.allUsers && !requestedUsers.size) throw new Error('Provide at least one non-empty --username.');

const authorization = `Basic ${Buffer.from(`${couchUsername}:${couchPassword}`).toString('base64')}`;
async function requestJson(url, init = {}) {
  let response;
  try {
    response = await fetch(url, {
      ...init,
      headers: {
        Authorization: authorization,
        Accept: 'application/json',
        ...(init.body ? {'Content-Type': 'application/json'} : {}),
        ...init.headers,
      },
      signal: AbortSignal.timeout(15000),
    });
  } catch (error) {
    throw new Error(`CouchDB request failed (${error?.cause?.code || error?.name || 'network error'}).`);
  }
  if (!response.ok) throw new Error(`CouchDB returned HTTP ${response.status} for ${new URL(url).pathname}.`);
  return response.json();
}

const databases = (await requestJson(`${couchBaseUrl}/_all_dbs`))
  .filter(name => typeof name === 'string' && name && !name.startsWith('_'));
const prefix = `${userTable}:`;
const documents = [];

for (const database of databases) {
  let startKey = prefix;
  for (let page = 0; page < 100; page += 1) {
    const query = new URLSearchParams({
      startkey: JSON.stringify(startKey),
      endkey: JSON.stringify(`${prefix}\ufff0`),
      include_docs: 'true',
      limit: '500',
    });
    if (page > 0) query.set('skip', '1');
    const pageUrl = `${couchBaseUrl}/${encodeURIComponent(database)}/_all_docs?${query}`;
    const result = await requestJson(pageUrl);
    const rows = Array.isArray(result.rows) ? result.rows : [];
    for (const row of rows) {
      const document = row.doc;
      if (!document || !String(row.id || '').startsWith(prefix)) continue;
      const username = String(document.lv001 || '').trim();
      if (String(document._id || row.id) !== `${prefix}${username}`) continue;
      if (!username || (!options.allUsers && !requestedUsers.has(username))) continue;
      documents.push({database, document, username});
    }
    if (rows.length < 500) break;
    const lastId = String(rows[rows.length - 1]?.id || '');
    if (!lastId || lastId <= startKey) throw new Error(`CouchDB pagination did not advance in database ${database}.`);
    startKey = lastId;
  }
}

if (!documents.length) {
  console.log('No matching account documents found; nothing was changed.');
  process.exit(2);
}

const changed = documents.filter(({document}) => String(document['779'] || '') !== targetDomain);
for (const {database, document, username} of documents) {
  const oldDomain = String(document['779'] || '(empty)');
  console.log(`${options.apply ? 'FOUND' : 'DRY-RUN'} ${database}/${document._id} [${username}] ${oldDomain} -> ${targetDomain}`);
}
if (!changed.length) {
  console.log(`All ${documents.length} matching document(s) already use ${targetDomain}.`);
  process.exit(0);
}
if (!options.apply) {
  console.log(`${changed.length} document(s) would be updated. Re-run with --apply to change only field 779.`);
  process.exit(0);
}

for (const {database, document, username} of changed) {
  const url = `${couchBaseUrl}/${encodeURIComponent(database)}/${encodeURIComponent(document._id)}`;
  const updated = {...document, '779': targetDomain};
  const result = await requestJson(url, {method: 'PUT', body: JSON.stringify(updated)});
  console.log(`UPDATED ${database}/${document._id} [${username}] rev=${result.rev}`);
}
console.log(`Updated ${changed.length} of ${documents.length} matching account document(s).`);
