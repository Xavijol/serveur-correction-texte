"""Serveur local : édition de fichiers + nettoyage par étapes (regex sur mesure)."""

import io
import json
import os
import re
from pathlib import Path
from urllib.parse import quote
from enum import Enum
from typing import Any, Literal, Optional

import httpx
from docx import Document
from docx.oxml.ns import qn
from docx.shared import Pt
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, model_validator
from starlette.responses import StreamingResponse

ROOT = Path(__file__).resolve().parent
WORKSPACE = ROOT / "workspace"
EXPORT_DOCX_MAX_CHARS = int(os.environ.get("EXPORT_DOCX_MAX_CHARS", "2000000"))
RULES_LIBRARY_PATH = WORKSPACE / "rules.json"


class TransformationType(str, Enum):
    regex = "regex"
    python = "python"


class Rule(BaseModel):
    name: str
    type: TransformationType
    description: str = ""
    regex: Optional[str] = None
    replacement: Optional[str] = None
    flags: Optional[str] = None
    python_code: Optional[str] = None
    model_config = ConfigDict(extra="ignore")

    @model_validator(mode="after")
    def validate_by_type(self) -> "Rule":
        if self.type == TransformationType.regex and not self.regex:
            raise ValueError("regex requis pour type=regex")
        if self.type == TransformationType.python and not self.python_code:
            raise ValueError("python_code requis pour type=python")
        return self


class RuleLibrary(BaseModel):
    rules: list[Rule] = Field(default_factory=list)


def _normalize_rule_dict(data: dict[str, Any]) -> dict[str, Any]:
    if "type" not in data:
        data = {**data, "type": TransformationType.regex.value}
    return data


def _load_rules() -> RuleLibrary:
    if not RULES_LIBRARY_PATH.exists():
        return RuleLibrary()
    try:
        with open(RULES_LIBRARY_PATH, encoding="utf-8") as f:
            raw = json.load(f)
        if isinstance(raw, dict) and isinstance(raw.get("rules"), list):
            raw["rules"] = [
                _normalize_rule_dict(r) if isinstance(r, dict) else r
                for r in raw["rules"]
            ]
        return RuleLibrary(**raw)
    except Exception:
        return RuleLibrary()


def _save_rules(library: RuleLibrary) -> None:
    RULES_LIBRARY_PATH.parent.mkdir(parents=True, exist_ok=True)
    with open(RULES_LIBRARY_PATH, "w", encoding="utf-8") as f:
        json.dump(library.model_dump(mode="json"), f, indent=2, ensure_ascii=False)


RULES_LIBRARY = _load_rules()

app = FastAPI(title="Éditeur + nettoyage texte")

app.mount("/static", StaticFiles(directory=ROOT / "static"), name="static")


class SaveBody(BaseModel):
    content: str


class TransformStep(BaseModel):
    model_config = ConfigDict(extra="ignore")

    kind: Literal[
        "regex_replace",
        "delete_lines_matching",
        "delete_lines_not_matching",
        "remove_between_chars",
        "remove_empty_lines",
    ]
    note: str = Field(default="", max_length=4000)
    pattern: str | None = None
    replacement: str = ""
    flags: str = ""
    open_char: str = Field(default="(", max_length=8)
    close_char: str = Field(default=")", max_length=8)


class TransformBody(BaseModel):
    content: str
    steps: list[TransformStep]


MISTRAL_MODEL_DEFAULT = os.environ.get("MISTRAL_MODEL", "mistral-small-latest")
MISTRAL_MAX_INPUT_CHARS = int(os.environ.get("MISTRAL_MAX_INPUT_CHARS", "100000"))
MISTRAL_CHAT_URL = os.environ.get(
    "MISTRAL_API_URL",
    "https://api.mistral.ai/v1/chat/completions",
)

MISTRAL_SYSTEM = (
    "Tu es un outil de nettoyage et de réécriture de texte. Tout est en FRANÇAIS : la consigne de l'utilisateur "
    "est en français et le passage à traiter est en français (ou doit rester dans sa langue d'origine si ce n'est pas du français).\n"
    "Tu ne traduis JAMAIS le texte vers l'anglais. Tu ne réponds pas en anglais. "
    "Tu appliques uniquement les transformations demandées (suppressions, reformulations mineures, etc.).\n"
    "Après la marque --- TEXTE --- tu trouves le contenu à modifier.\n"
    "Tu réponds UNIQUEMENT avec le texte transformé : aucun titre, aucune explication, pas de markdown, pas de blocs ```.\n"
    "Garde les retours à la ligne du texte d'origine sauf si la consigne impose autre chose.\n"
    "Si la consigne est ambiguë ou impossible, renvoie le texte inchangé."
)


class MistralCleanBody(BaseModel):
    instruction: str = Field(..., min_length=1, max_length=8000)
    text: str = Field(..., max_length=MISTRAL_MAX_INPUT_CHARS)
    model: str = Field(default="", max_length=128)


class TransformationGenerationBody(BaseModel):
    instruction: str = Field(..., min_length=1, max_length=8000)
    text_example: str = Field(default="", max_length=MISTRAL_MAX_INPUT_CHARS)
    model: str = Field(default="", max_length=128)
    preferred_type: Optional[TransformationType] = None


class GeneratedTransformation(BaseModel):
    type: TransformationType
    name: str
    description: str
    regex: Optional[str] = None
    replacement: Optional[str] = None
    flags: Optional[str] = None
    python_code: Optional[str] = None
    tested_output: str
    javascript_code: Optional[str] = None


class ExportDocxBody(BaseModel):
    content: str = Field(default="", max_length=EXPORT_DOCX_MAX_CHARS)
    filename: str = Field(default="export.docx", max_length=240)


class PythonTransformBody(BaseModel):
    content: str
    python_code: str = Field(..., min_length=1, max_length=50000)


class ApplyRuleBody(BaseModel):
    content: str


def _strip_model_fence(text: str) -> str:
    t = text.strip()
    if not t.startswith("```"):
        return text
    lines = t.splitlines()
    if lines and lines[0].strip().startswith("```"):
        lines = lines[1:]
    if lines and lines[-1].strip() == "```":
        lines = lines[:-1]
    return "\n".join(lines)


def _mistral_error_detail(status_code: int, body_text: str) -> str:
    try:
        data: dict[str, Any] = json.loads(body_text)
        if isinstance(data, dict):
            m = data.get("message")
            if isinstance(m, str) and m.strip():
                return m.strip()
            d = data.get("detail")
            if isinstance(d, str) and d.strip():
                return d.strip()
    except Exception:
        pass
    snippet = (body_text or "").strip()[:800]
    return snippet or f"code HTTP {status_code}"


def _mistral_generate(instruction: str, text: str, model_name: str) -> str:
    api_key = os.environ.get("MISTRAL_API_KEY", "").strip()
    if not api_key:
        raise HTTPException(
            status_code=503,
            detail=(
                "Clé API absente : définissez la variable d'environnement MISTRAL_API_KEY "
                "(https://console.mistral.ai — clés API)."
            ),
        )
    model_id = (model_name or "").strip() or MISTRAL_MODEL_DEFAULT
    user_message = (
        "CONSIGNE :\n"
        + instruction.strip()
        + "\n\n--- TEXTE ---\n\n"
        + text
    )
    payload = {
        "model": model_id,
        "messages": [
            {"role": "system", "content": MISTRAL_SYSTEM},
            {"role": "user", "content": user_message},
        ],
    }
    timeout = httpx.Timeout(180.0, connect=15.0)
    try:
        with httpx.Client(timeout=timeout) as client:
            r = client.post(
                MISTRAL_CHAT_URL,
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                },
                json=payload,
            )
    except httpx.RequestError as e:
        raise HTTPException(
            status_code=502,
            detail=f"Erreur réseau vers Mistral : {e!s}",
        ) from e

    if r.status_code in (401, 403):
        raise HTTPException(
            status_code=403,
            detail=f"Accès Mistral refusé (clé API ou droits). {_mistral_error_detail(r.status_code, r.text)}",
        )
    if r.status_code == 429:
        raise HTTPException(
            status_code=429,
            detail=(
                "Quota ou limite de débit Mistral dépassée : attendez, découpez le texte ou vérifiez votre offre. "
                f"{_mistral_error_detail(r.status_code, r.text)}"
            ),
        )
    if r.status_code >= 400:
        raise HTTPException(
            status_code=400 if r.status_code < 500 else 502,
            detail=f"Erreur API Mistral ({r.status_code}) : {_mistral_error_detail(r.status_code, r.text)}",
        )

    try:
        data = r.json()
    except Exception as e:
        raise HTTPException(
            status_code=502,
            detail=f"Réponse Mistral illisible : {e!s}",
        ) from e

    choices = data.get("choices") if isinstance(data, dict) else None
    if not isinstance(choices, list) or not choices:
        raise HTTPException(
            status_code=502,
            detail="Réponse Mistral sans choix de texte.",
        )
    first = choices[0]
    msg = first.get("message") if isinstance(first, dict) else None
    out = msg.get("content") if isinstance(msg, dict) else None
    if not isinstance(out, str) or not out.strip():
        raise HTTPException(
            status_code=502,
            detail=(
                "Réponse Mistral vide ou filtrée. Reformulez la consigne ou raccourcissez le texte."
            ),
        )
    return out


def _safe_workspace_path(relative: str) -> Path:
    rel = relative.replace("\\", "/").lstrip("/")
    if ".." in rel.split("/"):
        raise HTTPException(status_code=400, detail="Chemin invalide")
    full = (WORKSPACE / rel).resolve()
    try:
        full.relative_to(WORKSPACE.resolve())
    except ValueError:
        raise HTTPException(status_code=400, detail="Hors du dossier workspace")
    return full


def _compile_flags(s: str) -> int:
    f = 0
    if "i" in s:
        f |= re.IGNORECASE
    if "m" in s:
        f |= re.MULTILINE
    if "s" in s:
        f |= re.DOTALL
    return f


def _patterns_from_field(raw: str | None) -> list[str]:
    """Extrait une liste de motifs : une ligne = un motif ; lignes vides ignorées ; # = commentaire."""
    if not raw or not raw.strip():
        return []
    out: list[str] = []
    for line in raw.splitlines():
        s = line.strip()
        if not s or s.startswith("#"):
            continue
        out.append(s)
    return out


def _compile_patterns(patterns: list[str], fl: int) -> list[re.Pattern]:
    compiled: list[re.Pattern] = []
    for j, p in enumerate(patterns, start=1):
        try:
            compiled.append(re.compile(p, fl))
        except re.error as e:
            raise ValueError(f"motif n°{j} invalide : {e}") from e
    return compiled


def _remove_between(text: str, open_s: str, close_s: str) -> str:
    if open_s == "(" and close_s == ")":
        pat = r"\([^()]*\)"
    else:
        o = re.escape(open_s)
        c = re.escape(close_s)
        pat = o + "[^" + re.escape(close_s) + "]*" + c
    while True:
        new = re.sub(pat, "", text)
        if new == text:
            return new
        text = new


def _apply_step(text: str, step: TransformStep) -> str:
    fl = _compile_flags(step.flags)
    k = step.kind

    if k == "regex_replace":
        if not step.pattern:
            raise ValueError("motif (pattern) requis")
        return re.sub(step.pattern, step.replacement, text, flags=fl)

    if k == "delete_lines_matching":
        parts = _patterns_from_field(step.pattern)
        if not parts:
            raise ValueError(
                "au moins une ligne de motif (les lignes # sont des commentaires)"
            )
        lines = text.splitlines(keepends=True)
        rxs = _compile_patterns(parts, fl)
        return "".join(
            line for line in lines if not any(rx.search(line) for rx in rxs)
        )

    if k == "delete_lines_not_matching":
        parts = _patterns_from_field(step.pattern)
        if not parts:
            raise ValueError(
                "au moins une ligne de motif (les lignes # sont des commentaires)"
            )
        lines = text.splitlines(keepends=True)
        rxs = _compile_patterns(parts, fl)
        return "".join(
            line for line in lines if any(rx.search(line) for rx in rxs)
        )

    if k == "remove_between_chars":
        return _remove_between(text, step.open_char, step.close_char)

    if k == "remove_empty_lines":
        lines = text.splitlines(keepends=True)
        return "".join(line for line in lines if line.strip() != "")

    raise ValueError(f"type d'étape inconnu : {k}")


def _run_python_transform(code: str, text: str) -> str:
    namespace: dict[str, Any] = {"re": re}
    try:
        exec(code, namespace)  # noqa: S102
    except Exception as e:
        raise ValueError(f"script Python invalide : {e}") from e
    transform = namespace.get("transform")
    if not callable(transform):
        raise ValueError(
            "Le script doit définir une fonction transform(text: str) -> str"
        )
    try:
        result = transform(text)
    except Exception as e:
        raise ValueError(f"erreur d'exécution : {e}") from e
    if not isinstance(result, str):
        raise ValueError("transform() doit renvoyer une chaîne de caractères")
    return result


# Timecode en tête de ligne (sous-titres, découpage, etc.) : chiffres séparés par « : » ou « ; », ms optionnelles.
TIMECODE_LINE_PREFIX = re.compile(
    r"^(\s*)((?:\d{1,3}:)+\d{2}(?:[:;]\d{2})?(?:[.,]\d{1,3})?)\s*(.*)$"
)


def _docx_style_run(run: Any, *, bold: bool) -> None:
    run.font.name = "Arial"
    run.font.size = Pt(14)
    run.bold = bold


def _docx_add_line_paragraph(doc: Document, line: str) -> None:
    if line == "":
        doc.add_paragraph()
        return
    timecode_line = bool(TIMECODE_LINE_PREFIX.match(line))
    p = doc.add_paragraph()
    r = p.add_run(line)
    _docx_style_run(r, bold=timecode_line)


def _build_docx_bytes(text: str) -> bytes:
    doc = Document()
    body = doc.element.body
    for el in list(body):
        if el.tag == qn("w:p"):
            body.remove(el)
    lines = text.splitlines()
    if not lines:
        doc.add_paragraph()
    else:
        for line in lines:
            _docx_add_line_paragraph(doc, line)
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


def _content_disposition_attachment(filename: str) -> str:
    name = Path(filename.replace("\\", "/")).name or "export.docx"
    if not name.lower().endswith(".docx"):
        stem = Path(name).stem or "export"
        name = f"{stem[:180]}.docx"
    safe = re.sub(r'[^A-Za-z0-9._-]', "_", name) or "export.docx"
    if not safe.lower().endswith(".docx"):
        safe = Path(safe).stem[:160] + ".docx"
    encoded = quote(name, safe="")
    return f'attachment; filename="{safe}"; filename*=UTF-8\'\'{encoded}'


@app.get("/")
def index():
    return FileResponse(ROOT / "static" / "index.html")


@app.get("/api/files")
def list_files():
    if not WORKSPACE.is_dir():
        WORKSPACE.mkdir(parents=True, exist_ok=True)
    paths = sorted(WORKSPACE.rglob("*"), key=lambda p: str(p).lower())
    files = [
        str(p.relative_to(WORKSPACE)).replace("\\", "/")
        for p in paths
        if p.is_file()
    ]
    return {"files": files}


@app.get("/api/file/{path:path}")
def read_file(path: str):
    p = _safe_workspace_path(path)
    if not p.is_file():
        raise HTTPException(status_code=404, detail="Fichier introuvable")
    return {"path": path, "content": p.read_text(encoding="utf-8")}


@app.put("/api/file/{path:path}")
def write_file(path: str, body: SaveBody):
    p = _safe_workspace_path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(body.content, encoding="utf-8")
    return {"ok": True, "path": path}


@app.post("/api/transform")
def transform(body: TransformBody):
    text = body.content
    for i, step in enumerate(body.steps, start=1):
        try:
            text = _apply_step(text, step)
        except re.error as e:
            raise HTTPException(
                status_code=400,
                detail=f"Étape {i} ({step.kind}) — regex invalide : {e}",
            )
        except ValueError as e:
            raise HTTPException(
                status_code=400,
                detail=f"Étape {i} ({step.kind}) — {e}",
            )
    return {"content": text}


@app.post("/api/apply-rule/{name}")
def apply_rule(name: str, body: ApplyRuleBody):
    rule = next((r for r in RULES_LIBRARY.rules if r.name == name), None)
    if not rule:
        raise HTTPException(status_code=404, detail="Règle introuvable")

    content = body.content

    if rule.type == TransformationType.regex:
        fl = _compile_flags(rule.flags or "")
        try:
            return {
                "content": re.sub(
                    rule.regex or "", rule.replacement or "", content, flags=fl
                )
            }
        except re.error as e:
            raise HTTPException(status_code=400, detail=f"Regex invalide : {e}") from e

    if rule.type == TransformationType.python:
        try:
            return {"content": _run_python_transform(rule.python_code or "", content)}
        except ValueError as e:
            raise HTTPException(
                status_code=400,
                detail=f"Erreur dans le script Python : {e!s}",
            ) from e

    raise HTTPException(status_code=500, detail="Type de règle non supporté")


@app.post("/api/transform/python")
def transform_python(body: PythonTransformBody):
    try:
        content = _run_python_transform(body.python_code, body.content)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    return {"content": content}


@app.get("/api/rules")
def list_rules():
    return {"rules": RULES_LIBRARY.rules}


@app.post("/api/rules")
def add_rule(rule: Rule):
    global RULES_LIBRARY
    RULES_LIBRARY.rules.append(rule)
    _save_rules(RULES_LIBRARY)
    return {"ok": True, "rule": rule}


@app.delete("/api/rules/{name}")
def delete_rule(name: str):
    global RULES_LIBRARY
    RULES_LIBRARY.rules = [r for r in RULES_LIBRARY.rules if r.name != name]
    _save_rules(RULES_LIBRARY)
    return {"ok": True}


@app.get("/api/mistral/status")
def mistral_status():
    configured = bool(os.environ.get("MISTRAL_API_KEY", "").strip())
    max_from_env = bool(os.environ.get("MISTRAL_MAX_INPUT_CHARS", "").strip())
    return {
        "configured": configured,
        "default_model": MISTRAL_MODEL_DEFAULT,
        "max_chars": MISTRAL_MAX_INPUT_CHARS,
        "max_chars_from_env": max_from_env,
    }


@app.post("/api/mistral/clean")
def mistral_clean(body: MistralCleanBody):
    model = (body.model or "").strip() or MISTRAL_MODEL_DEFAULT
    raw = _mistral_generate(body.instruction, body.text, model)
    return {"content": _strip_model_fence(raw), "model": model}


@app.post("/api/mistral/generate-transformation")
def mistral_generate_transformation(body: TransformationGenerationBody):
    """
    Génère une transformation (regex OU script Python) à partir d'une description.
    Exemple :
    {
      "instruction": "Supprimer les lignes vides et normaliser les espaces",
      "text_example": "\\n  Ligne 1  \\n\\nLigne 2\\n",
      "preferred_type": "python"
    }
    """
    model = (body.model or "").strip() or MISTRAL_MODEL_DEFAULT

    type_hint = ""
    if body.preferred_type == TransformationType.regex:
        type_hint = "Utilise UNIQUEMENT une regex (pas de code Python)."
    elif body.preferred_type == TransformationType.python:
        type_hint = "Utilise UNIQUEMENT un script Python (pas de regex)."

    prompt = (
        "Tu es un générateur de transformations de texte (regex ou Python). "
        "Réponds UNIQUEMENT en JSON avec cette structure :\n"
        '{\n'
        '  "type": "regex" ou "python",\n'
        '  "name": "<nom court de la transformation>",\n'
        '  "description": "<description claire>",\n'
        '  "regex": "<motif regex>" (si type=regex),\n'
        '  "replacement": "<remplacement>" (si type=regex),\n'
        '  "flags": "gm" (si type=regex),\n'
        '  "python_code": "<code Python valide>" (si type=python),\n'
        '  "tested_output": "<résultat après application sur text_example>",\n'
        '  "javascript_code": "<code JS équivalent si possible>"\n'
        '}\n\n'
        f"{type_hint}\n"
        "Règles :\n"
        "- Si la tâche est simple (remplacements, suppressions de motifs), privilégie une regex.\n"
        "- Si la tâche est complexe (logique conditionnelle, boucles), utilise Python.\n"
        "- Le code Python doit être une fonction nommée `transform(text: str) -> str`.\n"
        "- tested_output = résultat après application sur le texte ci-dessous.\n\n"
        f"TEXTE EXEMPLE :\n{body.text_example}\n\n"
        f"CONSIGNE : {body.instruction}"
    )

    raw = _mistral_generate("", prompt, model)
    try:
        json_start = raw.find("{")
        json_end = raw.rfind("}") + 1
        if json_start == -1 or json_end == 0:
            raise ValueError("Réponse non valide (JSON attendu)")
        json_str = raw[json_start:json_end]
        return GeneratedTransformation(**json.loads(json_str))
    except Exception as e:
        raise HTTPException(
            status_code=502,
            detail=f"Réponse Mistral non parsable : {e!s}. Réponse brute : {raw[:500]}",
        )


@app.post("/api/export/docx")
def export_docx(body: ExportDocxBody):
    try:
        data = _build_docx_bytes(body.content)
    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail=f"Export Word impossible : {e!s}",
        ) from e
    cd = _content_disposition_attachment(body.filename)
    return StreamingResponse(
        io.BytesIO(data),
        media_type=(
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        ),
        headers={"Content-Disposition": cd},
    )
