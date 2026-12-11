'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

process.env.WEBPUBSUB_CONNECTION_STRING = 'Endpoint=https://demo.webpubsub.azure.com;AccessKey=ZmFrZWtleWZha2VrZXlmYWtla2V5ZmFrZWtleQ==;Version=1.0;';
const { negotiate } = require(path.join('..', 'api', 'src', 'functions', 'negotiate.js'));
const req = (qs) => ({ query: new URLSearchParams(qs) });

function decode(jwt) { return JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString()); }

test('negotiate : jeton limité à la salle demandée', async () => {
  const r = await negotiate(req('room=4821&role=pilot'));
  assert.equal(r.status, 200);
  assert.match(r.jsonBody.url, /^wss:\/\/demo\.webpubsub\.azure\.com\/client\/hubs\/scope\?access_token=/);
  const tok = new URL(r.jsonBody.url).searchParams.get('access_token');
  const p = decode(tok);
  assert.deepEqual(p.role.sort(), ['webpubsub.joinLeaveGroup.room-4821', 'webpubsub.sendToGroup.room-4821']);
  assert.ok(String(p.sub).startsWith('pilot-'));
  assert.ok(p.exp - p.iat <= 3700);
  assert.equal(r.headers['Cache-Control'], 'no-store');
  assert.deepEqual([].concat(p['webpubsub.group']), ['room-4821']);
});
test('negotiate : code invalide refusé', async () => {
  for (const bad of ['', 'abcd', '123', '12345', '12 4', '../..']) {
    const r = await negotiate(req('room=' + encodeURIComponent(bad)));
    assert.equal(r.status, 400, bad);
  }
});
test('negotiate : rôle inconnu = scope ; configuration absente = erreur claire', async () => {
  const r = await negotiate(req('room=0007&role=admin'));
  assert.ok(String(decode(new URL(r.jsonBody.url).searchParams.get('access_token')).sub).startsWith('scope-'));
  const saved = process.env.WEBPUBSUB_CONNECTION_STRING; delete process.env.WEBPUBSUB_CONNECTION_STRING;
  const e = await negotiate(req('room=0007'));
  assert.equal(e.status, 500);
  assert.match(e.jsonBody.error, /WEBPUBSUB_CONNECTION_STRING/);
  process.env.WEBPUBSUB_CONNECTION_STRING = saved;
});
