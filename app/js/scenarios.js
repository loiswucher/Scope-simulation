/* Scénarios intégrés + scénarios créés par l'utilisateur (stockés sur l'appareil du donneur d'ordre).
   Une étape = des valeurs cibles (seulement celles qui changent), une durée de transition (s),
   une attente avant l'étape suivante automatique (s, 0 = passage manuel) et un rythme éventuel. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./common.js'));
  else root.SCN = factory(root.SC);
})(typeof self !== 'undefined' ? self : this, function (SC) {
  'use strict';

  const PROFILE_IDS = ['adulte', 'enfant', 'nourrisson', 'any'];

  /* Raccourci : st(libellé, durée de transition, valeurs, options) */
  const st = (label, dur, set, extra) => Object.assign({ label, dur, wait: 0, rhythm: null, set }, extra || {});

  const BUILTIN = [
    {
      id: 'b-detresse-resp', name: 'Détresse respiratoire', profile: 'adulte',
      description: 'Dégradation respiratoire progressive jusqu’à l’épuisement, puis amélioration sous oxygène.',
      steps: [
        st('État initial', 3, {}),
        st('Gêne respiratoire', 15, { hr: 95, spo2: 93, sys: 135, dia: 82, rr: 24 }),
        st('Détresse respiratoire', 20, { hr: 118, spo2: 86, sys: 150, dia: 90, rr: 34 }),
        st('Épuisement', 25, { hr: 132, spo2: 78, sys: 100, dia: 60, rr: 10 }),
        st('Sous oxygène', 25, { hr: 100, spo2: 95, sys: 130, dia: 80, rr: 22 }),
      ],
    },
    {
      id: 'b-choc-hemo', name: 'Choc hémorragique', profile: 'adulte',
      description: 'Hémorragie : choc compensé, puis décompensé, puis réponse au remplissage.',
      steps: [
        st('État initial', 3, {}),
        st('Saignement', 15, { hr: 100, spo2: 97, sys: 110, dia: 72, rr: 20, temp: 36.5 }),
        st('Choc compensé', 20, { hr: 125, spo2: 95, sys: 95, dia: 65, rr: 28, temp: 36.0 }),
        st('Choc décompensé', 20, { hr: 145, spo2: 91, sys: 70, dia: 40, rr: 34, temp: 35.4 }),
        st('Après remplissage', 25, { hr: 105, spo2: 97, sys: 105, dia: 62, rr: 22, temp: 35.8 }),
      ],
    },
    {
      id: 'b-hypoglycemie', name: 'Hypoglycémie', profile: 'adulte',
      description: 'Chute de la glycémie avec signes d’accompagnement, puis resucrage.',
      steps: [
        st('État initial', 3, {}),
        st('Glycémie en baisse', 20, { glu: 0.6, hr: 88, sys: 125, dia: 78 }),
        st('Hypoglycémie', 20, { glu: 0.4, hr: 105, rr: 18, temp: 36.5 }),
        st('Hypoglycémie sévère', 25, { glu: 0.25, hr: 70, sys: 105, dia: 60, rr: 14 }),
        st('Après resucrage', 30, { glu: 1.1, hr: 80, sys: 118, dia: 72, rr: 16, temp: 36.7 }),
      ],
    },
    {
      id: 'b-malaise-vagal', name: 'Malaise vagal', profile: 'adulte',
      description: 'Bradycardie et hypotension brutales, puis récupération en position allongée.',
      steps: [
        st('État initial', 3, {}),
        st('Prodromes', 8, { hr: 62, sys: 105, dia: 65 }),
        st('Malaise', 8, { hr: 42, spo2: 96, sys: 70, dia: 40, rr: 14 }),
        st('Allongé, jambes surélevées', 20, { hr: 65, spo2: 98, sys: 105, dia: 65, rr: 16 }),
        st('Retour à la normale', 25, { hr: 75, sys: 120, dia: 75 }),
      ],
    },
    {
      id: 'b-sepsis', name: 'Fièvre / sepsis', profile: 'adulte',
      description: 'Fièvre, sepsis puis choc septique ; amélioration sous traitement.',
      steps: [
        st('État initial', 3, {}),
        st('Fièvre', 20, { temp: 38.6, hr: 100, rr: 20, spo2: 97 }),
        st('Sepsis', 25, { temp: 39.4, hr: 120, rr: 26, sys: 100, dia: 55, spo2: 94 }),
        st('Choc septique', 25, { temp: 39.8, hr: 135, rr: 32, sys: 80, dia: 40, spo2: 91 }),
        st('Sous traitement', 30, { temp: 38.2, hr: 105, rr: 22, sys: 105, dia: 60, spo2: 96 }),
      ],
    },
    {
      id: 'b-arret-fv', name: 'Arrêt cardiaque (FV)', profile: 'adulte',
      description: 'Tachycardie ventriculaire, fibrillation ventriculaire, choc, puis reprise d’une activité cardiaque.',
      steps: [
        st('État initial', 3, {}),
        st('Tachycardie ventriculaire', 8, { hr: 190, spo2: 92, sys: 80, dia: 50, rr: 24 }, { rhythm: 'tv' }),
        st('Fibrillation ventriculaire', 0, { hr: null, spo2: null, sys: null, dia: null, rr: null }, { rhythm: 'fv' }),
        st('Après le choc : rythme sinusal lent', 10, { hr: 55, spo2: 85, sys: 70, dia: 40, rr: 8 }, { rhythm: 'sinus' }),
        st('Récupération', 30, { hr: 85, spo2: 96, sys: 105, dia: 65, rr: 16 }),
      ],
    },
    {
      id: 'b-brady-nourrisson', name: 'Bradycardie du nourrisson', profile: 'nourrisson',
      description: 'Hypoxie avec bradycardie chez un nourrisson, puis amélioration sous ventilation et oxygène.',
      steps: [
        st('État initial', 3, {}),
        st('Détresse respiratoire', 15, { hr: 160, spo2: 90, rr: 55, sys: 95, dia: 58 }),
        st('Hypoxie et bradycardie', 15, { hr: 70, spo2: 78, rr: 20, sys: 65, dia: 35 }),
        st('Ventilation et oxygène', 20, { hr: 120, spo2: 95, rr: 40, sys: 85, dia: 50 }),
        st('Retour à la normale', 25, { hr: 130, spo2: 98, rr: 36, sys: 90, dia: 55 }),
      ],
    },
    {
      id: 'b-normal', name: 'Retour à la normale', profile: 'any',
      description: 'Ramène toutes les valeurs à la normale du profil du patient, en rythme sinusal.',
      steps: [
        st('Valeurs normales', 15, {}, { rhythm: 'sinus' }),
      ],
    },
  ];

  /* ---------- Nettoyage (les scénarios importés viennent de fichiers : on ne se fie à rien) ---------- */
  function newId() { return 'u-' + SC.genId(); }

  function num(v, lo, hi, dflt) { return SC.isNum(v) ? SC.clamp(v, lo, hi) : dflt; }

  function sanitize(sc) {
    if (!sc || typeof sc !== 'object') return null;
    const out = {
      id: SC.str(sc.id, 60) || newId(),
      name: SC.str(sc.name, 60) || 'Sans titre',
      description: SC.str(sc.description, 400),
      profile: PROFILE_IDS.indexOf(sc.profile) >= 0 ? sc.profile : 'any',
      steps: [],
    };
    const steps = Array.isArray(sc.steps) ? sc.steps.slice(0, 40) : [];
    for (const s of steps) {
      if (!s || typeof s !== 'object') continue;
      const step = {
        label: SC.str(s.label, 60) || 'Étape',
        dur: num(s.dur, 0, 120, 8),
        wait: num(s.wait, 0, 3600, 0),
        rhythm: SC.RHYTHMS[s.rhythm] ? s.rhythm : null,
        set: SC.sanitizeParams(s.set),
      };
      out.steps.push(step);
    }
    if (!out.steps.length) out.steps.push({ label: 'Étape 1', dur: 8, wait: 0, rhythm: null, set: {} });
    return out;
  }

  function loadUser() {
    const raw = SC.store.get('userScenarios', []);
    if (!Array.isArray(raw)) return [];
    return raw.map(sanitize).filter(Boolean);
  }
  function saveUser(list) { SC.store.set('userScenarios', list.map(sanitize).filter(Boolean)); }

  function all() {
    const b = BUILTIN.map((s) => Object.assign({}, SC.clone(s), { builtin: true }));
    return b.concat(loadUser().map((s) => Object.assign(s, { builtin: false })));
  }

  /* Base de départ d'un scénario : valeurs normales du profil visé */
  function baseFor(sc, currentProfile) {
    const prof = sc.profile === 'any' ? currentProfile : sc.profile;
    return SC.clone((SC.PROFILES[prof] || SC.PROFILES.adulte).normal);
  }

  return { BUILTIN, PROFILE_IDS, sanitize, loadUser, saveUser, all, newId, baseFor };
});
