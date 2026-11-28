# HGSS Online

Johto à plusieurs, directement dans le navigateur. Projet perso.

**Lien : https://grostheo.github.io/hgss-online**

## Jouer

1. Ouvre le lien et entre le mot de passe du site.
2. Mets ton pseudo et un **code du monde**. Ton pote doit taper le même code : c'est ce qui vous met dans la même partie.
3. Choisis **ta** ROM HeartGold ou SoulSilver (.nds) depuis ton PC. Elle reste dans ton navigateur et n'est envoyée nulle part. Les fois suivantes, elle est déjà là.
4. Clique sur **Rejoindre le monde**. Dès que vous êtes sur la même carte, vous vous voyez.

Pas de serveur : vos deux navigateurs se connectent directement entre eux. Le premier arrivé « héberge » le monde, et si celui-là part, l'autre reprend la main tout seul.

## Si ça ne marche pas

- Le panneau **Diagnostic** à droite indique ce qui est détecté (connexion, mémoire du jeu, carte, case).
- **Réglage de l'affichage** → « Me montrer moi-même » : sert à recaler le dessin s'il n'est pas pile sur le héros.
- Si le jeu rame, ferme les autres onglets, ou essaie l'autre émulateur en ajoutant `?core=desmume` à la fin du lien.
- Certains réseaux d'entreprise ou d'école bloquent les connexions directes entre navigateurs : essaie depuis une connexion perso.

## Technique

- `memory.js` retrouve la RAM de la DS dans l'émulateur, puis la structure du joueur (d'après la décompilation pret/pokeheartgold). Aucune adresse n'est codée en dur, donc toutes les langues de ROM marchent.
- `app.js` gère l'émulateur (EmulatorJS), la lecture de la position, le réseau (PeerJS, en P2P) et le dessin des autres joueurs.
- `serveur/` : variante avec un serveur Node, pour un usage en local (`cd serveur && npm i && npm start`). Tests : `npm test`.

Aucune ROM ni aucun fichier du jeu dans ce dépôt.
