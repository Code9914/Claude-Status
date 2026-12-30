# Claude Status

`barre-prompt`, un mod pour Claude Code (terminal et onglet Code de l'application de bureau). Il ajoute une seule bande au-dessus de la zone de texte :

- trois anneaux : contexte rempli, limite 5 heures, limite 7 jours. `?` veut dire que Claude Code n'a pas encore donné le chiffre ;
- à côté de chaque limite, l'heure où elle se réinitialise, à l'heure de l'ordinateur : `resets 14:30` aujourd'hui, `resets Wed 14:30` un autre jour. Quand la place manque, elle devient `→ 14:30`, puis disparaît ;
- le bouton **Master prompt** : il réécrit le brouillon en plus fort et plus ambitieux, le remet dans la zone de texte, et n'envoie rien ;
- le bouton **Fresh start** : il résume la conversation, la vide, puis envoie le résumé dans la conversation vide pour que le travail reprenne. Il apparaît après la première réponse de Claude.

La bande n'appelle jamais le modèle. Seul un appui sur Master prompt ou Fresh start l'appelle, une fois.

## Actualisation

Tant qu'une conversation est ouverte, même sans rien y écrire, la bande relit les limites du compte chaque minute. Elle les demande à la commande `claude`, qui doit donc être installée et connectée au même compte (`claude auth status`). Cela ne consomme aucun jeton : environ une seconde et 0,6 s de processeur. Les conversations ouvertes se partagent la même lecture.

Si la lecture échoue, la bande garde les chiffres de la dernière réponse, comme avant. La requête utilisée (`get_usage`) est interne à Claude Code et peut changer avec une mise à jour.

## S'en servir

- Souris : clique sur le bouton.
- Clavier, dans le terminal : `ctrl+x` puis `tab`, puis `m` (Master prompt), `f` (Fresh start), `y` ou `n` (sa confirmation), `r` (Resume), `o` (Original ou Use rewrite) ou `c` (Cancel). `Échap` revient à la zone de texte.
- **Original** remet ton brouillon d'avant. **Use rewrite** met la version réécrite. Les deux s'échangent, rien n'est perdu tant que tu n'as pas envoyé.
- Si tu modifies le texte pendant l'attente, il n'est pas touché : la réécriture t'attend derrière **Use rewrite**.

La réécriture utilise le modèle de la conversation et compte dans tes limites. Elle ne voit que le brouillon, pas la conversation.

## Fresh start

Un appui, puis **Yes** pour confirmer : résumé, `/clear`, envoi. **No**, 15 secondes sans réponse ou un message envoyé, et rien ne se passe. Le résumé reprend le but, ce qui est fait, en cours et à faire, les décisions, tes contraintes et les fichiers, et dit où se trouve l'ancienne conversation complète.

- **Cancel**, ou un message envoyé pendant le résumé, annule tout : rien n'est vidé.
- Le résumé est enregistré avant de vider quoi que ce soit. S'il est incomplet ou ne peut pas être enregistré, la conversation reste comme elle est.
- S'il n'a pas pu partir, le bouton **Resume** le met dans la zone de texte. Il est proposé pendant 24 heures dans une conversation vide du même dossier, après une minute au plus.
- L'ancienne conversation reste sur le disque : `claude --resume` la rouvre depuis un terminal, dans le même dossier.
- C'est un résumé : il garde l'essentiel, pas chaque détail. Si la conversation a déjà été compactée, il part de la version compactée. Le message envoyé donne le chemin de l'ancienne conversation et demande à Claude d'y chercher avant de dire qu'une chose n'a pas été dite ; il peut demander l'autorisation de la lire.
- Dans une conversation qu'on vient de rouvrir, envoie d'abord un message.

Le résumé relit toute la conversation avec son modèle : il coûte à peu près un message.

## Installer

Dans une session Claude Code ouverte dans un terminal :

```
/plugin install barre-prompt --marketplace Code9914/Claude-Status
```

Réponds `y` pour ajouter la source, puis choisis la portée `user`.

Ou depuis un shell :

```bash
claude plugin install barre-prompt --marketplace Code9914/Claude-Status
```

Dans l'application de bureau : clique sur **+** à côté de la zone de texte, puis Plugins, Add marketplace avec `Code9914/Claude-Status`, puis Add plugin.

Testé sous Linux avec Claude Code 2.1.331 et 2.1.358.

## Enlever

    claude plugin uninstall barre-prompt@mes-mods
    claude plugin marketplace remove mes-mods

## Essais

Depuis le dossier du mod :

    claude plugin test .

## À propos

Projet personnel, sans lien avec Anthropic. Licence MIT.
