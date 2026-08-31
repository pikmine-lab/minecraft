# minecraft

Serveurs Minecraft de Pierre, sur le VPS `pikmine`. Un dépôt à part du socle (`pikmine-lab/infra`)
et de ses services partagés : un serveur de jeu ne consomme rien du socle et ne doit pas être
redéployé avec lui. Même découpage que `pikmine-lab/space-engineers`.

**Un serveur = une pile Compose = un dossier sous `servers/`.**

Le dépôt est **public**. Tout ce qui nomme une machine, une personne ou un mot de passe vit dans
`.env`, git-ignoré. Le provisionneur le lit et l'injecte dans Dokploy ; rien n'est jamais écrit dans
un fichier suivi.

## build (serveur créatif, 2026-08-27)

`servers/build/docker-compose.yml`. Image `itzg/minecraft-server` épinglée (`2026.8.2-java21`),
**Fabric 1.21.1**, loader `0.19.3` (0.19.4 existe mais n'est pas marqué stable). Sert à construire la
map d'un autre serveur : monde plat, sans structure, peaceful, créatif.

### Axiom

**Axiom tourne bien sur un serveur Fabric dédié, et c'est le point à ne pas réapprendre.** Les pages
tierces et le catalogue Modrinth laissent croire que le seul composant serveur est `AxiomPaperPlugin`,
donc qu'il faudrait Paper. C'est faux : vérifié dans le jar lui-même, `Axiom-5.4.2-for-MC1.21.1.jar`
contient `com.moulberry.axiom.AxiomServer`, qui teste `FabricLoader.getEnvironmentType() ==
EnvType.SERVER` et s'enregistre sur `ServerTickEvents.END_SERVER_TICK`. Le même jar est donc le mod
client et le composant serveur ; `AxiomPaperPlugin` n'est que la déclinaison Paper de la même chose.

Deux conditions pour qu'Axiom fasse quoi que ce soit, aucune n'étant dans ce dépôt :

- **Le joueur doit être op**, ou porter les nœuds `axiom.*` via un mod de permissions. Le jar embarque
  un jeu de permissions complet (`axiom.build.place`, `axiom.tool.*`, `axiom.capability.*`) et cherche
  la Fabric Permissions API par réflexion, avec repli sur `isOp`. Sans mod de permissions, `BUILD_OPS`
  dans `.env` est donc ce qui donne accès à Axiom.
- **Le multijoueur est bridé côté Axiom**, indépendamment du serveur. La première connexion ouvre un
  droit automatique de 30 jours, renouvelable en 90 jours sur demande dans le Discord Axiom (180 pour
  les Patrons), ou levé par une licence commerciale. La vérification est faite par le client contre
  `axiom.moulberry.com/api/mcauth/*`, par compte Minecraft. Rien ici ne s'y substitue.

### Mods

`fabric-api` (exigé par Axiom), `axiom`, `dbtools`, `effortless`, `distanthorizons`, `bluemap`, plus
trois d'optimisation serveur, `lithium`, `ferritecore`, `krypton`. Ce dernier compte plus qu'ailleurs : Axiom pousse des rafales de
paquets, et il a son propre régulateur côté serveur (`ALLOWED_DISPATCH_SENDS_PER_SECOND`,
« You are sending updates too fast! »).

**`dbtools` est le seul addon Axiom qui existe**, et il est publié par version d'Axiom :
`2.2.2_AX_5.4.2_MC1.21.1` est compilée contre exactement l'Axiom installé ici. Contrepartie à
connaître avant d'inviter quelqu'un : il est requis des deux côtés, donc **un joueur qui ne l'a pas
dans son dossier `mods` ne peut plus entrer**. Le mettre à jour, c'est mettre à jour Axiom en même
temps, et prévenir tout le monde.

**Deux mods de construction exigés des deux côtés.** `dbtools` (voir ci-dessous) et
**`effortless` (Effortless Structure, de huskcasaca, 3.4.0)** sont `client=required, server=required`.
Un joueur qui ne les a pas dans son dossier `mods` ne peut pas entrer. C'est la contrainte à répéter
avant chaque invitation, et à revérifier à chaque montée de version.

**`distanthorizons` n'a aucune version stable pour 1.21.1** : 20 betas et 2 alphas, zéro release. La
version retenue, `3.2.0-b-1.21.1`, est donc une beta, et c'est le rythme de publication normal du
projet plutôt qu'un signal d'alerte. Deux conséquences pratiques. Épingler par identifiant contourne
le filtre de canal d'itzg, qui ne retient que les `release` par défaut et sauterait le mod en silence.
Et côté serveur, le mod ne sert qu'à **diffuser les LOD déjà générés aux clients qui ont aussi le
mod** : il faut « Distant Generation » activé des deux côtés, et environ 500 ko/s par joueur. Un
joueur sans le mod se connecte normalement, il ne voit simplement pas plus loin.

**Épinglés par identifiant de version Modrinth, pas par numéro.** Plusieurs versions partagent le
numéro `5.4.2` d'une version de Minecraft à l'autre, et un numéro laisserait le résolveur choisir un
jar construit pour une autre. `MODRINTH_DOWNLOAD_DEPENDENCIES` vaut donc `none` : tout est épinglé et
les seules dépendances réelles sont déjà dans la liste.

**Écartés après vérification** : `c2me` (seulement en alpha sur 1.21.1, et la génération d'un monde
plat ne coûte rien), `noisium` (même raison), `vmp` (alpha sur 1.21.1), `servercore` (ajuste le
ticking, sans objet en créatif peaceful). **`scalablelux` est le seul cas ouvert** : le gain serait
réel sur les recalculs de lumière d'un gros collage, mais Axiom pose son propre mixin sur
`ThreadedLevelLightEngine` et aucune source ne dit si les deux cohabitent. À tester, pas à supposer.

### Réglages

**Les gamerules sont déclaratives**, via `RCON_CMDS_STARTUP` rejoué à chaque démarrage : une gamerule
changée à la main en jeu est silencieusement remise. C'est ce qui évite qu'un réglage de serveur
devienne une commande tapée une fois et oubliée.

**BlueMap refuse de démarrer tant qu'on ne lui a pas dit, dans sa propre configuration, qu'il peut
télécharger le client Minecraft officiel pour en extraire les textures.** Il écrit ce fichier lui-même
au premier démarrage avec le drapeau à `false`, donc le serveur monterait une fois sans rendre et
attendrait une édition à la main. Le service one-shot `bluemap-init` écrit le fichier avant. Il n'y
met que les clés voulues : **toute clé absente reprend son défaut chez BlueMap**, donc recopier le
fichier amont ne servirait qu'à créer une dérive.

**Un service one-shot qui crée un dossier dans `/data` doit le rendre à l'uid 1000, parents compris.**
Payé au premier déploiement : `bluemap-init` créait `/data/config` en root et ne rendait que
`/data/config/bluemap`. FerriteCore, qui écrit son propre `config/ferritecore.mixin.properties`, est
mort sur `AccessDeniedException` et a emporté le serveur avec lui, avant même la génération du monde.
Le script fait donc un `install -d -o 1000 -g 1000` sur le dossier **et son parent**, puis un
`chown -R` inconditionnel, pour qu'un volume déjà cassé soit réparé et pas seulement les suivants
épargnés.

**La génération distante de Distant Horizons est coupée.** Par défaut le mod génère des LOD hors de
la distance de rendu vanilla, et son mode par défaut (`FEATURES`) génère activement des chunks pour
le faire. Mesuré sur cet hôte : un cœur saturé en continu et environ 1 Go de mémoire résidente, pour
produire un horizon de plaine procédurale sans intérêt sur un serveur dont le sujet est ce qu'on y
construit. `config-init` met donc `enableDistantGeneration` et `enableServerGeneration` à `false`.
Après coupure, le CPU du conteneur est passé de 98 % à environ 8 %.

**`enableRealTimeUpdates` reste à `true`, délibérément** : c'est ce qui pousse encore aux clients les
LOD des chunks que le serveur possède réellement, donc la partie qui sert.

**Le fichier de Distant Horizons est patché, pas écrit.** Contrairement au `core.conf` de BlueMap, il
est généré par le mod et n'a pas de forme partielle exploitable. Conséquence : sur un volume neuf il
n'existe pas au tout premier démarrage, où la génération tourne donc une fois jusqu'au redémarrage
suivant. Vérifié en revanche que le mod **ne réécrit pas** ce fichier à l'arrêt, donc le patch tient.

**Deux pièges de cycle de vie payés en modifiant ce fichier :**

- **Patcher une configuration ne change rien tant que le serveur tourne** : les mods lisent la leur au
  démarrage. Il faut un arrêt puis un démarrage, pas seulement un passage du one-shot.
- **`docker compose up -d` ne recrée pas un conteneur dont la définition effective n'a pas changé.**
  Modifier uniquement le service one-shot, ou le `depends_on` qui le nomme, laisse le serveur en
  place avec son ancienne configuration en mémoire, et un redéploiement Dokploy n'y change rien. Il
  faut l'arrêter explicitement.

**RCON est activé par défaut par cette image, avec le mot de passe `minecraft`.** Comme le conteneur
est sur `dokploy-network` (pour que Traefik atteigne BlueMap), le port 25575 est à portée de tous les
autres projets de l'overlay. `BUILD_RCON_PASSWORD` est ce qui ferme ça, et n'est donc pas cosmétique.

## Comment un serveur est joignable

Le protocole Minecraft n'est pas HTTP et ne porte pas de SNI : **Traefik ne sait pas distinguer deux
serveurs par nom d'hôte**, et le proxy Cloudflare ne relaie pas ce trafic. Un serveur publie donc un
port TCP sur l'hôte, et le nom de domaine y mène par le DNS seul :

- un enregistrement **A** `<serveur>.mc.payangar.dev` vers l'IP de `pikmine`, **en DNS only (nuage
  gris)**. Conséquence assumée : l'IP du VPS est publique pour ce nom.
- un enregistrement **SRV** `_minecraft._tcp.<serveur>.mc.payangar.dev` qui porte le port, ce qui
  permet au joueur de ne taper que le sous-domaine.

Ajouter un serveur, c'est donc un port libre et ces deux enregistrements. Un proxy (Velocity) sur un
port unique ferait le routage par nom, et pourra remplacer ce montage sans rien casser côté joueurs
le jour où le nombre de serveurs le justifie.

**La carte web ne peut pas vivre sur le même nom, et la raison est un pare-feu.** L'hôte a une chaîne
iptables `CF-GATE` qui **DROP les ports 80 et 443 depuis toute adresse hors des plages Cloudflare**.
Un nom en DNS only ne peut donc servir aucun HTTP : ni un visiteur, ni un challenge HTTP-01 de Let's
Encrypt n'y arriveraient. BlueMap a donc son propre nom **proxifié**, `build-map.payangar.dev`, qui
atteint Traefik comme tous les autres services de l'hôte. **Ouverte, sans authentification devant** :
la carte montre un chantier et rien d'autre, aucun compte, aucune position de joueur quand personne
n'est connecté, et aucun moyen d'agir sur le monde depuis elle.

**Ce nom est au premier niveau exprès** : l'Universal SSL de Cloudflare ne couvre que `payangar.dev`
et `*.payangar.dev`, rien de plus profond. Un `map.build.mc.payangar.dev` proxifié serait servi avec
un certificat qui ne le couvre pas. Total TLS est désactivé sur la zone ; l'activer serait la seule
façon d'aligner les deux noms.

Le routage de la carte est décrit en **labels Traefik dans le compose**, et non par un domaine
Dokploy : le provider `docker` de Traefik surveille déjà `dokploy-network`, donc toute la route tient
dans le fichier qui décrit le service.

Le DNS n'est pas réconcilié par le provisionneur : c'est la seule partie de ce projet qui vit hors du
dépôt.

## Le provisionneur

`provision/` reconcilie Dokploy avec `provision/src/specs.ts`, jamais l'inverse.

```sh
cd provision
ni                    # installe les dépendances
nr plan               # montre l'écart, ne change rien
nr provision          # applique
nr provision build    # limite à un serveur
```

Il commence par vérifier que tout ce que `.env` doit fournir est là, **avant la moindre écriture** :
un `.env` à moitié rempli arrête l'exécution avec la liste de ce qui manque, plutôt que de laisser un
serveur déployé et le suivant en échec.

Ce que l'API Dokploy v0.29.13 a appris, repris du dépôt `infra` : le header est `x-api-key`, aucune
spec OpenAPI n'est exposée, la hiérarchie est projet → environnement → service, un compose naît en
`sourceType: "github"` avec un fichier vide et doit passer en `"raw"` avant de pouvoir déployer, et
`compose.deploy` est asynchrone.

`composeType` vaut **`docker-compose` et non `stack`** : en mode Swarm, `depends_on` est ignoré, ce
qui laisserait le serveur démarrer avant le one-shot qui écrit la configuration de BlueMap.

## Ce qui n'est pas encore fait

- **Aucune sauvegarde.** Le monde est la seule donnée ici que rien ne reconstruit. Le montage à
  reprendre est celui des pièces jointes d'Outline dans `infra` (`volumeBackups` avec un conteneur
  rclone), et il demande d'abord **un bucket R2 et un jeu de clés dédiés**, jamais le bucket d'un
  autre consommateur. À traiter dès que le premier build compte.
- **Aucune CI.** `space-engineers` publie son image par GitHub Actions parce qu'il en construit une ;
  ici l'image vient d'amont, donc il n'y a rien à construire. Un workflow n'aurait de sens que pour
  déployer sur push.
