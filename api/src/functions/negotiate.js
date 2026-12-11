'use strict';
/* Délivre à la page (Scope ou Pilote) un jeton de connexion Azure Web PubSub,
   limité à UNE salle : le code à 4 chiffres. Aucune donnée n'est stockée. */
const { app } = require('@azure/functions');
const { WebPubSubServiceClient } = require('@azure/web-pubsub');
const crypto = require('crypto');

const HUB = 'scope';

async function negotiate(request) {
  const conn = process.env.WEBPUBSUB_CONNECTION_STRING;
  if (!conn) {
    return { status: 500, jsonBody: { error: 'Liaison non configurée : le paramètre WEBPUBSUB_CONNECTION_STRING est absent dans Azure.' } };
  }
  const room = String(request.query.get('room') || '').trim();
  const role = request.query.get('role') === 'pilot' ? 'pilot' : 'scope';
  if (!/^\d{4}$/.test(room)) {
    return { status: 400, jsonBody: { error: 'Code invalide : 4 chiffres attendus.' } };
  }
  const group = 'room-' + room;
  try {
    const client = new WebPubSubServiceClient(conn, HUB);
    const token = await client.getClientAccessToken({
      userId: role + '-' + crypto.randomBytes(4).toString('hex'),
      groups: [group],
      roles: ['webpubsub.sendToGroup.' + group, 'webpubsub.joinLeaveGroup.' + group],
      expirationTimeInMinutes: 60,
    });
    return { status: 200, headers: { 'Cache-Control': 'no-store' }, jsonBody: { url: token.url } };
  } catch (e) {
    return { status: 500, jsonBody: { error: 'Liaison indisponible : ' + (e && e.message ? e.message : 'erreur inconnue') } };
  }
}

app.http('negotiate', { methods: ['GET'], authLevel: 'anonymous', handler: negotiate });
module.exports = { negotiate };
