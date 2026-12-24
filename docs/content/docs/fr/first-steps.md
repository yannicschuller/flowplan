---
keywords: premiers pas, démarrer, compte, interface, page d’accueil, aide
---

# Premiers pas

De la première connexion à votre première page : ce que vous faites avec Flowplan pendant les dix premières minutes.

## Se connecter ou créer un compte

Vous vous connectez avec votre e-mail et votre mot de passe, avec une clé d’accès (empreinte, visage ou code de l’appareil) ou – si votre organisation l’a configuré – avec **Se connecter avec SSO**, via la connexion de votre organisation (OpenID Connect, par exemple Keycloak, Authentik, Zitadel ou Entra ID). La page de connexion propose la méthode utilisée en dernier sur cet appareil sous forme d’un grand bouton ; **Avec e-mail et mot de passe** ouvre le formulaire. **Créer un compte** crée un compte, à condition que l’instance autorise les inscriptions ou que vous ayez été invité. Vous ajoutez ensuite des clés d’accès sous **Paramètres → Compte et sécurité**. Tout le reste est décrit sous [Sign-in](/sign-in) (en anglais). Vous utilisez Flowplan hébergé sur app.flowplan.org ? L’emplacement de vos données, les sauvegardes et les formules sont décrits sous [Hosted Flowplan](/hosted).

Sur une instance toute neuve, vous créez le premier compte – il administre l’instance. Si vous déménagez ou réinstallez, choisissez plutôt **Restaurer depuis une sauvegarde** ([Restore while setting up](/restore#restore-while-setting-up)).

Lors de votre première connexion, Flowplan crée un espace de travail privé avec des pages d’exemple. Avec l’authentification unique (SSO), votre nom, votre adresse e-mail et – si elle existe – votre photo de profil viennent du fournisseur de connexion. Avec e-mail et mot de passe, vous ajoutez votre propre photo sous **Paramètres → Compte et sécurité** (PNG, JPEG, WebP ou GIF, 2 Mo au maximum).

Si l’instance propose une **démo**, vous pouvez essayer Flowplan sans compte. La démo reçoit son propre espace de travail d’exemple ; elle est entièrement supprimée quand vous la terminez, quand vous vous déconnectez ou après 45 minutes sans activité.

**Langue :** Flowplan suit la langue de votre navigateur. Sous **Paramètres → Apparence et langue → Langue**, vous choisissez l’allemand, l’anglais, l’anglais (US), l’espagnol, le français, le hindi, le polonais, le portugais, le chinois ou le russe – le choix vaut alors sur tous vos appareils, y compris pour les e-mails et les notifications push. L’interface de Flowplan est entièrement traduite en français ; la documentation, elle, est pour l’instant en anglais, à part cette page. Pour en savoir plus : [Languages and translations](/languages).

## L’introduction

Après la création du compte, Flowplan vous guide une fois à travers l’essentiel : langue et apparence, le passage depuis l’outil que vous utilisiez jusqu’ici et l’usage que vous ferez de Flowplan. À partir de la version 0.17.0, ce sont quatre étapes, et un nouveau compte commence avec les fonctionnalités de tous les jours ; vous activez les autres quand vous en avez besoin ([Show and hide features](/settings#show-and-hide-features)). Chaque étape peut être sautée ; ensuite, la liste **Premiers pas** dans la barre latérale vous aide à continuer. Les étapes en détail : [Introduction and settings](/settings#the-introduction).

Vous venez de Notion, AFFiNE, Obsidian, Evernote, Confluence ou Google Docs ? Vous pouvez importer vos pages dans l’introduction (étape **D’où venez-vous ?**) et à tout moment sous **Paramètres → Import et export**. Ce qui est repris et comment s’y prendre au mieux est expliqué sous [Moving to Flowplan](/migrate).

Les paramètres s’ouvrent sur une vue d’ensemble, regroupée en **Personnel**, **Connexions**, **Espace de travail** et **Aide et infos**. La recherche en haut aide à trouver une section – « clé d’accès » mène par exemple à **Compte et sécurité**. Les réglages que vous voyez dépendent de votre [niveau des réglages](/settings#settings-levels) : **Débutant**, **Normale** ou **Expert**.

## L’interface

- **Barre latérale** à gauche : changement d’espace de travail, recherche, accueil, boîte de réception, vos espaces avec l’arborescence des pages, puis modèles, médias, corbeille et paramètres. À partir de la version 0.16.0, **Nouvelle page** (++⌘ N++) et le champ de recherche (++⌘ K++) se trouvent tout en haut ; le **+** et le **…** d’une section apparaissent au survol.
- **Accueil** : les pages modifiées récemment, des raccourcis pour une nouvelle idée ou un nouveau projet et toutes les pages de votre espace de travail – personnalisable avec des widgets (voir plus bas).
- **En-tête** d’une page : le chemin, **Partager**, **Commentaires**, les favoris et le menu **Actions de la page** (`…`).
- **Chemin :** espace de travail → pages parentes → page, et pour un enregistrement ouvert → base de données → enregistrement. Chaque élément est un lien. Quand le chemin devient long, **…** en replie le milieu – un clic affiche les niveaux masqués. Les pages que vous ne pouvez pas lire n’y apparaissent pas.

Sur un ordinateur, faites glisser le bord droit de la barre latérale pour l’élargir ou la réduire ; un double-clic sur le bord rétablit la largeur d’origine. Sur un téléphone, la barre latérale se replie : l’icône en haut à gauche l’ouvre, de même qu’un balayage vers la droite depuis le bord gauche ou **Navigation** dans la barre en bas de l’écran. Elle remplit alors tout l’écran ; **× Navigation** ou un balayage vers la gauche vous ramène à la page. Sur une tablette, elle se place par-dessus la page ; touchez à côté pour la fermer. La barre en bas de l’écran du téléphone contient aussi **Accueil**, **Rechercher**, **Boîte de réception** et, au milieu, le **+** rond pour une nouvelle page. Pour l’iPhone et l’iPad, il existe une application sur l’App Store, pour Android une application à télécharger ([Apps for iPhone, iPad and Android](/mobile-apps)).

### Précédent et suivant

En haut à gauche, à côté de l’icône de la barre latérale, les flèches **←** et **→** vous ramènent à la page ouverte précédemment, puis à nouveau en avant. Chaque endroit qui a sa propre adresse compte comme une étape : pages, bases de données, jours du journal, tableaux blancs, un enregistrement ouvert depuis une base de données (en fenêtre et en pleine page, une étape chacun), l’accueil, la boîte de réception, **Mes tâches**, les étiquettes, les collections, les médias, la corbeille et les sections des paramètres. Les fenêtres de dialogue, les menus et la recherche ne comptent pas, et fermer un enregistrement ouvert dans sa base de données vous y ramène sans étape supplémentaire. Quand il n’y a rien dans une direction, la flèche correspondante est grisée. Chaque page et chaque vue s’ouvre en haut ; **←** et **→** vous ramènent là où vous l’aviez quittée.

- **Liste :** un clic droit ou un appui long sur **→** affiche les pages suivantes (dix au maximum), avec leur icône et leur titre – un clic y mène directement.
- **Visités récemment :** un clic droit ou un appui long sur **←** affiche les endroits visités dans cet onglet – pages, enregistrements, sections des paramètres –, le plus récent en premier. Un clic y mène. Rien n’est envoyé au serveur.
- **Raccourcis clavier :** ++⌘ [++ et ++⌘ ]++ ou ++⌥ ←++ et ++⌥ →++ (Windows et Linux : ++Alt ←++ / ++Alt →++ ou ++Ctrl [++ / ++Ctrl ]++). Pendant la saisie, ++⌥++/++Alt++ avec une flèche déplace le curseur comme d’habitude ; les raccourcis se modifient comme tous les autres ([Keyboard shortcuts](/keyboard-shortcuts)).
- **Navigateur :** les flèches font les mêmes pas que les boutons Précédent et Suivant du navigateur et que les boutons latéraux de la souris – vous pouvez les combiner.
- **Application de bureau :** également le menu *Navigation* → **Précédent** / **Suivant**, les boutons latéraux de la souris et, sur un Mac, le balayage sur le trackpad ([More from the desktop app](/desktop-app#more-from-the-desktop-app)).
- **Téléphone :** seule la flèche **←** est présente – un appui long affiche **Visités récemment**. Le geste de retour (iPhone) ou le bouton Retour (Android) revient aussi en arrière.

De courtes animations montrent ce qui vient de bouger : les cartes et les lignes glissent vers leur nouvelle place, et la cible d’un saut – depuis la table des matières, la recherche ou une notification – s’illumine brièvement. Le passage à une autre page ne fait qu’un bref fondu de la zone de contenu ; une carte d’un tableau kanban ou d’une galerie s’agrandit jusqu’à son enregistrement. Un appui ou une touche termine la transition aussitôt. L’intensité des animations se règle sous **Paramètres → Apparence et langue → Animations** ([Light and dark](/offline-and-apps#light-and-dark)). Si **Réduire les animations** est activé dans les réglages de votre appareil, tout arrive à sa place sans mouvement.

## Personnaliser la page d’accueil

La page d’accueil vous appartient : **Personnaliser** en haut à droite (ou « Personnaliser la page d’accueil » dans la recherche rapide) vous permet de la composer de widgets selon votre façon de travailler. Sur un téléphone, tout tient sur une colonne, sur une tablette sur deux, sur un grand écran sur trois ou quatre – les applications et l’application de bureau affichent la même page d’accueil.

Pendant la personnalisation :

- **Widget** ouvre la galerie : message d’accueil, pages modifiées ou consultées récemment, favoris, pages de l’espace de travail, mes tâches, boîte de réception, journal du jour, ordre du jour, vue de base de données, page épinglée, capture rapide, concentration et temps, habitudes, compteur, bloc-notes, activité, mon activité, cette semaine, cartes à réviser, liens et d’autres encore.
- **Déplacer** : faites glisser la poignée, utilisez les flèches ou le clavier.
- **Taille** : petite (une colonne), moyenne (deux), grande (trois) ou pleine largeur.
- **Paramètres** (roue dentée) : un titre à vous et ce que le widget affiche.
- **Apparence** : un en-tête avec une couleur, un dégradé ou une image de couverture, une icône, un espacement confortable ou compact.
- **Terminé** enregistre, **Annuler** abandonne les modifications. Le menu **…** permet d’enregistrer la page d’accueil pour tous vos espaces de travail (sinon, elle ne vaut que pour celui-ci) ou de la réinitialiser.

Les widgets n’affichent que ce que vous avez le droit de voir. Ce que montre chacun d’eux est décrit sous [Home page widgets](/home-widgets). Les propriétaires d’un espace de travail peuvent choisir avec **… → Définir comme modèle pour les membres** la page d’accueil que voient les nouveaux membres.

Une page de chiffres et de graphiques que plusieurs personnes consultent ensemble est un [Dashboard](/dashboards#dashboard-or-home-page) (en français : tableau de bord).

## Votre première page

1. Cliquez sur **+** à côté d’un espace dans la barre latérale, ou choisissez **Nouvelle page** sur la page d’accueil ou, à partir de la version 0.16.0, en haut de la barre latérale.
2. Saisissez un nom en haut et choisissez le type en dessous : **Document**, **Base de données**, **Tableau blanc**, **Journal**, **Tableau de bord**, **Carnet**, **Workflow** ou **À partir d’un modèle**. **Espace** indique où la page est créée.
3. **Créer une page**, puis commencez à écrire. Tout est enregistré automatiquement, même sans connexion.

Dans un document, `/` ouvre le menu des blocs : tapez `/h2`, `/todo` ou `/table` et appuyez sur Entrée pour insérer le bloc. Le fonctionnement de l’éditeur est expliqué sous [Documents and the editor](/documents).

## Trouver plutôt que chercher

++⌘ K++ (Windows et Linux : ++Ctrl K++) ouvre la recherche rapide dans les titres, les textes, les enregistrements des bases de données, les commentaires et même le contenu des PDF et fichiers Office importés. Plus de détails sous [Search, inbox and push](/search-and-notifications).

## Pour aller plus loin

- [Pages and spaces](/pages-and-spaces) : arborescence, favoris, déplacer des pages et corbeille.
- [Databases](/databases) : tableaux, kanban, calendriers et plus encore à partir des mêmes enregistrements.
- [Collaboration and comments](/collaboration) : écrire ensemble, commenter, mentionner.
- [Chat](/chat), [Calls](/calls) et [Scheduled meetings](/scheduled-meetings) : travailler ensemble en équipe avec le chat, les appels et les réunions planifiées.

## Aide et communauté

Une question, une idée ou simplement envie de dire bonjour : sur le **[Discord de Flowplan](https://discord.gg/bCEdB6MPrR)**, utilisateurs et administrateurs s’entraident. Signalez de préférence les bugs et les demandes de fonctionnalités sous forme d’[issues GitHub](https://github.com/yannicschuller/flowplan/issues), pour que rien ne se perde – en anglais si possible, en français si c’est plus simple pour vous.

### Ce qui convient à Flowplan

Les idées sont toujours les bienvenues, les grandes aussi. Flowplan veut être un seul espace de travail open source pour tout ce que vous écrivez, planifiez, apprenez et discutez. Les principes :

- **Vos données vous appartiennent :** auto-hébergées dans un seul conteneur ou hébergées en Allemagne, exportables à tout moment, sans dépendance.
- **Vie privée :** pas de suivi, pas de publicité ; l’IA est facultative et n’utilise que ce que vous autorisez.
- **Utilisable par tout le monde :** dans le navigateur, sur le téléphone et hors ligne, au clavier et avec un lecteur d’écran.

Si une idée ne convient pas, vous recevrez une réponse honnête, et il existe souvent un autre moyen d’y arriver.

### À propos de Flowplan

À partir de la version 0.16.0, le nom de l’espace de travail en haut de la barre latérale ouvre le menu qui réunit votre compte, vos espaces de travail, **Créer un espace de travail**, **Paramètres de l’espace de travail**, **À propos de Flowplan**, **Nouveautés**, le thème et, tout en bas, **Se déconnecter**.

**Paramètres → Aide et infos → À propos de Flowplan** (`/#settings/about`, également dans le menu de l’espace de travail en haut de la barre latérale – jusqu’à la version 0.15 dans le menu du compte ⋯ en bas – et avec ++⌘/Ctrl K++ → « À propos de Flowplan ») affiche :

- **Version :** la version en cours d’exécution, le commit et la date de compilation ; pour nos images Docker, aussi s’il s’agit d’une **bêta** (`:beta`) ou d’une **version stable**. Les administrateurs y voient aussi quand une version plus récente est connue. Mentionnez de préférence la version si vous signalez un bug.
- **Nouveautés :** ouvre les notes des dernières versions ([Light and dark](/offline-and-apps#light-and-dark)).
- **Licence et code source :** Flowplan est un logiciel libre sous licence GNU AGPL-3.0 – avec des liens vers le texte de la licence et vers le code source qui tourne sur cette instance.
- **Liens :** site web, documentation, Discord et « Signaler un bug » (issues GitHub).
- **Soutenir Flowplan ♥ :** un lien vers GitHub Sponsors. Il n’apparaît jamais dans les applications pour iPhone, iPad et Android (règles des boutiques d’applications) ; les administrateurs peuvent le masquer avec `FLOWPLAN_HIDE_SPONSOR=true` ([Configuration](/configuration-storage#legal-and-interface)).

La recherche trouve la page avec « À propos », « Version », « Licence », « Source », « Soutenir » ou « Sponsor ». La page de connexion mentionne aussi en bas la licence (AGPL-3.0) et le code source.
