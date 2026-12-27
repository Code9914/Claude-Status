# Claude Status

`barre-prompt`, un mod pour Claude Code (terminal et onglet Code de l'application de bureau). Il ajoute une seule bande au-dessus de la zone de texte :

- trois anneaux : contexte rempli, limite 5 heures, limite 7 jours. `?` veut dire que Claude Code n'a pas encore donné le chiffre ;
- à côté de chaque limite, l'heure où elle se réinitialise, à l'heure de l'ordinateur : `resets 14:30` aujourd'hui, `resets Wed 14:30` un autre jour. Quand la place manque, elle devient `→ 14:30`, puis disparaît ;
- le bouton **Master prompt** : il réécrit le brouillon en plus fort et plus ambitieux, le remet dans la zone de texte, et n'envoie rien.

La bande n'appelle jamais le modèle. Seul un appui sur Master prompt l'appelle, une fois.

## Actualisation

Tant qu'une conversation est ouverte, même sans rien y écrire, la bande relit les limites du compte chaque minute. Elle les demande à la commande `claude`, qui doit donc être installée et connectée au même compte (`claude auth status`). Cela ne consomme aucun jeton : environ une seconde et 0,6 s de processeur. Les conversations ouvertes se partagent la même lecture.

Si la lecture échoue, la bande garde les chiffres de la dernière réponse, comme avant. La requête utilisée (`get_usage`) est interne à Claude Code et peut changer avec une mise à jour.

## S'en servir

- Souris : clique sur le bouton.
- Clavier, dans le terminal : `ctrl+x` puis `tab`, puis `m` (Master prompt), `o` (Original ou Use rewrite) ou `c` (Cancel). `Échap` revient à la zone de texte.
- **Original** remet ton brouillon d'avant. **Use rewrite** met la version réécrite. Les deux s'échangent, rien n'est perdu tant que tu n'as pas envoyé.
- Si tu modifies le texte pendant l'attente, il n'est pas touché : la réécriture t'attend derrière **Use rewrite**.

La réécriture utilise le modèle de la conversation et compte dans tes limites. Elle ne voit que le brouillon, pas la conversation.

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
