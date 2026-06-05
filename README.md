# Éditeur + nettoyage de texte

Application web locale (**FastAPI**) pour ouvrir et modifier des fichiers texte dans un dossier dédié, appliquer une **chaîne de règles** (expressions régulières Python) et, en option, demander un **nettoyage en langage naturel** via **Mistral** (API cloud).

---

## Démarrage rapide

### 1. Environnement Python

```powershell
cd "chemin\vers\serveur correction texte"
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

### 2. Clé API Mistral (optionnel, pour l’IA)

1. Créer une clé sur [Console Mistral](https://console.mistral.ai).
2. Avant de lancer le serveur :

   ```powershell
   $env:MISTRAL_API_KEY = "votre_clé"
   ```

   Modèle par défaut côté code : `mistral-small-latest` (modifiable avec `MISTRAL_MODEL`).

### 3. Lancer le serveur

```powershell
uvicorn app:app --reload --host 127.0.0.1 --port 8765
```

### 4. Ouvrir l’interface

Dans le navigateur : **http://127.0.0.1:8765/**

Ne pas ouvrir `index.html` en `file://` : les appels API vers le serveur ne fonctionneraient pas.

---

## Organisation des fichiers

| Élément | Rôle |
|--------|------|
| `app.py` | Serveur : listage / lecture / écriture des fichiers, transformations, Mistral |
| `workspace/` | **Seul** répertoire où l’app peut lire et enregistrer des fichiers (chemins sécurisés) |
| `static/` | Page web (`index.html`, `style.css`, `app.js`) |

---

## Panneau « Instructions de nettoyage » (regex)

Les étapes sont exécutées **dans l’ordre**, de la première à la dernière. La syntaxe des motifs est celle des [**regex Python**](https://docs.python.org/3/library/re.html).

### Drapeaux (champs « Drapeaux »)

- `i` — insensible à la casse  
- `m` — mode multiligne (`^` / `$` par ligne)  
- `s` — le point `.` correspond aussi au saut de ligne  

Tu peux combiner, par ex. `im`.

### Types d’étapes

1. **Supprimer tout entre deux délimiteurs** — enlève le contenu entre un caractère ouvrant et un fermant (ex. parenthèses). Pour `(` et `)`, les blocs imbriqués simples sont gérés.
2. **Remplacer (regex)** — `re.sub` : motif + chaîne de remplacement (vide = supprimer la correspondance).
3. **Supprimer les lignes qui contiennent…** — toute ligne où **au moins un** motif matche est retirée.
4. **Garder seulement les lignes qui contiennent…** — on **conserve** une ligne si **au moins un** motif matche ; les autres sont supprimées.
5. **Supprimer les lignes vides** — lignes sans caractère visible.

### Plusieurs motifs (OU logique)

Pour les types **3** et **4**, le champ motif accepte **plusieurs lignes** : **une ligne = un motif**. La ligne est exclue (ou conservée) si **l’un** des motifs correspond.

Les lignes qui commencent par `#` sont ignorées (commentaires dans le champ).

### Champ « Rappel pour vous »

Texte libre mémorisé avec l’étape (navigateur). **Il n’est pas** envoyé au moteur regex : uniquement pour tes notes / exemples.

### Raccourcis et actions

- **Enregistrer** — écrit dans `workspace/` (nécessite un fichier sélectionné ou créé).
- **Ctrl+S** — enregistre si un fichier est ouvert et qu’il y a des modifications.
- **Annuler dernière action** — annule le dernier **Appliquer** (regex) ou le dernier **Nettoyer avec l’IA** (remet le texte précédent dans la zone d’édition).

Les étapes regex sont **sauvegardées dans le navigateur** (`localStorage`).

---

## Panneau « IA cloud (Mistral) »

- Envoie **la consigne** + **le texte actuel** au modèle configuré.
- La clé `MISTRAL_API_KEY` doit être définie **sur la machine qui exécute uvicorn** (pas dans la page web).
- **Limite de taille** : par défaut **100 000 caractères** pour le corps du texte (modifiable avec `MISTRAL_MAX_INPUT_CHARS`). Si tu vois une limite plus basse, vérifie que cette variable d’environnement n’est pas fixée à une ancienne valeur, et recharge la page (le script JS peut avoir un paramètre de version dans `index.html`).

L’endpoint **GET `/api/mistral/status`** indique si la clé est vue par le serveur, le modèle par défaut, la limite de caractères et si la limite vient de la variable d’environnement.

URL d’appel configurable avec **`MISTRAL_API_URL`** (par défaut `https://api.mistral.ai/v1/chat/completions`).

### Quotas

Les offres **gratuites ou d’essai** sont souvent **limitées** (requêtes, jetons, etc.). Un **très long texte en une seule requête** consomme beaucoup de jetons.

En cas de dépassement, l’API renvoie souvent une erreur **429** ; l’application la traduit en message explicite.

Pistes : attendre ou **découpez** le texte, réduire les appels, ou passer à une offre adaptée sur Mistral.

---

## API HTTP (résumé)

| Méthode | Chemin | Description |
|---------|--------|-------------|
| `GET` | `/` | Interface web |
| `GET` | `/api/files` | Liste des fichiers dans `workspace/` |
| `GET` | `/api/file/{chemin}` | Lecture d’un fichier |
| `PUT` | `/api/file/{chemin}` | Enregistrement (`{"content":"…"}`) |
| `POST` | `/api/transform` | Applique la liste d’étapes regex au `content` |
| `GET` | `/api/mistral/status` | Statut Mistral (clé, limite caractères, etc.) |
| `POST` | `/api/mistral/clean` | `instruction`, `text`, `model` (optionnel) |

Les accès fichier refusent `..` et tout chemin hors de `workspace/`.

---

## Dépannage courant

- **Page vide / pas de liste de fichiers** — vérifier que uvicorn tourne et que l’URL est bien `http://127.0.0.1:PORT/` (pas `file://`).
- **Limite IA affichée à 48 000** — ancien cache JS ou `MISTRAL_MAX_INPUT_CHARS=48000` ; forcer le rechargement du script ou supprimer la variable.
- **Clé Mistral non reconnue** — redémarrer uvicorn dans la même session PowerShell où `MISTRAL_API_KEY` est définie.
- **Réponse Mistral vide** — reformuler la consigne ou raccourcir le passage.

---

## Dépendances principales

- **FastAPI** / **Uvicorn** — serveur web  
- **httpx** — appels HTTP vers l’API Mistral  

Voir `requirements.txt` pour les versions épinglées.
