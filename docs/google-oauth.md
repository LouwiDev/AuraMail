# Connexion Gmail dans AuraMail (application de bureau)

## Configuration Google Cloud

1. Dans un projet Google Cloud, activez **Gmail API** et configurez l’écran de consentement OAuth en audience **External**.
2. Créez un ID client OAuth de type **Application de bureau** et téléchargez son JSON.
3. Placez le fichier téléchargé à la racine du dépôt sous le nom `client_secret_….apps.googleusercontent.com.json`. Le build lit `installed.client_id` et `installed.client_secret` pour l’échange du code et le renouvellement du jeton. Dans une application native, cette valeur est intégrée au binaire et ne peut pas être considérée comme un secret confidentiel; PKCE protège le code d’autorisation. Ne partagez pas le JSON du client.
4. Gardez ce JSON hors du contrôle de version et des artefacts distribués; il est ignoré par le `.gitignore` à la racine.
5. En mode **External / Testing**, ajoutez les comptes Google qui testent AuraMail à la liste des utilisateurs testeurs. Google limite ce mode à 100 testeurs et les autorisations/refresh tokens de test expirent après sept jours.

Le callback loopback utilise un port libre choisi à l’exécution. AuraMail lit l’hôte loopback (`localhost` ou `127.0.0.1`) dans `redirect_uris` du JSON installé; le port est celui du listener local dynamique, et non un port préenregistré. L’URI exact généré à l’exécution est réutilisé lors de l’échange du code. Le callback est comparé strictement, et `state` et PKCE S256 sont vérifiés. L’autorisation s’ouvre dans le navigateur système.

Si l’approbation dans le navigateur réussit mais que l’échange échoue, l’écran d’AuraMail affiche le code d’erreur et le détail renvoyés par Google, avec le statut HTTP, tout en masquant les valeurs de jetons et secrets. Fermez toute ancienne instance et relancez le binaire reconstruit : un client Desktop encore ouvert continue d’utiliser l’ancien code jusqu’à son redémarrage. `invalid_grant` oriente vers un code expiré/réutilisé, une divergence de callback ou PKCE; `invalid_client` indique plutôt un ID client erroné ou un type de client/projet incohérent. Le fait d’être testeur et d’avoir validé le consentement ne garantit pas l’échange du code : ce sont deux étapes OAuth distinctes.

## Données et autorisations

AuraMail demande `openid`, `email` et `https://mail.google.com/`. Les deux premiers identifient le compte; le scope Gmail permet l’accès IMAP/SMTP avec XOAUTH2. Il est classé **restricted** et donne un accès large aux courriels. Il ne faut le publier qu’après avoir justifié ce besoin : la politique Google indique que l’usage IMAP/SMTP du scope `mail.google.com` doit permettre une action de suppression définitive que l’API Gmail ne permet pas (par exemple, vider immédiatement la corbeille). Sans ce besoin, concevoir un connecteur avec des scopes Gmail API plus étroits avant publication.

Le refresh token seul est enregistré dans le trousseau natif du système (Keychain macOS, Windows Credential Manager, Secret Service sous Linux). Il n’est pas transmis à l’interface web ni écrit dans `localStorage`. Une petite liste des identifiants de comptes est conservée dans le même trousseau pour retrouver les entrées au redémarrage. Les jetons d’accès ne sont pas conservés. Supprimer un compte dans Paramètres retire son refresh token et son entrée de l’index.

> L’interface indique la connexion du compte, mais AuraMail n’implémente pas encore la synchronisation IMAP, l’envoi SMTP, ni l’authentification XOAUTH2. L’accès Gmail autorisé n’importe pas encore les messages.

## Mode de test, diffusion et vérification

- En test, seuls les utilisateurs autorisés dans la liste des testeurs peuvent se connecter; un refresh token de test expire après sept jours et doit être renouvelé.
- Pour une application publique utilisant le scope `https://mail.google.com/`, soumettre l’écran de consentement et la justification d’accès à la vérification Google des scopes restreints. Google peut demander une évaluation de sécurité si les données restreintes sont traitées ou stockées par un serveur tiers. AuraMail effectue l’échange OAuth et conserve les jetons sur l’appareil; cette architecture ne dispense pas de la vérification du scope.
- Ne jamais distribuer de client secret incorporé dans l’application desktop comme s’il s’agissait d’un secret confidentiel.

Références Google :

- [OAuth 2.0 pour les applications installées](https://developers.google.com/identity/protocols/oauth2/native-app)
- [Protocole XOAUTH2 Gmail](https://developers.google.com/workspace/gmail/imap/xoauth2-protocol)
- [Scopes OAuth de l’API Gmail](https://developers.google.com/workspace/gmail/api/auth/scopes)
- [Prêt pour la production et vérification des scopes restreints](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification)
- [Audience et utilisateurs testeurs](https://support.google.com/cloud/answer/15549945?hl=fr)
