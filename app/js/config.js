/* Réglages de la liaison tablette ⇄ téléphone.
   transport : 'auto' (par défaut), 'p2p' ou 'azure'.
   - 'auto'  : si le site fournit /api/negotiate (déploiement Azure), Azure Web PubSub est utilisé ;
               sinon (GitHub Pages par exemple), liaison directe entre les deux appareils via PeerJS.
   - 'p2p'   : liaison directe (WebRTC). Le service public gratuit de PeerJS ne sert qu'à la mise en relation.
   - 'azure' : toujours Azure Web PubSub.
   peer      : serveur de mise en relation PeerJS. Laisser vide pour utiliser le service public gratuit,
               ou indiquer le vôtre, par exemple { host: 'peer.exemple.fr', port: 443, path: '/', secure: true }. */
window.SCOPE_CONFIG = {
  transport: 'auto',
  peer: {},
};
